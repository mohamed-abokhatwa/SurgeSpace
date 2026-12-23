// Autopilot, stage "Protect": the realistic protection options for the system, each tested against EVERY case,
// costed with editable unit rates and ranked — cheapest option that passes every case first, then by margin.
// The recommended option gets an uncertainty check (wave speed, stroke, inertia, time step).
import { pipesOnSide, sizeVessel, uncertainty } from '../../engine/analysis';
import { PIPE_CLASSES } from '../../engine/optimise';
import { solveSteady } from '../../engine/steady';
import { runSettled, runTransient } from '../../engine/transient';
import type { Network, TransientEvent } from '../../engine/types';
import { applyAirValvePlan, planAirValves, testAirValvePlan } from '../airValvePlan';
import { deviceDefaults } from '../elements';
import { summarise, margin, pumpStations, runScenarios, scenarioNet, type Scenario, type ScenarioResult } from './scenarios';

export { DEFAULT_RATES, type Rates } from './rates';
import { drainsAfterStop, drainText } from '../../engine/drain';
import type { SurgeVessel } from '../../engine/types';
import { DEFAULT_RATES, type Rates } from './rates';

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
}
export interface ProtectionStudy {
  base: ScenarioResult[];
  options: ProtectionOption[];
  best: ProtectionOption | null;
  /** The uncertainty check of the recommended option on its governing case. */
  robustness?: { pass: boolean; minPressure: number; maxRatio: number; variants: string[] };
  /** Change of the lowest and highest pressure when the recommended design is run with half the time step, m. */
  accuracy?: { lowest: number; highest: number };
  log: string[];
}

const round = (x: number, k = 1) => Math.round(x / k) * k;

function avCost(r: Rates, it: { inDiameter: number; type?: string }) {
  return (r.airValveFixed + r.airValvePerMm * it.inDiameter * 1000) * (it.type === 'threeStage' ? r.antiSlamFactor : 1);
}
const dipCost = (r: Rates, V: number) => r.dipTankFixed + r.dipTankPerM3 * V ** 0.8;
const vesselCost = (r: Rates, V: number) => r.vesselFixed + r.vesselPerM3 * V ** 0.8;

/** Designs are searched with the wave speeds adjusted by up to 2 % (the wave speed itself is known to about 10 %):
 *  the time step is then several times longer where air valves cut the pipes at odd places. The design that is
 *  recommended is always run again at the model's own accuracy before it is shown as passing. */
const SCREEN = 0.02;
/** Air valves cut the pipes at odd places and force a very short time step: the search for a size runs coarser still (the
 *  size found is then tested, and enlarged if needed, against every case). */
const coarse = (n: Network): Network => ({ ...n, settings: { ...n.settings, maxAdjust: Math.max(n.settings.maxAdjust, 0.05), rigidTravel: Math.max(n.settings.rigidTravel ?? 0, 0.06) } });
const screen = (n: Network): Network => (n.settings.maxAdjust >= SCREEN ? n : { ...n, settings: { ...n.settings, maxAdjust: SCREEN } });

/** The cases with an option's own operations (a slower closure needs a longer run). */
const withEvents = (scenarios: Scenario[], events?: Record<string, TransientEvent[]>) => (events ? scenarios.map((s) => (events[s.id] ? { ...s, events: events[s.id], duration: Math.max(s.duration, (events[s.id][0]?.duration ?? 0) + 20) } : s)) : scenarios);
const governing = (scenarios: Scenario[], base: ScenarioResult[]) => scenarios.find((s) => s.governing) ?? scenarios[base.findIndex((r) => !r.pass)] ?? scenarios[0];

/** Run every case on a protected model, with the option's own operations where it changes them. */
function evaluate(net: Network, scenarios: Scenario[], events: Record<string, TransientEvent[]> | undefined, keep: string) {
  const results = runScenarios(net, withEvents(scenarios, events), undefined, keep);
  return { results, pass: results.every((r) => r.pass), margin: margin(net, results) };
}

export type Branch = 'dipTube' | 'proposed' | 'airValves' | 'vessel' | 'inertia' | 'feedTank' | 'slower';
export interface StudyOptions { rates?: Partial<Rates>; onProgress?: (msg: string) => void; onOption?: (o: ProtectionOption) => void }

/** Design and compare the protection. `scenarios` come from standardScenarios(net). The parts can also run side by
 *  side: studyBase, then every branch of studyBranches at once, then studyFinish (ui/client.ts runStudy). */
export function designProtection(net: Network, scenarios: Scenario[], o: StudyOptions = {}): ProtectionStudy {
  const log: string[] = [];
  const say = (m: string) => { log.push(m); o.onProgress?.(m); };
  const base = studyBase(net, scenarios, { ...o, onProgress: say });
  const options = studyBranches(net, scenarios, base).flatMap((b) => studyBranch(net, scenarios, base, b, { ...o, onProgress: say }));
  const st = studyFinish(net, scenarios, base, options, { ...o, onProgress: say });
  return { ...st, log };
}

export function studyBase(net: Network, scenarios: Scenario[], o: StudyOptions = {}): ScenarioResult[] {
  o.onProgress?.(`Running ${scenarios.length} cases without new protection…`);
  for (const d of drainsAfterStop(net)) o.onProgress?.(`${drainText(d)} An air vessel, however large, would only delay this, so tanks and valves that let air in are compared.`);
  const gov = scenarios.find((s) => s.governing) ?? scenarios[0];
  const base = runScenarios(screen(net), scenarios, undefined, gov?.id);
  // another case governs: keep its envelope instead
  const g2 = governing(scenarios, base);
  if (g2 && g2.id !== gov?.id) { const k = scenarios.indexOf(g2); base[k] = runScenarios(screen(net), [g2], undefined, g2.id)[0]; }
  return base;
}

/** The kinds of protection worth trying for these results. */
export function studyBranches(net: Network, scenarios: Scenario[], base: ScenarioResult[]): Branch[] {
  if (base.every((r) => r.pass)) return [];
  const low = base.some((r) => r.minP < net.settings.minPressure || r.cavity > 1e-4), pumped = pumpStations(net).some((s) => s.running.length);
  const network = net.pipes.length - net.nodes.length + 1 > 0 || net.pipes.length > 60;
  // a line that empties by gravity would draw on a closed vessel for ever: only a tank that lets air in ends well there
  const drains = drainsAfterStop(net).length > 0;
  return [
    ...(low && pumped && net.proposal ? ['proposed' as const] : []), ...(low && pumped ? ['dipTube' as const] : []), ...(low && pumped && !drains ? ['vessel' as const] : []), ...(low ? ['airValves' as const] : []), ...(low && pumped ? ['inertia' as const] : []), ...(low && pumped && !network ? ['feedTank' as const] : []),
    ...(scenarios.some((s, i) => !base[i].pass && s.events.some((e) => e.kind === 'valveClose' || e.kind === 'valveOpen')) ? ['slower' as const] : []),
  ];
}

const flywheels = (net0: Network, m: Network, ids: Set<string>, f: number, rates: Rates) => ({
  net: { ...m, pumps: m.pumps.map((p) => (ids.has(p.id) ? { ...p, inertia: round(p.inertia * f, 0.01) } : p)) } as Network,
  items: net0.pumps.filter((p) => ids.has(p.id)).map((p) => ({ what: `Flywheel on ${p.id}`, qty: `+${+(p.inertia * (f - 1)).toFixed(1)} kg·m²`, cost: rates.flywheelFixed + rates.flywheelPerKgm2 * p.inertia * (f - 1) })),
});

/** Pump suction nodes on a pipe where the pressure still fails in this case (ignoring a tank at the pumps). */
function suctionFails(net: Network, nodes: string[]): string[] {
  const r = runSettled(net, { envelopeOnly: true }, { maxRuntimeMs: 4000 });
  return [...new Set(nodes)].filter((id) => {
    const n = net.nodes.find((x) => x.id === id);
    if (!n || n.kind !== 'junction' || n.vessel) return false;
    return net.pipes.some((p) => {
      if (p.from !== id && p.to !== id) return false;
      const e = r.envelopes.find((x) => x.id === p.id);
      return !!e && e.s.some((_, i) => e.hMin[i] - e.z[i] < net.settings.minPressure || e.cavMax[i] > 1e-4 || e.hMax[i] - e.z[i] > (p.pressureClass ?? 100));
    });
  });
}

const DIP_SIZES = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 65, 80, 100];
/** A vertical dipping-tube tank of volume V at a pump discharge: three diameters high, the tube a quarter of its height,
 *  standing above the highest pipe near the pumps so that its water can reach the line. */
export function dippingTank(net: Network, node: string, V: number, flow: number): SurgeVessel {
  const n = net.nodes.find((x) => x.id === node)!;
  const near = net.pipes.filter((p) => p.length <= 60 && (p.from === node || p.to === node)).map((p) => net.nodes.find((x) => x.id === (p.from === node ? p.to : p.from))!).filter((x) => x.kind === 'junction').map((x) => x.elev);
  const D = Math.cbrt((4 * V) / (3 * Math.PI)), H = 3 * D, conn = Math.max(0.08, Math.min(1, Math.ceil(Math.sqrt((4 * flow) / (Math.PI * 4)) * 40) / 40));
  const tube = Math.max(0.05, round(conn * 0.5, 0.025));
  return { volume: V, gasVolume: round(V * 0.03, 0.001), n: 1.2, connDiameter: conn, kIn: 2.5, kOut: 1, shape: 'vertical', diameter: round(D, 0.05) || 0.5, bottomElev: round(Math.max(n.elev, ...near) + 1.5, 0.01), gasInput: undefined, dipTube: { length: round(Math.max(0.4, H / 4), 0.05), diameter: tube, airIn: tube, airOut: Math.max(0.025, round(tube * 0.5, 0.005)) } };
}

/** One kind of protection: every design of that kind, each tested against every case. */
export function studyBranch(net0: Network, scenarios: Scenario[], base: ScenarioResult[], branch: Branch, o: StudyOptions = {}): ProtectionOption[] {
  const net = screen(net0);
  const rates = { ...DEFAULT_RATES, ...o.rates };
  const say = (m: string) => o.onProgress?.(m);
  const options: ProtectionOption[] = [];
  const own = (m: Network): Network => ({ ...m, settings: net0.settings });
  const push = (id: string, name: string, description: string, pnet: Network, items: CostItem[], events?: Record<string, TransientEvent[]>, done?: ReturnType<typeof evaluate>) => {
    if (!done) say(`Testing "${name}" against every case…`);
    const ev = done ?? evaluate(pnet, scenarios, events, gov.id);
    const opt = { id, name, description, net: own(pnet), events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev };
    options.push(opt); o.onOption?.(opt);
    say(`${name}: ${ev.pass ? 'passes every case' : `${ev.results.filter((r) => !r.pass).length} case(s) still fail`}.`);
  };
  const gov = governing(scenarios, base);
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

  // 0 · the design given in the documents, tested as it stands
  if (branch === 'proposed' && net.proposal && stations.length) {
    const node = stations[0].key.split('>')[1], v = net.proposal.vessel;
    const pnet: Network = { ...net, nodes: net.nodes.map((x) => (x.id === node ? { ...x, vessel: v } : x)) };
    push('proposed', `Proposed in the documents: ${net.proposal.name}`, `The design in ${net.proposal.from}, tested on this model as it stands.`, pnet, [{ what: v.dipTube ? `Dipping-tube tank at ${node}` : `Air vessel at ${node}`, qty: `${+v.volume.toFixed(2)} m³`, cost: v.dipTube ? dipCost(rates, v.volume) : vesselCost(rates, v.volume) }]);
  }

  // 1a · dipping-tube tank (vented, no compressor) at each pump station discharge: the smallest that passes
  if (branch === 'dipTube') {
    const drains = drainsAfterStop(net).length > 0, lim = net.settings.minPressure + 1;
    const flows = solveSteady(govNet).flows;
    const put = (V: number) => ({ ...net, nodes: net.nodes.map((x) => { const st = stations.find((s) => s.key.split('>')[1] === x.id); return st ? { ...x, vessel: dippingTank(net, x.id, V, st.running.reduce((s, id) => s + Math.abs(flows.get(id) ?? 0), 0)) } : x; }) }) as Network;
    say(`Sizing a dipping-tube tank at ${stations.map((s) => s.key.split('>')[1]).join(' and ')}…`);
    const good = (V: number) => {
      const r = runSettled(scenarioNet(put(V), gov), { envelopeOnly: true }, { maxRuntimeMs: 12000, maxDuration: 900 });
      let min = Infinity, ratio = 0, cav = 0;
      for (const e of r.envelopes) { const cls = net.pipes.find((p) => p.id === e.id)?.pressureClass ?? 100; for (let i = 0; i < e.s.length; i++) { min = Math.min(min, e.hMin[i] - e.z[i]); ratio = Math.max(ratio, (e.hMax[i] - e.z[i]) / cls); cav = Math.max(cav, e.cavMax[i]); } }
      return { ok: min >= lim && ratio <= 1 && cav < 1e-4 && (drains || !Object.values(r.vessels).some((v) => v.emptied)), min };
    };
    let lo = -1, hi = DIP_SIZES.length - 1, best = -1, top = -Infinity, topAt = 0;
    // a coarse look first, then narrow: the lowest pressure rises with the volume until something else governs
    for (const k of [6, 11, 15, 18]) { const g = good(DIP_SIZES[k]); if (g.min > top + 0.5) { top = g.min; topAt = k; } if (g.ok) { best = hi = k; break; } lo = k; }
    if (best >= 0) while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (good(DIP_SIZES[mid]).ok) best = hi = mid; else lo = mid; }
    const V = DIP_SIZES[best >= 0 ? best : topAt];
    if (best < 0) say(`No dipping-tube tank up to ${DIP_SIZES[18]} m³ is enough on its own (the lowest pressure stays at ${top.toFixed(1)} m).`);
    const dnet = put(V), items = stations.map((s) => ({ what: `Dipping-tube tank at ${s.key.split('>')[1]}`, qty: `${V} m³`, cost: dipCost(rates, V) }));
    push('dipTube', 'Dipping-tube tank at the pumps', `A tank with the air it traps when filled as cushion, open to the air through a tube once the water falls: no compressor, and the pressure at the pumps cannot fall below atmospheric.${drains ? ' On this line, which empties by gravity after a stop, it also lets the air in where it does no harm.' : ''}`, dnet, items);
    if (!options[options.length - 1].pass) {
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
      const ev = evaluate(pnet, scenarios, undefined, gov.id);
      if (ev.pass) { done = ev; break; }
      if (ev.margin <= last + 0.01) { done = ev; say(`${label}: a larger vessel does not help further.`); break; }
      last = ev.margin;
      say(`${label}: ${ev.results.filter((r) => !r.pass).length} case(s) fail; enlarging the vessel by 50 %…`);
      pnet = { ...pnet, nodes: pnet.nodes.map((x) => (x.vessel && at.includes(x.id) ? { ...x, vessel: { ...x.vessel, volume: round(x.vessel.volume * 1.5, 0.1), gasVolume: round(x.vessel.gasVolume * 1.5, 0.01) } } : x)) };
      items.forEach((it) => { const node = it.what.replace('Air vessel at ', ''); const V = pnet.nodes.find((x) => x.id === node)!.vessel!.volume; it.qty = `${+V.toFixed(1)} m³`; it.cost = vesselCost(rates, V); });
    }
    return { pnet, items, done };
  };
  if (stations.length && (branch === 'vessel' || branch === 'airValves')) {
    const v = branch === 'vessel' ? vesselOn(net, 'Air vessel', false) : null;
    if (v) push('vessel', 'Air vessel at the pumps', v.items.length > stations.length ? 'A hydropneumatic vessel at each pump station discharge feeds the main when the pumps stop; the suction main, which surges on its own side of the pumps, has its own vessel.' : 'A hydropneumatic vessel at each pump station discharge feeds the main when the pumps stop.', v.pnet, v.items, undefined, v.done);
    if (avNet && !drainsAfterStop(net).length) {
      const va = vesselOn(avNet, 'Air vessel with air valves', true);
      if (va) push('vessel+av', 'Air vessel and air valves', 'A smaller vessel at the pumps, with the air valve plan along the main.', va.pnet, [...avItems, ...va.items], undefined, va.done);
    }
  }

  // 3 · more inertia (flywheel) on the pumps: slows the run-down
  if (branch === 'inertia') {
    // flywheels are practical up to a few times the pump inertia (motor starting time and bearings limit them)
    for (const f of [2, 3, 5]) {
      const w = flywheels(net, net, new Set(stations.flatMap((s) => s.pumps)), f, rates);
      push(`inertia-${f}`, `Flywheels (${f}× inertia)`, `Flywheels raise the rotating inertia ${f} times, so the pumps run down more slowly. Check the motor starting time with the motor supplier.`, w.net, w.items);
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
        push('feedTank', `Feed tank at ${node.id}`, 'A one-way tank at the high point lets water into the main when the pressure drops, so no vapour forms there.', pnet, [{ what: `Feed tank at ${node.id}`, qty: `${+V.toFixed(0)} m³`, cost: rates.feedTankFixed + rates.feedTankPerM3 * V }]);
      }
    }
  }

  // 5 · slower closures where a valve or turbine gate case fails
  const closeFails = branch !== 'slower' ? [] : scenarios.filter((s, i) => !base[i].pass && s.events.some((e) => e.kind === 'valveClose' || e.kind === 'valveOpen'));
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
export function studyFinish(net0: Network, scenarios: Scenario[], base: ScenarioResult[], tried: ProtectionOption[], o: StudyOptions = {}): ProtectionStudy {
  const net = screen(net0), rates = { ...DEFAULT_RATES, ...o.rates }, log: string[] = [];
  const say = (m: string) => { log.push(m); o.onProgress?.(m); };
  const options = [...tried];
  if (base.every((r) => r.pass)) {
    say('Every case passes as the model stands: no further protection is needed.');
    const none: ProtectionOption = { id: 'none', name: 'No further protection', description: 'Every case passes with the model as it is.', net: net0, items: [], cost: 0, results: base, pass: true, margin: margin(net0, base) };
    return { base, options: [none], best: none, log };
  }
  const gov = governing(scenarios, base);
  const highFails = base.some((r) => r.maxRatio > 1);
  const stations = pumpStations(net).filter((s) => s.running.length);
  const push = (id: string, name: string, description: string, pnet: Network, items: CostItem[], events?: Record<string, TransientEvent[]>) => {
    say(`Testing "${name}" against every case…`);
    const ev = evaluate(screen(pnet), scenarios, events, gov.id);
    const opt = { id, name, description, net: { ...pnet, settings: net0.settings }, events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev };
    options.push(opt); o.onOption?.(opt);
    say(`${name}: ${ev.pass ? 'passes every case' : `${ev.results.filter((r) => !r.pass).length} case(s) still fail`}.`);
  };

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
    const lowBest = options.filter((x) => x.results.every((r) => r.minP >= net.settings.minPressure && r.cavity <= 1e-4)).sort((a, b) => a.cost - b.cost)[0];
    const from = lowBest ?? null;
    const u = upgrade(from?.net ?? net, from?.results ?? base);
    if (u.items.length) push(from ? `${from.id}+class` : 'class', from ? `${from.name} and stronger pipe` : 'Stronger pipe (higher class)', 'Pipes whose highest pressure exceeds their class move to the next standard class (with 10 % margin).', u.m, [...(from?.items ?? []), ...u.items], from?.events);
  }

  // rank: passing options by cost (within 10 % the larger margin wins), then the rest by margin
  const ranked = [...options].sort((a, b) => (a.pass !== b.pass ? (a.pass ? -1 : 1) : a.pass ? (Math.abs(a.cost - b.cost) <= 0.1 * Math.max(a.cost, b.cost, 1) ? b.margin - a.margin : a.cost - b.cost) : b.margin - a.margin));
  // the cheapest design is run again at the model's own accuracy; a vessel that just misses is enlarged a little
  let best: ProtectionOption | null = null;
  for (const c of ranked) {
    if (!c.pass) break;
    say(`Confirming ${c.name.toLowerCase()} at full accuracy…`);
    let ev = evaluate(c.net, scenarios, c.events, gov.id);
    for (let k = 0; !ev.pass && k < 4 && c.items.some((it) => it.what.startsWith('Air vessel at ')); k++) {
      const at = new Set(c.items.filter((it) => it.what.startsWith('Air vessel at ')).map((it) => it.what.replace('Air vessel at ', '')));
      c.net = { ...c.net, nodes: c.net.nodes.map((x) => (at.has(x.id) && x.vessel ? { ...x, vessel: { ...x.vessel, volume: round(x.vessel.volume * 1.1, 0.1), gasVolume: round(x.vessel.gasVolume * 1.1, 0.01) } } : x)) };
      c.items = c.items.map((it) => { const v = c.net.nodes.find((x) => it.what === `Air vessel at ${x.id}`)?.vessel?.volume; return v ? { ...it, qty: `${+v.toFixed(1)} m³`, cost: vesselCost(rates, v) } : it; });
      c.cost = c.items.reduce((q, it) => q + it.cost, 0);
      ev = evaluate(c.net, scenarios, c.events, gov.id);
    }
    Object.assign(c, ev);
    if (c.pass) { best = c; break; }
    say(`${c.name} does not hold at full accuracy; trying the next one.`);
  }
  ranked.sort((a, b) => (a === best ? -1 : b === best ? 1 : a.pass !== b.pass ? (a.pass ? -1 : 1) : 0));
  let robustness: ProtectionStudy['robustness'], accuracy: ProtectionStudy['accuracy'];
  if (best) {
    say(`Recommended: ${best.name}. Checking it against uncertain inputs (wave speed, closure time, inertia)…`);
    const sized = (o: ProtectionOption) => o.id !== 'proposed' && o.items.some((it) => /^(Dipping-tube tank|Air vessel) at /.test(it.what));
    const tanksOf = (o: ProtectionOption) => new Set(o.items.filter((it) => /^(Dipping-tube tank|Air vessel) at /.test(it.what)).map((it) => it.what.replace(/^.* at /, '')));
    /** The same design with its tanks at another volume. */
    const resize = (o: ProtectionOption, V: (v: number, dip: boolean) => number): Network => { const at = tanksOf(o); return { ...o.net, nodes: o.net.nodes.map((x) => { if (!at.has(x.id) || !x.vessel) return x; const v = V(x.vessel.volume, !!x.vessel.dipTube); if (x.vessel.dipTube) { const d = dippingTank(o.net, x.id, v, 0); return { ...x, vessel: { ...d, connDiameter: x.vessel.connDiameter, dipTube: { ...x.vessel.dipTube, length: d.dipTube!.length } } }; } return { ...x, vessel: { ...x.vessel, volume: v, gasVolume: round((x.vessel.gasVolume * v) / x.vessel.volume, 0.001) } }; }) }; };
    const check = (o: ProtectionOption): NonNullable<ProtectionStudy['robustness']> => {
      const gNet = scenarioNet(o.net, o.events?.[gov.id] ? { ...gov, events: o.events[gov.id] } : gov);
      const r0 = runSettled(gNet, { steady: solveSteady(gNet), envelopeOnly: true });
      const u = uncertainty(gNet, r0);
      let minP = Infinity, maxRatio = 0;
      for (const e of u.envelopes) {
        const cls = gNet.pipes.find((p) => p.id === e.id)?.pressureClass ?? 100;
        for (let i = 0; i < e.s.length; i++) { minP = Math.min(minP, e.hMin[i] - e.z[i]); maxRatio = Math.max(maxRatio, (e.hMax[i] - e.z[i]) / cls); }
      }
      const variants = u.runs.map((r) => r.label);
      if (sized(o)) { // a size that only just works, with failure one step below it, is no design
        const n2 = resize(o, (v) => v * 0.8), g2 = scenarioNet(n2, o.events?.[gov.id] ? { ...gov, events: o.events[gov.id] } : gov), s2 = summarise(g2, gov, runSettled(g2, { steady: solveSteady(g2), envelopeOnly: true }));
        minP = Math.min(minP, s2.minP); maxRatio = Math.max(maxRatio, s2.maxRatio); variants.push('Tank 20 % smaller');
      }
      return { pass: minP >= net.settings.minPressure - 0.5 && maxRatio <= 1, minPressure: minP, maxRatio, variants };
    };
    robustness = check(best);
    // a tank or vessel that only just passes is enlarged until it holds with the inputs that are never known exactly
    let cur = best;
    for (let k = 0; k < 7 && !robustness.pass && robustness.minPressure < net.settings.minPressure && sized(best); k++) {
      const c: ProtectionOption = { ...cur, net: resize(cur, (v, dip) => (dip ? DIP_SIZES.find((x) => x > v + 1e-6) ?? round(v * 1.25, 1) : round(v * 1.2, 0.1))) }, at = tanksOf(cur);
      c.items = cur.items.map((it) => { const v = c.net.nodes.find((x) => it.what.endsWith(` at ${x.id}`) && at.has(x.id))?.vessel; return v ? { ...it, qty: `${+v.volume.toFixed(1)} m³`, cost: v.dipTube ? dipCost(rates, v.volume) : vesselCost(rates, v.volume) } : it; });
      c.cost = c.items.reduce((q, it) => q + it.cost, 0);
      say(`With uncertain inputs the lowest pressure would reach ${robustness.minPressure.toFixed(1)} m: enlarging to ${c.items.filter((it) => /^(Dipping|Air vessel)/.test(it.what)).map((it) => it.qty).join(' and ')}…`);
      const r2 = check(c); cur = c;
      if (!r2.pass) continue;
      Object.assign(c, evaluate(c.net, scenarios, c.events, gov.id));
      if (c.pass) { Object.assign(best, c); robustness = r2; }
    }
    say(robustness.pass ? 'It holds under the uncertain inputs.' : `Under the uncertain inputs the lowest pressure reaches ${robustness.minPressure.toFixed(1)} m and the highest ${Math.round(robustness.maxRatio * 100)} % of class: allow a margin.`);
    // how much the answer depends on the calculation itself: the governing case again with half the time step
    try {
      const gn = scenarioNet(best.net, best.events?.[gov.id] ? { ...gov, events: best.events[gov.id] } : gov), ends = (r: ReturnType<typeof runTransient>) => { let lo = Infinity, hi = -Infinity; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { lo = Math.min(lo, e.hMin[i] - e.z[i]); hi = Math.max(hi, e.hMax[i] - e.z[i]); } return { lo, hi }; };
      const r1 = runTransient(gn, { envelopeOnly: true });
      if (r1.runtimeMs < 15000) { const a = ends(r1), b = ends(runTransient(gn, { envelopeOnly: true, dtMax: r1.dt / 2 })); accuracy = { lowest: Math.abs(a.lo - b.lo), highest: Math.abs(a.hi - b.hi) }; say(`Half the time step changes the lowest pressure by ${accuracy.lowest.toFixed(1)} m and the highest by ${accuracy.highest.toFixed(1)} m.`); }
    } catch { /* the check is extra: the design stands without it */ }
  } else say('No single option passes every case: the best compromise is listed first; a combination or a different layout is needed.');
  return { base, options: ranked, best, robustness, accuracy, log };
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
