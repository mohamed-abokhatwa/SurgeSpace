// Reading results: design checks, turbine speeds and pipe forces (no engine runs, so the interface can load it
// without the solvers).
import { runNet } from './active';
import { runTooShort, type PipeEnvelope, type TransientResult } from './transient';
import { drainsAfterStop } from './drain';
import { airCheck } from './airMove';
import { G, HB, HV, RHO, allEvents, area, type Network } from './types';

export type CheckLevel = 'fail' | 'warn' | 'pass' | 'info';
export interface Check {
  level: CheckLevel;
  title: string;
  detail: string;
  where?: { pipe?: string; node?: string; s?: number };
}

/** The imported file held no pressure class and nobody has given it: what stands in the pipes is a place-holder. */
export const classUnknown = (n: Pick<Network, 'receipt'>) => !!n.receipt?.items.some((i) => /^Pressure classes are not in the file/.test(i.text) && (!i.ok || i.none));
/** The head a pipe is judged by, m: nothing may be concluded from a class nobody gave. */
export const classHead = (n: Pick<Network, 'receipt'>, p: { pressureClass?: number } | undefined) => (classUnknown(n) ? Infinity : p?.pressureClass ?? DEFAULT_CLASS);
export const DEFAULT_CLASS = 100; // m, when a pipe has no pressure class

/** A vapour cavity worth reporting: 0.1 L, or 0.1 % of the local reach volume in small (laboratory) pipes — above the
 *  free gas the model carries, which only expands a little at low pressure. */
export function cavityThreshold(pipe: { diameter: number } | undefined, e: PipeEnvelope): number {
  const dx = e.s.length > 1 ? e.s[1] - e.s[0] : 1;
  return Math.max(1e-8, Math.min(1e-4, pipe ? 1e-3 * area(pipe.diameter) * dx : 1e-4));
}

/** Whether a gauge pressure is at the vapour pressure of the liquid: the lowest a liquid can reach before it boils. */
export const atVapour = (p: number) => p < HV - HB + 0.15;

/** Could a longer or finer run still turn a pass into a fail? Three times the largest change any halving brought is
 *  allowed for what further refinement may bring: sharp pulses do not converge smoothly. Null = no: the verdict stands. */
export function verdictOpen(net: Network, r: TransientResult): string | null {
  const w = r.settle?.watch, a = r.accuracy;
  if (w?.pending.length) return 'the run had to stop before everything had settled';
  if (!a || a.level === 'quick') return a ? 'a quick run is for first ideas only' : null;
  if (a.level !== 'auto' || a.ok) return null;
  if (!a.change) return 'the time step has not been checked';
  let low = Infinity, room = Infinity;
  for (const e of r.envelopes) { const cls = Math.min(classHead(net, net.pipes.find((p) => p.id === e.id)), net.settings.maxPressure ?? Infinity); for (let i = 0; i < e.s.length; i++) { low = Math.min(low, e.hMin[i] - e.z[i]); room = Math.min(room, cls - (e.hMax[i] - e.z[i])); } }
  let dl = 0, dh = 0; for (let k = 1; k < a.rows.length; k++) { dl = Math.max(dl, Math.abs(a.rows[k].low - a.rows[k - 1].low)); dh = Math.max(dh, Math.abs(a.rows[k].high - a.rows[k - 1].high)); }
  return low - 3 * dl < net.settings.minPressure || room - 3 * dh < 0 ? 'a finer time step may still bring a pressure outside the limits' : null;
}

/** Can the numbers above be relied on: was the run long enough, and fine enough? */
function runChecks(net: Network, r: TransientResult, low: number): Check[] {
  const out: Check[] = [], w = r.settle?.watch, a = r.accuracy;
  if (w) {
    const why = w.seen.length ? ` It waited for: ${w.seen.slice(-4).join('; ')}.` : '';
    if (w.pending.length) out.push({ level: 'warn', title: 'The run may be too short', detail: `After ${Math.round(w.at)} s: ${w.pending.join('; ')}. A later pressure could be higher or lower than shown. Allow a longer run in Run Setup.` });
    else if (w.beyond.length) out.push({ level: 'warn', title: 'Something still happens after the run', detail: `${w.beyond.join('; ')}. The longest run allowed is ${net.settings.maxDuration ?? 3600} s.` });
    else out.push({ level: 'pass', title: 'The run is long enough', detail: `${Math.round(w.at)} s were simulated${r.times.length && r.times[r.times.length - 1] < w.at - 6 ? `, the first ${Math.round(r.times[r.times.length - 1])} s again with the finer time step` : ''}. The highest and lowest pressures last changed at ${Math.round(w.calm)} s and nothing that is still to come can change them.${why}` });
  } else if (runTooShort(r).length) out.push({ level: 'warn', title: 'The run may be too short', detail: `${runTooShort(r).join('; ')}. Let the program choose the length in Run Setup.` });
  const sp = r.stopped;
  if (sp?.passes && sp.shut) {
    const say = (x: { high: number; low: number }) => `highest ${x.high.toFixed(1)} m, lowest ${x.low.toFixed(1)} m`;
    out.push({ level: 'info', title: 'Water can be drawn through the stopped pumps', detail: `The suction stood above the delivery after the stop. The run was made both ways. Check valves open again: ${say(sp.passes)}. They stay shut: ${say(sp.shut)}. Every point shows the worse of the two; the graphs show the ${sp.shown === 'shut' ? 'second' : 'first'}. If you know how the station behaves, choose it in Run Setup.` });
  } else if (sp?.fed) out.push({ level: 'info', title: 'The line is fed by gravity through the stopped pumps', detail: `After the stop water goes on through them because the suction stands above the delivery (${sp.passed.toFixed(1)} m³ in this run). If a valve at the station shuts this off, choose "Lets nothing through" in Run Setup.` });
  else if ((sp?.passed ?? 0) > 1e-3) out.push({ level: 'info', title: 'Water was drawn through the stopped pumps', detail: `${(sp!.passed * 1000).toFixed(0)} L passed after their check valves had shut once. If they stay shut, the pressures can be worse: Run Setup can run both ways.` });
  if (a?.change) {
    const d = Math.max(a.change.high, a.change.low), last = a.rows[a.rows.length - 1], thin = low - net.settings.minPressure;
    const close = low >= net.settings.minPressure && thin < a.change.low ? ` The lowest pressure is only ${thin.toFixed(1)} m above the limit, less than this uncertainty: allow a margin.` : '';
    const worst = a.worstOf ? ` Every point shows the worst of the ${a.worstOf} finest runs${low < HV - HB + 0.15 ? ', because the peaks that follow boiling jump from one step to the next' : ''}.` : '';
    out.push(a.ok && !close ? { level: 'pass', title: 'The time step is fine enough', detail: `Halving the time step to ${last.dt.toPrecision(2)} s changes the highest pressure by ${a.change.high.toFixed(1)} m and the lowest by ${a.change.low.toFixed(1)} m.${worst}` }
      : { level: 'warn', title: a.ok ? 'Little margin for the accuracy of the calculation' : 'The answer still depends on the time step', detail: `Halving the time step to ${last.dt.toPrecision(2)} s changed the highest pressure by ${a.change.high.toFixed(1)} m and the lowest by ${a.change.low.toFixed(1)} m${a.ok ? '' : `, more than the ${a.target} m accepted (${d.toFixed(1)} m)`}. ${a.note ? `${a.note[0].toUpperCase()}${a.note.slice(1)}. ` : ''}The true extremes can lie further out.${worst}${close}` });
  } else if (a) out.push({ level: 'info', title: 'Accuracy not checked', detail: `${a.note ? `${a.note[0].toUpperCase()}${a.note.slice(1)}` : 'One run only'}. Run Setup → Accuracy.` });
  return out;
}

export function designChecks(whole: Network, r: TransientResult, envs: PipeEnvelope[] = r.envelopes): Check[] {
  const net = runNet(whole);
  const out: Check[] = [];
  const minLim = net.settings.minPressure;
  if (net.leftOut?.length) out.push({ level: 'fail', title: `Part of the network has no source (${net.leftOut.length} nodes)`, detail: `No pipe, pump or valve joins ${net.leftOut.slice(0, 4).join(', ')}${net.leftOut.length > 4 ? '…' : ''} to a source, so ${net.leftOut.length > 1 ? 'they were' : 'it was'} left out of the calculation. Connect them, or take them out of use in this scenario.` });
  // a class the import put in because the file held none proves nothing
  const held = classUnknown(net) ? ' The file held no class: this is the one the import put in. Enter the real class.' : '';
  // maximum pressure vs pipe class
  let worstMax = { ratio: 0, pipe: '', s: 0, p: 0, cls: 0 };
  let worstMin = { p: Infinity, pipe: '', s: 0 };
  let cav = { v: 0, pipe: '', s: 0, sig: false };
  for (const e of envs) {
    const pipe = net.pipes.find((p) => p.id === e.id)!;
    const th = cavityThreshold(pipe, e);
    // a project-wide maximum (Run Setup → Design limits) tightens the pipe class where it is lower
    const cls = Math.min(pipe.pressureClass ?? DEFAULT_CLASS, net.settings.maxPressure ?? Infinity);
    for (let i = 0; i < e.s.length; i++) {
      const pMax = e.hMax[i] - e.z[i];
      const pMin = e.hMin[i] - e.z[i];
      if (pMax / cls > worstMax.ratio) worstMax = { ratio: pMax / cls, pipe: e.id, s: e.s[i], p: pMax, cls };
      if (pMin < worstMin.p) worstMin = { p: pMin, pipe: e.id, s: e.s[i] };
      if (e.cavMax[i] > cav.v) cav = { v: e.cavMax[i], pipe: e.id, s: e.s[i], sig: cav.sig || e.cavMax[i] > th };
      else if (e.cavMax[i] > th) cav.sig = true;
    }
  }
  const fmt = (x: number) => x.toFixed(1);
  out.push(
    worstMax.ratio > 1
      ? { level: held ? 'warn' : 'fail', title: 'Maximum pressure exceeds the pipe class', detail: `${fmt(worstMax.p)} m in ${worstMax.pipe} at ${fmt(worstMax.s)} m, class ${fmt(worstMax.cls)} m (${Math.round(worstMax.ratio * 100)} %).${held}`, where: { pipe: worstMax.pipe, s: worstMax.s } }
      : worstMax.ratio > 0.9
        ? { level: 'warn', title: 'Maximum pressure is close to the pipe class', detail: `${fmt(worstMax.p)} m in ${worstMax.pipe} (${Math.round(worstMax.ratio * 100)} % of class).${held}`, where: { pipe: worstMax.pipe, s: worstMax.s } }
        : { level: 'pass', title: 'Maximum pressure within pipe class', detail: `Highest ${fmt(worstMax.p)} m in ${worstMax.pipe} (${Math.round(worstMax.ratio * 100)} % of class).${held}`, where: { pipe: worstMax.pipe, s: worstMax.s } },
  );
  out.push(
    worstMin.p < minLim
      ? { level: 'fail', title: 'Minimum pressure below the limit', detail: `${fmt(worstMin.p)} m in ${worstMin.pipe} at ${fmt(worstMin.s)} m (limit ${fmt(minLim)} m).${atVapour(worstMin.p) ? ` This is the vapour pressure (${fmt(HV - HB)} m gauge, almost a full vacuum): the water starts to boil, so the pressure cannot fall any lower.${cav.sig ? '' : ` Only tiny bubbles formed (largest ${(cav.v * 1e6).toFixed(cav.v < 1e-5 ? 1 : 0)} mL), too small for a damaging collapse, but a slightly faster stop would open a real cavity.`} Protect the pumps or the high points (air vessel, air valves, more pump inertia).` : ''}`, where: { pipe: worstMin.pipe, s: worstMin.s } }
      : { level: 'pass', title: 'Minimum pressure above the limit', detail: `Lowest ${fmt(worstMin.p)} m in ${worstMin.pipe} (limit ${fmt(minLim)} m).`, where: { pipe: worstMin.pipe, s: worstMin.s } },
  );
  if (cav.sig)
    out.push({ level: 'fail', title: 'Column separation (vapour cavity)', detail: `Largest cavity ${cav.v >= 1e-3 ? `${(cav.v * 1000).toFixed(0)} L` : `${(cav.v * 1e6).toFixed(1)} mL`} in ${cav.pipe} at ${fmt(cav.s)} m. The collapse can cause pressure peaks above the normal surge; their height depends on the grid, the friction model and the free gas assumed, so run Uncertainty for the range (it re-runs at half the time step, with quasi-steady friction and with less free gas).`, where: { pipe: cav.pipe, s: cav.s } });
  for (const a of r.acted ?? []) out.push({ level: 'info', title: a.kind === 'paused' ? `Valve ${a.targets.join(', ')} paused by its pilot` : `${a.targets.join(', ')}: operation started by the pressure`, detail: a.kind === 'paused' ? `${fmt((1 - (a.stroke ?? 0)) * 100)} % shut after ${fmt(a.time)} s, when the pressure at ${a.node} reached ${fmt(a.pressure)} m.` : `At ${fmt(a.time)} s, when the pressure at ${a.node} was ${fmt(a.pressure)} m.`, where: { node: a.node } });
  out.push(...runChecks(net, r, worstMin.p));
  // a steady state that cannot exist: the water column would be below full vacuum before anything happens
  let dry = { p: Infinity, pipe: '', s: 0 };
  for (const e of envs) for (let i = 0; i < e.s.length; i++) { const p = e.hSteady[i] - e.z[i]; if (p < dry.p) dry = { p, pipe: e.id, s: e.s[i] }; }
  if (dry.p < HV - HB) out.push({ level: 'fail', title: 'The line cannot be full before the event', detail: `The level lines put ${dry.pipe} at ${fmt(dry.s)} m at ${fmt(dry.p)} m before the event, below full vacuum (${fmt(HV - HB)} m): the water column breaks there and the line stands partly empty. The pressures of this run do not apply; look at the filling instead (Operate, Fill and drain).`, where: { pipe: dry.pipe, s: dry.s } });
  // a duty beyond the last point of the head curve is extrapolated: the flow, and so the surge, may be wrong
  for (const p of net.pumps) {
    const q = Math.abs(r.steady.flows[p.id] ?? 0) / (r.steady.running?.[p.id] ?? p.group?.units ?? 1), qEnd = Math.max(0, ...(p.curve ?? []).map((c) => c[0]));
    if (!p.vsd && (p.curve?.length ?? 0) > 1 && q > qEnd * 1.03)
      out.push({ level: 'warn', title: `Pump ${p.id} runs beyond its head curve`, detail: `It delivers ${(q * 1000).toFixed(0)} L/s before the event, but its curve ends at ${(qEnd * 1000).toFixed(0)} L/s, so the flow is a guess. Enter the real pump curve, or check the water levels and pipe sizes.`, where: { node: p.to } });
  }
  for (const [id, v] of Object.entries(r.vessels)) {
    const reserve = v.minWater > 1e-9 ? ` (dip tube keeps ${v.minWater.toFixed(2)} m³)` : '';
    const vented = !!net.nodes.find((n) => n.id === id)?.vessel?.dipTube;
    if (vented) {
      const drains = drainsAfterStop(net).length > 0, air = r.airValves[id]?.maxAir ?? 0;
      if (v.emptied && !drains) out.push({ level: 'fail', title: `Dipping-tube tank ${id} runs dry`, detail: `All its ${v.volume.toFixed(1)} m³ went into the line and ${(air * 1000).toFixed(0)} L of air followed. Make it larger.`, where: { node: id } });
      else if (v.emptied) out.push({ level: 'info', title: `Dipping-tube tank ${id} runs dry, then lets air in`, detail: `Its ${v.volume.toFixed(1)} m³ carry the line through the surge; the line then goes on emptying by gravity and air enters through the tube (up to ${(air * 1000).toFixed(0)} L in this run), which holds the pressure near zero. The line must be refilled slowly before the next start.`, where: { node: id } });
      else out.push({ level: 'pass', title: `Dipping-tube tank ${id}`, detail: `Air volume ${v.minGas.toFixed(2)}–${v.maxGas.toFixed(2)} m³ of ${v.volume.toFixed(1)} m³ (start ${v.initialGas.toFixed(2)} m³); it does not run dry.`, where: { node: id } });
      continue;
    }
    if (v.emptied) out.push({ level: 'fail', title: `Air vessel ${id} empties`, detail: `The usable water ran out${reserve}. Increase its volume or its initial water volume (less gas or a lower pre-charge).`, where: { node: id } });
    else {
      const minWater = v.volume - v.maxGas;
      const usable = minWater - v.minWater;
      out.push({ level: usable < 0.1 * v.volume ? 'warn' : 'pass', title: `Air vessel ${id}`, detail: `Gas volume ${v.minGas.toFixed(2)}–${v.maxGas.toFixed(2)} m³ of ${+v.volume.toFixed(2)} m³ (start ${v.initialGas.toFixed(2)} m³); lowest water volume ${minWater.toFixed(2)} m³${reserve}.`, where: { node: id } });
    }
  }
  for (const [id, tk] of Object.entries(r.tanks ?? {})) {
    const kind = tk.oneWay ? 'One-way tank' : 'Standpipe';
    if (tk.emptied) out.push({ level: 'fail', title: `${kind} ${id} empties`, detail: 'The tank ran dry, so air can enter the pipe. Make it larger or raise its water level.', where: { node: id } });
    else if (tk.spilled > 1e-6) out.push({ level: 'warn', title: `Standpipe ${id} overflows`, detail: `${tk.spilled.toFixed(2)} m³ spilled over the top (${tk.top} m). Raise the top or enlarge the tank.`, where: { node: id } });
    else out.push({ level: 'pass', title: `${kind} ${id}`, detail: `Water level ${tk.minLevel.toFixed(2)}–${tk.maxLevel.toFixed(2)} m (bottom ${tk.bottom} m, top ${tk.top} m).`, where: { node: id } });
  }
  for (const [id, v] of Object.entries(r.savs ?? {}))
    out.push({ level: 'info', title: `Anticipator valve ${id}`, detail: v.opened ? `Opened ${v.opened} time${v.opened > 1 ? 's' : ''}; largest discharge ${(v.maxFlow * 1000).toFixed(0)} L/s.` : 'Did not open (the pressure stayed above its low set point).', where: { node: id } });
  for (const [id, v] of Object.entries(r.reliefs ?? {}))
    out.push({ level: 'info', title: `Relief valve ${id}`, detail: v.maxFlow > 1e-6 ? `Opened; largest discharge ${(v.maxFlow * 1000).toFixed(0)} L/s, ${v.volume.toFixed(2)} m³ released.` : 'Did not open.', where: { node: id } });
  // air that the design flow would not leave at its valve, and air that filled more pipe than can be followed
  for (const a of airCheck(net, r)) {
    if (a.kept) out.push({ level: 'warn', title: `Air fills the pipe beside ${a.node}`, detail: `${a.volume.toFixed(1)} m³ of air pushed the water ${fmt(a.length)} m along the pipe, to ${a.kept}. Beyond that the water surface is not followed: the levels and flows after that are rough. A larger air valve does not help here; keep the line full or add water (a tank).`, where: { node: a.node } });
    if (a.fate !== 'stays' && a.left > 0.01) out.push({ level: 'warn', title: `Air left at ${a.node} will move`, detail: `${a.left < 1 ? `${(a.left * 1000).toFixed(0)} L` : `${a.left.toFixed(1)} m³`} of air is still there at the end of the run. ${a.fate === 'rises' ? 'The valve does not stand at the high point, and the air goes on up the pipe.' : `The design flow of ${a.velocity.toFixed(2)} m/s carries it off (it holds up to ${a.holding.toFixed(2)} m/s)${a.to ? `, to ${a.to}` : ''}.`} See Air in the pipes, and refill slowly before the next start.`, where: { node: a.node } });
  }
  for (const [id, a] of Object.entries(r.airValves))
    if (a.maxAir > 1e-4) out.push({ level: 'info', title: `Air valve ${id} admitted air`, detail: `Up to ${(a.maxAir * 1000).toFixed(0)} L of air${a.air[a.air.length - 1] > 1e-4 ? '; some air is still in the pipe at the end of the run' : ', expelled again as the column returned'}.`, where: { node: id } });
  // slams: the largest at each check valve or air valve
  const worstSlam = new Map<string, TransientResult['slams'][number]>();
  for (const sl of r.slams ?? []) {
    const k = `${sl.kind}:${sl.id}`;
    if (!worstSlam.has(k) || sl.joukowsky > worstSlam.get(k)!.joukowsky) worstSlam.set(k, sl);
  }
  for (const sl of worstSlam.values()) {
    const n = (r.slams ?? []).filter((x) => x.kind === sl.kind && x.id === sl.id).length;
    const times = n > 1 ? ` (${n} closures; the largest at ${sl.t.toFixed(2)} s)` : ` at ${sl.t.toFixed(2)} s`;
    const level: CheckLevel = sl.joukowsky >= 5 ? 'warn' : 'info';
    if (sl.kind === 'checkValve')
      out.push({ level, title: `Check valve slam: ${sl.id}`, detail: `It closed on reverse flow of ${sl.velocity.toFixed(2)} m/s${times}: slam surge a·v/g = ${fmt(sl.joukowsky)} m; peak pressure at ${sl.node.replace(/~.*/, '')} just after: ${fmt(sl.peakPressure)} m. A faster-closing (nozzle / spring-assisted) check valve reduces the reverse velocity.`, where: { node: sl.node.replace(/~.*/, '') } });
    else
      out.push({ level, title: `Air-valve slam: ${sl.id}`, detail: `The air pocket closed with the water arriving at ${sl.velocity.toFixed(2)} m/s${times}: slam surge a·v/g = ${fmt(sl.joukowsky)} m; peak pressure just after: ${fmt(sl.peakPressure)} m. A three-stage (anti-slam) valve or a smaller outflow orifice reduces it.`, where: { node: sl.node } });
  }
  for (const [id, c] of Object.entries(r.checkValves ?? {})) {
    if (c.mode === 'ideal') continue;
    const where = c.where === 'pump' ? `pump ${id}` : c.where === 'pipe' ? `pipe ${id}` : `valve ${id}`;
    out.push({ level: 'info', title: `Check valve on ${where}`, detail: c.closures ? `Closed ${c.closures} time${c.closures > 1 ? 's' : ''}; largest reverse velocity ${c.maxReverseVelocity.toFixed(2)} m/s, ${c.reverseVelocityAtClosure.toFixed(2)} m/s at closure.` : c.maxReverseVelocity > 1e-4 ? `Reverse flow up to ${c.maxReverseVelocity.toFixed(2)} m/s but it did not close.` : 'The flow never reversed.' });
  }
  for (const [id, o] of Object.entries(r.outlets ?? {})) {
    const node = net.nodes.find((x) => x.id === id);
    const what = node?.outlet?.trigger === 'pressure' ? 'Burst disc' : node?.outlet?.closes ? 'Outlet' : 'Blow-off', air = r.airValves[id]?.maxAir ?? 0, aired = air > 1e-4 ? ` Up to ${(air * 1000).toFixed(0)} L of air stood in the pipe behind it.` : '';
    if (node?.outlet?.closes) { out.push({ level: 'info', title: `${what} ${id}`, detail: `${node.outlet.time === undefined || o.openedAt < 0 ? 'Open all the time' : `Closes from ${o.openedAt.toFixed(2)} s`}; largest discharge ${(o.maxFlow * 1000).toFixed(0)} L/s, ${o.volume.toFixed(2)} m³ released.${aired}`, where: { node: id } }); continue; }
    out.push({ level: o.openedAt >= 0 && node?.outlet?.trigger === 'pressure' ? 'warn' : 'info', title: `${what} ${id}`, detail: o.openedAt >= 0 ? `${node?.outlet?.trigger === 'pressure' ? 'Burst' : 'Opened'} at ${o.openedAt.toFixed(2)} s; largest discharge ${(o.maxFlow * 1000).toFixed(0)} L/s, ${o.volume.toFixed(2)} m³ released.${aired}` : node?.outlet?.trigger === 'pressure' ? 'Did not burst.' : 'Did not open during the run.', where: { node: id } });
  }
  for (const v of net.valves) {
    if (!v.control || !r.valves[v.id]) continue;
    const op = r.valves[v.id].opening;
    let lo = Infinity, hi = -Infinity;
    for (const x of op) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    const name = { PRV: 'Pressure reducing valve', PSV: 'Pressure sustaining valve', FCV: 'Flow control valve' }[v.control.type];
    const set = v.control.type === 'FCV' ? `${(v.control.set * 1000).toFixed(1)} L/s` : `${fmt(v.control.set)} m`;
    out.push({ level: 'info', title: `${name} ${v.id}`, detail: `Set point ${set}; ${v.control.active ? 'active during the transient' : 'locked at its steady opening during the transient'}. Opening ${(lo * 100).toFixed(1)}–${(hi * 100).toFixed(1)} % of full area.` });
  }
  if (r.balance) {
    const b = r.balance, pct = (Math.abs(b.error) / Math.max(b.moved, 1e-9)) * 100;
    out.push(pct > 1 && Math.abs(b.error) > 0.01
      ? { level: 'warn', title: 'Water balance does not close', detail: `${(b.error * 1000).toFixed(0)} L unaccounted for (${pct.toFixed(1)} % of the water moved): check the devices and use the fine accuracy in Run Setup.` }
      : { level: 'pass', title: 'Water balance closes', detail: `Every litre is accounted for to within ${Math.max(Math.abs(b.error) * 1000, 0.1).toFixed(1)} L of ${b.moved.toFixed(1)} m³ moved (${pct < 0.01 ? 'under 0.01' : pct.toFixed(2)} %).` });
  }
  if (r.maxAdjust > net.settings.maxAdjust)
    out.push({ level: 'warn', title: 'Wave speeds adjusted beyond the target', detail: `Up to ${(r.maxAdjust * 100).toFixed(2)} %.` });
  else
    out.push({ level: 'pass', title: 'Exact geometry', detail: `Wave speeds adjusted by at most ${(r.maxAdjust * 100).toFixed(2)} %; pipe lengths unchanged.${r.rounded?.pipes ? ` The travel time of ${r.rounded.pipes} short pipe${r.rounded.pipes > 1 ? 's' : ''} was rounded by at most ${(r.rounded.worst * 1000).toFixed(0)} ms.` : ''}${r.rigidPipes.length ? ` ${r.rigidPipes.length} very short pipe(s) modelled as rigid columns.` : ''}` });
  for (const tr of turbineSpeeds(net, r)) {
    if (tr.mode !== 'rejection') { out.push({ level: 'info', title: `Turbine ${tr.id}`, detail: `Synchronised to the grid; rated output ${tr.ratedPower.toFixed(0)} kW.` }); continue; }
    const pct = Math.round((tr.maxSpeed - 1) * 100);
    out.push(tr.maxSpeed > 1.5
      ? { level: 'fail', title: `Turbine ${tr.id} overspeeds on load rejection`, detail: `Speed rises ${pct} % (to ${(tr.maxSpeed * 100).toFixed(0)} %) at ${tr.tMax.toFixed(2)} s. Close the gates faster or add inertia (a flywheel), or relieve the flow with a bypass valve.` }
      : tr.maxSpeed > 1.35
        ? { level: 'warn', title: `Turbine ${tr.id} speed rise is high`, detail: `Speed rises ${pct} % at ${tr.tMax.toFixed(2)} s on load rejection (typical guarantee 35–50 %).` }
        : { level: 'pass', title: `Turbine ${tr.id} speed rise acceptable`, detail: `Speed rises ${pct} % at ${tr.tMax.toFixed(2)} s on load rejection.` });
  }
  for (const w of r.warnings) out.push({ level: 'warn', title: 'Note', detail: w });
  return out;
}

/** Loss coefficient (fully open, on the bore velocity) that makes a turbine pass its rated flow at its rated head. */
export function turbineK(t: { ratedHead: number; ratedFlow: number }, diameter: number): number {
  const A = (Math.PI / 4) * diameter * diameter;
  const V = t.ratedFlow / Math.max(A, 1e-9);
  return Math.max((2 * 9.80665 * t.ratedHead) / Math.max(V * V, 1e-12), 1e-3);
}

export interface TurbineRun {
  id: string;
  /** Runner speed per frame, fraction of synchronous speed. */
  speed: Float32Array;
  /** Hydraulic power per frame, kW. */
  power: Float32Array;
  maxSpeed: number;
  tMax: number;
  ratedPower: number;
  mode: 'rejection' | 'acceptance' | 'none';
}

/** Runner speed of each turbine from the power balance I·ω·dω/dt = P_hydraulic − P_generator.
 *  Load rejection: the generator load falls to zero at the operation start, so the unit speeds up until the gates
 *  have closed enough. Load acceptance and normal running: the unit stays synchronised to the grid (speed 1). */
export function turbineSpeeds(net: Network, r: TransientResult): TurbineRun[] {
  const out: TurbineRun[] = [];
  const evs = allEvents(net);
  const t = r.times;
  for (const v of net.valves) {
    const tb = v.turbine;
    const vr = r.valves[v.id];
    if (!tb || !vr) continue;
    const ev = evs.find((e) => e.targets.includes(v.id));
    const mode = ev?.turbineOp ?? (ev?.kind === 'valveClose' ? 'rejection' : ev?.kind === 'valveOpen' ? 'acceptance' : 'none');
    const hf = r.nodeHead[v.from], ht = r.nodeHead[v.to];
    const n = t.length;
    const speed = new Float32Array(n), power = new Float32Array(n);
    const w0 = (2 * Math.PI * tb.speed) / 60;
    const rho = 998.2, g = 9.80665;
    for (let k = 0; k < n; k++) {
      const dH = hf && ht ? hf[k] - ht[k] : tb.ratedHead;
      power[k] = (rho * g * Math.max(vr.flow[k], 0) * Math.max(dH, 0) * tb.efficiency) / 1000;
    }
    let w = w0, maxW = w0, tMax = 0;
    speed[0] = 1;
    if (vr.speed) {
      // speed from the governor in the surge run
      for (let k = 0; k < n; k++) { speed[k] = vr.speed[k] || 1; if (speed[k] * w0 > maxW) { maxW = speed[k] * w0; tMax = t[k]; } }
      out.push({ id: v.id, speed, power, maxSpeed: maxW / w0, tMax, ratedPower: (rho * g * tb.ratedFlow * tb.ratedHead * tb.efficiency) / 1000, mode });
      continue;
    }
    for (let k = 1; k < n; k++) {
      const dt = t[k] - t[k - 1];
      const rejected = mode === 'rejection' && ev && t[k] >= ev.start;
      if (!rejected) { w = w0; speed[k] = 1; continue; }
      // the efficiency falls as the runner overspeeds; a simple parabola keeps the runaway speed finite (~1.8 ×)
      const ratio = w / w0;
      const eta = Math.max(0, 1 - ((ratio - 1) / 0.8) ** 2);
      const Ph = power[k] * 1000 * eta;
      // after the rejection the only load is windage and bearing friction (about 1 % of rated power at rated speed, ∝ ω³)
      const Pw = 0.01 * rho * g * tb.ratedFlow * tb.ratedHead * tb.efficiency * ratio ** 3;
      w = Math.max(0, w + (dt * (Ph - Pw)) / Math.max(tb.inertia * w, 1e-6));
      speed[k] = w / w0;
      if (w > maxW) { maxW = w; tMax = t[k]; }
    }
    out.push({ id: v.id, speed, power, maxSpeed: maxW / w0, tMax, ratedPower: (rho * g * tb.ratedFlow * tb.ratedHead * tb.efficiency) / 1000, mode });
  }
  return out;
}

export interface PipeForce { id: string; maxForce: number; tMax: number; steadyForce: number; maxDelta: number; sections: number }
/** Unbalanced axial forces for anchor and thrust-block design. For each straight section of a pipe (between bends
 *  and ends, from the animation samples), the force along the section is F = ρ g A (h₁ − h₂), with h the pressure
 *  head at its two ends: the part of the surge that pushes the section along its axis while a wave travels through
 *  it (steady pressure is balanced by the bends and anchors, so maxDelta = the transient part is also given). kN. */
export function pipeForces(net: Network, r: TransientResult): PipeForce[] {
  const out: PipeForce[] = [];
  const nf = r.times.length;
  const envF = new Map(r.envelopes.filter((e) => e.force).map((e) => [e.id, e.force!]));
  for (const p of net.pipes) {
    // the engine follows the forces at every time step; saved frames are only the fallback (older results)
    const ef = envF.get(p.id);
    if (ef) { out.push({ id: p.id, maxForce: ef.max, tMax: ef.t, steadyForce: ef.steady, maxDelta: ef.maxDelta, sections: ef.sections }); continue; }
    const s = r.frameSamples[p.id], H = r.frameHeads[p.id];
    if (!s || !H || s.length < 2) continue;
    const ns = s.length;
    const A = area(p.diameter);
    const a = net.nodes.find((n) => n.id === p.from)!, b = net.nodes.find((n) => n.id === p.to)!;
    const prof = [{ s: 0, z: a.elev }, ...(p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).sort((u, v) => u.s - v.s), { s: p.length, z: b.elev }];
    const zAt = (x: number) => { for (let i = 1; i < prof.length; i++) if (x <= prof[i].s) return prof[i - 1].z + ((prof[i].z - prof[i - 1].z) * (x - prof[i - 1].s)) / (prof[i].s - prof[i - 1].s || 1); return prof[prof.length - 1].z; };
    // sections: between profile break points and the pipe ends, at the nearest samples
    const cuts = [...new Set([0, ...prof.slice(1, -1).map((q) => nearestIndex(s, q.s)), ns - 1])].sort((x, y) => x - y);
    let best = { f: 0, t: 0, st: 0, d: 0 };
    for (let c = 1; c < cuts.length; c++) {
      const i = cuts[c - 1], j = cuts[c];
      if (i === j) continue;
      const zi = zAt(s[i]), zj = zAt(s[j]);
      const f0 = (RHO * G * A * ((H[i] - zi) - (H[j] - zj))) / 1000;
      for (let k = 0; k < nf; k++) {
        const f = (RHO * G * A * ((H[k * ns + i] - zi) - (H[k * ns + j] - zj))) / 1000;
        if (Math.abs(f) > Math.abs(best.f)) best = { ...best, f, t: r.times[k], st: f0 };
        best.d = Math.max(best.d, Math.abs(f - f0));
      }
    }
    out.push({ id: p.id, maxForce: best.f, tMax: best.t, steadyForce: best.st, maxDelta: best.d, sections: cuts.length - 1 });
  }
  return out;
}
const nearestIndex = (arr: ArrayLike<number>, x: number) => { let k = 0; for (let i = 1; i < arr.length; i++) if (Math.abs(arr[i] - x) < Math.abs(arr[k] - x)) k = i; return k; };
