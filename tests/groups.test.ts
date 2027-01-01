// Pump groups (several equal pumps drawn as one, with or without a drive that holds a set point) and Manning friction, each against
// the same system written out the long way.
import { defaultSettings, type Network, type Pump, type TransientEvent } from '../src/engine/types';
import { solveSteady } from '../src/engine/steady'; import { runTransient } from '../src/engine/transient'; import { secondRun } from '../src/verify/second';
import { manningF, pipeR, pumpCurve } from '../src/engine/hydraulics'; import { restId } from '../src/engine/prepare'; import { fillStart, typedStart } from '../src/engine/typed';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${info})`}`); };
const pump = (id: string, x: Partial<Pump> = {}): Pump => ({ id, from: 'u', to: 'd', curve: [[0, 80], [0.05, 60], [0.08, 38]], efficiency: 0.8, speed: 1480, inertia: 1.5, checkValve: true, on: true, ...x });
const main = (pumps: Pump[], event: TransientEvent, end = 40, extra: Partial<Network['settings']> = {}): Network => ({
  name: 't', pumps, valves: [], event,
  nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 5 }, { id: 'u', kind: 'junction', x: 1, y: 0, elev: 0 }, { id: 'd', kind: 'junction', x: 2, y: 0, elev: 0 }, { id: 'm', kind: 'junction', x: 3, y: 0, elev: 10, demand: 0.01 }, { id: 'E', kind: 'reservoir', x: 4, y: 0, elev: end - 5, head: end }],
  pipes: [{ id: 's', from: 'S', to: 'u', length: 20, diameter: 0.5, roughness: 0.1, wavespeed: 1000 }, { id: 'a', from: 'd', to: 'm', length: 900, diameter: 0.4, roughness: 0.1, wavespeed: 1000 }, { id: 'b', from: 'm', to: 'E', length: 700, diameter: 0.4, roughness: 0.1, wavespeed: 1000 }],
  settings: { ...defaultSettings(), duration: 40, runLength: 'fixed', ...extra },
});
const far = (a: Record<string, number>, b: Record<string, number>, ids = ['u', 'd', 'm']) => Math.max(...ids.map((i) => Math.abs(a[i] - b[i])));
{
  const trip: TransientEvent = { kind: 'pumpTrip', targets: ['P'], start: 1 }, one = main([pump('P', { group: { units: 3 } })], trip), three = main(['P1', 'P2', 'P3'].map((i) => pump(i)), { ...trip, targets: ['P1', 'P2', 'P3'] });
  const s1 = solveSteady(one), s3 = solveSteady(three), q3 = ['P1', 'P2', 'P3'].reduce((a, i) => a + s3.flows.get(i)!, 0);
  t('three pumps as one group give the same steady flow', Math.abs(s1.flows.get('P')! - q3) < 1e-6 && s1.running?.get('P') === 3, `${(1000 * s1.flows.get('P')!).toFixed(2)} L/s`);
  const a = runTransient(one), b = runTransient(three); t('and the same surge when they trip', far(a.nodeMax, b.nodeMax) < 0.01 && far(a.nodeMin, b.nodeMin) < 0.01, `${a.nodeMin.d.toFixed(2)} and ${b.nodeMin.d.toFixed(2)} m`);
  const q = secondRun(one, s1, { duration: 40, dt: 0.01 })!; t('the second calculation takes the group too', Math.abs(q.nodeMin.d - a.nodeMin.d) < 1.5 && Math.abs(q.nodeMax.d - a.nodeMax.d) < 1.5, `${q.nodeMin.d.toFixed(1)}, ${q.nodeMax.d.toFixed(1)}`);
  // one of the three trips
  const o1 = main([pump('P', { group: { units: 3 } })], { ...trip, units: 1 }), o3 = main(['P1', 'P2', 'P3'].map((i) => pump(i)), { ...trip, targets: ['P1'] }), c = runTransient(o1), d = runTransient(o3);
  t('one of the three trips, the others go on', far(c.nodeMax, d.nodeMax) < 0.01 && far(c.nodeMin, d.nodeMin) < 0.01 && !!c.pumps[restId('P')] && c.nodeMin.d > a.nodeMin.d + 5, `${c.nodeMin.d.toFixed(2)} and ${d.nodeMin.d.toFixed(2)} m`);
  t('the steady flow shown is that of the whole group', Math.abs(c.steady.flows.P - s1.flows.get('P')!) < 1e-9 && c.steady.running?.P === 3);
  const two = solveSteady(main([pump('P', { group: { units: 3, running: 2 } })], trip)), pair = solveSteady(main(['P1', 'P2'].map((i) => pump(i)), { ...trip, targets: ['P1'] })); t('two of three running', Math.abs(two.flows.get('P')! - 2 * pair.flows.get('P1')!) < 1e-6);
  const rg = runTransient({ ...one, settings: { ...one.settings, engine: 'rigid' } }), rt = runTransient({ ...three, settings: { ...three.settings, engine: 'rigid' } }); t('rigid column engine: the same', far(rg.nodeMin, rt.nodeMin) < 0.05);
}
{
  // a drive holds the pressure: as few pumps as can do it, all at one speed
  const vsd = (set: number) => main([pump('P', { group: { units: 4 }, vsd: { node: 'd', setPressure: set } })], { kind: 'pumpTrip', targets: ['P'], start: 1 }), seen: number[] = [];
  for (const set of [42, 48, 54]) { const s = solveSteady(vsd(set)), m = s.running!.get('P')!, sp = s.speeds!.get('P')!, q = s.flows.get('P')! / m, c = pumpCurve(pump('x')); seen.push(m); t(`${set} m is held by ${m} pump(s) at ${(100 * sp).toFixed(0)} %`, Math.abs(s.heads.get('d')! - set) < 0.01 && q <= 0.08 * sp * 1.000001 && Math.abs(sp * sp * c.h(q / sp) - (s.heads.get('d')! - s.heads.get('u')!)) < 0.02); }
  t('more pressure, more pumps', seen[0] <= seen[1] && seen[1] < seen[2], seen.join(', '));
  const fl = main([pump('P', { group: { units: 4 }, vsd: { node: 'd', setPressure: 0, setFlow: 0.12 } })], { kind: 'none', targets: [], start: 1 }), s = solveSteady(fl); t('a flow is held instead', Math.abs(s.flows.get('P')! - 0.12) < 1e-5, `${s.running!.get('P')} pumps at ${(100 * s.speeds!.get('P')!).toFixed(0)} %`);
  // the demand grows: the drive brings the flow back to its set point
  fl.nodes.find((n) => n.id === 'm')!.flowSchedule = { mode: 'table', table: [[0, 0], [2, 0], [4, 0.03]] }; const r = runTransient({ ...fl, settings: { ...fl.settings, duration: 120 } }, { frames: 200 }), f = r.pumps.P.flow; t('and in the surge run the drive goes back to it', Math.abs(f[f.length - 1] - 0.12) < 0.002, `${(1000 * f[f.length - 1]).toFixed(1)} L/s`);
}
{
  // two pumps in parallel that differ only in what their drives hold must not be taken for one
  const n = main([pump('P1', { vsd: { node: 'd', setPressure: 0, setFlow: 0.05 } }), pump('P2', { vsd: { node: 'd', setPressure: 0, setFlow: 0.03 } })], { kind: 'none', targets: [], start: 1 }), r = runTransient(n, { frames: 100 }); const last = (id: string) => r.pumps[id].flow[r.pumps[id].flow.length - 1];
  t('pumps whose drives hold different flows stay apart', Math.abs(last('P1') - 0.05) < 0.001 && Math.abs(last('P2') - 0.03) < 0.001, `${(1000 * last('P1')).toFixed(1)}, ${(1000 * last('P2')).toFixed(1)}`);
}
{
  const D = 0.6, n = 0.012, L = 1000, Q = 0.4, A = (Math.PI / 4) * D * D, slope = (n * (Q / A)) ** 2 / (D / 4) ** (4 / 3);
  t('Manning: head loss n²V²/R^(4/3)·L', Math.abs(pipeR({ id: 'p', from: '', to: '', length: L, diameter: D, roughness: n, wavespeed: 1000 }, Q, 'MN') * Q * Q - slope * L) < 1e-9, `${(slope * L).toFixed(3)} m, f = ${manningF(D, n).toFixed(5)}`);
  const m = main([pump('P')], { kind: 'pumpTrip', targets: ['P'], start: 1 }, 40, { friction: 'MN' }); for (const p of m.pipes) p.roughness = 0.011; const s = solveSteady(m), a = m.pipes[1], q = s.flows.get('a')!; t('steady state with Manning', Math.abs(s.heads.get('d')! - s.heads.get('m')! - ((0.011 * q) / (0.04 * Math.PI)) ** 2 / 0.1 ** (4 / 3) * a.length) < 1e-4 && s.converged);
  const r = runTransient(m), z = secondRun(m, s, { duration: 40, dt: 0.01 })!; t('surge with Manning: both calculations', Math.abs(r.nodeMin.d - z.nodeMin.d) < 1.5 && Math.abs(r.nodeMax.d - z.nodeMax.d) < 1.5, `${r.nodeMin.d.toFixed(1)} / ${z.nodeMin.d.toFixed(1)}, ${r.nodeMax.d.toFixed(1)} / ${z.nodeMax.d.toFixed(1)} m`);
}
{
  // typed start: the steady state typed in again gives the same surge; other heads and flows are taken as they are
  const net = main([pump('P1'), pump('P2')], { kind: 'pumpTrip', targets: ['P1', 'P2'], start: 1 }); net.nodes.push({ id: 'v', kind: 'junction', x: 3.5, y: 0, elev: 8 }); net.valves.push({ id: 'V', from: 'm', to: 'v', diameter: 0.4, k0: 2, opening: 1 }); net.pipes[2].from = 'v';
  const s = solveSteady(net), same = fillStart(net, { heads: Object.fromEntries(s.heads), flows: Object.fromEntries(s.flows) }); same.settings = { ...same.settings, start: 'typed' };
  const a = runTransient(net), b = runTransient(same), k = typedStart(same); t('typing the steady state in changes nothing', far(a.nodeMax, b.nodeMax) < 0.05 && far(a.nodeMin, b.nodeMin) < 0.05 && !k.problems.length && !k.notes.length, [...k.problems, ...k.notes].join(' ') || `${b.nodeMin.d.toFixed(2)} m`);
  const flat = typedStart({ ...same, nodes: same.nodes.map((n) => (n.id === 'm' ? { ...n, startHead: s.heads.get('d')! } : n)) }); t('equal heads along a pipe that carries water mean a pipe without friction', flat.net.pipes[1].fScale! < 1e-3 && !flat.problems.length && flat.notes.some((x) => /without friction/.test(x)), [...flat.problems, ...flat.notes].join(' ').slice(0, 160));
  const other: Network = { ...same, nodes: same.nodes.map((n) => (n.id === 'd' ? { ...n, startHead: n.startHead! + 6 } : n)), pipes: same.pipes.map((p) => ({ ...p, startFlow: p.startFlow! * 0.9 })) }, o = typedStart(other), so = solveSteady(other);
  t('other heads and flows are taken as typed', Math.abs(so.heads.get('d')! - other.nodes[2].startHead!) < 0.01 && Math.abs(so.flows.get('a')! - other.pipes[1].startFlow!) < 1e-5 && Math.abs(so.flows.get('P1')! - so.flows.get('P2')!) < 1e-6 && o.notes.length > 0, o.notes.join(' '));
  const still = runTransient({ ...other, event: { kind: 'none', targets: [], start: 1 } }); t('and nothing moves before the event', Math.max(...other.nodes.map((n) => still.nodeMax[n.id] - still.nodeMin[n.id])) < 0.02);
  const z = secondRun(other, so, { duration: 40, dt: 0.01 })!, r = runTransient(other); t('second calculation from the typed start', Math.abs(z.nodeMin.d - r.nodeMin.d) < 1.5 && Math.abs(z.nodeMax.d - r.nodeMax.d) < 1.5, `${r.nodeMin.d.toFixed(1)} / ${z.nodeMin.d.toFixed(1)}`);
  const gr = main([pump('P', { group: { units: 3, running: 2 } })], { kind: 'pumpTrip', targets: ['P'], start: 1 }), sg = solveSteady(gr), gt = fillStart(gr, { heads: Object.fromEntries(sg.heads), flows: Object.fromEntries(sg.flows) }); gt.settings = { ...gt.settings, start: 'typed' }; const g1 = runTransient(gr), g2 = runTransient(gt); t('a pump group starts from typed conditions too', far(g1.nodeMax, g2.nodeMax) < 0.05 && far(g1.nodeMin, g2.nodeMin) < 0.05, typedStart(gt).problems.join(' '));
  const wrong = typedStart({ ...same, nodes: same.nodes.map((n) => (n.id === 'm' ? { ...n, startHead: 90 } : n)) }), gap = typedStart({ ...same, pipes: same.pipes.map((p, i) => (i === 1 ? { ...p, startFlow: undefined } : p)) }); t('what cannot be is refused, and said', wrong.problems.some((x) => x.includes('along the flow in a')) && gap.problems[0] === 'Starting flow missing in a.', wrong.problems[0]);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
