// The design checks: what fails first, why it happened, where to see it, and the usual cure one click away.
import { useMemo, useState } from 'react';
import type { Check } from '../engine/results';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import { causeText, diagnose, type Diagnosis } from '../app/diagnose';
import type { Kpis } from '../app/kpis';
import { fmtQ, useUnits } from '../app/units';
import { tr } from '../app/i18n';

const ORDER = { fail: 0, warn: 1, info: 2, pass: 3 } as const;
const MARK = { fail: '!', warn: '!', info: 'i', pass: '✓' } as const;

export function ChecksPanel({ net, result, checks, onShow, onFix }: { net: Network; result: TransientResult; checks: Check[]; onShow: (d: NonNullable<Diagnosis['show']>) => void; onFix: (d: NonNullable<Diagnosis['fix']>) => void }) {
  const units = useUnits();
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const f = { head: (x: number) => fmtQ(x, 'pressureHead', 1, units), flow: (x: number) => fmtQ(x, 'flow', 0, units), len: (x: number) => fmtQ(x, 'length', 0, units) };
    return [...checks].sort((a, b) => ORDER[a.level] - ORDER[b.level]).map((c) => ({ c, d: diagnose(net, result, c, f) }));
  }, [net, result, checks, units]);
  const open = rows.filter((r) => r.c.level === 'fail' || r.c.level === 'warn'), rest = rows.filter((r) => r.c.level === 'info' || r.c.level === 'pass');
  let told = ''; // the cause is the same for the whole run: told once
  const Row = ({ c, d }: { c: Check; d: Diagnosis }) => { const cause = d.cause && d.cause !== told ? (told = d.cause) : ''; return (
    <article className={`ck ${c.level}`}>
      <span className="ck-m" aria-label={c.level}>{MARK[c.level]}</span>
      <div className="ck-t">
        <h4 dir="auto">{c.title}</h4><p dir="auto">{c.detail}</p>
        {d.why && <p className="ck-why" dir="auto"><b>{tr('Why')}</b> {cause} {d.why}</p>}
      </div>
      <div className="ck-a">
        {d.show && <button className="btn small" onClick={() => onShow(d.show!)}>{tr('Show me')}</button>}
        {d.fix && (c.level === 'fail' || c.level === 'warn') && <button className={`btn small ${c.level === 'fail' ? 'primary' : ''}`} onClick={() => onFix(d.fix!)}>{tr(d.fix.label)}</button>}
      </div>
    </article>
  ); };
  return (
    <div className="cks">
      {!open.length && <div className="ck-ok"><span>✓</span><div><b>{tr('Every check passes')}</b><p>{tr('The highest and lowest pressures stay within the limits for this event.')}</p></div></div>}
      {open.map((r, i) => <div key={i}>{Row(r)}</div>)}
      {rest.length > 0 && <button className="ck-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>{all ? '▾' : '▸'} {rest.length} {tr('checks passed and notes')}</button>}
      {(all || !open.length) && rest.map((r, i) => <div key={`r${i}`}>{Row(r)}</div>)}
    </div>
  );
}

/** Beside the results, with nothing selected: what happened, in a few lines, and what to do next. */
export function ResultBrief({ unsure, net, result, kpi, fails, onChecks, onShow, onNext, nextLabel }: { /** Every check passes, but a longer or finer run could still change that. */ unsure?: string | null; net: Network; result: TransientResult; kpi: Kpis; fails: number; onChecks: () => void; onShow: (d: NonNullable<Diagnosis['show']>) => void; onNext: () => void; nextLabel: string }) {
  const units = useUnits();
  const f = { head: (x: number) => fmtQ(x, 'pressureHead', 1, units), flow: (x: number) => fmtQ(x, 'flow', 0, units), len: (x: number) => fmtQ(x, 'length', 0, units) };
  const cause = useMemo(() => causeText(net, result, f), [net, result, units]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = (pipe: string, s: number, k: 'tMin' | 'tMax') => { const e = result.envelopes.find((x) => x.id === pipe); if (!e) return 0; let i = 0; for (let j = 1; j < e.s.length; j++) if (Math.abs(e.s[j] - s) < Math.abs(e.s[i] - s)) i = j; return e[k][i]; };
  const tLo = at(kpi.minPipe, kpi.minS, 'tMin'), tHi = at(kpi.maxPipe, kpi.maxS, 'tMax');
  const Fact = ({ t, v, sub, bad, go }: { t: string; v: string; sub: string; bad: boolean; go: () => void }) => <button className={`rb-fact ${bad ? 'bad' : ''}`} onClick={go}><span>{t}</span><b dir="ltr">{v}</b><small dir="auto">{sub}</small></button>;
  return (
    <div className="props overview brief">
      <div className="ov-head"><b>{tr('What happened')}</b></div>
      {cause && <p className="rb-cause" dir="auto">{cause}</p>}
      <Fact t={tr('Lowest pressure')} v={fmtQ(kpi.minP, 'pressureHead', 1, units)} bad={kpi.minP < kpi.minLimit} go={() => onShow({ pipe: kpi.minPipe, s: kpi.minS, t: tLo, view: 'min' })} sub={`${kpi.minPipe} ${tr('at')} ${fmtQ(kpi.minS, 'length', 0, units)}, ${tLo.toFixed(1)} s · ${kpi.vapour ? tr('the water boils') : kpi.minStill ? tr('an open water surface') : `${tr('limit')} ${fmtQ(kpi.minLimit, 'pressureHead', 1, units)}`}`} />
      <Fact t={tr('Highest pressure')} v={fmtQ(kpi.maxP, 'pressureHead', 1, units)} bad={kpi.maxRatio > 1} go={() => onShow({ pipe: kpi.maxPipe, s: kpi.maxS, t: tHi, view: 'max' })} sub={`${kpi.maxPipe} ${tr('at')} ${fmtQ(kpi.maxS, 'length', 0, units)}, ${tHi.toFixed(1)} s · ${Math.round(kpi.maxRatio * 100)} % ${tr('of class')}`} />
      <p className={`rb-verdict ${fails ? 'bad' : unsure ? 'open' : 'good'}`}>{fails ? `${fails} ${tr(fails === 1 ? 'check fails.' : 'checks fail.')}` : unsure ? `${tr('Every check passes, but this is not proven yet:')} ${tr(unsure)}.` : tr('Every check passes for this event.')} <button className="linkbtn" onClick={onChecks}>{tr('See why')}</button></p>
      <button className="btn primary rb-next" onClick={onNext}>{nextLabel}</button>
      <p className="ov-tip">{tr('Select an element on the drawing to see its data and results.')}</p>
    </div>
  );
}
