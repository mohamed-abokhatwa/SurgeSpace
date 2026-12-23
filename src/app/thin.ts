/** Thin a long series for drawing without losing its peaks: in each of `buckets` equal groups of points keep the first,
 *  the lowest and the highest, in order. (Taking every n-th point drops the sharp peaks a surge study is about.) */
export function thin(ys: ArrayLike<number>, buckets: number): number[] {
  const n = ys.length, out: number[] = [];
  if (n <= buckets * 3 || buckets < 1) { for (let i = 0; i < n; i++) out.push(i); return out; }
  for (let b = 0; b < buckets; b++) {
    const i0 = Math.floor((b * n) / buckets), i1 = Math.floor(((b + 1) * n) / buckets);
    let lo = i0, hi = i0;
    for (let i = i0; i < i1; i++) { if (ys[i] < ys[lo] || !Number.isFinite(ys[lo])) lo = i; if (ys[i] > ys[hi] || !Number.isFinite(ys[hi])) hi = i; }
    for (const i of [...new Set([i0, lo, hi])].sort((p, q) => p - q)) out.push(i);
  }
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}
