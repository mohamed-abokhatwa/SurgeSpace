// Pressure along a line in the governing case, before and after the protection: one figure for Protect and the Autopilot.
import { useMemo, useState } from 'react';
import type { CaseEnvelope, ScenarioResult } from '../app/autopilot/scenarios';
import { HB, HV, type Network } from '../engine/types';
import { unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { Chart, Fill, type Series } from './Chart';
import { findPath } from './util';

/** The envelope of a case along the route of the drawing. */
function along(net: Network, env: CaseEnvelope[] | undefined, a: string, b: string) {
  const path = env && findPath(net, a, b); if (!path) return null;
  const o = { ch: [] as number[], z: [] as number[], max: [] as number[], min: [] as number[], steady: [] as number[] };
  let c = 0;
  for (const h of path) {
    if (h.kind !== 'pipe') continue;
    const e = env.find((x) => x.id === h.id), L = net.pipes.find((p) => p.id === h.id)!.length;
    if (e) { const k = e.s.map((_, i) => i); if (h.reversed) k.reverse(); for (const i of k) { o.ch.push(c + (h.reversed ? L - e.s[i] : e.s[i])); o.z.push(e.z[i]); o.max.push(e.hMax[i]); o.min.push(e.hMin[i]); o.steady.push(e.hSteady[i]); } }
    c += L;
  }
  return o.ch.length > 1 ? o : null;
}

/** The deliveries a line can be followed to: every tank or source other than the one it starts from and those the pumps draw from. */
export function lineEnds(net: Network, from: string): string[] {
  return net.nodes.filter((n) => n.kind === 'reservoir' && n.id !== from && !net.pumps.some((p) => p.from === n.id || net.pipes.some((q) => (q.from === n.id && q.to === p.from) || (q.to === n.id && q.from === p.from)))).map((n) => n.id).slice(0, 6);
}

export function BeforeAfter({ net, after, before, results, route }: { net: Network; after: Network; before: ScenarioResult[]; results: ScenarioResult[]; route: [string, string] }) {
  const units = useUnits(), ends = useMemo(() => lineEnds(net, route[0]), [net, route]), [end, setEnd] = useState<string | null>(null);
  const to = end && ends.includes(end) ? end : route[1], path = useMemo((): [string, string] => [route[0], to], [route, to]);
  const chart = useMemo(() => {
    const g = results.find((r) => r.env), b = before.find((r) => r.env);
    const A = along(after, g?.env, path[0], path[1]), B = along(net, b?.env, path[0], path[1]);
    if (!A || !B) return null;
    return { A, B, name: g?.name ?? b?.name ?? '' };
  }, [net, after, before, results, path]);
  const { f: fL, u: uL } = unitOf('length', units), { f: fH, u: uH } = unitOf('pressureHead', units);
  const series: Series[] = chart ? (() => {
    const p = (d: typeof chart.A, k: 'max' | 'min') => d[k].map((v, i) => (v - d.z[i]) * fH), x = (d: typeof chart.A) => d.ch.map((c) => c * fL), L = [0, Math.max(...chart.A.ch) * fL], flat = (v: number) => [v * fH, v * fH];
    return [
      { name: tr('Highest, unprotected'), color: '#94a3b8', x: x(chart.B), y: p(chart.B, 'max'), width: 1.6, dash: '5 4' },
      { name: tr('Lowest, unprotected'), color: '#94a3b8', x: x(chart.B), y: p(chart.B, 'min'), width: 1.6, dash: '5 4' },
      { name: tr('Highest, protected'), color: '#e11d48', x: x(chart.A), y: p(chart.A, 'max'), width: 2.4 },
      { name: tr('Lowest, protected'), color: '#2563eb', x: x(chart.A), y: p(chart.A, 'min'), width: 2.4 },
      { name: tr('Limit'), tag: tr('lowest allowed'), color: '#dc2626', x: L, y: flat(net.settings.minPressure), width: 1.3, dash: '8 4', hideInLegend: true },
      { name: tr('Vapour'), tag: tr('vapour pressure'), color: '#dc2626', x: L, y: flat(HV - HB), width: 1.2, dash: '3 4', hideInLegend: true },
    ];
  })() : [];

  return (
    <div className="pv-chart"><div className="pv-cap">{tr('Pressure along the line')}{chart ? ` · ${chart.name}` : ''}
      {ends.length > 1 && <span className="seg small pv-ends" role="group" aria-label={tr('To')}>{ends.map((e) => <button key={e} className={`seg-btn ${to === e ? 'on' : ''}`} aria-pressed={to === e} onClick={() => setEnd(e)}>{e}</button>)}</span>}</div>
      {chart ? <Fill>{(h) => <Chart series={series} height={h} xLabel={`${tr('Distance')} (${uL})`} yLabel={`${tr('Pressure')} (${uH})`} yUnit={uH} xUnit={uL} />}</Fill> : <div className="empty">{tr('No route between the two ends to draw.')}</div>}</div>
  );
}
