// Protect: every sensible kind of protection designed, tested against every standard case, costed and compared.
// Pick a card to see it against the unprotected line; one click puts it in the model.
import { useMemo, useState, type ReactNode } from 'react';
import type { CaseEnvelope, Scenario, ScenarioResult } from '../app/autopilot/scenarios';
import type { ProtectionOption, ProtectionStudy } from '../app/autopilot/protect';
import type { Rates } from '../app/autopilot/rates';
import { HB, HV, type Network } from '../engine/types';
import { drainsAfterStop, drainText } from '../engine/drain';
import { fmtQ, unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { Chart, Fill, type Series } from './Chart';
import { findPath } from './util';
import { RatesEditor } from './RatesEditor';

export interface StudyState { net: Network; scenarios: Scenario[]; base: ScenarioResult[]; options: ProtectionOption[]; message: string; done?: ProtectionStudy; error?: string }

const money = (x: number, cur: string) => (x >= 1e6 ? `${cur} ${(x / 1e6).toFixed(2)} M` : x >= 1000 ? `${cur} ${Math.round(x / 1000)}k` : x > 0 ? `${cur} ${Math.round(x)}` : tr('No cost'));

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
const worst = (rs: ScenarioResult[]) => ({ min: Math.min(...rs.map((r) => r.minP)), max: Math.max(...rs.map((r) => r.maxP)), ratio: Math.max(...rs.map((r) => r.maxRatio)), fails: rs.filter((r) => !r.pass).length });

export function ProtectView({ net, study, stale, running, route, rates, setRates, locked, onStart, onStop, onApply, onCase, manual }: {
  net: Network; study: StudyState | null; stale: boolean; running: boolean; route: [string, string]; rates: Rates; setRates: (r: Rates) => void; locked: boolean;
  onStart: () => void; onStop: () => void; onApply: (o: ProtectionOption) => void; onCase: (o: ProtectionOption) => void; manual: ReactNode;
}) {
  const units = useUnits();
  const [pick, setPick] = useState<string | null>(null);
  const [showRates, setShowRates] = useState(false);
  const [byHand, setByHand] = useState(false);
  const P = (x: number) => fmtQ(x, 'pressureHead', 1, units);
  const list = study?.done?.options ?? study?.options ?? [];
  const cur = list.find((o) => o.id === pick) ?? study?.done?.best ?? list[0] ?? null;
  const b0 = study?.base.length ? worst(study.base) : null;
  const drains = useMemo(() => { try { return drainsAfterStop(net); } catch { return []; } }, [net]);
  const chart = useMemo(() => {
    if (!study || !cur) return null;
    const g = cur.results.find((r) => r.env), before = study.base.find((r) => r.env);
    const A = along(cur.net, g?.env, route[0], route[1]), B = along(study.net, before?.env, route[0], route[1]);
    if (!A || !B) return null;
    return { A, B, name: g?.name ?? before?.name ?? '' };
  }, [study, cur, route]);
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

  if (!study) return (
    <div className="pv-start">
      <div>
        <h3>{tr('Find the protection that works, and compare')}{locked && <span className="pro-tag">Pro</span>}</h3>
        <p>{tr('SurgeSpace designs each sensible kind of protection for this line, runs every standard case on it (power failure, starts, stops, valve closures), and compares pressures and cost. You choose.')}</p>
        <ul className="pv-kinds"><li>{tr('Air vessel at the pumps')}</li><li>{tr('Air valves along the line')}</li><li>{tr('Vessel with air valves')}</li><li>{tr('Flywheels on the pumps')}</li><li>{tr('Feed tank at the high point')}</li><li>{tr('Slower valve closure')}</li></ul>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary big" onClick={onStart} disabled={!net.pipes.length || running}>{tr('Compare protection options')}</button>
          <button className="btn" onClick={() => setByHand((v) => !v)}>{tr('Size one device myself')}</button>
          <button className="linkish small" onClick={() => setShowRates((v) => !v)}>{tr('Unit costs')}</button>
        </div>
      </div>
      {showRates && <div className="pv-box"><RatesEditor rates={rates} setRates={setRates} /></div>}
      {byHand && <div className="pv-box">{manual}</div>}
    </div>
  );
  return (
    <div className="pv">
      <div className="pv-list">
        <div className="pv-head">
          {running ? <><span className="spinner" /><span className="pv-msg">{study.message}</span><button className="btn small" onClick={onStop}>{tr('Stop')}</button></>
            : study.error ? <span className="bad">{study.error}</span>
              : <span className="pv-msg">{study.done?.best ? <><b>{study.done.best.name}</b> {tr('is the best choice: it passes every case at the lowest cost.')}</> : tr('No single option passes every case. The best compromise is first.')}</span>}
          {!running && <button className={`btn small ${stale ? 'primary' : ''}`} onClick={onStart}>{stale ? tr('The model changed: compare again') : tr('Compare again')}</button>}
        </div>
        {b0 && <div className="pv-card none"><div className="pv-ct"><b>{tr('As it is now')}</b><span className={`pv-res ${b0.fails ? 'bad' : 'good'}`}>{b0.fails ? `${b0.fails} ${tr('of')} ${study.base.length} ${tr('cases fail')}` : tr('passes every case')}</span></div><div className="pv-nums"><span>{tr('Lowest')} <b>{P(b0.min)}</b></span><span>{tr('Highest')} <b>{P(b0.max)}</b></span></div></div>}
        {list.map((o) => { const w = worst(o.results), best = study.done?.best === o || study.done?.best?.id === o.id; return (
          <button key={o.id} className={`pv-card ${cur?.id === o.id ? 'on' : ''} ${o.pass ? 'pass' : 'fail'}`} onClick={() => setPick(o.id)} aria-pressed={cur?.id === o.id}>
            <div className="pv-ct"><b>{o.name}</b>{best && <span className="pv-best">{tr('Recommended')}</span>}<span className="pv-cost">{money(o.cost, rates.currency)}</span></div>
            <div className="pv-sz">{o.items.slice(0, 2).map((i) => `${i.what.replace(/ at .*/, '')} ${i.qty}`).join(' · ')}{o.items.length > 2 ? ` · +${o.items.length - 2}` : ''}</div>
            <div className="pv-nums"><span className={w.min < net.settings.minPressure ? 'bad' : ''}>{tr('Lowest')} <b>{P(w.min)}</b></span><span className={w.ratio > 1 ? 'bad' : ''}>{tr('Highest')} <b>{P(w.max)}</b></span><span className={`pv-res ${o.pass ? 'good' : 'bad'}`}>{o.pass ? `✓ ${tr('passes every case')}` : `${w.fails} ${tr('of')} ${o.results.length} ${tr('cases fail')}`}</span></div>
          </button>); })}
        <div className="row pv-foot"><button className="linkish small" onClick={() => setShowRates((v) => !v)}>{tr('Unit costs (indicative)')}</button><button className="linkish small" onClick={() => setByHand((v) => !v)}>{tr('Size one device myself')}</button></div>
        {showRates && <div className="pv-box"><RatesEditor rates={rates} setRates={setRates} /></div>}
        {byHand && <div className="pv-box">{manual}</div>}
      </div>
      <div className="pv-main">
        {cur ? <>
          {drains.map((d) => <p className="pv-note" key={d.high.where}>{drainText(d)}</p>)}
          <div className="pv-title"><div><h3>{cur.name}</h3><p>{cur.description}</p></div>
            <div className="pv-act"><button className="btn primary" disabled={running || stale} onClick={() => onApply(cur)}>{tr('Use this design')}</button><button className="btn" disabled={running || stale} onClick={() => onCase(cur)} title={tr('Keeps the present model and adds this design as a new case')}>{tr('Add as a case')}</button></div></div>
          <div className="pv-chart"><div className="pv-cap">{tr('Pressure along the line')}{chart ? ` · ${chart.name}` : ''}</div>
            {chart ? <Fill>{(h) => <Chart series={series} height={h} xLabel={`${tr('Distance')} (${uL})`} yLabel={`${tr('Pressure')} (${uH})`} yUnit={uH} xUnit={uL} />}</Fill> : <div className="empty">{tr('No route between the two ends to draw.')}</div>}</div>
          <div className="pv-tables">
            <table className="grid"><thead><tr><th>{tr('What it needs')}</th><th>{tr('Size')}</th><th className="num">{tr('Cost')}</th></tr></thead><tbody>
              {cur.items.slice(0, 12).map((i, k) => <tr key={k}><td>{i.what}</td><td>{i.qty}</td><td className="num">{money(i.cost, rates.currency)}</td></tr>)}
              {cur.items.length > 12 && <tr><td colSpan={3} className="muted">+{cur.items.length - 12}</td></tr>}</tbody></table>
            <table className="grid"><thead><tr><th>{tr('Case')}</th><th className="num">{tr('Lowest')}</th><th className="num">{tr('Highest')}</th><th>{tr('Result')}</th></tr></thead><tbody>
              {cur.results.map((r) => <tr key={r.id} title={r.fails.join('\n')}><td>{r.name}</td><td className={`num ${r.minP < net.settings.minPressure ? 'bad' : ''}`}>{P(r.minP)}</td><td className={`num ${r.maxRatio > 1 ? 'bad' : ''}`}>{P(r.maxP)}</td><td className={r.pass ? 'good' : 'bad'}>{r.pass ? tr('passes') : tr('fails')}</td></tr>)}</tbody></table>
          </div>
          {study.done?.robustness && study.done.best?.id === cur.id && <p className="hint">{study.done.robustness.pass ? tr('It also holds when the wave speed, closure time, inertia and time step are varied.') : `${tr('With uncertain wave speed, inertia and closure time the lowest pressure reaches')} ${P(study.done.robustness.minPressure)}: ${tr('allow a margin.')}`}{study.done.accuracy ? ` ${tr('Checked again with half the time step: the lowest pressure changes by')} ${P(study.done.accuracy.lowest)}.` : ''}</p>}
        </> : <div className="empty">{tr('The first design appears here in a moment.')}</div>}
      </div>
    </div>
  );
}
