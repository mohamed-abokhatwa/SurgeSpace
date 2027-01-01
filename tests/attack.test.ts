// A fixed set of random systems held to the rules of validation/attack: water is conserved, the drawing does not matter, a
// finer step gives the same answer, and the second, separately written calculation agrees. Thousands more:
//   npx tsx validation/attack/run.ts <first seed> <how many>
import { attack } from '../validation/attack/rules';
import { make } from '../validation/attack/make';
import { cut } from '../validation/attack/rules';
import { secondRun } from '../src/verify/second';
import { runTransient } from '../src/engine/transient';
import { pumpCurve, pumpHeadAt, pumpRatedQ, pumpTorqueAt, pumpTorqueQuadratic, omegaRated } from '../src/engine/hydraulics';
import { solveSteady } from '../src/engine/steady';
import { RHO, G, type Network, type Pump } from '../src/engine/types';

let ok = 0, bad = 0; const t = (what: string, pass: boolean, more = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); };
const N = +(process.env.ATTACK ?? 60); let ran = 0, wild = 0; const seen = new Set<string>(), t0 = Date.now();
for (let s = 1; s <= N && (s < 20 || Date.now() - t0 < 100000); s++) { const r = attack(s); if (r.skipped) continue; ran++; if (r.wild) wild++; r.tags.forEach((x) => seen.add(x)); if (r.hits.length) t(`system ${s} (${r.tags.join(' ')})`, false, r.hits.map((h) => `${h.rule}: ${h.got} > ${h.allowed} ${h.where}`).join('; ')); }
t(`${ran} random systems hold every rule`, ran >= 15 && !bad, `${wild} with vapour cavities or slams; ${seen.size} kinds of element and operation`);

// what the attack found and was mended: each stays mended
{ // several pumps that have stopped let water through when the suction stands above the discharge, as a single one does
  const pump = (id: string): Pump => ({ id, from: 'S', to: 'D', curve: [[0, 40], [0.2, 30], [0.3, 18]], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true });
  const net = { ...make(1).net, nodes: [{ id: 'W', kind: 'reservoir' as const, x: 0, y: 0, elev: 0, head: 20 }, { id: 'S', kind: 'junction' as const, x: 1, y: 0, elev: 0 }, { id: 'D', kind: 'junction' as const, x: 2, y: 0, elev: 0 }, { id: 'E', kind: 'reservoir' as const, x: 3, y: 0, elev: 0, head: 10 }], pipes: [{ id: 'a', from: 'W', to: 'S', length: 300, diameter: 0.5, roughness: 0.1, wavespeed: 1000 }, { id: 'b', from: 'D', to: 'E', length: 1500, diameter: 0.5, roughness: 0.1, wavespeed: 1000 }], valves: [], extraEvents: undefined };
  const run = (n: number, apart: boolean) => { const ids = Array.from({ length: n }, (_, k) => `P${k}`), pumps = ids.map(pump); if (apart) pumps.forEach((p, k) => { p.inertia += k * 1e-3; }); return runTransient({ ...net, pumps, event: { kind: 'pumpTrip', targets: ids, start: 1 }, settings: { ...net.settings, duration: 60, friction: 'DW', unsteadyFriction: false } }); };
  const a = run(3, false), b = run(3, true), qa = a.pumps.P0.flow, qb = b.pumps.P0.flow, k = qa.length - 1;
  t('stopped pumps side by side pass water like one pump', qa[k] > 0.02 && Math.abs(qa[k] - qb[k]) < 0.02 * qa[k] && Math.abs(a.nodeMin.D - b.nodeMin.D) < 0.1, `${(qa[k] * 1000).toFixed(1)} / ${(qb[k] * 1000).toFixed(1)} L/s each`);
}
{ // the impeller at rest and driven by the water, against the published complete characteristic of a radial pump (share of the rated head and torque)
  const p: Pump = { id: 'P', from: 'a', to: 'b', curve: [[0, 65], [0.2, 50], [0.3, 32]], efficiency: 0.82, speed: 1480, inertia: 5, checkValve: true, on: true }, c = pumpCurve(p), q = pumpRatedQ(p), h = c.h(q), T = pumpTorqueQuadratic(p), Tr = (RHO * G * q * h) / (0.82 * omegaRated(p)), tq = (x: number, a: number) => (T.ta * a * a + T.tb * a * x * q + T.tc * (x * q) ** 2) / Tr;
  // running down with the water still pushed through: no jump in speed or flow, no more head than the curve would promise, and the published torque
  const H = (x: number, w: number) => pumpHeadAt(c, x, w); let jump = 0; for (let w = 0.02; w < 1; w += 0.01) for (const x of [0.1, 0.2, 0.3, 0.4]) jump = Math.max(jump, Math.abs(H(x, w + 0.001) - H(x, w)) / h, Math.abs(H(x + 2e-4, w) - H(x, w)) / h);
  t('the head of a pump that runs down has no steps', jump < 0.01 && Math.abs(H(0.001, 1e-4) - H(0.001, 0)) < 0.01 && H(0.4, 1) === c.h(0.4), jump.toFixed(4));
  const one = pumpCurve({ ...p, curve: [[0.2, 50]] }); t('beyond the only point of its curve it follows the published characteristic', Math.abs(pumpHeadAt(one, 0.2, 0.5) / (0.25 * 50) - (-0.229)) < 0.05 && pumpHeadAt(one, 0.2, 0.5) < 0.25 * one.h(0.4) && Math.abs(pumpTorqueAt(T, q, 0.5) / (T.TR * 0.25) - 0.84) < 0.01, `${(pumpHeadAt(one, 0.2, 0.5) / 12.5).toFixed(3)}, ${(pumpTorqueAt(T, q, 0.5) / T.TR / 0.25).toFixed(3)}`);
  t('at the speed it ran at, also a reduced one, its own curve holds', Math.abs(pumpHeadAt(c, 0.29, 0.8, 0.8) - 0.64 * c.h(0.29 / 0.8)) < 1e-9 && pumpHeadAt(c, 0.29, 0.7, 0.8) < 0.49 * c.h(0.29 / 0.7));
  t('an impeller at rest takes 0.56 of the rated head at the rated flow', Math.abs(pumpHeadAt(c, q, 0) / h + 0.556) < 0.01);
  t('the torque is the rated one at the rated point', Math.abs(tq(1, 1) - 1) < 0.01);
  const pub: [number, number][] = [[1.56, 0.986], [2.19, 0.713], [3.41, -0.67], [6.96, -12.3]]; // flow over speed, torque over speed²
  t('beyond it the torque falls and turns round as published', pub.every(([x, y]) => Math.abs(tq(x * 0.2, 0.2) / 0.04 - y) < Math.max(0.3, 0.13 * Math.abs(y))), pub.map(([x, y]) => `${x}: ${(tq(x * 0.2, 0.2) / 0.04).toFixed(2)} / ${y}`).join(', '));
}
{ // water that starts to move from rest meets the friction of its flow, not the one it had at rest
  const net = make(1).net; const n = { ...net, nodes: [{ id: 'A', kind: 'reservoir' as const, x: 0, y: 0, elev: 0, head: 130 }, { id: 'B', kind: 'junction' as const, x: 1, y: 0, elev: 0 }, { id: 'C', kind: 'junction' as const, x: 2, y: 0, elev: 0 }, { id: 'E', kind: 'reservoir' as const, x: 3, y: 0, elev: 0, head: 10 }], pipes: [{ id: 'p', from: 'A', to: 'B', length: 1500, diameter: 0.4, roughness: 0.1, wavespeed: 1000 }, { id: 'q', from: 'C', to: 'E', length: 1500, diameter: 0.4, roughness: 0.1, wavespeed: 1000 }], pumps: [], valves: [{ id: 'V', from: 'B', to: 'C', diameter: 0.4, k0: 1, opening: 0 }], event: { kind: 'valveOpen' as const, targets: ['V'], start: 1, duration: 0.02, finalOpening: 1 }, extraEvents: undefined, settings: { ...net.settings, friction: 'DW' as const, duration: 40, unsteadyFriction: false } };
  const r = runTransient(n), share = Math.abs(r.balance!.error) / r.balance!.moved, Q0 = (9.80665 * 60 * Math.PI * 0.04) / 1000, q = [...r.valves.V.flow].filter((_, k) => r.times[k] > 1.05 && r.times[k] < 3.9), low = Math.min(...q) / Q0;
  t('a valve opening onto still water passes the flow of the wave at once', low > 0.96 && low < 1.001 && share < 1e-3, `at least ${(low * 100).toFixed(1)} % of g·ΔH·A/a until the wave comes back, balance ${(share * 100).toFixed(3)} %`);
}
{ // a line in which nothing can flow is a steady state too
  const j = (id: string, x: number, elev: number, head?: number, topInlet?: number) => ({ id, kind: head === undefined ? 'junction' as const : 'reservoir' as const, x, y: 0, elev, ...(head === undefined ? {} : { head, topInlet }) }), pipe = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 2.4, roughness: 0.5, wavespeed: 1000 });
  const n0 = { ...make(1).net, nodes: [j('S', 0, 106, 110), j('n', 1500, 74), j('v', 1501, 74), j('E', 2500, 105, 109.6, 110.14)], pipes: [pipe('a', 'S', 'n', 1500), pipe('b', 'v', 'E', 1000)], pumps: [], valves: [{ id: 'V', from: 'n', to: 'v', diameter: 2.4, k0: 5, opening: 1 }], event: { kind: 'none' as const, targets: [], start: 1 } }, s = solveSteady(n0);
  const still = runTransient(n0); t('and it stays still, with the water standing below the inlet', Math.max(...['n', 'v', 'E'].map((k) => still.nodeMax[k] - still.nodeMin[k])) < 0.01, `${(still.nodeMax.E - still.nodeMin.E).toFixed(3)} m`);
  t('a line in which nothing can flow has a steady state', s.converged && Math.abs(s.flows.get('a')!) < 1e-6, `${s.iterations} steps`);
}
{ // a controlled valve that is nearly shut does not hunt with the line: a change in the tenth digit must not change the answer
  const j = (id: string, x: number, head?: number) => ({ id, kind: head === undefined ? 'junction' as const : 'reservoir' as const, x, y: 0, elev: 0, ...(head === undefined ? {} : { head }) }), pipe = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.3, roughness: 0.05, wavespeed: 1000 });
  const high = (e: number) => Math.max(...runTransient({ name: 'prv', nodes: [j('R1', 0, 150), j('N', 1000), j('M', 1001), j('Q', 2000), j('R2', 2001, 10)], pipes: [pipe('P1', 'R1', 'N', 1000 * (1 + e)), pipe('P2', 'M', 'Q', 1000)], pumps: [],
    valves: [{ id: 'V', from: 'N', to: 'M', diameter: 0.3, k0: 0.5, opening: 1, control: { type: 'PRV', set: 60, active: true, responseTime: 3, strokeTime: 20 } }, { id: 'V2', from: 'Q', to: 'R2', diameter: 0.3, k0: 0.5, opening: 1, law: 'butterfly' }],
    event: { kind: 'valveClose', targets: ['V2'], start: 2, curve: [[0, 1], [150, 0.3], [270, 0.05], [300, 0]] }, settings: { ...make(1).net.settings, friction: 'DW', duration: 400, unsteadyFriction: false } }, { frames: 5000 }).nodeHead.M);
  const a = [0, 1e-9, 2e-9].map(high); t('a controlled valve that is nearly shut does not hunt with the line', Math.max(...a) - Math.min(...a) < 0.05 && Math.max(...a) < 72, a.map((x) => x.toFixed(2)).join(' / '));
}
{ // a network with many dead ends without flow settles in a few steps
  const j = (id: string, x: number, demand = 0) => ({ id, kind: 'junction' as const, x, y: 0, elev: 0, demand }), nodes: Network['nodes'] = [{ id: 'R', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 80 }], pipes: Network['pipes'] = [], pipe = (from: string, to: string, d: number) => pipes.push({ id: `p${pipes.length}`, from, to, length: 100, diameter: d, roughness: 130, wavespeed: 1000 });
  for (let i = 0; i < 40; i++) { nodes.push(j(`m${i}`, i), j(`a${i}`, i, i % 3 ? 0 : 0.004), j(`b${i}`, i)); pipe(i ? `m${i - 1}` : 'R', `m${i}`, 0.5); pipe(`m${i}`, `a${i}`, 0.18); pipe(`a${i}`, `b${i}`, 0.13); if (i) pipe(`b${i - 1}`, `b${i}`, 0.18); }
  const s = solveSteady({ ...make(1).net, nodes, pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: { ...make(1).net.settings, friction: 'HW' } }); t('loops and dead ends with next to no flow settle', s.converged && s.iterations < 40, `${s.iterations} steps`);
}
{ // every valve around a point shuts at the same moment: its head depends on nothing any more, and the run has to go on
  const n = cut(make(80179).net, 80179), r = runTransient(n); t('a point closed in between shut valves does not empty the run', r.ok && Object.values(r.nodeMin).every(Number.isFinite) && Object.values(r.nodeMax).every(Number.isFinite), `${r.nodeMin.d.toFixed(1)} m`);
}
{ // a vessel between two valves that are both shut gets no water from anywhere
  const n = make(95224).net, r = runTransient(n), b = r.balance!; t('a vessel closed in between shut valves keeps its water', Math.abs(b.error) < 0.002 * b.moved, `${(1000 * b.error).toFixed(1)} L of ${b.moved.toFixed(1)} m³`);
}
{ // a vessel joined without any loss is the same vessel in the second calculation
  const j = (id: string, elev: number, more = {}) => ({ id, kind: 'junction' as const, x: 0, y: 0, elev, ...more }), pipe = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.3, roughness: 130, wavespeed: 1000, pressureClass: 200 });
  const n: Network = { name: 'v', nodes: [{ id: 'R', kind: 'reservoir', x: 0, y: 0, elev: 60, head: 80 }, j('V', 5, { vessel: { volume: 4, gasVolume: 1.6, gasInput: 'volume', n: 1.2, connDiameter: 0.3, kIn: 0, kOut: 0 } }), j('J', 0), j('K', 0), { id: 'E', kind: 'reservoir', x: 0, y: 0, elev: 60, head: 70 }],
    pipes: [pipe('a', 'R', 'V', 1000), pipe('b', 'V', 'J', 500), pipe('c', 'K', 'E', 100)], pumps: [], valves: [{ id: 'X', from: 'J', to: 'K', diameter: 0.3, k0: 0.2, opening: 1 }], event: { kind: 'valveClose', targets: ['X'], start: 1, duration: 3 }, settings: { ...make(1).net.settings, friction: 'HW', duration: 40, unsteadyFriction: false } };
  const st = solveSteady(n), r = runTransient(n, { steady: st, dtMax: 0.02 }), q = secondRun(n, st, { duration: 40, dt: r.dt })!; t('a vessel joined without loss: both calculations agree', Math.abs(r.nodeMax.V - q.nodeMax.V) < 1, `${r.nodeMax.V.toFixed(1)} / ${q.nodeMax.V.toFixed(1)} m`);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
