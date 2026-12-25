// Exchange with GIS and CAD: GeoJSON (QGIS, ArcGIS Pro, any GIS) and DXF (AutoCAD, MicroStation, BricsCAD,
// QGIS). Network geometry, attributes and surge results go out; GeoJSON networks come in with field mapping
// and snapping of pipe ends to nodes. Model coordinates are the map's projected coordinates (metres).
import type { TransientResult } from '../engine/transient';
import type { EPSResult } from '../engine/eps';
import { defaultSettings, type Friction, type Network, type NetNode, type Pipe } from '../engine/types';
import { PIPE_MATERIALS } from './catalogues';
import { replaceNodeWithLink } from './edit';
import { FRICTION, materialRough } from './friction';
import { catalogueWaveSpeed } from './guess';
import { materialId } from './intake';

export interface GeoJSON { type: 'FeatureCollection'; crs?: unknown; features: { type: 'Feature'; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> }[] }
const r3 = (x: number | undefined) => (x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const devicesOf = (n: NetNode) => [n.vessel && 'air vessel', n.airValve && 'air valve', n.tank && (n.tank.oneWay ? 'feed tank' : 'standpipe'), n.relief && 'relief valve', n.sav && 'anticipator', n.outlet && 'outlet', n.storage && 'storage tank'].filter(Boolean).join(', ');

/** Network (and results, if given) as GeoJSON. `epsg` adds the coordinate system name (e.g. 32637 for UTM 37N). */
export function toGeoJSON(net: Network, result?: TransientResult | null, eps?: EPSResult | null, epsg?: number): GeoJSON {
  const env = new Map((result?.envelopes ?? []).map((e) => [e.id, e]));
  const features: GeoJSON['features'] = [];
  for (const n of net.nodes) {
    const p: Record<string, unknown> = {
      id: n.id, layer: 'nodes', kind: n.kind === 'reservoir' ? (n.storage ? 'tank' : 'source') : 'junction', label: n.label ?? null,
      elevation_m: r3(n.elev), demand_lps: n.kind === 'junction' ? r3((n.demand ?? 0) * 1000) : null, water_level_m: n.kind === 'reservoir' ? r3(n.head) : null, devices: devicesOf(n) || null,
    };
    if (result?.nodeMax[n.id] !== undefined) Object.assign(p, { steady_pressure_m: r3((result.steady.heads[n.id] ?? NaN) - n.elev), max_pressure_m: r3(result.nodeMax[n.id] - n.elev), min_pressure_m: r3(result.nodeMin[n.id] - n.elev) });
    if (eps?.pressure[n.id]) Object.assign(p, { eps_min_pressure_m: r3(Math.min(...eps.pressure[n.id])), eps_max_pressure_m: r3(Math.max(...eps.pressure[n.id])), ...(eps.quality?.[n.id] ? { eps_max_quality: r3(Math.max(...eps.quality[n.id])), quality_unit: eps.qualityUnit } : {}) });
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.x, n.y] }, properties: p });
  }
  const xy = new Map(net.nodes.map((n) => [n.id, [n.x, n.y]]));
  for (const p of net.pipes) {
    const coords = [xy.get(p.from)!, ...(p.vertices ?? []).map((v) => [v.x, v.y]), xy.get(p.to)!];
    const e = env.get(p.id);
    const props: Record<string, unknown> = {
      id: p.id, layer: 'pipes', from_node: p.from, to_node: p.to, length_m: r3(p.length), diameter_mm: r3(p.diameter * 1000), roughness: p.roughness, wavespeed_mps: p.wavespeed,
      material: p.material ?? null, pressure_class_m: p.pressureClass ?? null, closed: !!p.closed, check_valve: !!p.checkValve,
    };
    if (e) {
      let mx = -Infinity, mn = Infinity, cav = 0;
      for (let i = 0; i < e.s.length; i++) { mx = Math.max(mx, e.hMax[i] - e.z[i]); mn = Math.min(mn, e.hMin[i] - e.z[i]); cav = Math.max(cav, e.cavMax[i]); }
      Object.assign(props, { max_pressure_m: r3(mx), min_pressure_m: r3(mn), vapour_cavity_l: r3(cav * 1000), steady_flow_lps: r3((result!.steady.flows[p.id] ?? 0) * 1000), over_class: p.pressureClass ? mx > p.pressureClass : null });
    }
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: props });
  }
  for (const k of [...net.pumps, ...net.valves]) {
    const a = xy.get(k.from)!, b = xy.get(k.to)!;
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }, properties: { id: k.id, layer: 'pumps' in k ? 'pumps' : 'valves', kind: 'curve' in k ? 'pump' : (k as Network['valves'][number]).control?.type ?? ((k as Network['valves'][number]).check ? 'non-return valve' : 'valve'), from_node: k.from, to_node: k.to } });
  }
  return { type: 'FeatureCollection', ...(epsg ? { crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${epsg}` } } } : {}), features };
}

export interface FieldMap { id?: string; /** Name of the pipes, where it is another field than that of the points. */ pipeId?: string; elevation?: string; demand?: string; diameter?: string; roughness?: string; material?: string; length?: string; wavespeed?: string; pressureClass?: string; level?: string; demandScale?: number; diameterScale?: number }
/** Whether a material name says anything the catalogue knows (its reader falls back to ductile iron). */
const knownMaterial = (s: string) => /duct|\bdi\b|dci|steel|stain|\bms\b|\bcs\b|[hm]dpe|pe ?\d|\bpe\b|polyeth|pvc|gr[pe]|frp|glass|pccp|prestress|concrete|rcc|cast|\bci\b|asbest|\bac\b|copper/i.test(s);
const plain = (k: string) => k.toLowerCase().replace(/[^a-z]/g, '');
/** The field of one of these names, or one that holds such a name (of three letters or more: `z` is not the zone, `id` is not the width). */
const guess = (keys: string[], ...names: string[]) => { for (const n of names) { const k = keys.find((q) => plain(q) === n); if (k) return k; } for (const n of names) { if (n.length < 3) continue; const k = keys.find((q) => plain(q).includes(n)); if (k) return k; } return undefined; };

/** Field names guessed from the features (the user confirms or changes them). */
export function guessFields(g: GeoJSON): FieldMap {
  const idOf = (keys: string[]) => guess(keys, 'id') ?? keys.find((k) => /(^|[_ ])(pipe|node|junction|asset|facility)?[_ ]?id$/i.test(k) && !/^(o|f)?id$|object|globalid/i.test(k)) ?? guess(keys, 'facilityid', 'assetid', 'label', 'name', 'fid');
  const keysOf = (type: string) => { const s = new Set<string>(); for (const f of g.features) if (f.geometry?.type.includes(type)) for (const k of Object.keys(f.properties ?? {})) s.add(k); return [...s]; }, pk = keysOf('Point'), lk = keysOf('LineString');
  return {
    id: idOf(pk) ?? idOf(lk), pipeId: idOf(lk),
    elevation: guess(pk, 'elevation', 'elevationm', 'elev', 'z', 'groundlevel', 'groundlev', 'invert', 'gl', 'il', 'rl'),
    demand: guess(pk, 'demandlps', 'demand', 'baseflow'),
    diameter: guess(lk, 'diametermm', 'diameter', 'diam', 'dia', 'dn', 'innerdia', 'bore', 'pipesize', 'size'),
    roughness: guess(lk, 'roughness', 'cfactor', 'hwc', 'hazenwilliams', 'manning', 'rough'),
    material: guess(lk, 'material', 'mat', 'pipematerial', 'pipemat'),
    length: guess(lk, 'lengthm', 'length', 'shapelength', 'shapeleng', 'len'),
    wavespeed: guess(lk, 'wavespeedmps', 'wavespeed', 'celerity'),
    pressureClass: guess(lk, 'pressureclassm', 'pressureclass', 'pn', 'rating'),
    level: guess(pk, 'waterlevelm', 'waterlevel', 'waterlev', 'hgl', 'head', 'twl', 'level'),
  };
}
const middle = (a: number[]) => { const s = a.filter((x) => Number.isFinite(x) && x !== 0).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : NaN; };

/** Build a network from GeoJSON points (nodes) and lines (pipes). Pipe ends snap to the nearest node within `tol`
 *  (m); otherwise a junction is created there. A pipe is parted where a point or the end of another pipe lies on it. Z of 3-D
 *  coordinates is used when no elevation field is mapped. Units of diameters and lengths, and the friction formula, follow from the values. */
export function fromGeoJSON(g: GeoJSON, f: FieldMap = guessFields(g), tol = 0.5): { network: Network; notes: string[] } {
  const notes: string[] = [];
  const nodes: NetNode[] = [], ids = new Set<string>(), role = new Map<string, string>(), noLevel: string[] = [], noWater: string[] = [];
  const num = (v: unknown, d = 0) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  const flat = (geom: { type: string; coordinates: unknown }) => (geom.type.startsWith('Multi') ? (geom.coordinates as unknown[]) : [geom.coordinates]);
  const own = g.features.some((x) => x.properties?.layer === 'pipes'); // written by this program: complete as it is
  // nodes by squares of the map, so that large layers snap quickly
  let auto = 0, few = Infinity, many = -Infinity; for (const ft of g.features) if (ft.geometry) for (const c of (flat(ft.geometry) as unknown[]).flat(1) as (number | number[])[]) { const x = Array.isArray(c) ? c[0] : NaN; if (Number.isFinite(x)) { few = Math.min(few, x); many = Math.max(many, x); } }
  const cell = Math.max(4 * tol, (many - few) / Math.max(10, Math.sqrt(g.features.length)) || 1), grid = new Map<string, NetNode[]>(), key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  const put = (n: NetNode) => { nodes.push(n); ids.add(n.id); const k = key(n.x, n.y); (grid.get(k) ?? grid.set(k, []).get(k)!).push(n); return n; };
  const around = (x0: number, y0: number, x1: number, y1: number) => { const out: NetNode[] = []; for (let i = Math.floor((Math.min(x0, x1) - tol) / cell); i <= Math.floor((Math.max(x0, x1) + tol) / cell); i++) for (let k = Math.floor((Math.min(y0, y1) - tol) / cell); k <= Math.floor((Math.max(y0, y1) + tol) / cell); k++) out.push(...(grid.get(`${i},${k}`) ?? [])); return out; };
  const free = (base: string) => { if (!ids.has(base)) return base; let k = 2; while (ids.has(`${base}_${k}`)) k++; return `${base}_${k}`; };
  for (const ft of g.features) {
    if (!ft.geometry || !ft.geometry.type.includes('Point')) continue;
    const pr = ft.properties ?? {}; if (pr.layer === 'pumps' || pr.layer === 'valves') continue; // SurgeSpace link markers
    for (const c of flat(ft.geometry) as number[][]) {
      const said = String(pr.kind ?? pr.type ?? '').toLowerCase(), lay = String(pr.layerKind ?? ''), was = pr[f.id ?? ''], unit = num(pr.lengthUnit, 1);
      if (own && was !== undefined && ids.has(String(was))) continue;
      const id = free(was === undefined || was === null || was === '' ? `N${++auto}` : String(was)), has = f.elevation && pr[f.elevation] !== null && pr[f.elevation] !== undefined && pr[f.elevation] !== '', elev = has ? num(pr[f.elevation!], c[2] ?? 0) * unit : c[2] ?? 0;
      const isRes = /reservoir|source|tank/.test(said) || lay === 'reservoir' || lay === 'tank'; if (lay && !isRes) role.set(id, lay); if (!has && c[2] === undefined && f.elevation === undefined) noLevel.push(id);
      const head = isRes ? num(pr.water_level_m ?? pr.head ?? (f.level ? pr[f.level] : undefined), NaN) : NaN; if (isRes && !Number.isFinite(head)) noWater.push(id);
      put({ id, kind: isRes ? 'reservoir' : 'junction', x: c[0], y: c[1], elev, ...(isRes ? { head: Number.isFinite(head) ? (head < elev - 1e-6 && head > 0 && !own ? elev + head : head) : elev + 5 } : { demand: f.demand ? num(pr[f.demand]) * (f.demandScale ?? 1e-3) : 0 }) });
    }
  }
  const findNode = (x: number, y: number, z?: number) => {
    let best: NetNode | null = null, bd = tol;
    for (const n of around(x, y, x, y)) { const d = Math.hypot(n.x - x, n.y - y); if (d <= bd) { bd = d; best = n; } }
    if (best) return best;
    let id = `J${++auto}`; while (ids.has(id)) id = `J${++auto}`; if (z === undefined) noLevel.push(id);
    return put({ id, kind: 'junction', x, y, elev: z ?? 0, demand: 0 });
  };
  const given = nodes.length, lines: { pr: Record<string, unknown>; pts: number[][] }[] = [];
  for (const ft of g.features) if (ft.geometry?.type.includes('LineString')) for (const pts of flat(ft.geometry) as number[][][]) if (pts.length > 1) { lines.push({ pr: ft.properties ?? {}, pts }); findNode(pts[0][0], pts[0][1], pts[0][2]); const e = pts[pts.length - 1]; findNode(e[0], e[1], e[2]); }
  const long = (p: number[][]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
  // units, from what the values are like
  const val = (k?: string) => (k ? lines.map((l) => num(l.pr[k], NaN)) : []), Dm = middle(val(f.diameter)), dScale = f.diameterScale ?? (/mm/i.test(f.diameter ?? '') || !(Dm < 40) ? 1e-3 : Dm <= 3.5 ? 1 : 0.0254); if (f.diameter && !f.diameterScale && dScale !== 1e-3) notes.push(`Diameters were read as ${dScale === 1 ? 'metres' : 'inches'} (the middle value is ${Dm}).`);
  const ratio = f.length ? middle(lines.map((l) => num(l.pr[f.length!], NaN) / Math.max(long(l.pts), 1e-9))) : NaN, lScale = own || !Number.isFinite(ratio) ? 1 : ratio > 2.9 && ratio < 3.7 ? 0.3048 : ratio > 0.0008 && ratio < 0.0013 ? 1000 : 1, odd = !own && Number.isFinite(ratio) && (ratio * lScale < 0.7 || ratio * lScale > 1.4); if (lScale !== 1) notes.push(`Lengths were read as ${lScale === 1000 ? 'kilometres' : 'feet'}: that agrees with the drawn lines.`); if (odd) notes.push(`The lengths in ${f.length} do not agree with the drawn lines (${ratio.toPrecision(2)} times as long); the lines were measured instead.`);
  const Rm = middle(val(f.roughness)), friction: Friction = FRICTION.HW.ok(Rm) ? 'HW' : FRICTION.MN.ok(Rm) && /mann|^n$/i.test(f.roughness ?? '') ? 'MN' : 'DW'; if (f.roughness && friction !== 'DW') notes.push(`The roughness values are ${friction === 'HW' ? 'Hazen–Williams C' : 'Manning n'}: that formula was set.`);
  const pipes: Pipe[] = [], pids = new Set<string>(); let pid = 0, parted = 0, noDia = 0, noMat = 0, dup = 0; const strange = new Set<string>(), seen = new Set<string>();
  for (const { pr, pts } of lines) {
    // points that lie on the line, in order
    const cuts: { i: number; u: number; n: NetNode }[] = [], a0 = findNode(pts[0][0], pts[0][1]), b0 = findNode(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    if (!own) for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], l2 = (x1 - x0) ** 2 + (y1 - y0) ** 2; if (l2 < 1e-12) continue; for (const n of around(x0, y0, x1, y1)) { if (n === a0 || n === b0 || cuts.some((c) => c.n === n)) continue; const u = Math.min(1, Math.max(0, ((n.x - x0) * (x1 - x0) + (n.y - y0) * (y1 - y0)) / l2)); if (Math.hypot(x0 + u * (x1 - x0) - n.x, y0 + u * (y1 - y0) - n.y) <= tol) cuts.push({ i, u, n }); } }
    cuts.sort((p, q) => p.i - q.i || p.u - q.u); if (cuts.length) parted++;
    const ends = [a0, ...cuts.map((c) => c.n), b0], piece = (k: number) => { const from = cuts[k - 1], to = cuts[k], z = (c: { i: number; u: number }) => { const p = pts[c.i - 1], q = pts[c.i]; return p.map((v, m) => v + c.u * ((q[m] ?? v) - v)); }, mid = pts.slice(from ? from.i : 1, to ? to.i : pts.length - 1); return [from ? z(from) : pts[0], ...mid, to ? z(to) : pts[pts.length - 1]]; };
    const whole = long(pts), said = f.length && !odd ? num(pr[f.length], 0) * lScale : 0, name = pr[f.pipeId ?? ''] ?? pr[f.id ?? ''], base = name === undefined || name === null || name === '' ? `P${++pid}` : String(name);
    for (let k = 0; k <= cuts.length; k++) {
      const a = ends[k], b = ends[k + 1], line = cuts.length ? piece(k) : pts; if (a === b) continue; const L = long(line);
      const twin = `${a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`}|${L.toFixed(1)}`; if (!own && seen.has(twin)) { dup++; continue; } seen.add(twin);
      let id = cuts.length ? `${base}-${k + 1}` : base; if (pids.has(id)) { do id = `${base}_${++pid}`; while (pids.has(id)); } pids.add(id);
      const D = f.diameter ? num(pr[f.diameter], 0) * dScale : 0, m = f.material && pr[f.material] ? String(pr[f.material]) : '', cat = PIPE_MATERIALS.find((q) => q.name === m) ?? (m && knownMaterial(m) ? PIPE_MATERIALS.find((q) => q.id === (/asbest|\bac\b/i.test(m) ? 'ac' : /copper/i.test(m) ? 'cu' : /\bci\b/i.test(m) ? 'ci' : materialId(m))) : undefined), speed = f.wavespeed ? num(pr[f.wavespeed], 0) : 0, rough = f.roughness ? num(pr[f.roughness], 0) : 0, flags: string[] = []; if (m && !cat) strange.add(m);
      if (!(D > 0)) { noDia++; flags.push('diameter'); } if (!(speed > 0) && !cat) { noMat++; flags.push('material'); }
      const p: Pipe = {
        id, from: a.id, to: b.id, length: Math.max(0.01, said > 0 ? (said * L) / whole : L), diameter: D > 0 ? D : 0.3, roughness: rough > 0 ? rough : cat ? materialRough(cat, friction) : FRICTION[friction].typical, wavespeed: speed > 0 ? speed : 1000,
        ...(cat ? { material: cat.name } : m ? { material: m } : {}),
        ...(f.pressureClass && pr[f.pressureClass] !== undefined && pr[f.pressureClass] !== null ? { pressureClass: num(pr[f.pressureClass]) } : {}),
        ...(line.length > 2 ? { vertices: line.slice(1, -1).map((c) => ({ x: c[0], y: c[1] })) } : {}),
        ...(line.some((c) => c.length > 2) && line.length > 2 ? { profile: line.slice(1, -1).map((c, i) => ({ s: (long(line.slice(0, i + 2)) * (said > 0 ? said / whole : 1)), z: c[2] ?? 0 })) } : {}),
        ...(flags.length && !own ? { guess: flags } : {}),
      };
      pipes.push(p);
    }
  }
  const created = nodes.length - given, used = new Set(pipes.flatMap((p) => [p.from, p.to])), lone = nodes.filter((n) => !used.has(n.id));
  if (lone.length) notes.push(`${lone.length} points touch no pipe and were left out (${lone.slice(0, 5).map((n) => n.id).join(', ')}${lone.length > 5 ? '…' : ''}).`);
  const kept = nodes.filter((n) => used.has(n.id)), dark = new Set(noLevel), dry = new Set(noWater);
  if (!own) for (const n of kept) { const q = [...(dark.has(n.id) ? ['elev'] : []), ...(dry.has(n.id) ? ['head'] : [])]; if (q.length) n.guess = q; }
  if (created) notes.push(`${created} junctions were created where pipe ends met no node (within ${tol} m).`);
  if (parted) notes.push(`${parted} pipes were parted where a point or the end of another pipe lies on them. Pipes that only cross are not joined.`);
  if (dup) notes.push(`${dup} pipes drawn twice were taken once.`);
  if (!own && noDia) notes.push(`${noDia} pipes have no diameter in the file: 300 mm was put in, marked as assumed.`);
  if (strange.size) notes.push(`Materials not in the catalogue: ${[...strange].slice(0, 6).join(', ')}. Set them to get their wave speed.`);
  // points without a level stand between those that have one
  const dim = own ? [] : kept.filter((n) => dark.has(n.id)), lit = dim.length < kept.length && dim.length > 0; if (lit) { const by = new Map<string, [NetNode, number][]>(), nd = new Map(kept.map((n) => [n.id, n])), sure = new Set(kept.filter((n) => !dark.has(n.id)).map((n) => n.id)); for (const p of pipes) { const a = nd.get(p.from)!, b = nd.get(p.to)!, w = 1 / Math.max(p.length, 1); (by.get(a.id) ?? by.set(a.id, []).get(a.id)!).push([b, w]); (by.get(b.id) ?? by.set(b.id, []).get(b.id)!).push([a, w]); }
    for (let k = 0; k < 300; k++) { let far = 0; for (const n of dim) { const q = (by.get(n.id) ?? []).filter(([x]) => sure.has(x.id)); if (!q.length) continue; const v = q.reduce((s, [x, w]) => s + x.elev * w, 0) / q.reduce((s, [, w]) => s + w, 0); far = Math.max(far, sure.has(n.id) ? Math.abs(v - n.elev) : 1); n.elev = v; sure.add(n.id); } if (far < 1e-3) break; } for (const n of dim) n.elev = Math.round(n.elev * 100) / 100; }
  if (dim.length) notes.push(`${dim.length} points have no level in the file: ${lit ? 'a level between those of their neighbours' : '0 m'} was put in, marked as assumed. The surge depends on the levels: enter them, or take them from the terrain (Map and terrain).`);
  let net: Network = { name: 'GIS import', nodes: kept, pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), friction } };
  // wave speed by the material; without one the usual 1000 m/s
  net.pipes = pipes.map((p) => (!f.wavespeed ? { ...p, wavespeed: Math.round(catalogueWaveSpeed(net, p) ?? 1000) } : p)); if (noMat || (own && !f.wavespeed)) notes.push('Wave speeds were set to 1000 m/s where no material tells them; set them by material.');
  // points of pump and valve layers stand on the pipes: they become pumps and valves there
  const put2: Record<string, string[]> = {}; for (const [id, kind] of role) { if (!used.has(id)) continue; if (kind === 'airValve') { net = { ...net, nodes: net.nodes.map((n) => (n.id === id ? { ...n, airValve: { inDiameter: 0.08, outDiameter: 0.08, type: 'double' as const }, guess: [...(n.guess ?? []), 'airValve'] } : n)) }; (put2[kind] ??= []).push(id); continue; }
    const el = kind === 'pump' ? 'pump' : kind === 'valve' ? 'lineValve' : kind === 'nrv' ? 'nrv' : null; if (!el || net.pipes.filter((p) => p.from === id || p.to === id).length !== 2) continue; const r = replaceNodeWithLink(net, id, el, 1); if (!r) continue; net = r.net; if (kind === 'pump') net = { ...net, pumps: net.pumps.map((p) => (p.id === r.id ? { ...p, guess: ['curve', 'inertia'] } : p)) }; (put2[kind] ??= []).push(r.id); }
  if (Object.keys(put2).length) notes.push(`From the point layers: ${Object.entries(put2).map(([k, v]) => `${v.length} ${({ airValve: 'air valves (80 mm put in)', pump: 'pumps (enter their curves)', valve: 'line valves', nrv: 'non-return valves' } as Record<string, string>)[k]}`).join(', ')}.`);
  if (!net.nodes.some((n) => n.kind === 'reservoir')) notes.push('No source was found (a point with kind "source", "reservoir" or "tank"): set one before running.');
  else if (!own && net.nodes.some((n) => n.kind === 'reservoir' && dry.has(n.id))) notes.push(`Water levels missing in the file at ${net.nodes.filter((n) => dry.has(n.id)).slice(0, 5).map((n) => n.id).join(', ')}: 5 m above the level of the point was put in.`);
  return { network: net, notes };
}

/** DXF (R12, readable by every CAD program): pipes, nodes, labels, devices and result text on separate layers. */
export function toDXF(net: Network, result?: TransientResult | null, textHeight = 2): string {
  const L: string[] = [];
  const add = (...a: (string | number)[]) => { for (const x of a) L.push(String(x)); };
  add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
  const layers: [string, number][] = [['SS_PIPES', 5], ['SS_NODES', 7], ['SS_SOURCES', 4], ['SS_DEVICES', 1], ['SS_PUMPS_VALVES', 6], ['SS_LABELS', 8], ['SS_RESULTS', 3], ['SS_OVER_CLASS', 1]];
  add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length);
  for (const [n, c] of layers) add(0, 'LAYER', 2, n, 70, 0, 62, c, 6, 'CONTINUOUS');
  add(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const xy = new Map(net.nodes.map((n) => [n.id, n]));
  const text = (layer: string, x: number, y: number, s: string, h = textHeight) => add(0, 'TEXT', 8, layer, 10, x, 20, y, 30, 0, 40, h, 1, s.replace(/[\r\n]/g, ' '));
  const env = new Map((result?.envelopes ?? []).map((e) => [e.id, e]));
  for (const p of net.pipes) {
    const a = xy.get(p.from)!, b = xy.get(p.to)!;
    const pts = [[a.x, a.y], ...(p.vertices ?? []).map((v) => [v.x, v.y]), [b.x, b.y]];
    const e = env.get(p.id);
    let mx = -Infinity, mn = Infinity;
    if (e) for (let i = 0; i < e.s.length; i++) { mx = Math.max(mx, e.hMax[i] - e.z[i]); mn = Math.min(mn, e.hMin[i] - e.z[i]); }
    const over = e && p.pressureClass && mx > p.pressureClass;
    add(0, 'POLYLINE', 8, over ? 'SS_OVER_CLASS' : 'SS_PIPES', 66, 1, 70, 0);
    for (const [x, y] of pts) add(0, 'VERTEX', 8, over ? 'SS_OVER_CLASS' : 'SS_PIPES', 10, x, 20, y, 30, 0);
    add(0, 'SEQEND');
    const m = pts[Math.floor(pts.length / 2) - (pts.length % 2 ? 0 : 1)], m2 = pts[Math.floor(pts.length / 2)];
    const cx = (m[0] + m2[0]) / 2, cy = (m[1] + m2[1]) / 2;
    text('SS_LABELS', cx, cy + textHeight * 0.6, `${p.id} DN${Math.round(p.diameter * 1000)} L=${p.length.toFixed(0)}`);
    if (e) text('SS_RESULTS', cx, cy - textHeight * 1.4, `Pmax ${mx.toFixed(1)} m  Pmin ${mn.toFixed(1)} m`);
  }
  for (const n of net.nodes) {
    add(0, 'CIRCLE', 8, n.kind === 'reservoir' ? 'SS_SOURCES' : devicesOf(n) ? 'SS_DEVICES' : 'SS_NODES', 10, n.x, 20, n.y, 30, 0, 40, textHeight * (n.kind === 'reservoir' ? 1.2 : 0.5));
    text('SS_LABELS', n.x + textHeight, n.y + textHeight, `${n.id} z=${n.elev.toFixed(2)}${devicesOf(n) ? ` [${devicesOf(n)}]` : ''}`);
    if (result?.nodeMax[n.id] !== undefined) text('SS_RESULTS', n.x + textHeight, n.y - textHeight * 1.2, `max ${(result.nodeMax[n.id] - n.elev).toFixed(1)} / min ${(result.nodeMin[n.id] - n.elev).toFixed(1)} m`);
  }
  for (const k of [...net.pumps, ...net.valves]) {
    const a = xy.get(k.from)!, b = xy.get(k.to)!;
    add(0, 'LINE', 8, 'SS_PUMPS_VALVES', 10, a.x, 20, a.y, 30, 0, 11, b.x, 21, b.y, 31, 0);
    text('SS_PUMPS_VALVES', (a.x + b.x) / 2, (a.y + b.y) / 2 + textHeight, k.id);
  }
  add(0, 'ENDSEC', 0, 'EOF');
  return L.join('\n');
}
