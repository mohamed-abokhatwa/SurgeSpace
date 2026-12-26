// The standard surge cases of this system, ready to run: one table of cases against results.
import { useMemo } from 'react';
import { standardScenarios, type Scenario, type ScenarioResult } from '../app/autopilot/scenarios';
import type { Network } from '../engine/types';
import { fmtQ, useUnits } from '../app/units';
import { tr } from '../app/i18n';

export interface CaseRun { net: Network; rows: Record<string, ScenarioResult | string> }

export function StandardCases({ net, run, stale, running, off, setOff, onRun, onOpen, onStop }: {
  net: Network; run: CaseRun | null; stale: boolean; running: string | null; off: Set<string>; setOff: (s: Set<string>) => void;
  onRun: (s: Scenario[]) => void; onOpen: (s: Scenario) => void; onStop: () => void;
}) {
  const units = useUnits();
  const list = useMemo(() => { try { return standardScenarios(net); } catch { return []; } }, [net]);
  const on = list.filter((s) => !off.has(s.id));
  const P = (x: number) => fmtQ(x, 'pressureHead', 1, units);
  const res = run && !stale ? run.rows : {};
  const ok = Object.values(res).filter((r): r is ScenarioResult => typeof r !== 'string');
  const low = ok.length ? ok.reduce((a, b) => (b.minP < a.minP ? b : a)).id : '', high = ok.length ? ok.reduce((a, b) => (b.maxRatio > a.maxRatio ? b : a)).id : '';
  if (!list.length) return <div className="empty">{tr('Add a pump or a valve: the cases to run for this system appear here.')}</div>;
  return (
    <div className="sc">
      <div className="sc-head">
        <div><b>{tr('Cases to run for this system')}</b><p>{tr('What a surge study normally covers. Untick what does not apply.')}</p></div>
        {running ? <span className="row" style={{ gap: 8 }}><span className="spinner" />{running}<button className="btn small" onClick={onStop}>{tr('Stop')}</button></span>
          : <button className="btn primary" disabled={!on.length} onClick={() => onRun(on)}>{`${tr('Run')} ${on.length} ${tr(on.length === 1 ? 'case' : 'cases')}`}</button>}
      </div>
      <table className="grid sc-t"><thead><tr><th /><th>{tr('Case')}</th><th className="num">{tr('Lowest')}</th><th className="num">{tr('Highest')}</th><th className="num">{tr('Of pipe class')}</th><th className="num">{tr('Largest cavity')}</th><th className="sc-rh">{tr('Result')}</th><th /></tr></thead><tbody>
        {list.map((s) => { const r = res[s.id], ok1 = r && typeof r !== 'string' ? r : null; return (
          <tr key={s.id} className={off.has(s.id) ? 'off' : ''}>
            <td><input type="checkbox" checked={!off.has(s.id)} aria-label={s.name} onChange={() => { const n = new Set(off); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); setOff(n); }} /></td>
            <td><b dir="auto">{s.name}</b><small dir="auto">{s.why}</small></td>
            <td className={`num ${ok1 && ok1.minP < net.settings.minPressure ? 'bad' : ''}`}>{ok1 ? P(ok1.minP) : '—'}{s.id === low && <small>{tr('lowest of all')}</small>}</td>
            <td className={`num ${ok1 && ok1.maxRatio > 1 ? 'bad' : ''}`}>{ok1 ? P(ok1.maxP) : '—'}{s.id === high && <small>{tr('highest of all')}</small>}</td>
            <td className="num">{ok1 ? `${Math.round(ok1.maxRatio * 100)} %` : '—'}</td>
            <td className="num">{ok1 ? (ok1.cavity > 1e-5 ? `${(ok1.cavity * 1000).toFixed(ok1.cavity > 0.01 ? 0 : 1)} L` : tr('none')) : '—'}</td>
            <td title={ok1?.fails.join('\n')}>{typeof r === 'string' ? <span className="bad">{r}</span> : ok1 ? <span className={`sc-r ${ok1.pass ? 'good' : 'bad'}`}>{ok1.pass ? tr('passes') : tr('fails')}</span> : <span className="muted">{tr('not run')}</span>}</td>
            <td><button className="btn small" onClick={() => onOpen(s)} title={tr('Sets this operation in the model and runs it')}>{tr('Open')}</button></td>
          </tr>); })}
      </tbody></table>
      {ok.length > 0 && <p className="hint">{ok.every((r) => r.pass) ? tr('Every case passes: no more protection is needed.') : `${ok.filter((r) => !r.pass).length} ${tr('of')} ${ok.length} ${tr('cases fail. Protect compares designs that fix all of them.')}`}</p>}
    </div>
  );
}
