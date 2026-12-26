// Which values of the model are still assumed. The drawing tools give every new element automatic values so that it can
// run at once; those values are listed in the element's `guess` until the engineer enters or confirms them. The app
// shows them as "assumed", asks for them before a run, and prints them in the report.
import type { NetNode, Network, Pipe, Pump, Valve } from '../engine/types';
import { tankBase } from '../engine/tanks';
import { dutyIndex, estimateInertia, pumpRatedQ } from '../engine/hydraulics';
import { DEFAULT_FLUID, PIPE_MATERIALS, typicalWall, waveSpeed } from './catalogues';
import type { ElRef } from './edit';
import { materialRough } from './friction';

type El = NetNode | Pipe | Pump | Valve;
const LISTS = [['nodes', 'node'], ['pipes', 'pipe'], ['pumps', 'pump'], ['valves', 'valve']] as const;

export const GUESS_LABEL: Record<string, string> = {
  head: 'Water level', storage: 'Tank size', elev: 'Level of the pipe', length: 'Length (from the drawing)', diameter: 'Diameter', material: 'Material and wave speed',
  curve: 'Head curve', inertia: 'Inertia (estimated)', airValve: 'Air valve size', sav: 'Anticipator valve (from the file)', relief: 'Relief valve (from the file)', outlet: 'Burst disc (from the file)', group: 'Pump group (from the file)', turbine: 'Turbine (from the file)', headSchedule: 'Changing head (from the file)', flowSchedule: 'Changing flow (from the file)',
};

export interface Assumption { ref: ElRef; key: string; label: string }
export function assumptions(net: Network): Assumption[] {
  return LISTS.flatMap(([list, type]) => (net[list] as El[]).flatMap((e) => (e.guess ?? []).map((key) => ({ ref: { type, id: e.id }, key, label: type === 'node' && key === 'elev' && (e as NetNode).kind === 'reservoir' ? 'Bottom level' : GUESS_LABEL[key] ?? key }))));
}
export const countAssumed = (net: Network) => LISTS.reduce((s, [list]) => s + (net[list] as El[]).reduce((k, e) => k + (e.guess?.length ?? 0), 0), 0);
export const isAssumed = (e: { guess?: string[] } | undefined, key: string) => !!e?.guess?.includes(key);

/** Wave speed of a pipe from its material, size and wall (restrained, the project's liquid); null without a material. */
export function catalogueWaveSpeed(net: Network, p: Pipe): number | null {
  const m = PIPE_MATERIALS.find((x) => x.name === p.material);
  if (!m) return null;
  const fluid = net.settings.fluid ?? DEFAULT_FLUID;
  const e = p.wall ? p.wall / 1000 : typicalWall(m, p.diameter);
  return Math.round(waveSpeed({ D: p.diameter, e, E: m.E, nu: m.poisson, K: fluid.bulkModulus ?? 2.19, rho: fluid.density, restraint: 'anchoredJoints' }));
}

/** The engineer agrees with the assumed values (all, or the ones chosen): they count as entered. */
export function confirm(net: Network, pick: (a: Assumption) => boolean = () => true): Network {
  let out = net;
  for (const [list, type] of LISTS) {
    let touched = false;
    const next = (net[list] as El[]).map((e) => {
      if (!e.guess) return e;
      const left = e.guess.filter((key) => !pick({ ref: { type, id: e.id }, key, label: '' }));
      if (left.length === e.guess.length) return e;
      touched = true;
      return { ...e, guess: left.length ? left : undefined };
    });
    if (touched) out = { ...out, [list]: next };
  }
  return out;
}

const drop = <T extends El>(e: T, keys: string[]): T => { if (!e.guess?.some((k) => keys.includes(k))) return e; const g = e.guess.filter((k) => !keys.includes(k)); return { ...e, guess: g.length ? g : undefined }; };
/** Values an edit has touched are the engineer's own from then on. */
const dropChanged = <T extends El>(m: T, was: T, keys: string[]): T => drop(m, keys.filter((k) => (m as unknown as Record<string, unknown>)[k] !== (was as unknown as Record<string, unknown>)[k]));
const has = (e: El, k: string) => !!e.guess?.includes(k);

/** After an edit: a value the edit changed is no longer assumed, and the values that follow from it are kept in step
 *  (wave speed and roughness from the material, inertia from the duty, the other side of a pump at the same level). */
export function settle(prev: Network, next: Network): Network {
  if (prev === next) return next;
  let out = next;
  // ── nodes ──
  if (next.nodes !== prev.nodes || (next.pipes !== prev.pipes && next.nodes.some((n) => n.storage?.inlet))) {
    const was = new Map(prev.nodes.map((n) => [n.id, n]));
    const levels = new Map<string, number>(); // new levels entered in this edit
    let touched = false;
    let nodes = next.nodes.map((n) => {
      const o = was.get(n.id);
      if (!o || (o === n && !n.storage?.inlet) || o.kind !== n.kind) return n;
      let m = n;
      if (n.elev !== o.elev) { m = drop(m, ['elev']); levels.set(n.id, n.elev); }
      m = dropChanged(m, o, ['sav', 'relief', 'airValve', 'outlet', 'headSchedule', 'flowSchedule']);
      // a new demand is one for the whole day, too
      if (m.dayDemand !== undefined && m.dayDemand === o.dayDemand && n.demand !== o.demand) m = { ...m, dayDemand: o.demand ? (m.dayDemand * (n.demand ?? 0)) / o.demand : undefined };
      if (n.storage && o.storage && (n.storage.diameter !== o.storage.diameter || n.storage.volumeCurve !== o.storage.volumeCurve)) m = drop(m, ['storage']);
      if (n.head !== o.head && n.kind === 'reservoir' && !(n.elev !== o.elev && has(o, 'head'))) m = drop(m, ['head']);
      if (n.kind === 'reservoir') {
        // only the water level is known: keep the bottom below it; only the bottom is known: keep water above it
        if (n.head !== o.head && has(m, 'elev')) m = { ...m, elev: Math.round((n.head! - 5) * 1000) / 1000 };
        else if (n.elev !== o.elev && has(m, 'head')) m = { ...m, head: n.elev + 5 };
      }
      // a tank has one water level: the head of its node and the level in its data go together
      if (m.kind === 'reservoir' && m.storage) {
        const base = tankBase(m);
        if (m.storage === o.storage || (m.head !== o.head && m.storage.initLevel === o.storage?.initLevel && m.storage.base === o.storage?.base)) { const l = Math.round(((m.head ?? base) - base) * 1000) / 1000; if (Math.abs(l - m.storage.initLevel) > 5e-4) m = { ...m, storage: { ...m.storage, initLevel: l, maxLevel: Math.max(m.storage.maxLevel, l), minLevel: Math.min(m.storage.minLevel, Math.max(0, l)) } }; }
        else if (Math.abs((m.head ?? NaN) - base - m.storage.initLevel) > 5e-4 || m.head === undefined) m = { ...m, head: Math.round((base + m.storage.initLevel) * 1000) / 1000 };
      }
      // the pipe that fills a tank was given another name, split or drawn again: the new one at the tank takes its place
      const fill = m.storage?.inlet?.pipe, joins = (ps: Pipe[], id: string) => ps.filter((p) => p.from === id || p.to === id);
      if (fill && next.pipes !== prev.pipes && !joins(next.pipes, n.id).some((p) => p.id === fill) && joins(prev.pipes, n.id).some((p) => p.id === fill)) { const old = new Set(joins(prev.pipes, n.id).map((p) => p.id)), now = joins(next.pipes, n.id).filter((p) => !old.has(p.id)); m = { ...m, storage: { ...m.storage!, inlet: now.length === 1 ? { ...m.storage!.inlet!, pipe: now[0].id } : undefined } }; }
      if (m !== n) touched = true;
      return m;
    });
    if (levels.size) {
      const twin = new Map<string, number>();
      for (const l of [...next.pumps, ...next.valves]) for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) if (levels.has(a) && !levels.has(b)) twin.set(b, levels.get(a)!);
      if (twin.size) nodes = nodes.map((n) => { if (!twin.has(n.id) || !has(n, 'elev') || n.kind === 'reservoir') return n; touched = true; return drop({ ...n, elev: twin.get(n.id)! }, ['elev']); });
    }
    if (touched) out = { ...out, nodes };
  }
  // ── pipes ──
  if (next.pipes !== prev.pipes) {
    const was = new Map(prev.pipes.map((p) => [p.id, p])), fr = next.settings.friction;
    let touched = false;
    const moved = next.nodes !== prev.nodes;
    const pipes = next.pipes.map((p) => {
      const o = was.get(p.id);
      if (!o || o === p) return p;
      let m = p;
      const auto = has(o, 'material') || Math.abs((catalogueWaveSpeed(prev, o) ?? NaN) - o.wavespeed) < 1.5;
      if (p.material !== o.material && p.material && p.wavespeed === o.wavespeed && auto) {
        const mat = PIPE_MATERIALS.find((x) => x.name === p.material);
        m = { ...m, wavespeed: catalogueWaveSpeed(next, m) ?? m.wavespeed, ...(mat && p.roughness === o.roughness ? { roughness: materialRough(mat, fr) } : {}) };
      } else if ((p.diameter !== o.diameter || p.wall !== o.wall) && p.wavespeed === o.wavespeed && p.material && auto) m = { ...m, wavespeed: catalogueWaveSpeed(next, m) ?? m.wavespeed };
      if (p.material !== o.material || p.wavespeed !== o.wavespeed) m = drop(m, ['material']);
      if (p.diameter !== o.diameter) m = drop(m, ['diameter']);
      if (p.length !== o.length && p.from === o.from && p.to === o.to && p.vertices === o.vertices && !moved) m = drop(m, ['length']);
      if (m !== p) touched = true;
      return m;
    });
    if (touched) out = { ...out, pipes };
  }
  // ── pumps and valves ──
  if (next.pumps !== prev.pumps) {
    const was = new Map(prev.pumps.map((p) => [p.id, p]));
    let touched = false;
    const pumps = next.pumps.map((p) => {
      const o = was.get(p.id);
      if (!o || o === p) return p;
      let m = p;
      m = dropChanged(m, o, ['group']);
      if (p.inertia !== o.inertia) m = drop(m, ['inertia']);
      if (p.curve !== o.curve || p.speed !== o.speed || p.efficiency !== o.efficiency) {
        if (p.curve !== o.curve) m = drop(m, ['curve']);
        if (has(m, 'inertia')) { const q = pumpRatedQ(m), h = m.curve[dutyIndex(m)]?.[1] ?? 0, est = estimateInertia((998.2 * 9.80665 * q * h) / Math.max(m.efficiency, 0.05) / 1000, m.speed); if (est > 0 && Number.isFinite(est)) m = { ...m, inertia: +est.toPrecision(3) }; }
      }
      if (m !== p) touched = true;
      return m;
    });
    if (touched) out = { ...out, pumps };
  }
  if (next.valves !== prev.valves) {
    const was = new Map(prev.valves.map((v) => [v.id, v]));
    let touched = false;
    const valves = next.valves.map((v) => { const o = was.get(v.id); if (!o || o === v) return v; const m = dropChanged(v, o, ['diameter', 'turbine']); if (m !== v) touched = true; return m; });
    if (touched) out = { ...out, valves };
  }
  return out;
}

/** Head curve from a duty point: shut-off at 133 % of the duty head, run-out at 150 % of the flow. */
export const dutyCurve = (q: number, h: number): [number, number][] => [[0, +((4 / 3) * h).toFixed(3)], [q, h], [+(1.5 * q).toFixed(5), +((7 / 12) * h).toFixed(3)]];
