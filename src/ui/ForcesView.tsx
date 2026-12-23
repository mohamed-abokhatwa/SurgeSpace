// Pipe forces: the axial force on every straight section over time and its frequency content, for anchors, supports
// and stress analysis; the histories export as a table a stress program can read.
import { useMemo, useState } from 'react';
import { forceSections, spectrum, type ForceHistory } from '../engine/forces';
import { pipeForces } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import { fmtQ, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { forcesCsv } from '../app/forcesCsv';
import { Chart, Fill } from './Chart';
import { download } from './util';

export function ForcesView({ net, result, tNow, tEnd, onSelect, canExport }: { net: Network; result: TransientResult; tNow: number; tEnd: number; onSelect: (id: string) => void; canExport: () => boolean }) {
  const units = useUnits();
  const rows = useMemo(() => pipeForces(net, result).sort((a, b) => b.maxDelta - a.maxDelta), [net, result]);
  const [id, setId] = useState<string | null>(null), [sec, setSec] = useState(0);
  const cur = id && rows.some((r) => r.id === id) ? id : rows[0]?.id;
  const secs = useMemo(() => (cur ? forceSections(net, result, cur) : []), [net, result, cur]);
  const worst = secs.reduce((b, h, i) => { const d = (x: ForceHistory) => { let m = 0; for (const v of x.f) m = Math.max(m, Math.abs(v - x.steady)); return m; }; return !secs[b] || d(h) > d(secs[b]) ? i : b; }, 0);
  const s = secs[id ? Math.min(sec, secs.length - 1) : worst];
  const row = rows.find((r) => r.id === cur);
  const sp = useMemo(() => (s ? spectrum(s.t, s.f, net.event.kind === 'none' ? 0 : net.event.start) : { hz: [], amp: [] }), [s, net.event]);
  // the frequencies that carry something
  const cut = useMemo(() => { const top = Math.max(...sp.amp, 1e-9); let k = sp.amp.length - 1; while (k > 20 && sp.amp[k] < 0.02 * top) k--; return sp.hz[Math.min(sp.hz.length - 1, Math.ceil(k * 1.1))] ?? 1; }, [sp]);
  if (!rows.length) return <div className="empty">{tr('No forces to show.')}</div>;
  return (
    <div className="fv">
      <div className="fv-side">
        <div className="fv-head"><p>{tr('While a wave passes, the pressure at the two ends of a straight section differs and pushes it along its axis. The surge part is what anchors and supports must take on top of the steady load.')}</p>
          <button className="btn small" onClick={() => { if (canExport()) download(`${net.name.replace(/[^\w-]+/g, '_')}-pipe-forces.csv`, forcesCsv(net, result), 'text/csv'); }}>{tr('Export force histories (CSV)')}</button></div>
        <table className="grid"><thead><tr><th>{tr('Pipe')}</th><th className="num">{tr('Surge part')} <em>kN</em></th><th className="num">{tr('Largest')} <em>kN</em></th><th className="num">{tr('at')} <em>s</em></th><th className="num">{tr('Steady')} <em>kN</em></th></tr></thead><tbody>
          {rows.slice(0, 300).map((r) => <tr key={r.id} className={r.id === cur ? 'sel' : ''} onClick={() => { setId(r.id); setSec(0); onSelect(r.id); }}><td><b>{r.id}</b></td><td className="num">{r.maxDelta.toFixed(1)}</td><td className="num">{r.maxForce.toFixed(1)}</td><td className="num">{r.tMax.toFixed(1)}</td><td className="num">{r.steadyForce.toFixed(1)}</td></tr>)}</tbody></table>
      </div>
      <div className="fv-main">
        <div className="row" style={{ gap: 10, minHeight: 30 }}><b>{`${tr('Axial force')} · ${cur}`}</b>
          {secs.length > 1 && <select className="cell boxed" value={secs.indexOf(s!)} aria-label={tr('Section')} onChange={(e) => { setId(cur!); setSec(Number(e.target.value)); }}>{secs.map((x, i) => <option key={i} value={i}>{`${fmtQ(x.from, 'length', 0, units)} – ${fmtQ(x.to, 'length', 0, units)}`}</option>)}</select>}
          {row && s && <span className="muted small">{`${tr('largest')} ${row.maxForce.toFixed(1)} kN · ${tr('change from steady')} ${row.maxDelta.toFixed(1)} kN`}</span>}</div>
        {s && <Fill>{(h) => <>
          <Chart series={[{ name: tr('Force'), color: '#e0620c', x: s.t, y: s.f, width: 1.8 }, { name: tr('Steady'), color: 'var(--good)', x: [0, tEnd], y: [s.steady, s.steady], width: 1.3, dash: '6 4' }]} xLabel={tr('Time (s)')} yLabel={`${tr('Force')} (kN)`} yUnit="kN" xUnit="s" vLine={tNow} xRange={[0, tEnd]} noLegend height={h * 0.54} />
          {sp.hz.length > 0 && <Chart series={[{ name: tr('Amplitude'), color: '#2563eb', x: sp.hz, y: sp.amp, width: 1.8 }]} xLabel={tr('Frequency (Hz)')} yLabel={`${tr('Amplitude')} (kN)`} yUnit="kN" xUnit="Hz" xRange={[0, cut]} noLegend height={h * 0.45} />}</>}</Fill>}
      </div>
    </div>
  );
}
