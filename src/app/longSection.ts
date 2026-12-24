// Long sections drawn in CAD, read by rule: the table under a profile has a heading for each row (ground level, pipe
// invert or top level, diameter, distance) and one column of numbers at every station. The rows are found by their
// headings, the columns by the stations, and the sheets of one line are joined where they meet.
import type { DxfSummary } from './intake';
import { isStation, parseStation } from './stations';

export interface SectionPoint { ch: number; il?: number; tl?: number; gl?: number; dn?: number }
export interface SectionItem { ch: number; type: 'airValve' | 'washout'; label: string; dn?: number }
/** A level that cannot be right (pipe above ground, or metres off its cover), and what it was read as. */
export interface LevelFix { ch: number; what: 'pipe' | 'ground'; was: number; now: number; cover: number }
export interface LongSection { points: SectionPoint[]; items: SectionItem[]; sheets: number; fixes?: LevelFix[] }

type T = DxfSummary['texts'][number];
const ROWS: [keyof SectionPoint, RegExp][] = [
  ['tl', /(pipe )?(top|crown|obvert)( of pipe)?( level| elev)?|\bT\.? ?O\.? ?P\b/i],
  ['il', /invert|\bI\.? ?L\.?\b|pipe (centre|center)|منسوب (قاع|محور|الراسم)/i],
  ['gl', /ground|existing|\bN?\.?G\.? ?L\.?\b|منسوب (سطح )?الأرض/i],
  ['dn', /diam|\bDN\b|القطر/i],
];
const STATION_ROW = /acc.*dist|chainage|station|cumul|\bCH\b|المحطة|المسافة التراكمية/i;
const BEFORE_ZERO = /^0-\d{3}(\.\d+)?$/; // 0-311: 311 m before the zero of the line
const isNum = (s: string) => /^\s*-?\d+(\.\d+)?\s*$/.test(s);

export function longSections(texts: T[]): LongSection[] {
  // headings written flush left stand at one x; centred ones do not: read both ways, the fuller reading counts
  const a = readSections(texts, 0), b = readSections(texts, 4), size = (s: LongSection[], k: 'ch' | 'gl') => s.reduce((n, x) => n + x.points.filter((p) => p[k] !== undefined).length, 0);
  return size(b, 'ch') > 1.2 * size(a, 'ch') || (size(b, 'ch') >= size(a, 'ch') && size(b, 'gl') > size(a, 'gl')) ? b : a;
}
function readSections(texts: T[], loose: number): LongSection[] {
  const t = texts.map((x) => ({ ...x, s: x.s.trim() })).filter((x) => x.s && Number.isFinite(x.x) && Number.isFinite(x.y));
  type Head = T & { row: keyof SectionPoint | 'other' };
  const heads: Head[] = t.filter((x) => x.s.length < 60 && !isNum(x.s) && !isStation(x.s)).flatMap((x): Head[] => {
    if (STATION_ROW.test(x.s)) return [{ ...x, row: 'ch' }];
    if (/slope|depth|cover|^distance|gradient/i.test(x.s)) return [{ ...x, row: 'other' }];
    const r = ROWS.find(([, re]) => re.test(x.s)); return r ? [{ ...x, row: r[0] }] : [];
  });
  // the headings of one table stand one above the other at the same x
  const tables: Head[][] = [];
  // (drawn by hand they stand a little left or right of each other: gather by x first, then read downwards)
  const byX = [...heads].sort((p, q) => p.x - q.x), columns: Head[][] = [];
  for (const h of byX) { const c = columns[columns.length - 1], last = c?.[c.length - 1]; if (last && h.x - last.x < Math.max(1, loose * (h.h ?? 0))) c.push(h); else columns.push([h]); }
  for (const c of columns) {
    let g: Head[] | null = null;
    c.sort((p, q) => q.y - p.y);
    for (const [i, h] of c.entries()) {
      // a lone heading far above the rest is not part of the table: the distance to the next row tells
      const last = g?.[g.length - 1], gap = last ? last.y - h.y : 0, next = i + 1 < c.length ? h.y - c[i + 1].y : 0, ref = g && g.length > 1 ? (g[0].y - last!.y) / (g.length - 1) : next > 1e-6 ? next : Infinity;
      if (g && gap > 0 && gap < 3 * ref && (h.row === 'other' || !g.some((q) => q.row === h.row))) g.push(h); else tables.push((g = [h]));
    }
  }
  const pitch = (g: Head[]) => { const d = g.slice(1).map((h, i) => g[i].y - h.y).filter((v) => v > 1e-6).sort((p, q) => p - q); return d[d.length >> 1]; };
  // "ground level" and "pipe invert level" are also written on the lines of the profile itself: a table has a row of numbers beside them
  const nums = t.filter((x) => isNum(x.s));
  const usual = tables.filter((g) => g.length >= 3).map(pitch).filter((d) => d > 0).sort((p, q) => p - q), mid = usual[usual.length >> 1] ?? Infinity;
  const good = tables.filter((g) => g.length >= 2 && g.some((h) => {
    const sp = pitch(g); if (sp > 3 * mid || (h.row !== 'il' && h.row !== 'tl') || !sp) return false;
    const v = nums.filter((x) => x.x > h.x && x.x < h.x + 30 * sp && x.y < h.y + 0.35 * sp && x.y > h.y - 0.65 * sp);
    return v.some((p) => v.filter((q) => Math.abs(q.y - p.y) < 0.12 * sp).length >= 3);
  }));
  const pieces: LongSection[] = [];
  /** Sheets stand one above the other: what is written over a table is its own only up to the next table above. */
  const ceiling = (g: Head[], x0: number, xe: number, top: number, sp: number) => Math.min(top + 40 * sp, ...good.filter((o) => o !== g && Math.min(...o.map((h) => h.y)) > top + sp && o[0].x < xe && o[0].x > x0 - (xe - x0)).map((o) => Math.min(...o.map((h) => h.y)) - sp));
  for (const g of good) {
    const ys = g.map((h) => h.y).sort((a, b) => b - a), gaps = ys.slice(1).map((y, i) => ys[i] - y).filter((d) => d > 1e-6).sort((a, b) => a - b), sp = gaps[gaps.length >> 1];
    if (!sp) continue;
    const x0 = Math.max(...g.map((h) => h.x)), top = ys[0], low = ys[ys.length - 1];
    // up to the next table on the same level
    const x1 = Math.min(Infinity, ...good.filter((o) => o !== g && o[0].x > x0 + sp && Math.max(...o.map((h) => h.y)) > low - sp && Math.min(...o.map((h) => h.y)) < top + sp).map((o) => o[0].x));
    const inX = (x: T) => x.x > x0 && x.x < x1;
    const st = g.find((h) => h.row === 'ch');
    let cols = t.filter((x) => inX(x) && (isStation(x.s) || BEFORE_ZERO.test(x.s)) && (st ? Math.abs(x.y - st.y) < sp : x.y < low + sp * 0.3 && x.y > low - 2.5 * sp)).map((x) => ({ ch: parseStation(x.s, true)!, x: x.x, y: x.y }));
    cols = cols.filter((c) => Number.isFinite(c.ch)).sort((a, b) => a.x - b.x).filter((c, i, all) => !i || c.x - all[i - 1].x > 1e-6);
    if (cols.length < 3) cols = plainStations(t, g, inX, sp, x0);
    if (cols.length < 3) continue;
    const dx = cols.slice(1).map((c, i) => c.x - cols[i].x).sort((a, b) => a - b), tol = 0.35 * dx[dx.length >> 1];
    const points: SectionPoint[] = cols.map((c) => ({ ch: c.ch }));
    // the numbers of a row stand as far below their heading as the stations below theirs
    const drop = st ? st.y - med(cols.map((c) => c.y)) : NaN, off = Math.abs(drop) < sp ? drop : null;
    for (const h of g) {
      if (h.row === 'ch' || h.row === 'other') continue;
      const vals = t.filter((x) => inX(x) && isNum(x.s) && (off !== null ? Math.abs(x.y + off - h.y) < 0.35 * sp && !g.some((o) => Math.abs(x.y + off - o.y) < Math.abs(x.y + off - h.y) - 1e-6) : x.y < h.y + 0.35 * sp && x.y > h.y - 0.65 * sp)).map((x) => ({ x: x.x, v: Number(x.s) })).sort((a, b) => a.x - b.x);
      if (h.row === 'dn') { // a diameter is written once for a length of pipe
        // written level with its heading, or below it like the levels
        const flat = t.filter((x) => inX(x) && isNum(x.s) && Math.abs(x.y - h.y) < 0.12 * sp).map((x) => ({ x: x.x, v: Number(x.s) }));
        const v = (flat.length ? flat : vals).filter((q) => q.v >= 40 && q.v <= 4000); cols.forEach((c, i) => { const b = v.reduce<{ x: number; v: number } | null>((a, q) => (!a || Math.abs(q.x - c.x) < Math.abs(a.x - c.x) ? q : a), null); if (b) points[i].dn = b.v; });
        continue;
      }
      cols.forEach((c, i) => { const b = vals.reduce<{ x: number; v: number } | null>((a, q) => (Math.abs(q.x - c.x) <= tol && (!a || Math.abs(q.x - c.x) < Math.abs(a.x - c.x)) ? q : a), null); if (b) points[i][h.row as 'il'] = b.v; });
    }
    // rows of uneven height: the numbers of a row lie between its heading and the next one below
    if (points.filter((p) => p.il !== undefined || p.tl !== undefined).length < 3) for (const h of g) {
      if (h.row !== 'il' && h.row !== 'tl' && h.row !== 'gl') continue; const below = Math.max(h.y - 2 * sp, ...g.map((o) => o.y).filter((y) => y < h.y - 1e-6));
      const vals = t.filter((x) => inX(x) && isNum(x.s) && x.y <= h.y + 1e-6 && x.y > below).map((x) => ({ x: x.x, v: Number(x.s) }));
      cols.forEach((c, i) => { const b = vals.reduce<{ x: number; v: number } | null>((a, q) => (Math.abs(q.x - c.x) <= tol && (!a || Math.abs(q.x - c.x) < Math.abs(a.x - c.x)) ? q : a), null); if (b) points[i][h.row as 'il'] = b.v; });
    }
    // no row for the diameter: it may be written on the pipe itself ("PIPE INVERT LEVEL Ø600")
    if (!points.some((p) => p.dn)) {
      const on = t.filter((x) => x.x > x0 - 2 * sp && x.x < x1 && x.y < ceiling(g, x0, cols[cols.length - 1].x, top, sp) && x.y > low - 3 * sp && /pipe|invert|main|خط|ماسورة/i.test(x.s) && !/valve|chamber|محبس/i.test(x.s)).map((x) => ({ x: x.x, m: /(?:%%c|Ø|ø|Φ|\bDN ?)\s*(\d{2,4})\b/i.exec(x.s) })).filter((q) => q.m && +q.m[1] >= 40 && +q.m[1] <= 4000);
      if (on.length) cols.forEach((c, i) => { points[i].dn = +on.reduce((a, q) => (Math.abs(q.x - c.x) < Math.abs(a.x - c.x) ? q : a)).m![1]; });
    }
    const ok = points.filter((p) => p.il !== undefined || p.tl !== undefined);
    if (ok.length < 3) continue;
    const dir = ok[ok.length - 1].ch >= ok[0].ch ? 1 : -1;
    const run = ok.filter((p, i) => !i || (p.ch - ok[i - 1].ch) * dir > 0); // stations run one way
    if (run.length < 0.8 * ok.length) continue;
    // valves written over the profile: with their station, or above the column they stand on
    const near = 1.2 * (Math.max(...run.map((p) => p.ch)) - Math.min(...run.map((p) => p.ch))) / (run.length - 1); // one chamber, written twice
    const items: SectionItem[] = [], from = Math.min(...run.map((p) => p.ch)), to = Math.max(...run.map((p) => p.ch));
    // sheets stand one above the other: a label belongs to the first table below it
    const xe = cols[cols.length - 1].x, roof = ceiling(g, x0, xe, top, sp), pitchX = dx[dx.length >> 1];
    const at = new Map(cols.map((c, i) => [c.ch, points[i]]));
    for (const x of t) {
      const wash = /\b(W\.?V|W\.?O|D\.?V)\b|wash ?-?(out|valve)|drain valve/i.test(x.s), air = /\bA\.?R?\.?V\b|air valve|air release/i.test(x.s);
      if ((!wash && !air) || x.s.length > 60 || !inX(x) || x.y < low - 3 * sp || x.y > roof) continue;
      const b = /\b0-(\d{3})\b/.exec(x.s), m = /(\d+)\+(\d{1,3}(?:\.\d+)?)/.exec(x.s) ?? (b ? [b[0], '0', `-${b[1]}`] : null);
      let ch: number | null = m ? +m[1] * 1000 + +m[2] : null;
      if (ch === null) {
        // the words run along the profile and the valve stands under one end of them: an air valve at the highest station there, a washout at the lowest
        const len = x.h && !(x.rot && Math.abs(Math.sin((x.rot * Math.PI) / 180)) > 0.5) ? 0.8 * x.h * x.s.length : 0, over = cols.filter((c) => c.x >= x.x - 0.6 * pitchX && c.x <= x.x + len + 0.6 * pitchX && at.get(c.ch)?.il !== undefined || Math.abs(c.x - x.x) <= 0.5 * pitchX);
        const lev = (c: { ch: number }) => { const p = at.get(c.ch); return p?.il ?? p?.tl ?? NaN; }, known = over.filter((c) => Number.isFinite(lev(c)));
        const upright = !!x.rot && Math.abs(Math.sin((x.rot * Math.PI) / 180)) > 0.5, on = upright ? cols.filter((c) => Math.abs(c.x - x.x) < 0.15 * pitchX).sort((p, q) => Math.abs(p.x - x.x) - Math.abs(q.x - x.x))[0] : undefined; // written upright, on its station
        if (on) ch = on.ch; else if (known.length) ch = known.reduce((a, c) => ((air ? lev(c) > lev(a) : lev(c) < lev(a)) ? c : a)).ch;
        else { const c = cols.reduce((a, q) => (Math.abs(q.x - x.x) < Math.abs(a.x - x.x) ? q : a)); if (Math.abs(c.x - x.x) <= 3 * pitchX) ch = c.ch; }
      }
      const type = wash ? 'washout' as const : 'airValve' as const, dn = /(?:%%c|Ø|ø|\bDN ?|\u00d8)\s*(\d{2,4})/i.exec(x.s);
      if (ch !== null && ch >= from - 1 && ch <= to + 1 && !items.some((q) => Math.abs(q.ch - ch!) < near && q.type === type)) items.push({ ch, type, label: x.s.replace(/%%c/gi, 'Ø').replace(/["&;]+/g, ' ').trim(), ...(dn ? { dn: +dn[1] } : {}) });
    }
    pieces.push({ points: run.map((p) => ({ ...p, ch: Math.round(p.ch * 1000) / 1000 })).sort((a, b) => a.ch - b.ch), items, sheets: 1 });
  }
  return joinSheets(pieces).map(mendLevels);
}

/** Stations written as plain metres in a row called distance, often with the lengths between them in the same row: the ones that
 *  grow along the sheet at the scale of the drawing are the stations. */
function plainStations(t: T[], g: { s: string; y: number; row: string }[], inX: (x: T) => boolean, sp: number, x0: number): { ch: number; x: number; y: number }[] {
  const h = g.find((q) => (q.row === 'ch' || q.row === 'other') && /dist|station|chain|المسافة|المحطة/i.test(q.s)); if (!h) return [];
  const row = t.filter((x) => inX(x) && x.x > x0 && isNum(x.s) && x.y < h.y + 0.5 * sp && x.y > h.y - 0.7 * sp).map((x) => ({ ch: Number(x.s), x: x.x, y: x.y, up: Math.abs(Math.sin(((x.rot ?? 0) * Math.PI) / 180)) > 0.5 }));
  let best: typeof row = [];
  for (const up of [true, false]) {
    const v = row.filter((q) => q.up === up).sort((a, b) => a.x - b.x).filter((q, i, all) => !i || q.x - all[i - 1].x > 1e-6); if (v.length < 4) continue;
    const step = v.slice(1).map((q, i) => (q.ch - v[i].ch) / (q.x - v[i].x)), k = med(step); if (!(k > 0) || step.filter((q) => Math.abs(q / k - 1) < 0.1).length < 0.6 * step.length) continue;
    const b = med(v.map((q) => q.ch - k * q.x)), on = v.filter((q) => Math.abs(q.ch - k * q.x - b) < 0.03 * k * (v[v.length - 1].x - v[0].x)).filter((q, i, all) => !i || q.ch > all[i - 1].ch); // a length written among them does not lie on the scale
    if (on.length >= 0.7 * v.length && on.length > best.length) best = on;
  }
  return best;
}

const med = (v: number[]) => { const a = [...v].sort((x, y) => x - y); return a[a.length >> 1]; };
/** Typing errors in the levels: over one to three stations the cover jumps by metres while the stations before and after
 *  agree. The row that left its own line is the wrong one; a slip of one digit (673.34 written 683.34) is put right,
 *  anything else is taken between the neighbours. Every change is reported. */
export function mendLevels(s: LongSection): LongSection {
  const P = s.points.map((p) => ({ ...p })), key = (p: SectionPoint) => (p.il !== undefined ? 'il' : 'tl') as 'il' | 'tl', cov = (p: SectionPoint) => (p.gl === undefined ? NaN : p.gl - p[key(p)]!);
  const fixes: LevelFix[] = [], around = (i: number) => { const v: number[] = []; for (let k = Math.max(0, i - 10); k <= Math.min(P.length - 1, i + 10); k++) { const c = cov(s.points[k]); if (Number.isFinite(c)) v.push(c); } return v.length >= 7 ? med(v) : NaN; };
  const bad = P.map((p, i) => { const c = cov(p), m = around(i); return Number.isFinite(c) && Number.isFinite(m) && (Math.abs(c - m) > 6 || (c < 0 && Math.abs(c - m) > 3)); });
  for (let i = 1; i < P.length - 1; i++) {
    if (!bad[i]) continue;
    let j = i; while (j + 1 < P.length && bad[j + 1]) j++;
    if (j - i <= 2 && j + 1 < P.length) for (let k = i; k <= j; k++) {
      const a = P[i - 1], b = P[j + 1], u = (P[k].ch - a.ch) / (b.ch - a.ch), K = key(P[k]), line = (f: 'il' | 'tl' | 'gl') => (a[f] ?? NaN) + u * ((b[f] ?? NaN) - (a[f] ?? NaN));
      const dp = Math.abs(P[k][K]! - line(K)), dg = Math.abs(P[k].gl! - line('gl')), f = dp >= dg ? K : 'gl' as const, was = P[k][f]!, want = f === 'gl' ? P[k][K]! + around(k) : P[k].gl! - around(k);
      if (!Number.isFinite(want) || Math.max(dp, dg) < 3 || Math.min(dp, dg) > 0.5 * Math.max(dp, dg)) continue;
      const slips = [1, 10, 100].flatMap((d) => Array.from({ length: 9 }, (_, n) => [was + (n + 1) * d, was - (n + 1) * d])).flat().filter((v) => v > 0 && Math.abs(v - want) < 0.75).sort((x, y) => Math.abs(x - want) - Math.abs(y - want));
      const now = +(slips[0] ?? line(f)).toFixed(3); fixes.push({ ch: P[k].ch, what: f === 'gl' ? 'ground' : 'pipe', was, now, cover: +cov(s.points[k]).toFixed(2) }); P[k][f] = now;
    }
    i = j;
  }
  return fixes.length ? { ...s, points: P, fixes } : s;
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
      if (b) { a.points = [...a.points, ...b.points.filter((q) => q.ch > e.ch)]; a.items.push(...b.items.filter((i) => !a.items.some((q) => q.type === i.type && Math.abs(q.ch - i.ch) < 1))); a.sheets += b.sheets; out.splice(out.indexOf(b), 1); again = true; break; }
    }
  }
  for (const o of out) o.items.sort((a, b) => a.ch - b.ch);
  // an older version of a stretch that a longer section already shows is left out
  const span = (o: LongSection) => o.points[o.points.length - 1].ch - o.points[0].ch;
  const keep = out.filter((o) => !out.some((q) => q !== o && span(q) > 3 * span(o) && q.points[0].ch <= o.points[0].ch && q.points[q.points.length - 1].ch >= o.points[o.points.length - 1].ch && q.sheets > o.sheets && o.points[0].ch > 0));
  return keep.sort((a, b) => b.points[b.points.length - 1].ch - b.points[0].ch - (a.points[a.points.length - 1].ch - a.points[0].ch));
}
