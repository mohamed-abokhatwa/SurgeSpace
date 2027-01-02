// What a result deserves to be called. Three verdicts, never a silent one:
//  verified  the second calculation gives the same pressures, and the program's own checks hold;
//  check     something about this run or its data needs an engineer's look, and it is said what;
//  outside   the model has something the second calculation does not cover, or values beyond those the program was tested with.
import { runNet } from '../engine/active';
import { countAssumed } from '../app/guess';
import { endAtHighPoint, highEndText, type HighEnd } from '../app/partFull';
import { solveSteady } from '../engine/steady';
import { runTooShort, type TransientResult } from '../engine/transient';
import { fixedHead, HB, type Network } from '../engine/types';
import { against, sameResults } from '../app/otherResults';
import { openReceipt } from '../app/receipt';
import { curveMassFlow, orificeMassFlow } from '../engine/devices';
import { notCovered, secondRun } from './second';

export type Verdict = 'verified' | 'check' | 'outside';
/** `text` is a fixed sentence (translated on screen); `detail` holds the names and numbers of this case. */
export interface TrustLine { state: 'ok' | 'check' | 'outside'; text: string; detail?: string }
export interface Trust {
  verdict: Verdict; lines: TrustLine[];
  second?: { highest: [number, number]; lowest: [number, number]; anywhere: number; where: string; typical: number; dt: number; ms: number };
}
const m1 = (x: number) => `${x.toFixed(1)} m`;

/** The ranges the program was tested with (validation/attack and the published and real cases). */
export const TESTED = { diameter: [0.05, 3], wavespeed: [200, 1450], velocity: 5, density: [950, 1050], length: 250000 } as const;
export function beyondTested(net: Network, flows?: Record<string, number>): string[] {
  const out: string[] = [], live = net.pipes.filter((p) => !p.closed), say = (list: string[], what: string) => { if (list.length) out.push(`${what}: ${list.slice(0, 4).join(', ')}${list.length > 4 ? ` +${list.length - 4}` : ''}`); };
  say(live.filter((p) => p.diameter < TESTED.diameter[0] || p.diameter > TESTED.diameter[1]).map((p) => `${p.id} ${Math.round(p.diameter * 1000)} mm`), 'pipe diameter');
  say(live.filter((p) => p.wavespeed < TESTED.wavespeed[0] || p.wavespeed > TESTED.wavespeed[1]).map((p) => `${p.id} ${Math.round(p.wavespeed)} m/s`), 'wave speed');
  if (flows) say(live.filter((p) => Math.abs(flows[p.id] ?? 0) / ((Math.PI / 4) * p.diameter ** 2) > TESTED.velocity).map((p) => `${p.id} ${(Math.abs(flows[p.id]) / ((Math.PI / 4) * p.diameter ** 2)).toFixed(1)} m/s`), 'velocity');
  const rho = net.settings.fluid?.density; if (rho !== undefined && (rho < TESTED.density[0] || rho > TESTED.density[1])) out.push(`liquid of ${Math.round(rho)} kg/m³`);
  return out;
}

/** The checks that need only the run itself. */
export function ownChecks(whole: Network, r: TransientResult): TrustLine[] {
  const net = runNet(whole);
  const out: TrustLine[] = [], ok = (text: string, detail?: string) => out.push({ state: 'ok', text, detail }), look = (text: string, detail?: string) => out.push({ state: 'check', text, detail });
  if (!r.ok || r.warnings.some((w) => /unstable/i.test(w))) look('The run did not finish properly', r.warnings.find((w) => /unstable/i.test(w)));
  const z = new Map(net.nodes.map((n) => [n.id, n])), bad = Object.entries(r.steady.heads).filter(([id, h]) => { const n = z.get(id); return n && n.kind !== 'reservoir' && h - n.elev < -HB + 0.3; });
  if (bad.length) look('The steady state cannot exist: the pressure would be below that of vapour', bad.slice(0, 3).map(([id, h]) => `${id} ${m1(h - z.get(id)!.elev)}`).join(', '));
  if (r.balance) { const share = Math.abs(r.balance.error) / Math.max(r.balance.moved, 1e-9), s = `${(Math.abs(r.balance.error) * 1000).toFixed(1)} L / ${r.balance.moved.toFixed(1)} m³`; if (share < 0.01 || Math.abs(r.balance.error) < 0.002) ok('Water in, out and stored balance', s); else look('Water in, out and stored do not balance', s); }
  const short = runTooShort(r); if (short.length) look('The run ended while something could still change the answer', short.join('; '));
  const a = r.accuracy; if (a?.change) { const s = `${m1(a.change.high)} / ${m1(a.change.low)}`; if (a.ok === false) look('Half the time step still changes the highest or lowest pressure', s); else ok('Half the time step gives the same answer', s); }
  const empty = [...Object.entries(r.vessels).filter(([, v]) => v.emptied).map(([k]) => k), ...Object.entries(r.tanks).filter(([, v]) => v.emptied).map(([k]) => k)];
  if (empty.length) look('A protection tank ran empty: what follows is not reliable', empty.join(', '));
  return out;
}

/** What depends on the data as they stand now, and on the results of another program kept with the model. */
const seenHigh = new WeakMap<Network, HighEnd | null>(), highEnd = (n: Network) => { if (!seenHigh.has(n)) seenHigh.set(n, endAtHighPoint(n)); return seenHigh.get(n) ?? null; };
export function dataChecks(whole: Network, r: Pick<TransientResult, 'envelopes'>): TrustLine[] {
  const net = runNet(whole);
  const out: TrustLine[] = [], n = countAssumed(net), open = openReceipt(net), a = net.reference ? against(net.reference, r) : null;
  if (n) out.push({ state: 'check', text: 'Values that were assumed and not confirmed', detail: String(n) });
  if (open) out.push({ state: 'check', text: 'Items of the import that were not confirmed', detail: String(open) });
  const beyond = net.nodes.filter((q) => q.airValve?.type === 'curve' && !q.airValve.treatAsJunction).map((q) => { const v = q.airValve!, A = (Math.PI / 4) * Math.max(v.inDiameter, v.outDiameter) ** 2, pa = 101325; return { id: q.id, x: Math.max(0, ...(v.inCurve ?? []).filter(([dp]) => dp > 1).map(([dp]) => curveMassFlow(v.inCurve, dp) / orificeMassFlow(A, pa, Math.max(pa - dp * 1000, 1)))) }; }).filter((q) => q.x > 1.1).sort((x, y) => y.x - x.x);
  if (beyond.length) out.push({ state: 'check', text: 'The curve of an air valve lets in more air than its opening can pass', detail: `${beyond.slice(0, 3).map((q) => `${q.id}: ${q.x.toFixed(1)} ×`).join(', ')}${beyond.length > 3 ? ` (${beyond.length})` : ''}` });
  { const h = highEnd(net); if (h) out.push({ state: 'check', text: 'The main runs part full beyond an air valve that stands open before the event', detail: highEndText(h) }); }
  if (net.reference && !a) out.push({ state: 'check', text: 'The results kept with the model name none of its pipes', detail: net.reference.file });
  if (a) { const ok = sameResults(a); out.push({ state: ok ? 'ok' : 'check', text: ok ? 'The results of the other program kept with the model are the same' : 'The results of the other program kept with the model differ', detail: `${m1(a.highest[0])} / ${m1(a.highest[1])}, ${m1(a.lowest[0])} / ${m1(a.lowest[1])}` }); }
  return out;
}
export const verdictOf = (lines: TrustLine[]): Verdict => (lines.some((l) => l.state === 'check') ? 'check' : lines.some((l) => l.state === 'outside') ? 'outside' : 'verified');
/** The verdict of a run with the data as they are now. */
export const trustNow = (net: Network, r: Pick<TransientResult, 'envelopes'>, t: Trust): Trust => { const lines = [...t.lines, ...dataChecks(net, r)]; return { ...t, lines, verdict: verdictOf(lines) }; };
/** The parts of a result the check needs, without the animation. */
export const slim = (r: TransientResult): TransientResult => ({ ...r, times: new Float64Array(0), nodeHead: {}, frameSamples: {}, frameHeads: {}, frameFlows: {}, valves: {}, airValves: {}, checkValves: {}, outlets: {}, savs: {}, reliefs: {}, pumps: {} });

/** The second calculation of a run, compared with it. */
export function verify(whole: Network, r: TransientResult, budget = 240000): Trust {
  const net = runNet(whole);
  const lines = ownChecks(net, r), missing = notCovered(net), far = beyondTested(net, r.steady.flows);
  let second: Trust['second'];
  if (missing.length) lines.push({ state: 'outside', text: 'The second calculation does not cover', detail: missing.join('; ') });
  if (far.length) lines.push({ state: 'outside', text: 'Beyond the values the program was tested with', detail: far.join('; ') });
  if (!missing.length && r.ok) {
    const st = solveSteady(net), T = r.steps * r.dt;
    // over the time in which the extremes were still made, with the same time step, or a coarser one when that would take too long
    // the line has its own extremes, often long after the highest and lowest pressure of the whole system
    let made = r.settle?.tLastExtreme ?? T; const pipeOf = new Map(net.pipes.map((p) => [p.id, p])); for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { const p = pipeOf.get(e.id), ha = p ? st.heads.get(p.from) : undefined, hb = p ? st.heads.get(p.to) : undefined, rest = ha === undefined || hb === undefined ? NaN : ha + ((hb - ha) * e.s[i]) / Math.max(e.s[e.s.length - 1], 1e-9); if (!(Math.abs(e.hMax[i] - rest) < 0.5)) made = Math.max(made, e.tMax[i]); if (!(Math.abs(e.hMin[i] - rest) < 0.5)) made = Math.max(made, e.tMin[i]); }
    const short = Math.min(T, Math.max(60, 1.2 * (r.settle?.tLastExtreme ?? T))); let D = Math.min(T, Math.max(short, 1.05 * made)); const time = (steps: number) => { const t0 = Date.now(); secondRun(net, st, { duration: steps * r.dt, dt: r.dt }); return Date.now() - t0; }; time(20); const start = time(1), perStep = Math.max(time(100) - start, 1) / 100;
    let dt = r.dt; while (perStep * (D / dt) * (r.stopped?.shown ? 2 : 1) > budget * 0.35 && dt < r.dt * 3) dt *= 1.25;
    if (perStep * (D / dt) * (r.stopped?.shown ? 2 : 1) > budget * 0.8) D = Math.max(short, Math.min(D, (0.8 * budget * dt) / perStep / (r.stopped?.shown ? 2 : 1)));
    // where the result holds both ways of a stopped pump, this calculation makes both too and takes the worse at every point
    const two = !!r.stopped?.shown, b = secondRun(net, st, { duration: D, dt, budget: two ? budget / 2 : budget, ...(two ? { stay: false } : {}) }), c = b && two ? secondRun(net, st, { duration: D, dt, budget: budget / 2, stay: true }) : null;
    if (b && c) {
      for (const id of Object.keys(b.pipes)) { const p = b.pipes[id], q = c.pipes[id]; if (q) for (let k = 0; k < p.max.length; k++) { p.max[k] = Math.max(p.max[k], q.max[k]); p.min[k] = Math.min(p.min[k], q.min[k]); } }
      for (const id of Object.keys(b.nodeMax)) { b.nodeMax[id] = Math.max(b.nodeMax[id], c.nodeMax[id] ?? -Infinity); b.nodeMin[id] = Math.min(b.nodeMin[id], c.nodeMin[id] ?? Infinity); }
      b.cavity = Math.max(b.cavity, c.cavity); b.ms += c.ms;
    }
    if (!b || (two && !c)) lines.push({ state: 'check', text: 'The second calculation did not finish' });
    else {
      const by = new Map(net.nodes.map((n) => [n.id, n])), gaps: number[] = [], places: { d: number; at: string }[] = []; let worst = 0, where = '', hi: [number, number] = [-Infinity, -Infinity], lo: [number, number] = [Infinity, Infinity], swing = 0;
      const see = (p1: number, p2: number, low: boolean, at: string) => { const d = Math.abs(p1 - p2); gaps.push(d); if (!(d < 1)) places.push({ d, at: `${at}: ${m1(p1)} / ${m1(p2)}` }); if (low) lo = [Math.min(lo[0], p1), Math.min(lo[1], p2)]; else hi = [Math.max(hi[0], p1), Math.max(hi[1], p2)]; };
      const close = new Set(b.followed);
      for (const e of r.envelopes) {
        const w = b.pipes[e.id]; if (!w || !close.has(e.id)) continue; const N = w.max.length, L = e.s[e.s.length - 1];
        for (let k = 0; k < N; k++) {
          const x = ((k + 0.5) / N) * L; let i = 1; while (i < e.s.length - 1 && e.s[i] < x) i++; const f = (x - e.s[i - 1]) / Math.max(e.s[i] - e.s[i - 1], 1e-9), mix = (a: ArrayLike<number>) => a[i - 1] + (a[i] - a[i - 1]) * f, z = mix(e.z);
          swing = Math.max(swing, mix(e.hMax) - mix(e.hMin)); if (e.tMax[i] <= D) see(mix(e.hMax) - z, w.max[k] - z, false, `${e.id} @ ${Math.round(x)} m`); if (e.tMin[i] <= D) see(mix(e.hMin) - z, w.min[k] - z, true, `${e.id} @ ${Math.round(x)} m`);
        }
      }
      for (const id of b.resolved) { const z = by.get(id)!.elev; see(r.nodeMax[id] - z, b.nodeMax[id] - z, false, id); see(r.nodeMin[id] - z, b.nodeMin[id] - z, true, id); }
      if (!gaps.length) lines.push({ state: 'check', text: 'Every pipe is too short for its waves to be followed' });
      else {
        gaps.sort((x, y) => x - y); places.sort((x, y) => y.d - x.d); worst = gaps[Math.max(0, Math.ceil(gaps.length * 0.995) - 1)]; where = places.find((q) => q.d <= worst)?.at ?? ''; // single points, where a cavity closes, say nothing about the line
        const boil = r.envelopes.some((e) => e.cavMax.some((v) => v > 1e-5)), cav = boil || r.slams.length > 0, typical = gaps[gaps.length >> 1], dHi = Math.abs(hi[0] - hi[1]), dLo = Math.abs(lo[0] - lo[1]), key = Math.max(dHi, dLo);
        second = { highest: hi, lowest: lo, anywhere: worst, where, typical, dt, ms: b.ms };
        const s = `${m1(hi[0])} / ${m1(hi[1])}, ${m1(lo[0])} / ${m1(lo[1])}`;
        const one = Math.min(lo[0], lo[1]) < -9.3 && Math.max(lo[0], lo[1]) > -9; // the column breaks in one calculation and not in the other
        if (!one && key <= Math.max(1, Math.min((boil ? 0.03 : cav ? 0.05 : 0.02) * swing, 0.04 * Math.abs(hi[1])))) lines.unshift({ state: 'ok', text: 'A second, separately written calculation gives the same highest and lowest pressure', detail: s });
        else lines.unshift({ state: 'check', text: boil ? 'The water column separates, and the pressure when it closes again is uncertain: the second calculation differs' : cav ? 'A valve closes with a slam, and the height of its pressure spike is uncertain: the second calculation differs' : 'The second calculation gives a different highest or lowest pressure', detail: s });
        if (worst > Math.max(3, (cav ? 0.1 : 0.06) * swing)) lines.push({ state: 'check', text: 'At one place the two calculations differ more', detail: where });
      }
      const Q = Math.max(1e-6, ...net.pipes.map((p) => Math.abs(st.flows.get(p.id) ?? 0)));
      if (b.steady.mass > 1e-3 * Q + 1e-6) lines.push({ state: 'check', text: 'The steady flows do not balance at a node', detail: `${b.steady.node} ${(b.steady.mass * 1000).toFixed(2)} L/s` });
      const range = Math.max(1, ...net.nodes.map((n) => Math.abs((st.heads.get(n.id) ?? fixedHead(n)) - fixedHead(net.nodes.find((q) => q.kind === 'reservoir') ?? n)))) ;
      if (Math.abs(b.steady.head) > Math.max(0.5, 0.03 * range)) lines.push({ state: 'check', text: 'The head loss of a link in the steady state is not what its data give', detail: `${b.steady.link} ${m1(b.steady.head)}` });
    }
  }
  return { lines, second, verdict: verdictOf(lines) };
}
