// The highest and lowest heads another program found for the same model, read from the text report it keeps next to the model
// (the table of extreme heads for pipes), and the comparison with a run of this one.
import type { TransientResult } from '../engine/transient';

/** Per pipe: [share of the length, steady, highest, lowest head, m]. */
export interface OtherResults { file: string; pipes: Record<string, [number, number, number, number][]> }

export function readExtremes(text: string, file: string): OtherResults {
  const a = text.search(/Extreme Heads for Pipes/i); if (a < 0) throw new Error('This report has no table of extreme heads for pipes.');
  let b = text.indexOf('***', a + 40); if (b < 0) b = text.length;
  const part = text.slice(a, b), ft = /\(ft\)/i.test(part.slice(0, 600)) ? 0.3048 : 1, raw = new Map<string, number[][]>();
  for (const l of part.split(/\r?\n/)) {
    const m = l.match(/^\+?\s*\d*\s*(\S.*?):(.*?)\s((?:\s*-?\d+(?:\.\d+)?(?:\*)?){5,})/); if (!m) continue;
    // the name of the end point may hold numbers of its own: the last five before the volume are ours
    const nums = l.trim().split(/\s+/), k = nums.findIndex((_, i) => i > 0 && nums.slice(i, i + 5).length === 5 && nums.slice(i, i + 5).every((x) => /^-?\d+\.\d+\*?$/.test(x))); if (k < 0) continue;
    const [s, , h0, hi, lo] = nums.slice(k, k + 5).map((x) => parseFloat(x) * ft), id = m[1].trim(); raw.set(id, [...(raw.get(id) ?? []), [s, h0, hi, lo]]);
  }
  if (!raw.size) throw new Error('The table of extreme heads could not be read.');
  const pipes: OtherResults['pipes'] = {};
  for (const [id, rows] of raw) { const L = rows[rows.length - 1][0] || 1, step = Math.max(1, Math.ceil(rows.length / 24)); pipes[id] = rows.filter((_, i) => i % step === 0 || i === rows.length - 1).map(([s, ...h]) => [+(s / L).toFixed(4), ...h.map((x) => +x.toFixed(2))] as [number, number, number, number]); }
  return { file, pipes };
}

export interface Against { pipes: number; missing: number; points: number; /** Average and largest difference of the steady, highest and lowest head, m. */ steady: Gap; high: Gap; low: Gap; /** Highest and lowest pressure of the whole model: here, there. */ highest: [number, number]; lowest: [number, number] }
export interface Gap { mean: number; worst: number; at: string }
export function against(o: OtherResults, r: Pick<TransientResult, 'envelopes'>): Against | null {
  const by = new Map(r.envelopes.map((e) => [e.id.replace(/\s+/g, ''), e])), G = () => ({ sum: 0, worst: 0, at: '' }), g = [G(), G(), G()]; let n = 0, pipes = 0, missing = 0; const hi: [number, number] = [-Infinity, -Infinity], lo: [number, number] = [Infinity, Infinity];
  for (const [id, rows] of Object.entries(o.pipes)) {
    const e = by.get(id.replace(/\s+/g, '')); if (!e) { missing++; continue; } pipes++; const L = e.s[e.s.length - 1];
    for (const [f, h0, max, min] of rows) {
      const x = f * L; let i = 1; while (i < e.s.length - 1 && e.s[i] < x) i++; const w = (x - e.s[i - 1]) / Math.max(e.s[i] - e.s[i - 1], 1e-9), mix = (a: ArrayLike<number>) => a[i - 1] + (a[i] - a[i - 1]) * w, z = mix(e.z); n++;
      [mix(e.hSteady) - h0, mix(e.hMax) - max, mix(e.hMin) - min].forEach((d, k) => { g[k].sum += Math.abs(d); if (Math.abs(d) > Math.abs(g[k].worst)) { g[k].worst = d; g[k].at = `${id} @ ${Math.round(x)} m`; } });
      hi[0] = Math.max(hi[0], mix(e.hMax) - z); hi[1] = Math.max(hi[1], max - z); lo[0] = Math.min(lo[0], mix(e.hMin) - z); lo[1] = Math.min(lo[1], min - z);
    }
  }
  if (!n) return null; const f = (x: ReturnType<typeof G>): Gap => ({ mean: x.sum / n, worst: x.worst, at: x.at });
  return { pipes, missing, points: n, steady: f(g[0]), high: f(g[1]), low: f(g[2]), highest: hi, lowest: lo };
}
