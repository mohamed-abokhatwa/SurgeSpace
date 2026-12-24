// When may a surge run stop? Not after a fixed time, but when nothing that can still happen would change the answer.
// The watch looks at the run in windows of at least two wave round trips and lets it stop only when
//  1. every operation has ended and every pump has run down (or up);
//  2. no point of any pipe has reached a new highest or lowest pressure that matters, for two windows in a row;
//  3. every vessel and tank has made its full swing (out, and back through its return extreme), or has come to rest;
//  4. the movement is dying away, not building up;
//  5. no vapour cavity or air pocket is left whose closing blow could give a new extreme (a·Δv/g at the fastest it moves);
//  6. nothing is on its way: from the rate at which each tank empties or fills, the time of the event is forecast, and
//     the run goes past it.
// If one of these cannot be met within the longest run allowed, the result says so and names it.

export interface WatchPipe { hMax: Float64Array | number[]; hMin: Float64Array | number[]; z: ArrayLike<number>; H: ArrayLike<number>; cls: number }
export interface WatchStore { key: string; name: string; /** Amount held now (gas volume, water level). */ v: () => number; scale: number; /** Ends of its range, where something new begins. */ ends: { at: number; what: string }[] }
export interface WatchPocket { name: string; vapour?: boolean; V: () => number; node: () => number; /** Head rise per m³/s of closing flow, s/m². */ B: number; max: () => number; min: () => number; /** Vapour: the cavity at each point (one can close while its neighbour grows). */ each?: () => Float64Array }
export interface WatchPlan {
  /** Time the last operation ends, s. */
  opsEnd: number;
  /** Wave travel time across the system (one way), s. */
  travel: number;
  minPressure: number;
  /** The line empties by gravity after the stop. */
  drains: boolean;
    spinning: () => boolean;
  pipes: WatchPipe[];
  stores: WatchStore[];
  pockets: WatchPocket[];
  min: number;
  max: number;
  /** Computing time allowed, ms. */
  ms: number;
}
export interface WatchReport {
  settled: boolean;
  /** Where the run stopped, s. */
  at: number;
  /** What the run waited for, in order, with the time each was done. */
  seen: string[];
  /** What was still open when it had to stop (empty when settled). */
  pending: string[];
  /** What comes later than the longest run allowed, with its time and size. */
  beyond: string[];
  /** After this time the extremes no longer changed, s. */
  calm: number;
}

const hm = (t: number) => (t < 5400 ? `${Math.round(t / 10) * 10} s` : `${(t / 3600).toFixed(1)} h`);

export class SettleWatch {
  private next: number; private W: number; private quiet = 0; private last = 0; private readonly t0 = performance.now();
  private readonly snapMax: Float64Array[]; private readonly snapMin: Float64Array[]; private readonly wMax: Float64Array[]; private readonly wMin: Float64Array[];
  private amp: number[] = []; private readonly rate = new Map<string, number>(); private readonly sw = new Map<string, { v0: number; amp: number; dir: number; ext: number; turns: number; tTurn: number; period: number; wLo: number; wHi: number; run: number }>();
  /** How fast things moved lately: one that stands still at its turning point is not at rest. */
  private readonly past = new Map<string, [number, number][]>();
  private lately(key: string, t: number, v: number): number { const h = this.past.get(key) ?? []; h.push([t, Math.abs(v)]); while (h.length > 1 && h[0][0] < 0.65 * t) h.shift(); this.past.set(key, h); return Math.max(...h.map((x) => x[1])); }
  private readonly pk: { q: number; V: number; V0: number; top: number; /** Growth in the last look, m³/s, and looks in a row that it grew steadily. */ r: number; steady: number; from: number; each?: Float64Array }[]; private snapAt = 0; private readonly seen: string[] = []; pending: string[] = []; private beyond: string[] = []; private calm = 0; private why = ''; private readonly p: WatchPlan;
  constructor(p: WatchPlan) {
    this.p = p; this.W = Math.max(4 * p.travel, 2); this.next = Math.max(p.opsEnd, 0) + this.W;
    const like = (f: (q: WatchPipe) => ArrayLike<number>) => p.pipes.map((q) => Float64Array.from(f(q)));
    this.snapMax = like((q) => q.hMax); this.snapMin = like((q) => q.hMin); this.wMax = like((q) => q.H); this.wMin = like((q) => q.H);
    for (const s of p.stores) { const v = s.v(); this.sw.set(s.key, { v0: v, amp: 0, dir: 0, ext: v, turns: 0, tTurn: 0, period: 0, wLo: v, wHi: v, run: 0 }); }
    this.pk = p.pockets.map((k) => { const V = k.V(); return { q: 0, V, V0: V, top: V, r: 0, steady: 0, from: 0, each: k.each?.().slice() }; });
  }
  /** Call once a step; true = the run may stop. */
  step(t: number, dt: number): boolean {
    const P = this.p;
    for (const s of P.stores) {
      const w = this.sw.get(s.key)!, v = s.v(); w.wLo = Math.min(w.wLo, v); w.wHi = Math.max(w.wHi, v); w.amp = Math.max(w.amp, Math.abs(v - w.v0));
      const h = Math.max(1e-3 * s.scale, 0.08 * w.amp);
      if (w.dir === 0) { if (Math.abs(v - w.v0) > h) { w.dir = Math.sign(v - w.v0); w.ext = v; w.tTurn = t; } }
      else if ((v - w.ext) * w.dir > 0) { w.ext = v; w.tTurn = t; }
      else if (Math.abs(v - w.ext) > h) { w.turns++; w.period = Math.max(w.period, 2 * (t - w.tTurn)); w.dir = -w.dir; w.ext = v; w.tTurn = t; }
    }
    // the hardest it moves, either way: what is drawn in can come back as fast
    P.pockets.forEach((k, i) => { const V = k.V(), s = this.pk[i]; s.q = Math.max(s.q, Math.abs(s.V - V) / dt); s.V = V; if (V > s.top) s.top = V; });
    if (t < P.opsEnd) return false;
    P.pipes.forEach((q, k) => { const a = this.wMax[k], b = this.wMin[k]; for (let i = 0; i < a.length; i++) { const h = q.H[i]; if (h > a[i]) a[i] = h; if (h < b[i]) b[i] = h; } });
    if (t < this.next) return false;
    const done = this.look(t); this.next = t + this.W; this.last = t;
    return done;
  }
  private look(t: number): boolean {
    const P = this.p, open: string[] = [], beyond: string[] = [], far = new Set<string>(), W = Math.max(t - this.last, 1e-6);
    if (P.spinning()) open.push('a pump was still changing speed');
    // how much a blow may still add, along every pipe the surge has reached, before it shows
    let rm = -1; const room = () => { if (rm < 0) { rm = Infinity; for (const q of P.pipes) { let m = 0, reach = 0; for (let i = 0; i < q.z.length; i++) { m = Math.max(m, Math.min(q.hMax[i] - q.H[i], q.H[i] - q.hMin[i])); reach = Math.max(reach, q.hMax[i] - q.hMin[i]); } if (reach > 0.5) rm = Math.min(rm, m); } } return rm; };
    // new extremes that matter: anywhere in the critical part of the range; elsewhere only if large
    let top = 0, low = Infinity, amp = 0, news = 0; const ratio = (q: WatchPipe, i: number) => (q.hMax[i] - q.z[i]) / q.cls;
    P.pipes.forEach((q) => { for (let i = 0; i < q.z.length; i++) { top = Math.max(top, ratio(q, i)); low = Math.min(low, q.hMin[i] - q.z[i]); } });
    const since = Math.max(t - this.snapAt, W), left = P.max - t; let creep = false;
    const fresh = t - this.snapAt > Math.max(2 * W, 0.2 * t); if (fresh) this.snapAt = t; // slow growth counts over a longer look back
    P.pipes.forEach((q, k) => {
      const sM = this.snapMax[k], sm = this.snapMin[k], a = this.wMax[k], b = this.wMin[k];
      for (let i = 0; i < sM.length; i++) {
        const up = q.hMax[i] - sM[i], dn = sm[i] - q.hMin[i], pMin = q.hMin[i] - q.z[i];
        const hot = ratio(q, i) > 0.6 * top || ratio(q, i) > 0.6, cold = pMin < low + 3 || pMin < P.minPressure + 5;
        news = Math.max(news, up * (hot ? 1 : 0.2), dn * (cold ? 1 : 0.2)); amp = Math.max(amp, a[i] - b[i]);
        // elsewhere: a slow drift that would reach the critical range before the longest run ends
        if ((!cold && dn > 0.005 && pMin - (dn / since) * left < Math.max(low + 3, P.minPressure + 5)) || (!hot && up > 0.005 && ratio(q, i) + ((up / since) * left) / q.cls > Math.max(0.6 * top, 0.3))) creep = true;
        if (fresh) { sM[i] = q.hMax[i]; sm[i] = q.hMin[i]; } a[i] = b[i] = q.H[i];
      }
    });
    const tol = 0.1;
    if (news > tol) this.calm = t;
    if (news > tol) open.push('the highest or lowest pressures were still growing');
    else if (creep) open.push('a pressure was still drifting slowly towards the limits');
    const prev = this.amp[this.amp.length - 1] ?? 0, big = Math.max(...this.amp, amp); this.amp.push(amp);
    if (amp > 1.05 * prev && amp > 0.5 * big && amp > 1) open.push('the pressure swings were not dying away yet');
    // vessels and tanks: the full swing, then what the present rate leads to
    let P2 = 0;
    for (const s of P.stores) {
      const w = this.sw.get(s.key)!, v = s.v(), span = w.wHi - w.wLo, rate = this.rate.has(s.key) ? (v - this.rate.get(s.key)!) / W : 0, one = Math.abs(rate) * W > 0.6 * span; w.run = one ? (Math.sign(w.run) === Math.sign(rate) ? w.run + Math.sign(rate) : Math.sign(rate)) : 0;
      // one that has swung out and back is only heading somewhere when it keeps going the same way
      const drift = one && (w.turns < 2 || Math.abs(w.run) >= 3); this.rate.set(s.key, v);
      const moving = Math.max(span, this.lately(s.key, t, rate) * Math.max(10 * W, 0.5 * t)) > 0.02 * Math.max(w.amp, 1e-3 * s.scale) && w.amp > 1e-3 * s.scale;

      if (moving) P2 = Math.max(P2, w.period);
      for (const e of s.ends) {
        const left = e.at - v; if (!moving || !drift || left * rate <= 0 || Math.abs(left) < 1e-4 * s.scale) continue;
        const te = left / rate; if (t + te <= P.max) open.push(`${s.name} ${e.what}, expected at about ${Math.round(t + te)} s`); else { if (t + te < 10 * P.max) beyond.push(`${s.name} ${e.what} only after about ${hm(t + te)}`); if (Math.abs(rate) * (P.max - t) < 0.03 * s.scale) far.add(s.key); }
      }
      if (moving && w.turns < 2 && !far.has(s.key)) open.push(`${s.name} had not swung back yet`);
      w.wLo = w.wHi = v;
    }
    // air on its way out: the last of it closes with a blow
    P.pockets.forEach((k, i) => {
      const s = this.pk[i], V0 = s.V0, q = Math.max(s.q, this.lately(`q${i}`, t, s.q)), going = this.lately(`r${i}`, t, (s.V - V0) / W) * 0.5 * t > 0.02 * s.top; s.q = 0; s.V0 = s.V;
      // a line that empties by gravity draws in air for good, but only when nothing slows it: a column that slows down turns, and comes back
      const r = (s.V - V0) / W, turn = r < s.r ? (r * W) / (s.r - r) : Infinity; if (r > 0 && s.V >= 0.999 * s.top && t + turn > P.max) { if (!s.steady++) s.from = t - W; } else s.steady = 0; s.r = r;
      // for a third of the run at least: by gravity, or air where a demand draws the water off (never vapour: it closes hard)
      const drains = s.steady >= 3 && t - s.from >= 0.35 * t && (P.drains || !k.vapour);
      if (s.V < (k.vapour ? 1e-6 : 1e-4) || q <= 0) { if (k.each) s.each = k.each().slice(); return; }
      let grows = s.V > V0 * 1.02, te = (s.V * W) / Math.max(V0 - s.V, 1e-12);
      if (k.each) { // the first of its voids to close
        const now = k.each(), was = s.each!; let first = Infinity; s.each = now.slice();
        for (let i = 0; i < now.length; i++) { const d = was[i] - now[i]; if (now[i] > 1e-5 && d > 1e-3 * now[i]) first = Math.min(first, (now[i] * W) / d); }
        if (first < Infinity) { grows = false; te = first; }
      }
      const blow = k.B * q, h = k.node();
      if (blow < 0.3 || (h + blow <= k.max() + 0.3 && (k.vapour || h - blow >= k.min() - 0.3) && blow <= room() + 0.3)) return; // harmless even at its hardest
      if (!grows && t + te > P.max && going && s.V > 0.98 * V0 && !drains) { open.push(k.vapour ? `a vapour cavity in ${k.name} had not come to rest` : `the air at ${k.name} had not come to rest`); return; }
      if (grows) { if (!drains) open.push(k.vapour ? `a vapour cavity in ${k.name} was still growing` : `air was still being drawn in at ${k.name}`); return; }
      if (t + te <= P.max) open.push(k.vapour ? `a vapour cavity in ${k.name} had not closed yet` : `air was still leaving at ${k.name}`);
      else if (t + te < 10 * P.max) beyond.push(k.vapour ? `a vapour cavity in ${k.name} closes only after ${hm(t + te)}` : `the last air at ${k.name} leaves only after about ${hm(t + te)}, with a blow of up to ${blow.toFixed(1)} m`);

    });
    const now = open.join('; ');
    if (now !== this.why) { for (const x of this.why ? this.why.split('; ') : []) if (!open.includes(x)) this.seen.push(`${x.replace(/ (yet|still)\b/g, '')}: until ${Math.round(t - W)} s`); this.why = now; }
    this.pending = open; this.beyond = beyond; this.quiet = open.length ? 0 : this.quiet + 1;
    this.W = Math.max(4 * P.travel, 2, P2); // at least one full swing of the slowest tank
    return this.quiet >= 2 && t >= P.min;
  }
  /** What it is waiting for now, in words. */
  waiting(): string { return this.pending[0] ?? (this.quiet ? 'nothing more expected: one more look' : ''); }
  overtime(): boolean { return performance.now() - this.t0 > this.p.ms; }
  report(t: number, stopped: boolean): WatchReport { stopped ||= this.quiet > 0; return { settled: stopped, at: t, calm: Math.min(this.calm, t), beyond: this.beyond, seen: this.seen.slice(-8), pending: stopped ? [] : this.pending.length ? this.pending : ['the run ended before it could be shown that nothing more happens'] }; }
}
