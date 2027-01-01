// Uncertainty envelopes and automatic surge-protection sizing (each runs the engines several times).
import { solveSteady } from './steady';
import { runSettled, runTransient, withDuration, type PipeEnvelope, type RunOptions, type TransientResult } from './transient';
import { allEvents, type Network } from './types';
import { classHead, cavityThreshold } from './results';
import { CD_AIR } from './devices';
export * from './results';

export interface UncertaintyRun {
  label: string;
  /** The input that was changed, and which way (0: the run as it is, or a choice of the calculation). */
  input: string; side: -1 | 0 | 1;
  maxHead: number;
  /** Highest and lowest pressure head anywhere, and where. */
  maxPressure: number; maxAt: string;
  minPressure: number; minAt: string;
  result: Pick<TransientResult, 'envelopes'>;
}
export interface Uncertainty {
  runs: UncertaintyRun[];
  envelopes: PipeEnvelope[]; // worst case over all runs, on the base run's grid
  spread: { maxHead: [number, number]; maxPressure: [number, number]; minPressure: [number, number] };
}

const summary = (r: Pick<TransientResult, 'envelopes'>) => {
  let maxH = -Infinity, maxP = -Infinity, maxAt = '', minP = Infinity, minAt = '';
  for (const e of r.envelopes)
    for (let i = 0; i < e.s.length; i++) {
      const at = () => `${e.id} at ${e.s[i].toFixed(0)} m`;
      maxH = Math.max(maxH, e.hMax[i]);
      if (e.hMax[i] - e.z[i] > maxP) { maxP = e.hMax[i] - e.z[i]; maxAt = at(); }
      if (e.hMin[i] - e.z[i] < minP) { minP = e.hMin[i] - e.z[i]; minAt = at(); }
    }
  return { maxH, maxP, maxAt, minP, minAt };
};

const interp = (xs: Float64Array, ys: Float64Array, x: number) => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1] || 1);
  return ys[ys.length - 1];
};

/** What the choice of the runs needs to know of the run itself. */
export interface UncertaintyFacts { dt: number; duration?: number; cavity: boolean; airSlam: boolean; /** As fine as the run itself: its time step, or every pipe exactly as drawn. */ fine?: RunOptions }
export const uncertaintyFacts = (net: Network, base: TransientResult): UncertaintyFacts => ({
  dt: base.dt, duration: base.settle?.duration,
  cavity: base.envelopes.some((e) => { const th = cavityThreshold(net.pipes.find((p) => p.id === e.id), e); return e.cavMax.some((v) => v > th); }),
  airSlam: base.slams.some((s) => s.kind === 'airValve' && s.joukowsky > 5),
});
export interface UncertaintyVariant { label: string; input: string; side: -1 | 0 | 1; opt: RunOptions; net?: (n: Network) => Network }

/** The runs: every uncertain input at its limits. With `devices` also the friction of the pipes and the settings of the protection. */
export function uncertaintyVariants(net: Network, facts: UncertaintyFacts, devices = false): UncertaintyVariant[] {
  const out: UncertaintyVariant[] = [];
  const two = (input: string, pc: number, f: (k: number) => { opt?: RunOptions; net?: (n: Network) => Network }) => { for (const side of [-1, 1] as const) { const v = f(1 + (side * pc) / 100); out.push({ label: `${input} ${side < 0 ? '−' : '+'}${pc} %`, input, side, opt: v.opt ?? {}, net: v.net }); } };
  const nodes = (f: (n: Network['nodes'][number]) => Network['nodes'][number]) => (m: Network): Network => ({ ...m, nodes: m.nodes.map(f) });
  two('Wave speed', 10, (k) => ({ opt: { waveFactor: k } }));
  const kinds = new Set(allEvents(net).map((e) => e.kind));
  if (kinds.has('valveClose') || kinds.has('valveOpen')) two('Valve stroke', 20, (k) => ({ opt: { strokeFactor: k } }));
  if (kinds.has('pumpTrip')) two('Pump inertia', 15, (k) => ({ opt: { inertiaFactor: k } }));
  if (devices) {
    // rougher pipes: a smaller C, a larger n, a larger ε (friction follows ε weakly, so it is changed more)
    two('Pipe friction', 20, (k) => ({ net: (m) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, roughness: m.settings.friction === 'HW' ? p.roughness / k ** (1 / 1.852) : m.settings.friction === 'MN' ? p.roughness * Math.sqrt(k) : p.roughness * k ** 5 })) }) }));
    const live = net.nodes;
    if (live.some((n) => n.sav)) two('Opening pressure of surge valves', 10, (k) => ({ net: nodes((n) => (n.sav ? { ...n, sav: { ...n.sav, lowSet: n.sav.lowSet * k, ...(n.sav.highSet ? { highSet: n.sav.highSet * k } : {}) } } : n)) }));
    if (live.some((n) => n.relief)) two('Opening pressure of relief valves', 5, (k) => ({ net: nodes((n) => (n.relief ? { ...n, relief: { ...n.relief, setHead: n.relief.setHead * k } } : n)) }));
    if (live.some((n) => n.vessel && (n.vessel.gasInput === 'precharge' ? (n.vessel.prechargeHead ?? 0) > 0 : !n.vessel.dipTube || n.vessel.gasInput === 'volume'))) two('Gas in the surge vessels', 10, (k) => ({ net: nodes((n) => (!n.vessel ? n : n.vessel.gasInput === 'precharge' ? { ...n, vessel: { ...n.vessel, prechargeHead: (n.vessel.prechargeHead ?? 0) * k } } : { ...n, vessel: { ...n.vessel, gasVolume: Math.min(n.vessel.gasVolume * k, 0.98 * n.vessel.volume) } })) }));
    if (live.some((n) => n.airValve && !n.airValve.treatAsJunction)) two('Air flow of the air valves', 20, (k) => ({ net: nodes((n) => { const a = n.airValve; if (!a) return n; const c = (t?: [number, number][]) => t?.map(([p, q]): [number, number] => [p, q * k]); return { ...n, airValve: { ...a, cdIn: (a.cdIn ?? CD_AIR) * k, cdOut: (a.cdOut ?? CD_AIR) * k, inCurve: c(a.inCurve), outCurve: c(a.outCurve), slamCurve: c(a.slamCurve) } }; }) }));
  }
  const one = (label: string, opt: RunOptions, f?: (n: Network) => Network) => out.push({ label, input: 'Method of calculation', side: 0, opt, net: f });
  const quasi = (n: Network): Network => ({ ...n, settings: { ...n.settings, unsteadyFriction: false } });
  if (facts.cavity) {
    // the peak when a vapour cavity collapses depends on the model as much as on the inputs: the grid, the wall-shear
    // (unsteady friction damps the spikes; most series codes use quasi-steady friction) and the free gas assumed
    one('Half time step (cavity collapse sensitivity)', { dtMax: facts.dt / 2 });
    if (net.settings.unsteadyFriction) one('Quasi-steady friction (cavity collapse sensitivity)', {}, quasi);
    one('Free gas ÷10 (cavity collapse sensitivity)', {}, (n) => ({ ...n, settings: { ...n.settings, gasFraction: n.settings.gasFraction / 10 } }));
    // an air valve that slams shut: its spike too is damped by the unsteady friction term
  } else if (net.settings.unsteadyFriction && facts.airSlam) one('Quasi-steady friction (air valve slam sensitivity)', {}, quasi);
  return out;
}

const asRun = (v: Pick<UncertaintyVariant, 'label' | 'input' | 'side'>, r: Pick<TransientResult, 'envelopes'>): UncertaintyRun => { const s = summary(r); return { label: v.label, input: v.input, side: v.side, maxHead: s.maxH, maxPressure: s.maxP, maxAt: s.maxAt, minPressure: s.minP, minAt: s.minAt, result: { envelopes: r.envelopes } }; };
/** One of the runs; it lasts at least as long as the run itself. */
export function uncertaintyRun(net: Network, facts: UncertaintyFacts, v: UncertaintyVariant, steady?: ReturnType<typeof solveSteady>): UncertaintyRun {
  const n = withDuration(v.net ? v.net(net) : net, facts.duration);
  return asRun(v, runSettled(n, { ...facts.fine, ...v.opt, steady: steady && v.input !== 'Pipe friction' ? steady : solveSteady(n), envelopeOnly: true }));
}

/** The worst case of all runs at every point, and the range. */
export function gatherUncertainty(base: Pick<TransientResult, 'envelopes'>, others: UncertaintyRun[]): Uncertainty {
  const runs = [asRun({ label: 'Base case', input: 'Base case', side: 0 }, base), ...others];
  const envelopes = base.envelopes.map((e) => {
    const hMax = e.hMax.slice();
    const hMin = e.hMin.slice();
    const cavMax = e.cavMax.slice();
    for (const run of others) {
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
  const range = (f: (r: UncertaintyRun) => number): [number, number] => { const v = runs.map(f); return [Math.min(...v), Math.max(...v)]; };
  return { runs, envelopes, spread: { maxHead: range((r) => r.maxHead), maxPressure: range((r) => r.maxPressure), minPressure: range((r) => r.minPressure) } };
}

/** Re-run with the uncertain inputs varied and return the worst-case envelope. */
export function uncertainty(net: Network, base: TransientResult, onProgress?: (done: number, total: number) => void, devices = false): Uncertainty {
  const facts = uncertaintyFacts(net, base), variants = uncertaintyVariants(net, facts, devices), steady = solveSteady(net);
  const others = variants.map((v, k) => { onProgress?.(k, variants.length); return uncertaintyRun(net, facts, v, steady); });
  onProgress?.(variants.length, variants.length);
  return gatherUncertainty(base, others);
}

/** What each input does to the highest and the lowest pressure, the strongest first; `steep` when a small change moves the answer a lot. */
export interface Influence { input: string; high: [number, number]; low: [number, number]; swing: number; steep: boolean }
export function influences(runs: Pick<UncertaintyRun, 'input' | 'maxPressure' | 'minPressure'>[]): Influence[] {
  const b = runs[0]; if (!b) return [];
  const names = [...new Set(runs.slice(1).map((r) => r.input))];
  return names.map((input) => {
    const own = [b, ...runs.filter((r) => r.input === input)], span = (f: (r: (typeof own)[number]) => number): [number, number] => [Math.min(...own.map(f)), Math.max(...own.map(f))];
    const high = span((r) => r.maxPressure), low = span((r) => r.minPressure), swing = Math.max(high[1] - high[0], low[1] - low[0]);
    return { input, high, low, swing, steep: input !== 'Method of calculation' && swing > Math.max(5, 0.1 * Math.abs(b.maxPressure)) };
  }).sort((x, y) => y.swing - x.swing);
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
      const cls = classHead(trial, trial.pipes.find((p) => p.id === e.id));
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

