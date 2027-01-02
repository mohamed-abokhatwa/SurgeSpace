// The second calculation. The surge run follows the waves along their characteristics; this one divides every pipe into short
// volumes and keeps account of the water and the momentum in each, with what passes from one to the next (a finite-volume scheme
// of the Godunov type). Nodes, pumps, valves and devices are written again here from their equations, and nothing is taken from
// the engine but the physical constants, a table of published pump data and the steady state, which is checked before it is used. An error in one of the two
// programs therefore shows as a difference between them.
import { RADIAL_WB, RADIAL_WH } from '../engine/radial';
import { G, HB, HV, NU, RHO, applyFluid, type Friction, type Network, type NetNode, type Pipe, type CheckValveSpec, type Pump, type TransientEvent, type Valve } from '../engine/types';
import { groupsAsOne, partPumps } from '../engine/prepare';
import { shutsAtOnce } from '../engine/devices';
import { tankBase, tankLevel, tankNet, tankVolume } from '../engine/tanks';
import { startNet } from '../engine/typed';
import { joinSeries } from '../engine/series';

const PI4 = Math.PI / 4, AIR = 287.1 * 293.15; // R·T of air at 20 °C, J/kg

export interface SecondInput { heads: Map<string, number>; flows: Map<string, number>; openings?: Map<string, number>; speeds?: Map<string, number>; running?: Map<string, number>; outflow?: Map<string, number>; emitterFlow?: Map<string, number> }
export interface SecondResult {
  dt: number; steps: number; ms: number;
  nodeMax: Record<string, number>; nodeMin: Record<string, number>;
  /** Nodes and pipes in a stretch long enough for its waves to be followed; elsewhere only the slow part of the pressure is meaningful. */
  resolved: string[]; followed: string[];
  /** Highest and lowest head along each pipe, in the middle of equal lengths from its `from` end. */
  pipes: Record<string, { max: Float64Array; min: Float64Array }>;
  /** Largest opening of a vapour cavity, m³. */
  cavity: number;
  /** Largest gaps found in the steady state: water that does not balance at a node, m³/s, and head along a link, m. */
  steady: { mass: number; node: string; head: number; link: string };
}

/** What this program does not calculate. With any of these the run has no second opinion. */
export function notCovered(net: Network): string[] {
  const out = new Set<string>(), ev = [net.event, ...(net.extraEvents ?? [])].filter((e) => e && e.kind !== 'none');
  const real = (s?: CheckValveSpec) => !!s && !shutsAtOnce(s);
  for (const n of net.nodes) {
    if (n.airValve?.closeTime && !n.airValve.treatAsJunction) out.add('an air valve that closes slowly');
    if (n.relief?.cycle) out.add('a relief valve that opens and shuts by the clock'); if (n.tank?.differential) out.add('a differential surge tank'); if (n.tank?.weir) out.add('an overflow weir');
  }
  for (const p of net.pipes) { if (p.viscoelastic?.J.length) out.add('a viscoelastic pipe wall'); }
  for (const p of net.pumps) {
    if (p.fourQuadrant === 'suter') out.add('a pump with its own four-quadrant data'); if (p.checkValve && real(p.checkSpec)) out.add('a check valve inside a pump that closes late');
    if (!p.checkValve && !p.fourQuadrant) out.add('a pump without a check valve'); if (p.vsd && p.vsd.active !== false) out.add('a pump that holds a pressure by its speed'); if (p.motor && ev.some((e) => e.pumpMode === 'start' && e.targets.includes(p.id))) out.add('a motor start by its torque curve'); if (p.power) out.add('a constant-power pump');
  }
  for (const v of net.valves) { if (v.control?.active) out.add('a control valve that keeps acting'); if (v.turbine) out.add('a turbine'); }
  if (ev.some((e) => e.pumpMode === 'speed' || e.pumpMode === 'torque')) out.add('a speed or torque law of a drive');
  if (net.settings.engine === 'rigid') out.add('a run with rigid water columns');
  return [...out];
}

// ── the small relations, written again ─────────────────────────────────
const line = (tab: [number, number][], x: number) => { let i = 1; if (x <= tab[0][0]) return tab[0][1]; while (i < tab.length && tab[i][0] < x) i++; if (i >= tab.length) return tab[tab.length - 1][1]; const [a, b] = tab[i - 1], [c, d] = tab[i]; return c > a ? b + ((d - b) * (x - a)) / (c - a) : d; };
const part_ = (c: [number, number][] | undefined, x: number) => (c && c.length > 1 ? Math.min(1, Math.max(0, line(byX(c), x))) : x);
const byX = (t: [number, number][]) => [...t].sort((p, q) => p[0] - q[0]) as [number, number][];

/** Darcy factor: laminar, Colebrook–White, and a straight join between them; or the factor that gives the Hazen–Williams or Manning loss. */
function factor(q: number, d: number, rough: number, by: Friction, last: number): number {
  if (by === 'MN') return (10.29358 * rough * rough * 2 * G * PI4 * PI4) / Math.cbrt(d);
  const Q = Math.max(Math.abs(q), 1e-7), A = PI4 * d * d;
  if (by === 'HW') return (10.67 * Q ** -0.148 * 2 * G * A * A) / (rough ** 1.852 * d ** 3.87);
  const re = (Q / A) * (d / NU), e = rough / 1000 / (3.7 * d);
  const col = (r: number) => { let x = 1 / Math.sqrt(last > 0 ? last : 0.02); for (let k = 0; k < (last > 0 ? 2 : 12); k++) x = -2 * Math.log10(e + (2.51 * x) / r); return 1 / (x * x); };
  if (re < 2000) return 64 / Math.max(re, 1); if (re > 4000) return col(re);
  return 0.032 + ((col(4000) - 0.032) * (re - 2000)) / 2000;
}

/** The way down from the end of a pipe: [distance, level below the end], to the last low point before a rise higher than the bore. */
function slope(way: [number, number][], from: number, bore: number): [number, number][] | null {
  const out: [number, number][] = [[0, 0]]; let deep = 0, keep = 1;
  for (const [s, v] of way) { if (s <= 0) continue; const d = v - from; if (d - deep > bore) break; if (d < deep) { deep = d; keep = out.length + 1; } out.push([s, deep]); }
  return deep < -0.01 ? out.slice(0, keep) : null;
}

/** Relative flow area of a valve at a stroke. */
const SHAPE: Record<string, number[]> = { globe: [0, 12, 22, 33, 43, 53, 63, 73, 82, 91, 100], ball: [0, 1, 3, 6, 11, 18, 28, 42, 60, 80, 100], butterfly: [0, 1.8, 5, 10, 17, 26, 40, 57, 75, 92, 100], needle: [0, 12, 24, 35, 46, 56, 66, 75, 84, 92, 100] };
const GATE = [0, 0.00334, 0.00626, 0.01112, 0.02, 0.034, 0.0666, 0.125, 0.25, 0.5, 1]; // share of 1/K
function openArea(v: Valve, s0: number): number {
  const s = Math.min(1, Math.max(0, s0)), i = Math.min(9, Math.floor(s * 10)), f = s * 10 - i;
  if (v.law === 'curve' && (v.lawCurve?.length ?? 0) >= 2) return Math.min(1, Math.max(0, line(byX(v.lawCurve!), s)));
  if (v.law === 'gate') return Math.sqrt(GATE[i] + (GATE[i + 1] - GATE[i]) * f);
  const t = v.law ? SHAPE[v.law] : undefined; return t ? (t[i] + (t[i + 1] - t[i]) * f) / 100 : s;
}
const strokeFor = (v: Valve, a: number) => { let lo = 0, hi = 1; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (openArea(v, m) < a) lo = m; else hi = m; } return (lo + hi) / 2; };

/** A pump at relative speed w: head lost or gained at a flow, its inverse, and the torque of the water on the rotor. */
interface Rotor { head: (q: number, w: number) => number; flow: (dh: number, w: number) => number; torque: (q: number, w: number) => number; Jw: number }
function rotor(p: Pump, runs: number): Rotor {
  const pts = byX(p.curve), one = pts.length === 1, three = pts.length === 3 && pts[0][0] === 0 && pts[0][1] > pts[1][1] && pts[1][1] > pts[2][1];
  let full: (q: number) => number, end: number, qr: number;
  if (one) { const [q, h] = pts[0]; full = (x) => h * (4 / 3 - (x / q) ** 2 / 3); end = 2 * q; qr = q; }
  else if (three) { const [[, a], [q1, h1], [q2, h2]] = pts, n = Math.log((a - h2) / (a - h1)) / Math.log(q2 / q1); full = (x) => a - (a - h1) * (Math.max(x, 0) / q1) ** n; end = q2; qr = q1; }
  else {
    full = (x) => line(pts, x); end = pts[pts.length - 1][0];
    if (pts.length < 3) qr = pts[Math.min(1, pts.length - 1)][0]; else { const want = p.bepFlow ?? 0.75 * end; qr = pts[1][0]; for (const [q] of pts.slice(1, -1)) if (Math.abs(q - want) < Math.abs(qr - want)) qr = q; }
  }
  const d = end * 1e-4, fall = Math.min((full(end) - full(end - d)) / d, 0), hEnd = full(end), start = pts.length > 1 && !three ? (pts[1][1] - pts[0][1]) / (pts[1][0] - pts[0][0]) : 0;
  const rated = full(qr), rest = (0.556 * Math.max(rated, 1e-3)) / qr ** 2;
  // the published characteristic where water or wheel run backwards: from the angle of (speed, flow), read by parabolas through three neighbours
  const round = (tab: number[], q: number, w: number) => { let deg = (Math.atan2(-q / qr, -w) * 180) / Math.PI; if (deg < 0) deg += 360; const at = (deg / 360) * (tab.length - 1), m = Math.max(1, Math.min(tab.length - 2, Math.round(at))), u = at - m; return tab[m] + (u * (tab[m + 1] - tab[m - 1])) / 2 + (u * u * (tab[m + 1] - 2 * tab[m] + tab[m - 1])) / 2; };
  // a curve through one duty point tells nothing beyond it: there, and beyond the end of any curve, a pump that slows down goes over to the
  // published characteristic within a fifth of its speed, kept level with its own curve where the two meet
  const single = one || (three && Math.abs(pts[0][1] / pts[1][1] - 4 / 3) < 2e-3 && Math.abs(pts[2][1] / pts[1][1] - (4 - (pts[2][0] / qr) ** 2) / 3) < 2e-3), sure = single ? qr : end;
  const head = (q: number, w: number) => {
    if (w < 1e-6) return -rest * q * Math.abs(q);
    const x = q / w, h = x > end ? hEnd + fall * (x - end) : !one && !three && x < pts[0][0] ? pts[0][1] + start * (x - pts[0][0]) : full(x);
    if (x <= sure || w >= runs) return w * w * h; const part = Math.min(1, (5 * (runs - w)) / runs), v = q / qr, s = sure / qr;
    return (1 - part) * w * w * h + part * (Math.max(rated, 1e-3) * (round(RADIAL_WH, q, w) * (v * v + w * w) - round(RADIAL_WH, sure, 1) * (s * s + 1) * w * w) + full(sure) * w * w);
  };
  // back through the impeller: the head of the turning wheel and the loss of the wheel at rest both stand against the water
  const back = !p.checkValve, top = Math.max(full(0), 0);
  const wild = (q: number, w: number) => { const x = q / qr; return Math.max(rated, 1e-3) * round(RADIAL_WH, q, w) * (x * x + w * w * (w > 0 ? top / Math.max(rated, 1e-3) / RADIAL_WH[44] : 1)); };
  const flow = (dh: number, w: number) => {
    if (back && (w < 0 || w * w * top < dh)) { // more head, more water the wrong way
      let a = -qr * 0.01, b = w < 0 ? qr * 0.01 : 0; while (wild(a, w) < dh && a > -1e3 * qr) a *= 1.6; while (w < 0 && wild(b, w) > dh && b < 1e3 * qr) b *= 1.6;
      for (let k = 0; k < 60 && b - a > 1e-12 * end; k++) { const m = (a + b) / 2; if (wild(m, w) < dh) b = m; else a = m; } return (a + b) / 2;
    }
    if (head(0, Math.max(w, 0)) <= dh && head(end * w * 0.2, w) <= dh) return 0;
    let lo = 0, hi = Math.max(end * w, qr * 0.01); while (head(hi, w) > dh && hi < 100 * end) hi *= 1.6;
    for (let k = 0; k < 60 && hi - lo > 1e-12 * end; k++) { const m = (lo + hi) / 2; if (head(m, w) > dh) lo = m; else hi = m; } return (lo + hi) / 2;
  };
  // torque: rated power over the speed at the rated flow; the published shape past it; at shut-off, what fits the curve and the efficiency
  const Om = (2 * Math.PI * p.speed) / 60, Tr = (RHO * G * qr * Math.max(rated, 0)) / (Math.max(p.efficiency, 0.05) * Om);
  let a = 0, b = 0; for (let k = 1; k <= 24; k++) { const x = k / 20, eta = Math.max(0.05, p.efficiency * x * (2 - x)), t = (RHO * G * x * qr * Math.max(full(x * qr) , 0)) / (eta * Om * Math.max(Tr, 1e-9)); a += (1 - x) * (t - 1.372 * x + 0.372 * x * x); b += (1 - x) ** 2; }
  const T0 = Math.min(1.4, Math.max(0.1, a / b));
  return { head, flow, Jw: p.inertia * Om, torque: (q, w) => { const x = q / qr; if (back && (q < 0 || w < 0)) return Tr * round(RADIAL_WB, q, w) * (x * x + w * w * (w > 0 ? T0 / RADIAL_WB[44] : 1)); if (w >= 0 && x > w) return Tr * round(RADIAL_WB, q, w) * (x * x + w * w); return Tr * (T0 * w * Math.abs(w) + (1.372 - T0) * w * x - 0.372 * x * Math.abs(x)); } };
}

/** Air through an orifice, kg/s, from absolute pressure a to b, Pa. */
const orifice = (cda: number, a: number, b: number) => { if (a <= b || cda <= 0) return 0; const r = Math.max(b / a, 0.528), k = r > 0.528 ? Math.sqrt(7 * (r ** (2 / 1.4) - r ** (2.4 / 1.4))) : 0.686; return (cda * a * k) / Math.sqrt(AIR); };

/** The disc of a check valve: it stays open while the water turns, and starts to shut by its own rule. */
function disc(c: CheckValveSpec, A: number, shutNow: boolean) {
  const K = (c.kOpen ?? 1) / (2 * G * A * A), past: number[] = []; let turned = NaN, from = NaN, share = 1, opened = NaN, limit = c.mode === 'velocity' ? Math.max(0, c.reverseVelocity ?? 0.3) : 0;
  const d = {
    shut: shutNow, extra: () => (share >= 1 ? 0 : K * (1 / Math.max(share, 1e-3) ** 2 - 1)),
    /** At the start of a step: v = velocity through it and dh = head over it at the end of the last one. */
    move(v: number, dh: number, now: number, dt: number) {
      if (d.shut) { if (dh > (c.openHead ?? 1e-3)) { d.shut = false; share = c.openTime ? 0.02 : 1; opened = now - dt; turned = from = NaN; past.length = 0; } return; }
      if (shutsAtOnce(c)) { if (v <= 1e-9) d.shut = true; return; }
      if (from === from) { share = c.closeTime ? 1 - (now - from) / c.closeTime : 0; if (share <= 1e-3) { share = 0; d.shut = true; } return; }
      if (c.openTime && share < 1) share = Math.min(1, Math.max(0.02, (now - opened) / c.openTime));
      const last = past[past.length - 1] ?? v; past.push(v); while ((past.length - 1) * dt > 0.1 && past.length > 3) past.shift();
      if (v > 1e-9) { turned = NaN; return; }
      if (turned !== turned) { turned = last > v ? now - dt - (dt * -v) / (last - v) : now - dt; if (c.mode === 'dynamic') { const a = (past[0] - v) / Math.max((past.length - 1) * dt, dt), t = byX(c.dynamic ?? [[0, 0]]); limit = line(t, Math.max(a, 0)); } }
      const go = c.mode === 'ideal' || (c.mode === 'delay' ? now - turned >= (c.delay ?? 0) : -v >= limit); if (!go) return;
      from = c.mode === 'delay' ? Math.max(turned + (c.delay ?? 0), now - dt) : now - dt; share = c.closeTime ? 1 - (now - from) / c.closeTime : 0; if (share <= 1e-3) { share = 0; d.shut = true; }
    },
  };
  return d;
}

/** Water depth in a tank for a volume of water in it. */
function depths(shape: string, D: number, L: number, V: number): (w: number) => number {
  const H = shape === 'vertical' ? L : D; if (shape === 'vertical') return (w) => w / (PI4 * D * D);
  const fill = (h: number) => (shape === 'sphere' ? Math.PI * h * h * (D / 2 - h / 3) : L * ((D * D) / 4) * (Math.acos(1 - (2 * h) / D) - (1 - (2 * h) / D) * Math.sqrt(Math.max(0, 1 - (1 - (2 * h) / D) ** 2))));
  const N = 400, t: [number, number][] = []; for (let k = 0; k <= N; k++) { const h = (H * (1 - Math.cos((Math.PI * k) / N))) / 2; t.push([fill(h), h]); }
  return (w) => (w >= V ? H : line(t, Math.max(w, 0)));
}

// ── the run ────────────────────────────────────────────────────────────
/** A store of water: how high the water stands in it for the volume it holds. Volumes count from the vapour limit. */
interface Store { /** Only pipe ends and a constant outflow: solved in one line. e = head at the vapour limit, C = m³ per m. */ simple?: { e: number; C: number; D: number }; S: number; head: (S: number) => number; ins: number; ids: number[]; wave: boolean; fixed: boolean; after?: (H: number) => void; out?: (H: number) => number; q0: number }
interface Link { i: number; j: number; Q: number; th: number; flow: (dh: number, Hi: number, Hj: number) => number; after?: (Q: number, dh: number) => void }

/** A pipe with a check valve at its start: the valve, a joint behind it, and the pipe. */
function partValves(net: Network, st: SecondInput): { net: Network; st: SecondInput } {
  const cv = net.pipes.filter((p) => p.checkValve && !p.closed); if (!cv.length) return { net, st };
  const nodes = [...net.nodes], valves = [...net.valves], heads = new Map(st.heads), flows = new Map(st.flows);
  const pipes = net.pipes.map((p) => {
    if (!p.checkValve || p.closed) return p; const a = net.nodes.find((n) => n.id === p.from)!, id = `${p.id}|after the valve`, k = p.checkValve.kOpen ?? 1, D = p.checkValve.diameter ?? p.diameter, q = Math.max(0, st.flows.get(p.id) ?? 0);
    nodes.push({ id, kind: 'junction', x: a.x, y: a.y, elev: a.elev }); valves.push({ id, from: p.from, to: id, diameter: D, k0: Math.max(k, 1e-3), opening: 1, check: true, checkSpec: p.checkValve });
    heads.set(id, q > 1e-9 ? st.heads.get(p.from)! - (Math.max(k, 1e-3) * q * q) / (2 * G * (PI4 * D * D) ** 2) : st.heads.get(p.to)!); flows.set(id, q); flows.set(p.id, q);
    return { ...p, from: id, checkValve: undefined };
  });
  return { net: { ...net, nodes, valves, pipes }, st: { ...st, heads, flows } };
}

export function secondRun(netIn: Network, stIn: SecondInput, opt: { duration: number; dt: number; budget?: number; /** Stopped pumps let nothing through once their check valves have shut. */ stay?: boolean }): SecondResult | null {
  // beside an air valve pipes that only follow each other are one pipe, so that the water surface can go down past their joints
  const started = startNet(tankNet(netIn)), J = started.settings.airFront === 'valve' ? null : joinSeries(started, 1, (n) => !!n.airValve && !n.airValve.treatAsJunction);
  if (J) stIn = { ...stIn, flows: new Map([...stIn.flows].map(([id, q]) => [id, J.chains.get(id)?.parts[0].reversed ? -q : q])) };
  const t00 = Date.now(), one = groupsAsOne(partPumps(J?.net ?? started), stIn), { net: net0, st } = partValves(one.net, one.steady); applyFluid(net0.settings);
  const fr = net0.settings.friction, fac = (q: number, p: Pipe) => (p.fScale ?? 1) * factor(q, p.diameter, p.roughness, fr, 0), set = net0.settings, evs = [net0.event, ...(net0.extraEvents ?? [])].filter((e) => e && e.kind !== 'none');
  const nodes = net0.nodes, at = new Map(nodes.map((n, i) => [n.id, i])), live = net0.pipes.filter((p) => !p.closed), dt = opt.dt, vap = HV - HB;
  const H0 = nodes.map((n) => st.heads.get(n.id)!);

  // the steady state, checked: water in = water out at every node, and the head along every link
  const sum = nodes.map(() => 0), chk = { mass: 0, node: '', head: 0, link: '' };
  const all: { id: string; from: string; to: string }[] = [...live, ...net0.pumps, ...net0.valves];
  for (const l of all) { const q = st.flows.get(l.id) ?? 0; sum[at.get(l.from)!] -= q; sum[at.get(l.to)!] += q; }
  const want = nodes.map((n) => (n.kind === 'reservoir' ? 0 : st.outflow?.get(n.id) ?? n.demand ?? 0));
  nodes.forEach((n, i) => { if (n.kind === 'reservoir') return; const e = Math.abs(sum[i] - want[i]); if (e > chk.mass) { chk.mass = e; chk.node = n.id; } });
  const gapAt = (id: string, g: number) => { if (Math.abs(g) > Math.abs(chk.head)) { chk.head = g; chk.link = id; } };

  const stores: Store[] = nodes.map((n, i) => ({ S: 0, head: () => H0[i], ins: 0, ids: [], wave: false, fixed: n.kind === 'reservoir', q0: 0 }));
  const comp = nodes.map(() => 0); // m³ per m of head held at a node by the pipe ends around it
  const links: Link[] = [];
  const wide = live.reduce((m: number[], p) => { for (const k of [at.get(p.from), at.get(p.to)]) if (k !== undefined) m[k] = Math.max(m[k], PI4 * p.diameter ** 2); return m; }, nodes.map(() => 0));
  const thin = Math.min(...live.map((p) => PI4 * p.diameter ** 2), 0.1);
  const add = (l: Link) => { stores[l.i].ids.push(links.length); stores[l.j].ids.push(links.length); links.push(l); };
  /** Flow through a loss K (m per (m³/s)²), one for each direction. No loss at all would let any flow through: a trace of it stays. */
  const least = 0.02 / (2 * G * Math.max(...live.map((p) => PI4 * p.diameter ** 2), 1e-4) ** 2), loss = (kf: number, kb: number) => (dh: number) => { const k = Math.max(dh >= 0 ? kf : kb, least), m = 1e-3 * Math.sqrt(k); return (Math.sign(dh) * 2 * Math.abs(dh)) / (m + Math.sqrt(m * m + 4 * k * Math.abs(dh))); };

  // pipes
  interface Wave { p: Pipe; N: number; i: number; j: number; B: number; c: number; gain: number; Q: Float64Array; y: Float64Array; H: Float64Array; z: Float64Array; r: Float64Array; /** Flow the resistance was worked out for. */ f: Float64Array; hi: Float64Array; lo: Float64Array; cal: number; k: number; q0: number; qN: number; /** Air beside a valve at either end: cells it fills, its volume, how far the surface is below the end, and the way down. */ dry: [number, number]; gas: [number, number]; below: [number, number]; down: [[number, number][] | null, [number, number][] | null] }
  const wave: Wave[] = [], ends: { w: Wave; first: boolean }[][] = nodes.map(() => []);
  // whole steps for every pipe: what rounding takes from one is given to the next along the way, so that long lines of short
  // pipes keep their travel time; each pipe keeps its own impedance
  const count = new Map<string, number>(), rest = new Map<number, number>(), around: Pipe[][] = nodes.map(() => []); for (const p of live) { around[at.get(p.from)!].push(p); around[at.get(p.to)!].push(p); }
  for (let s0 = 0; s0 < nodes.length; s0++) { if (rest.has(s0)) continue; rest.set(s0, 0); const line_ = [s0]; for (let h = 0; h < line_.length; h++) { const i = line_[h]; for (const p of around[i]) { if (count.has(p.id)) continue; const j = at.get(p.from) === i ? at.get(p.to)! : at.get(p.from)!, want_ = p.length / (p.wavespeed * dt) + (p.length / (p.wavespeed * dt) < 12 ? rest.get(i)! : 0), N = Math.max(0, Math.round(want_)); count.set(p.id, N); if (!rest.has(j)) { rest.set(j, Math.max(-0.5, Math.min(0.5, want_ - N))); line_.push(j); } } } }
  for (const p of live) {
    const A = PI4 * p.diameter ** 2, i = at.get(p.from)!, j = at.get(p.to)!, q = st.flows.get(p.id) ?? 0, N = count.get(p.id)!;
    const f0 = fac(q, p), rm = (p.minorLoss ?? 0) / (2 * G * A * A), own = ((f0 * p.length) / (2 * G * p.diameter * A * A) + rm) * q * Math.abs(q), true_ = H0[i] - H0[j];
    gapAt(p.id, own - true_);
    const cal = Math.abs(own) > 1e-6 ? Math.min(1.5, Math.max(0.67, true_ / own)) : 1;
    if (N < 1) {
      const I = p.length / (G * A), C = (G * A * p.length) / p.wavespeed ** 2 / 2, l: Link = { i, j, Q: q, th: 1, flow: () => 0 };
      l.flow = (dh) => { const r = (cal * fac(l.Q, p) * p.length) / (2 * G * p.diameter * A * A) + cal * rm, a = I / dt, b = dh + a * l.Q, x = (Math.sign(b) * 2 * Math.abs(b)) / (a + Math.sqrt(a * a + 4 * r * Math.abs(b))); return x; };
      add(l); comp[i] += C; comp[j] += C; continue;
    }
    const dx = p.length / N, B = p.wavespeed / (G * A), prof = byX([[0, nodes[i].elev], ...(p.profile ?? []).filter((v) => v.s > 0 && v.s < p.length).map((v) => [v.s, v.z] as [number, number]), [p.length, nodes[j].elev]]);
    const mid = (k: number) => (k + 0.5) / N, z = Float64Array.from({ length: N }, (_, k) => line(prof, mid(k) * p.length)), H = Float64Array.from({ length: N }, (_, k) => H0[i] + (H0[j] - H0[i]) * mid(k)), re = ((Math.abs(q) / A) * p.diameter) / NU;
    stores[i].wave = stores[j].wave = true;
    const kv = set.unsteadyFriction && q !== 0 ? Math.sqrt(re < 2300 ? 0.00476 : 7.41 / re ** Math.log10(14.3 / re ** 0.05)) / 2 : 0;
    // the flow of a volume stands below that of its faces by what friction takes across half of it, so that the steady flow stays as it is
    const w: Wave = { p, N, i, j, B, c: dt / B, gain: 1 / B, Q: new Float64Array(N).fill(q - (H0[i] - H0[j]) / N / (2 * B)), y: Float64Array.from(H, (h, k) => h - z[k] - vap), H, z, r: new Float64Array(N).fill(cal * ((f0 * dx) / (2 * G * p.diameter * A * A) + rm / N)), f: new Float64Array(N).fill(Math.abs(q)), hi: H.slice(), lo: H.slice(), cal, k: kv, q0: q, qN: q, dry: [0, 0], gas: [0, 0], below: [0, 0], down: [null, null] };
    if (set.airFront !== 'valve') for (const e of [0, 1] as const) { const nd = nodes[e ? j : i]; if (!nd.airValve || nd.airValve.treatAsJunction || nd.kind === 'reservoir' || i === j) continue; w.down[e] = slope(e ? prof.map(([s, v]): [number, number] => [p.length - s, v]).reverse() : prof, nd.elev, p.diameter); }
    wave.push(w); ends[i].push({ w, first: true }); ends[j].push({ w, first: false }); comp[i] += (1e-3 * dt) / B; comp[j] += (1e-3 * dt) / B;
  }

  // the end of a pipe as its node feels it: the first volume that holds water, and the head the surface there lacks
  const share_ = (w: Wave, first: boolean, h: number) => (first ? w.Q[w.dry[0]] + (h + w.below[0] - w.H[w.dry[0]]) / w.B : -w.Q[w.N - 1 - w.dry[1]] - (w.H[w.N - 1 - w.dry[1]] - h - w.below[1]) / w.B);
  const airs: { n: number; mass: () => number }[] = [];
  // what is at the nodes
  let cavity = 0;
  const sched = (n: NetNode, t: number) => { const s = n.headSchedule!; if (s.mode === 'sine') return (s.amplitude ?? 0) * (Math.sin((2 * Math.PI * t) / Math.max(s.period ?? 10, 1e-6) + ((s.phase ?? 0) * Math.PI) / 180) - Math.sin(((s.phase ?? 0) * Math.PI) / 180)); return s.table?.length ? line(byX(s.table), t) : 0; };
  const moving: ((t: number) => void)[] = [];
  const tankAt = nodes.map((n) => (n.kind === 'reservoir' && !n.headSchedule && n.storage && (n.storage.diameter > 0 || (n.storage.volumeCurve?.length ?? 0) > 1) ? n.storage : null)), level: ((() => number) | null)[] = nodes.map(() => null), poured = nodes.map(() => 0); // what filling pipes with an end of their own bring to a tank
  nodes.forEach((n, i) => {
    const s = stores[i];
    if (n.kind === 'reservoir') {
      const last = n.topInlet !== undefined && n.topInlet >= (n.head ?? n.elev) ? live.filter((p) => p.from === n.id || p.to === n.id) : [];
      if (last.length) { // filled from the top: the end is open to the air, which follows the water back down the pipe
        if (last.length !== 1) return; const p = last[0], other = nodes[at.get(p.to === n.id ? p.from : p.to)!], A = PI4 * p.diameter ** 2, way = byX([[0, n.topInlet!], ...(p.profile ?? []).filter((v) => v.s > 0 && v.s < p.length).map((v) => [p.to === n.id ? p.length - v.s : v.s, v.z] as [number, number]), [p.length, other.elev]]);
        const h0 = Math.min(st.heads.get(n.id)!, n.topInlet!); let air = 0; if (h0 < n.topInlet! - 1e-6) { let a = 0; while (a < p.length && line(way, a) > h0) a += p.length / 2000; air = Math.min(a, p.length) * A; } let h = h0; s.head = () => h; s.after = () => { const left_ = air - s.q0 * dt; if (left_ < 0 && n.feeds) poured[at.get(n.feeds)!] -= left_; air = Math.max(0, left_); h = Math.min(n.topInlet!, line(way, Math.min(air / A, p.length))); }; return;
      }
      if (n.headSchedule) moving.push((t) => { const h = H0[i] + sched(n, t); s.head = () => h; });
      else { // a tank: volumes counted from its bottom; what is missing below it is air in the pipe
        const t = tankAt[i]; if (t) {
          const v0 = tankVolume(t, 0), low = tankBase(n), end = live.filter((p) => p.from === n.id || p.to === n.id), p = end.length === 1 ? end[0] : null, top = tankVolume(t, t.maxLevel) - v0, As = Math.max((top + v0 - tankVolume(t, t.maxLevel - 0.01)) * 100, 1e-6); let W = tankVolume(t, t.initLevel) - v0, h = H0[i];
          const way = p && byX([[0, low], ...(p.profile ?? []).filter((v) => v.s > 0 && v.s < p.length).map((v) => [p.to === n.id ? p.length - v.s : v.s, v.z] as [number, number]), [p.length, nodes[at.get(p.to === n.id ? p.from : p.to)!].elev]]); level[i] = () => low + (W > 0 ? tankLevel(t, W + v0) : 0);
          s.head = () => h; s.after = () => { W += (s.q0 + (t.inflow ?? 0)) * dt + poured[i]; poured[i] = 0; if (W > top) W -= t.weir && t.weir.length > 0 ? Math.min(W - top, t.weir.coefficient * t.weir.length * ((W - top) / As) ** 1.5 * dt) : W - top; h = W < 0 && way && p ? Math.min(low, line(way, Math.min(-W / (PI4 * p.diameter ** 2), p.length))) : level[i]!(); };
        }
        else if (n.feeds) { const to = at.get(n.feeds)!; s.after = () => { poured[to] += s.q0 * dt; }; } // the end of a filling pipe behind its valve
      }
      return;
    }
    comp[i] = Math.max(comp[i], (1e-3 * dt * G * (wide[i] || thin)) / 1000); // a trace of storage, in measure with the pipes: a fixed one would be a tank to a thin pipe
    const C = comp[i], floor = n.elev + vap; let e = n.elev; e = floor;
    s.S = C * (H0[i] - e); s.head = (S) => (S > 0 ? e + S / C : e);
    let share: (() => number) | null = null, airAt = (_h: number) => 1; // an outlet: how far it is open, and the part of a step left for water once the air in front of it is out
    // what leaves the system here
    const outs: ((H: number) => number)[] = [], D = Math.max(want[i] - (st.emitterFlow?.get(n.id) ?? 0), want[i] < 0 ? want[i] : 0), p0 = H0[i] - n.elev;
    if (D) { if (set.pressureDependentDemand && !n.flowSchedule && D > 0 && p0 > 0.5) outs.push((H) => D * Math.sqrt(Math.max(H - n.elev, 0) / p0)); else outs.push(() => D); }
    if (n.flowSchedule) { const f = { ...n, headSchedule: n.flowSchedule } as NetNode; let now = 0; outs.push(() => sched(f, now + dt)); const prev = s.after; s.after = (H) => { prev?.(H); now += dt; }; }
    if ((n.emitter ?? 0) > 0) { const g = Math.max(set.emitterExp ?? 0.5, 0.05); outs.push((H) => n.emitter! * Math.max(H - n.elev, 0) ** g); }
    if (n.relief) { // a disc that wants to stand where the pressure puts it, and gets there as fast as its strokes allow
      const r = n.relief, full = (r.accumulation ?? 0) > 0 ? r.accumulation! : Math.max(0.1 * r.setHead, 0.5), up = r.openTime ? dt / r.openTime : 1, down = r.closeTime ? dt / r.closeTime : 1; let x = 0;
      const next = (p: number) => { let w = r.diameter ? Math.min(1, Math.max(0, (p - r.setHead) / full)) : p > r.setHead ? 1 : 0; const c = r.closeHead; if (r.diameter && c !== undefined && c < r.setHead) { const b = Math.min(0.5, 0.1 * full); if (p > c - b) w = Math.max(w, x * Math.min(1, (p - c + b) / b)); } return w > x ? Math.min(w, x + up) : Math.max(w, x - down); };
      outs.push((H) => { const p = H - n.elev, y = next(p); return r.diameter ? (r.cd ?? 0.7) * PI4 * r.diameter ** 2 * part_(r.lawCurve, y) * Math.sqrt(2 * G * Math.max(0, p - (r.backHead ?? 0))) : y * r.capacity * Math.sqrt(Math.max(0, p - r.setHead) / 10); });
      const prev = s.after; s.after = (H) => { prev?.(H); x = next(H - n.elev); };
    }
    if (n.sav) {
      const v = n.sav; let until = -1, ready = true, now = 0, open = 0; outs.push((H) => (v.cd ?? 0.6) * PI4 * v.diameter ** 2 * part_(v.lawCurve, open) * Math.sqrt(2 * G * Math.max(H - n.elev, 0)));
      const prev = s.after; s.after = (H) => { prev?.(H); now += dt; const p = H - n.elev; if (open <= 1e-9 && now >= until && v.again !== 'never' && !(v.again === 'recovered' && p < v.lowSet)) ready = true; if (ready && now >= until && p < v.lowSet) { ready = false; until = v.closeOn === 'pressure' ? Infinity : now + v.openTime + v.holdTime; } if (until === Infinity && p >= v.lowSet) until = now; const rise = (v.highSet ?? 0) > 0 && p > v.highSet! ? dt : Math.min(dt, Math.max(0, until - now)); open = Math.min(1, open + rise / Math.max(v.openTime, 1e-6)); open = Math.max(0, open - (dt - rise) / Math.max(v.closeTime, 1e-6)); };
    }
    if (n.outlet) {
      const o = n.outlet; let now = 0, t0 = o.trigger === 'time' ? o.time ?? (o.closes ? Infinity : 0) : Infinity; const moved = () => { const x = now + dt - t0; return x < 0 ? 0 : (o.openTime ?? 0) > 0 ? Math.min(1, x / o.openTime!) : 1; }; share = () => (o.closes ? 1 - moved() : moved());
      outs.push((H) => { const open = airAt(H) * share!(); return o.curve && o.curve.length > 1 ? (H > n.elev ? open * Math.max(0, line(byX(o.curve), H - n.elev)) : 0) : (o.cd ?? 0.6) * PI4 * o.diameter ** 2 * open * Math.sqrt(2 * G * Math.max(H - n.elev, 0)); });
      const prev = s.after; s.after = (H) => { prev?.(H); now += dt; if (o.trigger === 'pressure' && t0 === Infinity && o.burstHead !== undefined && H - n.elev >= o.burstHead) t0 = now; };
    }
    // the ends of the pipes: what passes follows from the volume next to the node and the head here
    if (ends[i].length) { const E = ends[i]; outs.push((H) => { let x = 0; for (const { w, first } of E) x += share_(w, first, H); return x; }); }
    if (ends[i].length && outs.length === (D && !(set.pressureDependentDemand && !n.flowSchedule && D > 0 && p0 > 0.5) ? 2 : 1) && !n.outlet && !(n.airValve && !n.airValve.treatAsJunction)) s.simple = { e, C, D };
    if (outs.length) s.out = outs.length === 1 ? outs[0] : (H) => outs.reduce((x, f) => x + f(H), 0);
    // air valve: the air inside lies on top of the water of the node, S = C (H − limit) − volume of the air
    const own = n.airValve && !n.airValve.treatAsJunction ? n.airValve : null, av = own ?? (n.outlet ? { inDiameter: n.outlet.diameter, outDiameter: n.outlet.diameter, cdIn: n.outlet.cd ?? 0.6, cdOut: n.outlet.cd ?? 0.6, type: 'double' as const, initialAir: n.outlet.closes ? n.outlet.initialAir : undefined } as NonNullable<NetNode['airValve']> : null);
    if (av) { const part = () => (own ? 1 : share!());
      const type = av.type ?? 'double', pa = RHO * G * HB, big = (av.cdOut ?? 0.6) * PI4 * av.outDiameter ** 2, small = (av.cdOut ?? 0.6) * PI4 * (av.smallDiameter ?? (type === 'threeStage' || type === 'releaseOnly' ? Math.max(av.outDiameter / 10, 0.002) : 0)) ** 2, inA = (av.cdIn ?? 0.6) * PI4 * av.inDiameter ** 2, sw = RHO * G * (av.switchHead ?? 0.3);
      const table = (c: [number, number][] | undefined, kPa: number) => { if (!c?.length || kPa <= 0) return 0; const t = byX(c), all2 = t[0][0] > 0 ? ([[0, 0], ...t] as [number, number][]) : t[0][1] > 0 ? ([[0, 0], [(t[1]?.[0] ?? 1) / 50, t[0][1]], ...t.slice(1)] as [number, number][]) : t, [x, y] = all2[all2.length - 1]; return ((kPa >= x && x > 0 ? y * Math.sqrt(kPa / x) : line(all2, kPa)) * 1.293) / 3600; };
      const rate = (p: number, m: number) => { // kg/s into the pipe
        if (p < pa) return type === 'releaseOnly' ? 0 : type === 'curve' ? table(av.inCurve, (pa - p) / 1000) : orifice(inA * part(), pa, p);
        if (m <= 0 || type === 'vacuumBreaker') return 0; const late = av.switchVolume ? (m * AIR) / p < av.switchVolume : p - pa > sw;
        if (type === 'curve') return -table(av.slamCurve && late ? av.slamCurve : av.outCurve, (p - pa) / 1000);
        return -orifice(type === 'releaseOnly' ? small : type === 'threeStage' ? (late ? small : big) : (big + small) * part(), p, pa);
      };
      const damp = own ? 1 : 0; let m = av.initialAir ? (RHO * G * Math.max(H0[i] - n.elev + HB - (1 - damp) * HV, 0.1) * av.initialAir) / AIR : 0; airAt = (H) => { if (own || m <= 0) return 1; const gone = -dt * rate(RHO * G * Math.max(H - e, 1e-6) + RHO * G * HV, m); return gone > m ? 1 - m / gone : 0; }; const massAt = (H: number) => { const p = RHO * G * Math.max(H - e - 0, 1e-6) + RHO * G * HV; return Math.max(0, m + dt * rate(p, m)); };
      const vol = (H: number) => (massAt(H) * AIR) / (RHO * G * Math.max(H - e, 1e-6) + damp * RHO * G * HV); // at an outlet the pocket holds vapour beside the air, so that one shut on its air can go on growing
      if (own && set.airFront !== 'valve') airs.push({ n: i, mass: () => vol(headNow[i]) });
      const plain = s.head;
      s.head = (S) => { if (m <= 0 && plain(S) >= n.elev) return plain(S); let lo = e, hi = Math.max(e + 1, plain(S), n.elev) + 1; const g = (H: number) => C * (H - e) - vol(H) - S; while (g(hi) < 0 && hi < 1e5) hi = e + (hi - e) * 2; if (g(lo + 1e-9) >= 0) return lo; for (let k = 0; k < 70; k++) { const x = (lo + hi) / 2; if (g(x) < 0) lo = x; else hi = x; } return (lo + hi) / 2; };
      if (m > 0) s.S = C * (H0[i] - e) - av.initialAir!;
      const prev = s.after; s.after = (H) => { prev?.(H); m = massAt(H); };
    }
    // a closed tank with a gas cushion: its own store behind the connection
    const ve = n.vessel;
    if (ve) {
      const shape = ve.shape ?? 'vertical', V = ve.volume, D_ = shape === 'sphere' ? Math.cbrt((6 * V) / Math.PI) : ve.diameter && ve.diameter > 0 ? ve.diameter : Math.cbrt((shape === 'vertical' ? 2 : 4 / 3) * V / Math.PI), L_ = V / (PI4 * D_ * D_), depth = depths(shape, D_, L_, V), bottom = ve.bottomElev ?? n.elev;
      const abs = (g: number) => H0[i] - bottom - depth(V - g) + HB; let gas = Math.min(ve.gasVolume, V);
      if (ve.gasInput === 'precharge') for (let k = 0; k < 200; k++) gas = 0.5 * gas + 0.5 * Math.min(V, (V * ((ve.prechargeHead ?? 0) + HB)) / Math.max(abs(gas), 1e-3));
      const tube = ve.dipTube && ve.dipTube.length > 0 ? ve.dipTube : null; let room = 0; // the space around the tube, above its lower end
      if (tube) {
        const top = shape === 'vertical' ? L_ : D_, L2 = Math.min(tube.length, top); let a = 0, b = V; for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (depth(m) < top - L2) a = m; else b = m; }
        room = Math.max(V - a - PI4 * tube.diameter ** 2 * L2, 1e-6); if (ve.gasInput !== 'volume') { gas = room * 0.2; for (let k = 0; k < 80; k++) gas = 0.5 * (gas + (abs(gas) > HB ? Math.min((room * HB) / abs(gas), V * 0.98) : room)); }
      }
      let K0 = Math.max(abs(gas), 0.5) * gas ** ve.n; const keep = Math.min(ve.dipTubeHeight && ve.dipTubeHeight > 0 ? (() => { let lo = 0, hi = V; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (depth(m) < ve.dipTubeHeight!) lo = m; else hi = m; } return lo; })() : 0, V - gas);
      const k = stores.length, Ac = PI4 * ve.connDiameter ** 2, by = ve.inlet === 'checkBypass' && ve.bypassDiameter ? PI4 * ve.bypassDiameter ** 2 : 0, kin = by ? (ve.bypassK ?? 1) / (2 * G * by * by) : ve.kIn / (2 * G * Ac * Ac), kout = ve.kOut / (2 * G * Ac * Ac), I = (ve.connLength ?? 0) / (G * Ac);
      stores.push({ S: V - gas, wave: false, fixed: false, ins: 0, ids: [], q0: 0, head: (S) => { const w = Math.max(S, keep), g = Math.max(V - w, V * 1e-6); return bottom + depth(w) + K0 / g ** ve.n - HB - (S < keep ? ((keep - S) / V) * 1e6 : 0); } });
      if (tube) { // once the water is below the tube, outside air goes in and out through its valve
        const tk2 = stores[k], din = Math.min(tube.airIn ?? tube.diameter, tube.diameter), dout = Math.min(tube.airOut ?? tube.airIn ?? tube.diameter, tube.diameter), pa = RHO * G * HB;
        tk2.after = () => { const g = V - Math.max(tk2.S, keep); if (g < room) return; let p = (RHO * G * K0) / g ** ve.n; for (let q = 0; q < 10; q++) { const m = p < pa ? orifice(0.6 * PI4 * din * din, pa, p) : -orifice(0.6 * PI4 * dout * dout, p, pa), p2 = p + (m * (dt / 10) * AIR) / g; p = (p - pa) * (p2 - pa) < 0 ? pa : p2; } K0 = (p / (RHO * G)) * g ** ve.n; };
      }
      const l: Link = { i, j: k, Q: 0, th: 1, flow: loss(Math.max(kin, 1e-6), Math.max(kout, 1e-6)) }; if (I > 0) l.flow = (dh) => { const r = l.Q >= 0 ? kin : kout, b = dh + (I / dt) * l.Q, rr = b >= 0 ? kin : kout; void r; return (Math.sign(b) * 2 * Math.abs(b)) / (I / dt + Math.sqrt((I / dt) ** 2 + 4 * rr * Math.abs(b))); }; add(l);
    }
    const tk = n.tank;
    if (tk) {
      const k = stores.length, Ac = PI4 * tk.connDiameter ** 2, curve = tk.areaCurve && tk.areaCurve.length > 1 ? byX(tk.areaCurve) : null, z0 = tk.oneWay ? tk.initialLevel ?? tk.bottomElev + 0.9 * (tk.topElev - tk.bottomElev) : Math.min(tk.topElev, Math.max(tk.bottomElev, H0[i])), A = PI4 * tk.diameter ** 2;
      // volume against level, by thin slices
      const N = curve ? 2000 : 1, T: [number, number][] = [[0, tk.bottomElev]]; for (let q = 1; q <= N; q++) { const h0 = tk.bottomElev + ((tk.topElev - tk.bottomElev) * (q - 0.5)) / N, h1 = tk.bottomElev + ((tk.topElev - tk.bottomElev) * q) / N; T.push([T[q - 1][0] + ((curve ? line(curve, h0) : A) * (tk.topElev - tk.bottomElev)) / N, h1]); }
      const inv: [number, number][] = T.map(([v, h]) => [h, v]), full = T[N][0], s2: Store = { S: line(inv, z0), wave: false, fixed: false, ins: 0, ids: [], q0: 0, head: (S) => (S < 0 ? tk.bottomElev + (S / full) * 1e6 : line(T, S)) }; s2.after = () => { if (s2.S > full) s2.S = full; };
      stores.push(s2); const f = loss(Math.max(tk.kIn / (2 * G * Ac * Ac), 1e-6), Math.max(tk.kOut / (2 * G * Ac * Ac), 1e-6)); add({ i, j: k, Q: 0, th: 1, flow: tk.oneWay ? (dh) => (dh < 0 ? f(dh) : 0) : f });
    }
  });

  // operations: each element obeys the last one that has begun
  const acts = (kind: 'pump' | 'valve', id: string) => evs.filter((e) => e.targets.includes(id) && (kind === 'pump' ? e.kind === 'pumpTrip' : e.kind === 'valveClose' || e.kind === 'valveOpen')).map((e) => ({ e, t0: e.when ? Infinity : e.start })).sort((a, b) => a.e.start - b.e.start);
  const headNow = Float64Array.from({ length: stores.length }, (_, i) => (i < nodes.length ? H0[i] : 0)); let now = 0;
  const watch = (a: { e: TransientEvent; t0: number }) => { const w = a.e.when; if (!w || a.t0 < Infinity || now < a.e.start) return; const i = at.get(w.node); if (i === undefined) return; const p = headNow[i] - nodes[i].elev; if ((w.above !== undefined && p >= w.above) || (w.below !== undefined && p <= w.below)) a.t0 = now - dt + (w.delay ?? 0); };
  const before: (() => void)[] = [];
  for (const p of net0.pumps) {
    const R = rotor(p, st.speeds?.get(p.id) ?? 1), A = acts('pump', p.id), i = at.get(p.from)!, j = at.get(p.to)!, q = st.flows.get(p.id) ?? 0; const w0 = st.speeds?.get(p.id) ?? 1; let w = q > 1e-9 ? w0 : 0, on = q > 1e-9, cur: (typeof A)[number] | null = null, wAt = w; const l: Link = { i, j, Q: q, th: 1, flow: () => 0 };
    if (on) gapAt(p.id, R.head(q, w) - (H0[j] - H0[i]));
    if (!on && !A.some((a) => a.e.pumpMode === 'start')) continue;
    const held = (opt.stay ?? net0.settings.stoppedPump === 'shut') && !!p.checkValve; let shutNow = false; // the disc has come down since the pump stopped
    l.flow = (dh) => (on && !(held && shutNow) ? R.flow(-dh, w) : 0);
    before.push(() => {
      for (const a of A) { watch(a); if (now > a.t0 + 1e-12 && a !== cur && (!cur || a.t0 >= cur.t0)) { cur = a; wAt = w; } }
      if (!cur) return; const x = now - cur.t0, m = cur.e.pumpMode ?? 'trip', T = cur.e.duration ?? 0;
      if (m === 'trip') { const f = (v: number) => -R.torque(l.Q, v) / R.Jw, low = p.checkValve || p.noReverse ? 0 : -3, half = Math.max(low, w + (dt / 2) * f(w)); w = Math.max(low, w + Math.min(dt, x) * f(half)); }
      else if (m === 'ramp') w = T > 0 ? Math.max(0, wAt * (1 - x / T)) : 0; else { on = true; w = T > 0 ? Math.min(w0, Math.max(0, (w0 * x) / T)) : w0; }
      shutNow = (m === 'trip' || (m === 'ramp' && w <= 1e-6)) && (shutNow || l.Q <= 1e-12);
    });
    add(l);
  }
  for (const v of net0.valves) {
    const Av = PI4 * v.diameter ** 2, i = at.get(v.from)!, j = at.get(v.to)!, q = st.flows.get(v.id) ?? 0, A = acts('valve', v.id), a0 = st.openings?.get(v.id) ?? openArea(v, v.opening); let k0 = v.k0 / (2 * G * Av * Av), open = a0; const dH = H0[i] - H0[j];
    if (Math.abs(q) > 1e-9 && a0 > 0) { if (v.pbv !== undefined || v.gpv?.length) k0 = Math.max((a0 * a0 * Math.abs(dH)) / (q * q), 1e-9); else if (!v.control) gapAt(v.id, (k0 / (a0 * a0)) * q * Math.abs(q) - dH); }
    const Av2 = PI4 * (v.checkSpec?.diameter ?? v.diameter) ** 2, atOnce = shutsAtOnce(v.checkSpec), flap = v.check && v.checkSpec && (!atOnce || v.checkSpec.openHead) ? disc(v.checkSpec, Av2, q <= 1e-6 * Av2 || a0 <= 0) : null;
    let s = v.control ? strokeFor(v, a0) : v.opening, cur: (typeof A)[number] | null = null, sAt = s;
    const l: Link = { i, j, Q: q, th: 1, flow: (dh) => (open <= 0 ? 0 : flap?.shut ? 0 : flap && !atOnce ? loss(k0 / (open * open) + flap.extra(), k0 / (open * open) + flap.extra())(dh) : v.check && dh <= 0 ? 0 : loss(k0 / (open * open), k0 / (open * open))(dh)) };
    if (v.float) { const f = v.float, k = at.get(f.tank)!; before.push(() => { const h = level[k]?.() ?? H0[k]; open = openArea(v, f.closed > f.start ? Math.min(1, Math.max(0, (f.closed - h) / (f.closed - f.start))) : h < f.closed ? 1 : 0); }); }
    if (flap) before.push(() => flap.move(l.Q / Av2, headNow[i] - headNow[j], now, dt));
    if (A.length) before.push(() => {
      for (const a of A) { watch(a); if (now > a.t0 + 1e-12 && a !== cur && (!cur || a.t0 >= cur.t0)) { sAt = cur ? s : sAt; cur = a; } }
      if (!cur) return; const e = cur.e;
      if (e.hold !== undefined) { const up = headNow[i] >= headNow[j] ? i : j; if (headNow[up] - nodes[up].elev >= e.hold && s > 1e-6) { cur.t0 += dt; return; } }
      const x = now - cur.t0, tf = e.finalOpening ?? (e.kind === 'valveClose' ? 0 : 1);
      if (e.curve?.length) { const c = byX(e.curve); s = x < c[0][0] ? sAt : line(c, x); } else { const T = e.duration ?? 0, y = T > 0 ? Math.min(1, x / T) : 1; s = tf + (sAt - tf) * (1 - y) ** (e.exponent ?? 1); }
      open = openArea(v, s);
    });
    add(l);
  }

  // stores joined by links are solved together
  const root = stores.map((_, i) => i), find = (x: number): number => (root[x] === x ? x : (root[x] = find(root[x])));
  for (const l of links) if (!stores[l.i].fixed && !stores[l.j].fixed) root[find(l.i)] = find(l.j);
  const groups = new Map<number, { s: number[]; l: Set<number> }>(); stores.forEach((s, i) => { if (s.fixed) return; const r = find(i), g = groups.get(r) ?? { s: [], l: new Set<number>() }; g.s.push(i); s.ids.forEach((k) => g.l.add(k)); groups.set(r, g); });
  // solved until what is left over is a ten-millionth of the water that passes at 1 m/s in a step: a fixed volume would be much in a thin pipe
  const G_ = [...groups.values()].map((g) => { const A = Math.max(0, ...g.s.map((i) => wide[i] ?? 0)); return { s: g.s, l: [...g.l], tol: Math.min(1e-10, Math.max(1e-17, 1e-7 * (A || 1e-3) * dt)) }; }), pos = new Int32Array(stores.length).fill(-1);

  const hNow = (i: number) => stores[i].head(stores[i].S); stores.forEach((_, i) => { headNow[i] = hNow(i); });
  const hi = headNow.slice(), lo = headNow.slice(), steps = Math.ceil(opt.duration / dt), HN = new Float64Array(Math.max(1, ...wave.map((w) => w.N)));

  const solveGroup = (g: { s: number[]; l: number[]; tol: number }): boolean => {
    const n = g.s.length; g.s.forEach((i, k) => (pos[i] = k));
    const base = g.s.map((i) => stores[i].S + stores[i].ins * dt - 0); for (const k of g.l) { const l = links[k], q = l.Q * (1 - l.th) * dt; if (!stores[l.i].fixed) base[pos[l.i]] -= q; if (!stores[l.j].fixed) base[pos[l.j]] += q; }
    let S = g.s.map((i) => stores[i].S);
    const Hof = (i: number, x: number[]) => (stores[i].fixed ? headNow[i] : stores[i].head(x[pos[i]]));
    const eval_ = (x: number[]) => { const H = g.s.map((i, k) => stores[i].head(x[k])), R = x.map((v, k) => v - base[k] + (stores[g.s[k]].out ? dt * stores[g.s[k]].out!(H[k]) : 0)); for (const k of g.l) { const l = links[k], a = stores[l.i].fixed ? headNow[l.i] : H[pos[l.i]], b = stores[l.j].fixed ? headNow[l.j] : H[pos[l.j]], q = l.flow(a - b, a, b) * l.th * dt; if (!stores[l.i].fixed) R[pos[l.i]] += q; if (!stores[l.j].fixed) R[pos[l.j]] -= q; } return { R, H }; };
    const norm = (r: number[]) => r.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    let e = eval_(S), nr = norm(e.R); const tol = g.tol;
    for (let it = 0; it < 60 && nr > tol; it++) {
      const J = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_x, c) => (r === c ? 1 : 0)));
      const dHdS = S.map((v, k) => { const h = Math.max(tol, Math.abs(v) * 1e-7); return (stores[g.s[k]].head(v + h) - stores[g.s[k]].head(v - h)) / (2 * h); });
      g.s.forEach((i, k) => { const o = stores[i].out; if (o) J[k][k] += (dt * (o(e.H[k] + 1e-4) - o(e.H[k] - 1e-4)) / 2e-4) * dHdS[k]; });
      for (const k of g.l) { const l = links[k], a = stores[l.i].fixed ? headNow[l.i] : e.H[pos[l.i]], b = stores[l.j].fixed ? headNow[l.j] : e.H[pos[l.j]], d = 1e-5, c = Math.max(0, (l.flow(a - b + d, a + d, b) - l.flow(a - b - d, a - d, b)) / (2 * d)) * l.th * dt; if (!stores[l.i].fixed) { const r = pos[l.i]; J[r][r] += c * dHdS[r]; if (!stores[l.j].fixed) J[r][pos[l.j]] -= c * dHdS[pos[l.j]]; } if (!stores[l.j].fixed) { const r = pos[l.j]; J[r][r] += c * dHdS[r]; if (!stores[l.i].fixed) J[r][pos[l.i]] -= c * dHdS[pos[l.i]]; } }
      const x = e.R.map((v) => -v); // elimination
      for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(J[r][c]) > Math.abs(J[p][c])) p = r; if (p !== c) { [J[p], J[c]] = [J[c], J[p]]; [x[p], x[c]] = [x[c], x[p]]; } const d = J[c][c] || 1e-30; for (let r = c + 1; r < n; r++) { const f = J[r][c] / d; if (f) { for (let q = c; q < n; q++) J[r][q] -= f * J[c][q]; x[r] -= f * x[c]; } } }
      for (let c = n - 1; c >= 0; c--) { for (let q = c + 1; q < n; q++) x[c] -= J[c][q] * x[q]; x[c] /= J[c][c] || 1e-30; }
      let f = 1, best: typeof e | null = null, bx = S; for (let k = 0; k < 14; k++, f *= 0.5) { const y = S.map((v, q) => v + f * x[q]), t = eval_(y), m = norm(t.R); if (m < nr * (1 - 1e-4 * f)) { best = t; bx = y; nr = m; break; } }
      if (!best) break; S = bx; e = best;
    }
    if (nr > 1e5 * tol) { // one store at a time, each by halving: slow and safe
      for (let sweep = 0; sweep < 200 && nr > 1e3 * tol; sweep++) { g.s.forEach((_, k) => { const f = (v: number) => { const y = S.slice(); y[k] = v; return eval_(y).R[k]; }; let a = S[k], b = S[k], w = Math.max(1e3 * tol, Math.abs(S[k]) * 0.01); while (f(a) > 0 && w < 1e9) { a -= w; w *= 2; } w = Math.max(1e3 * tol, Math.abs(S[k]) * 0.01); while (f(b) < 0 && w < 1e9) { b += w; w *= 2; } for (let q = 0; q < 60; q++) { const m = (a + b) / 2; if (f(m) < 0) a = m; else b = m; } S[k] = (a + b) / 2; }); nr = norm(eval_(S).R); }
    }
    g.s.forEach((i, k) => (stores[i].S = S[k])); void Hof;
    return Number.isFinite(nr);
  };

  for (let step = 1; step <= steps; step++) {
    now = step * dt; for (const f of moving) f(now); for (const f of before) f();
    for (const s of stores) s.ins = 0;
    // the nodes first: the head that holds during this step, with the volumes next to them as they are
    for (const g of G_) {
      const q = g.l.length ? undefined : stores[g.s[0]].simple; if (!q) { if (!solveGroup(g)) return null; continue; }
      const st1 = stores[g.s[0]]; let a = -q.D, b2 = 0; for (const { w, first } of ends[g.s[0]]) { if (first) a += w.H[0] / w.B - w.Q[0]; else a += w.Q[w.N - 1] + w.H[w.N - 1] / w.B; b2 += 1 / w.B; }
      const low = st1.S + dt * (a - b2 * q.e); st1.S = low <= 0 ? low : (q.C * low) / (q.C + dt * b2);
    }
    for (let i = 0; i < stores.length; i++) { const s = stores[i]; headNow[i] = s.head(s.S); if (!s.fixed && i < nodes.length && headNow[i] <= nodes[i].elev + vap + 1e-9 && !nodes[i].airValve) cavity = Math.max(cavity, -s.S); }
    // then the pipes: what passes every face, and what is left in every volume
    for (const w of wave) {
      const { Q, H, y, z, N, B, gain, r, k, p } = w, A = PI4 * p.diameter ** 2, inv = 1 / (2 * B);
      { const c = (w.cal * p.length) / N / (2 * G * p.diameter * A * A), m = (w.cal * (p.minorLoss ?? 0)) / (2 * G * A * A) / N, F = w.f; for (let c0 = 0; c0 < N; c0++) { const q = Math.abs(Q[c0]); if (Math.abs(q - F[c0]) < 0.04 * F[c0]) continue; F[c0] = q; r[c0] = c * fac(q, p) + m; } }
      const c0 = w.dry[0], cN = N - w.dry[1]; let hL = headNow[w.i] + w.below[0], qL = Q[c0] + (hL - H[c0]) / B; w.q0 = qL;
      for (let c = c0; c < cN; c++) {
        const q = Q[c], last = c === cN - 1, hR = last ? headNow[w.j] + w.below[1] : 0.5 * (H[c] + H[c + 1]) + 0.5 * B * (q - Q[c + 1]), qR = last ? q + (H[c] - hR) / B : 0.5 * (q + Q[c + 1]) + (H[c] - H[c + 1]) * inv, qm = 0.5 * (qL + qR);
        let dq = gain * (hL - hR - r[c] * qm * Math.abs(qm)); if (k > 0) dq = (dq - k * Math.sign(qm) * Math.abs(qR - qL)) / (1 + k);
        Q[c] = q + dq; const v = y[c] + B * (qL - qR); y[c] = v; HN[c] = z[c] + vap + (v > 0 ? v : 0); if (v < 0 && -v * w.c > cavity) cavity = -v * w.c; hL = hR; qL = qR;
      }
      for (let e = 0; e < 2; e++) for (let c = e ? cN : 0; c < (e ? N : c0); c++) { const nd = e ? w.j : w.i; y[c] = Math.max(headNow[nd] - nodes[nd].elev - vap, 1e-6); HN[c] = z[c] + vap + y[c]; Q[c] = e ? qL : w.q0; } // air: its own pressure, and the water that follows it
      for (let c = 0; c < N; c++) { const h = (H[c] = HN[c]); if (h > w.hi[c]) w.hi[c] = h; if (h < w.lo[c]) w.lo[c] = h; } w.qN = qL;
      if (stores[w.i].fixed) stores[w.i].ins -= w.q0; if (stores[w.j].fixed) stores[w.j].ins += w.qN;
    }
    for (const l of links) { const a = headNow[l.i], b = headNow[l.j], q = l.flow(a - b, a, b); if (stores[l.i].fixed) stores[l.i].ins -= l.th * q + (1 - l.th) * l.Q; if (stores[l.j].fixed) stores[l.j].ins += l.th * q + (1 - l.th) * l.Q; l.Q = q; }
    stores.forEach((s, i) => { if (s.fixed) s.q0 = s.ins; s.after?.(headNow[i]); if (headNow[i] > hi[i]) hi[i] = headNow[i]; if (headNow[i] < lo[i]) lo[i] = headNow[i]; });
    // the air at each valve, shared out by the water that has left it on either side; what runs back over the crest fills the other side
    for (const a of airs) {
      const all_ = a.mass(), E = ends[a.n].filter((e) => e.w.down[e.first ? 0 : 1]); let sum_ = 0;
      for (const { w, first } of E) { const k = first ? 0 : 1; w.gas[k] = all_ > 0 ? Math.max(0, w.gas[k] + dt * (first ? w.q0 : -w.qN)) : 0; sum_ += w.gas[k]; }
      let much = sum_ - all_; while (much > 1e-12) { let big = E[0]; for (const e of E) if (e.w.gas[e.first ? 0 : 1] > big.w.gas[big.first ? 0 : 1]) big = e; const k = big.first ? 0 : 1, d = Math.min(much, big.w.gas[k]); if (d <= 0) break; big.w.gas[k] -= d; much -= d; }
      for (const { w, first } of E) { const k = first ? 0 : 1, t = w.down[k]!, x = Math.min(t[t.length - 1][0], w.gas[k] / (PI4 * w.p.diameter ** 2)); w.below[k] = x > 0 ? line(t, x) : 0; w.dry[k] = Math.max(0, Math.min(w.N - 1 - w.dry[1 - k], Math.round((x * w.N) / w.p.length))); }
    }
    if (opt.budget && step % 64 === 0 && Date.now() - t00 > opt.budget) return null;
  }
  // stretches of pipe between pumps, valves and tanks
  const part = nodes.map((_, i) => i), top = (x: number): number => (part[x] === x ? x : (part[x] = top(part[x]))), size = new Map<number, number>(); for (const w of wave) if (!stores[w.i].fixed && !stores[w.j].fixed) part[top(w.i)] = top(w.j); for (const w of wave) { const r = top(stores[w.i].fixed ? w.j : w.i); size.set(r, (size.get(r) ?? 0) + w.N); }
  const long = (i: number) => (stores[i].fixed ? ends[i].some((e) => (size.get(top(stores[e.w.i].fixed ? e.w.j : e.w.i)) ?? 0) >= 6) : (size.get(top(i)) ?? 0) >= 6);
  const nodeMax: Record<string, number> = {}, nodeMin: Record<string, number> = {}, pipes: SecondResult['pipes'] = {};
  nodes.forEach((n, i) => { nodeMax[n.id] = hi[i]; nodeMin[n.id] = lo[i]; });
  if (J) for (const [id, q] of J.inner) { const w = wave.find((x) => x.p.id === q.pipe); if (!w) continue; const c = Math.min(w.N - 1, Math.max(0, Math.round((q.s * w.N) / w.p.length))), d = Math.max(0, c - 1); nodeMax[id] = (w.hi[c] + w.hi[d]) / 2; nodeMin[id] = (w.lo[c] + w.lo[d]) / 2; } // joints inside a joined pipe
  const whole = new Set<string>(); for (const w of wave) { // pipes that were joined get their own stretch back
    const parts = J?.chains.get(w.p.id)?.parts; if (!parts || parts.length < 2) { pipes[w.p.id] = { max: w.hi, min: w.lo }; whole.add(w.p.id); continue; }
    if (long(w.i)) for (const q of parts) { const a = Math.round((q.s0 * w.N) / w.p.length), b = Math.round(((q.s0 + q.pipe.length) * w.N) / w.p.length); if (b <= a) continue; const cut = (v: Float64Array) => { const o = v.slice(a, b); return q.reversed ? o.reverse() : o; }; pipes[q.pipe.id] = { max: cut(w.hi), min: cut(w.lo) }; whole.add(q.pipe.id); }
  }
  return { dt, steps, ms: Date.now() - t00, resolved: nodes.filter((n, i) => !/[|~]/.test(n.id) && ends[i].length && long(i)).map((n) => n.id), followed: [...wave.filter((w) => long(w.i) && whole.has(w.p.id)).map((w) => w.p.id), ...[...whole].filter((id) => !wave.some((w) => w.p.id === id))], nodeMax, nodeMin, pipes, cavity, steady: chk };
}
