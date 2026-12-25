// A measured case: the copper pipe of Bergant and Simpson (37.23 m, 22.1 mm, 1319 m/s), closed in 9 ms at 0.30 m/s with 22 m in the
// tank. The water column parts at the valve; the pulse of its return was measured at 95.6 m, 0.18 s after the closure. A run must reach
// it, whatever its time step, and may lie above it, not below.
import { defaultSettings, type Network } from '../src/engine/types';
import { solveSteady } from '../src/engine/steady';
import { runTransient } from '../src/engine/transient';
import { secondRun } from '../src/verify/second';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${info})`}`); };

const L = 37.23, D = 0.0221, a = 1319, A = (Math.PI / 4) * D * D, start = 0.05;
function rig(V0: number, tank: number, tankLevel: number, unsteady: boolean, duration: number) {
  const net: Network = { name: 'laboratory', nodes: [{ id: 'T', kind: 'reservoir', x: 0, y: 0, elev: tankLevel, head: tank }, { id: 'V', kind: 'junction', x: 37, y: 0, elev: 0 }, { id: 'O', kind: 'junction', x: 38, y: 0, elev: 0 }, { id: 'E', kind: 'reservoir', x: 39, y: 0, elev: -5, head: 0 }],
    pipes: [{ id: 'P', from: 'T', to: 'V', length: L, diameter: D, roughness: 0.0015, wavespeed: a, pressureClass: 400 }, { id: 'x', from: 'O', to: 'E', length: 1, diameter: D, roughness: 0.0015, wavespeed: a, pressureClass: 400 }],
    pumps: [], valves: [{ id: 'B', from: 'V', to: 'O', diameter: D, k0: 1, opening: 1 }], event: { kind: 'valveClose', targets: ['B'], start, duration: 0.009 }, settings: { ...defaultSettings(), duration, runLength: 'fixed', friction: 'DW', unsteadyFriction: unsteady } };
  let lo = 0.01, hi = 1e8; for (let k = 0; k < 70; k++) { const m = Math.sqrt(lo * hi); net.valves[0].k0 = m; if (solveSteady(net).flows.get('P')! > V0 * A) lo = m; else hi = m; }
  return { net, steady: solveSteady(net) };
}
const at = (r: { nodeMax: unknown }) => { const m = r.nodeMax as Map<string, number> & Record<string, number>; return typeof m.get === 'function' ? m.get('V')! : m.V; };

{ // before the wave is back the rise is a·v/g, in the wave engine and in the second calculation, also in a pipe of 22 mm
  const { net, steady } = rig(0.3, 22, -2.03, false, start + 0.009 + (1.5 * L) / a), want = 22 + (a * 0.3) / 9.80665, r = runTransient(net, { steady, dtMax: L / a / 128 }), q = secondRun(net, steady, { duration: net.settings.duration, dt: r.dt })!;
  t('the first rise is a·v/g in both calculations', Math.abs(at(r) - want) < 0.3 && Math.abs(at(q) - want) < 0.3, `${want.toFixed(1)} m; ${at(r).toFixed(1)} and ${at(q).toFixed(1)} m`);
}
for (const unsteady of [true, false]) {
  const peaks: number[] = [], when: number[] = [];
  for (const slope of [-2.03, 2.03]) for (const reaches of [48, 128, 384]) { const { net, steady } = rig(0.3, 22, slope, unsteady, 0.4), r = runTransient(net, { steady, dtMax: L / a / reaches }), h = r.nodeHead.V; let k = 0; h.forEach((v, i) => { if (v > h[k]) k = i; }); peaks.push(at(r)); when.push(r.times[k] - start); }
  t(`the measured pulse of 95.6 m is reached at every time step, ${unsteady ? 'with' : 'without'} unsteady friction`, Math.min(...peaks) > 94 && Math.max(...peaks) < 135, peaks.map((x) => x.toFixed(0)).join(' '));
  if (unsteady) t('and it comes when it was measured, 0.18 s after the closure', when.every((x) => x > 0.16 && x < 0.2), when.map((x) => x.toFixed(3)).join(' '));
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
