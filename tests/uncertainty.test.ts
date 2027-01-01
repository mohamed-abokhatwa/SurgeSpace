// How sure the results are: every uncertain input at its limits, what it does to the answer, and a small change that moves it a lot.
import { risingMain } from '../src/engine/cases';
import { gatherUncertainty, influences, uncertainty, uncertaintyFacts, uncertaintyRun, uncertaintyVariants } from '../src/engine/analysis';
import { runSettled, runTransient } from '../src/engine/transient';
import type { Network } from '../src/engine/types';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); };
const base: Network = risingMain(true), net: Network = { ...base, settings: { ...base.settings, duration: 40 }, nodes: base.nodes.map((n, i) => (n.kind === 'junction' && i === 2 ? { ...n, relief: { setHead: 60, capacity: 0.1, diameter: 0.1, cd: 0.7, openTime: 0.5, closeTime: 2 } } : n)) };
const b = runSettled(net, { envelopeOnly: true }), plain = uncertainty(net, b), all = uncertainty(net, b, undefined, true);
t('the design studies keep their runs; the page adds friction and the settings of the protection', !plain.runs.some((r) => r.input === 'Pipe friction') && all.runs.some((r) => r.label === 'Pipe friction +20 %') && all.runs.some((r) => r.label === 'Opening pressure of relief valves −5 %') && all.runs.length > plain.runs.length, all.runs.map((r) => r.label).join(' | '));
t('the range holds every run, and the worst case every point', all.runs.every((r) => r.maxPressure <= all.spread.maxPressure[1] + 1e-9 && r.minPressure >= all.spread.minPressure[0] - 1e-9) && all.envelopes.every((e, k) => e.hMax.every((h, i) => h >= b.envelopes[k].hMax[i] - 1e-9)));
{ const f = uncertaintyFacts(net, b), v = uncertaintyVariants(net, f, true), g = gatherUncertainty(b, v.map((x) => uncertaintyRun(net, f, x))); t('side by side gives what one after the other gives', g.runs.length === all.runs.length && g.runs.every((r, i) => Math.abs(r.maxPressure - all.runs[i].maxPressure) < 0.02 && Math.abs(r.minPressure - all.runs[i].minPressure) < 0.02)); }
{ const more = { dt: b.dt, cavity: false, airSlam: false }, q = (k: number, f: 'HW' | 'DW' | 'MN') => { const n = { ...net, settings: { ...net.settings, friction: f } } as Network; return uncertaintyVariants(n, more, true).filter((x) => x.input === 'Pipe friction')[k].net!(n).pipes[0].roughness / net.pipes[0].roughness; };
  t('more friction is a smaller C, a larger n, a larger ε', q(1, 'HW') < 1 && q(0, 'HW') > 1 && q(1, 'MN') > 1 && q(1, 'DW') > 1); }
{ const r = (input: string, maxPressure: number, minPressure: number) => ({ input, maxPressure, minPressure }), i = influences([r('Base case', 100, 5), r('Wave speed', 97, 4), r('Wave speed', 104, 6), r('Set', 131, 5), r('Set', 99, 5)]);
  t('the strongest input comes first, and a cliff is called one', i[0].input === 'Set' && i[0].steep && i[0].high[1] === 131 && i[1].input === 'Wave speed' && !i[1].steep && i[1].low[0] === 4); }
{ const start: Network = { ...net, pumps: net.pumps.map((p) => ({ ...p, on: false })), event: { kind: 'pumpTrip', pumpMode: 'start', targets: net.pumps.map((p) => p.id), start: 1, duration: 5 } }; const w = (n: Network) => runTransient(n, { envelopeOnly: true }).warnings.some((x) => /set to trip but is not running/.test(x));
  t('a pump that is started is not told to be one that cannot trip', !w(start) && w({ ...start, event: { ...start.event, pumpMode: undefined } })); }
console.log(`\n${ok} passed, ${bad} failed`); if (bad) process.exit(1);
