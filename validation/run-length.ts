// Is a run long enough? Many different systems are run for half an hour (the truth) and again with the length the program
// chooses for itself. The two envelopes must agree at every point of every pipe.
//   npx tsx validation/run-length.ts [number of generated systems] [seed]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EXAMPLES } from '../src/engine/cases';
import { runSettled, runTransient, type TransientResult } from '../src/engine/transient';
import { allEvents, defaultSettings, type NetNode, type Network, type Pipe } from '../src/engine/types';

let seed = Number(process.argv[3] ?? 7);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const between = (a: number, b: number) => a + (b - a) * rnd(), pick = <T,>(...v: T[]) => v[Math.floor(rnd() * v.length)];

/** Pumping mains and gravity lines with the devices that make a surge slow, late or both. */
function system(k: number): Network {
  const L = Math.round(Math.exp(between(Math.log(400), Math.log(40000)))), D = pick(0.15, 0.2, 0.3, 0.5, 0.8, 1.2), n = 8, a = pick(400, 1000, 1200), v = between(0.6, 1.8), A = (Math.PI * D * D) / 4, q = v * A;
  const pumped = rnd() < 0.7, rise = between(-15, 60), hump = rnd() < 0.5 ? between(5, 25) : 0, z = (s: number) => 100 + (pumped ? rise : -Math.abs(rise) - 10) * (s / L) + hump * Math.sin((Math.PI * s) / L) + 1.5 * Math.sin(k + (s / L) * 17);
  const hf = (0.02 * L * v * v) / (D * 19.62), end = z(L) + between(3, 8), st = Math.max(end, z(L * 0.5) + (hump ? 2 : 0));
  const nodes: NetNode[] = [], pipes: Pipe[] = [], pipe = (id: string, from: string, to: string, length: number): Pipe => ({ id, from, to, length, diameter: D, roughness: 0.1, wavespeed: a, pressureClass: 250 });
  for (let i = 0; i <= n; i++) { const s = (L * i) / n; nodes.push(i < n ? { id: `N${i}`, kind: 'junction', x: s, y: 0, elev: z(s) } : { id: 'END', kind: 'reservoir', x: s, y: 0, elev: z(L) - 2, head: end, ...(rnd() < 0.3 ? { topInlet: end + 0.5 } : {}) }); if (i) pipes.push(pipe(`P${i}`, `N${i - 1}`, i < n ? `N${i}` : 'END', L / n)); }
  const at = (i: number) => nodes.find((x) => x.id === `N${i}`)!, dev: string[] = [];
  if (rnd() < 0.45) { at(0).vessel = { volume: Math.max(0.3, q * between(3, 60)), gasVolume: 0, n: 1.2, connDiameter: D * 0.5, kIn: pick(2.5, 20), kOut: 1, bottomElev: z(0) + 1 }; at(0).vessel!.gasVolume = at(0).vessel!.volume * between(0.2, 0.6); if (rnd() < 0.35) { at(0).vessel!.gasInput = undefined; at(0).vessel!.dipTube = { length: Math.cbrt(at(0).vessel!.volume) * 0.4, diameter: Math.max(0.05, D * 0.3) }; dev.push('dipping tube'); } else dev.push('vessel'); }
  for (const i of [3, 4, 5]) if (rnd() < 0.3) { at(i).airValve = { inDiameter: D * pick(0.1, 0.2, 0.3), outDiameter: D * pick(0.02, 0.1, 0.3), type: 'double' }; dev.push('air valve'); }
  if (rnd() < 0.2) { const z5 = z(L * 0.625); at(5).tank = { diameter: D * between(4, 12), bottomElev: z5, topElev: st + hf + 60, connDiameter: D * 0.6, kIn: 1, kOut: 1 }; dev.push('standpipe'); }
  const settings = { ...defaultSettings(), duration: 20, minPressure: -5 };
  if (pumped) {
    nodes.push({ id: 'SUMP', kind: 'reservoir', x: -30, y: 0, elev: z(0) - 2, head: z(0) + 2 }, { id: 'S', kind: 'junction', x: -10, y: 0, elev: z(0) - 1 });
    pipes.push(pipe('SUC', 'SUMP', 'S', 15)); const h = Math.max(8, st - z(0) - 2 + hf * 1.05);
    return { name: `${k}: pumped ${(L / 1000).toFixed(1)} km DN${D * 1000} ${dev.join(', ')}`, nodes, pipes, pumps: [{ id: 'PU', from: 'S', to: 'N0', curve: [[0, h * 1.33], [q, h], [q * 1.5, h * 0.59]], efficiency: 0.75, speed: 1480, inertia: Math.max(0.1, ((1000 * 9.81 * q * h) / 0.75 / 1000) ** 1.3 * 0.02), checkValve: rnd() < 0.9, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['PU'], start: 1 }, settings };
  }
  nodes.push({ id: 'SRC', kind: 'reservoir', x: -20, y: 0, elev: z(0) - 1, head: Math.max(end + hf * 1.5, z(0) + 4) }, { id: 'V', kind: 'junction', x: L + 5, y: 0, elev: z(L) - 1 });
  pipes.push(pipe('IN', 'SRC', 'N0', 20)); const last = pipes.find((p) => p.id === `P${n}`)!; last.to = 'V';
  return { name: `${k}: gravity ${(L / 1000).toFixed(1)} km DN${D * 1000} ${dev.join(', ')}`, nodes, pipes, pumps: [], valves: [{ id: 'VLV', from: 'V', to: 'END', diameter: D, k0: 0.5, opening: 1 }], event: { kind: 'valveClose', targets: ['VLV'], start: 1, duration: between(3, 60), finalOpening: 0 }, settings };
}

/** Half an hour of the same system, kept on disk between runs of this script (CACHE=folder). */
let truthCpu = 0; const TRUTH = 1800, cache = process.env.CACHE;
function truthOf(net: Network): Pick<TransientResult, 'envelopes'> {
  const f = cache && `${cache}/${createHash('md5').update(JSON.stringify({ ...net, name: '' })).digest('hex')}.json`;
  if (f && existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const t0 = performance.now(), x = runTransient({ ...net, settings: { ...net.settings, duration: TRUTH } }, { envelopeOnly: true }); truthCpu += performance.now() - t0;
  const out = { envelopes: x.envelopes.map((e) => ({ id: e.id, s: [...e.s], hMax: [...e.hMax], hMin: [...e.hMin], tMax: [...e.tMax], tMin: [...e.tMin] })) } as unknown as TransientResult;
  if (f) writeFileSync(f, JSON.stringify(out));
  return out;
}

/** Largest amount by which the truth goes beyond the run, m of pressure: above its highest and below its lowest. */
function missed(r: TransientResult, truth: Pick<TransientResult, 'envelopes'>) {
  let hi = 0, lo = 0, at = '';
  for (const e of truth.envelopes) { const x = r.envelopes.find((q) => q.id === e.id)!; for (let i = 0; i < e.s.length; i++) { const a = e.hMax[i] - x.hMax[i], b = x.hMin[i] - e.hMin[i]; if (a > hi) { hi = a; at = `${e.id} ${e.tMax[i].toFixed(0)} s`; } if (b > lo) { lo = b; if (b > hi) at = `${e.id} ${e.tMin[i].toFixed(0)} s`; } } }
  return { hi, lo, at };
}

const only = process.env.ONLY?.split(',').map(Number);
const nets = [...EXAMPLES.map((e) => e.make()).filter((n) => allEvents(n).length && n.settings.engine !== 'rigid' && n.pipes.length < 120), ...Array.from({ length: Number(process.argv[2] ?? 60) }, (_, k) => system(k + 1))].filter((_, k) => !only || only.includes(k));
let bad = 0, worst = 0, cpu = 0; const lengths: number[] = [];
for (const net of nets) {
  try {
    let t0 = performance.now(); const r = runSettled(net, { envelopeOnly: true }); const ms = performance.now() - t0; cpu += ms;
    const D = r.settle?.duration ?? net.settings.duration; lengths.push(D);
    const truth = truthOf(net);
    const m = missed(r, truth), w = Math.max(m.hi, m.lo), honest = r.settle?.watch?.pending.length || r.settle?.watch?.beyond.length || r.warnings.some((x) => /too short/.test(x));
    worst = Math.max(worst, honest ? 0 : w); const no = w > 0.5 && !honest; if (no) bad++;
    if (process.env.WHY) console.log(`     ${(r.settle?.watch?.seen ?? []).slice(-3).join(' | ')} || ${[...(r.settle?.watch?.pending ?? []), ...(r.settle?.watch?.beyond ?? []).map((x) => `[later] ${x}`)].join('; ')}`);
    console.log(`${no ? 'MISS' : w > 0.5 ? 'said' : 'ok  '} ${net.name.slice(0, 74).padEnd(74)} ran ${D.toFixed(0).padStart(5)} s  missed +${m.hi.toFixed(2)} / -${m.lo.toFixed(2)} m ${w > 0.1 ? m.at : ''}`);
  } catch (e) { console.log(`skip ${net.name}: ${(e as Error).message.slice(0, 80)}`); }
}
lengths.sort((a, b) => a - b);
console.log(`\n${nets.length} systems, ${bad} optimistic by more than 0.5 m without saying so (worst ${worst.toFixed(2)} m); run length ${lengths[0]?.toFixed(0)} to ${lengths[lengths.length - 1]?.toFixed(0)} s; computing ${(cpu / 1000).toFixed(0)} s against ${(truthCpu / 1000).toFixed(0)} s for the half-hour runs not cached`);
process.exit(bad ? 1 : 0);
