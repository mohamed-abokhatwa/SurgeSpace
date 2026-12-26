// The day of operation in the report: the tanks, and the electricity of the pumps with its cost.
import { pumpEfficiencyAt, type EPSResult } from '../engine/eps';
import { pumpRatedQ } from '../engine/hydraulics';
import { tankBase } from '../engine/tanks';
import type { Network } from '../engine/types';
import { unitOf, type UnitPrefs } from '../app/units';
import { svgChart, table } from './report';

const clock = (s: number) => `${String(Math.floor((s % 86400) / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
const COL = ['#e0620c', '#2563eb', '#16a34a', '#a855f7', '#0891b2', '#dc2626'];

export function dailySection(net: Network, d: EPSResult, U: UnitPrefs): string {
  const fh = unitOf('head', U), fq = unitOf('flow', U), end = d.times[d.times.length - 1] ?? 86400, days = Math.max(end / 86400, 1e-9), start = net.eps?.startClock ?? 0, th = d.times.map((x) => x / 3600), w = d.power, t = net.tariff, out: string[] = [];
  const pct = (v: number) => `${(v * 100).toFixed(1)} %`, money = (v: number) => `${v.toLocaleString('en-US', { minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: v < 100 ? 2 : 0 })} ${t?.currency ?? ''}`, num = (v: number, k = 0) => v.toLocaleString('en-US', { minimumFractionDigits: k, maximumFractionDigits: k });
  out.push(`<p>Operation over ${+(end / 3600).toFixed(1)} h from ${clock(start)}, in steps of ${+((net.eps?.hydStep ?? 3600) / 60).toFixed(1)} min or shorter, with the patterns and controls of the model. The demands and levels change slowly here; surge is the subject of the sections above.</p>`);
  const tanks = net.nodes.filter((n) => n.storage && d.level[n.id]?.length);
  if (tanks.length) {
    out.push('<h3>Tanks</h3>', table(['Tank', `Lowest (${fh.u})`, `Highest (${fh.u})`, `At the end (${fh.u})`, 'Allowed', 'Spilled (m³)'], tanks.map((n) => { const s = n.storage!, z = tankBase(n), l = d.level[n.id], H = (v: number) => ((z + v) * fh.f).toFixed(2); return [n.id, H(l.reduce((a, b) => Math.min(a, b))), H(l.reduce((a, b) => Math.max(a, b))), H(l[l.length - 1]), `${H(s.minLevel)} to ${H(s.maxLevel)}`, d.spilled[n.id] > 0.05 ? num(d.spilled[n.id], 1) : 'none']; })));
    out.push(`<figure>${svgChart(tanks.slice(0, 6).map((n, k) => ({ name: n.id, color: COL[k], x: th, y: d.level[n.id].map((v) => (tankBase(n) + v) * fh.f) })), { xLabel: 'Time (h)', yLabel: `Water level (${fh.u})`, height: 220 })}</figure>`);
  }
  const pumps = net.pumps.filter((p) => w.pumps[p.id]);
  if (pumps.length) {
    out.push('<h3>Electricity</h3>');
    if (w.kwh > 0) {
      const rows: string[][] = [['Energy a day', `${num(w.kwh / days)} kWh`], ['Highest power', `${num(w.peak, 1)} kW at ${clock(start + w.peakAt)}`], ['Energy per m³ pumped', `${num(w.kwh / Math.max(w.volume, 1e-9), 3)} kWh/m³`]];
      if (t && w.cost !== undefined) { rows.push(['Cost a day', money(w.cost / days)]); if (w.demandCost) rows.push(['of which for the highest power', money(w.demandCost / days)]); rows.push(['Cost a year, if every day is like this', money((w.cost / days) * 365)], ['Cost per m³ pumped', `${num(w.cost / Math.max(w.volume, 1e-9), 3)} ${t.currency}`]); }
      if (t?.co2) rows.push(['CO₂ a day', `${num((w.kwh / days) * t.co2)} kg`]);
      out.push(table(['Item', 'Value'], rows, { cls: 'kv' }));
    }
    out.push(table(['Pump', 'Hours a day', 'Efficiency at work', 'Best efficiency', `at (${fq.u})`, 'Motor and drive', 'Highest power (kW)', 'kWh a day', 'kWh/m³', ...(t ? [`Energy cost a day (${t.currency})`] : [])], pumps.map((p) => { const o = w.pumps[p.id]; return [p.id, num(o.hours / days, 1), o.kwh ? pct(o.pumpEfficiency) : '–', pct(pumpEfficiencyAt(p, pumpRatedQ(p))), (pumpRatedQ(p) * fq.f).toFixed(1), pct(p.motorEfficiency ?? t?.motorEfficiency ?? 0.93), num(o.peak, 1), num(o.kwh / days), o.volume ? num(o.kwh / o.volume, 3) : '–', ...(t ? [num((o.cost ?? 0) / days, 2)] : [])]; })));
    if (w.kwh > 0) out.push(`<figure>${svgChart([{ name: 'all pumps', color: COL[0], x: th, y: w.kw }], { xLabel: 'Time (h)', yLabel: 'Power (kW)', height: 200 })}</figure>`);
    if (t) out.push(`<p class="muted small">Price: ${t.times?.length ? [...t.times].sort((a, b) => a[0] - b[0]).map(([s, p]) => `${p} ${t.currency}/kWh from ${clock(s)}`).join(', ') : `${t.price} ${t.currency}/kWh`}${t.demandCharge ? `; ${t.demandCharge} ${t.currency} per kW of the highest power every ${t.billingDays ?? 30} days` : ''}. Pumps without points from the maker follow a parabola through their best efficiency.</p>`);
    else out.push('<p class="muted small">No price of electricity was entered, so no cost is given.</p>');
  }
  if (d.warnings.length) out.push(`<ul>${d.warnings.slice(0, 12).map((x) => `<li>${x.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul>`);
  return out.join('\n');
}
