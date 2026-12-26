// Tanks: one description for the day of operation, the steady state and the surge run. A separate filling pipe (from the top, with a float
// valve), a full tank, an empty one, overflow, and a shaft whose area changes.
import { runEPS } from '../src/engine/eps';
import { solveSteady } from '../src/engine/steady';
import { asTank, lossFromCv, tankLevel, tankNet, tankVolume } from '../src/engine/tanks';
import { runTransient, systemTravel } from '../src/engine/transient';
import { defaultSettings, type Network, type StorageTank } from '../src/engine/types';
import { notCovered, secondRun } from '../src/verify/second';
let ok = 0, bad = 0; const t = (n: string, c: boolean, d: unknown = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d !== '' ? ` (${d})` : ''}`); if (c) ok++; else bad++; };
const near = (a: number | undefined, b: number, e: number) => a !== undefined && Math.abs(a - b) <= e;
const pipe = (id: string, from: string, to: string, length: number, diameter = 0.3) => ({ id, from, to, length, diameter, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
// S ── in ──► T (bottom 50, water 3 m, 10 m across) ── out ──► J (draws 30 L/s) , the far end E
const net = (s: Partial<StorageTank> = {}, o: Partial<Network> = {}, head = 70): Network => ({ name: 't', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 40, head }, { id: 'A', kind: 'junction', x: 1, y: 0, elev: 30 }, { id: 'T', kind: 'reservoir', x: 2, y: 0, elev: 50, head: 53, storage: { initLevel: 3, minLevel: 0.5, maxLevel: 5, diameter: 10, ...s } }, { id: 'J', kind: 'junction', x: 3, y: 0, elev: 20, demand: 0.03 }, { id: 'E', kind: 'junction', x: 4, y: 0, elev: 20 }],
  pipes: [pipe('a', 'S', 'A', 500), pipe('in', 'A', 'T', 1000), pipe('out', 'T', 'J', 800), pipe('end', 'J', 'E', 200)], pumps: [], valves: [], event: { kind: 'none', targets: [], start: 0 }, settings: { ...defaultSettings(), duration: 30, runLength: 'fixed', accuracy: 'standard', pressureDependentDemand: false }, eps: { duration: 86400, hydStep: 3600, quality: 'none' }, ...o });
const both = (n: Network) => { const st = solveSteady(n), a = runTransient(n, { steady: st }), b = secondRun(n, st, { duration: n.settings.duration, dt: a.dt })!; let v = 0; for (const x of n.nodes) v = Math.max(v, Math.abs(a.nodeMax[x.id] - b.nodeMax[x.id]), Math.abs(a.nodeMin[x.id] - b.nodeMin[x.id])); return { a, b, v, st }; };

// ── the form ──
{ const n = net(), old = asTank({ id: 'W', kind: 'reservoir', x: 0, y: 0, elev: 90, head: 100, surface: { diameter: 2, bottom: 96, top: 103, inflow: 0.1 } });
  t('a tank of an older model comes over with the same levels', old.surface === undefined && old.storage?.base === 96 && old.storage.initLevel === 4 && old.storage.maxLevel === 7 && old.storage.inflow === 0.1);
  t('a network without tanks or filling pipes stays as it is', tankNet(tankNet(n)) === tankNet(n) || JSON.stringify(tankNet(tankNet(n))) === JSON.stringify(tankNet(n)));
  const s: StorageTank = { initLevel: 1, minLevel: 0, maxLevel: 4, diameter: 0, volumeCurve: [[0, 0], [2, 20], [4, 100]] }; t('volume and level of a table are each other\'s inverse', near(tankLevel(s, tankVolume(s, 3.1)), 3.1, 1e-9)); }

// ── the filling pipe ──
{ const inlet = { pipe: 'in' }, low = solveSteady(net({ inlet }, {}, 52)), joined = solveSteady(net({}, {}, 52));
  t('no water comes back through the filling pipe', near(low.flows.get('in'), 0, 1e-6) && joined.flows.get('in')! < -0.001 && near(low.flows.get('out'), 0.03, 1e-6), `${(joined.flows.get('in')! * 1000).toFixed(1)} L/s without it`);
  const top = { pipe: 'in', top: 4.5 }, q = (lv: number) => solveSteady(net({ inlet: top, initLevel: lv })).flows.get('in')!; const same = solveSteady({ ...net(), nodes: net().nodes.map((x) => (x.id === 'T' ? { ...x, storage: undefined, head: 54.5 } : x)) }).flows.get('in')!;
  t('a tank filled from the top takes the same flow whatever its level', near(q(1), q(4), 1e-7) && near(q(1), same, 1e-6), `${(q(1) * 1000).toFixed(1)} L/s`);
  t('once the water covers the inlet the level counts again', q(4.9) < q(4) - 1e-4); }
{ // a float valve: the level creeps up to where what comes in equals what goes out, and never passes the shut level
  const f = { start: 3.2, closed: 4.2, diameter: 0.2, kOpen: lossFromCv(0.05, 0.2) }, r = runEPS(net({ inlet: { pipe: 'in', top: 4.5, float: f } })), lv = r.level.T, q = r.flow.in, last = lv.length - 1;
  t('a float valve holds the tank below its shut level', Math.max(...lv) < 4.2 && lv[last] > 3.4 && near(q[last], 0.03, 2e-4), `${lv[last].toFixed(2)} m, ${(q[last] * 1000).toFixed(1)} L/s in and 30 out`);
  // the same by hand: dL/dt = (Qin − 0.03)/A with Qin from the pipe and the valve at its opening
  const n1 = (L: number) => solveSteady(net({ initLevel: L, inlet: { pipe: 'in', top: 4.5, float: f } })).flows.get('in')!; let L = 3; const A = Math.PI * 25; for (let k = 0; k < 24 * 12; k++) L += ((n1(L) - 0.03) * 300) / A;
  t('and fills as a small step by hand says', near(lv[last], L, 0.02), `${lv[last].toFixed(3)} / ${L.toFixed(3)} m`); }

// ── full, empty, overflow ──
{ const r = runEPS(net({ diameter: 4 })), k = r.times.length - 1; t('a full tank lets in only what leaves it, and stays full', near(r.level.T[k], 5, 1e-6) && near(r.head.T[k], 55, 1e-6) && near(r.flow.in[k], 0.03, 1e-6) && near(r.flow.a[k], 0.03, 1e-6), `${(r.flow.in[k] * 1000).toFixed(2)} L/s`);
  const o = runEPS(net({ diameter: 4, overflow: true })), i = o.times.length - 1, qin = o.flow.in[i]; t('one that may overflow keeps filling, and spills the rest', qin > 0.05 && near(o.level.T[i], 5, 1e-6) && o.spilled.T > 1000 && o.warnings.some((w) => /overflows/.test(w)), `${o.spilled.T.toFixed(0)} m³ in a day`);
  const e = runEPS(net({ diameter: 4 }, {}, 45)), m = e.times.length - 1; t('an empty tank gives nothing', near(e.level.T[m], 0.5, 1e-6) && Math.abs(e.flow.out[m]) < 1e-6 && e.log.some((x) => /empty/.test(x.text)));
  const u = runEPS(net({ diameter: 4 }, {}, 53)), lu = u.level.T.slice(-12); t('a tank too small for the time step settles instead of swinging', Math.max(...lu) - Math.min(...lu) < 0.05 && u.warnings.some((w) => /small for the time step/.test(w)), `${Math.min(...lu).toFixed(2)}–${Math.max(...lu).toFixed(2)} m`);
  const w = runEPS(net({ diameter: 4 }, {}, 50.8)), z = w.times.length - 1; t('an empty tank passes on what reaches it', near(w.level.T[z], 0.5, 1e-6) && near(w.flow.out[z], w.flow.in[z], 1e-5) && w.flow.in[z] > 0.005 && w.flow.in[z] < 0.03, `${(w.flow.in[z] * 1000).toFixed(3)} L/s in, ${(w.flow.out[z] * 1000).toFixed(3)} out, ${w.level.T[z]}`); }

// ── surge ──
{ // the draw-off shuts: the wave runs up the outlet pipe and stops at the tank
  const ev: Partial<Network> = {}, shut = (s: Partial<StorageTank>) => { const n = net(s, ev); n.nodes[3].flowSchedule = { mode: 'table', table: [[0, 0], [1, 0], [3, -0.01]] }; return n; };
  const g = both(shut({ inlet: { pipe: 'in', top: 4.5 } })), h = solveSteady(shut({ inlet: { pipe: 'in', top: 4.5 } })).heads.get('A')!;
  t('no pressure wave passes from the outlet pipe to a pipe that fills from the top', g.a.nodeMax.J - g.st.heads.get('J')! > 5 && Math.abs(g.a.nodeMax.A - h) < 0.05 && Math.abs(g.a.nodeMin.A - h) < 0.05, `${(g.a.nodeMax.J - g.st.heads.get('J')!).toFixed(0)} m at the draw-off, ${(g.a.nodeMax.A - h).toFixed(3)} m on the filling side`);
  t('the second calculation covers it and agrees', !notCovered(shut({ inlet: { pipe: 'in', top: 4.5 } })).length && g.v < 0.4, `${g.v.toFixed(2)} m`);
  const rise = g.a.stores!.T.highest - 53, qin = g.st.flows.get('in')!, want = ((qin - 0.03) * 2 + (qin - 0.02) * 28) / (Math.PI * 25); t('what the filling pipe brings lifts the tank', near(rise, want, 0.02 * want + 2e-3), `${(rise * 1000).toFixed(0)} / ${(want * 1000).toFixed(0)} mm`); }
{ // the source falls: water stands in a pipe that ends in the water behind its valve, and leaves one that fills from above
  const drop = (s: Partial<StorageTank>) => { const n = net({ diameter: 2, ...s }, {}, 56); n.nodes[0].headSchedule = { mode: 'table', table: [[0, 0], [1, 0], [3, -25]] }; return n; };
  const v = both(drop({ inlet: { pipe: 'in' } })), o = both(drop({})), f = both(drop({ inlet: { pipe: 'in', top: 4.5, float: { start: 3.05, closed: 4.2, diameter: 0.25, kOpen: 2 } } }));
  t('when the source fails the tank does not run back through its filling pipe', v.a.stores!.T.lowest > o.a.stores!.T.lowest + 0.005 && v.a.nodeMin.A < 45, `${((53 - v.a.stores!.T.lowest) * 1000).toFixed(0)} / ${((53 - o.a.stores!.T.lowest) * 1000).toFixed(0)} mm`);
  t('both calculations agree, also with a float valve', v.v < 1 && f.v < 1 && o.v < 1, [v.v, f.v, o.v].map((x) => x.toFixed(2)).join(' / ')); }
{ // a small tank runs empty, and air follows the water
  const n = net({ diameter: 0.6, initLevel: 1, minLevel: 0, inlet: { pipe: 'in' } }, {}, 40); n.settings.duration = 60; const g = both(n), s = g.a.stores!.T, when = (1 * Math.PI * 0.09) / 0.03;
  t('a small tank runs empty when its water is used up', near(s.emptyAt, when, 0.2) && g.a.warnings.some((w) => /ran empty/.test(w)), `${s.emptyAt?.toFixed(1)} s, by hand ${when.toFixed(1)}`);
  t('from then on the water stands in the pipe below it', near(g.a.nodeMin.T, 50 - ((0.03 * (60 - when)) / (Math.PI * 0.0225)) * (30 / 800), 0.03) && g.v < 1, `${g.a.nodeMin.T.toFixed(1)} m, second calculation within ${g.v.toFixed(2)} m`);
  const left = -(s.lowest - 50); t('its level is its bottom', Math.abs(left) < 1e-9); }
{ // a shaft with a chamber: slower where it is wide
  const n = (c?: [number, number][]) => { const m = net({ diameter: 1, volumeCurve: c, initLevel: 3, maxLevel: 12 }); m.nodes[3].flowSchedule = { mode: 'table', table: [[0, 0], [1, 0], [6, -0.03]] }; m.settings.duration = 120; return m; }, a = Math.PI / 4, narrow = both(n()), wide = both(n([[0, 0], [4, 4 * a], [12, 4 * a + 8 * 10 * a]]));
  t('a shaft slows down where it widens', wide.a.stores!.T.highest < narrow.a.stores!.T.highest - 1 && wide.a.stores!.T.highest > 54, `${wide.a.stores!.T.highest.toFixed(2)} against ${narrow.a.stores!.T.highest.toFixed(2)} m`); t('and the second calculation sees it, too', wide.v < 0.3 && narrow.v < 0.3, `${wide.v.toFixed(2)} / ${narrow.v.toFixed(2)}`);
  const over = n(); over.nodes[2].storage!.maxLevel = 4; const w = structuredClone(over); w.nodes[2].storage!.weir = { coefficient: 1.8, length: 1 }; const p = both(over), q = both(w); t('over the top: gone at once, or over a weir with some depth', near(p.a.stores!.T.highest, 54, 1e-6) && q.a.stores!.T.highest > 54.02 && q.a.stores!.T.highest < 54.4 && p.a.stores!.T.spilled > 1 && q.v < 0.3, `${p.a.stores!.T.spilled.toFixed(1)} m³, ${((q.a.stores!.T.highest - 54) * 100).toFixed(0)} cm`); }
{ // a tank filled from above parts the line for the waves: the long side sets the time scale, wherever the tank stands in the file
  const j = (id: string, elev: number, demand = 0) => ({ id, kind: 'junction' as const, x: 0, y: 0, elev, demand }), pipe = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.4, roughness: 0.1, wavespeed: 1000, pressureClass: 160 });
  const T = { id: 'T', kind: 'reservoir' as const, x: 0, y: 0, elev: 40, head: 43, storage: { initLevel: 3, minLevel: 0.5, maxLevel: 5, diameter: 12, inlet: { pipe: 'fill', top: 5.3 } } }, S = { id: 'S', kind: 'reservoir' as const, x: 0, y: 0, elev: 60, head: 64 };
  const m = (nodes: Network['nodes']): Network => ({ name: 'parted', nodes, pipes: [pipe('a', 'S', 'J', 4000), pipe('fill', 'J', 'T', 3000), pipe('out', 'T', 'O', 200)], pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: defaultSettings() });
  const a = systemTravel(tankNet(m([T, S, j('J', 20), j('O', 30, 0.05)]))), b = systemTravel(tankNet(m([S, j('J', 20), j('O', 30, 0.05), T]))); t('the long side of a parted line sets the time scale', Math.abs(a - 7) < 1e-6 && a === b, `${a} s`); }
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
