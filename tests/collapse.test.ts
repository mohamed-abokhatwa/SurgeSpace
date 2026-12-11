// Vapour cavity collapse peaks depend on modelling choices (grid, wall-shear model, free gas): the uncertainty
// analysis re-runs with each and reports the range, so a single number is never quoted alone. Case: a fast valve
// closure with column separation at the valve (Bergant & Simpson style laboratory pipe).
import { uncertainty } from '../src/engine/analysis';
import { designChecks } from '../src/engine/results';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type Network } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const v0 = 0.71;
const net: Network = {
  name: 'column separation', nodes: [
    { id: 'R', kind: 'reservoir', x: 0, y: 0, elev: 2.03, head: 22 }, { id: 'V', kind: 'junction', x: 37.2, y: 0, elev: 0 }, { id: 'O', kind: 'reservoir', x: 38, y: 0, elev: 0, head: 0 },
  ],
  pipes: [{ id: 'P', from: 'R', to: 'V', length: 37.23, diameter: 0.0221, roughness: 0.0015, wavespeed: 1319 }],
  pumps: [], valves: [{ id: 'VL', from: 'V', to: 'O', diameter: 0.0221, k0: 22 / ((v0 * v0) / 19.62) - 1, opening: 1 }],
  event: { kind: 'valveClose', targets: ['VL'], start: 0.01, duration: 0.009 },
  settings: { ...defaultSettings(), duration: 0.6 },
};
const base = runTransient(net, { steady: solveSteady(net), frames: 300 });
const peak = (r: typeof base) => Math.max(...r.envelopes.flatMap((e) => Array.from(e.hMax, (h, i) => h - e.z[i])));
t('the valve closure separates the water column', base.envelopes.some((e) => e.cavMax.some((v) => v > 1e-7)));
const chk = designChecks(net, base).find((c) => c.title.startsWith('Column separation'));
t('the column separation check points to the collapse range', !!chk && /Uncertainty/.test(chk.detail) && /friction/.test(chk.detail));
const u = uncertainty(net, base);
const labels = u.runs.map((r) => r.label);
t('uncertainty re-runs the collapse at half the time step, with quasi-steady friction and with less free gas', ['Half time step', 'Quasi-steady friction', 'Free gas ÷10'].every((l) => labels.some((x) => x.startsWith(l))), labels.join(' | '));
const qs = runTransient({ ...net, settings: { ...net.settings, unsteadyFriction: false } }, { steady: solveSteady(net), envelopeOnly: true });
t('the reported range covers the higher quasi-steady-friction peak (what most series codes compute)', u.spread.maxHead[1] >= Math.max(...qs.envelopes.flatMap((e) => Array.from(e.hMax))) - 1e-6 && peak(qs) > peak(base), `base ${peak(base).toFixed(1)} m, quasi-steady ${peak(qs).toFixed(1)} m, range of highest head ${u.spread.maxHead.map((x) => x.toFixed(1)).join('–')} m`);
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
