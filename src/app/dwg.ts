// AutoCAD drawings (.dwg) read directly, written from the published description of the format. Only what a surge
// model needs is taken: the lines, polylines, texts and block positions of the model space with their layers. They are
// handed on as a small DXF, so everything that reads a DXF reads a DWG too. Formats: 2000 to today.
// The 2007–2009 format is packed in its own way: pages woven together with check bytes, and literals written out of order.

const SAVE_AS = 'In AutoCAD use SAVEAS and choose DXF or a 2018 drawing, then add that file.';

import { aciColor, arcPoints, bulged, ellipsePoints, splinePoints, type CadSource } from './backdrop';
import { plainText } from './intake';

class Bits {
  p: number;
  d: Uint8Array;
  constructor(d: Uint8Array, start = 0) { this.d = d; this.p = start; }
  b() { const v = (this.d[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return v; }
  bb() { return (this.b() << 1) | this.b(); }
  rc() { const o = this.p & 7, i = this.p >> 3; this.p += 8; return o ? ((this.d[i] << o) | (this.d[i + 1] >> (8 - o))) & 255 : this.d[i]; }
  rs() { return this.rc() | (this.rc() << 8); }
  rl() { return (this.rs() | (this.rs() << 16)) >>> 0; }
  rd() { const u = new Uint8Array(8); for (let i = 0; i < 8; i++) u[i] = this.rc(); return new DataView(u.buffer).getFloat64(0, true); }
  bs() { const c = this.bb(); return c === 0 ? this.rs() : c === 1 ? this.rc() : c === 2 ? 0 : 256; }
  bl() { const c = this.bb(); return c === 0 ? this.rl() : c === 1 ? this.rc() : 0; }
  bll() { const n = (this.b() << 2) | (this.b() << 1) | this.b(); let v = 0; for (let i = 0; i < n; i++) v += this.rc() * 2 ** (8 * i); return v; }
  bd() { const c = this.bb(); return c === 0 ? this.rd() : c === 1 ? 1 : 0; }
  dd(def: number) {
    const c = this.bb(); if (c === 0) return def; if (c === 3) return this.rd();
    const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, def, true); const u = new Uint8Array(v.buffer);
    if (c === 2) { u[4] = this.rc(); u[5] = this.rc(); }
    for (let i = 0; i < 4; i++) u[i] = this.rc();
    return v.getFloat64(0, true);
  }
  /** Extrusion and thickness: read past. */
  be() { if (this.b()) return false; this.bd(); this.bd(); return this.bd() < 0; }
  bt() { if (!this.b()) this.bd(); }
  h() { const x = this.rc(), n = x & 15; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + this.rc(); return { code: x >> 4, v }; }
}
/** A handle reference: absolute, or an offset from the object that holds it. */
const refOf = (h: { code: number; v: number }, own: number) => (h.code === 6 ? own + 1 : h.code === 8 ? own - 1 : h.code === 10 ? own + h.v : h.code === 12 ? own - h.v : h.v);

const u32 = (d: Uint8Array, o: number) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
const i32 = (d: Uint8Array, o: number) => u32(d, o) | 0;

/** The packing of the pages: runs of new bytes and copies of earlier ones. */
function unpack(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let i = 0, o = 0, op = 0;
  const literal = () => { // how many new bytes follow; a byte above 0x0F is already the next instruction
    const b = src[i++];
    if (b & 0xf0) { op = b; return 0; }
    if (b) return b + 3;
    let n = 15; while (src[i] === 0 && i < src.length) { n += 255; i++; }
    return n + src[i++] + 3;
  };
  const long = () => { let n = 0; while (src[i] === 0 && i < src.length) { n += 255; i++; } return n + src[i++]; };
  const put = (n: number) => { if (o + n > size) n = size - o; out.set(src.subarray(i, i + n), o); i += n; o += n; };
  put(literal());
  while (i <= src.length && o < size) {
    if (!op) op = src[i++];
    let n: number, off: number, lit: number; const c = op; op = 0;
    if (c >= 0x40) { n = (c >> 4) - 1; off = (src[i++] << 2) | ((c & 12) >> 2); lit = c & 3; }
    else {
      let far = 0;
      if (c >= 0x21) n = c - 0x1e;
      else if (c === 0x20) n = long() + 0x21;
      else if (c === 0x11) break;
      else if (c >= 0x10) { n = c & 7 ? (c & 7) + 2 : long() + 9; far = 0x3fff + ((c & 8) << 11); } // bit 8: another 16 kB back
      else throw new Error('unknown instruction');
      const f = src[i++]; off = ((f >> 2) | (src[i++] << 6)) + far; lit = f & 3;
    }
    if (!lit) lit = literal();
    for (let k = 0, s = o - off - 1; k < n && o < size; k++) out[o++] = s + k >= 0 ? out[s + k] : 0;
    put(lit);
  }
  return out;
}

/** The named parts of a 2004-type file. */
interface Part { length: number; /** n bytes from `at`; only the pages they lie on are unpacked. */ get: (at: number, n: number) => Uint8Array }
function sections(d: Uint8Array): (name: string) => Part {
  const head = d.slice(0x80, 0x80 + 0x6c); let seed = 1;
  for (let i = 0; i < head.length; i++) { seed = (Math.imul(seed, 0x343fd) + 0x269ec3) | 0; head[i] ^= (seed >> 16) & 255; }
  if (String.fromCharCode(...head.slice(0, 11)) !== 'AcFssFcAJMB') throw new Error('header');
  const system = (at: number) => unpack(d.subarray(at + 20, at + 20 + u32(d, at + 8)), u32(d, at + 4));
  const pages = new Map<number, number>(), pm = system(u32(head, 0x54) + 0x100);
  for (let i = 0, at = 0x100; i + 8 <= pm.length;) { const id = i32(pm, i), size = i32(pm, i + 4); i += 8; if (id > 0) pages.set(id, at); else i += 16; at += size; }
  const sm = system(pages.get(u32(head, 0x5c))!), parts = new Map<string, { size: number; page: number; packed: boolean; list: { id: number; at: number }[] }>();
  for (let i = 20, k = u32(sm, 0); k > 0 && i + 96 <= sm.length; k--) {
    const size = u32(sm, i), n = u32(sm, i + 8), page = u32(sm, i + 12), packed = u32(sm, i + 20) === 2;
    let name = ''; for (let j = i + 32; j < i + 96 && sm[j]; j++) name += String.fromCharCode(sm[j]);
    i += 96; const list: { id: number; at: number }[] = [];
    for (let j = 0; j < n; j++, i += 16) list.push({ id: u32(sm, i), at: u32(sm, i + 8) });
    if (name) parts.set(name, { size, page, packed, list });
  }
  return (name) => {
    const s = parts.get(name); if (!s) throw new Error(name);
    // a 40 MB drawing can unpack to more than 1 GB, most of it never looked at: pages are opened when asked for
    const list = [...s.list].sort((a, b) => a.at - b.at), open = new Map<number, Uint8Array>();
    const page = (k: number): Uint8Array => {
      const have = open.get(k); if (have) return have;
      const p = list[k], at = pages.get(p.id); let out = new Uint8Array(s.page);
      if (at !== undefined) { const mask = 0x4164536b ^ at, size = (u32(d, at + 8) ^ mask) >>> 0, raw = d.subarray(at + 32, at + 32 + size); if (s.packed) out = unpack(raw, s.page) as typeof out; else out.set(raw.subarray(0, s.page)); }
      if (open.size > 200) open.delete(open.keys().next().value as number);
      open.set(k, out); return out;
    };
    const find = (at: number) => { let a = 0, b = list.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (list[m].at <= at) a = m; else b = m - 1; } return a; };
    return {
      length: Math.max(s.size, ...(list.length ? [list[list.length - 1].at + s.page] : [])),
      get: (at, n) => { const out = new Uint8Array(n); for (let k = find(at); k < list.length && list[k].at < at + n; k++) { const pg = page(k), o = at - list[k].at; out.set(pg.subarray(Math.max(0, o), Math.max(0, Math.min(s.page, o + n))), Math.max(0, -o)); } return out; },
    };
  };
}

// ── the 2007–2009 format ───────────────────────────────────────────────
const i64 = (d: Uint8Array, o: number) => u32(d, o) + i32(d, o + 4) * 2 ** 32;
/** Undo the weaving: block after block, k data bytes of every 255; the check bytes are left out. */
function unweave(src: Uint8Array, blocks: number, k: number): Uint8Array { const out = new Uint8Array(blocks * k); for (let b = 0, o = 0; b < blocks; b++) for (let j = 0; j < k; j++) out[o++] = src[b + j * blocks]; return out; }
/** For runs of 1 to 31 new bytes: the pieces in the order they are written, [where in the source, how many]. */
const PIECES: [number, number][][] = [[], [[0, 1]], [[0, 2]], [[0, 3]], [[0, 4]], [[4, 1], [0, 4]], [[5, 1], [1, 4], [0, 1]], [[5, 2], [1, 4], [0, 1]], [[0, 8]], [[8, 1], [0, 8]], [[9, 1], [1, 8], [0, 1]], [[9, 2], [1, 8], [0, 1]], [[8, 4], [0, 8]], [[12, 1], [8, 4], [0, 8]], [[13, 1], [9, 4], [1, 8], [0, 1]], [[13, 2], [9, 4], [1, 8], [0, 1]], [[0, 16]],
  [[9, 8], [8, 1], [0, 8]], [[17, 1], [1, 16], [0, 1]], [[16, 3], [0, 16]], [[16, 4], [0, 16]], [[20, 1], [16, 4], [0, 16]], [[20, 2], [16, 4], [0, 16]], [[20, 3], [16, 4], [0, 16]], [[16, 8], [0, 16]], [[17, 8], [16, 1], [0, 16]], [[25, 1], [17, 8], [16, 1], [0, 16]], [[25, 2], [17, 8], [16, 1], [0, 16]], [[24, 4], [16, 8], [0, 16]], [[28, 1], [24, 4], [16, 8], [0, 16]], [[28, 2], [24, 4], [16, 8], [0, 16]], [[30, 1], [26, 4], [18, 8], [2, 16], [0, 2]]];
function unpack2007(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size), end = src.length; let i = 0, o = 0, op = src[i++], n = 0, off = 0;
  const piece = (at: number, len: number) => { // two and three bytes are written backwards, sixteen as two halves the other way round
    if (len === 2 || len === 3) for (let k = len - 1; k >= 0; k--) out[o++] = src[at + k];
    else if (len === 16) { out.set(src.subarray(at + 8, at + 16), o); out.set(src.subarray(at, at + 8), o + 8); o += 16; }
    else { out.set(src.subarray(at, at + len), o); o += len; }
  };
  const order = () => {
    const c = op >> 4;
    if (c === 0) { n = (op & 15) + 0x13; off = src[i++]; op = src[i++]; n += (op >> 3) & 16; off += ((op & 0x78) << 5) + 1; }
    else if (c === 1) { n = (op & 15) + 3; off = src[i++]; op = src[i++]; off += ((op & 0xf8) << 5) + 1; }
    else if (c === 2) { off = src[i] | (src[i + 1] << 8); i += 2; n = op & 7; if (op & 8) { off++; n += src[i++] << 3; op = src[i++]; n += ((op & 0xf8) << 8) + 0x100; } else { op = src[i++]; n += op & 0xf8; } }
    else { n = c; off = op & 15; op = src[i++]; off += ((op & 0xf8) << 1) + 1; }
  };
  if (op >> 4 === 2) { i += 2; n = src[i++] & 7; }
  while (i < end && o < size) {
    if (!n) { n = op + 8; if (n === 0x17) { let q = src[i++]; n += q; if (q === 0xff) do { q = src[i] | (src[i + 1] << 8); i += 2; n += q; } while (q === 0xffff && i < end); } }
    if (o + n > size) throw new Error('unknown instruction');
    while (n >= 32) { piece(i + 16, 16); piece(i, 16); i += 32; n -= 32; }
    for (const [at, len] of PIECES[n]) piece(i + at, len); i += n; n = 0;
    if (i >= end) break;
    op = src[i++]; order();
    for (;;) {
      if (o + n > size || off > o) throw new Error('unknown instruction');
      for (let k = 0; k < n; k++, o++) out[o] = out[o - off];
      n = op & 7; if (n || i >= end) break;
      op = src[i++]; if (op >> 4 === 0) break; if (op >> 4 === 15) op &= 15;
      order();
    }
  }
  return out;
}

function sections2007(d: Uint8Array): (name: string) => Part {
  const raw = unweave(d.subarray(0x80, 0x80 + 0x3d8), 3, 239), packed = i32(raw, 24), head = packed > 0 ? unpack2007(raw.subarray(32, 32 + packed), 0x110) : raw.slice(32, 32 + 0x110), H = (k: number) => i64(head, 8 * k);
  const system = (at: number, comp: number, size: number, times: number) => { const blocks = Math.ceil((((comp + 7) & ~7) * times) / 239), u = unweave(d.subarray(at, at + blocks * 255), blocks, 239); return comp < size ? unpack2007(u.subarray(0, comp), size) : u.slice(0, size); };
  const pm = system(0x480 + H(7), H(10), H(11), H(3)), pages = new Map<number, number>(); for (let i = 0, at = 0x480; i + 16 <= pm.length; i += 16) { const size = i64(pm, i), id = i64(pm, i + 8); if (size <= 0) break; if (id > 0) pages.set(id, at); at += size; }
  const sm = system(pages.get(H(24))!, H(22), H(25), H(27)), parts = new Map<string, { size: number; list: { at: number; id: number; size: number; comp: number }[] }>();
  for (let i = 0; i + 64 <= sm.length;) {
    const size = i64(sm, i), len = i64(sm, i + 32), n = i64(sm, i + 56); i += 64; if (len < 0 || len > 400 || n < 0 || n > 1e6) break; let name = ''; for (let j = 0; j + 1 < len; j += 2) { const c = sm[i + j] | (sm[i + j + 1] << 8); if (c) name += String.fromCharCode(c); } i += len;
    const list: { at: number; id: number; size: number; comp: number }[] = []; for (let j = 0; j < n; j++, i += 56) list.push({ at: i64(sm, i), id: i64(sm, i + 16), size: i64(sm, i + 24), comp: i64(sm, i + 32) });
    if (name) parts.set(name, { size, list });
  }
  return (name) => {
    const s = parts.get(name); if (!s) throw new Error(name); const list = [...s.list].sort((a, b) => a.at - b.at), open = new Map<number, Uint8Array>();
    const page = (k: number): Uint8Array => {
      const have = open.get(k); if (have) return have; const p = list[k], at = pages.get(p.id); let out: Uint8Array = new Uint8Array(p.size);
      if (at !== undefined) { const blocks = Math.ceil(((p.comp + 7) & ~7) / 251), u = unweave(d.subarray(at, at + blocks * 255), blocks, 251); out = p.comp < p.size ? unpack2007(u.subarray(0, p.comp), p.size) : u.slice(0, p.size); }
      if (open.size > 200) open.delete(open.keys().next().value as number); open.set(k, out); return out;
    };
    const find = (at: number) => { let a = 0, b = list.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (list[m].at <= at) a = m; else b = m - 1; } return a; };
    return { length: Math.max(s.size, ...(list.length ? [list[list.length - 1].at + list[list.length - 1].size] : [])), get: (at, n) => { const out = new Uint8Array(n); for (let k = find(at); k < list.length && list[k].at < at + n; k++) { const pg = page(k), o = at - list[k].at; out.set(pg.subarray(Math.max(0, o), Math.max(0, Math.min(pg.length, o + n))), Math.max(0, -o)); } return out; } };
  };
}

/** Where every object of the drawing starts, by its handle. */
function objectMap(m: Uint8Array): Map<number, number> {
  const out = new Map<number, number>(); let i = 0;
  const mc = (signed: boolean) => { let v = 0, k = 1; for (;;) { const b = m[i++]; if (b & 128) { v += (b & 127) * k; k *= 128; } else if (signed) { v += (b & 63) * k; return b & 64 ? -v : v; } else return v + b * k; } };
  while (i + 2 <= m.length) {
    const n = (m[i] << 8) | m[i + 1], end = i + n; if (n <= 2) break; i += 2;
    let h = 0, at = 0;
    while (i < end) { h += mc(false); at += mc(true); out.set(h, at); }
    i = end + 2;
  }
  return out;
}

type P2 = [number, number];
interface Ent { type: 'LINE' | 'LWPOLYLINE' | 'TEXT' | 'INSERT' | 'CURVE' | 'POLY' | 'VERTEX' | 'POINT'; b?: number[]; own?: number; scale?: [number, number]; grid?: [number, number, number, number]; layer: number; space: number | null; pts: P2[]; z?: number[]; text?: string; h?: number; rot?: number; closed?: boolean; block?: number }

/** With `full`, everything a drawing shows as lines is read: arcs, circles, ellipses, splines, old polylines, the scale and angle of blocks. */
export function readEntities(d: Uint8Array, full = false): { ents: Ent[]; layers: Map<number, string>; blocks: Map<number, string>; look: Map<number, { color?: string; off?: boolean }>; bases: Map<number, P2> } {
  const ver = String.fromCharCode(...d.slice(0, 6)), V = { AC1015: 2000, AC1018: 2004, AC1021: 2007, AC1024: 2010, AC1027: 2013, AC1032: 2018 }[ver];
  if (!V) throw new Error(ver);
  let src: Part = { length: d.length, get: (at, n) => d.subarray(at, at + n) }, map: Uint8Array;
  if (V === 2000) {
    let at = 0, size = 0; for (let k = 0, n = u32(d, 0x15); k < n; k++) if (d[0x19 + 9 * k] === 2) { at = u32(d, 0x1a + 9 * k); size = u32(d, 0x1e + 9 * k); }
    map = d.subarray(at, at + size);
  } else { const sec = V === 2007 ? sections2007(d) : sections(d), h = sec('AcDb:Handles'); map = h.get(0, h.length); src = sec('AcDb:AcDbObjects'); }
  const ents: Ent[] = [], layers = new Map<number, string>(), blocks = new Map<number, string>(), look = new Map<number, { color?: string; off?: boolean }>(), bases = new Map<number, P2>();
  const cp = new TextDecoder({ 28: 'windows-1250', 29: 'windows-1251', 30: 'windows-1252', 33: 'windows-1254', 34: 'windows-1253', 35: 'windows-1255', 36: 'windows-1256' }[d[0x13] | (d[0x14] << 8)] ?? 'windows-1252');
  const found: { own: number; e: Ent }[] = [];
  for (const [own, start] of [...objectMap(map)].sort((a, b) => a[1] - b[1])) { // in the order of the file: each page is opened once
    if (start <= 0 || start >= src.length) continue;
    try {
      const at = 0; let objs = src.get(start, 32);
      // size in bytes, then (2010 on) the size of the handle part in bits
      let i = at, size = 0, k = 0; for (;;) { const w = objs[i] | (objs[i + 1] << 8); i += 2; size += (w & 0x7fff) * 2 ** (15 * k++); if (!(w & 0x8000)) break; }
      let hbits = 0; if (V >= 2010) { k = 1; for (;;) { const b = objs[i++]; hbits += (b & 127) * k; k *= 128; if (!(b & 128)) break; } }
      const r = new Bits(objs, i * 8); let type: number, hAt: number;
      if (V >= 2010) { const c = r.bb(); type = c === 0 ? r.rc() : c === 1 ? r.rc() + 0x1f0 : r.rs(); hAt = i * 8 + size * 8 - hbits; } else { type = r.bs(); hAt = i * 8 + r.rl(); }
      const table = type === 51 || type === 49;
      if (!table && !(full ? FULL : BASIC).has(type)) continue;
      objs = r.d = src.get(start, i + size + 4);
      // texts lie apart, at the end of the data (2007 on)
      let str: Bits | null = null;
      if (V >= 2007) {
        const f = new Bits(objs, hAt - 1);
        if (f.b()) { const s = new Bits(objs, hAt - 17); let n = s.rs(), at2 = hAt - 17; if (n & 0x8000) { const hi = new Bits(objs, hAt - 33); n = (n & 0x7fff) | (hi.rs() << 15); at2 = hAt - 33; } str = new Bits(objs, at2 - n); }
      }
      const text = () => { if (V >= 2007) { if (!str) return ''; const n = str.bs(); let s = ''; for (let q = 0; q < n; q++) s += String.fromCharCode(str.rs()); return s; } const n = r.bs(), u = new Uint8Array(n); for (let q = 0; q < n; q++) u[q] = r.rc(); return cp.decode(u).replace(/\0+$/, ''); };
      r.h(); for (let n = r.bs(); n; n = r.bs()) { r.h(); r.p += n * 8; }
      if (table) { r.bl(); if (V >= 2004) r.b(); if (V >= 2013) r.b(); (type === 51 ? layers : blocks).set(own, text().replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, c: string) => String.fromCharCode(parseInt(c, 16)))); if (full && type === 49) { if (V < 2007) { r.b(); r.bs(); r.b(); } else r.bs(); r.b(); r.b(); r.b(); r.b(); r.b(); if (V >= 2004) r.bl(); const x = r.bd(), y = r.bd(); if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e12 && Math.abs(y) < 1e12) bases.set(own, [x, y]); } if (full && type === 51) try { if (V < 2007) { r.b(); r.bs(); r.b(); } else r.bs(); const v = r.bs(); let c: string | undefined; const n = r.bs(); if (V >= 2004) { const rgb = r.bl(); c = rgb >>> 24 === 0xc2 ? `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}` : aciColor(rgb & 255); } else c = aciColor(Math.abs(n << 16 >> 16)); look.set(own, { color: c, off: (v & 1) === 1 || (v & 2) === 2 }); } catch { /* the look of a layer is not needed */ } continue; }
      if (r.b()) r.p += (V >= 2010 ? r.bll() : r.rl()) * 8;
      const mode = r.bb(), react = r.bl(), noX = V >= 2004 ? r.b() : 0; if (V >= 2013) r.b();
      const noLinks = V < 2004 ? r.b() : 1;
      let colourRef = false;
      if (V >= 2004) { const c = r.bs(); if (c & 0x8000) r.bl(); colourRef = !!(c & 0x4000); if (c & 0x2000) r.bl(); } else r.bs();
      r.bd(); const lt = r.bb() === 3 ? 1 : 0, ps = r.bb() === 3 ? 1 : 0; let extra = lt + ps; // references that follow the layer
      if (V >= 2007) { if (r.bb() === 3) extra++; r.rc(); } if (V >= 2010) extra += r.b() + r.b() + r.b();
      r.bs(); r.rc();
      const e: Ent = { type: 'LINE', layer: 0, space: null, pts: [] };
      if (type === 19) { const flat = r.b(), x = r.rd(), x2 = r.dd(x), y = r.rd(), y2 = r.dd(y); e.pts = [[x, y], [x2, y2]]; if (!flat) { const z = r.rd(); e.z = [z, r.dd(z)]; } }
      else if (type === 77) {
        e.type = 'LWPOLYLINE'; const f = r.bs(); let flip = false; if (f & 4) r.bd(); if (f & 8) { const z = r.bd(); e.z = [z]; } if (f & 2) r.bd(); if (f & 1) { r.bd(); r.bd(); flip = r.bd() < 0; }
        const n = r.bl(), nb = f & 16 ? r.bl() : 0; if (f & 1024) r.bl(); if (f & 32) r.bl();
        if (n > 200000) continue;
        let p: P2 = [0, 0]; for (let q = 0; q < n; q++) { p = q ? [r.dd(p[0]), r.dd(p[1])] : [r.rd(), r.rd()]; e.pts.push(p); }
        e.closed = !!(f & 512); if (full && nb && nb < 200000) { e.b = []; for (let q = 0; q < nb; q++) e.b.push(r.bd()); } if (full && flip) { e.pts = e.pts.map(([x, y]) => [-x, y]); e.b = e.b?.map((q) => -q); }
      } else if (type === 1) {
        e.type = 'TEXT'; const f = r.rc(); if (!(f & 1)) r.rd(); const x = r.rd(), y = r.rd(); if (!(f & 2)) { r.dd(x); r.dd(y); } r.be(); r.bt();
        if (!(f & 4)) r.rd(); e.rot = f & 8 ? 0 : r.rd(); e.h = r.rd(); if (!(f & 16)) r.rd(); e.pts = [[x, y]]; e.text = text();
      } else if (type === 44) {
        e.type = 'TEXT'; e.pts = [[r.bd(), r.bd()]]; r.bd(); r.bd(); r.bd(); r.bd(); const dx = r.bd(), dy = r.bd(); r.bd(); r.bd(); if (V >= 2007) r.bd(); e.h = r.bd(); e.rot = Math.atan2(dy, dx); r.bs(); r.bs(); r.bd(); r.bd(); e.text = text();
      } else if (type === 17 || type === 18) {
        e.type = 'CURVE'; const x = r.bd(), y = r.bd(); r.bd(); const R = r.bd(); r.bt(); const flip = r.be(), p = type === 17 ? (() => { const a = r.bd(); return arcPoints(x, y, R, a, r.bd()); })() : arcPoints(x, y, R, 0, 2 * Math.PI); e.pts = flip ? p.map(([q, w]) => [-q, w]) : p; if (!(R > 0)) e.pts = [];
      } else if (type === 35) {
        e.type = 'CURVE'; const x = r.bd(), y = r.bd(); r.bd(); const mx = r.bd(), my = r.bd(); r.bd(); r.bd(); r.bd(); const flip = r.bd() < 0, k = r.bd(), a = r.bd(); e.pts = ellipsePoints(x, y, mx, my, flip ? -k : k, a, r.bd());
      } else if (type === 36) {
        e.type = 'CURVE'; let how = r.bl(); if (V >= 2013) { const fl = r.bl(); r.bl(); if (fl & 1) how = 2; } const deg = r.bl();
        if (how === 2) { r.bd(); for (let q = 0; q < 6; q++) r.bd(); const n = r.bl(); if (n > 50000) continue; for (let q = 0; q < n; q++) { e.pts.push([r.bd(), r.bd()]); r.bd(); } }
        else { r.b(); r.b(); r.b(); r.bd(); r.bd(); const nk = r.bl(), nc = r.bl(), w = r.b(); if (nk > 50000 || nc > 50000) continue; const kn: number[] = [], ws: number[] = [], c: P2[] = []; for (let q = 0; q < nk; q++) kn.push(r.bd()); for (let q = 0; q < nc; q++) { c.push([r.bd(), r.bd()]); r.bd(); if (w) ws.push(r.bd()); } e.pts = splinePoints(deg, kn, c, ws); }
      } else if (type === 27) { e.type = 'POINT'; e.pts = [[r.bd(), r.bd()]]; }
      else if (type === 15 || type === 16) { e.type = 'POLY'; e.b = []; e.own = own; if (type === 15) { const f = r.bs(); e.closed = !!(f & 1); if (f & 80) continue; } else { r.rc(); e.closed = !!(r.rc() & 1); } }
      else if (type === 10 || type === 11) { e.type = 'VERTEX'; const f = r.rc(); if (f & 16) continue; e.pts = [[r.bd(), r.bd()]]; r.bd(); if (type === 10) { const w = r.bd(); if (w >= 0) r.bd(); e.b = [r.bd()]; } }
      else {
        e.type = 'INSERT'; e.pts = [[r.bd(), r.bd()]];
        if (full) { r.bd(); const k = r.bb(); let x = 1, y = 1; if (k === 0) { x = r.rd(); y = r.dd(x); r.dd(x); } else if (k === 1) { y = r.dd(1); r.dd(1); } else if (k === 2) x = y = r.rd(); e.rot = r.bd(); r.bd(); r.bd(); if (r.bd() < 0) { e.pts = [[-e.pts[0][0], e.pts[0][1]]]; x = -x; e.rot = -e.rot; } e.scale = [x, y]; r.b(); if (type === 8) { const nc = r.bs(), nr = r.bs(), dc = r.bd(), dr = r.bd(); e.grid = [nc, nr, dc, dr]; } }
      }
      // the handle part: owner, reactors, dictionary, colour, layer … and the block of an insert at its end
      const q = new Bits(objs, hAt), next = () => refOf(q.h(), own);
      if (mode === 0) e.space = next(); else e.space = mode === 2 ? -2 : -1;
      for (let j = 0; j < react; j++) q.h(); if (!noX) q.h(); if (!noLinks) { q.h(); q.h(); } if (colourRef) q.h();
      e.layer = next();
      if (type === 7 || type === 8) { for (let j = 0; j < extra; j++) q.h(); e.block = next(); }
      found.push({ own, e });
    } catch { /* one object that cannot be read does not stop the drawing */ }
  }
  for (const f of found.sort((a, b) => a.own - b.own)) ents.push(f.e);
  return { ents, layers, blocks, look, bases };
}

/** The model space of a drawing as a small DXF (lines, polylines, texts, block positions, layers). */
export function dwgToDxf(d: Uint8Array): string {
  const { ents, layers, blocks } = readEntities(d), out: (string | number)[] = [0, 'SECTION', 2, 'ENTITIES'];
  const model = new Set([...blocks].filter(([, n]) => /^\*model_space$/i.test(n)).map(([h]) => h));
  for (const e of ents) {
    if (e.space !== -2 && !model.has(e.space ?? 0)) continue; // paper sheets and the inside of blocks
    const [a, b] = e.pts; if (!a || !e.pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
    out.push(0, e.type, 8, layers.get(e.layer) ?? '0');
    if (e.type === 'LINE') out.push(10, a[0], 20, a[1], 30, e.z?.[0] ?? 0, 11, b[0], 21, b[1], 31, e.z?.[1] ?? 0);
    else if (e.type === 'LWPOLYLINE') { out.push(90, e.pts.length, 70, e.closed ? 1 : 0); if (e.z) out.push(38, e.z[0]); for (const p of e.pts) out.push(10, p[0], 20, p[1]); }
    else if (e.type === 'TEXT') out.push(10, a[0], 20, a[1], 40, e.h ?? 1, 1, (e.text ?? '').replace(/[\r\n]+/g, ' '), 50, +(((e.rot ?? 0) * 180) / Math.PI).toFixed(4));
    else out.push(2, blocks.get(e.block ?? 0) ?? '?', 10, a[0], 20, a[1]);
  }
  out.push(0, 'ENDSEC', 0, 'EOF');
  return out.join('\n');
}

const BASIC = new Set([1, 7, 19, 44, 77]), FULL = new Set([1, 7, 8, 10, 11, 15, 16, 17, 18, 19, 27, 35, 36, 44, 77]);
/** The whole drawing for showing: the model space with its blocks (app/backdrop.ts). */
export function dwgDrawing(d: Uint8Array): CadSource {
  const { ents, layers, blocks, look, bases } = readEntities(d, true), out: CadSource = { model: [], blocks: new Map(), layers: new Map() }; for (const [h, n] of layers) out.layers.set(n, look.get(h) ?? {});
  const model = new Set([...blocks].filter(([, n]) => /^\*model_space$/i.test(n)).map(([h]) => h)), paper = new Set([...blocks].filter(([, n]) => /^\*paper_space/i.test(n)).map(([h]) => h)), poly = new Map(ents.filter((e) => e.type === 'POLY').map((e) => [e.own!, e]));
  for (const e of ents) if (e.type === 'VERTEX') { const q = poly.get(e.space ?? -9); if (q) { q.pts.push(...e.pts); q.b!.push(e.b?.[0] ?? 0); } }
  const good = (p: P2[]) => p.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]) && Math.abs(q[0]) < 1e12 && Math.abs(q[1]) < 1e12);
  for (const e of ents) {
    if (e.type === 'VERTEX' || !e.pts.length || !good(e.pts) || e.space === -1 || paper.has(e.space ?? -9)) continue;
    const layer = layers.get(e.layer) ?? '0', at = e.pts[0]; let to = out.model; if (e.space !== -2 && !model.has(e.space ?? -9)) { const k = String(e.space); let b = out.blocks.get(k); if (!b) out.blocks.set(k, (b = { base: bases.get(e.space ?? -9) ?? [0, 0], prims: [] })); to = b.prims; }
    if (e.type === 'TEXT') { if (e.text) to.push({ layer, text: { x: at[0], y: at[1], h: e.h ?? 1, rot: ((e.rot ?? 0) * 180) / Math.PI, s: plainText(e.text) } }); }
    else if (e.type === 'POINT') to.push({ layer, dot: at });
    else if (e.type === 'INSERT') { const g = e.grid; to.push({ layer, insert: { block: String(e.block), x: at[0], y: at[1], sx: e.scale?.[0] ?? 1, sy: e.scale?.[1] ?? 1, rot: e.rot ?? 0, ...(g ? { cols: g[0], rows: g[1], dc: g[2], dr: g[3] } : {}) } }); }
    else if (e.pts.length > 1) to.push({ layer, line: e.b || e.closed ? bulged(e.pts, e.b ?? [], !!e.closed) : e.pts });
  }
  return out;
}

export function readDwg(data: Uint8Array, name: string): string {
  const ver = String.fromCharCode(...data.slice(0, 6));
  if (!/^AC10\d\d$/.test(ver)) throw new Error(`${name} is not an AutoCAD drawing.`);
  if (!['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032'].includes(ver)) throw new Error(`${name} is saved in an AutoCAD format from before 2000, which cannot be read directly. ${SAVE_AS}`);
  let out: string;
  try { out = dwgToDxf(data); } catch { throw new Error(`${name} could not be read: the drawing is damaged or protected. ${SAVE_AS}`); }
  if (!/\n(LINE|LWPOLYLINE|TEXT|INSERT)\n/.test(out)) throw new Error(`${name}: no lines or texts were found in the model space.`);
  return out;
}
