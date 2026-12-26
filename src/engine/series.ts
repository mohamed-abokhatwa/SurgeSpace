// Pipes in series calculated as one. A surveyed line imported from another program or a spreadsheet is often drawn as
// hundreds of 25–50 m pipes; each would force the time step down for nothing, because nothing happens at the joints
// between them (same bore, wall and roughness, no device, no demand). They are joined for the run, with every joint
// kept as a level point, and the results are then given back for every pipe and node as drawn.
import type { PipeEnvelope, TransientResult } from './transient';
import { HB, HV, allEvents, type NetNode, type Network, type Pipe } from './types';

interface Part { pipe: Pipe; s0: number; reversed: boolean }
interface Chain { pipe: Pipe; parts: Part[] }
export interface Joined { net: Network; chains: Map<string, Chain>; inner: Map<string, { pipe: string; s: number }> }

/** Join pipes in series; null when there is little to gain (fewer than 40 joints). */
export function joinSeries(net: Network, minJoints = 40, near?: (n: NetNode) => boolean): Joined | null {
  if (net.pipes.length < 2 || (!near && net.pipes.length <= minJoints)) return null;
  const at = new Map<string, Pipe[]>();
  for (const p of net.pipes) for (const id of [p.from, p.to]) (at.get(id) ?? at.set(id, []).get(id)!).push(p);
  const used = new Set<string>();
  for (const l of [...net.pumps, ...net.valves]) { used.add(l.from); used.add(l.to); }
  for (const p of net.pumps) if (p.vsd) used.add(p.vsd.node);
  for (const e of allEvents(net)) e.targets.forEach((t) => used.add(t));
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const alike = (a: Pipe, b: Pipe) => a.diameter === b.diameter && a.roughness === b.roughness && a.fScale === b.fScale && Math.abs(a.wavespeed / b.wavespeed - 1) < 1e-3 && !a.closed && !b.closed && !a.viscoelastic && !b.viscoelastic && !a.checkValve && !b.checkValve && !used.has(a.id) && !used.has(b.id);
  let joint = (id: string): boolean => {
    const n = nodes.get(id), ps = at.get(id) ?? [];
    return !!n && n.kind === 'junction' && ps.length === 2 && ps[0] !== ps[1] && !used.has(id) && !n.vessel && !n.airValve && !n.relief && !n.tank && !n.sav && !n.outlet && !n.demand && !n.emitter && !n.pattern && alike(ps[0], ps[1]);
  };
  if (near) { // only the joints that follow each other from such a node on
    const run = new Set<string>(); for (const n of net.nodes) if (near(n)) for (const p0 of at.get(n.id) ?? []) { let p = p0, id = p.from === n.id ? p.to : p.from; while (joint(id) && !run.has(id)) { run.add(id); p = at.get(id)!.find((x) => x !== p)!; id = p.from === id ? p.to : p.from; } }
    if (!run.size) return null; const all = joint; joint = (id) => run.has(id) && all(id);
  }
  const joints = net.nodes.filter((n) => joint(n.id)).length;
  if (joints < (near ? 1 : minJoints)) return null;
  const seen = new Set<string>(), chains = new Map<string, Chain>(), inner = new Map<string, { pipe: string; s: number }>(), pipes: Pipe[] = [];
  const walk = (p0: Pipe, start: string) => {
    const parts: Part[] = [], profile: { s: number; z: number }[] = [];
    let p = p0, id = start, L = 0, minor = 0;
    const joints: [string, number][] = [];
    for (;;) {
      seen.add(p.id);
      const reversed = p.to === id;
      parts.push({ pipe: p, s0: L, reversed });
      for (const q of p.profile ?? []) if (q.s > 0 && q.s < p.length) profile.push({ s: L + (reversed ? p.length - q.s : q.s), z: q.z });
      L += p.length; minor += p.minorLoss ?? 0;
      id = reversed ? p.from : p.to;
      if (id === start || !joint(id)) break;
      const next = at.get(id)!.find((x) => x !== p)!;
      if (seen.has(next.id)) break;
      profile.push({ s: L, z: nodes.get(id)!.elev });
      joints.push([id, L]);
      p = next;
    }
    profile.sort((a, b) => a.s - b.s);
    const pipe: Pipe = { ...p0, from: start, to: id, length: L, minorLoss: minor || undefined, profile: profile.length ? profile : undefined };
    for (const [n, s] of joints) inner.set(n, { pipe: pipe.id, s });
    chains.set(pipe.id, { pipe, parts });
    pipes.push(pipe);
  };
  for (const p of net.pipes) {
    if (seen.has(p.id)) continue;
    if (!joint(p.from)) walk(p, p.from);
    else if (!joint(p.to)) walk(p, p.to);
  }
  // closed rings of joints only: left as they are
  for (const p of net.pipes) if (!seen.has(p.id)) { pipes.push(p); chains.set(p.id, { pipe: p, parts: [{ pipe: p, s0: 0, reversed: false }] }); }
  const kept = new Set(pipes.flatMap((p) => [p.from, p.to]));
  return { net: { ...net, pipes, nodes: net.nodes.filter((n) => !inner.has(n.id) || kept.has(n.id)) }, chains, inner };
}

const lerpAt = (s: ArrayLike<number>, v: ArrayLike<number>, x: number, from = 0): number => {
  let i = Math.max(1, from);
  while (i < s.length - 1 && s[i] < x) i++;
  if (s.length < 2) return v[0];
  const r = (x - s[i - 1]) / Math.max(s[i] - s[i - 1], 1e-9);
  return v[i - 1] + Math.min(1, Math.max(0, r)) * (v[i] - v[i - 1]);
};

/** The joined model a surge run works on: long lines of short pipes, or else only the joints beside the air valves, so that the
 *  water surface can be followed past them. */
export const joinedFor = (net: Network): Joined | null => joinSeries(net) ?? (net.settings.airFront === 'valve' ? null : joinSeries(net, 1, (n) => !!n.airValve && !n.airValve.treatAsJunction));

/** The results of the joined model, given back for every pipe and node of the model as drawn. */
export function spreadSeries(net: Network, j: Joined, r: TransientResult, cavities = true): TransientResult {
  // between two calculation points the water boils at its own level too: no point goes below vapour pressure
  const boil = (h: number, z: number, steady: number) => (cavities && steady - z > HV - HB ? Math.max(h, z - HB + HV) : h);
  const env = new Map(r.envelopes.map((e) => [e.id, e])), nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const envelopes: PipeEnvelope[] = [], frameSamples: TransientResult['frameSamples'] = {}, frameHeads: TransientResult['frameHeads'] = {}, frameFlows: TransientResult['frameFlows'] = {};
  const nodeHead = { ...r.nodeHead }, nodeMax = { ...r.nodeMax }, nodeMin = { ...r.nodeMin }, pipeAdjust = { ...r.pipeAdjust };
  const heads = { ...r.steady.heads }, flows = { ...r.steady.flows };
  const rigid = new Set(r.rigidPipes), rigidPipes: string[] = [];
  const nF = r.times.length;
  for (const c of j.chains.values()) {
    const e = env.get(c.pipe.id);
    if (!e) continue;
    const id0 = c.pipe.id, fs = r.frameSamples[id0], fh = r.frameHeads[id0], ff = r.frameFlows[id0], ns = fs?.length ?? 0, q0 = r.steady.flows[id0] ?? 0;
    const sign0 = c.parts[0].reversed ? -1 : 1;
    // the joined pipe runs from the start of the chain; its flow is counted that way (the first pipe's own id is reused)
    for (const part of c.parts) {
      const p = part.pipe, L = p.length, dir = part.reversed ? -1 : 1;
      flows[p.id] = q0 * dir; pipeAdjust[p.id] = r.pipeAdjust[id0] ?? 0;
      if (rigid.has(id0)) rigidPipes.push(p.id);
      if (c.parts.length === 1) {
        envelopes.push(e);
        if (fh) { frameSamples[p.id] = fs; frameHeads[p.id] = fh; frameFlows[p.id] = ff; }
        continue;
      }
      // positions in this pipe: its ends, its own level points and the calculation points of the joined pipe
      const own = [...(p.profile ?? [])].filter((q) => q.s > 0 && q.s < L).sort((a, b) => a.s - b.s);
      const grid = Array.from(e.s).filter((s) => s > part.s0 + 1e-6 && s < part.s0 + L - 1e-6).map((s) => (part.reversed ? part.s0 + L - s : s - part.s0));
      const ss = [...new Set([0, L, ...own.map((q) => q.s), ...grid].map((x) => +x.toFixed(4)))].sort((a, b) => a - b);
      const prof = [{ s: 0, z: nodes.get(p.from)!.elev }, ...own, { s: L, z: nodes.get(p.to)!.elev }];
      const pz = { s: prof.map((q) => q.s), z: prof.map((q) => q.z) };
      const x = (s: number) => part.s0 + (part.reversed ? L - s : s);
      const take = (v: ArrayLike<number>) => Float64Array.from(ss, (s) => lerpAt(e.s, v, x(s)));
      const near = (v: ArrayLike<number>) => Float64Array.from(ss, (s) => { const X = x(s); let i = 0; while (i < e.s.length - 1 && Math.abs(e.s[i + 1] - X) <= Math.abs(e.s[i] - X)) i++; return v[i]; });
      const zs = Float64Array.from(ss, (s) => lerpAt(pz.s, pz.z, s)), hs = take(e.hSteady);
      envelopes.push({ id: p.id, s: Float64Array.from(ss), z: zs, hSteady: hs, hMax: take(e.hMax), hMin: take(e.hMin).map((h, i) => boil(h, zs[i], hs[i])), cavMax: near(e.cavMax), tMax: near(e.tMax), tMin: near(e.tMin), ...(e.force ? { force: { ...e.force } } : {}) });
      if (fh && nF) {
        const pos = [0, L / 2, L], out = new Float32Array(nF * 3);
        const idx = pos.map((s) => { const X = x(s); let i = 1; while (i < ns - 1 && fs[i] < X) i++; const w = ns > 1 ? Math.min(1, Math.max(0, (X - fs[i - 1]) / Math.max(fs[i] - fs[i - 1], 1e-9))) : 0; return [Math.max(i - 1, 0), Math.min(i, ns - 1), w] as const; });
        for (let f = 0; f < nF; f++) for (let k = 0; k < 3; k++) { const [a, b, w] = idx[k]; out[f * 3 + k] = fh[f * ns + a] * (1 - w) + fh[f * ns + b] * w; }
        frameSamples[p.id] = Float64Array.from(pos); frameHeads[p.id] = out; frameFlows[p.id] = dir === 1 ? ff : Float32Array.from(ff, (v) => -v);
      }
    }
    void sign0;
  }
  for (const [id, w] of j.inner) {
    if (nodeHead[id]) continue;
    const e = env.get(w.pipe);
    if (!e) continue;
    heads[id] = lerpAt(e.s, e.hSteady, w.s); nodeMax[id] = lerpAt(e.s, e.hMax, w.s); nodeMin[id] = boil(lerpAt(e.s, e.hMin, w.s), nodes.get(id)?.elev ?? -Infinity, heads[id]);
    const fs = r.frameSamples[w.pipe], fh = r.frameHeads[w.pipe], out = new Float32Array(nF);
    if (fh && nF) {
      const ns = fs.length; let i = 1; while (i < ns - 1 && fs[i] < w.s) i++;
      const a = Math.max(i - 1, 0), b = Math.min(i, ns - 1), k = Math.min(1, Math.max(0, (w.s - fs[a]) / Math.max(fs[b] - fs[a], 1e-9)));
      for (let f = 0; f < nF; f++) out[f] = fh[f * ns + a] * (1 - k) + fh[f * ns + b] * k;
    }
    nodeHead[id] = out;
  }
  // the reach of the air beside a valve, told by the pipe as drawn in which the water surface stood
  const airValves = Object.fromEntries(Object.entries(r.airValves).map(([id, a]) => [id, !a.legs ? a : { ...a, legs: a.legs.map((l) => { const c = j.chains.get(l.pipe); if (!c || c.parts.length < 2) return l; const x = c.pipe.from === id && c.pipe.to === l.toward ? l.reach : c.pipe.length - l.reach, k = c.parts.find((q) => x <= q.s0 + q.pipe.length + 1e-6) ?? c.parts[c.parts.length - 1]; return { ...l, pipe: k.pipe.id }; }) }]));
  const carried = r.carried && { ...r.carried, rest: r.carried.rest.map((x) => { const c = x.pipe ? j.chains.get(x.pipe) : undefined; if (!c || c.parts.length < 2) return x; const q = c.parts.find((y) => x.s! <= y.s0 + y.pipe.length + 1e-6) ?? c.parts[c.parts.length - 1], s = x.s! - q.s0; return { ...x, pipe: q.pipe.id, s: q.reversed ? q.pipe.length - s : s }; }) };
  const order = new Map(net.pipes.map((p, i) => [p.id, i]));
  envelopes.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return { ...r, airValves, ...(carried ? { carried } : {}), envelopes, frameSamples, frameHeads, frameFlows, nodeHead, nodeMax, nodeMin, pipeAdjust, rigidPipes, ...(r.grid ? { grid: { ...r.grid, joined: net.pipes.length - j.net.pipes.length } } : {}), joined: net.pipes.length - j.net.pipes.length, steady: { heads, flows } };
}
