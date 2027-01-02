// Options of the elements that complete the list: drives that follow a speed or a torque law, check valves that need time to
// open, outlets that run and close, overflow weirs, generators that keep a torque. Each against a value that can be worked out.
import { runTransient } from '../src/engine/transient';
import { solveSteady } from '../src/engine/steady';
import { pumpRatedQ, pumpTorqueAt, pumpTorqueQuadratic } from '../src/engine/hydraulics';
import { notCovered } from '../src/verify/second';
import { defaultSettings, G, type NetNode, type Network, type Pipe, type Pump } from '../src/engine/types';

let ok = 0, bad = 0; const t = (what: string, pass: boolean, more = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); };
const j = (id: string, x: number, elev = 0, more: Partial<NetNode> = {}): NetNode => ({ id, kind: 'junction', x, y: 0, elev, ...more }), res = (id: string, x: number, head: number, elev = head - 5): NetNode => ({ id, kind: 'reservoir', x, y: 0, elev, head });
const pipe = (id: string, from: string, to: string, length: number, diameter = 0.4): Pipe => ({ id, from, to, length, diameter, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
const pump: Pump = { id: 'P', from: 'S', to: 'D', curve: [[0, 60], [0.15, 46], [0.225, 28]], efficiency: 0.8, speed: 1480, inertia: 6, checkValve: true, on: true };
const main = (o: Partial<Network> = {}, duration = 40): Network => ({ name: 'm', nodes: [res('W', 0, 100), j('S', 10, 96), j('D', 20, 96), res('T', 2000, 130)], pipes: [pipe('suc', 'W', 'S', 60), pipe('a', 'D', 'T', 2000)], pumps: [pump], valves: [], event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, settings: { ...defaultSettings(), friction: 'DW', duration, runLength: 'fixed', unsteadyFriction: false }, ...o });
const balance = (r: ReturnType<typeof runTransient>) => Math.abs(r.balance!.error) < 2e-3 * r.balance!.moved;

{ // the speed law of a straight line is the controlled stop, point by point
  const a = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'ramp', targets: ['P'], start: 1, duration: 12 } })), b = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'speed', targets: ['P'], start: 1, curve: [[0, 1], [12, 0]] } }));
  t('a speed law that falls in a line is a controlled stop', Math.abs(a.nodeMin.D - b.nodeMin.D) < 1e-6 && Math.abs(a.nodeMax.D - b.nodeMax.D) < 1e-6, `${b.nodeMin.D.toFixed(2)} m`);
  const c = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'speed', targets: ['P'], start: 1, curve: [[0, 1], [5, 0.9], [20, 0.9], [25, 1]] } }, 120)), s = c.pumps.P.speed;
  t('a dip in speed and back again returns to the flow before', Math.abs(Math.min(...s) - 0.9) < 1e-3 && Math.abs(c.pumps.P.flow[s.length - 1] / c.pumps.P.flow[0] - 1) < 0.01, `${(c.pumps.P.flow[s.length - 1] * 1000).toFixed(1)} of ${(c.pumps.P.flow[0] * 1000).toFixed(1)} L/s`);
}
{ // torque law: no torque is a power failure; the torque of the duty holds the speed
  const a = runTransient(main()), b = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'torque', targets: ['P'], start: 1, torque: [[0, 0]] } })), q = solveSteady(main()).flows.get('P')!, T = pumpTorqueQuadratic(pump), duty = pumpTorqueAt(T, q, 1);
  t('a drive without torque is a power failure', Math.abs(a.nodeMin.D - b.nodeMin.D) < 0.05, `${a.nodeMin.D.toFixed(2)} / ${b.nodeMin.D.toFixed(2)} m`);
  const c = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'torque', targets: ['P'], start: 1, torque: [[0, duty]] } })), s = c.pumps.P.speed; t('the torque of the duty point holds the speed', Math.max(...s) - Math.min(...s) < 1e-4, `${duty.toFixed(0)} N·m at ${(pumpRatedQ(pump) * 1000).toFixed(0)} L/s`);
  const d = runTransient(main({ event: { kind: 'pumpTrip', pumpMode: 'torque', targets: ['P'], start: 1, torque: [[0, duty], [20, 0]] } })); t('taking the torque away slowly is softer than losing it', d.nodeMin.D > a.nodeMin.D + 2, `${a.nodeMin.D.toFixed(1)} → ${d.nodeMin.D.toFixed(1)} m`);
}
{ // a disc that needs three seconds to open holds the flow back at a start, and not after
  const start = { kind: 'pumpTrip' as const, pumpMode: 'start' as const, targets: ['P'], start: 1, duration: 2 }, run = (openTime?: number) => runTransient(main({ pumps: [{ ...pump, checkSpec: { mode: 'ideal', ...(openTime ? { openTime, kOpen: 3 } : {}) } }], event: start }, 200)), a = run(), b = run(6), n = a.times.length - 1, held = Math.max(...[...a.pumps.P.flow].map((q, k) => (q > 0.003 ? 1 - b.pumps.P.flow[k] / q : 0)));
  t('a check valve that opens slowly holds the first flow back', held > 0.03 && held < 1, `up to ${(held * 100).toFixed(0)} % less`); t('and ends at the same flow', Math.abs(b.pumps.P.flow[n] / a.pumps.P.flow[n] - 1) < 0.01 && balance(b));
}
{ // an outlet that runs: its flow is that of an orifice, and its sudden closure the rise of Joukowsky
  const net: Network = { ...main(), nodes: [res('W', 0, 100, 2), j('E', 1000, 0, { outlet: { diameter: 0.05, cd: 0.6, trigger: 'time', time: 2, closes: true } })], pipes: [pipe('a', 'W', 'E', 1000, 0.3)], pumps: [], event: { kind: 'none', targets: [], start: 1 } }, s = solveSteady(net), H = s.heads.get('E')!, q = s.flows.get('a')!, want = 0.6 * (Math.PI / 4) * 0.0025 * Math.sqrt(2 * G * H);
  t('an outlet that runs before the event is part of the steady state', Math.abs(q / want - 1) < 1e-4 && q > 0.04, `${(q * 1000).toFixed(1)} L/s`);
  const r = runTransient(net), rise = r.nodeMax.E - H, jou = (1000 * q) / (G * (Math.PI / 4) * 0.09); t('and its sudden closure gives the rise a·v/g', rise > jou * 0.99 && rise < jou * 1.06, `${rise.toFixed(1)} / ${jou.toFixed(1)} m`); t('the water balances to a time step', Math.abs(r.balance!.error) < q * r.dt, `${(r.balance!.error * 1000).toFixed(2)} L of ${r.balance!.moved.toFixed(2)} m³`);
  const slow = runTransient({ ...net, nodes: net.nodes.map((n) => (n.id === 'E' ? { ...n, outlet: { ...n.outlet!, openTime: 20 } } : n)) }); t('closing it in 20 s is softer', slow.nodeMax.E - H < 0.5 * rise, `${(slow.nodeMax.E - H).toFixed(1)} m`);
}
{ // a standpipe at the end of a line that keeps bringing water spills over its crest: h = (Q / C·L)^(2/3)
  const tank = { diameter: 1.5, bottomElev: 0, topElev: 40, connDiameter: 0.3, kIn: 1, kOut: 1, weir: { coefficient: 1.8, length: 0.6 } }, net: Network = { ...main({}, 400), nodes: [res('W', 0, 60, 50), j('E', 1000, 0, { tank }), j('X', 1001)], pipes: [pipe('a', 'W', 'E', 1000, 0.3)], pumps: [], valves: [{ id: 'V', from: 'E', to: 'X', diameter: 0.3, k0: 0.5, opening: 1, law: 'area' }], event: { kind: 'valveClose', targets: ['V'], start: 1, duration: 10 } };
  net.nodes[2].demand = 0; net.nodes.push(res('O', 1100, 25, 20)); net.pipes.push(pipe('b', 'X', 'O', 100, 0.3));
  const r = runTransient(net), o = r.tanks.E, k = o.level.length - 1, h = o.level[k] - 40, q = o.flow[k], want = (q / (1.8 * 0.6)) ** (2 / 3); t('water stands above an overflow weir as high as the flow over it needs', h > 0.05 && Math.abs(h / want - 1) < 0.02 && o.spilled > 1, `${h.toFixed(3)} / ${want.toFixed(3)} m at ${(q * 1000).toFixed(0)} L/s`); t('and the spilled water balances', balance(r), `${(r.balance!.error * 1000).toFixed(1)} L of ${r.balance!.moved.toFixed(1)} m³`);
  const free = runTransient({ ...net, nodes: net.nodes.map((n) => (n.id === 'E' ? { ...n, tank: { ...tank, weir: undefined } } : n)) }); t('without a weir it stops at the top', Math.abs(free.tanks.E.maxLevel - 40) < 1e-3);
}
{ // a generator that keeps its torque after the rejection holds the runner back
  const net: Network = { ...main({}, 30), nodes: [res('W', 0, 200, 190), j('A', 500), j('B', 501), res('O', 600, 100, 95)], pipes: [pipe('a', 'W', 'A', 500, 0.8), pipe('b', 'B', 'O', 100, 0.8)], pumps: [], valves: [{ id: 'V', from: 'A', to: 'B', diameter: 0.6, k0: 40, opening: 1, law: 'area', turbine: { ratedHead: 90, ratedFlow: 1.5, efficiency: 0.9, speed: 750, inertia: 800, governor: { kp: 3, ti: 5, closeTime: 10 }, characteristic: { kind: 'francisLow' } } }], event: { kind: 'valveClose', turbineOp: 'rejection', targets: ['V'], start: 1, duration: 10 } };
  const with2 = (loadTorque?: [number, number][]) => runTransient({ ...net, valves: [{ ...net.valves[0], turbine: { ...net.valves[0].turbine!, loadTorque } }] }), T = (1000 * G * 1.5 * 90 * 0.9) / ((2 * Math.PI * 750) / 60), end = (r: ReturnType<typeof with2>, x: number) => r.valves.V.flow[r.times.findIndex((v) => v >= x)];
  const a = with2(), b = with2([[0, T], [15, T]]); t('a generator that keeps its torque changes the closure of the gates', Math.abs(end(a, 5) - end(b, 5)) > 0.02, `${end(a, 5).toFixed(3)} / ${end(b, 5).toFixed(3)} m³/s after 4 s`);
}
t('what the second calculation cannot repeat of these is said', notCovered(main({ event: { kind: 'pumpTrip', pumpMode: 'torque', targets: ['P'], start: 1, torque: [[0, 0]] } })).length === 1 && notCovered(main({ pumps: [{ ...pump, checkSpec: { mode: 'ideal', openTime: 3 } }] })).length === 1);
{ // a pump at rest driven by a torque: it starts, lifts its check valve and settles where the torque of the pump is the one given
  const T = pumpTorqueAt(pump, 0.1, 1), n = main({ event: { kind: 'pumpTrip', pumpMode: 'torque', targets: ['P'], start: 1, torque: [[0, 0], [5, 1.05 * (T || 400)], [500, 1.05 * (T || 400)]] } }, 120); n.pumps = n.pumps.map((p) => ({ ...p, on: false }));
  const r = runTransient(n), s = r.pumps.P.speed, q = r.pumps.P.flow; t('a pump at rest starts under a torque law', s[0] < 0.01 && s[s.length - 1] > 0.7 && Math.abs(s[s.length - 1] - s[s.length - 40]) < 0.01 && q[q.length - 1] > 0.03, `speed ${s[s.length - 1].toFixed(2)}, ${(1000 * q[q.length - 1]).toFixed(0)} L/s`); }
const grav = (end: Partial<NetNode>, more: Partial<Network> = {}, duration = 30): Network => ({ name: 'g', nodes: [res('W', 0, 60), j('M', 1000), j('E', 2000, 0, end)], pipes: [pipe('a', 'W', 'M', 1000), pipe('b', 'M', 'E', 1000)], pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), friction: 'DW', duration, ...more.settings } } as Network);
{ // a flow given by its table is that flow, whatever the pressure: shut at once, it gives the full blow of the pipe
  const Q = 0.05, r = runTransient(grav({ demand: Q, flowSchedule: { mode: 'table', table: [[0, 0], [2, 0], [2.01, -Q], [60, -Q]] } })), a0 = (Math.PI / 4) * 0.16; const H = r.nodeHead.E, dH = Math.max(...H.slice(0, H.findIndex((_, i) => r.times[i] > 5))) - H[0];
  t('a flow that is set to zero stops all of it', Math.abs(dH / ((1000 * Q) / a0 / G) - 1) < 0.03, `${dH.toFixed(1)} m, by hand ${((1000 * Q) / a0 / G).toFixed(1)} m`); }
{ // a disc bursts within the step that reaches its pressure: no blow passes it at full height first
  const shut = (o: Partial<NetNode>) => { const n = grav({ demand: 0.06, flowSchedule: { mode: 'table', table: [[0, 0], [2, 0], [2.01, -0.06], [60, -0.06]] } }); n.nodes = n.nodes.map((x) => (x.id === 'M' ? { ...x, ...o } : x)); return runTransient(n); };
  const free = shut({}), disc = shut({ outlet: { trigger: 'pressure', burstHead: 70, diameter: 0.3, cd: 0.6, openTime: 0 } }); t('a disc cuts the blow in the step it bursts', free.nodeMax.M > 95 && disc.nodeMax.M < 75, `${free.nodeMax.M.toFixed(0)} m without, ${disc.nodeMax.M.toFixed(0)} m with it`); }
{ // a relief valve run by a pilot and a clock: fully open in its time and shut again in its time, whatever the pressure does
  const n = grav({ demand: 0.06, flowSchedule: { mode: 'table', table: [[0, 0], [2, 0], [2.01, -0.06], [60, -0.06]] }, relief: { setHead: 65, capacity: 0, diameter: 0.15, cd: 0.7, cycle: true, openTime: 0.5, closeTime: 10 } }, {}, 20), r = runTransient(n), o = r.reliefs.E.opening, at = (x: number) => o[r.times.findIndex((y) => y >= x)];
  t('a timed relief valve follows its clock', at(1.9) === 0 && at(2.7) > 0.95 && Math.abs(at(7.5) - 0.5) < 0.03, `${at(2.7).toFixed(2)} at 2.7 s, ${at(7.5).toFixed(2)} at 7.5 s`); t('and the second calculation says it does not cover it', notCovered(n).some((x) => /clock/.test(x))); }
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
