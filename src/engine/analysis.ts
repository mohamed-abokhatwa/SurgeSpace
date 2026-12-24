// Uncertainty envelopes and automatic surge-protection sizing (each runs the engines several times).
import { solveSteady } from './steady';
import { runSettled, runTransient, withDuration, type PipeEnvelope, type RunOptions, type TransientResult } from './transient';
import { allEvents, type Network } from './types';
import { DEFAULT_CLASS, cavityThreshold } from './results';
export * from './results';

export interface UncertaintyRun {
  label: string;
  maxHead: number;
  minPressure: number;
  result: TransientResult;
}
export interface Uncertainty {
  runs: UncertaintyRun[];
  envelopes: PipeEnvelope[]; // worst case over all runs, on the base run's grid
  spread: { maxHead: [number, number]; minPressure: [number, number] };
}

const summary = (r: TransientResult) => {
  let maxH = -Infinity, minP = Infinity, minAt = '';
  for (const e of r.envelopes)
    for (let i = 0; i < e.s.length; i++) {
      maxH = Math.max(maxH, e.hMax[i]);
      if (e.hMin[i] - e.z[i] < minP) { minP = e.hMin[i] - e.z[i]; minAt = `${e.id} at ${e.s[i].toFixed(0)} m`; }
    }
  return { maxH, minP, minAt };
};

const interp = (xs: Float64Array, ys: Float64Array, x: number) => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1] || 1);
  return ys[ys.length - 1];
};

/** Re-run with the uncertain inputs varied and return the worst-case envelope. */
export function uncertainty(net: Network, base: TransientResult, onProgress?: (done: number, total: number) => void): Uncertainty {
  const variants: { label: string; opt: RunOptions; net?: (n: Network) => Network }[] = [
    { label: 'Wave speed −10 %', opt: { waveFactor: 0.9 } },
    { label: 'Wave speed +10 %', opt: { waveFactor: 1.1 } },
  ];
  const kinds = new Set(allEvents(net).map((e) => e.kind));
  if (kinds.has('valveClose') || kinds.has('valveOpen')) {
    variants.push({ label: 'Valve stroke −20 %', opt: { strokeFactor: 0.8 } }, { label: 'Valve stroke +20 %', opt: { strokeFactor: 1.2 } });
  }
  if (kinds.has('pumpTrip')) {
    variants.push({ label: 'Pump inertia −15 %', opt: { inertiaFactor: 0.85 } }, { label: 'Pump inertia +15 %', opt: { inertiaFactor: 1.15 } });
  }
  const hasCavity = base.envelopes.some((e) => { const th = cavityThreshold(net.pipes.find((p) => p.id === e.id), e); return e.cavMax.some((v) => v > th); });
  if (hasCavity) {
    // the peak when a vapour cavity collapses depends on the model as much as on the inputs: the grid, the wall-shear
    // (unsteady friction damps the spikes; most series codes use quasi-steady friction) and the free gas assumed
    variants.push({ label: 'Half time step (cavity collapse sensitivity)', opt: { dtMax: base.dt / 2 } });
    if (net.settings.unsteadyFriction) variants.push({ label: 'Quasi-steady friction (cavity collapse sensitivity)', opt: {}, net: (n) => ({ ...n, settings: { ...n.settings, unsteadyFriction: false } }) });
    variants.push({ label: 'Free gas ÷10 (cavity collapse sensitivity)', opt: {}, net: (n) => ({ ...n, settings: { ...n.settings, gasFraction: n.settings.gasFraction / 10 } }) });
  } else if (net.settings.unsteadyFriction && base.slams.some((s) => s.kind === 'airValve' && s.joukowsky > 5)) {
    // an air valve that slams shut: its spike too is damped by the unsteady friction term
    variants.push({ label: 'Quasi-steady friction (air valve slam sensitivity)', opt: {}, net: (n) => ({ ...n, settings: { ...n.settings, unsteadyFriction: false } }) });
  }
  const steady = solveSteady(net);
  const runs: UncertaintyRun[] = [{ label: 'Base case', ...(() => { const s = summary(base); return { maxHead: s.maxH, minPressure: s.minP }; })(), result: base }];
  variants.forEach((v, k) => {
    onProgress?.(k, variants.length);
    const r = runSettled(withDuration(v.net ? v.net(net) : net, base.settle?.duration), { ...v.opt, steady, envelopeOnly: true }); // each at least as long as the base case
    const s = summary(r);
    runs.push({ label: v.label, maxHead: s.maxH, minPressure: s.minP, result: r });
  });
  onProgress?.(variants.length, variants.length);
  const envelopes = base.envelopes.map((e) => {
    const hMax = e.hMax.slice();
    const hMin = e.hMin.slice();
    const cavMax = e.cavMax.slice();
    for (const run of runs.slice(1)) {
      const o = run.result.envelopes.find((x) => x.id === e.id);
      if (!o) continue;
      for (let i = 0; i < e.s.length; i++) {
        hMax[i] = Math.max(hMax[i], interp(o.s, o.hMax, e.s[i]));
        hMin[i] = Math.min(hMin[i], interp(o.s, o.hMin, e.s[i]));
        cavMax[i] = Math.max(cavMax[i], interp(o.s, o.cavMax, e.s[i]));
      }
    }
    return { ...e, hMax, hMin, cavMax };
  });
  const mh = runs.map((r) => r.maxHead), mp = runs.map((r) => r.minPressure);
  return { runs, envelopes, spread: { maxHead: [Math.min(...mh), Math.max(...mh)], minPressure: [Math.min(...mp), Math.max(...mp)] } };
}

export interface VesselSizing {
  ok: boolean;
  node: string;
  volume: number;
  gasVolume: number;
  connDiameter: number;
  minPressure: number;
  maxPressureRatio: number;
  tried: { volume: number; gasFraction: number; pass: boolean; minPressure: number }[];
  message: string;
}

/** The pipes on the same side of the pumps as a node (joined to it by pipes and valves, not through a pump). */
export function pipesOnSide(net: Network, nodeId: string): Set<string> {
  const seen = new Set([nodeId]), out = new Set<string>(), queue = [nodeId];
  while (queue.length) {
    const id = queue.pop()!;
    // a reservoir holds its level: what lies beyond it is another system
    if (net.nodes.find((n) => n.id === id)?.kind === 'reservoir') continue;
    const step = (l: { id: string; from: string; to: string }, pipe: boolean) => {
      if (l.from !== id && l.to !== id) return;
      if (pipe) out.add(l.id);
      const o = l.from === id ? l.to : l.from;
      if (!seen.has(o)) { seen.add(o); queue.push(o); }
    };
    net.pipes.forEach((p) => step(p, true)); net.valves.forEach((v) => step(v, false));
  }
  return out;
}

/** Smallest surge vessel at `nodeId` that keeps every point (or, with `only`, every point of those pipes) above the minimum pressure, within pipe class, without emptying. */
export function sizeVessel(net: Network, nodeId: string, onProgress?: (msg: string) => void, only?: Set<string>): VesselSizing {
  const node = net.nodes.find((n) => n.id === nodeId);
  if (!node || node.kind === 'reservoir') throw new Error('Choose a junction for the surge vessel.');
  const steady = solveSteady(net);
  const qMain = Math.max(...net.pumps.map((p) => Math.abs(steady.flows.get(p.id) ?? 0)), ...net.pipes.filter((p) => p.from === nodeId || p.to === nodeId).map((p) => Math.abs(steady.flows.get(p.id) ?? 0)), 0.01);
  const conn = Math.max(0.1, Math.min(1.0, Math.round(Math.sqrt((4 * qMain) / (Math.PI * 3)) * 20) / 20)); // ~3 m/s at full main flow
  const tried: VesselSizing['tried'] = [];
  let lastMinAt = '';
  let runLen = net.settings.duration;
  let settled = false;
  const evaluate = (V: number, gf: number) => {
    const trial: Network = structuredClone(net);
    const n = trial.nodes.find((x) => x.id === nodeId)!;
    // keep the tank type the user chose (shape, bladder, dip tube, connection, losses); only size and gas change
    const tpl = node.vessel;
    n.vessel = { n: 1.2, kIn: 2.5, kOut: 0.5, ...tpl, diameter: undefined, gasInput: 'volume', volume: V, gasVolume: V * gf, connDiameter: conn };
    // each size runs until its own swing is over (a larger vessel swings more slowly), starting from the longest
    // length needed so far
    // the search runs at the model's run length (fast); the answer is then checked, and grown if needed, on runs
    // long enough for the slow parts of the surge (return swing, air leaving the high points)
    const r = settled ? runSettled(withDuration(trial, runLen), { steady, envelopeOnly: true }, { maxRuntimeMs: 30000 }) : runTransient(withDuration(trial, runLen), { steady, envelopeOnly: true });
    if (settled) runLen = Math.max(runLen, r.settle?.duration ?? 0);
    const s = summary(only ? { ...r, envelopes: r.envelopes.filter((e) => only.has(e.id)) } : r);
    let ratio = 0;
    for (const e of r.envelopes) {
      if (only && !only.has(e.id)) continue;
      const cls = trial.pipes.find((p) => p.id === e.id)!.pressureClass ?? DEFAULT_CLASS;
      for (let i = 0; i < e.s.length; i++) ratio = Math.max(ratio, (e.hMax[i] - e.z[i]) / cls);
    }
    const emptied = Object.values(r.vessels).some((v) => v.emptied);
    const pass = s.minP >= net.settings.minPressure && ratio <= 1 && !emptied;
    tried.push({ volume: V, gasFraction: gf, pass, minPressure: s.minP });
    lastMinAt = s.minAt;
    return { pass, minP: s.minP, ratio };
  };
  let best: { V: number; gf: number; minP: number; ratio: number } | null = null;
  // the smallest passing volume at 50 % initial gas (grow by 3× until it passes, then halve the bracket); then try
  // 35 % and 65 % only from that bracket down. If even 3,000 m³ does not pass, no gas fraction will.
  const search = (gf: number, lo0: number, hi0: number, hiKnown?: { minP: number; ratio: number }) => {
    let lo = lo0, hi = hi0;
    let hiRes = hiKnown ? { pass: true, ...hiKnown } : evaluate(hi, gf);
    while (!hiRes.pass && hi < 3000) { lo = hi; hi *= 3; hiRes = evaluate(hi, gf); }
    if (!hiRes.pass) return null;
    for (let k = 0; k < 9 && hi / lo > 1.06; k++) {
      const mid = Math.sqrt(lo * hi);
      const m = evaluate(mid, gf);
      if (m.pass) { hi = mid; hiRes = m; } else lo = mid;
    }
    return { V: hi, gf, minP: hiRes.minP, ratio: hiRes.ratio, lo };
  };
  // the length this system needs with a vessel in place, whatever run length the model has
  // (no longer than about two seconds of computing a trial: the size found is checked, and grown, on full runs)
  const t0 = performance.now(); settled = true; evaluate(15, 0.5); settled = false; tried.length = 0;
  runLen = Math.max(net.settings.duration, Math.min(runLen, 900, (runLen * 2000) / Math.max(performance.now() - t0, 1)));
  onProgress?.('Initial gas 50 %…');
  let b50 = search(0.5, 0.2, 5);
  // none at 50 %: a gas-rich vessel may pass where the water empties (or the reverse), so search the others in full —
  // unless even the largest vessel hardly changed the lowest pressure (it is out of the vessel's reach)
  const at50 = tried.filter((x) => x.gasFraction === 0.5);
  const reach = at50.length > 1 ? at50[at50.length - 1].minPressure - at50[0].minPressure : Infinity;
  if (!b50 && reach > 1) for (const gf of [0.65, 0.35]) {
    onProgress?.(`Initial gas ${Math.round(gf * 100)} %…`);
    const r = search(gf, 0.2, 5);
    if (r && (!b50 || r.V < b50.V)) b50 = r;
  }
  if (b50 && b50.gf !== 0.5) best = b50;
  else if (b50) {
    best = b50;
    for (const gf of [0.35, 0.65]) {
      onProgress?.(`Initial gas ${Math.round(gf * 100)} %…`);
      // does a smaller vessel pass with this gas fraction?
      const probe = b50.lo * 1.0001;
      const pr = evaluate(Math.max(probe, 0.2), gf);
      if (!pr.pass) continue;
      const r2 = search(gf, Math.max(0.1, probe / 3), probe, pr);
      if (r2 && r2.V < best.V) best = r2;
    }
  }
  if (best) {
    // check on a settled run; if the slow part of the surge needs more, grow the vessel (×1.5) and narrow it again
    settled = true;
    onProgress?.('Checking on a run long enough for the slow swings…');
    const chk = evaluate(best.V, best.gf);
    if (chk.pass) best = { ...best, minP: chk.minP, ratio: chk.ratio };
    else {
      let lo = best.V, hi = best.V * 1.5, hr = evaluate(hi, best.gf);
      while (!hr.pass && hi < 3000) { lo = hi; hi *= 1.5; hr = evaluate(hi, best.gf); }
      if (!hr.pass) best = null;
      else {
        for (let k = 0; k < 4 && hi / lo > 1.06; k++) { const mid = Math.sqrt(lo * hi), m = evaluate(mid, best.gf); if (m.pass) { hi = mid; hr = m; } else lo = mid; }
        best = { ...best, V: hi, minP: hr.minP, ratio: hr.ratio };
      }
    }
  }
  // a size that passes between sizes that fail is luck (air pockets that happen to close softly), not a design: the size
  // recommended and one a fifth larger must pass too; if not, look further up
  const recommended = (V: number) => Math.ceil(V * 1.1 * 2) / 2;
  if (best) onProgress?.('Checking the sizes around it…');
  for (let k = 0; best && k < 12; k++) {
    const V = recommended(best.V), at = evaluate(V, best.gf), up = at.pass ? evaluate(V * 1.2, best.gf) : at;
    if (at.pass && up.pass) { best = { ...best, minP: at.minP, ratio: at.ratio }; break; }
    const next = (at.pass ? V * 1.2 : V) * 1.1;
    best = next < 3000 && k < 11 ? { ...best, V: next } : null;
  }
  if (!best) return { ok: false, node: nodeId, volume: 0, gasVolume: 0, connDiameter: conn, minPressure: NaN, maxPressureRatio: NaN, tried, message: `No vessel up to 3,000 m³ meets the criteria at this location: the lowest pressure stays at ${tried.length ? tried[tried.length - 1].minPressure.toFixed(1) : '?'} m (${lastMinAt}), out of the vessel's reach. Protect that part of the network there (air valves, a feed tank or a second vessel), try another location, or a higher pipe class.` };
  const V = recommended(best.V); // 10 % margin, rounded up to 0.5 m³
  return {
    ok: true, node: nodeId, volume: V, gasVolume: Math.round(V * best.gf * 100) / 100, connDiameter: conn, minPressure: best.minP, maxPressureRatio: best.ratio, tried,
    message: `Smallest passing vessel ${best.V.toFixed(1)} m³ (initial gas ${Math.round(best.gf * 100)} %); recommended ${V} m³ with a 10 % margin and a DN${Math.round(conn * 1000)} connection.`,
  };
}

export interface AirValveSuggestion {
  node: string;
  minPressure: number;
  inDiameter: number;
}

/** High points that go below the limit get an air valve; the smallest standard inflow size that fixes each is chosen. */
export function suggestAirValves(net: Network, base: TransientResult, onProgress?: (msg: string) => void): AirValveSuggestion[] {
  const lim = net.settings.minPressure;
  const deg = new Map<string, number>();
  net.pipes.forEach((p) => { deg.set(p.from, (deg.get(p.from) ?? 0) + 1); deg.set(p.to, (deg.get(p.to) ?? 0) + 1); });
  const candidates = net.nodes.filter((n) => {
    if (n.kind === 'reservoir' || n.airValve || n.vessel) return false;
    if (base.nodeMin[n.id] - n.elev >= lim) return false;
    const nb = net.pipes.filter((p) => p.from === n.id || p.to === n.id).map((p) => net.nodes.find((x) => x.id === (p.from === n.id ? p.to : p.from))!);
    return nb.length > 0 && nb.every((m) => m.elev <= n.elev + 0.01); // local high point
  });
  const out: AirValveSuggestion[] = [];
  const sizes = [0.05, 0.08, 0.1, 0.15, 0.2, 0.25, 0.3];
  const steady = solveSteady(net);
  for (const c of candidates) {
    onProgress?.(`Air valve at ${c.id}…`);
    for (const d of sizes) {
      const trial: Network = structuredClone(net);
      trial.nodes.find((x) => x.id === c.id)!.airValve = { inDiameter: d, outDiameter: Math.max(0.01, d / 4) };
      const r = runSettled(trial, { steady, envelopeOnly: true }, { maxRuntimeMs: 8000 });
      const p = r.nodeMin[c.id] - c.elev;
      if (p >= lim || d === sizes[sizes.length - 1]) {
        out.push({ node: c.id, minPressure: p, inDiameter: d });
        break;
      }
    }
  }
  return out;
}

