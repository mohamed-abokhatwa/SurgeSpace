// How fine is fine enough? A smaller time step costs four times the computing for half the step, and past some point it
// changes nothing. The levels fix the fineness; the automatic one proves it: the run is repeated with half the time step
// until the highest and lowest pressures stop moving, and the last change is what the answer can still be wrong by.
// Where the water boils the answer never quite stops: voids close a little earlier or later at every step, and their peaks
// jump up and down. 145 runs beside another program showed the peaks of 31 of 70 such runs still growing below 0.01 s. There
// two halvings in a row have to agree, and what is shown at every point is the worst of the three finest runs.
import { gridOf, runSettled, runTransient, type GridInfo, type RunOptions, type TransientResult } from './transient';
import { HB, HV, type Network, type Settings } from './types';

/** Water at its boiling pressure, m gauge. */
const atVapour = (p: number) => p < HV - HB + 0.15;

export type AccuracyLevel = NonNullable<Settings['accuracy']>;
export interface AccuracyRow { dt: number; points: number; high: number; low: number; ms: number }
export interface AccuracyReport {
  level: AccuracyLevel;
  /** One row per time step tried, coarse to fine; the last is the result shown. */
  rows: AccuracyRow[];
  /** Change of the highest and lowest pressure from the last halving, m, and the largest change of the extremes at any point. */
  change?: { high: number; low: number; anywhere: number };
  target: number;
  /** How many of the finest runs the envelopes shown hold (the worst of them at every point); missing: one. */
  worstOf?: number;
  /** Mean change of the envelopes along the pipes from the last halving, m. */
  typical?: number;
  /** true: proven within the target; false: still moving more than that; undefined: not checked. */
  ok?: boolean;
  /** Why it was not checked, or not taken further. */
  note?: string;
}

/** Projects of before (own limits set by hand) keep them. */
export const levelOf = (s: Settings): AccuracyLevel => s.accuracy ?? (Math.abs(s.maxAdjust - 0.005) > 1e-9 || s.timeStep ? 'custom' : 'auto');

/** The settings and options a level stands for. */
export function atLevel(net: Network, level: AccuracyLevel): { net: Network; opt: RunOptions } {
  const set = (p: Partial<Settings>): Network => ({ ...net, settings: { ...net.settings, ...p } });
  if (level === 'quick') return { net: set({ maxAdjust: 0.02 }), opt: {} };
  if (level === 'high') { const n = set({ maxAdjust: 0.001 }); return { net: n, opt: { dtMax: gridOf(set({ maxAdjust: 0.005 })).dt / 2 } }; }
  if (level === 'exact') return { net: set({ maxAdjust: Math.min(net.settings.maxAdjust, 0.005) }), opt: { exact: true } };
  if (level === 'custom') return { net, opt: net.settings.timeStep ? { dtMax: net.settings.timeStep } : {} };
  return { net: set({ maxAdjust: 0.005 }), opt: {} };
}

export const extremes = (r: Pick<TransientResult, 'envelopes'>) => { let high = -Infinity, low = Infinity; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { high = Math.max(high, e.hMax[i] - e.z[i]); low = Math.min(low, e.hMin[i] - e.z[i]); } return { high, low }; };
/** Largest difference of two envelopes at the points of the coarser one, m. */
export function envelopeGap(a: TransientResult, b: TransientResult): number {
  let w = 0; const by = new Map(b.envelopes.map((e) => [e.id, e]));
  const at = (s: ArrayLike<number>, v: ArrayLike<number>, x: number) => { let i = 1; while (i < s.length - 1 && s[i] < x) i++; const d = s[i] - s[i - 1]; return d > 0 ? v[i - 1] + ((v[i] - v[i - 1]) * (x - s[i - 1])) / d : v[i]; };
  for (const e of a.envelopes) { const f = by.get(e.id); if (f && f.s.length > 1) for (let i = 0; i < e.s.length; i++) w = Math.max(w, Math.abs(e.hMax[i] - at(f.s, f.hMax, e.s[i])), Math.abs(e.hMin[i] - at(f.s, f.hMin, e.s[i]))); }
  return w;
}

type Kept = Pick<TransientResult, 'envelopes' | 'nodeMax' | 'nodeMin' | 'dt'>;
const at = (s: ArrayLike<number>, v: ArrayLike<number>, x: number) => { if (s.length < 2) return v[0]; let i = 1; while (i < s.length - 1 && s[i] < x) i++; const d = s[i] - s[i - 1]; return d > 0 ? v[i - 1] + ((v[i] - v[i - 1]) * Math.min(1, Math.max(0, (x - s[i - 1]) / d))) : v[i]; };
/** Mean difference of two envelopes along the pipes, m. */
function envelopeDrift(a: Kept, b: Kept): number {
  const by = new Map(b.envelopes.map((e) => [e.id, e])); let sum = 0, n = 0;
  for (const e of a.envelopes) { const f = by.get(e.id); if (f) for (let i = 0; i < e.s.length; i++) { sum += Math.max(Math.abs(e.hMax[i] - at(f.s, f.hMax, e.s[i])), Math.abs(e.hMin[i] - at(f.s, f.hMin, e.s[i]))); n++; } }
  return n ? sum / n : 0;
}
/** Widens the envelopes of a run to hold those of other runs of the same model. */
function widen(r: TransientResult, others: Kept[]): void {
  for (const o of others) {
    const by = new Map(o.envelopes.map((e) => [e.id, e]));
    for (const e of r.envelopes) { const f = by.get(e.id); if (f) for (let i = 0; i < e.s.length; i++) { const hi = at(f.s, f.hMax, e.s[i]), lo = at(f.s, f.hMin, e.s[i]), k = Math.min(f.s.length - 1, Math.round((i / Math.max(1, e.s.length - 1)) * (f.s.length - 1))); if (hi > e.hMax[i]) { e.hMax[i] = hi; e.tMax[i] = f.tMax[k]; } if (lo < e.hMin[i]) { e.hMin[i] = lo; e.tMin[i] = f.tMin[k]; } } }
    for (const id of Object.keys(r.nodeMax)) { if (o.nodeMax[id] > r.nodeMax[id]) r.nodeMax[id] = o.nodeMax[id]; if (o.nodeMin[id] < r.nodeMin[id]) r.nodeMin[id] = o.nodeMin[id]; }
  }
}
/** Accepted change, m, and computing time, s, of the automatic level where the project does not set its own. */
export const TARGET = 0.5, TIME = 300;

/** The run a user asks for: its length chosen by the watch, its fineness by the level. */
export function runChecked(net0: Network, opt: RunOptions = {}, say?: (m: string) => void, /** The answer so far, complete in itself, while finer steps are still to come. */ sofar?: (r: TransientResult) => void): TransientResult {
  const level = levelOf(net0.settings), target = net0.settings.accuracyTarget ?? TARGET, { net, opt: lo } = atLevel(net0, level), o = { ...opt, ...lo };
  const row = (r: TransientResult): AccuracyRow => ({ dt: r.dt, points: r.grid?.points ?? 0, ...extremes(r), ms: r.runtimeMs });
  if (level !== 'auto' || net.settings.engine === 'rigid') {
    const r = runSettled(net, o);
    r.accuracy = { level, rows: [row(r)], target, note: net.settings.engine === 'rigid' ? 'rigid columns have no wave to refine' : 'one run at this level; Automatic compares it with half the time step' };
    return r;
  }
  const budget = (net.settings.accuracyTime ?? TIME) * 1000;
  // first alone, for its length and its cost
  const g = gridOf(net, o), heavy = 4.5 * ((g.points * (net.settings.duration / g.dt)) / 12500) > budget; // too large to be repeated: its frames are kept at once
  const first = runSettled(net, heavy ? o : { ...o, envelopeOnly: true }), rows = [row(first)], watch = first.settle?.watch, D = Math.max(net.settings.duration, watch ? watch.at : 0);
  // the finer runs need not repeat the long quiet end: they go a third past the last change of the extremes
  const calm = watch?.pending.length === 0 ? Math.min(D, Math.max(net.settings.duration, watch.calm * 1.35 + 5)) : D;
  const run = { ...net, settings: { ...net.settings, duration: Math.ceil((calm - 1e-9) / 5) * 5 } };
  let last = first, change: AccuracyReport['change'], spent = first.runtimeMs, note: string | undefined, typical: number | undefined, calmed = 0, boils = atVapour(rows[0].low);
  const kept: Kept[] = [first];
  const give = (r: TransientResult, others: Kept[]) => {
    if (!sofar) return;
    const now = { ...r, envelopes: r.envelopes.map((e) => ({ ...e, hMax: e.hMax.slice(), hMin: e.hMin.slice(), tMax: e.tMax.slice(), tMin: e.tMin.slice() })), nodeMax: { ...r.nodeMax }, nodeMin: { ...r.nodeMin }, warnings: [...r.warnings], settle: r.settle && watch ? { ...r.settle, watch } : r.settle } as TransientResult;
    widen(now, others); now.runtimeMs = spent;
    now.accuracy = { level, rows: [...rows], change, target, typical, ...(others.length ? { worstOf: others.length + 1 } : {}), ok: change ? false : undefined, note: 'you stopped it here: finer steps were still to come' }; sofar(now);
  };
  for (let k = 1; k <= (boils ? 4 : 6); k++) { // beyond four halvings boiling water only jumps, it does not settle: the worst of the last runs says more than a finer one
    const cost = 3.5 * last.runtimeMs * (k === 1 ? run.settings.duration / D : 1);
    if (spent + cost > budget) { note = `halving the time step again would take about ${dur(cost)}`; break; }
    if (k === 1 && sofar && cost > 8000) give(runTransient(run, o), []); // a slow model: its first answer can be taken while the finer one is on its way
    say?.(`Checking with half the time step (${(last.dt / 2).toPrecision(2)} s)…`);
    const r = runTransient(run, { ...o, dtMax: last.dt / 2, exact: undefined }); spent += r.runtimeMs; rows.push(row(r));
    const a = rows[rows.length - 2], b = rows[rows.length - 1]; change = { high: Math.abs(a.high - b.high), low: Math.abs(a.low - b.low), anywhere: envelopeGap(last, r) }; typical = envelopeDrift(last, r);
    last = r; kept.push({ envelopes: r.envelopes.map((e) => ({ ...e, hMax: e.hMax.slice(), hMin: e.hMin.slice() })), nodeMax: { ...r.nodeMax }, nodeMin: { ...r.nodeMin }, dt: r.dt }); boils ||= atVapour(b.low);
    calmed = Math.max(change.high, change.low, boils ? typical / 2 : Math.max(typical, change.anywhere / 2)) <= target ? calmed + 1 : 0;
    if (calmed >= (boils ? 2 : 1)) break;
    give(r, kept.slice(-3, -1));
  }
  const settled = calmed >= (boils ? 2 : 1);
  const r = last === first && !heavy ? runTransient(run, o) : last;
  if (watch && r.settle) r.settle.watch = watch;
  r.runtimeMs = spent; const shown = last === first && heavy ? Math.round(first.steps * first.dt) : run.settings.duration;
  if (r !== first) r.warnings.unshift(...first.warnings.filter((w) => /^(Run lengthened|The run may|Not simulated)/.test(w)).map((w) => (/^Run lengthened/.test(w) && shown < D - 1 ? `${w} The first ${shown} s, past the last change of the extremes, were then repeated with the finer time step and are shown.` : w)));
  const others = (boils || !settled) && kept.length > 1 ? kept.slice(-3, -1) : []; if (r === last) widen(r, others);
  r.accuracy = { level, rows, change, target, typical, ...(others.length && r === last ? { worstOf: others.length + 1 } : {}), ok: change ? settled : undefined, note };
  return r;
}
const dur = (ms: number) => (ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`);

export interface LevelPreview { level: AccuracyLevel; grid: GridInfo; seconds: number }
/** Every level on this model, before running: time step, wave speed changes, points and computing time. `rate`: point-steps
 *  a millisecond of this computer, from its last run. */
export function previewLevels(net: Network, simulated: number, rate = 15000): LevelPreview[] {
  return (['quick', 'standard', 'high', 'exact', ...(levelOf(net.settings) === 'custom' ? ['custom' as const] : [])] as AccuracyLevel[]).map((level) => { const l = atLevel(net, level), grid = gridOf(l.net, l.opt); return { level, grid, seconds: (grid.points * (simulated / grid.dt)) / rate / 1000 }; });
}
