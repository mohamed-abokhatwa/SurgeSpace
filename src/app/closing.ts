// The shortest safe closing time of the valve at a tank inlet, with the pumps still running: the operating limit every
// commissioning team asks for. The characteristic of the valve is seldom known at this stage and changes the answer
// (nearly all the flow is cut in the last fifth of the stroke), so two usual ones are tried and the slower time counts.
import { runTransient } from '../engine/transient';
import type { Network, ValveLaw } from '../engine/types';
import { DEFAULT_CLASS } from '../engine/results';
import { deliveryEnds, scenarioNet, waveTravel, type Scenario } from './autopilot/scenarios';

export interface ClosingResult {
  tank: string;
  diameter: number; // m
  law: ValveLaw;
  /** Shortest closing time that keeps every pressure inside the limits, s; null when no time does. */
  time: number | null;
  /** At that time. */
  maxP: number; maxAt: string; minP: number;
  /** Every time tried and the highest pressure it gives, m: how much a slower valve helps. */
  tried: [number, number][];
  why?: string;
}
/** Two usual characteristics: a butterfly valve and a gate valve. */
export const CLOSING_LAWS: ValveLaw[] = ['butterfly', 'gate'];

/** The tanks a pumped main ends at, each reached by a pipe with room for a valve. */
export function closingEnds(net: Network): { tank: string; shut: string[] }[] {
  const many = deliveryEnds(net); if (many.length) return many.length <= 4 ? many : [];
  if (!net.pumps.length || net.pipes.length - net.nodes.length + 1 > 0) return [];
  const suction = new Set(net.pumps.map((p) => p.from)), q = [...suction];
  while (q.length) { const n = q.pop()!; for (const p of net.pipes) { const o = p.from === n ? p.to : p.to === n ? p.from : null; if (o && !suction.has(o)) { suction.add(o); q.push(o); } } }
  const t = net.nodes.filter((n) => n.kind === 'reservoir' && !suction.has(n.id) && net.pipes.filter((p) => p.from === n.id || p.to === n.id).length === 1);
  return t.length === 1 ? [{ tank: t[0].id, shut: [] }] : [];
}

/** The model of one tank being served, with a valve in front of its last pipe. */
export function withInletValve(net: Network, tank: string, law: ValveLaw): { net: Network; valve: string; behind: string } | null {
  const last = net.pipes.find((p) => p.from === tank || p.to === tank); if (!last) return null;
  const up = last.from === tank ? last.to : last.from, n0 = net.nodes.find((n) => n.id === up); if (!n0 || n0.kind === 'reservoir') return null;
  const id = `${up} valve`, valve = `V-${tank}`.replace(/\s+/g, '-');
  return { valve, behind: last.id, net: { ...net, cases: undefined, activeCase: undefined, nodes: [...net.nodes, { ...n0, id, airValve: undefined, vessel: undefined, demand: undefined } as Network['nodes'][number]],
    pipes: net.pipes.map((p) => (p === last ? { ...p, from: p.from === up ? id : p.from, to: p.to === up ? id : p.to } : p)),
    valves: [...net.valves, { id: valve, from: up, to: id, diameter: last.diameter, k0: law === 'gate' ? 0.2 : 0.3, opening: 1, law }],
    // the pumps go on running
    pumps: net.pumps, event: { kind: 'none', targets: [], start: 1 }, extraEvents: undefined } };
}

const nice = (t: number) => (t < 60 ? Math.ceil(t / 5) * 5 : t < 300 ? Math.ceil(t / 10) * 10 : Math.ceil(t / 20) * 20);

export function shortestClosing(net0: Network, tank: string, shut: string[], law: ValveLaw, say?: (m: string) => void): ClosingResult | null {
  const v = withInletValve(net0, tank, law); if (!v) return null;
  const T2 = 2 * waveTravel(net0), dn = v.net.valves[v.net.valves.length - 1].diameter;
  const net: Network = { ...v.net, settings: { ...v.net.settings, maxAdjust: Math.max(v.net.settings.maxAdjust, 0.05), rigidTravel: Math.max(v.net.settings.rigidTravel ?? 0, 0.06) } };
  const seen = new Map<number, { pass: boolean; maxP: number; maxAt: string; minP: number; high: boolean }>();
  const run = (t: number) => {
    const have = seen.get(t); if (have) return have;
    say?.(`Closing the inlet of ${tank} in ${t} s (${law} valve)…`);
    const sc: Scenario = { id: 'closing', name: 'closing', why: '', events: [{ kind: 'valveClose', targets: [v.valve], start: 1, duration: t, finalOpening: 0 }], shut, duration: Math.round(t + Math.max(30, 3 * T2)) }; // the wave out and back three times after the valve has shut
    const m = scenarioNet(net, sc), r = runTransient(m, { envelopeOnly: true });
    // the short pipe behind the valve is open to the tank: its suction as the valve shuts says nothing about the main
    let maxP = -Infinity, maxAt = '', minP = Infinity, ratio = 0;
    for (const e of r.envelopes) { if (e.id === v.behind) continue; const cls = Math.min(m.pipes.find((p) => p.id === e.id)?.pressureClass ?? DEFAULT_CLASS, m.settings.maxPressure ?? Infinity); for (let i = 0; i < e.s.length; i++) { const hi = e.hMax[i] - e.z[i]; if (hi > maxP) { maxP = hi; maxAt = `${e.id} at ${e.s[i].toFixed(0)} m`; } ratio = Math.max(ratio, hi / cls); minP = Math.min(minP, e.hMin[i] - e.z[i]); } }
    // the search runs on a coarser grid, good to about 0.3 %
    const o = { pass: ratio <= 0.997 && minP >= net.settings.minPressure - 1e-6, maxP, maxAt, minP, high: ratio > 0.997 }; seen.set(t, o); return o;
  };
  const tried = () => [...seen].map(([t, o]): [number, number] => [t, +o.maxP.toFixed(2)]).sort((a, b) => a[0] - b[0]);
  // from three round trips up until it passes, then between the last two
  let lo = 0, hi = nice(Math.max(20, 3 * T2));
  while (!run(hi).pass) { lo = hi; if (hi >= 3600) { const r = run(hi); return { tank, diameter: dn, law, time: null, maxP: r.maxP, maxAt: r.maxAt, minP: r.minP, tried: tried(), why: r.high ? 'the pumps running against the shut valve already exceed the pipe class: stop them first' : 'the low pressure does not come from the valve' }; } hi = Math.min(3600, nice(hi * 1.7)); }
  while (lo === 0 && hi > 20) { const t = nice(hi / 1.8); if (t >= hi) break; if (run(t).pass) hi = t; else lo = t; }
  if (lo > 0) for (let i = 0; i < 4; i++) { const t = nice((lo + hi) / 2); if (t >= hi || t <= lo || hi - lo <= 0.12 * hi) break; if (run(t).pass) hi = t; else lo = t; }
  const r = run(hi); run(nice(hi * 2)); // and what twice the time would bring
  return { tank, diameter: dn, law, time: hi, maxP: r.maxP, maxAt: r.maxAt, minP: r.minP, tried: tried() };
}

/** One line per tank: the slower of the two characteristics counts. */
export function closingRows(all: ClosingResult[]): { tank: string; diameter: number; time: number | null; by: { law: ValveLaw; time: number | null; maxP: number }[]; longer?: { time: number; maxP: number }; maxP: number; why?: string }[] {
  return [...new Set(all.map((r) => r.tank))].map((tank) => {
    const by = all.filter((r) => r.tank === tank), worst = by.reduce((a, b) => (a.time === null ? a : b.time === null || b.time > a.time ? b : a)), after = worst.time === null ? undefined : worst.tried.find(([t]) => t >= 1.8 * worst.time!);
    return { tank, diameter: worst.diameter, time: worst.time, by: by.map((r) => ({ law: r.law, time: r.time, maxP: r.maxP })), maxP: worst.maxP, ...(after ? { longer: { time: after[0], maxP: after[1] } } : {}), why: worst.why };
  });
}
