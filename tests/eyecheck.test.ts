// What the look at every page of 27 Dec found, kept fixed: the worst case of the uncertainty runs on the long section
// (those runs keep other points along the pipe than the result shown), and a least-cost design that says whether it is sure.
import { EXAMPLES } from '../src/engine/cases';
import { runTransient } from '../src/engine/transient';
import { buildProfile } from '../src/ui/ProfileView';
import { designChecks } from '../src/engine/results';
import { candidates, optimiseProtection } from '../src/engine/optimise';
let ok = 0, bad = 0; const check = (n: string, c: boolean, d = '') => { c ? ok++ : bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` — ${d}`}`); };
const net = EXAMPLES.find((e) => e.id === 'rising')!.make(); net.settings = { ...net.settings, duration: 60, accuracy: 'quick' };
const shown = runTransient(net), fine = runTransient(net, { dtMax: shown.dt / 2 }), worse = fine.envelopes.map((e) => ({ ...e, hMax: e.hMax.map((h) => h + 5), hMin: e.hMin.map((h) => h - 5) }));
check('the two runs do keep other points', fine.envelopes[1].s.length !== shown.envelopes[1].s.length);
const p = buildProfile(net, shown, ['SUMP', 'TANK'], worse)!;
check('the worst case has a value at every point of the long section', p.uMax!.length === p.ch.length && [...p.uMax!, ...p.uMin!].every(Number.isFinite), `${p.uMax!.filter((x) => !Number.isFinite(x)).length} without`);
check('it lies outside the run shown', p.uMax!.every((v, i) => v >= p.max[i] - 1e-9) && p.uMin!.every((v, i) => v <= p.min[i] + 1e-9) && p.uMax![40] > p.max[40] + 2);
const line = (h: number, l: number) => designChecks(net, { ...shown, accuracy: { ok: true, target: 1, change: { high: h, low: l }, rows: [{ dt: 0.02, high: 1, low: 1, ms: 1 }] } } as never).find((c) => /time step|accuracy/i.test(c.title));
check('the accuracy check says what was halved', /Halving the time step to/.test(line(0.1, 0.1)?.detail ?? ''), line(0.1, 0.1)?.detail);
const small = EXAMPLES.find((e) => e.id === 'rising-bare')!.make(); small.settings = { ...small.settings, duration: 40, accuracy: 'quick' };
const vars = candidates(small).filter((v) => v.node === 'PS-D'), r = optimiseProtection(small, { vars, prove: true, population: 4, generations: 1, minPressure: -9.9 });
check('a least-cost design says whether it also holds with other wave speeds and a finer step', r.best.feasible ? typeof r.proven === 'boolean' : r.proven === undefined);
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
