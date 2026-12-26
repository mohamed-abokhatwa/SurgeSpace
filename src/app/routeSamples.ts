// The saved heads along a route, ready to be read at any place and frame: used by the distance-time map, the 3D view
// and the page made for clients.
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import { findPath, findRoute } from '../ui/util';

export interface RouteSamples { ch: number[]; z: number[]; src: { arr: Float32Array; ns: number; k: number }[]; L: number; marks: { ch: number; label: string }[]; pieces: { pipe: string; c0: number; L: number; reversed: boolean }[] }

export function routeSamples(net: Network, result: TransientResult, a: string | string[], b = ''): RouteSamples | null {
  const path = Array.isArray(a) ? findRoute(net, a) : findPath(net, a, b); if (Array.isArray(a)) a = a[0];
  if (!path) return null;
  const o: RouteSamples = { ch: [], z: [], src: [], L: 0, marks: [{ ch: 0, label: a }], pieces: [] };
  let c = 0;
  for (const h of path) {
    if (h.kind !== 'pipe') continue;
    const pipe = net.pipes.find((p) => p.id === h.id)!, ss = result.frameSamples[h.id], hs = result.frameHeads[h.id], env = result.envelopes.find((e) => e.id === h.id);
    if (ss && hs && env) {
      const ns = ss.length, ks = [...Array(ns).keys()];
      if (h.reversed) ks.reverse();
      for (const k of ks) {
        o.ch.push(c + (h.reversed ? pipe.length - ss[k] : ss[k]));
        o.z.push(env.z[Math.min(env.z.length - 1, Math.round((ss[k] / pipe.length) * (env.z.length - 1)))]);
        o.src.push({ arr: hs, ns, k });
      }
      o.pieces.push({ pipe: h.id, c0: c, L: pipe.length, reversed: h.reversed });
    }
    c += pipe.length;
    o.marks.push({ ch: c, label: h.to });
  }
  o.L = c;
  return o.ch.length > 1 ? o : null;
}
/** Pressure head at sample i of the route in frame f. */
export const at = (r: RouteSamples, i: number, f: number) => { const s = r.src[i]; return s.arr[f * s.ns + s.k] - r.z[i]; };
