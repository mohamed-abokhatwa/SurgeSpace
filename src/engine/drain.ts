// What the line does when the pumps have stopped. When its outlets lie below its own high points the water does not
// stay in it: it runs on by gravity until the high points fill with air. No air vessel can prevent that, however large
// (it would have to feed the outflow for ever), so such a line is judged and protected differently: let air in where it
// is wanted, and start again by filling.
import { fixedHead, type Network } from './types';

export interface Drain { station: string; high: { where: string; z: number }; low: { node: string; level: number } }

/** The pump stations whose line empties by gravity after a stop: highest point of the line against its lowest outlet. */
export function drainsAfterStop(net: Network, margin = 2): Drain[] {
  const out: Drain[] = [], nodes = new Map(net.nodes.map((n) => [n.id, n]));
  for (const st of new Set(net.pumps.map((p) => p.to))) {
    if (nodes.get(st)?.kind !== 'junction') continue;
    const seen = new Set([st]), q = [st], outlets: { node: string; level: number }[] = [];
    let high = { where: st, z: -Infinity };
    while (q.length) {
      const id = q.pop()!, n = nodes.get(id)!;
      if (n.kind === 'reservoir') { outlets.push({ node: id, level: fixedHead(n) }); continue; }
      if (n.elev > high.z) high = { where: id, z: n.elev };
      for (const p of net.pipes) {
        if (p.closed || (p.from !== id && p.to !== id)) continue;
        for (const k of p.profile ?? []) if (k.z > high.z) high = { where: `${p.id} at ${k.s.toFixed(0)} m`, z: k.z };
        const o = p.from === id ? p.to : p.from; if (!seen.has(o)) { seen.add(o); q.push(o); }
      }
      for (const v of net.valves) if (v.from === id || v.to === id) { const o = v.from === id ? v.to : v.from; if (!seen.has(o)) { seen.add(o); q.push(o); } }
    }
    if (!outlets.length || net.nodes.some((n) => seen.has(n.id) && (n.demand ?? 0) > 0)) continue;
    const low = outlets.reduce((a, b) => (b.level < a.level ? b : a));
    if (high.z > low.level + margin) out.push({ station: st, high, low });
  }
  return out;
}
export const drainText = (d: Drain) => `After the pumps stop this line empties by gravity: its highest point (${d.high.where}, ${d.high.z.toFixed(1)} m) is ${(d.high.z - d.low.level).toFixed(0)} m above the outlet at ${d.low.node} (${d.low.level.toFixed(1)} m).`;
