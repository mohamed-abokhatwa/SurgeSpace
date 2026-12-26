// Random but physically sensible systems for the attack runs: pumped mains over hills, gravity mains, branches, loops,
// with random devices and operations. The same seed always gives the same system.
import { defaultSettings, type Network, type NetNode, type Pipe, type TransientEvent } from '../../src/engine/types';

export const rng = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const D = [0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.4, 1.8, 2.4];
const r3 = (x: number) => +x.toFixed(3);

export interface Made { net: Network; tags: string[] }
export function make(seed: number): Made {
  const R = rng(seed), u = (a: number, b: number) => a + (b - a) * R(), pick = <T,>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)], yes = (p: number) => R() < p, tags: string[] = [];
  const pumped = yes(0.65), kind = pick(['line', 'line', 'branch', 'loop'] as const); tags.push(pumped ? 'pumped' : 'gravity', kind);
  const d = pick(D.slice(1)), V = yes(0.8) ? u(0.5, 2) : u(0.2, 3.5), Q = (Math.PI / 4) * d * d * V, a = pick([250, 300, 450, 800, 1000, 1200, 1400]), n = 3 + Math.floor(u(0, 6)), L = yes(0.9) ? u(300, 12000) : u(12000, 60000), eps = pick([0.03, 0.1, 0.5]);
  const nodes: NetNode[] = [], pipes: Pipe[] = [], seg = Array.from({ length: n }, () => u(0.3, 1.7)), sum = seg.reduce((x, y) => x + y, 0);
  const loss = (len: number, dia: number, q: number) => (0.02 * len * (q / ((Math.PI / 4) * dia * dia)) ** 2) / (2 * 9.81 * dia);
  const lift = pumped ? u(5, 90) : 0, hf = loss(L, d, Q), z0 = u(0, 50), end = z0 + lift + 5;
  const src = pumped ? z0 + u(2, 8) : z0 + hf + u(25, 80);
  nodes.push({ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: r3(src - 4), head: r3(src) });
  const up = pumped ? 'd' : 'S'; let x = 0;
  if (pumped) { nodes.push({ id: 'u', kind: 'junction', x: 10, y: 0, elev: r3(z0) }, { id: 'd', kind: 'junction', x: 20, y: 0, elev: r3(z0) }); pipes.push({ id: 'suc', from: 'S', to: 'u', length: r3(u(5, 40)), diameter: d, roughness: eps, wavespeed: a, pressureClass: 160 }); }
  let last = up, left = L; const line: string[] = [];
  const dia = () => (yes(0.3) ? pick(D.filter((q) => q >= d * 0.7 && q <= d * 1.4)) : d);
  for (let i = 0; i < n; i++) {
    const len = (seg[i] / sum) * L; x += len; left -= len; const isEnd = i === n - 1, id = isEnd ? 'E' : `n${i}`;
    // ground below the running head by a sensible pressure, with hills
    const hgl = pumped ? end + loss(left, d, Q) : src - loss(L - left, d, Q);
    if (isEnd) nodes.push({ id, kind: 'reservoir', x: r3(x), y: 0, elev: r3((pumped ? end : src - hf) - 4), head: r3(pumped ? end : src - hf) }); else { nodes.push({ id, kind: 'junction', x: r3(x), y: 0, elev: r3(hgl - u(8, Math.max(12, Math.min(70, hgl)))) }); line.push(id); }
    pipes.push({ id: `p${i}`, from: last, to: id, length: r3(len), diameter: dia(), roughness: eps, wavespeed: yes(0.8) ? a : pick([400, 1000, 1200]), pressureClass: 160, ...(yes(0.15) ? { minorLoss: r3(u(0.5, 10)) } : {}) });
    last = id;
  }
  const at = (id: string) => nodes.find((q) => q.id === id)!;
  if (kind === 'branch') { const b = pick(line), z = at(b).elev, dd = pick(D.filter((q) => q <= d)); nodes.push({ id: 'b1', kind: 'junction', x: at(b).x, y: 500, elev: r3(z + u(-10, 3)), demand: r3(Q * u(0.05, 0.25)) }); pipes.push({ id: 'arm', from: b, to: 'b1', length: r3(u(100, 2500)), diameter: dd, roughness: eps, wavespeed: a, pressureClass: 160 }); }
  if (kind === 'loop' && line.length > 1) { const i = Math.floor(u(0, line.length - 1)), j = i + 1 + Math.floor(u(0, line.length - i - 1)); nodes.push({ id: 'l1', kind: 'junction', x: (at(line[i]).x + at(line[j]).x) / 2, y: 400, elev: r3(Math.min(at(line[i]).elev, at(line[j]).elev) - u(0, 5)), demand: r3(Q * u(0, 0.2)) }); pipes.push({ id: 'la', from: line[i], to: 'l1', length: r3(u(200, 3000)), diameter: d * 0.7, roughness: eps, wavespeed: a, pressureClass: 160 }, { id: 'lb', from: 'l1', to: line[j], length: r3(u(200, 3000)), diameter: d * 0.7, roughness: eps, wavespeed: a, pressureClass: 160 }); }
  const net: Network = { name: `attack ${seed}`, nodes, pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), duration: Math.min(90, 10 + (12 * L) / a), runLength: 'fixed', accuracy: 'standard' as never, unsteadyFriction: yes(0.5) } } as Network;
  const events: TransientEvent[] = [];
  if (pumped) {
    const H = lift + 5 + hf + (z0 - src) + (pipes.reduce((s, p) => s + (p.minorLoss ?? 0) * V * V / 19.62, 0)), m = pick([1, 1, 2, 3]), q = Q / m, long = yes(0.3); tags.push(`${m} pump${m > 1 ? 's' : ''}`);
    const P = (9810 * q * H) / 0.8 / 1000, J = r3(Math.max(0.05, 0.03 * P ** 1.1 * u(0.5, 3)));
    for (let k = 0; k < m; k++) net.pumps.push({ id: `P${k}`, from: 'u', to: 'd', curve: long ? [0, 0.3, 0.6, 0.85, 1, 1.2, 1.45].map((f) => [r3(q * f * 1000) / 1000, r3(H * (1.3 - 0.3 * f * f))]) as [number, number][] : [[0, r3(1.3 * H)], [q, r3(H)], [1.5 * q, r3(0.6 * H)]], ...(long ? { bepFlow: q } : {}), efficiency: 0.8, speed: 1480, inertia: J, checkValve: true, on: true });
    const op = pick(['trip', 'trip', 'trip', 'one', 'stagger', 'ramp', 'restart'] as const); tags.push(op);
    const ids = net.pumps.map((p) => p.id);
    if (op === 'one' || (op === 'stagger' && m === 1)) events.push({ kind: 'pumpTrip', targets: [ids[0]], start: 1 });
    else if (op === 'stagger') ids.forEach((id, k) => events.push({ kind: 'pumpTrip', targets: [id], start: 1 + k * r3(u(2, 9)) }));
    else if (op === 'ramp') events.push({ kind: 'pumpTrip', pumpMode: 'ramp', targets: ids, start: 1, duration: r3(u(3, 25)) });
    else { events.push({ kind: 'pumpTrip', targets: ids, start: 1 }); if (op === 'restart') events.push({ kind: 'pumpTrip', pumpMode: 'start', targets: ids, start: r3(u(15, 40)), duration: r3(u(2, 10)) }); }
  }
  if (!pumped || yes(0.12)) { // a valve in front of the last pipe
    const lp = pipes.find((p) => p.to === 'E')!, b = at(lp.from), law = pick(['area', 'gate', 'butterfly', 'ball', 'globe'] as const), open = yes(0.2);
    nodes.push({ ...b, id: 'v', x: b.x + 1, airValve: undefined, demand: undefined }); net.valves.push({ id: 'V', from: b.id, to: 'v', diameter: lp.diameter, k0: r3(u(0.2, 5)), opening: open ? r3(u(0.2, 0.5)) : 1, law }); lp.from = 'v'; tags.push('valve', law);
    if (!pumped || yes(0.5)) events.push(open ? { kind: 'valveOpen', targets: ['V'], start: 1, duration: r3(u(2, 40)), finalOpening: 1 } : { kind: 'valveClose', targets: ['V'], start: 1, duration: r3(u(2, 40)), finalOpening: yes(0.7) ? 0 : 0.2 });
  }
  net.event = events[0] ?? net.event; net.extraEvents = events.slice(1); if (!net.extraEvents.length) delete net.extraEvents;
  if (yes(0.35)) { const w = at(pumped ? 'd' : pick(line)), vol = r3(Math.max(0.3, Q * u(4, 40))); w.vessel = { volume: vol, gasVolume: r3(vol * u(0.25, 0.5)), n: pick([1, 1.2, 1.4]), connDiameter: r3(d * u(0.3, 0.8)), kIn: r3(u(0.5, 5)), kOut: r3(u(0.5, 3)), ...(yes(0.25) ? { bladder: true } : {}) }; tags.push('vessel'); }
  if (yes(0.35)) { const hi = [...line].map(at).filter((q) => !q.vessel).sort((p, q) => q.elev - p.elev)[0]; if (hi) { const o = r3(d * u(0.05, 0.2)); hi.airValve = { inDiameter: o, outDiameter: r3(o * pick([1, 0.5, 0.2])), type: pick(['double', 'double', 'vacuumBreaker']) }; tags.push('air valve'); } }
  if (yes(0.12)) { const w = at(pick(line)); if (!w.vessel && !w.airValve) { w.tank = { diameter: r3(d * u(3, 10)), bottomElev: w.elev, topElev: w.elev + 200, connDiameter: r3(d * u(0.4, 1)), kIn: 1, kOut: 1 }; tags.push('standpipe'); } }
  if (yes(0.12)) { const w = at(pick(line)); if (!w.vessel && !w.airValve && !w.tank) { w.tank = { diameter: r3(Math.max(1, d * u(3, 10))), bottomElev: w.elev + 0.5, topElev: w.elev + 6, connDiameter: r3(d * 0.6), kIn: 1, kOut: 1, oneWay: true, initialLevel: w.elev + 5 }; tags.push('one-way tank'); } }
  // the less common devices, settings and shapes, a few at a time
  const free = () => { const c = line.map(at).filter((q) => !q.vessel && !q.airValve && !q.tank && !q.relief && !q.sav); return c.length ? pick(c) : undefined; }, S0 = net.settings;
  const press = (q: NetNode) => (pumped ? end + hf : src) - q.elev;
  if (yes(0.1)) { S0.friction = 'HW'; for (const p of pipes) p.roughness = pick([100, 120, 140]); tags.push('Hazen-Williams'); }
  if (yes(0.3)) for (const p of pipes) if (yes(0.4) && p.length > 100) { const z1 = at(p.from).elev, z2 = at(p.to).elev; p.profile = [0.3, 0.7].map((f) => ({ s: r3(p.length * f), z: r3(z1 + (z2 - z1) * f - u(0, 6)) })); }
  if (yes(0.12)) { const w = free(); if (w) { w.relief = yes(0.5) ? { setHead: r3(press(w) * u(1.05, 1.4) + 2), capacity: 0, diameter: r3(d * u(0.15, 0.5)) } : { setHead: r3(press(w) * u(1.05, 1.4) + 2), capacity: r3(Q * u(0.2, 1)) }; tags.push('relief valve'); } }
  if (pumped && yes(0.08)) { const w = at('d'); if (!w.vessel) { w.sav = { diameter: r3(d * u(0.1, 0.35)), lowSet: r3((w.head ?? end + hf - w.elev) * u(0.5, 0.85)), openTime: r3(u(1, 4)), holdTime: r3(u(0, 10)), closeTime: r3(u(10, 40)) }; tags.push('surge anticipation'); } }
  if (yes(0.08)) { const w = free(); if (w) { w.emitter = r3((Q * u(0.02, 0.1) / Math.sqrt(Math.max(press(w), 5))) * 1e6) / 1e6; tags.push('emitter'); } }
  if (yes(0.1)) { const p = pick(pipes); if (p.id !== 'arm') { const how = pick(['ideal', 'ideal', 'delay', 'velocity', 'dynamic', 'lift'] as const), kOpen = r3(u(0.5, 3)); p.checkValve = how === 'ideal' ? { mode: 'ideal', kOpen } : how === 'lift' ? { mode: 'ideal', kOpen, openHead: r3(u(0.2, 2)) } : how === 'delay' ? { mode: 'delay', kOpen, delay: r3(u(0, 0.5)), closeTime: r3(u(0, 1)) } : how === 'velocity' ? { mode: 'velocity', kOpen, reverseVelocity: r3(u(0.05, 0.4)), closeTime: r3(u(0, 0.5)) } : { mode: 'dynamic', kOpen, dynamic: [[0, 0], [2, 0.15], [10, 0.5]] }; tags.push(how === 'ideal' ? 'pipe check valve' : `late check valve (${how})`); } }
  const ve = nodes.find((q) => q.vessel)?.vessel; if (ve && yes(0.5)) {
    const how = pick(['horizontal', 'sphere', 'bypass', 'dip', 'long connection', 'precharge'] as const); tags.push(how);
    if (how === 'horizontal' || how === 'sphere') ve.shape = how; else if (how === 'bypass') { ve.inlet = 'checkBypass'; ve.bypassDiameter = r3(ve.connDiameter * u(0.2, 0.5)); ve.bypassK = 1.5; } else if (how === 'dip') ve.dipTubeHeight = r3(0.1 * Math.cbrt((2 * ve.volume) / Math.PI)); else if (how === 'long connection') ve.connLength = r3(u(2, 20)); else { ve.gasInput = 'precharge'; ve.bladder = true; ve.prechargeHead = r3(0.4 * press(nodes.find((q) => q.vessel)!)); }
  }
  const av = nodes.find((q) => q.airValve)?.airValve; if (av && yes(0.3)) { if (yes(0.5)) { av.type = 'threeStage'; av.switchHead = 0.5; tags.push('three-stage'); } else { const zero = yes(0.4), k = (o: number) => [...(zero ? [0.25] : []), 5, 10, 20, 40, 70].map((kPa): [number, number] => [kPa === 0.25 ? 0 : kPa, r3(3600 * 0.6 * 0.785 * o * o * Math.sqrt(2 * kPa * 1000 / 1.29))]); av.type = 'curve'; av.inCurve = k(av.inDiameter); av.outCurve = k(av.outDiameter); tags.push('maker curves'); } }
  if (yes(0.06)) { at('E').headSchedule = { mode: 'sine', amplitude: r3(u(0.2, 2)), period: r3(u(5, 60)) }; tags.push('moving level'); }
  if (yes(0.08)) { const w = at('E'); w.surface = { diameter: r3(d * u(4, 15)), bottom: w.elev, top: r3(w.head! + 3) }; delete w.headSchedule; tags.push('small tank'); }
  for (const e of events) if (e.kind !== 'pumpTrip' && yes(0.25)) { const T = e.duration ?? 10, f = e.finalOpening ?? 0, o0 = net.valves[0].opening; if (yes(0.5)) { e.exponent = pick([0.5, 1.5, 2]); tags.push('exponent'); } else { e.curve = [[0, o0], [r3(T * 0.3), r3(o0 + (f - o0) * 0.7)], [T, f]]; tags.push('two-stage'); } }
  for (const p of net.pumps) if (yes(0.12)) { p.controlValve = { closeTime: r3(u(1, 20)), ...(yes(0.3) ? { openTime: r3(u(3, 20)) } : {}), ...(yes(0.4) ? { valveFirst: true } : {}), law: pick(['butterfly', 'globe', 'area'] as const), kOpen: r3(u(0.3, 4)) }; if (!tags.includes('pump control valve')) tags.push('pump control valve'); }
  if (ve && yes(0.15)) { const Dt = Math.cbrt((4 * ve.volume) / (3 * Math.PI)), tube = r3(1.5 * Dt); ve.shape = 'vertical'; ve.diameter = r3(Dt); delete ve.gasInput; delete ve.bladder; delete ve.prechargeHead; delete ve.dipTubeHeight; ve.dipTube = { length: tube, diameter: r3(d * u(0.15, 0.4)) }; tags.push('dipping tube'); }
  if (yes(0.06)) { const w = at('E'); delete w.surface; delete w.headSchedule; w.topInlet = r3(w.head! + u(0.2, 1.5)); tags.push('filled from the top'); }
  if (av && yes(0.15)) { av.initialAir = r3(d * d * u(0.5, 8)); tags.push('air at the start'); } if (av && av.type === 'threeStage' && yes(0.4)) av.switchVolume = r3(d * d * u(0.2, 2));
  if (yes(0.06)) { const w = free(); if (w) { w.flowSchedule = yes(0.5) ? { mode: 'sine', amplitude: r3(Q * u(0.05, 0.2)), period: r3(u(4, 40)) } : { mode: 'table', table: [[0, 0], [2, 0], [r3(u(3, 12)), r3(Q * u(0.05, 0.25))]] }; tags.push('changing outflow'); } }
  if (yes(0.05)) { const w = free(); if (w) { w.outlet = { diameter: 0.1, trigger: 'time', time: 3, openTime: r3(u(0, 5)), ...(yes(0.5) ? { curve: [[0, 0], [20, r3(Q * 0.1)], [80, r3(Q * 0.2)]] } : { diameter: r3(d * 0.2) }) }; tags.push('outlet'); } }
  { // one pump behind a check valve that takes its time, so that the water turns through the impeller (its own random numbers: the other systems stay as they were)
    const R2 = rng(seed ^ 0x3c6ef372), P = net.pumps[0]; if (net.pumps.length === 1 && P.checkValve && !P.controlValve && (R2() < 0.12 || process.env.LATE)) {
      nodes.push({ ...at('d'), id: 'dp', vessel: undefined, sav: undefined, airValve: undefined, relief: undefined, demand: undefined }); P.to = 'dp'; P.checkValve = false; delete P.checkSpec; P.fourQuadrant = 'generic';
      net.valves.push({ id: 'NRV', from: 'dp', to: 'd', diameter: d, k0: r3(0.5 + 2 * R2()), opening: 1, check: true, checkSpec: { mode: 'delay', delay: 0, closeTime: r3(0.2 + 2 * R2()) } }); tags.push('late check valve at the pump');
    }
  }
  { // relief and anticipation valves that take their time, close lower than they open, stand against a pressure or open again (own random numbers)
    const R3 = rng(seed ^ 0x1f83d9ab), v = (a: number, b: number) => a + (b - a) * R3(), all = !!process.env.RELIEF;
    if (all && !nodes.some((q) => q.relief)) { const w = free(); if (w) { w.relief = { setHead: r3(press(w) * v(1.02, 1.3) + 1), capacity: 0, diameter: r3(d * v(0.15, 0.5)) }; tags.push('relief valve'); } }
    if (all && !nodes.some((q) => q.sav)) { const w = free(); if (w) { w.sav = { diameter: r3(d * v(0.1, 0.35)), lowSet: r3(Math.max(1, ((pumped ? end : src - hf) - w.elev) * v(0.3, 0.8))), openTime: r3(v(0.2, 4)), holdTime: r3(v(0, 10)), closeTime: r3(v(3, 40)) }; tags.push('surge anticipation'); } }
    for (const q of nodes) {
      if (q.relief && (all || R3() < 0.7)) { const o = q.relief; o.openTime = r3(v(0.05, 2)); o.closeTime = r3(v(0.1, 10)); if (R3() < 0.5) o.closeHead = r3(o.setHead * v(0.8, 0.97)); if (R3() < 0.3) o.backHead = r3(o.setHead * v(0.05, 0.4)); tags.push('slow relief'); }
      if (q.sav && (all || R3() < 0.5)) { if (R3() < 0.6) q.sav.highSet = r3(press(q) * v(1.1, 1.5) + 2); q.sav.again = (['closed', 'recovered', 'never'] as const)[Math.floor(v(0, 3))]; }
    }
  }
  { // outlets that run from the start, close or stay open, with air in front of them; anticipators that close by the pressure (own random numbers)
    const R4 = rng(seed ^ 0x5be0cd19), v = (a: number, b: number) => a + (b - a) * R4(), all = !!process.env.OUT;
    if ((all || R4() < 0.08) && !nodes.some((q) => q.outlet)) { const w = free(); if (w) { const k = R4(); w.outlet = { diameter: r3(d * v(0.08, 0.35)), trigger: 'time', ...(k < 0.35 ? { time: r3(v(1, 4)), openTime: r3(v(0, 6)) } : { closes: true, ...(k < 0.7 ? { time: r3(v(1, 4)), openTime: r3(v(0.2, 12)) } : {}), ...(R4() < 0.35 ? { initialAir: r3(d * d * v(0.5, 8)) } : {}) }) }; tags.push(w.outlet.initialAir ? 'outlet with air' : w.outlet.closes ? 'running outlet' : 'outlet'); } }
    for (const q of nodes) if (q.sav && (all ? R4() < 0.5 : R4() < 0.2)) { q.sav.closeOn = 'pressure'; tags.push('closes by pressure'); }
  }
  { // tanks that fill, empty and spill, with a pipe of their own to fill them, from the top, through a float valve (own random numbers)
    const R5 = rng(seed ^ 0x2f1b4c6d), v = (a: number, b: number) => a + (b - a) * R5(), all = !!process.env.TANK, w = at('E'), p = pipes.find((q) => q.to === 'E');
    if ((all || R5() < 0.08) && p && !net.valves.some((q) => q.to === 'E')) {
      delete w.surface; delete w.headSchedule; delete w.topInlet; const level = 4, low = r3(v(0.5, 3.5)), high = r3(v(4.1, 6)), D = r3(d * v(4, 25)); w.storage = { initLevel: level, minLevel: low, maxLevel: high, diameter: D, ...(R5() < 0.3 ? { overflow: true, weir: { coefficient: 1.8, length: r3(v(1, 5)) } } : {}), ...(R5() < 0.2 ? { inflow: r3(Q * v(0, 0.3)) } : {}) }; tags.push('tank');
      const out = r3(Q * v(0.3, 1.3)); nodes.push({ id: 'o1', kind: 'junction', x: w.x + 400, y: 0, elev: r3(w.head! - v(8, 25)), demand: out }); pipes.push({ id: 'out', from: 'E', to: 'o1', length: r3(v(100, 1500)), diameter: d, roughness: eps, wavespeed: a, pressureClass: 160 });
      if (R5() < 0.7) { const top = R5() < 0.5, fl = R5() < 0.4; w.storage.inlet = { pipe: p.id, ...(top ? { top: r3(high + v(0.1, 1)) } : {}), ...(fl ? { float: { start: r3(v(2, 3.9)), closed: r3(high - 0.05), diameter: d, kOpen: r3(v(1, 6)) } } : {}) }; tags.push(top ? 'filled from above' : 'filling pipe', ...(fl ? ['float valve'] : [])); }
    }
  }
  return { net, tags };
}
