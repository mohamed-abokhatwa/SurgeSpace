// Autopilot, stage "Protect": the realistic protection options for the system, each tested against EVERY case,
// costed with editable unit rates and ranked — cheapest option that passes every case first, then by margin.
// The recommended option gets an uncertainty check (wave speed, stroke, inertia, time step).
import { sizeVessel, uncertainty } from '../../engine/analysis';
import { PIPE_CLASSES } from '../../engine/optimise';
import { solveSteady } from '../../engine/steady';
import { runTransient } from '../../engine/transient';
import type { Network, TransientEvent } from '../../engine/types';
import { applyAirValvePlan, planAirValves, testAirValvePlan } from '../airValvePlan';
import { deviceDefaults } from '../elements';
import { margin, pumpStations, runScenarios, scenarioNet, type Scenario, type ScenarioResult } from './scenarios';

/** Installed-cost unit rates (indicative; set your own per project or region). */
export interface Rates {
  currency: string;
  /** Air vessel: fixed + per m³^0.8 (vessel, compressor, foundation, connection). */
  vesselFixed: number; vesselPerM3: number;
  /** Air valve: fixed + per mm of large orifice; anti-slam (three-stage) multiplier. */
  airValveFixed: number; airValvePerMm: number; antiSlamFactor: number;
  /** One-way feed tank: fixed + per m³. */
  feedTankFixed: number; feedTankPerM3: number;
  /** Flywheel added to a pump: fixed per pump + per kg·m² added. */
  flywheelFixed: number; flywheelPerKgm2: number;
  /** Stronger pipe: per metre, per mm of diameter, per class step (PN6 → PN10 → PN16 …). */
  pipeClassPerMmPerM: number;
  /** Slower valve or gate closure (actuator, governor or procedure change), per valve. */
  slowerClosure: number;
}
export const DEFAULT_RATES: Rates = {
  currency: 'USD',
  vesselFixed: 30000, vesselPerM3: 9000,
  airValveFixed: 1200, airValvePerMm: 25, antiSlamFactor: 1.3,
  feedTankFixed: 20000, feedTankPerM3: 3000,
  flywheelFixed: 8000, flywheelPerKgm2: 15,
  pipeClassPerMmPerM: 0.4,
  slowerClosure: 3000,
};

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
  log: string[];
}

const round = (x: number, k = 1) => Math.round(x / k) * k;

function avCost(r: Rates, it: { inDiameter: number; type?: string }) {
  return (r.airValveFixed + r.airValvePerMm * it.inDiameter * 1000) * (it.type === 'threeStage' ? r.antiSlamFactor : 1);
}
const vesselCost = (r: Rates, V: number) => r.vesselFixed + r.vesselPerM3 * V ** 0.8;

/** Run every case on a protected model, with the option's own operations where it changes them. */
function evaluate(net: Network, scenarios: Scenario[], events?: Record<string, TransientEvent[]>) {
  const sc = events ? scenarios.map((s) => (events[s.id] ? { ...s, events: events[s.id] } : s)) : scenarios;
  const results = runScenarios(net, sc);
  return { results, pass: results.every((r) => r.pass), margin: margin(net, results) };
}

/** Design and compare the protection. `scenarios` come from standardScenarios(net). */
export function designProtection(net: Network, scenarios: Scenario[], o: { rates?: Partial<Rates>; onProgress?: (msg: string) => void } = {}): ProtectionStudy {
  const rates = { ...DEFAULT_RATES, ...o.rates };
  const log: string[] = [];
  const say = (m: string) => { log.push(m); o.onProgress?.(m); };
  say(`Running ${scenarios.length} cases without new protection…`);
  const base = runScenarios(net, scenarios);
  const options: ProtectionOption[] = [];
  const push = (id: string, name: string, description: string, pnet: Network, items: CostItem[], events?: Record<string, TransientEvent[]>) => {
    say(`Testing "${name}" against every case…`);
    const ev = evaluate(pnet, scenarios, events);
    options.push({ id, name, description, net: pnet, events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev });
    say(`${name}: ${ev.pass ? 'passes every case' : `${ev.results.filter((r) => !r.pass).length} case(s) still fail`}.`);
  };
  if (base.every((r) => r.pass)) {
    say('Every case passes as the model stands: no further protection is needed.');
    options.push({ id: 'none', name: 'No further protection', description: 'Every case passes with the model as it is.', net, items: [], cost: 0, results: base, pass: true, margin: margin(net, base) });
    return { base, options, best: options[0], log };
  }
  const gov = scenarios.find((s) => s.governing) ?? scenarios[base.findIndex((r) => !r.pass)] ?? scenarios[0];
  const govNet = scenarioNet(net, gov);
  const lowFails = base.some((r) => r.minP < net.settings.minPressure || r.cavity > 1e-4);
  const highFails = base.some((r) => r.maxRatio > 1);
  const stations = pumpStations(net).filter((s) => s.running.length);
  const isNetwork = net.pipes.length - net.nodes.length + 1 > 0 || net.pipes.length > 60;

  // 1 · air valve plan (AWWA M51 locations, sized for draining and filling; anti-slam where they slam)
  let avNet: Network | null = null, avItems: CostItem[] = [];
  if (lowFails) {
    try {
      const plan = planAirValves(net, isNetwork ? { minDiameter: 0.25 } : {});
      const fresh = plan.filter((p) => !p.existing);
      if (fresh.length) {
        say(`Air valve plan: ${fresh.length} location${fresh.length > 1 ? 's' : ''}; testing for slam on "${gov.name}"…`);
        const t = testAirValvePlan(govNet, plan);
        avNet = applyAirValvePlan(net, t.plan).net;
        avItems = t.plan.filter((p) => !p.existing).map((p) => ({ what: `Air valve ${p.type === 'threeStage' ? '(anti-slam) ' : ''}at ${'node' in p.at ? p.at.node : `${p.at.pipe} ${round(p.at.s)} m`}`, qty: `DN${round(p.inDiameter * 1000)}`, cost: avCost(rates, p) }));
        push('airValves', 'Air valve plan', 'Air valves at the high points, grade changes and long runs (AWWA M51), sized for draining and filling; anti-slam where they slam.', avNet, avItems);
      }
    } catch (e) { say(`Air valve plan not possible: ${(e as Error).message}`); }
  }

  // 2 · air vessel at each pump station discharge (sized on the governing case, grown until every case passes)
  const vesselOn = (m: Network, label: string, withAv: boolean) => {
    let pnet = m;
    const items: CostItem[] = [];
    for (const st of stations) {
      const node = st.key.split('>')[1];
      say(`Sizing an air vessel at ${node}${withAv ? ' with the air valves in place' : ''}…`);
      const s = sizeVessel(scenarioNet(pnet, gov), node);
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
    }
    // grow the vessels together until every case passes (other cases can need more than the governing one)
    for (let k = 0; k < 3; k++) {
      const ev = evaluate(pnet, scenarios);
      if (ev.pass) break;
      say(`${label}: ${ev.results.filter((r) => !r.pass).length} case(s) fail; enlarging the vessel by 50 %…`);
      pnet = { ...pnet, nodes: pnet.nodes.map((x) => (x.vessel && stations.some((st) => st.key.split('>')[1] === x.id) ? { ...x, vessel: { ...x.vessel, volume: round(x.vessel.volume * 1.5, 0.1), gasVolume: round(x.vessel.gasVolume * 1.5, 0.01) } } : x)) };
      items.forEach((it) => { const node = it.what.replace('Air vessel at ', ''); const V = pnet.nodes.find((x) => x.id === node)!.vessel!.volume; it.qty = `${+V.toFixed(1)} m³`; it.cost = vesselCost(rates, V); });
    }
    return { pnet, items };
  };
  if (stations.length && lowFails) {
    const v = vesselOn(net, 'Air vessel', false);
    if (v) push('vessel', 'Air vessel at the pumps', 'A hydropneumatic vessel at each pump station discharge feeds the main when the pumps stop.', v.pnet, v.items);
    if (avNet) {
      const va = vesselOn(avNet, 'Air vessel with air valves', true);
      if (va) push('vessel+av', 'Air vessel and air valves', 'A smaller vessel at the pumps, with the air valve plan along the main.', va.pnet, [...avItems, ...va.items]);
    }
  }

  // 3 · more inertia (flywheel) on the pumps: slows the run-down
  if (stations.length && lowFails) {
    // flywheels are practical up to a few times the pump inertia (motor starting time and bearings limit them)
    for (const f of [2, 3, 5]) {
      const ids = new Set(stations.flatMap((s) => s.pumps));
      const pnet: Network = { ...net, pumps: net.pumps.map((p) => (ids.has(p.id) ? { ...p, inertia: round(p.inertia * f, 0.01) } : p)) };
      const items = net.pumps.filter((p) => ids.has(p.id)).map((p) => ({ what: `Flywheel on ${p.id}`, qty: `+${+(p.inertia * (f - 1)).toFixed(1)} kg·m²`, cost: rates.flywheelFixed + rates.flywheelPerKgm2 * p.inertia * (f - 1) }));
      push(`inertia-${f}`, `Flywheels (${f}× inertia)`, `Flywheels raise the rotating inertia ${f} times, so the pumps run down more slowly. Check the motor starting time with the motor supplier.`, pnet, items);
      if (options[options.length - 1].pass) break;
    }
  }

  // 4 · one-way feed tank at the worst low point (pumped mains)
  if (lowFails && !isNetwork && stations.length) {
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
  const closeFails = scenarios.filter((s, i) => !base[i].pass && s.events.some((e) => e.kind === 'valveClose' || e.kind === 'valveOpen'));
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
    // longer runs for the slower operations
    const sc2 = scenarios.map((s) => (events[s.id] ? { ...s, duration: Math.max(s.duration, (events[s.id][0].duration ?? 0) + 20) } : s));
    say('Testing slower closures against every case…');
    const ev = evaluate(net, sc2, events);
    options.push({ id: 'slower', name: 'Slower valve closure', description: 'The valves (or turbine gates) close more slowly, so the flow is cut gradually.', net, events, items, cost: items.reduce((s, i) => s + i.cost, 0), ...ev });
  }

  // 5b · nothing passes on its own: the best vessel option with flywheels (the vessel protects the main, the extra
  // inertia the parts it cannot reach, such as the suction side)
  if (!options.some((x) => x.pass) && stations.length) {
    const vo = options.filter((x) => x.id === 'vessel' || x.id === 'vessel+av').sort((a, b) => b.margin - a.margin)[0];
    if (vo) {
      const ids = new Set(stations.flatMap((st) => st.pumps));
      for (const f of [2, 3, 5]) {
        const pnet: Network = { ...vo.net, pumps: vo.net.pumps.map((p) => (ids.has(p.id) ? { ...p, inertia: round(p.inertia * f, 0.01) } : p)) };
        const items = [...vo.items, ...net.pumps.filter((p) => ids.has(p.id)).map((p) => ({ what: `Flywheel on ${p.id}`, qty: `+${+(p.inertia * (f - 1)).toFixed(1)} kg·m²`, cost: rates.flywheelFixed + rates.flywheelPerKgm2 * p.inertia * (f - 1) }))];
        push(`${vo.id}+inertia-${f}`, `${vo.name} and flywheels (${f}× inertia)`, `${vo.description} Flywheels (${f}× inertia) slow the pump run-down for the parts the vessel cannot reach.`, pnet, items);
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
  const best = ranked[0]?.pass ? ranked[0] : null;
  let robustness: ProtectionStudy['robustness'];
  if (best) {
    say(`Recommended: ${best.name}. Checking it against uncertain inputs (wave speed, closure time, inertia)…`);
    const gNet = scenarioNet(best.net, best.events?.[gov.id] ? { ...gov, events: best.events[gov.id] } : gov);
    const r0 = runTransient(gNet, { steady: solveSteady(gNet), envelopeOnly: true });
    const u = uncertainty(gNet, r0);
    let minP = Infinity, maxRatio = 0;
    for (const e of u.envelopes) {
      const cls = gNet.pipes.find((p) => p.id === e.id)?.pressureClass ?? 100;
      for (let i = 0; i < e.s.length; i++) { minP = Math.min(minP, e.hMin[i] - e.z[i]); maxRatio = Math.max(maxRatio, (e.hMax[i] - e.z[i]) / cls); }
    }
    robustness = { pass: minP >= net.settings.minPressure - 0.5 && maxRatio <= 1, minPressure: minP, maxRatio, variants: u.runs.map((r) => r.label) };
    say(robustness.pass ? 'It holds under the uncertain inputs.' : `Under the uncertain inputs the lowest pressure reaches ${minP.toFixed(1)} m and the highest ${Math.round(maxRatio * 100)} % of class: allow a margin.`);
  } else say('No single option passes every case: the best compromise is listed first; a combination or a different layout is needed.');
  return { base, options: ranked, best, robustness, log };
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
