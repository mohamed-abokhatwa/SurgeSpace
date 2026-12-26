// Shapefiles (ESRI, 1998 format description): points and lines with their table (.dbf) and coordinate system (.prj), as the features that
// the GIS import takes. Several layers can come together, one by one or in a zip. Latitudes and longitudes are brought to UTM metres.
import type { GeoJSON } from './exchange';
import { toUTM, utmZone, type CRS } from './geo';

export interface NamedFile { name: string; data: Uint8Array }
type Feature = GeoJSON['features'][number];
const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);

/** Shapes of a .shp file: points and polylines, with their height where there is one. Other kinds give null, in their place in the row order; with `areas`, the outlines of areas come as lines too. */
export function readShp(d: Uint8Array, areas = false): (Feature['geometry'] | null)[] {
  const v = view(d), out: (Feature['geometry'] | null)[] = []; if (d.length < 100 || v.getInt32(0) !== 9994) throw new Error('This is not a shapefile (.shp).');
  for (let o = 100; o + 12 <= d.length; ) {
    const len = v.getInt32(o + 4) * 2, a = o + 8, end = Math.min(a + len, d.length), type = v.getInt32(a, true), base = type % 10, z = type > 10 && type < 20; o = a + len; if (len < 4) { out.push(null); continue; }
    const xy = (p: number) => [v.getFloat64(p, true), v.getFloat64(p + 8, true)], real = (h: number) => Number.isFinite(h) && h > -1e30;
    if (base === 1) { const c = xy(a + 4); if (z && a + 28 <= end) { const h = v.getFloat64(a + 20, true); if (real(h)) c.push(h); } out.push({ type: 'Point', coordinates: c }); }
    else if (base === 8) { const n = v.getInt32(a + 36, true), c = Array.from({ length: n }, (_, i) => xy(a + 40 + 16 * i)); if (z) c.forEach((q, i) => { const p = a + 40 + 16 * n + 16 + 8 * i; if (p + 8 <= end && real(v.getFloat64(p, true))) q.push(v.getFloat64(p, true)); }); out.push({ type: 'MultiPoint', coordinates: c }); }
    else if (base === 3 || (areas && base === 5)) {
      const parts = v.getInt32(a + 36, true), n = v.getInt32(a + 40, true), at = Array.from({ length: parts }, (_, i) => v.getInt32(a + 44 + 4 * i, true)), p0 = a + 44 + 4 * parts, pts = Array.from({ length: n }, (_, i) => xy(p0 + 16 * i)), z0 = p0 + 16 * n + 16;
      if (z) pts.forEach((q, i) => { if (z0 + 8 * i + 8 <= end) { const h = v.getFloat64(z0 + 8 * i, true); if (real(h)) q.push(h); } });
      out.push({ type: 'MultiLineString', coordinates: at.map((s, i) => pts.slice(s, at[i + 1] ?? n)) });
    } else out.push(null);
  }
  return out;
}

/** Rows of a .dbf table, in order; deleted rows stay as null, so that the order still fits the shapes. */
export function readDbf(d: Uint8Array, codepage?: string): (Record<string, unknown> | null)[] {
  const v = view(d), n = v.getUint32(4, true), head = v.getUint16(8, true), size = v.getUint16(10, true), fields: { name: string; type: string; at: number; len: number }[] = [];
  let enc = 'utf-8'; const cp = (codepage ?? '').trim().toLowerCase().replace(/^(cp|ansi|windows)[- ]?/, ''); if (/^125\d$/.test(cp)) enc = `windows-${cp}`; else if (/8859[-_ ]?(\d+)/.test(cp)) enc = `iso-8859-${/8859[-_ ]?(\d+)/.exec(cp)![1]}`;
  const td = (() => { try { return new TextDecoder(enc); } catch { return new TextDecoder(); } })(), ascii = new TextDecoder('latin1');
  let at = 1; for (let o = 32; o + 32 <= head && d[o] !== 13; o += 32) { const z = d.subarray(o, o + 11), k = z.indexOf(0), len = d[o + 16]; fields.push({ name: td.decode(z.subarray(0, k < 0 ? 11 : k)).trim(), type: String.fromCharCode(d[o + 11]), at, len }); at += len; }
  const rows: (Record<string, unknown> | null)[] = [];
  for (let i = 0; i < n; i++) {
    const o = head + i * size; if (o + size > d.length + 1) break; if (d[o] === 42) { rows.push(null); continue; } const row: Record<string, unknown> = {};
    for (const f of fields) { const raw = d.subarray(o + f.at, o + f.at + f.len); if (f.type === 'O') { row[f.name] = view(raw).getFloat64(0, true); continue; } if (f.type === 'I') { row[f.name] = view(raw).getInt32(0, true); continue; }
      const s = (f.type === 'C' ? td : ascii).decode(raw).replace(/\0+$/, '').trim(); row[f.name] = s === '' || /^\*+$/.test(s) ? null : f.type === 'N' || f.type === 'F' ? Number(s.replace(',', '.')) : f.type === 'L' ? /[YyTt1]/.test(s) : s; }
    rows.push(row);
  }
  return rows;
}

/** What the .prj text says: degrees, a UTM zone, web maps, or some other plane system in metres or feet. */
export function readPrj(text: string): { degrees: boolean; unit: number; crs?: CRS; name: string } {
  const name = /^\s*(?:PROJCS|GEOGCS|PROJCRS|GEOGCRS)\["([^"]+)"/i.exec(text)?.[1] ?? '', plane = /^\s*PROJ/i.test(text); if (!plane) return { degrees: true, unit: 1, name };
  const units = [...text.matchAll(/(?:UNIT|LENGTHUNIT)\["([^"]+)"\s*,\s*([\d.eE+-]+)/gi)], unit = Number(units[units.length - 1]?.[2]) || 1; // the last unit is that of the plane coordinates
  const zone = /UTM[_ ]zone[_ ](\d{1,2})[_ ]?([NS])?/i.exec(name), metres = Math.abs(unit - 1) < 1e-9;
  return { degrees: false, unit, name, ...(metres && zone ? { crs: { kind: 'utm' as const, zone: Number(zone[1]), south: zone[2]?.toUpperCase() === 'S' } } : metres && /web[_ ]mercator|pseudo[-_ ]?mercator/i.test(name) ? { crs: { kind: 'webmercator' as const } } : {}) };
}

/** Files of a zip archive (stored or deflated). */
export async function unzip(d: Uint8Array): Promise<NamedFile[]> {
  const v = view(d), out: NamedFile[] = []; let e = d.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('This zip file cannot be read.');
  let o = v.getUint32(e + 16, true); const n = v.getUint16(e + 10, true), td = new TextDecoder();
  for (let i = 0; i < n && v.getUint32(o, true) === 0x02014b50; i++) {
    const how = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true), nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true), at = v.getUint32(o + 42, true), name = td.decode(d.subarray(o + 46, o + 46 + nl)); o += 46 + nl + xl + cl;
    if (name.endsWith('/') || !/\.(shp|dbf|prj|cpg|kml|geojson)$/i.test(name) || /(^|\/)(\._|__MACOSX)/.test(name)) continue; const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = d.slice(s, s + size);
    if (how !== 0 && how !== 8) throw new Error(`${name} is packed in a way this reader does not know.`);
    out.push({ name, data: how === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) });
  }
  return out;
}

const KINDS: [RegExp, string][] = [[/air.?valve|\barv|air.?release|vent/i, 'airValve'], [/hydrant/i, 'junction'], [/reserv|source|well|intake/i, 'reservoir'], [/tank/i, 'tank'], [/pump/i, 'pump'], [/check|nrv|non.?return/i, 'nrv'], [/valve/i, 'valve']];
/** Layers put together: every feature with its table row; the name of a point layer tells what its points are, unless their row does. */
export async function shapefiles(files: NamedFile[]): Promise<{ g: GeoJSON; crs?: CRS; notes: string[] }> {
  let all = files; for (const f of files) if (/\.zip$/i.test(f.name)) all = [...all, ...await unzip(f.data)];
  const base = (n: string) => n.split(/[\\/]/).pop()!.replace(/\.\w+$/, ''), of = (b: string, ext: RegExp) => all.find((f) => ext.test(f.name) && base(f.name).toLowerCase() === b.toLowerCase()), notes: string[] = [], features: Feature[] = [], text = new TextDecoder();
  const layers = all.filter((f) => /\.shp$/i.test(f.name)); if (!layers.length) throw new Error('No .shp file was found. Pick the .shp together with its .dbf and .prj, or a zip that holds them.');
  let crs: CRS | undefined, zone: ReturnType<typeof utmZone> | undefined; const plain: string[] = [], noTable: string[] = [], systems = new Set<string>();
  for (const l of layers) {
    const b = base(l.name), shapes = readShp(l.data), table = of(b, /\.dbf$/i), cpg = of(b, /\.cpg$/i), rows = table ? readDbf(table.data, cpg && text.decode(cpg.data)) : [], prj = of(b, /\.prj$/i), sys = prj && readPrj(text.decode(prj.data)); if (!table) noTable.push(b);
    const first = shapes.find((s) => s) as { type: string; coordinates: never[] } | undefined, p0 = first && (first.coordinates.flat(3) as number[]), degrees = sys ? sys.degrees : !!p0 && Math.abs(p0[0]) <= 180 && Math.abs(p0[1]) <= 90, unit = sys?.unit ?? 1; if (!sys && !degrees) plain.push(b); if (sys) systems.add(sys.name);
    if (degrees && p0) { zone ??= utmZone(p0[1], p0[0]); crs = { kind: 'utm', ...zone }; } else crs ??= sys?.crs;
    const move = (c: number[]): number[] => { const [x, y] = degrees ? toUTM(c[1], c[0], zone!.zone, zone!.south) : [c[0] * unit, c[1] * unit]; return c.length > 2 ? [x, y, c[2] * unit] : [x, y]; }, kind = KINDS.find(([re]) => re.test(b))?.[1];
    shapes.forEach((s, i) => { const row = rows[i]; if (!s || row === null) return; const co = s.type === 'Point' ? move(s.coordinates as number[]) : s.type === 'MultiPoint' ? (s.coordinates as number[][]).map(move) : (s.coordinates as number[][][]).map((q) => q.map(move)); features.push({ type: 'Feature', geometry: { type: s.type, coordinates: co }, properties: { ...(row ?? {}), ...(s.type.includes('Point') && kind ? { layerKind: kind } : {}), ...(unit !== 1 ? { lengthUnit: unit } : {}) } }); });
    if (!shapes.some(Boolean)) notes.push(`Layer ${b} holds no points or lines and was left out.`);
  }
  if (noTable.length) notes.push(`No table (.dbf) came with ${noTable.join(', ')}: diameters, materials and levels are missing there. Pick all files of the layer.`);
  if (zone) notes.push(`Latitudes and longitudes were brought to metres in UTM zone ${zone.zone}${zone.south ? 'S' : 'N'}.`); if (plain.length) notes.push(`No coordinate system (.prj) came with ${plain.join(', ')}: the coordinates were taken as metres.`);
  if (systems.size > 1 && !zone) notes.push(`The layers have different coordinate systems (${[...systems].join(', ')}): check that they lie on top of each other.`);
  return { g: { type: 'FeatureCollection', features }, crs, notes };
}
