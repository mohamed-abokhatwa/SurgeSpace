// Filling and draining a line: rigid water columns that grow or shrink along the long section, with the air between
// them vented by the air valves. For the slow operations before and after a line is in service, not for pressure waves:
// the surge of a closing air pocket is given as the elastic impact a·Δv/2g of the columns that meet there.
//
// Filling (after Liou & Hunt 1996 for the advancing front; Izquierdo 1999 and Fuertes-Miquel for the air pockets): the
// column fed at the start advances to the next crest, spills over it, and the water gathers in the sag behind. The air
// between the crest and the sag leaves through the air valve of the crest until the water closes the pocket; the two
// columns then move as one. Draining: the two arms of a sag run down to the opened outlet while the valves let air in.
import { airValveMassRate, airValveModel, type AirValveModel } from './devices';
import { G, HB, RHO, NU, type AirValve } from './types';

const RT = 287 * 293.15; // isothermal air at 20 °C
/** Atmospheric pressure at the site, Pa (as for the air valves in the surge engine). */
let PA = 101325;
export interface FillPoint { ch: number; z: number }
export interface FillLine {
  points: FillPoint[];
  /** Internal diameter (m) and roughness (mm) from each chainage on. */
  bore: { ch: number; D: number; rough: number }[];
  /** Air valves by chainage. */
  vents: { ch: number; id: string; valve: AirValve }[];
  /** Largest wave speed, for the impact when columns meet, m/s. */
  wavespeed: number;
}
export type FillSource = { kind: 'flow'; q: number } | { kind: 'head'; h: number; k: number } | { kind: 'pump'; h0: number; curve: (q: number) => number; k: number };
export interface FillOptions { source: FillSource; end: 'open' | 'closed'; maxTime?: number }
export interface AirPocket { ch: number; id: string | null; maxP: number; minP: number; closedAt?: number; dv?: number; slam?: number; trapped?: number }
export interface FillFrame { t: number; /** Filled stretches of the line, m. */ wet: [number, number][]; q: number; p: number }
export interface FillResult {
  kind: 'fill' | 'drain'; frames: FillFrame[]; time: number; complete: boolean; pockets: AirPocket[]; warnings: string[];
  volume: number; maxQ: number; /** Highest head the source must give, m (filling). */ head: number; crests: number[]; low?: number;
}

/** The line as functions of chainage: level, bore, volume from the start; and its crests and sags. */
export function lineShape(l: FillLine) {
  const pts = [...l.points].sort((a, b) => a.ch - b.ch), L = pts[pts.length - 1].ch;
  const boreAt = (s: number) => { let b = l.bore[0]; for (const x of l.bore) if (x.ch <= s + 1e-9) b = x; return b; };
  const N = Math.min(4000, Math.max(200, Math.ceil(L / 2))), ds = L / N;
  const zAt = (s: number) => { s = Math.max(0, Math.min(L, s)); let i = 1; while (i < pts.length - 1 && pts[i].ch < s) i++; const a = pts[i - 1], b = pts[i]; return a.z + ((b.z - a.z) * (s - a.ch)) / Math.max(b.ch - a.ch, 1e-9); };
  const vol = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) { const D = boreAt((i - 0.5) * ds).D; vol[i] = vol[i - 1] + (Math.PI / 4) * D * D * ds; }
  const V = (s: number) => { const x = Math.max(0, Math.min(N, s / ds)), i = Math.min(N - 1, Math.floor(x)); return vol[i] + (vol[i + 1] - vol[i]) * (x - i); };
  const S = (v: number) => { let a = 0, b = N; while (b - a > 1) { const m = (a + b) >> 1; if (vol[m] <= v) a = m; else b = m; } return Math.max(0, Math.min(L, (a + (v - vol[a]) / Math.max(vol[a + 1] - vol[a], 1e-12)) * ds)); };
  // crests: highs at least half a bore (and 0.3 m) above the ground on both sides
  const need = Math.max(0.3, 0.5 * Math.max(...l.bore.map((b) => b.D)));
  const crests: number[] = [], sags: number[] = [];
  let lastHi = pts[0], lastLo = pts[0], rising: boolean | null = null;
  for (const p of pts) {
    if (p.z > lastHi.z) lastHi = p; if (p.z < lastLo.z) lastLo = p;
    if (rising !== false && lastHi.z - p.z > need) { if (lastHi.ch > 1e-6) crests.push(lastHi.ch); rising = false; lastLo = p; }
    else if (rising !== true && p.z - lastLo.z > need) { if (crests.length) sags.push(lastLo.ch); rising = true; lastHi = p; }
  }
  if (sags.length < crests.length) sags.push(L); // the line ends going down: the last sag is its end
  return { L, zAt, V, S, crests, sags, boreAt, total: vol[N] };
}
type Shape = ReturnType<typeof lineShape>;

const area = (D: number) => (Math.PI / 4) * D * D;
/** Friction head of a column between two chainages at flow q, m (Darcy–Weisbach, Swamee–Jain). */
function friction(sh: Shape, a: number, b: number, q: number): number {
  let h = 0; const n = 12, d = (b - a) / n; if (!(d > 0)) return 0;
  for (let i = 0; i < n; i++) { const x = sh.boreAt(a + (i + 0.5) * d), v = q / area(x.D), re = Math.max((Math.abs(v) * x.D) / NU, 1); const f = re < 2300 ? 64 / re : 0.25 / Math.log10(x.rough / 1000 / (3.7 * x.D) + 5.74 / re ** 0.9) ** 2; h += (f * d * v * Math.abs(v)) / (2 * G * x.D); }
  return h;
}

/** The same as h = r·q|q| with the friction factor of the present flow (at least 0.02 m/s), so a step solves directly. */
const resist = (sh: Shape, a: number, b: number, q: number) => { const x = Math.max(Math.abs(q), 0.02 * area(sh.boreAt((a + b) / 2).D)); return friction(sh, a, b, x) / (x * x); };

/** Air pressure (Pa abs) at the end of a step: the mass left after the vents equals p·V/RT. Implicit, so a small
 *  pocket with a large valve stays stable. */
function airStep(m: number, V: number, vents: AirValveModel[], open: boolean, dt: number): { p: number; m: number } {
  if (open) return { p: PA, m: (PA * V) / RT };
  if (V <= 0) return { p: PA, m: 0 };
  const rate = (p: number) => vents.reduce((s, v) => s + airValveMassRate(v, p, 1), 0);
  let lo = 500, hi = Math.max(PA, (m * RT) / V) * 1.0001;
  for (let i = 0; i < 60; i++) { const p = (lo + hi) / 2, g = (p * V) / RT - m - rate(p) * dt; if (g > 0) hi = p; else lo = p; }
  const p = (lo + hi) / 2;
  return { p, m: (p * V) / RT };
}
const head = (p: number) => (p - PA) / (RHO * G);

export function fillLine(l: FillLine, o: FillOptions): FillResult {
  PA = RHO * G * HB;
  const sh = lineShape(l), { L, zAt, V, S, crests, sags } = sh, warnings: string[] = [];
  const near = (c: number, tol: number) => l.vents.filter((v) => Math.abs(v.ch - c) <= tol);
  const tol = Math.max(5, L * 0.004);
  const ventsBetween = (a: number, b: number) => l.vents.filter((v) => v.ch >= a - 1e-6 && v.ch <= b + 1e-6).map((v) => airValveModel(v.valve));
  const pockets: AirPocket[] = crests.map((c) => ({ ch: c, id: near(c, tol)[0]?.id ?? null, maxP: 0, minP: 0 }));
  const endPocket: AirPocket = { ch: L, id: near(L, tol)[0]?.id ?? null, maxP: 0, minP: 0 };
  const src = o.source, A0 = area(sh.boreAt(0).D);
  const qRef = src.kind === 'flow' ? src.q : 0.5 * A0, maxTime = o.maxTime ?? Math.max(3600, (12 * sh.total) / Math.max(qRef, 1e-6));
  const frames: FillFrame[] = [];
  let t = 0, front = Math.min(0.5, L * 0.001), q = src.kind === 'flow' ? src.q : 0, k = 0, maxQ = 0, headMax = 0, spill = false;
  while (k < crests.length && crests[k] <= front) k++;
  let W = 0; // water in the sag being filled, m³
  let mAhead = (PA * (sh.total - V(front))) / RT, mPocket = 0, pAhead = PA, pPocket = PA, still = 0, stop = false, dir = 1, swings = 0;
  // the two surfaces of the water in sag i holding W: level with each other but for the air pressures on them
  const surfaces = (i: number, w: number): [number, number] => {
    const s0 = sags[i], c = crests[i], hi = i + 1 < crests.length ? crests[i + 1] : L, dp = head(pPocket) - head(pAhead);
    if (s0 >= L - 1e-6) { const u = S(V(L) - w); return [Math.max(u, c), L]; }
    let a = c, b = s0; // u between the crest and the sag; the other surface follows from the volume
    for (let n = 0; n < 48; n++) { const u = (a + b) / 2; if (V(u) + w <= V(hi) && zAt(u) + dp > zAt(S(V(u) + w))) a = u; else b = u; }
    const u = (a + b) / 2; return [u, Math.min(hi, S(V(u) + w))];
  };
  const step0 = Math.max(0.02, Math.min(1, (L / 1500) / 0.5)), every = Math.max(1, Math.floor((sh.total / Math.max(qRef, 1e-6)) / step0 / 500));
  let n = 0;
  const note = (p: AirPocket, h: number) => { p.maxP = Math.max(p.maxP, h); p.minP = Math.min(p.minP, h); };
  while (t < maxTime && !stop && n < 4e5) {
    const dt = step0, pEnd = spill ? pPocket : pAhead, zEnd = spill ? zAt(crests[k]) : zAt(front), Lc = Math.max(front, 1);
    // ── the column fed at the start ──
    const A = area(sh.boreAt(front).D), need = (Q: number) => zEnd + head(pEnd) + friction(sh, 0, front, Q);
    if (src.kind === 'flow') q = src.q;
    else {
      const H = (Q: number) => (src.kind === 'head' ? src.h : src.h0 + src.curve(Math.max(Q, 0))) - (((Q > 0 ? 1 + src.k : src.k) * (Q / A0) * Math.abs(Q / A0)) / (2 * G));
      let a = spill ? 0 : -6 * A0, b = 6 * A0; const q0 = q, R = resist(sh, 0, front, q), stat = zEnd + head(pEnd);
      for (let i = 0; i < 50; i++) { const Q = (a + b) / 2, r = (Lc / (G * A)) * ((Q - q0) / dt) - (H(Q) - stat - R * Q * Math.abs(Q)); if (r > 0) b = Q; else a = Q; }
      q = (a + b) / 2;
    }
    maxQ = Math.max(maxQ, q); headMax = Math.max(headMax, need(q) + (q / A0) ** 2 / (2 * G));
    t += dt; n++;
    const target = k < crests.length ? crests[k] : L;
    if (!spill) {
      front = Math.max(0.1, S(Math.min(V(front) + q * dt, V(target) + 1e-9)));
      const Va = sh.total - V(front), r = airStep(mAhead, Va, ventsBetween(front, L), o.end === 'open', dt);
      mAhead = r.m; pAhead = r.p;
      for (const p of pockets.slice(k)) note(p, head(pAhead)); note(endPocket, head(pAhead));
      if (front >= target - 1e-3 * Math.max(1, L / 1000)) {
        front = target;
        if (k >= crests.length) { if (o.end === 'closed') { const dv = q / A; endPocket.closedAt = t; endPocket.dv = dv; endPocket.slam = (l.wavespeed * dv) / G; } stop = true; break; }
        if (o.end === 'open' && sags[k] >= L - 1e-6) { warnings.push(`After the crest at ${crests[k].toFixed(0)} m the line falls to its open end: that stretch runs part full. Throttle the end to fill it.`); stop = true; break; }
        spill = true; W = 1e-6; const [u] = surfaces(k, W); mPocket = (pAhead * (V(u) - V(front))) / RT; pPocket = pAhead; mAhead = (pAhead * Math.max(sh.total - V(sags[k]), 0)) / RT;
      }
    } else {
      W += q * dt;
      const c = crests[k], own = pockets[k].id ? l.vents.filter((v) => v.id === pockets[k].id).map((v) => airValveModel(v.valve)) : [];
      // the pocket's pressure moves the two surfaces and they set its volume, so the three are found together: taken
      // one after the other, a small pocket swings from step to step
      const at = (p: number) => { pPocket = p; const [a, b] = surfaces(k, W), Va = Math.max(V(a) - V(c), 0); return { u: a, d: b, Vp: Va, r: airStep(mPocket, Va, own, false, dt) }; };
      let x = at(pPocket);
      if (Math.abs(x.r.p - pPocket) > 5) {
        let lo = Math.min(pPocket, x.r.p), hi = Math.max(pPocket, x.r.p);
        for (let i = 0; i < 40 && hi - lo > 2; i++) { const m = (lo + hi) / 2; x = at(m); if (x.r.p > m) lo = m; else hi = m; }
      }
      const { u, d, Vp, r } = x; mPocket = r.m; pPocket = r.p; note(pockets[k], head(pPocket));
      const last = d >= L - 1e-6, ra = last ? { p: PA, m: 0 } : airStep(mAhead, sh.total - V(d), ventsBetween(d, L), o.end === 'open', dt); mAhead = ra.m; pAhead = ra.p;
      if (!last) for (const p of pockets.slice(k + 1)) note(p, head(pAhead));
      // how fast the near surface rises towards the crest: the inflow is shared by the two surfaces so that they stay level
      const sl = (x: number) => Math.abs(zAt(x + 2) - zAt(x - 2)) / 4 + 1e-4, vu = d >= L - 1e-6 ? q / A : ((q / A) * sl(d)) / (sl(u) + sl(d));
      const nextCrest = k + 1 < crests.length ? crests[k + 1] : L;
      if (Vp <= Math.max(2e-4 * sh.total, 0.02 * A) || u - c < 0.3) {
        // the pocket closes: the two columns meet and go on as one
        const dv = q / A + vu; pockets[k].closedAt = t; pockets[k].dv = dv; pockets[k].slam = (l.wavespeed * dv) / (2 * G);
        front = d; k++; spill = false; still = 0;
        if (d >= L - 1e-3) { stop = true; break; }
      } else if (d >= nextCrest - 0.01 && nextCrest < L) {
        // the far side fills to the next crest while air is still trapped behind: it stays there
        pockets[k].trapped = Vp; warnings.push(`Air stays trapped after the crest at ${c.toFixed(0)} m (${(Vp * 1000).toFixed(0)} L at ${head(pPocket).toFixed(1)} m): ${pockets[k].id ? 'its air valve is too small for this flow' : 'there is no air valve'}.`);
        front = nextCrest; k++; spill = true; W = 1e-6; const [u2] = surfaces(k, W); mPocket = (pAhead * (V(u2) - V(front))) / RT; pPocket = pAhead; mAhead = (pAhead * Math.max(sh.total - V(sags[k]), 0)) / RT;
      } else if (d >= L - 1e-3) { pockets[k].trapped = Vp; warnings.push(`Air stays trapped after the crest at ${c.toFixed(0)} m (${(Vp * 1000).toFixed(0)} L).`); stop = true; }
    }
    still = Math.abs(q) < 2e-3 * A0 ? still + dt : 0;
    if (head(spill ? pPocket : pAhead) > 150) { warnings.push(`The air cannot leave fast enough: its pressure climbs past 150 m. The air valve ${spill ? `at ${crests[k].toFixed(0)} m` : 'ahead of the water'} is too small for this flow.`); break; }
    // back and forth around a level it cannot pass, or at rest
    if (q * dir < 0) { dir = Math.sign(q); swings++; }
    if (still > 120 || swings > 8) { warnings.push(src.kind === 'flow' ? 'The filling stopped.' : `The source cannot push the water further than ${front.toFixed(0)} m: the level there and the trapped air balance it.`); break; }
    if (n % every === 0) frames.push({ t, wet: spill ? [[0, front], surfaces(k, W)] : [[0, front]], q, p: head(spill ? pPocket : pAhead) });
  }
  frames.push({ t, wet: stop ? [[0, L]] : spill ? [[0, front], surfaces(k, W)] : [[0, front]], q, p: 0 });
  for (const p of pockets) if (!p.id) warnings.push(`No air valve at the crest at ${p.ch.toFixed(0)} m.`);
  return { kind: 'fill', frames, time: t, complete: stop, pockets: [...pockets, ...(o.end === 'closed' ? [endPocket] : [])], warnings: [...new Set(warnings)], volume: sh.total, maxQ, head: headMax, crests };
}

/** Drain the sag at a chainage through an outlet of diameter d (m): both arms up to the crests beside it. */
export function drainSag(l: FillLine, o: { at: number; diameter: number; cd?: number; maxTime?: number }): FillResult {
  PA = RHO * G * HB;
  const sh = lineShape(l), { L, zAt, V, crests } = sh, warnings: string[] = [];
  const lowOf = (a: number, b: number) => { let s = a; for (let i = 0; i <= 200; i++) { const x = a + ((b - a) * i) / 200; if (zAt(x) < zAt(s)) s = x; } return s; };
  const a = Math.max(0, ...crests.filter((c) => c < o.at)), b = Math.min(L, ...crests.filter((c) => c > o.at)), low = lowOf(a, b), CA = (o.cd ?? 0.6) * area(o.diameter);
  const tol = Math.max(5, L * 0.004), vent = (c: number) => l.vents.find((v) => Math.abs(v.ch - c) <= tol) ?? null;
  const arm = (top: number, dir: 1 | -1) => ({ top, dir, s: top, v: 0, vent: vent(top), m: 0, p: PA, minP: 0, done: Math.abs(low - top) < 0.5, A: area(sh.boreAt((top + low) / 2).D) });
  const arms = [arm(a, 1), arm(b, -1)].filter((x) => !x.done);
  for (const x of arms) x.m = (PA * x.A * 0.3) / RT;
  const total = V(b) - V(a), frames: FillFrame[] = [], maxTime = o.maxTime ?? 3 * 86400;
  let t = 0, n = 0, out = 0, maxQ = 0, calm = 0;
  const dt = Math.max(0.02, Math.min(2, total / Math.max(CA * Math.sqrt(2 * G * Math.max(zAt(a), zAt(b)) - 2 * G * zAt(low) + 1), 1e-6) / 6000));
  while (t < maxTime && n < 2e5 && arms.some((x) => !x.done)) {
    // the head at the outlet makes the flows of the arms add up to what the opening passes
    const live = arms.filter((x) => !x.done), zo = zAt(low);
    const pre = new Map(live.map((x) => [x, { b: Math.max(Math.abs(low - x.s), 0.5) / (G * dt), r: Math.max(resist(sh, Math.min(x.s, low), Math.max(x.s, low), x.v * x.A) * x.A * x.A, 1e-9), h: zAt(x.s) + head(x.p) }]));
    const vNew = (x: (typeof arms)[number], ho: number) => { const { b, r, h } = pre.get(x)!, c = h - ho + b * x.v; return Math.sign(c) * ((-b + Math.sqrt(b * b + 4 * r * Math.abs(c))) / (2 * r)); };
    let lo = zo, hi = zo + Math.max(...live.map((x) => zAt(x.s) - zo + Math.max(0, head(x.p)))) + 5;
    for (let i = 0; i < 44; i++) { const h = (lo + hi) / 2, g = live.reduce((s, x) => s + vNew(x, h) * x.A, 0) - CA * Math.sqrt(2 * G * Math.max(h - zo, 0)); if (g > 0) lo = h; else hi = h; }
    const ho = (lo + hi) / 2; let Q = 0;
    for (const x of live) {
      x.v = vNew(x, ho); Q += x.v * x.A;
      const s = x.s + x.dir * x.v * dt; x.s = x.dir > 0 ? Math.max(x.top, Math.min(low, s)) : Math.min(x.top, Math.max(low, s));
      const Va = Math.abs(V(x.s) - V(x.top)) + x.A * 0.3, r = airStep(x.m, Va, x.vent ? [airValveModel(x.vent.valve)] : [], false, dt); x.m = r.m; x.p = Math.max(r.p, 2339); x.minP = Math.min(x.minP, head(x.p));
      if (Math.abs(x.s - low) < 0.1 || zAt(x.s) - zo < 0.004) x.done = true;
    }
    out += Math.max(Q, 0) * dt; maxQ = Math.max(maxQ, Q); t += dt; n++;
    if (n % Math.max(1, Math.floor(6000 / 400)) === 0) frames.push({ t, wet: [[arms.find((x) => x.dir > 0)?.s ?? low, arms.find((x) => x.dir < 0)?.s ?? low]], q: Q, p: Math.min(...arms.map((x) => head(x.p))) });
    calm = Q < 2e-3 * CA && live.every((x) => Math.abs(x.v) < 1e-3) ? calm + 1 : 0;
    if (n > 300 && calm > 60) { warnings.push('The water stops running out: the vacuum behind it holds it up.'); break; }
  }
  for (const x of arms) if (!x.vent) warnings.push(`No air valve at ${x.top.toFixed(0)} m: the line is under vacuum while it drains.`);
  return { kind: 'drain', frames, time: t, complete: arms.every((x) => x.done), pockets: arms.map((x) => ({ ch: x.top, id: x.vent?.id ?? null, maxP: 0, minP: x.minP })), warnings, volume: out, maxQ, head: 0, crests: [a, b], low };
}
