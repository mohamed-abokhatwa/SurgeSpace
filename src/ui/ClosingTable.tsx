// How fast the inlet valve of each tank may close: shown with the Autopilot's result and in Protect.
import { closingRows, type ClosingResult } from '../app/closing';
import { tr } from '../app/i18n';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US'), f1 = (x: number) => x.toFixed(1);

export function ClosingTable({ list }: { list: ClosingResult[] }) {
  return (
    <>
      <h3>{tr('How fast the tank inlet valves may close')} <span className="small muted">{tr('pumps running, one tank served')}</span></h3>
      <table className="tbl ap-tbl"><thead><tr><th>{tr('Tank')}</th><th>{tr('Shortest safe time')}</th><th>{tr('Highest pressure')}</th><th>{tr('Twice as slow')}</th><th>{tr('By valve type')}</th></tr></thead>
        <tbody>{closingRows(list).map((r) => <tr key={r.tank}><td>{r.tank} <span className="small muted">DN{f0(r.diameter * 1000)}</span></td><td><b>{r.time === null ? tr('none') : `${r.time} s`}</b>{r.why && <div className="small muted">{r.why}</div>}{r.pilot && <div className="small">{tr('or in')} {r.pilot.closing} s {tr('with a pilot that pauses the valve at')} <b>{f0(r.pilot.hold)} m</b> {tr('upstream')} <span className="muted">({tr('it stops')} {f0(r.pilot.shut * 100)} % {tr('shut after')} {f0(r.pilot.at)} s, {tr('highest')} {f0(r.pilot.maxP)} m)</span></div>}</td><td className="num">{f1(r.maxP)} m</td><td className="num">{r.longer ? `${f1(r.longer.maxP)} m (${r.longer.time} s)` : '–'}</td><td className="small muted">{r.by.map((b) => `${tr(b.law)} ${b.time === null ? '–' : `${b.time} s`}`).join(' · ')}</td></tr>)}</tbody></table>
      <p className="small muted">{tr('The characteristic of the valve decides: nearly all the flow is cut at the end of the stroke. Set the actuator to the slower time, or use the curve of the valve that is bought.')}</p>
    </>
  );
}
