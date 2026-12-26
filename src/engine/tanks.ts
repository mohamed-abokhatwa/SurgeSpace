// Tanks. A tank is described once (NetNode.storage): its levels, its size, whether it may overflow, and, where it has one, the
// separate pipe that fills it: from above the water or from below, freely or through a float valve that closes as the water
// rises. The day of operation, the steady state and the surge run all read this one description. For the solvers the filling
// pipe gets an end of its own, so that no water comes back through it and no pressure wave passes between the two pipes.
import { activeNet } from './active';
import { G, area, type NetNode, type Network, type StorageTank, type Valve } from './types';

export const tankBase = (n: Pick<NetNode, 'elev' | 'storage'>) => n.storage?.base ?? n.elev;
/** Names of the parts a tank with a separate filling pipe is taken apart into. */
export const inletNode = (id: string) => `${id}~in`;
export const floatNode = (id: string) => `${id}~float`;

const tankArea = (s: StorageTank) => area(s.diameter);
export function tankVolume(s: StorageTank, level: number): number {
  if (s.volumeCurve?.length) return interp(s.volumeCurve, level);
  return (s.minVolume ?? tankArea(s) * s.minLevel) + tankArea(s) * (level - s.minLevel);
}
export function tankLevel(s: StorageTank, vol: number): number {
  if (s.volumeCurve?.length) return interp(s.volumeCurve.map(([l, v]) => [v, l] as [number, number]), vol);
  return s.minLevel + (vol - (s.minVolume ?? tankArea(s) * s.minLevel)) / tankArea(s);
}
function interp(c: [number, number][], x: number) {
  const p = [...c].sort((a, b) => a[0] - b[0]);
  if (x <= p[0][0]) return p[0][1] + (p.length > 1 ? ((x - p[0][0]) * (p[1][1] - p[0][1])) / (p[1][0] - p[0][0] || 1) : 0);
  for (let i = 1; i < p.length; i++) if (x <= p[i][0]) return p[i - 1][1] + ((x - p[i - 1][0]) * (p[i][1] - p[i - 1][1])) / (p[i][0] - p[i - 1][0] || 1);
  const n = p.length;
  return p[n - 1][1] + (n > 1 ? ((x - p[n - 1][0]) * (p[n - 1][1] - p[n - 2][1])) / (p[n - 1][0] - p[n - 2][0] || 1) : 0);
}

/** A tank for a node that was a reservoir until now: its water stays where it is. The size is a guess. */
export function defaultTank(n: Pick<NetNode, 'head' | 'elev'>): StorageTank { const d = Math.max((n.head ?? n.elev + 3) - n.elev, 1); return { initLevel: d, minLevel: Math.min(0.5, d), maxLevel: Math.max(d + 1, 5), diameter: 20 }; }

/** A tank as older models hold it (`surface`: a water surface that moves in a surge run) in the one form used now. */
export function asTank(n: NetNode): NetNode {
  if (n.kind !== 'reservoir' || n.storage || !n.surface || !(n.surface.diameter > 0) || n.headSchedule) return n;
  const { surface: s, ...rest } = n, h = n.head ?? n.elev, lo = Math.min(s.bottom, h), hi = Math.max(s.top, h);
  return { ...rest, storage: { initLevel: h - lo, minLevel: 0, maxLevel: hi - lo, diameter: s.diameter, overflow: true, ...(Math.abs(lo - n.elev) > 1e-9 ? { base: lo } : {}), ...(s.inflow ? { inflow: s.inflow } : {}) } };
}
export const withTanks = (whole: Network): Network => { const net = activeNet(whole); return net.nodes.some((n) => n.surface) ? { ...net, nodes: net.nodes.map(asTank) } : net; };

/** Stroke of a float valve at a water level: open below `start`, closed from `closed` on. */
export const floatStroke = (f: { start: number; closed: number }, level: number) => (f.closed > f.start ? Math.min(1, Math.max(0, (f.closed - level) / (f.closed - f.start))) : level < f.closed ? 1 : 0);

/** The network the solvers work on: the level of every tank as its head, and a tank's filling pipe with an end of its own. Done once:
 *  a network that went through it comes back as it is. */
export function tankNet(whole: Network): Network {
  const net0 = activeNet(whole);
  if (!net0.nodes.some((n) => n.kind === 'reservoir' && (n.surface || n.storage))) return net0;
  const nodes: NetNode[] = [], valves: Valve[] = [], move = new Map<string, { tank: string; to: string }>();
  let touched = false;
  for (const n0 of net0.nodes) {
    let n = asTank(n0); const s = n.storage;
    if (n.kind !== 'reservoir' || !s || n.headSchedule) { nodes.push(n); continue; }
    const base = tankBase(n), h = base + s.initLevel, ends = net0.pipes.filter((p) => (p.from === n.id || p.to === n.id) && p.from !== p.to);
    if (n.head !== h) n = { ...n, head: h };
    // a tank filled from the top through its only pipe: that pipe is its filling pipe
    const inlet = s.inlet ?? (n.topInlet !== undefined && ends.length === 1 ? { pipe: ends[0].id, top: n.topInlet - base } : undefined), pipe = inlet && ends.find((p) => p.id === inlet.pipe);
    if (!inlet || !pipe) { if (n !== n0) touched = true; nodes.push(n); continue; }
    touched = true;
    const { topInlet: _t, ...clean } = n; nodes.push({ ...clean, storage: { ...s, inlet: undefined } });
    const fl = inlet.float, top = inlet.top !== undefined && base + inlet.top > h ? base + inlet.top : undefined, at = { x: n.x, y: n.y };
    const open: NetNode = { ...at, id: inletNode(n.id), kind: 'reservoir', elev: base, head: Math.min(h, top ?? h), topInlet: top, feeds: n.id };
    if (top !== undefined && !fl) { nodes.push(open); move.set(pipe.id, { tank: n.id, to: open.id }); continue; }
    // through a valve that lets no water back: into the water, or into the air above it
    const f = floatNode(n.id), d = fl?.diameter ?? pipe.diameter; if (top !== undefined) nodes.push(open);
    nodes.push({ ...at, id: f, kind: 'junction', elev: Math.min(top ?? n.elev, n.elev), demand: 0 });
    valves.push({ id: f, from: f, to: top !== undefined ? open.id : n.id, diameter: d, k0: Math.max(fl?.kOpen ?? 1, 1e-3), check: true, law: fl?.law, opening: fl ? floatStroke(fl, s.initLevel) : 1, ...(fl ? { float: { tank: n.id, start: base + fl.start, closed: base + fl.closed } } : {}) });
    move.set(pipe.id, { tank: n.id, to: f });
  }
  if (!touched) return net0;
  return { ...net0, nodes, valves: valves.length ? [...net0.valves, ...valves] : net0.valves, pipes: move.size ? net0.pipes.map((p) => { const m = move.get(p.id); return m ? (p.to === m.tank ? { ...p, to: m.to } : { ...p, from: m.to }) : p; }) : net0.pipes };
}

/** Loss coefficient of a valve from its flow at 1 m of head loss (m³/s per √m), on the velocity in `diameter`. */
export const lossFromCv = (cv: number, diameter: number) => (2 * G * area(diameter) ** 2) / Math.max(cv, 1e-9) ** 2;

/** The water of a tank through a surge run: what comes in and goes out moves its level; above the top it spills; when it is empty, air
 *  follows the water down the pipe. Volumes are counted from the empty tank, so air in the pipe is a negative volume. */
export interface TankState { s: StorageTank; base: number; W: number; h: number; spilled: number; emptyAt: number; inflow: number; lowest: number; highest: number }
export function tankState(n: NetNode): TankState | null {
  const s = n.storage; if (n.kind !== 'reservoir' || !s || n.headSchedule || !(s.diameter > 0 || (s.volumeCurve?.length ?? 0) > 1)) return null;
  const h = tankBase(n) + s.initLevel, W = tankVolume(s, s.initLevel) - tankVolume(s, 0); // the bottom, not the lowest level of operation: down to it water still flows out
  return { s, base: tankBase(n), W, h, spilled: 0, emptyAt: -1, inflow: s.inflow ?? 0, lowest: h, highest: h };
}
/** The end of a step: the level that belongs to the water that is there now. */
export function settleTank(t: TankState, dt: number, now: number): void {
  const { s } = t, v0 = tankVolume(s, 0), full = tankVolume(s, s.maxLevel) - v0; t.W += t.inflow * dt;
  if (t.W > full) {
    if (s.weir && s.weir.length > 0) { const A = Math.max((tankVolume(s, s.maxLevel) - tankVolume(s, s.maxLevel - 0.01)) / 0.01, 1e-6), y = (t.W - full) / A, out = Math.min(s.weir.coefficient * s.weir.length * y ** 1.5 * dt, t.W - full); t.W -= out; t.spilled += out; } else { t.spilled += t.W - full; t.W = full; }
  }
  if (t.W < 0 && t.emptyAt < 0) t.emptyAt = now;
  t.h = t.base + (t.W > 0 ? tankLevel(s, t.W + v0) : 0); if (t.h > t.highest) t.highest = t.h; if (t.h < t.lowest) t.lowest = t.h;
}

/** What cannot be right in a tank's data. */
export function tankProblems(n: NetNode, net: Network): string[] {
  const s = n.storage, out: string[] = []; if (!s) return out; const i = s.inlet, f = i?.float;
  if (s.minLevel > s.maxLevel) out.push('The lowest level is above the highest.');
  if (s.initLevel > s.maxLevel + 1e-6) out.push('The water at the start is above the overflow.'); else if (s.initLevel < s.minLevel - 1e-6) out.push('The water at the start is below the lowest level.');
  if (s.minLevel < -1e-6) out.push('The lowest level is below the bottom.');
  if (i && !net.pipes.some((p) => p.id === i.pipe && (p.from === n.id || p.to === n.id))) out.push('The pipe chosen to fill the tank is not connected to it.');
  if (i?.top !== undefined && (i.top <= s.minLevel || i.top > s.maxLevel + 5)) out.push('The end of the filling pipe should be between the lowest and highest level.');
  if (f && f.closed <= f.start) out.push('The float valve must be shut at a higher level than the one where it starts to close.');
  if (f && f.closed > s.maxLevel + 1e-6) out.push('The float valve shuts above the overflow: the tank spills before.');
  return out;
}

