// What is in the model but not in use: elements a case leaves out (`off`), and devices that stand on a node without working (`idle`).
// Everything that calculates sees the network without them; the drawing keeps them, so that a case can take them up again.
import type { NetNode, Network, TransientEvent } from './types';

export const DEVICES = ['vessel', 'airValve', 'tank', 'relief', 'sav', 'outlet'] as const;
export type DeviceKey = (typeof DEVICES)[number];
const cache = new WeakMap<Network, Network>();

/** Is anything left out? */
export const anyOff = (net: Network) => net.nodes.some((n) => n.off || n.idle?.length) || net.pipes.some((p) => p.off) || net.pumps.some((p) => p.off) || net.valves.some((v) => v.off);

/** The network in use. A pipe, pump or valve goes with a node that is out of use: every link needs both its ends. */
export function activeNet(net: Network): Network {
  const had = cache.get(net); if (had) return had; let out = net;
  if (anyOff(net)) {
    const dead = new Set(net.nodes.filter((n) => n.off).map((n) => n.id)), live = <T extends { off?: boolean; from: string; to: string }>(l: T[]) => l.filter((x) => !x.off && !dead.has(x.from) && !dead.has(x.to));
    const pipes = live(net.pipes), pumps = live(net.pumps), valves = live(net.valves), ids = new Set([...pipes, ...pumps, ...valves].map((x) => x.id)), all = new Set([...net.pipes, ...net.pumps, ...net.valves].map((x) => x.id));
    const nodes = net.nodes.filter((n) => !n.off).map((n) => { if (!n.idle?.length) return n; const x: NetNode = { ...n, idle: undefined }; for (const k of n.idle) delete x[k as DeviceKey]; return x; });
    const ev = (e: TransientEvent): TransientEvent | null => { const t = e.targets.filter((id) => ids.has(id) || !all.has(id)); return t.length || !e.targets.length ? (t.length === e.targets.length ? e : { ...e, targets: t }) : null; }, evs = [net.event, ...(net.extraEvents ?? [])].map(ev).filter((e): e is TransientEvent => !!e);
    out = { ...net, nodes, pipes, pumps, valves, event: evs[0] ?? { kind: 'none', targets: [], start: net.event.start }, extraEvents: evs.length > 1 ? evs.slice(1) : undefined };
    cache.set(out, out);
  }
  cache.set(net, out); return out;
}

/** A design made for the network in use, put back into the whole model: what is out of use stays as it was. */
export function mergeActive(whole: Network, design: Pick<Network, 'nodes' | 'pipes' | 'pumps' | 'valves'>): Pick<Network, 'nodes' | 'pipes' | 'pumps' | 'valves'> {
  if (!anyOff(whole)) return { nodes: design.nodes, pipes: design.pipes, pumps: design.pumps, valves: design.valves };
  const used = activeNet(whole), put = <T extends { id: string }>(all: T[], was: T[], now: T[]) => { const m = new Map(now.map((x) => [x.id, x])), in_ = new Set(was.map((x) => x.id)), out = all.flatMap((x) => (in_.has(x.id) ? (m.has(x.id) ? [m.get(x.id)!] : []) : [x])), seen = new Set(out.map((x) => x.id)); return [...out, ...now.filter((x) => !seen.has(x.id))]; };
  const nodes = put(whole.nodes, used.nodes, design.nodes).map((n) => { const w = whole.nodes.find((x) => x.id === n.id); if (!w?.idle?.length || w === n) return n; const x = { ...n, idle: w.idle } as NetNode; for (const k of w.idle) if (x[k as DeviceKey] === undefined) (x as unknown as Record<string, unknown>)[k] = w[k as DeviceKey]; else x.idle = x.idle!.filter((q) => q !== k); return x; });
  return { nodes, pipes: put(whole.pipes, used.pipes, design.pipes), pumps: put(whole.pumps, used.pumps, design.pumps), valves: put(whole.valves, used.valves, design.valves) };
}

const fed = new WeakMap<Network, Network>();
/** What no pipe, pump or valve, open or shut, joins to a source: nothing can be calculated there. Empty while the model has no source at all. */
export function unfedNodes(net: Network): Set<string> {
  const up = new Map<string, string>(net.nodes.map((n) => [n.id, n.id])), top = (a: string) => { let r = a; while (up.get(r) !== r) r = up.get(r)!; while (up.get(a) !== r) { const n = up.get(a)!; up.set(a, r); a = n; } return r; };
  for (const l of [...net.pipes, ...net.pumps, ...net.valves]) if (up.has(l.from) && up.has(l.to)) up.set(top(l.from), top(l.to));
  const live = new Set(net.nodes.filter((n) => n.kind === 'reservoir').map((n) => top(n.id))); return live.size ? new Set(net.nodes.filter((n) => !live.has(top(n.id))).map((n) => n.id)) : new Set();
}
/** The network that is calculated: what is in use, without the parts that no source reaches. */
export function runNet(whole: Network): Network {
  const net = activeNet(whole), had = fed.get(net); if (had) return had; const dry = unfedNodes(net), off = <T extends { id: string }>(l: T[], f: (x: T) => boolean) => l.map((x) => (f(x) ? { ...x, off: true } : x));
  const out = dry.size ? { ...activeNet({ ...net, nodes: off(net.nodes, (n) => dry.has(n.id)) }), leftOut: [...dry] } : net; fed.set(net, out); fed.set(out, out); return out;
}
