// Filling and draining (engine/filling.ts) against closed-form results and balances.
import { drainSag, fillLine, lineShape, type FillLine } from '../src/engine/filling';
import { airValveMassRate, airValveModel } from '../src/engine/devices';
import { G, HB, RHO, type AirValve } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const area = (d: number) => (Math.PI / 4) * d * d, near = (a: number, b: number, r: number) => Math.abs(a - b) <= r * Math.abs(b);
const big: AirValve = { inDiameter: 0.3, outDiameter: 0.3, cdIn: 0.6, cdOut: 0.6 };
const line = (points: [number, number][], D: number, vents: [number, AirValve][] = [], rough = 0.1): FillLine => ({ points: points.map(([ch, z]) => ({ ch, z })), bore: [{ ch: 0, D, rough }], vents: vents.map(([ch, valve]) => ({ ch, id: `AV${ch}`, valve })), wavespeed: 1000 });

{ // a horizontal pipe fed at a constant head: the front settles at √(2gH/(1+K+fL/D))
  const H = 5, D = 0.5, r = fillLine(line([[0, 0], [2000, 0]], D), { source: { kind: 'head', h: H, k: 0.5 }, end: 'open' });
  const at = (x: number) => { const f = r.frames.reduce((b, q) => (Math.abs(q.wet[0][1] - x) < Math.abs(b.wet[0][1] - x) ? q : b)); return { v: f.q / area(D), L: f.wet[0][1] }; };
  const theory = (L: number) => { let v = 1; for (let i = 0; i < 50; i++) { const re = (v * D) / 1.004e-6, f = 0.25 / Math.log10(0.1e-3 / (3.7 * D) + 5.74 / re ** 0.9) ** 2; v = Math.sqrt((2 * G * H) / (1 + 0.5 + (f * L) / D)); } return v; };
  const a = at(1000), b = at(1900);
  // the growing column carries inertia, so it runs a little above the balance of the moment
  t('constant head, horizontal: the front follows √(2gH/(1+K+fL/D))', a.v >= theory(a.L) * 0.99 && near(a.v, theory(a.L), 0.12) && near(b.v, theory(b.L), 0.08), `${a.v.toFixed(2)} vs ${theory(a.L).toFixed(2)} m/s at ${a.L.toFixed(0)} m`);
  t('it fills to the end', r.complete && r.frames[r.frames.length - 1].wet[0][1] === 2000);
}
{ // constant flow over two crests: time = volume / flow, and the pockets close in order
  const L = line([[0, 0], [500, 10], [900, 2], [1400, 12], [1800, 4], [2200, 15]], 0.4, [[500, big], [1400, big]]), q = 0.3 * area(0.4), s = lineShape(L);
  t('crests and sags are found', s.crests.join() === '500,1400' && s.sags.join() === '900,1800', `${s.crests} | ${s.sags}`);
  const r = fillLine(L, { source: { kind: 'flow', q }, end: 'open' });
  t('filling time is the volume over the flow', r.complete && near(r.time, r.volume / q, 0.01) && near(r.volume, 2200 * area(0.4), 1e-3), `${(r.time / 60).toFixed(1)} min`);
  t('each pocket closes at its air valve, one after the other', r.pockets.every((p) => p.closedAt! > 0 && !p.trapped) && r.pockets[0].closedAt! < r.pockets[1].closedAt!, r.pockets.map((p) => `${(p.closedAt! / 60).toFixed(0)} min`).join(', '));
  t('large valves hardly raise the air pressure', Math.max(...r.pockets.map((p) => p.maxP)) < 0.05);
  t('the impact is a·Δv/2g with Δv at least the filling velocity', r.pockets.every((p) => p.dv! >= 0.299 && near(p.slam!, (1000 * p.dv!) / (2 * G), 1e-9)), r.pockets.map((p) => `${p.dv!.toFixed(2)} m/s, ${p.slam!.toFixed(1)} m`).join('; '));
  const fast = fillLine(L, { source: { kind: 'flow', q: 3 * q }, end: 'open' });
  t('three times the flow: a third of the time, about three times the impact', near(fast.time, r.time / 3, 0.02) && near(fast.pockets[0].slam!, 3 * r.pockets[0].slam!, 0.25), `${fast.pockets[0].slam!.toFixed(1)} m`);
}
{ // the air pressure at a small valve is the one at which it passes the filling flow
  const v: AirValve = { inDiameter: 0.05, outDiameter: 0.025, cdIn: 0.6, cdOut: 0.6 }, D = 0.4, q = 0.3 * area(D);
  const r = fillLine(line([[0, 0], [1500, 6]], D, [[1500, v]]), { source: { kind: 'flow', q }, end: 'closed' });
  const m = airValveModel(v), PA = RHO * G * HB; let lo = PA, hi = 6 * PA;
  for (let i = 0; i < 60; i++) { const p = (lo + hi) / 2; if (-airValveMassRate(m, p, 1) < (p / (287 * 293.15)) * q) lo = p; else hi = p; }
  const pv = r.pockets[r.pockets.length - 1];
  t('a small air valve: the back-pressure is where it passes the flow', near(pv.maxP, (lo - PA) / (RHO * G), 0.03), `${pv.maxP.toFixed(2)} vs ${((lo - PA) / (RHO * G)).toFixed(2)} m`);
  t('a closed end is struck with the full velocity: a·v/g', near(pv.slam!, (1000 * 0.3) / G, 0.02), `${pv.slam!.toFixed(1)} m`);
}
{ // no air valve at the crest: the air is trapped and said so; a weak source is stopped by it
  const L = line([[0, 0], [500, 10], [900, 2], [1500, 14]], 0.4);
  const r = fillLine(L, { source: { kind: 'flow', q: 0.05 }, end: 'open' });
  t('without an air valve the air stays trapped, with a warning', !!r.pockets[0].trapped && r.pockets[0].trapped! > 1 && r.warnings.some((w) => /trapped/.test(w)) && r.warnings.some((w) => /No air valve/.test(w)), `${r.pockets[0].trapped?.toFixed(1)} m³`);
  const weak = fillLine(L, { source: { kind: 'head', h: 8, k: 1 }, end: 'open', maxTime: 7200 });
  t('a source lower than the crest never gets over it', !weak.complete && weak.frames[weak.frames.length - 1].wet[0][1] < 405 && weak.warnings.some((w) => /cannot push/.test(w)), `${weak.frames[weak.frames.length - 1].wet[0][1].toFixed(0)} m, ${weak.warnings.join(' | ')}`);
}
{ // draining a slope through a small opening: Torricelli, t = 2A'√h/(Cd·a·√2g) with the plan area A' = V/h
  const D = 0.3, h = 12, Lp = 600, d = 0.05, r = drainSag(line([[0, h], [Lp, 0]], D, [[0, big]]), { at: Lp, diameter: d });
  const th = (2 * area(D) * Lp) / (0.6 * area(d) * Math.sqrt(2 * G * h));
  t('draining time follows Torricelli', r.complete && near(r.time, th, 0.03), `${(r.time / 60).toFixed(1)} vs ${(th / 60).toFixed(1)} min`);
  const tiny = fillLine(line([[0, 0], [1500, 6]], D, [[1500, { inDiameter: 0.05, outDiameter: 0.01 }]]), { source: { kind: 'flow', q: 0.3 * area(0.4) }, end: 'closed' });
  t('an air valve that can never pass the flow is reported', !tiny.complete && tiny.warnings.some((w) => /too small/.test(w)));
  t('all the water leaves', near(r.volume, area(D) * Lp, 0.02));
  const two = drainSag(line([[0, 8], [400, 0], [900, 8]], D, [[0, big], [900, big]]), { at: 400, diameter: 0.08 });
  t('both arms of a sag drain', two.complete && near(two.volume, area(D) * 900, 0.02));
  const none = drainSag(line([[0, 25], [600, 0]], D), { at: 600, diameter: 0.15 });
  t('without an air valve the vacuum holds the water', !none.complete && none.pockets[0].minP < -9 && none.warnings.some((w) => /No air valve/.test(w)), `${none.pockets[0].minP.toFixed(1)} m`);
  const small = drainSag(line([[0, 25], [600, 0]], D, [[0, { inDiameter: 0.02, outDiameter: 0.02 }]]), { at: 600, diameter: 0.15 });
  t('a small air valve leaves a partial vacuum', small.complete && small.pockets[0].minP < -1 && small.pockets[0].minP > -10, `${small.pockets[0].minP.toFixed(1)} m`);
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
