// Dipping-tube tank: the calculation sheet, the engine against it, the automatic sizing and the limit of the project.
import { dippingTank, sizeDipTank } from '../src/app/dipTank';
import { tankChecks } from '../src/app/intake';
import { textFacts } from '../src/app/textFacts';
import { briefByRules } from '../src/app/autopilot/pipeline';
import { healthCheck } from '../src/app/health';
import { upgradeProject } from '../src/app/project';
import { dipSheet } from '../src/engine/dipping';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { defaultSettings, type NetNode, type Network, type Pipe, type SurgeVessel } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); if (ok) pass++; else fail++; };
const near = (a: number | undefined, b: number, tol: number) => a !== undefined && Math.abs(a - b) <= tol;

// 1 · a hand calculation: Ø1.2 m × 4 m, tube 1.0 m of 50 mm, line at 812.03 m, tank bottom at 686.81 m
const v: SurgeVessel = { volume: Math.PI * 0.36 * 4, gasVolume: 9, n: 1.2, connDiameter: 0.1, kIn: 2.42, kOut: 2.42, shape: 'vertical', diameter: 1.2, bottomElev: 686.81, dipTube: { length: 1, diameter: 0.05, airIn: 0.03, airOut: 0.03 } };
const s = dipSheet(v, 686.81, {}, 812.03);
t('volumes and levels as by hand', near(s.volume, 4.524, 0.001) && near(s.chamber, 1.129, 0.001) && near(s.top, 690.81, 1e-6) && near(s.tubeEnd, 689.81, 1e-6) && near(s.below, 3.393, 0.001), `${s.volume.toFixed(3)}, ${s.chamber.toFixed(3)} m³`);
t('trapped air: chamber · atmospheric / line pressure above the water', near(s.gas0, (1.129 * 10.33) / (812.03 - s.level0! + 10.33), 1e-4) && !s.gasGiven, `${s.gas0!.toFixed(4)} m³`);
t('that air is stretched below atmospheric before outside air enters', near(s.sag, 10.33 * (s.gas0! / s.chamber) ** 0.2 - 10.33, 0.01), `${s.sag!.toFixed(2)} m`);
const high = dipSheet(v, 686.81, { siteElevation: 690 }, 812.03);
t('a site at 690 m has thinner air and traps less', high.atm < 9.6 && high.gas0! < s.gas0!, `${high.atm.toFixed(2)} m`);
t('a given air volume is kept, and questioned', dipSheet({ ...v, gasInput: 'volume', gasVolume: 0.5 }, 0, {}, 812.03).notes.some((x) => /compressor/.test(x)));

// 2 · the engine agrees with the sheet
const line = (min = -3, inertia = 2): Network => {
  const N = 12, L = 5400, nodes: NetNode[] = Array.from({ length: N + 1 }, (_, i): NetNode => (i < N ? { id: `N${i}`, kind: 'junction', x: (i * L) / N, y: 0, elev: 5 + 45 * Math.min(1, (i / N) * 1.6) } : { id: 'END', kind: 'reservoir', x: L, y: 0, elev: 50, head: 56 }));
  nodes.push({ id: 'SUMP', kind: 'reservoir', x: -30, y: 0, elev: 2, head: 6 }, { id: 'S', kind: 'junction', x: -10, y: 0, elev: 4 });
  const pipes: Pipe[] = Array.from({ length: N }, (_, i): Pipe => ({ id: `P${i}`, from: `N${i}`, to: i < N - 1 ? `N${i + 1}` : 'END', length: L / N, diameter: 0.3, roughness: 0.1, wavespeed: 1100, pressureClass: 160 }));
  pipes.push({ id: 'SUC', from: 'SUMP', to: 'S', length: 15, diameter: 0.4, roughness: 0.1, wavespeed: 1100, pressureClass: 160 });
  return { name: 'line', nodes, pipes, pumps: [{ id: 'PU', from: 'S', to: 'N0', curve: [[0, 95], [0.085, 76], [0.13, 50]], efficiency: 0.75, speed: 1480, inertia, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['PU'], start: 1 }, settings: { ...defaultSettings(), duration: 120, minPressure: min } } as Network;
};
const net = line(), q = Math.abs(solveSteady(net).flows.get('PU')!), tank = dippingTank(net, 'N0', 1, q, 0.15)!, withTank: Network = { ...net, nodes: net.nodes.map((x) => (x.id === 'N0' ? { ...x, vessel: tank } : x)) };
const sheet = dipSheet(tank, 5, net.settings, solveSteady(withTank).heads.get('N0')), r = runTransient(withTank), o = r.vessels.N0;
t('air at the start of the run is the air of the sheet', near(o.gas[0], sheet.gas0!, 1e-3 * sheet.gas0!), `${o.gas[0].toFixed(4)} m³`);
const open = o.gas.findIndex((x) => x >= sheet.chamber), till = o.gas.slice(0, open < 0 ? undefined : open), k = till.indexOf(Math.max(...till)), p = r.nodeHead.N0[k] - o.level[k], want = (sheet.sag! + 10.33) * (sheet.chamber / o.gas[k]) ** tank.n - 10.33, loss = (Math.sign(-o.flow[k]) * tank.kOut * (o.flow[k] / ((Math.PI / 4) * tank.connDiameter ** 2)) ** 2) / 19.62;
t('stretched almost to the tube end, the air is at the pressure of the sheet', o.gas[k] > 0.9 * sheet.chamber && Math.min(Math.abs(p + loss - want), Math.abs(p - want)) < 0.5, `${p.toFixed(2)} and ${want.toFixed(2)} m`);

// 3 · sizing follows the limit of the project and what the site allows
const a = sizeDipTank(line(-3), 'N0'), b = sizeDipTank(line(0), 'N0');
t('the tank found keeps the limit', a.ok && a.min >= -3, a.message);
t('no suction needs a larger tank, or is told to be out of reach', !b.ok || b.vessel!.volume > a.vessel!.volume, b.message);
t('volume and tube length were both searched', new Set(a.tried.map((x) => x.V)).size > 1 && new Set(a.tried.map((x) => x.share)).size > 1, `${a.tried.length} runs`);
const c = sizeDipTank(line(-3), 'N0', { maxHeight: 2, maxDiameter: 0.6 });
t('a site too small is told so', !c.ok && /No tank passes/.test(c.message) && /larger|several/.test(c.message), c.message);
t('a line that needs no tank is told so', /No tank is needed/.test(sizeDipTank(line(-3, 3000), 'N0').message));
const d = dippingTank(net, 'N0', 4, q, 0.35, { maxHeight: 2.5 })!;
t('the height the site allows is kept', (4 * 4) / (Math.PI * d.diameter! ** 2) <= 2.5 + 1e-6, `Ø${d.diameter} m`);

// 4 · documents that contradict themselves
const rep = textFacts({ id: 'r', name: 'r', kind: 'text', text: 'Hydropneumatic tank (dipping tube)\nTank Volume 4.5 m3\nTop of dipping tube elevation: 690.81 m\nBottom of dipping tube elevation: 690.81 m\nTank elevations 686.81 m to 690.81 m.\nInitial Gas Volume 3.5 m3\nVessel diameter 1.20 m\nDipping tube length 1.00 m\nDipping tube diameter 50 mm\nPipe connecting Tank to header 100 mm', pages: [] } as never, () => 'x').find((e) => e.values.device === 'dippingTube');
t('the tank table of a report is read', rep?.values.volume_m3 === 4.5 && rep.values.tube_length_m === 1 && rep.values.tube_diameter_m === 0.05 && rep.values.bottom_m === 686.81 && rep.values.gas_m3 === 3.5, JSON.stringify(rep?.values));
const says = tankChecks([{ from: 'sheet', v: { volume_m3: 4.5216, tank_diameter_m: 1.2, tube_length_m: 1, tube_diameter_m: 0.05, tube_top_m: 690.81, tube_end_m: 689.81, bottom_m: 686.81, chamber_m3: 1.1284, gas_m3: 0.086 } }, { from: 'report', v: rep!.values }]);
t('a consistent sheet passes; the report is caught on tube level and air volume', !says.some((x) => x.startsWith('sheet')) && says.some((x) => /^report.*lower end/.test(x)) && says.some((x) => /^report.*3\.5 m³/.test(x)), `${says.length} notes`);

// 5 · the limit belongs to the project
t('a new project starts at −3 m', defaultSettings().minPressure === -3);
const old = JSON.parse(JSON.stringify(line())); delete old.settings.minPressure; const kept = JSON.parse(JSON.stringify(line(-5)));
t('an older file keeps the limit it was made with', upgradeProject(old).settings.minPressure === -5 && upgradeProject(kept).settings.minPressure === -5);
t('a limit in the description is read', briefByRules('DN300 main, minimum pressure -1.5 m, PN16').minPressure === -1.5 && briefByRules('DN300 main').minPressure === undefined);
const up = { ...net, nodes: net.nodes.map((x) => ({ ...x, elev: x.elev + 680, ...(x.head ? { head: x.head + 680 } : {}) })) }, iss = healthCheck(up).find((x) => /above sea level/.test(x.title));
t('a high site is noticed, with a fix', !!iss?.fix && (iss.fix.apply(up).settings.siteElevation ?? 0) > 600 && !healthCheck(net).some((x) => /above sea level/.test(x.title)), iss?.title);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
