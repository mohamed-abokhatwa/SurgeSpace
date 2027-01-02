// The run chooses its own length and fineness: late events are waited for, what cannot hurt is not, what comes too late is
// named, and an answer that still moves with the time step is not called proven.
import { gridOf, runSettled, runTransient, withDuration } from '../src/engine/transient';
import { envelopeGap, extremes, levelOf, previewLevels, runChecked } from '../src/engine/accuracy';
import { gravityValve, risingMain, townSupply } from '../src/engine/cases';
import { designChecks, verdictOpen } from '../src/engine/results';
import { defaultSettings, type NetNode, type Network, type Pipe } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== '' ? ` (${typeof info === 'string' ? info : JSON.stringify(info)})` : ''}`); ok ? pass++ : fail++; };
const f = (x: number) => x.toFixed(1), short = (n: Network, d: number) => withDuration({ ...n, settings: { ...n.settings, duration: d } }, d);

// a pumping main over a high point: with an air valve that lets the last air go late, or a tank that runs dry late
function main(o: { L?: number; av?: number; vessel?: NetNode['vessel']; end?: number } = {}): Network {
  const L = o.L ?? 1500, D = 0.5, n = 5, z = (s: number) => 100 + 20 * Math.sin((Math.PI * 0.75 * s) / L), nodes: NetNode[] = [{ id: 'SUMP', kind: 'reservoir', x: -20, y: 0, elev: 98, head: 102 }, { id: 'S', kind: 'junction', x: -5, y: 0, elev: 99 }], pipes: Pipe[] = [];
  const pipe = (id: string, from: string, to: string, length: number): Pipe => ({ id, from, to, length, diameter: D, roughness: 0.1, wavespeed: 1100, pressureClass: 160 });
  pipes.push(pipe('SUC', 'SUMP', 'S', 15));
  for (let i = 0; i <= n; i++) { const s = (L * i) / n; nodes.push(i < n ? { id: `N${i}`, kind: 'junction', x: s, y: 0, elev: z(s) } : { id: 'END', kind: 'reservoir', x: s, y: 0, elev: z(L) - 2, head: o.end ?? 122 }); if (i) pipes.push(pipe(`P${i}`, `N${i - 1}`, i < n ? `N${i}` : 'END', L / n)); }
  if (o.av) nodes.find((x) => x.id === 'N3')!.airValve = { inDiameter: 0.1, outDiameter: o.av, type: 'double' };
  if (o.vessel) nodes.find((x) => x.id === 'N0')!.vessel = o.vessel;
  return { name: 'm', nodes, pipes, pumps: [{ id: 'PU', from: 'S', to: 'N0', curve: [[0, 45], [0.25, 32], [0.38, 18]], efficiency: 0.75, speed: 1480, inertia: 4, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['PU'], start: 1 }, settings: { ...defaultSettings(), duration: 20, minPressure: -5 } };
}

// ── length ──
{
  const n = short(gravityValve(), 30), r = runSettled(n, { envelopeOnly: true }), long = runTransient(withDuration(n, 900), { envelopeOnly: true }), at30 = extremes(runTransient(n, { envelopeOnly: true }));
  t('a vapour cavity that is still open is waited for: its collapse gives the highest pressure, after 30 s', Math.abs(extremes(r).high - extremes(long).high) < 0.1 && extremes(r).high > at30.high - 0.01 && envelopeGap(long, r) < 0.5, `30 s: ${f(at30.high)} m, chosen ${r.settle!.watch!.at.toFixed(0)} s: ${f(extremes(r).high)} m, 900 s: ${f(extremes(long).high)} m`);
  t('and the run does not go on for nothing', r.settle!.watch!.at < 300 && r.settle!.watch!.settled);
}
{
  const n = main({ av: 0.012 }), r = runSettled(n, { envelopeOnly: true, stay: false }), w = r.settle!.watch!, long = runTransient(withDuration(n, 3000), { envelopeOnly: true });
  t('the last air that leaves an air valve late, with a blow, is waited for or named', envelopeGap(long, r) < 0.5 || w.beyond.length + w.pending.length > 0, { at: Math.round(w.at), seen: w.seen.slice(-2), beyond: w.beyond });
  const cut = runSettled({ ...n, settings: { ...n.settings, maxDuration: 40 } }, { envelopeOnly: true });
  t('when the longest run allowed is too short, the result says what is still open', cut.settle!.watch!.pending.length + cut.settle!.watch!.beyond.length > 0 && cut.warnings.some((x) => /too short|Not simulated/.test(x)) && designChecks(n, cut).some((c) => c.level === 'warn' && /too short|after the run/.test(c.title)), cut.warnings[0]);
}
{
  const n = main({ L: 6000, end: 104, vessel: { volume: 12, gasVolume: 1, n: 1.2, connDiameter: 0.12, kIn: 2, kOut: 30, bottomElev: 101 } }), r = runSettled(n, { envelopeOnly: true, stay: false }), w = r.settle!.watch!, long = runTransient(withDuration(n, 2400), { envelopeOnly: true });
  t('a vessel that is slowly running dry is followed to the end', envelopeGap(long, r) < 0.5 || w.pending.length + w.beyond.length > 0, { at: Math.round(w.at), dry: r.vessels.N0.emptied, seen: w.seen.slice(-2) });
}
{
  const n = main(), own = runSettled({ ...n, settings: { ...n.settings, duration: 300 } }, { envelopeOnly: true }), fixed = runSettled({ ...n, settings: { ...n.settings, duration: 5, runLength: 'fixed' } }, { envelopeOnly: true });
  t('never shorter than the user asks for; a fixed length is kept, with a warning when it is too short', own.settle!.watch!.at >= 299 && fixed.settle!.duration === 5 && fixed.warnings.some((x) => /may be too short/.test(x)), fixed.warnings[0]);
}
// ── accuracy ──
{
  const n = townSupply(), g = previewLevels(n, 160), by = Object.fromEntries(g.map((x) => [x.level, x.grid]));
  t('the levels show what they mean before running: finer steps, smaller wave speed changes, more points', by.quick.dt >= by.standard.dt && by.standard.dt > by.high.dt && by.high.points > by.standard.points && by.quick.adjust.max <= 0.02 && by.standard.adjust.max <= 0.005 && by.high.adjust.max <= 0.001 && by.standard.adjust.mean <= by.standard.adjust.rms + 1e-12 && by.standard.adjust.rms <= by.standard.adjust.max + 1e-12, g.map((x) => `${x.level} ${x.grid.dt.toFixed(4)} s ${x.grid.points}`).join(', '));
  t('the grid shown is the grid used', Math.abs(gridOf(n).dt - runTransient(short(n, 2), { envelopeOnly: true }).dt) < 1e-12);
  const r = runChecked({ ...n, settings: { ...n.settings, accuracyTime: 90 } }, { frames: 50 }), a = r.accuracy!, first = a.rows[0], last = a.rows[a.rows.length - 1];
  t('Automatic refines: the short suction pipe rings when the check valve shuts, which a coarse step rounds off', levelOf(n.settings) === 'auto' && a.rows.length >= 2 && last.low < first.low - 1.5 && r.dt === last.dt, a.rows.map((x) => `${x.dt.toFixed(4)} s: ${f(x.low)} m`).join(', '));
  t('while the answer still moves it is not called proven', a.ok === true || (verdictOpen(n, r) !== null || designChecks(n, r).some((c) => c.level === 'fail')) && designChecks(n, r).some((c) => /still depends on the time step/.test(c.title)));
  const slow = runChecked({ ...n, settings: { ...n.settings, accuracyTime: 0.01 } }, { frames: 20 }); // a slow computer: no time for a second run
  t('with no time to refine, the result is left open and says why', slow.accuracy!.rows.length === 1 && verdictOpen(n, slow) === 'the time step has not been checked' && designChecks(n, slow).some((c) => c.title === 'Accuracy not checked'), String(slow.accuracy!.note));
  const h = runChecked({ ...main(), settings: { ...main().settings, accuracyTime: 60 } }, { frames: 50 });
  t('a simple line is proven, and the checks say how fine and how long', h.accuracy!.ok === true && designChecks(main(), h).some((c) => c.title === 'The time step is fine enough') && designChecks(main(), h).some((c) => c.title === 'The run is long enough'), h.accuracy!.rows.map((x) => `${f(x.high)}/${f(x.low)}`).join(' → '));
  t('one level only: one run, and the result says it was not compared', runChecked({ ...main(), settings: { ...main().settings, accuracy: 'standard' } }, { frames: 20 }).accuracy!.rows.length === 1);
}
{
  const n = risingMain(true), r = runChecked({ ...n, settings: { ...n.settings, accuracyTime: 3 } }, { frames: 20 });
  t('a pass that a finer step could still turn into a fail stays open', r.accuracy!.ok === true || verdictOpen(n, r) !== null || designChecks(n, r).some((c) => c.level === 'fail'), `${verdictOpen(n, r)}; ${r.accuracy!.rows.map((x) => f(x.low)).join(' → ')}`);
}
{ // water that boils: two halvings have to agree, and the envelopes hold the worst of the three finest runs
  const n0 = main(), n = { ...n0, nodes: n0.nodes.map((x) => x), settings: { ...n0.settings, accuracyTime: 60 } }, r = runChecked(n, { frames: 50 }), a = r.accuracy!, finest = runTransient({ ...n, settings: { ...n.settings, duration: Math.round(r.steps * r.dt) } }, { envelopeOnly: true, dtMax: r.dt });
  t('where water boils the worst of the finest runs is shown', a.rows.length >= 3 && a.worstOf === 3 && r.envelopes.every((e, i) => e.hMax.every((h, k) => h >= finest.envelopes[i].hMax[k] - 1e-6)) && designChecks(n, r).some((c) => /worst of the 3 finest runs/.test(c.detail ?? '')), `${a.rows.length} runs, mean change ${a.typical?.toFixed(2)} m`);
}
{ // the answers on the way are whole, are marked as not proven, and do not change the last one
  const n = risingMain(true), m = { ...n, settings: { ...n.settings, accuracyTime: 6 } }, got: ReturnType<typeof runChecked>[] = [], r = runChecked(m, { frames: 50 }, undefined, (x) => got.push(x));
  t('an answer can be taken before the finest step is done, and says so', got.length >= 1 && got.every((x) => x.accuracy!.ok !== true && /stopped it here/.test(x.accuracy!.note!) && x.times.length > 10 && x.accuracy!.rows.length <= r.accuracy!.rows.length) && verdictOpen(n, got[0]) !== null, `${got.length} on the way, ${r.accuracy!.rows.length} runs`);
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
