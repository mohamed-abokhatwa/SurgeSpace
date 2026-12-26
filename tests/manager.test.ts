// The scenario manager's logic, parts without a source, names, submersible pumps and the route picked on the drawing.
import { alternativesOf, groupDiff, modelSig } from '../src/app/alternatives';
import { addCase, editCase, ensureCases, reparent, switchCase, syncActive } from '../src/app/cases';
import { toDryPump, toSubmersible, uniqueId, setUse } from '../src/app/edit';
import { healthCheck } from '../src/app/health';
import { runNet, unfedNodes } from '../src/engine/active';
import { designChecks } from '../src/engine/results';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type Network } from '../src/engine/types';
import { defaultRoute, extendRoute, findRoute, pointAtNode } from '../src/ui/util';
let ok = 0, bad = 0; const t = (n: string, c: boolean, d: unknown = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d !== '' ? ` (${typeof d === 'string' ? d : JSON.stringify(d)})` : ''}`); if (c) ok++; else bad++; };
const J = (id: string, x: number, y = 0, elev = 0, demand = 0) => ({ id, kind: 'junction' as const, x, y, elev, demand }), P = (id: string, from: string, to: string, length: number, diameter = 0.3) => ({ id, from, to, length, diameter, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
const PU = (id: string, from: string, to: string) => ({ id, from, to, curve: [[0, 60], [0.06, 46], [0.09, 28]] as [number, number][], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true });
const station = (): Network => ({ name: 's', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: -3, head: 2 }, J('A', 10), J('B', 20), J('M', 300, 0, 5), J('N', 300, 200, 5, 0.01), { id: 'T', kind: 'reservoir', x: 700, y: 0, elev: 20, head: 25 }],
  pipes: [P('suc', 'S', 'A', 12), P('p1', 'B', 'M', 600), P('p2', 'M', 'T', 700), P('p3', 'M', 'N', 300, 0.2)], pumps: [PU('PU1', 'A', 'B'), PU('PU2', 'A', 'B')], valves: [], event: { kind: 'pumpTrip', targets: ['PU1', 'PU2'], start: 1 }, settings: { ...defaultSettings(), duration: 12 } } as unknown as Network);

{ // names
  const n = station(); t('a new pump goes on with the numbers of the model', uniqueId(n, 'PU-') === 'PU3', uniqueId(n, 'PU-'));
  const m = { ...n, pumps: [{ ...PU('PU-1', 'A', 'B') }, PU('pu 2', 'A', 'B')] }, id = uniqueId(m, 'PU-'); t('never a name that differs only by a dash, a space or capitals', !['pu1', 'pu2'].includes(id.toLowerCase().replace(/[^a-z0-9]/g, '')), id);
}
{ // submersible and back
  const n = station(), s = toSubmersible(n, 'PU1')!, joined = (m: Network) => { const seen = new Set(['S']); for (let k = 0; k < 20; k++) for (const l of [...m.pipes, ...m.pumps, ...m.valves]) { if (seen.has(l.from)) seen.add(l.to); if (seen.has(l.to)) seen.add(l.from); } return m.nodes.every((x) => seen.has(x.id)); };
  t('a pump made submersible hangs in its well, with the one beside it', s.pumps.every((p) => p.submersible && p.from === 'S') && s.pumps[0].to === s.pumps[1].to); t('its suction pipe is the riser and nothing is left loose', joined(s) && s.pipes.find((p) => p.id === 'suc')!.to === 'B' && s.nodes.length === n.nodes.length && !unfedNodes(s).size);
  const a = solveSteady(n), b = solveSteady(s); t('it pumps as before', b.converged && Math.abs(b.flows.get("p1")! - a.flows.get("p1")!) / a.flows.get("p1")! < 0.02, [a.flows.get("p1")!, b.flows.get("p1")!]); t('its surge run goes', runTransient(s).times.length > 10);
  const back = toDryPump(s, 'PU2'), c = solveSteady(back); t('back to a dry pump: the station as it was', back.pumps.every((p) => !p.submersible && p.from === 'A' && p.to === 'B') && joined(back) && Math.abs(c.flows.get("p1")! - a.flows.get("p1")!) < 1e-4);
  const line: Network = { ...n, nodes: [...n.nodes, J('L', -50), { id: 'W', kind: 'reservoir', x: 5, y: 50, elev: -5, head: 0 } as Network['nodes'][number]], pipes: [...n.pipes, P('px', 'L', 'A', 60)] }; t('a pump on a line asks for its well', toSubmersible(line, 'PU1') === null); const w = toSubmersible(line, 'PU1', 'W')!; t('and goes into the well that is chosen', w.pumps.every((p) => p.from === 'W' && p.to === 'B' && p.submersible));
  const alone = { ...n, pipes: n.pipes.filter((p) => p.id !== 'suc') }, al = toSubmersible(alone, 'PU1')!; t('a pump that stands alone gets a well', al.nodes.find((x) => x.id === 'A')!.kind === 'reservoir' && !!al.nodes.find((x) => x.id === 'A')!.storage);
}
{ // parts without a source
  const n = station(), loose: Network = { ...n, nodes: [...n.nodes, J('X', 0, 900, 0, 0.02), J('Y', 90, 900)], pipes: [...n.pipes, P('xy', 'X', 'Y', 80)] };
  t('the nodes no source reaches are found', [...unfedNodes(loose)].sort().join() === 'X,Y' && runNet(loose).leftOut?.length === 2 && runNet(n).leftOut === undefined);
  const a = runTransient(n), b = runTransient(loose), lo = (r: typeof a) => Math.min(...Object.values(r.nodeMin)); t('the rest runs as if they were not there', Math.abs(lo(a) - lo(b)) < 1e-9 && Number.isFinite(lo(b)), [lo(a), lo(b)]);
  t('the checks and the health list say so', designChecks(loose, b).some((c) => c.level === "fail" && /no source/.test(c.title + c.detail)) && healthCheck(loose).some((h) => /source/i.test(h.title)));
  const shut = { ...n, pipes: n.pipes.map((p) => (p.id === 'p3' ? { ...p, closed: true } : p)) }, s = solveSteady(shut); t('a demand behind a closed pipe is not served, and is named', s.converged && s.warnings.some((x) => /\bN\b/.test(x)) && Math.min(...s.heads.values()) > -1e3, s.warnings.join(' | '));
}
{ // the manager
  let n = ensureCases(station()); const base = n.activeCase!; n = addCase(n, 'Vessel', true); const kid = n.activeCase!; n = { ...n, nodes: n.nodes.map((x) => (x.id === 'B' ? { ...x, vessel: { volume: 6, gasVolume: 2, n: 1.2, connDiameter: 0.2, kIn: 2, kOut: 1 } } : x)) } as Network; n = { ...n, cases: syncActive(n) };
  const [A, B] = n.cases!; t('what a scenario changes is listed by kind', groupDiff(A.model, B.model, 'protection').join() === 'node:B' && !groupDiff(A.model, B.model, 'pipes').length); const alt = alternativesOf(n.cases!, 'protection'); t('scenarios with other data have another letter, the same data the same', alt.map((x) => x.letter).join() === 'A,B' && alternativesOf(n.cases!, 'pumps').length === 1);
  t('the mark of a scenario changes with its data only', modelSig(A.model) !== modelSig(B.model) && modelSig(A.model) === modelSig(JSON.parse(JSON.stringify(A.model))));
  const e = editCase(n, base, (m) => setUse(m, [{ type: 'node', id: 'N' }], false)); t('another scenario is changed without opening it, and its child follows', e.activeCase === kid && !!e.nodes.find((x) => x.id === 'N')!.off && !!e.nodes.find((x) => x.id === 'B')!.vessel && !!e.cases![0].model.nodes.find((x) => x.id === 'N')!.off);
  let m = addCase(n, 'Copy'); const copy = m.activeCase!; m = reparent(m, copy, base); t('a scenario moved under another keeps its data', m.cases!.find((c) => c.id === copy)!.parent === base && !!switchCase(m, copy).nodes.find((x) => x.id === 'B')!.vessel); t('never below itself', reparent(reparent(m, base, copy), base, base).cases!.find((c) => c.id === base)!.parent === undefined);
}
{ // the route
  const n = station(); let r = extendRoute(n, [], { node: 'S' })!; r = extendRoute(n, r, { node: 'M' })!; r = extendRoute(n, r, { link: { type: 'pipe', id: 'p3' } })!; const hops = findRoute(n, r)!; t('a route goes where it is clicked, also into a branch', r[r.length - 1] === 'N' && hops.map((h) => h.id).join() === 'suc,PU1,p1,p3', r); t('a second click on the same pipe adds nothing', extendRoute(n, r, { link: { type: 'pipe', id: 'p3' } }) === r);
  t('what is not joined is refused', extendRoute({ ...n, nodes: [...n.nodes, J('X', 1, 9)] }, r, { node: 'X' }) === null); const start = extendRoute(n, [], { link: { type: 'pipe', id: 'p2' } })!; t('a pipe can start it', start.join() === 'M,T'); t('the point at a node lies on the route', pointAtNode(n, 'M', new Set(['p2']))!.pipe === 'p2');
  const cut: Network = { ...n, nodes: [{ id: 'R0', kind: 'reservoir', x: -900, y: 0, elev: 0, head: 1, off: true } as Network['nodes'][number], ...n.nodes] }, d = defaultRoute(cut); t('the first route shown is one that exists', !!findRoute(runNet(cut), Array.isArray(d) ? (d as string[]) : [])?.length, d);
}
console.log(`\n${ok} passed, ${bad} failed`); if (bad) process.exit(1);
