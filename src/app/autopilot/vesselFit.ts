// Air vessels for networks and long branched systems: how large at the pumps, how large on the suction side, and whether
// smaller vessels inside the network, near the places where the pressure falls, do the same with less. Every vessel is
// judged on its own side of the pumps, and at the end each one is made as small as every case allows.
import { runSettled } from '../../engine/transient';
import type { Network, SurgeVessel } from '../../engine/types';
import { DEFAULT_CLASS } from '../../engine/results';
import { pumpStations, scenarioNet, type Scenario } from './scenarios';

/** Volumes that are made and ordered, m³. */
export const VESSEL_SIZES = [1, 2, 3, 4, 5, 7, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 80, 100, 130, 160, 200, 300, 500];
export interface FitVessel { node: string; V: number; side: 'delivery' | 'suction'; /** Share of gas in the vessel in service. */ gas: number }
interface Side { min: number; at: { pipe: string; s: number }; ratio: number; /** Pipe length below the limit times how far below, m²: a smooth guide where the lowest point alone is not. */ short: number }
interface Look { delivery: Side; suction: Side; emptied: string[] }

const near = (v: number) => VESSEL_SIZES.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
const conn = (V: number) => Math.max(0.08, Math.min(1, Math.round(0.06 * Math.sqrt(V) * 20) / 20 || 0.08));

export function fitter(net0: Network, scenarios: Scenario[], gov: Scenario, say: (m: string) => void) {
  // the grid of the search: checked to stay within 0.05 m of the fine one, at a third of the time
  const net: Network = { ...net0, settings: { ...net0.settings, maxAdjust: Math.max(net0.settings.maxAdjust, 0.1), rigidTravel: Math.max(net0.settings.rigidTravel ?? 0, 0.1) } };
  const stations = pumpStations(net).filter((s) => s.running.length), heads = stations.map((s) => s.key.split('>')), limit = net.settings.minPressure;
  const suction = new Set(net.pumps.map((p) => p.from)), q = [...suction];
  while (q.length) { const n = q.pop()!; if (net.nodes.find((x) => x.id === n)?.kind === 'reservoir') continue; for (const l of [...net.pipes, ...net.valves]) { const o = l.from === n ? l.to : l.to === n ? l.from : null; if (o && !suction.has(o)) { suction.add(o); q.push(o); } } }
  const connFor = (v: FitVessel) => { const d = Math.max(...net.pipes.filter((p) => p.from === v.node || p.to === v.node).map((p) => p.diameter), 0.1); return Math.min(conn(v.V), d); };
  const put = (m: Network, vs: FitVessel[]): Network => ({ ...m, nodes: m.nodes.map((x) => { const v = vs.find((y) => y.node === x.id); return v ? { ...x, vessel: { n: 1.2, kIn: 2.5, kOut: 0.5, volume: v.V, gasVolume: +(v.V * v.gas).toFixed(2), gasInput: 'volume' as const, connDiameter: connFor(v) } as SurgeVessel } : x; }) });
  const seen = new Map<string, Look>(); let runs = 0;
  const look = (vs: FitVessel[], sc: Scenario = gov): Look => {
    const key = `${sc.id}#${vs.map((v) => `${v.node}:${v.V}:${v.gas}`).sort().join('|')}`, have = seen.get(key); if (have) return have;
    const m = scenarioNet(put(net, vs), sc), r = runSettled(m, { envelopeOnly: true }, { maxRuntimeMs: 25000, maxDuration: Math.max(300, sc.duration) }); runs++; // five minutes hold the low swing; the design is then run to its end with every case
    const side = (): Side => ({ min: Infinity, at: { pipe: '', s: 0 }, ratio: 0, short: 0 }), out: Look = { delivery: side(), suction: side(), emptied: Object.entries(r.vessels).filter(([, v]) => v.emptied).map(([k]) => k) };
    const pipes = new Map(m.pipes.map((p) => [p.id, p]));
    for (const e of r.envelopes) { const p = pipes.get(e.id); if (!p) continue; const o = out[suction.has(p.from) ? 'suction' : 'delivery'], cls = Math.min(p.pressureClass ?? DEFAULT_CLASS, m.settings.maxPressure ?? Infinity); for (let i = 0; i < e.s.length; i++) { const lo = e.hMin[i] - e.z[i]; if (lo < o.min) { o.min = lo; o.at = { pipe: p.id, s: e.s[i] }; } o.ratio = Math.max(o.ratio, (e.hMax[i] - e.z[i]) / cls); if (i) o.short += (e.s[i] - e.s[i - 1]) * Math.max(0, limit + 0.25 - lo); } }
    seen.set(key, out); return out;
  };
  const okSide = (r: Look, s: FitVessel['side'], vs: FitVessel[]) => r[s].min >= limit + 0.25 && r[s].ratio <= 1 && !r.emptied.some((n) => vs.find((v) => v.node === n)?.side === s);
  /** The smallest size of vessel k that satisfies its side in the governing case, or null; `upTo` limits the search. */
  const smallest = (vs: FitVessel[], which: number, upTo = 500): FitVessel[] | null => {
    const sizes = VESSEL_SIZES.filter((x) => x <= upTo), at = (i: number) => vs.map((v, j) => (j === which ? { ...v, V: sizes[i] } : v)), pass = (i: number) => { const t = at(i), side = vs[which].side, r = look(t), ok = okSide(r, side, t); say(`${vs[which].node}: ${sizes[i]} m³, lowest pressure ${r[side].min.toFixed(1)} m${ok ? ', passes' : ''}`); return ok; };
    // from the middle outwards: far up only when needed
    let lo = -1, hi = Math.min(sizes.length - 1, Math.max(0, sizes.indexOf(near(Math.min(20, upTo))))); while (!pass(hi)) { lo = hi; if (hi === sizes.length - 1) return null; hi = Math.min(sizes.length - 1, hi + 4); }
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pass(m)) hi = m; else lo = m; }
    // sizes do not improve evenly: a small cavity or valve slamming at a high point can spoil one size between two that pass.
    // The next two smaller ones are looked at too, and count when a tenth more volume passes as well (else it is luck)
    for (let k = 0, j = hi - 2; k < 2 && j >= 0; k++, j--) if (pass(j)) { const more = vs.map((v, i) => (i === which ? { ...v, V: +(sizes[j] * 1.1).toFixed(2) } : v)); if (okSide(look(more), vs[which].side, more)) hi = j; else break; }
    return at(hi);
  };
  /** Vessels for the suction side of the stations that have none. */
  const sucks = (vs: FitVessel[]): FitVessel[] => heads.map(([suc]) => suc).filter((suc) => net.nodes.find((n) => n.id === suc)?.kind === 'junction' && !vs.some((v) => v.node === suc)).map((node) => ({ node, V: 10, side: 'suction' as const, gas: 1 / 3 }));
  /** Make each vessel as small as every case allows, the dearest first; or larger where another case still fails. */
  const settle = (vs0: FitVessel[]): FitVessel[] | null => {
    let vs = vs0; const cases = [gov, ...scenarios.filter((s) => s.id !== gov.id)], bad = (t: FitVessel[]) => { for (const sc of cases) { const r = look(t, sc); for (const s of ['delivery', 'suction'] as const) if (!okSide(r, s, t)) return { sc, side: s, r }; } return null; };
    for (let k = 0; ; k++) {
      const b = bad(vs); if (!b) break;
      const mine = vs.map((v, i) => ({ v, i })).filter((x) => x.v.side === b.side).sort((x, y) => x.v.V - y.v.V)[0];
      if (!mine && b.side === 'suction' && k < 6) { // the delivery side is held; the suction main now needs its own vessel
        const add = sucks(vs); if (!add.length) return null; say(`"${b.sc.name}" falls to ${b.r.suction.min.toFixed(1)} m on the suction main: a vessel of 5 m³ at ${add.map((v) => v.node).join(' and ')}.`); vs = [...vs, ...add.map((v) => ({ ...v, V: 5 }))]; continue;
      }
      if (!mine || k >= 6 || mine.v.V >= 500) return null;
      const up = VESSEL_SIZES[VESSEL_SIZES.indexOf(mine.v.V) + 1]; say(`"${b.sc.name}" still falls to ${b.r[b.side].min.toFixed(1)} m on the ${b.side} side: ${mine.v.node} to ${up} m³.`); vs = vs.map((v, i) => (i === mine.i ? { ...v, V: up } : v));
    }
    for (const i of vs.map((v, k) => ({ k, V: v.V })).sort((a, b) => b.V - a.V).map((x) => x.k)) for (;;) {
      const j = VESSEL_SIZES.indexOf(vs[i].V); if (j < 1) break; const t = vs.map((v, k) => (k === i ? { ...v, V: VESSEL_SIZES[j - 1] } : v)); if (bad(t)) break; vs = t; say(`${vs[i].node}: ${vs[i].V} m³ is still enough.`);
    }
    return vs;
  };
  /** Places that can take a vessel: junctions on the mains, on low ground (there the pressure left in the network keeps the
   *  vessel working; on a high point it empties and draws from its neighbours), spread over the network. */
  const sites = (from: string, count: number): string[] => {
    const size = new Map<string, number>(); for (const p of net.pipes) for (const n of [p.from, p.to]) size.set(n, Math.max(size.get(n) ?? 0, p.diameter));
    const all = net.nodes.filter((n) => n.kind === 'junction' && !suction.has(n.id) && !n.airValve && n.id !== from), big = [...all].map((n) => size.get(n.id) ?? 0).sort((a, b) => b - a), least = Math.min(0.35 * (big[0] ?? 0), big[Math.min(big.length - 1, 60)] ?? 0);
    const mains = all.filter((n) => (size.get(n.id) ?? 0) >= least - 1e-9), z = mains.map((n) => n.elev).sort((a, b) => a - b), low = mains.filter((n) => n.elev <= z[Math.floor(0.6 * (z.length - 1))]);
    const o = net.nodes.find((n) => n.id === from)!, out: typeof low = [], gap = new Map(low.map((n) => [n.id, Math.hypot(n.x - o.x, n.y - o.y)]));
    while (out.length < Math.min(count, low.length)) { const n = low.filter((x) => !out.includes(x)).sort((a, b) => gap.get(b.id)! - gap.get(a.id)!)[0]; if (!n) break; out.push(n); for (const x of low) gap.set(x.id, Math.min(gap.get(x.id)!, Math.hypot(x.x - n.x, x.y - n.y))); }
    return out.map((n) => n.id);
  };
  /** The design run to its end: outlets left open drain a vessel in the long run, and what then stands above the source falls under
   *  suction whatever the volume. */
  const lasts = (vs: FitVessel[]): boolean => {
    const m = scenarioNet(put(net, vs), gov), r = runSettled(m, { envelopeOnly: true }, { maxRuntimeMs: 45000 }), pipes = new Map(m.pipes.map((p) => [p.id, p])); let min = Infinity, at = '';
    for (const e of r.envelopes) { const p = pipes.get(e.id); if (!p || suction.has(p.from)) continue; for (let i = 0; i < e.s.length; i++) if (e.hMin[i] - e.z[i] < min) { min = e.hMin[i] - e.z[i]; at = e.s[i] < p.length / 2 ? p.from : p.to; } }
    if (min >= limit) return true;
    const n = net.nodes.find((x) => x.id === at), src = Math.max(...net.nodes.filter((x) => x.kind === 'reservoir').map((x) => x.head ?? x.elev));
    say(n && n.elev > src ? `The vessel holds the first minutes, then the open outlets drain it: ${at} (${n.elev.toFixed(1)} m) stands above the source (${src.toFixed(1)} m) and falls to ${min.toFixed(1)} m. It needs an air valve there; no volume cures that.` : `The vessel holds the first minutes, but later ${at} falls to ${min.toFixed(1)} m.`);
    return false;
  };
  /** At the pumps only: one vessel on the delivery and, when the suction main needs it, one there. */
  const atPumps = (): FitVessel[] | null => {
    // both sides of the pumps act on each other (a starved suction main also starves the network), so they are sized together
    let vs: FitVessel[] = heads.map(([, dis]) => ({ node: dis, V: 20, side: 'delivery' as const, gas: 1 / 3 }));
    const first = look(vs);
    if (!okSide(first, 'suction', vs)) vs.push(...sucks(vs));
    for (let k = 0; k < vs.length; k++) { const a = smallest(vs, k); if (!a) return null; vs = a; }
    const done = settle(vs); return done && lasts(done) ? done : null;
  };
  /** A smaller vessel at the pumps and others in the network, near what is still too low; then the same volume in one vessel
   *  more, up to four on the delivery side, as long as that pays. `cost` compares the designs. */
  const spread = (single: FitVessel[] | null, cost: (vs: FitVessel[]) => number): FitVessel[][] => {
    const main = single?.find((v) => v.side === 'delivery'), rest = single?.filter((v) => v !== main) ?? [], V1 = main?.V ?? 60, node = main?.node ?? heads[0]?.[1]; if (!node) return [];
    let vs: FitVessel[] = [{ node, V: near(V1 * 0.4), side: 'delivery', gas: 1 / 3 }, ...rest]; const open = sites(node, 9), V = near(Math.max(2, V1 * 0.2)); let order = open;
    const compare = (at: string[], vs: FitVessel[], V: number) => at.filter((n) => !vs.some((v) => v.node === n)).map((n) => { const t = [...vs, { node: n, V, side: 'delivery' as const, gas: 1 / 3 }], r = look(t).delivery; say(`A vessel of ${V} m³ at ${n}: lowest pressure ${r.min.toFixed(1)} m, ${r.short.toFixed(0)} m² still short.`); return { n, t, r }; }).sort((a, b) => a.r.short - b.r.short || b.r.min - a.r.min);
    for (let k = 0; k < 3 && !okSide(look(vs), 'delivery', vs); k++) {
      const now = look(vs).delivery.short, tests = compare(open, vs, V);
      if (!tests.length || tests[0].r.short >= 0.98 * now) return []; // nothing inside the network helps
      if (!k) order = tests.map((t) => t.n);
      vs = tests[0].t;
      // nearly there: let the new vessel grow before another site is opened
      if (!okSide(look(vs), 'delivery', vs)) { const g = vs.map((v, i) => (i === vs.length - 1 ? { ...v, V: near(V * 2) } : v)); if (okSide(look(g), 'delivery', g)) vs = g; }
    }
    if (!okSide(look(vs), 'delivery', vs)) return [];
    const out: FitVessel[][] = [], s = settle(vs); if (!s || (main && cost(s) >= 1.6 * cost(single!)) || !lasts(s)) return out;
    out.push(s);
    for (let cur = s; ;) {
      const del = cur.filter((v) => v.side === 'delivery'), n = del.length, sum = del.reduce((q, v) => q + v.V, 0); if (n < 2 || n > 3 || sum < 4 * n) break;
      const less = cur.map((v) => (v.side === 'delivery' ? { ...v, V: near((v.V * n) / (n + 1)) } : v)), t = compare(order.slice(0, 4), less, near(sum / (n + 1)))[0]; if (!t) break;
      const next = settle(t.t); if (!next || cost(next) > 1.1 * cost(cur) || !lasts(next)) break;
      say(`${n + 1} vessels in the network: ${next.map((v) => `${v.V} m³ at ${v.node}`).join(', ')}.`); out.push(next); cur = next;
    }
    return out;
  };
  /** Junctions of the delivery side that fall below the limit with a vessel of `V` m³ at the pumps (the suction side with its own), lowest first. */
  const lows = (V: number): { id: string; elev: number; min: number }[] => {
    let vs: FitVessel[] = heads.map(([, dis]) => ({ node: dis, V, side: 'delivery' as const, gas: 1 / 3 })); if (!okSide(look(vs), 'suction', vs)) vs = [...vs, ...sucks(vs)];
    const m = scenarioNet(put(net, vs), gov), r = runSettled(m, { envelopeOnly: true }, { maxRuntimeMs: 25000, maxDuration: Math.max(300, gov.duration) }); runs++;
    const at = new Map<string, number>(); for (const e of r.envelopes) { const p = m.pipes.find((x) => x.id === e.id); if (!p || suction.has(p.from)) continue; const n = e.s.length - 1; for (const [id, k] of [[p.from, 0], [p.to, n]] as [string, number][]) at.set(id, Math.min(at.get(id) ?? Infinity, e.hMin[k] - e.z[k])); }
    return net.nodes.filter((n) => n.kind === 'junction' && !n.tank && (at.get(n.id) ?? Infinity) < limit).map((n) => ({ id: n.id, elev: n.elev, min: at.get(n.id)! })).sort((a, b) => a.min - b.min);
  };
  /** The delivery side with a vessel of `V` m³ at the pumps. */
  const probe = (V: number): { min: number; short: number } => { let vs: FitVessel[] = heads.map(([, dis]) => ({ node: dis, V, side: 'delivery' as const, gas: 1 / 3 })); if (!okSide(look(vs), 'suction', vs)) vs = [...vs, ...sucks(vs)]; return look(vs).delivery; };
  /** Water the one-way tanks give in the governing case, m³. */
  const used = (vs: FitVessel[]): Map<string, number> => {
    const m = scenarioNet(put(net, vs), gov), r = runSettled(m, { envelopeOnly: true }, { maxRuntimeMs: 45000 }), out = new Map<string, number>();
    for (const [id, t] of Object.entries(r.tanks)) { const n = net.nodes.find((x) => x.id === id)?.tank; if (n?.oneWay) out.set(id, (Math.PI / 4) * n.diameter ** 2 * Math.max(0, (n.initialLevel ?? n.topElev) - t.minLevel)); }
    return out;
  };
  return { put, atPumps, spread, lows, probe, used, runs: () => runs };
}
