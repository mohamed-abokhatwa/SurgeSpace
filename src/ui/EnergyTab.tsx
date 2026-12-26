// Electricity of a day of operation: what a kWh costs at each hour, the charge for the highest power, and what every pump takes. The
// efficiency of a pump is that of the flow it has at the moment.
import { priceAt, pumpEfficiencyAt, type EPSResult } from '../engine/eps';
import { pumpRatedQ } from '../engine/hydraulics';
import type { Network, Pump, Tariff } from '../engine/types';
import { tr } from '../app/i18n';
import { fmtQ, toShow, uLabel, useUnits } from '../app/units';
import { Chart } from './Chart';
import { PairsField } from './ValveEditors';

type SetNet = (f: (n: Network) => Network, label?: string) => void;
const hhmm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`;
export const DEFAULT_TARIFF: Tariff = { currency: 'SAR', price: 0.3, motorEfficiency: 0.93, billingDays: 30 };

export function EnergyTab({ net, setNet, result }: { net: Network; setNet: SetNet; result: EPSResult | null }) {
  const units = useUnits(), t = net.tariff ?? DEFAULT_TARIFF, on = !!net.tariff, set = (p: Partial<Tariff>) => setNet((n) => ({ ...n, tariff: { ...DEFAULT_TARIFF, ...n.tariff, ...p } }), 'Electricity'), times = t.times ?? [];
  const setPump = (id: string, p: Partial<Pump>) => setNet((n) => ({ ...n, pumps: n.pumps.map((x) => (x.id === id ? { ...x, ...p } : x)) }), 'Pump efficiency');
  const N = (v: number | undefined, f: (x: number | undefined) => void, step = 'any', ph = '') => <input type="number" step={step} min={0} value={v ?? ''} placeholder={ph} onChange={(e) => f(e.target.value === '' ? undefined : Math.max(0, +e.target.value))} />;
  const w = result?.power, days = result ? (result.times.at(-1) ?? 86400) / 86400 : 1, money = (x: number | undefined) => (x === undefined ? '—' : `${x.toFixed(x < 100 ? 2 : 0)} ${t.currency}`);
  const start = net.eps?.startClock ?? 0;
  return (
    <div>
      <div className="grid3">
        <label className="field"><span>{tr('Price of a kWh')}</span>{N(t.price, (v) => set({ price: v ?? 0 }))}</label>
        <label className="field"><span>{tr('Currency')}</span><input value={t.currency} onChange={(e) => set({ currency: e.target.value.slice(0, 5) })} /></label>
        <label className="field"><span>{tr('Efficiency of motor and drive (%)')}</span>{N(Math.round((t.motorEfficiency ?? 0.93) * 1000) / 10, (v) => set({ motorEfficiency: Math.min(1, (v ?? 93) / 100) }))}</label>
        <label className="field"><span>{tr('Charge for the highest power (per kW)')}</span>{N(t.demandCharge, (v) => set({ demandCharge: v || undefined }), 'any', tr('none'))}</label>
        <label className="field"><span>{tr('paid every (days)')}</span>{N(t.billingDays ?? 30, (v) => set({ billingDays: Math.max(1, v ?? 30) }))}</label>
        <label className="field"><span>{tr('CO₂ of the electricity (kg/kWh)')}</span>{N(t.co2, (v) => set({ co2: v || undefined }), 'any', tr('none'))}</label>
      </div>
      <div className="label">{tr('Prices by the time of the day')}</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {times.map(([s, p], i) => <span key={i} className="row" style={{ gap: 4 }}><span className="small muted">{tr('from')}</span><input className="cell boxed" type="time" style={{ width: 92 }} value={hhmm(s)} onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) set({ times: times.map((x, j) => (j === i ? [h * 3600 + (m || 0) * 60, x[1]] : x)) }); }} /><input className="cell boxed" type="number" step="any" style={{ width: 70 }} value={p} aria-label={tr('Price of a kWh')} onChange={(e) => set({ times: times.map((x, j) => (j === i ? [x[0], +e.target.value] : x)) })} /><button className="btn ghost small" aria-label={tr('Remove')} onClick={() => set({ times: times.length > 1 ? times.filter((_, j) => j !== i) : undefined })}>×</button></span>)}
        <button className="btn small" onClick={() => set({ times: times.length ? [...times, [Math.min(86399, (times.at(-1)![0] + 6 * 3600) % 86400), t.price]] : [[0, t.price * 0.7], [8 * 3600, t.price], [12 * 3600, t.price * 1.5], [17 * 3600, t.price]] })}>{times.length ? tr('+ Price') : tr('+ Different prices in a day')}</button>
      </div>
      {!on && <p className="hint">{tr('Enter a price to have the cost of a day.')}</p>}
      {net.pumps.length > 0 && <>
        <div className="label" style={{ marginTop: 10 }}>{tr('Pumps')}</div>
        <table className="grid">
          <thead><tr><th>{tr('Pump')}</th><th>{tr('Best efficiency (%)')}</th><th>{tr('at')} ({uLabel('flow', units)})</th><th>{tr('Motor (%)')}</th>{w && <><th>{tr('Hours')}</th><th>{tr('Efficiency at work')}</th><th>{tr('Highest power')}</th><th>kWh</th><th>kWh/m³</th>{on && <th>{tr('Cost')}</th>}</>}</tr></thead>
          <tbody>{net.pumps.map((p) => { const o = w?.pumps[p.id]; return <tr key={p.id}>
            <td className="mono">{p.id}</td>
            <td><input className="cell" type="number" value={Math.round(p.efficiency * 1000) / 10} onChange={(e) => +e.target.value > 0 && setPump(p.id, { efficiency: Math.min(1, +e.target.value / 100) })} /></td>
            <td className="mono">{fmtQ(pumpRatedQ(p), 'flow', 1, units)}</td>
            <td><input className="cell" type="number" value={p.motorEfficiency ? Math.round(p.motorEfficiency * 1000) / 10 : ''} placeholder={String(Math.round((t.motorEfficiency ?? 0.93) * 100))} onChange={(e) => setPump(p.id, { motorEfficiency: +e.target.value > 0 ? Math.min(1, +e.target.value / 100) : undefined })} /></td>
            {o && <><td className="mono">{o.hours.toFixed(1)}</td><td className="mono">{o.kwh ? `${(o.pumpEfficiency * 100).toFixed(0)} %` : '—'}</td><td className="mono">{o.peak.toFixed(1)} kW</td><td className="mono">{o.kwh.toFixed(0)}</td><td className="mono">{o.volume ? (o.kwh / o.volume).toFixed(3) : '—'}</td>{on && <td className="mono">{money(o.cost)}</td>}</>}
          </tr>; })}</tbody>
        </table>
        <details style={{ marginTop: 6 }}><summary className="small">{tr('Efficiency points from the maker')}</summary>
          {net.pumps.slice(0, 12).map((p) => <div key={p.id}><PairsField label={`${p.id}: flow (L/s), efficiency (%)`} value={p.efficiencyCurve?.map(([q, e]) => [+(q * 1000).toFixed(3), +(e * 100).toFixed(1)] as [number, number])} onChange={(c) => setPump(p.id, { efficiencyCurve: c.length ? c.map(([q, e]) => [q / 1000, e / 100] as [number, number]) : undefined })} rows={4} />
            <Chart height={130} xLabel={`${tr('Flow')} (${uLabel('flow', units)})`} yLabel={`${tr('Efficiency')} (%)`} series={[{ name: p.id, color: '#2563eb', ...(() => { const top = Math.max(...p.curve.map((c) => c[0]), 1e-6), x = Array.from({ length: 41 }, (_, k) => (top * (k + 1)) / 41); return { x: x.map((q) => toShow(q, 'flow', units)), y: x.map((q) => pumpEfficiencyAt(p, q) * 100) }; })() }]} /></div>)}
          <p className="hint">{tr('Without points, a parabola through the best efficiency is used.')}</p></details>
      </>}
      {w && w.kwh > 0 && <>
        <div className="stats" style={{ margin: '10px 0' }}>
          <div className="stat"><b>{(w.kwh / days).toFixed(0)} kWh</b><span>{tr('a day')}</span></div>
          <div className="stat"><b>{w.peak.toFixed(0)} kW</b><span>{tr('Highest power')}, {hhmm((start + w.peakAt) % 86400)}</span></div>
          <div className="stat"><b>{(w.kwh / Math.max(w.volume, 1e-9)).toFixed(3)}</b><span>kWh/m³</span></div>
          {w.cost !== undefined && <><div className="stat"><b>{money(w.cost / days)}</b><span>{tr('a day')}</span></div><div className="stat"><b>{money((w.cost / days) * 365)}</b><span>{tr('a year, if every day is like this')}</span></div><div className="stat"><b>{(w.cost / Math.max(w.volume, 1e-9)).toFixed(3)}</b><span>{t.currency}/m³</span></div></>}
          {t.co2 ? <div className="stat"><b>{((w.kwh / days) * t.co2).toFixed(0)} kg</b><span>CO₂ {tr('a day')}</span></div> : null}
        </div>
        <Chart height={170} xLabel={tr('Time (h)')} yLabel="kW" series={[{ name: 'kW', color: '#ea580c', x: result!.times.map((x) => x / 3600), y: w.kw }]} />
        {t.times?.length ? <Chart height={110} xLabel={tr('Time (h)')} yLabel={`${t.currency}/kWh`} series={[{ name: tr('Price'), color: '#64748b', ...(() => { const end = result!.times[result!.times.length - 1], x: number[] = [], y: number[] = []; for (let q = 0; q <= end; q += 900) { const v = priceAt(t, q + start); if (y.length && y[y.length - 1] !== v) { x.push(q / 3600); y.push(y[y.length - 1]); } x.push(q / 3600); y.push(q >= end && y.length ? y[y.length - 1] : v); } return { x, y }; })() }]} /> : null}
      </>}
      {!result && <p className="hint">{tr('Run the day to see what the pumps take.')}</p>}
    </div>
  );
}
