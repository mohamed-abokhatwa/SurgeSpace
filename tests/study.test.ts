import { pipesOnSide } from '../src/engine/analysis';
// What-if study (app/parametric.ts), pipe force histories and their spectrum (engine/forces.ts), the explanations of
// the checks (app/diagnose.ts) and the client page.
import { params, passRange, steps } from '../src/app/parametric';
import { runScenarios } from '../src/app/autopilot/scenarios';
import { forceSections, spectrum } from '../src/engine/forces';
import { designChecks, pipeForces } from '../src/engine/results';
import { diagnose, causeText } from '../src/app/diagnose';
import { forcesCsv } from '../src/app/forcesCsv';
import { clientPage } from '../src/report/clientPage';
import { buildReport } from '../src/report/report';
import { gravityValve, risingMain } from '../src/engine/cases';
import { runTransient } from '../src/engine/transient';
import { allEvents, area, type Network } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const run1 = (n: Network) => runScenarios(n, [{ id: 'x', name: '', why: '', events: allEvents(n), duration: n.settings.duration }])[0];

{
  const n = risingMain(), ps = params(n), vv = ps.find((p) => p.id.startsWith('vv:'))!;
  t('the inputs worth changing are offered', ['vv:', 'vg:', 'vc:', 'av:', 'inertia', 'diameter', 'wave', 'lv:'].every((k) => ps.some((p) => p.id.startsWith(k))), `${ps.length}`);
  t('each gives the present model at the present value', ps.filter((p) => !p.id.startsWith('nv:')).every((p) => { const m = p.apply(n, p.value); return params(m).find((q) => q.id === p.id)!.value.toFixed(6) === p.value.toFixed(6); }));
  const v = [10, 50], r = v.map((x) => run1(vv.apply({ ...n, settings: { ...n.settings, duration: 60 } }, x)));
  t('a smaller vessel lets the pressure fall further', r[0].minP < r[1].minP - 1, r.map((x) => x.minP.toFixed(1)).join(' < '));
  t('steps hold the ends and the present value', steps(0, 100, 5, 33).join() === '0,25,33,50,75,100');
  t('where every check passes, in words', JSON.stringify(passRange([1, 2, 3, 4], [false, false, true, true])) === '{"from":3}' && JSON.stringify(passRange([1, 2, 3], [true, false, false])) === '{"to":1}' && passRange([1], [false]) === null && !!passRange([1, 2], [true, true])!.all);
}
{
  // sudden closure: a wave of a·V/g runs along the pipe; while it is inside, the force is ρ·a·V·A
  let n = gravityValve(); n = { ...n, settings: { ...n.settings, duration: 8, unsteadyFriction: false }, event: { ...n.event, kind: 'valveClose', duration: 0.01, start: 1 } };
  const r = runTransient(n, { frames: 4000 }), p = n.pipes.reduce((a, b) => (b.length > a.length ? b : a)), V = Math.abs(r.steady.flows[p.id]) / area(p.diameter), th = (998.2 * p.wavespeed * V * area(p.diameter)) / 1000;
  const s = forceSections(n, r, p.id), d = Math.max(...s.map((h) => h.f.reduce((m, x) => Math.max(m, Math.abs(x - h.steady)), 0)));
  t('the force while the wave passes is ρ·a·V·A', Math.abs(d - th) < 0.06 * th, `${d.toFixed(0)} vs ${th.toFixed(0)} kN`);
  t('the history agrees with the peak followed at every step', Math.abs(d - pipeForces(n, r).find((x) => x.id === p.id)!.maxDelta) < 0.05 * d);
  const csv = forcesCsv(n, r).split('\n'), h = csv.findIndex((l) => l.startsWith('time (s)'));
  t('the export has a column per section and a row per moment', csv.length - h - 1 === r.times.length && csv[h].split(',').length === csv[h + 5].split(',').length);
}
{
  const N = 6000, T = 30, x = Array.from({ length: N }, (_, i) => (i * T) / N), y = x.map((q) => 100 + 7 * Math.sin(2 * Math.PI * 2.5 * q) + 3 * Math.sin(2 * Math.PI * 11 * q)), s = spectrum(x, y);
  const at = (f: number) => Math.max(...s.amp.filter((_, i) => Math.abs(s.hz[i] - f) < 0.1));
  t('the spectrum gives each sine its amplitude', Math.abs(at(2.5) - 7) < 0.6 && Math.abs(at(11) - 3) < 0.3 && at(6) < 0.05, `${at(2.5).toFixed(2)}, ${at(11).toFixed(2)}`);
}
{
  const n0 = risingMain(), n: Network = { ...n0, nodes: n0.nodes.map((x) => ({ ...x, vessel: undefined, airValve: undefined })), settings: { ...n0.settings, duration: 60 } }, r = runTransient(n, { frames: 600 }), checks = designChecks(n, r);
  const low = checks.find((c) => /Minimum pressure below/.test(c.title))!, d = diagnose(n, r, low);
  t('a low pressure is explained with its cause and its cure', /lose power/.test(d.cause!) && /of pressure before the event/.test(d.why!) && d.fix?.kind === 'compare' && d.show!.t! > 1, d.why);
  t('the cause names the flow and the return time of the wave', /499 L\/s/.test(causeText(n, r)) && /needs \d/.test(causeText(n, r)));
  const page = clientPage(n, r, checks, { route: ['SUMP', 'TANK'], units: { system: 'SI', flow: 'L/s', pressure: 'm' } });
  t('the client page stands alone', page.startsWith('<!doctype html>') && !/src=|href=|https?:/.test(page) && page.length < 3e6 && /needs protection/.test(page), `${(page.length / 1024).toFixed(0)} kB`);
  const o = { version: 'x', route: ['SUMP', 'TANK'] as [string, string] }, full = buildReport(n, r, checks, o), prev = buildReport(n, r, checks, { ...o, preview: true }), part = buildReport(n, r, checks, { ...o, include: { inputs: false, histories: false } });
  t('the preview ends after the summary; parts can be left out', /4\. Results by node/.test(full) && !/2\. Model and method/.test(prev) && /1\. Summary/.test(prev) && prev.endsWith('</html>') && !/3\. Input data/.test(part) && /4\. Results by node/.test(part) && !/8\. Time histories/.test(part));
  const g: Network = { ...n, nodes: n.nodes.map((x, i) => (i === 1 ? { ...x, guess: ['elev'] } : x)) };
  t('assumed values are named in the report and on the client page', /Preliminary: 1 value is assumed/.test(buildReport(g, r, checks, o)) && /Preliminary/.test(clientPage(g, r, checks, { route: o.route, units: { system: 'SI', flow: 'L/s', pressure: 'm' } })));
}
{
  // the cause names what already protects the line
  const n0 = risingMain(), r0 = runTransient(n0, {});
  if (n0.nodes.some((x) => x.vessel)) t('with an air vessel the cause says that it feeds the line', /air vessel at .* feeds the line/.test(causeText(n0, r0)) && !/nothing slows/.test(causeText(n0, r0)), causeText(n0, r0));
  // a long suction main: only a vessel on its own side of the pumps can hold it
  const S = pipesOnSide(n0, n0.pumps[0].from), D = pipesOnSide(n0, n0.pumps[0].to);
  t('the pipes are told apart by the side of the pumps', S.size > 0 && D.size > 0 && [...S].every((x) => !D.has(x)) && S.size + D.size === n0.pipes.length, `${S.size} and ${D.size}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
