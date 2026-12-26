// Alternatives, kept simple: the data of a model falls into a few groups (demands, pumps, protection, …), and a case can share any group
// with another case. What is shared follows its source: change the demands there and every case that shares them has the new ones. A group
// that is edited in a case becomes its own.
import type { ModelCase, NetNode, Network } from '../engine/types';

type Model = Omit<Network, 'cases' | 'activeCase'>;
type Rec = Record<string, unknown>;
export type Group = 'use' | 'demands' | 'levels' | 'pipes' | 'pumps' | 'valves' | 'state' | 'protection' | 'operations' | 'setup';
export const GROUPS: { key: Group; name: string; what: string }[] = [
  { key: 'use', name: 'What is in use', what: 'Elements and devices that work in this case' },
  { key: 'demands', name: 'Demands', what: 'Demands, their patterns, leakage' },
  { key: 'levels', name: 'Water levels and tanks', what: 'Reservoirs, tanks, their levels and sizes' },
  { key: 'pipes', name: 'Pipes', what: 'Diameters, materials, wave speeds, classes, long sections' },
  { key: 'pumps', name: 'Pumps', what: 'Curves, speeds, inertia, their valves' },
  { key: 'valves', name: 'Valves', what: 'Sizes, losses, set points' },
  { key: 'state', name: 'Before the event', what: 'Which pumps run, which pipes and valves are open' },
  { key: 'protection', name: 'Protection', what: 'Vessels, air valves, surge tanks, relief valves' },
  { key: 'operations', name: 'Operations', what: 'What happens in the run, and the controls of a day' },
  { key: 'setup', name: 'Run setup', what: 'Liquid, friction, limits, time settings, electricity' },
];
const NODE: Partial<Record<Group, string[]>> = { use: ['off', 'idle'], demands: ['demand', 'dayDemand', 'emitter', 'flowSchedule'], levels: ['head', 'storage', 'topInlet', 'headSchedule', 'surface'], protection: ['vessel', 'airValve', 'tank', 'relief', 'sav', 'outlet'] };
const LINK: Record<'pipes' | 'pumps' | 'valves', { own: Group; state: string; fixed: string[] }> = { pipes: { own: 'pipes', state: 'closed', fixed: ['id', 'from', 'to', 'vertices', 'label', 'off', 'guess', 'startFlow'] }, pumps: { own: 'pumps', state: 'on', fixed: ['id', 'from', 'to', 'label', 'off', 'guess'] }, valves: { own: 'valves', state: 'opening', fixed: ['id', 'from', 'to', 'label', 'off', 'guess'] } };
const FIELDS: Partial<Record<Group, string[]>> = { demands: ['patterns'], operations: ['event', 'extraEvents', 'controls', 'rules'], setup: ['settings', 'eps', 'tariff'] };

const copyKeys = (to: Rec, from: Rec, keys: string[]) => { let out = to; for (const k of keys) { if (JSON.stringify(to[k]) === JSON.stringify(from[k])) continue; if (out === to) out = { ...to }; if (from[k] === undefined) delete out[k]; else out[k] = structuredClone(from[k]); } return out; };

/** `to` with one group of data taken from `from`. Elements that only one of the two has are left alone. */
export function copyGroup(to: Model, from: Model, g: Group): Model {
  const out = { ...to } as unknown as Rec, map = (list: 'nodes' | 'pipes' | 'pumps' | 'valves', keysOf: (a: Rec, b: Rec) => string[]) => { const src = new Map((from[list] as unknown as Rec[]).map((x) => [x.id, x])); let touched = false; const next = (to[list] as unknown as Rec[]).map((x) => { const y = src.get(x.id); if (!y || (list === 'nodes' && x.kind !== y.kind)) return x; const z = copyKeys(x, y, keysOf(x, y)); if (z !== x) touched = true; return z; }); if (touched) out[list] = next; };
  const nk = NODE[g]; if (nk || g === 'demands' || g === 'levels') map('nodes', (x) => [...(nk ?? []), ...((g === 'demands' && x.kind === 'junction') || (g === 'levels' && x.kind === 'reservoir') ? ['pattern'] : [])]);
  for (const l of ['pipes', 'pumps', 'valves'] as const) { const L = LINK[l]; if (g === L.own) map(l, (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !L.fixed.includes(k) && k !== L.state)); else if (g === 'state') map(l, () => [L.state]); else if (g === 'use') map(l, () => ['off']); }
  for (const f of FIELDS[g] ?? []) { const z = copyKeys(out, from as unknown as Rec, [f]); if (z !== out) Object.assign(out, { [f]: z[f] }); if (z[f] === undefined) delete out[f]; }
  return out as unknown as Model;
}
/** Do two models hold the same data in a group? */
export const sameGroup = (a: Model, b: Model, g: Group) => copyGroup(a, b, g) === a || JSON.stringify(copyGroup(a, b, g)) === JSON.stringify(a);

/** Cases with what they share taken from its source (a source may share the same group with a third case). */
export function shareGroups(cases: ModelCase[]): ModelCase[] {
  if (!cases.some((c) => c.share && Object.keys(c.share).length)) return cases;
  const by = new Map(cases.map((c) => [c.id, c])), origin = (id: string, g: Group): ModelCase | undefined => { const seen = new Set<string>(); let c = by.get(id); while (c?.share?.[g] && !seen.has(c.id)) { seen.add(c.id); const n = by.get(c.share[g]!); if (!n) break; c = n; } return c; };
  return cases.map((c) => { if (!c.share) return c; let m = c.model; for (const [g, id] of Object.entries(c.share) as [Group, string][]) { const s = id ? origin(id, g) : undefined; if (s && s.id !== c.id) m = copyGroup(m, s.model, g); } return m === c.model ? c : { ...c, model: m }; });
}
/** After an edit in a case: a shared group that no longer agrees with its source is the case's own from now on. */
export function ownWhatChanged(c: ModelCase, cases: ModelCase[]): ModelCase {
  if (!c.share) return c; const by = new Map(cases.map((x) => [x.id, x])), share: Partial<Record<Group, string>> = {};
  for (const [g, id] of Object.entries(c.share) as [Group, string][]) { const s = by.get(id); if (s && sameGroup(c.model, s.model, g)) share[g] = id; }
  return { ...c, share: Object.keys(share).length ? share : undefined };
}
/** Groups of a case that hold the same data as another case, for the table of cases. */
export const groupsLike = (a: Model, b: Model) => GROUPS.filter((g) => sameGroup(a, b, g.key)).map((g) => g.key);
export type { NetNode };
