// The three friction formulas and the roughness each of them wants: names, what is plausible, and the change from one to another.
import type { PIPE_MATERIALS } from './catalogues';
import { darcyF, hwF, manningF } from '../engine/hydraulics';
import { G, area, type Friction, type Network, type Pipe } from '../engine/types';

export const FRICTION: Record<Friction, { name: string; rough: string; short: string; typical: number; ok: (r: number) => boolean }> = {
  DW: { name: 'Darcy–Weisbach (ε in mm)', rough: 'Roughness ε (mm)', short: 'ε (mm)', typical: 0.1, ok: (r) => r >= 0 && r <= 10 },
  HW: { name: 'Hazen–Williams (C)', rough: 'Hazen–Williams C', short: 'H-W C', typical: 130, ok: (r) => r >= 40 && r <= 170 },
  MN: { name: 'Manning (n)', rough: 'Manning n', short: 'n', typical: 0.012, ok: (r) => r >= 0.005 && r <= 0.05 },
};
export const materialRough = (m: (typeof PIPE_MATERIALS)[number], f: Friction) => (f === 'DW' ? m.roughness : f === 'HW' ? m.hwC : m.n);

/** The roughness that gives the same loss in the other formula, at 1 m/s. */
export function sameLoss(p: Pick<Pipe, 'diameter' | 'roughness'>, from: Friction, to: Friction): number {
  if (from === to) return p.roughness;
  const D = p.diameter, q = area(D), f = from === 'DW' ? darcyF(q, D, p.roughness) : from === 'HW' ? hwF(q, D, p.roughness) : manningF(D, p.roughness);
  if (to === 'MN') return +Math.sqrt((f * Math.cbrt(D / 4)) / (8 * G)).toFixed(5);
  if (to === 'HW') return +(100 * (hwF(q, D, 100) / f) ** (1 / 1.852)).toFixed(1);
  let lo = 0, hi = 0.05 * D * 1000; if (darcyF(q, D, lo) >= f) return 0.001; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (darcyF(q, D, m) < f) lo = m; else hi = m; } return +((lo + hi) / 2).toPrecision(3);
}
/** Changes the formula. Roughness that suits the present formula is turned into the one of the same loss; a value that already suits the new
 *  one and not the present one (a C typed in under Darcy–Weisbach) stays as it is. */
export function changeFriction(net: Network, to: Friction): Network {
  const from = net.settings.friction; if (from === to) return net;
  return { ...net, settings: { ...net.settings, friction: to }, pipes: net.pipes.map((p) => (FRICTION[from].ok(p.roughness) && p.diameter > 0 ? { ...p, roughness: sameLoss(p, from, to) } : p)) };
}
/** Hazen–Williams C of a pipe, whatever formula the model uses. */
export const cOf = (net: Network, p: Pipe) => (net.settings.friction === 'HW' ? p.roughness : FRICTION[net.settings.friction].ok(p.roughness) && p.roughness > 0 && p.diameter > 0 ? Math.min(155, sameLoss(p, net.settings.friction, 'HW')) : 130);
