// Drawings under the model: CAD files and GIS layers kept as light vector pictures (rounded to a centimetre, points that add nothing left
// out, packed as text), pictures by their corners. The model is not touched by them; they belong to the project, not to a case.
import type { Backdrop, BackdropLayer, Network } from '../engine/types';
import { fromLatLon, toLatLon, utmZone, type CRS } from './geo';

export type Pt = [number, number];
export interface RawText { x: number; y: number; h: number; rot?: number; s: string }
/** What a file holds, layer by layer, in its own coordinates. */
export interface RawLayer { name: string; color?: string; off?: boolean; lines: Pt[][]; dots: Pt[]; texts: RawText[] }
export interface RawDrawing { layers: RawLayer[]; /** Metres per drawing unit, when the file says. */ unit?: number }

// ── packing: whole centimetres from the file's corner, as differences, seven bits at a time ──
const STEP = 0.01;
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x6000) s += String.fromCharCode(...u.subarray(i, i + 0x6000)); return btoa(s); };
const unb64 = (s: string) => { const t = atob(s), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; };
export function packLines(lines: Pt[][], x0: number, y0: number): string {
  let buf = new Uint8Array(4096), n = 0;
  const u = (v: number) => { if (n + 10 > buf.length) { const b = new Uint8Array(buf.length * 2); b.set(buf); buf = b; } while (v >= 128) { buf[n++] = (v % 128) | 128; v = Math.floor(v / 128); } buf[n++] = v; }, z = (v: number) => u(v < 0 ? -2 * v - 1 : 2 * v);
  let px = 0, py = 0;
  for (const l of lines) { u(l.length); for (const [x, y] of l) { const a = Math.round((x - x0) / STEP), b = Math.round((y - y0) / STEP); z(a - px); z(b - py); px = a; py = b; } }
  return b64(buf.subarray(0, n));
}
/** Points relative to the file's corner, in drawing metres. */
export function unpackLines(s: string): Pt[][] {
  const d = unb64(s), out: Pt[][] = []; let i = 0, px = 0, py = 0; const u = () => { let v = 0, k = 1; for (;;) { const b = d[i++]; v += (b & 127) * k; if (!(b & 128)) return v; k *= 128; } }, z = () => { const v = u(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  while (i < d.length) { const n = u(), l: Pt[] = new Array(n); for (let k = 0; k < n; k++) { px += z(); py += z(); l[k] = [px * STEP, py * STEP]; } out.push(l); }
  return out;
}
/** Leaves out points that lie within `tol` of the line through their neighbours. */
export function thinLine(l: Pt[], tol: number): Pt[] {
  if (l.length < 3) return l; const keep = new Uint8Array(l.length); keep[0] = keep[l.length - 1] = 1; const todo: [number, number][] = [[0, l.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!, [ax, ay] = l[a], dx = l[b][0] - ax, dy = l[b][1] - ay, L2 = dx * dx + dy * dy; let far = tol * tol, at = -1;
    for (let k = a + 1; k < b; k++) { const ex = l[k][0] - ax, ey = l[k][1] - ay, t = L2 > 0 ? Math.max(0, Math.min(1, (ex * dx + ey * dy) / L2)) : 0, d = (ex - t * dx) ** 2 + (ey - t * dy) ** 2; if (d > far) { far = d; at = k; } }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return l.filter((_, k) => keep[k]);
}

const newId = () => Math.random().toString(36).slice(2, 9);
export const MAX_POINTS = 1_200_000;
type Box = { x0: number; y0: number; x1: number; y1: number };
/** The part of the points that belongs together: a stray point, or a forgotten copy, a thousand kilometres off must not make the rest invisible. */
function mainBox(layers: RawLayer[]): Box | null {
  const xs: number[] = [], ys: number[] = []; let total = 0; for (const l of layers) total += l.lines.length + l.dots.length + l.texts.length; const every = Math.max(1, Math.floor(total / 60000)); let k = 0;
  for (const l of layers) { for (const q of l.lines) if (k++ % every === 0) for (const p of [q[0], q[q.length - 1]]) { xs.push(p[0]); ys.push(p[1]); } for (const p of l.dots) if (k++ % every === 0) { xs.push(p[0]); ys.push(p[1]); } for (const t of l.texts) if (k++ % every === 0) { xs.push(t.x); ys.push(t.y); } }
  if (!xs.length) return null; xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); const at = (v: number[], f: number) => v[Math.min(v.length - 1, Math.floor(f * v.length))], cut = (v: number[]) => { for (let r = 0; r < 60 && v.length > 4; r++) { let g = 0, i = 0; for (let j = 1; j < v.length; j++) if (v[j] - v[j - 1] > g) { g = v[j] - v[j - 1]; i = j; } const low = i < v.length / 2, big = low ? v.slice(i) : v.slice(0, i); if (big.length < 0.8 * v.length || g < 2 * Math.max(big[big.length - 1] - big[0], 1)) break; v = big; } return v; }, side = (all: number[]) => { const v = cut(all), a = at(v, 0.02), b = at(v, 0.98), w = Math.max(b - a, 1); return [Math.max(v[0], a - 1.5 * w), Math.min(v[v.length - 1], b + 1.5 * w)]; };
  const [x0, x1] = side(xs), [y0, y1] = side(ys); return { x0, y0, x1, y1 };
}
/** Metres per unit of a drawing. Coordinates that are those of a national grid in metres count more than what the file says; without a word, metres, unless it is far too large for a site. */
export function guessUnit(d: RawDrawing): number {
  const b = mainBox(d.layers); if (!b) return 1; const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  if (x > 1e5 && x < 1e6 && y > 1e5 && y < 1e7 && span < 3e5) return 1; if (d.unit && span * d.unit > 5) return d.unit; return span > 200000 ? 0.001 : 1;
}

/** A file made light: `unit` metres per drawing unit. */
export function makeBackdrop(name: string, kind: 'cad' | 'gis', d: RawDrawing, unit = guessUnit(d)): { drop: Backdrop; notes: string[] } {
  const notes: string[] = [], box = mainBox(d.layers); if (!box) throw new Error(`${name} holds no lines, points or texts that could be shown.`);
  const m: Box = { x0: box.x0 * unit, y0: box.y0 * unit, x1: box.x1 * unit, y1: box.y1 * unit }, near = (p: Pt) => p[0] >= m.x0 - 1 && p[0] <= m.x1 + 1 && p[1] >= m.y0 - 1 && p[1] <= m.y1 + 1; let lost = 0;
  let tol = 0.02; const all = d.layers.map((l) => l.lines.map((q) => q.map(([x, y]) => [x * unit, y * unit] as Pt)).filter((q) => { if (q.length > 1 && q.some(near) && q.every((p) => Math.abs(p[0]) < 1e9 && Math.abs(p[1]) < 1e9)) return true; lost++; return false; }));
  let thin = all.map((ls) => ls.map((q) => thinLine(q, tol))), n = 0; const count = () => thin.reduce((s, ls) => s + ls.reduce((a, q) => a + q.length, 0), 0);
  for (n = count(); n > MAX_POINTS && tol < 20; n = count()) { tol *= 4; const small = tol * 2; thin = thin.map((ls) => ls.map((q) => thinLine(q, tol)).filter((q) => q.length > 2 || Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) > small)); }
  if (tol > 0.02) notes.push(`${name} is very large: details smaller than ${tol.toFixed(1)} m were left out of the background.`);
  const layers: BackdropLayer[] = d.layers.map((l, i) => { const dots = l.dots.map(([x, y]) => [x * unit, y * unit] as Pt).filter(near), texts = l.texts.filter((t) => t.s.trim() && near([t.x * unit, t.y * unit])).slice(0, 20000);
    return { name: l.name, on: !l.off, ...(l.color ? { color: l.color } : {}), count: thin[i].length + dots.length + texts.length, ...(thin[i].length ? { lines: packLines(thin[i], m.x0, m.y0) } : {}), ...(dots.length ? { dots: packLines([dots], m.x0, m.y0) } : {}), ...(texts.length ? { texts: texts.map((t) => [+(t.x * unit - m.x0).toFixed(2), +(t.y * unit - m.y0).toFixed(2), +(t.h * unit).toFixed(3), +(t.rot ?? 0).toFixed(1), t.s.slice(0, 160)] as [number, number, number, number, string]) } : {}) }; }).filter((l) => l.count).sort((a, b) => b.count - a.count);
  if (!layers.length) throw new Error(`${name} holds no lines, points or texts that could be shown.`);
  if (lost > 20) notes.push(`${lost} lines of ${name} lie far away from the rest and were left out.`);
  return { drop: { id: newId(), name, kind, on: true, opacity: 0.6, x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, dx: 0, dy: 0, scale: 1, layers }, notes };
}

// ── DXF ──
const ACI: Record<number, string> = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 8: '#808080', 9: '#c0c0c0', 250: '#333333', 251: '#505050', 252: '#696969', 253: '#828282', 254: '#bebebe' };
/** AutoCAD's numbered colours; 7 and 255 are ink, black or white with the paper: no colour. */
export function aciColor(n: number): string | undefined {
  if (ACI[n]) return ACI[n]; if (n < 10 || n > 249) return undefined;
  const hue = ((Math.floor(n / 10) - 1) * 15) / 60, v = [1, 0.65, 0.5, 0.3, 0.15][Math.floor((n % 10) / 2)], s = n % 2 ? 0.5 : 1, f = (k: number) => { const q = (k + hue) % 6; return Math.round(255 * v * (1 - s * Math.max(0, Math.min(1, q, 4 - q)))); };
  return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
export const arcPoints = (cx: number, cy: number, r: number, a0: number, a1: number): Pt[] => { let s = a1 - a0; while (s <= 1e-9) s += 2 * Math.PI; const n = Math.max(2, Math.ceil(s / (Math.PI / 18))); return Array.from({ length: n + 1 }, (_, k) => [cx + r * Math.cos(a0 + (s * k) / n), cy + r * Math.sin(a0 + (s * k) / n)] as Pt); };
export function ellipsePoints(cx: number, cy: number, mx: number, my: number, ratio: number, t0: number, t1: number): Pt[] { let s = t1 - t0; while (s <= 1e-9) s += 2 * Math.PI; const n = Math.max(3, Math.ceil(s / (Math.PI / 18))); return Array.from({ length: n + 1 }, (_, k) => { const t = t0 + (s * k) / n, c = Math.cos(t), q = Math.sin(t) * ratio; return [cx + mx * c - my * q, cy + my * c + mx * q] as Pt; }); }
/** A polyline whose segments may be arcs (bulge = tan of a quarter of the angle). */
export function bulged(p: Pt[], b: number[], closed: boolean): Pt[] {
  if (p.length < 2) return p; const n = closed ? p.length : p.length - 1, out: Pt[] = [p[0]];
  for (let i = 0; i < n; i++) { const a = p[i], e = p[(i + 1) % p.length], q = b[i] ?? 0; if (Math.abs(q) > 1e-6) { const ang = 4 * Math.atan(q), dx = e[0] - a[0], dy = e[1] - a[1], h = (1 - q * q) / (4 * q), cx = (a[0] + e[0]) / 2 - dy * h, cy = (a[1] + e[1]) / 2 + dx * h, r = Math.hypot(a[0] - cx, a[1] - cy), s0 = Math.atan2(a[1] - cy, a[0] - cx), m = Math.max(2, Math.ceil(Math.abs(ang) / (Math.PI / 18))); for (let k = 1; k < m; k++) out.push([cx + r * Math.cos(s0 + (ang * k) / m), cy + r * Math.sin(s0 + (ang * k) / m)]); } out.push(e); }
  return out;
}
/** A spline from its control points and knots (de Boor); through its fit points when that is all there is. */
export function splinePoints(deg: number, knots: number[], c: Pt[], w: number[] = []): Pt[] {
  if (c.length < 2 || deg < 1 || knots.length < c.length + deg + 1) return c; const out: Pt[] = [], a = knots[deg], b = knots[c.length], N = Math.min(400, Math.max(8, c.length * 6)); if (!(b > a)) return c;
  for (let i = 0; i <= N; i++) { const t = i === N ? b : a + ((b - a) * i) / N; let k = deg; while (k < c.length - 1 && t >= knots[k + 1]) k++; const d = Array.from({ length: deg + 1 }, (_, j) => { const q = c[j + k - deg], v = w[j + k - deg] ?? 1; return [q[0] * v, q[1] * v, v]; });
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) { const L = knots[j + k - deg], R = knots[j + 1 + k - r], f = R > L ? (t - L) / (R - L) : 0; d[j] = d[j].map((x, m) => (1 - f) * d[j - 1][m] + f * x); }
    out.push([d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]); }
  return out;
}

/** One thing of a drawing: a line, a text, a point, or a block set in place. */
export interface Prim { layer: string; line?: Pt[]; dot?: Pt; text?: RawText; insert?: { block: string; x: number; y: number; sx: number; sy: number; rot: number; cols?: number; rows?: number; dc?: number; dr?: number } }
export interface CadSource { model: Prim[]; blocks: Map<string, { base: Pt; prims: Prim[] }>; layers: Map<string, { color?: string; off?: boolean }>; unit?: number }
/** Blocks opened out, sorted by layer. Things on layer 0 of a block take the layer the block is set on. */
export function flatten(s: CadSource): RawDrawing {
  const out = new Map<string, RawLayer>(), of = (n: string) => { let l = out.get(n); if (!l) { const k = s.layers.get(n); l = { name: n, lines: [], dots: [], texts: [], ...(k?.color ? { color: k.color } : {}), ...(k?.off ? { off: true } : {}) }; out.set(n, l); } return l; }; let budget = 6_000_000;
  type M = [number, number, number, number, number, number]; const put = (m: M, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const go = (prims: Prim[], m: M, on: string | null, depth: number) => {
    for (const p of prims) {
      if (budget <= 0) return; const L = p.layer === '0' && on !== null ? on : p.layer;
      if (p.line) { budget -= p.line.length; of(L).lines.push(p.line.map(([x, y]) => put(m, x, y))); } else if (p.dot) { budget--; of(L).dots.push(put(m, ...p.dot)); }
      else if (p.text) { budget--; const [x, y] = put(m, p.text.x, p.text.y), k = Math.hypot(m[0], m[1]) || 1; of(L).texts.push({ ...p.text, x, y, h: p.text.h * k, rot: (p.text.rot ?? 0) + (Math.atan2(m[1], m[0]) * 180) / Math.PI }); }
      else if (p.insert && depth < 8) { const b = s.blocks.get(p.insert.block); if (!b?.prims.length) continue; const i = p.insert, c = Math.cos(i.rot), n = Math.sin(i.rot);
        for (let r = 0; r < Math.min(i.rows ?? 1, 200); r++) for (let q = 0; q < Math.min(i.cols ?? 1, 200); q++) { const ox = q * (i.dc ?? 0), oy = r * (i.dr ?? 0), l: M = [c * i.sx, n * i.sx, -n * i.sy, c * i.sy, i.x + c * ox - n * oy, i.y + n * ox + c * oy]; l[4] -= l[0] * b.base[0] + l[2] * b.base[1]; l[5] -= l[1] * b.base[0] + l[3] * b.base[1]; const o = put(m, l[4], l[5]);
          go(b.prims, [m[0] * l[0] + m[2] * l[1], m[1] * l[0] + m[3] * l[1], m[0] * l[2] + m[2] * l[3], m[1] * l[2] + m[3] * l[3], o[0], o[1]], L, depth + 1); } }
    }
  };
  go(s.model, [1, 0, 0, 1, 0, 0], null, 0); return { layers: [...out.values()], unit: s.unit };
}
/** Metres per unit of $INSUNITS. */
// inches are what a drawing says that nobody told its unit: not believed
const INS: Record<number, number> = { 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 14: 0.1, 21: 0.3048006096 };
export const insUnit = (n: number | undefined) => (n === undefined ? undefined : INS[n]);

export function readDxf(text: string, plain: (s: string) => string): CadSource {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF or as a DWG.');
  let at = 0; const line = () => { const e = text.indexOf('\n', at), s = e < 0 ? text.slice(at) : text.slice(at, e); at = e < 0 ? text.length + 1 : e + 1; return s.endsWith('\r') ? s.slice(0, -1) : s; };
  const out: CadSource = { model: [], blocks: new Map(), layers: new Map() }; let section = '', block: { name: string; base: Pt; prims: Prim[] } | null = null, poly: { layer: string; pts: Pt[]; b: number[]; closed: boolean; skip: boolean; flip: boolean } | null = null, hdr = '';
  type E = { t: string; g: [number, string][] }; const num = (e: E, c: number, d = 0) => { for (const [k, v] of e.g) if (k === c) return Number(v) || 0; return d; }, str = (e: E, c: number) => { for (const [k, v] of e.g) if (k === c) return v; return undefined; };
  const add = (p: Prim) => { (block ? block.prims : out.model).push(p); }, rad = Math.PI / 180;
  const take = (e: E) => {
    if (e.t === 'SECTION') { section = str(e, 2) ?? ''; return; } if (e.t === 'ENDSEC') { section = ''; return; }
    if (section === 'TABLES') { if (e.t === 'LAYER') { const c = num(e, 62, 7), rgb = str(e, 420), f = num(e, 70); out.layers.set(str(e, 2) ?? '0', { color: rgb !== undefined ? `#${(Number(rgb) & 0xffffff).toString(16).padStart(6, '0')}` : aciColor(Math.abs(c)), off: c < 0 || (f & 1) === 1 }); } return; }
    if (section === 'BLOCKS' && e.t === 'BLOCK') { block = { name: str(e, 2) ?? '', base: [num(e, 10), num(e, 20)], prims: [] }; return; }
    if (e.t === 'ENDBLK') { if (block) out.blocks.set(block.name, block); block = null; return; }
    if (section !== 'ENTITIES' && section !== 'BLOCKS') return; if (section === 'BLOCKS' && !block) return;
    const layer = str(e, 8) ?? '0', flip = num(e, 230, 1) < 0, X = (x: number) => (flip ? -x : x);
    if (e.t === 'VERTEX') { if (poly && !(num(e, 70) & 16)) { poly.pts.push([poly.flip ? -num(e, 10) : num(e, 10), num(e, 20)]); poly.b.push(poly.flip ? -num(e, 42) : num(e, 42)); } return; }
    if (e.t === 'SEQEND') { if (poly && !poly.skip && poly.pts.length > 1) add({ layer: poly.layer, line: bulged(poly.pts, poly.b, poly.closed) }); poly = null; return; }
    if (num(e, 67) === 1 && section === 'ENTITIES') { if (e.t === 'POLYLINE') poly = { layer, pts: [], b: [], closed: false, skip: true, flip }; return; }
    switch (e.t) {
      case 'LINE': add({ layer, line: [[num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)]] }); break;
      case 'LWPOLYLINE': { const p: Pt[] = [], b: number[] = []; for (const [c, v] of e.g) { if (c === 10) { p.push([X(Number(v)), 0]); b.push(0); } else if (c === 20 && p.length) p[p.length - 1][1] = Number(v); else if (c === 42 && p.length) b[p.length - 1] = X(Number(v)); } if (p.length > 1) add({ layer, line: bulged(p, b, (num(e, 70) & 1) === 1) }); break; }
      case 'POLYLINE': { const f = num(e, 70); poly = { layer, pts: [], b: [], closed: (f & 1) === 1, skip: (f & 80) !== 0, flip }; break; }
      case 'ARC': case 'CIRCLE': { const r = num(e, 40), p = e.t === 'ARC' ? arcPoints(num(e, 10), num(e, 20), r, num(e, 50) * rad, num(e, 51) * rad) : arcPoints(num(e, 10), num(e, 20), r, 0, 2 * Math.PI); if (r > 0) add({ layer, line: flip ? p.map(([x, y]) => [-x, y]) : p }); break; }
      case 'ELLIPSE': add({ layer, line: ellipsePoints(num(e, 10), num(e, 20), num(e, 11), num(e, 21), (flip ? -1 : 1) * num(e, 40, 1), num(e, 41), num(e, 42, 2 * Math.PI)) }); break;
      case 'SPLINE': { const k: number[] = [], w: number[] = [], c: Pt[] = [], f: Pt[] = []; for (const [g, v] of e.g) { const x = Number(v); if (g === 40) k.push(x); else if (g === 41) w.push(x); else if (g === 10) c.push([x, 0]); else if (g === 20 && c.length) c[c.length - 1][1] = x; else if (g === 11) f.push([x, 0]); else if (g === 21 && f.length) f[f.length - 1][1] = x; } const p = c.length > 1 ? splinePoints(num(e, 71, 3), k, c, w) : f; if (p.length > 1) add({ layer, line: p }); break; }
      case 'SOLID': case '3DFACE': case 'TRACE': { const q = [10, 11, 13, 12].map((c) => [X(num(e, c)), num(e, c + 10)] as Pt), o = e.t === '3DFACE' ? [q[0], q[1], q[3], q[2]] : q; add({ layer, line: [...o, o[0]] }); break; }
      case 'POINT': add({ layer, dot: [num(e, 10), num(e, 20)] }); break;
      case 'TEXT': case 'ATTRIB': if (!(e.t === 'ATTRIB' && num(e, 70) & 1)) add({ layer, text: { x: X(num(e, 10)), y: num(e, 20), h: num(e, 40, 1), rot: num(e, 50), s: plain(str(e, 1) ?? '') } }); break;
      case 'MTEXT': { const dir = str(e, 11) !== undefined ? Math.atan2(num(e, 21), num(e, 11)) / rad : num(e, 50), whole = e.g.filter(([c]) => c === 3).map(([, v]) => v).join('') + (str(e, 1) ?? ''), h = num(e, 40, 1), top = num(e, 71, 1) <= 3; add({ layer, text: { x: num(e, 10), y: num(e, 20) - (top ? h : 0), h, rot: dir, s: plain(whole) } }); break; }
      case 'INSERT': add({ layer, insert: { block: str(e, 2) ?? '', x: X(num(e, 10)), y: num(e, 20), sx: X(num(e, 41, 1)), sy: num(e, 42, 1), rot: X(num(e, 50)) * rad, cols: num(e, 70, 1) || 1, rows: num(e, 71, 1) || 1, dc: num(e, 44), dr: num(e, 45) } }); break;
      case 'DIMENSION': { const b = str(e, 2); if (b) add({ layer, insert: { block: b, x: 0, y: 0, sx: 1, sy: 1, rot: 0 } }); break; }
    }
  };
  let cur: E | null = null;
  while (at <= text.length) { const c = Number(line().trim()); if (at > text.length) break; const v = line(); if (c === 0) { if (cur) take(cur); cur = { t: v.trim(), g: [] }; continue; }
    if (section === 'HEADER' || (cur?.t === 'SECTION' && cur.g.some(([k, x]) => k === 2 && x === 'HEADER'))) { if (c === 9) hdr = v.trim(); else if (hdr === '$INSUNITS' && c === 70) out.unit = insUnit(Number(v)); }
    cur?.g.push([c, c === 1 || c === 3 ? v : v.trim()]); if (cur?.t === 'SECTION' && c === 2) section = v.trim(); }
  if (cur) take(cur); return out;
}

// ── GIS ──
type Geo = { type: string; coordinates?: unknown; geometries?: Geo[] };
export interface GisLayer { name: string; shapes: { g: Geo | null; label?: string }[]; /** How the coordinates are given. */ crs?: CRS | 'degrees'; unit?: number }
/** Geometry of any kind as lines and points. */
function addGeo(g: Geo | null, move: (x: number, y: number) => Pt, out: RawLayer, label?: string, h = 1) {
  if (!g) return; if (g.type === 'GeometryCollection') { for (const q of g.geometries ?? []) addGeo(q, move, out, label, h); return; }
  const line = (c: unknown) => { const p = (c as number[][]).map((q) => move(q[0], q[1])); if (p.length > 1) out.lines.push(p); return p; }; let at: Pt | undefined;
  if (g.type === 'Point') out.dots.push((at = move(...(g.coordinates as Pt)))); else if (g.type === 'MultiPoint') for (const c of g.coordinates as Pt[]) out.dots.push((at = move(...c)));
  else if (g.type === 'LineString') { const p = line(g.coordinates); at = p[p.length >> 1]; } else if (g.type === 'MultiLineString' || g.type === 'Polygon') for (const c of g.coordinates as unknown[]) { const p = line(c); at ??= g.type === 'Polygon' ? [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length] : p[p.length >> 1]; }
  else if (g.type === 'MultiPolygon') for (const c of g.coordinates as unknown[]) addGeo({ type: 'Polygon', coordinates: c }, move, out, at ? undefined : label, h);
  if (label && at) out.texts.push({ x: at[0], y: at[1], h, s: label });
}
const firstPoint = (g: Geo | null): Pt | null => { if (!g) return null; if (g.type === 'GeometryCollection') return g.geometries?.map(firstPoint).find(Boolean) ?? null; let c = g.coordinates as unknown; while (Array.isArray(c) && Array.isArray(c[0])) c = c[0]; return Array.isArray(c) && typeof c[0] === 'number' ? [c[0] as number, c[1] as number] : null; };
/** Layers brought to the coordinates of the model: `to` when it has a system, else the UTM zone of the data. */
export function gisDrawing(layers: GisLayer[], to?: CRS): { d: RawDrawing; crs?: CRS; notes: string[] } {
  let target = to; const notes: string[] = [], out: RawLayer[] = [];
  for (const l of layers) {
    const r: RawLayer = { name: l.name, lines: [], dots: [], texts: [] }, p0 = l.shapes.map((s) => firstPoint(s.g)).find(Boolean); if (!p0) continue; const from = l.crs ?? (Math.abs(p0[0]) <= 180 && Math.abs(p0[1]) <= 90 ? 'degrees' : undefined), k = l.unit ?? 1;
    if (from === 'degrees') { target ??= { kind: 'utm', ...utmZone(p0[1], p0[0]) }; const t = target; l.shapes.forEach((s) => addGeo(s.g, (x, y) => fromLatLon(t, y, x), r, s.label)); }
    else if (from && target && JSON.stringify(from) !== JSON.stringify(target)) { const t = target; l.shapes.forEach((s) => addGeo(s.g, (x, y) => fromLatLon(t, ...toLatLon(from, x * k, y * k)), r, s.label)); notes.push(`${l.name} was brought from another coordinate system to that of the model.`); }
    else { if (from) target ??= from; else notes.push(`${l.name} does not say its coordinate system: its coordinates were taken as metres.`); l.shapes.forEach((s) => addGeo(s.g, (x, y) => [x * k, y * k], r, s.label)); }
    out.push(r);
  }
  return { d: { layers: out, unit: 1 }, crs: target, notes };
}

// ── in the project ──
export const dropsOf = (n: Network): Backdrop[] => n.backdrops ?? [];
/** Where a drawing lies on the map now. */
export const placedBox = (b: Backdrop): Box => ({ x0: b.x0 + b.dx, y0: b.y0 + b.dy, x1: b.x0 + b.dx + (b.x1 - b.x0) * b.scale, y1: b.y0 + b.dy + (b.y1 - b.y0) * b.scale });
export function netBox(n: Network): Box | null { if (!n.nodes.length) return null; const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; const g = (p: { x: number; y: number }) => { b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x); b.y0 = Math.min(b.y0, p.y); b.y1 = Math.max(b.y1, p.y); }; n.nodes.forEach(g); n.pipes.forEach((p) => p.vertices?.forEach(g)); return b; }
/** Does it lie where the model is? */
export function onModel(b: Backdrop, n: Network): boolean { const m = netBox(n), p = placedBox(b); if (!m) return true; const w = Math.max(m.x1 - m.x0, m.y1 - m.y0, 100); return p.x0 <= m.x1 + w && p.x1 >= m.x0 - w && p.y0 <= m.y1 + w && p.y1 >= m.y0 - w; }
/** Middle on middle; with `stretch` the drawing also takes the model's size. */
export function placeOver(b: Backdrop, n: Network, stretch = false): Backdrop { const m = netBox(n); if (!m) return b; const w = b.x1 - b.x0, h = b.y1 - b.y0, s = stretch ? Math.max((m.x1 - m.x0) / (w || 1), (m.y1 - m.y0) / (h || 1)) || b.scale : b.scale; return { ...b, scale: s, dx: (m.x0 + m.x1) / 2 - (w * s) / 2 - b.x0, dy: (m.y0 + m.y1) / 2 - (h * s) / 2 - b.y0 }; }
/** Two points of the drawing brought to two known places: moves and scales it. */
export function placeByPoints(b: Backdrop, a: Pt, A: Pt, c: Pt, C: Pt): Backdrop { const k = Math.hypot(C[0] - A[0], C[1] - A[1]) / (Math.hypot(c[0] - a[0], c[1] - a[1]) || 1), s = b.scale * k; return { ...b, scale: s, dx: A[0] - (a[0] - b.x0 - b.dx) * k - b.x0, dy: A[1] - (a[1] - b.y0 - b.dy) * k - b.y0 }; }
/** The size a world file gives a picture (centre of the first pixel, pixel size). */
export function worldFile(text: string, w: number, h: number): Box | null { const v = text.trim().split(/\s+/).map((x) => Number(x.replace(',', '.'))); if (v.length < 6 || v.some((x) => !Number.isFinite(x)) || !v[0] || !v[3]) return null; const x0 = v[4] - v[0] / 2, y1 = v[5] - v[3] / 2, x1 = x0 + v[0] * w, y0 = y1 + v[3] * h; return { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) }; }
export const pictureDrop = (name: string, src: string, box: Box, more: Partial<Backdrop> = {}): Backdrop => ({ id: newId(), name, kind: 'picture', on: true, opacity: 0.6, ...box, dx: 0, dy: 0, scale: 1, src, ...more });
