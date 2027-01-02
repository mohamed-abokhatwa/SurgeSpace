import type { JobRequest } from '../jobs';
import type { Network } from '../engine/types';
import type { ClosingResult } from '../app/closing';
import type { Branch, ProtectionOption, ProtectionStudy, Rates } from '../app/autopilot/protect';
import type { Scenario, ScenarioResult } from '../app/autopilot/scenarios';
import type { TransientResult } from '../engine/transient';
import type { Check, Uncertainty, UncertaintyFacts, UncertaintyRun } from '../engine/analysis';
import { slim, type Trust } from '../verify/trust';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (m: string, data?: any) => void; req: JobRequest; /** A whole answer that came before the finer steps were done. */ sofar?: unknown };
let worker: Worker | null = null;
let workerOk = false; // set once the worker has answered at least once
let useMainThread = false;
let seq = 0;
const pending = new Map<number, Pending>();

function deliver(m: any) {
  const p = pending.get(m.id);
  if (!p) return;
  if (m.type === 'progress') p.onProgress?.(m.message, m.data);
  else if (m.type === 'sofar') { p.sofar = m; const a = m.result?.accuracy?.rows, q = a?.[a.length - 1]; p.onProgress?.('', { stage: 'surge', sofar: q ? { dt: q.dt, high: q.high, low: q.low } : undefined }); }
  else if (m.type === 'error') { pending.delete(m.id); p.reject(new Error(m.message)); }
  else { pending.delete(m.id); p.resolve(m); }
}

async function runOnMain(req: JobRequest) {
  const { handleJob } = await import('../jobs');
  // yield so the busy indicator can paint before the engine blocks the page
  await new Promise((r) => setTimeout(r, 30));
  handleJob(req, deliver);
}

function getWorker(): Worker | null {
  if (useMainThread) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
  } catch {
    useMainThread = true;
    return null;
  }
  worker.onmessage = (ev) => { workerOk = true; deliver(ev.data); };
  worker.onerror = (e) => {
    if (!workerOk) {
      // the page does not allow module workers: fall back to the main thread and replay
      useMainThread = true;
      worker = null;
      pending.forEach((p) => runOnMain(p.req));
      return;
    }
    pending.forEach((p) => p.reject(new Error(e.message || 'Engine error')));
    pending.clear();
    worker = null;
  };
  return worker;
}

/** Pictures and drawings under the model stay here: the engine has no use for them, and they are heavy. */
const lean = <T extends object>(r: T): T => { const n = (r as { net?: Network }).net; return n?.backdrops || n?.background ? { ...r, net: { ...n, backdrops: undefined, background: undefined } } : r; };
type Req = JobRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

export function call<T = any>(req: Req, onProgress?: (m: string, data?: any) => void): Promise<T> {
  const id = ++seq;
  const full = { ...lean(req), id } as JobRequest;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress, req: full });
    const w = getWorker();
    if (w) w.postMessage(full);
    else runOnMain(full);
  });
}

/** Stops refining and takes the answer there is. */
export function takeSofar() {
  for (const [id, p] of [...pending]) if (p.req.type === 'run' && p.sofar) {
    worker?.terminate(); worker = null; pending.delete(id); p.resolve(p.sofar);
    for (const q of pending.values()) getWorker()?.postMessage(q.req);
  }
}

/** A new run replaces the one still calculating: nobody waits for an answer to the model of before. */
export function replaceRun() {
  if (![...pending.values()].some((p) => p.req.type === 'run')) return;
  worker?.terminate(); worker = null;
  for (const [id, p] of [...pending]) { pending.delete(id); if (p.req.type === 'run') p.reject(new Error('Cancelled')); else { pending.set(id, p); getWorker()?.postMessage(p.req); } }
}
let checker: Worker | null = null;
/** The second calculation of a run, beside whatever else is going on. A new one replaces the one before. */
export function verifyRun(net: Network, result: TransientResult): Promise<Trust> {
  checker?.terminate(); checker = null; const req = { type: 'verify' as const, net, result: slim(result) };
  if (useMainThread) return call<{ trust: Trust }>(req).then((o) => o.trust);
  return new Promise((resolve, reject) => {
    let w: Worker; try { w = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' }); } catch { call<{ trust: Trust }>(req).then((o) => resolve(o.trust), reject); return; }
    checker = w; const end = () => { w.terminate(); if (checker === w) checker = null; };
    w.onmessage = (ev) => { const m = ev.data; if (m.type === 'progress') return; end(); if (m.type === 'error') reject(new Error(m.message)); else resolve(m.trust as Trust); };
    w.onerror = () => { end(); call<{ trust: Trust }>(req).then((o) => resolve(o.trust), reject); };
    w.postMessage({ ...lean(req), id: ++seq });
  });
}
/** Stop a long job (sizing, uncertainty) by restarting the engine. */
export function cancelAll() {
  worker?.terminate();
  worker = null;
  pending.forEach((p) => p.reject(new Error('Cancelled')));
  pending.clear();
  pool.forEach((stop, w) => { w.terminate(); stop(new Error('Cancelled')); });
  pool.clear();
}
/** Extra engines at work, with what tells their job that it was stopped. */
const pool = new Map<Worker, (e: Error) => void>();

/** Run several jobs at once on a pool of background engines (one per spare processor core, at most 6).
 *  Falls back to one-by-one when the page cannot start extra workers. Results keep the input order. */
export async function callParallel<T = any>(reqs: Req[], onDone?: (done: number, total: number) => void, onProgress?: (k: number, m: string, data?: any) => void): Promise<(T | Error)[]> {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  const n = Math.max(1, Math.min(reqs.length, cores - 1, 6));
  const out: (T | Error)[] = new Array(reqs.length);
  let next = 0, done = 0, stopped = false;
  const runOne = (w: Worker | null, k: number) => new Promise<void>((res) => {
    const finish = (v: T | Error) => { out[k] = v; done++; onDone?.(done, reqs.length); res(); };
    if (!w) { call<T>(reqs[k], (m, d) => onProgress?.(k, m, d)).then(finish, (e) => finish(e as Error)); return; }
    const id = ++seq;
    pool.set(w, (e) => { stopped = true; finish(e); });
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'progress') { onProgress?.(k, m.message, m.data); return; }
      finish(m.type === 'error' ? new Error(m.message) : (m as T));
    };
    w.onerror = () => finish(new Error('Engine error'));
    w.postMessage({ ...lean(reqs[k]), id });
  });
  const lane = async () => {
    let w: Worker | null = null;
    if (!useMainThread && n > 1) { try { w = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' }); } catch { w = null; } }
    while (next < reqs.length && !stopped) { const k = next++; await runOne(w, k); }
    if (w) { pool.delete(w); w.terminate(); }
  };
  await Promise.all(Array.from({ length: n }, lane));
  if (stopped) throw new Error('Cancelled');
  return out;
}

/** The run again with every uncertain input at its limits, side by side; the worst of them at every point, and the design checks of that. */
export async function runUncertainty(net: Network, onMessage?: (m: string) => void): Promise<Uncertainty & { checks: Check[] }> {
  const b = await call<{ base: TransientResult; facts: UncertaintyFacts; count: number }>({ type: 'uncertaintyBase', net });
  const parts = await callParallel<{ run: UncertaintyRun }>(Array.from({ length: b.count }, (_, k) => ({ type: 'uncertaintyRun' as const, net, facts: b.facts, k })), (d, t) => onMessage?.(`Uncertainty run ${d} of ${t}…`));
  const bad = parts.find((p): p is Error => p instanceof Error); if (bad) throw bad; // a range with a run missing would look smaller than it is
  const { designChecks, gatherUncertainty } = await import('../engine/analysis'), { runNet } = await import('../engine/active');
  const u = gatherUncertainty(b.base, parts.map((p) => (p as { run: UncertaintyRun }).run));
  return { ...u, checks: designChecks(runNet(net), b.base, u.envelopes) };
}

/** The protection study with its kinds of protection tested side by side; each design is reported as it finishes. */
export async function runStudy(net: Network, o: { rates?: Partial<Rates>; scenarios?: Scenario[]; onMessage?: (m: string) => void; onBase?: (scenarios: Scenario[], base: ScenarioResult[]) => void; onOption?: (p: ProtectionOption) => void } = {}): Promise<{ scenarios: Scenario[]; study: ProtectionStudy }> {
  const log: string[] = [];
  const say = (m: string, d?: { option?: ProtectionOption }) => { if (d?.option) o.onOption?.(d.option); if (m) { log.push(m); o.onMessage?.(m); } };
  const told: string[] = [];
  let scenarios = o.scenarios ?? (await import('../app/autopilot/scenarios')).standardScenarios(net, told);
  for (const t of told) say(t);
  const b = await call<{ base: ScenarioResult[]; branches: Branch[] }>({ type: 'studyBase', net, scenarios }, say);
  scenarios = (await import('../app/autopilot/protect')).flagGoverning(scenarios, b.base);
  o.onBase?.(scenarios, b.base);
  const parts = await callParallel<{ options: ProtectionOption[] }>(b.branches.map((branch) => ({ type: 'studyBranch' as const, net, scenarios, base: b.base, branch, rates: o.rates })), undefined, (_k, m, d) => say(m, d));
  const bad = parts.find((p): p is Error => p instanceof Error);
  if (bad && parts.every((p) => p instanceof Error)) throw bad;
  const options = parts.flatMap((p) => (p instanceof Error ? [] : p.options));
  const f = await call<{ study: ProtectionStudy }>({ type: 'studyFinish', net, scenarios, base: b.base, options, rates: o.rates }, say);
  // the operating limit that goes with the design: how fast the inlet valve of each tank may close
  const { closingEnds, CLOSING_LAWS } = await import('../app/closing'), bare = f.study.best?.net ?? net;
  const jobs = closingEnds(bare).flatMap((e) => CLOSING_LAWS.map((law) => ({ type: 'closing' as const, net: bare, tank: e.tank, shut: e.shut, law })));
  const closing = jobs.length ? (await callParallel<{ closing: ClosingResult | null }>(jobs, undefined, (_k, m, d) => say(m, d))).flatMap((r) => (r instanceof Error || !r.closing ? [] : [r.closing])) : [];
  // demands that change with time: the design has to hold at every moment, not only at the one it was sized for
  const { momentRuns } = await import('../app/autopilot/protect'), gov = scenarios.find((s) => s.governing) ?? scenarios[0], at = f.study.best && f.study.best.id !== 'none' && gov ? momentRuns(f.study.best.net, net) : [];
  if (at.length) say(`Checking the recommended design at all ${at.length} moments of the demands…`);
  const mr = at.length ? await callParallel<{ row: ScenarioResult }>(at.map((m) => ({ type: 'scenario' as const, net: m.net, scenario: f.study.best!.events?.[gov.id] ? { ...gov, events: f.study.best!.events[gov.id] } : gov })), (d, t) => say(`Moments of the demands: ${d} of ${t} done…`)) : [];
  const moments = mr.flatMap((r, k) => (r instanceof Error ? [] : [{ name: at[k].name, minP: r.row.minP, minAt: r.row.minAt, maxP: r.row.maxP, pass: r.row.pass }]));
  if (moments.length) say(moments.every((m) => m.pass) ? `The design holds at all ${moments.length} moments.` : `The design does not hold at ${moments.filter((m) => !m.pass).map((m) => m.name).join(', ')}: open that case and design for it.`);
  return { scenarios, study: { ...f.study, ...(moments.length ? { moments } : {}), ...(closing.length ? { closing } : {}), ...(told.length ? { told } : {}), log } };
}
