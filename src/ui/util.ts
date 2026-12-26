import { fileName, isDesktop, saveFile, type FileData } from '../app/desktop';
import { tr } from '../app/i18n';
import { runNet } from '../engine/active';
import type { Network } from '../engine/types';

export const fmt = (v: number, d = 1) => (Number.isFinite(v) ? (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');

/** Pressure head colour: vapour/negative red → amber at 0 → teal → blue → violet near class. */
/** Pressure head colour: a single-hue scale from 0 to 90 % of the pipe class (light to dark blue, the other way
 *  round on a dark background), amber from 90 % to the class, red over the class; below zero grey-blue to the
 *  lowest pressure the project allows, amber below it, red where the water would boil (vapour, about −9.5 m at sea level). */
export const VAPOUR_P = -9.5;
export function pressureColor(p: number, cls = 100, dark = false, low = -3): string {
  if (!Number.isFinite(p)) return '#888';
  if (p <= VAPOUR_P) return dark ? '#f87171' : '#dc2626';
  if (p < low && p < 0) return dark ? '#fbbf24' : '#f59e0b';
  if (p < 0) return dark ? '#64748b' : '#a3b1c2';
  const r = p / Math.max(cls, 1);
  if (r > 1) return dark ? '#f87171' : '#dc2626';
  if (r > 0.9) return dark ? '#fbbf24' : '#f59e0b';
  return dark ? mix('#1e4e8c', '#93c5fd', r / 0.9) : mix('#a9cbea', '#173f75', r / 0.9);
}
export const PRESSURE_STOPS = (dark: boolean) => (dark ? ['#1e4e8c', '#93c5fd'] : ['#a9cbea', '#173f75']);

function mix(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export interface Hop {
  kind: 'pipe' | 'pump' | 'valve';
  id: string;
  from: string;
  to: string;
  reversed: boolean;
  length: number;
}

/** Adjacency of pipes, pumps and valves, both directions. */
function buildAdj(net: Network) {
  const adj = new Map<string, Hop[]>();
  const add = (l: Hop) => {
    adj.set(l.from, [...(adj.get(l.from) ?? []), l]);
    adj.set(l.to, [...(adj.get(l.to) ?? []), { ...l, from: l.to, to: l.from, reversed: true }]);
  };
  net.pipes.filter((p) => !p.closed).forEach((p) => add({ kind: 'pipe', id: p.id, from: p.from, to: p.to, reversed: false, length: p.length }));
  net.pumps.forEach((p) => add({ kind: 'pump', id: p.id, from: p.from, to: p.to, reversed: false, length: 0 }));
  net.valves.forEach((v) => add({ kind: 'valve', id: v.id, from: v.from, to: v.to, reversed: false, length: 0 }));
  return adj;
}

/** Dijkstra with a binary heap from node a; stops early at b when given. */
function dijkstra(net: Network, a: string, b?: string) {
  const adj = buildAdj(net);
  const dist = new Map<string, number>([[a, 0]]);
  const prev = new Map<string, Hop>();
  const heap: [number, string][] = [[0, a]];
  const push = (x: [number, string]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
    }
    return top;
  };
  const done = new Set<string>();
  while (heap.length) {
    const [d, u] = pop();
    if (done.has(u)) continue;
    done.add(u);
    if (u === b) break;
    for (const h of adj.get(u) ?? []) {
      const nd = d + h.length + 1e-6;
      if (nd < (dist.get(h.to) ?? Infinity)) { dist.set(h.to, nd); prev.set(h.to, h); push([nd, h.to]); }
    }
  }
  return { dist, prev };
}

/** Shortest route (by length) between two nodes, through pipes, pumps and valves. */
export function findPath(net: Network, a: string, b: string): Hop[] | null {
  const { prev } = dijkstra(net, a, b);
  if (!prev.has(b) && a !== b) return null;
  const path: Hop[] = [];
  let cur = b;
  while (cur !== a) {
    const h = prev.get(cur)!;
    path.unshift(h);
    cur = h.from;
  }
  return path;
}

/** The way through several nodes, one after the other. Neighbours that a pipe joins directly are joined by it, also where a shorter way exists. */
export function findRoute(net: Network, path: string[]): Hop[] | null {
  if (path.length < 2) return null; if (path.length === 2) return findPath(net, path[0], path[1]);
  const adj = buildAdj(net), out: Hop[] = [];
  for (let k = 1; k < path.length; k++) { if (path[k] === path[k - 1]) continue; const next = (adj.get(path[k - 1]) ?? []).find((h) => h.to === path[k]), way = next ? [next] : findPath(net, path[k - 1], path[k]); if (!way) return null; out.push(...way); }
  return out;
}

/** The nodes along pipes that were picked on the drawing, when they make one line. */
export function routeOfLinks(net: Network, ids: string[]): string[] | null {
  const want = new Set(ids), links = [...net.pipes, ...net.pumps, ...net.valves].filter((l) => want.has(l.id) && l.from !== l.to), at = new Map<string, { id: string; o: string }[]>(); if (!links.length) return null;
  for (const l of links) { at.set(l.from, [...(at.get(l.from) ?? []), { id: l.id, o: l.to }]); at.set(l.to, [...(at.get(l.to) ?? []), { id: l.id, o: l.from }]); }
  if ([...at.values()].some((x) => x.length > 2)) return null; const ends = [...at].filter(([, x]) => x.length === 1).map(([id]) => id); if (ends.length !== 2) return null;
  const { dist } = dijkstra(net, defaultRoute(net)[0]); let cur = (dist.get(ends[0]) ?? 0) <= (dist.get(ends[1]) ?? 0) ? ends[0] : ends[1]; const out = [cur], used = new Set<string>();
  for (;;) { const n = at.get(cur)!.find((x) => !used.has(x.id)); if (!n) break; used.add(n.id); cur = n.o; out.push(cur); }
  return out.length === links.length + 1 ? out : null;
}

/** One route for every branch worth a look: from the source to the far ends, the longest first, as long as each adds something new. */
export function branchRoutes(net: Network, most = 8): string[][] {
  const start = defaultRoute(net)[0]; if (!start) return []; const { dist, prev } = dijkstra(net, start), deg = new Map<string, number>(), len = new Map(net.pipes.map((p) => [p.id, p.length])); for (const l of [...net.pipes.filter((p) => !p.closed), ...net.pumps, ...net.valves]) for (const id of [l.from, l.to]) deg.set(id, (deg.get(id) ?? 0) + 1);
  const ends = net.nodes.filter((n) => n.id !== start && dist.has(n.id) && (n.kind === 'reservoir' || deg.get(n.id) === 1)).map((n) => n.id), seen = new Set<string>(), out: string[][] = [], whole = net.pipes.reduce((s, p) => s + p.length, 0);
  const fresh = (id: string) => { let s = 0, cur = id; while (cur !== start) { const h = prev.get(cur)!; if (h.kind === 'pipe') { if (seen.has(h.id)) break; s += len.get(h.id) ?? 0; } cur = h.from; } return s; };
  while (out.length < most && ends.length) { let best = -1, bd = 0; ends.forEach((id, k) => { const d = fresh(id); if (d > bd) { bd = d; best = k; } }); if (best < 0 || (out.length && bd < 0.03 * whole)) break; const id = ends.splice(best, 1)[0]; let cur = id; while (cur !== start) { const h = prev.get(cur)!; if (h.kind === 'pipe') seen.add(h.id); cur = h.from; } out.push([start, id]); }
  return out;
}

/** Default profile route: from the source feeding the first pump (or the first reservoir) to the farthest node by length. */
export function defaultRoute(whole: Network): [string, string] {
  const net = runNet(whole);
  const src = net.nodes.find((n) => n.kind === 'reservoir');
  const pumpSuction = net.pumps[0]?.from;
  const start = pumpSuction ? net.nodes.find((n) => n.kind === 'reservoir' && net.pipes.some((p) => (p.from === n.id && p.to === pumpSuction) || (p.to === n.id && p.from === pumpSuction)))?.id ?? src?.id : src?.id;
  if (!start) return [net.nodes[0]?.id ?? '', net.nodes[net.nodes.length - 1]?.id ?? ''];
  const { dist } = dijkstra(net, start);
  let far = start, farD = -1;
  for (const [id, d] of dist) if (id !== start && d > farD) { farD = d; far = id; }
  // a main usually ends at another source or tank: prefer the farthest one unless it is close by
  let res = '', resD = -1;
  for (const n of net.nodes) { const d = dist.get(n.id); if (n.kind === 'reservoir' && n.id !== start && d !== undefined && d > resD) { resD = d; res = n.id; } }
  return [start, res && resD > 0.5 * farD ? res : far];
}

/** Gives the user a file: the Save window in the desktop app, a download in the browser. */
export function download(name: string, data: FileData, type = 'text/plain') {
  if (isDesktop()) {
    void saveFile(name, data).then((p) => p && notify(`${tr('Saved')}: ${fileName(p)}`), (e) => notify(`${tr('The file could not be saved')}: ${e instanceof Error ? e.message : String(e)}`));
    return;
  }
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const notify = (...lines: string[]) => { window.dispatchEvent(new CustomEvent('surgespace-toast', { detail: lines })); };

export type RouteHit = { node?: string; link?: { type: 'pipe' | 'pump' | 'valve'; id: string } };
/** The route made longer by what was clicked: a node, or a pipe with both its ends. Null when nothing joins them. */
export function extendRoute(net: Network, path: string[], hit: RouteHit): string[] | null {
  const last = path[path.length - 1], way = (a: string, b: string) => (a === b ? 0 : findPath(net, a, b)?.reduce((s, h) => s + h.length, 0) ?? Infinity);
  if (hit.node) { if (hit.node === last) return path; if (!last) return [hit.node]; return Number.isFinite(way(last, hit.node)) ? [...path, hit.node] : null; }
  if (!hit.link) return path; const l = [...net.pipes, ...net.pumps, ...net.valves].find((x) => x.id === hit.link!.id); if (!l) return path;
  if (!last) return [l.from, l.to]; if (path.length > 1 && ((path[path.length - 2] === l.from && last === l.to) || (path[path.length - 2] === l.to && last === l.from))) return path; const a = way(last, l.from), b = way(last, l.to); if (!Number.isFinite(Math.min(a, b))) return null;
  const [near, far] = a <= b ? [l.from, l.to] : [l.to, l.from]; return near === last ? [...path, far] : [...path, near, far];
}

/** Where on the route a node stands, as a point of a pipe. */
export function pointAtNode(net: Network, id: string, prefer?: Set<string>): { pipe: string; s: number } | null { const ps = net.pipes.filter((p) => (p.from === id || p.to === id) && !p.closed), p = ps.find((x) => prefer?.has(x.id)) ?? ps[0]; return p ? { pipe: p.id, s: p.from === id ? 0 : p.length } : null; }

export { placeNames } from '../app/placeNames';
