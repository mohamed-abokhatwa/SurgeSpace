// A main that passes a high point and then falls to its outlet does not run full beyond it: where the pressure would be below that of
// the air outside, the air valve on the high point stands open, and the water runs down the rest by gravity, part full. The pumps then
// lift to the high point and not to the outlet. A calculation with full pipes would count on a siphon that is not there: too much
// flow, and a wrong surge.
import { solveSteady } from '../engine/steady';
import type { Network } from '../engine/types';

export interface HighEnd { net: Network; at: string; /** Pressure the full pipe would have there, m. */ p: number; level: number; outlet: string; length: number }

/** The model that ends at the high point, or null when every air valve is under pressure before the event. */
export function endAtHighPoint(net: Network): HighEnd | null {
  const valves = net.nodes.filter((n) => n.airValve && !n.airValve.treatAsJunction && n.kind === 'junction'); if (!valves.length || !net.pumps.some((p) => p.on)) return null;
  let st: ReturnType<typeof solveSteady>; try { st = solveSteady(net); } catch { return null; } if (!st.converged) return null;
  const by = new Map(net.nodes.map((n) => [n.id, n])), low = valves.map((n) => ({ n, p: st.heads.get(n.id)! - n.elev })).filter((x) => x.p < -0.2).sort((a, b) => st.heads.get(b.n.id)! - st.heads.get(a.n.id)!); // the first one the water comes to
  for (const { n, p } of low) {
    const away = net.pipes.filter((q) => (q.from === n.id && st.flows.get(q.id)! > 1e-6) || (q.to === n.id && st.flows.get(q.id)! < -1e-6)), into = net.pipes.filter((q) => (q.from === n.id || q.to === n.id) && !away.includes(q)); if (away.length !== 1 || !into.length) continue;
    const beyond = new Set<string>(), gone = new Set([away[0].id]), queue = [away[0].from === n.id ? away[0].to : away[0].from]; let back = false, length = away[0].length, outlet = '';
    while (queue.length) { const id = queue.pop()!; if (beyond.has(id)) continue; if (id === n.id) { back = true; break; } beyond.add(id); const x = by.get(id)!; if (x.kind === 'reservoir') { outlet = id; if (x.head! > n.elev) back = true; continue; } if (x.demand || x.vessel || x.tank) back = true; if ([...net.pumps, ...net.valves].some((e) => e.from === id || e.to === id)) back = true; for (const q of net.pipes) if (!gone.has(q.id) && (q.from === id || q.to === id)) { gone.add(q.id); length += q.length; queue.push(q.from === id ? q.to : q.from); } }
    if (back || !outlet) continue;
    const level = +(n.elev + Math.max(...into.map((q) => q.diameter))).toFixed(3), m: Network = { ...net, nodes: net.nodes.filter((x) => !beyond.has(x.id)).map((x) => (x.id === n.id ? { ...x, kind: 'reservoir' as const, head: level, topInlet: level, partFull: { outlet, length: Math.round(length) }, airValve: undefined, demand: undefined } : x)), pipes: net.pipes.filter((q) => !gone.has(q.id)) };
    const again = endAtHighPoint(m); return again ? { ...again, length: again.length + length, outlet } : { net: m, at: n.id, p, level, outlet, length };
  }
  return null;
}
export const highEndText = (h: HighEnd) => `Beyond ${h.at} the main runs part full: with full pipes the pressure at this air valve would be ${h.p.toFixed(1)} m before anything happens, so the valve stands open and the water falls to ${h.outlet} by gravity. The pressure main ends there, at ${h.level.toFixed(2)} m; the last ${h.length.toFixed(0)} m carry no surge.`;
