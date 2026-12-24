// How fine is fine enough? A smaller time step costs four times the computing for half the step, and past some point it
// changes nothing. The levels fix the fineness; the automatic one proves it: the run is repeated with half the time step
// until the highest and lowest pressures stop moving, and the last change is what the answer can still be wrong by.
import { gridOf, runSettled, runTransient, type GridInfo, type RunOptions, type TransientResult } from './transient';
import type { Network, Settings } from './types';

export type AccuracyLevel = NonNullable<Settings['accuracy']>;
export interface AccuracyRow { dt: number; points: number; high: number; low: number; ms: number }
export interface AccuracyReport {
  level: AccuracyLevel;
  /** One row per time step tried, coarse to fine; the last is the result shown. */
  rows: AccuracyRow[];
  /** Change of the highest and lowest pressure from the last halving, m, and the largest change of the extremes at any point. */
  change?: { high: number; low: number; anywhere: number };
  target: number;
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

/** The run a user asks for: its length chosen by the watch, its fineness by the level. */
export function runChecked(net0: Network, opt: RunOptions = {}, say?: (m: string) => void): TransientResult {
  const level = levelOf(net0.settings), target = net0.settings.accuracyTarget ?? 1, { net, opt: lo } = atLevel(net0, level), o = { ...opt, ...lo };
  const row = (r: TransientResult): AccuracyRow => ({ dt: r.dt, points: r.grid?.points ?? 0, ...extremes(r), ms: r.runtimeMs });
  if (level !== 'auto' || net.settings.engine === 'rigid') {
    const r = runSettled(net, o);
    r.accuracy = { level, rows: [row(r)], target, note: net.settings.engine === 'rigid' ? 'rigid columns have no wave to refine' : 'one run at this level; Automatic compares it with half the time step' };
    return r;
  }
  const budget = (net.settings.accuracyTime ?? 30) * 1000;
  // first alone, for its length and its cost
  const g = gridOf(net, o), heavy = 4.5 * ((g.points * (net.settings.duration / g.dt)) / 12500) > budget; // too large to be repeated: its frames are kept at once
  const first = runSettled(net, heavy ? o : { ...o, envelopeOnly: true }), rows = [row(first)], watch = first.settle?.watch, D = Math.max(net.settings.duration, watch ? watch.at : 0);
  // the finer runs need not repeat the long quiet end: they go a third past the last change of the extremes
  const calm = watch?.pending.length === 0 ? Math.min(D, Math.max(net.settings.duration, watch.calm * 1.35 + 5)) : D;
  const run = { ...net, settings: { ...net.settings, duration: Math.ceil((calm - 1e-9) / 5) * 5 } };
  let last = first, change: AccuracyReport['change'], spent = first.runtimeMs, note: string | undefined;
  for (let k = 1; k <= 4; k++) {
    const cost = 3.5 * last.runtimeMs * (k === 1 ? run.settings.duration / D : 1);
    if (spent + cost > budget) { note = `halving the time step again would take about ${dur(cost)}`; break; }
    say?.(`Checking with half the time step (${(last.dt / 2).toPrecision(2)} s)…`);
    const r = runTransient(run, { ...o, dtMax: last.dt / 2, exact: undefined }); spent += r.runtimeMs; rows.push(row(r));
    const a = extremes(last), b = extremes(r); change = { high: Math.abs(a.high - b.high), low: Math.abs(a.low - b.low), anywhere: envelopeGap(last, r) };
    last = r;
    if (Math.max(change.high, change.low) <= target) break;
  }
  const r = last === first && !heavy ? runTransient(run, o) : last;
  if (watch && r.settle) r.settle.watch = watch;
  r.runtimeMs = spent; const shown = last === first && heavy ? Math.round(first.steps * first.dt) : run.settings.duration;
  if (r !== first) r.warnings.unshift(...first.warnings.filter((w) => /^(Run lengthened|The run may|Not simulated)/.test(w)).map((w) => (/^Run lengthened/.test(w) && shown < D - 1 ? `${w} The first ${shown} s, past the last change of the extremes, were then repeated with the finer time step and are shown.` : w)));
  r.accuracy = { level, rows, change, target, ok: change ? Math.max(change.high, change.low) <= target : undefined, note };
  return r;
}
const dur = (ms: number) => (ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`);

export interface LevelPreview { level: AccuracyLevel; grid: GridInfo; seconds: number }
/** Every level on this model, before running: time step, wave speed changes, points and computing time. `rate`: point-steps
 *  a millisecond of this computer, from its last run. */
export function previewLevels(net: Network, simulated: number, rate = 15000): LevelPreview[] {
  return (['quick', 'standard', 'high', 'exact', ...(levelOf(net.settings) === 'custom' ? ['custom' as const] : [])] as AccuracyLevel[]).map((level) => { const l = atLevel(net, level), grid = gridOf(l.net, l.opt); return { level, grid, seconds: (grid.points * (simulated / grid.dt)) / rate / 1000 }; });
}
