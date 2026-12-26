// Air beside an air valve: the water surface that goes down the pipe, the velocity that carries air off, and runs in which the air moves.
import { airCheck, airWhatIf, holdingVelocity } from '../src/engine/airMove';
import { solveSteady } from '../src/engine/steady';
import { airSpeed, runTransient } from '../src/engine/transient';
import { G, HB, area, defaultSettings, type AirValve, type Network, type Settings } from '../src/engine/types';
import { secondRun } from '../src/verify/second';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${typeof info === 'string' ? info : JSON.stringify(info)})`}`); };
const set = (s: Partial<Settings>): Settings => ({ ...defaultSettings(), friction: 'DW', runLength: 'fixed', unsteadyFriction: false, ...s });
const pipe = (id: string, from: string, to: string, length: number, diameter = 0.5, profile?: { s: number; z: number }[]) => ({ id, from, to, length, diameter, roughness: 0.1, wavespeed: 1000, pressureClass: 160, ...(profile ? { profile } : {}) });

// ── a valve shuts at a crest, and the column below it runs down to the level of the lower tank ──
const crest = (o: { air?: Settings['airFront']; T?: number; pieces?: number } = {}): Network => {
  const N = o.pieces ?? 1, cut = Array.from({ length: N }, (_, k) => (1000 * (k + 1)) / N), z = (s: number) => Math.max(20, 60 - 0.05 * s);
  return { name: 'crest', nodes: [{ id: 'T', kind: 'reservoir', x: 0, y: 0, elev: 70, head: 80 }, { id: 'M', kind: 'junction', x: 1, y: 0, elev: 60 }, { id: 'C', kind: 'junction', x: 2, y: 0, elev: 60, airValve: { inDiameter: 0.3, outDiameter: 0.3, type: 'double' } }, ...cut.slice(0, -1).map((s, k) => ({ id: `J${k}`, kind: 'junction' as const, x: 3 + k, y: 0, elev: z(s) })), { id: 'R', kind: 'reservoir', x: 99, y: 0, elev: 20, head: 40 }],
    pumps: [], valves: [{ id: 'V', from: 'M', to: 'C', diameter: 0.5, k0: 0.5, opening: 1 }], pipes: [pipe('A', 'T', 'M', 200), ...cut.map((_, k) => pipe(`P${k}`, k ? `J${k - 1}` : 'C', k === N - 1 ? 'R' : `J${k}`, 1000 / N, 0.5, N === 1 ? [{ s: 800, z: 20 }] : undefined))],
    event: { kind: 'valveClose', targets: ['V'], start: 1, duration: 5 }, settings: set({ duration: o.T ?? 900, airFront: o.air }) };
};
const A = area(0.5);
{
  const n = crest(), r = runTransient(n, { frames: 9000 }), a = r.airValves.C, x = Array.from(a.air, (v) => v / A), end = x[x.length - 1], leg = a.legs![0];
  t('the water comes to rest at the level of the lower tank', Math.abs(60 - 0.05 * end - 40) < 0.4, `${(60 - 0.05 * end).toFixed(2)} m, tank 40 m`);
  t('its farthest reach and level are told', Math.abs(leg.reach - Math.max(...x)) < 0.5 && Math.abs(leg.drop - 0.05 * leg.reach) < 0.01 && leg.toward === 'R', leg);
  // a rigid column, worked out here: it starts from the run 20 s after the closure and must stay with it
  const f = (V: number) => { const Re = Math.max((Math.abs(V) * 0.5) / 1.004e-6, 1); if (Re < 2000) return 64 / Re; let q = 7; for (let k = 0; k < 30; k++) q = -2 * Math.log10(1e-4 / 3.7 / 0.5 + (2.51 * q) / Re); return 1 / q / q; };
  const k0 = r.times.findIndex((s) => s >= 20); let X = x[k0], V = (x[k0 + 1] - x[k0 - 1]) / (r.times[k0 + 1] - r.times[k0 - 1]), s = r.times[k0], k = k0, worst = 0; const dt = 0.002;
  while (s < 898) { V += (G / (1000 - X)) * (60 - 0.05 * X - 40 - (f(V) * (1000 - X)) / 0.5 / (2 * G) * V * Math.abs(V)) * dt; X += V * dt; s += dt; while (k < x.length - 1 && r.times[k] < s) k++; worst = Math.max(worst, Math.abs(x[k] - X)); }
  t('its swing is that of a rigid column of the length that is left', worst < 0.005 * leg.reach, `at most ${worst.toFixed(2)} m of ${leg.reach.toFixed(0)} m apart over 900 s`);
  t('no water is lost or made', Math.abs(r.balance!.error) < 1e-3 * r.balance!.moved, `${(1000 * r.balance!.error).toFixed(2)} L of ${r.balance!.moved.toFixed(0)} m³`);
  const old = runTransient(crest({ air: 'valve' })), ran = old.airValves.C.air[old.airValves.C.air.length - 1] / A; t('with the air at the valve the water would never stop', ran > 1000, `${ran.toFixed(0)} m of a pipe of 1000 m`);
  const m = crest({ T: 300 }), q = runTransient(m), b = secondRun(m, solveSteady(m) as never, { duration: 300, dt: q.dt })!, e = q.envelopes.find((y) => y.id === 'P0')!; let gap = 0; const N = b.pipes.P0.max.length;
  for (let c = 0; c < N; c++) { const y = ((c + 0.5) / N) * 1000; let i = 1; while (e.s[i] < y) i++; const w = (y - e.s[i - 1]) / (e.s[i] - e.s[i - 1]), at = (v: ArrayLike<number>) => v[i - 1] + w * (v[i] - v[i - 1]); gap = Math.max(gap, Math.abs(at(e.hMax) - b.pipes.P0.max[c]), Math.abs(at(e.hMin) - b.pipes.P0.min[c])); }
  t('the second calculation follows it too', gap < 1.5, `every point within ${gap.toFixed(2)} m`);
  const p = runTransient(crest({ pieces: 25, T: 300 })), one = runTransient(crest({ T: 300 })); t('a line drawn in 25 pieces gives the same: the surface goes past the joints', Math.abs(p.airValves.C.maxAir / one.airValves.C.maxAir - 1) < 0.005 && !p.airValves.C.legs![0].kept, `${p.airValves.C.maxAir.toFixed(2)} and ${one.airValves.C.maxAir.toFixed(2)} m³`);
}
// ── a summit with a slope on either side, a pump that stops ──
const hill = (Q: number, valve: Partial<AirValve> = {}, o: { sag?: number; start?: boolean; duration?: number; side?: boolean } = {}): Network => ({
  name: 'hill', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 5 }, { id: 'a', kind: 'junction', x: 1, y: 0, elev: 0 }, { id: 'b', kind: 'junction', x: 2, y: 0, elev: 0 }, { id: 'C', kind: 'junction', x: 3, y: 0, elev: 30, airValve: { inDiameter: 0.15, outDiameter: 0.15, type: 'double', ...valve } }, { id: 'D', kind: 'junction', x: 4, y: 0, elev: o.side ? 34 : o.sag ?? 15 }, { id: 'E', kind: 'reservoir', x: 5, y: 0, elev: 30, head: 35 }],
  pumps: [{ id: 'P', from: 'a', to: 'b', curve: [[0, 75], [Q, 55], [1.5 * Q, 35]], efficiency: 0.8, speed: 1480, inertia: 4, checkValve: true, on: true }], valves: [], pipes: [pipe('A', 'S', 'a', 10, 0.4), pipe('B', 'b', 'C', 1500, 0.4), pipe('F', 'C', 'D', 600, 0.4), pipe('H', 'D', 'E', 800, 0.4)],
  event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, ...(o.start ? { extraEvents: [{ kind: 'pumpTrip' as const, pumpMode: 'start' as const, targets: ['P'], start: 150, duration: 10 }] } : {}), settings: set({ duration: o.duration ?? 150 }) });
{
  const n = hill(0.25), r = runTransient(n, { dtMax: 0.01 }), a = r.airValves.C, b = secondRun(n, solveSteady(n) as never, { duration: 150, dt: r.dt })!;
  t('air on both sides of a summit, in both calculations', a.legs!.length === 2 && a.maxAir > 0.5 && ['b', 'C', 'D'].every((id) => Math.abs(r.nodeMin[id] - b.nodeMin[id]) < 3 && Math.abs(r.nodeMax[id] - b.nodeMax[id]) < 1.5), ['b', 'C', 'D'].map((id) => `${id} ${r.nodeMin[id].toFixed(1)}/${b.nodeMin[id].toFixed(1)} ${r.nodeMax[id].toFixed(1)}/${b.nodeMax[id].toFixed(1)}`).join(', '));
  t('and no water is lost or made', Math.abs(r.balance!.error) < 2e-3 * r.balance!.moved, `${(1000 * r.balance!.error).toFixed(2)} L of ${r.balance!.moved.toFixed(1)} m³`);
}
// ── the velocity that carries air off ──
{
  const g = Math.sqrt(G * 0.6); t('the published velocity', Math.abs(holdingVelocity(0.6, 0.1, 1) - (0.61 + 0.56 * Math.sqrt(0.1)) * g) < 1e-9 && Math.abs(holdingVelocity(0.6, 0, 0.001) - 0.45 * g) < 1e-9, `${holdingVelocity(0.6, 0.1, 1).toFixed(2)} m/s in 600 mm at 10 %`);
  t('air goes up with the water, stays in slow water that flows down, and is carried by fast water', airSpeed(1, 0.05, 0.4) > 1 && airSpeed(1.35, -0.02, 0.4) === 0 && airSpeed(2, -0.02, 0.4) > 0.3 && airSpeed(-1, 0, 0.4) === 0 && airSpeed(0, 0.05, 0.4) > 0 && airSpeed(0, -0.05, 0.4) < 0 && airSpeed(-2, 0.02, 0.4) === -airSpeed(2, -0.02, 0.4));
  const of = (n: Network) => airCheck(n, runTransient(n))[0], fast = of(hill(0.25, { outDiameter: 0.003 })), slow = of(hill(0.1, { outDiameter: 0.003 })), side = of(hill(0.25, { outDiameter: 0.003 }, { side: true }));
  t('fast design flow carries the air to the end of the line', fast.fate === 'carried' && fast.to === 'E' && fast.velocity > fast.holding && fast.left > 0.01, `${fast.velocity.toFixed(2)} > ${fast.holding.toFixed(2)} m/s, to ${fast.to}`);
  t('slow design flow leaves it at the valve', slow.fate === 'stays' && slow.velocity < slow.holding, `${slow.velocity.toFixed(2)} < ${slow.holding.toFixed(2)} m/s`);
  t('from a valve below the high point the air goes on up', !side || side.fate === 'rises', side?.fate ?? 'took no air');
  t('air left on the slope takes no more head than the slope is high', fast.headLoss > 0 && fast.headLoss <= 15);
}
// ── runs in which the air moves ──
{
  const shut = hill(0.25, { type: 'vacuumBreaker' }, { start: true, duration: 600 }), r = runTransient(shut, { airMoves: 1, frames: 3000 }), c = r.carried!, all = c.rest.reduce((q, x) => q + x.volume, 0) + Object.values(c.out).reduce((q, x) => q + x, 0);
  let came = 0, last = 0; for (const m of r.airValves.C.mass) { if (m > last) came += m - last; last = m; } came = (came * 287.1 * 293.15) / (998.2 * G * HB);
  t('air is neither lost nor made on its way', all > 0.9 * came - 0.05 && all > 0.5, `${all.toFixed(2)} m³ found, about ${came.toFixed(2)} m³ came in`);
  t('water neither', Math.abs(r.balance!.error) < 1e-3 * r.balance!.moved, `${(1000 * r.balance!.error).toFixed(2)} L of ${r.balance!.moved.toFixed(0)} m³`);
  t('the restart carries it down the far side', !!c.rest.length && c.rest.every((x) => x.node !== 'C' || x.volume < 0.05), c.rest.slice(0, 3));
  const still = runTransient(hill(0.25, { type: 'vacuumBreaker' }, { duration: 60 }), { airMoves: 1 }); t('while nothing flows it stays at the summit', still.carried!.rest[0]?.node === 'C' || /^[BF]$/.test(still.carried!.rest[0]?.pipe ?? ''), still.carried!.rest.slice(0, 2));
  const base = hill(0.25, { outDiameter: 0.003 }), b0 = runTransient(base), w = airWhatIf(base, { duration: 150, dt: b0.dt }, { restart: 150 });
  t('the what-if: the run, two with moving air, and three with the pumps started again', w.runs.length === 6 && w.restart?.pumps[0] === 'P' && w.runs.every((x) => Number.isFinite(x.maxPressure) && x.minPressure > -10.2), w.runs.map((x) => `${x.maxPressure.toFixed(0)}/${x.minPressure.toFixed(1)}`).join(' '));
  t('and the first of them is the run itself', Math.abs(w.runs[0].maxPressure - Math.max(...b0.envelopes.flatMap((e) => Array.from(e.hMax, (h, i) => h - e.z[i])))) < 0.5);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
