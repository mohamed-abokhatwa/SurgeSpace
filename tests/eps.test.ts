// Extended-period simulation and water quality: small cases with known answers, then EPANET 2.2 on its
// three example networks (references in validation/data, made with WNTR).
import { runEPS, patternFactor, pumpEfficiencyAt, snapshot, tankVolume, networkAt } from '../src/engine/eps';
import { compare } from '../validation/eps-vs-epanet';
import { defaultSettings, type Network } from '../src/engine/types';
import { solveSteady } from '../src/engine/steady';
import { parseInp, rulesFromText, rulesToText, toInp } from '../src/engine/inp';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };

const base = (): Network => ({
  name: 'tank fill', nodes: [
    { id: 'R', kind: 'reservoir', x: 0, y: 0, elev: 100, head: 100 },
    { id: 'J', kind: 'junction', x: 500, y: 0, elev: 50, demand: 0.01, pattern: 'P' },
    { id: 'T', kind: 'reservoir', x: 1000, y: 0, elev: 60, head: 70, storage: { initLevel: 10, minLevel: 1, maxLevel: 30, diameter: 10 } },
  ],
  pipes: [
    { id: 'P1', from: 'R', to: 'J', length: 1000, diameter: 0.3, roughness: 0.1, wavespeed: 1000 },
    { id: 'P2', from: 'J', to: 'T', length: 1000, diameter: 0.3, roughness: 0.1, wavespeed: 1000 },
  ],
  pumps: [], valves: [], event: { kind: 'none', targets: [], start: 0 }, settings: defaultSettings(),
  patterns: [{ id: 'P', factors: [1, 2, 0.5] }],
  eps: { duration: 6 * 3600, hydStep: 3600, quality: 'age', qualStep: 60 },
});

{
  const net = base();
  const r = runEPS(net);
  t('report every hour', r.times.length === 7 && r.times[6] === 6 * 3600, r.times.map((x) => x / 3600).join(','));
  // mass balance on the tank: volume change = time-integral of the inflow (constant over each hour here)
  let ok = true;
  for (let k = 0; k < 6; k++) {
    const dv = r.volume.T[k + 1] - r.volume.T[k];
    const inflow = r.flow.P2[k] * 3600;
    if (r.level.T[k + 1] < 30 - 1e-6 && Math.abs(dv - inflow) > 1e-6 * Math.max(1, Math.abs(inflow))) ok = false;
  }
  t('tank volume follows the inflow exactly', ok, r.level.T.map((x) => x.toFixed(2)).join(' '));
  t('tank rises while the source is higher', r.level.T[1] > r.level.T[0]);
  t('demand follows its pattern', Math.abs(r.demand.J[1] - 0.02) < 1e-12 && Math.abs(r.demand.J[2] - 0.005) < 1e-12, r.demand.J.slice(0, 3).join(','));
  t('pattern repeats', patternFactor(net, 'P', 3 * 3600) === 1 && patternFactor(net, 'P', 4 * 3600 + 10) === 2);
  t('snapshot sets tank head from its level', snapshot(net, { t: 0, levels: new Map([['T', 12]]), linkOpen: new Map(), setting: new Map() }).nodes[2].head === 72);
  t('cylinder volume', Math.abs(tankVolume(net.nodes[2].storage!, 2) - Math.PI * 25 * 2) < 1e-9);
}
{
  // tank reaches its top: it stops filling, and the step is cut at the moment it is full
  const net = base();
  net.nodes[2].storage = { initLevel: 28, minLevel: 1, maxLevel: 30, diameter: 5 };
  const r = runEPS(net);
  t('full tank stops at the top level', Math.max(...r.level.T) <= 30 + 1e-9 && Math.abs(r.level.T[6] - 30) < 1e-9 && r.log.some((l) => l.text.includes('full')), r.log.map((l) => `${(l.t / 3600).toFixed(2)} ${l.text}`).join('; '));
  t('no flow into a full tank', Math.abs(r.flow.P2[6]) < 1e-6);
}
{
  // level control: pipe closes when the tank is above 15 m and opens below 12 m
  const net = base();
  net.nodes[2].storage = { initLevel: 10, minLevel: 1, maxLevel: 30, diameter: 5 };
  net.nodes[1].demand = 0;
  net.controls = [{ link: 'P2', status: 'closed', node: 'T', op: 'above', value: 15 }];
  const r = runEPS(net);
  const top = Math.max(...r.level.T);
  t('level control closes the pipe at its level', Math.abs(top - 15) < 1e-3 && r.status.P2[6] === 0, `top ${top.toFixed(3)} m`);
}
{
  // water age at the end of a single pipe = travel time, once the old water has been flushed
  const net: Network = {
    name: 'age', nodes: [
      { id: 'R', kind: 'reservoir', x: 0, y: 0, elev: 50, head: 50 },
      { id: 'J', kind: 'junction', x: 1000, y: 0, elev: 0, demand: 0.02 },
    ],
    pipes: [{ id: 'P', from: 'R', to: 'J', length: 1000, diameter: 0.2, roughness: 0.1, wavespeed: 1000 }],
    pumps: [], valves: [], event: { kind: 'none', targets: [], start: 0 }, settings: defaultSettings(),
    eps: { duration: 10 * 3600, hydStep: 3600, quality: 'age', qualStep: 30, tolerance: 1e-5 },
  };
  const r = runEPS(net);
  const travel = (Math.PI / 4 * 0.04 * 1000) / 0.02 / 3600; // h
  t('age at the pipe end = travel time', Math.abs(r.quality!.J[10] - travel) < 0.01, `${r.quality!.J[10].toFixed(3)} h vs ${travel.toFixed(3)} h`);
  net.eps = { ...net.eps!, quality: 'chemical', bulk: -1 };
  net.nodes[0].quality = 1;
  const c = runEPS(net);
  const exact = Math.exp(-1 * travel / 24);
  t('first-order decay over the travel time', Math.abs(c.quality!.J[10] - exact) < 0.002, `${c.quality!.J[10].toFixed(4)} vs ${exact.toFixed(4)} mg/L`);
  net.eps = { ...net.eps!, quality: 'trace', traceNode: 'R' };
  const tr = runEPS(net);
  t('trace: all water from the source', Math.abs(tr.quality!.J[10] - 100) < 1e-6 && tr.quality!.J[0] === 0);
}
{
  // steady solve unchanged for a network without EPS data
  const net = base();
  delete net.eps;
  const s = solveSteady(net);
  t('steady state still solves', s.converged);
}

{
  // export to EPANET and read back: the extended-period results are the same
  const net = parseInp(readFileSync(new URL('../validation/data/Net1.inp', import.meta.url), 'utf8')).network;
  const back = parseInp(toInp(net)).network;
  const a = runEPS(net), b = runEPS(back);
  const dl = Math.max(...a.level['2'].map((x, i) => Math.abs(x - b.level['2'][i])));
  const dq = Math.max(...a.quality!['22'].map((x, i) => Math.abs(x - b.quality!['22'][i])));
  t('EPANET export keeps tanks, patterns, controls and quality', dl < 1e-3 && dq < 1e-3 && back.controls?.length === 2, `level ${dl.toExponential(1)} m, quality ${dq.toExponential(1)}`);
}

{
  // a surge run can start from any time of the day
  const net = base();
  const at = networkAt(net, 2 * 3600);
  const r = runEPS(net);
  t('model at 2:00 has the tank level and demand of 2:00', Math.abs((at.nodes[2].head ?? 0) - (60 + r.level.T[2])) < 1e-9 && Math.abs((at.nodes[1].demand ?? 0) - r.demand.J[2]) < 1e-12);
}

// EPANET 2.2 on its example networks
const lim = { head: 0.05, tankHead: 0.05, flowLps: 1 };
{
  // rule-based controls: text round trip and EPANET export keep the rules
  const net = parseInp(readFileSync(new URL('../validation/data/Net1rules.inp', import.meta.url), 'utf8')).network;
  t('rules read from EPANET', net.rules?.length === 4 && net.rules[2].else?.[0].link === '31' && net.rules[1].conditions[1].logic === 'or');
  const back = rulesFromText(rulesToText(net), net);
  const norm = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'number' ? +v.toFixed(4) : v));
  t('rules text round trip', norm(back) === norm(net.rules), rulesToText(net).split('\n').slice(0, 4).join(' / '));
  const a = runEPS(net), b = runEPS(parseInp(toInp(net)).network);
  t('EPANET export keeps the rules', Math.max(...a.level['2'].map((x, i) => Math.abs(x - b.level['2'][i]))) < 1e-3);
}

for (const [name, qLim, ageLim] of [['Net1', 0.01, 0.01], ['Net2', 0.01, 0.01], ['Net3', 1, 0.5], ['Net1rules', 0.01, 0.01]] as const) {
  const o = compare(name, false);
  t(`${name}: heads and flows match EPANET`, o.head < lim.head && o.tankHead < lim.tankHead && o.flowLps < lim.flowLps, `head ${o.head.toFixed(3)} m, tanks ${o.tankHead.toFixed(3)} m, flow ${o.flowLps.toFixed(2)} L/s`);
  t(`${name}: quality matches EPANET (95 % of values)`, o.quality < qLim, `${o.quality.toFixed(3)}`);
  t(`${name}: water age matches EPANET (95 % of values)`, o.age < ageLim, `${o.age.toFixed(3)} h`);
}

{ // a network of 1156 pipes and four tanks over a day, against EPANET 2.2: also the heads of tanks that are full
  const ref = JSON.parse(readFileSync('validation/data/ky4-epanet.json', 'utf8')) as { times: number[]; head: Record<string, number[]>; flow: Record<string, number[]> }, n = parseInp(readFileSync('validation/data/ky4.inp', 'utf8'), 'ky4').network, t0 = Date.now(), r = runEPS(n), ms = Date.now() - t0;
  let dh = 0, dq = 0; for (const [id, v] of Object.entries(ref.head)) v.forEach((h, k) => { dh = Math.max(dh, Math.abs(h - r.head[id][k])); }); for (const [id, v] of Object.entries(ref.flow)) v.forEach((q, k) => { dq = Math.max(dq, Math.abs(q - r.flow[id][k])); });
  t('ky4: heads and flows match EPANET over a day', dh < 0.03 && dq < 6e-4, `head ${dh.toFixed(3)} m, flow ${(dq * 1000).toFixed(2)} L/s`); t('ky4: a day with water quality takes seconds, not minutes', ms < 15000, `${(ms / 1000).toFixed(1)} s`);
}
{ // electricity: power by hand, the efficiency at the flow of the moment, prices by the time of day, the charge for the highest power
  const n: Network = { ...base(), patterns: undefined, eps: { duration: 86400, hydStep: 3600, quality: 'none' }, nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 10 }, { id: 'D', kind: 'junction', x: 1, y: 0, elev: 0 }, { id: 'E', kind: 'reservoir', x: 2, y: 0, elev: 40, head: 45 }], pipes: [{ id: 'P', from: 'D', to: 'E', length: 1000, diameter: 0.3, roughness: 0.1, wavespeed: 1000 }], pumps: [{ id: 'PU', from: 'S', to: 'D', curve: [[0, 60], [0.1, 45], [0.15, 26]], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true }] };
  n.tariff = { currency: 'SAR', price: 0.3, times: [[0, 0.2], [6 * 3600, 0.4]], demandCharge: 30, billingDays: 30, motorEfficiency: 0.9 };
  const r = runEPS(n), q = r.flow.PU[0], dh = r.head.D[0] - 10, x = q / 0.1, kw = (998.2 * 9.80665 * q * dh) / (0.8 * (2 * x - x * x) * 0.9) / 1000, p = r.power.pumps.PU;
  t('electricity by hand', Math.abs(p.kwh - kw * 24) < 1e-3 * kw * 24 && Math.abs(r.power.peak - kw) < 1e-3 * kw && Math.abs(p.hours - 24) < 1e-6, `${p.kwh.toFixed(0)} kWh`);
  t('its cost with the price of the hour and the charge for the peak', Math.abs(r.power.cost! - (kw * (6 * 0.2 + 18 * 0.4) + kw)) < 1e-2 * kw, `${r.power.cost!.toFixed(1)}`);
  n.pumps[0].efficiencyCurve = [[0.02, 0.4], [0.1, 0.8], [0.14, 0.6]]; const e = pumpEfficiencyAt(n.pumps[0], 0.12); t('the maker\'s efficiency points are used', Math.abs(e - 0.7) < 1e-9 && Math.abs(runEPS(n).power.pumps.PU.pumpEfficiency - pumpEfficiencyAt(n.pumps[0], q)) < 1e-9);
  t('at a lower speed the best point moves with the flow, a little lower', pumpEfficiencyAt(n.pumps[0], 0.08, 0.8) < 0.8 && pumpEfficiencyAt(n.pumps[0], 0.08, 0.8) > 0.78);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
