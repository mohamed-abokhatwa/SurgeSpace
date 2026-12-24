// Valve closures paused by a pressure (altitude valves with a limiting pilot), operations started by a pressure, water
// surfaces that move, pump curves of many points.
import { runTransient } from '../src/engine/transient';
import { dutyIndex, pumpRatedQ } from '../src/engine/hydraulics';
import { designChecks } from '../src/engine/results';
import { shortestClosing } from '../src/app/closing';
import { isLine, studyBase, studyBranch, studyBranches, studyFinish, flagGoverning } from '../src/app/autopilot/protect';
import { standardScenarios } from '../src/app/autopilot/scenarios';
import { defaultSettings, type Network } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${typeof info === 'string' ? info : JSON.stringify(info)})`}`); ok ? pass++ : fail++; };
const pipe = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.6, roughness: 0.1, wavespeed: 1000, pressureClass: 100 });
const line = (over: Partial<Network> = {}): Network => ({
  name: 'line', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 5 }, { id: 'a', kind: 'junction', x: 10, y: 0, elev: 0 }, { id: 'b', kind: 'junction', x: 20, y: 0, elev: 0 }, { id: 'c', kind: 'junction', x: 6000, y: 0, elev: 20 }, { id: 'd', kind: 'junction', x: 6010, y: 0, elev: 20 }, { id: 'T', kind: 'reservoir', x: 6020, y: 0, elev: 20, head: 28 }],
  pipes: [pipe('p0', 'S', 'a', 10), pipe('p1', 'b', 'c', 6000), pipe('p2', 'd', 'T', 10)],
  pumps: [{ id: 'P', from: 'a', to: 'b', curve: [[0, 90], [0.1, 88], [0.2, 83], [0.3, 74], [0.4, 60], [0.5, 40]], bepFlow: 0.33, efficiency: 0.85, speed: 1480, inertia: 30, checkValve: true, on: true }],
  valves: [{ id: 'V', from: 'c', to: 'd', diameter: 0.6, k0: 5, opening: 1, law: 'butterfly' }],
  event: { kind: 'valveClose', targets: ['V'], start: 1, duration: 60, finalOpening: 0 }, settings: { ...defaultSettings(), duration: 150, runLength: 'fixed', maxAdjust: 0.05 }, ...over } as Network);
const hi = (n: Network, r: ReturnType<typeof runTransient>) => r.nodeMax.c - 20;

const free = line(), r0 = runTransient(free, {}), held = line({ event: { ...free.event, hold: 30 } }), r1 = runTransient(held, {}), a = r1.acted?.[0], end = r1.valves.V.opening.at(-1)!;
t('without a pilot the valve shuts and the pressure goes far up', r0.valves.V.opening.at(-1)! < 1e-6 && hi(free, r0) > 60 && !r0.acted, hi(free, r0));
t('the pilot pauses the closure where the pressure in front reaches its setting', a?.kind === 'paused' && Math.abs(a.pressure - 30) < 2 && end > 0, a);
t('the pressure then stays far lower', hi(held, r1) < hi(free, r0) - 15, [hi(held, r1), hi(free, r0)]);
t('the results say so', designChecks(held, r1).some((c) => /paused by its pilot/.test(c.title)));
const never = runTransient(line({ event: { ...free.event, hold: 500 } }), {});
t('a pilot that is never reached changes nothing', !never.acted && Math.abs(never.nodeMax.c - r0.nodeMax.c) < 1e-9);

const stop = line({ extraEvents: [{ kind: 'pumpTrip', targets: ['P'], start: 0, when: { node: 'b', above: 75, delay: 5 } }] }), r2 = runTransient(stop, {}), s = r2.acted?.find((x) => x.kind === 'started');
t('the pump is stopped by the pressure at its discharge, after the delay', !!s && s.time > 6 && r2.pumps.P.speed.at(-1)! < 0.5 * r2.pumps.P.speed[0], s);
const same = r2.nodeHead.b.findIndex((h, k) => Math.abs(h - r0.nodeHead.b[k]) > 1e-6);
t('before that nothing differs', !!s && same > 0 && r2.times[same] >= s.time - 0.5, [r2.times[same], s?.time]);
const calm = runTransient(line({ event: { kind: 'pumpTrip', targets: ['P'], start: 0, when: { node: 'b', above: 500 } } }), {});
t('a pressure that never comes starts nothing', !calm.acted && Math.abs(calm.nodeMax.b - calm.nodeMin.b) < 0.5);
const auto = runTransient(line({ event: { ...free.event, hold: 30 }, settings: { ...free.settings, runLength: 'auto', duration: 20 } }), {}, { min: 20, max: 1200, ms: 20000 } as never);
t('the automatic run length ends with a paused valve', (auto.settle?.duration ?? auto.times.at(-1)!) < 1200);

const c = shortestClosing(line({ pipes: free.pipes.map((p) => ({ ...p, pressureClass: 78 })) }), 'T', [], 'butterfly');
t('no closing time is safe against running pumps: a pilot setting is found instead', c?.time === null && !!c.pilot && c.pilot.maxP <= 78 && c.pilot.shut < 1, c && [c.time, c.pilot]);

const riser = line({ event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, nodes: free.nodes.map((n) => (n.id === 'T' ? { ...n, surface: { diameter: 0.8, bottom: 20, top: 28 } } : n)) }), r3 = runTransient(riser, {}), r4 = runTransient(line({ event: { kind: 'pumpTrip', targets: ['P'], start: 1 } }), {});
t('the water in a standpipe falls when the flow turns, and never above its rim or below its foot', r3.nodeMin.T < 27.9 && r3.nodeMin.T >= 20 && r3.nodeMax.T <= 28 + 1e-9 && r4.nodeMin.T === 28, [r3.nodeMin.T, r4.nodeMin.T]);

// one operation after another on the same pump
const again = line({ event: { kind: 'pumpTrip', targets: ['P'], start: 5 }, extraEvents: [{ kind: 'pumpTrip', pumpMode: 'start', targets: ['P'], start: 60, duration: 5 }] }), r5 = runTransient(again, {}), at = (x: number) => r5.pumps.P.speed[r5.times.findIndex((q) => q >= x)];
t('a pump stops and starts again', at(4) > 0.99 && at(55) < 0.6 && at(70) > 0.99 && r5.pumps.P.flow.at(-1)! > 0.8 * r5.pumps.P.flow[0], [at(4), at(55), at(70)]);
const pair = line({ pumps: [{ ...free.pumps[0], id: 'P' }, { ...free.pumps[0], id: 'P2' }], event: { kind: 'pumpTrip', targets: ['P'], start: 2 }, extraEvents: [{ kind: 'pumpTrip', targets: ['P2'], start: 40 }] }), r6 = runTransient(pair, {}), when = (id: string) => r6.times[r6.pumps[id].speed.findIndex((v) => v < 0.99)];
t('two identical pumps that stop at different times do so', when('P') < 4 && when('P2') > 39 && when('P2') < 43, [when('P'), when('P2')]);

const P = free.pumps[0];
t('the duty of a long pump curve is the point nearest its best efficiency', dutyIndex(P) === 3 && pumpRatedQ(P) === 0.33 && dutyIndex({ curve: [[0, 9], [1, 7], [2, 3]] }) === 1 && dutyIndex({ curve: [[1, 7]] }) === 0);
// a long main over a hill, drawn in many pieces: a vessel at the pumps and a one-way tank on the hill
{
  const N = 80, z = (k: number) => (k < 40 ? 10 + k * 0.9 : k < 44 ? 46 : 46 - (k - 43) * 0.55), nodes: Network['nodes'] = [{ id: 'L', kind: 'reservoir', x: -20, y: 0, elev: 8, head: 14 }, { id: 'u', kind: 'junction', x: -10, y: 0, elev: 10 }, ...Array.from({ length: N }, (_, k) => ({ id: `n${k}`, kind: 'junction' as const, x: k * 150, y: 0, elev: z(k) })), { id: 'E', kind: 'reservoir', x: N * 150, y: 0, elev: 44, head: 50 }];
  const p = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.5, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
  const main: Network = { name: 'hill', nodes, pipes: [p('s', 'L', 'u', 10), ...Array.from({ length: N - 1 }, (_, k) => p(`q${k}`, `n${k}`, `n${k + 1}`, 150)), p('e', `n${N - 1}`, 'E', 150)], pumps: [{ id: 'P', from: 'u', to: 'n0', curve: [[0, 95], [0.25, 78], [0.36, 50]], efficiency: 0.82, speed: 1480, inertia: 12, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, settings: { ...defaultSettings(), duration: 40, maxAdjust: 0.1, rigidTravel: 0.1 } } as Network;
  t('a main drawn in many pieces is still one line', isLine(main) && !isLine({ ...main, pipes: [...main.pipes, p('loop', 'n10', 'n50', 6000)] }) && !isLine({ ...main, nodes: [...nodes, { id: 'far', kind: 'junction', x: 0, y: 900, elev: 10 }], pipes: [...main.pipes, p('arm', 'n30', 'far', 3000)] }));
  let sc = standardScenarios(main); const base = studyBase(main, sc); sc = flagGoverning(sc, base);
  t('it falls to vapour on the hill, and the vessel with one-way tanks is tried', base.some((b) => b.minP < -9) && studyBranches(main, sc, base).includes('vesselFeed'), base.map((b) => +b.minP.toFixed(1)));
  const o = studyBranch(main, sc, base, 'vesselFeed'), tank = o[0]?.net.nodes.find((n) => n.tank), k = Number(tank?.id.slice(1));
  t('the tank stands on the hill and the design holds', !!o[0]?.pass && k >= 34 && k <= 46 && !!tank?.tank?.oneWay, o[0] && [o[0].items.map((i) => `${i.what} ${i.qty}`), o[0].results.map((r) => +r.minP.toFixed(2))]);
  // an operation that breaks the class whatever is built is no failure of the protection
  const shut = { id: 'vc-X', name: 'Closure of X', why: '', events: [{ kind: 'valveClose' as const, targets: ['X'], start: 1, duration: 10 }], duration: 40 }, hard = { ...base[0], id: 'vc-X', name: 'Closure of X', minP: 5, maxP: 220, maxRatio: 1.4, cavity: 0, pass: false, fails: ['Maximum pressure exceeds the pipe class'] };
  const st = studyFinish(main, [...sc, shut], [...base, hard], [{ ...o[0], pass: false, results: [...o[0].results, hard] }]);
  t('such an operation is listed as needing a rule instead', st.operate?.[0]?.name === 'Closure of X' && !!st.options[0].pass, [st.operate, st.options.map((x) => [x.name, x.pass])]);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
