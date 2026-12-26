// The long section of a route as something to edit: the levels of its nodes and of the points between them, read and
// changed in one place (drag, type or paste). Pure functions; the editor is ui/SectionEditor.tsx.
import { inStations, parseStation } from './stations';
import type { Network, Pipe } from '../engine/types';
import { findPath, findRoute } from '../ui/util';

export interface SecPoint {
  ch: number; z: number;
  /** A node of the model, or a level point inside a pipe (chainage s from the pipe's start). */
  node?: string; pipe?: string; s?: number;
  assumed: boolean;
  /** Water level of a tank or reservoir at this node. */
  water?: number;
}
export interface Section {
  points: SecPoint[];
  links: { ch: number; id: string; type: 'pump' | 'valve'; from: string; to: string }[];
  pieces: { pipe: string; c0: number; L: number; reversed: boolean }[];
  L: number;
}

const left = (g: string[]) => { const q = g.filter((x) => x !== 'elev'); return q.length ? q : undefined; };
const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function routeSection(net: Network, a: string | string[], b = ''): Section | null {
  const path = Array.isArray(a) ? findRoute(net, a) : findPath(net, a, b); if (Array.isArray(a)) a = a[0];
  if (!path?.length) return null;
  const out: Section = { points: [], links: [], pieces: [], L: 0 };
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const addNode = (id: string, ch: number) => {
    const n = nodes.get(id); if (!n) return;
    out.points.push({ ch, z: n.elev, node: id, assumed: !!n.guess?.includes('elev'), ...(n.kind === 'reservoir' ? { water: n.head ?? n.elev } : {}) });
  };
  let c = 0;
  addNode(a, 0);
  for (const h of path) {
    if (h.kind === 'pipe') {
      const p = net.pipes.find((x) => x.id === h.id)!;
      const inner = (p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).map((q) => ({ ch: c + (h.reversed ? p.length - q.s : q.s), z: q.z, pipe: p.id, s: q.s, assumed: false })).sort((x, y) => x.ch - y.ch);
      out.points.push(...inner);
      out.pieces.push({ pipe: p.id, c0: c, L: p.length, reversed: h.reversed });
      c += p.length;
    } else out.links.push({ ch: c, id: h.id, type: h.kind === 'pump' ? 'pump' : 'valve', from: h.from, to: h.to });
    addNode(h.to, c);
  }
  out.L = c;
  return out;
}

/** Level of the route at a chainage. */
export function levelAt(points: { ch: number; z: number }[], ch: number): number {
  if (!points.length) return 0;
  if (ch <= points[0].ch) return points[0].z;
  for (let i = 1; i < points.length; i++) if (ch <= points[i].ch) { const p = points[i - 1], q = points[i]; return q.ch - p.ch < 1e-9 ? q.z : p.z + ((q.z - p.z) * (ch - p.ch)) / (q.ch - p.ch); }
  return points[points.length - 1].z;
}

const mapPipe = (net: Network, id: string, f: (p: Pipe) => Pipe): Network => ({ ...net, pipes: net.pipes.map((p) => (p.id === id ? f(p) : p)) });

/** Set the level of one point. Both sides of a pump or valve on the route move together. */
export function setLevel(net: Network, sec: Section, pt: SecPoint, z: number): Network {
  z = r3(z);
  if (pt.node) {
    const ids = new Set([pt.node]);
    for (const l of sec.links) { if (l.to === pt.node) ids.add(l.from); if (l.from === pt.node) ids.add(l.to); }
    return { ...net, nodes: net.nodes.map((n) => (ids.has(n.id) && (n.id === pt.node || n.kind !== 'reservoir') ? (n.elev === z && !n.guess?.includes('elev') ? n : { ...n, elev: z, ...(n.guess ? { guess: left(n.guess) } : {}) }) : n)) };
  }
  return mapPipe(net, pt.pipe!, (p) => ({ ...p, profile: (p.profile ?? []).map((q) => (Math.abs(q.s - pt.s!) < 1e-6 ? { ...q, z } : q)) }));
}

/** A new level point on the pipe at this chainage. */
export function addLevel(net: Network, sec: Section, ch: number, z: number): Network {
  const pc = sec.pieces.find((q) => ch > q.c0 + 1e-6 && ch < q.c0 + q.L - 1e-6);
  if (!pc) return net;
  const s = r3(pc.reversed ? pc.L - (ch - pc.c0) : ch - pc.c0);
  return mapPipe(net, pc.pipe, (p) => ({ ...p, profile: [...(p.profile ?? []).filter((q) => Math.abs(q.s - s) > 0.01), { s, z: r3(z) }].sort((a, b) => a.s - b.s) }));
}
export function removeLevel(net: Network, pt: SecPoint): Network {
  if (!pt.pipe) return net;
  return mapPipe(net, pt.pipe, (p) => { const q = (p.profile ?? []).filter((x) => Math.abs(x.s - pt.s!) > 1e-6); return { ...p, profile: q.length ? q : undefined }; });
}

/** Rows of chainage and level pasted from a spreadsheet or typed (tabs, spaces, commas or semicolons; "1+250" is
 *  read as 1250; thousands commas are allowed when tabs separate the columns). */
export function parseRows(text: string): [number, number][] { return readRows(text).rows; }
/** The rows read and the lines that could not be (never dropped in silence). The first line may be a heading. */
export function readRows(text: string): { rows: [number, number][]; unread: string[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const cells = lines.map((l) => { const tab = l.includes('\t'); return (tab ? l.split('\t') : l.trim().split(/[\s;,]+/)).map((x) => x.trim()).filter((x) => x !== ''); });
  const st = inStations(cells.map((c) => c[0]));
  const rows: [number, number][] = [], unread: string[] = [];
  cells.forEach((c, i) => {
    const a = parseStation(c[0], st), b = c.length > 1 ? parseStation(c[1]) : null;
    if (a !== null && b !== null) rows.push([a, b]); else if (i > 0 || (a !== null) !== (b !== null)) unread.push(lines[i].trim());
  });
  return { rows: rows.sort((x, y) => x[0] - y[0]), unread };
}

/** Lay a long section (chainage, level) on the route: the pipes take its length, the nodes their levels from it, and
 *  its other points become level points inside the pipes. */
export function layProfile(net: Network, sec: Section, rows: [number, number][]): { net: Network; scaled: number } {
  if (rows.length < 2 || !(sec.L > 0)) return { net, scaled: 1 };
  const c0 = rows[0][0], len = rows[rows.length - 1][0] - c0;
  if (!(len > 0)) return { net, scaled: 1 };
  const k = len / sec.L, pts = rows.map(([c, z]) => ({ ch: c - c0, z }));
  const elev = new Map<string, number>();
  for (const p of sec.points) if (p.node) elev.set(p.node, r3(levelAt(pts, p.ch * k)));
  const pieces = new Map(sec.pieces.map((p) => [p.pipe, p]));
  return {
    scaled: k,
    net: {
      ...net,
      nodes: net.nodes.map((n) => (elev.has(n.id) ? { ...n, elev: elev.get(n.id)!, ...(n.guess ? { guess: n.guess.filter((g) => g !== 'elev').length ? n.guess.filter((g) => g !== 'elev') : undefined } : {}), ...(n.kind === 'reservoir' && n.guess?.includes('head') ? { head: elev.get(n.id)! + 5 } : {}) } : n)),
      pipes: net.pipes.map((p) => {
        const pc = pieces.get(p.id); if (!pc) return p;
        const L = r3(p.length * k), a = pc.c0 * k, tol = Math.max(0.5, L * 0.002);
        const prof = pts.filter((q) => q.ch > a + tol && q.ch < a + L - tol).map((q) => ({ s: r3(pc.reversed ? L - (q.ch - a) : q.ch - a), z: r3(q.z) })).sort((x, y) => x.s - y.s);
        const g = p.guess?.filter((x) => x !== 'length');
        return { ...p, length: L, profile: prof.length ? prof : undefined, ...(p.guess ? { guess: g?.length ? g : undefined } : {}) };
      }),
    },
  };
}
