// Report generation: every example produces a complete report whose key numbers match the results.
import { designChecks } from '../src/engine/analysis';
import { EXAMPLES } from '../src/engine/cases';
import { runTransient } from '../src/engine/transient';
import { solveSteady } from '../src/engine/steady';
import { buildReport } from '../src/report/report';
import { writeFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const out = process.argv[2];
for (const ex of EXAMPLES) {
  const net = ex.make();
  net.report = { projectNo: 'P-001', client: 'Test <client> & co', preparedBy: 'A. Engineer' };
  const r = runTransient(net, { frames: 400 });
  const checks = designChecks(net, r);
  const html = buildReport(net, r, checks, { version: 'test' });
  const sections = ['1. Summary of findings', '2. Model and method', '3. Input data', '4. Results by node', '5. Results by pipe', '7. Design checks', '8. Time histories'];
  const missing = sections.filter((s) => !html.includes(s));
  // highest pressure in the report = highest pressure in the envelopes
  let pMax = -Infinity;
  for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) pMax = Math.max(pMax, e.hMax[i] - e.z[i]);
  const every = net.pipes.every((p) => html.includes(`<td>${p.id}</td>`)) && net.nodes.every((n) => html.includes(`<td>${n.id}</td>`));
  t(`${ex.id}: report complete (${(html.length / 1024).toFixed(0)} kB)`, !missing.length && html.includes(`Highest pressure</td><td>${pMax.toFixed(1)} m`) && every && html.includes('Test &lt;client&gt; &amp; co') && !html.includes('NaN') && !html.includes('undefined'), missing.join(', '));
  if (out && ex.id === EXAMPLES[1].id) writeFileSync(out, html);
}
{
  // Arabic edition: right to left, headings and table headers in Arabic, numbers unchanged
  const net = EXAMPLES[0].make();
  const r = runTransient(net, { steady: solveSteady(net), frames: 100 });
  const en = buildReport(net, r, designChecks(net, r), { version: 't', lang: 'en' });
  const ar = buildReport(net, r, designChecks(net, r), { version: 't', lang: 'ar' });
  const nums = (h: string) => (h.match(/<td>[^<]*?\d+\.\d+/g) ?? []).length;
  t('Arabic report: RTL, Arabic headings, same numbers', ar.includes('dir="rtl"') && ar.includes('١. ملخص النتائج') && ar.includes('أعلى ضغط') && !/<th>(Pipe|Node|From|To)<\/th>/.test(ar) && nums(ar) === nums(en));
}
{ // the day of operation: tanks, energy and cost, as calculated
  const { runEPS } = await import('../src/engine/eps'), { defaultSettings } = await import('../src/engine/types');
  const J = (id: string, elev: number, demand = 0) => ({ id, kind: 'junction' as const, x: 0, y: 0, elev, demand }), P = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.3, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
  const net = { name: 'day', nodes: [{ id: 'S', kind: 'reservoir' as const, x: 0, y: 0, elev: 0, head: 5 }, J('D', 0), { id: 'T', kind: 'reservoir' as const, x: 0, y: 0, elev: 30, head: 33, storage: { initLevel: 3, minLevel: 0.5, maxLevel: 6, diameter: 14 } }, J('B', 5, 0.04)], pipes: [P('p', 'D', 'T', 800), P('q', 'T', 'B', 500)], pumps: [{ id: 'PU', from: 'S', to: 'D', curve: [[0, 45], [0.06, 36], [0.09, 25]] as [number, number][], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip' as const, targets: ['PU'], start: 1 }, settings: { ...defaultSettings(), duration: 20 }, eps: { duration: 86400, hydStep: 3600, quality: 'none' as const }, controls: [{ link: 'PU', status: 'closed' as const, node: 'T', above: 5.5 }], tariff: { currency: 'SAR', price: 0.3, times: [[0, 0.2], [43200, 0.4]] as [number, number][], demandCharge: 20, billingDays: 30, motorEfficiency: 0.93 } };
  const r = runTransient(net as never), day = runEPS(net as never), html = buildReport(net as never, r, designChecks(net as never, r), { version: 'x', day }), year = Math.round(day.power.cost! * 365).toLocaleString('en-US');
  t('daily operation: section, tank levels, energy and cost of a year', html.includes('9. Daily operation and electricity') && html.includes(`${Math.round(day.power.kwh)} kWh`) && html.includes(`${year} SAR`) && html.includes(`<td>${(30 + Math.max(...day.level.T)).toFixed(2)}</td>`), `${Math.round(day.power.kwh)} kWh, ${year} SAR a year`);
  t('without a day, no section', !buildReport(net as never, r, [], { version: 'x' }).includes('Daily operation and electricity')); const ar = buildReport(net as never, r, [], { version: 'x', day, lang: 'ar' }); t('in Arabic', ar.includes('٩. التشغيل اليومي والكهرباء') && ar.includes('التكلفة في اليوم'));
}
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
