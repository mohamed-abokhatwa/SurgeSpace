// What a real surveyed pumping main needs from the engine: hundreds of short pipes run fast and stay exact, tanks
// filled from the top, dipping-tube tanks open to the air, lines that empty by gravity, and a water balance that closes.
import { drainsAfterStop } from '../src/engine/drain';
import { designChecks } from '../src/engine/results';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type NetNode, type Network, type Pipe } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== '' ? ` (${typeof info === 'string' ? info : JSON.stringify(info)})` : ''}`); ok ? pass++ : fail++; };
const f = (x: number, d = 2) => x.toFixed(d);

/** Pump, rising main over a high point, tank filled from above lower than the high point. */
function line(n: number, o: Partial<{ outlet: number; vessel: NetNode['vessel']; av: boolean; low: boolean }> = {}): Network {
  const L = 4000, z = (s: number) => 5 + (o.low ? 0.12 : 1) * (s < 2600 ? (s / 2600) * 35 : 35 - ((s - 2600) / 1400) * 12) + 1.2 * Math.sin(s / 130), D = 0.3;
  const nodes: NetNode[] = [{ id: 'SUMP', kind: 'reservoir', x: -20, y: 0, elev: 2, head: 6 }, { id: 'S', kind: 'junction', x: -10, y: 0, elev: 3 }, { id: 'P', kind: 'junction', x: 0, y: 0, elev: 3 }];
  const pipes: Pipe[] = [{ id: 'SP', from: 'SUMP', to: 'S', length: 10, diameter: 0.4, roughness: 0.1, wavespeed: 1100, pressureClass: 160 }, { id: 'D', from: 'P', to: 'N0', length: 6, diameter: D, roughness: 0.1, wavespeed: 1200, pressureClass: 160 }];
  for (let i = 0; i <= n; i++) { const s = (L * i) / n; nodes.push(i < n ? { id: `N${i}`, kind: 'junction', x: s + 6, y: 0, elev: +z(s).toFixed(3), ...(o.av && i === Math.round(n * 0.65) ? { airValve: { inDiameter: 0.08, outDiameter: 0.08, type: 'double' as const } } : {}) } : { id: 'TANK', kind: 'reservoir', x: s + 6, y: 0, elev: o.low ? 0 : 26, head: o.low ? 1 : 29, topInlet: o.outlet ?? (o.low ? 2 : 31) }); if (i) pipes.push({ id: `M${i}`, from: `N${i - 1}`, to: i < n ? `N${i}` : 'TANK', length: L / n, diameter: D, roughness: 0.1, wavespeed: 1200, pressureClass: 160 }); }
  if (o.vessel) nodes.find((x) => x.id === 'N0')!.vessel = o.vessel;
  return { name: 'line', nodes, pipes, pumps: [{ id: 'PU', from: 'S', to: 'P', curve: [[0, 75], [0.09, 60], [0.14, 40]], efficiency: 0.78, speed: 1480, inertia: 3, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['PU'], start: 1 }, settings: { ...defaultSettings(), duration: 120, minPressure: -5 } };
}
const ends = (r: ReturnType<typeof runTransient>) => { let lo = Infinity, hi = -Infinity; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { lo = Math.min(lo, e.hMin[i] - e.z[i]); hi = Math.max(hi, e.hMax[i] - e.z[i]); } return { lo, hi }; };

// ── many short pipes ──
{
  const net = line(400), t0 = Date.now(), a = runTransient(net), ta = Date.now() - t0;
  const short = { ...line(50), settings: { ...net.settings, duration: 12 } }, A = ends(runTransient(short)), B = ends(runTransient(short, { exact: true }));
  t('400 survey pipes are joined for the run and given back pipe by pipe', (a.joined ?? 0) > 300 && a.envelopes.length === net.pipes.length, `${a.joined} joints, ${ta} ms`);
  t('and the answer is that of the line run pipe by pipe', Math.abs(A.lo - B.lo) < 0.6 && Math.abs(A.hi - B.hi) < 1, `lowest ${f(A.lo)} / ${f(B.lo)} m, highest ${f(A.hi)} / ${f(B.hi)} m`);
  t('nothing moves before the pumps stop', (() => { const q = runTransient({ ...net, event: { kind: 'none', targets: [], start: 1 }, settings: { ...net.settings, duration: 30 } }); return q.envelopes.every((e) => e.hMax.every((h, i) => h - e.hMin[i] < 0.02)); })());
}
// ── tank filled from the top, line that empties ──
{
  const net = line(60, { av: true }), s = solveSteady(net), d = drainsAfterStop(net);
  t('the line ends in the air at the inlet, not at the water of the tank', Math.abs(s.heads.get('TANK')! - 31) < 1e-6, f(s.heads.get('TANK')!));
  t('a line whose high point is above its outlet is recognised: it empties after a stop', d.length === 1 && d[0].high.z > 38 && d[0].low.level === 31, d);
  t('and one that stays full is not', drainsAfterStop(line(60, { outlet: 60 })).length === 0);
  const r = runTransient(net);
  t('the tank never gives water back to the line', (r.balance?.entered ?? 1) <= 1e-6 + 90, r.balance);
  t('water balance: entered less left is what the pipes hold more or less', Math.abs(r.balance!.error) < 0.002 * r.balance!.moved, `${f(r.balance!.error * 1000, 2)} L of ${f(r.balance!.moved, 1)} m³`);
}
// ── dipping-tube tank ──
{
  const tank = (V: number, dip = 0.3): NonNullable<NetNode['vessel']> => ({ volume: V, gasVolume: 0.05, n: 1.2, connDiameter: 0.2, kIn: 2.5, kOut: 1, shape: 'vertical', diameter: 1.4, bottomElev: 6, dipTube: { length: dip, diameter: 0.2 } });
  const bare = runTransient(line(60)).nodeMin.N0, r = runTransient(line(60, { vessel: tank(6) })), v = r.vessels.N0, chamber = 0.3 * Math.PI * 0.49;
  t('a dipping-tube tank takes in outside air once its tube is uncovered and feeds the line at atmospheric pressure', v.maxGas > chamber * 1.5 && r.nodeMin.N0 > 6 && bare < r.nodeMin.N0 - 2.5, `lowest level at the tank ${f(r.nodeMin.N0)} m with, ${f(bare)} m without; air ${f(v.maxGas)} m³, chamber ${f(chamber)} m³`);
  const small = runTransient(line(60, { low: true, vessel: tank(0.5, 0.15) }));
  t('an empty one lets air into the line and no water is invented', small.vessels.N0.emptied && Math.abs(small.balance!.error) < 0.003 * small.balance!.moved, `${f(small.balance!.error * 1000, 2)} L of ${f(small.balance!.moved, 1)} m³`);
  const big = runTransient(line(60, { low: true, vessel: { ...tank(0.5, 0.15), dipTube: { length: 0.3, diameter: 0.6, airIn: 0.4, airOut: 0.4 } } }));
  t('also with a very large air inlet', Math.abs(big.balance!.error) < 0.003 * big.balance!.moved, `${f(big.balance!.error * 1000, 2)} L`);
  const c = designChecks(line(60, { low: true, vessel: tank(0.5, 0.15) }), small);
  t('the water balance is one of the checks', c.some((x) => /water balance/i.test(x.title)), c.map((x) => x.title).join('; '));
}
// ── an air valve between two very short pipes ──
{
  const net = line(60, { av: true }); net.nodes.find((n) => n.id === 'P')!.airValve = { inDiameter: 0.025, outDiameter: 0.025, type: 'threeStage', smallDiameter: 0.0024 }; net.nodes.find((n) => n.id === 'N0')!.airValve = { inDiameter: 0.08, outDiameter: 0.08, type: 'double' };
  const e = [ends(runTransient(net)), ends(runTransient(net, { dtMax: 0.01 }))];
  t('an air valve between two very short pipes gives no false peak', Math.abs(e[0].hi - e[1].hi) < 5, e.map((x) => f(x.hi)));
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
