// Shared hydraulic relations: friction, pump curves, valve losses.
import { RADIAL_WB, RADIAL_WH } from './radial';
import { G, NU, RHO, area, type Friction, type Pipe, type Pump, type Valve } from './types';


/** Darcy friction factor: laminar 64/Re, Swamee–Jain turbulent, blended through transition. */
export function darcyF(q: number, d: number, epsMm: number): number {
  const v = Math.abs(q) / area(d);
  const re = Math.max((v * d) / NU, 1);
  const lam = 64 / re;
  const rr = epsMm / 1000 / d;
  const turb = 0.25 / Math.log10(rr / 3.7 + 5.74 / Math.max(re, 4000) ** 0.9) ** 2;
  if (re <= 2000) return lam;
  if (re >= 4000) return turb;
  const w = (re - 2000) / 2000; // smooth blend so Newton never jumps
  return lam * (1 - w) + turb * w;
}

/** Equivalent Darcy f for a Hazen–Williams C at the given flow (so one transient engine serves both). */
export function hwF(q: number, d: number, c: number, length = 1): number {
  const qa = Math.max(Math.abs(q), 1e-6);
  const h = (10.67 * length * qa ** 1.852) / (c ** 1.852 * d ** 4.87);
  return (h * 2 * G * d * area(d) ** 2) / (length * qa * qa);
}

/** Darcy f of a full pipe for Manning's n: the slope is n²V²/R^(4/3) with R = D/4, so f does not depend on the flow. */
export function manningF(d: number, n: number): number {
  return (8 * G * n * n) / (d / 4) ** (1 / 3);
}

export function frictionF(p: Pipe, q: number, model: Friction): number {
  return (p.fScale ?? 1) * (model === 'MN' ? manningF(p.diameter, p.roughness) : model === 'HW' ? hwF(q, p.diameter, p.roughness) : darcyF(q, p.diameter, p.roughness));
}

/** Pipe head loss coefficient r in h = r·Q|Q| (friction + minor losses). */
export function pipeR(p: Pipe, q: number, model: Friction): number {
  const A = area(p.diameter);
  const f = frictionF(p, q, model);
  return (f * p.length) / (2 * G * p.diameter * A * A) + (p.minorLoss ?? 0) / (2 * G * A * A);
}

/** Index of the point of a head curve that stands for the duty: the only one, the second of up to three, and on a longer
 *  curve the one nearest to the best-efficiency flow (or, when that is not known, to three quarters of the largest flow). */
export function dutyIndex(pump: Pick<Pump, 'curve' | 'bepFlow'>): number {
  const c = pump.curve; if (c.length <= 3) return Math.min(1, c.length - 1);
  const q = pump.bepFlow ?? 0.75 * Math.max(...c.map((p) => p[0])); let k = 1;
  c.forEach((p, i) => { if (i > 0 && i < c.length - 1 && Math.abs(p[0] - q) < Math.abs(c[k][0] - q)) k = i; });
  return k;
}

/** Quadratic through the three curve points: H = a + bQ + cQ² at rated speed. */
export function pumpQuadratic(pump: Pump): { a: number; b: number; c: number } {
  let pts = [...pump.curve].sort((p1, p2) => p1[0] - p2[0]);
  if (pts.length > 3) pts = [pts[0], pts[dutyIndex({ curve: pts, bepFlow: pump.bepFlow })], pts[pts.length - 1]];
  if (pts.length === 1) {
    // single design point (EPANET style): shutoff 133 % of design head, max flow 200 % of design flow
    const [q, h] = pts[0];
    const a = 1.33334 * h;
    return { a, b: 0, c: -(a - h) / (q * q) };
  }
  const [[x0, y0], [x1, y1], [x2, y2]] = pts.length >= 3 ? pts : [pts[0], pts[1], [pts[1][0] * 1.5, pts[1][1] * 0.5]];
  const d = (x0 - x1) * (x0 - x2) * (x1 - x2);
  const c = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / d;
  const b = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / d;
  const a = (x1 * x2 * (x1 - x2) * y0 + x2 * x0 * (x2 - x0) * y1 + x0 * x1 * (x0 - x1) * y2) / d;
  return { a, b, c };
}

export interface PumpCurve {
  /** Head at rated speed for flow q (m³/s), with straight-line extension outside the curve. */
  h: (q: number) => number;
  /** dh/dq at rated speed. */
  dh: (q: number) => number;
  kind: 'power' | 'linear';
  /** End of the curve, m³/s, and the resistance of the impeller at rest, H = −locked·Q|Q|. */
  qHi?: number; locked?: number;
  /** Rated flow and head, the flow up to which the curve is known, and what it says there above the published characteristic there (shares of the rated head). */
  QR?: number; HR?: number; lift?: number; known?: number;
}

/**
 * Pump head curve exactly as EPANET interprets it: one design point → h = A − B q² (A = 1.333 h);
 * three points starting at zero flow → h = A − B q^C; any other point set → straight segments.
 * Outside the data the curve continues as a straight line with the end slope.
 */
export function pumpCurve(pump: Pump): PumpCurve {
  if (pump.power && pump.power > 0) {
    const k = (pump.power * 1000) / (RHO * G);
    return { h: (q) => k / Math.max(q, 1e-4), dh: (q) => -k / Math.max(q, 1e-4) ** 2, kind: 'power' };
  }
  const pts = [...pump.curve].sort((a, b) => a[0] - b[0]);
  let core: (q: number) => number;
  let kind: PumpCurve['kind'] = 'power';
  let qLo = 0, qHi: number;
  if (pts.length === 1) {
    const [q1, h1] = pts[0];
    const A = 1.33334 * h1, B = (A - h1) / (q1 * q1);
    core = (q) => A - B * q * q;
    qHi = 2 * q1;
  } else if (pts.length === 3 && pts[0][0] === 0 && pts[1][1] < pts[0][1] && pts[2][1] < pts[1][1]) {
    const [[, h0], [q1, h1], [q2, h2]] = pts;
    const C = Math.log((h0 - h2) / (h0 - h1)) / Math.log(q2 / q1);
    const B = (h0 - h1) / q1 ** C;
    core = (q) => h0 - B * Math.max(q, 0) ** C;
    qHi = q2;
  } else {
    kind = 'linear';
    qLo = pts[0][0];
    qHi = pts[pts.length - 1][0];
    core = (q) => {
      for (let i = 1; i < pts.length; i++) if (q <= pts[i][0]) return pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (q - pts[i - 1][0])) / (pts[i][0] - pts[i - 1][0] || 1e-12);
      return pts[pts.length - 1][1];
    };
  }
  const eps = Math.max(qHi, 1e-6) * 1e-4;
  const slopeHi = (core(qHi) - core(qHi - eps)) / eps;
  const slopeLo = kind === 'linear' && pts.length > 1 ? (pts[1][1] - pts[0][1]) / (pts[1][0] - pts[0][0] || 1e-12) : Math.min((core(qLo + eps) - core(qLo)) / eps, -1e-9);
  const h = (q: number) => (q > qHi ? core(qHi) + slopeHi * (q - qHi) : q < qLo ? core(qLo) + slopeLo * (q - qLo) : core(q));
  const dh = (q: number) => {
    if (q > qHi) return slopeHi;
    if (q < qLo) return slopeLo;
    const e = Math.max(Math.abs(q), qHi) * 1e-6;
    return (core(Math.min(q + e, qHi)) - core(Math.max(q - e, qLo))) / (Math.min(q + e, qHi) - Math.max(q - e, qLo));
  };
  // through an impeller at rest the head lost at the rated flow is 0.556 of the rated head (published complete characteristic of a
  // radial pump), and it scales with the pump
  const qr = pumpRatedQ(pump);
  const HR = Math.max(h(qr), 1e-3), known = fromOnePoint(pts) ?? qHi;
  return { h, dh, kind, qHi, known, QR: qr, HR, lift: h(known) / HR - radial(RADIAL_WH, known / qr, 1), locked: (REST_HEAD * Math.max(h(qr), 1e-3)) / Math.max(qr, 1e-9) ** 2 };
}

/** Published head or torque of a radial pump, as a share of the rated one, for flow and speed as shares of the rated ones. */
const radial = (tab: number[], v: number, a: number): number => { const x = ((Math.PI + Math.atan2(v, a)) / (2 * Math.PI)) * 88, k = Math.min(Math.floor(x), 87); return (a * a + v * v) * (tab[k] + (tab[k + 1] - tab[k]) * (x - k)); };

/** Homologous head at speed ratio α: H = α² h(Q/α). Beyond the end of its curve a slowing pump follows the published
 *  characteristic, joined to the end of its own curve, down to the resistance of the impeller at rest; at the speed it ran at
 *  before (`from`) the curve is the one of the steady state, so the change is made over the first fifth of the run-down. */
export function pumpHeadAt(c: PumpCurve, Q: number, alpha: number, from = 1): number {
  if (alpha < 1e-6) return -(c.locked ?? 50) * Q * Math.abs(Q);
  if (Q < 0 && c.locked) return alpha * alpha * c.h(0) + c.locked * Q * Q; // back through the impeller: its own head and its resistance stand against the water
  const own = alpha * alpha * c.h(Q / alpha); if (!(Q > alpha * (c.known ?? Infinity)) || alpha >= from || !c.QR) return own;
  const w = Math.min(1, (from - alpha) / (0.2 * from)); return (1 - w) * own + w * c.HR! * (radial(RADIAL_WH, Q / c.QR, alpha) + c.lift! * alpha * alpha);
}

/** Rated (best-efficiency) flow: the middle curve point, or the single design point. */
export function pumpRatedQ(pump: Pump): number {
  if (pump.bepFlow && pump.bepFlow > 0) return pump.bepFlow;
  const pts = [...pump.curve].sort((p1, p2) => p1[0] - p2[0]);
  return pts[dutyIndex({ curve: pts })][0];
}

export const omegaRated = (pump: Pump) => (2 * Math.PI * pump.speed) / 60;

/** Efficiency vs flow at rated speed: parabola peaking at the rated point. */
export function pumpEff(pump: Pump, q: number): number {
  const qr = pumpRatedQ(pump);
  const x = q / qr;
  return Math.max(0.05, pump.efficiency * (2 * x - x * x));
}

/** Published complete characteristic of a radial pump (specific speed 25 in SI units), as a share of the rated torque: the torque
 *  per α² at flow ratio x = v/α follows 0.43 + 0.94x − 0.372x² to within a few percent from shut-off to an impeller at rest. */
export const REST_TORQUE = 0.372, REST_HEAD = 0.556;

/**
 * Homologous torque T = ta·α² + tb·α·Q + tc·Q|Q| (N·m). It equals ρ g Q H / (η ω) at the rated point and follows the power of the
 * curve below it. Beyond it the water starts to drive the impeller: the torque falls, and turns round at about 2.8 times the rated
 * flow for the speed, so a pump that has lost its motor is kept turning by the water that still runs through it.
 */
/** The flow of the only point a curve was drawn from, when it is the usual one through a single duty point (4/3 of its head at no flow):
 *  what such a curve says beyond that point is not known from the pump. */
export function fromOnePoint(pts: [number, number][]): number | undefined {
  if (pts.length === 1) return pts[0][0]; if (pts.length !== 3 || pts[0][0] !== 0) return undefined;
  const [[, h0], [q, h], [q2, h2]] = pts; return Math.abs(h0 / h - 4 / 3) < 2e-3 && Math.abs(h2 / h - (4 - (q2 / q) ** 2) / 3) < 2e-3 ? q : undefined;
}
export interface PumpTorque { ta: number; tb: number; tc: number; /** Rated flow and torque of one pump. */ QR: number; TR: number }
export function pumpTorqueQuadratic(pump: Pump): PumpTorque {
  const curve = pumpCurve(pump), qr = pumpRatedQ(pump), w = omegaRated(pump);
  const T = (q: number) => (RHO * G * q * Math.max(curve.h(q), 0)) / (pumpEff(pump, q) * w);
  const Tr = Math.max(T(qr), 1e-9), S = REST_TORQUE;
  // T/Tr = P(1 − x) + (1 + S)x − S x², P (torque at shut-off) by least squares over the working range
  let num = 0, den = 0;
  for (let i = 1; i <= 24; i++) { const x = (1.2 * i) / 24; num += (1 - x) * (T(x * qr) / Tr - (1 + S) * x + S * x * x); den += (1 - x) ** 2; }
  const P = Math.min(Math.max(num / den, 0.1), 1.4);
  return { ta: Tr * P, tb: (Tr * (1 + S - P)) / qr, tc: (-Tr * S) / (qr * qr), QR: qr, TR: Tr };
}
/** Torque of one pump at any flow and a speed that is not backwards: the relation above up to the rated flow for the speed, which knows the
 *  pump's own power, and the published characteristic beyond it, where the water begins to drive the wheel. Both give the rated torque there. */
export function pumpTorqueAt(t: PumpTorque, q: number, a: number): number {
  if (!(q > t.QR * a) || a < 0) return t.ta * a * a + t.tb * a * q + t.tc * q * Math.abs(q);
  return t.TR * radial(RADIAL_WB, q / t.QR, a);
}

/** Thorley's correlations for pump and motor inertia (P in kW at rated duty, N in rpm), kg·m². */
export function estimateInertia(powerKW: number, rpm: number): number {
  const pumpI = 1.5e7 * (powerKW / rpm ** 3) ** 0.9556;
  const motorI = 118 * (powerKW / rpm) ** 1.48;
  return pumpI + motorI;
}

export function valveKv(v: Valve, opening: number): number {
  const A = area(v.diameter);
  const tau = Math.max(opening, 0);
  if (tau <= 0) return Infinity;
  return v.k0 / (2 * G * A * A * tau * tau);
}

/** Gaussian elimination with partial pivoting (small dense systems). */
export function solveDense(Ain: number[][], bin: number[]): number[] {
  const n = bin.length;
  const A = Ain.map((r) => r.slice());
  const b = bin.slice();
  // an unknown that nothing depends on (the head of a point closed in between shut valves) keeps its value instead of dividing by nothing
  const size = new Array(n).fill(0), loose = new Array(n).fill(false); for (const r of A) for (let j = 0; j < n; j++) size[j] = Math.max(size[j], Math.abs(r[j]));
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
    if (p !== k) {
      [A[k], A[p]] = [A[p], A[k]];
      [b[k], b[p]] = [b[p], b[k]];
    }
    if (!(Math.abs(A[k][k]) > 1e-14 * size[k])) { loose[k] = true; continue; }
    const piv = A[k][k];
    for (let i = k + 1; i < n; i++) {
      const f = A[i][k] / piv;
      if (f === 0) continue;
      for (let j = k; j < n; j++) A[i][j] -= f * A[k][j];
      b[i] -= f * b[k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = loose[i] ? 0 : s / A[i][i];
  }
  return x;
}

/** Four-quadrant pump model for one unit: head (m) and hydraulic torque (N·m) for any flow and speed ratio,
 *  including reverse flow (energy dissipation), reverse rotation (turbine) and the reverse pump zone.
 *  With Suter data: H = HR (α² + v²) WH(θ), T = TR (α² + v²) WB(θ), θ = atan2(α, v), v = Q/QR.
 *  Generic (no data): the pump's own curve in the normal zone, and the published complete characteristic of a radial pump in the
 *  others (RADIAL_WH, RADIAL_WB). Another wheel behaves differently there: use the manufacturer's Suter data for final design. */
export interface FourQ { head: (q: number, alpha: number, from?: number) => number; torque: (q: number, alpha: number) => number; HR: number; QR: number; TR: number; /** What the engineer has to know about the data. */ note?: string }

/** Tables of four-quadrant data measure the angle in different ways, all with WH = 0.5 at the duty: θ = atan(α/v) here, atan(v/α)
 *  elsewhere, each with or without 180° added. Read the wrong way, a pump at its duty jumps to another head as soon as its speed
 *  changes. The way that gives this pump's own curve back at rated speed is the right one. */
const SUTER_WAYS: { name: string; at: (deg: number) => number }[] = [
  { name: 'θ = atan(α/v)', at: (d) => d }, { name: 'θ = atan(v/α)', at: (d) => 90 - d },
  { name: 'θ = 180° + atan(v/α)', at: (d) => 270 - d }, { name: 'θ = 180° + atan(α/v)', at: (d) => d + 180 },
];
function suterWay(wh: (deg: number) => number, h: (v: number) => number): { way: (typeof SUTER_WAYS)[number]; off: number } {
  const V = [0, 0.25, 0.5, 0.75, 1], off = SUTER_WAYS.map((w) => V.reduce((s, v) => s + Math.abs((1 + v * v) * wh(w.at((Math.atan2(1, v) * 180) / Math.PI)) - h(v)), 0) / V.length);
  let k = 0; off.forEach((x, i) => { if (off[0] > 0.2 && x < 0.5 * off[k]) k = i; });
  return { way: SUTER_WAYS[k], off: off[k] };
}
export function fourQuadrant(pump: Pump): FourQ {
  const QR = pumpRatedQ(pump);
  const curve = pumpCurve(pump);
  const HR = Math.max(curve.h(QR), 1e-6);
  const wR = omegaRated(pump);
  const TR = (RHO * G * QR * HR) / (Math.max(pump.efficiency, 0.05) * wR);
  if (pump.fourQuadrant === 'suter' && pump.suter && pump.suter.theta.length >= 4) {
    const th = pump.suter.theta.map((d) => (d * Math.PI) / 180);
    const at = (arr: number[], x: number) => {
      let t = x % (2 * Math.PI); if (t < 0) t += 2 * Math.PI;
      for (let i = 1; i < th.length; i++) if (t <= th[i]) return arr[i - 1] + ((arr[i] - arr[i - 1]) * (t - th[i - 1])) / (th[i] - th[i - 1] || 1);
      // wrap from the last point to 360°
      const n = th.length - 1, span = 2 * Math.PI - th[n] + th[0];
      return arr[n] + ((arr[0] - arr[n]) * (t - th[n])) / (span || 1);
    };
    const RAD = Math.PI / 180, { way, off } = suterWay((d) => at(pump.suter!.wh, d * RAD), (v) => curve.h(v * QR) / HR), x = (a: number, v: number) => way.at(Math.atan2(a, v) / RAD) * RAD;
    return {
      HR, QR, TR,
      head: (q, a) => { const v = q / QR; const r2 = a * a + v * v; return r2 < 1e-12 ? 0 : HR * r2 * at(pump.suter!.wh, x(a, v)); },
      torque: (q, a) => { const v = q / QR; const r2 = a * a + v * v; return r2 < 1e-12 ? 0 : TR * r2 * at(pump.suter!.wb, x(a, v)); },
      ...(off > 0.2 ? { note: `its four-quadrant data does not give its own head curve back at rated speed (${(off * 100).toFixed(0)} % off on average). The surge results depend on it: check the data, or use the generic behaviour` }
        : way !== SUTER_WAYS[0] ? { note: `its four-quadrant data was read with ${way.name}, because only that gives the pump's own head curve back` } : {}),
    };
  }
  // generic: pumping forward the pump's own curve and torque hold, so that a pump at its duty stays there; with the water or the wheel
  // running backwards the published characteristic holds, drawn to the pump's own head and torque at no flow
  const tq = pumpTorqueQuadratic(pump), h0 = Math.max(curve.h(0) / HR, 0) / RADIAL_WH[44], t0 = tq.ta / TR / RADIAL_WB[44];
  const zone = (arr: number[], own: number, q: number, a: number) => { const v = q / QR, r2 = a * a + v * v; if (r2 < 1e-12) return 0; const x = ((Math.PI + Math.atan2(v, a)) / (2 * Math.PI)) * 88, k = Math.min(Math.floor(x), 87); return (a * a * (a > 0 ? own : 1) + v * v) * (arr[k] + (arr[k + 1] - arr[k]) * (x - k)); };
  return {
    HR, QR, TR,
    head: (q, a, from) => (q >= 0 && a >= 0 ? pumpHeadAt(curve, q, a, from) : HR * zone(RADIAL_WH, h0, q, a)),
    torque: (q, a) => (q >= 0 && a >= 0 ? pumpTorqueAt(tq, q, a) : TR * zone(RADIAL_WB, t0, q, a)),
  };
}
