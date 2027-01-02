// SurgeSpace transient engine: method of characteristics on exact geometry.
//
// What it does better than a plain fixed-grid MOC:
//  • Exact geometry: the time step is chosen so every pipe's wave speed is adjusted by less than
//    `settings.maxAdjust` (default 0.5 %); pipe lengths are never changed.
//  • Column separation by the discrete gas cavity model (DGCM, Wylie 1984; Bergant & Simpson),
//    solved in closed form at every computational section — no spurious vapour-pressure spikes.
//  • Unsteady friction (Brunone–Vítkovský form with Vardy's shear decay coefficient).
//  • Implicit device boundaries: pump run-down with inertia and non-return valve; hydropneumatic tank
//    (vertical, horizontal or spherical; gas volume or bladder pre-charge; dip tube; connection inertia;
//    separate in/out losses or non-return valve with bypass); air valves (double-acting, three-stage
//    anti-slam, vacuum breaker, air release, manufacturer curves; Wylie–Streeter air flow); open surge
//    tank with overflow; one-way (feed) tank; surge anticipation valve; pressure relief valve;
//    pressure-dependent demands.
import { runRigid } from './rigid';
import { fourQuadrant, frictionF, omegaRated, pipeR, pumpCurve, pumpHeadAt, pumpQuadratic, pumpRatedQ, pumpTorqueAt, pumpTorqueQuadratic, solveDense, type FourQ, type PumpCurve, type PumpTorque } from './hydraulics';
import { solveSteady, type SteadyResult } from './steady';
import { G, HB, HV, NU, RHO, allEvents, applyFluid, area, fixedHead, type CheckValveSpec, type Network, type NetNode, type TransientEvent, type Pipe } from './types';
import { RAIR, TAIR, airValveMassRate, airValveModel, controlArea, dynamicReverseVelocity, shutsAtOnce, interpTable, motorTorque, outletFlow, outletShare, turbineFactors, prechargeGas, dipChamber, dippingTubeGas, reliefFlow, reliefLift, savOpening, savStep, shareOf, solveDecreasing, valveArea, vesselGeometry, waterDepthOf, waterVolumeAt } from './devices';
import { groupsAsOne, prepareNetwork } from './prepare';
import { floatStroke, settleTank, tankNet, tankState } from './tanks';
import { startNet } from './typed';
import { joinedFor, spreadSeries } from './series';
import { drainsAfterStop } from './drain';
import { worseWay } from './envelope';
import { SettleWatch, type WatchReport, type WatchStore } from './watch';

export interface PipeEnvelope {
  id: string;
  s: Float64Array; // positions of computational points, m
  z: Float64Array; // elevations
  hSteady: Float64Array;
  hMax: Float64Array;
  hMin: Float64Array;
  cavMax: Float64Array; // largest cavity volume seen at each point, m³
  /** Unbalanced axial force between the pipe's bends (profile break points and ends), followed at every time step,
   *  so short pulses are not missed: largest force (kN, signed), its time, the steady force in that section and the
   *  largest change from steady. */
  force?: { max: number; t: number; steady: number; maxDelta: number; sections: number };
  tMax: Float64Array; // time of maximum head
  tMin: Float64Array;
}

export interface TransientResult {
  ok: true;
  dt: number;
  steps: number;
  reaches: number;
  maxAdjust: number;
  grid?: GridInfo;
  /** How far the answer depends on the time step (accuracy.ts). */
  accuracy?: import('./accuracy').AccuracyReport;
  pipeAdjust: Record<string, number>;
  /** Pipes modelled as rigid columns (too short to carry a wave at this time step). */
  rigidPipes: string[];
  times: Float64Array; // frame times
  nodeHead: Record<string, Float32Array>; // per frame
  frameSamples: Record<string, Float64Array>; // sample positions per pipe for animation
  frameHeads: Record<string, Float32Array>; // frames × samples, row-major
  /** Mid-pipe flow per frame, m³/s (positive from → to), for flow animation. */
  frameFlows: Record<string, Float32Array>;
  envelopes: PipeEnvelope[];
  nodeMax: Record<string, number>;
  nodeMin: Record<string, number>;
  vessels: Record<string, { gas: Float32Array; flow: Float32Array; level: Float32Array; minGas: number; maxGas: number; volume: number; initialGas: number; emptied: boolean; minWater: number; bottom: number; top: number }>;
  /** Open surge tanks and one-way tanks: water surface elevation and flow into the tank (negative = out). */
  tanks: Record<string, { level: Float32Array; flow: Float32Array; minLevel: number; maxLevel: number; bottom: number; top: number; spilled: number; emptied: boolean; oneWay: boolean; chamber?: { level: Float32Array; minLevel: number; maxLevel: number } }>;
  /** Tanks: lowest and highest water level, m, the water that went over the top, m³, and when the tank ran empty, s. */
  stores?: Record<string, { lowest: number; highest: number; spilled: number; emptyAt?: number }>;
  /** Surge anticipation valves: opening (0–1) and discharge. */
  savs: Record<string, { opening: Float32Array; flow: Float32Array; opened: number; maxFlow: number }>;
  /** Pressure relief valves: discharge. */
  reliefs: Record<string, { opening: Float32Array; flow: Float32Array; maxFlow: number; volume: number }>;
  pumps: Record<string, { speed: Float32Array; flow: Float32Array; reverseFlow: boolean }>;
  /** `legs`: how far the water surface went from the valve along each pipe, m, and below the valve, m; `kept`: it reached the end of what can be followed. */
  airValves: Record<string, { air: Float32Array; mass: Float32Array; maxAir: number; legs?: { pipe: string; toward: string; reach: number; drop: number; /** How far the water passing under it would have carried the air during the run, m. */ drift: number; kept?: string }[] }>;
  valves: Record<string, { opening: Float32Array; flow: Float32Array; speed?: Float32Array }>;
  /** Check valves (on pumps, valves and pipes), keyed by the pump, valve or pipe id. */
  checkValves: Record<string, { where: 'pump' | 'valve' | 'pipe'; mode: CheckValveSpec['mode']; flow: Float32Array; opening: Float32Array; closures: number; maxReverseVelocity: number; reverseVelocityAtClosure: number }>;
  /** With `airMoves`: where the air stood at the end of the run and where it left the pipes, m³ at the pressure of the air outside. */
  carried?: { rest: { pipe?: string; s?: number; node?: string; volume: number }[]; out: Record<string, number> };
  /** Discharges to atmosphere / rupture disks. */
  outlets: Record<string, { flow: Float32Array; opening: Float32Array; openedAt: number; maxFlow: number; volume: number }>;
  /** Slams: check valves closing on reverse flow and air pockets closing at air valves. `joukowsky` is a·v/g for
   *  the velocity stopped; `rise` is the head jump the model computed at that node at closure (first 3 steps);
   *  `peak` is the highest head there in the following 2L/a (at most 2 s). */
  /** Water balance over the run, m³: what entered (reservoirs) and left (demands, valves), against the change of the
   *  water held in pipes, tanks and vessels. `error` is what is left over: near zero in a sound run. */
  balance?: { entered: number; left: number; stored: number; error: number; moved: number };
  /** Short pipes whose travel time was rounded to the time step (their impedance and friction are kept), and the
   *  largest rounding, s. */
  rounded?: { pipes: number; worst: number };
  /** Pipes in series calculated together (number of joints removed); results are given for every pipe as drawn. */
  joined?: number;
  /** Tanks filled from the top: air drawn back into the pipe end when the flow stopped, m³. */
  inlets?: Record<string, { maxAir: number }>;
  slams: { kind: 'checkValve' | 'airValve'; id: string; node: string; t: number; velocity: number; joukowsky: number; rise: number; peak: number; peakPressure: number }[];
  steady: { heads: Record<string, number>; flows: Record<string, number>; /** Pumps running in each pump group. */ running?: Record<string, number> };
  /** What pressures made happen during the run: operations started by one, closures paused by one (stroke 1 = open). */
  acted?: { kind: 'started' | 'paused'; targets: string[]; time: number; node: string; pressure: number; stroke?: number }[];
  warnings: string[];
  /** Water drawn through pumps that had stopped, after their check valves had shut, m³; `fed`: it goes on without a break, so the
   *  line is fed by gravity through them, which no surge valve would stop; and, when the run was made both ways,
   *  which of them is shown and the highest and lowest pressure of each, m. */
  stopped?: { passed: number; fed?: boolean; shown?: 'passes' | 'shut'; passes?: { high: number; low: number }; shut?: { high: number; low: number } };
  runtimeMs: number;
  /** Whether the run was long enough: when the highest or lowest pressure (anywhere) last grew by a meaningful step,
   *  when each vessel and tank last reached a new extreme, and the air still in the pipe at the end. */
  settle?: { tLastExtreme: number; tLastDevice: number; airLeft: number; maxAir: number; duration: number; swingOpen?: number; airLeaving?: number;
    /** Runs that choose their own length: what was waited for, and what was still open at the end. */
    watch?: WatchReport };
}

export interface RunOptions {
  /** The check valve of a pump that has stopped stays shut once it has shut (true), or may open again (false); missing: as the
   *  project says, and where it says both, runSettled runs both. */
  stay?: boolean;
  /** Air that has come in is carried along by the water (see airMove in this file): how readily, 1 = the published criterion. */
  airMoves?: number;
  /** Calculate every pipe as drawn: do not join pipes in series, and keep every travel time within the wave speed limit
   *  whatever it costs. */
  exact?: boolean;
  /** Multiply all wave speeds (uncertainty runs). */
  waveFactor?: number;
  /** Multiply valve stroke times. */
  strokeFactor?: number;
  /** Multiply pump inertias. */
  inertiaFactor?: number;
  /** Frames kept for animation. */
  frames?: number;
  /** Skip per-frame storage (sizing loops only need envelopes). */
  envelopeOnly?: boolean;
  /** Let the run choose its own length: it stops when nothing that can still happen would change the answer (watch.ts), not
   *  before `min` and at the latest at `max` seconds or after `ms` of computing. Envelopes only. */
  until?: { min: number; max: number; ms: number };
  /** Run the set length, but watch it the same way, so that the result can say whether it was long enough. */
  observe?: boolean;
  steady?: SteadyResult;
  /** Upper limit on the time step (convergence studies). */
  dtMax?: number;
  /** Keep each pipe's friction factor at its steady value (for comparison with codes that do this). */
  constantFriction?: boolean;
  /** Force this time step and round every pipe to whole reaches, as fixed-step codes do (comparison runs only). */
  fixedDt?: number;
  /** Turn column separation off: heads may fall below vapour pressure (for comparison with codes without a cavity model). */
  noCavitation?: boolean;
  /** Progress about 50 times per run: fraction done, simulated time and the node head envelopes so far. */
  onProgress?: (p: RunProgress) => void;
}
export interface RunProgress { /** A run that chooses its own length: what it waits for. */ waiting?: string; frac: number; t: number; duration: number; nodeMax: Float32Array; nodeMin: Float32Array }

/** Pick the largest time step that keeps every pipe's wave-speed adjustment under the tolerance. */
export function selectTimeStep(
  travel: number[],
  maxAdjust: number,
  maxReaches: number,
  dtMax: number,
): { dt: number; N: number[]; err: number } {
  const tmin = Math.min(...travel);
  let best = { dt: tmin, N: travel.map((t) => Math.max(1, Math.round(t / tmin))), err: Infinity };
  const n0 = Math.max(1, Math.ceil(tmin / dtMax));
  for (let n = n0; n < n0 + 20000; n++) {
    const dt = tmin / n;
    let reaches = 0;
    let err = 0;
    const N = travel.map((t) => {
      const k = Math.max(1, Math.round(t / dt));
      reaches += k;
      err = Math.max(err, Math.abs(t / (k * dt) - 1));
      return k;
    });
    if (reaches > maxReaches) break;
    if (err < best.err) best = { dt, N, err };
    if (err <= maxAdjust) return { dt, N, err };
  }
  return best;
}

/** A time step for models with very short pipes beside long ones. Every pipe is still within `maxAdjust`, except those so
 *  short that rounding their travel time by `tol` seconds is far below the travel time of the system. */
export function relaxedTimeStep(travel: number[], maxAdjust: number, dtMax: number, tol: number): { dt: number; N: number[]; err: number; round: number; rounded: boolean[] } | null {
  const total = travel.reduce((s, t) => s + t, 0);
  for (let dt = dtMax; dt > 5e-4; dt *= 0.985) {
    let ok = true, err = 0, round = 0, sum = 0;
    const rounded: boolean[] = [], N: number[] = [];
    for (const t of travel) {
      const k = Math.max(1, Math.round(t / dt)), d = k * dt - t, rel = Math.abs(d) / t;
      if (rel > maxAdjust && Math.abs(d) > tol) { ok = false; break; }
      N.push(k); sum += d;
      const ro = rel > maxAdjust;
      rounded.push(ro);
      if (ro) round = Math.max(round, Math.abs(d)); else err = Math.max(err, Math.abs(t / (k * dt) - 1));
    }
    if (ok && Math.abs(sum) <= maxAdjust * total) return { dt, N, err, round, rounded };
  }
  return null;
}

/** Longest travel time from any source to any node, s: the time scale of the whole system. */
export function systemTravel(net: Network, waveF = 1): number {
  const adj = new Map<string, [string, number][]>();
  const add = (a: string, b: string, t: number) => { (adj.get(a) ?? adj.set(a, []).get(a)!).push([b, t]); (adj.get(b) ?? adj.set(b, []).get(b)!).push([a, t]); };
  net.pipes.forEach((p) => !p.closed && add(p.from, p.to, p.length / (p.wavespeed * waveF)));
  net.pumps.forEach((p) => add(p.from, p.to, 0)); net.valves.forEach((v) => add(v.from, v.to, 0));
  // twice breadth-first by time (label correcting): good enough for a scale
  const seen = new Set<string>(), far = (s0: string) => {
    const d = new Map([[s0, 0]]); let q = [s0];
    while (q.length) { const nq: string[] = []; for (const a of q) for (const [b, t] of adj.get(a) ?? []) { const v = d.get(a)! + t; if (v < (d.get(b) ?? Infinity) - 1e-9) { d.set(b, v); nq.push(b); } } q = nq; }
    let best: [string, number] = [s0, 0]; for (const e of d) { seen.add(e[0]); if (e[1] > best[1]) best = e; } return best;
  };
  // a tank that is filled from above parts the network for the waves: the largest part counts, whichever stands first in the file
  let most = 0; for (const n of [...net.nodes.filter((q) => q.kind === 'reservoir'), ...net.nodes]) if (!seen.has(n.id)) most = Math.max(most, far(far(n.id)[0])[1]); return most;
}

/** Vardy's shear decay coefficient → Brunone k = √C* / 2. */
function brunoneK(re: number): number {
  const cstar = re < 2300 ? 0.00476 : 7.41 / re ** Math.log10(14.3 / re ** 0.05);
  return Math.sqrt(cstar) / 2;
}

/** Point-steps per second of simulated time above which the time step is chosen with short pipes rounded. */
const HEAVY = 1.5e6;

/** The step the operations need: a valve stroke or a point of an operating curve is followed in twenty steps. */
function eventStep(evs: TransientEvent[], strokeFactor = 1): number {
  let dt = Infinity;
  for (const e of evs) {
    if (e.kind !== 'valveClose' && e.kind !== 'valveOpen') continue;
    const stroke = (e.duration ?? 0) * strokeFactor;
    if (e.curve && e.curve.length >= 2) {
      const c = [...e.curve].sort((x, y) => x[0] - y[0]), seg = Math.min(...c.slice(1).map((q, k) => (q[0] - c[k][0]) * strokeFactor).filter((d) => d > 0), Infinity);
      if (Number.isFinite(seg)) dt = Math.min(dt, Math.max(seg / 20, 1e-3));
    } else if (stroke > 0) dt = Math.min(dt, Math.max(stroke / 20, 1e-3));
  }
  return dt;
}

/** Time step, reaches per pipe, and which pipes are too short to carry a wave. */
function pickGrid(net: Network, livePipes: Pipe[], st: Network['settings'], opt: RunOptions, evStep: number) {
  const waveF = opt.waveFactor ?? 1;
  const allTravel = livePipes.map((p) => p.length / (p.wavespeed * waveF));
  // very short pipes carry no meaningful wave: model them as rigid columns instead of distorting wave speeds
  let rigidT = st.rigidTravel > 0 ? st.rigidTravel : Math.min(0.02, 0.05 * Math.max(...allTravel, 0));
  let openPipes = livePipes.filter((_, k) => allTravel[k] >= rigidT || livePipes.length === 1);
  if (openPipes.length === 0) throw new Error('All pipes are shorter than the rigid-column limit; lower it in the settings.');
  let travel = openPipes.map((p) => p.length / (p.wavespeed * waveF));
  const dtMax = Math.min(opt.dtMax ?? 0.05, evStep);
  let sel: { dt: number; N: number[]; err: number; round?: number; rounded?: boolean[] } = opt.fixedDt
    ? (() => {
        const fdt = opt.fixedDt!;
        const N = travel.map((t) => Math.max(1, Math.round(t / fdt)));
        return { dt: fdt, N, err: Math.max(...travel.map((t, k) => Math.abs(t / (N[k] * fdt) - 1))) };
      })()
    : selectTimeStep(travel, st.maxAdjust, st.maxReaches, dtMax);
  if (!opt.fixedDt && !opt.exact && sel.N.reduce((s, n) => s + n, 0) / sel.dt > HEAVY) {
    // a few very short pipes force a tiny step on the whole model: judge them by the time scale of the system instead
    const T = systemTravel(net, waveF), tol = Math.min(0.02, 5e-4 * T), short = st.rigidTravel > 0 ? rigidT : Math.max(rigidT, tol);
    const open2 = livePipes.filter((_, k) => allTravel[k] >= short);
    if (open2.length && livePipes.length - open2.length <= 60) {
      const tr2 = open2.map((p) => p.length / (p.wavespeed * waveF));
      const rel = relaxedTimeStep(tr2, st.maxAdjust, dtMax, tol) ?? relaxedTimeStep(tr2, st.maxAdjust, dtMax, tol * 2);
      if (rel && rel.dt > sel.dt * 1.5) { sel = rel; openPipes = open2; travel = tr2; rigidT = short; }
    }
  }
  return { sel, openPipes };
}

/** What a run will calculate with: shown before it starts, and kept with its result. */
export interface GridInfo {
  dt: number;
  /** Calculation points along all pipes. */
  points: number;
  /** Change of the wave speeds to fit the step (fractions): largest, mean and root mean square over the length of pipe. */
  adjust: { max: number; mean: number; rms: number };
  /** Pipes taken as rigid water columns, pipes whose travel time was rounded, joints of pipes in series removed. */
  rigid: number; rounded: number; joined: number;
}
const gridInfo = (sel: { dt: number; N: number[]; rounded?: boolean[] }, open: Pipe[], all: number, waveF: number, joined = 0): GridInfo => {
  let L = 0, m = 0, q = 0, max = 0;
  open.forEach((p, k) => { const e = Math.abs(p.length / (sel.N[k] * sel.dt) / (p.wavespeed * waveF) - 1); if (sel.rounded?.[k]) return; L += p.length; m += e * p.length; q += e * e * p.length; max = Math.max(max, e); });
  return { dt: sel.dt, points: sel.N.reduce((s, n) => s + n + 1, 0), adjust: { max, mean: L ? m / L : 0, rms: L ? Math.sqrt(q / L) : 0 }, rigid: all - open.length, rounded: sel.rounded?.filter(Boolean).length ?? 0, joined };
};
/** The grid of a run without running it. */
export function gridOf(net0: Network, opt: RunOptions = {}): GridInfo {
  const own = tankNet(net0), j = opt.exact || opt.fixedDt ? null : joinedFor(own), net = prepareNetwork(j?.net ?? own), live = net.pipes.filter((p) => !p.closed);
  const { sel, openPipes } = pickGrid(net, live, net.settings, opt, eventStep(allEvents(net), opt.strokeFactor));
  return gridInfo(sel, openPipes, live.length, opt.waveFactor ?? 1, j ? net0.pipes.length - j.net.pipes.length : 0);
}

interface PipeState {
  N: number;
  dx: number;
  a: number;
  B: number;
  A: number;
  D: number;
  rough: number;
  minorPerReach: number;
  kUF: number;
  z: Float64Array;
  C3: Float64Array; // DGCM gas constant per point
  H: Float64Array;
  Qu: Float64Array;
  Qd: Float64Array;
  Qm1: Float64Array; // mean flow at previous step (unsteady friction)
  V: Float64Array; // cavity volume per interior point
  fR: Float64Array; // reach resistance per point (quasi-steady friction)
  hwK?: number; // Hazen–Williams: friction factor at 1 m³/s, which falls with the 0.148th power of the flow
  Qf: Float64Array; // size of the flow the resistance was worked out for
  Hn: Float64Array;
  Qun: Float64Array;
  Qdn: Float64Array;
  from: number;
  to: number;
  CP: number; // characteristic arriving at the `to` node
  CM: number; // characteristic arriving at the `from` node
  /** Calculation points that stand in air at each end (beside an air valve), and how far the water surface there is below the end, m (≤ 0). */
  m0: number; m1: number; c0: number; c1: number;
  env: PipeEnvelope;
  samples: Int32Array;
  pipeIndex: number;
  /** Section ends for the pipe forces (computational point indices) and the steady force in each section, kN. */
  cuts: number[];
  fSteady: Float64Array;
  /** Viscoelastic creep: compliances (1/Pa), decay factors e^(−dt/τ), retarded strains per element and point,
   *  steady heads, and the stress per metre of head ρ g D / 2e. */
  ve?: { J: Float64Array; decay: Float64Array; eps: Float64Array; H0: Float64Array | null; fac: number; alpha: number };
}

/** State of a check valve that does not close ideally (delay / reverse velocity / dynamic characteristic). */
interface CvState {
  spec: CheckValveSpec;
  A: number; // bore area (per unit for merged pumps)
  kcv: number; // kOpen / (2 g A²)
  state: 'open' | 'closing' | 'closed';
  s: number; // disc opening during closure, 1 → 0
  tRev: number; // time the flow reversed (−1: forward)
  tStart: number; // time closure started
  vr: number; // reverse velocity that starts the closure
  ring: Float64Array; // recent velocities, for the deceleration
  nRing: number;
  vLast: number;
}

type Element =
  | { kind: 'pump'; /** Stopped, and its check valve has shut since. */ rest?: boolean; /** Since when water has been drawn through it without a break, s. */ since?: number; idx: number; ids: string[]; m: number; curve: PumpCurve; i: number; j: number; Q: number; alpha: number; alphaSet: number; /** The speed it runs at when nothing happens. */ from: number; tripped: boolean; law?: { t0: number; table: [number, number][] }; on: boolean; closed: boolean; check: boolean; need?: number; cv?: CvState; T: number; I: number; w: number; a: number; b: number; c: number; ta: number; tb: number; tc: number; tq: PumpTorque; fq?: FourQ; motor?: { Tr: number; t0: number; on: boolean; T0: number }; vsd?: { node: number; z: number; set: number; kp: number; ti: number; min: number; max: number; rate: number; I: number; s0: number; /** Flow to hold instead of the pressure, m³/s. */ flow?: number } }
  | { kind: 'valve'; idx: number; i: number; j: number; Q: number; open: number; base: number; closed: boolean; check: boolean; need?: number; cv?: CvState; kq: number }
  | { kind: 'rigid'; idx: number; i: number; j: number; Q: number; Qold: number; closed: boolean; check: false; need?: undefined; inert: number; pipe: number };

/** Speed of an air pocket along a pipe, m/s, in the direction of the pipe: with the water where it rises with it; down a slope only when the
 *  water is faster than the speed that holds the pocket, (a + 0.56 √sin S) √(gD) (Escarameia 2005; a = 0.61, large pockets), else back up.
 *  `sin` is the slope in the direction of the pipe, `ease` a factor on that speed. */
export function airSpeed(v: number, sin: number, D: number, ease = 1): number {
  const g = Math.sqrt(G * D), s = Math.min(1, Math.abs(sin)), flat = 0.61 * g * ease;
  if (s < 0.002) return Math.abs(v) > flat ? v - Math.sign(v) * flat : 0;
  const up = Math.sign(sin), w = v * up, rise = 0.56 * Math.sqrt(s) * g; if (w >= 0) return up * (w + rise);
  const hold = flat + rise * ease; if (-w > hold) return up * (w + hold); return up * Math.max(0, Math.min(rise, 0.9 * hold + w));
}

export function runTransient(net0: Network, opt: RunOptions = {}): TransientResult {
  const net = startNet(tankNet(net0));
  if (net.settings.engine === 'rigid') return runRigid(net, opt);
  if (net.settings.accuracy === 'exact' && !opt.exact) opt = { ...opt, exact: true };
  // surveyed lines often come as hundreds of short pipes in series: calculated as the long pipes they are
  const joined = opt.exact || opt.fixedDt ? null : joinedFor(net);
  if (joined && opt.onProgress) { // progress by the points of the model as drawn; those inside a joined pipe have no value until the end
    const at = new Map(net.nodes.map((n, i) => [n.id, i])), to = joined.net.nodes.map((n) => at.get(n.id)!), tell = opt.onProgress;
    const wide = (v?: Float32Array) => { if (!v) return v; const o = new Float32Array(net.nodes.length).fill(NaN); to.forEach((i, k) => { o[i] = v[k]; }); return o; };
    opt = { ...opt, onProgress: (p) => tell({ ...p, nodeMax: wide(p.nodeMax), nodeMin: wide(p.nodeMin) } as RunProgress) };
  }
  if (joined) return spreadSeries(net, joined, runWave(joined.net, opt.steady ? { ...opt, steady: undefined } : opt), !opt.noCavitation);
  return runWave(net, opt);
}

function runWave(net: Network, opt: RunOptions = {}): TransientResult {
  const t0 = performance.now();
  const warnings: string[] = [];
  applyFluid(net.settings);
  net = prepareNetwork(net);
  const st = net.settings;
  const steady0 = opt.steady ?? solveSteady(net);
  let steady: SteadyResult; ({ net, steady } = groupsAsOne(net, steady0));
  // constant-power pumps have no physical curve: use EPANET's one-point curve through the steady duty
  if (net.pumps.some((p) => p.power)) {
    net = { ...net, pumps: net.pumps.map((p) => {
      if (!p.power) return p;
      const q = Math.max(steady.flows.get(p.id) ?? 0, 1e-4);
      return { ...p, power: undefined, curve: [[q, (p.power * 1000) / (RHO * G * q)]] as [number, number][] };
    }) };
    warnings.push('Constant-power pumps were given a curve through their steady duty point for the transient.');
  }
  warnings.push(...steady.warnings);
  const nodes = net.nodes;
  const nIdx = new Map(nodes.map((n, i) => [n.id, i]));
  const NN = nodes.length;
  // every operation of the run (main event + extra events); each element follows the earliest one that names it, then the next
  // operations started by a pressure, or paused by one, keep their own clock: their start is moved in a copy
  const evs = allEvents(net).map((e) => (e.when || e.hold !== undefined ? { ...e, start: e.when ? Infinity : e.start } : e));
  const isValveEv = (e: TransientEvent) => e.kind === 'valveClose' || e.kind === 'valveOpen';
  const valveEv = new Map<string, TransientEvent>();
  const pumpEv = new Map<string, TransientEvent>();
  const queued: { id: string; e: TransientEvent; valve: boolean }[] = []; // operations that take over from an earlier one of the same element
  for (const e of [...evs].sort((x, y) => (x.start === y.start ? 0 : x.start - y.start))) for (const id of e.targets) {
    const map = isValveEv(e) ? valveEv : e.kind === 'pumpTrip' ? pumpEv : null; if (!map) continue;
    const have = map.get(id); if (!have) map.set(id, e); else if (!e.when && e.start > have.start) queued.push({ id, e, valve: isValveEv(e) });
  }
  const curveOf = (e: TransientEvent) => (isValveEv(e) && e.curve && e.curve.length >= 2 ? [...e.curve].sort((a, b) => a[0] - b[0]).map(([tc, sc]) => [tc * (opt.strokeFactor ?? 1), sc] as [number, number]) : null);
  const evCurves = new Map(evs.map((e) => [e, curveOf(e)]));
  const strokeOfEv = (e: TransientEvent) => (e.duration ?? 0) * (opt.strokeFactor ?? 1);

  // ── time step and geometry ─────────────────────────────────────────────
  const waveF = opt.waveFactor ?? 1;
  const livePipes = net.pipes.filter((p) => !p.closed);
  const { sel, openPipes } = pickGrid(net, livePipes, st, opt, eventStep(evs, opt.strokeFactor));
  const rigidPipes = livePipes.filter((p) => !openPipes.includes(p));
  const dt = sel.dt;
  if (sel.err > st.maxAdjust)
    warnings.push(`Wave speeds adjusted by up to ${(sel.err * 100).toFixed(2)} % (limit ${(st.maxAdjust * 100).toFixed(2)} %) within the ${st.maxReaches.toLocaleString()}-reach budget. Shorten very short pipes or raise the budget for exact geometry.`);
  const until = opt.until && opt.envelopeOnly ? opt.until : opt.observe ? { min: Infinity, max: st.duration, ms: Infinity } : null, endT = until ? until.max : st.duration;
  const steps = Math.ceil(endT / dt);
  const pipeAdjust: Record<string, number> = {};

  const alpha0 = Math.max(st.gasFraction, 1e-12);
  const nodeC3 = new Float64Array(NN);
  const pipes: PipeState[] = openPipes.map((p, k) => {
    const N = sel.N[k];
    const a = p.length / (N * dt);
    const ro = !!sel.rounded?.[k]; // travel time rounded: the pipe keeps its own wave speed (impedance) and friction
    pipeAdjust[p.id] = ro ? 0 : a / (p.wavespeed * waveF) - 1;
    const A = area(p.diameter);
    const dx = p.length / N;
    const from = nIdx.get(p.from)!;
    const to = nIdx.get(p.to)!;
    const z = new Float64Array(N + 1);
    const prof = [{ s: 0, z: nodes[from].elev }, ...(p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).sort((u, v) => u.s - v.s), { s: p.length, z: nodes[to].elev }];
    for (let i = 0; i <= N; i++) {
      const s = i * dx;
      let m = 0;
      while (m < prof.length - 2 && prof[m + 1].s < s) m++;
      const r = (s - prof[m].s) / Math.max(prof[m + 1].s - prof[m].s, 1e-9);
      z[i] = prof[m].z + r * (prof[m + 1].z - prof[m].z);
    }
    // sections for the pipe forces: between the bends (profile break points) and the ends
    const cuts = [...new Set([0, ...prof.slice(1, -1).map((q) => Math.min(N, Math.max(0, Math.round(q.s / dx)))), N])].sort((x, y) => x - y);
    const C3 = new Float64Array(N + 1);
    for (let i = 1; i < N; i++) C3[i] = alpha0 * A * dx * HB;
    nodeC3[from] += alpha0 * A * (dx / 2) * HB;
    nodeC3[to] += alpha0 * A * (dx / 2) * HB;
    const q0 = steady.flows.get(p.id) ?? 0;
    const re = (Math.abs(q0) / A) * p.diameter / NU;
    const h1 = steady.heads.get(p.from)!;
    const h2 = steady.heads.get(p.to)!;
    const H = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) H[i] = h1 + ((h2 - h1) * i) / N;
    const Qa = new Float64Array(N + 1).fill(q0);
    // animation samples along the pipe: fine on small models, so a wave front is seen travelling, coarse on large ones
    const nSamp = Math.min(N + 1, openPipes.length <= 20 ? 121 : openPipes.length <= 200 ? 41 : 25);
    const samples = new Int32Array(nSamp);
    for (let k2 = 0; k2 < nSamp; k2++) samples[k2] = Math.round((k2 * N) / (nSamp - 1));
    const s = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) s[i] = i * dx;
    return {
      N, dx, a, B: (ro ? p.wavespeed * waveF : a) / (G * A), A, D: p.diameter, rough: p.roughness,
      minorPerReach: (p.minorLoss ?? 0) / (2 * G * A * A) / N,
      kUF: st.unsteadyFriction && q0 !== 0 ? brunoneK(Math.max(re, 1)) : 0,
      // free-gas volumes start at their equilibrium size at the steady pressure (no start-up disturbance)
      z, C3, H, Qu: Qa.slice(), Qd: Qa.slice(), Qm1: Qa.slice(), V: Float64Array.from(C3, (c, i) => { const y = H[i] - z[i] + (opt.noCavitation ? HB + 1e5 : HB) - HV; return y > 1e-9 ? c / y : 0; }),
      fR: new Float64Array(N + 1).fill((frictionF(p, q0, st.friction) * dx) / (2 * G * p.diameter * A * A) + (p.minorLoss ?? 0) / (2 * G * A * A) / N), Qf: new Float64Array(N + 1).fill(Math.abs(q0)),
      Hn: new Float64Array(N + 1), Qun: new Float64Array(N + 1), Qdn: new Float64Array(N + 1),
      from, to, CP: 0, CM: 0, m0: 0, m1: 0, c0: 0, c1: 0,
      env: { id: p.id, s, z, hSteady: H.slice(), hMax: H.slice(), hMin: H.slice(), cavMax: new Float64Array(N + 1), tMax: new Float64Array(N + 1), tMin: new Float64Array(N + 1), force: { max: 0, t: 0, steady: 0, maxDelta: 0, sections: cuts.length - 1 } },
      samples, pipeIndex: net.pipes.indexOf(p), cuts,
      fSteady: Float64Array.from(cuts.slice(1), (j, c) => (RHO * G * A * ((H[cuts[c]] - z[cuts[c]]) - (H[j] - z[j]))) / 1000),
      ...(p.viscoelastic?.J.length && p.wall ? { ve: {
        J: Float64Array.from(p.viscoelastic.J, (j) => j * 1e-9),
        decay: Float64Array.from(p.viscoelastic.tau, (tau) => Math.exp(-dt / Math.max(tau, 1e-9))),
        eps: new Float64Array(p.viscoelastic.J.length * (N + 1)), H0: null, fac: (RHO * G * p.diameter) / (2 * p.wall / 1000),
        alpha: 2 * A * dx * ((RHO * G * p.diameter) / (2 * p.wall / 1000)) * p.viscoelastic.J.reduce((sum, j, k) => sum + j * 1e-9 * (1 - Math.exp(-dt / Math.max(p.viscoelastic!.tau[k] ?? 1, 1e-9))), 0),
      } } : {}),
    };
  });
  // a pipe too short to carry a wave still gives way a little: half its elastic storage and free gas sit at each end
  const softS = new Float64Array(NN);
  for (const p of rigidPipes) {
    const A = area(p.diameter), S = (G * A * p.length) / (2 * (p.wavespeed * waveF) ** 2);
    for (const id of [p.from, p.to]) { const i = nIdx.get(id)!; softS[i] += S; nodeC3[i] += (alpha0 * A * p.length * HB) / 2; }
  }
  for (const p of net.pipes) if (p.viscoelastic?.J.length && !p.wall) warnings.push(`Pipe ${p.id}: viscoelastic data need the wall thickness; it was run as elastic.`);

  // ── nodes and devices ──────────────────────────────────────────────────
  const Hn = new Float64Array(NN);
  const Hprev = new Float64Array(NN);
  nodes.forEach((n, i) => (Hprev[i] = Hn[i] = steady.heads.get(n.id)!));
  const isRes = nodes.map((n) => n.kind === 'reservoir');
  // reservoirs with a time-varying head (tide, wave, upstream station): offset from the steady level
  const resSched = nodes.map((n) => (n.kind === 'reservoir' && n.headSchedule ? n.headSchedule : null));
  const resH0 = nodes.map((n) => fixedHead(n));
  // tanks filled from the top: the pipe end is open to the air; what flows back is air, and the water surface goes down
  // the pipe behind it
  const tops = nodes.map((n) => {
    if (n.kind !== 'reservoir' || n.topInlet === undefined || n.topInlet < (n.head ?? n.elev)) return null;
    const ps = livePipes.filter((p) => p.from === n.id || p.to === n.id);
    if (ps.length !== 1) return { V: 0, maxAir: 0, A: 0, at: null as null | ((d: number) => number) };
    const p = ps[0], atEnd = p.to === n.id, other = nodes[nIdx.get(atEnd ? p.from : p.to)!];
    const pts = [...(p.profile ?? [])].filter((q) => q.s > 0 && q.s < p.length).map((q) => [atEnd ? p.length - q.s : q.s, q.z] as [number, number]).sort((a, b) => a[0] - b[0]);
    const tab: [number, number][] = [[0, n.topInlet], ...pts, [p.length, other.elev]];
    // at rest the water may stand below the inlet from the start
    const h0 = steady.heads.get(n.id)!; let d0 = 0;
    if (h0 < n.topInlet - 1e-6) { d0 = p.length; for (let k = 1; k < tab.length; k++) if (tab[k][1] <= h0) { const [s1, z1] = tab[k - 1], [s2, z2] = tab[k]; d0 = z1 > z2 ? s1 + ((z1 - h0) / (z1 - z2)) * (s2 - s1) : s1; break; } }
    const V0 = d0 * area(p.diameter);
    return { V: V0, maxAir: V0, A: area(p.diameter), at: (d: number) => Math.min(n.topInlet!, interpTable(tab, Math.min(d, p.length))) };
  });
  // tanks: the level moves with the flow; in an empty one air follows the water down the pipe
  const levels = nodes.map((n, i) => {
    const l = tops[i] || resSched[i] ? null : tankState(n); if (!l) return null;
    const ps = livePipes.filter((p) => p.from === n.id || p.to === n.id), p = ps[0]; if (ps.length !== 1) return { ...l, way: null };
    const atEnd = p.to === n.id, other = nodes[nIdx.get(atEnd ? p.from : p.to)!], A = area(p.diameter);
    const tab: [number, number][] = [[0, l.base], ...(p.profile ?? []).filter((q) => q.s > 0 && q.s < p.length).map((q) => [atEnd ? p.length - q.s : q.s, q.z] as [number, number]).sort((x, y) => x[0] - y[0]), [p.length, other.elev]];
    return { ...l, way: (air: number) => Math.min(l.base, interpTable(tab, Math.min(air / A, p.length))) };
  });
  const feeds = nodes.map((n) => (n.feeds ? nIdx.get(n.feeds) ?? -1 : -1));
  const demK = new Float64Array(NN); // orifice coefficient (pressure-dependent) or constant demand
  const demConst = new Float64Array(NN);
  const demSched = nodes.map((n) => (n.kind !== 'reservoir' && n.flowSchedule ? n.flowSchedule : null)); // outflow that changes with time
  // emitters (leakage, sprinklers): Q = C·p^γ at every step
  const emC = new Float64Array(NN), emG = Math.max(st.emitterExp ?? 0.5, 0.05);
  nodes.forEach((n, i) => { if (n.kind !== 'reservoir' && (n.emitter ?? 0) > 0) emC[i] = n.emitter!; });
  nodes.forEach((n, i) => {
    // the demand delivered in the steady state (less than the set demand where pressure-driven demand cuts it)
    const d = n.kind === 'reservoir' ? 0 : steady.outflow?.has(n.id) ? Math.max(steady.outflow.get(n.id)! - (steady.emitterFlow?.get(n.id) ?? 0), 0) : n.demand ?? 0;
    const p0 = Hprev[i] - n.elev;
    if (st.pressureDependentDemand && !n.flowSchedule && d > 0 && p0 > 0.5) demK[i] = d / Math.sqrt(p0);
    else demConst[i] = d;
  });
  const demBase = demConst.slice();
  const nodeV = new Float64Array(NN); // node cavity (gas) volume, starting at equilibrium with the steady head
  nodes.forEach((n, i) => { const y = Hprev[i] - n.elev + (opt.noCavitation ? HB + 1e5 : HB) - HV; nodeV[i] = y > 1e-9 ? nodeC3[i] / y : 0; });
  // hydropneumatic tanks (surge vessels)
  const vessels = nodes.map((n, i) => {
    if (!n.vessel || n.kind === 'reservoir') return null;
    const v = n.vessel;
    const geo = vesselGeometry(v);
    const bottom = v.bottomElev ?? n.elev;
    const Vt = v.volume;
    const gasHeadAt = (Vg: number) => Hprev[i] - (bottom + waterDepthOf(geo, Vt - Vg)) + HB; // absolute gas head
    let Vg0 = Math.min(Math.max(v.gasVolume, 1e-6), Vt);
    if (v.gasInput === 'precharge') {
      const pc = prechargeGas(Vt, v.prechargeHead ?? 0, gasHeadAt);
      Vg0 = pc.gas;
      if (!pc.holdsWater) warnings.push(`Air vessel at ${n.id}: the pre-charge pressure is at or above the operating pressure, so the tank holds no water. Lower the pre-charge.`);
    }
    // dipping tube: the space above its lower end holds the trapped air; the tube and its air valve lead to the open air
    const dt2 = v.dipTube && v.dipTube.length > 0 ? v.dipTube : null;
    const chamber = dt2 ? dipChamber(geo, dt2) : 0;
    if (dt2 && v.gasInput !== 'volume') Vg0 = dippingTubeGas(Vt, chamber, gasHeadAt);
    const minWater = v.dipTubeHeight && v.dipTubeHeight > 0 ? waterVolumeAt(geo, v.dipTubeHeight) : 0;
    if (Vt - Vg0 < minWater) warnings.push(`Air vessel at ${n.id}: the initial water level is below the dip tube.`);
    const pAbs0 = gasHeadAt(Vg0);
    if (pAbs0 <= 0) warnings.push(`Surge vessel at ${n.id}: steady pressure is below vacuum; check its elevation.`);
    const Ac = area(v.connDiameter);
    const Ab = v.inlet === 'checkBypass' && v.bypassDiameter ? area(v.bypassDiameter) : 0;
    return {
      node: i, cfg: v, geo, bottom, Ac,
      C: Math.max(pAbs0, 0.5) * Vg0 ** v.n,
      Vg: Vg0, Vg0, Qs: 0, emptied: false,
      VgMax: Math.max(Vt - minWater, Vg0),
      minGas: Vg0, maxGas: Vg0,
      vent: dt2 ? { chamber, model: airValveModel({ type: 'double', inDiameter: Math.min(dt2.airIn ?? dt2.diameter, dt2.diameter), outDiameter: Math.min(dt2.airOut ?? dt2.airIn ?? dt2.diameter, dt2.diameter) }) } : null,
      rin: Ab > 0 ? (v.bypassK ?? 1) / (2 * G * Ab * Ab) : v.kIn / (2 * G * Ac * Ac),
      rout: v.kOut / (2 * G * Ac * Ac),
      inert: (v.connLength ?? 0) / (G * Ac), // L/(gA): head per unit dQ/dt
    };
  });
  // open surge tanks and one-way (feed) tanks
  const tanks = nodes.map((n, i) => {
    if (!n.tank || n.kind === 'reservoir') return null;
    const t = n.tank;
    const As = area(t.diameter), Ac = area(t.connDiameter);
    let z0: number;
    if (t.oneWay) {
      z0 = t.initialLevel ?? t.bottomElev + 0.9 * (t.topElev - t.bottomElev);
      if (z0 >= Hprev[i]) warnings.push(`One-way tank at ${n.id}: its water level (${z0.toFixed(2)} m) is not below the steady head (${Hprev[i].toFixed(2)} m), so it would feed the pipe in steady state. Lower it.`);
    } else {
      z0 = Hprev[i];
      if (z0 > t.topElev) { warnings.push(`Standpipe at ${n.id}: the steady head (${z0.toFixed(2)} m) is above its top (${t.topElev} m); it would overflow continuously. Make it taller.`); }
      if (z0 < t.bottomElev) warnings.push(`Standpipe at ${n.id}: the steady head is below the tank bottom; the tank is empty.`);
      z0 = Math.max(t.bottomElev, Math.min(t.topElev, z0));
    }
    const curve = t.areaCurve && t.areaCurve.length >= 2 ? [...t.areaCurve].sort((p, q) => p[0] - q[0]) as [number, number][] : null;
    const d = t.differential && !t.oneWay ? t.differential : null;
    const Ar = d ? area(d.riserDiameter) : 0;
    // differential tank: the riser takes the place of the plain tank; the chamber is a second store behind the ports
    const areaAt = d ? () => Ar : (z: number) => (curve ? Math.max(interpTable(curve, z), 1e-6) : As);
    const diff = d ? { Ac: Math.max((curve ? interpTable(curve, z0) : As) - Ar, 1e-6), curve, Ar, zc: z0, Qp: 0, top: Math.min(d.riserTop ?? t.topElev, t.topElev), rp: 1 / (2 * G * (d.portCd ?? 0.6) ** 2 * Math.max(d.portArea, 1e-9) ** 2), minZ: z0, maxZ: z0 } : null;
    return { node: i, cfg: t, As: areaAt(z0), areaAt, z: z0, Qt: 0, minZ: z0, maxZ: z0, spilled: 0, emptied: false, oneWay: !!t.oneWay, rin: t.kIn / (2 * G * Ac * Ac), rout: t.kOut / (2 * G * Ac * Ac), diff };
  });
  // surge anticipation valves
  const savs = nodes.map((n, i) => (n.sav && n.kind !== 'reservoir' ? { node: i, cfg: n.sav, A: area(n.sav.diameter), cd: n.sav.cd ?? 0.6, since: -1, armed: true, high: false, open: 0, openUsed: 0, opened: 0, maxQ: 0, Q: 0 } : null));
  const reliefs = nodes.map((n, i) => (n.relief && n.kind !== 'reservoir' ? { node: i, cfg: n.relief, lift: 0, since: -1, Q: 0, maxQ: 0, vol: 0 } : null));
  const airv: ({ m: number; V: number; model: ReturnType<typeof airValveModel>; maxAir: number; hist: number[]; z: number; gate: null | (() => boolean); isOpen: boolean; closeT: number; /** A slow outlet: how far it is still open. */ gap: number; leak: number; /** Vapour beside the air, Pa: at an outlet that has shut on its air the pocket goes on growing at the vapour limit. */ pv?: number } | null)[] = nodes.map((n) => (n.airValve && !n.airValve.treatAsJunction && n.kind !== 'reservoir' ? { m: 0, V: 0, model: airValveModel(n.airValve), maxAir: 0, hist: [0, 0, 0, 0], z: n.elev, gate: null as null | (() => boolean), isOpen: false, closeT: n.airValve.closeTime ?? 0, gap: 1, leak: 0 } : null));
  // a valve that is set inside normal running discharges all the time
  for (const s of savs) if (s) { const p = Hprev[s.node] - nodes[s.node].elev; if (p < s.cfg.lowSet || ((s.cfg.highSet ?? 0) > 0 && p > s.cfg.highSet!)) warnings.push(`Anticipator valve ${nodes[s.node].id} opens in normal running: the pressure there is ${p.toFixed(1)} m before the event, ${p < s.cfg.lowSet ? `below its low set point (${s.cfg.lowSet.toFixed(1)} m)` : `above its high set point (${s.cfg.highSet!.toFixed(1)} m)`}.`); }
  for (const r of reliefs) if (r) { const p = Hprev[r.node] - nodes[r.node].elev; if (p > r.cfg.setHead) warnings.push(`Relief valve ${nodes[r.node].id} opens in normal running: the pressure there is ${p.toFixed(1)} m before the event, above its set pressure (${r.cfg.setHead.toFixed(1)} m).`); }
  airv.forEach((a, i) => { const v0 = nodes[i].airValve?.initialAir; if (a && v0 && v0 > 0) { const p = RHO * G * Math.max(Hprev[i] - a.z + HB, 0.1); a.m = (p * v0) / (RAIR * TAIR); a.V = a.maxAir = v0; a.hist.fill(v0); } });
  // an empty dipping-tube tank lets air into the pipe, and out again when the water returns
  vessels.forEach((v, i) => { if (v?.vent && !airv[i]) airv[i] = { m: 0, V: 0, model: v.vent.model, maxAir: 0, hist: [0, 0, 0, 0], z: v.bottom, gate: () => v.Vg >= v.VgMax - 1e-3 * v.cfg.volume, isOpen: false, closeT: 0, gap: 1, leak: 0 }; });
  // discharges to atmosphere / rupture disks (closed in the steady state)
  const outlets = nodes.map((n, i) => {
    if (!n.outlet || n.kind === 'reservoir') return null;
    const o = n.outlet;
    if (o.trigger === 'pressure' && o.burstHead !== undefined && Hprev[i] - n.elev >= o.burstHead) warnings.push(`Burst disc at ${n.id}: the steady pressure is already above its bursting pressure.`);
    return { node: i, cfg: o, A: area(o.diameter), cd: o.cd ?? 0.6, tOpen: o.trigger === 'time' ? (o.closes && o.time === undefined ? Infinity : Math.max(o.time ?? 0, 0)) : -1, open: o.closes ? 1 : 0, Q: o.closes ? outletFlow(o, 1, Hprev[i] - n.elev) : 0, maxQ: 0, vol: 0, cda: 0, maxAir: 0 };
  });
  // an outlet that is open to the air lets it in when the pressure falls below it (a node with an air valve has its own way in)
  const outletAir = (ou: NonNullable<(typeof outlets)[number]>) => {
    const i = ou.node, a = airv[i]; if (nodes[i].airValve && !nodes[i].airValve!.treatAsJunction) return;
    if (ou.open > 0 && !a) { const cda = ou.cd * ou.A, pv = RHO * G * HV, m = nodeV[i] > 1e-5 ? (Math.max(RHO * G * (Hprev[i] - nodes[i].elev + HB) - pv, 1) * nodeV[i]) / (RAIR * TAIR) : 0; airv[i] = { m, V: m > 0 ? nodeV[i] : 0, model: airValveModel({ inDiameter: 0, outDiameter: 0, type: 'double' }), maxAir: ou.maxAir, hist: [0, 0, 0, 0], z: nodes[i].elev, gate: null, isOpen: true, closeT: 0, gap: 1, leak: 0, pv }; ou.cda = cda; }
    else if (a && ou.open <= 0 && a.m <= 0) { ou.maxAir = a.maxAir; airv[i] = null; nodeV[i] = nodeC3[i] / Math.max(Hprev[i] - nodes[i].elev + (opt.noCavitation ? HB + 1e5 : HB) - HV, 1e-9); return; }
    const b = airv[i]; if (b) { b.model.cdAin = b.model.cdAout = ou.cda * ou.open; b.model.cdAsmall = 0; }
  };
  outlets.forEach((ou) => { if (!ou) return; outletAir(ou); const v0 = ou.cfg.initialAir, a = airv[ou.node]; if (v0 && v0 > 0 && a && !nodes[ou.node].airValve) { const p = RHO * G * Math.max(Hprev[ou.node] - a.z + HB, 0.1); a.m = ((p - a.pv!) * v0) / (RAIR * TAIR); a.V = a.maxAir = v0; a.hist.fill(v0); ou.Q = 0; } });
  // the water surfaces beside an air valve: the air lies along the pipes that fall away from it, up to the next low point. The water
  // column there is shorter, and its end stands lower than the valve by the way it has gone down
  interface Front { p: PipeState; end: 0 | 1; V: number; /** Distance and level below the valve, down to the first low point. */ way: [number, number][]; far: number; max: number; drop: number; kept: boolean; /** How far the water that passes would have carried the air, m. */ drift: number; at: number }
  const fronts: { node: number; legs: Front[]; rest: number; was: number }[] = [];
  if (st.airFront !== 'valve' && !opt.airMoves) nodes.forEach((n, i) => {
    if (!airv[i] || !n.airValve) return; const legs: Front[] = [];
    for (const p of pipes) for (const end of [0, 1] as const) {
      if ((end ? p.to : p.from) !== i || p.from === p.to) continue; const L = p.dx * p.N, prof = net.pipes[p.pipeIndex].profile ?? [], ends: [number, number][] = [[0, n.elev], ...prof.filter((q) => q.s > 0 && q.s < L).map((q): [number, number] => [end ? L - q.s : q.s, q.z]).sort((a, b) => a[0] - b[0]), [L, nodes[end ? p.from : p.to].elev]];
      // a hump lower than the bore does not hold the air back; a higher one closes the way at the low point before it
      const way: [number, number][] = [[0, 0]]; let low = 0, last = 0; for (let k = 1; k < ends.length; k++) { const z = ends[k][1] - n.elev; if (z > low + p.D) break; if (z < low) last = way.length; low = Math.min(low, z); way.push([ends[k][0], low]); }
      way.length = last + 1; if (low < -0.01) legs.push({ p, end, V: 0, way, far: way[way.length - 1][0], max: 0, drop: 0, kept: false, drift: 0, at: 0 });
    }
    if (legs.length) fronts.push({ node: i, legs, rest: 0, was: 0 });
  });
  // air that is carried along (only on request, `opt.airMoves`): the gas at every point moves with the water, against its own rise
  const carry = opt.airMoves ? { K: (RAIR * TAIR) / (RHO * G), pipe: pipes.map((p) => new Float64Array(p.N + 1)), node: new Float64Array(NN), out: new Map<string, number>(), gone: 0 } : null;
  const airTravel = () => {
    const c = carry!, inp = nodes.map(() => [] as { put: (f: number, dv: number) => void; take: () => { M: number; V: number }; away: number; A: number; dx: number }[]);
    /** The air arrives at a node: into the pocket of its air valve, out through an open surface, or it stays there. */
    const arrive = (i: number, f: number, dv: number) => {
      const a = airv[i];
      if (isRes[i] || tanks[i]) { c.gone += dv; c.out.set(nodes[i].id, (c.out.get(nodes[i].id) ?? 0) + f / HB); }
      else if (a) { a.m += f / c.K; a.V += dv; } else { nodeC3[i] += f; nodeV[i] += dv; c.node[i] += f; }
    };
    pipes.forEach((p, k) => {
      const air = c.pipe[k], { N, dx, A, z } = p, step1 = dt / dx, full = 0.8 * A * dx, speed = (i: number, a: number, b: number) => airSpeed((0.5 * (p.Qu[i] + p.Qd[i])) / A, (z[b] - z[a]) / ((b - a) * dx), p.D, opt.airMoves!);
      const move = (i: number, to: number, f: number) => { const dv = (p.V[i] * f) / p.C3[i]; p.C3[i] -= f; p.V[i] -= dv; air[i] -= f; if (to === 0) arrive(p.from, f, dv); else if (to === N) arrive(p.to, f, dv); else { p.C3[to] += f; p.V[to] += dv; air[to] += f; } };
      let any = false; for (let i = 1; i < N && !any; i++) any = air[i] > 0;
      if (any) {
        const plan: [number, number, number][] = [];
        for (let i = 1; i < N; i++) { const M = air[i]; if (M <= 1e-12) continue; const u = speed(i, i - 1, i + 1); if (u !== 0) plan.push([i, i + Math.sign(u), Math.min(1, Math.abs(u) * step1) * M]); const over = p.V[i] - full; if (over > 0) { const f = Math.min(0.2, (0.5 * over) / p.V[i]) * M; plan.push([i, i - 1, f], [i, i + 1, f]); } }
        for (const [i, to, f] of plan) if (f > 0) move(i, to, Math.min(f, air[i]));
      }
      // from the nodes into this pipe
      for (const e of [0, 1] as const) {
        const nd = e ? p.to : p.from, a = airv[nd], M = a ? a.m * c.K : c.node[nd]; if (isRes[nd] || M <= 1e-9 || N < 2) continue;
        const u = e ? -speed(N - 1, N - 1, N) : speed(1, 0, 1); if (u > 0) inp[nd].push({ away: u, A, dx, take: () => (a ? { M: a.m * c.K, V: a.V } : { M: c.node[nd], V: (nodeV[nd] * c.node[nd]) / nodeC3[nd] }), put: (f, dv) => { const to = e ? N - 1 : 1; p.C3[to] += f; p.V[to] += dv; air[to] += f; } });
      }
    });
    for (let i = 0; i < NN; i++) {
      const a = airv[i], loose = (f: number, dv: number) => { if (a) { a.m -= f / c.K; a.V -= dv; } else { nodeC3[i] -= f; nodeV[i] -= dv; c.node[i] -= f; } };
      for (const l of inp[i]) { const { M, V } = l.take(); if (M <= 0 || V <= 0) continue; const part = Math.min(1, (l.away * dt) / l.dx, (l.away * dt * l.A) / V), f = part * M, dv = part * V; loose(f, dv); l.put(f, dv); }
    }
    // through pumps, open valves and short pipes the air goes with the water
    for (const e of elements) {
      if (Math.abs(e.Q) < 1e-9) continue; const from = e.Q > 0 ? e.i : e.j, to = e.Q > 0 ? e.j : e.i; if (isRes[from] || airv[from] || c.node[from] <= 1e-9) continue;
      const V = (nodeV[from] * c.node[from]) / nodeC3[from], part = Math.min(1, (Math.abs(e.Q) * dt) / Math.max(V, 1e-9)), f = part * c.node[from], dv = part * V; nodeC3[from] -= f; nodeV[from] -= dv; c.node[from] -= f; arrive(to, f, dv);
    }
  };
  const frontStep = () => {
    for (const f of fronts) {
      const a = airv[f.node], total = a ? a.V : 0; if (total <= 0) { if (f.rest || f.legs.some((l) => l.V)) for (const l of f.legs) { l.V = 0; if (l.end) l.p.m1 = l.p.c1 = 0; else l.p.m0 = l.p.c0 = 0; l.at = 0; } f.rest = f.was = 0; continue; }
      const awayOf = (l: Front) => (l.end ? -l.p.Qu[l.p.N] : l.p.Qu[0]); let come = -(total - f.was) / dt; for (const l of f.legs) come += awayOf(l); f.was = total; // water that reaches the crest, and passes under the air
      if (total > 1e-3) for (const l of f.legs) { const q = Math.min(awayOf(l), come); l.at = Math.max(0, l.at + dt * airSpeed(Math.max(0, q) / l.p.A, l.way[1][1] / l.way[1][0], l.p.D)); if (l.at > l.drift) l.drift = l.at; }
      let sum = 0; for (const l of f.legs) { l.V = Math.max(0, l.V + dt * awayOf(l)); sum += l.V; } // Qu: the flows of this step, already in place
      f.rest = Math.max(0, total - sum); // air drawn by pumps, demands and pipes that rise from the valve stays at the valve
      let over = sum - total; if (over > 0) for (const l of [...f.legs].sort((x, y) => y.V - x.V)) { const d = Math.min(over, l.V); l.V -= d; over -= d; } // water that has come back to the crest runs over it into the other side
      for (const l of f.legs) {
        const p = l.p, x = Math.min(l.V / p.A, l.far), c = l.V > 0 ? interpTable(l.way, x) : 0, other = l.end ? p.m0 : p.m1, m = Math.max(0, Math.min(Math.round(x / p.dx), p.N - 1 - other));
        if (l.V / p.A > l.far) l.kept = true; if (x > l.max) { l.max = x; l.drop = -c; }
        if (l.end) { p.m1 = m; p.c1 = c; } else { p.m0 = m; p.c0 = c; }
      }
    }
  };
  // pipes meeting each node (wave speed and area, for slam estimates)
  const nodePipes: { a: number; A: number; L: number }[][] = nodes.map(() => []);
  livePipes.forEach((p) => {
    const rec = { a: p.wavespeed * waveF, A: area(p.diameter), L: p.length };
    nodePipes[nIdx.get(p.from)!].push(rec);
    nodePipes[nIdx.get(p.to)!].push(rec);
  });
  const slams: TransientResult['slams'] = [];
  const pendingRise: { k: number; node: number; tEnd: number; h0: number; left: number }[] = [];
  const startSlam = (kind: 'checkValve' | 'airValve', id: string, node: number, t: number, velocity: number, aWave: number, h0: number) => {
    if (slams.filter((x) => x.id === id).length >= 50) return;
    const np = nodePipes[node];
    const L = np.length ? Math.min(...np.map((x) => x.L / x.a)) : 0.5;
    slams.push({ kind, id, node: nodes[node].id, t, velocity, joukowsky: (aWave * velocity) / G, rise: 0, peak: h0, peakPressure: h0 - nodes[node].elev });
    pendingRise.push({ k: slams.length - 1, node, tEnd: t + Math.min(Math.max(2 * L, 0.2), 2), h0, left: 3 });
  };
  const makeCv = (spec: CheckValveSpec | undefined, A: number): CvState | undefined => {
    if (!spec || shutsAtOnce(spec)) return undefined;
    const nw = Math.max(2, Math.round(0.1 / dt));
    return { spec, A, kcv: (spec.kOpen ?? 1) / (2 * G * A * A), state: 'open', s: 1, tRev: -1, tStart: 0, vr: spec.mode === 'velocity' ? Math.max(spec.reverseVelocity ?? 0.3, 0) : 0, ring: new Float64Array(nw + 1), nRing: 0, vLast: 0 };
  };

  // ── elements (pumps, valves) and clusters ──────────────────────────────
  const elements: Element[] = [];
  /** Pump head per unit (m) and hydraulic torque per unit (N·m) for the element flow Q (all units) and speed ratio. */
  const pHead = (e: Extract<Element, { kind: 'pump' }>, Q: number, alpha: number) => (e.fq ? e.fq.head(Q / e.m, alpha, e.from) : pumpHeadAt(e.curve, Q / e.m, alpha, e.from));
  const pTorque = (e: Extract<Element, { kind: 'pump' }>, alpha: number, Q: number) => (e.fq ? e.fq.torque(Q / e.m, alpha) : pumpTorqueAt(e.tq, Q / e.m, alpha));
  /** Net retarding torque on the rotor: pump torque less the motor torque while a motor start is under way. */
  let tNow = 0;
  const dTorque = (e: Extract<Element, { kind: 'pump' }>, alpha: number, Q: number) => pTorque(e, alpha, Q) - (e.motor?.on ? e.m * motorTorque(net.pumps[e.idx].motor!, e.motor.Tr, alpha, tNow - e.motor.t0) : e.law ? e.m * interpTable(e.law.table, tNow - e.law.t0) : 0);
  const minAlpha = (e: Element) => (e.kind === 'pump' && e.fq && !net.pumps[e.idx].noReverse ? -3 : 0);
  // identical pumps in parallel are merged into one exact equivalent element (m units)
  const pumpGroups = new Map<string, number[]>();
  net.pumps.forEach((p, k) => {
    const trip = pumpEv.has(p.id);
    const key = JSON.stringify([p.from, p.to, p.curve, p.efficiency, p.speed, p.inertia, p.checkValve, p.checkValve ? p.checkSpec ?? null : null, p.on, p.vsd ?? null, p.fourQuadrant ?? null, p.suter ?? null, p.noReverse ?? null, p.motor ?? null, steady.speeds?.get(p.id) ?? 1, trip, evs.filter((x) => x.kind === 'pumpTrip' && x.targets.includes(p.id)).map((x) => evs.indexOf(x))]);
    pumpGroups.set(key, [...(pumpGroups.get(key) ?? []), k]);
    if (trip && !p.on && !['start', 'torque'].includes(pumpEv.get(p.id)!.pumpMode ?? '')) warnings.push(`Pump ${p.id} is set to trip but is not running.`);
  });
  for (const ks of pumpGroups.values()) {
    const p = net.pumps[ks[0]];
    const m = ks.length;
    const s0 = steady.speeds?.get(p.id) ?? 1;
    const { a, b, c } = pumpQuadratic(p);
    const tq = pumpTorqueQuadratic(p);
    const q = ks.reduce((sum, k) => sum + (steady.flows.get(net.pumps[k].id) ?? 0), 0);
    const e: Extract<Element, { kind: 'pump' }> = {
      kind: 'pump', idx: ks[0], ids: ks.map((k) => net.pumps[k].id), m, curve: pumpCurve(p), i: nIdx.get(p.from)!, j: nIdx.get(p.to)!, Q: q, alpha: p.on ? s0 : 0, alphaSet: s0, from: s0, tripped: false, on: p.on,
      closed: !p.on || q <= 0, check: p.checkValve && shutsAtOnce(p.checkSpec), need: p.checkSpec?.openHead,
      cv: p.checkValve ? makeCv(p.checkSpec, area(p.checkSpec?.diameter ?? net.pipes.find((x) => x.from === p.to || x.to === p.to)?.diameter ?? 0.3)) : undefined, T: 0, I: p.inertia * (opt.inertiaFactor ?? 1), w: omegaRated(p),
      a, b: b / m, c: c / (m * m), ta: tq.ta, tb: tq.tb / m, tc: tq.tc / (m * m), tq,
      ...(p.fourQuadrant ? { fq: fourQuadrant(p) } : {}),
      ...(p.motor ? { motor: { Tr: tq.ta + tq.tb * pumpRatedQ(p) + tq.tc * pumpRatedQ(p) ** 2, t0: 0, on: false, T0: 0 } } : {}),
      ...(p.vsd && p.vsd.active !== false && nIdx.has(p.vsd.node) ? { vsd: { node: nIdx.get(p.vsd.node)!, z: nodes[nIdx.get(p.vsd.node)!].elev, set: p.vsd.setFlow ? Math.max(pumpCurve(p).h(pumpRatedQ(p)), 1) : p.vsd.setPressure, ...(p.vsd.setFlow ? { flow: p.vsd.setFlow } : {}), kp: p.vsd.kp ?? 0.02, ti: Math.max(p.vsd.ti ?? 5, 1e-3), min: p.vsd.minSpeed ?? 0.3, max: p.vsd.maxSpeed ?? 1.05, rate: 1 / Math.max(p.vsd.rampTime ?? 10, 1e-3), I: 0, s0 } } : {}),
    };
    e.T = pTorque(e, e.alpha, e.Q);
    if (e.cv && e.closed) e.cv.state = 'closed';
    elements.push(e);
  }
  net.valves.forEach((v, k) => {
    const A = area(v.diameter);
    const a0 = steady.openings?.get(v.id) ?? valveArea(v, v.opening);
    const q = steady.flows.get(v.id) ?? 0;
    const e: Extract<Element, { kind: 'valve' }> = { kind: 'valve', idx: k, i: nIdx.get(v.from)!, j: nIdx.get(v.to)!, Q: q, open: a0, base: a0, closed: a0 <= 0, check: v.check ? shutsAtOnce(v.checkSpec) : !!v.control?.active && v.control.type !== 'FCV' /* passes no water backwards, not even while it moves */, need: v.checkSpec?.openHead, cv: v.check ? makeCv(v.checkSpec, area(v.checkSpec?.diameter ?? v.diameter)) : undefined, kq: v.k0 / (2 * G * A * A) };
    if ((v.pbv !== undefined || v.gpv?.length) && Math.abs(q) > 1e-9 && a0 > 0) {
      // pressure-breaker / general-purpose valve: its steady head loss becomes a fixed restriction for the surge run
      const dh = Math.abs((steady.heads.get(v.from) ?? 0) - (steady.heads.get(v.to) ?? 0));
      e.kq = Math.max((a0 * a0 * dh) / (q * q), 1e-9);
    }
    if (v.check && (e.closed || q <= 1e-6 * A)) { if (e.cv) e.cv.state = 'closed'; e.closed = true; } // a trace of flow is what the solution leaves, not water that holds the disc open
    elements.push(e);
  });
  rigidPipes.forEach((p) => {
    const k = net.pipes.indexOf(p);
    const q = steady.flows.get(p.id) ?? 0;
    elements.push({ kind: 'rigid', idx: k, i: nIdx.get(p.from)!, j: nIdx.get(p.to)!, Q: q, Qold: q, closed: false, check: false, inert: p.length / (G * area(p.diameter)), pipe: k });
  });
  const rigidR = (e: Extract<Element, { kind: 'rigid' }>, Q: number) => pipeR(net.pipes[e.pipe], Q, st.friction);
  const inCluster = new Int32Array(NN).fill(-1);
  const clusters: { nodes: number[]; els: number[] }[] = [];
  {
    const parent = nodes.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    elements.forEach((e) => (parent[find(e.i)] = find(e.j)));
    const map = new Map<number, number>();
    elements.forEach((e, k) => {
      const r = find(e.i);
      if (!map.has(r)) {
        map.set(r, clusters.length);
        clusters.push({ nodes: [], els: [] });
      }
      clusters[map.get(r)!].els.push(k);
    });
    nodes.forEach((_, i) => {
      const r = find(i);
      if (map.has(r)) {
        clusters[map.get(r)!].nodes.push(i);
        inCluster[i] = map.get(r)!;
      }
    });
  }

  // ── storage ────────────────────────────────────────────────────────────
  const frames = opt.envelopeOnly ? 0 : Math.min(opt.frames ?? 500, steps + 1);
  const every = frames ? Math.max(1, Math.floor(steps / (frames - 1))) : Infinity;
  const nFrames = frames ? Math.floor(steps / every) + 1 : 0;
  const times = new Float64Array(nFrames);
  const nodeHead: Record<string, Float32Array> = {};
  nodes.forEach((n) => (nodeHead[n.id] = new Float32Array(nFrames)));
  const frameSamples: Record<string, Float64Array> = {};
  const frameHeads: Record<string, Float32Array> = {};
  const frameFlows: Record<string, Float32Array> = {};
  pipes.forEach((p) => {
    frameFlows[p.env.id] = new Float32Array(nFrames);
    const id = p.env.id;
    frameSamples[id] = Float64Array.from(p.samples, (i) => i * p.dx);
    frameHeads[id] = new Float32Array(nFrames * p.samples.length);
  });
  const rigidEnv = rigidPipes.map((p) => {
    const i = nIdx.get(p.from)!, j = nIdx.get(p.to)!;
    const s2 = Float64Array.from([0, p.length]);
    const z2 = Float64Array.from([nodes[i].elev, nodes[j].elev]);
    const h2 = Float64Array.from([Hn[i], Hn[j]]);
    frameSamples[p.id] = s2;
    frameHeads[p.id] = new Float32Array(nFrames * 2);
    frameFlows[p.id] = new Float32Array(nFrames);
    return { i, j, env: { id: p.id, s: s2, z: z2, hSteady: h2.slice(), hMax: h2.slice(), hMin: h2.slice(), cavMax: new Float64Array(2), tMax: new Float64Array(2), tMin: new Float64Array(2) } as PipeEnvelope };
  });
  const vesselOut: TransientResult['vessels'] = {};
  vessels.forEach((v) => v && (vesselOut[nodes[v.node].id] = { gas: new Float32Array(nFrames), flow: new Float32Array(nFrames), level: new Float32Array(nFrames), minGas: v.Vg, maxGas: v.Vg, volume: v.cfg.volume, initialGas: v.Vg0, emptied: false, minWater: v.cfg.volume - v.VgMax, bottom: v.bottom, top: v.bottom + v.geo.height }));
  const tankOut: TransientResult['tanks'] = {};
  tanks.forEach((t) => t && (tankOut[nodes[t.node].id] = { level: new Float32Array(nFrames), flow: new Float32Array(nFrames), minLevel: t.z, maxLevel: t.z, bottom: t.cfg.bottomElev, top: t.cfg.topElev, spilled: 0, emptied: false, oneWay: t.oneWay, ...(t.diff ? { chamber: { level: new Float32Array(nFrames), minLevel: t.z, maxLevel: t.z } } : {}) }));
  const savOut: TransientResult['savs'] = {};
  savs.forEach((v) => v && (savOut[nodes[v.node].id] = { opening: new Float32Array(nFrames), flow: new Float32Array(nFrames), opened: 0, maxFlow: 0 }));
  const reliefOut: TransientResult['reliefs'] = {};
  reliefs.forEach((r) => r && (reliefOut[nodes[r.node].id] = { opening: new Float32Array(nFrames), flow: new Float32Array(nFrames), maxFlow: 0, volume: 0 }));
  const pumpOut: TransientResult['pumps'] = {};
  elements.forEach((e) => e.kind === 'pump' && e.ids.forEach((id) => (pumpOut[id] = { speed: new Float32Array(nFrames), flow: new Float32Array(nFrames), reverseFlow: false })));
  const airOut: TransientResult['airValves'] = {};
  airv.forEach((a, i) => (a || outlets[i]) && (airOut[nodes[i].id] = { air: new Float32Array(nFrames), mass: new Float32Array(nFrames), maxAir: 0 }));
  const valveOut: TransientResult['valves'] = {};
  elements.forEach((e) => e.kind === 'valve' && (valveOut[net.valves[e.idx].id] = { opening: new Float32Array(nFrames), flow: new Float32Array(nFrames) }));
  // check valves: keyed by the pump, valve or pipe they belong to
  const cvOut: TransientResult['checkValves'] = {};
  const cvKey = (e: Element) => (e.kind === 'pump' ? e.ids : e.kind === 'valve' ? [net.valves[e.idx].owner ?? net.valves[e.idx].id] : []);
  elements.forEach((e) => {
    if (e.kind === 'rigid') return;
    const has = e.kind === 'pump' ? net.pumps[e.idx].checkValve : !!net.valves[e.idx].check;
    if (!has) return;
    const spec = e.kind === 'pump' ? net.pumps[e.idx].checkSpec : net.valves[e.idx].checkSpec;
    const where = e.kind === 'pump' ? 'pump' : net.valves[e.idx].owner ? 'pipe' : 'valve';
    for (const id of cvKey(e)) cvOut[id] = { where, mode: spec?.mode ?? 'ideal', flow: new Float32Array(nFrames), opening: new Float32Array(nFrames), closures: 0, maxReverseVelocity: 0, reverseVelocityAtClosure: 0 };
  });
  const outletOut: TransientResult['outlets'] = {};
  outlets.forEach((o) => o && (outletOut[nodes[o.node].id] = { flow: new Float32Array(nFrames), opening: new Float32Array(nFrames), openedAt: -1, maxFlow: 0, volume: 0 }));
  const nodeMax = Float64Array.from(Hn), nodeMin = Float64Array.from(Hn); // from the steady state on

  const isValveTarget = (e: Extract<Element, { kind: 'valve' }>) => valveEv.has(net.valves[e.idx].id);
  /** Stroke that gives a relative area (control valves start from their steady opening). */
  const strokeOf = (v: Network['valves'][number], a: number) => {
    let lo = 0, hi = 1;
    for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (valveArea(v, m) < a) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const tookOver = new Map<string, number>(); // stroke at which a pressure-started operation found the valve
  let stoppedPass = 0, firstShut = -1; const stay = opt.stay ?? net.settings.stoppedPump === 'shut';
  const acted: NonNullable<TransientResult['acted']> = [], sources = allEvents(net);
  const guided = evs.map((e, k) => ({ e, src: sources[k], node: e.when ? nIdx.get(e.when.node) ?? -1 : -1, paused: false, said: false })).filter((x) => x.e.when || x.e.hold !== undefined);
  /** An operation takes over an element from the one before it. */
  const takeOver = (id: string, e: TransientEvent) => {
    if (isValveEv(e)) { const el = elements.find((q) => q.kind === 'valve' && net.valves[q.idx].id === id) as Extract<Element, { kind: 'valve' }> | undefined; if (el) tookOver.set(id, strokeOf(net.valves[el.idx], el.open)); valveEv.set(id, e); return; }
    pumpEv.set(id, e); const el = elements.find((q) => q.kind === 'pump' && q.ids.includes(id)) as Extract<Element, { kind: 'pump' }> | undefined; if (el && e.pumpMode === 'start' && !el.motor) { el.tripped = false; el.on = false; }
  };
  const guide = (t: number) => {
    for (let k = queued.length - 1; k >= 0; k--) if (t > queued[k].e.start) { const [q] = queued.splice(k, 1); takeOver(q.id, q.e); }
    for (const x of guided) {
      const { e, src } = x, w = e.when;
      if (w && e.start === Infinity && t >= src.start && x.node >= 0) {
        const p = Hprev[x.node] - nodes[x.node].elev;
        if ((w.above !== undefined && p >= w.above) || (w.below !== undefined && p <= w.below)) {
          e.start = t - dt + (w.delay ?? 0); acted.push({ kind: 'started', targets: e.targets, time: e.start, node: w.node, pressure: p });
          for (const id of e.targets) takeOver(id, e);
        }
      }
      if (e.hold !== undefined && t > e.start) {
        const el = elements.find((q) => q.kind === 'valve' && valveEv.get(net.valves[q.idx].id) === e) as Extract<Element, { kind: 'valve' }> | undefined; if (!el) continue;
        const v = net.valves[el.idx], i = nIdx.get(v.from)!, j = nIdx.get(v.to)!, up = Hprev[i] >= Hprev[j] ? i : j, p = Hprev[up] - nodes[up].elev, stroke = strokeOf(v, el.open);
        x.paused = p >= e.hold && stroke > 1e-6;
        if (x.paused) { e.start += dt; if (!x.said) { x.said = true; acted.push({ kind: 'paused', targets: [v.id], time: t, node: nodes[up].id, pressure: p, stroke }); } }
      }
    }
  };
  const valveOpening = (e: Extract<Element, { kind: 'valve' }>, t: number) => {
    const v = net.valves[e.idx];
    const ev = valveEv.get(v.id);
    if (!ev || t <= ev.start) return e.base;
    const s0 = tookOver.get(v.id) ?? (v.control ? strokeOf(v, e.base) : v.opening);
    const evCurve = evCurves.get(ev);
    const stroke = strokeOfEv(ev);
    if (evCurve) return valveArea(v, t - ev.start < evCurve[0][0] ? s0 : interpTable(evCurve, t - ev.start));
    const tf = ev.finalOpening ?? (ev.kind === 'valveClose' ? 0 : 1);
    const s = stroke > 0 ? Math.min((t - ev.start) / stroke, 1) : 1;
    return valveArea(v, tf + (s0 - tf) * (1 - s) ** (ev.exponent ?? 1));
  };
  // turbine speed governors: after a load rejection the gate stroke follows a PI controller on the speed
  const govern = new Map<number, { start: number; w: number; w0: number; I: number; stroke: number; kp: number; ti: number; rate: number; inertia: number; eff: number; ratedP: number; load?: [number, number][] }>();
  elements.forEach((e) => {
    if (e.kind !== 'valve') return;
    const v = net.valves[e.idx], tb = v.turbine;
    if (!tb?.governor || tb.characteristic) return;
    const ev = valveEv.get(v.id);
    if (!ev || (ev.turbineOp ?? (ev.kind === 'valveClose' ? 'rejection' : 'acceptance')) !== 'rejection') return;
    const w0 = (2 * Math.PI * tb.speed) / 60;
    govern.set(e.idx, { start: ev.start, w: w0, w0, I: 0, stroke: strokeOf(v, e.base), kp: tb.governor.kp ?? 3, ti: Math.max(tb.governor.ti ?? 5, 1e-3), rate: 1 / Math.max(tb.governor.closeTime, 1e-3), inertia: tb.inertia, eff: tb.efficiency, ratedP: RHO * G * tb.ratedFlow * tb.ratedHead * tb.efficiency, ...(tb.loadTorque?.length ? { load: tb.loadTorque } : {}) });
  });
  const governorStep = (e: Extract<Element, { kind: 'valve' }>, g: NonNullable<ReturnType<typeof govern.get>>, _t: number) => {
    // runner speed from the power balance (generator disconnected: only windage and friction load remain)
    const ratio = g.w / g.w0;
    const eta = Math.max(0, 1 - ((ratio - 1) / 0.8) ** 2);
    const dH = Math.max(Hprev[e.i] - Hprev[e.j], 0);
    const P = RHO * G * Math.max(e.Q, 0) * dH * g.eff * eta;
    const Pw = 0.01 * g.ratedP * ratio ** 3 + (g.load ? Math.max(0, interpTable(g.load, _t - g.start)) * g.w : 0);
    g.w = Math.max(0, g.w + (dt * (P - Pw)) / Math.max(g.inertia * g.w, 1e-6));
    // PI on the speed error closes the gates as the unit speeds up (rate limited)
    const err = g.w / g.w0 - 1;
    g.I += (err * dt) / g.ti;
    const target = Math.min(1, Math.max(0, strokeOf(net.valves[e.idx], e.base) - g.kp * (err + g.I)));
    g.stroke += Math.max(-g.rate * dt, Math.min(g.rate * dt, target - g.stroke));
    return valveArea(net.valves[e.idx], g.stroke);
  };
  // turbines with a runner characteristic: speed tracked in the loop, flow and efficiency from the unit speed
  const turbs = new Map<number, { start: number; rejected: boolean; w: number; w0: number; Hr: number; I: number; stroke: number; inertia: number; eff: number; ratedP: number; f0: number; gov?: { kp: number; ti: number; rate: number } }>();
  elements.forEach((e) => {
    if (e.kind !== 'valve') return;
    const v = net.valves[e.idx], tb = v.turbine;
    if (!tb?.characteristic) return;
    const ev = valveEv.get(v.id);
    const rejected = !!ev && (ev.turbineOp ?? (ev.kind === 'valveClose' ? 'rejection' : 'acceptance')) === 'rejection';
    const w0 = (2 * Math.PI * tb.speed) / 60;
    const dH0 = Math.max(Hprev[e.i] - Hprev[e.j], 1e-3);
    const f0 = turbineFactors(tb.characteristic, 1 / Math.sqrt(dH0 / tb.ratedHead)).flow;
    turbs.set(e.idx, { start: ev?.start ?? Infinity, rejected, w: w0, w0, Hr: tb.ratedHead, I: 0, stroke: strokeOf(v, e.base), inertia: tb.inertia, eff: tb.efficiency, ratedP: RHO * G * tb.ratedFlow * tb.ratedHead * tb.efficiency, f0,
      ...(tb.governor && rejected ? { gov: { kp: tb.governor.kp ?? 3, ti: Math.max(tb.governor.ti ?? 5, 1e-3), rate: 1 / Math.max(tb.governor.closeTime, 1e-3) } } : {}) });
  });
  const turbineStep = (e: Extract<Element, { kind: 'valve' }>, u: NonNullable<ReturnType<typeof turbs.get>>, t: number) => {
    const tb = net.valves[e.idx].turbine!;
    const dH = Math.max(Hprev[e.i] - Hprev[e.j], 1e-3);
    const ratio = u.w / u.w0;
    const fac = turbineFactors(tb.characteristic!, ratio / Math.sqrt(dH / u.Hr));
    if (u.rejected && t >= u.start) {
      // generator off the grid: the runner accelerates on the hydraulic power less windage and friction
      const P = RHO * G * Math.max(e.Q, 0) * dH * u.eff * fac.eff;
      const Pw = 0.01 * u.ratedP * ratio ** 3 + (tb.loadTorque?.length ? Math.max(0, interpTable(tb.loadTorque, t - u.start)) * u.w : 0);
      u.w = Math.max(0, u.w + (dt * (P - Pw)) / Math.max(u.inertia * u.w, 1e-6));
    }
    let gate: number;
    if (u.gov && t >= u.start) {
      const err = u.w / u.w0 - 1;
      u.I += (err * dt) / u.gov.ti;
      const target = Math.min(1, Math.max(0, strokeOf(net.valves[e.idx], e.base) - u.gov.kp * (err + u.I)));
      u.stroke += Math.max(-u.gov.rate * dt, Math.min(u.gov.rate * dt, target - u.stroke));
      gate = valveArea(net.valves[e.idx], u.stroke);
    } else gate = isValveTarget(e) ? valveOpening(e, t) : e.base;
    // the flow of the runner depends on its head through the unit speed, and its head on its flow through the two pipes. Taken
    // from the head of the step before, a runner that chokes as it speeds up runs away from its own answer near runaway: the
    // head and the flow are found together, with the waves that are on their way to it
    const z = (k: number) => (nodes[k].kind === 'reservoir' || !(Sb[k] > 0) ? 0 : 1 / Sb[k]), Z = z(e.i) + z(e.j), head = dH + Z * e.Q, at = (h: number) => Math.max(0, (gate * turbineFactors(tb.characteristic!, u.w / u.w0 / Math.sqrt(h / u.Hr)).flow) / u.f0);
    if (!(Z > 0) || !(gate > 0) || e.Q < 0 || !(head > 1e-3)) return Math.max(0, (gate * fac.flow) / u.f0);
    let lo = 0, hi = head; for (let k = 0; k < 50 && hi - lo > 1e-9 * head; k++) { const h = (lo + hi) / 2; if (h + Z * at(Math.max(h, 1e-3)) * Math.sqrt(h / e.kq) > head) hi = h; else lo = h; }
    return at(Math.max((lo + hi) / 2, 1e-3));
  };
  /** Active control valve: the opening moves toward the one that meets the set point, with its response time
   *  and stroke-speed limit. The target is the opening that would meet the set point at the present flow (feed-
   *  forward) corrected by the error of the controlled quantity itself (proportional and integral feedback), so the
   *  valve keeps its set point as the flow falls to zero: a PRV closes fully when the zone it feeds stops drawing
   *  and its pressure rises above the set point, instead of letting the zone creep up to the upstream head; a PSV
   *  likewise, upstream. Neither passes reverse flow. */
  const ctrlI = new Map<number, number>();
  const controlStep = (e: Extract<Element, { kind: 'valve' }>) => {
    const c = net.valves[e.idx].control!;
    const zi = nodes[e.i].elev, zj = nodes[e.j].elev;
    const tau = Math.max(c.responseTime ?? 3, 1e-6);
    let ff: number, rel: number;
    if (c.type === 'PRV') { ff = controlArea(e.kq, e.Q, Hprev[e.i] - (c.set + zj)); rel = ((c.set + zj) - Hprev[e.j]) / Math.max(Math.abs(c.set), 5); }
    else if (c.type === 'PSV') { ff = controlArea(e.kq, e.Q, c.set + zi - Hprev[e.j]); rel = (Hprev[e.i] - (c.set + zi)) / Math.max(Math.abs(c.set), 5); }
    else { ff = controlArea(e.kq, c.set, Hprev[e.i] - Hprev[e.j]); rel = (c.set - e.Q) / Math.max(Math.abs(c.set), 1e-3); }
    const I = Math.max(-1, Math.min(1, (ctrlI.get(e.idx) ?? 0) + (rel * dt) / tau));
    ctrlI.set(e.idx, I);
    let target = Math.max(0, Math.min(1, ff + 2 * rel + I));
    // pressure valves do not pass reverse flow, and close when the controlled side is above the set point with
    // (almost) no flow through them
    if (c.type !== 'FCV' && (e.Q < 0 || (rel < 0 && e.Q <= 1e-6))) target = 0;
    const part = 1 - Math.exp(-dt / tau);
    let d = (target - e.open) * part;
    // a nearly shut valve moves the pressure of a long pipe by many metres for a hair of travel: the step it takes allows for the
    // pressure that this same step will change, otherwise the valve and the line hunt from one time step to the next
    if (e.open > 0 && e.Q > 0 && target > 0) {
      const bi = Sb[e.i] > 0 ? 1 / Sb[e.i] : 0, bj = Sb[e.j] > 0 ? 1 / Sb[e.j] : 0, dQ = e.Q / e.open / (1 + (e.Q * (bi + bj)) / (2 * Math.max(Hprev[e.i] - Hprev[e.j], 0.01)));
      const felt = c.type === 'PRV' ? (dQ * bj) / Math.max(Math.abs(c.set), 5) : c.type === 'PSV' ? (dQ * bi) / Math.max(Math.abs(c.set), 5) : dQ / Math.max(Math.abs(c.set), 1e-3);
      d /= 1 + 2 * part * felt;
    }
    const lim = dt / Math.max(c.strokeTime ?? 20, 1e-6);
    d = Math.max(-lim, Math.min(lim, d));
    return Math.max(0, Math.min(1, e.open + d));
  };

  // run-length check: the last time the extremes grew (pressure anywhere, vessels, tanks)
  let gMaxP = -Infinity, gMinP = Infinity, tLastExtreme = 0, tLastDevice = 0;
  // a vessel or tank has finished its swing when it has turned twice (out to its first extreme, back through its
  // return extreme — the return swing often sets the highest pressure at the pumps), or when it has stopped moving
  // by the end of the run (an overdamped one drifts to its new level without turning back)
  const swing = new Map<string, { v0: number; amp: number; dir: number; ext: number; turns: number; v: number; v90?: number; scale: number }>();
  const swingStep = (key: string, v0: number, v: number, scale: number, t: number) => {
    let sw = swing.get(key);
    if (!sw) { sw = { v0, amp: 0, dir: 0, ext: v0, turns: 0, v, scale }; swing.set(key, sw); }
    sw.v = v;
    sw.amp = Math.max(sw.amp, Math.abs(v - sw.v0));
    const h = Math.max(1e-3 * scale, 0.1 * sw.amp);
    if (sw.dir === 0) { if (Math.abs(v - sw.v0) > h) { sw.dir = Math.sign(v - sw.v0); sw.ext = v; } }
    else if ((v - sw.ext) * sw.dir > 0) sw.ext = v;
    else if (Math.abs(v - sw.ext) > h) { sw.turns++; sw.dir = -sw.dir; sw.ext = v; }
    if (sw.v90 === undefined && t >= 0.9 * endT) sw.v90 = v;
  };
  const swingOpen = () => [...swing.values()].filter((w) => w.amp > 1e-3 * w.scale && w.turns < 2 && Math.abs(w.v - (w.v90 ?? w.v0)) > 0.01 * w.amp).length;
  // ── node residual pieces ───────────────────────────────────────────────
  const Sc = new Float64Array(NN);
  const Sb = new Float64Array(NN);
  // with column separation off, the vapour limit is moved far below any real head
  const HBc = opt.noCavitation ? HB + 1e5 : HB;
  const vapourH = (i: number) => nodes[i].elev - HBc + HV;
  /** Net inflow to node i from everything except elements, at head H (and the device states it implies). */
  const nodeFlow = (i: number, H: number, qext = 0): number => {
    const n = nodes[i];
    let q = Sc[i] - Sb[i] * H + qext;
    const p = H - n.elev;
    q -= demConst[i] + (demK[i] > 0 ? demK[i] * Math.sqrt(Math.max(p, 0)) : 0);
    if (emC[i] > 0) q -= emC[i] * Math.max(p, 0) ** emG;
    const rf = reliefs[i];
    if (rf) q -= reliefFlow(rf.cfg, p, rf.cfg.cycle ? rf.lift : reliefLift(rf.cfg, p, rf.lift, dt));
    const sv = savs[i];
    if (sv && sv.open > 0) q -= sv.cd * sv.A * shareOf(sv.cfg.lawCurve, sv.open) * Math.sqrt(2 * G * Math.max(p, 0));
    const vs = vessels[i];
    if (vs) q -= vesselFlow(vs, H);
    const tk = tanks[i];
    if (tk) q -= tankFlow(tk, H);
    const ou = outlets[i];
    if (ou && ou.open > 0) q -= outletFlow(ou.cfg, ou.open, p) * afterAir(airv[i], H);
    const av = airv[i];
    if (av) { q += airCavityRate(av, H, n); if (av.leak > 0) q -= av.leak * av.model.cdAout * Math.sqrt(2 * G * Math.max(p, 0)); } // water that follows the air through an outlet that closes slowly
    else q += (gasVolume(nodeC3[i], H, n.elev) - nodeV[i]) / dt;
    return q;
  };
  function gasVolume(C3: number, H: number, z: number) {
    const y = H - z + HBc - HV;
    return y > 1e-14 ? C3 / y : C3 / 1e-14;
  }
  function vesselHead(vs: NonNullable<(typeof vessels)[number]>, Vg: number) {
    const zl = vs.bottom + waterDepthOf(vs.geo, vs.cfg.volume - Vg);
    return zl + vs.C / Vg ** vs.cfg.n - HB;
  }
  function vesselFlow(vs: NonNullable<(typeof vessels)[number]>, H: number) {
    // flow into the vessel that balances the node head with the vessel water head, the connection loss and the
    // inertia of the water in the connection pipe (trapezoidal gas-volume update over the step)
    const gasAfter = (Qs: number) => Math.min(Math.max(vs.Vg - (dt * (Qs + vs.Qs)) / 2, 1e-6), vs.VgMax);
    const q0 = 0.005 * vs.Ac; // below 5 mm/s the loss is taken linear: a square law has no slope at rest, and the solver would crawl
    const f = (Qs: number) => H - vesselHead(vs, gasAfter(Qs)) - (Qs >= 0 ? vs.rin : vs.rout) * Qs * Math.max(Math.abs(Qs), q0) - (vs.inert * (Qs - vs.Qs)) / dt;
    let lo = -50, hi = 50;
    // outflow cannot take more water than is left above the dip tube / bottom
    const qMinEmpty = (-2 * (vs.VgMax - vs.Vg)) / dt - vs.Qs;
    if (lo < qMinEmpty) lo = qMinEmpty;
    if (lo >= hi) return lo;
    return solveDecreasing(f, lo, hi, vs.Qs);
  }
  function portFlow(tk: NonNullable<(typeof tanks)[number]>, H: number) {
    // differential tank: flow through the ports into the chamber (orifice loss, chamber level over the step)
    const d = tk.diff!;
    const f = (Q: number) => H - Math.min(d.zc + (dt * (Q + d.Qp)) / (2 * d.Ac), tk.cfg.topElev) - d.rp * Q * Math.abs(Q);
    let lo = -50;
    const qMinEmpty = (-2 * (d.zc - tk.cfg.bottomElev) * d.Ac) / dt - d.Qp;
    if (lo < qMinEmpty) lo = Math.min(qMinEmpty, 0);
    return solveDecreasing(f, lo, 50, d.Qp);
  }
  function tankFlow(tk: NonNullable<(typeof tanks)[number]>, H: number): number {
    if (tk.diff) return riserFlow(tk, H) + portFlow(tk, H);
    return riserFlow(tk, H);
  }
  function riserFlow(tk: NonNullable<(typeof tanks)[number]>, H: number) {
    // flow into an open tank; its surface is at atmospheric pressure, so the head there is the water level
    const top = tk.diff ? tk.diff.top : tk.cfg.topElev;
    const levelAfter = (Q: number) => tk.z + (dt * (Q + tk.Qt)) / (2 * tk.As);
    const f = (Q: number) => H - Math.min(levelAfter(Q), top) - (Q >= 0 ? tk.rin : tk.rout) * Q * Math.abs(Q);
    let lo = -50, hi = tk.oneWay ? 0 : 50;
    const qMinEmpty = (-2 * (tk.z - tk.cfg.bottomElev) * tk.As) / dt - tk.Qt;
    if (lo < qMinEmpty) lo = Math.min(qMinEmpty, 0);
    if (lo >= hi) return hi;
    return solveDecreasing(f, lo, hi, tk.Qt);
  }
  function airState(av: NonNullable<(typeof airv)[number]>, H: number, n: NetNode) {
    if (av.gate && av.m <= 0 && !av.isOpen) return { m: 0, V: 0 };
    void n;
    const p = Math.max(RHO * G * (H - av.z + HB), 500);
    const rate = airValveMassRate(av.model, p, av.m), m = Math.max(av.m + dt * (rate < 0 ? av.gap * rate : rate), 0);
    const V = m > 0 ? (m * RAIR * TAIR) / Math.max(p - (av.pv ?? 0), 1e-9) : 0;
    return { m, V };
  }
  /** Air in front of an outlet leaves first: the part of the step that is left for water once it is out. */
  function afterAir(av: (typeof airv)[number], H: number) {
    if (!av || av.m <= 0) return 1; const out = -dt * airValveMassRate(av.model, Math.max(RHO * G * (H - av.z + HB), 500), av.m);
    return out > av.m ? 1 - av.m / out : 0;
  }
  function airCavityRate(av: NonNullable<(typeof airv)[number]>, H: number, n: NetNode) {
    return (airState(av, H, n).V - av.V) / dt;
  }

  /** Scalar node solve: nodeFlow(H) is monotone decreasing; safeguarded Newton. */
  const solveNode = (i: number, qext = 0): number => {
    const n = nodes[i];
    let lo = vapourH(i) + 1e-13;
    let hi = Math.max(Hprev[i], lo) + 50;
    while (nodeFlow(i, hi, qext) > 0 && hi < 1e6) hi += Math.max(100, hi - lo);
    let H = Math.min(Math.max(Hprev[i], lo + 1e-9), hi);
    for (let k = 0; k < 80; k++) {
      const f = nodeFlow(i, H, qext);
      if (Math.abs(f) < 1e-11) break;
      if (f > 0) lo = H; else hi = H;
      const h = 1e-5;
      const d = (nodeFlow(i, H + h, qext) - f) / h;
      let Hn2 = d < 0 ? H - f / d : (lo + hi) / 2;
      if (!(Hn2 > lo && Hn2 < hi)) Hn2 = (lo + hi) / 2;
      if (Math.abs(Hn2 - H) < (airv[i] ? 1e-13 : 1e-9)) { H = Hn2; break; } // the air through an opening starts like a root: a hair of head is a good deal of air
      H = Hn2;
      void n;
    }
    return H;
  };

  /** Closed-form DGCM solve for a plain node (no devices, constant demand). */
  const plainNode = (i: number) => !nodes[i].relief && !vessels[i] && !airv[i] && !tanks[i] && !savs[i] && !outlets[i] && demK[i] === 0 && emC[i] === 0;
  const dgcm = (sb: number, sc: number, qext: number, z: number, C3: number, Vold: number) => {
    const E = Vold + dt * (sb * (z - HBc + HV) - sc - qext);
    const disc = Math.sqrt(E * E + 4 * dt * sb * C3);
    const y = E > 0 ? (2 * C3) / (E + disc) : (-E + disc) / (2 * dt * sb);
    return { H: y + z - HBc + HV, V: C3 / Math.max(y, 1e-12) };
  };

  // element helpers
  /** Extra loss of a check valve that is part-way through closing: kOpen·(1/s² − 1), zero when fully open. */
  const cvLoss = (e: Element) => {
    if (e.kind === 'rigid' || !e.cv || (e.cv.state !== 'closing' && !(e.cv.state === 'open' && e.cv.s < 1))) return 0;
    const s2 = Math.max(e.cv.s, 1e-3) ** 2;
    return (e.cv.kcv * (1 / s2 - 1)) / (e.kind === 'pump' ? e.m * e.m : 1);
  };
  const elFlowAt = (e: Element, Hi: number, Hj: number, Q: number, alpha: number): number => {
    if (e.closed) return Q; // residual Q = 0
    if (e.kind === 'valve') return (e.kq + e.open * e.open * cvLoss(e)) * Q * Math.abs(Q) - e.open * e.open * (Hi - Hj);
    if (e.kind === 'rigid') return (e.inert * (Q - e.Qold)) / dt + rigidR(e, Q) * Q * Math.abs(Q) - (Hi - Hj);
    return Hj - Hi - pHead(e, Q, alpha) + cvLoss(e) * Q * Math.abs(Q);
  };


  /** Speed of a pump at the end of the step when it passes the flow Q. */
  const alphaAt = (e: Element, Q: number) => {
      if (e.kind !== 'pump') return 0;
      if (!e.tripped) return e.on ? e.alphaSet : 0;
      const k = dt / (2 * e.I * e.w);
      const A = k * e.ta, B = 1 + k * e.tb * Q, C = k * e.tc * Q * Math.abs(Q) - e.alpha + k * e.T;
      let al = Math.abs(A) < 1e-14 ? -C / B : (-B + Math.sqrt(Math.max(B * B - 4 * A * C, 0))) / (2 * A);
      if (!Number.isFinite(al) || al < 0) al = 0;
      if (e.fq || e.motor?.on || e.law || Q / e.m > e.tq.QR * al) { // (the closed form holds up to the rated flow for the speed)
        // speed from the implicit torque balance α − α₀ + k (T(α) + T₀) = 0, by Newton with bisection safeguard
        const f = (a: number) => a - e.alpha + k * (dTorque(e, a, Q) + e.T);
        let lo = minAlpha(e), hi = Math.max(1.5, e.alpha + 0.5), a = e.alpha;
        for (let it = 0; it < 60; it++) {
          const fa = f(a);
          if (Math.abs(fa) < 1e-12) break;
          if (fa > 0) hi = a; else lo = a;
          const d = (f(a + 1e-7) - fa) / 1e-7;
          let an = d > 0 ? a - fa / d : 0.5 * (lo + hi);
          if (!(an > lo && an < hi)) an = 0.5 * (lo + hi);
          a = an;
        }
        return a;
      }
      return al;
  };

  /** Robust solve for a cluster with one element between two nodes: bracketed search on the element flow. */
  const solveSingle = (e: Element) => {
    const headAt = (i: number, qext: number) => (isRes[i] ? Hn[i] : solveNode(i, qext));
    const alphaOf = (Q: number) => alphaAt(e, Q);
    const forcedShut = (e.kind === 'valve' ? e.open <= 0 : e.kind === 'pump' ? !e.on || (stay && !!e.rest) : false) || (e.kind !== 'rigid' && e.cv?.state === 'closed');
    const finish = (Q: number, shut: boolean) => {
      if (!isRes[e.i]) Hn[e.i] = headAt(e.i, -Q);
      if (!isRes[e.j]) Hn[e.j] = headAt(e.j, Q);
      e.Q = Q;
      e.closed = shut;
      if (e.kind === 'pump') e.alpha = alphaOf(Q);
    };
    if (forcedShut) return finish(0, true);
    const res = (Q: number) => {
      const Hi = headAt(e.i, -Q);
      const Hj = headAt(e.j, Q);
      if (e.kind === 'valve') return (e.kq + e.open * e.open * cvLoss(e)) * Q * Math.abs(Q) - e.open * e.open * (Hi - Hj);
      if (e.kind === 'rigid') return (e.inert * (Q - e.Qold)) / dt + rigidR(e, Q) * Q * Math.abs(Q) - (Hi - Hj);
      return Hj - Hi - pHead(e, Q, alphaOf(Q)) + cvLoss(e) * Q * Math.abs(Q);
    };
    const hasCheck = e.check;
    if (hasCheck && res(0) >= 0) return finish(0, true); // non-return valve shut: flow would reverse
    if (hasCheck && e.closed && e.need) { finish(0, true); if (Hn[e.i] + (e.kind === 'pump' ? pHead(e, 0, e.alpha) : 0) - Hn[e.j] <= e.need) return; } // it lifts only at its opening head
    // bracket the root (res is increasing in Q)
    let q0 = hasCheck ? Math.max(e.Q, 1e-9) : e.Q;
    let f0 = res(q0);
    let step = Math.max(Math.abs(q0) * 0.05, 1e-4);
    let lo = q0, hi = q0, flo = f0, fhi = f0;
    if (f0 > 0) {
      for (let k = 0; k < 80 && flo > 0; k++) {
        hi = lo; fhi = flo;
        lo = lo - step; step *= 2;
        if (hasCheck && lo < 0) lo = 0;
        flo = res(lo);
        if (hasCheck && lo === 0) break;
      }
      if (hasCheck && flo >= 0) return finish(0, true);
    } else {
      for (let k = 0; k < 80 && fhi < 0; k++) {
        lo = hi; flo = fhi;
        hi = hi + step; step *= 2;
        fhi = res(hi);
      }
    }
    // Illinois false position with bisection fallback
    let side = 0;
    let q = q0;
    for (let k = 0; k < 100; k++) {
      q = (lo * fhi - hi * flo) / (fhi - flo);
      if (!(q > Math.min(lo, hi) && q < Math.max(lo, hi))) q = 0.5 * (lo + hi);
      const f = res(q);
      if (Math.abs(f) < 1e-10 || Math.abs(hi - lo) < 1e-12 * Math.max(1, Math.abs(q))) break;
      if (f < 0) {
        lo = q; flo = f;
        if (side === -1) fhi /= 2;
        side = -1;
      } else {
        hi = q; fhi = f;
        if (side === 1) flo /= 2;
        side = 1;
      }
    }
    finish(q, false);
  };

  /** Water can go forward: a pump that was in service lets it through also when it has stopped (its suction above its discharge). */
  const canPass = (e: Element) => (e.kind === 'valve' ? e.open > 0 : e.kind === 'pump' ? e.on && !(stay && e.rest) : true);
  const solveCluster = (c: { nodes: number[]; els: number[] }) => {
    if (c.els.length === 1) return solveSingle(elements[c.els[0]]);
    // a shut element parts the cluster: each side is solved by itself, then the shut ones are asked whether they open
    if (c.els.some((k) => elements[k].closed)) {
      const open = c.els.filter((k) => !elements[k].closed), left = new Set(c.nodes);
      while (left.size) {
        const s0 = left.values().next().value as number, ns = [s0], es: number[] = []; left.delete(s0);
        for (let a = 0; a < ns.length; a++) {
          if (isRes[ns[a]] && a > 0) continue; // a fixed head parts it too
          for (const k of open) { const e = elements[k]; if (es.includes(k) || (e.i !== ns[a] && e.j !== ns[a])) continue; es.push(k); const o = e.i === ns[a] ? e.j : e.i; if (!ns.includes(o)) { ns.push(o); left.delete(o); } }
        }
        if (!es.length) { const i = s0; if (!isRes[i]) Hn[i] = Sb[i] === 0 && plainNode(i) ? Hprev[i] : plainNode(i) ? dgcm(Sb[i], Sc[i], -demConst[i], nodes[i].elev, nodeC3[i], nodeV[i]).H : solveNode(i); }
        else if (es.length === 1 && !ns.some(rigidNode)) solveSingle(elements[es[0]]);
        else if (es.length === 1 && elements[es[0]].kind === 'rigid') {
          // a short pipe that ends at the shut element: its flow stops within the step
          const e = elements[es[0]] as Extract<Element, { kind: 'rigid' }>, end = rigidNode(e.j) ? e.j : e.i, o = end === e.j ? e.i : e.j;
          if (rigidNode(o)) { solveJoint({ nodes: ns, els: es }); continue; }
          if (!isRes[o]) Hn[o] = plainNode(o) ? dgcm(Sb[o], Sc[o], -demConst[o], nodes[o].elev, nodeC3[o], nodeV[o]).H : solveNode(o);
          Hn[end] = Hn[o] + ((end === e.j ? 1 : -1) * e.inert * e.Qold) / dt;
          e.Q = 0;
        }
        else solveJoint({ nodes: ns, els: es });
      }
      let reopened = false;
      for (const k of c.els) {
        const e = elements[k];
        if (open.includes(k)) continue;
        e.Q = 0;
        const al = alphaAt(e, 0);
        const lift = e.kind === 'pump' ? pHead(e, 0, al) : 0;
        if (e.kind !== 'rigid' && e.check && e.cv?.state !== 'closed' && Hn[e.i] + lift > Hn[e.j] + (e.need ?? 1e-6) && canPass(e)) { e.closed = false; reopened = true; }
      }
      if (!reopened) { for (const k of c.els) { const e = elements[k]; if (e.closed && e.kind === 'pump') e.alpha = alphaAt(e, 0); } return; }
    }
    solveJoint(c);
  };

  /** A node between rigid elements only: it stores nothing, so its head follows from the flows, not the other way. */
  const rigidNode = (i: number) => !isRes[i] && Sb[i] === 0 && nodeC3[i] === 0 && plainNode(i);
  /** Elements one behind the other with nothing between them that could hold water (a pump and its late check valve): they share one flow,
   *  and that flow is found by halving, which cannot stall. False when the elements do not stand in such a row. */
  const solveRow = (c: { nodes: number[]; els: number[] }): boolean => {
    if (c.nodes.length !== c.els.length + 1 || c.els.some((k) => elements[k].check || elements[k].closed || (elements[k].kind === 'valve' && (elements[k] as Extract<Element, { kind: 'valve' }>).open <= 0) || (elements[k].kind === 'pump' && !(elements[k] as Extract<Element, { kind: 'pump' }>).on))) return false;
    const touch = (i: number) => c.els.filter((k) => elements[k].i === i || elements[k].j === i), ends = c.nodes.filter((i) => touch(i).length === 1);
    if (ends.length !== 2 || c.nodes.some((i) => !ends.includes(i) && !rigidNode(i)) || !c.nodes.some(rigidNode)) return false;
    if (rigidNode(ends[0])) ends.reverse(); const [a, b] = ends; if (rigidNode(a)) return false;
    const row: { e: Element; s: 1 | -1; to: number }[] = []; for (let at = a, was = -1; row.length < c.els.length;) { const k = touch(at).find((x) => x !== was)!, e = elements[k], s = e.i === at ? 1 : -1; at = s === 1 ? e.j : e.i; was = k; row.push({ e, s, to: at }); }
    const drop = (e: Element, Q: number) => (e.kind === 'valve' ? (e.kq / (e.open * e.open) + cvLoss(e)) * Q * Math.abs(Q) : e.kind === 'rigid' ? (e.inert * (Q - e.Qold)) / dt + rigidR(e, Q) * Q * Math.abs(Q) : cvLoss(e) * Q * Math.abs(Q) - pHead(e, Q, alphaAt(e, Q)));
    const headAt = (i: number, q: number) => (isRes[i] ? Hn[i] : solveNode(i, q)), lost = (q: number) => row.reduce((x, r) => x + r.s * drop(r.e, r.s * q), 0), F = (q: number) => headAt(a, -q) - headAt(b, q) - lost(q);
    let q = 0;
    if (!rigidNode(b)) { // a point without storage at the end lets nothing through
      let lo = row[0].s * row[0].e.Q, hi = lo, step = Math.max(1e-4, 0.05 * Math.abs(lo)); const f0 = F(lo);
      if (f0 > 0) for (let k = 0; k < 80; k++) { lo = hi; hi += step; step *= 2; if (F(hi) <= 0) break; } else for (let k = 0; k < 80; k++) { hi = lo; lo -= step; step *= 2; if (F(lo) >= 0) break; }
      if (!(F(lo) >= 0 && F(hi) <= 0)) return false;
      for (let k = 0; k < 90 && hi - lo > 1e-13 * Math.max(1, Math.abs(hi)); k++) { q = 0.5 * (lo + hi); if (F(q) > 0) lo = q; else hi = q; } q = 0.5 * (lo + hi);
    }
    if (!isRes[a]) Hn[a] = headAt(a, -q);
    let h = Hn[a]; for (const r of row) { h -= r.s * drop(r.e, r.s * q); r.e.Q = r.s * q; if (r.e.kind === 'pump') r.e.alpha = alphaAt(r.e, r.e.Q); if (rigidNode(r.to)) Hn[r.to] = Math.max(h, vapourH(r.to) + 1e-13); }
    if (!rigidNode(b) && !isRes[b]) Hn[b] = headAt(b, q);
    return true;
  };
  const solveJoint = (c: { nodes: number[]; els: number[] }) => {
    if (solveRow(c)) return;
    for (let attempt = 0; attempt < 6; attempt++) {
      const free = c.nodes.filter((i) => !isRes[i]);
      const els = c.els.map((k) => elements[k]);
      const speedVars = els.filter((e) => e.kind === 'pump' && e.tripped) as Extract<Element, { kind: 'pump' }>[];
      const nv = free.length + els.length + speedVars.length;
      const x = new Array(nv);
      free.forEach((i, k) => (x[k] = Hprev[i]));
      els.forEach((e, k) => (x[free.length + k] = e.Q));
      speedVars.forEach((e, k) => (x[free.length + els.length + k] = e.alpha));
      const headOf = (i: number, v: number[]) => (isRes[i] ? Hn[i] : v[free.indexOf(i)]);
      const speedRow = (k: number, v: number[]) => {
        const e = speedVars[k], a = v[free.length + els.length + k], T = dTorque(e, a, v[free.length + els.indexOf(e)]), rs = a - e.alpha + (dt * (T + e.T)) / (2 * e.I * e.w);
        return rs > 0 && a <= minAlpha(e) + 1e-12 ? 0 : rs; // a pump that has come to rest stays at rest: the balance no longer has to be met
      };
      const resid = (v: number[]) => {
        const r = new Array(nv).fill(0);
        free.forEach((i, k) => (r[k] = nodeFlow(i, Math.max(v[k], vapourH(i) + 1e-13))));
        els.forEach((e, k) => {
          const q = v[free.length + k];
          const fi = free.indexOf(e.i);
          const fj = free.indexOf(e.j);
          if (fi >= 0) r[fi] -= q;
          if (fj >= 0) r[fj] += q;
          const sv = e.kind === 'pump' && e.tripped ? speedVars.indexOf(e) : -1;
          const alpha = e.kind === 'pump' ? (sv >= 0 ? v[free.length + els.length + sv] : e.on ? e.alphaSet : 0) : 0;
          r[free.length + k] = elFlowAt(e, headOf(e.i, v), headOf(e.j, v), q, alpha);
        });
        speedVars.forEach((_, k) => { r[free.length + els.length + k] = speedRow(k, v); });
        return r;
      };
      for (let it = 0; it < 60; it++) {
        const r = resid(x);
        const norm = Math.max(...r.map(Math.abs));
        if (norm < 1e-9) break;
        // each unknown touches only its neighbours: a head its node balance and the elements that meet there, a flow its own
        // element and the two balances, a speed its pump
        const J = Array.from({ length: nv }, () => new Array(nv).fill(0)), nf = free.length, ne = els.length;
        const alphaOf = (e: Element, v: number[]) => { if (e.kind !== 'pump') return 0; const sv = e.tripped ? speedVars.indexOf(e) : -1; return sv >= 0 ? v[nf + ne + sv] : e.on ? e.alphaSet : 0; };
        const elRow = (m: number, v: number[]) => { const e = els[m]; return elFlowAt(e, headOf(e.i, v), headOf(e.j, v), v[nf + m], alphaOf(e, v)); };
        for (let k = 0; k < nf; k++) {
          const h = 2e-6, i = free[k], was = x[k]; // heads: finely, a tank nearly at rest answers sharply
          const q0 = nodeFlow(i, Math.max(was, vapourH(i) + 1e-13)); x[k] = was + h;
          J[k][k] = (nodeFlow(i, Math.max(x[k], vapourH(i) + 1e-13)) - q0) / h;
          for (let m = 0; m < ne; m++) if (els[m].i === i || els[m].j === i) J[nf + m][k] = (elRow(m, x) - r[nf + m]) / h;
          x[k] = was;
        }
        for (let m = 0; m < ne; m++) {
          const k = nf + m, e = els[m], was = x[k], h = 1e-6 * Math.max(1, Math.abs(was)), fi = free.indexOf(e.i), fj = free.indexOf(e.j), sv = e.kind === 'pump' && e.tripped ? speedVars.indexOf(e) : -1;
          if (fi >= 0) J[fi][k] -= 1; if (fj >= 0) J[fj][k] += 1;
          x[k] = was + h; J[k][k] = (elRow(m, x) - r[k]) / h;
          if (sv >= 0) J[nf + ne + sv][k] = (speedRow(sv, x) - r[nf + ne + sv]) / h;
          x[k] = was;
        }
        for (let m = 0; m < speedVars.length; m++) {
          const k = nf + ne + m, was = x[k], h = 1e-6 * Math.max(1, Math.abs(was)), at = nf + els.indexOf(speedVars[m]);
          x[k] = was + h; J[k][k] = (speedRow(m, x) - r[k]) / h; J[at][k] = (elRow(at - nf, x) - r[at]) / h; x[k] = was;
        }
        const dxv = solveDense(J, r.map((v) => -v));
        let lam = 1, better = false;
        for (let ls = 0; ls < 12; ls++) {
          const xn = x.map((v, k) => v + lam * dxv[k]);
          free.forEach((i, k) => (xn[k] = Math.max(xn[k], vapourH(i) + 1e-13)));
          speedVars.forEach((e, k) => (xn[free.length + els.length + k] = Math.max(xn[free.length + els.length + k], minAlpha(e))));
          const rn = resid(xn);
          better = Math.max(...rn.map(Math.abs)) < norm;
          if (better || ls === 11) {
            if (!better && norm < 1e-6) break;
            for (let k = 0; k < nv; k++) x[k] = xn[k];
            break;
          }
          lam /= 2;
        }
        if (!better && norm < 1e-6) break; // as close as the numbers allow
      }
      // Newton can stall on devices with a sharp opening law (relief, surge anticipation valve, air valves): then
      // solve again in element flows only, each node head coming from the robust scalar node solve
      const normNewton = Math.max(...resid(x).map(Math.abs));
      if (normNewton > 1e-6) {
        const ne = els.length + speedVars.length;
        const heads = (q: number[]) => free.map((i) => {
          let qext = 0;
          els.forEach((e, k) => { if (e.i === i) qext -= q[k]; if (e.j === i) qext += q[k]; });
          return solveNode(i, qext);
        });
        const headIn = (i: number, hv: number[]) => (isRes[i] ? Hn[i] : hv[free.indexOf(i)]);
        const residQ = (q: number[]) => {
          const hv = heads(q);
          const r = els.map((e, k) => {
            const sv = e.kind === 'pump' && e.tripped ? speedVars.indexOf(e) : -1;
            const alpha = e.kind === 'pump' ? (sv >= 0 ? q[els.length + sv] : e.on ? e.alphaSet : 0) : 0;
            return elFlowAt(e, headIn(e.i, hv), headIn(e.j, hv), q[k], alpha);
          });
          speedVars.forEach((e, k) => {
            const a2 = q[els.length + k], qq = q[els.indexOf(e)];
            r.push(a2 - e.alpha + (dt * (dTorque(e, a2, qq) + e.T)) / (2 * e.I * e.w));
          });
          return { r, hv };
        };
        const q = [...els.map((_, k) => x[free.length + k]), ...speedVars.map((_, k) => x[free.length + els.length + k])];
        let cur = residQ(q);
        for (let it = 0; it < 100; it++) {
          const norm = Math.max(...cur.r.map(Math.abs));
          if (norm < 1e-10) break;
          const J = Array.from({ length: ne }, () => new Array(ne).fill(0));
          for (let k = 0; k < ne; k++) {
            const h = 1e-7 * Math.max(1, Math.abs(q[k]));
            const qp = q.slice();
            qp[k] += h;
            const rp = residQ(qp).r;
            for (let m = 0; m < ne; m++) J[m][k] = (rp[m] - cur.r[m]) / h;
          }
          const d = solveDense(J, cur.r.map((v) => -v));
          let lam = 1, accepted = false;
          for (let ls = 0; ls < 30; ls++) {
            const qn = q.map((v, k) => v + lam * d[k]);
            speedVars.forEach((e, k) => (qn[els.length + k] = Math.max(qn[els.length + k], minAlpha(e))));
            const rn = residQ(qn);
            if (Math.max(...rn.r.map(Math.abs)) < norm) { q.splice(0, ne, ...qn); cur = rn; accepted = true; break; }
            lam /= 2;
          }
          if (!accepted) break;
        }
        // keep whichever answer balances the nodes and elements better (same residual for both)
        const xf = [...cur.hv, ...q];
        if (Math.max(...resid(xf).map(Math.abs)) < normNewton) for (let k = 0; k < nv; k++) x[k] = xf[k];
      }
      // status changes (non-return valves)
      let changed = false;
      els.forEach((e, k) => {
        const q = x[free.length + k];
        const hasCheck = e.check;
        if (!hasCheck) return;
        const Hi = headOf(e.i, x);
        const Hj = headOf(e.j, x);
        if (!e.closed && q < -1e-9) {
          e.closed = true;
          changed = true;
        } else if (e.closed) {
          const sv = e.kind === 'pump' && e.tripped ? speedVars.indexOf(e) : -1;
          const alpha = e.kind === 'pump' ? (sv >= 0 ? x[free.length + els.length + sv] : e.on ? e.alphaSet : 0) : 0;
          const lift = e.kind === 'pump' ? pHead(e, 0, alpha) : 0;
          if (Hi + lift > Hj + 1e-6 && canPass(e)) {
            e.closed = false;
            changed = true;
          }
        }
      });
      if (!changed || attempt === 5) {
        free.forEach((i, k) => (Hn[i] = x[k]));
        els.forEach((e, k) => (e.Q = e.closed ? 0 : x[free.length + k]));
        speedVars.forEach((e, k) => {
          e.alpha = x[free.length + els.length + k];
        });
        return;
      }
    }
  };

  // ── time loop ──────────────────────────────────────────────────────────
  let frame = 0;
  const record = (t: number) => {
    if (!frames) return;
    times[frame] = t;
    nodes.forEach((n, i) => (nodeHead[n.id][frame] = Hn[i]));
    pipes.forEach((p) => {
      const arr = frameHeads[p.env.id];
      const ns = p.samples.length;
      for (let k = 0; k < ns; k++) arr[frame * ns + k] = p.H[p.samples[k]];
      const mid = p.samples[ns >> 1];
      frameFlows[p.env.id][frame] = (p.Qu[mid] + p.Qd[mid]) / 2;
    });
    rigidEnv.forEach((r) => {
      const arr = frameHeads[r.env.id];
      arr[frame * 2] = Hn[r.i];
      arr[frame * 2 + 1] = Hn[r.j];
    });
    vessels.forEach((v) => {
      if (!v) return;
      const o = vesselOut[nodes[v.node].id];
      o.gas[frame] = v.Vg;
      o.flow[frame] = v.Qs;
      o.level[frame] = v.bottom + waterDepthOf(v.geo, v.cfg.volume - v.Vg);
    });
    tanks.forEach((tk) => {
      if (!tk) return;
      const o = tankOut[nodes[tk.node].id];
      o.level[frame] = tk.z;
      o.flow[frame] = tk.Qt + (tk.diff ? tk.diff.Qp : 0);
      if (o.chamber && tk.diff) o.chamber.level[frame] = tk.diff.zc;
    });
    savs.forEach((sv) => {
      if (!sv) return;
      const o = savOut[nodes[sv.node].id];
      o.opening[frame] = sv.openUsed;
      o.flow[frame] = sv.Q;
    });
    reliefs.forEach((rv) => { if (rv) { const o = reliefOut[nodes[rv.node].id]; o.flow[frame] = rv.Q; o.opening[frame] = rv.lift; } });
    elements.forEach((e) => {
      if (e.kind === 'pump') {
        for (const id of e.ids) {
          pumpOut[id].speed[frame] = e.alpha;
          pumpOut[id].flow[frame] = e.Q / e.m;
        }
      } else if (e.kind === 'valve') {
        const o = valveOut[net.valves[e.idx].id];
        o.opening[frame] = e.open;
        o.flow[frame] = e.Q;
        const gv = govern.get(e.idx);
        if (gv) { o.speed ??= new Float32Array(nFrames); o.speed[frame] = gv.w / gv.w0; }
        const tu = turbs.get(e.idx);
        if (tu) { o.speed ??= new Float32Array(nFrames); o.speed[frame] = tu.w / tu.w0; }
      } else if (e.kind === 'rigid') frameFlows[net.pipes[e.pipe].id][frame] = e.Q;
      if (e.kind !== 'rigid') for (const id of cvKey(e)) {
        const o = cvOut[id];
        if (!o) continue;
        o.flow[frame] = e.kind === 'pump' ? e.Q / e.m : e.Q;
        o.opening[frame] = e.closed ? 0 : e.cv ? e.cv.s : 1;
      }
    });
    outlets.forEach((ou) => {
      if (!ou) return;
      const o = outletOut[nodes[ou.node].id];
      o.flow[frame] = ou.Q;
      o.opening[frame] = ou.open;
    });
    airv.forEach((a, i) => { if (a) { airOut[nodes[i].id].air[frame] = a.V; airOut[nodes[i].id].mass[frame] = a.m; } });
    frame++;
  };
  record(0);

  const prog = opt.onProgress ? { every: opt.until ? 300 : Math.max(1, Math.floor(steps / 50)), max: Float32Array.from(Hn), min: Float32Array.from(Hn) } : null;
  let huBuf = new Float64Array(16), runBuf = new Float64Array(16);
  const slopeW = Math.max(1, Math.round(systemTravel(net, waveF) / (64 * dt)));
  const elIn = new Float64Array(NN); // net flow into each node from pumps, valves and rigid pipes
  // water balance: held in the pipes (elastic storage: dt/B per reach and metre of head), less every gas pocket
  const rise = (i: number, q: number) => { const l = levels[i]; if (l) l.W += q * dt; };
  const elastic = () => pipes.reduce((s, p) => { let h = -(p.H[0] + p.H[p.N]) / 2; for (let i = 0; i <= p.N; i++) h += p.H[i]; return s + (h * dt) / p.B; }, 0) + softS.reduce((s, S, i) => s + (isRes[i] ? 0 : S * Hprev[i]), 0);
  const pockets = () => pipes.reduce((s, p) => { let v = 0; for (let i = 1; i < p.N; i++) v += p.V[i]; return s + v; }, 0) + nodeV.reduce((s, v, i) => s + (airv[i] || isRes[i] ? 0 : v), 0) + airv.reduce((s, a) => s + (a ? a.V : 0), 0) + vessels.reduce((s, v) => s + (v ? v.Vg : 0), 0);
  const held0 = elastic() - pockets();
  let entered = 0, passed = 0, left = 0, tankGain = 0; // passed: all the water through the ends, whichever way it went
  let air90 = -1;
  // ── the run that chooses its own length ──
  let tEnd = endT, watch: SettleWatch | null = null, stopped = false;
  if (until) {
    const stores: WatchStore[] = [], nm = (i: number) => nodes[i].id;
    vessels.forEach((v) => v && stores.push({ key: `v${v.node}`, name: `the vessel at ${nm(v.node)}`, v: () => v.Vg, scale: v.cfg.volume, ends: [...(v.vent ? [{ at: v.vent.chamber, what: 'would take in outside air' }] : []), { at: v.VgMax, what: 'would run dry' }] }));
    tanks.forEach((k) => { if (!k) return; const ends = [{ at: k.cfg.bottomElev, what: 'would run dry' }, { at: k.diff ? k.diff.top : k.cfg.topElev, what: 'would overflow' }]; stores.push({ key: `t${k.node}`, name: `the tank at ${nm(k.node)}`, v: () => k.z, scale: 10, ends: k.oneWay ? ends.slice(0, 1) : ends }); if (k.diff) { const d = k.diff; stores.push({ key: `c${k.node}`, name: `the chamber of the tank at ${nm(k.node)}`, v: () => d.zc, scale: 10, ends }); } });
    const joint = nodes.map(() => 0); for (const p of pipes) { joint[p.from] += 1 / p.B; joint[p.to] += 1 / p.B; }
    const gMax = nodes.map((_, i) => Hprev[i]), gMin = nodes.map((_, i) => Hprev[i]);
    const speeds = () => elements.map((e) => (e.kind === 'pump' ? e.alpha : e.kind === 'valve' ? (govern.get(e.idx)?.w ?? 0) / (govern.get(e.idx)?.w0 || 1) + (turbs.get(e.idx)?.w ?? 0) / (turbs.get(e.idx)?.w0 || 1) : 0));
    let was = speeds();
    const evEnd = (e: TransientEvent): number => (e.start === Infinity || guided.some((x) => x.e === e && x.paused) ? 0 : e.start) + (e.kind === 'pumpTrip' && (e.pumpMode ?? 'trip') === 'trip' ? 0 : isValveEv(e) ? Math.max(strokeOfEv(e), ...(evCurves.get(e) ?? []).map((c) => c[0])) : (e.duration ?? 0) * (opt.strokeFactor ?? 1));
    watch = new SettleWatch({
      get opsEnd() { return Math.max(0, ...evs.filter((e) => e.kind !== 'none').map(evEnd)); }, travel: systemTravel(net, waveF), minPressure: st.minPressure, drains: drainsAfterStop(net).length > 0, min: until.min, max: until.max, ms: until.ms,
      spinning: () => { const s = speeds(), moved = s.some((x, k) => Math.abs(x - was[k]) > 0.02); was = s; return moved; },
      pipes: pipes.map((p) => ({ get H() { return p.H; }, hMax: p.env.hMax as Float64Array, hMin: p.env.hMin as Float64Array, z: p.z, cls: net.pipes.find((q) => q.id === p.env.id)?.pressureClass ?? 100 })),
      stores,
      pockets: [
        ...airv.flatMap((a, i) => (a ? [{ name: nm(i), V: () => a.V, node: () => Hprev[i], B: joint[i] ? 1 / joint[i] : 0, max: () => (gMax[i] = Math.max(gMax[i], nodeTop(i, gMax[i]))), min: () => (gMin[i] = Math.min(gMin[i], nodeLow(i, gMin[i]))) }] : [])),
        // real cavities only (at vapour pressure), not the trace of free gas; heads here are pressures, against the lowest peak of the pipe
        ...pipes.map((p) => { const boil = HV - HB + 0.5, at = (i: number) => p.H[i] - p.z[i] < boil; return { name: p.env.id, vapour: true, V: () => { let v = 0; for (let i = 1; i < p.N; i++) if (at(i)) v += p.V[i]; if (at(0) && !airv[p.from] && !isRes[p.from]) v += nodeV[p.from]; if (at(p.N) && !airv[p.to] && !isRes[p.to]) v += nodeV[p.to]; return v; }, each: () => { const o = new Float64Array(p.N + 1); for (let i = 1; i < p.N; i++) if (at(i)) o[i] = p.V[i]; if (at(0) && !airv[p.from] && !isRes[p.from]) o[0] = nodeV[p.from]; if (at(p.N) && !airv[p.to] && !isRes[p.to]) o[p.N] = nodeV[p.to]; return o; }, node: () => HV - HB, B: p.B / 2, max: () => { let m = Infinity; for (let i = 0; i <= p.N; i++) m = Math.min(m, p.env.hMax[i] - p.z[i]); return m; }, min: () => 0 }; }),
      ],
    });
  }
  function nodeTop(i: number, h: number) { for (const p of pipes) { if (p.from === i) h = Math.max(h, p.env.hMax[0]); if (p.to === i) h = Math.max(h, p.env.hMax[p.N]); } return h; }
  function nodeLow(i: number, h: number) { for (const p of pipes) { if (p.from === i) h = Math.min(h, p.env.hMin[0]); if (p.to === i) h = Math.min(h, p.env.hMin[p.N]); } return h; }
  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    tNow = t;
    if (guided.length || queued.length) guide(t);
    for (const a of airv) if (a?.gate) a.isOpen = a.gate(); // decided once a step: solving and book-keeping must agree
    if (air90 < 0 && t >= 0.9 * endT) air90 = airv.reduce((sum, a) => sum + (a ? a.V : 0), 0);
    // events
    elements.forEach((e) => {
      const ev = e.kind === 'pump' ? pumpEv.get(e.ids[0]) : undefined;
      if (e.kind === 'pump' && ev && ev.pumpMode === 'start' && t >= ev.start && e.motor) {
        // motor start: the speed comes from the torque balance (motor torque curve, pump torque, inertia); the motor is
        // switched on at the start time, so the first step it drives is the one that begins there
        if (!e.motor.on && t - dt >= ev.start - 1e-9) {
          e.motor.on = true;
          e.motor.t0 = ev.start;
          e.on = true;
          e.tripped = true;
          if (!e.check && !e.cv) e.closed = false;
          tNow = t - dt;
          e.T = dTorque(e, e.alpha, e.Q);
          tNow = t;
        }
      } else if (e.kind === 'pump' && ev && ev.pumpMode === 'start' && t >= ev.start) {
        // pump start: speed raised linearly to full over the ramp time
        if (!e.on) {
          e.on = true;
          if (!e.check && !e.cv) e.closed = false;
        }
        const T = Math.max((ev.duration ?? 0) * (opt.strokeFactor ?? 1), 1e-9);
        e.alphaSet = Math.min(1, (t - ev.start) / T);
        e.alpha = e.alphaSet;
      } else if (e.kind === 'pump' && e.vsd && e.on && !e.tripped && !(ev && t >= ev.start)) {
        // variable-speed drive: PI control of the pressure at its node, speed-rate limited
        const v = e.vsd;
        const err = v.flow ? ((v.flow - e.Q) / v.flow) * v.set : v.set - (Hprev[v.node] - v.z); // a flow is held by its relative error, on the scale of the pump head
        v.I += err * dt;
        const target = Math.min(Math.max(v.s0 + v.kp * (err + v.I / v.ti), v.min), v.max);
        const step = Math.max(-v.rate * dt, Math.min(v.rate * dt, target - e.alphaSet));
        e.alphaSet += step;
        e.alpha = e.from = e.alphaSet;
        if (target === v.min || target === v.max) v.I -= err * dt; // anti-windup
      } else if (e.kind === 'pump' && ev && t >= ev.start && (e.on || (ev.pumpMode === 'torque' && ev.torque?.length))) {
        if (!e.on) { e.on = true; if (!e.check && !e.cv) e.closed = false; } // a drive that gives its torque to a pump at rest
        if (ev.pumpMode === 'ramp') {
          // controlled stop: speed forced linearly to zero over the ramp time
          const T = Math.max((ev.duration ?? 0) * (opt.strokeFactor ?? 1), 1e-9);
          e.alphaSet = Math.max(0, 1 - (t - ev.start) / T);
          e.alpha = e.alphaSet;
        } else if (ev.pumpMode === 'speed') {
          e.alphaSet = Math.max(0, ev.curve?.length ? interpTable(ev.curve, t - ev.start) : 1);
          e.alpha = e.alphaSet;
        } else if (!e.tripped) {
          e.tripped = true;
          if (ev.pumpMode === 'torque' && ev.torque?.length) { e.law = { t0: ev.start, table: ev.torque }; tNow = t - dt; e.T = dTorque(e, e.alpha, e.Q); tNow = t; }
        }
      }
      if (e.kind === 'pump' && (e.check || e.cv)) {
        // a pump that has stopped: from the moment its check valve has shut, until it is driven again
        const idle = e.on && !!ev && t >= ev.start && (e.tripped ? !e.motor?.on && !e.law : e.alphaSet <= 1e-6);
        if (!idle) e.rest = false; else if (e.closed) { e.rest = true; e.since = undefined; if (firstShut < 0) firstShut = t; } else if (e.rest && e.Q > 1e-6) { stoppedPass += e.Q * dt; e.since ??= t; } else e.since = undefined;
      }
      if (e.kind === 'valve') {
        const gv = govern.get(e.idx), tu = turbs.get(e.idx);
        if (tu) e.open = turbineStep(e, tu, t);
        else if (gv && t >= gv.start) e.open = governorStep(e, gv, t);
        else if (isValveTarget(e)) e.open = valveOpening(e, t);
        else if (net.valves[e.idx].control?.active) e.open = controlStep(e);
        else if (net.valves[e.idx].float) { const f = net.valves[e.idx].float!, l = levels[nIdx.get(f.tank)!]; if (l) e.open = valveArea(net.valves[e.idx], floatStroke(f, l.h)); }
        if (e.open <= 0) e.closed = true;
        else if (e.closed && !e.check && e.cv?.state !== 'closed') e.closed = false;
      }
      // check valves that close with a delay or on reverse velocity
      if (e.kind !== 'rigid' && e.cv) {
        const cv = e.cv;
        if (cv.state === 'closing') {
          const T = cv.spec.closeTime ?? 0;
          cv.s = T > 0 ? 1 - (t - cv.tStart) / T : 0;
          if (cv.s <= 1e-3) {
            cv.state = 'closed';
            cv.s = 0;
            const v = Math.max(-cv.vLast, 0);
            for (const id of cvKey(e)) {
              const o = cvOut[id];
              o.closures++;
              o.reverseVelocityAtClosure = Math.max(o.reverseVelocityAtClosure, v);
            }
            if (v > 1e-4) {
              const np = nodePipes[e.j];
              const aW = np.length ? Math.max(...np.map((x) => x.a)) : 1000;
              startSlam('checkValve', cvKey(e)[0], e.j, t, v, aW, Hprev[e.j]);
            }
          }
        }
        if (cv.state === 'closed') e.closed = true;
      }
    });
    demSched.forEach((d, i) => { if (d) demConst[i] = demBase[i] + schedHead(d, t); });
    outlets.forEach((ou) => { if (ou) { ou.open = outletShare(ou.cfg, ou.tOpen, t); outletAir(ou); } });
    Sc.fill(0);
    Sb.fill(0);
    // interior points + characteristics toward the nodes
    for (const p of pipes) {
      const { N, B, H, Qu, Qd, Qm1, A, dx } = p;
      if (!opt.constantFriction) {
        // the factor belongs to the flow of the moment: water that has just started to move must not keep the very large factor it
        // had at rest, so every point is worked out again as soon as its flow has changed by a twentieth
        const pipe = net.pipes[p.pipeIndex], c = dx / (2 * G * p.D * A * A), Qf = p.Qf, still = 1e-7 * A, hwK = st.friction === 'HW' ? (p.hwK ??= frictionF(pipe, 1, 'HW')) : 0;
        for (let i = 0; i <= N; i++) { const q = Math.abs(0.5 * (Qu[i] + Qd[i])), was = Qf[i]; if (Math.abs(q - was) <= 0.05 * was || (q < still && was < still)) continue; Qf[i] = q; p.fR[i] = (hwK ? hwK * Math.max(q, 1e-6) ** -0.148 : frictionF(pipe, q, st.friction)) * c + p.minorPerReach; }
      }
      const fR = p.fR;
      const kU = p.kUF > 0 ? (p.kUF * dx) / (G * A) : 0;
      // unsteady friction head term at every point, computed once per step
      const hu = huBuf.length >= N + 1 ? huBuf : (huBuf = new Float64Array(N + 1));
      if (kU > 0) {
        // how the flow changes along the reaches, added up. At a cavity the flow arriving is not the flow leaving: that jump is no wave
        // and is left out. The slope is taken over a fixed share of the system, not over whatever the step gives: its absolute value
        // turns the noise from cell to cell into friction, and the finer the step the more a collapse was damped
        const run = runBuf.length >= N + 1 ? runBuf : (runBuf = new Float64Array(N + 1)); run[0] = 0;
        for (let i = 0; i < N; i++) run[i + 1] = run[i] + Qu[i + 1] - Qd[i];
        for (let i = 0; i <= N; i++) {
          const qm = 0.5 * (Qu[i] + Qd[i]);
          const ia = i > slopeW ? i - slopeW : 0, ib = i < N - slopeW ? i + slopeW : N, dqdx = (run[ib] - run[ia]) / ((ib - ia) * dx);
          hu[i] = kU * ((qm - Qm1[i]) / dt + p.a * (qm > 0 ? 1 : qm < 0 ? -1 : 0) * Math.abs(dqdx));
        }
      } else hu.fill(0, 0, N + 1);
      const sb = 2 / B, dtsb = dt * sb, z = p.z, C3a = p.C3, V = p.V, Hn2 = p.Hn, Qun = p.Qun, Qdn = p.Qdn;
      const offs = -HBc + HV;
      const ve = p.ve;
      if (ve && !ve.H0) ve.H0 = Float64Array.from(H);
      const nk = ve ? ve.J.length : 0;
      const m0 = p.m0, m1 = N - p.m1; // the stretch that holds water: the rest is air next to an air valve
      for (let i = m0 + 1; i < m1; i++) {
        const qa = Qd[i - 1], qb = Qu[i + 1];
        const CP = H[i - 1] + B * qa - fR[i - 1] * qa * Math.abs(qa) - hu[i - 1];
        const CM = H[i + 1] - B * qb + fR[i + 1] * qb * Math.abs(qb) + hu[i + 1];
        // discrete gas cavity model, closed form (ψ = 1). Viscoelastic creep (Kelvin–Voigt, exact exponential over
        // the step, implicit in the new head) adds the volume the swelling pipe makes room for: creep = α(H − H0) − β
        const C3 = C3a[i];
        let E = V[i] + dt * (sb * (z[i] + offs) - (CP + CM) / B), a2 = dtsb;
        if (ve) {
          let beta = 0;
          for (let k = 0; k < nk; k++) beta += ve.eps[k * (N + 1) + i] * (1 - ve.decay[k]);
          beta *= 2 * A * dx;
          E += ve.alpha * (z[i] + offs - ve.H0![i]) - beta;
          a2 += ve.alpha;
        }
        const disc = Math.sqrt(E * E + 4 * a2 * C3);
        const y = E > 0 ? (2 * C3) / (E + disc) : (-E + disc) / (2 * a2);
        const Hh = y + z[i] + offs;
        Hn2[i] = Hh;
        if (ve) {
          const F = ve.fac * (Hh - ve.H0![i]);
          for (let k = 0; k < nk; k++) { const j = k * (N + 1) + i; ve.eps[j] = ve.J[k] * F + (ve.eps[j] - ve.J[k] * F) * ve.decay[k]; }
        }
        V[i] = C3 / (y > 1e-12 ? y : 1e-12);
        Qun[i] = (CP - Hh) / B;
        Qdn[i] = (Hh - CM) / B;
      }
      const qa = Qd[m1 - 1];
      p.CP = H[m1 - 1] + B * qa - fR[m1 - 1] * qa * Math.abs(qa) - hu[m1 - 1];
      const qb = Qu[m0 + 1];
      p.CM = H[m0 + 1] - B * qb + fR[m0 + 1] * qb * Math.abs(qb) + hu[m0 + 1];
      p.CP -= p.c1; p.CM -= p.c0; // a water surface that stands below the air valve lowers the head of its pipe
      Sc[p.to] += p.CP / B;
      Sb[p.to] += 1 / B;
      Sc[p.from] += p.CM / B;
      Sb[p.from] += 1 / B;
    }
    for (let i = 0; i < NN; i++) if (softS[i] > 0) { Sb[i] += softS[i] / dt; Sc[i] += (softS[i] / dt) * Hprev[i]; }
    // node heads
    for (let i = 0; i < NN; i++) {
      if (isRes[i]) Hn[i] = resSched[i] ? resH0[i] + schedHead(resSched[i]!, t) : tops[i]?.at ? tops[i]!.at!(tops[i]!.V / tops[i]!.A) : levels[i] ? (levels[i]!.W < 0 && levels[i]!.way ? levels[i]!.way!(-levels[i]!.W) : levels[i]!.h) : Hprev[i];
    }
    clusters.forEach((c) => solveCluster(c));
    for (let i = 0; i < NN; i++) {
      if (isRes[i] || inCluster[i] >= 0) continue;
      if (Sb[i] === 0 && plainNode(i)) { Hn[i] = Hprev[i]; continue; } // closed in, and nothing stands there; a vessel there settles by itself
      if (plainNode(i)) {
        const r = dgcm(Sb[i], Sc[i], -demConst[i], nodes[i].elev, nodeC3[i], nodeV[i]);
        Hn[i] = r.H;
      } else Hn[i] = solveNode(i);
    }
    // a disc that bursts at once does so within this step: one step later, the whole blow that burst it would already have passed
    for (const ou of outlets) if (ou && ou.tOpen < 0 && ou.cfg.trigger === 'pressure' && !(ou.cfg.openTime ?? 0) && ou.cfg.burstHead !== undefined && Hn[ou.node] - nodes[ou.node].elev >= ou.cfg.burstHead) {
      ou.tOpen = t; ou.open = 1; outletAir(ou); if (inCluster[ou.node] >= 0) solveCluster(clusters[inCluster[ou.node]]); else Hn[ou.node] = solveNode(ou.node);
    }
    // commit device states at the solved heads
    elIn.fill(0);
    elements.forEach((e) => { if (e.Q !== 0) { elIn[e.i] -= e.Q; elIn[e.j] += e.Q; } });
    for (let i = 0; i < NN; i++) {
      if (isRes[i]) { if (levels[i] || resSched[i] || tops[i]?.at) { nodeMax[i] = Math.max(nodeMax[i], Hn[i]); nodeMin[i] = Math.min(nodeMin[i], Hn[i]); } continue; } // a tank whose level moves
      const H = Hn[i];
      const vs = vessels[i];
      if (vs) {
        const q = vesselFlow(vs, H);
        let Vg = vs.Vg - (dt * (q + vs.Qs)) / 2;
        if (Vg >= vs.VgMax - 1e-4 * vs.cfg.volume && q < 0) vs.emptied = true;
        Vg = Math.min(Vg, vs.VgMax);
        vs.Vg = Math.max(Vg, 1e-6);
        vs.Qs = q;
        if (vs.vent && vs.Vg >= vs.vent.chamber) {
          // the tube is uncovered: outside air flows in (or out) through its valve until the gas is at atmospheric pressure
          const n = vs.cfg.n, pa = RHO * G * HB, nS = 6;
          for (let k = 0; k < nS; k++) {
            const pg = (RHO * G * vs.C) / vs.Vg ** n;
            let p2 = pg + (airValveMassRate(vs.vent.model, pg, 1e3) * (dt / nS) * RAIR * TAIR) / vs.Vg;
            if ((pg - pa) * (p2 - pa) < 0) p2 = pa;
            vs.C = (p2 / (RHO * G)) * vs.Vg ** n;
          }
        }
        if (vs.Vg < vs.minGas - 1e-3 * vs.cfg.volume || vs.Vg > vs.maxGas + 1e-3 * vs.cfg.volume) tLastDevice = t;
        swingStep(`v${i}`, vs.Vg0, vs.Vg, vs.cfg.volume, t);
        vs.minGas = Math.min(vs.minGas, vs.Vg);
        vs.maxGas = Math.max(vs.maxGas, vs.Vg);
      }
      const tk = tanks[i];
      if (tk) {
        const q = riserFlow(tk, H);
        let z = tk.z + (dt * (q + tk.Qt)) / (2 * tk.As);
        const d = tk.diff;
        if (d) {
          const qp = portFlow(tk, H);
          let zc = d.zc + (dt * (qp + d.Qp)) / (2 * d.Ac);
          // the riser overflows into the chamber
          if (z > d.top) { zc += ((z - d.top) * tk.As) / d.Ac; z = d.top; }
          if (zc > tk.cfg.topElev) { tk.spilled += (zc - tk.cfg.topElev) * d.Ac; zc = tk.cfg.topElev; }
          if (zc <= tk.cfg.bottomElev + 1e-6 && qp < 0) tk.emptied = true;
          const zcNew = Math.max(zc, tk.cfg.bottomElev);
          tankGain += (zcNew - d.zc) * d.Ac;
          d.zc = zcNew;
          if (d.curve) d.Ac = Math.max(interpTable(d.curve, d.zc) - d.Ar, 1e-6);
          d.Qp = qp;
          d.minZ = Math.min(d.minZ, d.zc); d.maxZ = Math.max(d.maxZ, d.zc);
        }
        if (z > tk.cfg.topElev) {
          // over the crest: at once, or as fast as the weir lets it, h − h' = dt·C·L·h'^1.5 / A
          const h = z - tk.cfg.topElev, c = tk.cfg.weir && tk.cfg.weir.length > 0 ? (dt * tk.cfg.weir.coefficient * tk.cfg.weir.length) / tk.As : Infinity; let k = 0; if (Number.isFinite(c)) { let lo = 0, hi = h; for (let q = 0; q < 50; q++) { k = (lo + hi) / 2; if (k + c * k ** 1.5 > h) hi = k; else lo = k; } }
          tk.spilled += (h - k) * tk.As; z = tk.cfg.topElev + k;
        }
        if (z <= tk.cfg.bottomElev + 1e-6 && q < 0) tk.emptied = true;
        const zNew = Math.max(z, tk.cfg.bottomElev);
        tankGain += (zNew - tk.z) * tk.As;
        tk.z = zNew;
        tk.As = tk.areaAt(tk.z);
        tk.Qt = q;
        if (tk.z < tk.minZ - 0.01 || tk.z > tk.maxZ + 0.01) tLastDevice = t;
        if (!tk.oneWay) swingStep(`t${i}`, tk.z, tk.z, 10, t);
        tk.minZ = Math.min(tk.minZ, tk.z);
        tk.maxZ = Math.max(tk.maxZ, tk.z);
      }
      const rv = reliefs[i];
      if (rv) {
        if (!rv.cfg.cycle) rv.lift = reliefLift(rv.cfg, H - nodes[i].elev, rv.lift, dt);
        rv.Q = reliefFlow(rv.cfg, H - nodes[i].elev, rv.lift);
        if (rv.cfg.cycle) { const c = { openTime: rv.cfg.openTime ?? 0, holdTime: 0, closeTime: rv.cfg.closeTime ?? 0 }; if (rv.since >= 0 && t - rv.since >= c.openTime + c.closeTime) rv.since = -1; if (rv.since < 0 && H - nodes[i].elev > rv.cfg.setHead) rv.since = t; rv.lift = rv.since < 0 ? 0 : savOpening(c, t + dt - rv.since); }
        rv.maxQ = Math.max(rv.maxQ, rv.Q);
        rv.vol += rv.Q * dt;
      }
      const sv = savs[i];
      if (sv) {
        const p = H - nodes[i].elev;
        sv.Q = sv.cd * sv.A * shareOf(sv.cfg.lawCurve, sv.open) * Math.sqrt(2 * G * Math.max(p, 0));
        sv.openUsed = sv.open;
        sv.maxQ = Math.max(sv.maxQ, sv.Q);
        // low pressure opens it for its set time, high pressure for as long as it lasts: the opening for the next step
        savStep(sv.cfg, sv, p, t, dt);
      }
      const ou = outlets[i];
      if (ou) {
        const p = H - nodes[i].elev;
        const q0 = ou.Q;
        ou.Q = outletFlow(ou.cfg, ou.open, p) * afterAir(airv[i], H);
        ou.maxQ = Math.max(ou.maxQ, ou.Q);
        ou.vol += ((ou.Q + q0) / 2) * dt;
        if (ou.tOpen < 0 && ou.cfg.trigger === 'pressure' && ou.cfg.burstHead !== undefined && p >= ou.cfg.burstHead) ou.tOpen = t;
      }
      const av = airv[i];
      if (av) {
        const s2 = airState(av, H, nodes[i]);
        const hadAir = av.m > 0;
        if (av.leak > 0) { left += av.leak * av.model.cdAout * Math.sqrt(2 * G * Math.max(H - nodes[i].elev, 0)) * dt; }
        // a slow outlet begins to close when air begins to leave, and opens fully again when air comes in; what is still open when the air is out lets water through
        if (av.closeT > 0) { if (s2.m > av.m) av.gap = 1; else if (hadAir || av.leak > 0) av.gap = Math.max(0, av.gap - dt / av.closeT); av.leak = s2.m <= 0 && (hadAir || av.leak > 0) ? av.gap : 0; }
        av.m = s2.m;
        av.V = s2.V;
        av.maxAir = Math.max(av.maxAir, av.V);
        if (hadAir && av.m <= 0) {
          // the air pocket has closed: the water columns that were filling it stop at once (air-valve slam)
          // filling rate from the last whole steps (the air runs out part-way through this one)
          const L4 = av.hist.length;
          let filled = 0;
          while (filled < L4 && av.hist[L4 - 1 - filled] > 0) filled++;
          const n = Math.min(filled - 1, 3);
          const rate = n >= 1 ? (av.hist[L4 - 1 - n] - av.hist[L4 - 1]) / (n * dt) : av.hist[L4 - 1] / dt;
          const np = nodePipes[i];
          const Asum = np.reduce((sum, x) => sum + x.A, 0);
          const aW = Asum > 0 ? np.reduce((sum, x) => sum + x.a * x.A, 0) / Asum : 1000;
          if (Asum > 0 && rate > 0) startSlam('airValve', nodes[i].id, i, t, rate / Asum, aW, Hprev[i]);
        }
        av.hist.shift();
        av.hist.push(av.V);
      } else {
        // near the vapour limit the head hardly changes while the cavity grows: its volume comes from what flowed
        // in and out, so that no water is lost or made
        const y = H - nodes[i].elev + HBc - HV;
        const g = gasVolume(nodeC3[i], H, nodes[i].elev);
        const v = y < 0.5 && Sb[i] > 0 ? nodeV[i] - dt * (nodeFlow(i, H, elIn[i]) - (g - nodeV[i]) / dt) : NaN;
        nodeV[i] = v > 0 ? v : g;
      }
      nodeMax[i] = Math.max(nodeMax[i], H);
      nodeMin[i] = Math.min(nodeMin[i], H);
    }
    for (const pr of pendingRise) {
      const sl = slams[pr.k];
      // the jump: the closure can fall part-way through a step, so take the first three steps
      if (pr.left > 0) { sl.rise = Math.max(sl.rise, Hn[pr.node] - pr.h0); pr.left--; }
      if (t <= pr.tEnd + 1e-12) { sl.peak = Math.max(sl.peak, Hn[pr.node]); sl.peakPressure = sl.peak - nodes[pr.node].elev; }
    }
    while (pendingRise.length && t > pendingRise[0].tEnd && pendingRise[0].left <= 0) pendingRise.shift();
    // check valves: reversal, start of closure, reopening
    elements.forEach((e) => {
      if (e.kind === 'rigid' || !e.cv) return;
      const cv = e.cv;
      const V = e.Q / (cv.A * (e.kind === 'pump' ? e.m : 1));
      if (cv.state === 'closed') {
        const alpha = e.kind === 'pump' ? e.alpha : 0;
        const lift = e.kind === 'pump' ? pHead(e, 0, alpha) : 0;
        const can = canPass(e);
        if (can && Hn[e.i] + lift - Hn[e.j] > (cv.spec.openHead ?? 1e-3)) {
          cv.state = 'open';
          cv.s = cv.spec.openTime ? 0.02 : 1; cv.tStart = t;
          cv.tRev = -1;
          cv.nRing = 0;
          e.closed = false;
        }
        return;
      }
      for (const id of cvKey(e)) cvOut[id].maxReverseVelocity = Math.max(cvOut[id].maxReverseVelocity, -V);
      cv.vLast = V;
      if (cv.state !== 'open') return;
      if (cv.s < 1) cv.s = Math.min(1, Math.max(0.02, (t + dt - cv.tStart) / cv.spec.openTime!));
      // recent velocities (about 0.1 s) give the deceleration for the dynamic characteristic
      const nr = cv.ring.length;
      if (cv.nRing < nr) cv.ring[cv.nRing++] = V;
      else { cv.ring.copyWithin(0, 1); cv.ring[nr - 1] = V; }
      if (V <= 0 && cv.tRev < 0) {
        const vp = cv.nRing >= 2 ? cv.ring[cv.nRing - 2] : V;
        cv.tRev = vp > V ? t - (dt * -V) / (vp - V) : t; // where the velocity crossed zero
        if (cv.spec.mode === 'dynamic') {
          const span = (cv.nRing - 1) * dt;
          const decel = span > 0 ? (cv.ring[0] - V) / span : 0;
          cv.vr = dynamicReverseVelocity(cv.spec.dynamic, decel);
        }
      } else if (V > 1e-9 && cv.tRev >= 0) cv.tRev = -1;
      const go = cv.tRev >= 0 && (cv.spec.mode === 'delay' ? t - cv.tRev >= (cv.spec.delay ?? 0) - 1e-12 : -V >= cv.vr);
      if (go) {
        cv.state = 'closing';
        cv.tStart = cv.spec.mode === 'delay' ? Math.max(cv.tRev + (cv.spec.delay ?? 0), t - dt) : t;
        cv.s = 1;
      }
    });
    elements.forEach((e) => {
      if (e.kind === 'rigid') e.Qold = e.Q;
      if (e.kind === 'pump') {
        e.T = dTorque(e, e.alpha, e.Q);
        if (e.Q < -1e-6) e.ids.forEach((id) => (pumpOut[id].reverseFlow = true));
      }
    });
    // water leaving at the nodes (demands, emitters, relief and outlet valves)
    for (let i = 0; i < NN; i++) {
      if (isRes[i]) continue;
      const pr = Hn[i] - nodes[i].elev;
      let q = demConst[i] + (demK[i] > 0 ? demK[i] * Math.sqrt(Math.max(pr, 0)) : 0) + (emC[i] > 0 ? emC[i] * Math.max(pr, 0) ** emG : 0) + (reliefs[i]?.Q ?? 0) + (savs[i]?.Q ?? 0) + (outlets[i]?.Q ?? 0);
      if (q !== 0) left += q * dt;
      q = 0;
    }
    // an inlet at the top of a tank: what flows back is air, also through a last piece of pipe too short to carry a wave
    const airIn = (i: number, q: number) => { const tp = tops[i]; if (tp) { const v = tp.V - q * dt, l = feeds[i] >= 0 ? levels[feeds[i]] : null; if (v < 0 && l) l.W -= v; tp.V = Math.max(0, v); if (tp.V > tp.maxAir) tp.maxAir = tp.V; } };
    elements.forEach((e) => { if (isRes[e.i]) { entered += e.Q * dt; passed += Math.abs(e.Q) * dt; rise(e.i, -e.Q); if (e.kind === 'rigid' || feeds[e.i] >= 0) airIn(e.i, -e.Q); } if (isRes[e.j]) { entered -= e.Q * dt; passed += Math.abs(e.Q) * dt; rise(e.j, e.Q); if (e.kind === 'rigid' || feeds[e.j] >= 0) airIn(e.j, e.Q); } });
    // pipe end points and swap
    for (const p of pipes) {
      const { N, B } = p;
      const Ht = Hn[p.to];
      p.Hn[N - p.m1] = Ht + p.c1;
      p.Qun[N] = p.Qdn[N] = (p.CP - Ht) / B;
      const Hf = Hn[p.from];
      p.Hn[p.m0] = Hf + p.c0;
      p.Qun[0] = p.Qdn[0] = (Hf - p.CM) / B;
      // where the air stands: its pressure at every point, and the flow of the water surface, ready for the water that comes back
      for (let i = 0; i <= p.m0 && p.m0; i++) { if (i < p.m0) { p.Hn[i] = p.z[i] + Hf - p.z[0]; p.V[i] = p.C3[i] / Math.max(Hf - p.z[0] + HBc - HV, 1e-9); } p.Qun[i] = p.Qdn[i] = p.Qun[0]; }
      for (let i = N; i >= N - p.m1 && p.m1; i--) { if (i > N - p.m1) { p.Hn[i] = p.z[i] + Ht - p.z[N]; p.V[i] = p.C3[i] / Math.max(Ht - p.z[N] + HBc - HV, 1e-9); } p.Qun[i] = p.Qdn[i] = p.Qun[N]; }
      if (isRes[p.to]) { const q = p.Qun[N]; entered -= q * dt; passed += Math.abs(q) * dt; rise(p.to, q); airIn(p.to, q); }
      if (isRes[p.from]) { const q = p.Qun[0]; entered += q * dt; passed += Math.abs(q) * dt; rise(p.from, -q); airIn(p.from, -q); }
      for (let i = 0; i <= N; i++) p.Qm1[i] = 0.5 * (p.Qu[i] + p.Qd[i]);
      [p.H, p.Hn] = [p.Hn, p.H];
      [p.Qu, p.Qun] = [p.Qun, p.Qu];
      [p.Qd, p.Qdn] = [p.Qdn, p.Qd];
      const env = p.env;
      for (let i = 0; i <= N; i++) {
        const h = i === 0 ? Hf : i === N ? Ht : p.H[i];
        if (h > env.hMax[i]) { env.hMax[i] = h; env.tMax[i] = t; const pr = h - p.z[i]; if (pr > gMaxP + 0.05) { if (gMaxP > -Infinity) tLastExtreme = t; gMaxP = pr; } }
        if (h < env.hMin[i]) { env.hMin[i] = h; env.tMin[i] = t; const pr = h - p.z[i]; if (pr < gMinP - 0.05) { if (gMinP < Infinity) tLastExtreme = t; gMinP = pr; } }
        if (p.V[i] > env.cavMax[i] && (!carry || h - p.z[i] < HV - HB + 0.5)) env.cavMax[i] = p.V[i];
      }
      // pipe forces at every step (a short pulse between two saved frames is still caught)
      const fo = env.force!, cu = p.cuts, kA = (RHO * G * p.A) / 1000;
      for (let c = 1; c < cu.length; c++) {
        const i0 = cu[c - 1], i1 = cu[c];
        if (i0 === i1) continue;
        const f = kA * ((p.H[i0] - p.z[i0]) - (p.H[i1] - p.z[i1]));
        if (Math.abs(f) > Math.abs(fo.max)) { fo.max = f; fo.t = t; fo.steady = p.fSteady[c - 1]; }
        const dlt = Math.abs(f - p.fSteady[c - 1]);
        if (dlt > fo.maxDelta) fo.maxDelta = dlt;
      }
      // node cavities shown at pipe ends
      const vF = airv[p.from] ? 0 : nodeV[p.from];
      const vT = airv[p.to] ? 0 : nodeV[p.to];
      if (vF > env.cavMax[0]) env.cavMax[0] = vF;
      if (vT > env.cavMax[N]) env.cavMax[N] = vT;
    }
    for (const r of rigidEnv) {
      const e = r.env;
      for (const [k, node] of [[0, r.i], [1, r.j]] as const) {
        const h = Hn[node];
        if (h > e.hMax[k]) { e.hMax[k] = h; e.tMax[k] = t; }
        if (h < e.hMin[k]) { e.hMin[k] = h; e.tMin[k] = t; }
        const v = airv[node] ? 0 : nodeV[node];
        if (v > e.cavMax[k]) e.cavMax[k] = v;
      }
    }
    for (const l of levels) if (l) settleTank(l, dt, t);
    frontStep(); if (opt.airMoves) airTravel();
    Hprev.set(Hn);
    if (frames && step % every === 0 && frame < nFrames) record(t);
    if (prog) {
      for (let i = 0; i < NN; i++) { if (Hn[i] > prog.max[i]) prog.max[i] = Hn[i]; if (Hn[i] < prog.min[i]) prog.min[i] = Hn[i]; }
      if (step % prog.every === 0 || step === steps) opt.onProgress!({ ...(opt.until && watch ? { waiting: watch.waiting() } : {}), frac: opt.until && watch ? 1 - Math.exp(-t / Math.max(st.duration, 120)) : step / steps, t, duration: endT, nodeMax: prog.max.slice(), nodeMin: prog.min.slice() });
    }
    if (!Number.isFinite(Hn[0]) || Hn.some((h) => !Number.isFinite(h))) {
      warnings.push(`The solution became unstable at t = ${t.toFixed(3)} s. Check device data (vessel size, pump curve, inertia).`);
      break;
    }
    if (watch) { if (watch.step(t, dt)) { stopped = true; tEnd = t; break; } if (step % 200 === 0 && watch.overtime()) { tEnd = t; break; } }
  }

  levels.forEach((l, i) => {
    if (l && l.emptyAt >= 0) warnings.push(`Tank ${nodes[i].id} ran empty at ${l.emptyAt.toFixed(1)} s: from then on air follows the water down its pipe.`);
    if (l && l.spilled > 0.01) warnings.push(`Tank ${nodes[i].id} overflows: ${l.spilled < 10 ? l.spilled.toFixed(2) : l.spilled.toFixed(0)} m³ goes over its top.`);
  });
  vessels.forEach((v) => {
    if (!v) return;
    const o = vesselOut[nodes[v.node].id];
    o.minGas = v.minGas;
    o.maxGas = v.maxGas;
    o.emptied = v.emptied;
    if (v.emptied && !v.vent) {
      const why = v.cfg.volume - v.VgMax > 1e-9 ? 'the water fell to the dip tube' : v.cfg.bladder ? 'the bladder is fully expanded' : 'air could enter the pipe';
      warnings.push(`Surge vessel at ${nodes[v.node].id} emptied (${why}): it is too small or its initial water volume too low.`);
    }
  });
  tanks.forEach((tk) => {
    if (!tk) return;
    const o = tankOut[nodes[tk.node].id];
    Object.assign(o, { minLevel: tk.minZ, maxLevel: tk.maxZ, spilled: tk.spilled, emptied: tk.emptied });
    if (o.chamber && tk.diff) Object.assign(o.chamber, { minLevel: tk.diff.minZ, maxLevel: tk.diff.maxZ });
    const kind = tk.oneWay ? 'One-way tank' : tk.diff ? 'Differential surge tank' : 'Standpipe';
    if (tk.emptied) warnings.push(`${kind} at ${nodes[tk.node].id} emptied: air could enter the pipe. Make it larger.`);
    if (tk.spilled > 1e-6) warnings.push(`${kind} at ${nodes[tk.node].id} overflowed (${tk.spilled.toFixed(2)} m³ spilled). Raise its top or enlarge it.`);
  });
  savs.forEach((sv) => sv && Object.assign(savOut[nodes[sv.node].id], { opened: sv.opened, maxFlow: sv.maxQ }));
  reliefs.forEach((rv) => rv && Object.assign(reliefOut[nodes[rv.node].id], { maxFlow: rv.maxQ, volume: rv.vol }));
  airv.forEach((a, i) => { if (a) airOut[nodes[i].id].maxAir = a.maxAir; else if (outlets[i]) airOut[nodes[i].id].maxAir = outlets[i]!.maxAir; });
  for (const f of fronts) if (f.legs.some((l) => l.max > 0)) airOut[nodes[f.node].id].legs = f.legs.map((l) => ({ pipe: l.p.env.id, toward: nodes[l.end ? l.p.from : l.p.to].id, reach: l.max, drop: l.drop, drift: l.drift, ...(l.kept ? { kept: l.far < l.p.dx * l.p.N - 1e-6 ? 'a low point' : nodes[l.end ? l.p.from : l.p.to].id } : {}) }));
  for (const ou of outlets) if (ou && airOut[nodes[ou.node].id] && !airOut[nodes[ou.node].id].maxAir) delete airOut[nodes[ou.node].id]; // no air came in: nothing to show
  outlets.forEach((ou) => ou && Object.assign(outletOut[nodes[ou.node].id], { openedAt: ou.tOpen >= 0 && ou.tOpen <= tEnd ? ou.tOpen : -1, maxFlow: ou.maxQ, volume: ou.vol }));
  Object.entries(pumpOut).forEach(([id, o]) => {
    const pp = net.pumps.find((x) => x.id === id);
    if (pp?.fourQuadrant) {
      const note = fourQuadrant(pp).note; if (note) warnings.push(`Pump ${id}: ${note}.`);
      const minS = Math.min(...o.speed);
      if (minS < -0.01) warnings.push(`Pump ${id} turned backwards (lowest speed ${(minS * 100).toFixed(0)} % of rated${pp.fourQuadrant === 'generic' ? ', generic four-quadrant characteristic: use the manufacturer\'s Suter data for design' : ''}). Check the motor and coupling for reverse rotation.`);
      return;
    }
    if (!o.reverseFlow) return;
    if (cvOut[id]) warnings.push(`Pump ${id} ran in reverse until its check valve closed. Results with reverse flow through a pump need full four-quadrant pump data.`);
    else warnings.push(`Pump ${id} ran with reverse flow (no non-return valve). Results after flow reversal need full four-quadrant pump data.`);
  });
  tanks.forEach((tk) => { if (tk) left += tk.spilled; });
  const stored = elastic() - pockets() - held0 + tankGain, moved = Math.max(passed / 2, Math.abs(entered), left, pipes.reduce((s, p) => s + p.A * p.dx * p.N, 0) * 1e-3);
  /** The air left in the pipes, neighbouring points together. */
  const airRest = (c: NonNullable<typeof carry>): NonNullable<TransientResult['carried']> => {
    const rest: { pipe?: string; s?: number; node?: string; volume: number }[] = [];
    pipes.forEach((p, k) => { let M = 0, S = 0; const shut = () => { if (M / HB > 1e-3) rest.push({ pipe: p.env.id, s: S / M, volume: M / HB }); M = S = 0; }; for (let i = 1; i < p.N; i++) { const a = c.pipe[k][i]; if (a / HB > 1e-5) { M += a; S += a * i * p.dx; } else shut(); } shut(); });
    nodes.forEach((n, i) => { const m = airv[i] ? airv[i]!.m * c.K : c.node[i]; if (m / HB > 1e-3) rest.push({ node: n.id, volume: m / HB }); });
    return { rest: rest.sort((a, b) => b.volume - a.volume), out: Object.fromEntries(c.out) };
  };
  const balance = pipes.some((p) => p.ve) ? undefined : { entered, left, stored, error: entered - left - stored + (carry?.gone ?? 0), moved };
  const carried = carry ? airRest(carry) : undefined;
  const nodeMaxR: Record<string, number> = {};
  const nodeMinR: Record<string, number> = {};
  nodes.forEach((n, i) => {
    nodeMaxR[n.id] = Math.max(nodeMax[i], Hprev[i]);
    nodeMinR[n.id] = Math.min(nodeMin[i], Hprev[i]);
  });
  return {
    ok: true,
    dt,
    steps,
    reaches: sel.N.reduce((s, v) => s + v, 0),
    maxAdjust: sel.err,
    grid: gridInfo(sel, openPipes, livePipes.length, waveF),
    pipeAdjust,
    balance,
    ...(sel.rounded ? { rounded: { pipes: sel.rounded.filter(Boolean).length, worst: sel.round ?? 0 } } : {}),
    ...(levels.some(Boolean) ? { stores: Object.fromEntries(levels.flatMap((l, i) => (l ? [[nodes[i].id, { lowest: l.lowest, highest: l.highest, spilled: l.spilled, ...(l.emptyAt >= 0 ? { emptyAt: l.emptyAt } : {}) }]] : []))) } : {}),
    ...(tops.some(Boolean) ? { inlets: Object.fromEntries(tops.flatMap((t, i) => (t ? [[nodes[i].id, { maxAir: t.maxAir }]] : []))) } : {}),
    times,
    nodeHead,
    frameSamples,
    frameHeads,
    frameFlows,
    envelopes: [...pipes.map((p) => p.env), ...rigidEnv.map((r) => r.env)],
    rigidPipes: rigidPipes.map((p) => p.id),
    nodeMax: nodeMaxR,
    nodeMin: nodeMinR,
    vessels: vesselOut,
    tanks: tankOut,
    savs: savOut,
    reliefs: reliefOut,
    pumps: pumpOut,
    airValves: airOut,
    valves: valveOut,
    checkValves: cvOut,
    outlets: outletOut, ...(carried ? { carried } : {}),
    slams, ...(acted.length ? { acted } : {}), ...(elements.some((e) => e.kind === 'pump' && e.rest !== undefined) ? { stopped: { passed: stoppedPass, ...(elements.some((e) => e.kind === 'pump' && e.since !== undefined && tNow - e.since > Math.max(10, 0.3 * (tNow - firstShut))) ? { fed: true } : {}) } } : {}),
    steady: { heads: Object.fromEntries(steady.heads), flows: Object.fromEntries([...steady.flows, ...steady0.flows]), ...(steady.running?.size ? { running: Object.fromEntries(steady.running) } : {}) },
    warnings,
    runtimeMs: performance.now() - t0,
    settle: { swingOpen: swingOpen(), airLeaving: ((d: number) => (d < 0 && drainsAfterStop(net).length ? 0 : Math.abs(d)))(air90 - airv.reduce((sum, a) => sum + (a ? a.V : 0), 0)), tLastExtreme, tLastDevice, airLeft: airv.reduce((sum, a) => sum + (a ? a.V : 0), 0), maxAir: airv.reduce((m, a) => Math.max(m, a ? a.maxAir : 0), 0), duration: tEnd , ...(watch ? { watch: watch.report(tEnd, stopped) } : {}) },
  };
}

/** Why a run is too short to trust (empty = long enough): the extremes were still growing near the end, a vessel or
 *  tank had not finished its swing, or air was still being expelled at an air valve. */
export function runTooShort(r: TransientResult): string[] {
  const s = r.settle;
  if (!s) return [];
  if (s.watch) return [...s.watch.pending, ...s.watch.beyond];
  const out: string[] = [];
  const late = 0.75 * s.duration;
  if (s.tLastExtreme > late) out.push(`the highest or lowest pressure was still growing at ${s.tLastExtreme.toFixed(0)} s`);
  if (s.tLastDevice > late) out.push(`a vessel or tank was still reaching new levels at ${s.tLastDevice.toFixed(0)} s`);
  if (s.swingOpen) out.push(`${s.swingOpen === 1 ? 'a vessel or tank had' : `${s.swingOpen} vessels or tanks had`} not swung back yet`);
  // air in the pipe matters while it is still moving in or out (a pocket held behind a closed valve does not change)
  if (s.airLeft > Math.max(1e-3, 0.02 * s.maxAir) && (s.airLeaving === undefined || s.airLeaving > Math.max(1e-4, 0.01 * s.maxAir))) out.push(`${(s.airLeft * 1000).toFixed(0)} L of air was still in the pipe`);
  return out;
}

/** Run, and lengthen the run (doubling, up to `maxDuration`) until it is long enough: the slow parts of a surge (an air
 *  pocket expelled through a small orifice, a vessel's return swing, a surge tank's oscillation) can bring the
 *  lowest or highest pressure long after the first waves. The result says by how much the run was lengthened. */
export function runSettled(net: Network, opt: RunOptions = {}, o: { maxDuration?: number; maxRuntimeMs?: number } = {}): TransientResult {
  const r = settledOnce(net, opt, o);
  return bothWays(net, opt, r) ? worseWay(r, settledOnce(net, { ...opt, stay: true }, o)) : r;
}
/** Whether this run has to be made again with the stopped pumps kept shut: where water did go through them for a while. Where it
 *  goes on by gravity, a valve that stayed shut would only cut the supply, which is another question. */
export const bothWays = (net: Network, opt: RunOptions, r: TransientResult) => opt.stay === undefined && (net.settings.stoppedPump ?? 'both') === 'both' && (r.stopped?.passed ?? 0) > 1e-3 && !r.stopped!.fed;
function settledOnce(net: Network, opt: RunOptions, o: { maxDuration?: number; maxRuntimeMs?: number }): TransientResult {
  const maxMs = o.maxRuntimeMs ?? 60000, own = net.settings.duration;
  if (net.settings.engine === 'rigid') return runDoubled(net, opt, o);
  if (net.settings.runLength === 'fixed') { // exactly the length asked for; the result still says whether it was enough
    const r = runTransient(net, { ...opt, observe: true }), why = runTooShort(r);
    if (why.length) r.warnings.unshift(`The run may be too short: ${why.join(' and ')}. Let the program choose the length in Run Setup, or lengthen it.`);
    return r;
  }
  const max = Math.max(own, o.maxDuration ?? net.settings.maxDuration ?? 3600);
  // a large model: how long the run has to be is found with a coarser step, which follows the slow devices just as well; the
  // run itself then goes a third past the last change of the extremes
  if (!opt.exact && !opt.fixedDt) {
    const g = gridOf(net, opt), ms = (g.points * (own / g.dt)) / 12500;
    if (ms > 0.1 * maxMs) {
      const c = runTransient(net, { ...opt, envelopeOnly: true, fixedDt: 3 * g.dt, until: { min: own, max, ms: maxMs } }), w = c.settle!.watch!;
      const D = Math.ceil((w.pending.length ? w.at : Math.min(w.at, Math.max(own, w.calm * 1.35 + 5))) / 5 - 1e-9) * 5;
      // one of many runs of a search, with a time of its own: the coarser one answers; what is chosen in the end is run in full
      if (c.ok && opt.envelopeOnly && o.maxRuntimeMs && (g.points * (D / g.dt)) / 12500 > o.maxRuntimeMs) { if (w.pending.length) c.warnings.unshift(`The run may still be too short at ${Math.round(w.at)} s: ${w.pending.join('; ')}. Allow a longer run in Run Setup.`); return c; }
      if (c.ok && w.at > own + 1) {
        const r = runTransient({ ...net, settings: { ...net.settings, duration: D } }, { ...opt, observe: true });
        r.settle!.watch = w; r.runtimeMs += c.runtimeMs;
        if (w.beyond.length && !w.pending.length) r.warnings.unshift(`Not simulated, because it comes after the longest run allowed (${max} s): ${w.beyond.join('; ')}.`);
        r.warnings.unshift(w.pending.length ? `The run may still be too short at ${Math.round(D)} s: ${w.pending.join('; ')}. Allow a longer run in Run Setup.` : `Run lengthened from ${own} s to ${Math.round(w.at)} s: ${w.seen.length ? w.seen.slice(-3).join('; ') : 'the pressures had not settled'}.${D < w.at - 1 ? ` The time after ${D} s, in which the extremes no longer change, was followed with a coarser step.` : ''}`);
        return r;
      }
    }
  }
  const s = runTransient(net, { ...opt, envelopeOnly: true, until: { min: own, max, ms: maxMs } }), w = s.settle!.watch!;
  const D = opt.envelopeOnly ? w.at : Math.max(own, Math.ceil((w.at + 1e-9) / 5) * 5);
  // the run that is shown: the same calculation with its frames kept
  const r = opt.envelopeOnly ? s : runTransient({ ...net, settings: { ...net.settings, duration: D } }, opt);
  if (r !== s) { r.settle!.watch = w; r.runtimeMs += s.runtimeMs; }
  if (w.beyond.length && !w.pending.length) r.warnings.unshift(`Not simulated, because it comes after the longest run allowed (${max} s): ${w.beyond.join('; ')}.`);
  if (w.pending.length) r.warnings.unshift(`The run may still be too short at ${Math.round(D)} s: ${w.pending.join('; ')}. Allow a longer run in Run Setup.`);
  else if (D > own + 1) r.warnings.unshift(`Run lengthened from ${own} s to ${Math.round(D)} s: ${w.seen.length ? w.seen.slice(-3).join('; ') : 'the pressures had not settled'}.`);
  return r;
}

/** The older rule, for the rigid-column engine: double the length until the extremes stop growing. */
function runDoubled(net: Network, opt: RunOptions, o: { maxDuration?: number; maxRuntimeMs?: number }): TransientResult {
  const maxD = o.maxDuration ?? 1800, maxMs = o.maxRuntimeMs ?? 60000;
  let D = net.settings.duration, spent = 0;
  let r = runTransient(net, opt);
  spent += r.runtimeMs;
  let why = runTooShort(r);
  const first = why.slice();
  while (why.length && D < maxD) {
    // next length: double it; when air is still leaving at a steady rate, go straight to when it should be gone
    let next = Math.min(maxD, D * 2);
    const st = r.settle;
    if (st?.airLeaving && st.airLeft > Math.max(1e-3, 0.02 * st.maxAir)) {
      const rate = st.airLeaving / (0.1 * st.duration);
      next = Math.min(maxD, Math.max(next, Math.ceil((st.duration + (1.25 * st.airLeft) / rate) / 60) * 60));
    }
    const cost = (d: number) => 1.1 * r.runtimeMs * (d / D);
    if (spent + cost(next) > maxMs) next = Math.min(maxD, D * 2);
    if (spent + cost(next) > maxMs) break;
    D = next;
    r = runTransient({ ...net, settings: { ...net.settings, duration: D } }, opt);
    spent += r.runtimeMs;
    why = runTooShort(r);
  }
  if (D > net.settings.duration) r.warnings.unshift(`Run lengthened from ${net.settings.duration} s to ${D} s because ${first.join(' and ')}. Set this length in Run Setup to keep it.`);
  if (why.length) r.warnings.unshift(`The run may still be too short: ${why.join(' and ')}. Lengthen it in Run Setup.`);
  return r;
}

/** Change of reservoir head from its steady level at time t. Starts at zero, so the steady state is unchanged. */
export function schedHead(s: import('./types').HeadSchedule, t: number): number {
  if (s.mode === 'sine') {
    const T = Math.max(s.period ?? 10, 1e-6);
    const ph = ((s.phase ?? 0) * Math.PI) / 180;
    return (s.amplitude ?? 0) * (Math.sin((2 * Math.PI * t) / T + ph) - Math.sin(ph));
  }
  const tb = s.table ?? [];
  if (!tb.length) return 0;
  if (t <= tb[0][0]) return tb[0][1];
  for (let k = 1; k < tb.length; k++) if (t <= tb[k][0]) { const [t0, h0] = tb[k - 1], [t1, h1] = tb[k]; return h0 + ((h1 - h0) * (t - t0)) / Math.max(t1 - t0, 1e-12); }
  return tb[tb.length - 1][1];
}

/** The model with a run length of at least `d` seconds (none: unchanged). */
export const withDuration = (net: Network, d: number | undefined): Network => (d && d > net.settings.duration ? { ...net, settings: { ...net.settings, duration: d } } : net);
