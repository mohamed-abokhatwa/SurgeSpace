// Why a check fails, in the engineer's words, from the figures of the run itself (no AI): what started the surge, how
// long the wave needs, how much pressure there was to lose or to spare, and what usually cures it.
import { allEvents, area, type Network } from '../engine/types';
import type { Check } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import { waveTravel } from './autopilot/scenarios';

export type FixKind = 'compare' | 'data' | 'pump' | 'node' | 'pipe' | 'closure';
export interface Diagnosis {
  /** What started it (the same for every check of a run), and what it did here. */
  cause?: string;
  why?: string;
  /** Where and when to look. */
  show?: { pipe?: string; node?: string; s?: number; t?: number; view: 'min' | 'max' };
  fix?: { kind: FixKind; label: string; ref?: string };
}
type F = { head: (x: number) => string; flow: (x: number) => string; len: (x: number) => string };
const plain: F = { head: (x) => `${x.toFixed(1)} m`, flow: (x) => `${(x * 1000).toFixed(0)} L/s`, len: (x) => `${x.toFixed(0)} m` };
const s1 = (t: number) => (t < 10 ? `${t.toFixed(1)} s` : `${t.toFixed(0)} s`);

/** The cause of the surge in a sentence or two, for the summary beside the results. */
export const causeText = (net: Network, r: TransientResult, f: F = plain) => cause(net, r, f)?.text ?? '';

/** What started the surge: the flow that stops, its velocity in the main pipe, how fast, and the wave's return time. */
function cause(net: Network, r: TransientResult, f: F) {
  const ev = allEvents(net)[0]; if (!ev) return null;
  const T = 2 * waveTravel(net);
  const pumps = net.pumps.filter((p) => ev.targets.includes(p.id)), valves = net.valves.filter((v) => ev.targets.includes(v.id));
  const names = ev.targets.join(' and ');
  if (ev.kind === 'pumpTrip' && pumps.length) {
    const q = pumps.reduce((s, p) => s + Math.abs(r.steady.flows[p.id] ?? 0), 0), out = net.pipes.find((x) => pumps.some((p) => x.from === p.to || x.to === p.to));
    const v = out ? q / area(out.diameter) : 0, dH = out ? (out.wavespeed * v) / 9.80665 : 0;
    // run-down: when the pump flow falls below a tenth of its steady value
    let tStop = 0;
    const fl = r.pumps?.[pumps[0].id]?.flow, q0 = Math.abs(r.steady.flows[pumps[0].id] ?? 0);
    if (fl) for (let i = 0; i < fl.length; i++) if (r.times[i] > ev.start && Math.abs(fl[i]) < 0.1 * q0) { tStop = r.times[i] - ev.start; break; }
    // what already feeds the line when the pumps stop
    const feeders = net.nodes.filter((n) => n.vessel || n.tank).map((n) => `the ${n.vessel ? 'air vessel' : 'tank'} at ${n.id}`), held = feeders.join(' and ');
    const what = ev.pumpMode === 'start' ? `${names} start${pumps.length > 1 ? '' : 's'}` : ev.pumpMode === 'ramp' ? `${names} ${pumps.length > 1 ? 'are' : 'is'} ramped down` : ev.pumpMode === 'speed' ? `${names} follow${pumps.length > 1 ? '' : 's'} a speed law` : ev.pumpMode === 'torque' ? `${names} follow${pumps.length > 1 ? '' : 's'} a torque law` : `${names} lose${pumps.length > 1 ? '' : 's'} power`;
    return { ev, what, q, v, dH, T, tStop, text: ev.pumpMode === 'start' || ev.pumpMode === 'speed' || ev.pumpMode === 'torque' ? `${what}.` : `${what} and the ${f.flow(q)} (${v.toFixed(1)} m/s) stop${tStop ? ` within about ${s1(tStop)}` : ''}. The wave needs ${s1(T)} to reach the far end and return, so ${tStop && tStop > T ? 'the stop is gradual for this line' : held ? `on its own the drop would reach a·v/g = ${f.head(dH)}; ${held} feed${feeders.length > 1 ? '' : 's'} the line and limit${feeders.length > 1 ? '' : 's'} it` : `nothing slows the drop: up to a·v/g = ${f.head(dH)}`}.` };
  }
  if ((ev.kind === 'valveClose' || ev.kind === 'valveOpen') && valves.length) {
    const v0 = valves[0], q = Math.abs(r.steady.flows[v0.id] ?? 0), p = net.pipes.find((x) => x.to === v0.from || x.from === v0.from), v = p ? q / area(p.diameter) : 0, dH = p ? (p.wavespeed * v) / 9.80665 : 0, d = ev.duration ?? 0;
    const verb = ev.kind === 'valveClose' ? 'closes' : 'opens';
    return { ev, what: `${names} ${verb}`, q, v, dH, T, tStop: d, text: `${names} ${verb} in ${s1(d)}${ev.kind === 'valveClose' ? ` and cuts ${f.flow(q)} (${v.toFixed(1)} m/s)` : ''}. The wave needs ${s1(T)} to return from the far end; ${d < T ? `the valve is faster than that, so the full surge a·v/g = ${f.head(dH)} builds up` : 'most of the flow is cut in the last part of the stroke, which is what counts'}.` };
  }
  return { ev, what: `${names} operate`, q: 0, v: 0, dH: 0, T, tStop: 0, text: '' };
}

const idx = (e: { s: ArrayLike<number> }, s: number) => { let k = 0; for (let i = 1; i < e.s.length; i++) if (Math.abs(e.s[i] - s) < Math.abs(e.s[k] - s)) k = i; return k; };

export function diagnose(net: Network, r: TransientResult, c: Check, f: F = plain): Diagnosis {
  const e = c.where?.pipe ? r.envelopes.find((x) => x.id === c.where!.pipe) : undefined;
  const t = c.title;
  const why = cause(net, r, f);
  if (e && c.where?.s !== undefined && /Minimum pressure below|Column separation/.test(t)) {
    const i = idx(e, c.where.s), p0 = e.hSteady[i] - e.z[i], drop = e.hSteady[i] - e.hMin[i], cav = /Column/.test(t);
    const high = e.z[i] >= Math.max(...net.nodes.map((n) => n.elev)) - 2;
    return {
      cause: why?.text,
      why: `At this point${high ? ' (the highest of the line)' : ''} there ${p0 < 0 ? 'was already suction' : `was only ${f.head(p0)} of pressure`} before the event; the wave takes ${f.head(drop)} away${cav ? ', the water column parts and a vapour pocket forms. When the columns meet again they strike like a closing valve' : ''}.`,
      show: { pipe: e.id, s: e.s[i], t: e.tMin[i], view: 'min' },
      fix: { kind: 'compare', label: 'Compare protection' },
    };
  }
  if (e && c.where?.s !== undefined && /Maximum pressure (exceeds|is close)/.test(t)) {
    const i = idx(e, c.where.s), rise = e.hMax[i] - e.hSteady[i], tm = e.tMax[i];
    // did a cavity collapse just before the peak?
    const collapse = r.envelopes.some((x) => x.cavMax.some((v) => v > 1e-5)) && why && tm > why.ev.start + 0.5 * why.T;
    const closing = why?.ev.kind === 'valveClose';
    if (rise < 1) return { why: 'The steady pressure alone is this high: the surge adds almost nothing. Check the pump head, the water levels and the pressure class.', show: { pipe: e.id, s: e.s[i], t: tm, view: 'max' }, fix: { kind: 'pipe', label: 'Open the pipe', ref: e.id } };
    return {
      cause: why?.text,
      why: collapse ? `The peak comes at ${s1(tm)}, after vapour pockets formed and collapsed: the water columns strike each other and add ${f.head(rise)} to the steady pressure. Preventing the low pressure removes this peak too.` : `The peak comes at ${s1(tm)} and adds ${f.head(rise)} to the steady pressure.`,
      show: { pipe: e.id, s: e.s[i], t: tm, view: 'max' },
      fix: closing ? { kind: 'closure', label: 'Try slower closures' } : { kind: 'compare', label: 'Compare protection' },
    };
  }
  if (/runs beyond its head curve/.test(t)) { const id = t.split(' ')[1]; return { why: 'The line offers less resistance than the pump was given for: usually a water level, a pipe size or the pump curve is not the real one.', show: { node: c.where?.node, view: 'min' }, fix: { kind: 'pump', label: 'Enter the pump data', ref: id } }; }
  if (/^(Air vessel|One-way tank|Standpipe) .* (empties|overflows)/.test(t)) { const id = c.where?.node; return { why: /empties/.test(t) ? 'It gives water to the line while the pressure is low; it ran out before the flow turned back.' : 'The returning column lifts the water above the rim.', show: { node: id, view: 'min' }, fix: { kind: 'node', label: 'Open it', ref: id } }; }
  if (/^Check valve slam|^Air-valve slam/.test(t)) return { show: { node: c.where?.node, view: 'max', t: r.slams.filter((x) => t.includes(x.id)).sort((a, b) => b.joukowsky - a.joukowsky)[0]?.t }, fix: c.where?.node ? { kind: 'node', label: 'Open it', ref: c.where.node } : undefined };
  if (/overspeeds|speed rise is high/.test(t)) return { why: 'The generator load is gone at once; the runner keeps the power of the water until the gates close.', fix: { kind: 'closure', label: 'Change the operation' } };
  if (c.where?.pipe || c.where?.node) return { show: { ...c.where, view: /[Mm]inimum/.test(t) ? 'min' : 'max', ...(e && c.where.s !== undefined ? { t: (/[Mm]inimum/.test(t) ? e.tMin : e.tMax)[idx(e, c.where.s)] } : {}) } };
  return {};
}
