// Engine jobs, shared by the background worker and the main-thread fallback.
import { runNet } from './engine/active';
import { designChecks, sizeVessel, suggestAirValves, uncertaintyFacts, uncertaintyRun, uncertaintyVariants, type UncertaintyFacts } from './engine/analysis';
import { solveSteady } from './engine/steady';
import { runSettled } from './engine/transient';
import { atLevel, levelOf, runChecked } from './engine/accuracy';
import type { Network, ValveLaw } from './engine/types';
import type { TransientResult } from './engine/transient';
import { verify } from './verify/trust';
import { shortestClosing } from './app/closing';
import { airWhatIf } from './engine/airMove';
import { runEPS } from './engine/eps';
import { candidates, optimiseProtection, pipeCandidates, type OptVar } from './engine/optimise';
import { calibrate, type CalParam } from './app/calibrate';
import type { Series, TagMap } from './app/scada';
import { runScenarios, standardScenarios, type Scenario, type ScenarioResult } from './app/autopilot/scenarios';
import { designProtection, studyBase, studyBranch, studyBranches, studyFinish, type Branch, type ProtectionOption, type Rates } from './app/autopilot/protect';
import { sizeDipTank, type DipLimits } from './app/dipTank';
import { planAirValves, testAirValvePlan, type AirValvePlanItem, type AirValvePlanOptions } from './app/airValvePlan';

export type JobRequest =
  | { id: number; type: 'run'; net: Network }
  | { id: number; type: 'uncertaintyBase'; net: Network }
  | { id: number; type: 'uncertaintyRun'; net: Network; facts: UncertaintyFacts; k: number }
  | { id: number; type: 'airMoves'; net: Network; base: { duration: number; dt: number }; restart?: number }
  | { id: number; type: 'verify'; net: Network; result: TransientResult }
  | { id: number; type: 'sizeVessel'; net: Network; node: string }
  | { id: number; type: 'sizeDip'; net: Network; node: string; limits?: DipLimits }
  | { id: number; type: 'airValves'; net: Network }
  | { id: number; type: 'avPlan'; net: Network; options?: AirValvePlanOptions; plan?: AirValvePlanItem[]; test?: boolean }
  | { id: number; type: 'eps'; net: Network }
  | { id: number; type: 'calibrate'; net: Network; data: Series; maps: TagMap[]; params: CalParam[] }
  | { id: number; type: 'autopilot'; net: Network; rates?: Partial<Rates> }
  | { id: number; type: 'scenario'; net: Network; scenario: Scenario }
  | { id: number; type: 'studyBase'; net: Network; scenarios: Scenario[] }
  | { id: number; type: 'studyBranch'; net: Network; scenarios: Scenario[]; base: ScenarioResult[]; branch: Branch; rates?: Partial<Rates> }
  | { id: number; type: 'closing'; net: Network; tank: string; shut: string[]; law: ValveLaw }
  | { id: number; type: 'studyFinish'; net: Network; scenarios: Scenario[]; base: ScenarioResult[]; options: ProtectionOption[]; rates?: Partial<Rates> }
  | { id: number; type: 'optimise'; net: Network; vars?: OptVar[]; generations?: number; population?: number; pipes?: 'class' | 'diameter' };

export function handleJob(req: JobRequest, post: (msg: Record<string, unknown>) => void) {
  req = { ...req, net: runNet(req.net) }; // without what is out of use in this case
  try {
    if (req.type === 'run') {
      const t0 = Date.now();
      post({ id: req.id, type: 'progress', message: 'Steady state…', data: { stage: 'steady' } });
      const steady = solveSteady(req.net);
      post({ id: req.id, type: 'progress', message: 'Surge run…', data: { stage: 'surge', frac: 0, steadyMs: Date.now() - t0, iterations: steady.iterations, steadyHeads: Object.fromEntries(steady.heads) } });
      const result = runChecked(req.net, { frames: req.net.pipes.length <= 30 ? 4000 : req.net.pipes.length <= 200 ? 1500 : 600, onProgress: (p) => post({ id: req.id, type: 'progress', message: `Surge run… ${Math.round(p.frac * 100)} %`, data: { stage: 'surge', frac: p.frac, t: p.t, duration: p.duration, waiting: p.waiting, nodeMax: p.nodeMax, nodeMin: p.nodeMin } }) }, (m) => post({ id: req.id, type: 'progress', message: m, data: { stage: 'surge', refining: m } }), (r) => post({ id: req.id, type: 'sofar', result: r, checks: designChecks(req.net, r) }));
      post({ id: req.id, type: 'progress', message: 'Design checks…', data: { stage: 'checks' } });
      post({ id: req.id, type: 'done', result, checks: designChecks(req.net, result) });
    } else if (req.type === 'verify') {
      post({ id: req.id, type: 'done', trust: verify(req.net, req.result) });
    } else if (req.type === 'airMoves') {
      post({ id: req.id, type: 'done', air: airWhatIf(req.net, req.base, { restart: req.restart }, (d, t) => post({ id: req.id, type: 'progress', message: `Air run ${Math.min(d + 1, t)} of ${t}…` })) });
    } else if (req.type === 'uncertaintyBase') {
      // the same run as the one on the screen, and all others as fine as it: another time step would look like another input
      const level = levelOf(req.net.settings), n = atLevel(req.net, level).net, base = runChecked(req.net, { envelopeOnly: true }), facts: UncertaintyFacts = { ...uncertaintyFacts(n, base), duration: Math.round(base.steps * base.dt), fine: { dtMax: base.dt, ...(level === 'exact' ? { exact: true } : {}) } };
      post({ id: req.id, type: 'done', base, facts, count: uncertaintyVariants(n, facts, true).length });
    } else if (req.type === 'uncertaintyRun') {
      post({ id: req.id, type: 'done', run: uncertaintyRun(atLevel(req.net, levelOf(req.net.settings)).net, req.facts, uncertaintyVariants(req.net, req.facts, true)[req.k]) });
    } else if (req.type === 'sizeVessel') {
      post({ id: req.id, type: 'done', sizing: sizeVessel(req.net, req.node, (m) => post({ id: req.id, type: 'progress', message: m })) });
    } else if (req.type === 'sizeDip') {
      post({ id: req.id, type: 'done', dip: sizeDipTank(req.net, req.node, req.limits, (m) => post({ id: req.id, type: 'progress', message: m })) });
    } else if (req.type === 'eps') {
      let last = -1;
      const eps = runEPS(req.net, (f) => { const p = Math.floor(f * 20); if (p !== last) { last = p; post({ id: req.id, type: 'progress', message: `Extended period… ${p * 5} %` }); } });
      post({ id: req.id, type: 'done', eps });
    } else if (req.type === 'calibrate') {
      const c = calibrate(req.net, req.data, req.maps, req.params, (m) => post({ id: req.id, type: 'progress', message: m }));
      post({ id: req.id, type: 'done', calibration: { factors: c.factors, before: c.before, after: c.after, runs: c.runs, fit: c.fit } });
    } else if (req.type === 'optimise') {
      const vars = req.vars ?? [...candidates(req.net), ...(req.pipes ? pipeCandidates(req.net, req.pipes) : [])];
      const r = optimiseProtection(req.net, { vars, prove: true, generations: req.generations, population: req.population, onProgress: (m, f) => post({ id: req.id, type: 'progress', message: `Optimising · ${m} · ${Math.round(f * 100)} %` }) });
      post({ id: req.id, type: 'done', optimise: { proven: r.proven, best: r.best, evaluations: r.evaluations, history: r.history, vars } });
    } else if (req.type === 'autopilot') {
      post({ id: req.id, type: 'progress', message: 'Choosing the cases…' });
      const scenarios = standardScenarios(req.net);
      const study = designProtection(req.net, scenarios, { rates: req.rates, onProgress: (m) => post({ id: req.id, type: 'progress', message: m }) });
      post({ id: req.id, type: 'done', scenarios, study });
    } else if (req.type === 'scenario') {
      post({ id: req.id, type: 'done', row: runScenarios(req.net, [req.scenario])[0] });
    } else if (req.type === 'studyBase') {
      const base = studyBase(req.net, req.scenarios, { onProgress: (m) => post({ id: req.id, type: 'progress', message: m }) });
      post({ id: req.id, type: 'done', base, branches: studyBranches(req.net, req.scenarios, base) });
    } else if (req.type === 'studyBranch') {
      post({ id: req.id, type: 'done', options: studyBranch(req.net, req.scenarios, req.base, req.branch, { rates: req.rates, onProgress: (m) => post({ id: req.id, type: 'progress', message: m }), onOption: (o) => post({ id: req.id, type: 'progress', message: '', data: { option: o } }) }) });
    } else if (req.type === 'studyFinish') {
      post({ id: req.id, type: 'done', study: studyFinish(req.net, req.scenarios, req.base, req.options, { rates: req.rates, onProgress: (m) => post({ id: req.id, type: 'progress', message: m }), onOption: (o) => post({ id: req.id, type: 'progress', message: '', data: { option: o } }) }) });
    } else if (req.type === 'closing') {
      post({ id: req.id, type: 'done', closing: shortestClosing(req.net, req.tank, req.shut, req.law, (m) => post({ id: req.id, type: 'progress', message: m })) });
    } else if (req.type === 'airValves') {
      const base = runSettled(req.net, { envelopeOnly: true });
      post({ id: req.id, type: 'done', airValves: suggestAirValves(req.net, base, (m) => post({ id: req.id, type: 'progress', message: m })) });
    } else if (req.type === 'avPlan') {
      post({ id: req.id, type: 'progress', message: 'Air valve plan: high points, grade changes, long runs, pump discharge…' });
      const plan = req.plan ?? planAirValves(req.net, req.options);
      if (!req.test) { post({ id: req.id, type: 'done', plan }); return; }
      const test = testAirValvePlan(req.net, plan, (m) => post({ id: req.id, type: 'progress', message: m }));
      post({ id: req.id, type: 'done', plan: test.plan, test: { before: test.before, after: test.after, antiSlam: test.antiSlam }, net: test.net });
    }
  } catch (e) {
    post({ id: req.id, type: 'error', message: (e as Error).message });
  }
}
