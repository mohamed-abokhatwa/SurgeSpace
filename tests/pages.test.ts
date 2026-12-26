// What the page-by-page inspection of the program corrected, held in place.
import { readFileSync } from 'node:fs';
import { placeNames } from '../src/app/placeNames';
import { passRange } from '../src/app/parametric';
import { routeSection } from '../src/app/section';
import { fillLineOf } from '../src/app/fillModel';
import { fillLine } from '../src/engine/filling';
import { skeletonise } from '../src/engine/skeleton';
import { EXAMPLES } from '../src/engine/cases';
import { runTransient } from '../src/engine/transient';
import { designChecks } from '../src/engine/analysis';
import { buildReport } from '../src/report/report';
import { addDesignCase, switchCase } from '../src/app/cases';
import type { Network } from '../src/engine/types';
import { resultKpis } from '../src/app/kpis';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); };
const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.make();

{ // names along an axis
  const it = [{ x: 0, label: 'RESERVOIR-129' }, { x: 20, label: 'JUNCTION-1' }, { x: 300, label: 'VALVE-179' }, { x: 395, label: 'TANK-131' }], m = placeNames(it, 0, 400), box = [...m].map(([i, s]) => { const w = it[i].label.length * 6.4; return s === 'start' ? [it[i].x, it[i].x + w] : [it[i].x - w, it[i].x]; }).sort((a, b) => a[0] - b[0]);
  t('names never lie on each other, and the two ends are always named', box.every((b, k) => !k || b[0] >= box[k - 1][1]) && m.has(0) && m.get(3) === 'end' && !m.has(1), JSON.stringify([...m]));
}
{ // the report in the desktop app
  const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security;
  t('the desktop app lets the report keep its style', conf.dangerousDisableAssetCspModification?.includes('style-src') && /style-src 'self' 'unsafe-inline'/.test(conf.csp));
  const css = readFileSync('src/index.css', 'utf8');
  t('the property sheet does not share a name with the data table', !/^\.sheet[ .{]/m.test(css) && /\.psheet/.test(css));
}
{ // a route picked with points in between is the one that is drawn and filled
  const net = example('loop'), ends = net.nodes.filter((n) => n.kind === 'reservoir').map((n) => n.id), short = routeSection(net, ends[0], ends[1])!, on = new Set(short.points.map((p) => p.node)), off = net.nodes.find((n) => n.kind === 'junction' && !on.has(n.id));
  if (off) { const via = routeSection(net, [ends[0], off.id, ends[1]] as string[])!; t('the picked path is followed, not only its two ends', via.points.some((p) => p.node === off.id), `${short.L.toFixed(0)} and ${via.L.toFixed(0)} m by ${off.id}`); }
  else t('the picked path is followed, not only its two ends', false, 'no node off the route');
}
{ // what if: a hole in the range is never joined over
  const r = passRange([0, 14, 28, 41, 69, 83], [false, true, false, false, true, true])!;
  t('values that pass on both sides of failures are not called one range', r.from === 69 && r.to === undefined && !!r.more, JSON.stringify(r));
}
{ // filling: the pocket at a crest and the two surfaces are found together
  const net = example('rising-bare'), L = fillLineOf(net, ['SUMP', 'TANK'])!, f = fillLine(L, { source: { kind: 'flow', q: 0.0848 }, end: 'open' }), p = f.frames.map((x) => x.p), jump = Math.max(...p.slice(1).map((v, i) => Math.abs(v - p[i])));
  t('the air pressure in a closing pocket does not swing from step to step', jump < 1.5 && f.pockets[0].maxP < 5, `largest jump ${jump.toFixed(2)} m, highest ${f.pockets[0].maxP.toFixed(2)} m`);
  t('the line takes the water it holds', Math.abs(f.time * 0.0848 / f.volume - 1) < 0.03, `${(f.time * 0.0848).toFixed(0)} of ${f.volume.toFixed(0)} m³`);
}
{
  const net = example('loop'), sk = skeletonise(net, { minDiameter: 0.15 } as never);
  t('simplifying keeps the name of the project', sk.net.name === net.name, sk.net.name);
}
{ // designs kept as scenarios: one after the other, the open model untouched
  const net = example('rising-bare'), vessel = (v: number) => (n: Network): Network => ({ ...n, nodes: n.nodes.map((x) => (x.id === 'PS-D' ? { ...x, vessel: { volume: v, gasVolume: v / 2, n: 1.2, connDiameter: 0.3, kIn: 2.5, kOut: 0.5 } } : x)) });
  const split = (n: Network): Network => { const p = n.pipes.find((x) => x.id === 'M1')!; return { ...n, nodes: [...n.nodes, { id: 'AV1', kind: 'junction', x: 1, y: 1, elev: 110 }], pipes: [...n.pipes.filter((x) => x !== p), { ...p, id: 'M1a', to: 'AV1', length: 600 }, { ...p, id: 'M1b', from: 'AV1', length: 600 }] }; };
  const two = addDesignCase(addDesignCase(net, 'Vessel', vessel(50)), 'Air valves', split), open = (n: string) => switchCase(two, two.cases!.find((c) => c.name === n)!.id);
  t('the open model stays as it is', two.cases!.length === 3 && !two.nodes.some((n) => n.vessel) && two.pipes.length === net.pipes.length, two.cases!.map((c) => c.name).join(', '));
  t('and each scenario opens with its own design only', open('Vessel').nodes.find((n) => n.id === 'PS-D')?.vessel?.volume === 50 && open('Vessel').pipes.length === net.pipes.length && open('Air valves').pipes.length === net.pipes.length + 1 && !open('Air valves').nodes.some((n) => n.vessel) && !open('Air valves').pipes.some((p) => p.id === 'M1'));
}
{ // report
  const net = example('rising-bare'), r = runTransient(net), checks = designChecks(net, r), o = { version: 'x', route: ['SUMP', 'TANK'] as [string, string] };
  const html = buildReport(net, r, checks, { ...o, trust: { verdict: 'verified', lines: [{ text: 'Two programs agree' }] } as never, unc: { spread: { maxHead: [203, 212], minPressure: [-10.1, -10.1] }, runs: [{ label: 'Base case' }, { label: 'Wave speed −10 %' }], checks: [...checks, { level: 'fail', title: 'Only in the worst run', detail: '' }] } });
  t('the verification is written in bold, not as code', html.includes('<b>Verified</b>') && !html.includes('&lt;b&gt;'));
  t('the runs with uncertain inputs are named, apart from the checks of the run', /With uncertain inputs/.test(html) && /Fails only in the worst of them: Only in the worst run/.test(html));
  t('a chart carries its own colours, for paper, Word and the web', /class="frame" fill="none" stroke=/.test(html) && /class="g" stroke=/.test(html));
  const k = resultKpis(net, r, checks);
  t('the scenarios table counts them the same way', /slams: \(r\.slams \?\? \[\]\)\.filter\(\(s\) => s\.joukowsky > 5\)/.test(readFileSync('src/ui/Scenarios.tsx', 'utf8')));
  t('report and key figures count the same slams', new RegExp(`Valve slams</span><b>${k.slams}</b>`).test(html), String(k.slams));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
