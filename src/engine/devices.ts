// Surge protection device physics, kept free of the time loop so each relation can be tested on its own.
import { G, HB, RHO, type AirValve, type CheckValveSpec, type MotorStart, type ReliefValve, type SurgeAnticipationValve, type SurgeVessel, type TurbineCharacteristic } from './types';

export const RAIR = 287.1; // J/(kg·K)
export const TAIR = 293.15; // K
export const CD_AIR = 0.6;
/** Density of "normal" air (0 °C, 101.325 kPa), for manufacturer curves in Nm³/h. */
export const RHO_NORMAL = 1.293;

// ── tank geometry ───────────────────────────────────────────────────────
export interface VesselGeometry {
  shape: 'vertical' | 'horizontal' | 'sphere';
  /** Internal diameter, m. */
  D: number;
  /** Vertical: height; horizontal: length; sphere: = D. */
  L: number;
  /** Total internal height, m. */
  height: number;
  volume: number;
}

export function vesselGeometry(v: Pick<SurgeVessel, 'volume' | 'shape' | 'diameter'>): VesselGeometry {
  const V = v.volume;
  const shape = v.shape ?? 'vertical';
  if (shape === 'sphere') {
    const D = Math.cbrt((6 * V) / Math.PI);
    return { shape, D, L: D, height: D, volume: V };
  }
  const D = v.diameter && v.diameter > 0 ? v.diameter : shape === 'vertical' ? Math.cbrt((2 * V) / Math.PI) : Math.cbrt((4 * V) / (3 * Math.PI));
  const L = V / ((Math.PI / 4) * D * D);
  return { shape, D, L, height: shape === 'vertical' ? L : D, volume: V };
}

/** Water volume (m³) for a water depth h (m) above the tank bottom. */
export function waterVolumeAt(g: VesselGeometry, h: number): number {
  const hh = Math.max(0, Math.min(g.height, h));
  const R = g.D / 2;
  if (g.shape === 'vertical') return (Math.PI / 4) * g.D * g.D * hh;
  if (g.shape === 'sphere') return (Math.PI * hh * hh * (3 * R - hh)) / 3;
  // horizontal cylinder: circular segment area × length
  const seg = R * R * Math.acos((R - hh) / R) - (R - hh) * Math.sqrt(Math.max(2 * R * hh - hh * hh, 0));
  return seg * g.L;
}

/** Water depth (m) above the tank bottom for a water volume Vw (m³). Inverse of waterVolumeAt. */
export function waterDepthOf(g: VesselGeometry, Vw: number): number {
  if (Vw <= 0) return 0;
  if (Vw >= g.volume) return g.height;
  if (g.shape === 'vertical') return Vw / ((Math.PI / 4) * g.D * g.D);
  let lo = 0, hi = g.height;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (waterVolumeAt(g, mid) < Vw) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Compression chamber of a dipping-tube tank: the space around the tube, from its lower end to the top of the tank. */
export function dipChamber(g: VesselGeometry, tube: { length: number; diameter: number }): number {
  const L = Math.min(Math.max(tube.length, 0), g.height);
  return Math.max(g.volume - waterVolumeAt(g, g.height - L) - (Math.PI / 4) * tube.diameter ** 2 * L, 1e-6);
}

/** Air trapped above the lower end of a dipping tube when the tank fills: the space `chamber` at atmospheric pressure,
 *  compressed (slowly, isothermal) to the operating pressure. */
export function dippingTubeGas(V: number, chamber: number, headAt: (Vg: number) => number, atm = HB): number {
  let Vg = chamber * 0.2;
  for (let k = 0; k < 60; k++) {
    const p0 = headAt(Vg);
    const next = p0 > atm ? Math.min((chamber * atm) / p0, V * 0.98) : chamber;
    if (Math.abs(next - Vg) < 1e-10 * V) { Vg = next; break; }
    Vg = 0.5 * (Vg + next);
  }
  return Vg;
}

/** Initial gas volume of a bladder tank from its pre-charge (isothermal charging: p_pre·V = p0·Vg).
 *  `headAt(Vg)` gives the absolute gas head at the operating point for a gas volume (it depends on the water level). */
export function prechargeGas(V: number, prechargeHead: number, headAt: (Vg: number) => number): { gas: number; holdsWater: boolean } {
  const pre = prechargeHead + HB;
  let Vg = V * 0.5;
  for (let k = 0; k < 50; k++) {
    const p0 = headAt(Vg);
    if (!(p0 > 0)) return { gas: V, holdsWater: false };
    const next = Math.min(V, (V * pre) / p0);
    if (Math.abs(next - Vg) < 1e-12 * V) { Vg = next; break; }
    Vg = next;
  }
  return { gas: Vg, holdsWater: Vg < V * 0.999 };
}

// ── air valves ─────────────────────────────────────────────────────────
const area = (d: number) => (Math.PI / 4) * d * d;
const pAtm = () => RHO * G * HB;

/** Isentropic orifice mass flow (kg/s) from upstream absolute pressure pu to downstream pd (pu > pd). */
export function orificeMassFlow(cdA: number, pu: number, pd: number): number {
  if (pu <= pd || cdA <= 0) return 0;
  const r = pd / pu;
  if (r > 0.528) return cdA * pu * Math.sqrt((7 / (RAIR * TAIR)) * Math.max(r ** 1.4286 - r ** 1.714, 0));
  return (cdA * 0.686 * pu) / Math.sqrt(RAIR * TAIR);
}

/** Linear interpolation in a manufacturer curve [kPa, Nm³/h] → kg/s. Beyond the last point the flow follows √Δp. */
export function curveMassFlow(curve: [number, number][] | undefined, dpKPa: number): number {
  if (!curve || curve.length === 0 || dpKPa <= 0) return 0;
  const pts = [...curve].filter((p) => p[0] >= 0 && p[1] >= 0).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return 0;
  // no pressure difference, no flow: a curve read off a chart that starts above zero rises to that value over the first hair of
  // pressure (a jump would let the valve pass air without a pressure to drive it)
  const all: [number, number][] = pts[0][0] > 0 ? [[0, 0], ...pts] : pts[0][1] > 0 ? [[0, 0], [0.02 * (pts[1]?.[0] ?? 1), pts[0][1]], ...pts.slice(1)] : pts;
  let q: number;
  const last = all[all.length - 1];
  if (dpKPa >= last[0]) q = last[0] > 0 ? last[1] * Math.sqrt(dpKPa / last[0]) : last[1];
  else {
    let k = 1;
    while (all[k][0] < dpKPa) k++;
    const [x0, y0] = all[k - 1], [x1, y1] = all[k];
    q = y0 + ((y1 - y0) * (dpKPa - x0)) / (x1 - x0 || 1);
  }
  return (q * RHO_NORMAL) / 3600;
}

export interface AirValveModel {
  type: NonNullable<AirValve['type']>;
  cdAin: number;
  cdAout: number;
  cdAsmall: number;
  switchP: number; // overpressure (Pa) where a three-stage valve changes to its small orifice
  switchV?: number; // or the volume of air (m³) below which it does
  inCurve?: [number, number][];
  outCurve?: [number, number][];
  slamCurve?: [number, number][];
}

export function airValveModel(a: AirValve): AirValveModel {
  const type = a.type ?? 'double';
  const cdIn = a.cdIn ?? CD_AIR, cdOut = a.cdOut ?? CD_AIR;
  const small = a.smallDiameter ?? (type === 'threeStage' || type === 'releaseOnly' ? Math.max(a.outDiameter / 10, 0.002) : 0);
  return {
    type,
    cdAin: type === 'releaseOnly' ? 0 : cdIn * area(a.inDiameter),
    cdAout: type === 'vacuumBreaker' || type === 'releaseOnly' ? 0 : cdOut * area(a.outDiameter),
    cdAsmall: type === 'vacuumBreaker' ? 0 : cdOut * area(small),
    switchP: RHO * G * (a.switchHead ?? 0.3), ...(a.switchVolume ? { switchV: a.switchVolume } : {}),
    inCurve: a.inCurve,
    outCurve: a.outCurve,
    slamCurve: a.slamCurve,
  };
}

/** Air mass flow into the pipe (kg/s, negative = out) at absolute pipe pressure p (Pa), with m kg of air inside. */
export function airValveMassRate(m: AirValveModel, p: number, airMass: number): number {
  const pa = pAtm();
  if (p < pa) {
    if (m.type === 'curve') return curveMassFlow(m.inCurve, (pa - p) / 1000);
    return orificeMassFlow(m.cdAin, pa, p);
  }
  if (airMass <= 0) return 0;
  const late = m.switchV !== undefined ? (airMass * RAIR * TAIR) / p < m.switchV : p - pa > m.switchP; // the last air goes slowly
  if (m.type === 'curve') return -curveMassFlow(m.slamCurve && late ? m.slamCurve : m.outCurve, (p - pa) / 1000);
  let cdA: number;
  if (m.type === 'threeStage') cdA = late ? m.cdAsmall : m.cdAout;
  else if (m.type === 'releaseOnly') cdA = m.cdAsmall;
  else cdA = m.cdAout + m.cdAsmall;
  return -orificeMassFlow(cdA, p, pa);
}

/** Flow curve of an orifice valve in manufacturer form (for comparison or to start a curve). */
export function orificeCurve(cdA: number, inflow: boolean, dps = [0, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90]): [number, number][] {
  const pa = pAtm();
  return dps.map((dp) => {
    const kg = inflow ? orificeMassFlow(cdA, pa, Math.max(pa - dp * 1000, 1)) : orificeMassFlow(cdA, pa + dp * 1000, pa);
    return [dp, (kg * 3600) / RHO_NORMAL] as [number, number];
  });
}

// ── relief valve ───────────────────────────────────────────────────────
/** Relief valve discharge (m³/s) at pressure head p (m). */
/** Flow area of a valve to the open air at a share of its stroke: by its curve, or in proportion. */
export const shareOf = (curve: [number, number][] | undefined, s: number) => (curve && curve.length > 1 ? Math.max(0, Math.min(1, interpTable(curve, s))) : s);
export function reliefFlow(r: ReliefValve, p: number, lift = reliefLift(r, p)): number {
  if (lift <= 0) return 0;
  if (r.diameter && r.diameter > 0) return (r.cd ?? 0.7) * area(r.diameter) * shareOf(r.lawCurve, lift) * Math.sqrt(2 * G * Math.max(p - (r.backHead ?? 0), 0));
  return lift * r.capacity * Math.sqrt(Math.max(p - r.setHead, 0) / 10);
}
/** Lift (0-1) of a relief valve at pressure head p. With the lift it had, `was`, and the time gone by since, dt, it moves no faster
 *  than its strokes allow and keeps its lift down to the closing pressure. The lift never falls as p rises, so the pressure
 *  and the lift of one time step can be found together, without hunting. */
export function reliefLift(r: ReliefValve, p: number, was = 0, dt = Infinity): number {
  const sized = !!r.diameter && r.diameter > 0, acc = r.accumulation && r.accumulation > 0 ? r.accumulation : Math.max(0.1 * r.setHead, 0.5);
  let to = p <= r.setHead ? 0 : sized ? Math.min(1, (p - r.setHead) / acc) : 1;
  if (sized && was > 0 && r.closeHead !== undefined && r.closeHead < r.setHead) { const seat = Math.min(0.5, 0.1 * acc); to = Math.max(to, was * Math.min(1, Math.max(0, (p - r.closeHead + seat) / seat))); }
  return Math.min(was + (r.openTime ? dt / r.openTime : Infinity), Math.max(to, was - (r.closeTime ? dt / r.closeTime : Infinity)));
}

// ── surge anticipation valve ──────────────────────────────────────────
/** What a surge anticipation valve remembers from one time step to the next. */
export interface SavState { open: number; /** When low pressure opened it, or -1. */ since: number; /** Low pressure may open it. */ armed: boolean; high: boolean; opened: number; /** The pressure has come back above the low set point (closeOn 'pressure'). */ back?: boolean }
/** Moves the valve on over the step that ends at t + dt, after the pressure head p at time t. */
export function savStep(v: SurgeAnticipationValve, s: SavState, p: number, t: number, dt: number): void {
  const to = Math.max(v.openTime, 1e-6), tc = Math.max(v.closeTime, 1e-6), stay = to + Math.max(v.holdTime, 0), high = (v.highSet ?? 0) > 0 && p > v.highSet!;
  const byP = v.closeOn === 'pressure';
  if (byP && s.since >= 0 && p >= v.lowSet) s.back = true; // also while it is still opening
  if (s.since >= 0 && (byP ? s.back : t - s.since >= stay) && s.open <= 1e-9) { s.since = -1; s.back = false; } // shut again
  if (s.since < 0 && !s.armed && s.open <= 1e-9 && v.again !== 'never' && (v.again !== 'recovered' || p >= v.lowSet)) s.armed = true;
  if (s.since < 0 && s.armed && p < v.lowSet) { s.since = t; s.armed = false; s.opened++; }
  if (high && !s.high && s.open <= 1e-9 && s.since < 0) s.opened++;
  s.high = high;
  // the part of the step in which it still opens, then the part in which it closes
  const up = high ? dt : s.since >= 0 ? (byP ? (s.back ? 0 : dt) : Math.min(dt, Math.max(0, s.since + stay - t))) : 0;
  s.open = Math.max(0, Math.min(1, s.open + up / to) - (dt - up) / tc);
}
/** Opening fraction (0–1) of a surge anticipation valve, t seconds after it was triggered. */
export function savOpening(s: { openTime: number; holdTime: number; closeTime: number }, t: number): number {
  if (t < 0) return 0;
  const to = Math.max(s.openTime, 1e-6), th = Math.max(s.holdTime, 0), tc = Math.max(s.closeTime, 1e-6);
  if (t < to) return t / to;
  if (t < to + th) return 1;
  if (t < to + th + tc) return 1 - (t - to - th) / tc;
  return 0;
}

/** Bracketed safeguarded Newton for a decreasing function f on [lo, hi]. Returns the root (or the bound). */
export function solveDecreasing(f: (x: number) => number, lo: number, hi: number, guess: number): number {
  let x = guess > lo && guess < hi ? guess : (lo + hi) / 2, flo = 1;
  // the answer is nearly always close to the guess: bracket it from there outwards, and only then try the far ends
  const f0 = f(x); if (Math.abs(f0) < 1e-11) return x;
  const L = lo, H = hi; let w = 1e-3 * Math.max(1, Math.abs(x)), closed = false;
  for (let k = 0; k < 9 && !closed; k++, w *= 6) { const y = f0 > 0 ? Math.min(x + w, H) : Math.max(x - w, L), fy = f(y); if (f0 > 0) { if (fy <= 0) { hi = y; closed = true; } else { lo = y; if (y >= H) return H; } } else if (fy >= 0) { lo = y; closed = true; } else { hi = y; if (y <= L) return L; } }
  if (closed) { if (f0 > 0) lo = Math.max(lo, x); else hi = Math.min(hi, x); if (!(x > lo && x < hi)) x = (lo + hi) / 2; }
  else { if (f(lo) <= 0) return lo; if (f(hi) >= 0) return hi; if (!(x > lo && x < hi)) x = (lo + hi) / 2; }
  for (let k = 0; k < 80; k++) {
    const fx = f(x);
    if (Math.abs(fx) < 1e-11) break;
    if (fx > 0) { lo = x; flo = fx; } else hi = x;
    const h = 1e-7 * Math.max(1, Math.abs(x));
    const d = (f(x + h) - fx) / h;
    let xn = d < 0 ? x - fx / d : (lo + hi) / 2;
    if (!(xn > lo && xn < hi)) xn = (lo + hi) / 2;
    if (Math.abs(xn - x) < 1e-13 * Math.max(1, Math.abs(x))) { x = xn; break; }
    x = xn;
  }
  void flo;
  return x;
}

// ── valve characteristics ───────────────────────────────────────────────
/** Relative flow area (= Cv / Cv fully open) at 0, 10, … 100 % stroke. Gate: the standard gate-valve loss table
 *  used by TSNet and textbooks. The others are typical inherent curves; use the manufacturer's curve when known. */
export const VALVE_CURVES: Record<'gate' | 'globe' | 'ball' | 'butterfly' | 'needle', number[]> = {
  gate: [0, 0.0167, 0.0313, 0.0556, 0.1, 0.17, 0.333, 0.625, 1.25, 2.5, 5].map((v) => Math.sqrt(v / 5)),
  globe: [0, 0.12, 0.22, 0.33, 0.43, 0.53, 0.63, 0.73, 0.82, 0.91, 1],
  ball: [0, 0.01, 0.03, 0.06, 0.11, 0.18, 0.28, 0.42, 0.6, 0.8, 1],
  butterfly: [0, 0.018, 0.05, 0.1, 0.17, 0.26, 0.4, 0.57, 0.75, 0.92, 1],
  needle: [0, 0.12, 0.24, 0.35, 0.46, 0.56, 0.66, 0.75, 0.84, 0.92, 1],
};

/** Piecewise-linear interpolation in a [x, y] table (clamped at the ends). */
export function interpTable(tab: [number, number][], x: number): number {
  if (!tab.length) return 0;
  const t = [...tab].sort((a, b) => a[0] - b[0]);
  if (x <= t[0][0]) return t[0][1];
  for (let k = 1; k < t.length; k++)
    if (x <= t[k][0]) return t[k - 1][1] + ((t[k][1] - t[k - 1][1]) * (x - t[k - 1][0])) / Math.max(t[k][0] - t[k - 1][0], 1e-12);
  return t[t.length - 1][1];
}

/** Relative flow area of a valve at a stroke (0 closed … 1 open). */
export function valveArea(v: { law?: string; lawCurve?: [number, number][] }, stroke: number): number {
  const s = Math.max(0, Math.min(1, stroke));
  if (!v.law || v.law === 'area') return s;
  if (v.law === 'curve') return v.lawCurve && v.lawCurve.length >= 2 ? Math.max(0, Math.min(1, interpTable(v.lawCurve, s))) : s;
  const tab = VALVE_CURVES[v.law as keyof typeof VALVE_CURVES];
  if (!tab) return s;
  if (v.law === 'gate') {
    // interpolate 1/K (as the gate table is defined), then take the root
    const x = s * 10, i = Math.min(9, Math.floor(x));
    const a = tab[i] ** 2, b = tab[i + 1] ** 2;
    return Math.sqrt(a + (b - a) * (x - i));
  }
  const x = s * 10, i = Math.min(9, Math.floor(x));
  return tab[i] + (tab[i + 1] - tab[i]) * (x - i);
}

// ── control valves ──────────────────────────────────────────────────────
/** Relative area a control valve needs so that, with flow Q, the head drop across it is dH:
 *  loss kq·Q²/a² = dH. Returns 1 (fully open) when the set point cannot be reached. */
export function controlArea(kq: number, Q: number, dH: number): number {
  if (dH <= 0) return 1;
  if (Q <= 0) return 0;
  return Math.min(1, Math.sqrt((kq * Q * Q) / dH));
}

// ── check valves ────────────────────────────────────────────────────────
/** Reverse velocity at which a check valve closes, from its dynamic characteristic (deceleration → velocity). */
/** A check valve that follows the flow without a lag: no reverse flow, no slam. */
export function shutsAtOnce(s?: CheckValveSpec): boolean {
  return !s || (!s.openTime && (s.mode === 'ideal' || (s.mode === 'delay' && !s.delay && !s.closeTime)));
}
/** Reverse velocity at closure from the maker's curve. */
export function dynamicReverseVelocity(curve: [number, number][] | undefined, decel: number): number {
  if (!curve || !curve.length) return 0;
  return Math.max(0, interpTable(curve, Math.max(decel, 0)));
}

// ── discharge to atmosphere ─────────────────────────────────────────────
/** Opening (0–1) of an outlet that started opening at tOpen (−1 = not yet). */
export function outletOpening(openTime: number | undefined, tOpen: number, t: number): number {
  if (tOpen < 0 || t < tOpen) return 0;
  const T = openTime ?? 0;
  return T <= 0 ? 1 : Math.min(1, (t - tOpen) / T);
}

/** Flow through an outlet that is open to a share, m³/s, at a pressure head p, m. */
export const outletShare = (o: { closes?: boolean; openTime?: number }, tOpen: number, t: number) => (o.closes ? 1 - outletOpening(o.openTime, tOpen, t) : outletOpening(o.openTime, tOpen, t));
export const outletFlow = (o: { diameter: number; cd?: number; curve?: [number, number][] }, open: number, p: number) => (p <= 0 || open <= 0 ? 0 : open * (o.curve && o.curve.length > 1 ? Math.max(0, interpTable(o.curve, p)) : (o.cd ?? 0.6) * area(o.diameter) * Math.sqrt(2 * G * p)));

/** Typical design-B induction motor torque–speed curve (torque / full-load torque against speed / rated speed). */
export const DEFAULT_MOTOR_CURVE: [number, number][] = [[0, 1.5], [0.2, 1.4], [0.4, 1.35], [0.6, 1.5], [0.75, 1.9], [0.85, 2.3], [0.92, 2.1], [0.97, 1.5], [1, 1], [1.03, 0]];

/** Motor torque (N·m) at speed fraction α, t seconds after the start command. */
export function motorTorque(m: MotorStart, ratedTorque: number, alpha: number, t: number): number {
  const curve = m.curve && m.curve.length >= 2 ? m.curve : DEFAULT_MOTOR_CURVE;
  const a = Math.max(alpha, 0);
  let T = a > curve[curve.length - 1][0] ? curve[curve.length - 1][1] - (a - curve[curve.length - 1][0]) * 30 : interpTable(curve, a);
  if (m.starter === 'starDelta' && a < (m.switchSpeed ?? 0.8)) T /= 3; // star: voltage / √3, torque / 3
  if (m.starter === 'soft') { const v0 = m.softInitial ?? 0.35, Tr = Math.max(m.softRamp ?? 10, 1e-3); const v = Math.min(1, v0 + ((1 - v0) * Math.max(t, 0)) / Tr); T *= v * v; }
  return T * (m.ratedTorque ?? ratedTorque);
}

/** Turbine runner at unit speed ν (×rated): flow factor (Q/Q_r at rated gate and head) and efficiency factor
 *  (η/η_r). Typical shapes: low specific speed Francis — the flow falls as the speed rises (it chokes towards
 *  runaway); high specific speed Francis — almost constant; Kaplan — the flow rises; Pelton — the jet flow does not
 *  depend on the speed. The efficiency is parabolic, zero at runaway. */
export function turbineFactors(c: TurbineCharacteristic, nu: number): { flow: number; eff: number } {
  if (c.kind === 'table' && c.table && c.table.length >= 2) {
    const t = [...c.table].sort((a, b) => a[0] - b[0]);
    return { flow: Math.max(interpTable(t.map((r) => [r[0], r[1]]), nu), 0.02), eff: Math.max(interpTable(t.map((r) => [r[0], r[2]]), nu), 0) };
  }
  const slope = { francisLow: -0.45, francisHigh: -0.1, kaplan: 0.35, pelton: 0, table: 0 }[c.kind];
  const run = c.runaway ?? { francisLow: 1.75, francisHigh: 1.9, kaplan: 2.5, pelton: 1.85, table: 1.8 }[c.kind];
  const x = (nu - 1) / Math.max(run - 1, 0.05);
  return { flow: Math.max(1 + slope * (nu - 1), 0.05), eff: Math.max(1 - x * x, nu > run ? -0.5 * (nu - run) : 0) };
}
