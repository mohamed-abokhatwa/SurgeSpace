// What if: one input changed step by step, everything else kept, and the pressures that follow. Pure functions; each
// value runs as a normal surge case (ui/WhatIf.tsx runs them side by side).
import { allEvents, type Network } from '../engine/types';
import type { Quantity } from './units';
import { catalogueWaveSpeed } from './guess';

export interface Param {
  id: string; label: string; group: string;
  q: Quantity | null; unit?: string;
  /** Present value and a sensible range to try (SI). */
  value: number; lo: number; hi: number;
  apply: (net: Network, v: number) => Network;
}
const node = (n: Network, id: string, f: (x: Network['nodes'][number]) => Network['nodes'][number]): Network => ({ ...n, nodes: n.nodes.map((x) => (x.id === id ? f(x) : x)) });

export function params(net: Network): Param[] {
  const out: Param[] = [], evs = allEvents(net), pumps = net.pumps.filter((p) => p.on || evs.some((e) => e.targets.includes(p.id)));
  const vessels = net.nodes.filter((n) => n.vessel);
  for (const n of vessels) {
    const v = n.vessel!, share = v.gasVolume / Math.max(v.volume, 1e-9);
    out.push({ id: `vv:${n.id}`, label: `Volume of the air vessel at ${n.id}`, group: 'Protection', q: 'volume', value: v.volume, lo: v.volume * 0.3, hi: v.volume * 2, apply: (m, x) => node(m, n.id, (y) => ({ ...y, vessel: { ...y.vessel!, volume: x, gasVolume: x * share, diameter: undefined } })) });
    if (v.gasInput !== 'precharge') out.push({ id: `vg:${n.id}`, label: `Gas share in the vessel at ${n.id}`, group: 'Protection', q: null, unit: '%', value: share * 100, lo: 20, hi: 80, apply: (m, x) => node(m, n.id, (y) => ({ ...y, vessel: { ...y.vessel!, gasVolume: (y.vessel!.volume * x) / 100 } })) });
    out.push({ id: `vc:${n.id}`, label: `Connection of the vessel at ${n.id}`, group: 'Protection', q: 'diameter', value: v.connDiameter, lo: v.connDiameter * 0.4, hi: v.connDiameter * 1.6, apply: (m, x) => node(m, n.id, (y) => ({ ...y, vessel: { ...y.vessel!, connDiameter: x } })) });
  }
  const at = pumps[0]?.to;
  if (at && !net.nodes.find((n) => n.id === at)?.vessel && net.nodes.find((n) => n.id === at)?.kind === 'junction') {
    const D = net.pipes.find((p) => p.from === at || p.to === at)?.diameter ?? 0.3, L = net.pipes.reduce((s, p) => s + p.length, 0), V = Math.max(1, 0.05 * L * (Math.PI / 4) * D * D);
    out.push({ id: `nv:${at}`, label: `Volume of a new air vessel at ${at}`, group: 'Protection', q: 'volume', value: 0, lo: 0, hi: +(V * 1.6).toPrecision(2), apply: (m, x) => (x <= 0 ? m : node(m, at, (y) => ({ ...y, vessel: { volume: x, gasVolume: x * 0.4, n: 1.2, connDiameter: Math.max(0.05, +(D * 0.5).toFixed(2)), kIn: 2.5, kOut: 0.5 } }))) });
  }
  for (const n of net.nodes.filter((x) => x.airValve).slice(0, 8)) out.push({ id: `av:${n.id}`, label: `Inflow size of the air valve at ${n.id}`, group: 'Protection', q: 'diameter', value: n.airValve!.inDiameter, lo: 0.025, hi: Math.max(0.2, n.airValve!.inDiameter * 2), apply: (m, x) => node(m, n.id, (y) => ({ ...y, airValve: { ...y.airValve!, inDiameter: x } })) });
  if (pumps.length) out.push({ id: 'inertia', label: 'Inertia of each pump set', group: 'Pumps', q: 'inertia', value: pumps[0].inertia, lo: pumps[0].inertia * 0.5, hi: pumps[0].inertia * 5, apply: (m, x) => ({ ...m, pumps: m.pumps.map((p) => (pumps.some((q) => q.id === p.id) ? { ...p, inertia: (p.inertia * x) / pumps[0].inertia } : p)) }) });
  const timed = evs.find((e) => (e.kind === 'valveClose' || e.kind === 'valveOpen' || (e.kind === 'pumpTrip' && e.pumpMode && e.pumpMode !== 'trip')) && !e.curve);
  if (timed) { const d = timed.duration ?? 10; out.push({ id: 'stroke', label: timed.kind === 'pumpTrip' ? 'Ramp time of the pumps' : `Stroke time of ${timed.targets.join(', ')}`, group: 'Operation', q: 'time', value: d, lo: Math.max(1, d * 0.25), hi: d * 6, apply: (m, x) => { const f = (e: typeof m.event) => (e.kind === timed.kind && e.targets.join() === timed.targets.join() ? { ...e, duration: x } : e); return { ...m, event: f(m.event), extraEvents: m.extraEvents?.map(f), settings: { ...m.settings, duration: Math.max(m.settings.duration, x * 1.5 + 20) } }; } }); }
  if (net.pipes.length) {
    const main = [...net.pipes].sort((a, b) => b.length * b.diameter - a.length * a.diameter)[0];
    out.push({ id: 'diameter', label: `Internal diameter of the line (${main.id} and its like)`, group: 'Pipe', q: 'diameter', value: main.diameter, lo: main.diameter * 0.75, hi: main.diameter * 1.4, apply: (m, x) => ({ ...m, pipes: m.pipes.map((p) => { if (Math.abs(p.diameter - main.diameter) > 1e-6) return p; const q = { ...p, diameter: x }; return { ...q, wavespeed: p.material ? catalogueWaveSpeed(m, q) ?? p.wavespeed : p.wavespeed }; }) }) });
    out.push({ id: 'wave', label: 'Wave speed of every pipe', group: 'Pipe', q: null, unit: '% of present', value: 100, lo: 60, hi: 120, apply: (m, x) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, wavespeed: (p.wavespeed * x) / 100 })) }) });
    out.push({ id: 'rough', label: 'Roughness of every pipe', group: 'Pipe', q: null, unit: '% of present', value: 100, lo: 50, hi: 400, apply: (m, x) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, roughness: m.settings.friction === 'DW' ? (p.roughness * x) / 100 : p.roughness / (x / 100) ** 0.2 })) }) });
  }
  for (const n of net.nodes.filter((x) => x.kind === 'reservoir').slice(0, 4)) { const h = n.head ?? n.elev; out.push({ id: `lv:${n.id}`, label: `Water level in ${n.label || n.id}`, group: 'Levels', q: 'head', value: h, lo: Math.max(n.elev, h - 5), hi: h + 5, apply: (m, x) => node(m, n.id, (y) => ({ ...y, head: x })) }); }
  return out;
}

/** Evenly spaced values, rounded to three figures, with the present value among them. */
export function steps(lo: number, hi: number, n: number, present?: number): number[] {
  const r = (x: number) => (x === 0 ? 0 : +x.toPrecision(3)), s = new Set(Array.from({ length: n }, (_, i) => r(lo + ((hi - lo) * i) / Math.max(1, n - 1))));
  if (present !== undefined && present >= lo && present <= hi) s.add(+present.toPrecision(6));
  return [...s].sort((a, b) => a - b);
}

/** Where every check passes, in words: "from 34", "up to 12", "between 20 and 60"; null when nowhere or everywhere. */
export function passRange(v: number[], pass: boolean[]): { from?: number; to?: number; all?: boolean; more?: boolean } | null {
  if (!pass.some(Boolean)) return null;
  if (pass.every(Boolean)) return { all: true };
  // the longest stretch without a failure in it (the later one of equals); what passes elsewhere is said, not joined to it
  let a = 0, b = -1;
  for (let i = 0; i < pass.length; i++) if (pass[i]) { let j = i; while (j + 1 < pass.length && pass[j + 1]) j++; if (j - i >= b - a) { a = i; b = j; } i = j; }
  const more = pass.some((x, i) => x && (i < a || i > b)) ? { more: true } : {};
  return { ...(a > 0 ? { from: v[a] } : {}), ...(b < v.length - 1 ? { to: v[b] } : {}), ...more };
}
