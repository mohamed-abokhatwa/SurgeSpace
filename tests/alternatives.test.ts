// What a case leaves out, and what cases share: elements and devices out of use, groups of data taken from another case.
import { copyGroup, GROUPS, sameGroup } from '../src/app/alternatives';
import { addCase, combineCases, deleteCase, ensureCases, shareWith, switchCase, syncActive } from '../src/app/cases';
import { setUse } from '../src/app/edit';
import { healthCheck } from '../src/app/health';
import { projectJson, upgradeProject } from '../src/app/project';
import { activeNet, mergeActive } from '../src/engine/active';
import { designChecks } from '../src/engine/results';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type Network } from '../src/engine/types';
import { buildReport } from '../src/report/report';
import { runEPS } from '../src/engine/eps';
let ok = 0, bad = 0; const t = (n: string, c: boolean, d: unknown = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d !== '' ? ` (${typeof d === 'string' ? d : JSON.stringify(d)})` : ''}`); if (c) ok++; else bad++; };
const J = (id: string, x: number, elev: number, demand = 0) => ({ id, kind: 'junction' as const, x, y: 0, elev, demand }), P = (id: string, from: string, to: string, length: number, diameter = 0.3) => ({ id, from, to, length, diameter, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
const net = (): Network => ({ name: 'a', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 0, head: 5 }, { ...J('D', 1, 0), vessel: { volume: 6, gasVolume: 2, n: 1.2, connDiameter: 0.2, kIn: 2, kOut: 1 } }, J('M', 500, 10, 0.01), J('B', 600, 12, 0.02), { id: 'T', kind: 'reservoir', x: 1000, y: 0, elev: 30, head: 35 }],
  pipes: [P('p1', 'D', 'M', 600), P('p2', 'M', 'T', 700), P('p3', 'M', 'B', 300, 0.2)], pumps: [{ id: 'PU', from: 'S', to: 'D', curve: [[0, 60], [0.08, 46], [0.12, 28]], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['PU'], start: 1 }, settings: { ...defaultSettings(), duration: 20, runLength: 'fixed' } });
const less = (n: Network, ids: { type: 'node' | 'pipe' | 'pump' | 'valve'; id: string }[]) => setUse(n, ids, false);

{ // out of use
  const n = net(), off = less(n, [{ type: 'node', id: 'B' }]), a = activeNet(off), plain: Network = { ...net(), nodes: net().nodes.filter((x) => x.id !== 'B'), pipes: net().pipes.filter((p) => p.id !== 'p3') };
  t('a model that uses everything is not copied', activeNet(n) === n); t('a node out of use takes its pipes with it', a.nodes.length === 4 && a.pipes.map((p) => p.id).join() === 'p1,p2' && off.nodes.length === 5);
  const r = runTransient(off), q = runTransient(plain); t('the run is that of the model without it', Math.abs(Math.max(...Object.values(r.nodeMax)) - Math.max(...Object.values(q.nodeMax))) < 1e-12 && r.nodeMax.B === undefined);
  t('checks, report and health work on what is in use', designChecks(off, r).length > 0 && buildReport(off, r, designChecks(off, r), { version: 'x' }).length > 5000 && !healthCheck(off).some((i) => /B\b/.test(i.title)));
  const idle = { ...n, nodes: n.nodes.map((x) => (x.id === 'D' ? { ...x, idle: ['vessel'] } : x)) }, bare = { ...n, nodes: n.nodes.map((x) => (x.id === 'D' ? { ...x, vessel: undefined } : x)) }, ra = runTransient(idle), rb = runTransient(bare), rc = runTransient(n);
  t('a device out of use stays in the model and does nothing', !!idle.nodes[1].vessel && !ra.vessels.D && ra.nodeMin.D === rb.nodeMin.D && rc.nodeMin.D > rb.nodeMin.D + 5, `${rb.nodeMin.D.toFixed(1)} without, ${rc.nodeMin.D.toFixed(1)} with`);
  const noPump = less(n, [{ type: 'pump', id: 'PU' }]); t('an operation of a pump that is out of use falls away', activeNet(noPump).event.kind === 'none' && runTransient(noPump).ok);
  const design = activeNet(less(idle, [{ type: 'node', id: 'B' }])), done = mergeActive(less(idle, [{ type: 'node', id: 'B' }]), { ...design, nodes: design.nodes.map((x) => (x.id === 'M' ? { ...x, airValve: { inDiameter: 0.1, outDiameter: 0.02 } } : x)) });
  t('a design for the part in use keeps the rest', done.nodes.length === 5 && !!done.nodes.find((x) => x.id === 'B')!.off && !!done.nodes.find((x) => x.id === 'M')!.airValve && !!done.nodes.find((x) => x.id === 'D')!.vessel && done.nodes.find((x) => x.id === 'D')!.idle?.[0] === 'vessel' && done.pipes.length === 3);
  t('back in use', activeNet(setUse(off, [{ type: 'node', id: 'B' }], true)).pipes.length === 3); t('a day of operation goes without it, too', !('B' in runEPS({ ...off, eps: { duration: 7200, hydStep: 3600, quality: 'none' } }).head)); }

{ // groups of data
  const a = net(), b: Network = { ...net(), nodes: net().nodes.map((x) => (x.id === 'B' ? { ...x, demand: 0.05 } : x.id === 'M' ? { ...x, airValve: { inDiameter: 0.1, outDiameter: 0.02 } } : x)), pipes: net().pipes.map((p) => (p.id === 'p1' ? { ...p, diameter: 0.4, closed: true } : p)), event: { kind: 'none', targets: [], start: 0 } };
  const d = copyGroup(a, b, 'demands'); t('demands come over, and nothing else', d.nodes.find((x) => x.id === 'B')!.demand === 0.05 && !d.nodes.find((x) => x.id === 'M')!.airValve && d.pipes === a.pipes);
  const p = copyGroup(a, b, 'pipes'); t('pipes come over without what is open or shut', p.pipes[0].diameter === 0.4 && !p.pipes[0].closed && copyGroup(a, b, 'state').pipes[0].closed === true);
  let all = a as Network; for (const g of GROUPS) all = copyGroup(all, b, g.key) as Network; const key = (n: Network) => JSON.stringify([...n.nodes, ...n.pipes, ...n.pumps, n.event].map((x) => Object.entries(x).sort())); t('all groups together are the whole model', key(all) === key(b)); t('and what is equal is seen as equal', sameGroup(a, b, 'pumps') && !sameGroup(a, b, 'demands')); }

{ // cases that share
  let n = ensureCases(net()); const base = n.activeCase!; n = addCase(n, 'Future'); const future = n.activeCase!; n = { ...n, nodes: n.nodes.map((x) => (x.id === 'B' ? { ...x, demand: 0.05 } : x)) };
  n = addCase(n, 'Protected'); const prot = n.activeCase!; n = { ...n, nodes: n.nodes.map((x) => (x.id === 'B' ? { ...x, demand: 0.02 } : x.id === 'M' ? { ...x, airValve: { inDiameter: 0.1, outDiameter: 0.02 } } : x)) };
  n = combineCases(n, 'Future, protected', base, { demands: future, protection: prot }); const mix = n.activeCase!, B = (m: Network) => m.nodes.find((x) => x.id === 'B')!.demand, M = (m: Network) => m.nodes.find((x) => x.id === 'M')!.airValve;
  t('a case put together from two others', B(n) === 0.05 && !!M(n) && n.cases!.length === 4); const st = solveSteady(n); t('it runs', st.converged && Math.abs(st.flows.get('p3')! - 0.05) < 1e-6);
  n = switchCase(n, future); n = { ...n, nodes: n.nodes.map((x) => (x.id === 'B' ? { ...x, demand: 0.06 } : x)) }; n = switchCase(n, mix); t('a change in the source reaches the case that shares it', B(n) === 0.06 && !!M(n));
  const file = upgradeProject(JSON.parse(projectJson(n))); t('saved and opened again it still shares', B(switchCase(file, mix)) === 0.06 && file.cases!.find((c) => c.id === mix)!.share?.demands === future);
  n = { ...n, nodes: n.nodes.map((x) => (x.id === 'B' ? { ...x, demand: 0.01 } : x)) }; const own = syncActive(n).find((c) => c.id === mix)!; t('edited here, the group is its own from then on', !own.share?.demands && own.share?.protection === prot && own.model.nodes.find((x) => x.id === 'B')!.demand === 0.01);
  n = shareWith(n, mix, 'demands', base); t('shared again with another', B(n) === 0.02); n = shareWith(n, mix, 'demands', null); n = deleteCase(n, prot); t('a source that is deleted leaves its data behind', !!M(switchCase(n, mix)) && !switchCase(n, mix).cases!.find((c) => c.id === mix)!.share?.protection); }
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
