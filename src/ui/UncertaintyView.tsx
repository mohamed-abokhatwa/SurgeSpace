// How sure the results are: each uncertain input at its limits, and what it does to the highest and the lowest pressure, the strongest first.
import { influences, type Check, type Uncertainty } from '../engine/analysis';
import type { Network } from '../engine/types';
import { fmtQ, toShow, uLabel, useUnits } from '../app/units';
import { tr } from '../app/i18n';

export type UncertaintyOut = Uncertainty & { checks?: Check[] };

function Bar({ span, base, all }: { span: [number, number]; base: number; all: [number, number] }) {
  const w = Math.max(all[1] - all[0], 1e-6), at = (x: number) => (100 * (x - all[0])) / w;
  return <div className="inf-bar" dir="ltr"><i style={{ left: `${at(span[0])}%`, width: `${Math.max(at(span[1]) - at(span[0]), 0.8)}%` }} /><b style={{ left: `${at(base)}%` }} /></div>;
}

export function UncertaintyView({ net, unc, checks, busy, onRun }: { net: Network; unc: UncertaintyOut | null; checks: Check[]; busy: boolean; onRun: () => void }) {
  const units = useUnits(), P = (x: number) => (Math.round(toShow(x, 'pressureHead', units) * 10) / 10 + 0).toFixed(1), u = uLabel('pressureHead', units);
  const list = unc ? influences(unc.runs) : [], base = unc?.runs[0], top = list[0], steep = list.filter((x) => x.steep), has = (f: (n: Network['nodes'][number]) => unknown) => net.nodes.some(f);
  const word = (x: string) => tr(x), wide = (k: 'high' | 'low'): [number, number] => [Math.min(...list.map((x) => x[k][0])), Math.max(...list.map((x) => x[k][1]))];
  return (
    <div className={unc ? '' : 'pv-start'}><div>
      <h3 style={{ marginTop: 0 }}>{tr('How sure are the results?')}</h3>
      <p>{tr('Inputs are never exact. SurgeSpace runs the case again with each uncertain input at its limits and reports the worst case and the range. The long section and the drawing then show the worst case.')}</p>
      {!unc && <ul className="pv-kinds"><li>{tr('Wave speed ±10 %')}</li><li>{tr('Valve stroke ±20 %')}</li><li>{tr('Pump inertia ±15 %')}</li><li>{tr('Pipe friction ±20 %')}</li>
        {has((n) => n.relief) && <li>{tr('Opening pressure of relief valves ±5 %')}</li>}{has((n) => n.sav) && <li>{tr('Opening pressure of surge valves ±10 %')}</li>}{has((n) => n.vessel) && <li>{tr('Gas in the surge vessels ±10 %')}</li>}{has((n) => n.airValve && !n.airValve.treatAsJunction) && <li>{tr('Air flow of the air valves ±20 %')}</li>}
        <li>{tr('Half the time step, friction and free gas, where vapour forms')}</li></ul>}
      <button className="btn primary" disabled={busy} onClick={onRun}>{tr(unc ? 'Run it again' : 'Run uncertainty analysis')}</button></div>
      {unc && base && <>
        <div className="stats" style={{ marginTop: 10 }}>
          <div className="stat"><b>{fmtQ(unc.spread.maxPressure[0], 'pressureHead', 1, units)} – {fmtQ(unc.spread.maxPressure[1], 'pressureHead', 1, units)}</b><span>{tr('Highest pressure, from the best to the worst')}</span></div>
          <div className="stat"><b>{[...new Set(unc.spread.minPressure.map((x) => fmtQ(x, 'pressureHead', 1, units)))].join(' – ')}</b><span>{tr('Lowest pressure, from the worst to the best')}</span></div>
        </div>
        {(() => { const w = (unc.checks ?? []).filter((c) => c.level === 'fail'), more = w.filter((c) => !checks.some((q) => q.level === 'fail' && q.title === c.title)); return <p className={`wi-say ${w.length ? 'bad' : 'good'}`} style={{ margin: '12px 0' }}>{!w.length ? tr('Every check passes in the worst of these runs too.') : more.length ? <>{tr('Fails only in the worst of these runs')}: {more.map((c) => c.title).join('; ')}.</> : tr('The worst of these runs fails the same checks as the run itself, no more.')}</p>; })()}
        {steep.length > 0 && <p className="wi-say bad" style={{ margin: '0 0 12px' }}>{tr('A small change moves the answer a lot here. Make sure of this input, or design for the worst case')}: {steep.map((x) => word(x.input)).join(', ')}.</p>}
        {top && top.swing >= 0.05 && <>
          <h4>{tr('What the result depends on')}</h4>
          <table className="grid inf"><thead><tr><th>{tr('Input')}</th><th>{tr('Highest pressure')} ({u})</th><th>{tr('Lowest pressure')} ({u})</th></tr></thead>
            <tbody>{list.map((x) => <tr key={x.input} className={x.steep ? 'steep' : ''}><td>{word(x.input)}</td>{(['high', 'low'] as const).map((k) => <td key={k}><Bar span={x[k]} base={k === 'high' ? base.maxPressure : base.minPressure} all={wide(k)} /><span className="mono" dir="ltr">{P(x[k][0]) === P(x[k][1]) ? P(x[k][0]) : `${P(x[k][0])} … ${P(x[k][1])}`}</span></td>)}</tr>)}</tbody></table>
          <p className="small muted">{tr('The bar is the range the input gives; the line is the run itself.')}</p>
        </>}
        <details><summary>{tr('Every run')}</summary>
          <table className="grid" style={{ marginTop: 10 }}><thead><tr><th>{tr('Run')}</th><th>{tr('Highest pressure')} ({u})</th><th>{tr('Lowest pressure')} ({u})</th></tr></thead>
            <tbody>{unc.runs.map((r) => <tr key={r.label}><td>{r.label}</td><td className="mono" title={r.maxAt}>{toShow(r.maxPressure, 'pressureHead', units).toFixed(2)}</td><td className="mono" title={r.minAt}>{toShow(r.minPressure, 'pressureHead', units).toFixed(2)}</td></tr>)}</tbody></table></details>
      </>}
    </div>
  );
}
