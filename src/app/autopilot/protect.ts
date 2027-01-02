// Autopilot, stage "Protect": the realistic protection options for the system, each tested against EVERY case,
// costed with editable unit rates and ranked — cheapest option that passes every case first, then by margin.
// The recommended option gets an uncertainty check (wave speed, stroke, inertia, time step).
import { classHead, classUnknown } from '../../engine/results';
import { extremes, levelOf, runChecked } from '../../engine/accuracy';
import { verify } from '../../verify/trust';
import { pipesOnSide, sizeVessel, uncertainty } from '../../engine/analysis';
import { PIPE_CLASSES } from '../../engine/optimise';
import { solveSteady } from '../../engine/steady';
import { runSettled, runTransient } from '../../engine/transient';
import type { Network, TransientEvent } from '../../engine/types';
import { applyAirValvePlan, planAirValves, testAirValvePlan, type AirValvePlanItem } from '../airValvePlan';
import { DIP_SIZES, dippingTank, resizeDip, searchDip, tryTanks } from '../dipTank';
import type { ClosingResult } from '../closing';
import { resolveCases } from '../cases';
import { deviceDefaults } from '../elements';
import { summarise, margin, pumpStations, runScenarios, scenarioNet, steadyLowest, type Scenario, type ScenarioResult } from './scenarios';

export { DEFAULT_RATES, type Rates } from './rates';
import { drainsAfterStop, drainText } from '../../engine/drain';
import { DEFAULT_RATES, type Rates } from './rates';
import { VESSEL_SIZES, fitter, type FitVessel } from './vesselFit';

export interface CostItem { what: string; qty: string; cost: number }
export interface ProtectionOption {
  id: string;
  name: string;
  description: string;
  /** The protected model (the base model plus the devices). */
  net: Network;
  /** Operations changed by the option (slower closures): case id → events. */
  events?: Record<string, TransientEvent[]>;
  items: CostItem[];
  cost: number;
  results: ScenarioResult[];
  pass: boolean;
  margin: number;
  /** Holds the limit of the project, but not the margin asked for above it. */
  short?: boolean;
  /** Passes with the inputs as given, but not with the uncertain ones: how low it then falls, m. */
  reserve?: number;
}
export interface ProtectionStudy {
  /** Operations over the pipe class that no protection changes: they need an operating rule. */
  operate?: { name: string; maxP: number; at: string; ratio: number; rule: 'valve' | 'start' }[];
  base: ScenarioResult[];
  /** What the designs were made for. */
  aim?: Aim;
  options: ProtectionOption[];
  best: ProtectionOption | null;
  /** The uncertainty check of the recommended option on its governing case. */
  robustness?: { pass: boolean; minPressure: number; maxRatio: number; variants: string[] };
  /** Change of the lowest and highest pressure when the recommended design is run with half the time step, m. */
  accuracy?: { lowest: number; highest: number };
  /** The governing case of the recommended design, calculated a second time by the separate program. */
  trust?: import('../../verify/trust').Trust;
  /** Shortest safe closing time of the inlet valve of each tank, on the recommended design. */
  closing?: ClosingResult[];
  /** The recommended design on the governing case at every moment of the demands (irrigation blocks) kept in the project. */
  moments?: { name: string; minP: number; minAt: string; maxP: number; pass: boolean }[];
  /** Operations left out because they cannot run at all, in words. */
  told?: string[];
  log: string[];
}

const round = (x: number, k = 1) => +(Math.round(x / k) * k).toFixed(6);

function avCost(r: Rates, it: { inDiameter: number; type?: string }) {
  return (r.airValveFixed + r.airValvePerMm * it.inDiameter * 1000) * (it.type === 'threeStage' ? r.antiSlamFactor : 1);
}
const feedCost = (r: Rates, V: number) => r.feedTankFixed + r.feedTankPerM3 * V ** 0.8;
const dipCost = (r: Rates, V: number) => r.dipTankFixed + r.dipTankPerM3 * V ** 0.8;
const vesselCost = (r: Rates, V: number) => r.vesselFixed + r.vesselPerM3 * V ** 0.8;

/** Designs are searched with the wave speeds adjusted by up to 2 % (the wave speed itself is known to about 10 %):
 *  the time step is then several times longer where air valves cut the pipes at odd places. The design that is
 *  recommended is always run again at the model's own accuracy before it is shown as passing. */
const SCREEN = 0.02;
/** Computing time for the fine check of one design, s. */
const CHECK_TIME = 120;
/** Air valves cut the pipes at odd places and force a very short time step: the search for a size runs coarser still (the
 *  size found is then tested, and enlarged if needed, against every case). */
const coarse = (n: Network): Network => ({ ...n, settings: { ...n.settings, maxAdjust: Math.max(n.settings.maxAdjust, 0.05), rigidTravel: Math.max(n.settings.rigidTravel ?? 0, 0.06) } });
const screen = (n: Network): Network => (n.settings.maxAdjust >= SCREEN ? n : { ...n, settings: { ...n.settings, maxAdjust: SCREEN } });

/** The cases with an option's own operations (a slower closure needs a longer run). */
const withEvents = (scenarios: Scenario[], events?: Record<string, TransientEvent[]>) => (events ? scenarios.map((s) => (events[s.id] ? { ...s, events: events[s.id], duration: Math.max(s.duration, (events[s.id][0]?.duration ?? 0) + 20) } : s)) : scenarios);
/** The power failure that brings the lowest pressure governs, not simply the one with every pump and tank in service. */
export function flagGoverning(scenarios: Scenario[], base: ScenarioResult[]): Scenario[] {
  const at = scenarios.findIndex((s) => s.governing); if (at < 0) return scenarios;
  let k = at; scenarios.forEach((s, i) => { if (s.id.startsWith('pf-') && base[i] && !base[i].pass && base[i].minP < (base[k]?.minP ?? Infinity) - 0.5) k = i; });
  return k === at ? scenarios : scenarios.map((s, i) => ({ ...s, governing: i === k }));
}
const governing = (all: Scenario[], base: ScenarioResult[], scenarios = flagGoverning(all, base)) => scenarios.find((s) => s.governing) ?? scenarios[base.findIndex((r) => !r.pass)] ?? scenarios[0];

/** Run every case on a protected model, with the option's own operations where it changes them. */
function evaluate(net: Network, scenarios: Scenario[], events: Record<string, TransientEvent[]> | undefined, keep: string, aim: Aim) {
  const m = { ...net, settings: { ...net.settings, minPressure: aim.limit } }, results = runScenarios(m, withEvents(scenarios, events), undefined, keep), mine = results.filter((r) => !aim.skip?.has(r.id)), holds = mine.every((r) => r.pass), pass = holds && lowest(mine) >= aim.target;
  return { results, pass, short: holds && !pass ? true : undefined, margin: margin(m, results) };
}

/** What a design is made for: the limit of the project and, above it, the margin chosen by the engineer. */
export interface Aim { limit: number; target: number; /** The margin asked for is more than the line itself has before the event: held to this point. */ capped?: { at: string; p: number }; /** Cases that no protection changes: they need an operating rule (operatingCases). */ skip?: Set<string> }
const lowest = (rs: ScenarioResult[]) => Math.min(...rs.map((r) => r.minP));
export function aimOf(net: Network): Aim {
  const limit = net.settings.minPressure, m = Math.max(0, net.settings.pressureMargin ?? 0); if (!m) return { limit, target: limit };
  const low = steadyLowest(net), room = Math.max(limit, low.p - 0.3); // next to an open tank the pressure is near zero before anything happens
  return room < limit + m ? { limit, target: room, capped: { at: low.at, p: low.p } } : { limit, target: limit + m };
}
/** The model the sizing works on: the margin counts as part of the limit there. */
const aimed = (n: Network, aim: Aim): Network => ({ ...n, settings: { ...n.settings, minPressure: aim.target } });
/** Valve operations and pump starts whose pressure goes over the class without any low pressure: tanks and air valves at the
 *  pumps do not change them. A slower stroke, a pilot or an operating rule does. */
function operatingCases(scenarios: Scenario[], base: ScenarioResult[], aim: Aim): Set<string> {
  return new Set(base.filter((r) => { const s = scenarios.find((x) => x.id === r.id); return !r.pass && r.maxRatio > 1 && r.minP >= aim.target && r.cavity <= 1e-4 && !!s && s.events.length > 0 && s.events.every((e) => e.kind === 'valveClose' || e.kind === 'valveOpen' || (e.kind === 'pumpTrip' && e.pumpMode === 'start')); }).map((r) => r.id));
}
const enough = (base: ScenarioResult[], aim: Aim) => base.every((r) => r.pass) && lowest(base) >= aim.target;

export type Branch = 'dipTube' | 'proposed' | 'fewValves' | 'airValves' | 'vessel' | 'inertia' | 'feedTank' | 'vesselFeed' | 'slower';
export interface StudyOptions { rates?: Partial<Rates>; onProgress?: (msg: string) => void; onOption?: (o: ProtectionOption) => void }

/** Design and compare the protection. `scenarios` come from standardScenarios(net). The parts can also run side by
 *  side: studyBase, then every branch of studyBranches at once, then studyFinish (ui/client.ts runStudy). */
export function designProtection(net: Network, scenarios: Scenario[], o: StudyOptions = {}): ProtectionStudy {
  const log: string[] = [];
  const say = (m: string) => { log.push(m); o.onProgress?.(m); };
  const base = studyBase(net, scenarios, { ...o, onProgress: say });
  scenarios = flagGoverning(scenarios, base);
  const options = studyBranches(net, scenarios, base).flatMap((b) => studyBranch(net, scenarios, base, b, { ...o, onProgress: say }));
  const st = studyFinish(net, scenarios, base, options, { ...o, onProgress: say });
  return { ...st, log };
}

/** Pipes whose pressure before any event is already over their class, in a case that has to be possible: no protection mends that.
 *  They are given the class they need, every option carries the cost, and the designs are judged on the surge alone. */
const strong = new WeakMap<Network, { net: Network; items: CostItem[]; say: string }>();
export function classesFirst(net: Network, scenarios: Scenario[], rates: Rates = DEFAULT_RATES): { net: Network; items: CostItem[]; say: string } {
  const had = strong.get(net); if (had) return had; const blank = classUnknown(net), need = new Map<string, { p: number; of: string }>();
  for (const s of scenarios) { const m = scenarioNet(net, s), H = solveSteady(m).heads, z = new Map(m.nodes.map((n) => [n.id, n.elev])); for (const p of m.pipes) for (const id of [p.from, p.to]) { const h = H.get(id), e = z.get(id); if (h === undefined || e === undefined) continue; const v = h - e; if (v > (need.get(p.id)?.p ?? -Infinity)) need.set(p.id, { p: v, of: s.name }); } }
  const up = new Map<number, { L: number; cost: number; p: number; of: string }>(), pipes = net.pipes.map((p) => {
    const q = need.get(p.id), cls = p.pressureClass ?? 100; if (!q || q.p <= cls) return p; const next = PIPE_CLASSES.find((c) => c >= q.p * 1.1) ?? Math.ceil(q.p * 1.1), a = up.get(next) ?? { L: 0, cost: 0, p: 0, of: '' };
    a.L += p.length; a.cost += rates.pipeClassPerMmPerM * p.diameter * 1000 * p.length * (PIPE_CLASSES.filter((c) => c > cls && c <= next).length || 1); if (q.p > a.p) { a.p = q.p; a.of = q.of; } up.set(next, a); return { ...p, pressureClass: next };
  });
  let top = { p: 0, of: '' }; for (const q of need.values()) if (q.p > top.p) top = q;
  // a class the import put in is no finding: the pipe is taken as strong enough, and what it has to carry is said
  const out = blank ? { net, items: [] as CostItem[], say: `The pressure class of the pipes is not known, so the designs are judged on the low pressures alone. Before any surge the pipes carry up to ${top.p.toFixed(0)} m ("${top.of}"): make sure that their class is above this.` } : { net: up.size ? { ...net, pipes } : net, items: [...up].sort((a, b) => a[0] - b[0]).map(([c, a]) => ({ what: `Pipe class of ${c} m, whatever the protection`, qty: `${round(a.L)} m`, cost: a.cost })), say: [...up].map(([c, a]) => `${round(a.L)} m of pipe carries up to ${a.p.toFixed(0)} m before any surge ("${a.of}"), more than the class entered: it needs a class of ${c} m, whatever the protection.`).join(' ') };
  strong.set(net, out); if (out.net !== net) strong.set(out.net, { net: out.net, items: [], say: '' }); return out;
}

export function studyBase(given: Network, scenarios: Scenario[], o: StudyOptions = {}): ScenarioResult[] {
  const first = classesFirst(given, scenarios), net = first.net; if (first.say) o.onProgress?.(first.say);
  o.onProgress?.(`Running ${scenarios.length} cases without new protection…`);
  for (const d of drainsAfterStop(net)) o.onProgress?.(`${drainText(d)} An air vessel, however large, would only delay this, so tanks and valves that let air in are compared.`);
  const aim = aimOf(net); if (aim.target > aim.limit) o.onProgress?.(`Designing for ${aim.target.toFixed(1)} m: the limit of ${aim.limit.toFixed(1)} m and a margin of ${(aim.target - aim.limit).toFixed(1)} m.`);
  if (aim.capped) o.onProgress?.(`The margin asked for is more than the line has before the event (${aim.capped.p.toFixed(1)} m at ${aim.capped.at}), so it is held to ${(aim.target - aim.limit).toFixed(1)} m.`);
  const gov = scenarios.find((s) => s.governing) ?? scenarios[0];
  const base = runScenarios(screen(net), scenarios, undefined, gov?.id);
  // another case governs: keep its envelope instead
  const g2 = governing(scenarios, base);
  if (g2 && g2.id !== gov?.id) { const k = scenarios.findIndex((s) => s.id === g2.id); base[k] = runScenarios(screen(net), [g2], undefined, g2.id)[0]; }
  return base;
}

/** The kinds of protection worth trying for these results. */
export function studyBranches(given: Network, scenarios: Scenario[], base: ScenarioResult[]): Branch[] {
  const net = classesFirst(given, scenarios).net;
  const aim = aimOf(net); if (enough(base, aim)) return [];
  const low = base.some((r) => r.minP < aim.target || r.cavity > 1e-4), pumped = pumpStations(net).some((s) => s.running.length);
  const network = net.pipes.length - net.nodes.length + 1 > 0 || net.pipes.length > 60;
  // a line that empties by gravity would draw on a closed vessel for ever: only a tank that lets air in ends well there
  const drains = drainsAfterStop(net).length > 0;
  return [
    ...(low && pumped && net.proposal ? ['proposed' as const] : []), ...(low && pumped ? ['dipTube' as const] : []), ...(low && pumped && !drains ? ['vessel' as const] : []), ...(low ? ['fewValves' as const, 'airValves' as const] : []), ...(low && pumped ? ['inertia' as const] : []), ...(low && pumped && (!network || isLine(net)) ? ['feedTank' as const] : []), ...(low && pumped && !drains && isLine(net) && net.pipes.reduce((q, p) => q + p.length, 0) > 5000 ? ['vesselFeed' as const] : []),
    ...(scenarios.some((s, i) => !base[i].pass && s.events.some((e) => e.kind === 'valveClose' || e.kind === 'valveOpen')) ? ['slower' as const] : []),
  ];
}

/** One main from the pumps to its end, whatever number of pieces it is drawn in: no loop, and no side branch longer than 1 % of it. */
export function isLine(net: Network): boolean {
  if (net.pipes.length - net.nodes.length + 1 > 0) return false;
  const at = new Map<string, Network['pipes']>(), all = net.pipes.reduce((q, p) => q + p.length, 0); for (const p of net.pipes) for (const n of [p.from, p.to]) at.set(n, [...(at.get(n) ?? []), p]);
  for (const [n, ps] of at) {
    if (ps.length < 3) continue;
    const arms = ps.map((p0) => { const seen = new Set([n]), q = [p0.from === n ? p0.to : p0.from]; let L = p0.length; while (q.length) { const x = q.pop()!; if (seen.has(x)) continue; seen.add(x); for (const p of at.get(x) ?? []) { const o = p.from === x ? p.to : p.from; if (!seen.has(o)) { L += p.length; q.push(o); } } } return L; }).sort((a, b) => b - a);
    if (arms[2] > 0.01 * all) return false;
  }
  return true;
}

const flywheels = (net0: Network, m: Network, ids: Set<string>, f: number, rates: Rates) => ({
  net: { ...m, pumps: m.pumps.map((p) => (ids.has(p.id) ? { ...p, inertia: round(p.inertia * f, 0.01) } : p)) } as Network,
  items: net0.pumps.filter((p) => ids.has(p.id)).map((p) => ({ what: `Flywheel on ${p.id}`, qty: `+${+(p.inertia * (f - 1)).toFixed(1)} kg·m²`, cost: rates.flywheelFixed + rates.flywheelPerKgm2 * p.inertia * (f - 1) })),
});

/** Pump suction nodes on a pipe where the pressure still fails in this case (ignoring a tank at the pumps). */
function suctionFails(net: Network, nodes: string[], first = 0): string[] {
  // the suction answers at once: its first seconds, at the model's own time step, show what a coarse run rounds off
  const r = first ? runTransient({ ...net, settings: { ...net.settings, duration: Math.min(net.settings.duration, first), runLength: 'fixed' } }, { envelopeOnly: true }) : runSettled(net, { envelopeOnly: true }, { maxRuntimeMs: 4000 });
  return [...new Set(nodes)].filter((id) => {
    const n = net.nodes.find((x) => x.id === id);
    if (!n || n.kind !== 'junction' || n.vessel) return false;
    return net.pipes.some((p) => {
      if (p.from !== id && p.to !== id) return false;
      const e = r.envelopes.find((x) => x.id === p.id);
      return !!e && e.s.some((_, i) => e.hMin[i] - e.z[i] < net.settings.minPressure || e.cavMax[i] > 1e-4 || e.hMax[i] - e.z[i] > classHead(net, p));
    });
  });
}

/** The existing plain air valves near which the pressure comes close to the limit, as anti-slam valves. */
function antiSlamNear(net: Network, low: Map<string, number>, limit: number): { net: Network; ids: string[] } {
  const ids = net.nodes.filter((n) => n.airValve && (n.airValve.type ?? 'double') === 'double' && (low.get(n.id) ?? Infinity) < limit + 2).map((n) => n.id);
  return { ids, net: { ...net, nodes: net.nodes.map((n) => (ids.includes(n.id) ? { ...n, airValve: { ...n.airValve!, type: 'threeStage' as const } } : n)) } };
}

/** The fewest air valves that hold the limit: every place where one could stand is prepared (idle), then the lowest place is given
 *  a valve, again and again, over all the cases that fail. */
function fewValves(net: Network, scenarios: Scenario[], gov: Scenario, say: (m: string) => void): { add: AirValvePlanItem[]; net: Network; changed: string[] } | null {
  const plan = planAirValves(net, { spacing: 250, ...(net.pipes.length > 60 ? { minDiameter: 0.25 } : {}) }).filter((p) => !p.existing).map((p) => ({ ...p, type: 'threeStage' as const, inDiameter: Math.max(p.inDiameter, 0.08), outDiameter: Math.max(p.outDiameter, 0.08) })); if (!plan.length) return null;
  const on = new Set<string>(), limit = net.settings.minPressure, queue = [gov, ...scenarios.filter((s) => s !== gov && s.events.some((e) => e.kind === 'pumpTrip'))];
  // only the stretches that come near the limit in some case are of interest
  const near = new Set<string>(), lows = new Map<string, number>(), coarseRun = (n: Network) => runSettled(n, { envelopeOnly: true }, { maxRuntimeMs: 15000 });
  for (const sc of queue) { const m = scenarioNet(coarse(net), sc), r = coarseRun(m), node = new Map<string, number>(); for (const e of r.envelopes) { const p = m.pipes.find((x) => x.id === e.id)!, low = (s: number) => { let v = Infinity; for (let i = 0; i < e.s.length; i++) if (Math.abs(e.s[i] - s) <= 200) v = Math.min(v, e.hMin[i] - e.z[i]); return v; }; node.set(p.from, Math.min(node.get(p.from) ?? Infinity, low(0))); node.set(p.to, Math.min(node.get(p.to) ?? Infinity, low(p.length))); for (const q of plan) if ('pipe' in q.at && q.at.pipe === e.id && low(q.at.s) < limit + 2) near.add(q.id); } for (const [id, v] of node) lows.set(id, Math.min(lows.get(id) ?? Infinity, v)); for (const q of plan) if ('node' in q.at && (node.get(q.at.node) ?? Infinity) < limit + 2) near.add(q.id); }
  const cand = plan.filter((p) => near.has(p.id)); if (!cand.length) return null;
  const sw = antiSlamNear(net, lows, limit), all = applyAirValvePlan(sw.net, cand);
  const model = (): Network => coarse({ ...all.net, nodes: all.net.nodes.map((n) => { const it = cand.find((p) => all.nodes.get(p.id) === n.id); return it && !on.has(it.id) && n.airValve ? { ...n, airValve: { ...n.airValve, treatAsJunction: true } } : n; }) });
  for (const sc of queue) {
    let best = -Infinity, dull = 0;
    for (let k = 0; k < 30; k++) {
      const m = scenarioNet(model(), sc), r = coarseRun(m);
      // the lowest pressure at every candidate, and between them
      const low = new Map<string, number>(); let min = Infinity;
      for (const e of r.envelopes) { const p = m.pipes.find((x) => x.id === e.id)!; for (let i = 0; i < e.s.length; i++) { const v = e.hMin[i] - e.z[i]; if (v < min) min = v; const end = i < e.s.length / 2 ? p.from : p.to; low.set(end, Math.min(low.get(end) ?? Infinity, v)); } }
      if (min >= limit) break;
      dull = min > best + 0.1 ? 0 : dull + 1; best = Math.max(best, min);
      const next = cand.filter((p) => !on.has(p.id) && low.has(all.nodes.get(p.id)!)).map((p) => ({ p, v: low.get(all.nodes.get(p.id)!)! })).sort((a, b) => a.v - b.v)[0];
      if (!next || next.v >= limit || dull >= 5 || on.size >= 25) { say(`Air valves alone do not hold ${limit} m: with ${on.size} more of them the lowest pressure is still ${best.toFixed(1)} m on "${sc.name}", between valves, where the wave passes before they can answer.`); return null; }
      on.add(next.p.id); say(`Lowest ${min.toFixed(1)} m on "${sc.name}": air valve ${on.size}…`);
    }
  }
  return { add: cand.filter((p) => on.has(p.id)), net: sw.net, changed: sw.ids };
}

/** External inertia a standard (design N) cage motor can start, kg·m²: IEC 60034-12, table 4. P in kW; the pole pairs and the
 *  mains frequency follow from the speed. */
export function motorInertia(kW: number, rpm: number): number {
  const of = [50, 60].flatMap((hz) => [1, 2, 3, 4, 5, 6].map((p) => ({ hz, p, slip: 1 - rpm / ((60 * hz) / p) }))).filter((x) => x.slip >= -0.001 && x.slip < 0.08).sort((a, b) => a.slip - b.slip)[0];
  const { hz, p } = of ?? { hz: 50, p: Math.max(1, Math.round(3000 / Math.max(rpm, 1))) };
  return (hz === 60 ? 0.03 : 0.04) * Math.max(kW, 0.4) ** 0.9 * p ** 2.5;
}

/** One kind of protection: every design of that kind, each tested against every case. */
export function studyBranch(given: Network, scenarios: Scenario[], base: ScenarioResult[], branch: Branch, o: StudyOptions = {}): ProtectionOption[] {
  const net0 = classesFirst(given, scenarios).net;
  const aim = aimOf(net0), net = aimed(screen(net0), aim); aim.skip = operatingCases(scenarios, base, aim); const all = scenarios; scenarios = scenarios.filter((s) => !aim.skip!.has(s.id)); // sized without the cases it cannot change, judged with all
  const rates = { ...DEFAULT_RATES, ...o.rates };
  const say = (m: string) => o.onProgress?.(m);
  const options: ProtectionOption[] = [];
  const own = (m: Network): Network => ({ ...m, settings: net0.settings });
  const push = (id: string, name: string, description: string, pnet: Network, items: CostItem[], events?: Record<string, TransientEvent[]>, done?: ReturnType<typeof evaluate>) => {
    if (!done) say(`Testing "${name}" against every case…`);
    const ev = done && !aim.skip!.size ? done : evaluate(pnet, all, events, gov.id, aim);
    const opt = { id, name, description, net: own(pnet), events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev };
    options.push(opt); o.onOption?.(opt);
    say(`${name}: ${ev.pass ? 'passes every case' : ev.short ? `holds the limit, with a margin of ${ev.margin.toFixed(1)} m only` : `${ev.results.filter((r) => !r.pass).length} of ${ev.results.length} cases still fail`}.`);
  };
  const gov = governing(all, base);
  const govNet = scenarioNet(net, gov);
  const stations = pumpStations(net).filter((s) => s.running.length);
  const isNetwork = net.pipes.length - net.nodes.length + 1 > 0 || net.pipes.length > 60;

  // 1 · air valve plan (AWWA M51 locations, sized for draining and filling; anti-slam where they slam)
  let avNet: Network | null = null, avItems: CostItem[] = [];
  if (branch === 'airValves') {
    try {
      const plan = planAirValves(net, isNetwork ? { minDiameter: 0.25 } : {});
      const fresh = plan.filter((p) => !p.existing);
      if (fresh.length) {
        say(`Air valve plan: ${fresh.length} location${fresh.length > 1 ? 's' : ''}; testing for slam on "${gov.name}"…`);
        const t = testAirValvePlan(govNet, plan, undefined, 4000);
        avNet = applyAirValvePlan(net, t.plan).net;
        avItems = t.plan.filter((p) => !p.existing).map((p) => ({ what: `Air valve ${p.type === 'threeStage' ? '(anti-slam) ' : ''}at ${'node' in p.at ? p.at.node : `${p.at.pipe} ${round(p.at.s)} m`}`, qty: `DN${round(p.inDiameter * 1000)}`, cost: avCost(rates, p) }));
        push('airValves', 'Air valve plan', 'Air valves at the high points, grade changes and long runs (AWWA M51), sized for draining and filling; anti-slam where they slam.', avNet, avItems);
      }
    } catch (e) { say(`Air valve plan not possible: ${(e as Error).message}`); }
  }

  // 1b · air valves only where the pressure falls too low: the candidates of the plan are switched on one after the other
  if (branch === 'fewValves') {
    try {
      const few = fewValves(net, scenarios, gov, say);
      if (few) {
        const m = applyAirValvePlan(few.net, few.add).net, items = [...few.changed.map((id) => { const v = net.nodes.find((n) => n.id === id)!.airValve!; return { what: `Air valve at ${id} changed to anti-slam`, qty: `DN${round(v.inDiameter * 1000)}`, cost: avCost(rates, { ...v, type: 'threeStage' }) }; }), ...few.add.map((p) => ({ what: `Air valve (anti-slam) at ${'node' in p.at ? p.at.node : `${p.at.pipe} ${round(p.at.s)} m`}`, qty: `DN${round(p.inDiameter * 1000)}`, cost: avCost(rates, p) }))];
        push('fewValves', `Anti-slam air valves where the pressure falls (${few.add.length} new${few.changed.length ? `, ${few.changed.length} changed` : ''})`, 'Air valves only at the places that would fall below the limit, letting air in freely and out through a small orifice. They do not replace the valves needed to fill and drain the main.', m, items);
      }
    } catch (e) { say(`Air valves at the low places not possible: ${(e as Error).message}`); }
  }

  // 0 · the design given in the documents, tested as it stands
  if (branch === 'proposed' && net.proposal && stations.length) {
    const node = stations[0].key.split('>')[1], v = net.proposal.vessel;
    const pnet: Network = { ...net, nodes: net.nodes.map((x) => (x.id === node ? { ...x, vessel: v } : x)) };
    push('proposed', `Proposed in the documents: ${net.proposal.name}`, `The design in ${net.proposal.from}, tested on this model as it stands.`, pnet, [{ what: v.dipTube ? `Dipping-tube tank at ${node}` : `Air vessel at ${node}`, qty: `${+v.volume.toFixed(2)} m³`, cost: v.dipTube ? dipCost(rates, v.volume) : vesselCost(rates, v.volume) }]);
  }

  // 1a · dipping-tube tank (vented, no compressor) at each pump station discharge: the smallest that passes
  if (branch === 'dipTube') {
    const drains = drainsAfterStop(net).length > 0, flows = solveSteady(govNet).flows;
    const put = (V: number, share: number) => ({ ...net, nodes: net.nodes.map((x) => { const st = stations.find((s) => s.key.split('>')[1] === x.id); return st ? { ...x, vessel: dippingTank(net, x.id, V, st.running.reduce((s, id) => s + Math.abs(flows.get(id) ?? 0), 0), share)! } : x; }) }) as Network;
    say(`Sizing a dipping-tube tank at ${stations.map((s) => s.key.split('>')[1]).join(' and ')}: volume and tube length together…`);
    const first = stations[0].key.split('>')[1], tubeOf = (m: Network) => m.nodes.find((x) => x.id === first)!.vessel!.dipTube!.length;
    const side = new Set(stations.flatMap((s) => [...pipesOnSide(net, s.key.split('>')[1])]));
    const found = searchDip((V, share) => { const m = put(V, share); return tryTanks(scenarioNet(m, gov), V, share, tubeOf(m), net.settings.minPressure + 0.5, drains, side); }, { say, giveUp: isNetwork });
    const pick = found.best ?? found.closest!; let V = pick.V;
    // sized on the governing case; another case may need more: the next sizes, tried on the cases that fail
    if (found.best) {
      let bad = scenarios.filter((s) => s.id !== gov.id);
      for (let k = DIP_SIZES.indexOf(V), lastMin = -Infinity; k < Math.min(DIP_SIZES.length - 1, DIP_SIZES.indexOf(found.best.V) + 6);) {
        const rs = bad.map((s) => ({ s, t: tryTanks(scenarioNet(put(DIP_SIZES[k], pick.share), s), DIP_SIZES[k], pick.share, 0, net.settings.minPressure, drains, side) })), fail = rs.filter((r) => !r.t.ok);
        if (!fail.length) { V = DIP_SIZES[k]; break; }
        const low = Math.min(...fail.map((r) => r.t.min)); if (low < lastMin + 0.05) break; lastMin = low; // larger does not help this case
        bad = [...fail.map((r) => r.s), ...bad.filter((s) => !fail.some((r) => r.s === s))]; k++; say(`${DIP_SIZES[k - 1]} m³ is not enough for "${fail[0].s.name}" (${fail[0].t.min.toFixed(1)} m); trying ${DIP_SIZES[k]} m³…`);
      }
    }
    if (!found.best) say(`No dipping-tube tank up to ${found.largest} m³ is enough on its own (the lowest pressure stays at ${pick.min.toFixed(1)} m, ${pick.at}).`);
    const dnet = put(V, pick.share), items = stations.map((s) => ({ what: `Dipping-tube tank at ${s.key.split('>')[1]}`, qty: `${V} m³`, cost: dipCost(rates, V) }));
    push('dipTube', 'Dipping-tube tank at the pumps', `A tank with the air it traps when filled as cushion, open to the air through a tube once the water falls: no compressor. The tube (${tubeOf(dnet).toFixed(2)} m) is as long as serves this line best: ${found.tried.length} combinations of volume and length were run.${drains ? ' On this line, which empties by gravity after a stop, it also lets the air in where it does no harm.' : ''}`, dnet, items);
    // the suction main surges on its own side of the pumps, out of reach of the tank: where it comes close to the limit, it gets a small vessel of its own
    const fine = (m: Network): Network => ({ ...m, settings: { ...m.settings, maxAdjust: net0.settings.maxAdjust, minPressure: net.settings.minPressure + 0.5 } });
    const trips = scenarios.filter((q) => q.events.some((e) => e.kind === 'pumpTrip')), bySuction = new Map<string, Scenario>(); for (const q of trips) for (const id of suctionFails(scenarioNet(fine(dnet), q), stations.map((st) => st.key.split('>')[0]), 30)) if (!bySuction.has(id)) bySuction.set(id, q);
    if (bySuction.size) {
      let snet = dnet; const more: CostItem[] = [];
      for (const [id, q] of bySuction) {
        say(`The suction main at ${id} falls close to the limit in "${q.name}": sizing a small air vessel there…`);
        const r = sizeVessel(scenarioNet(fine(snet), q), id, undefined, pipesOnSide(snet, id)); if (!r.ok) { say(`No vessel at ${id}: ${r.message}`); continue; }
        snet = { ...snet, nodes: snet.nodes.map((x) => (x.id === id ? { ...x, vessel: { n: 1.2, kIn: 2.5, kOut: 0.5, gasInput: 'volume' as const, volume: r.volume, gasVolume: r.gasVolume, connDiameter: r.connDiameter || Math.max(0.1, Math.cbrt(r.volume) * 0.12) } } : x)) };
        more.push({ what: `Air vessel at ${id}`, qty: `${+r.volume.toFixed(2)} m³`, cost: vesselCost(rates, r.volume) });
      }
      if (more.length) push('dipTube+suction', 'Dipping-tube tank at the pumps, small vessel on the suction', 'The tank protects the main; the suction main, which surges on its own side of the pumps, has a small vessel of its own.', snet, [...items, ...more]);
    }
    if (!options.some((x) => x.pass)) {
      const plan = planAirValves(dnet, isNetwork ? { minDiameter: 0.25 } : {}).filter((p) => !p.existing);
      if (plan.length) {
        const a = applyAirValvePlan(dnet, plan).net;
        push('dipTube+av', 'Dipping-tube tank and air valves', 'The tank at the pumps, with the air valve plan along the main.', a, [...items, ...plan.map((p) => ({ what: `Air valve at ${'node' in p.at ? p.at.node : `${p.at.pipe} ${round(p.at.s)} m`}`, qty: `DN${round(p.inDiameter * 1000)}`, cost: avCost(rates, p) }))]);
      }
    }
  }

  // 2 · air vessel at each pump station discharge (sized on the governing case, grown until every case passes)
  const vesselOn = (m: Network, label: string, withAv: boolean) => {
    let pnet = m;
    const items: CostItem[] = [];
    const at = stations.map((st) => st.key.split('>')[1]);
    for (let q = 0; q < at.length; q++) {
      const node = at[q];
      say(`Sizing an air vessel at ${node}${withAv ? ' with the air valves in place' : ''}…`);
      const trial = scenarioNet(withAv ? coarse(pnet) : pnet, gov);
      let s = sizeVessel(trial, node);
      // when it cannot pass everywhere: for its own side of the pumps, the other side gets its own vessel below
      const side = pipesOnSide(pnet, node);
      if (!s.ok && side.size < pnet.pipes.length) s = sizeVessel(trial, node, undefined, side);
      let V = s.volume, gas = s.gasVolume;
      if (!s.ok) {
        // the vessel cannot fix every point on its own: take the smallest size that gets (nearly) all it can, and let
        // the other options (air valves, flywheels) or the engineer deal with the rest
        const tr = s.tried.filter((t) => Number.isFinite(t.minPressure));
        if (!tr.length) { say(`No vessel at ${node}: ${s.message}`); return null; }
        const top = Math.max(...tr.map((t) => t.minPressure));
        const pick = tr.filter((t) => t.minPressure >= top - 0.5).sort((a, b) => a.volume - b.volume)[0];
        V = round(pick.volume, 0.1); gas = round(pick.volume * pick.gasFraction, 0.01);
        say(`A vessel at ${node} cannot fix every point on its own (${s.message.split(':')[1]?.split(',')[0]?.trim() ?? 'out of reach'}); using its most effective size, ${V} m³.`);
      }
      pnet = { ...pnet, nodes: pnet.nodes.map((x) => (x.id === node ? { ...x, vessel: { n: 1.2, kIn: 2.5, kOut: 0.5, ...(x.vessel ?? {}), diameter: undefined, gasInput: 'volume', volume: V, gasVolume: gas, connDiameter: s.connDiameter || Math.max(0.1, Math.cbrt(V) * 0.12) } } : x)) };
      items.push({ what: `Air vessel at ${node}`, qty: `${+V.toFixed(1)} m³`, cost: vesselCost(rates, V) });
      // a long suction main surges on its own side of the pumps, out of reach of a vessel on the delivery: when it still
      // fails, it gets its own vessel
      if (q === stations.length - 1) for (const suc of suctionFails(scenarioNet(pnet, gov), stations.map((st) => st.key.split('>')[0]))) at.push(suc);
    }
    let last = -Infinity, done: ReturnType<typeof evaluate> | undefined;
    // grow the vessels together until every case passes (other cases can need more than the governing one)
    for (let k = 0; k < 3; k++) {
      const ev = evaluate(pnet, scenarios, undefined, gov.id, aim);
      if (ev.pass) { done = ev; break; }
      if (ev.margin <= last + 0.01) { done = ev; say(`${label}: a larger vessel does not help further.`); break; }
      last = ev.margin;
      say(`${label}: ${ev.results.filter((r) => !r.pass).length} of ${ev.results.length} cases fail; enlarging the vessel by 50 %…`);
      pnet = { ...pnet, nodes: pnet.nodes.map((x) => (x.vessel && at.includes(x.id) ? { ...x, vessel: { ...x.vessel, volume: round(x.vessel.volume * 1.5, 0.1), gasVolume: round(x.vessel.gasVolume * 1.5, 0.01) } } : x)) };
      items.forEach((it) => { const node = it.what.replace('Air vessel at ', ''); const V = pnet.nodes.find((x) => x.id === node)!.vessel!.volume; it.qty = `${+V.toFixed(1)} m³`; it.cost = vesselCost(rates, V); });
    }
    return { pnet, items, done };
  };
  /** The search runs on a coarse grid with a time cap: a design that just misses in the full calculation gets the next sizes until it holds. */
  const firm = (make: (vs: FitVessel[]) => Network, vs0: FitVessel[], missed?: (r: ScenarioResult) => void, tries = 5): FitVessel[] => {
    let vs = vs0, cases = [gov, ...scenarios.filter((q) => q.id !== gov.id && q.events.some((e) => e.kind === 'pumpTrip'))];
    for (let k = 0; k < tries; k++) {
      const m = make(vs), rs: ScenarioResult[] = []; let bad: ScenarioResult | null = null;
      for (const q of cases) { const r = runScenarios({ ...m, settings: { ...m.settings, minPressure: aim.limit } }, [q])[0]; rs.push(r); if (r.minP < aim.target || r.fails.some((x) => /empties|below/.test(x))) { bad = r; cases = [q, ...cases.filter((x) => x !== q)]; break; } }
      if (!bad) return vs; if (k === tries - 1) { missed?.(bad); return vs; }
      vs = vs.map((v) => ({ ...v, V: VESSEL_SIZES.find((x) => x > v.V * 1.05) ?? v.V })); say(`The full calculation still falls to ${bad.minP.toFixed(1)} m at ${bad.minAt}: ${vs.map((v) => `${v.V} m³ at ${v.node}`).join(', ')}…`);
    }
    return vs;
  };
  const fitItems = (vs: FitVessel[]) => vs.map((v) => ({ what: `Air vessel at ${v.node}`, qty: `${v.V} m³`, cost: vesselCost(rates, v.V) }));
  if (stations.length && isNetwork && branch === 'vessel') {
    // a network: every vessel sized on its own side of the pumps, then smaller ones inside the network compared with one at the pumps
    say(`Sizing an air vessel at ${stations.map((s) => s.key.split('>')[1]).join(' and ')}…`);
    const f = fitter(net, scenarios, gov, say), one0 = f.atPumps(), one = one0 && firm((x) => f.put(net, x), one0);
    if (one) push('vessel', 'Air vessel at the pumps', `A hydropneumatic vessel at each pump station discharge feeds the network when the pumps stop${one.some((v) => v.side === 'suction') ? '; the suction main, which surges on its own side of the pumps, has its own vessel' : ''}.`, f.put(net, one), fitItems(one));
    else say('No vessel at the pumps alone is enough: the pressure falls where it cannot reach in time.');
    say('Looking for places inside the network where smaller vessels do the same…');
    for (const many0 of f.spread(one0, (vs) => vs.reduce((c, v) => c + vesselCost(rates, v.V), 0))) {
      const many = firm((x) => f.put(net, x), many0);
      const inside = many.filter((v) => v.side === 'delivery').length - stations.length, suc = many.some((v) => v.side === 'suction');
      if (inside > 0) push(`vessels-${inside}`, `${many.length} air vessels, ${inside} of them inside the network`, `A smaller vessel at the pumps and ${inside > 1 ? 'others' : 'another'} near the places where the pressure falls${suc ? '; the suction main has its own vessel' : ''}. More sites to build, power and maintain.`, f.put(net, many), fitItems(many));
    }
  } else if (stations.length && (branch === 'vessel' || branch === 'airValves')) {
    const v = branch === 'vessel' ? vesselOn(net, 'Air vessel', false) : null;
    if (v) push('vessel', 'Air vessel at the pumps', v.items.length > stations.length ? 'A hydropneumatic vessel at each pump station discharge feeds the main when the pumps stop; the suction main, which surges on its own side of the pumps, has its own vessel.' : 'A hydropneumatic vessel at each pump station discharge feeds the main when the pumps stop.', v.pnet, v.items, undefined, v.done);
    if (avNet && !drainsAfterStop(net).length) {
      const quick = isNetwork ? fitter(avNet, scenarios, gov, say) : null, small = quick?.atPumps() ?? null;
      const va = quick ? (small ? { pnet: quick.put(avNet, small), items: fitItems(small), done: undefined } : null) : vesselOn(avNet, 'Air vessel with air valves', true);
      if (va) push('vessel+av', 'Air vessel and air valves', 'A smaller vessel at the pumps, with the air valve plan along the main.', va.pnet, [...avItems, ...va.items], undefined, va.done);
    }
  }

  // 3 · more inertia (flywheel) on the pumps: slows the run-down
  if (branch === 'inertia') {
    // flywheels are practical up to a few times the pump inertia (motor starting time and bearings limit them)
    const { flows, heads, running } = solveSteady(govNet);
    for (const f of [2, 3, 5]) {
      const w = flywheels(net, net, new Set(stations.flatMap((s) => s.pumps)), f, rates);
      // a wheel the motor cannot start is no option
      const m = stations.flatMap((s) => s.running).map((id) => { const p = net.pumps.find((x) => x.id === id)!, q = Math.abs(flows.get(id) ?? 0) / (running?.get(id) ?? 1), dh = Math.abs((heads.get(p.to) ?? 0) - (heads.get(p.from) ?? 0)), kW = (9.81 * q * dh * 1.1) / Math.max(0.4, p.efficiency || 0.75); return { J: p.inertia * f, kW, max: motorInertia(kW, p.speed) }; }).sort((a, b) => b.J / b.max - a.J / a.max)[0];
      if (m && m.J > m.max) { say(`Flywheels (${f}× inertia): ${m.J.toFixed(1)} kg·m² is more than a standard ${m.kW.toFixed(0)} kW motor can start (${m.max.toFixed(1)} kg·m², IEC 60034-12); not taken.`); break; }
      push(`inertia-${f}`, `Flywheels (${f}× inertia)`, `Flywheels raise the rotating inertia ${f} times, so the pumps run down more slowly.${m ? ` Each set then has ${m.J.toFixed(1)} kg·m²; a standard cage motor of about ${m.kW.toFixed(0)} kW starts up to ${m.max.toFixed(1)} kg·m² (IEC 60034-12).` : ''} Have the motor supplier confirm the starting time.`, w.net, w.items);
      if (options[options.length - 1].pass) break;
    }
  }

  // 4 · one-way feed tank at the worst low point (pumped mains)
  if (branch === 'feedTank') {
    const worst = base.reduce((a, b) => (b.minP < a.minP ? b : a));
    const pipeId = worst.minAt.split(' at ')[0];
    const p = net.pipes.find((x) => x.id === pipeId);
    if (p) {
      const node = [p.from, p.to].map((id) => net.nodes.find((n) => n.id === id)!).filter((n) => n.kind !== 'reservoir').sort((a, b) => b.elev - a.elev)[0];
      if (node) {
        const pnet: Network = { ...net, nodes: net.nodes.map((n) => (n.id === node.id ? { ...n, ...deviceDefaults('feedTank', n, p.diameter) } : n)) };
        const t = pnet.nodes.find((n) => n.id === node.id)!.tank!;
        const V = (Math.PI / 4) * t.diameter! ** 2 * (t.topElev - t.bottomElev);
        push('feedTank', `Feed tank at ${node.id}`, 'A one-way tank at the high point lets water into the main when the pressure drops, so no vapour forms there.', pnet, [{ what: `Feed tank at ${node.id}`, qty: `${+V.toFixed(0)} m³`, cost: feedCost(rates, V) }]);
      }
    }
  }

  // 4b · a long main over hills: a vessel at the pumps, and one-way tanks on the high points it cannot hold in time
  if (branch === 'vesselFeed' && stations.length) {
    const size = new Map<string, number>(); for (const p of net.pipes) for (const n of [p.from, p.to]) size.set(n, Math.max(size.get(n) ?? 0, p.diameter));
    const steady = solveSteady(govNet), withTanks = (ts: { id: string; D: number }[]): Network => ({ ...net, nodes: net.nodes.map((n) => { const t = ts.find((x) => x.id === n.id); if (!t) return n; const c = Math.max(0.1, Math.round((size.get(n.id) ?? 0.3) * 0.6 * 20) / 20); return { ...n, airValve: undefined, tank: { diameter: t.D, bottomElev: n.elev + 1, topElev: n.elev + 6.3, connDiameter: c, kIn: 2, kOut: 2, oneWay: true, initialLevel: n.elev + 6 } }; }) });
    const tanks: { id: string; D: number }[] = [], at = new Map(net.nodes.map((n) => [n.id, n])), gap = (a: string, b: string) => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y), ends = net.nodes.filter((n) => n.kind === 'reservoir').map((n) => n.id), span = Math.max(...ends.flatMap((a) => ends.map((b) => gap(a, b))), 1);
    say('Looking for high points that a vessel at the pumps cannot hold, for one-way tanks there…');
    let V = 100, now = Infinity;
    for (let k = 0; k < 4; k++) {
      const f = fitter(withTanks(tanks), scenarios, gov, say); let look = f.lows(V);
      if (!look.length && !tanks.length) { V = 40; look = f.lows(V); }
      if (!look.length) break; if (now === Infinity) now = f.probe(V).short;
      // high points among what falls too low, apart from each other and from the ends; the line must stand above the tank in service, or it would run empty
      const high: typeof look = []; for (const x of [...look].sort((a, b) => b.elev - a.elev || a.min - b.min)) if (high.length < 4 && ends.every((e) => gap(e, x.id) > 0.03 * span) && high.every((h) => gap(h.id, x.id) > 0.05 * span) && tanks.every((t) => gap(t.id, x.id) > 0.03 * span) && (steady.heads.get(x.id) ?? 0) > x.elev + 6.5) high.push(x);
      const tests = high.map((x) => { const D = Math.max(3, Math.round((size.get(x.id) ?? 0.5) * 7)), r = fitter(withTanks([...tanks, { id: x.id, D }]), scenarios, gov, () => {}).probe(V); say(`One-way tank at ${x.id} (${x.elev.toFixed(1)} m) with a vessel of ${V} m³ at the pumps: lowest pressure ${r.min.toFixed(1)} m.`); return { x, D, r }; }).sort((a, b) => a.r.short - b.r.short || b.r.min - a.r.min);
      if (!tests.length || tests[0].r.short > 0.9 * now) break;
      now = tests[0].r.short; tanks.push({ id: tests[0].x.id, D: tests[0].D });
      if (now <= 0) break;
    }
    if (tanks.length) {
      const f = fitter(withTanks(tanks), scenarios, gov, say); let vs = f.atPumps();
      if (vs) {
        // the tanks as large as they are used, and a quarter more
        const V0 = vs; let sized: { id: string; D: number }[] = [];
        for (let k = 0; k < 3; k++) {
          const g = fitter(withTanks(tanks), scenarios, gov, say), used = g.used(V0); // each as large as it is used, and a quarter more
          sized = tanks.map((t) => { const V = Math.max(10, (used.get(t.id) ?? 0) * 1.25); return { id: t.id, D: Math.max(1.5, Math.round(Math.sqrt((4 * V) / (Math.PI * 5)) * 2) / 2) }; });
          let bad = null as ScenarioResult | null; vs = firm((x) => f.put(withTanks(sized), x), V0, (r) => { bad = r; }, k < 2 ? 2 : 5); // with the tanks as they will be built
          if (!bad) break;
          // still too low somewhere: at another high point, that one gets its tank; otherwise the vessel has to do it
          const p = net.pipes.find((x) => x.id === (bad as ScenarioResult).minAt.split(' at ')[0]), near = p && net.nodes.filter((n) => n.kind === 'junction' && gap(n.id, p.from) < 0.04 * span && ends.every((e) => gap(e, n.id) > 0.03 * span) && tanks.every((t) => gap(t.id, n.id) > 0.03 * span) && (steady.heads.get(n.id) ?? 0) > n.elev + 6.5).sort((x, y) => y.elev - x.elev)[0];
          if (!near || k === 2) { vs = firm((x) => f.put(withTanks(sized), x), vs); break; }
          tanks.push({ id: near.id, D: Math.max(3, Math.round((size.get(near.id) ?? 0.5) * 7)) }); say(`The low point is now at ${near.id} (${near.elev.toFixed(1)} m): another high point, tried with its own one-way tank.`);
        }
        const pnet = f.put(withTanks(sized), vs), items = [...fitItems(vs), ...sized.map((t) => { const V = (Math.PI / 4) * t.D ** 2 * 5; return { what: `One-way tank at ${t.id}`, qty: `${V.toFixed(0)} m³ (Ø${t.D} × 5 m)`, cost: feedCost(rates, V) }; })];
        push('vesselFeed', `Air vessel and ${sized.length === 1 ? 'a one-way tank' : `${sized.length} one-way tanks`}`, `The vessel feeds the main while the pumps stop; ${sized.length === 1 ? 'a one-way tank' : 'one-way tanks'} at ${sized.map((t) => t.id).join(', ')} ${sized.length === 1 ? 'lets' : 'let'} water in where the main passes high ground, too far away for the vessel. Fill each tank from the main through a small line with a float valve, and keep an air release valve at the point.`, pnet, items);
      } else say('Even with one-way tanks no vessel at the pumps is enough.');
    } else say('No high point needs a one-way tank.');
  }

  // 5 · slower closures where a valve or turbine gate case fails
  const closeFails = branch !== 'slower' ? [] : all.filter((s, i) => !base[i].pass && s.events.some((e) => e.kind === 'valveClose' || e.kind === 'valveOpen'));
  if (closeFails.length) {
    const events: Record<string, TransientEvent[]> = {};
    const items: CostItem[] = [];
    for (const s of closeFails) {
      // the shortest stroke that passes: longer strokes, each with the valve's own law and with a law that cuts the
      // flow gradually to the end (exponent 2)
      let ev = s.events;
      search: for (const f of [2, 4, 8, 16]) {
        for (const ex of [undefined, 2]) {
          ev = s.events.map((e) => (e.kind === 'valveClose' || e.kind === 'valveOpen' ? { ...e, duration: Math.round((e.duration ?? 10) * f), ...(ex ? { exponent: ex } : {}) } : e));
          const r = runScenarios(net, [{ ...s, events: ev, duration: Math.max(s.duration, (ev[0].duration ?? 0) + 20) }]);
          if (r[0].pass) break search;
        }
      }
      events[s.id] = ev;
    }
    // one item per valve: the slowest stroke any case needed
    const per = new Map<string, number>();
    for (const ev of Object.values(events)) for (const e of ev) if (e.kind === 'valveClose' || e.kind === 'valveOpen') for (const t of e.targets) per.set(t, Math.max(per.get(t) ?? 0, e.duration ?? 0));
    for (const [v, d] of per) items.push({ what: `Stroke of ${v} at least ${d} s`, qty: 'actuator / procedure', cost: rates.slowerClosure });
    push('slower', 'Slower valve closure', 'The valves (or turbine gates) close more slowly, so the flow is cut gradually.', net, items, events);
  }
  return options;
}

/** Combine what does not pass alone, rank, confirm the recommended design at full accuracy, and check it against
 *  uncertain inputs. */
export function studyFinish(given: Network, scenarios: Scenario[], base: ScenarioResult[], tried: ProtectionOption[], o: StudyOptions = {}): ProtectionStudy {
  const first1 = classesFirst(given, scenarios), net0 = first1.net;
  let aim = aimOf(net0); const net = aimed(screen(net0), aim), rates = { ...DEFAULT_RATES, ...o.rates }, log: string[] = [];
  const say = (m: string) => { log.push(m); o.onProgress?.(m); };
  const withClass = (x: ProtectionOption) => { if (first1.items.length && !x.items.some((i) => i.what === first1.items[0].what)) { x.items = [...x.items, ...first1.items]; x.cost += first1.items.reduce((q, i) => q + i.cost, 0); } return x; };
  const options = tried.map(withClass);
  if (enough(base, aim)) {
    say('Every case passes as the model stands: no further protection is needed.');
    const none: ProtectionOption = { id: 'none', name: 'No further protection', description: 'Every case passes with the model as it is.', net: net0, items: [], cost: 0, results: base, pass: true, margin: margin(net0, base) }; withClass(none);
    return { base, aim, options: [none], best: none, log };
  }
  const gov = governing(scenarios, base);
  const highFails = base.some((r) => r.maxRatio > 1 && !operatingCases(scenarios, base, aim).has(r.id));
  const stations = pumpStations(net).filter((s) => s.running.length);
  const push = (id: string, name: string, description: string, pnet: Network, items: CostItem[], events?: Record<string, TransientEvent[]>) => {
    say(`Testing "${name}" against every case…`);
    const ev = evaluate(screen(pnet), scenarios, events, gov.id, aim);
    const opt = { id, name, description, net: { ...pnet, settings: net0.settings }, events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev };
    withClass(opt); options.push(opt); o.onOption?.(opt);
    say(`${name}: ${ev.pass ? 'passes every case' : ev.short ? `holds the limit, with a margin of ${ev.margin.toFixed(1)} m only` : `${ev.results.filter((r) => !r.pass).length} of ${ev.results.length} cases still fail`}.`);
  };

  // operations that go over the pipe class whatever the protection: no option is blamed for them; a slower stroke that does
  // solve one is added to the other options
  const over = operatingCases(scenarios, base, aim), stuck = new Set([...over].filter((id) => options.every((x) => !x.results.find((r) => r.id === id)?.pass)));
  aim.skip = stuck; const judge = (x: ProtectionOption) => { const mine = x.results.filter((r) => !stuck.has(r.id)), holds = mine.every((r) => r.pass); x.pass = holds && lowest(mine) >= aim.target; x.short = holds && !x.pass ? true : undefined; };
  options.forEach(judge);
  const slow = options.find((x) => x.id === 'slower' && x.events);
  if (slow) for (const x of options) {
    if (x === slow || x.pass || x.events) continue; const left = x.results.filter((r) => !r.pass && !stuck.has(r.id)), fixed = left.filter((r) => over.has(r.id) && slow.results.find((q) => q.id === r.id)?.pass);
    if (!fixed.length || fixed.length < left.length) continue;
    const cases = scenarios.filter((q) => fixed.some((r) => r.id === q.id)), ev = Object.fromEntries(cases.map((q) => [q.id, slow.events![q.id]])), rs = runScenarios({ ...screen(x.net), settings: { ...screen(x.net).settings, minPressure: aim.limit } }, withEvents(cases, ev), undefined, gov.id);
    if (!rs.every((r) => r.pass)) continue;
    x.results = x.results.map((r) => rs.find((q) => q.id === r.id) ?? r); x.events = ev; x.items = [...x.items, ...slow.items]; x.cost += slow.cost; x.name += ' and slower valve closure'; judge(x);
  }
  const operate = [...stuck].map((id) => { const b = base.find((r) => r.id === id)!, s = scenarios.find((q) => q.id === id)!; return { name: b.name, maxP: b.maxP, at: b.maxAt, ratio: b.maxRatio, rule: s.events.some((e) => e.kind === 'pumpTrip') ? ('start' as const) : ('valve' as const) }; });
  for (const q of operate) say(`"${q.name}" reaches ${q.maxP.toFixed(0)} m (${Math.round(q.ratio * 100)} % of class) with or without protection: ${q.rule === 'valve' ? 'stop the pumps before the valve shuts, or fit a pilot that pauses it' : 'do not run this pump beside the others, or check the pipe class'}.`);

  // 5b · nothing passes on its own: the best vessel option with flywheels (the vessel protects the main, the extra
  // inertia the parts it cannot reach, such as the suction side)
  if (!options.some((x) => x.pass) && stations.length) {
    const vo = options.filter((x) => x.id === 'vessel' || x.id === 'vessel+av' || x.id.startsWith('dipTube')).sort((a, b) => b.margin - a.margin)[0];
    if (vo) {
      const ids = new Set(stations.flatMap((st) => st.pumps));
      for (const f of [2, 3, 5]) {
        const w = flywheels(net, vo.net, ids, f, rates);
        push(`${vo.id}+inertia-${f}`, `${vo.name} and flywheels (${f}× inertia)`, `${vo.description} Flywheels (${f}× inertia) slow the pump run-down for the parts the vessel cannot reach.`, w.net, [...vo.items, ...w.items]);
        if (options[options.length - 1].pass) break;
      }
    }
  }

  // 6 · stronger pipe where the high pressure exceeds the class (on top of the best low-pressure option)
  if (highFails) {
    const upgrade = (m: Network, rs: ScenarioResult[]) => {
      const items: CostItem[] = [];
      const pipes = m.pipes.map((p) => {
        const need = Math.max(...rs.map((r) => r.pipeMax[p.id] ?? -Infinity)) * 1.1;
        const cls = p.pressureClass ?? 100;
        if (!(need > cls)) return p;
        const next = PIPE_CLASSES.find((c) => c >= need);
        if (!next) return p;
        const steps = PIPE_CLASSES.filter((c) => c > cls && c <= next).length || 1;
        items.push({ what: `Pipe ${p.id} to ${next} m class`, qty: `${round(p.length)} m DN${round(p.diameter * 1000)}`, cost: rates.pipeClassPerMmPerM * p.diameter * 1000 * p.length * steps });
        return { ...p, pressureClass: next };
      });
      return { m: { ...m, pipes }, items };
    };
    const lowBest = options.filter((x) => x.results.every((r) => stuck.has(r.id) || (r.minP >= net.settings.minPressure && r.cavity <= 1e-4))).sort((a, b) => a.cost - b.cost)[0];
    const from = lowBest ?? null;
    const u = upgrade(from?.net ?? net, (from?.results ?? base).filter((r) => !stuck.has(r.id)));
    if (u.items.length) push(from ? `${from.id}+class` : 'class', from ? `${from.name} and stronger pipe` : 'Stronger pipe (higher class)', 'Pipes whose highest pressure exceeds their class move to the next standard class (with 10 % margin).', u.m, [...(from?.items ?? []), ...u.items], from?.events);
  }

  // no design keeps the margin asked for: the ones that hold the limit are compared instead, the largest margin first
  const missed = aim.target > aim.limit && !options.some((x) => x.pass) && options.some((x) => x.short);
  if (missed) { say(`No design keeps a margin of ${(aim.target - aim.limit).toFixed(1)} m: the one that keeps the most is proposed.`); aim = { ...aim, target: aim.limit }; for (const x of options) if (x.short) x.pass = true; }

  // rank: passing options by cost (within 10 % the larger margin wins), then the rest by margin
  const ranked = [...options].sort((a, b) => (a.pass !== b.pass ? (a.pass ? -1 : 1) : a.pass && !missed ? (Math.abs(a.cost - b.cost) <= 0.1 * Math.max(a.cost, b.cost, 1) ? b.margin - a.margin : a.cost - b.cost) : b.margin - a.margin));
  // the cheapest design is run again at the model's own accuracy; a vessel that just misses is enlarged a little
  let best: ProtectionOption | null = null;
  for (const c of ranked) {
    if (!c.pass) break;
    say(`Confirming ${c.name.toLowerCase()} at full accuracy…`);
    let ev = evaluate(c.net, scenarios, c.events, gov.id, aim);
    for (let k = 0; !ev.pass && k < 4 && c.items.some((it) => it.what.startsWith('Air vessel at ')); k++) {
      const at = new Set(c.items.filter((it) => it.what.startsWith('Air vessel at ')).map((it) => it.what.replace('Air vessel at ', '')));
      c.net = { ...c.net, nodes: c.net.nodes.map((x) => (at.has(x.id) && x.vessel ? { ...x, vessel: { ...x.vessel, volume: round(x.vessel.volume * 1.1, x.vessel.volume < 1 ? 0.01 : 0.1), gasVolume: round(x.vessel.gasVolume * 1.1, 0.01) } } : x)) };
      c.items = c.items.map((it) => { const v = c.net.nodes.find((x) => it.what === `Air vessel at ${x.id}`)?.vessel?.volume; return v ? { ...it, qty: `${+v.toFixed(1)} m³`, cost: vesselCost(rates, v) } : it; });
      c.cost = c.items.reduce((q, it) => q + it.cost, 0);
      const tk = c.net.nodes.find((x) => at.has(x.id) && x.vessel?.dipTube)?.vessel; if (tk) c.description = c.description.replace(/The tube \([\d.]+ m\)/, `The tube (${tk.dipTube!.length.toFixed(2)} m)`);
      ev = evaluate(c.net, scenarios, c.events, gov.id, aim);
    }
    let was = -Infinity;
    for (let k = 0; !ev.pass && k < 4 && lowest(ev.results) > was + 0.05 && c.id !== 'proposed' && c.items.some((it) => it.what.startsWith('Dipping-tube tank at ')) && ev.results.every((r) => r.pass || (r.maxRatio <= 1 && r.minP > aim.target - 1.5)); k++) {
      const at = new Set(c.items.filter((it) => it.what.startsWith('Dipping-tube tank at ')).map((it) => it.what.replace('Dipping-tube tank at ', ''))), prev = c.net;
      c.net = { ...prev, nodes: prev.nodes.map((x) => (at.has(x.id) && x.vessel?.dipTube ? { ...x, vessel: resizeDip(prev, x.id, x.vessel, DIP_SIZES.find((v) => v > x.vessel!.volume + 1e-6) ?? round(x.vessel.volume * 1.25, 1)) } : x)) };
      c.items = c.items.map((it) => { const v = c.net.nodes.find((x) => it.what === `Dipping-tube tank at ${x.id}`)?.vessel?.volume; return v ? { ...it, qty: `${+v.toFixed(1)} m³`, cost: dipCost(rates, v) } : it; }); c.cost = c.items.reduce((q, it) => q + it.cost, 0);
      say(`${c.name}: the size just misses at full accuracy; trying ${c.items.filter((it) => it.what.startsWith('Dipping-tube tank at ')).map((it) => it.qty).join(' and ')}…`); was = lowest(ev.results); ev = evaluate(c.net, scenarios, c.events, gov.id, aim); // a larger tank that does not help is not the answer
    }
    Object.assign(c, ev);
    if (c.pass) { best = c; break; }
    say(`${c.name} does not hold at full accuracy; trying the next one.`);
  }
  ranked.sort((a, b) => (a === best ? -1 : b === best ? 1 : a.pass !== b.pass ? (a.pass ? -1 : 1) : 0));
  let robustness: ProtectionStudy['robustness'], accuracy: ProtectionStudy['accuracy'], trust: ProtectionStudy['trust'];
  if (best) {
    say(`Recommended: ${best.name}. Checking it against uncertain inputs (wave speed, closure time, inertia)…`);
    const sized = (o: ProtectionOption) => o.id !== 'proposed' && o.items.some((it) => /^(Dipping-tube tank|Air vessel) at /.test(it.what));
    const tanksOf = (o: ProtectionOption) => new Set(o.items.filter((it) => /^(Dipping-tube tank|Air vessel) at /.test(it.what)).map((it) => it.what.replace(/^.* at /, '')));
    /** The same design with its tanks at another volume. */
    const resize = (o: ProtectionOption, V: (v: number, dip: boolean) => number): Network => { const at = tanksOf(o); return { ...o.net, nodes: o.net.nodes.map((x) => { if (!at.has(x.id) || !x.vessel) return x; const v = V(x.vessel.volume, !!x.vessel.dipTube); if (x.vessel.dipTube) return { ...x, vessel: resizeDip(o.net, x.id, x.vessel, v) }; return { ...x, vessel: { ...x.vessel, volume: v, gasVolume: round((x.vessel.gasVolume * v) / x.vessel.volume, 0.001) } }; }) }; };
    const lim = aim.limit, coarse = net.pipes.length - net.nodes.length + 1 > 0 || net.pipes.length > 60;
    /** The governing case of a design, the step halved until the pressures settle, like in a run of its own. */
    const finer = (o: ProtectionOption) => {
      say(`Checking ${o.name.toLowerCase()} with finer time steps…`);
      const own = scenarioNet(o.net, o.events?.[gov.id] ? { ...gov, events: o.events[gov.id] } : gov), m = { ...own, settings: { ...own.settings, accuracy: 'auto' as const, accuracyTime: Math.min(own.settings.accuracyTime ?? CHECK_TIME, CHECK_TIME) } }, r = runChecked(m, { envelopeOnly: true }), c = r.accuracy?.change;
      if (!c) return null; accuracy = { lowest: c.low, highest: c.high }; return summarise(m, gov, r);
    };
    /** `quick` stops at the first input that breaks the design. Networks use the grid of the search (within 0.05 m of the fine one, a third of the time). */
    const check = (o: ProtectionOption, quick = false): NonNullable<ProtectionStudy['robustness']> => {
      const own = coarse ? { ...o.net, settings: { ...o.net.settings, maxAdjust: Math.max(o.net.settings.maxAdjust, 0.1), rigidTravel: Math.max(o.net.settings.rigidTravel ?? 0, 0.1) } } : o.net;
      const at = (n: Network) => scenarioNet(n, o.events?.[gov.id] ? { ...gov, events: o.events[gov.id] } : gov), gNet = at(own), variants: string[] = [];
      let minP = Infinity, maxRatio = 0;
      const add = (s: { minP: number; maxRatio: number }) => { minP = Math.min(minP, s.minP); maxRatio = Math.max(maxRatio, s.maxRatio); return quick && (minP < lim || maxRatio > 1); };
      const out = () => ({ pass: minP >= lim && maxRatio <= 1, minPressure: minP, maxRatio, variants });
      const r0 = runSettled(gNet, { steady: solveSteady(gNet), envelopeOnly: true });
      if (add(summarise(gNet, gov, r0))) return out();
      if (sized(o)) { // a size that only just works, with failure one step below it, is no design
        const g2 = at(resize({ ...o, net: own }, (v) => v * 0.8)); variants.push('Tank 20 % smaller');
        if (add(summarise(g2, gov, runSettled(g2, { steady: solveSteady(g2), envelopeOnly: true })))) return out();
      }
      const u = uncertainty(gNet, r0); variants.unshift(...u.runs.map((r) => r.label));
      for (const e of u.envelopes) {
        const cls = classHead(gNet, gNet.pipes.find((p) => p.id === e.id));
        for (let i = 0; i < e.s.length; i++) { minP = Math.min(minP, e.hMin[i] - e.z[i]); maxRatio = Math.max(maxRatio, (e.hMax[i] - e.z[i]) / cls); }
      }
      // the calculation itself: a coarse time step rounds off short, sharp drops, so the design must hold with a finer one too
      // where the project asks for the best accuracy the step is halved until the pressures settle, like in a run of its own
      const best = levelOf(net0.settings) === 'auto';
      if (best && minP >= lim && maxRatio <= 1) { const f = finer(o); if (f) { add(f); variants.push('Finer time steps'); }
      } else if (!best && r0.runtimeMs < 20000) {
        const a = extremes(r0), fine = runSettled(gNet, { steady: solveSteady(gNet), envelopeOnly: true, dtMax: r0.dt / 2 }, { maxRuntimeMs: 90000 }), b = extremes(fine);
        accuracy = { lowest: Math.abs(a.low - b.low), highest: Math.abs(a.high - b.high) }; add(summarise(gNet, gov, fine)); variants.push('Half the time step');
      }
      return out();
    };
    // The cheapest design that also holds with the inputs that are never known exactly. A tank that only just passes is
    // enlarged step by step; it then competes, by cost, with the other designs that pass.
    interface Try { of: ProtectionOption; o: ProtectionOption; steps: number; /** The size before a large step: one in between may do. */ jumped?: ProtectionOption }
    /** The same design with its tanks enlarged. */
    const larger = (o: ProtectionOption, by: number): ProtectionOption => {
      const c: ProtectionOption = { ...o, net: resize(o, (v, dip) => (dip ? DIP_SIZES.find((x) => x > v + 1e-6) ?? round(v * 1.25, 1) : round(v * by, 0.1))) }, at = tanksOf(o);
      c.items = o.items.map((it) => { const v = c.net.nodes.find((x) => it.what.endsWith(` at ${x.id}`) && at.has(x.id))?.vessel; return v ? { ...it, qty: `${+v.volume.toFixed(1)} m³`, cost: v.dipTube ? dipCost(rates, v.volume) : vesselCost(rates, v.volume) } : it; });
      c.cost = c.items.reduce((q, it) => q + it.cost, 0); return c;
    };
    const first = best, queue: Try[] = [{ of: best, o: best, steps: 0 }]; let opened = false, first0: ReturnType<typeof check> | null = null;
    for (let k = 0; k < 12 && queue.length; k++) {
      if (!missed) queue.sort((a, b) => a.o.cost - b.o.cost); const t = queue.shift()!; let r = check(t.o, sized(t.o)); first0 ??= r;
      if (r.pass) {
        if (t.jumped) { const mid = larger(t.jumped, 1.2), q = mid.cost < t.o.cost ? check(mid, true) : null; if (q?.pass) { t.o = mid; r = q; } }
        if (t.o !== first) { Object.assign(t.o, evaluate(t.o.net, scenarios, t.o.events, gov.id, aim)); if (!t.o.pass) continue; } // every case, at the model's own accuracy
        delete t.of.reserve; if (t.o !== t.of) Object.assign(t.of, t.o); delete t.of.reserve;
        best = t.of; robustness = r; break;
      }
      if (t.steps === 0) t.of.reserve = r.minPressure;
      if (!sized(first)) break;
      if (sized(t.o) && r.minPressure < lim && t.steps < 7) {
        const far = t.steps > 0 && r.minPressure < lim - 1.5, c = larger(t.o, far ? 1.5 : 1.2); queue.push({ of: t.of, o: c, steps: t.steps + 1, ...(far ? { jumped: t.o } : {}) });
        say(`${t.of.name}: with uncertain inputs the lowest pressure would reach ${r.minPressure.toFixed(1)} m; next size ${c.items.filter((it) => /^(Dipping|Air vessel)/.test(it.what)).map((it) => it.qty).join(' and ')}…`);
      }
      if (!opened) { opened = true; for (const o of ranked) if (o !== first && o.pass) queue.push({ of: o, o, steps: 0 }); }
    }
    if (!robustness) { best = first; robustness = first0!.variants.length > 2 || !sized(first) ? first0! : check(first); }
    if (!accuracy && levelOf(net0.settings) === 'auto') { const f = finer(best); if (f) { const lo = Math.min(robustness.minPressure, f.minP), hi = Math.max(robustness.maxRatio, f.maxRatio); robustness = { ...robustness, minPressure: lo, maxRatio: hi, pass: robustness.pass && lo >= lim && hi <= 1, variants: [...robustness.variants, 'Finer time steps'] }; } }
    if (robustness.pass) delete best.reserve;
    if (best !== first) { say(`${best.name} is recommended: the cheapest design that also holds under the uncertain inputs.`); ranked.sort((a, b) => (a === best ? -1 : b === best ? 1 : 0)); }
    { const tk = best.net.nodes.filter((x) => tanksOf(best!).has(x.id) && x.vessel?.dipTube); if (tk.length) best.description = `${best.description.replace(/The tube \([\d.]+ m\)/, 'The tube')} Size: ${tk.map((x) => { const v = x.vessel!, D = v.diameter!; return `Ø${D.toFixed(2)} × ${((4 * v.volume) / (Math.PI * D * D)).toFixed(2)} m, tube ${v.dipTube!.length.toFixed(2)} m of ${Math.round(v.dipTube!.diameter * 1000)} mm, bottom at ${v.bottomElev!.toFixed(2)} m`; }).join('; ')}.`; }
    say(robustness.pass ? 'It holds under the uncertain inputs.' : `Under the uncertain inputs the lowest pressure reaches ${robustness.minPressure.toFixed(1)} m and the highest ${Math.round(robustness.maxRatio * 100)} % of class: allow a margin.`);
    if (accuracy) say(`Halving the time step changes the lowest pressure by ${(accuracy as { lowest: number }).lowest.toFixed(1)} m and the highest by ${(accuracy as { highest: number }).highest.toFixed(1)} m.`);
    say('Calculating the governing case again with the second, separate program…');
    try { const n = scenarioNet(best.net, best.events?.[gov.id] ? { ...gov, events: best.events[gov.id] } : gov); trust = verify(n, runSettled(n, { steady: solveSteady(n), envelopeOnly: true })); } catch { /* told as missing */ }
    if (trust) say(trust.verdict === 'verified' ? 'The second program gives the same pressures: the design is verified.' : `The design is not verified: ${trust.lines.filter((l) => l.state !== 'ok').map((l) => l.text.toLowerCase()).join('; ')}.`);
  } else say('No single option passes every case: the best compromise is listed first; a combination or a different layout is needed.');
  return { base, ...(operate.length ? { operate } : {}), aim: { ...(missed ? aimOf(net0) : aim), skip: undefined }, options: ranked, best, robustness, accuracy, trust, log };
}

/** The recommended design set up for its governing case (with the option's own operation, e.g. a slower closure),
 *  ready for a full run and the detailed report. */
export function governingRun(study: ProtectionStudy, scenarios: Scenario[]): Network | null {
  const best = study.best;
  if (!best) return null;
  const gov = scenarios.find((s) => s.governing) ?? scenarios[0];
  if (!gov) return best.net;
  const ev = best.events?.[gov.id];
  return scenarioNet(best.net, ev ? { ...gov, events: ev } : gov);
}

/** The recommended design with the demands of each moment the project keeps as a case (import opens them), on the governing case.
 *  The grid is the coarser one of the search. */
export function momentRuns(best: Network, project: Network): { name: string; net: Network }[] {
  const list = (project.cases ?? []).filter((c) => c.id.startsWith('moment-')); if (list.length < 2) return [];
  return resolveCases(list).map((c) => { const d = new Map(c.model.nodes.map((n) => [n.id, n.demand])); return { name: c.name, net: { ...best, cases: undefined, activeCase: undefined, nodes: best.nodes.map((n) => (d.has(n.id) ? { ...n, demand: d.get(n.id) } : n)), settings: { ...best.settings, maxAdjust: Math.max(best.settings.maxAdjust, 0.1), rigidTravel: Math.max(best.settings.rigidTravel ?? 0, 0.1) } } }; });
}
