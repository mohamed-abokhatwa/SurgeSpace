// Sizing a dipping-tube tank by surge runs. Two things decide the result, and they are searched together:
//  · the volume: water for the line until the flow has turned (or the line has drained);
//  · the length of the tube: a short one leaves too little air to soften the first drop, a long one stretches that air
//    further below atmospheric pressure before outside air can enter.
import { classHead } from '../engine/results';
import { drainsAfterStop } from '../engine/drain';
import { pipesOnSide } from '../engine/analysis';
import { solveSteady } from '../engine/steady';
import { runSettled } from '../engine/transient';
import type { Network, SurgeVessel } from '../engine/types';
import { vesselGeometry } from '../engine/devices';

const round = (x: number, k: number) => +(Math.round(x / k) * k).toFixed(4);
export const DIP_SIZES = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 65, 80, 100];
/** Tube length as a share of the tank height, tried from one end to the other. */
const SHARES = [0.15, 0.25, 0.35, 0.5, 0.65];

/** What the site allows; anything left out is chosen by the program. */
export interface DipLimits { maxHeight?: number; maxDiameter?: number; /** Fixed tank diameter, m. */ diameter?: number; /** Fixed tube length, m. */ tubeLength?: number; /** Bottom level, m. */ bottom?: number }

/** A vertical dipping-tube tank of volume V at a pump discharge: about three diameters high unless the site limits it,
 *  standing above the highest pipe near the pumps so that its water can reach the line. Null when it does not fit. */
export function dippingTank(net: Network, node: string, V: number, flow: number, share = 0.35, lim: DipLimits = {}): SurgeVessel | null {
  const n = net.nodes.find((x) => x.id === node)!;
  const near = net.pipes.filter((p) => p.length <= 60 && (p.from === node || p.to === node)).map((p) => net.nodes.find((x) => x.id === (p.from === node ? p.to : p.from))!).filter((x) => x.kind === 'junction').map((x) => x.elev);
  let D = lim.diameter ?? Math.max(0.5, round(Math.cbrt((4 * V) / (3 * Math.PI)), 0.05));
  const high = () => (4 * V) / (Math.PI * D * D);
  if (lim.diameter === undefined) {
    if (lim.maxHeight && high() > lim.maxHeight) D = Math.ceil(Math.sqrt((4 * V) / (Math.PI * lim.maxHeight)) * 20 - 1e-9) / 20;
    if (lim.maxDiameter && D > lim.maxDiameter) D = lim.maxDiameter;
  }
  const H = high();
  if ((lim.maxHeight && H > lim.maxHeight + 1e-6) || (lim.maxDiameter && D > lim.maxDiameter + 1e-6)) return null;
  const length = lim.tubeLength ?? Math.max(0.2, round(share * H, 0.05));
  if (length > 0.9 * H) return null;
  const conn = Math.max(0.08, Math.min(1, Math.ceil(Math.sqrt((4 * flow) / (Math.PI * 4)) * 40) / 40)), tube = Math.max(0.05, round(conn * 0.5, 0.025));
  return { volume: V, gasVolume: round(V * 0.03, 0.001), n: 1.2, connDiameter: conn, kIn: 2.5, kOut: 1, shape: 'vertical', diameter: D, bottomElev: lim.bottom ?? round(Math.max(n.elev, ...near) + 1.5, 0.01), dipTube: { length, diameter: tube, airIn: tube, airOut: Math.max(0.025, round(tube * 0.5, 0.005)) } };
}
/** The same tank at another volume: same tube share, connection and air valve. */
export function resizeDip(net: Network, node: string, v: SurgeVessel, V: number): SurgeVessel {
  const share = v.dipTube!.length / vesselGeometry(v).height, d = dippingTank(net, node, V, 0, share)!;
  return { ...d, connDiameter: v.connDiameter, bottomElev: v.bottomElev, dipTube: { ...v.dipTube!, length: d.dipTube!.length } };
}

export interface DipTrial { V: number; share: number; length: number; min: number; at: string; max: number; ok: boolean; /** What fails, in words. */ why?: string }
/** The smallest volume that passes, with the tube length that serves it best. `test` returns null when the tank does not fit. */
export function searchDip(test: (V: number, share: number) => DipTrial | null, o: { fixedTube?: boolean; /** Networks: stop when three sizes, the last many times the first, all leave vapour pressure somewhere. */ giveUp?: boolean; say?: (m: string) => void } = {}): { best: DipTrial | null; closest: DipTrial | null; tried: DipTrial[]; largest: number } {
  const memo = new Map<string, DipTrial | null>(), tried: DipTrial[] = [];
  const run = (V: number, k: number) => { const key = `${V}|${k}`; if (!memo.has(key)) { const r = test(V, SHARES[k]); memo.set(key, r); if (r) { tried.push(r); o.say?.(`${V} m³, tube ${r.length.toFixed(2)} m: lowest pressure ${r.min.toFixed(1)} m${r.ok ? ', passes' : ''}`); } } return memo.get(key)!; };
  let k0 = 2;
  /** The best tube for this volume: climb from the best one found so far; `full` goes on after the first that passes. */
  const climb = (V: number, full: boolean): DipTrial | null => {
    let k = k0, cur = run(V, k); if (!cur) return null;
    if (o.fixedTube || (cur.ok && !full)) return cur;
    for (const dir of [1, -1]) {
      let moved = false;
      while (k + dir >= 0 && k + dir < SHARES.length) { const t = run(V, k + dir); if (!t || t.min <= cur.min + 0.05) break; cur = t; k += dir; moved = true; if (cur.ok && !full) { k0 = k; return cur; } }
      if (moved) break;
    }
    k0 = k; return cur;
  };
  let lo = -1, hi = -1, closest: DipTrial | null = null, largest = 0;
  // a coarse look first, then narrow between the last that fails and the first that passes
  for (const i of [2, 6, 9, 13, 16, 19]) {
    const r = climb(DIP_SIZES[i], false);
    if (!r) break;
    largest = DIP_SIZES[i]; if (!closest || r.min > closest.min) closest = r;
    if (r.ok) { hi = i; break; }
    // twice the volume that hardly helps: something out of the tank's reach governs
    if (lo >= 0 && i >= 13 && closest !== r) break;
    if (o.giveUp && i >= 9 && closest!.min < -9.5) return { best: null, closest, tried, largest };
    lo = i;
  }
  if (hi < 0) { // the largest that still fits
    for (let i = lo + 1; i < DIP_SIZES.length; i++) { const r = lo + 1 < DIP_SIZES.length && i <= lo + 3 ? climb(DIP_SIZES[i], false) : null; if (!r) break; largest = DIP_SIZES[i]; if (!closest || r.min > closest.min) closest = r; if (r.ok) { hi = i; break; } }
    if (hi < 0) return { best: null, closest, tried, largest };
  }
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (climb(DIP_SIZES[mid], false)?.ok) hi = mid; else lo = mid; }
  return { best: climb(DIP_SIZES[hi], true), closest, tried, largest };
}

export interface DipSizing { ok: boolean; node: string; vessel?: SurgeVessel; min: number; at: string; limit: number; tried: DipTrial[]; message: string }
/** The dipping-tube tank a node needs for the operation set in the model, within what the site allows. */
export function sizeDipTank(net0: Network, node: string, lim: DipLimits = {}, say?: (m: string) => void): DipSizing {
  const net: Network = { ...net0, settings: { ...net0.settings, maxAdjust: Math.max(net0.settings.maxAdjust, 0.02) } }, n = net.nodes.find((x) => x.id === node);
  if (!n || n.kind === 'reservoir') throw new Error('Choose a junction for the tank, usually the discharge of the pumps.');
  if (net.event.kind === 'none' && !net.extraEvents?.length) throw new Error('Set the operation first (usually a power failure): the tank is sized for it.');
  const limit = net.settings.minPressure, drains = drainsAfterStop(net).length > 0, steady = solveSteady(net), flow = Math.max(...net.pumps.filter((p) => p.to === node).map((p) => Math.abs(steady.flows.get(p.id) ?? 0)), ...net.pipes.filter((p) => p.from === node || p.to === node).map((p) => Math.abs(steady.flows.get(p.id) ?? 0)), 1e-3);
  const side = pipesOnSide(net, node); // a tank answers for its own side of the pumps
  const bare = tryTanks({ ...net, nodes: net.nodes.map((x) => (x.id === node ? { ...x, vessel: undefined } : x)) }, 0, 0, 0, limit, true, side);
  if (bare.ok) return { ok: true, node, min: bare.min, at: bare.at, limit, tried: [], message: `No tank is needed for this operation: without one the lowest pressure is ${bare.min.toFixed(1)} m (limit ${limit} m).` };
  const make = (V: number, share: number) => { const d = dippingTank(net, node, V, flow, share, lim), old = n.vessel; if (d && old?.dipTube && old.connLength) d.connLength = old.connLength; return d; };
  const s = searchDip((V, share) => { const v = make(V, share); return v ? tryTanks({ ...net, nodes: net.nodes.map((x) => (x.id === node ? { ...x, vessel: v } : x)) }, V, share, v.dipTube!.length, limit + 0.5, drains, side) : null; }, { fixedTube: lim.tubeLength !== undefined, say });
  // a tank that passes between sizes that fail is luck, not a design: a seventh less water and the next size up must pass too
  let b = s.best, luck = ''; const run = (V: number, share: number) => { const v = make(V, share); return v ? tryTanks({ ...net, nodes: net.nodes.map((x) => (x.id === node ? { ...x, vessel: v } : x)) }, V, share, v.dipTube!.length, limit, drains, side) : null; };
  for (let k = 0; b && k < 6; k++) {
    say?.(`Checking the sizes around ${b.V} m³…`);
    const next = DIP_SIZES.find((x) => x > b!.V), less = run(b.V * 0.85, b.share), more = next ? run(next, b.share) : null; for (const x of [less, more]) if (x) s.tried.push(x);
    if ((!less || less.ok) && (!more || more.ok)) break;
    const up: DipTrial | null = more?.ok ? more : next ? run(DIP_SIZES.find((x) => x > next) ?? next * 1.25, b.share) : null; if (!up?.ok) { s.closest = b; const bad = [less, more].filter((x) => x && !x.ok).map((x) => `${+x!.V.toFixed(1)} m³ falls to ${x!.min.toFixed(1)} m`); luck = `${b.V} m³ would reach ${b.min.toFixed(1)} m, but ${bad.join(' and ')}: a size that passes alone passes by luck`; b = null; } else b = up;
  }
  if (b) return { ok: true, node, vessel: make(b.V, b.share)!, min: b.min, at: b.at, limit, tried: s.tried, message: `${b.V} m³ with a tube of ${b.length.toFixed(2)} m keeps the line at ${b.min.toFixed(1)} m or more (limit ${limit} m).` };
  const c = s.closest, bound = s.largest < DIP_SIZES[DIP_SIZES.length - 1] && (lim.maxDiameter || lim.maxHeight || lim.diameter);
  return { ok: false, node, vessel: c ? make(c.V, c.share)! : undefined, min: c?.min ?? NaN, at: c?.at ?? '', limit, tried: s.tried, message: !c ? 'No tank fits within these dimensions: allow a larger diameter or height.' : `No tank passes on its own (limit ${limit} m). ${luck || `With the best one tried (${c.V} m³) ${c.why ?? 'a slightly different size fails'}`}. ${bound ? `Within these dimensions no tank larger than about ${s.largest} m³ fits: allow a larger one, or use several side by side.` : 'A larger tank hardly helps there: protect that place itself (an air valve or a second tank), or compare the options in Protect.'}` };
}

/** One surge run with the tanks in place; `only`: the pipes the tank answers for. */
export function tryTanks(m: Network, V: number, share: number, length: number, need: number, drains: boolean, only?: Set<string>): DipTrial {
  const r = runSettled(m, { envelopeOnly: true }, { maxRuntimeMs: 12000 });
  let min = Infinity, at = '', max = 0, ratio = 0, cav = 0, cavAt = '';
  for (const e of r.envelopes) { if (only && !only.has(e.id)) continue; const p = m.pipes.find((x) => x.id === e.id), cls = Math.min(classHead(m, p), m.settings.maxPressure ?? Infinity); for (let i = 0; i < e.s.length; i++) { const lo = e.hMin[i] - e.z[i], hi = e.hMax[i] - e.z[i]; if (lo < min) { min = lo; at = `${e.id}, ${Math.round(e.s[i])} m`; } max = Math.max(max, hi); ratio = Math.max(ratio, hi / cls); if (e.cavMax[i] > cav) { cav = e.cavMax[i]; cavAt = `${e.id}, ${Math.round(e.s[i])} m`; } } }
  const empty = !drains && Object.values(r.vessels).some((v) => v.emptied);
  const why = min < need ? `the lowest pressure is ${min.toFixed(1)} m at ${at}` : cav >= 1e-4 ? `the water still separates (${(cav * 1000).toFixed(1)} L of vapour at ${cavAt})` : empty ? 'the tank runs empty and air enters the line' : ratio > 1 ? `the highest pressure is ${max.toFixed(0)} m, over the pipe class` : undefined;
  return { V, share, length, min, at, max, ok: !why, why };
}
