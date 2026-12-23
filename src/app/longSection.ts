// Long sections drawn in CAD, read by rule: the table under a profile has a heading for each row (ground level, pipe
// invert or top level, diameter, distance) and one column of numbers at every station. The rows are found by their
// headings, the columns by the stations, and the sheets of one line are joined where they meet.
import type { DxfSummary } from './intake';
import { isStation, parseStation } from './stations';

export interface SectionPoint { ch: number; il?: number; tl?: number; gl?: number; dn?: number }
export interface SectionItem { ch: number; type: 'airValve' | 'washout'; label: string }
export interface LongSection { points: SectionPoint[]; items: SectionItem[]; sheets: number }

type T = DxfSummary['texts'][number];
const ROWS: [keyof SectionPoint, RegExp][] = [
  ['tl', /(pipe )?(top|crown|obvert)( of pipe)?( level| elev)?|\bT\.? ?O\.? ?P\b/i],
  ['il', /invert|\bI\.? ?L\.?\b|pipe (centre|center)|منسوب (قاع|محور|الراسم)/i],
  ['gl', /ground|existing|\bN?\.?G\.? ?L\.?\b|منسوب (سطح )?الأرض/i],
  ['dn', /diam|\bDN\b|القطر/i],
];
const STATION_ROW = /acc.*dist|chainage|station|cumul|\bCH\b|المحطة|المسافة التراكمية/i;
const isNum = (s: string) => /^\s*-?\d+(\.\d+)?\s*$/.test(s);

export function longSections(texts: T[]): LongSection[] {
  const t = texts.map((x) => ({ ...x, s: x.s.trim() })).filter((x) => x.s && Number.isFinite(x.x) && Number.isFinite(x.y));
  type Head = T & { row: keyof SectionPoint | 'other' };
  const heads: Head[] = t.filter((x) => x.s.length < 60 && !isNum(x.s) && !isStation(x.s)).flatMap((x): Head[] => {
    if (STATION_ROW.test(x.s)) return [{ ...x, row: 'ch' }];
    if (/slope|depth|cover|^distance|gradient/i.test(x.s)) return [{ ...x, row: 'other' }];
    const r = ROWS.find(([, re]) => re.test(x.s)); return r ? [{ ...x, row: r[0] }] : [];
  });
  // the headings of one table stand one above the other at the same x
  const tables: Head[][] = [];
  for (const h of [...heads].sort((a, b) => a.x - b.x || b.y - a.y)) {
    const g = tables[tables.length - 1], last = g?.[g.length - 1], gap = last ? last.y - h.y : 0, ref = g && g.length > 1 ? (g[0].y - last.y) / (g.length - 1) : Infinity;
    if (g && Math.abs(last.x - h.x) < 1 && gap > 0 && gap < 3 * ref && (h.row === 'other' || !g.some((q) => q.row === h.row))) g.push(h); else tables.push([h]);
  }
  const good = tables.filter((g) => g.some((h) => h.row === 'il' || h.row === 'tl') && g.length >= 2);
  const pieces: LongSection[] = [];
  for (const g of good) {
    const ys = g.map((h) => h.y).sort((a, b) => b - a), gaps = ys.slice(1).map((y, i) => ys[i] - y).filter((d) => d > 1e-6).sort((a, b) => a - b), sp = gaps[gaps.length >> 1];
    if (!sp) continue;
    const x0 = g[0].x, top = ys[0], low = ys[ys.length - 1];
    // up to the next table on the same level
    const x1 = Math.min(Infinity, ...good.filter((o) => o !== g && o[0].x > x0 + sp && Math.max(...o.map((h) => h.y)) > low - sp && Math.min(...o.map((h) => h.y)) < top + sp).map((o) => o[0].x));
    const inX = (x: T) => x.x > x0 && x.x < x1;
    const st = g.find((h) => h.row === 'ch');
    let cols = t.filter((x) => inX(x) && isStation(x.s) && (st ? Math.abs(x.y - st.y) < sp : x.y < low + sp * 0.3 && x.y > low - 2.5 * sp)).map((x) => ({ ch: parseStation(x.s, true)!, x: x.x }));
    cols = cols.filter((c) => Number.isFinite(c.ch)).sort((a, b) => a.x - b.x).filter((c, i, all) => !i || c.x - all[i - 1].x > 1e-6);
    if (cols.length < 3) continue;
    const dx = cols.slice(1).map((c, i) => c.x - cols[i].x).sort((a, b) => a - b), tol = 0.35 * dx[dx.length >> 1];
    const points: SectionPoint[] = cols.map((c) => ({ ch: c.ch }));
    for (const h of g) {
      if (h.row === 'ch' || h.row === 'other') continue;
      const vals = t.filter((x) => inX(x) && isNum(x.s) && x.y < h.y + 0.35 * sp && x.y > h.y - 0.65 * sp).map((x) => ({ x: x.x, v: Number(x.s) })).sort((a, b) => a.x - b.x);
      if (h.row === 'dn') { // a diameter is written once for a length of pipe
        const v = vals.filter((q) => q.v >= 40 && q.v <= 4000); cols.forEach((c, i) => { const b = v.reduce<{ x: number; v: number } | null>((a, q) => (!a || Math.abs(q.x - c.x) < Math.abs(a.x - c.x) ? q : a), null); if (b) points[i].dn = b.v; });
        continue;
      }
      cols.forEach((c, i) => { const b = vals.reduce<{ x: number; v: number } | null>((a, q) => (Math.abs(q.x - c.x) <= tol && (!a || Math.abs(q.x - c.x) < Math.abs(a.x - c.x)) ? q : a), null); if (b) points[i][h.row as 'il'] = b.v; });
    }
    const ok = points.filter((p) => p.il !== undefined || p.tl !== undefined);
    if (ok.length < 3) continue;
    const dir = ok[ok.length - 1].ch >= ok[0].ch ? 1 : -1;
    const run = ok.filter((p, i) => !i || (p.ch - ok[i - 1].ch) * dir > 0); // stations run one way
    if (run.length < 0.8 * ok.length) continue;
    // valves written over the profile: with their station, or above the column they stand on
    const near = 1.2 * (Math.max(...run.map((p) => p.ch)) - Math.min(...run.map((p) => p.ch))) / (run.length - 1); // one chamber, written twice
    const items: SectionItem[] = [], from = Math.min(...run.map((p) => p.ch)), to = Math.max(...run.map((p) => p.ch));
    for (const x of t) {
      const wash = /\b(W\.?V|W\.?O|D\.?V)\b|wash ?-?out|drain valve/i.test(x.s), air = /\bA\.?V\b|air valve|air release/i.test(x.s);
      if ((!wash && !air) || x.s.length > 60) continue;
      const m = /(\d+)\+(\d{1,3}(?:\.\d+)?)/.exec(x.s), at = !inX(x) || x.y < low - 3 * sp || x.y > top + 40 * sp ? null : m ? +m[1] * 1000 + +m[2] : cols.reduce((a, c) => (Math.abs(c.x - x.x) < Math.abs(a.x - x.x) ? c : a));
      const ch = typeof at === 'number' ? at : at && Math.abs(at.x - x.x) <= 3 * dx[dx.length >> 1] ? at.ch : null;
      if (ch !== null && ch >= from - 1 && ch <= to + 1 && !items.some((q) => Math.abs(q.ch - ch) < near && q.type === (wash ? 'washout' : 'airValve'))) items.push({ ch, type: wash ? 'washout' : 'airValve', label: x.s.replace(/["&;]+/g, ' ').trim() });
    }
    pieces.push({ points: run.sort((a, b) => a.ch - b.ch), items, sheets: 1 });
  }
  return joinSheets(pieces);
}

const lvl = (p: SectionPoint) => p.il ?? p.tl!;
/** Sheets that show the same stretch agree on it; sheets that follow each other meet at a station. */
function joinSheets(pieces: LongSection[]): LongSection[] {
  const out: LongSection[] = [];
  for (const p of [...pieces].sort((a, b) => b.points.length - a.points.length)) {
    const merge = (o: LongSection) => {
      const map = new Map(o.points.map((q) => [Math.round(q.ch), q]));
      for (const q of p.points) { const e = map.get(Math.round(q.ch)); map.set(Math.round(q.ch), e ? { ...q, ...e } : q); }
      o.points = [...map.values()].sort((a, b) => a.ch - b.ch); o.sheets += p.sheets;
      for (const i of p.items) if (!o.items.some((q) => q.type === i.type && Math.abs(q.ch - i.ch) < 60)) o.items.push(i);
    };
    const same = out.find((o) => { const m = new Map(o.points.map((q) => [Math.round(q.ch), lvl(q)])), both = p.points.filter((q) => m.has(Math.round(q.ch))); return both.length >= 2 && both.filter((q) => { const d = Math.abs(m.get(Math.round(q.ch))! - lvl(q)); return d < 0.3 || (d < 1.3 && (q.il === undefined) !== (o.points[0].il === undefined)); }).length >= 0.7 * both.length; });
    if (same) { merge(same); continue; }
    out.push({ ...p, points: [...p.points], items: [...p.items] });
  }
  // end to end
  for (let again = true; again;) {
    again = false;
    for (const a of out) {
      const e = a.points[a.points.length - 1], step = (e.ch - a.points[0].ch) / (a.points.length - 1);
      const m = new Map(a.points.map((q) => [Math.round(q.ch), lvl(q)]));
      const b = out.find((o) => { if (o === a) return false; const s = o.points[0], one = m.get(Math.round(s.ch)); return (s.ch > e.ch && s.ch - e.ch <= 3 * step && Math.abs(lvl(s) - lvl(e)) < 4) || (one !== undefined && s.ch === e.ch && Math.abs(one - lvl(s)) < 0.3); });
      if (b) { a.points = [...a.points, ...b.points.filter((q) => q.ch > e.ch)]; a.items.push(...b.items); a.sheets += b.sheets; out.splice(out.indexOf(b), 1); again = true; break; }
    }
  }
  for (const o of out) o.items.sort((a, b) => a.ch - b.ch);
  // an older version of a stretch that a longer section already shows is left out
  const span = (o: LongSection) => o.points[o.points.length - 1].ch - o.points[0].ch;
  const keep = out.filter((o) => !out.some((q) => q !== o && span(q) > 3 * span(o) && q.points[0].ch <= o.points[0].ch && q.points[q.points.length - 1].ch >= o.points[o.points.length - 1].ch && q.sheets > o.sheets && o.points[0].ch > 0));
  return keep.sort((a, b) => b.points[b.points.length - 1].ch - b.points[0].ch - (a.points[a.points.length - 1].ch - a.points[0].ch));
}
