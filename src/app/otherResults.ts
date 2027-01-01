// The highest and lowest heads another program found for the same model, read from the text report it keeps next to the model
// (the table of extreme heads for pipes), and the comparison with a run of this one.
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';

/** Per pipe: [share of the length, steady, highest, lowest head, m]. */
export interface OtherResults { file: string; pipes: Record<string, [number, number, number, number][]> }

export function readExtremes(text: string, file: string): OtherResults {
  const a = text.search(/Extreme Heads for Pipes/i); if (a < 0) throw new Error('This report has no table of extreme heads for pipes.');
  let b = text.indexOf('***', a + 40); if (b < 0) b = text.length;
  const part = text.slice(a, b), ft = /\(ft\)/i.test(part.slice(0, 600)) ? 0.3048 : 1, raw = new Map<string, number[][]>();
  // the points of a pipe stand at equal distances, so their order gives their place: long point names run into the distance column, and no row may be lost: the volume stands there as 0.000, 93.6, 152. or 0.447E-02
  for (const l of part.split(/\r?\n/)) {
    const m = l.match(/^\+?\s*([^:]+?):.*?(-?\d+\.\d+)\s+(-?\d+\.\d+)\*?\s+(-?\d+\.\d+)\*?\s+(-?\d+\.\d+)\*?\s+[\d.]+(?:E[-+]?\d+)?\s+\d+\s+-?\d+\.\d+/i); if (!m) continue;
    const id = m[1].trim(), [, h0, hi, lo] = m.slice(2, 6).map((x) => parseFloat(x) * ft); raw.set(id, [...(raw.get(id) ?? []), [h0, hi, lo]]);
  }
  if (!raw.size) throw new Error('The table of extreme heads could not be read.');
  const pipes: OtherResults['pipes'] = {};
  for (const [id, rows] of raw) { const n = Math.max(rows.length - 1, 1), step = Math.max(1, Math.ceil(rows.length / 24)); pipes[id] = rows.map((h, i) => [i / n, ...h]).filter((_, i) => i % step === 0 || i === rows.length - 1).map(([s, ...h]) => [+s.toFixed(4), ...h.map((x) => +x.toFixed(2))] as [number, number, number, number]); }
  return { file, pipes };
}

export interface Against { pipes: number; missing: number; points: number; /** Average and largest difference of the steady, highest and lowest head, m. */ steady: Gap; high: Gap; low: Gap; /** Highest and lowest pressure of the whole model: here, there. */ highest: [number, number]; lowest: [number, number] }
export interface Gap { mean: number; worst: number; at: string }
export function against(o: OtherResults, r: Pick<TransientResult, 'envelopes'>): Against | null {
  const by = new Map(r.envelopes.map((e) => [e.id.replace(/\s+/g, ''), e])), G = () => ({ sum: 0, worst: 0, at: '' }), g = [G(), G(), G()]; let n = 0, pipes = 0, missing = 0; const hi: [number, number] = [-Infinity, -Infinity], lo: [number, number] = [Infinity, Infinity];
  for (const [id, rows] of Object.entries(o.pipes)) {
    const e = by.get(id.replace(/\s+/g, '')); if (!e) { missing++; continue; } pipes++; const L = e.s[e.s.length - 1];
    const own = (f: number, a: ArrayLike<number>) => { const x = f * L; let i = 1; while (i < e.s.length - 1 && e.s[i] < x) i++; return a[i - 1] + ((a[i] - a[i - 1]) * (x - e.s[i - 1])) / Math.max(e.s[i] - e.s[i - 1], 1e-9); };
    for (const [k, [f, h0, max, min]] of rows.entries()) {
      // the end of a pipe at a pump or valve may carry the head of its far side: a jump the pipe itself cannot have. Its neighbour is compared
      const next = k === 0 ? rows[1] : k === rows.length - 1 ? rows[k - 1] : undefined;
      if (next && rows.length > 2 && ([[e.hSteady, h0, next[1]], [e.hMax, max, next[2]], [e.hMin, min, next[3]]] as const).some(([a, here, there]) => Math.abs(here - there - (own(f, a) - own(next[0], a))) > 3)) continue;
      const x = f * L; let i = 1; while (i < e.s.length - 1 && e.s[i] < x) i++; const w = (x - e.s[i - 1]) / Math.max(e.s[i] - e.s[i - 1], 1e-9), mix = (a: ArrayLike<number>) => a[i - 1] + (a[i] - a[i - 1]) * w, z = mix(e.z); n++;
      [mix(e.hSteady) - h0, mix(e.hMax) - max, mix(e.hMin) - min].forEach((d, k) => { g[k].sum += Math.abs(d); if (Math.abs(d) > Math.abs(g[k].worst)) { g[k].worst = d; g[k].at = `${id} @ ${Math.round(x)} m`; } });
      hi[0] = Math.max(hi[0], mix(e.hMax) - z); hi[1] = Math.max(hi[1], max - z); lo[0] = Math.min(lo[0], mix(e.hMin) - z); lo[1] = Math.min(lo[1], min - z);
    }
  }
  if (!n) return null; const f = (x: ReturnType<typeof G>): Gap => ({ mean: x.sum / n, worst: x.worst, at: x.at });
  return { pipes, missing, points: n, steady: f(g[0]), high: f(g[1]), low: f(g[2]), highest: hi, lowest: lo };
}

export const sameResults = (a: Against): boolean => Math.abs(a.highest[0] - a.highest[1]) < Math.max(2, 0.04 * Math.abs(a.highest[1])) && Math.abs(a.lowest[0] - a.lowest[1]) < 1.5 && a.high.mean < 2 && a.low.mean < 2;
/** What usually sets two programs apart on a model like this one, when their results differ. */
export function whyApart(net: Pick<Network, 'pipes'>, a: Against): { text: string; detail?: string }[] {
  const out: { text: string; detail?: string }[] = [], short = net.pipes.filter((p) => !p.closed && p.length / Math.max(p.wavespeed, 1) < 0.004).sort((p, q) => p.length - q.length);
  if (short.length) out.push({ text: 'Very short pipes: a program that works with a longer time step gives them another wave speed, and they then swallow the waves like a vessel. Look for a warning about adjusted wave speeds in its report', detail: `${short.slice(0, 3).map((p) => `${p.id} (${+p.length.toFixed(2)} m)`).join(', ')}${short.length > 3 ? ` (${short.length})` : ''}` });
  if (Math.min(...a.lowest) < -9.3) out.push({ text: 'Water columns part here. The spikes when they meet again depend on the method and the time step: two sound programs can differ by tens of metres' });
  return out;
}
