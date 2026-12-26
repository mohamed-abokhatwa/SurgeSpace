// Air in the pipes: what each air valve let in, how far the water drew back beside it, and whether the design flow holds the air there or
// carries it off; and the same operation again with the air moving.
import { useMemo, useState } from 'react';
import { airCheck, type AirRow, type AirWhatIf } from '../engine/airMove';
import type { TransientResult } from '../engine/transient';
import { allEvents, type Network } from '../engine/types';
import { fmtQ, useUnits } from '../app/units';
import { tr } from '../app/i18n';

export interface AirRunState { net: Network; out: AirWhatIf | null; msg?: string }
const litres = (v: number) => (v >= 1 ? `${v.toFixed(1)} m³` : `${(v * 1000).toFixed(v < 0.01 ? 1 : 0)} L`);

export function AirView({ net, result, run, onRun, onStop, onSelect, locked }: { net: Network; result: TransientResult; run: AirRunState | null; onRun: (restart?: number) => void; onStop: () => void; onSelect: (id: string) => void; locked: boolean }) {
  const units = useUnits(), rows = useMemo(() => airCheck(net, result), [net, result]);
  const evs = allEvents(net), trips = evs.some((e) => e.kind === 'pumpTrip' && (e.pumpMode ?? 'trip') !== 'start') && !evs.some((e) => e.pumpMode === 'start');
  const [again, setAgain] = useState(true), [after, setAfter] = useState(() => Math.max(60, Math.ceil((result.settle?.duration ?? 120) / 30) * 30));
  const q = (v: number, k: Parameters<typeof fmtQ>[1], d = 1) => fmtQ(v, k, d, units), mine = run && run.net === net ? run : null, out = mine?.out;
  const fate = (r: AirRow) => r.fate === 'stays' ? <><span className="pill good">{tr('stays')}</span> {tr('The design flow is too slow to carry it off.')}</>
    : r.fate === 'rises' ? <><span className="pill warn">{tr('rises')}</span> {tr('The valve is not at the high point: air left here goes on up the pipe.')}</>
      : <><span className="pill warn">{tr('carried off')}</span> {r.to ? `${tr('The design flow takes it to')} ${r.to}, ${q(r.goes!, 'length', 0)}.` : `${tr('The design flow takes it')} ${q(r.goes!, 'length', 0)} ${tr('on, to a steeper stretch where it stops.')}`}</>;
  if (!rows.length) return <div className="empty"><span>{tr('No air valve let air in during this run.')}</span></div>;
  return (
    <div className="airv">
      <p className="small muted" style={{ marginTop: 0 }}>{tr('The run keeps the air beside the valve it came in by. This shows how far it reached, and whether flowing water would leave it there: down a slope air is held up to the velocity (a + 0.56 √sin S) √(gD).')}</p>
      <table className="grid"><thead><tr><th>{tr('Air valve')}</th><th className="num">{tr('Air let in')}</th><th className="num">{tr('Left at the end')}</th><th className="num">{tr('Reach along the pipe')}</th><th className="num">{tr('Water below the valve')}</th><th className="num">{tr('Design velocity')}</th><th className="num">{tr('Carried off above')}</th><th>{tr('When the flow is back')}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.node} onClick={() => onSelect(r.node)} style={{ cursor: 'pointer' }}><td><b>{r.node}</b></td><td className="num">{litres(r.volume)}</td><td className="num">{r.left > 1e-3 ? litres(r.left) : '–'}</td><td className="num">{q(r.length, 'length', 1)}</td><td className="num">{r.followed ? q(r.drop, 'length', 2) : '–'}</td><td className="num">{q(r.velocity, 'velocity', 2)}</td><td className="num">{q(r.holding, 'velocity', 2)}</td>
          <td className="wrap">{fate(r)}{r.kept ? ` ${tr('The water surface reached the end of what can be followed')} (${r.kept === 'a low point' ? tr('a low point') : r.kept}).` : ''}{r.headLoss > 0.3 ? ` ${tr('Left on the slope it takes up to')} ${q(r.headLoss, 'length', 1)} ${tr('of head.')}` : ''}{r.drift > 5 * r.diameter ? ` ${tr('Water passing during the run would already have moved it about')} ${q(r.drift, 'length', 0)}.` : ''}</td></tr>)}</tbody></table>
      {net.settings.airFront === 'valve' && <p className="small muted">{tr('This model takes the air to stand at the valve (Run Setup), so the water surface was not followed.')}</p>}
      <h4 style={{ margin: '16px 0 4px' }}>{tr('What if the air moves')}</h4>
      <p className="small muted" style={{ marginTop: 0 }}>{tr('The same operation again: the air goes with the water, collects at high points, slopes and shut valves, and leaves at the next air valve or open end. How readily air moves is known only roughly, so read the results as a range beside the main run, not in its place.')}</p>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        {trips && <label className="row small"><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} /> {tr('and start the pumps again after')} <input type="number" className="cell boxed" style={{ width: 74 }} min={10} step={10} value={after} disabled={!again} onChange={(e) => setAfter(Math.max(5, Number(e.target.value) || 60))} /> s</label>}
        {mine?.msg ? <><span className="small">{mine.msg}</span><button className="btn small" onClick={onStop}>{tr('Stop')}</button></> : <button className="btn primary small" onClick={() => onRun(trips && again ? after : undefined)}>{tr('Run it')}{locked ? ' · Pro' : ''}</button>}
      </div>
      {out && <table className="grid" style={{ marginTop: 10 }}><thead><tr><th>{tr('Run')}</th><th className="num">{tr('Highest pressure')}</th><th>{tr('at')}</th><th className="num">{tr('Lowest pressure')}</th><th>{tr('at')}</th><th>{tr('Air at the end')}</th><th>{tr('Air that left')}</th></tr></thead>
        <tbody>{out.runs.map((r) => <tr key={r.label}><td>{tr(r.label)}</td><td className="num">{q(r.maxPressure, 'pressureHead')}</td><td>{r.maxAt}</td><td className="num">{q(r.minPressure, 'pressureHead')}</td><td>{r.minAt}</td><td className="wrap">{r.rest.slice(0, 3).map((x) => `${litres(x.volume)} ${tr('at')} ${x.at}`).join(', ') || '–'}</td><td className="wrap">{r.out.slice(0, 3).map((x) => `${litres(x.volume)} ${tr('at')} ${x.at}`).join(', ') || '–'}</td></tr>)}</tbody></table>}
    </div>
  );
}
