// Model editing operations used by the drawing canvas, the explorer and the menus. All are pure: they take a
// network and return a new one, so undo / redo is a stack of snapshots.
import { defaultTank, tankBase } from '../engine/tanks';
import { allEvents, type Network, type NetNode, type Pipe, type Pump, type Valve, type TransientEvent } from '../engine/types';
import { deviceDefaults, type ElementKind } from './elements';

export type ElRef = { type: 'node' | 'pipe' | 'pump' | 'valve'; id: string };
type XY = { x: number; y: number };

/** Element defaults ("templates") for new elements; kept per project in the network's settings. */
export interface ElementDefaults {
  pipeDiameter: number; // m
  pipeRoughness: number; // mm or C
  wavespeed: number; // m/s
  pressureClass: number; // m
  material?: string;
  autoLength: boolean; // new pipes take their length from the drawing
  elevation: number; // m, for new junctions when no neighbour is known
  /** Mark the automatic values of new elements as assumed until the engineer enters or confirms them (drawing tools). */
  guess?: boolean;
}
export const DEFAULTS: ElementDefaults = { pipeDiameter: 0.3, pipeRoughness: 0.1, wavespeed: 1000, pressureClass: 100, autoLength: true, elevation: 0 };

const allIds = (net: Network) => new Set([...net.nodes.map((n) => n.id), ...net.pipes.map((p) => p.id), ...net.pumps.map((p) => p.id), ...net.valves.map((v) => v.id)]);
const flat = (id: string) => id.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').replace(/(\D)0+(?=\d)/g, '$1');
/** The names a kind of element already has in this model, when most of them follow one pattern: PU1, PU2 → "PU". */
function ownPrefix(ids: string[]): string | null {
  const by = new Map<string, number>(); for (const id of ids) { const m = /^(\p{L}[\p{L}\p{N} _.-]*?)(\d{1,5})$/u.exec(id); if (m) by.set(m[1], (by.get(m[1]) ?? 0) + 1); }
  const top = [...by].sort((a, b) => b[1] - a[1])[0]; return top && top[1] * 2 > ids.length ? top[0] : null;
}
/** First free name for a new element: numbered like its kind in this model (after PU1 comes PU2), else with the usual letters. A name that differs from another only by a dash, a space or a capital (PU1, PU-1) is not given. */
export function uniqueId(net: Network, prefix: string): string {
  const list = prefix === 'P-' ? net.pipes : prefix === 'PU-' ? net.pumps.filter((p) => !p.submersible) : prefix === 'SP-' ? net.pumps.filter((p) => p.submersible) : prefix === 'V-' ? net.valves.filter((v) => !v.check && !v.control && !v.orifice && !v.turbine) : prefix === 'NRV-' ? net.valves.filter((v) => v.check) : null;
  const own = list ? ownPrefix(list.map((x) => x.id)) : null, ids = new Set([...allIds(net)].map(flat)), p = own ?? prefix;
  // the first free number, so the number of a deleted or converted element is used again
  let k = 1;
  while (ids.has(flat(`${p}${k}`))) k++;
  return `${p}${k}`;
}

/** Polyline of a pipe on the drawing (from node, bends, to node). */
export function pipePath(net: Network, p: Pipe): XY[] {
  const a = net.nodes.find((n) => n.id === p.from), b = net.nodes.find((n) => n.id === p.to);
  if (!a || !b) return [];
  return [{ x: a.x, y: a.y }, ...(p.vertices ?? []), { x: b.x, y: b.y }];
}
export const polyLength = (pts: XY[]) => pts.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - pts[i].x, q.y - pts[i].y), 0);
export const pipeLengthFromDrawing = (net: Network, p: Pipe) => polyLength(pipePath(net, p));
/** Point at fraction u (0–1) of a polyline's length, and the index of the segment it falls on. */
export function pointAt(pts: XY[], u: number): XY & { seg: number } {
  const L = polyLength(pts);
  let target = Math.max(0, Math.min(1, u)) * L;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (target <= d || i === pts.length - 1) {
      const t = d > 0 ? Math.min(1, target / d) : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t, seg: i - 1 };
    }
    target -= d;
  }
  return { ...pts[0], seg: 0 };
}
/** Fraction along a polyline of the point nearest to q. */
export function nearestFraction(pts: XY[], q: XY): { u: number; d: number } {
  const L = polyLength(pts) || 1;
  let best = { u: 0, d: Infinity }, run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2));
    const d = Math.hypot(a.x + t * dx - q.x, a.y + t * dy - q.y);
    const seg = Math.sqrt(l2);
    if (d < best.d) best = { u: (run + t * seg) / L, d };
    run += seg;
  }
  return best;
}

/** Elevation along a pipe at distance s from its start (uses the long-section points when given). */
export function elevationAt(net: Network, p: Pipe, s: number): number {
  const za = net.nodes.find((n) => n.id === p.from)?.elev ?? 0, zb = net.nodes.find((n) => n.id === p.to)?.elev ?? 0;
  const pts = [{ s: 0, z: za }, ...(p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).sort((a, b) => a.s - b.s), { s: p.length, z: zb }];
  for (let i = 1; i < pts.length; i++) if (s <= pts[i].s) return pts[i - 1].z + ((pts[i].z - pts[i - 1].z) * (s - pts[i - 1].s)) / Math.max(pts[i].s - pts[i - 1].s, 1e-9);
  return zb;
}

/** Elevation for a new node: the nearest existing node's, else the default. */
function nearElev(net: Network, q: XY, d: ElementDefaults) {
  let best = d.elevation, bd = Infinity;
  for (const n of net.nodes) { const dd = Math.hypot(n.x - q.x, n.y - q.y); if (dd < bd) { bd = dd; best = n.elev; } }
  return best;
}

export function addNode(net: Network, q: XY, kind: ElementKind, d: ElementDefaults = DEFAULTS): { net: Network; id: string } {
  const isRes = kind === 'reservoir' || kind === 'tank' || kind === 'levelSource';
  const id = uniqueId(net, kind === 'tank' ? 'T-' : isRes ? 'R-' : 'J-');
  const elev = Math.round(nearElev(net, q, d) * 100) / 100;
  let node: NetNode = { id, kind: isRes ? 'reservoir' : 'junction', x: q.x, y: q.y, elev, ...(isRes ? { head: elev + 5 } : { demand: 0 }) };
  if (kind === 'levelSource') node = { ...node, headSchedule: { mode: 'sine', amplitude: 1, period: 30, phase: 0 } };
  if (kind === 'tank') node = { ...node, head: elev + 3, storage: defaultTank({ elev, head: elev + 3 }) };
  if (d.guess) node.guess = isRes ? ['head', 'elev', ...(kind === 'tank' ? ['storage'] : [])] : ['elev'];
  if (!isRes && kind !== 'junction') node = { ...node, ...deviceDefaults(kind, node, d.pipeDiameter) };
  return { net: { ...net, nodes: [...net.nodes, node] }, id };
}

export function addPipe(net: Network, from: string, to: string, vertices: XY[] = [], d: ElementDefaults = DEFAULTS): { net: Network; id: string } {
  const id = uniqueId(net, 'P-');
  const p: Pipe = { id, from, to, length: 100, diameter: d.pipeDiameter, roughness: d.pipeRoughness, wavespeed: d.wavespeed, pressureClass: d.pressureClass, ...(vertices.length ? { vertices } : {}), ...(d.material ? { material: d.material } : {}) };
  const n2 = { ...net, pipes: [...net.pipes, p] };
  const L = pipeLengthFromDrawing(n2, p);
  p.length = d.autoLength && L > 0.01 ? Math.round(L * 100) / 100 : 100;
  if (d.guess) p.guess = ['length', 'diameter', ...(d.material ? [] : ['material'])];
  return { net: n2, id };
}

/** Link (pump or valve) directly between two nodes. */
export function addLink(net: Network, kind: ElementKind, from: string, to: string, d: ElementDefaults = DEFAULTS): { net: Network; id: string } {
  if (kind === 'pump') {
    const id = uniqueId(net, 'PU-');
    const like = net.pumps.at(-1);
    const pump: Pump = like ? { ...like, id, from, to, label: undefined } : { id, from, to, curve: [[0, 60], [0.1, 45], [0.15, 32]], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true, ...(d.guess ? { guess: ['curve', 'inertia'] } : {}) };
    return { net: { ...net, pumps: [...net.pumps, pump] }, id };
  }
  if (kind === 'turbine') {
    const id = uniqueId(net, 'TU-');
    const D = Math.max(d.pipeDiameter, 0.1);
    const spec = { ratedHead: 50, ratedFlow: Math.round(((Math.PI / 4) * D * D * 3) * 1000) / 1000, efficiency: 0.9, speed: 750, inertia: 2000 };
    const A = (Math.PI / 4) * D * D, V = spec.ratedFlow / A;
    const v: Valve = { id, from, to, diameter: D, k0: Math.round(((2 * 9.80665 * spec.ratedHead) / (V * V)) * 100) / 100, opening: 1, law: 'area', turbine: spec };
    return { net: { ...net, valves: [...net.valves, v] }, id };
  }
  const prefix = kind === 'nrv' ? 'NRV-' : kind === 'prv' ? 'PRV-' : kind === 'psv' ? 'PSV-' : kind === 'fcv' ? 'FCV-' : kind === 'orifice' ? 'OR-' : 'V-';
  const id = uniqueId(net, prefix);
  const v: Valve = { id, from, to, diameter: d.pipeDiameter, k0: kind === 'orifice' ? 5 : 0.3, opening: 1, law: kind === 'lineValve' ? 'gate' : undefined };
  if (d.guess && kind === 'lineValve') v.guess = ['diameter'];
  if (kind === 'nrv') { v.check = true; v.checkSpec = { mode: 'ideal', kOpen: 1 }; v.k0 = 1; }
  if (kind === 'orifice') v.orifice = true;
  if (kind === 'prv') v.control = { type: 'PRV', set: 30, active: true, responseTime: 3, strokeTime: 20 };
  if (kind === 'psv') v.control = { type: 'PSV', set: 30, active: true, responseTime: 3, strokeTime: 20 };
  if (kind === 'fcv') v.control = { type: 'FCV', set: 0.05, active: true, responseTime: 3, strokeTime: 20 };
  return { net: { ...net, valves: [...net.valves, v] }, id };
}

/** Split a pipe at fraction u of its length: a new junction, the first part keeps the id. */
export function splitPipe(net: Network, pipeId: string, u: number, d: ElementDefaults = DEFAULTS): { net: Network; node: string; newPipe: string } {
  const p = net.pipes.find((x) => x.id === pipeId);
  if (!p) return { net, node: '', newPipe: '' };
  // at least half a metre (and 0.1 %) from either end; on short pipes the usual 2 %
  const umin = Math.min(0.02, Math.max(0.5 / Math.max(p.length, 1e-6), 0.001));
  u = Math.max(umin, Math.min(1 - umin, u));
  const pts = pipePath(net, p);
  const at = pointAt(pts, u);
  const s = u * p.length;
  const node = uniqueId(net, 'J-');
  const elev = Math.round(elevationAt(net, p, s) * 1000) / 1000;
  const verts = p.vertices ?? [];
  const v1 = verts.slice(0, at.seg), v2 = verts.slice(at.seg);
  const prof1 = (p.profile ?? []).filter((q) => q.s < s);
  const prof2 = (p.profile ?? []).filter((q) => q.s > s).map((q) => ({ s: q.s - s, z: q.z }));
  const newId = uniqueId({ ...net, nodes: [...net.nodes, { id: node } as NetNode] }, 'P-');
  const a: Pipe = { ...p, to: node, length: Math.round(s * 1000) / 1000, vertices: v1.length ? v1 : undefined, profile: prof1.length ? prof1 : undefined };
  const b: Pipe = { ...p, id: newId, from: node, length: Math.round((p.length - s) * 1000) / 1000, vertices: v2.length ? v2 : undefined, profile: prof2.length ? prof2 : undefined, checkValve: undefined, label: undefined };
  const unsure = d.guess && [p.from, p.to].some((id) => net.nodes.find((x) => x.id === id)?.guess?.includes('elev'));
  const junction: NetNode = { id: node, kind: 'junction', x: at.x, y: at.y, elev, demand: 0, ...(unsure ? { guess: ['elev'] } : {}) };
  return {
    net: { ...net, nodes: [...net.nodes, junction], pipes: net.pipes.flatMap((x) => (x.id === pipeId ? [a, b] : [x])) },
    node, newPipe: newId,
  };
}

/** Put an element on a pipe at fraction u: devices go on a new junction; links (pump, valves) sit between two new
 *  junctions a short way apart; a non-return valve on a pipe is stored on the pipe itself. */
export function insertOnPipe(net: Network, pipeId: string, kind: ElementKind, u: number, d: ElementDefaults = DEFAULTS): { net: Network; id: string; type: ElRef['type'] } {
  const p = net.pipes.find((x) => x.id === pipeId);
  if (!p) return { net, id: '', type: 'node' };
  const sp = splitPipe(net, pipeId, u, d);
  let n = sp.net;
  if (kind === 'junction') return { net: n, id: sp.node, type: 'node' };
  if (['airVessel', 'dipTank', 'airValve', 'standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'].includes(kind)) {
    n = { ...n, nodes: n.nodes.map((x) => (x.id === sp.node ? { ...x, ...deviceDefaults(kind, x, p.diameter) } : x)) };
    return { net: n, id: sp.node, type: 'node' };
  }
  // links: a second node a little downstream, the downstream pipe starts there
  const a = n.nodes.find((x) => x.id === sp.node)!;
  const pts = pipePath(net, p), L = polyLength(pts) || 1;
  const at2 = pointAt(pts, Math.min(1, u + Math.min(0.06, 12 / L)));
  const dx = at2.x - a.x, dy = at2.y - a.y, len = Math.hypot(dx, dy) || 1;
  const gap = Math.min(len, Math.max(L * 0.03, 1e-3));
  const bId = uniqueId(n, 'J-');
  const b: NetNode = { ...a, id: bId, x: a.x + (dx / len) * gap, y: a.y + (dy / len) * gap, vessel: undefined, airValve: undefined, demand: 0 };
  n = { ...n, nodes: [...n.nodes, b], pipes: n.pipes.map((x) => (x.id === sp.newPipe ? { ...x, from: bId } : x)) };
  const dd = { ...d, pipeDiameter: p.diameter };
  const r = addLink(n, kind, sp.node, bId, dd);
  return { net: r.net, id: r.id, type: kind === 'pump' ? 'pump' : 'valve' };
}

/** Put a pump, turbine or valve in place of a junction: the junction becomes its inlet and a new node a short way
 *  downstream becomes its outlet; the downstream pipes move to the outlet. Which pipes are downstream: the steady
 *  flow when it is known, else the pipes drawn leaving the junction (with two pipes and no direction, the second). */
export function replaceNodeWithLink(net: Network, nodeId: string, kind: ElementKind, gap: number, flows?: Map<string, number>, d: ElementDefaults = DEFAULTS): { net: Network; id: string; type: ElRef['type'] } | null {
  const node = net.nodes.find((x) => x.id === nodeId);
  if (!node || node.kind === 'reservoir') return null;
  const at = net.pipes.filter((p) => p.from === nodeId || p.to === nodeId);
  // flow leaving the junction through each pipe (positive = away from it)
  const out = (p: Pipe) => { const q = flows?.get(p.id); if (q === undefined || Math.abs(q) < 1e-9) return p.from === nodeId ? 1e-12 : -1e-12; return p.from === nodeId ? q : -q; };
  let down = at.filter((p) => out(p) > 0);
  if (at.length >= 2 && (down.length === 0 || down.length === at.length)) down = [at[at.length - 1]];
  // the outlet sits along the first downstream pipe (or to the east of a dead end)
  let dir = { x: 1, y: 0 };
  if (down.length) {
    const pts = pipePath(net, down[0]);
    const tgt = down[0].from === nodeId ? pts[1] : pts[pts.length - 2];
    const dx = tgt.x - node.x, dy = tgt.y - node.y, l = Math.hypot(dx, dy);
    if (l > 1e-9) dir = { x: dx / l, y: dy / l };
    gap = Math.min(gap, l * 0.45 || gap);
  } else if (at.length === 1) {
    const pts = pipePath(net, at[0]);
    const src = at[0].to === nodeId ? pts[pts.length - 2] : pts[1];
    const dx = node.x - src.x, dy = node.y - src.y, l = Math.hypot(dx, dy);
    if (l > 1e-9) dir = { x: dx / l, y: dy / l };
  }
  const bId = uniqueId(net, 'J-');
  const b: NetNode = { id: bId, kind: 'junction', x: node.x + dir.x * gap, y: node.y + dir.y * gap, elev: node.elev, demand: 0, ...(node.guess ? { guess: ['elev'] } : {}) };
  const downIds = new Set(down.map((p) => p.id));
  let n: Network = { ...net, nodes: [...net.nodes, b], pipes: net.pipes.map((p) => (downIds.has(p.id) ? (p.from === nodeId ? { ...p, from: bId } : { ...p, to: bId }) : p)) };
  const D = at[0]?.diameter ?? d.pipeDiameter;
  const r = addLink(n, kind, nodeId, bId, { ...d, pipeDiameter: D });
  n = drawnLengths(r.net);
  return { net: n, id: r.id, type: kind === 'pump' ? 'pump' : 'valve' };
}

/** A pump, turbine or valve on its own: an inlet and an outlet node `gap` apart, ready for pipes to be drawn to them. */
export function placeLinkStandalone(net: Network, q: XY, kind: ElementKind, gap: number, d: ElementDefaults = DEFAULTS): { net: Network; id: string; type: ElRef['type'] } {
  const elev = Math.round(nearElev(net, q, d) * 100) / 100;
  const aId = uniqueId(net, 'J-');
  const n1: Network = { ...net, nodes: [...net.nodes, { id: aId, kind: 'junction', x: q.x - gap / 2, y: q.y, elev, demand: 0, ...(d.guess ? { guess: ['elev'] } : {}) }] };
  const bId = uniqueId(n1, 'J-');
  const n2: Network = { ...n1, nodes: [...n1.nodes, { id: bId, kind: 'junction', x: q.x + gap / 2, y: q.y, elev, demand: 0, ...(d.guess ? { guess: ['elev'] } : {}) }] };
  const r = addLink(n2, kind, aId, bId, d);
  return { net: r.net, id: r.id, type: kind === 'pump' ? 'pump' : 'valve' };
}

/** A submersible pump: hung in a well of its own at q, in a tank that is there, or feeding a junction that is there. The riser is a
 *  pipe of its own, because the water in it has to be stopped too. */
export function placeSubmersible(net: Network, q: XY, on: string | null, gap: number, d: ElementDefaults = DEFAULTS): { net: Network; id: string; type: ElRef['type'] } {
  const target = on ? net.nodes.find((x) => x.id === on) : undefined, tank = target?.kind === 'reservoir' ? target : undefined, ground = target && !tank ? target.elev : Math.round(nearElev(net, q, d) * 100) / 100, D = Math.min(0.3, d.pipeDiameter);
  let n = net, well = tank?.id ?? '';
  const x = tank ? tank.x : target ? target.x - gap * 1.6 : q.x, y = tank ? tank.y : target ? target.y : q.y, bottom = tank ? tank.elev : ground - 8;
  if (!tank) { well = uniqueId(n, 'WELL-'); n = { ...n, nodes: [...n.nodes, { id: well, kind: 'reservoir', x, y, elev: bottom, head: bottom + 3, storage: { initLevel: 3, minLevel: 0, maxLevel: ground - 0.5 - bottom, diameter: 3, overflow: true }, ...(d.guess ? { guess: ['head', 'elev'] } : {}) }] }; }
  const low = uniqueId(n, 'J-'), zLow = bottom + 0.5; n = { ...n, nodes: [...n.nodes, { id: low, kind: 'junction', x: x + gap * 0.02, y: y + gap * 0.55, elev: zLow, demand: 0 }] };
  let top = target && !tank ? target.id : ''; if (!top) { top = uniqueId(n, 'J-'); n = { ...n, nodes: [...n.nodes, { id: top, kind: 'junction', x: x + gap * 1.6, y: y + gap * 0.55, elev: Math.max(ground, (tank?.head ?? 0) + 1), demand: 0, ...(d.guess ? { guess: ['elev'] } : {}) }] }; }
  const zTop = n.nodes.find((q2) => q2.id === top)!.elev, riser = uniqueId(n, 'RISER-');
  n = { ...n, pipes: [...n.pipes, { id: riser, from: low, to: top, length: Math.max(1, Math.round((zTop - zLow) * 100) / 100), diameter: D, roughness: d.pipeRoughness, wavespeed: 1200, pressureClass: d.pressureClass }] };
  const id = uniqueId(n, 'SP-'), like = n.pumps.filter((p) => p.submersible).at(-1);
  const pump: Pump = like ? { ...like, id, from: well, to: low, label: undefined } : { id, from: well, to: low, curve: [[0, 60], [0.05, 45], [0.075, 32]], efficiency: 0.75, speed: 2900, inertia: 0.08, checkValve: true, on: true, submersible: true, ...(d.guess ? { guess: ['curve', 'inertia'] } : {}) };
  return { net: { ...n, pumps: [...n.pumps, pump] }, id, type: 'pump' };
}

/** A fixed- or varying-level source put on a junction turns the junction into the source (its pipes stay). */
export function nodeToSource(net: Network, nodeId: string, kind: 'reservoir' | 'tank' | 'levelSource', guess = false): { net: Network; id: string } {
  const n = { ...net, nodes: net.nodes.map((x) => (x.id !== nodeId || x.kind === 'reservoir' ? x : {
    id: x.id, kind: 'reservoir' as const, x: x.x, y: x.y, elev: x.elev, head: x.elev + 5, ...(x.label ? { label: x.label } : {}), ...(x.guess || guess ? { guess: ['head', ...(kind === 'tank' ? ['storage'] : []), ...(x.guess ?? [])] } : {}),
    ...(kind === 'tank' ? { storage: defaultTank({ elev: x.elev, head: x.elev + 5 }) } : {}),
    ...(kind === 'levelSource' ? { headSchedule: { mode: 'sine' as const, amplitude: 1, period: 30, phase: 0 } } : {}),
  })) };
  return matchName(n, nodeId);
}

/** A node that changed kind takes a name of its new kind (junction J-11 made a source becomes R-2, and J-11 is free
 *  again). Only automatic names change: a name the user gave (PS-D, TANK) stays. */
export function matchName(net: Network, nodeId: string): { net: Network; id: string } {
  const n = net.nodes.find((x) => x.id === nodeId);
  const want = n?.kind === 'reservoir' ? (n.storage ? 'T-' : 'R-') : 'J-', other = want === 'R-' ? /^[JT]-\d+$/ : want === 'T-' ? /^[JR]-\d+$/ : /^[RT]-\d+$/;
  if (!n || !other.test(nodeId)) return { net, id: nodeId };
  const id = uniqueId(net, want);
  const r = renameElement(net, 'node', nodeId, id);
  return r.ok ? { net: r.net, id } : { net, id: nodeId };
}

/** Delete elements; deleting a node removes the pipes, pumps and valves connected to it. */
export function deleteElements(net: Network, refs: ElRef[]): Network {
  const nodes = new Set(refs.filter((r) => r.type === 'node').map((r) => r.id));
  const pipes = new Set(refs.filter((r) => r.type === 'pipe').map((r) => r.id));
  const pumps = new Set(refs.filter((r) => r.type === 'pump').map((r) => r.id));
  const valves = new Set(refs.filter((r) => r.type === 'valve').map((r) => r.id));
  const touches = (l: { from: string; to: string }) => nodes.has(l.from) || nodes.has(l.to);
  const gone = new Set<string>([...pumps, ...valves]);
  net.pumps.forEach((p) => touches(p) && gone.add(p.id));
  net.valves.forEach((v) => touches(v) && gone.add(v.id));
  const fixEv = (e: TransientEvent) => ({ ...e, targets: e.targets.filter((t) => !gone.has(t)) });
  return {
    ...net,
    nodes: net.nodes.filter((n) => !nodes.has(n.id)),
    pipes: net.pipes.filter((p) => !pipes.has(p.id) && !touches(p)),
    pumps: net.pumps.filter((p) => !gone.has(p.id)),
    valves: net.valves.filter((v) => !gone.has(v.id)),
    event: fixEv(net.event),
    extraEvents: net.extraEvents?.map(fixEv),
  };
}

/** Rename an element and every reference to it. */
export function renameElement(net: Network, type: ElRef['type'], from: string, to: string): { net: Network; ok: boolean; error?: string } {
  to = to.trim();
  if (!to) return { net, ok: false, error: 'The name cannot be empty.' };
  if (to === from) return { net, ok: true };
  if (allIds(net).has(to)) return { net, ok: false, error: `${to} is already used.` };
  const r = (s: string) => (s === from ? to : s);
  const fixEv = (e: TransientEvent) => ({ ...e, targets: e.targets.map(r) });
  if (type === 'node') {
    return {
      ok: true,
      net: {
        ...net,
        nodes: net.nodes.map((n) => (n.id === from ? { ...n, id: to } : n)),
        pipes: net.pipes.map((p) => ({ ...p, from: r(p.from), to: r(p.to) })),
        pumps: net.pumps.map((p) => ({ ...p, from: r(p.from), to: r(p.to) })),
        valves: net.valves.map((v) => ({ ...v, from: r(v.from), to: r(v.to) })),
        profiles: net.profiles?.map((pr) => ({ ...pr, path: pr.path.map(r) })),
      },
    };
  }
  const key = type === 'pipe' ? 'pipes' : type === 'pump' ? 'pumps' : 'valves';
  return { ok: true, net: { ...net, [key]: (net[key] as { id: string }[]).map((x) => (x.id === from ? { ...x, id: to } : x)), event: fixEv(net.event), extraEvents: net.extraEvents?.map(fixEv) } as Network };
}

/** Move nodes (and pipe bends between two moved nodes) by dx, dy. */
export function moveNodes(net: Network, ids: string[], dx: number, dy: number): Network {
  const s = new Set(ids);
  return drawnLengths({
    ...net,
    nodes: net.nodes.map((n) => (s.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
    pipes: net.pipes.map((p) => (p.vertices && s.has(p.from) && s.has(p.to) ? { ...p, vertices: p.vertices.map((v) => ({ x: v.x + dx, y: v.y + dy })) } : p)),
  });
}

/** Pipes whose length is still only what the drawing shows keep in step with the drawing. */
function drawnLengths(net: Network): Network {
  if (!net.pipes.some((p) => p.guess?.includes('length'))) return net;
  return { ...net, pipes: net.pipes.map((p) => { if (!p.guess?.includes('length')) return p; const L = Math.round(pipeLengthFromDrawing(net, p) * 100) / 100; return L > 0.01 && L !== p.length ? { ...p, length: L } : p; }) };
}

/** Set pipe lengths from the drawing (all pipes, or the listed ones). */
export function lengthsFromDrawing(net: Network, ids?: string[]): Network {
  const s = ids ? new Set(ids) : null;
  return { ...net, pipes: net.pipes.map((p) => (s && !s.has(p.id) ? p : { ...p, length: Math.max(0.01, Math.round(pipeLengthFromDrawing(net, p) * 100) / 100) })) };
}

/** Reverse a pipe (its long-section points are mirrored). */
export function reversePipe(net: Network, id: string): Network {
  return { ...net, pipes: net.pipes.map((p) => (p.id !== id ? p : { ...p, from: p.to, to: p.from, vertices: p.vertices ? [...p.vertices].reverse() : undefined, profile: p.profile?.map((q) => ({ s: p.length - q.s, z: q.z })).sort((a, b) => a.s - b.s) })) };
}

/** Copy elements with a new id each (offset on the drawing). */
export function duplicateNodes(net: Network, ids: string[], dx: number, dy: number): { net: Network; ids: string[] } {
  let n = net;
  const map = new Map<string, string>();
  for (const id of ids) {
    const src = net.nodes.find((x) => x.id === id);
    if (!src) continue;
    const nid = uniqueId(n, src.kind === 'reservoir' ? 'R-' : 'J-');
    map.set(id, nid);
    n = { ...n, nodes: [...n.nodes, { ...structuredClone(src), id: nid, x: src.x + dx, y: src.y + dy }] };
  }
  for (const p of net.pipes) if (map.has(p.from) && map.has(p.to)) {
    const pid = uniqueId(n, 'P-');
    n = { ...n, pipes: [...n.pipes, { ...structuredClone(p), id: pid, from: map.get(p.from)!, to: map.get(p.to)!, vertices: p.vertices?.map((v) => ({ x: v.x + dx, y: v.y + dy })) }] };
  }
  return { net: n, ids: [...map.values()] };
}

/** Ids referenced by the run's operations that no longer exist. */
export const missingTargets = (net: Network) => {
  const ids = new Set([...net.pumps.map((p) => p.id), ...net.valves.map((v) => v.id)]);
  return allEvents(net).flatMap((e) => e.targets.filter((t) => !ids.has(t)));
};

/** A tank drawn beside the line and joined to nothing: put it on the nearest open end (or junction). The junction goes,
 *  its pipes end at the tank. Null when the tank is connected or there is no junction to join. */
export function joinTank(net: Network, tankId: string): { net: Network; at: string } | null {
  const tank = net.nodes.find((n) => n.id === tankId);
  const links = [...net.pipes, ...net.pumps, ...net.valves], deg = (id: string) => links.filter((l) => l.from === id || l.to === id).length;
  if (!tank || tank.kind !== 'reservoir' || deg(tankId)) return null;
  const near = (list: NetNode[]) => list.reduce<NetNode | null>((b, n) => (!b || Math.hypot(n.x - tank.x, n.y - tank.y) < Math.hypot(b.x - tank.x, b.y - tank.y) ? n : b), null);
  const js = net.nodes.filter((n) => n.kind === 'junction' && deg(n.id) > 0);
  const j = near(js.filter((n) => deg(n.id) === 1)) ?? near(js);
  if (!j) return null;
  const r = (s: string) => (s === j.id ? tankId : s), re = <T extends { from: string; to: string }>(l: T): T => (l.from === j.id || l.to === j.id ? { ...l, from: r(l.from), to: r(l.to) } : l);
  const level = !j.guess?.includes('elev') && tank.guess?.includes('elev'); // the level of the line there is known
  return { at: j.id, net: { ...net, nodes: net.nodes.filter((n) => n.id !== j.id).map((n) => (n.id === tankId ? { ...n, x: j.x, y: j.y, ...(level ? { elev: j.elev, guess: n.guess!.filter((g) => g !== 'elev').length ? n.guess!.filter((g) => g !== 'elev') : undefined } : {}) } : n)), pipes: net.pipes.map(re), pumps: net.pumps.map(re), valves: net.valves.map(re) } };
}

/** Take elements out of use in this case, or put them back (engine/active.ts). */
export function setUse(net: Network, refs: ElRef[], on: boolean): Network {
  const has = new Set(refs.map((r) => `${r.type}:${r.id}`)), f = <T extends { id: string; off?: boolean }>(l: T[], type: ElRef['type']) => (l.some((x) => has.has(`${type}:${x.id}`) && !!x.off === on) ? l.map((x) => { if (!has.has(`${type}:${x.id}`)) return x; const y = { ...x }; if (on) delete y.off; else y.off = true; return y; }) : l);
  return { ...net, nodes: f(net.nodes, 'node'), pipes: f(net.pipes, 'pipe'), pumps: f(net.pumps, 'pump'), valves: f(net.valves, 'valve') };
}

/** What feeds a pump from its suction side, when that is one pipe from a well or tank and nothing else. */
const suctionOf = (net: Network, p: Pump) => {
  const at = net.nodes.find((n) => n.id === p.from); if (!at || at.kind === 'reservoir') return null; const twins = net.pumps.filter((q) => q.from === p.from && q.to === p.to).map((q) => q.id);
  const pipes = net.pipes.filter((q) => q.from === at.id || q.to === at.id), other = [...net.pumps.filter((q) => !twins.includes(q.id)), ...net.valves].some((q) => q.from === at.id || q.to === at.id); if (pipes.length !== 1 || other || at.demand || at.vessel || at.airValve || at.tank || at.relief || at.sav || at.outlet) return null;
  const well = net.nodes.find((n) => n.id === (pipes[0].from === at.id ? pipes[0].to : pipes[0].from)); return well?.kind === 'reservoir' ? { at, pipe: pipes[0], well } : null;
};
/** Turn a pump, with those beside it, into submersible pumps. The pump goes down into the well at the far end of its suction pipe, and that pipe becomes the riser
 *  above it, so nothing is left loose. A pump that stands alone gets a well. Null when the pump draws from a line: then the well has to be chosen (`well`). */
export function toSubmersible(net: Network, id: string, well?: string): Network | null {
  const p = net.pumps.find((x) => x.id === id); if (!p) return null; const twins = new Set(net.pumps.filter((q) => q.from === p.from && q.to === p.to).map((q) => q.id)), at = net.nodes.find((n) => n.id === p.from), put = (n: Network, x: Partial<Pump>): Network => ({ ...n, pumps: n.pumps.map((q) => (twins.has(q.id) ? { ...q, ...x, submersible: true } : q)) });
  if (!at) return null; if (at.kind === 'reservoir') return put(net, {}); const s = suctionOf(net, p);
  if (s) {
    const top = net.nodes.find((n) => n.id === p.to)!, gap = Math.max(Math.hypot(top.x - s.well.x, top.y - s.well.y), 1e-6), low: NetNode = { ...s.at, x: s.well.x + ((top.x - s.well.x) / gap) * gap * 0.3, y: s.well.y + ((top.y - s.well.y) / gap) * gap * 0.3 + gap * 0.12, elev: Math.round((tankBase(s.well) + 0.5) * 100) / 100 };
    const n = put(net, { from: s.well.id, to: low.id }); return { ...n, nodes: n.nodes.map((q) => (q.id === low.id ? low : q)), pipes: n.pipes.map((q) => (q.id === s.pipe.id ? { ...q, from: low.id, to: p.to, vertices: undefined, profile: undefined, checkValve: undefined } : q)) };
  }
  if (well && net.nodes.some((n) => n.id === well && n.kind === 'reservoir')) { const n = put(net, { from: well }), loose = ![...n.pipes, ...n.pumps, ...n.valves].some((l) => l.from === at.id || l.to === at.id) && !at.demand; return loose ? { ...n, nodes: n.nodes.filter((q) => q.id !== at.id) } : n; }
  if (![...net.pipes, ...net.valves].some((l) => l.from === at.id || l.to === at.id) && !at.demand) { const bottom = at.elev - 8; return put({ ...net, nodes: net.nodes.map((n) => (n.id === at.id ? { id: n.id, kind: 'reservoir' as const, x: n.x, y: n.y, elev: bottom, head: bottom + 3, storage: { initLevel: 3, minLevel: 0, maxLevel: 7.5, diameter: 3, overflow: true }, guess: ['head', 'elev'] } : n)) }, {}); }
  return null;
}
/** The way back: a dry pump beside its well, with a suction pipe. */
export function toDryPump(net: Network, id: string): Network {
  const p = net.pumps.find((x) => x.id === id); if (!p) return net; const twins = new Set(net.pumps.filter((q) => q.from === p.from && q.to === p.to).map((q) => q.id)), well = net.nodes.find((n) => n.id === p.from), low = net.nodes.find((n) => n.id === p.to), put = (n: Network, x: Partial<Pump>): Network => ({ ...n, pumps: n.pumps.map((q) => (twins.has(q.id) ? { ...q, ...x, submersible: undefined } : q)) });
  if (well?.kind !== 'reservoir' || !low) return put(net, {}); const riser = net.pipes.filter((q) => q.from === low.id || q.to === low.id), alone = riser.length === 1 && low.kind === 'junction' && !low.demand && !low.vessel && !low.airValve && !net.valves.some((v) => v.from === low.id || v.to === low.id);
  if (alone) { const topId = riser[0].from === low.id ? riser[0].to : riser[0].from, top = net.nodes.find((n) => n.id === topId); if (top && top.kind !== 'reservoir') { const n = put(net, { from: low.id, to: topId }); return { ...n, nodes: n.nodes.map((q) => (q.id === low.id ? { ...q, x: well.x + (top.x - well.x) * 0.45, y: well.y + (top.y - well.y) * 0.45, elev: Math.round(Math.min(top.elev, (well.head ?? well.elev) - 0.5) * 100) / 100 } : q)), pipes: n.pipes.map((q) => (q.id === riser[0].id ? { ...q, from: well.id, to: low.id, vertices: undefined, profile: undefined } : q)) }; } }
  const inId = uniqueId(net, 'J-'), withNode: Network = { ...net, nodes: [...net.nodes, { id: inId, kind: 'junction', x: (well.x + low.x) / 2, y: (well.y + low.y) / 2, elev: Math.round(((well.head ?? well.elev) - 0.5) * 100) / 100, demand: 0 }] }, like = riser[0], pipeId = uniqueId(withNode, 'P-');
  return put({ ...withNode, pipes: [...withNode.pipes, { id: pipeId, from: well.id, to: inId, length: 10, diameter: like?.diameter ?? 0.3, roughness: like?.roughness ?? 0.1, wavespeed: like?.wavespeed ?? 1000, pressureClass: like?.pressureClass ?? 100, guess: ['length', 'diameter'] }] }, { from: inId });
}
