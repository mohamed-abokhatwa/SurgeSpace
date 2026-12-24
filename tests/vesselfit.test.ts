// Air vessels in a network: sized on each side of the pumps, trimmed, and placed inside the network on low ground; the
// design checked at every moment of the demands.
import { fitter } from '../src/app/autopilot/vesselFit';
import { momentRuns, studyBase, studyFinish, studyBranch, studyBranches, flagGoverning, aimOf } from '../src/app/autopilot/protect';
import { scenarioNet, standardScenarios, summarise } from '../src/app/autopilot/scenarios';
import { runSettled } from '../src/engine/transient';
import { defaultSettings, type Network } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${typeof info === 'string' ? info : JSON.stringify(info)})`}`); ok ? pass++ : fail++; };

const pipe = (id: string, from: string, to: string, length: number, diameter: number) => ({ id, from, to, length, diameter, roughness: 130, wavespeed: 1100, pressureClass: 160 });
const node = (id: string, x: number, y: number, elev: number, demand = 0) => ({ id, kind: 'junction' as const, x, y, elev, ...(demand ? { demand } : {}) });
const net: Network = {
  name: 'ring', nodes: [{ id: 'LAKE', kind: 'reservoir', x: -200, y: 0, elev: 97, head: 104 }, node('s', -10, 0, 96), node('h', 0, 0, 96), node('a', 700, 0, 98), node('b', 1400, 0, 105.5, 0.02), { ...node('c', 2100, 0, 110, 0.01), airValve: { inDiameter: 0.1, outDiameter: 0.1, type: 'double' as const } }, node('d', 2100, 700, 105.5, 0.02), node('e', 1400, 700, 97, 0.03), node('f', 700, 700, 98, 0.03)],
  pipes: [pipe('suc', 'LAKE', 's', 30, 0.6), pipe('p1', 'h', 'a', 700, 0.45), pipe('p2', 'a', 'b', 700, 0.35), pipe('p3', 'b', 'c', 700, 0.3), pipe('p4', 'c', 'd', 700, 0.3), pipe('p5', 'd', 'e', 700, 0.3), pipe('p6', 'e', 'f', 700, 0.35), pipe('p7', 'f', 'a', 700, 0.35)],
  pumps: [{ id: 'P1', from: 's', to: 'h', curve: [[0, 55], [0.14, 45], [0.21, 34]], efficiency: 0.8, speed: 1480, inertia: 2, checkValve: true, on: true }], valves: [],
  event: { kind: 'pumpTrip', targets: ['P1'], start: 1 }, settings: { ...defaultSettings(), friction: 'HW', duration: 40, minPressure: -0.95, maxAdjust: 0.1, rigidTravel: 0.1 },
} as Network;

let sc = standardScenarios(net); const base = studyBase(net, sc); sc = flagGoverning(sc, base); const gov = sc.find((s) => s.governing)!;
t('the network fails without protection', base.some((b) => !b.pass && b.minP < -0.95), base.map((b) => [b.name, +b.minP.toFixed(1)]));
const f = fitter(net, sc, gov, () => {}), one = f.atPumps();
t('one vessel at the pumps is found, and none on a short suction main', !!one && one.length === 1 && one[0].node === 'h', one);
const min = (vs: NonNullable<typeof one>) => { const m = scenarioNet(f.put(net, vs), gov); return summarise(m, gov, runSettled(m, { envelopeOnly: true })).minP; };
t('it holds the limit, and is not larger than it has to be', !!one && min(one) >= -0.95 && (one[0].V <= 1 || min([{ ...one[0], V: one[0].V * 0.5 }]) < min(one)), one && min(one));
const high = { ...net, nodes: net.nodes.map((n) => (n.id === 'c' ? { ...n, elev: 116, airValve: undefined } : n)) }, heard: string[] = [];
t('a high point above the source is not promised a cure by volume', fitter(high, sc, gov, (m) => heard.push(m)).atPumps() === null, heard.at(-1));
const many = f.spread(one, (vs) => vs.reduce((s, v) => s + 30000 + 9000 * v.V ** 0.8, 0));
t('vessels inside the network, when proposed, stand on low ground and the designs hold', many.every((m) => min(m) >= -0.95 && m.every((v) => v.node !== 'c')), many);
t('the study offers the vessel branch for a network that falls too low', studyBranches(net, sc, base).includes('vessel'));
const opts = studyBranch(net, sc, base, 'vessel');
t('and the design passes every case', opts.some((o) => o.id === 'vessel' && o.pass), opts.map((o) => [o.name, o.pass]));
// two designs that pass: the cheaper one fails with a tank 20 % smaller, the dearer one does not
const good = opts.find((o) => o.id === 'vessel')!, of = (id: string, V: number, cost: number) => ({ ...good, id, name: id, net: f.put(net, [{ ...one![0], V }]), cost, items: [{ what: 'Air vessel at h', qty: `${V} m³`, cost }] });
const st = studyFinish(net, sc, base, [of('slim', 0.24, 100), of('roomy', 1, 101)]), slim = st.options.find((o) => o.id === 'slim')!;
t('the recommended design has a reserve; the cheaper one says that it has none', st.best?.id === 'roomy' && !!st.robustness?.pass && st.best.reserve === undefined && slim.pass && slim.reserve! < -0.95 && st.options[0].id === 'roomy', st.options.map((o) => [o.name, o.pass, o.reserve]));
const alone = studyFinish(net, sc, base, [of('slim', 0.24, 100)]);
t('alone, it is enlarged until it has one', !!alone.robustness?.pass && alone.best!.net.nodes.find((n) => n.id === 'h')!.vessel!.volume > 0.24, alone.best?.items[0].qty);
// the margin chosen by the engineer above the limit
const withM = (pressureMargin?: number): Network => ({ ...net, nodes: net.nodes.map((n) => (n.id === 'LAKE' ? { ...n, head: 105 } : n)), settings: { ...net.settings, minPressure: -3, pressureMargin } }), b3 = studyBase(withM(), sc);
t('without a margin the −3 m limit needs nothing here', studyBranches(withM(), sc, b3).length === 0 && studyFinish(withM(), sc, b3, []).best?.id === 'none', b3.map((b) => +b.minP.toFixed(2)));
t('a margin is part of what the design is made for', aimOf(withM(1.5)).target === -1.5 && studyBranches(withM(1.5), sc, b3).includes('vessel'));
const m15 = studyBranch(withM(1.5), sc, b3, 'vessel').find((o) => o.id === 'vessel')!;
t('the vessel keeps the margin, and is judged against the limit itself', m15.pass && Math.min(...m15.results.map((r) => r.minP)) >= -1.5 && m15.net.settings.minPressure === -3 && m15.net.settings.pressureMargin === 1.5, [m15.items.map((i) => i.qty), m15.margin]);
const a9 = aimOf(withM(15));
t('a margin the line itself does not have is held to what it has', !!a9.capped && a9.target < a9.capped.p && a9.target > -3, a9);
const weak = { ...of('weak', 0.3, 100), pass: false, short: true }, less = { ...of('less', 0.24, 50), pass: false, short: true };
weak.margin = 2.5; less.margin = 2.1;
const far = studyFinish(withM(15), sc, b3, [less, weak]);
t('when no design keeps the margin, the one with the most is proposed', far.best?.id === 'weak' && far.aim!.target === a9.target, [far.best?.id, far.best?.margin, far.aim]);
const other = { ...net, nodes: net.nodes.map((n) => (n.id === 'c' ? { ...n, demand: 0.05 } : n)) };
const project = { ...net, cases: [{ id: 'moment-0', name: 'Zone 1', model: net }, { id: 'moment-1', name: 'Zone 2', model: other }], activeCase: 'moment-0' } as unknown as Network;
const mr = momentRuns(opts[0].net, project);
t('every moment of the demands gets the design with its own demands', mr.length === 2 && mr[1].net.nodes.find((n) => n.id === 'c')!.demand === 0.05 && mr[1].net.nodes.some((n) => n.vessel) && momentRuns(opts[0].net, net).length === 0);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
