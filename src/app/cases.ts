// Cases: named variants of the model (used by the Cases tab, the copilot and scripts).
// A case is either a root (a complete model) or a child of another case: a child keeps only what differs from its
// parent (element properties, added and removed elements, other model fields), so a change made in the parent
// flows into every child that has not changed that same property. In memory every case also carries its resolved
// model, so it can be run and compared directly; the file stores only the differences for child cases.
import type { CaseDiff, ModelCase, Network } from '../engine/types';
import { GROUPS, ownWhatChanged, shareGroups, type Group } from './alternatives';
import { clock, networkAt } from '../engine/eps';

type Model = Omit<Network, 'cases' | 'activeCase'>;
const strip = (n: Network): Model => { const { cases: _c, activeCase: _a, backdrops: _b, leftOut: _l, ...m } = n; void _c; void _a; void _b; void _l; return structuredClone(m); };
/** The project with this case open. Drawings under the model belong to the project. */
const open = (n: Network, c: ModelCase, cases: ModelCase[]): Network => ({ ...structuredClone(c.model), ...(n.backdrops ? { backdrops: n.backdrops } : {}), cases, activeCase: c.id }) as Network;
const newId = () => Math.random().toString(36).slice(2, 9);
const LISTS = ['nodes', 'pipes', 'pumps', 'valves'] as const;
type ListKey = (typeof LISTS)[number];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the child changes relative to the parent. */
export function diffModel(parent: Model, child: Model): CaseDiff {
  const d: CaseDiff = {};
  for (const k of LISTS) {
    const pa = new Map((parent[k] as { id: string }[]).map((x) => [x.id, x as unknown as Record<string, unknown>]));
    const ch = new Map((child[k] as { id: string }[]).map((x) => [x.id, x as unknown as Record<string, unknown>]));
    const changed: Record<string, Record<string, unknown>> = {}, added: unknown[] = [], removed: string[] = [];
    ch.forEach((c, id) => {
      const p = pa.get(id);
      if (!p) { added.push(c); return; }
      const props: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(p), ...Object.keys(c)])) if (!same(p[key], c[key])) props[key] = c[key] === undefined ? null : c[key];
      if (Object.keys(props).length) changed[id] = props;
    });
    pa.forEach((_p, id) => { if (!ch.has(id)) removed.push(id); });
    // the order of elements matters little, but keep the child's order when it differs
    const order = (child[k] as { id: string }[]).map((x) => x.id);
    const parentOrder = (parent[k] as { id: string }[]).map((x) => x.id).filter((id) => ch.has(id));
    const reordered = !same(order.filter((id) => pa.has(id)), parentOrder);
    if (Object.keys(changed).length || added.length || removed.length || reordered) d[k] = { ...(Object.keys(changed).length ? { changed } : {}), ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}), ...(reordered ? { order } : {}) } as CaseDiff[ListKey];
  }
  const fields: Record<string, unknown> = {};
  const pr = parent as unknown as Record<string, unknown>, cr = child as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(pr), ...Object.keys(cr)])) {
    if ((LISTS as readonly string[]).includes(key)) continue;
    if (!same(pr[key], cr[key])) fields[key] = cr[key] === undefined ? null : cr[key];
  }
  if (Object.keys(fields).length) d.fields = fields;
  return d;
}

/** The child model: the parent with the differences applied. */
export function applyDiff(parent: Model, d: CaseDiff): Model {
  const m = structuredClone(parent) as unknown as Record<string, unknown>;
  for (const k of LISTS) {
    const dk = d[k];
    if (!dk) continue;
    let list = (m[k] as Record<string, unknown>[]).filter((x) => !dk.removed?.includes(x.id as string));
    list = list.map((x) => {
      const c = dk.changed?.[x.id as string];
      if (!c) return x;
      const y = { ...x };
      for (const [key, v] of Object.entries(c)) { if (v === null) delete y[key]; else y[key] = structuredClone(v); }
      return y;
    });
    list.push(...(structuredClone(dk.added ?? []) as Record<string, unknown>[]).filter((a) => !list.some((x) => x.id === a.id)));
    if (dk.order) { const pos = new Map(dk.order.map((id, i) => [id, i])); list.sort((a, b) => (pos.get(a.id as string) ?? 1e9) - (pos.get(b.id as string) ?? 1e9)); }
    m[k] = list;
  }
  for (const [key, v] of Object.entries(d.fields ?? {})) { if (v === null) delete m[key]; else m[key] = structuredClone(v); }
  return m as unknown as Model;
}

/** How many properties a child case changes (for the Cases table). */
export function diffSize(d: CaseDiff | undefined): number {
  if (!d) return 0;
  let n = Object.keys(d.fields ?? {}).length;
  for (const k of LISTS) { const x = d[k]; if (x) n += Object.values(x.changed ?? {}).reduce((s, c) => s + Object.keys(c).length, 0) + (x.added?.length ?? 0) + (x.removed?.length ?? 0); }
  return n;
}

/** Resolve every case's model from its parent chain (parents before children; cycles and missing parents make the
 *  case a root with its last known model). */
export function resolveCases(cases: ModelCase[]): ModelCase[] {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const done = new Map<string, ModelCase>();
  const visit = (c: ModelCase, stack: Set<string>): ModelCase => {
    const hit = done.get(c.id);
    if (hit) return hit;
    let out: ModelCase = c;
    const p = c.parent ? byId.get(c.parent) : undefined;
    if (c.parent && p && !stack.has(p.id) && c.diff) {
      stack.add(c.id);
      const pr = visit(p, stack);
      out = { ...c, model: applyDiff(pr.model, c.diff) };
    } else if (c.parent && (!p || stack.has(c.parent))) {
      out = { ...c, parent: undefined, diff: undefined };
    }
    done.set(c.id, out);
    return out;
  };
  return shareGroups(cases.map((c) => visit(c, new Set())));
}

/** Make sure the project has a case list with the current model as the active case. */
export function ensureCases(n: Network): Network {
  if (n.cases?.length && n.activeCase) return n;
  const id = newId();
  return { ...n, cases: [{ id, name: 'Base', model: strip(n) }], activeCase: id };
}

/** Store the model being edited into its case slot (as differences when the case has a parent) and bring every
 *  child case up to date with its parent. */
export function syncActive(n: Network): ModelCase[] {
  const cur = strip(n);
  let cases = (n.cases ?? []).map((c) => (c.id === n.activeCase ? { ...c, model: cur } : c));
  cases = cases.map((c) => (c.id === n.activeCase ? ownWhatChanged(c, cases) : c));
  const act = cases.find((c) => c.id === n.activeCase);
  if (act?.parent) {
    const parent = resolveCases(cases).find((c) => c.id === act.parent);
    if (parent) cases = cases.map((c) => (c.id === act.id ? { ...c, diff: diffModel(parent.model, cur) } : c));
  }
  // children follow their parents, and cases what they share, except the case being edited, which is what the user sees
  return resolveCases(cases).map((c) => (c.id === n.activeCase ? { ...c, model: cur } : c));
}
export function switchCase(n: Network, id: string): Network {
  const cases = syncActive(n);
  const target = cases.find((c) => c.id === id);
  if (!target) return n;
  return open(n, target, cases);
}
/** New case from the current one. With inherit, it is a child that keeps only its own changes. */
export function addCase(n: Network, name: string, inherit = false): Network {
  const base = ensureCases(n);
  const cases = syncActive(base);
  const id = newId();
  const c: ModelCase = inherit ? { id, name, parent: base.activeCase, diff: {}, model: strip(base) } : { id, name, model: strip(base) };
  return { ...base, cases: [...cases, c], activeCase: id };
}
/** A changed copy kept as a child of the open case, which stays the open one. */
export function addDesignCase(n: Network, name: string, change: (n: Network) => Network): Network {
  const base = ensureCases(n), was = base.activeCase!;
  return switchCase(change(addCase(base, name, true)), was);
}
/** Turn a child case into a complete, independent copy. */
export function detachCase(n: Network, id: string): Network {
  const cases = syncActive(n).map((c) => (c.id === id ? { ...c, parent: undefined, diff: undefined } : c));
  return { ...n, cases };
}
/** Cases for saving: child cases keep only their differences. */
export function casesForFile(cases: ModelCase[] | undefined): ModelCase[] | undefined {
  return cases?.map((c) => (c.parent && c.diff ? ({ id: c.id, name: c.name, notes: c.notes, parent: c.parent, diff: c.diff, ...(c.share ? { share: c.share } : {}), ...(c.altNames ? { altNames: c.altNames } : {}) } as ModelCase) : c));
}
/** Share a group of data with another case, or (with no case) make it this case's own. The case need not be the one being edited. */
export function shareWith(n: Network, id: string, g: Group, from: string | null): Network {
  const cases = syncActive(n).map((c) => { if (c.id !== id) return c; const share = { ...c.share }; if (from) share[g] = from; else delete share[g]; return { ...c, share: Object.keys(share).length ? share : undefined }; });
  const next = shareGroups(cases), act = next.find((c) => c.id === n.activeCase); return act && id === n.activeCase ? open(n, act, next) : { ...n, cases: next };
}
/** A new case put together from others: each group from the case chosen for it. The groups stay shared with their sources. */
export function combineCases(n: Network, name: string, base: string, from: Partial<Record<Group, string>>): Network {
  const cases = syncActive(ensureCases(n)), b = cases.find((c) => c.id === base) ?? cases[0], id = newId(), share: Partial<Record<Group, string>> = {}; for (const g of GROUPS) { const s = from[g.key]; if (s && cases.some((c) => c.id === s)) share[g.key] = s; }
  const next = shareGroups([...cases, { id, name, model: structuredClone(b.model), ...(Object.keys(share).length ? { share } : {}) }]), act = next[next.length - 1]; return open(n, act, next);
}
/** Delete a case; its children become complete copies first. */
export function deleteCase(n: Network, id: string): Network {
  let cases = syncActive(n).map((c) => (c.parent === id ? { ...c, parent: undefined, diff: undefined } : c)).filter((c) => c.id !== id).map((c) => (c.share && Object.values(c.share).includes(id) ? { ...c, share: Object.fromEntries(Object.entries(c.share).filter(([, x]) => x !== id)) as ModelCase['share'] } : c));
  if (!cases.length) return n;
  cases = resolveCases(cases);
  if (id === n.activeCase) return open(n, cases[0], cases);
  return { ...n, cases };
}

/** A new case frozen at time t (s) of the daily operation: tank levels, demands and pump and valve states of that
 *  moment, with no patterns or controls, so they apply once. The base scenario keeps the daily data. */
export function surgeFromTime(cur: Network, t: number): Network {
  const at = networkAt(cur, t);
  const frozen = { ...at, nodes: at.nodes.map((x) => { const y = { ...x }; delete y.pattern; return y; }), patterns: undefined, controls: undefined, eps: undefined, name: `${cur.name} · surge from ${clock(t)}` };
  const withCase = addCase(cur, `Surge from ${clock(t)}`);
  return { ...frozen, cases: withCase.cases, activeCase: withCase.activeCase };
}

/** Change a scenario that need not be the one being edited. */
export function editCase(n: Network, id: string, f: (m: Network) => Network): Network {
  if (id === n.activeCase) return f(n); let cases = syncActive(n); const c = cases.find((x) => x.id === id); if (!c) return n; const model = strip(f(c.model as Network));
  cases = cases.map((x) => (x.id === id ? ownWhatChanged({ ...x, model }, cases) : x)); const me = cases.find((x) => x.id === id)!, parent = me.parent ? cases.find((x) => x.id === me.parent) : undefined; if (parent) cases = cases.map((x) => (x.id === id ? { ...x, diff: diffModel(parent.model, model) } : x));
  const next = resolveCases(cases), act = next.find((x) => x.id === n.activeCase); return act && JSON.stringify(act.model) !== JSON.stringify(strip(n)) ? open(n, act, next) : { ...n, cases: next };
}
/** Another place in the tree: the scenario keeps its data, and from now on only what differs from the new parent is its own. */
export function reparent(n: Network, id: string, parent: string | null): Network {
  const cases = syncActive(n), c = cases.find((x) => x.id === id), p = parent ? cases.find((x) => x.id === parent) : undefined; if (!c || parent === id) return n;
  for (let q = p; q; q = q.parent ? cases.find((x) => x.id === q!.parent) : undefined) if (q.id === id) return n; // not below itself
  return { ...n, cases: cases.map((x) => (x.id === id ? { ...x, parent: p?.id, diff: p ? diffModel(p.model, x.model) : undefined } : x)) };
}
