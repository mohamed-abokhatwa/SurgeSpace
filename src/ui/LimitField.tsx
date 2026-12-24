// The lowest pressure allowed in this project: one number, kept in the project file and used by the checks, the colours,
// the automatic sizing and the report. −3 m is recommended; the engineer decides.
import { useEffect, useState } from 'react';
import { RECOMMENDED_MIN_PRESSURE } from '../engine/types';
import { tr } from '../app/i18n';
import { fmtQ, unitOf, useUnits } from '../app/units';

export function LimitField({ value, onChange, hint = true }: { value: number; onChange: (v: number) => void; hint?: boolean }) {
  const units = useUnits(), { f, u } = unitOf('pressureHead', units), shown = String(+(value * f).toFixed(2));
  const [t, setT] = useState(shown);
  useEffect(() => setT(shown), [shown]);
  const commit = () => { const v = Number(t.replace('−', '-')); if (t.trim() !== '' && Number.isFinite(v)) { if (Math.abs(v / f - value) > 1e-6) onChange(v / f); } else setT(shown); };
  const pick = (v: number, note: string) => <button type="button" className={`chip-btn ${Math.abs(value - v) < 1e-6 ? 'on' : ''}`} aria-pressed={Math.abs(value - v) < 1e-6} onClick={() => onChange(v)}><bdi dir="ltr">{fmtQ(v, 'pressureHead', units.system === 'SI' ? 0 : 1, units).replace('-', '−')}</bdi> · {tr(note)}</button>;
  return (
    <div className="limit-f">
      <label className="kd-f"><span>{tr('Lowest pressure allowed in this project')}</span>
        <span className="kd-in"><input inputMode="text" dir="ltr" value={t} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} /><em>{u}</em></span></label>
      <div className="limit-c">{pick(RECOMMENDED_MIN_PRESSURE, 'recommended')}{pick(0, 'no suction')}</div>
      {hint && value < -5 - 1e-9 && <p className="limit-w">{tr('Below −5 m little is left before the water boils (about −10 m at sea level, less at altitude).')}</p>}
    </div>
  );
}

/** Margin the engineer wants above that limit. The protection is then designed for limit + margin, at the lowest cost. */
export function MarginField({ value = 0, limit, onChange }: { value?: number; limit: number; onChange: (v: number) => void }) {
  const units = useUnits(), { f, u } = unitOf('pressureHead', units), shown = String(+(value * f).toFixed(2)), N = (v: number) => fmtQ(v, 'pressureHead', units.system === 'SI' ? (Number.isInteger(v) ? 0 : 1) : 1, units).replace('-', '−');
  const [t, setT] = useState(shown);
  useEffect(() => setT(shown), [shown]);
  const commit = () => { const v = Number(t); if (t.trim() !== '' && Number.isFinite(v) && v >= 0) { if (Math.abs(v / f - value) > 1e-6) onChange(v / f); else setT(shown); } else setT(shown); };
  const pick = (v: number, note: string) => <button type="button" className={`chip-btn ${Math.abs(value - v) < 1e-6 ? 'on' : ''}`} aria-pressed={Math.abs(value - v) < 1e-6} onClick={() => onChange(v)}><bdi dir="ltr">{v ? '+' : ''}{N(v)}</bdi> · {tr(note)}</button>;
  return (
    <div className="limit-f">
      <label className="kd-f"><span>{tr('Margin to keep above that limit')}</span>
        <span className="kd-in"><input inputMode="decimal" dir="ltr" value={t} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} /><em>{u}</em></span></label>
      <div className="limit-c">{pick(0, 'lowest cost')}{pick(1, 'balanced')}{pick(2, 'generous')}</div>
      <p className="limit-n">{value > 0 ? <>{tr('Designed so that the pressure stays above')} <bdi dir="ltr">{N(limit + value)}</bdi>.</> : tr('The cheapest design that holds the limit, also with uncertain inputs.')}</p>
    </div>
  );
}
