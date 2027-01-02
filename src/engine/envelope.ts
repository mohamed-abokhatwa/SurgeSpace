// The envelopes of several runs of one model, held together: the worst of them at every point.
import type { PipeEnvelope, TransientResult } from './transient';

/** The parts of a run that say how high and how low the pressure went. */
export type Kept = Pick<TransientResult, 'envelopes' | 'nodeMax' | 'nodeMin' | 'dt'>;

export const extremes = (r: Pick<TransientResult, 'envelopes'>) => { let high = -Infinity, low = Infinity; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { high = Math.max(high, e.hMax[i] - e.z[i]); low = Math.min(low, e.hMin[i] - e.z[i]); } return { high, low }; };

/** A value along a pipe at the distance x. */
export const at = (s: ArrayLike<number>, v: ArrayLike<number>, x: number) => { if (s.length < 2) return v[0]; let i = 1; while (i < s.length - 1 && s[i] < x) i++; const d = s[i] - s[i - 1]; return d > 0 ? v[i - 1] + ((v[i] - v[i - 1]) * Math.min(1, Math.max(0, (x - s[i - 1]) / d))) : v[i]; };

const copy = (e: PipeEnvelope): PipeEnvelope => ({ ...e, hMax: e.hMax.slice(), hMin: e.hMin.slice(), tMax: e.tMax.slice(), tMin: e.tMin.slice(), cavMax: e.cavMax.slice() });
/** The same result with envelopes of its own, free to be widened. */
export const withOwnEnvelopes = (r: TransientResult): TransientResult => ({ ...r, envelopes: r.envelopes.map(copy), nodeMax: { ...r.nodeMax }, nodeMin: { ...r.nodeMin }, warnings: [...r.warnings] });
/** What has to be kept of a run so that another can be widened by it. */
export const keep = (r: TransientResult): Kept => ({ envelopes: r.envelopes.map(copy), nodeMax: { ...r.nodeMax }, nodeMin: { ...r.nodeMin }, dt: r.dt });

/** Widens the envelopes of a run to hold those of other runs of the same model. */
export function widen(r: TransientResult, others: Kept[]): void {
  for (const o of others) {
    const by = new Map(o.envelopes.map((e) => [e.id, e]));
    for (const e of r.envelopes) {
      const f = by.get(e.id); if (!f) continue;
      for (let i = 0; i < e.s.length; i++) {
        const hi = at(f.s, f.hMax, e.s[i]), lo = at(f.s, f.hMin, e.s[i]), k = Math.min(f.s.length - 1, Math.round((i / Math.max(1, e.s.length - 1)) * (f.s.length - 1)));
        if (hi > e.hMax[i]) { e.hMax[i] = hi; e.tMax[i] = f.tMax[k]; } if (lo < e.hMin[i]) { e.hMin[i] = lo; e.tMin[i] = f.tMin[k]; }
      }
    }
    for (const id of Object.keys(r.nodeMax)) { if (o.nodeMax[id] > r.nodeMax[id]) r.nodeMax[id] = o.nodeMax[id]; if (o.nodeMin[id] < r.nodeMin[id]) r.nodeMin[id] = o.nodeMin[id]; }
  }
}

/** A pump that has stopped: its check valve may open again and let water through, or stay shut. Of the two runs the one with the
 *  worse pressures is shown, and its envelopes hold both. */
export function worseWay(passes: TransientResult, shut: TransientResult): TransientResult {
  const a = extremes(passes), b = extremes(shut), second = b.low < a.low - 0.05 || (b.low < a.low + 0.05 && b.high > a.high), [main, other] = second ? [shut, passes] : [passes, shut], out = withOwnEnvelopes(main);
  widen(out, [other]);
  for (const e of out.envelopes) { const f = other.envelopes.find((x) => x.id === e.id); if (f) for (let i = 0; i < e.s.length; i++) e.cavMax[i] = Math.max(e.cavMax[i], at(f.s, f.cavMax, e.s[i])); if (f?.force && e.force && Math.abs(f.force.max) > Math.abs(e.force.max)) e.force = f.force; }
  out.vessels = { ...out.vessels }; for (const [id, v] of Object.entries(other.vessels)) if (v.emptied && out.vessels[id] && !out.vessels[id].emptied) out.vessels[id] = { ...out.vessels[id], emptied: true };
  out.runtimeMs = passes.runtimeMs + shut.runtimeMs;
  out.stopped = { passed: passes.stopped?.passed ?? 0, shown: second ? 'shut' : 'passes', passes: a, shut: b };
  return out;
}
