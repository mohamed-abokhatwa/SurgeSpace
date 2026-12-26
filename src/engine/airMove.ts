// Where the air goes that came in at the air valves. The surge run keeps it beside its valve; water that is fast enough carries it
// off, and air rises to the next high point by itself. Checked after a run (airCheck), and tried out in further runs (airWhatIf).
//
// A pocket holds its place in water that flows down a slope S up to V = (a + 0.56 √sin S) √(gD), with a = 0.45, 0.50, 0.57 or 0.61 by
// its size n = 4 Vol / (π D³) (Escarameia 2005, HR Wallingford SR 661; slopes to 22.5°, pipes to 1 m). Where water flows up, it goes with it.
import { runTransient, withDuration, type TransientResult } from './transient';
import { G, HB, allEvents, applyFluid, area, type Network, type NetNode, type Pipe, type TransientEvent } from './types';

/** Water velocity up to which an air pocket stays on a downward slope, m/s. */
export function holdingVelocity(D: number, sin: number, volume: number): number {
  const n = (4 * volume) / (Math.PI * D ** 3), a = n < 0.06 ? 0.45 : n < 0.12 ? 0.5 : n < 0.3 ? 0.57 : 0.61;
  return (a + 0.56 * Math.sqrt(Math.min(1, Math.max(0, sin)))) * Math.sqrt(G * D);
}

export type AirFate = 'stays' | 'carried' | 'rises';
export interface AirRow {
  node: string; diameter: number;
  /** Most air at once, and what was left at the end of the run, m³ (at the pressure of the moment). */
  volume: number; left: number;
  /** Length of pipe it filled, m, how far below the valve the water surface went, and whether it reached the end of what can be followed. */
  length: number; drop: number; kept?: string; followed: boolean;
  /** Velocity of the design flow past the valve and the one that would carry the air off, m/s. */
  velocity: number; holding: number;
  /** What happens to air that is still there when the design flow is back. */
  fate: AirFate; /** How far it goes, m, and to where. */ goes?: number; to?: string;
  /** During the run itself: how far the water would have carried it while it was there, m. */
  drift: number;
  /** Head that a pocket left in the line takes from the flow at most: its height on the slope, m. */
  headLoss: number;
}

interface Leg { pipe: Pipe; away: 1 | -1 }
/** The long section from a node on: along the design flow at branches, through open valves, to where the air can leave or go no further. */
function walk(net: Network, flows: Record<string, number>, start: NetNode, first: Leg): { pts: { s: number; z: number; D: number; v: number }[]; end: string; out: boolean } {
  const at = new Map<string, Leg[]>(), nodes = new Map(net.nodes.map((n) => [n.id, n])); const put = (id: string, l: Leg) => at.set(id, [...(at.get(id) ?? []), l]);
  for (const p of net.pipes) if (!p.closed) { put(p.from, { pipe: p, away: 1 }); put(p.to, { pipe: p, away: -1 }); }
  const pts: { s: number; z: number; D: number; v: number }[] = []; let l = first, s0 = 0; const seen = new Set<string>();
  for (;;) {
    const p = l.pipe; seen.add(p.id); const v = (l.away * (flows[p.id] ?? 0)) / area(p.diameter), a = nodes.get(l.away === 1 ? p.from : p.to)!, b = nodes.get(l.away === 1 ? p.to : p.from)!;
    const mid = (p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).map((q) => ({ s: l.away === 1 ? q.s : p.length - q.s, z: q.z })).sort((x, y) => x.s - y.s);
    if (!pts.length) pts.push({ s: 0, z: a.elev, D: p.diameter, v }); for (const q of [...mid, { s: p.length, z: b.elev }]) pts.push({ s: s0 + q.s, z: q.z, D: p.diameter, v }); s0 += p.length;
    if (b.kind === 'reservoir') return { pts, end: b.id, out: true };
    if (b.airValve && !b.airValve.treatAsJunction && b.airValve.type !== 'vacuumBreaker' && b.id !== start.id) return { pts, end: b.id, out: true };
    if (s0 > 50000) return { pts, end: b.id, out: false };
    const link = [...net.valves.filter((x) => x.opening > 0), ...net.pumps.filter((x) => x.on)].find((x) => x.from === b.id && (flows[x.id] ?? 0) > 1e-9 && !seen.has(x.id)); if (link) seen.add(link.id);
    const next = (at.get(link ? link.to : b.id) ?? []).filter((x) => !seen.has(x.pipe.id)).sort((x, y) => y.away * (flows[y.pipe.id] ?? 0) - x.away * (flows[x.pipe.id] ?? 0))[0];
    if (!next || next.away * (flows[next.pipe.id] ?? 0) <= 1e-9) return { pts, end: b.id, out: false }; l = next;
  }
}

/** Every air valve that let in more than a litre: how far its air reached, and what the design flow does with it. */
export function airCheck(net: Network, r: TransientResult): AirRow[] {
  applyFluid(net.settings); const rows: AirRow[] = [], nodes = new Map(net.nodes.map((n) => [n.id, n]));
  for (const [id, a] of Object.entries(r.airValves)) {
    const n = nodes.get(id); if (!n?.airValve || !(a.maxAir > 1e-3)) continue;
    const legs: Leg[] = net.pipes.filter((p) => !p.closed).flatMap((p): Leg[] => [...(p.from === id ? [{ pipe: p, away: 1 as const }] : []), ...(p.to === id ? [{ pipe: p, away: -1 as const }] : [])]); if (!legs.length) continue;
    const flow = (l: Leg) => (l.away * (r.steady.flows[l.pipe.id] ?? 0)) / area(l.pipe.diameter), out = [...legs].sort((x, y) => flow(y) - flow(x))[0], D = out.pipe.diameter, v = Math.max(0, flow(out));
    const p0 = Math.max(0, (r.steady.heads[id] ?? n.elev) - n.elev), left = a.air[a.air.length - 1] ?? 0, there = left > 1e-3 ? left : a.maxAir, at0 = (there * HB) / (p0 + HB); // under the working pressure
    const w = walk(net, r.steady.flows, n, out), P = w.pts;
    // along the way: where the water is no longer fast enough
    let goes = 0, stopped = false, hold = 0, rises = false;
    for (let k = 1; k < P.length && !stopped; k++) { const ds = P[k].s - P[k - 1].s; if (ds <= 0) continue; const sin = (P[k - 1].z - P[k].z) / Math.hypot(ds, P[k].z - P[k - 1].z), h = holdingVelocity(P[k].D, sin, at0); if (sin > -0.002) { if (!hold) hold = h; if (P[k].v <= h) stopped = true; } if (!stopped) goes = P[k].s; }
    // a valve that does not stand at the top: its air goes on up by itself
    let up = 0, upTo = ''; for (const l of legs) { const q = walk(net, Object.fromEntries(Object.entries(r.steady.flows).map(([k, f]) => [k, l === out ? f : -f])), n, l).pts; let top = 0, s = 0; for (const x of q) { const z = x.z - n.elev; if (z < Math.max(0, top) - l.pipe.diameter) break; if (z > top) { top = z; s = x.s; } } if (top > Math.max(l.pipe.diameter, 0.3) && s > up) { up = s; upTo = `${top.toFixed(1)}`; rises = true; } }
    const drift = a.legs ? Math.max(...a.legs.map((l) => l.drift)) : 0;
    const reach = a.legs ? Math.max(...a.legs.map((l) => l.reach)) : 0, sum = a.maxAir / area(D);
    const slope = P.length > 1 ? Math.max(0, (P[0].z - P[1].z) / Math.max(P[1].s, 1e-6)) : 0, kept = a.legs?.find((l) => l.kept)?.kept;
    rows.push({ node: id, diameter: D, volume: a.maxAir, left, length: reach || sum, drop: a.legs ? Math.max(...a.legs.map((l) => l.drop)) : 0, followed: !!a.legs, ...(kept ? { kept } : {}), velocity: v, holding: hold || holdingVelocity(D, 0, at0), drift: +drift.toFixed(1),
      fate: rises ? 'rises' : goes > 5 * D && v > 0 ? 'carried' : 'stays', ...(rises ? { goes: up, to: upTo } : goes > 5 * D && v > 0 ? { goes, to: stopped ? '' : w.end } : {}), headLoss: Math.min((at0 / area(D)) * slope, Math.max(0, P[0].z - Math.min(...P.map((q) => q.z)))) });
  }
  return rows.sort((x, y) => y.volume - x.volume);
}

export interface AirRun { label: string; note?: string; maxPressure: number; maxAt: string; minPressure: number; minAt: string; /** Where the air was at the end, and where it left. */ rest: { at: string; volume: number }[]; out: { at: string; volume: number }[] }
export interface AirWhatIf { runs: AirRun[]; restart?: { pumps: string[]; at: number }; duration: number }
const ends = (net: Network, r: TransientResult): Pick<AirRun, 'maxPressure' | 'maxAt' | 'minPressure' | 'minAt'> => {
  let hi = -Infinity, lo = Infinity, h = '', l = ''; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { if (e.hMax[i] - e.z[i] > hi) { hi = e.hMax[i] - e.z[i]; h = `${e.id} @ ${Math.round(e.s[i])} m`; } if (e.hMin[i] - e.z[i] < lo) { lo = e.hMin[i] - e.z[i]; l = `${e.id} @ ${Math.round(e.s[i])} m`; } }
  void net; return { maxPressure: hi, maxAt: h, minPressure: lo, minAt: l };
};
/** The same operation again with the air staying at its valve and with the air moving, by the published velocity and by one 30 % lower; and,
 *  after a pump stop, with the pumps started again while air is still in the line. */
export function airWhatIf(net: Network, base: { duration: number; dt: number }, o: { restart?: number; ramp?: number } = {}, onProgress?: (done: number, total: number) => void): AirWhatIf {
  const evs = allEvents(net), T0 = base.duration, stop = evs.filter((e) => e.kind === 'pumpTrip' && (e.pumpMode ?? 'trip') !== 'start' && e.pumpMode !== 'speed'), again = evs.some((e) => e.pumpMode === 'start');
  const pumps = [...new Set(stop.flatMap((e) => e.targets))].filter((id) => net.pumps.some((p) => p.id === id && p.on)), can = !!o.restart && pumps.length > 0 && !again, at = can ? Math.max(o.restart!, ...stop.map((e) => e.start + 1)) : 0, D = can ? Math.max(T0, at + (o.ramp ?? 10) + Math.max(120, T0 - at)) : T0;
  const start: TransientEvent = { kind: 'pumpTrip', pumpMode: 'start', targets: pumps, start: at, duration: o.ramp ?? 10 }, on = (n: Network): Network => ({ ...n, extraEvents: [...(n.extraEvents ?? []), start] }), cases: { label: string; net: Network; ease?: number }[] = [
    { label: 'Air stays at its valve', net }, { label: 'Air moves', net, ease: 1 }, { label: 'Air moves easily (30 % slower water carries it)', net, ease: 0.7 },
    ...(can ? [{ label: 'Pumps start again, air stays', net: on(net) }, { label: 'Pumps start again, air moves', net: on(net), ease: 1 }, { label: 'Pumps start again, air moves easily', net: on(net), ease: 0.7 }] : [])];
  const runs = cases.map((c, k): AirRun => {
    onProgress?.(k, cases.length); const long = c.net !== net, m = withDuration({ ...c.net, settings: { ...c.net.settings, runLength: 'fixed' } }, long ? D : T0), r = runTransient(m, { frames: 2, dtMax: base.dt, ...(c.ease ? { airMoves: c.ease } : {}) });
    const rest = r.carried ? r.carried.rest.map((x) => ({ at: x.node ?? `${x.pipe} @ ${Math.round(x.s!)} m`, volume: x.volume })) : Object.entries(r.airValves).map(([id, a]) => ({ at: id, volume: a.mass[a.mass.length - 1] / 1.204 })).filter((x) => x.volume > 1e-3);
    return { label: c.label, ...ends(m, r), rest: rest.slice(0, 5), out: Object.entries(r.carried?.out ?? {}).filter(([, v]) => v > 1e-3).map(([k2, v]) => ({ at: k2, volume: v })) };
  });
  onProgress?.(cases.length, cases.length); return { runs, ...(can ? { restart: { pumps, at } } : {}), duration: D };
}
