// Files opened as drawings under the model: DWG and DXF, shapefiles (also zipped) and GeoJSON, pictures (with their world file) and PDF sheets.
import type { Backdrop, Network } from '../engine/types';
import { flatten, gisDrawing, makeBackdrop, netBox, onModel, pictureDrop, placeOver, readDxf, worldFile, type CadSource, type GisLayer } from './backdrop';
import type { CRS } from './geo';
import { readDbf, readPrj, readShp, unzip, type NamedFile } from './shapefile';

export const BACKDROP_TYPES = '.dwg,.dxf,.shp,.dbf,.prj,.cpg,.zip,.geojson,.json,.kml,.kmz,.png,.jpg,.jpeg,.webp,.gif,.bmp,.pgw,.pngw,.jgw,.jpgw,.wld,.pdf';
export type DrawingUnit = 'auto' | 'm' | 'mm' | 'cm' | 'ft';
const METRES: Record<Exclude<DrawingUnit, 'auto'>, number> = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048 };
const ext = (n: string) => n.split('.').pop()!.toLowerCase(), base = (n: string) => n.split(/[\\/]/).pop()!.replace(/\.\w+$/, '');
const LABEL = /^(name|label|title|street|road|st_?name|text|id|no|number|code)$/i;
const label = (row: Record<string, unknown> | null | undefined) => { if (!row) return undefined; const keys = Object.keys(row).filter((k) => LABEL.test(k) && row[k] !== null && row[k] !== ''), k = keys.find((x) => /name|label|title|street|road|text/i.test(x)) ?? keys[0]; return k ? String(row[k]).slice(0, 80) : undefined; };

/** Google Earth places: a layer for every folder. */
export function kmlLayers(xml: string, name: string): GisLayer[] {
  const out = new Map<string, GisLayer>(), folders: string[] = [], clean = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
  for (const m of xml.matchAll(/<Folder\b[^>]*>(?:\s*<name>([\s\S]*?)<\/name>)?|<\/Folder>|<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/g)) {
    if (m[0].startsWith('</F')) { folders.pop(); continue; } if (m[2] === undefined) { folders.push(clean(m[1] ?? '') || name); continue; }
    const k = folders[folders.length - 1] ?? name, t = /<name>([\s\S]*?)<\/name>/.exec(m[2]), geometries: NonNullable<GisLayer['shapes'][number]['g']>[] = [];
    for (const g of m[2].matchAll(/<(Point|LineString|LinearRing)\b[^>]*>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)) { const c = g[2].trim().split(/\s+/).map((q) => q.split(',').map(Number)).filter((q) => q.length >= 2 && Number.isFinite(q[0]) && Number.isFinite(q[1])); if (c.length) geometries.push(g[1] === 'Point' ? { type: 'Point', coordinates: c[0] } : { type: 'LineString', coordinates: c }); }
    if (!geometries.length) continue; let l = out.get(k); if (!l) out.set(k, (l = { name: k, shapes: [], crs: 'degrees' })); l.shapes.push({ g: geometries.length === 1 ? geometries[0] : { type: 'GeometryCollection', geometries }, label: t ? clean(t[1]).slice(0, 80) : undefined });
  }
  return [...out.values()];
}

/** GIS files as layers. */
export async function gisLayers(files: NamedFile[]): Promise<GisLayer[]> {
  let all = files; for (const f of files) if (/^(zip|kmz)$/.test(ext(f.name))) all = [...all, ...await unzip(f.data)]; const out: GisLayer[] = [], td = new TextDecoder();
  for (const f of all.filter((x) => /^(geo)?json$/.test(ext(x.name)))) { const g = JSON.parse(td.decode(f.data)) as { type?: string; features?: { geometry: GisLayer['shapes'][number]['g']; properties?: Record<string, unknown> }[]; crs?: { properties?: { name?: string } } }; const list = g.type === 'FeatureCollection' ? g.features ?? [] : g.type === 'Feature' ? [g as never] : null; if (!list) throw new Error(`${f.name} is not a GeoJSON file.`);
    const code = /EPSG:+(\d+)/i.exec(g.crs?.properties?.name ?? '')?.[1], n = Number(code), crs: GisLayer['crs'] = n >= 32601 && n <= 32660 ? { kind: 'utm', zone: n - 32600, south: false } : n >= 32701 && n <= 32760 ? { kind: 'utm', zone: n - 32700, south: true } : n === 3857 ? { kind: 'webmercator' } : n === 4326 ? 'degrees' : undefined;
    out.push({ name: base(f.name), shapes: list.map((x) => ({ g: x.geometry, label: label(x.properties) })), ...(crs ? { crs } : {}) }); }
  for (const f of all.filter((x) => ext(x.name) === 'kml')) out.push(...kmlLayers(td.decode(f.data), base(files.find((x) => ext(x.name) === 'kmz')?.name ?? f.name)));
  for (const l of all.filter((x) => ext(x.name) === 'shp')) { const b = base(l.name).toLowerCase(), of = (e: string) => all.find((x) => ext(x.name) === e && base(x.name).toLowerCase() === b), dbf = of('dbf'), cpg = of('cpg'), prj = of('prj'), rows = dbf ? readDbf(dbf.data, cpg && td.decode(cpg.data)) : [], sys = prj && readPrj(td.decode(prj.data));
    out.push({ name: base(l.name), shapes: readShp(l.data, true).map((g, i) => ({ g: rows[i] === null ? null : g, label: label(rows[i]) })), ...(sys ? { crs: sys.degrees ? 'degrees' as const : sys.crs, unit: sys.unit } : {}) }); }
  return out;
}

/** Vector files. Pictures are read by the panel, which has a screen to read them with. */
export async function openDrawings(files: NamedFile[], net: Network, unit: DrawingUnit = 'auto'): Promise<{ drops: Backdrop[]; crs?: CRS; notes: string[] }> {
  const drops: Backdrop[] = [], notes: string[] = []; let crs: CRS | undefined;
  for (const f of files.filter((x) => /^(dwg|dxf)$/.test(ext(x.name)))) {
    const src: CadSource = ext(f.name) === 'dwg' ? (await import('./dwg')).dwgDrawing(f.data) : readDxf(new TextDecoder().decode(f.data), (await import('./intake')).plainText);
    const m = makeBackdrop(f.name, 'cad', flatten(src), unit === 'auto' ? undefined : METRES[unit]); drops.push(m.drop); notes.push(...m.notes);
  }
  const gis = files.filter((x) => /^(shp|dbf|prj|cpg|zip|geojson|json|kml|kmz)$/.test(ext(x.name)));
  if (gis.length) { const layers = await gisLayers(gis); if (!layers.length) throw new Error('No .shp file was found. Pick the .shp together with its .dbf and .prj, or a zip that holds them.'); const g = gisDrawing(layers, net.crs); notes.push(...g.notes); crs = net.crs ? undefined : g.crs; const m = makeBackdrop(layers.length === 1 ? layers[0].name : `${layers[0].name} + ${layers.length - 1}`, 'gis', g.d, 1); m.drop.layers!.forEach((l) => { if ((l.texts?.length ?? 0) > 3000) delete l.texts; }); drops.push(m.drop); notes.push(...m.notes); }
  const at = drops.map((d) => { if (onModel(d, net)) return d; notes.push(`${d.name} lies far from the model by its own coordinates, so it was put over the model at its true size. Line it up with two points, or press "Its own place".`); return placeOver(d, net); });
  return { drops: at, crs, notes };
}
/** A picture, placed by its world file, else across the model. */
export function openPicture(name: string, src: string, w: number, h: number, world: string | undefined, net: Network): { drop: Backdrop; note?: string } {
  const box = world ? worldFile(world, w, h) : null; if (box) { const d = pictureDrop(name, src, box); return onModel(d, net) ? { drop: d } : { drop: placeOver(d, net), note: `${name} lies far from the model by its world file, so it was put over the model at its true size.` }; }
  const m = netBox(net) ?? { x0: 0, y0: 0, x1: 1000, y1: 700 }, W = Math.max(m.x1 - m.x0, (m.y1 - m.y0) * (w / h), 1), H = (W * h) / w, cx = (m.x0 + m.x1) / 2, cy = (m.y0 + m.y1) / 2; return { drop: pictureDrop(name, src, { x0: cx - W / 2, x1: cx + W / 2, y0: cy - H / 2, y1: cy + H / 2 }), note: `${name} has no coordinates: it was stretched across the model. Line it up with two points.` };
}
