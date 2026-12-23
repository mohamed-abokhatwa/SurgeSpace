// A small read-only reader for SQLite database files (published file format): enough to take the tables of a model
// saved by another program without shipping a database engine.
type Cell = number | string | Uint8Array | null;
export type Row = Record<string, Cell>;

export class SqliteFile {
  private readonly d: Uint8Array;
  private readonly v: DataView;
  private readonly page: number;
  private readonly usable: number;
  private readonly tables = new Map<string, { root: number; cols: string[]; rowid: number }>();
  constructor(d: Uint8Array) {
    this.d = d; this.v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (new TextDecoder().decode(d.subarray(0, 15)) !== 'SQLite format 3') throw new Error('This is not a model database (SQLite) file.');
    const p = this.v.getUint16(16); this.page = p === 1 ? 65536 : p; this.usable = this.page - d[20];
    if (this.v.getUint32(56) > 1) throw new Error('The text of this database is stored in a form that is not supported.');
    for (const r of this.walk(1)) {
      const [type, name, , root, sql] = r.cells;
      if (type !== 'table' || typeof sql !== 'string' || /WITHOUT\s+ROWID/i.test(sql)) continue;
      const { cols, rowid } = columns(sql); this.tables.set(String(name), { root: Number(root), cols, rowid });
    }
  }
  has(t: string) { return this.tables.has(t); }
  rows(t: string): Row[] {
    const m = this.tables.get(t); if (!m) return [];
    const out: Row[] = [];
    for (const r of this.walk(m.root)) { const o: Row = {}; m.cols.forEach((c, i) => { o[c] = i === m.rowid && r.cells[i] === null ? r.id : r.cells[i] ?? null; }); out.push(o); }
    return out;
  }
  private varint(p: number): [number, number] {
    let x = 0; for (let i = 0; i < 8; i++) { const b = this.d[p + i]; x = x * 128 + (b & 127); if (b < 128) return [x, p + i + 1]; }
    return [x * 256 + this.d[p + 8], p + 9];
  }
  private *walk(root: number): Generator<{ id: number; cells: Cell[] }> {
    const stack = [root]; let left = Math.ceil(this.d.length / this.page) + 1;
    while (stack.length) {
      if (left-- < 0) throw new Error('The database file is damaged.');
      const pg = stack.pop()!, base = (pg - 1) * this.page, h = base + (pg === 1 ? 100 : 0), type = this.d[h], n = this.v.getUint16(h + 3);
      if (type === 5) {
        const kids: number[] = []; for (let i = 0; i < n; i++) kids.push(this.v.getUint32(base + this.v.getUint16(h + 12 + 2 * i)));
        kids.push(this.v.getUint32(h + 8)); stack.push(...kids.reverse());
      } else if (type === 13) for (let i = 0; i < n; i++) {
        let p = base + this.v.getUint16(h + 8 + 2 * i), size: number, id: number;
        [size, p] = this.varint(p); [id, p] = this.varint(p);
        yield { id, cells: this.record(this.payload(p, size)) };
      }
    }
  }
  /** The bytes of a row; a long one runs on through overflow pages. */
  private payload(p: number, size: number): Uint8Array {
    const U = this.usable, X = U - 35; if (size <= X) return this.d.subarray(p, p + size);
    const M = Math.floor(((U - 12) * 32) / 255) - 23, K = M + ((size - M) % (U - 4)), local = K <= X ? K : M;
    const out = new Uint8Array(size); out.set(this.d.subarray(p, p + local)); let o = local, next = this.v.getUint32(p + local);
    while (next && o < size) { const b = (next - 1) * this.page, n = Math.min(U - 4, size - o); out.set(this.d.subarray(b + 4, b + 4 + n), o); o += n; next = this.v.getUint32(b); }
    return out;
  }
  private record(b: Uint8Array): Cell[] {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), vi = (p: number): [number, number] => { let x = 0; for (let i = 0; i < 9; i++) { const c = b[p + i]; x = x * 128 + (c & 127); if (c < 128) return [x, p + i + 1]; } return [x, p + 9]; };
    let [head, p] = vi(0); const types: number[] = []; while (p < head) { let t: number; [t, p] = vi(p); types.push(t); }
    const out: Cell[] = []; let o = head;
    const int = (n: number) => { let x = v.getInt8(o); for (let i = 1; i < n; i++) x = x * 256 + b[o + i]; o += n; return x; };
    for (const t of types) {
      if (t === 0) out.push(null); else if (t <= 4) out.push(int(t)); else if (t === 5) out.push(int(6)); else if (t === 6) out.push(int(8));
      else if (t === 7) { out.push(v.getFloat64(o)); o += 8; } else if (t === 8) out.push(0); else if (t === 9) out.push(1);
      else { const n = (t - (t % 2 ? 13 : 12)) / 2, s = b.subarray(o, o + n); o += n; out.push(t % 2 ? new TextDecoder().decode(s) : s); }
    }
    return out;
  }
}

/** Column names of a CREATE TABLE statement, and which one is the row number. */
function columns(sql: string): { cols: string[]; rowid: number } {
  const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')')), parts: string[] = []; let depth = 0, cur = '', q = '';
  for (const c of body) { if (q) { if (c === q) q = ''; } else if (c === "'" || c === '"' || c === '`') q = c; else if (c === '(') depth++; else if (c === ')') depth--; if (c === ',' && !depth && !q) { parts.push(cur); cur = ''; } else cur += c; }
  parts.push(cur);
  const defs = parts.map((x) => x.trim()).filter((x) => x && !/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)\b/i.test(x));
  const cols = defs.map((x) => (/^[`"[](.+?)[`"\]]/.exec(x)?.[1] ?? x.split(/\s/)[0]));
  return { cols, rowid: defs.findIndex((x) => /\bINTEGER\s+PRIMARY\s+KEY/i.test(x)) };
}
