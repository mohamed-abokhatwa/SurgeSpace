// Data the engineer still has to enter (app/guess.ts) and the long section as something to edit (app/section.ts).
import { addLink, addNode, addPipe, DEFAULTS, insertOnPipe, joinTank, moveNodes, nodeToSource, replaceNodeWithLink } from '../src/app/edit';
import { assumptions, confirm, countAssumed, dutyCurve, settle } from '../src/app/guess';
import { addLevel, layProfile, levelAt, parseRows, removeLevel, routeSection, setLevel } from '../src/app/section';
import { healthCheck } from '../src/app/health';
import { defaultSettings, type Network } from '../src/engine/types';
import { solveSteady } from '../src/engine/steady';
import { risingMain } from '../src/engine/cases';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const D = { ...DEFAULTS, guess: true };
const blank: Network = { name: 'T', nodes: [], pipes: [], pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: defaultSettings() };
// R-1 → J-1 → J-2 → J-3 (→ tank), a pump on J-1
let n: Network = blank;
n = addNode(n, { x: 0, y: 0 }, 'reservoir', D).net;
for (const [x, y] of [[50, 0], [150, 0], [250, 0]]) n = addNode(n, { x, y }, 'junction', D).net;
n = addPipe(n, 'R-1', 'J-1', [], D).net; n = addPipe(n, 'J-1', 'J-2', [], D).net; n = addPipe(n, 'J-2', 'J-3', [], D).net;
n = nodeToSource(n, 'J-3', 'reservoir', true).net;
const pu = replaceNodeWithLink(n, 'J-1', 'pump', 6, undefined, D)!; n = pu.net;
t('everything drawn is marked as assumed', countAssumed(n) === 18, `${countAssumed(n)}`);
t('the health check says so', healthCheck(n).some((i) => i.level === 'warn' && /still assumed/.test(i.title)));
t('commands and imports mark nothing', countAssumed(addPipe(addNode(addNode(blank, { x: 0, y: 0 }, 'reservoir').net, { x: 9, y: 0 }, 'junction').net, 'R-1', 'J-1').net) === 0 && countAssumed(risingMain()) === 0);

const step = (f: (m: Network) => Network) => { n = settle(n, f(n)); };
const node = (id: string) => n.nodes.find((x) => x.id === id)!;
step((m) => ({ ...m, nodes: m.nodes.map((x) => (x.id === 'R-2' ? { ...x, head: 40 } : x)) }));
t('entering a water level settles it, and the unknown bottom stays below it', !node('R-2').guess?.includes('head') && node('R-2').elev === 35 && !!node('R-2').guess?.includes('elev'));
step((m) => ({ ...m, nodes: m.nodes.map((x) => (x.id === 'J-1' ? { ...x, elev: 3 } : x)) }));
const other = n.pumps[0].to === 'J-1' ? n.pumps[0].from : n.pumps[0].to;
t('both sides of the pump take the level', node(other).elev === 3 && !node(other).guess);
const J0 = n.pumps[0].inertia;
step((m) => ({ ...m, pumps: m.pumps.map((p) => ({ ...p, curve: dutyCurve(0.3, 60) })) }));
t('a new duty point settles the curve and re-estimates the inertia', !n.pumps[0].guess?.includes('curve') && !!n.pumps[0].guess?.includes('inertia') && n.pumps[0].inertia > J0 * 1.5, `${J0} → ${n.pumps[0].inertia} kg·m²`);
step((m) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, material: 'Ductile iron (cement lined)' })) }));
const a1 = n.pipes[0].wavespeed;
step((m) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, diameter: 0.6 })) }));
t('the wave speed follows the material', a1 > 1050 && a1 < 1300 && n.pipes.every((p) => !p.guess?.includes('material') && !p.guess?.includes('diameter')), `${a1} m/s`);
step((m) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, wavespeed: 990 })) }));
step((m) => ({ ...m, pipes: m.pipes.map((p) => ({ ...p, diameter: 0.5 })) }));
t('an entered wave speed is left alone', n.pipes.every((p) => p.wavespeed === 990));
const L0 = n.pipes[2].length;
n = settle(n, moveNodes(n, ['J-2'], 0, 40));
t('a length that is only drawn follows the drawing and stays assumed', n.pipes[2].length > L0 && !!n.pipes[2].guess?.includes('length'), `${L0} → ${n.pipes[2].length}`);
const ins = insertOnPipe(n, n.pipes[2].id, 'airValve', 0.5, D);
t('a pipe split in two keeps what is known about it', countAssumed(ins.net) >= countAssumed(n) && ins.net.pipes.every((p) => !p.guess?.includes('material')));

// ── long section ──
const sec = routeSection(n, 'R-1', 'R-2')!;
t('the route has its nodes, the pump and both water levels', sec.points.length === 5 && sec.links.length === 1 && sec.points.filter((p) => p.water !== undefined).length === 2, sec.points.map((p) => p.node).join(' '));
const rows = parseRows('Chainage\tLevel\n0\t96\n1,200\t120\n2600\t146\n3500\t128\n5000\t140');
t('rows are read from a spreadsheet, header and thousands commas included', rows.length === 5 && rows[1][0] === 1200 && parseRows('0+000 5\n1+250 7')[1][0] === 1250);
const r = layProfile(n, sec, rows), s2 = routeSection(r.net, 'R-1', 'R-2')!;
t('the line takes the length of the section', Math.abs(s2.L - 5000) < 0.01, `${s2.L.toFixed(2)} m`);
t('levels follow the section everywhere', [0, 600, 1200, 2600, 3000, 3500, 4400, 5000].every((c) => Math.abs(levelAt(s2.points, c) - levelAt(rows.map(([ch, z]) => ({ ch, z })), c)) < 0.05));
t('nothing about levels and lengths is assumed any more', !assumptions(r.net).some((x) => x.key === 'length' || (x.key === 'elev')));
const inner = s2.points.find((p) => p.pipe)!;
const up = routeSection(setLevel(r.net, s2, inner, 150), 'R-1', 'R-2')!;
t('a point inside a pipe can be moved, added and removed', Math.abs(levelAt(up.points, inner.ch) - 150) < 1e-6 && routeSection(addLevel(r.net, s2, 4321, 133), 'R-1', 'R-2')!.points.some((p) => Math.abs(p.ch - 4321) < 0.01 && p.z === 133) && routeSection(removeLevel(r.net, inner), 'R-1', 'R-2')!.points.length === s2.points.length - 1);
const back = routeSection(r.net, 'R-2', 'R-1')!;
t('read from the other end the section is mirrored', Math.abs(levelAt(back.points, 1500) - levelAt(s2.points, 3500)) < 0.05);
t('confirming the rest clears the list', countAssumed(confirm(r.net)) === 0);
t('the model still solves', [...solveSteady(addLink(r.net, 'pump', n.pumps[0].from, n.pumps[0].to).net).heads.values()].every(Number.isFinite));
{
  let m = addNode(addNode(blank, { x: 0, y: 0 }, 'reservoir', D).net, { x: 100, y: 0 }, 'junction', D).net;
  m = addPipe(m, 'R-1', 'J-1', [], D).net; m = addNode(m, { x: 104, y: 6 }, 'reservoir', D).net;
  const j = joinTank(m, 'R-2');
  t('a tank drawn beside the end of the line can be joined to it', j?.at === 'J-1' && j.net.nodes.length === 2 && j.net.pipes[0].to === 'R-2' && joinTank(j.net, 'R-2') === null);
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
