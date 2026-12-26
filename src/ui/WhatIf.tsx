// What if: change one input step by step and see the pressures follow; optionally a second input as separate curves.
import { useEffect, useMemo, useState } from 'react';
import { params, passRange, steps, type Param } from '../app/parametric';
import type { Scenario, ScenarioResult } from '../app/autopilot/scenarios';
import { allEvents, type Network } from '../engine/types';
import { fmtQ, unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { runNet } from '../engine/active';
import { callParallel, cancelAll } from './client';
import { Chart, Fill, type Series } from './Chart';
import { download } from './util';

const COL = ['#2563eb', '#e0620c', '#16a34a', '#a855f7'];
interface Curve { second?: number; v: number[]; r: (ScenarioResult | null)[] }
export interface WhatIfRun { net: Network; a: string; b: string; curves: Curve[] }

export function WhatIf({ net, run, setRun, locked, onNeedPro, onUse }: { net: Network; run: WhatIfRun | null; setRun: (r: WhatIfRun | null) => void; locked: boolean; onNeedPro: () => void; onUse: (f: (n: Network) => Network, label: string) => void }) {
  const units = useUnits();
  const list = useMemo(() => params(net), [net]);
  const [aId, setA] = useState(run?.a ?? list[0]?.id ?? ''), [bId, setB] = useState(run?.b ?? '');
  const a = list.find((p) => p.id === aId) ?? list[0], b = list.find((p) => p.id === bId && p.id !== a?.id);
  const k = (p: Param | undefined) => (p?.q ? unitOf(p.q, units) : { f: 1, u: p?.unit ?? '' });
  const [lo, setLo] = useState(''), [hi, setHi] = useState(''), [n, setN] = useState(9);
  const [busy, setBusy] = useState<string | null>(null), [pick, setPick] = useState<number | null>(null);
  useEffect(() => { if (a) { const f = k(a).f; setLo(String(+(a.lo * f).toPrecision(3))); setHi(String(+(a.hi * f).toPrecision(3))); setPick(null); } }, [a?.id, units]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!a) return <div className="empty">{tr('Draw the line first.')}</div>;
  const event = allEvents(net).length > 0, L = Number(lo) / k(a).f, H = Number(hi) / k(a).f, ok = Number.isFinite(L) && Number.isFinite(H) && H > L && event;
  const start = async () => {
    if (locked) { onNeedPro(); return; }
    const v = steps(L, H, n, a.value), seconds = b ? steps(b.lo, b.hi, 3) : [undefined];
    const sc = (m: Network): Scenario => ({ id: 'x', name: '', why: '', events: allEvents(m), duration: m.settings.duration });
    const jobs = seconds.flatMap((s) => v.map((x) => { let m = b && s !== undefined ? b.apply(net, s) : net; m = a.apply(m, x); m = { ...m, settings: { ...m.settings, maxAdjust: Math.max(m.settings.maxAdjust, 0.02) } }; return { type: 'scenario' as const, net: m, scenario: sc(m) }; }));
    setBusy(`0 / ${jobs.length}`); setPick(null);
    try {
      const out = await callParallel<{ row: ScenarioResult }>(jobs, (d, t) => setBusy(`${d} / ${t}`));
      setRun({ net, a: a.id, b: b?.id ?? '', curves: seconds.map((s, i) => ({ second: s, v, r: out.slice(i * v.length, (i + 1) * v.length).map((o) => (o instanceof Error ? null : o.row)) })) });
    } catch { /* stopped */ } finally { setBusy(null); }
  };
  const live = run && run.net === net && run.a === a.id && run.b === (b?.id ?? '') ? run : null;
  const ua = k(a), ub = k(b), P = unitOf('pressureHead', units), xl = `${a.label} (${ua.u})`;
  const mk = (f: (r: ScenarioResult) => number): Series[] => (live?.curves ?? []).map((c, i) => ({ name: c.second === undefined ? '' : `${+(c.second * ub.f).toPrecision(3)} ${ub.u}`, color: COL[i], x: c.v.map((v) => v * ua.f), y: c.r.map((r) => (r ? f(r) : NaN)), width: 2.3 }));
  const xs = live?.curves[0].v ?? [], ends = xs.length ? [xs[0] * ua.f, xs[xs.length - 1] * ua.f] : [0, 1];
  const range = live && passRange(live.curves[0].v, live.curves[0].r.map((r) => !!r?.pass));
  const val = (v: number) => `${+(v * ua.f).toPrecision(3)} ${ua.u}`;
  const csv = () => live && download(`${net.name.replace(/[^\w-]+/g, '_')}-what-if.csv`, [[xl, b ? `${b.label} (${ub.u})` : '', `Lowest pressure (${P.u})`, `Highest pressure (${P.u})`, '% of class', 'Largest cavity (L)', 'Result'].join(','), ...live.curves.flatMap((c) => c.v.map((v, i) => [v * ua.f, c.second === undefined ? '' : c.second * ub.f, (c.r[i]?.minP ?? NaN) * P.f, (c.r[i]?.maxP ?? NaN) * P.f, (c.r[i]?.maxRatio ?? NaN) * 100, (c.r[i]?.cavity ?? NaN) * 1000, c.r[i]?.pass ? 'pass' : 'fail'].join(',')))].join('\n'), 'text/csv');
  const groups = [...new Set(list.map((p) => p.group))];
  const opts = (skip?: string) => groups.map((g) => <optgroup key={g} label={tr(g)}>{list.filter((p) => p.group === g && p.id !== skip).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>);
  const near = pick === null ? null : xs.reduce((m, v) => (Math.abs(v * ua.f - pick) < Math.abs(m * ua.f - pick) ? v : m), xs[0]);
  return (
    <div className="wi">
      <aside className="wi-side">
        <div><h3>{tr('What if…')}{locked && <span className="pro-tag">Pro</span>}</h3><p>{tr('One input changes step by step; the rest of the model stays. Each step is a full surge run.')}</p></div>
        <label className="field"><span>{tr('Change')}</span><select value={a.id} onChange={(e) => setA(e.target.value)}>{opts()}</select></label>
        <div className="grid3"><label className="field"><span>{tr('From')} <em className="unit">{ua.u}</em></span><input inputMode="decimal" value={lo} onChange={(e) => setLo(e.target.value)} /></label><label className="field"><span>{tr('To')} <em className="unit">{ua.u}</em></span><input inputMode="decimal" value={hi} onChange={(e) => setHi(e.target.value)} /></label><label className="field"><span>{tr('Steps')}</span><input type="number" min={3} max={25} value={n} onChange={(e) => setN(Math.max(3, Math.min(25, Math.round(Number(e.target.value)) || 9)))} /></label></div>
        <label className="field"><span>{tr('Repeat for a second input (optional)')}</span><select value={b?.id ?? ''} onChange={(e) => setB(e.target.value)}><option value="">{tr('No')}</option>{opts(a.id)}</select></label>
        {busy ? <div className="row" style={{ gap: 8 }}><span className="spinner" />{busy}<button className="btn small" onClick={() => { cancelAll(); setBusy(null); }}>{tr('Stop')}</button></div> : <button className="btn primary" disabled={!ok} onClick={() => void start()}>{tr('Run the steps')}</button>}
        {(runNet(net).leftOut?.length ?? 0) > 0 && <p className="hint">{runNet(net).leftOut!.length} {tr('nodes are joined to no source in this scenario and are left out of the calculation.')}</p>}
        {!event && <p className="hint">{tr('Set an operation first (Operate): without an event there is no surge.')}</p>}
        {live && <div className={`wi-say ${range ? 'good' : 'bad'}`}>{!range ? tr('No value in this range passes every check.') : range.all ? tr('Every value in this range passes.') : range.from !== undefined && range.to !== undefined ? `${tr('Every check passes between')} ${val(range.from)} ${tr('and')} ${val(range.to)}.` : range.from !== undefined ? `${tr('Every check passes from')} ${val(range.from)} ${tr('up')}.` : `${tr('Every check passes up to')} ${val(range.to!)}.`}{range?.more ? ` ${tr('Some other values pass too, but with values that fail between them: do not rely on them.')}` : ''}</div>}
        {live && near !== null && <button className="btn" onClick={() => onUse((m) => a.apply(m, near), a.label)}>{`${tr('Use')} ${val(near)}`}</button>}
        {live && <button className="linkish small" onClick={csv}>{tr('Export CSV')}</button>}
      </aside>
      <div className="wi-main">
        {!live ? <div className="empty">{tr('The curves appear here.')}</div> : <Fill>{(h) => <>
          <Chart series={[...mk((r) => r.minP * P.f), { name: 'lim', tag: tr('lowest allowed'), hideInLegend: true, color: '#dc2626', x: ends, y: [net.settings.minPressure * P.f, net.settings.minPressure * P.f], dash: '8 4', width: 1.4 }]} xLabel={xl} yLabel={`${tr('Lowest pressure')} (${P.u})`} yUnit={P.u} xUnit={ua.u} height={h / 2 - 22} noLegend bare pinX={near === null ? undefined : near * ua.f} onPickX={setPick} />
          <Chart series={[...mk((r) => r.maxRatio * 100), { name: 'cls', tag: tr('pipe class'), hideInLegend: true, color: '#dc2626', x: ends, y: [100, 100], dash: '8 4', width: 1.4, noScale: true }]} xLabel={xl} yLabel={tr('Highest pressure (% of class)')} yUnit="%" xUnit={ua.u} height={h / 2 + 18} noLegend={!b} pinX={near === null ? undefined : near * ua.f} onPickX={setPick} /></>}</Fill>}
        {live && near !== null && <p className="hint">{(() => { const i = xs.indexOf(near), r = live.curves[0].r[i]; return r ? `${val(near)}: ${tr('lowest')} ${fmtQ(r.minP, 'pressureHead', 1, units)}, ${tr('highest')} ${fmtQ(r.maxP, 'pressureHead', 1, units)} (${Math.round(r.maxRatio * 100)} % ${tr('of class')}), ${r.pass ? tr('passes') : r.fails.join('; ')}` : ''; })()}</p>}
        {live && near === null && <p className="hint">{tr('Click a point on the curves to read it and to use that value.')}</p>}
      </div>
    </div>
  );
}
