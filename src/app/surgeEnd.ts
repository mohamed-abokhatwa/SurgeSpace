// The largest rise and drop anywhere at each moment, and when the movement has died down.
import type { TransientResult } from '../engine/transient';

export function surgeTrace(result: TransientResult) {
  const nF = result.times.length;
  const rise = new Float32Array(nF), drop = new Float32Array(nF);
  for (const id in result.frameHeads) {
    const hs = result.frameHeads[id];
    const ns = result.frameSamples[id].length;
    for (let f = 0; f < nF; f++) {
      let r = rise[f], d = drop[f];
      for (let k = 0; k < ns; k++) {
        const v = hs[f * ns + k] - hs[k];
        if (v > r) r = v;
        if (v < d) d = v;
      }
      rise[f] = r; drop[f] = d;
    }
  }
  let fMax = 0, fMin = 0;
  for (let f = 0; f < nF; f++) { if (rise[f] > rise[fMax]) fMax = f; if (drop[f] < drop[fMin]) fMin = f; }
  // when the movement has died down: everything after it stays within 4 % of the swing around the final state
  const amp = Math.max(rise[fMax], -drop[fMin], 0.5);
  let fLast = 0;
  for (let f = nF - 1; f >= 0; f--) if (Math.max(Math.abs(rise[f] - rise[nF - 1]), Math.abs(drop[f] - drop[nF - 1])) > 0.04 * amp) { fLast = f; break; }
  const fEnd = fLast * 1.15 > 0.75 * (nF - 1) || !fLast ? nF - 1 : Math.min(nF - 1, Math.ceil(fLast * 1.15) + 3);
  return { rise, drop, fMax, fMin, amp, fEnd };
}
export type SurgeTrace = ReturnType<typeof surgeTrace>;
export const surgeEnd = (r: TransientResult) => surgeTrace(r).fEnd;
