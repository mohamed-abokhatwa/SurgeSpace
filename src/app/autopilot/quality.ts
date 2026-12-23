// How far the numbers of a study can be trusted, from checks the program makes on itself.
import type { ProtectionStudy } from './protect';

export interface Quality { what: string; ok: boolean; detail: string }
export function studyQuality(st: ProtectionStudy): Quality[] {
  const out: Quality[] = [], runs = [...st.base, ...(st.best && st.best.id !== 'none' ? st.best.results : [])], w = runs.filter((r) => r.water);
  if (w.length) {
    const x = w.reduce((a, b) => (Math.abs(b.water!.error) / b.water!.moved > Math.abs(a.water!.error) / a.water!.moved ? b : a)).water!, share = Math.abs(x.error) / x.moved;
    out.push({ what: 'Water balance closes in every case', ok: share < 0.01, detail: `largest difference ${(Math.abs(x.error) * 1000).toFixed(1)} L of ${x.moved.toFixed(1)} m³ moved` });
  }
  if (st.accuracy) out.push({ what: 'Half the time step gives the same answer', ok: st.accuracy.lowest < 1 && st.accuracy.highest < 2, detail: `lowest pressure changes by ${st.accuracy.lowest.toFixed(1)} m, highest by ${st.accuracy.highest.toFixed(1)} m` });
  if (st.robustness) out.push({ what: 'The design holds with uncertain inputs', ok: st.robustness.pass, detail: `lowest ${st.robustness.minPressure.toFixed(1)} m, highest ${Math.round(st.robustness.maxRatio * 100)} % of class; ${st.robustness.variants.filter((v) => v !== 'Base case').join(', ')}` });
  return out;
}
