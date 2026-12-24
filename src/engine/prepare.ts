// Turns the user's network into the one both solvers work on:
//  • a pipe with a check valve becomes a check valve (an extra valve link) followed by the pipe;
//  • a pump with its own control valve becomes the pump, a joint and the valve, driven together;
//  • pumps that start in the transient are off in the steady state.
import { allEvents, type Network, type TransientEvent } from './types';

export const cvNodeId = (pipeId: string, from: string) => `${from}~${pipeId}`;
export const cvValveId = (pipeId: string) => `${pipeId}-CV`;

export const pcvValveId = (pumpId: string) => `${pumpId}-PCV`;
/** Pumps with a control valve of their own, taken apart; their operations then move the valve too. */
export function partPumps(net: Network): Network {
  const mine = net.pumps.filter((p) => p.controlValve); if (!mine.length) return net;
  const nodes = net.nodes.slice(), valves = net.valves.slice(), start = new Set(allEvents(net).filter((e) => e.kind === 'pumpTrip' && e.pumpMode === 'start').flatMap((e) => e.targets)), evs: TransientEvent[] = [];
  for (const p of mine) {
    const c = p.controlValve!, b = net.nodes.find((n) => n.id === p.to); if (!b) continue; const id = `${p.to}~${p.id}`, first = allEvents(net).filter((e) => e.kind === 'pumpTrip' && e.targets.includes(p.id)).sort((x, y) => x.start - y.start)[0], off = !p.on || (start.has(p.id) && first?.pumpMode === 'start');
    nodes.push({ id, kind: 'junction', x: b.x, y: b.y, elev: b.elev, demand: 0 });
    valves.push({ id: pcvValveId(p.id), from: id, to: p.to, diameter: c.diameter ?? net.pipes.find((q) => q.from === p.to || q.to === p.to)?.diameter ?? 0.3, k0: Math.max(c.kOpen ?? 1.5, 1e-3), opening: off ? 0 : 1, law: c.law ?? 'butterfly' });
  }
  const by = new Map(mine.map((p) => [p.id, p.controlValve!]));
  for (const e of allEvents(net)) {
    if (e.kind !== 'pumpTrip' || !e.targets.some((t) => by.has(t))) { evs.push(e); continue; }
    const mode = e.pumpMode ?? 'trip', plain: string[] = [];
    for (const t of e.targets) {
      const c = by.get(t); if (!c) { plain.push(t); continue; } const v = [pcvValveId(t)], shut = Math.max(c.closeTime, 0);
      if (mode === 'start') { plain.push(t); evs.push({ kind: 'valveOpen', targets: v, start: e.start + (c.openDelay ?? e.duration ?? 0), duration: c.openTime ?? shut, finalOpening: 1, ...(e.when ? { when: { ...e.when, delay: (e.when.delay ?? 0) + (c.openDelay ?? e.duration ?? 0) } } : {}) }); continue; }
      evs.push({ kind: 'valveClose', targets: v, start: e.start + (c.closeDelay ?? 0), duration: shut, finalOpening: 0, ...(e.when ? { when: { ...e.when, delay: (e.when.delay ?? 0) + (c.closeDelay ?? 0) } } : {}) });
      if (mode === 'ramp' && c.valveFirst) evs.push({ ...e, targets: [t], start: e.start + (c.closeDelay ?? 0) + shut, ...(e.when ? { when: { ...e.when, delay: (e.when.delay ?? 0) + (c.closeDelay ?? 0) + shut } } : {}) }); else plain.push(t);
    }
    if (plain.length) evs.push({ ...e, targets: plain });
  }
  return { ...net, nodes, valves, pumps: net.pumps.map((p) => (p.controlValve ? { ...p, to: `${p.to}~${p.id}`, controlValve: undefined } : p)), event: evs[0] ?? net.event, extraEvents: evs.length > 1 ? evs.slice(1) : undefined };
}

export function prepareNetwork(net0: Network): Network {
  const net = partPumps(net0);
  const cvPipes = net.pipes.filter((p) => p.checkValve && !p.closed);
  const pumpOps = allEvents(net).filter((e) => e.kind === 'pumpTrip'), starting = pumpOps.filter((e) => e.pumpMode === 'start').flatMap((e) => e.targets.filter((id) => !pumpOps.some((o) => o !== e && o.targets.includes(id) && (o.pumpMode ?? 'trip') !== 'start' && !o.when && o.start < e.start))); // not those that stop first and start again
  if (!cvPipes.length && !starting.some((id) => net.pumps.find((p) => p.id === id)?.on)) return net;
  const nodes = net.nodes.slice();
  const valves = net.valves.slice();
  const pipes = net.pipes.map((p) => {
    if (!p.checkValve || p.closed) return p;
    const n = net.nodes.find((x) => x.id === p.from);
    if (!n) return p;
    const nid = cvNodeId(p.id, p.from);
    nodes.push({ id: nid, kind: 'junction', x: n.x, y: n.y, elev: n.elev, demand: 0 });
    const spec = p.checkValve;
    valves.push({ id: cvValveId(p.id), from: p.from, to: nid, diameter: spec.diameter ?? p.diameter, k0: Math.max(spec.kOpen ?? 1, 1e-3), opening: 1, check: true, checkSpec: spec, owner: p.id });
    return { ...p, from: nid, checkValve: undefined };
  });
  const pumps = net.pumps.map((p) => (starting.includes(p.id) && p.on ? { ...p, on: false } : p));
  return { ...net, nodes, pipes, valves, pumps };
}
