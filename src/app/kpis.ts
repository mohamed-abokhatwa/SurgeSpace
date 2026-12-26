// The figures at the top of the results: highest and lowest pressure (with where and how they compare with the
// limits), vapour cavities, slams and design checks. Each points to the place on the drawing.
import { atVapour, cavityThreshold, type Check } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';

export interface Kpis {
  maxP: number; maxPipe: string; maxS: number; maxRatio: number; maxCls: number;
  minP: number; minPipe: string; minS: number; minLimit: number;
  /** The lowest pressure is that of still water at a source: nothing happens there. */
  minStill: boolean;
  /** The lowest pressure is the vapour pressure: the water starts to boil. */
  vapour: boolean;
  cavities: number; cavityPipes: string[];
  slams: number;
  checksPass: number; checksTotal: number; fails: number;
}

const DEFAULT_CLASS = 100;

export function resultKpis(net: Network, r: TransientResult, checks: Check[]): Kpis {
  let maxP = -Infinity, maxPipe = '', maxS = 0, maxRatio = 0, maxCls = DEFAULT_CLASS, minP = Infinity, minPipe = '', minS = 0, minStill = false;
  const cav = new Set<string>();
  for (const e of r.envelopes) {
    const pipe = net.pipes.find((p) => p.id === e.id);
    const cls = Math.min(pipe?.pressureClass ?? DEFAULT_CLASS, net.settings.maxPressure ?? Infinity);
    const th = cavityThreshold(pipe, e);
    for (let i = 0; i < e.s.length; i++) {
      const pMax = e.hMax[i] - e.z[i], pMin = e.hMin[i] - e.z[i];
      if (pMax > maxP) { maxP = pMax; maxPipe = e.id; maxS = e.s[i]; }
      if (pMax / cls > maxRatio) { maxRatio = pMax / cls; maxCls = cls; }
      if (pMin < minP) { minP = pMin; minPipe = e.id; minS = e.s[i]; minStill = pMax - pMin < 0.2; }
      if (e.cavMax[i] > th) cav.add(e.id);
    }
  }
  const counted = checks.filter((c) => c.level !== 'info');
  return {
    maxP: Number.isFinite(maxP) ? maxP : 0, maxPipe, maxS, maxRatio, maxCls,
    minP: Number.isFinite(minP) ? minP : 0, minPipe, minS, minStill: minStill && !atVapour(minP), minLimit: net.settings.minPressure, vapour: atVapour(minP),
    cavities: cav.size, cavityPipes: [...cav],
    slams: r.slams.filter((s) => s.joukowsky > 5).length,
    checksPass: counted.filter((c) => c.level === 'pass').length, checksTotal: counted.length,
    fails: checks.filter((c) => c.level === 'fail').length,
  };
}
