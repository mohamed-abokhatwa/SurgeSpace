// A pump that has stopped: after its check valve has shut once, water may be drawn through it again, or nothing passes. Both are
// calculated where it matters, by both calculations, and the worse is shown.
import { defaultSettings, type Network } from '../src/engine/types';
import { runSettled, runTransient } from '../src/engine/transient';
import { runChecked } from '../src/engine/accuracy';
import { extremes } from '../src/engine/envelope';
import { designChecks } from '../src/engine/results';
import { solveSteady } from '../src/engine/steady';
import { verify } from '../src/verify/trust';
import { secondRun } from '../src/verify/second';

let pass = 0, fail = 0; const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); if (ok) pass++; else fail++; };
/** A flooded pump, an anticipation valve behind it that empties the line for a while, and a tank 50 m higher. */
const main = (o: Partial<Network['settings']> = {}, event: Network['event'] = { kind: 'pumpTrip', targets: ['P'], start: 2 }): Network => ({
  nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 5 }, { id: 'A', kind: 'junction', x: 40, y: 0, elev: 2 }, { id: 'B', kind: 'junction', x: 41, y: 0, elev: 2, sav: { diameter: 0.25, cd: 0.57, lowSet: 35, again: 'never', openTime: 2, holdTime: 5, closeTime: 20 } as never }, { id: 'C', kind: 'junction', x: 3040, y: 0, elev: 12 }, { id: 'D', kind: 'junction', x: 4040, y: 0, elev: 22 }, { id: 'T', kind: 'reservoir', x: 5040, y: 0, elev: 51, head: 55 }],
  pipes: [['s', 'S', 'A', 40], ['a', 'B', 'C', 3000], ['b', 'C', 'D', 1000], ['c', 'D', 'T', 1000]].map(([id, from, to, length]) => ({ id, from, to, length, diameter: 0.5, wavespeed: 1000, roughness: 130, pn: 25 })) as never,
  pumps: [{ id: 'P', from: 'A', to: 'B', curve: [[0, 82], [0.22, 62], [0.33, 37]], efficiency: 0.8, speed: 1480, inertia: 15, checkValve: true, on: true }], valves: [], event, settings: { ...defaultSettings(), friction: 'HW', duration: 90, runLength: 'fixed', accuracy: 'standard', ...o },
}) as unknown as Network;
const at = (r: ReturnType<typeof runTransient>, ti: number, a: string) => r.nodeHead[a][r.times.findIndex((x) => x >= ti)];

const open = runTransient(main(), { stay: false }), shut = runTransient(main(), { stay: true }), a = extremes(open), b = extremes(shut);
t('water is drawn through the stopped pump when its valve may open again', open.stopped!.passed > 0.05, `${(open.stopped!.passed * 1000).toFixed(0)} L`);
t('nothing passes when it stays shut', shut.stopped!.passed === 0);
{ const i = open.times.findIndex((x) => x > 30), from = Array.from(open.pumps.P.flow).slice(i), held = Array.from(shut.pumps.P.flow).slice(shut.times.findIndex((x) => x > 30)); t('the pump flow says the same', Math.max(...from) > 0.005 && Math.max(...held.map(Math.abs)) < 1e-9, `${(1000 * Math.max(...from)).toFixed(0)} and ${(1000 * Math.max(...held.map(Math.abs))).toFixed(1)} L/s`); }
t('until the valve has shut for the first time the two are the same run', Math.abs(at(open, 8, 'B') - at(shut, 8, 'B')) < 1e-6);
const r = runSettled(main(), { envelopeOnly: true });
t('by itself the program runs both and holds the worse at every point', !!r.stopped?.shown && r.envelopes.every((e, k) => e.hMax.every((h, i) => h >= Math.max(open.envelopes[k].hMax[i], shut.envelopes[k].hMax[i]) - 1e-6) && e.hMin.every((h, i) => h <= Math.min(open.envelopes[k].hMin[i], shut.envelopes[k].hMin[i]) + 1e-6)), `${a.high.toFixed(1)}/${a.low.toFixed(1)} and ${b.high.toFixed(1)}/${b.low.toFixed(1)} m`);
t('the run shown is the one with the worse pressure', r.stopped!.shown === (b.low < a.low - 0.05 || (b.low < a.low + 0.05 && b.high > a.high) ? 'shut' : 'passes'), r.stopped!.shown);
t('the project can choose one of them', runSettled(main({ stoppedPump: 'passes' }), { envelopeOnly: true }).stopped!.shown === undefined && Math.abs(extremes(runSettled(main({ stoppedPump: 'shut' }), { envelopeOnly: true })).high - b.high) < 1e-6);
{ const c = runChecked(main(), { frames: 50 }), d = designChecks(main(), c); t('the results say that both were run, with the pressures of each', !!c.stopped?.passes && d.some((x) => /drawn through the stopped pumps/.test(x.title) && /both ways/.test(x.detail ?? ''))); }
{ const n = main(), st = solveSteady(n), run = (stay: boolean) => secondRun(n, st, { duration: 60, dt: 0.02, stay })!, p = run(false), q = run(true);
  const gap = (x: ReturnType<typeof run>, y: typeof open) => { let u = 0, c = 0; for (const e of y.envelopes) { const w = x.pipes[e.id], N = w.max.length, L = e.s[e.s.length - 1]; for (let k = 0; k < N; k++) { const i = Math.round((((k + 0.5) / N) * L) / L * (e.s.length - 1)); u += Math.abs(w.max[k] - e.hMax[i]) + Math.abs(w.min[k] - e.hMin[i]); c++; } } return u / c; };
  const right = gap(p, open) + gap(q, shut), crossed = gap(p, shut) + gap(q, open); t('the second calculation tells the two ways apart as the first does', right < 0.7 * crossed, `${right.toFixed(1)} against ${crossed.toFixed(1)} m`);
  const v = verify(n, r); t('the verification covers both', !!v.second && !v.lines.some((l) => /did not finish/.test(l.text)), v.lines.map((l) => l.text).join('; ').slice(0, 160)); }
{ // a pump that runs again lets water through again
  const n = main({ stoppedPump: 'shut' }, { kind: 'pumpTrip', targets: ['P'], start: 2, pumpMode: 'speed', curve: [[0, 1], [3, 0], [50, 0], [55, 1], [500, 1]] } as never), x = runTransient(n); t('a pump that is started again lets water through again', x.pumps.P.flow[x.times.findIndex((q) => q > 80)] > 0.1, `${(1000 * x.pumps.P.flow[x.times.findIndex((q) => q > 80)]).toFixed(0)} L/s`); }
{ const n = main(); n.nodes = n.nodes.map((x) => ({ ...x, sav: undefined })); n.nodes[0] = { ...n.nodes[0], head: -3 } as never; const x = runSettled(n, { envelopeOnly: true }); t('where no water is drawn through the pump one run is enough', x.stopped?.shown === undefined, JSON.stringify(x.stopped)); }
{ // a source that stands above the town goes on feeding it through the stopped pump: that is the supply, not the surge
  const n = { ...main(), nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 30, head: 35 }, { id: 'A', kind: 'junction', x: 40, y: 0, elev: 2 }, { id: 'B', kind: 'junction', x: 41, y: 0, elev: 2 }, { id: 'C', kind: 'junction', x: 1041, y: 0, elev: 3, demand: 0.05 }, { id: 'D', kind: 'junction', x: 2041, y: 0, elev: 2, demand: 0.03 }], pipes: main().pipes.slice(0, 3).map((p, i) => ({ ...p, from: ['S', 'B', 'C'][i], to: ['A', 'C', 'D'][i], length: [40, 1000, 1000][i] })) } as unknown as Network, x = runSettled(n, { envelopeOnly: true });
  t('gravity supply through a stopped pump is recognised, and not cut off', x.stopped?.fed === true && x.stopped.shown === undefined && designChecks(n, x).some((c) => /fed by gravity/.test(c.title)), JSON.stringify(x.stopped)); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
