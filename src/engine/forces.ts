// Axial force in a straight pipe section over time, for anchors, supports and stress analysis: while a wave passes, the
// pressure at the two ends of the section differs and pushes it along its axis, F = ρ g A (h₁ − h₂).
import { RHO, G, area, type Network } from './types';
import type { TransientResult } from './transient';

export interface ForceHistory { id: string; from: number; to: number; t: Float64Array; f: Float64Array; steady: number; max: number; tMax: number }

/** Force history of every straight section of a pipe (between its bends), in kN. */
export function forceSections(net: Network, r: TransientResult, id: string): ForceHistory[] {
  const p = net.pipes.find((x) => x.id === id), s = r.frameSamples[id], H = r.frameHeads[id], e = r.envelopes.find((x) => x.id === id);
  if (!p || !s || !H || !e || s.length < 2) return [];
  const ns = s.length, nf = r.times.length, k = (RHO * G * area(p.diameter)) / 1000;
  const near = (x: number) => { let i = 0; for (let j = 1; j < ns; j++) if (Math.abs(s[j] - x) < Math.abs(s[i] - x)) i = j; return i; };
  const z = (x: number) => { let i = 0; for (let j = 1; j < e.s.length; j++) if (Math.abs(e.s[j] - x) < Math.abs(e.s[i] - x)) i = j; return e.z[i]; };
  const cuts = [...new Set([0, ...(p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).map((q) => near(q.s)), ns - 1])].sort((a, b) => a - b);
  const out: ForceHistory[] = [];
  for (let c = 1; c < cuts.length; c++) {
    const i = cuts[c - 1], j = cuts[c], zi = z(s[i]), zj = z(s[j]), f = new Float64Array(nf);
    let max = 0, tMax = 0;
    for (let q = 0; q < nf; q++) { f[q] = k * ((H[q * ns + i] - zi) - (H[q * ns + j] - zj)); if (Math.abs(f[q]) > Math.abs(max)) { max = f[q]; tMax = r.times[q]; } }
    out.push({ id, from: s[i], to: s[j], t: r.times, f, steady: f[0], max, tMax });
  }
  return out;
}
/** The section of the pipe where the force changes most from its steady value. */
export function forceHistory(net: Network, r: TransientResult, id: string): ForceHistory | null {
  const d = (h: ForceHistory) => { let m = 0; for (const v of h.f) m = Math.max(m, Math.abs(v - h.steady)); return m; };
  return forceSections(net, r, id).reduce<ForceHistory | null>((b, h) => (!b || d(h) > d(b) ? h : b), null);
}

/** Amplitude spectrum of the changing part of a force (or any history): what the supports would feel at each
 *  frequency. Evenly resampled, Hann window, radix-2 transform. Amplitudes are those of the sine at that frequency. */
export function spectrum(t: ArrayLike<number>, y: ArrayLike<number>, t0 = 0): { hz: number[]; amp: number[] } {
  const a = Array.prototype.findIndex.call(t, (v: number) => v >= t0), i0 = Math.max(0, a), N0 = t.length - i0;
  if (N0 < 16) return { hz: [], amp: [] };
  const n = 2 ** Math.floor(Math.log2(Math.min(N0, 8192))), T = t[t.length - 1] - t[i0], dt = T / n;
  const re = new Float64Array(n), im = new Float64Array(n);
  let k = i0, mean = 0;
  for (let i = 0; i < n; i++) { const x = t[i0] + i * dt; while (k < t.length - 2 && t[k + 1] < x) k++; const w = (x - t[k]) / Math.max(t[k + 1] - t[k], 1e-12); re[i] = y[k] + (y[k + 1] - y[k]) * w; mean += re[i] / n; }
  for (let i = 0; i < n; i++) re[i] = (re[i] - mean) * (1 - Math.cos((2 * Math.PI * i) / n)); // Hann, mean gain 1
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let j = 0; j < len / 2; j++) { const p = i + j, q = p + len / 2, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; const c2 = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = c2; } }
  }
  const hz: number[] = [], amp: number[] = [];
  for (let i = 1; i < n / 2; i++) { hz.push(i / T); amp.push((2 * Math.hypot(re[i], im[i])) / n); }
  return { hz, amp };
}
