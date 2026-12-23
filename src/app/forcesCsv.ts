// Force histories for a stress program: one column per straight section (kN), one row per moment; the header says where
// each section is. The largest value of every section, taken from all time steps, is in the lines above the table.
import { forceSections } from '../engine/forces';
import { pipeForces } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';

export function forcesCsv(net: Network, r: TransientResult, most = 200): string {
  const top = new Map(pipeForces(net, r).map((x) => [x.id, x]));
  const cols = [...top.values()].sort((a, b) => b.maxDelta - a.maxDelta).slice(0, most).flatMap((x) => forceSections(net, r, x.id));
  const name = (c: (typeof cols)[number]) => `${c.id} ${c.from.toFixed(1)}-${c.to.toFixed(1)} m`;
  const L = ['# Axial force along each straight section: F = rho g A (h1 - h2); positive pushes from the start of the pipe to its end; kN', `# Model: ${net.name}`, '', 'pipe,largest force (kN),at (s),steady (kN),change from steady (kN)', ...[...top.values()].map((x) => [x.id, x.maxForce.toFixed(3), x.tMax.toFixed(3), x.steadyForce.toFixed(3), x.maxDelta.toFixed(3)].join(',')), '', ['time (s)', ...cols.map(name)].join(',')];
  for (let i = 0; i < r.times.length; i++) L.push([r.times[i].toFixed(4), ...cols.map((c) => c.f[i].toFixed(3))].join(','));
  return L.join('\n');
}
