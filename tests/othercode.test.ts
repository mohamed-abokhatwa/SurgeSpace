// The same models in another open program: TSNet (method of characteristics, University of Texas). Lines, trees, looped grids, valve
// closures, pumps ramped down and open surge tanks, written as EPANET files; the extremes of every point are kept in
// validation/data/tsnet-models.json. Only what that program can describe is compared: no vapour, and no pump run past zero head
// (its bypass sets a head that does not fit the flow it keeps). Its closed vessel is worked out in another way and stays 1 to 2 % off.
import { readFileSync } from 'node:fs';
import { parseInp } from '../src/engine/inp';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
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
for (const [k, v] of by) t(`${v.n} × ${k}: every point within 2 % of the swing`, v.worst < 0.02, `worst ${(100 * v.worst).toFixed(2)} % at ${v.at}`);
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
