// Autopilot, stage "Cases": the credible surge events for the system, as a surge engineer would list them for a
// design report, and a run of each with the result that matters (worst high and low pressure, vapour cavities,
// slams, failed checks). Pure functions: the same code runs in the app's worker and in the tests.
import { activeNet } from '../../engine/active';
import { thin } from '../thin';
import { classHead, designChecks, type Check } from '../../engine/results';
import { solveSteady } from '../../engine/steady';
import { runSettled, type TransientResult } from '../../engine/transient';
import { drainsAfterStop, drainText } from '../../engine/drain';
import { allEvents, type Network, type TransientEvent } from '../../engine/types';

export type SystemKind = 'pumped' | 'gravity' | 'network' | 'hydro' | 'mixed';

export interface Scenario {
  id: string;
  name: string;
  /** Why the case matters, in a sentence for the report. */
  why: string;
  events: TransientEvent[];
  /** Pumps running in the steady state (undefined = as modelled). */
  pumpsOn?: string[];
  /** Pump groups of which only one pump runs. */
  single?: string[];
  /** Pipes shut in this case (the branches to the tanks not served). */
  shut?: string[];
  duration: number;
  /** The case that usually governs the protection (power failure of the main station). */
  governing?: boolean;
}

export interface ScenarioResult {
  id: string;
  name: string;
  maxP: number; maxAt: string; maxRatio: number;
  minP: number; minAt: string;
  cavity: number; // largest vapour cavity, m³
  slams: number;
  /** Highest pressure head in each pipe, m (for pipe class upgrades). */
  pipeMax: Record<string, number>;
  fails: string[];
  pass: boolean;
  checks: Check[];
  /** Envelope of the case along every pipe (thinned), kept for the case that governs. */
  env?: CaseEnvelope[];
  /** Water balance of the run, m³: the difference that remains, and the water that moved. */
  water?: { error: number; moved: number };
  /** Simulated time, when the extremes last changed, and what was still open at the end (nothing = proven long enough). */
  length?: { at: number; calm: number; open: string[] };
}
export interface CaseEnvelope { id: string; s: number[]; z: number[]; hMax: number[]; hMin: number[]; hSteady: number[] }
export const thinEnvelopes = (r: TransientResult, n = 40): CaseEnvelope[] => r.envelopes.map((e) => {
  const k = [...new Set([...thin(e.hMax, n), ...thin(e.hMin, n)])].sort((a, b) => a - b), at = (v: ArrayLike<number>) => k.map((i) => +v[i].toFixed(3));
  return { id: e.id, s: at(e.s), z: at(e.z), hMax: at(e.hMax), hMin: at(e.hMin), hSteady: at(e.hSteady) };
});

/** Pump stations: pumps that draw from one header and deliver to one header. Models drawn in detail give each pump its own
 *  nodes and short pipes to the headers: those are one station too, because one power supply feeds them. The key holds the
 *  two headers, where the station's vessels and tanks belong. */
export function pumpStations(net: Network): { key: string; pumps: string[]; running: string[]; label: string }[] {
  const links = [...net.pipes.filter((p) => !p.closed).map((p) => ({ a: p.from, b: p.to, L: p.length })), ...net.valves.map((v) => ({ a: v.from, b: v.to, L: 0 }))], fixed = new Set(net.nodes.filter((n) => n.kind === 'reservoir').map((n) => n.id));
  const NEAR = 60, adj = new Map<string, { to: string; L: number }[]>();
  for (const l of links) { adj.set(l.a, [...(adj.get(l.a) ?? []), { to: l.b, L: l.L }]); adj.set(l.b, [...(adj.get(l.b) ?? []), { to: l.a, L: l.L }]); }
  /** Nodes within a header's length of a pump flange, with the distance (not through a reservoir). */
  const around = (n: string) => { const d = new Map([[n, 0]]), q = [n]; while (q.length) { q.sort((x, y) => d.get(x)! - d.get(y)!); const u = q.shift()!; if (fixed.has(u)) continue; for (const e of adj.get(u) ?? []) { const v = d.get(u)! + e.L; if (v <= NEAR && v < (d.get(e.to) ?? Infinity)) { d.set(e.to, v); q.push(e.to); } } } return d; };
  /** Where the flanges meet (on the suction side it may be the tank, each pump having its own pipe from it): the common node nearest to the farthest of them (the header, not one pump's own flange). */
  const meet = (ns: string[], tankToo = false) => { const set = [...new Set(ns)]; if (set.length === 1) return set[0]; const ds = set.map(around); let best: string | null = null, len = Infinity; for (const k of ds[0].keys()) { if ((fixed.has(k) && !tankToo) || !ds.every((d) => d.has(k))) continue; const L = Math.max(...ds.map((d) => d.get(k)!)) + 1e-3 * ds.reduce((x, d) => x + d.get(k)!, 0); if (L < len - 1e-9) { len = L; best = k; } } return best; };
  const groups: { pumps: string[]; from: string[]; to: string[]; key: string }[] = [];
  for (const p of net.pumps) {
    let own = groups.find((g) => g.from.every((f) => f === p.from) && g.to.every((t) => t === p.to)) ?? null, key = `${p.from}>${p.to}`;
    if (!own) for (const g of groups) { const s = fixed.has(p.from) && g.from.every((f) => f === p.from) ? p.from : meet([...g.from, p.from], true), d = meet([...g.to, p.to]); if (s && d && s !== d) { own = g; key = `${s}>${d}`; break; } }
    if (own) { own.pumps.push(p.id); own.from.push(p.from); own.to.push(p.to); own.key = key; } else groups.push({ pumps: [p.id], from: [p.from], to: [p.to], key });
  }
  return groups.map(({ key, pumps }) => ({
    key, pumps, running: pumps.filter((id) => net.pumps.find((p) => p.id === id)!.on),
    label: groups.length > 1 ? `station ${key.split('>')[1]}` : 'the pump station',
  }));
}

export function systemKind(net: Network): SystemKind {
  const turbines = net.valves.filter((v) => v.turbine).length;
  if (turbines) return 'hydro';
  const sources = net.nodes.filter((n) => n.kind === 'reservoir').length;
  const loops = net.pipes.length - net.nodes.length + 1 > 0;
  if (net.pumps.length && !loops && sources <= 3) return 'pumped';
  if (!net.pumps.length && !loops) return 'gravity';
  if (loops && !net.pumps.length) return 'network';
  return loops ? 'network' : 'mixed';
}

/** Longest wave travel between a pump or operated valve and a source, s (one way), for the run length. */
export function waveTravel(net: Network): number {
  const adj = new Map<string, { to: string; t: number }[]>();
  const add = (a: string, b: string, t: number) => adj.set(a, [...(adj.get(a) ?? []), { to: b, t }]);
  for (const p of net.pipes) { if (p.closed) continue; const t = p.length / Math.max(p.wavespeed, 50); add(p.from, p.to, t); add(p.to, p.from, t); }
  for (const p of net.pumps) { add(p.from, p.to, 0); add(p.to, p.from, 0); }
  for (const v of net.valves) { add(v.from, v.to, 0); add(v.to, v.from, 0); }
  const sources = net.nodes.filter((n) => n.kind === 'reservoir').map((n) => n.id);
  const starts = [...net.pumps.map((p) => p.to), ...net.valves.map((v) => v.from)];
  if (!starts.length) starts.push(...net.nodes.filter((n) => n.kind !== 'reservoir').slice(0, 1).map((n) => n.id));
  let worst = 0;
  for (const s0 of starts.slice(0, 20)) {
    // Dijkstra over travel time; the farthest source reached
    const d = new Map<string, number>([[s0, 0]]);
    const q = [s0];
    while (q.length) {
      q.sort((a, b) => d.get(a)! - d.get(b)!);
      const u = q.shift()!;
      for (const e of adj.get(u) ?? []) {
        const nd = d.get(u)! + e.t;
        if (nd < (d.get(e.to) ?? Infinity)) { d.set(e.to, nd); q.push(e.to); }
      }
    }
    for (const s of sources) if (d.has(s)) worst = Math.max(worst, d.get(s)!);
  }
  return worst;
}

/** Shortest run: ten round trips of the slowest wave path (three when one takes minutes), or the model's own setting. The run then goes on by itself until
 *  nothing more can change the answer (engine/watch.ts). */
export function studyDuration(net: Network): number {
  const T = waveTravel(net);
  return Math.round(Math.max(net.settings.duration, 20, Math.min(900, 10 * 2 * T, Math.max(200, 3 * 2 * T))));
}

const operable = (v: Network['valves'][number]) => !v.turbine && !v.control && !v.check && !v.orifice && v.pbv === undefined && !v.gpv;

/** The tanks a branched pumped main delivers to, each with the pipes that are shut when it is served alone. */
export function deliveryEnds(net: Network): { tank: string; shut: string[] }[] {
  if (!net.pumps.length || net.pipes.length - net.nodes.length + 1 > 0) return [];
  const deg = (id: string) => net.pipes.filter((p) => !p.closed && (p.from === id || p.to === id)), linked = new Set([...net.pumps, ...net.valves].flatMap((x) => [x.from, x.to]));
  // the suction side: what is reached from the pump suction without passing a pump
  const side = new Set(net.pumps.map((p) => p.from)), q = [...side];
  while (q.length) { const n = q.pop()!; for (const l of [...net.pipes, ...net.valves]) { const o = l.from === n ? l.to : l.to === n ? l.from : null; if (o && !side.has(o)) { side.add(o); q.push(o); } } }
  const tanks = net.nodes.filter((n) => n.kind === 'reservoir' && !side.has(n.id) && !linked.has(n.id) && deg(n.id).length === 1);
  if (tanks.length < 2) return [];
  // the way from the pumps to each tank, then the first pipe on it that the tank being served does not use: there the branch is shut
  const via = new Map<string, { from: string; pipe?: string }>(net.pumps.map((p) => [p.to, { from: '' }])), walk = [...via.keys()];
  while (walk.length) { const n = walk.shift()!; for (const l of [...net.pipes.filter((p) => !p.closed), ...net.valves]) { const o = l.from === n ? l.to : l.to === n ? l.from : null; if (o && !via.has(o) && !side.has(o)) { via.set(o, { from: n, ...('length' in l ? { pipe: l.id } : {}) }); walk.push(o); } } }
  const way = (t: string) => { const out: string[] = []; for (let n = t; n && via.has(n); n = via.get(n)!.from) { const p = via.get(n)!.pipe; if (p) out.unshift(p); } return out; };
  const ways = tanks.map((t) => ({ tank: t.id, way: way(t.id) }));
  return ways.map((w) => ({ tank: w.tank, shut: [...new Set(ways.filter((o) => o !== w).map((o) => o.way.find((p) => !w.way.includes(p))).filter((p): p is string => !!p))] }));
}

/** Why an operation cannot be a steady state at all: the pumps left on would run far beyond their curves, or the line would stand
 *  under suction before anything happens. No surge protection cures that, so it is told and not designed for. */
export function notOperable(net: Network, sc: Scenario, beyond = 1.1): string | null {
  const m = scenarioNet(net, sc);
  let s: ReturnType<typeof solveSteady>; try { s = solveSteady(m); } catch { return null; }
  for (const p of m.pumps) if (p.on && p.curve.length > 1) { const q = (s.flows.get(p.id) ?? 0) / (s.running?.get(p.id) ?? 1), end = p.curve[p.curve.length - 1][0]; if (q > beyond * end) return `${p.id}${m.pumps.filter((x) => x.on).length > 1 ? '' : ' alone'} would have to pass ${(q * 3600).toFixed(0)} m³/h, beyond the end of its curve (${(end * 3600).toFixed(0)} m³/h)`; }
  const low = steadyLowest(m); if (low.p < Math.max(net.settings.minPressure, -9) - 1 && steadyLowest(net).p >= net.settings.minPressure) return `the line would already stand at ${low.p.toFixed(1)} m (${low.at}) before anything happens`;
  return null;
}
/** Lowest steady pressure head along the pipes, at every surveyed point. */
export function steadyLowest(net: Network): { p: number; at: string } {
  const s = solveSteady(net), nodes = new Map(net.nodes.map((n) => [n.id, n])); let p = Infinity, at = '';
  for (const l of net.pipes) { if (l.closed) continue; const a = nodes.get(l.from)!, b = nodes.get(l.to)!, ha = s.heads.get(l.from) ?? NaN, hb = s.heads.get(l.to) ?? NaN;
    for (const [x, z] of [...(a.kind === 'reservoir' ? [] : [[0, a.elev]]), ...(l.profile ?? []).map((q) => [q.s, q.z]), ...(b.kind === 'reservoir' ? [] : [[l.length, b.elev]])]) { const v = ha + ((hb - ha) * x) / l.length - z; if (v < p) { p = v; at = `${l.id} at ${x.toFixed(0)} m`; } } }
  return { p, at };
}

/** The standard cases for this system. `told` receives, in words, the operations that cannot run. */
export function standardScenarios(whole: Network, told?: string[]): Scenario[] {
  const net = activeNet(whole);
  let list = allScenarios(net);
  // a main with several tanks whose pumps cannot fill them all at once is run to one at a time: every operation then belongs to a tank
  const all = list.find((s) => s.governing && s.id.startsWith('pf-all')), ends = all ? deliveryEnds(net) : [], why = ends.length > 1 && ends.length <= 4 ? notOperable(net, { ...all!, pumpsOn: undefined }, 1.05) : null;
  if (why && ends.some((e) => !notOperable(net, { ...all!, shut: e.shut }, 1.1))) {
    told?.push(`All tanks at once is left out: ${why.replace(' alone', '')}. The main is run to one tank at a time.`);
    list = list.flatMap((s) => (s.id.startsWith('pf-all') ? [] : s.shut || !s.events.some((e) => e.kind === 'pumpTrip') ? [s] : ends.map((e) => ({ ...s, id: `${s.id}:${e.tank}`, name: `${s.name}, delivery to ${e.tank} only`, shut: e.shut }))));
    const k = list.findIndex((s) => s.id.startsWith('pf-to-')); if (k >= 0) list[k] = { ...list[k], governing: true };
  }
  return list.filter((sc) => {
    if (sc.governing || !sc.pumpsOn) return true;
    const no = notOperable(net, sc); if (!no) return true;
    told?.push(`"${sc.name}" is left out: ${no}. If it can happen on site, a valve has to hold the pumps on their curve.`); return false;
  });
}
function allScenarios(net: Network): Scenario[] {
  const out: Scenario[] = [];
  const dur = studyDuration(net);
  const T = waveTravel(net);
  const stations = pumpStations(net);
  // the user's own operation stays as the first case
  const own = allEvents(net);
  if (own.length) out.push({ id: 'as-modelled', name: 'As modelled', why: 'The operation set in the model.', events: own, duration: Math.max(dur, net.settings.duration) });
  const drains = drainsAfterStop(net);
  stations.forEach((st, k) => {
    const drain = drains.find((d) => d.station === st.key.split('>')[1]);
    const sfx = stations.length > 1 ? ` (${st.label})` : '';
    if (st.running.length) {
      out.push({ id: `pf-all-${k}`, name: `Power failure, all running pumps${sfx}`, governing: k === 0,
        why: 'All pumps stop at once and run down on their inertia: the largest flow change, usually the governing case for the protection.' + (drain ? ` ${drainText(drain)}` : ''),
        events: [{ kind: 'pumpTrip', targets: st.running, start: 1, pumpMode: 'trip' }], duration: dur });
      if (st.running.length > 1 || (net.pumps.find((p) => p.id === st.running[0])?.group?.units ?? 1) > 1) {
        const one = st.running[0];
        out.push({ id: `pf-one-${k}`, name: `Power failure, one pump running${sfx}`,
          why: 'With a single pump the flow is lower but the pump runs down faster on its own inertia; check valves close earlier.',
          events: [{ kind: 'pumpTrip', targets: [one], start: 1, pumpMode: 'trip' }], pumpsOn: [...net.pumps.filter((p) => !st.pumps.includes(p.id) && p.on).map((p) => p.id), one], single: [one], duration: dur });
      }
      // a main with several tanks is often run to one of them at a time: another flow, another head, another grade line
      const ends = k === 0 ? deliveryEnds(net) : [];
      if (ends.length > 1 && ends.length <= 4) for (const e of ends) out.push({ id: `pf-to-${e.tank}`, name: `Power failure, delivery to ${e.tank} only${sfx}`,
        why: `The branches to the other tanks (${ends.filter((o) => o !== e).map((o) => o.tank).join(', ')}) are shut where they leave the main: flow, head and the grade line along the main are different, and so is the surge.`,
        events: [{ kind: 'pumpTrip', targets: st.running, start: 1, pumpMode: 'trip' }], shut: e.shut, duration: dur });
      out.push({ id: `stop-${k}`, name: `Controlled stop in 20 s${sfx}`,
        why: 'A soft stop (variable-speed drive or soft starter) is the normal shutdown and should be surge-free.',
        events: [{ kind: 'pumpTrip', targets: st.running, start: 1, pumpMode: 'ramp', duration: 20 }], duration: Math.max(dur, 40) });
    }
    // start: the last pump starts while the others (if any) run. A line that has emptied by gravity is not started but
    // filled (Operate, Fill and drain), so a start of the first pump is no surge case there
    if (drain && !st.running.filter((id) => id !== st.pumps[st.pumps.length - 1]).length) return;
    const startId = st.pumps[st.pumps.length - 1];
    const others = st.running.filter((id) => id !== startId);
    out.push({ id: `start-${k}`, name: `${others.length ? 'Start of an additional pump' : 'Pump start'}${sfx}`,
      why: others.length ? 'A pump started against a running system: the discharge check valve opens into a pressurised main.' : 'Starting into an empty or still main: the column accelerates and air at high points is pushed out.',
      events: [{ kind: 'pumpTrip', targets: [startId], start: 1, pumpMode: 'start', duration: 5 }],
      pumpsOn: [...net.pumps.filter((p) => !st.pumps.includes(p.id) && p.on).map((p) => p.id), ...others], duration: dur });
  });
  // operated valves: the three largest, closed in a credible fastest time for an actuated valve
  const valves = net.valves.filter(operable).sort((a, b) => b.diameter - a.diameter).slice(0, 3);
  for (const v of valves) {
    const tc = Math.max(v.diameter > 0.3 ? 30 : 15, Math.ceil(2 * T));
    out.push({ id: `close-${v.id}`, name: `Closure of ${v.id} in ${tc} s`,
      why: 'A credible fastest closure for an actuated valve of this size; most of the flow is cut in the last part of the stroke.',
      events: [{ kind: 'valveClose', targets: [v.id], start: 1, duration: tc, finalOpening: 0, exponent: 2 }], duration: Math.max(dur, tc + 10 * 2 * T, 30) });
    out.push({ id: `open-${v.id}`, name: `Opening of ${v.id} in ${tc} s`,
      why: 'Opening accelerates the column; at a closed downstream end it can draw the pressure down.',
      events: [{ kind: 'valveOpen', targets: [v.id], start: 1, duration: tc, finalOpening: 1, exponent: 2 }], duration: Math.max(dur, tc + 10 * 2 * T, 30) });
  }
  for (const v of net.valves.filter((x) => x.turbine)) {
    const tc = v.turbine!.governor?.closeTime ?? 8;
    out.push({ id: `reject-${v.id}`, name: `Load rejection of ${v.id}`, governing: !stations.length,
      why: 'The generator disconnects and the gates close: the penstock pressure rises and the runner speeds up.',
      events: [{ kind: 'valveClose', targets: [v.id], start: 1, duration: tc, finalOpening: 0, turbineOp: 'rejection' }], duration: Math.max(dur, 60) });
  }
  // the model's own operation, when it is one of the standard cases, is not run twice: the standard case keeps it
  const key = (e: TransientEvent[]) => e.map((x) => `${x.kind}|${[...x.targets].sort().join(',')}|${x.kind === 'pumpTrip' ? x.pumpMode ?? 'trip' : ''}|${x.turbineOp ?? ''}|${x.kind === 'pumpTrip' && (x.pumpMode ?? 'trip') === 'trip' ? '' : Math.round(x.duration ?? 0)}`).sort().join(';');
  if (out[0]?.id === 'as-modelled') {
    const dup = out.slice(1).find((x) => key(x.events) === key(out[0].events) && !x.pumpsOn);
    if (dup) { dup.name += ' (as modelled)'; out.shift(); }
  }
  return out;
}

/** What is left when branches are shut at the main: the part the pumps still feed. What lies behind a shut valve only drains to
 *  its own tank and tells nothing about the case. */
function withoutShut(net: Network, shut: string[]): Network {
  const pipes = net.pipes.filter((p) => !shut.includes(p.id)), links = [...pipes, ...net.pumps, ...net.valves], keep = new Set(net.pumps.flatMap((p) => [p.from, p.to])), q = [...keep];
  while (q.length) { const n = q.pop()!; for (const l of links) { const o = l.from === n ? l.to : l.to === n ? l.from : null; if (o && !keep.has(o)) { keep.add(o); q.push(o); } } }
  return { ...net, nodes: net.nodes.filter((n) => keep.has(n.id)), pipes: pipes.filter((p) => keep.has(p.from)), valves: net.valves.filter((v) => keep.has(v.from)) };
}

/** The model of a case. */
export function scenarioNet(whole: Network, sc: Scenario): Network {
  const net = sc.shut?.length ? withoutShut(whole, sc.shut) : whole;
  const [first, ...rest] = sc.events;
  return {
    ...net,
    event: first ?? { kind: 'none', targets: [], start: 1 },
    extraEvents: rest.length ? rest : undefined,
    pumps: net.pumps.map((p) => (sc.pumpsOn || sc.single?.includes(p.id) ? { ...p, on: sc.pumpsOn ? sc.pumpsOn.includes(p.id) : p.on, ...(p.group && sc.single?.includes(p.id) ? { group: { ...p.group, running: 1 } } : {}) } : p)),
    settings: { ...net.settings, duration: sc.duration },
  };
}

/** The figures that matter from one run. */
export function summarise(net: Network, sc: Pick<Scenario, 'id' | 'name'>, r: TransientResult): ScenarioResult {
  let maxP = -Infinity, maxAt = '', maxRatio = 0, minP = Infinity, minAt = '', cavity = 0;
  const pipeMax: Record<string, number> = {};
  for (const e of r.envelopes) {
    pipeMax[e.id] = -Infinity;
    const pipe = net.pipes.find((p) => p.id === e.id);
    const cls = Math.min(classHead(net, pipe), net.settings.maxPressure ?? Infinity);
    for (let i = 0; i < e.s.length; i++) {
      const pMax = e.hMax[i] - e.z[i], pMin = e.hMin[i] - e.z[i];
      if (pMax > maxP) { maxP = pMax; maxAt = `${e.id} at ${e.s[i].toFixed(0)} m`; }
      if (pMax > pipeMax[e.id]) pipeMax[e.id] = pMax;
      maxRatio = Math.max(maxRatio, pMax / cls);
      if (pMin < minP) { minP = pMin; minAt = `${e.id} at ${e.s[i].toFixed(0)} m`; }
      cavity = Math.max(cavity, e.cavMax[i]);
    }
  }
  const checks = designChecks(net, r);
  const fails = checks.filter((c) => c.level === 'fail').map((c) => c.title);
  return { id: sc.id, name: sc.name, maxP, maxAt, maxRatio, minP, minAt, cavity, slams: r.slams.filter((s) => s.joukowsky > 5).length, pipeMax, fails, pass: fails.length === 0, checks, ...(r.balance ? { water: { error: r.balance.error, moved: r.balance.moved } } : {}), ...(r.settle?.watch ? { length: { at: r.settle.watch.at, calm: r.settle.watch.calm, open: [...r.settle.watch.pending, ...r.settle.watch.beyond] } } : {}) };
}

/** Run every case on a model (each with the case's own operation and pumps). */
export function runScenarios(net: Network, scenarios: Scenario[], onProgress?: (i: number, n: number, name: string) => void, keepEnv?: string): ScenarioResult[] {
  return scenarios.map((sc, i) => {
    onProgress?.(i, scenarios.length, sc.name);
    const m = scenarioNet(net, sc);
    const r = runSettled(m, { steady: solveSteady(m), envelopeOnly: true }, { maxRuntimeMs: 45000 });
    const out = summarise(m, sc, r);
    return keepEnv === sc.id ? { ...out, env: thinEnvelopes(r) } : out;
  });
}

/** Margin of a set of results against the limits: the smaller of the minimum-pressure margin (m) and the class
 *  margin expressed in metres of the tightest pipe. Positive = all cases pass with room to spare. */
export function margin(net: Network, rs: ScenarioResult[]): number {
  const lim = net.settings.minPressure;
  let m = Infinity;
  for (const r of rs) { m = Math.min(m, r.minP - lim, (1 - r.maxRatio) * 100); if (r.cavity > 1e-4) m = Math.min(m, -r.cavity * 1000); }
  return m;
}
