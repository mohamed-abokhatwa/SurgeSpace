// A surge run that starts from conditions the engineer types in (measured, or taken from another program) instead of the steady state
// worked out here. The heads and flows are taken as they are; what has to give way is what they contradict: each pipe gets the friction, each valve the loss and each pump the head that belong to them, and the difference of the flows at a point leaves it as demand.
// The engines then work on a network whose own steady state is the typed one, so nothing moves before the event.
import { controlArea, valveArea } from './devices';
import { pumpCurve, pipeR } from './hydraulics';
import { groupRunning } from './prepare';
import { G, applyFluid, area, fixedHead, type Network } from './types';

export interface TypedStart { net: Network; /** What had to give way, and by how much. */ notes: string[]; /** What stops the run. */ problems: string[] }
const few = (a: string[], n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');

export const usesTyped = (net: Network) => net.settings.start === 'typed';
/** The network the engines work on: as drawn, or fitted to the typed start. */
export function startNet(net: Network): Network { if (!usesTyped(net)) return net; const t = typedStart(net); if (t.problems.length) throw new Error(t.problems.join(' ')); return t.net; }

export function typedStart(net: Network): TypedStart {
  applyFluid(net.settings);
  const notes: string[] = [], problems: string[] = [], live = net.pipes.filter((p) => !p.closed), H = new Map(net.nodes.map((n) => [n.id, n.kind === 'reservoir' ? fixedHead(n) : n.startHead]));
  const noHead = net.nodes.filter((n) => H.get(n.id) === undefined).map((n) => n.id), noFlow = live.filter((p) => p.startFlow === undefined).map((p) => p.id);
  if (noHead.length) problems.push(`Starting head missing at ${few(noHead)}.`); if (noFlow.length) problems.push(`Starting flow missing in ${few(noFlow)}.`);
  const unsure = net.pumps.filter((p) => p.on && p.group && p.vsd && p.group.running === undefined).map((p) => p.id); if (unsure.length) problems.push(`Say how many pumps of ${few(unsure)} run before the event: the typed heads and flows do not tell.`);
  if (problems.length) return { net, notes, problems };
  // flows of pumps and valves: what the pipes behind them carry away
  const into = new Map(net.nodes.map((n) => [n.id, 0])), add = (id: string, q: number) => into.set(id, (into.get(id) ?? 0) + q);
  for (const p of live) { add(p.from, -p.startFlow!); add(p.to, p.startFlow!); }
  const flow = new Map<string, number>(), open = [...net.pumps, ...net.valves], at = (id: string) => open.filter((l) => !flow.has(l.id) && (l.from === id || l.to === id)), own = new Map(net.nodes.map((n) => [n.id, n.kind === 'reservoir' ? NaN : n.demand ?? 0]));
  for (let more = true; more; ) { more = false; for (const l of open) { if (flow.has(l.id)) continue; const end = [l.to, l.from].find((e) => !Number.isNaN(own.get(e)!) && at(e).length === 1); if (!end) continue; const q = end === l.to ? own.get(end)! - into.get(end)! : into.get(end)! - own.get(end)!; flow.set(l.id, q); add(l.from, -q); add(l.to, q); more = true; } }
  // pumps side by side between the same two points share what is left
  for (const l of open) { if (flow.has(l.id)) continue; const same = open.filter((x) => !flow.has(x.id) && x.from === l.from && x.to === l.to), end = [l.to, l.from].find((e) => !Number.isNaN(own.get(e)!) && at(e).length === same.length); if (!end) continue; const run = same.filter((x) => !('on' in x) || x.on), q = (end === l.to ? own.get(end)! - into.get(end)! : into.get(end)! - own.get(end)!) / Math.max(run.length, 1); for (const x of same) { const y = run.includes(x) ? q : 0; flow.set(x.id, y); add(x.from, -y); add(x.to, y); } }
  const lost = open.filter((l) => !flow.has(l.id)).map((l) => l.id); if (lost.length) problems.push(`The flow through ${few(lost)} does not follow from the flows of the pipes.`);

  const total = Math.max(...live.map((p) => Math.abs(p.startFlow!)), 1e-9), still = 1e-6 * total, against: string[] = [], apart: string[] = [], rough: string[] = [], free: string[] = [], dem: string[] = [];
  const pipes = net.pipes.map((p) => {
    if (p.closed) return p; const q = p.startFlow!, dh = H.get(p.from)! - H.get(p.to)!, A = area(p.diameter);
    if (Math.abs(q) <= still) { if (Math.abs(dh) > 0.05) apart.push(`${p.id} (${Math.abs(dh).toFixed(2)} m)`); return p; }
    const minor = (p.minorLoss ?? 0) / (2 * G * A * A), r = dh / (q * Math.abs(q)) - minor;
    const was = pipeR({ ...p, minorLoss: 0 }, q, net.settings.friction);
    // a hair the wrong way is rounding; equal heads along a pipe that should lose something mean a start without friction
    if (!(r > 0)) { if (Math.abs(dh) < 0.02) { if (was * q * q < 0.05) return p; free.push(p.id); return { ...p, fScale: 1e-6 }; } against.push(p.id); return p; } if (Math.abs(r / was - 1) > 0.25 && Math.abs(r - was) * q * q > 0.5) rough.push(`${p.id} (${(r / was).toFixed(2)} ×)`);
    return { ...p, fScale: r / was };
  });
  if (against.length) problems.push(`The typed head rises, or falls by less than the fittings take, along the flow in ${few(against)}.`);
  if (apart.length) problems.push(`Nothing flows in ${few(apart)}, but the typed heads at its ends differ.`);
  if (free.length) notes.push(`The typed heads fall nowhere along ${few(free)}, although water flows there: these pipes run without friction.`);
  if (rough.length) notes.push(`Pipes whose typed heads mean another friction than their roughness: ${few(rough)}. The typed heads are used.`);
  const valves = net.valves.map((v) => {
    const q = flow.get(v.id); if (q === undefined) return v; const dh = H.get(v.from)! - H.get(v.to)!, A = area(v.diameter), a = valveArea(v, v.opening);
    if (Math.abs(q) <= still) { if (!v.control && a > 0 && !v.check && Math.abs(dh) > 0.05) problems.push(`Valve ${v.id} is open and carries nothing, but the typed heads at its ends differ by ${Math.abs(dh).toFixed(2)} m.`); return v.control ? { ...v, control: undefined, opening: 0 } : v; }
    if (dh * q < 0 || (v.control ? !(dh > 0) : !(a > 0))) { problems.push(a > 0 ? `The typed head rises across valve ${v.id}.` : `Valve ${v.id} is closed, but the typed flows pass ${(1000 * q).toFixed(1)} L/s through it.`); return v; }
    if (v.control) { // its opening follows from the typed heads; it goes on holding what they say it holds
      const set = v.control.type === 'PRV' ? H.get(v.to)! - net.nodes.find((n) => n.id === v.to)!.elev : v.control.type === 'PSV' ? H.get(v.from)! - net.nodes.find((n) => n.id === v.from)!.elev : q; if (controlArea(v.k0 / (2 * G * A * A), q, dh) >= 1) { problems.push(`Valve ${v.id} cannot pass the typed flow with the typed heads, even fully open.`); return v; }
      if (Math.abs(set - v.control.set) > 0.02 * Math.max(Math.abs(v.control.set), 1e-6)) notes.push(`Valve ${v.id} holds ${v.control.type === 'FCV' ? `${(1000 * set).toFixed(1)} L/s` : `${set.toFixed(1)} m`} by the typed conditions, not ${v.control.type === 'FCV' ? `${(1000 * v.control.set).toFixed(1)} L/s` : `${v.control.set.toFixed(1)} m`}.`);
      return { ...v, control: { ...v.control, set } };
    }
    if (v.gpv?.length || v.pbv !== undefined) return { ...v, gpv: undefined, pbv: undefined, k0: Math.max((dh / (q * Math.abs(q))) * 2 * G * A * A * a * a, 1e-6) };
    const k0 = Math.max((dh / (q * Math.abs(q))) * 2 * G * A * A * a * a, 1e-6), change = Math.abs(dh - (v.k0 / (2 * G * A * A * a * a)) * q * Math.abs(q)); if (change > 0.5) notes.push(`Valve ${v.id}: the typed heads mean a loss ${change.toFixed(1)} m different from its own; the typed heads are used.`); return { ...v, k0 };
  });
  const pumps = net.pumps.map((p) => {
    const q = flow.get(p.id); if (q === undefined) return p; const lift = H.get(p.to)! - H.get(p.from)!;
    if (!p.on || Math.abs(q) <= still) { if (p.on) return { ...p, on: false }; if (Math.abs(q) > still) problems.push(`Pump ${p.id} is off, but the typed flows pass ${(1000 * q).toFixed(1)} L/s through it.`); return p; }
    if (q < 0 || !(lift > 0)) { problems.push(q < 0 ? `The typed flows pass backwards through pump ${p.id}.` : `The typed heads do not rise across pump ${p.id}.`); return p; }
    const c = p.power ? [[q / (p.group ? groupRunning(p) : 1), (p.power * 1000 * (p.group ? groupRunning(p) : 1)) / (9810 * q)]] as [number, number][] : p.curve, m = p.group ? groupRunning(p) : 1, h = pumpCurve({ ...p, curve: c, power: undefined }).h(q / m), k = lift / h; if (!(h > 0)) { problems.push(`Pump ${p.id} gives no head at the typed flow of ${(1000 * q).toFixed(1)} L/s.`); return p; }
    if (Math.abs(k - 1) > 0.03) notes.push(`Pump ${p.id} gives ${h.toFixed(1)} m by its curve and ${lift.toFixed(1)} m by the typed heads: its curve was scaled by ${k.toFixed(3)}.`);
    return { ...p, vsd: undefined, power: undefined, ...(p.group ? { group: { ...p.group, running: m } } : {}), curve: c.map(([x, y]) => [x, y * k] as [number, number]) };
  });
  const nodes = net.nodes.map((n) => { if (n.kind === 'reservoir') return n; let left = into.get(n.id)!; const was = n.demand ?? 0, o = n.outlet?.closes && !(n.outlet.initialAir! > 0) ? n.outlet : null;
    if (o) { // an outlet that runs from the start: its opening is made to pass what the typed flows leave for it
      const p = H.get(n.id)! - n.elev, own = p > 0 ? (o.cd ?? 0.6) * area(o.diameter) * Math.sqrt(2 * G * p) : 0, q = left - was; if (q > still && own > 0) { const k = q / own; if (Math.abs(k - 1) > 0.03) notes.push(`The outlet at ${n.id} passes ${(1000 * own).toFixed(1)} L/s by its size and ${(1000 * q).toFixed(1)} L/s by the typed flows: it was scaled by ${k.toFixed(3)}.`); n = { ...n, outlet: { ...o, cd: (o.cd ?? 0.6) * k } }; left = was; }
    } if (Math.abs(left - was) > 1e-3 * total) dem.push(`${n.id} (${(1000 * was).toFixed(1)} → ${(1000 * left).toFixed(1)} L/s)`); return { ...n, demand: Math.abs(left) > still * 1e-3 ? left : undefined, emitter: undefined }; });
  if (dem.length) notes.push(`What leaves the system follows the typed flows, not the demands: ${few(dem)}.`);
  return { net: { ...net, nodes, pipes, valves, pumps, settings: { ...net.settings, start: 'solved', demandModel: 'DDA' } }, notes, problems };
}

/** Types the present steady state in as the start, to be changed by hand where something else was measured. */
export function fillStart(net: Network, st: { heads: Record<string, number>; flows: Record<string, number> }): Network {
  const r = (x: number, d: number) => +x.toFixed(d);
  return { ...net, nodes: net.nodes.map((n) => (n.kind === 'reservoir' || st.heads[n.id] === undefined ? n : { ...n, startHead: r(st.heads[n.id], 4) })), pipes: net.pipes.map((p) => (st.flows[p.id] === undefined ? p : { ...p, startFlow: r(st.flows[p.id], 7) })) };
}
