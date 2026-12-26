// Rules that must hold for every system, whatever its data: changes of the drawing that change nothing in the water, laws of
// physics, and limits. Each returns the largest difference it found and what it allows.
import { tankBase } from '../../src/engine/tanks';
import { runTransient, type TransientResult } from '../../src/engine/transient';
import { solveSteady } from '../../src/engine/steady';
import type { Network } from '../../src/engine/types';
import { notCovered, secondRun } from '../../src/verify/second';
import { make, rng } from './make';

export interface Hit { rule: string; seed: number; tags: string; got: number; allowed: number; where: string }
const clone = <T,>(x: T): T => structuredClone(x);
const run = (n: Network, dtMax?: number) => runTransient(n, { envelopeOnly: false, ...(dtMax ? { dtMax } : {}) });

/** Pipes cut in two at a random place, with a joint in between. */
export function cut(n0: Network, seed: number): Network {
  const n = clone(n0), R = rng(seed ^ 0x5a5a), out: Network['pipes'] = []; let k = 0;
  for (const p of n.pipes) {
    if (R() < 0.45 || p.length < 60 || k > 6) { out.push(p); continue; }
    const f = 0.25 + 0.5 * R(), a = n.nodes.find((q) => q.id === p.from)!, b = n.nodes.find((q) => q.id === p.to)!, id = `cut${k++}`;
    // the ground between: the long section of the pipe where it has one, else its straight line
    const s0 = f * p.length, prof = p.profile ?? [], line = [{ s: 0, z: a.elev }, ...prof, { s: p.length, z: b.topInlet ?? (b.storage?.inlet?.pipe === p.id && b.storage.inlet.top !== undefined ? tankBase(b) + b.storage.inlet.top : b.elev) }], i = Math.max(1, line.findIndex((q) => q.s >= s0)), elev = line[i - 1].z + ((line[i].z - line[i - 1].z) * (s0 - line[i - 1].s)) / (line[i].s - line[i - 1].s);
    n.nodes.push({ id, kind: 'junction', x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y), elev });
    const one = prof.filter((q) => q.s < s0 - 1e-6), two = prof.filter((q) => q.s > s0 + 1e-6).map((q) => ({ ...q, s: q.s - s0 }));
    out.push({ ...p, profile: one.length ? one : undefined, to: id, length: p.length * f, minorLoss: (p.minorLoss ?? 0) * f || undefined }, { ...p, profile: two.length ? two : undefined, checkValve: undefined, id: `${p.id}b`, from: id, length: p.length * (1 - f), minorLoss: (p.minorLoss ?? 0) * (1 - f) || undefined });
    if (b.storage?.inlet?.pipe === p.id) b.storage.inlet.pipe = `${p.id}b`; // the half that ends in the tank fills it
  }
  return { ...n, pipes: out };
}
export const reversed = (n: Network): Network => ({ ...clone(n), pipes: n.pipes.map((p, i) => (i % 2 || p.checkValve ? p : { ...p, from: p.to, to: p.from, ...(p.profile ? { profile: p.profile.map((q) => ({ ...q, s: p.length - q.s })).reverse() } : {}) })) });
export function shuffled(n0: Network, seed: number): Network { const n = clone(n0), R = rng(seed ^ 0x77), mix = <T,>(a: T[]) => a.map((v) => [R(), v] as const).sort((p, q) => p[0] - q[0]).map((p) => p[1]); return { ...n, nodes: mix(n.nodes), pipes: mix(n.pipes), pumps: mix(n.pumps), valves: mix(n.valves) }; }
export function lifted(n0: Network, dz: number): Network { const n = clone(n0); for (const p of n.pipes) for (const q of p.profile ?? []) q.z += dz; for (const q of n.nodes) { q.elev += dz; if (q.head !== undefined) q.head += dz; if (q.topInlet !== undefined) q.topInlet += dz; if (q.surface) { q.surface.bottom += dz; q.surface.top += dz; } if (q.tank) { q.tank.bottomElev += dz; q.tank.topElev += dz; if (q.tank.initialLevel !== undefined) q.tank.initialLevel += dz; } if (q.vessel?.bottomElev !== undefined) q.vessel.bottomElev += dz; } return n; }
export function later(n0: Network, dt: number): Network { const n = clone(n0); n.event.start += dt; for (const e of n.extraEvents ?? []) e.start += dt; n.settings.duration += dt; return n; }
/** One operation naming several elements written as one operation each. */
export function apart(n0: Network): Network { const n = clone(n0), all = [n.event, ...(n.extraEvents ?? [])].flatMap((e) => (e.targets.length > 1 ? e.targets.map((t) => ({ ...e, targets: [t] })) : [e])); return { ...n, event: all[0], extraEvents: all.slice(1) }; }

/** Largest difference of the extreme heads at the nodes both have, m. `soft`: the peaks follow the collapse of cavities, where
 *  the last digits of the arithmetic move them, so they count for a quarter; the lows and everything else count in full. */
export function gap(a: TransientResult, b: TransientResult, dz = 0, soft = false): { v: number; at: string } {
  let v = 0, at = ''; for (const id of Object.keys(a.nodeMax)) { if (b.nodeMax[id] === undefined || id.includes('~')) continue; for (const [p, q, w] of [[a.nodeMax[id], b.nodeMax[id], 'highest'], [a.nodeMin[id], b.nodeMin[id], 'lowest']] as const) { const d = Math.abs(p + dz - q) / (soft && w === 'highest' ? 4 : 1); if (!(d <= v)) { v = Number.isFinite(d) ? d : Infinity; at = `${w} at ${id}`; } } }
  return { v, at };
}

export function attack(seed: number, only?: string[]): { hits: Hit[]; tags: string[]; own: number; swing: number; wild?: boolean; skipped?: string } {
  const { net, tags } = make(seed), hits: Hit[] = [], hit = (rule: string, got: number, allowed: number, where = '') => { if (!(got <= allowed)) hits.push({ rule, seed, tags: tags.join(' '), got: +(+got).toFixed(3), allowed: +allowed.toFixed(3), where }); };
  const want = (r: string) => !only || only.includes(r);
  const st = solveSteady(net); if (!st.converged) { hit('steady converges', 1, 0); return { hits, tags, own: 0, swing: 0 }; }
  if (net.pumps.some((p) => (st.flows.get(p.id) ?? 0) < 1e-6)) return { hits, tags, own: 0, swing: 0, skipped: 'a pump does not deliver' };
  const elev = new Map(net.nodes.map((q) => [q.id, q.elev])); for (const [id, h] of st.heads) if (elev.has(id) && net.nodes.find((q) => q.id === id)!.kind !== 'reservoir' && h - elev.get(id)! < -5) return { hits, tags, own: 0, swing: 0, skipped: 'a steady pressure that cannot exist' };
  // an air valve that stands open or a one-way tank that feeds the line before anything happens: the steady state is not the one of the run
  if (net.nodes.some((q) => (q.airValve && st.heads.get(q.id)! < q.elev + 0.2) || (q.tank?.oneWay && (q.tank.initialLevel ?? q.tank.bottomElev + 0.9 * (q.tank.topElev - q.tank.bottomElev)) >= st.heads.get(q.id)! - 0.2))) return { hits, tags, own: 0, swing: 0, skipped: 'a device already at work in the steady state' };
  let base: TransientResult; try { base = run(net); } catch (e) { hit(`runs: ${(e as Error).message.slice(0, 80)}`, 1, 0); return { hits, tags, own: 0, swing: 0 }; }
  const swing = Math.max(...Object.keys(base.nodeMax).map((k) => base.nodeMax[k] - base.nodeMin[k])), fine = run(net, base.dt / 2), wild = base.envelopes.some((e) => e.cavMax.some((v) => v > 1e-5) || e.hMin.some((h, i) => h - e.z[i] < -9.5)) || base.slams.length > 0, own = gap(base, fine, 0, wild).v;
  hit('numbers are finite', Object.values(base.nodeMax).every(Number.isFinite) && Object.values(base.nodeMin).every(Number.isFinite) ? 0 : 1, 0);
  // the model's own uncertainty (half the time step) sets what a harmless change of the drawing may do
  // where cavities form and collapse, or air pockets close, rounding alone moves the peak: those systems are held to a share of the swing
  const loose = Math.max(0.3, (wild ? 0.3 : 0.09) * swing, 2 * own), tight = Math.max(0.02, (wild ? 0.2 : 0.002) * swing);
  if (want('half step')) hit('half the time step', own, Math.max(3, (wild ? 0.3 : 0.1) * swing), gap(base, fine, 0, wild).at);
  if (want('water')) { const b = base.balance!; hit('water balance', Math.abs(b.error), Math.max(0.01 * b.moved, 0.002), `${b.error.toFixed(4)} of ${b.moved.toFixed(2)} m³`); }
  const zs = new Map(net.nodes.map((q) => [q.id, q.elev]));
  if (want('vapour')) for (const [id, h] of Object.entries(base.nodeMin)) if (zs.has(id) && net.nodes.find((q) => q.id === id)?.topInlet === undefined) hit('never below vapour pressure', -(h - zs.get(id)!) - 10.09, 0.05, id);
  if (want('steady')) { const calm = clone(net); calm.event = { kind: 'none', targets: [], start: 1 }; delete calm.extraEvents; for (const q of calm.nodes) { delete q.surface; delete q.storage; delete q.headSchedule; delete q.flowSchedule; delete q.outlet; if (q.airValve) delete q.airValve.initialAir; } calm.settings.duration = Math.min(40, calm.settings.duration); const cs = net.nodes.some((q) => q.storage) ? solveSteady(calm) : null, odd = !!cs && calm.nodes.some((q) => q.kind !== 'reservoir' && cs.heads.get(q.id)! < q.elev + (q.airValve ? 0.2 : -5)); const r = run(calm); let v = 0, w = ''; if (!odd) for (const id of Object.keys(r.nodeMax)) { const d = r.nodeMax[id] - r.nodeMin[id]; if (!(d <= v)) { v = d; w = id; } } hit('nothing operated, nothing moves', v, 0.1, w); }
  const same = (rule: string, n: Network, allowed: number, dz = 0) => { if (!want(rule)) return; try { const g = gap(base, run(n), dz, wild); hit(rule, g.v, allowed, g.at); } catch (e) { hit(`${rule}: ${(e as Error).message.slice(0, 80)}`, 1, 0); } };
  if (want('second')) {
    const no = notCovered(net), dry = [...Object.values(base.vessels), ...Object.values(base.tanks)].some((q) => q.emptied); if (!no.length && !dry) { // a tank that has run dry is told to the user as such
      const b = secondRun(net, st, { duration: net.settings.duration, dt: base.dt, budget: 120000 });
      if (!b) hit('the second calculation finishes', 1, 0); else {
        let v = 0, w = ''; for (const id of b.resolved) for (const [p, q, k] of [[base.nodeMax[id], b.nodeMax[id], 'highest'], [base.nodeMin[id], b.nodeMin[id], 'lowest']] as const) { const dd = Math.abs(p - q) / (wild && k === 'highest' ? 3 : 1); if (!(dd <= v)) { v = Number.isFinite(dd) ? dd : Infinity; w = `${k} at ${id}: ${p.toFixed(2)} / ${q.toFixed(2)}`; } }
        hit('the second calculation agrees', v, Math.max(0.8, (wild ? 0.25 : 0.03) * swing, own), w); const lk = [...net.pipes, ...net.pumps, ...net.valves].find((q) => q.id === b.steady.link); hit('the steady state checks', Math.abs(b.steady.head), Math.max(0.3, lk ? 0.03 * Math.abs(st.heads.get(lk.from)! - st.heads.get(lk.to)!) : 0), b.steady.link); hit('the steady flows balance', b.steady.mass, 1e-6, b.steady.node);
      }
    }
  }
  same('pipes cut in two', cut(net, seed), loose);
  same('pipes drawn the other way', reversed(net), tight);
  same('another order in the file', shuffled(net, seed), tight);
  same('all levels 100 m higher', lifted(net, 100), tight, 100);
  if (!net.nodes.some((q) => q.surface || q.headSchedule || q.flowSchedule || q.outlet || q.airValve?.initialAir)) same('everything 3 s later', later(net, 3), Math.max(0.1, (wild ? 0.25 : 0.03) * swing, 2 * own));
  same('one operation each', apart(net), tight);
  return { hits, tags, own, swing, wild };
}
