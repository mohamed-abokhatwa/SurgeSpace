// The line of the model as the filling engine needs it: long section, bores and air valves along the chosen route.
import type { FillLine } from '../engine/filling';
import type { Network } from '../engine/types';
import { routeSection } from './section';
import { FRICTION, sameLoss } from './friction';

export function fillLineOf(net: Network, a: string | string[], b = ''): FillLine | null {
  const sec = routeSection(net, a, b); if (!sec || !(sec.L > 0)) return null;
  const nodes = new Map(net.nodes.map((n) => [n.id, n])), pipes = new Map(net.pipes.map((p) => [p.id, p]));
  const points: { ch: number; z: number }[] = [];
  for (const p of sec.points) if (!points.length || p.ch - points[points.length - 1].ch > 1e-6) points.push({ ch: p.ch, z: p.z });
  return {
    points, bore: sec.pieces.map((p) => { const x = pipes.get(p.pipe)!; return { ch: p.c0, D: x.diameter, rough: FRICTION[net.settings.friction].ok(x.roughness) ? sameLoss(x, net.settings.friction, 'DW') : 0.1 }; }),
    vents: sec.points.filter((p) => p.node && nodes.get(p.node)?.airValve && !nodes.get(p.node)!.airValve!.treatAsJunction).map((p) => ({ ch: p.ch, id: p.node!, valve: nodes.get(p.node!)!.airValve! })),
    wavespeed: Math.max(...sec.pieces.map((p) => pipes.get(p.pipe)!.wavespeed)),
  };
}
