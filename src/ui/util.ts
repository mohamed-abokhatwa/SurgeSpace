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

/** Default profile route: from the source feeding the first pump (or the first reservoir) to the farthest node by length. */
export function defaultRoute(net: Network): [string, string] {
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

export function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
