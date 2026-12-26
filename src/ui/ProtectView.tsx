// Protect: every sensible kind of protection designed, tested against every standard case, costed and compared.
// Pick a card to see it against the unprotected line; one click puts it in the model.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Scenario, ScenarioResult } from '../app/autopilot/scenarios';
import { ClosingTable } from './ClosingTable';
import type { ProtectionOption, ProtectionStudy } from '../app/autopilot/protect';
import type { Rates } from '../app/autopilot/rates';
import type { Network } from '../engine/types';
import { drainsAfterStop, drainText } from '../engine/drain';
import { fmtQ, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { BeforeAfter } from './BeforeAfter';
import { LimitField, MarginField } from './LimitField';
import { RatesEditor } from './RatesEditor';

export interface StudyState { net: Network; scenarios: Scenario[]; base: ScenarioResult[]; options: ProtectionOption[]; message: string; done?: ProtectionStudy; error?: string }

const money = (x: number, cur: string) => (x >= 1e6 ? `${cur} ${(x / 1e6).toFixed(2)} M` : x >= 1000 ? `${cur} ${Math.round(x / 1000)}k` : x > 0 ? `${cur} ${Math.round(x)}` : tr('No cost'));

const worst = (rs: ScenarioResult[]) => ({ min: Math.min(...rs.map((r) => r.minP)), max: Math.max(...rs.map((r) => r.maxP)), ratio: Math.max(...rs.map((r) => r.maxRatio)), fails: rs.filter((r) => !r.pass).length });

export function ProtectView({ hand, setHand, net, onLimit, onMargin, study, stale, running, route, rates, setRates, locked, onStart, onStop, onApply, onCase, manual }: { hand: 'vessel' | 'air' | null; setHand: (v: 'vessel' | 'air' | null) => void;
  net: Network; onLimit: (v: number) => void; onMargin: (v: number) => void; study: StudyState | null; stale: boolean; running: boolean; route: [string, string]; rates: Rates; setRates: (r: Rates) => void; locked: boolean;
  onStart: () => void; onStop: () => void; onApply: (o: ProtectionOption) => void; onCase: (o: ProtectionOption) => void; manual: ReactNode;
}) {
  const units = useUnits();
  const [pick, setPick] = useState<string | null>(null);
  const [showRates, setShowRates] = useState(false);
  const byHand = !!hand, setByHand = (f: (v: boolean) => boolean) => setHand(f(byHand) ? 'vessel' : null);
  useEffect(() => { if (hand) setTimeout(() => document.getElementById(`size-${hand}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60); }, [hand]);
  const P = (x: number) => fmtQ(x, 'pressureHead', 1, units);
  const list = study?.done?.options ?? study?.options ?? [];
  const cur = list.find((o) => o.id === pick) ?? study?.done?.best ?? list[0] ?? null;
  // the limit and the margin the study on the screen was made with
  const lim = study?.net.settings.minPressure ?? net.settings.minPressure, want = study?.done?.aim ? study.done.aim.target - study.done.aim.limit : study?.net.settings.pressureMargin ?? 0;
  const thin = (o: ProtectionOption) => (o.pass || !!o.short) && want > 0 && worst(o.results).min < lim + want - 1e-9, keeps = (o: ProtectionOption) => P(Math.max(0, worst(o.results).min - lim));
  const rules = study?.done?.operate ?? [], ruled = (name: string) => rules.some((x) => x.name === name), good = rules.length ? tr('protects the line') : tr('passes every case');
  const b0 = study?.base.length ? worst(study.base) : null;
  const drains = useMemo(() => { try { return drainsAfterStop(net); } catch { return []; } }, [net]);
  if (!study) return (
    <div className="pv-start">
      <div>
        <h3>{tr('Find the protection that works, and compare')}{locked && <span className="pro-tag">Pro</span>}</h3>
        <p>{tr('SurgeSpace designs each sensible kind of protection for this line, runs every standard case on it (power failure, starts, stops, valve closures), and compares pressures and cost. You choose.')}</p>
        <ul className="pv-kinds"><li>{tr('Dipping-tube tank at the pumps')}</li><li>{tr('Air vessel at the pumps')}</li><li>{tr('Air valves along the line')}</li><li>{tr('Vessel with air valves')}</li><li>{tr('Flywheels on the pumps')}</li><li>{tr('Feed tank at the high point')}</li><li>{tr('Slower valve closure')}</li></ul>
        <div className="limit-2"><LimitField value={net.settings.minPressure} onChange={onLimit} /><MarginField value={net.settings.pressureMargin} limit={net.settings.minPressure} onChange={onMargin} /></div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary big" onClick={onStart} disabled={!net.pipes.length || running}>{tr('Compare protection options')}</button>
          <button className="btn" onClick={() => setByHand((v) => !v)}>{tr('Size one device myself')}</button>
          <button className="btn" aria-expanded={showRates} onClick={() => setShowRates((v) => !v)}>{tr('Unit costs')}</button>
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
              : <span className="pv-msg">{study.done?.best && thin(study.done.best) ? <><b>{study.done.best.name}</b> {tr('keeps the largest margin that was found, less than you asked for:')} <bdi dir="ltr">{keeps(study.done.best)}</bdi>.</> : study.done?.best ? <><b>{study.done.best.name}</b> {tr(rules.length ? 'is the best choice: the cheapest design that protects the line. Some operations need a rule, listed with it.' : study.done.options.some((o) => o.pass && o.cost < study.done!.best!.cost - 1) ? 'is the best choice: the cheapest design that passes every case with a reserve.' : 'is the best choice: it passes every case at the lowest cost.')}</> : tr('No single option passes every case. The best compromise is first.')}</span>}
          {!running && <button className={`btn small ${stale ? 'primary' : ''}`} onClick={onStart}>{stale ? tr('The model changed: compare again') : tr('Compare again')}</button>}
        </div>
        <LimitField value={net.settings.minPressure} onChange={onLimit} hint={false} />
        <MarginField value={net.settings.pressureMargin} limit={net.settings.minPressure} onChange={onMargin} />
        {b0 && <div className="pv-card none"><div className="pv-ct"><b>{tr('As it is now')}</b><span className={`pv-res ${b0.fails ? 'bad' : b0.min < lim + want ? 'warn' : 'good'}`}>{!b0.fails && b0.min < lim + want ? `${tr('holds the limit, margin only')} ${P(Math.max(0, b0.min - lim))}` : b0.fails ? `${b0.fails} ${tr('of')} ${study.base.length} ${tr('cases fail')}` : tr('passes every case')}</span></div><div className="pv-nums"><span>{tr('Lowest')} <b>{P(b0.min)}</b></span><span>{tr('Highest')} <b>{P(b0.max)}</b></span></div></div>}
        {list.map((o) => { const w = worst(o.results.some((r) => !ruled(r.name)) ? o.results.filter((r) => !ruled(r.name)) : o.results), best = study.done?.best === o || study.done?.best?.id === o.id; return (
          <button key={o.id} className={`pv-card ${cur?.id === o.id ? 'on' : ''} ${o.pass ? 'pass' : 'fail'}`} onClick={() => setPick(o.id)} aria-pressed={cur?.id === o.id}>
            <div className="pv-ct"><b>{o.name}</b>{best && <span className="pv-best">{tr('Recommended')}</span>}<span className="pv-cost">{money(o.cost, rates.currency)}</span></div>
            <div className="pv-sz">{o.items.slice(0, 2).map((i) => `${i.what.replace(/ at .*/, '')} ${i.qty}`).join(' · ')}{o.items.length > 2 ? ` · +${o.items.length - 2}` : ''}</div>
            <div className="pv-nums"><span className={w.min < net.settings.minPressure ? 'bad' : ''}>{tr('Lowest')} <b>{P(w.min)}</b></span><span className={w.ratio > 1 ? 'bad' : ''}>{tr('Highest')} <b>{P(w.max)}</b></span><span className={`pv-res ${thin(o) ? 'warn' : o.pass ? (o.reserve !== undefined ? 'warn' : 'good') : 'bad'}`}>{thin(o) ? `${tr('holds the limit, margin only')} ${keeps(o)}` : o.pass ? (o.reserve !== undefined ? tr('passes, but without reserve') : `✓ ${good}${want > 0 ? ` · ${tr('margin')} ${keeps(o)}` : ''}`) : `${w.fails} ${tr('of')} ${o.results.length} ${tr('cases fail')}`}</span></div>
          </button>); })}
        <div className="row pv-foot"><button className="linkish small" onClick={() => setShowRates((v) => !v)}>{tr('Unit costs (indicative)')}</button><button className="linkish small" onClick={() => setByHand((v) => !v)}>{tr('Size one device myself')}</button></div>
        {showRates && <div className="pv-box"><RatesEditor rates={rates} setRates={setRates} /></div>}
        {byHand && <div className="pv-box">{manual}</div>}
      </div>
      <div className="pv-main">
        {cur ? <>
          {drains.map((d) => <p className="pv-note" key={d.high.where}>{drainText(d)}</p>)}
          <div className="pv-title"><div><h3>{cur.name}</h3><p>{cur.description}</p></div>
            <div className="pv-act"><button className="btn primary" disabled={running || stale} onClick={() => onApply(cur)}>{tr('Use this design')}</button><button className="btn" disabled={running || stale} onClick={() => onCase(cur)} title={tr('Keeps the present model and adds this design as a new scenario')}>{tr('Add as a scenario')}</button></div></div>
          <BeforeAfter net={study.net} after={cur.net} before={study.base} results={cur.results} route={route} />
          <div className="pv-tables">
            <table className="grid"><thead><tr><th>{tr('What it needs')}</th><th>{tr('Size')}</th><th className="num">{tr('Cost')}</th></tr></thead><tbody>
              {cur.items.slice(0, 12).map((i, k) => <tr key={k}><td>{i.what}</td><td>{i.qty}</td><td className="num">{money(i.cost, rates.currency)}</td></tr>)}
              {cur.items.length > 12 && <tr><td colSpan={3} className="muted">+{cur.items.length - 12}</td></tr>}</tbody></table>
            <table className="grid"><thead><tr><th>{tr('Case')}</th><th className="num">{tr('Lowest')}</th><th className="num">{tr('Highest')}</th><th>{tr('Result')}</th></tr></thead><tbody>
              {cur.results.map((r) => <tr key={r.id} title={r.fails.join('\n')}><td>{r.name}</td><td className={`num ${r.minP < net.settings.minPressure ? 'bad' : ''}`}>{P(r.minP)}</td><td className={`num ${r.maxRatio > 1 ? 'bad' : ''}`}>{P(r.maxP)}</td><td className={r.pass ? 'good' : 'bad'}>{r.pass ? tr('passes') : ruled(r.name) ? tr('needs a rule') : tr('fails')}</td></tr>)}</tbody></table>
          </div>
          {!!rules.length && <div className="pv-rules"><b>{tr('Operations no protection can make safe: they need a rule')}</b><ul>{rules.map((x) => <li key={x.name}>{x.name}: {P(x.maxP)} ({Math.round(x.ratio * 100)} % {tr('of class')}, {x.at}). {tr(x.rule === 'valve' ? 'Stop the pumps before the valve shuts, or fit a pilot that pauses it.' : 'Do not run this pump beside the others, or check the pipe class.')}</li>)}</ul></div>}
          {study.done?.aim?.capped && <p className="hint">{tr('The margin is held to')} {P(want)}: {tr('before the event the line itself has only')} {P(study.done.aim.capped.p)} ({study.done.aim.capped.at}).</p>}
          {study.done?.robustness && study.done.best?.id === cur.id && <p className="hint">{study.done.robustness.pass ? tr('It also holds when the wave speed, closure time, inertia and time step are varied.') : `${tr('With uncertain wave speed, inertia and closure time the lowest pressure reaches')} ${P(study.done.robustness.minPressure)}: ${tr('allow a margin.')}`}{study.done.accuracy ? ` ${tr('Checked again with half the time step: the lowest pressure changes by')} ${P(study.done.accuracy.lowest)}.` : ''}</p>}
          {cur.pass && cur.reserve !== undefined && study.done?.best?.id !== cur.id && <p className="hint">{tr('With uncertain inputs, or a tank 20 % smaller, it falls to')} {P(cur.reserve)}.</p>}
          {!!study.done?.moments?.length && study.done.best?.id === cur.id && (() => { const m = study.done!.moments!, bad = m.filter((x) => !x.pass), w = m.reduce((a, b) => (b.minP < a.minP ? b : a)); return (
            <div className="pv-moments"><p className={bad.length ? 'bad' : 'hint'}>{bad.length ? `${tr('Not enough at')} ${bad.map((x) => x.name).join(', ')}. ${tr('Open that case and design for it.')}` : `${tr('It holds at every moment of the demands')} (${m.length}).`} {tr('Lowest')}: {P(w.minP)}, {w.name}.{!bad.length && want > 0 && w.minP < lim + want ? ` ${tr('There it keeps')} ${P(w.minP - lim)} ${tr('of the margin.')}` : ''}</p>
              <details><summary className="small">{tr('All moments')}</summary><table className="grid"><thead><tr><th>{tr('Moment')}</th><th className="num">{tr('Lowest')}</th><th className="num">{tr('Highest')}</th><th>{tr('Result')}</th></tr></thead><tbody>{m.map((x) => <tr key={x.name}><td>{x.name}</td><td className="num">{P(x.minP)}</td><td className="num">{P(x.maxP)}</td><td className={x.pass ? 'good' : 'bad'}>{tr(x.pass ? 'pass' : 'fail')}</td></tr>)}</tbody></table></details></div>); })()}
          {study.done?.told?.map((t) => <p className="hint" key={t}>{t}</p>)}
          {!!study.done?.closing?.length && study.done.best?.id === cur.id && <div className="pv-closing"><ClosingTable list={study.done.closing} /></div>}
        </> : <div className="empty">{tr('The first design appears here in a moment.')}</div>}
      </div>
    </div>
  );
}
