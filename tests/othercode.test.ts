// The same models in another open program: TSNet (method of characteristics, University of Texas). Lines, trees, looped grids, valve
// closures, pumps ramped down and open surge tanks, written as EPANET files; the extremes of every point are kept in
// validation/data/tsnet-models.json. Only what that program can describe is compared: no vapour, and no pump run past zero head
// (its bypass sets a head that does not fit the flow it keeps). Its closed vessel is worked out in another way and stays 1 to 2 % off.
import { readFileSync } from 'node:fs';
import { parseInp } from '../src/engine/inp';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type Network } from '../src/engine/types';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${info})`}`); };
interface Kept { kind: string; device: string; middle: string; area: number; stroke: number; length: number; step: number; waves: Record<string, number>; extremes: Record<string, [number, number]>; inp: string }
const all = JSON.parse(readFileSync(new URL('../validation/data/tsnet-models.json', import.meta.url), 'utf8')) as Kept[], by = new Map<string, { n: number; worst: number; at: string }>();
for (const m of all) {
  const net = parseInp(m.inp, 'x').network, valve = net.valves.find((v) => v.id === 'VT'); for (const p of net.pipes) p.wavespeed = m.waves[p.id];
  for (const p of net.pumps) { p.checkValve = true; net.valves.push({ id: 'BY', from: p.from, to: p.to, diameter: 1, k0: 1e-3, opening: 1, check: true }); }
  if (valve) { valve.law = 'gate'; valve.k0 = 0.2; delete valve.control; }
  net.event = valve ? { kind: 'valveClose', targets: ['VT'], start: 1, duration: m.stroke, exponent: 1, finalOpening: 0 } : { kind: 'pumpTrip', targets: [net.pumps[0].id], start: 1, pumpMode: 'ramp', duration: m.stroke };
  net.settings = { ...net.settings, duration: m.length, runLength: 'fixed', unsteadyFriction: false, pressureDependentDemand: true };
  if (m.device === 'open') net.nodes.find((n) => n.id === m.middle)!.tank = { diameter: Math.sqrt((4 * m.area) / Math.PI), topElev: 500, bottomElev: -100, kIn: 0, kOut: 0, connDiameter: 2 };
  const r = runTransient(net, { steady: solveSteady(net), constantFriction: true, noCavitation: true, dtMax: m.step }), vals = Object.entries(m.extremes).filter(([id]) => r.nodeMax[id] !== undefined);
  const swing = Math.max(...vals.map(([, v]) => v[0] - v[1])), key = `${m.kind}${m.device === 'open' ? ' with a surge tank' : ''}`, row = by.get(key) ?? { n: 0, worst: 0, at: '' }; row.n++;
  for (const [id, [hi, lo]] of vals) { const d = Math.max(Math.abs(hi - r.nodeMax[id]), Math.abs(lo - r.nodeMin[id])) / swing; if (d > row.worst) { row.worst = d; row.at = id; } } by.set(key, row);
}
// a pump known by one duty point only: that program keeps to the curve drawn through it, here the published characteristic holds beyond it while the pump slows down
for (const [k, v] of by) { const lim = /pump/.test(k) ? 3.5 : 2; t(`${v.n} × ${k}: every point within ${lim} % of the swing`, v.worst < lim / 100, `worst ${(100 * v.worst).toFixed(2)} % at ${v.at}`); }

// And in R-THYM (rthym_moc 2026-12, MIT licence): air vessels with their gas law and losses, surge tanks, surge anticipation valves, relief
// valves with their strokes, air valves, pressure-reducing and -sustaining valves, turbines that lose their load, and pumps
// tripped or ramped down through all four quadrants with the same pump table; valve closures and branched and looped mains around them.
interface Kept2 { device: string; step: number; net: Pick<Network, 'nodes' | 'pipes' | 'pumps' | 'valves' | 'event'> & { length: number }; extremes: Record<string, [number, number]> }
const NAMES: Record<string, string> = { relief: 'relief valve with its strokes', air: 'air valve', air3: 'anti-slam air valve', turbine: 'turbine, load rejection', prv: 'pressure-reducing valve', psv: 'pressure-sustaining valve', vessel: 'air vessel', standpipe: 'surge tank', sav: 'surge anticipation valve', pumptrip: 'pump trip, four quadrants', pumpramp: 'pump ramped down, four quadrants' }, rows = new Map<string, { n: number; worst: number }>();
for (const m of JSON.parse(readFileSync(new URL('../validation/data/rthym-models.json', import.meta.url), 'utf8')) as Kept2[]) {
  const net: Network = { name: m.device, ...m.net, settings: { ...defaultSettings(), friction: 'HW', unsteadyFriction: false, pressureDependentDemand: false, airFront: 'valve', runLength: 'fixed', duration: m.net.length } };
  const r = runTransient(net, { steady: solveSteady(net), noCavitation: true, dtMax: m.step }), vals = Object.entries(m.extremes), swing = Math.max(...vals.map(([, v]) => v[0] - v[1])), row = rows.get(m.device) ?? { n: 0, worst: 0 }; row.n++;
  for (const [id, [hi, lo]] of vals) row.worst = Math.max(row.worst, Math.max(Math.abs(hi - r.nodeMax[id]), Math.abs(lo - r.nodeMin[id])) / swing); rows.set(m.device, row);
}
for (const [k, v] of rows) t(`${v.n} × ${NAMES[k]}: every point within 1.5 % of the swing`, v.worst < 0.015, `worst ${(100 * v.worst).toFixed(2)} %`);
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
