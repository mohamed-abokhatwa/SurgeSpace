// Every scenario of a Bentley model file as a case: one drawing that holds the elements of all of them, and in each case those it works
// with. What a scenario leaves out stays on the drawing, out of use.
import type { ModelCase, Network } from '../engine/types';
import { diffModel } from './cases';
import { importModelDb } from './modelDb';

export interface AllScenarios { network: Network; notes: string[]; cases: number; failed: string[] }
type Lists = 'nodes' | 'pipes' | 'pumps' | 'valves';

/** `open`: the scenario to show first (default: the one the importer would take). */
export function importScenarios(data: Uint8Array, name: string, o: { open?: number; time?: number; said?: (done: number, of: number) => void } = {}): AllScenarios {
  const names = new Map<string, string>(), first = importModelDb(data, name, { scenario: o.open, time: o.time, names }), got = new Map([[first.scenario, first]]), failed: string[] = [];
  first.scenarios.forEach((s, k) => { if (!got.has(s.id)) try { got.set(s.id, importModelDb(data, name, { scenario: s.id, time: o.time, names })); } catch (e) { failed.push(`${s.label}: ${(e as Error).message}`); } o.said?.(k + 1, first.scenarios.length); });
  const order = first.scenarios.filter((s) => got.has(s.id)), up = (id: number) => order.find((s) => s.id === id)?.parent;
  // a parent stands before the cases that build on it
  const depth = (id: number) => { let d = 0, x = up(id); while (x && got.has(x) && d < 50) { d++; x = up(x); } return d; }, sorted = [...order].sort((a, b) => depth(a.id) - depth(b.id));
  const lists: Lists[] = ['nodes', 'pipes', 'pumps', 'valves'], from = (id: number, l: Lists) => got.get(id)!.network[l] as { id: string }[];
  // elements missing in a scenario: as its nearest relative has them, else as anyone has them
  const whole = new Map<Lists, string[]>(lists.map((l) => { const seen = new Set<string>(), all: string[] = []; for (const s of [{ id: first.scenario }, ...sorted]) for (const x of from(s.id, l)) if (!seen.has(x.id)) { seen.add(x.id); all.push(x.id); } return [l, all]; }));
  const cases: ModelCase[] = [];
  for (const s of sorted) {
    const n = got.get(s.id)!.network, line = [s.id]; for (let x = up(s.id); x && got.has(x) && line.length < 50; x = up(x)) line.push(x); for (const q of sorted) if (!line.includes(q.id)) line.push(q.id);
    const { cases: _c, activeCase: _a, ...plain } = n, model = { ...plain } as ModelCase['model']; void _c; void _a;
    for (const l of lists) { const maps = line.map((id) => new Map(from(id, l).map((x) => [x.id, x]))); (model as unknown as Record<string, unknown>)[l] = whole.get(l)!.map((id) => { const own = maps[0].get(id); return own ?? { ...maps.find((m) => m.has(id))!.get(id)!, off: true, guess: undefined }; }); }
    const p = up(s.id), parent = p !== undefined ? cases.find((c) => c.id === `s${p}`) : undefined;
    cases.push({ id: `s${s.id}`, name: s.label, model, ...(parent ? { parent: parent.id, diff: diffModel(parent.model, model) } : {}) });
  }
  const shown = cases.find((c) => c.id === `s${first.scenario}`) ?? cases[0], off = (c: ModelCase) => lists.reduce((q, l) => q + (c.model[l] as { off?: boolean }[]).filter((x) => x.off).length, 0), left = cases.filter((c) => off(c)).length;
  const notes = [...first.notes.filter((x) => !/^The file holds \d+ scenarios/.test(x)), `${cases.length} scenarios of the file were opened as cases (Operate, Cases): ${cases.slice(0, 8).map((c) => c.name).join(', ')}${cases.length > 8 ? ` and ${cases.length - 8} more` : ''}. "${shown.name}" is shown; the notes above are about it.${left ? ` What a scenario does not use stays on the drawing, out of use (${left} of them leave something out).` : ''}`, ...failed.map((f) => `A scenario could not be opened. ${f}`)];
  // the receipt of every case says which scenario it is; that others lie in the file is no news any more
  const said = (x: unknown): unknown => (typeof x === 'string' ? x.replace(/^The file holds \d+ scenarios.*"(.*)" was taken\.$/, 'Scenario "$1" of the file; the others are the other cases of this project.') : Array.isArray(x) ? x.map(said) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, said(v)])) : x);
  for (const c of cases) if (c.model.receipt) { c.model = { ...c.model, receipt: said(c.model.receipt) as Network['receipt'] }; } for (const c of cases) if (c.parent) c.diff = diffModel(cases.find((q) => q.id === c.parent)!.model, c.model);
  return { network: { ...structuredClone(shown.model), cases, activeCase: shown.id } as Network, notes, cases: cases.length, failed };
}
