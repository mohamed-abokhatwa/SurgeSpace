// Detailed transient analysis report: a self-contained HTML document (tables and SVG charts, no external files)
// that prints to A4 / PDF. Sections follow the usual surge study layout: title page, summary of findings,
// model and method, input data, steady state, transient results, protection devices, checks, time histories.
import { placeNames } from '../app/placeNames';
import { runNet } from '../engine/active';
import { dipRows } from '../engine/dipping';
import { pipeForces, turbineSpeeds, type Check } from '../engine/results';
import { airCheck } from '../engine/airMove';
import { valveArea } from '../engine/devices';
import type { TransientResult } from '../engine/transient';
import { G, HB, HV, area, type CheckValveSpec, type Network } from '../engine/types';
import { buildProfile, profileExtremes } from '../ui/ProfileView';
import { defaultRoute } from '../ui/util';
import { unitOf, type UnitPrefs } from '../app/units';
import { mdToHtml } from '../ai/markdown';
import { toArabic } from './arabic';
import { dailySection } from './daily';
import { causeText } from '../app/diagnose';
import { assumptions } from '../app/guess';
import { FRICTION } from '../app/friction';
import { typedStart } from '../engine/typed';

export interface ReportOptions {
  version: string;
  licensee?: string;
  /** The route on the screen: its ends, or every point it was picked through. */
  route?: string[];
  /** Extra nodes to plot over time (the selected nodes in the app). */
  nodes?: string[];
  /** Display units (default SI: m, L/s, m head). */
  units?: UnitPrefs;
  /** Report language (default English). */
  lang?: 'en' | 'ar';
  /** Parts to print (all by default). The summary, method and checks are always there. */
  include?: { inputs?: boolean; results?: boolean; histories?: boolean };
  /** What the second calculation and the program's own checks say about this run. */
  trust?: import('../verify/trust').Trust | null;
  /** The runs with uncertain inputs, when they were made, and the design checks of the worst of them. */
  unc?: { spread: { maxHead: [number, number]; minPressure: [number, number] }; runs: { label: string }[]; checks?: Check[] } | null;
  /** A day of operation of this model, for the section on tanks and electricity. */
  day?: import('../engine/eps').EPSResult | null;
  /** Only the title page and the summary, for the on-screen preview of the Free plan. */
  preview?: boolean;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const f = (x: number | undefined, d = 2) => (x === undefined || !Number.isFinite(x) ? '–' : x.toFixed(d));
const DEFAULT_CLASS = 100;

// ── SVG line chart ──────────────────────────────────────────────────────────
interface S { name: string; color: string; x: ArrayLike<number>; y: ArrayLike<number>; dash?: string; width?: number; fill?: boolean }
function niceStep(range: number, n: number) {
  const raw = range / Math.max(n, 1);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}
function thin(x: ArrayLike<number>, y: ArrayLike<number>, max = 700) {
  // keep the min and max of each bucket so peaks survive
  const n = Math.min(x.length, y.length);
  if (n <= max) return { x: Array.from({ length: n }, (_, k) => x[k]), y: Array.from({ length: n }, (_, k) => y[k]) };
  const bx: number[] = [], by: number[] = [];
  const per = Math.ceil(n / (max / 2));
  for (let k = 0; k < n; k += per) {
    let lo = k, hi = k;
    for (let j = k; j < Math.min(n, k + per); j++) { if (y[j] < y[lo]) lo = j; if (y[j] > y[hi]) hi = j; }
    for (const j of lo < hi ? [lo, hi] : [hi, lo]) { bx.push(x[j]); by.push(y[j]); }
  }
  return { x: bx, y: by };
}
export function svgChart(series: S[], o: { xLabel: string; yLabel: string; width?: number; height?: number; markers?: { x: number; label: string }[] }) {
  const W = o.width ?? 720, H = o.height ?? 260, L = 58, R = 14, T = 14, B = 52;
  const data = series.map((s) => ({ ...s, ...thin(s.x, s.y) }));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of data) for (let k = 0; k < s.x.length; k++) {
    if (!Number.isFinite(s.y[k])) continue;
    x0 = Math.min(x0, s.x[k]); x1 = Math.max(x1, s.x[k]); y0 = Math.min(y0, s.y[k]); y1 = Math.max(y1, s.y[k]);
  }
  if (!Number.isFinite(x0)) return '<p class="muted">No data.</p>';
  if (x1 === x0) x1 = x0 + 1;
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.06; y0 -= pad; y1 += pad;
  const sx = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const parts: string[] = [];
  const xs = niceStep(x1 - x0, 8), ys = niceStep(y1 - y0, 6);
  for (let v = Math.ceil(x0 / xs) * xs; v <= x1 + 1e-9; v += xs) parts.push(`<line x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${H - B}" class="g" stroke="#e8edf4"/><text x="${sx(v)}" y="${H - B + 14}" text-anchor="middle">${+v.toFixed(6)}</text>`);
  for (let v = Math.ceil(y0 / ys) * ys; v <= y1 + 1e-9; v += ys) parts.push(`<line x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}" class="g" stroke="#e8edf4"/><text x="${L - 6}" y="${sy(v) + 3.5}" text-anchor="end">${+v.toFixed(6)}</text>`);
  const names = placeNames((o.markers ?? []).map((m) => ({ x: sx(m.x), label: m.label })), L, W - R, 5); // names never lie on each other
  (o.markers ?? []).forEach((m, i) => { const x = sx(m.x), at = names.get(i); parts.push(`<line x1="${x}" x2="${x}" y1="${T}" y2="${H - B}" class="mk" stroke="#c3cddb" stroke-dasharray="2 3"/>${at ? `<text x="${at === 'end' ? x - 2 : x + 2}" y="${T + 9}" class="mkt" font-size="8" fill="#5b6880"${at === 'end' ? ' text-anchor="end"' : ''}>${esc(m.label)}</text>` : ''}`); });
  for (const s of data) {
    let d = '';
    for (let k = 0; k < s.x.length; k++) if (Number.isFinite(s.y[k])) d += `${d ? 'L' : 'M'}${sx(s.x[k]).toFixed(1)},${sy(s.y[k]).toFixed(1)}`;
    parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.4}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
  }
  parts.push(`<rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" class="frame" fill="none" stroke="#b4c0d0"/>`);
  parts.push(`<text x="${(L + W - R) / 2}" y="${H - B + 30}" text-anchor="middle" class="ax" font-size="10" fill="#1c1917">${esc(o.xLabel)}</text>`);
  parts.push(`<text transform="translate(14 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle" class="ax" font-size="10" fill="#1c1917">${esc(o.yLabel)}</text>`);
  // legend
  let lx = L, ly = 0;
  for (const s of data) {
    const w = 30 + s.name.length * 5;
    if (lx > L && lx + w > W - R) { lx = L; ly += 12; }
    parts.push(`<line x1="${lx}" x2="${lx + 18}" y1="${H - 9 + ly}" y2="${H - 9 + ly}" stroke="${s.color}" stroke-width="2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/><text x="${lx + 22}" y="${H - 5 + ly}">${esc(s.name)}</text>`);
    lx += w;
  }
  return `<svg class="chart" font-family="Inter, Calibri, Arial, sans-serif" font-size="9" fill="#3a475c" viewBox="0 0 ${W} ${H + ly}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}

type Cell = string | number | { html: string };
export function table(head: string[], rows: Cell[][], opt: { cls?: string; max?: number } = {}) {
  const max = opt.max ?? 3000;
  const body = rows.slice(0, max).map((r) => `<tr>${r.map((c) => `<td>${typeof c === 'number' ? c : typeof c === 'object' ? c.html : esc(c)}</td>`).join('')}</tr>`).join('');
  const more = rows.length > max ? `<p class="muted">${rows.length - max} more rows not shown (export the envelopes as CSV for all of them).</p>` : '';
  return `<table class="${opt.cls ?? ''}"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>${more}`;
}

const cvText = (s: CheckValveSpec | undefined) => {
  if (!s || s.mode === 'ideal') return 'ideal';
  if (s.mode === 'delay') return `delay ${f(s.delay ?? 0, 2)} s, closes in ${f(s.closeTime ?? 0, 2)} s`;
  if (s.mode === 'velocity') return `closes at ${f(s.reverseVelocity ?? 0, 2)} m/s reverse, in ${f(s.closeTime ?? 0, 2)} s`;
  return `dynamic (${(s.dynamic ?? []).map(([a, b]) => `${a}→${b}`).join(', ')})`;
};

export function buildReport(whole: Network, r: TransientResult, checks: Check[], opt: ReportOptions): string {
  const net = runNet(whole);
  const now = new Date();
  const inc = { inputs: true, results: true, histories: true, ...opt.include };
  const assumed = assumptions(net);
  const info = net.report ?? {};
  const st = net.settings;
  // display units
  const U = opt.units ?? { system: 'SI', flow: 'L/s', pressure: 'm' };
  const uq = (q: Parameters<typeof unitOf>[0]) => unitOf(q, U);
  const [fl, fd, fq, fp, fh, fv] = (['length', 'diameter', 'flow', 'pressureHead', 'head', 'velocity'] as const).map(uq);
  const uL = fl.u, uD = fd.u, uQ = fq.u, uP = fp.u, uH = fh.u, uV = fv.u;
  const Lx = (v: number | undefined, d = 1) => f(v === undefined ? v : v * fl.f, d);
  const Dx = (v: number | undefined, d = 1) => f(v === undefined ? v : v * fd.f, U.system === 'US' ? 2 : d);
  const Qx = (v: number | undefined, d = 1) => f(v === undefined ? v : v * fq.f, d);
  const Px = (v: number | undefined, d = 1) => f(v === undefined ? v : v * fp.f, d);
  const Hx = (v: number | undefined, d = 2) => f(v === undefined ? v : v * fh.f, d);
  const Vx = (v: number | undefined, d = 2) => f(v === undefined ? v : v * fv.f, d);
  const arrH = (a: ArrayLike<number>) => Array.from(a, (v) => v * fh.f);
  const arrP = (a: ArrayLike<number>) => Array.from(a, (v) => v * fp.f);
  const arrL = (a: ArrayLike<number>) => Array.from(a, (v) => v * fl.f);
  const nodeById = new Map(net.nodes.map((n) => [n.id, n]));
  const junctions = net.nodes.filter((n) => n.kind === 'junction');
  const envById = new Map(r.envelopes.map((e) => [e.id, e]));
  const fails = checks.filter((c) => c.level === 'fail'), warns = checks.filter((c) => c.level === 'warn');

  const cause = causeText(net, r, { head: (x) => `${Px(x, 1)} ${uP}`, flow: (x) => `${Qx(x, 0)} ${uQ}`, len: (x) => `${Lx(x, 0)} ${uL}` });
  // worst points
  let worstMax = { p: -Infinity, pipe: '', s: 0, cls: DEFAULT_CLASS, t: 0 }, worstMin = { p: Infinity, pipe: '', s: 0, t: 0 }, cav = { v: 0, pipe: '', s: 0 };
  const pipeRows: (string | number)[][] = [];
  for (const p of net.pipes) {
    const e = envById.get(p.id);
    const q = r.steady.flows[p.id] ?? 0;
    const A = area(p.diameter);
    if (!e) { pipeRows.push([p.id, p.from, p.to, Qx(q, 1), Vx(q / A, 2), '–', '–', '–', '–', '–', '–', p.closed ? 'closed' : '–']); continue; }
    let iMax = 0, iMin = 0, vC = 0;
    for (let i = 0; i < e.s.length; i++) {
      if (e.hMax[i] - e.z[i] > e.hMax[iMax] - e.z[iMax]) iMax = i;
      if (e.hMin[i] - e.z[i] < e.hMin[iMin] - e.z[iMin]) iMin = i;
      vC = Math.max(vC, e.cavMax[i]);
    }
    const pMax = e.hMax[iMax] - e.z[iMax], pMin = e.hMin[iMin] - e.z[iMin];
    const cls = p.pressureClass ?? DEFAULT_CLASS;
    if (pMax > worstMax.p) worstMax = { p: pMax, pipe: p.id, s: e.s[iMax], cls, t: e.tMax[iMax] };
    if (pMin < worstMin.p) worstMin = { p: pMin, pipe: p.id, s: e.s[iMin], t: e.tMin[iMin] };
    if (vC > cav.v) cav = { v: vC, pipe: p.id, s: e.s[e.cavMax.indexOf(vC)] };
    pipeRows.push([p.id, p.from, p.to, Qx(q, 1), Vx(q / A, 2), Px(pMax, 1), `${Lx(e.s[iMax], 0)} @ ${f(e.tMax[iMax], 2)} s`, Px(pMin, 1), `${Lx(e.s[iMin], 0)} @ ${f(e.tMin[iMin], 2)} s`, `${Px(cls, 0)} (${Math.round((pMax / cls) * 100)} %)`, vC > 1e-6 ? f(vC * 1000, 1) : '0', r.rigidPipes.includes(p.id) ? 'rigid' : `${f((r.pipeAdjust[p.id] ?? 0) * 100, 3)} %`]);
  }
  // node results with time of extremes from the pipe ends
  const tAt = (id: string, which: 'tMax' | 'tMin') => {
    for (const p of net.pipes) {
      const e = envById.get(p.id);
      if (!e) continue;
      if (p.from === id) return e[which][0];
      if (p.to === id) return e[which][e.s.length - 1];
    }
    return NaN;
  };
  const nodeRows = junctions.map((n) => {
    const h0 = r.steady.heads[n.id];
    return [n.id, Hx(n.elev, 2), Qx(n.demand ?? 0, 2), Hx(h0, 2), Px(h0 - n.elev, 2), Hx(r.nodeMax[n.id], 2), Px(r.nodeMax[n.id] - n.elev, 2), f(tAt(n.id, 'tMax'), 2), Hx(r.nodeMin[n.id], 2), Px(r.nodeMin[n.id] - n.elev, 2), f(tAt(n.id, 'tMin'), 2)];
  });

  // ── charts ──
  const route = opt.route ?? defaultRoute(net);
  // the ticked profiles, each with its own section and extremes; the route on the screen when none is ticked
  const ticked = (net.profiles ?? []).filter((p) => p.on), sections = (ticked.length ? ticked : [{ name: `${route[0]} → ${route[route.length - 1]}`, path: route.filter(Boolean) as string[] }]).flatMap((p) => { const d = p.path.length > 1 ? buildProfile(net, r, p.path) : null; return d && d.ch.length > 1 ? [{ name: p.name, d }] : []; });
  const section = (prof: (typeof sections)[number]['d'], from: string, to: string) => svgChart([
    { name: 'Pipe', color: '#6b7280', x: arrL(prof.ch), y: arrH(prof.z), width: 2 },
    { name: 'Pipe class', color: '#a855f7', x: arrL(prof.ch), y: arrH(prof.cls), dash: '6 4', width: 1 },
    { name: 'Steady HGL', color: '#15803d', x: arrL(prof.ch), y: arrH(prof.steady) },
    { name: 'Max head', color: '#e11d48', x: arrL(prof.ch), y: arrH(prof.max) },
    { name: 'Min head', color: '#2563eb', x: arrL(prof.ch), y: arrH(prof.min) },
    { name: 'Vapour', color: '#9ca3af', x: arrL(prof.ch), y: arrH(prof.z.map((z) => z - HB + HV)), dash: '2 3', width: 1 },
  ], { xLabel: `Chainage from ${from} to ${to} (${uL})`, yLabel: `Elevation / head (${uH})`, height: sections.length > 2 ? 250 : 320, markers: prof.markers.length < 25 ? prof.markers.map((m) => ({ ...m, x: m.x * fl.f })) : undefined });
  const sectionRows = sections.map(({ name, d }) => { const x = profileExtremes(d, st.minPressure); return [name, Lx(x.length, 0), Px(x.highest, 1), Lx(x.highestAt, 0), Px(x.lowest, 1), Lx(x.lowestAt, 0), x.below > 0 ? Lx(x.below, 0) : '—']; });
  const profSvg = sections.map(({ name, d }) => `<figure>${section(d, d.markers[0]?.label ?? '', d.end)}<figcaption>Pressure envelope along ${esc(name)}: pipe, steady hydraulic grade, maximum and minimum heads, pipe class and vapour pressure.</figcaption></figure>`).join('');
  const t = r.times;
  const keyNodes: string[] = [];
  const add = (id?: string) => { if (id && nodeById.get(id)?.kind === 'junction' && !keyNodes.includes(id) && r.nodeHead[id]) keyNodes.push(id); };
  (opt.nodes ?? []).forEach(add);
  net.pumps.forEach((p) => add(p.to));
  net.nodes.forEach((n) => { if (n.vessel || n.airValve || n.tank || n.sav || n.relief || n.outlet) add(n.id); });
  const wp = net.pipes.find((p) => p.id === worstMax.pipe); if (wp) add(worstMax.s < wp.length / 2 ? wp.from : wp.to);
  const wn = net.pipes.find((p) => p.id === worstMin.pipe); if (wn) add(worstMin.s < wn.length / 2 ? wn.from : wn.to);
  const histCharts = keyNodes.slice(0, 10).map((id) => {
    const n = nodeById.get(id)!;
    return `<figure>${svgChart([{ name: `${id} pressure head`, color: '#e0620c', x: t, y: arrP(Array.from(r.nodeHead[id], (h) => h - n.elev)) }, { name: 'steady', color: '#9ca3af', x: [t[0], t[t.length - 1]], y: arrP([r.steady.heads[id] - n.elev, r.steady.heads[id] - n.elev]), dash: '4 3', width: 1 }], { xLabel: 'Time (s)', yLabel: `Pressure (${uP})`, width: 470, height: 205 })}<figcaption>Pressure head at ${esc(id)} (level ${f(n.elev, 2)} m)</figcaption></figure>`;
  }).join('');
  const devCharts: string[] = [];
  const pumpE = Object.entries(r.pumps);
  if (pumpE.length) devCharts.push(`<figure>${svgChart(pumpE.slice(0, 4).map(([id, p], k) => ({ name: `${id} speed %`, color: ['#e0620c', '#2563eb', '#16a34a', '#a855f7'][k], x: t, y: Array.from(p.speed, (v) => v * 100) })), { xLabel: 'Time (s)', yLabel: 'Speed (%)', width: 470, height: 205 })}<figcaption>Pump speed</figcaption></figure>`,
    `<figure>${svgChart(pumpE.slice(0, 4).map(([id, p], k) => ({ name: `${id} flow ${uQ}`, color: ['#e0620c', '#2563eb', '#16a34a', '#a855f7'][k], x: t, y: Array.from(p.flow, (v) => v * fq.f) })), { xLabel: 'Time (s)', yLabel: `Flow per pump (${uQ})`, width: 470, height: 205 })}<figcaption>Pump flow</figcaption></figure>`);
  for (const [id, v] of Object.entries(r.vessels)) devCharts.push(`<figure>${svgChart([{ name: 'gas volume', color: '#16a34a', x: t, y: v.gas }, { name: 'tank volume', color: '#9ca3af', x: [t[0], t[t.length - 1]], y: [v.volume, v.volume], dash: '4 3', width: 1 }], { xLabel: 'Time (s)', yLabel: 'Volume (m³)', width: 470, height: 205 })}<figcaption>Air vessel ${esc(id)}: gas volume</figcaption></figure>`);
  for (const [id, tk] of Object.entries(r.tanks ?? {})) devCharts.push(`<figure>${svgChart([{ name: 'water level', color: '#0891b2', x: t, y: tk.level }, { name: 'top', color: '#9ca3af', x: [t[0], t[t.length - 1]], y: [tk.top, tk.top], dash: '4 3', width: 1 }, { name: 'bottom', color: '#9ca3af', x: [t[0], t[t.length - 1]], y: [tk.bottom, tk.bottom], dash: '2 3', width: 1 }], { xLabel: 'Time (s)', yLabel: 'Level (m)', width: 470, height: 205 })}<figcaption>${tk.oneWay ? 'One-way' : 'Surge'} tank ${esc(id)}: water level</figcaption></figure>`);
  for (const [id, c] of Object.entries(r.checkValves ?? {})) if (c.mode !== 'ideal') devCharts.push(`<figure>${svgChart([{ name: 'flow L/s', color: '#2563eb', x: t, y: Array.from(c.flow, (q) => q * 1000) }], { xLabel: 'Time (s)', yLabel: 'Flow (L/s)', width: 470, height: 205 })}<figcaption>Check valve ${esc(id)}: flow (negative = reverse)</figcaption></figure>`);
  for (const [id, a] of Object.entries(r.airValves)) if (a.maxAir > 1e-4) devCharts.push(`<figure>${svgChart([{ name: 'air volume L', color: '#d97706', x: t, y: Array.from(a.air, (v) => v * 1000) }], { xLabel: 'Time (s)', yLabel: 'Air (L)', width: 470, height: 205 })}<figcaption>Air valve ${esc(id)}: air in the pipe</figcaption></figure>`);
  const disch = [...Object.entries(r.savs ?? {}).map(([id, v]) => ({ name: `${id} SAV`, q: v.flow })), ...Object.entries(r.reliefs ?? {}).map(([id, v]) => ({ name: `${id} relief`, q: v.flow })), ...Object.entries(r.outlets ?? {}).map(([id, v]) => ({ name: `${id} outlet`, q: v.flow }))];
  if (disch.length) devCharts.push(`<figure>${svgChart(disch.slice(0, 5).map((d, k) => ({ name: `${d.name} L/s`, color: ['#a855f7', '#dc2626', '#0891b2', '#16a34a', '#e0620c'][k], x: t, y: Array.from(d.q, (q) => q * 1000) })), { xLabel: 'Time (s)', yLabel: 'Discharge (L/s)', width: 470, height: 205 })}<figcaption>Discharge valves and outlets</figcaption></figure>`);
  const moving = Object.entries(r.valves).filter(([id, v]) => !id.endsWith('-CV') && v.opening.length && Math.max(...v.opening) - Math.min(...v.opening) > 1e-6);
  if (moving.length) devCharts.push(`<figure>${svgChart(moving.slice(0, 5).map(([id, v], k) => ({ name: `${id} area %`, color: ['#e0620c', '#2563eb', '#16a34a', '#a855f7', '#dc2626'][k], x: t, y: Array.from(v.opening, (q) => q * 100) })), { xLabel: 'Time (s)', yLabel: 'Flow area (% of open)', width: 470, height: 205 })}<figcaption>Valve movement</figcaption></figure>`);

  // ── input tables ──
  const devRows: (string | number)[][] = [], dipTables: string[] = [];
  for (const n of net.nodes) {
    const v = n.vessel;
    if (v?.dipTube) {
      const t = v.dipTube; devRows.push([n.id, 'Dipping-tube tank', `${f(v.volume, 2)} m³${v.diameter ? ` Ø${f(v.diameter, 2)} m` : ''}; tube Ø${f(t.diameter * 1000, 0)} mm × ${f(t.length, 2)} m; air inlet Ø${f((t.airIn ?? t.diameter) * 1000, 0)} mm, outlet Ø${f((t.airOut ?? t.airIn ?? t.diameter) * 1000, 0)} mm; n = ${v.n}; connection Ø${f(v.connDiameter * 1000, 0)} mm; K in ${v.kIn} / out ${v.kOut}`]);
      dipTables.push(`<h4>Dipping-tube tank at ${esc(n.id)}: calculation</h4>${table(['Quantity', 'How', 'Value'], dipRows(v, n.elev, st, r.steady.heads[n.id]).map((x) => [x.what, x.how, x.value === undefined ? '–' : `${f(x.value, x.digits)} ${x.unit === 'm³' ? 'm³' : 'm'}`]))}`);
    } else if (v) devRows.push([n.id, 'Air vessel', `${f(v.volume, 2)} m³ ${v.shape ?? 'vertical'}${v.diameter ? ` Ø${f(v.diameter, 2)} m` : ''}; ${v.gasInput === 'precharge' ? `pre-charge ${f(v.prechargeHead, 1)} m${v.bladder ? ', bladder' : ''}` : `gas ${f(v.gasVolume, 2)} m³`}; n = ${v.n}; connection Ø${f(v.connDiameter * 1000, 0)} mm${v.connLength ? ` × ${f(v.connLength, 1)} m` : ''}; ${v.inlet === 'checkBypass' ? `check valve with Ø${f((v.bypassDiameter ?? 0) * 1000, 0)} mm bypass (K ${v.bypassK ?? 1})` : `K in ${v.kIn} / out ${v.kOut}`}${v.dipTubeHeight ? `; dip tube ${f(v.dipTubeHeight, 2)} m` : ''}`]);
    const a = n.airValve;
    if (a) devRows.push([n.id, 'Air valve', `${a.type ?? 'double'}${a.treatAsJunction ? ' (treated as junction: off)' : ''}; in Ø${f(a.inDiameter * 1000, 1)} mm, out Ø${f(a.outDiameter * 1000, 1)} mm${a.smallDiameter ? `, small Ø${f(a.smallDiameter * 1000, 1)} mm` : ''}${a.switchHead ? `, switch ${a.switchHead} m` : ''}; Cd ${a.cdIn ?? 0.6}/${a.cdOut ?? 0.6}`]);
    const tk = n.tank;
    if (tk) devRows.push([n.id, tk.oneWay ? 'One-way tank' : 'Standpipe', `Ø${f(tk.diameter, 2)} m, bottom ${f(tk.bottomElev, 2)} m, top ${f(tk.topElev, 2)} m; connection Ø${f(tk.connDiameter * 1000, 0)} mm, K in ${tk.kIn} / out ${tk.kOut}${tk.oneWay ? `; level ${f(tk.initialLevel, 2)} m` : ''}`]);
    const sv = n.sav;
    if (sv) devRows.push([n.id, 'Anticipator valve', `Ø${f(sv.diameter * 1000, 0)} mm, Cd ${sv.cd ?? 0.6}; opens below ${f(sv.lowSet, 1)} m${sv.highSet ? ` or above ${f(sv.highSet, 1)} m` : ''}; open ${sv.openTime} s, ${sv.closeOn === 'pressure' ? 'hold until the pressure is back above it' : `hold ${sv.holdTime} s`}, close ${sv.closeTime} s${sv.again === 'recovered' ? '; opens again when the pressure has recovered' : sv.again === 'never' ? '; opens once' : ''}`]);
    const rv = n.relief;
    if (rv) devRows.push([n.id, 'Pressure relief valve', `set ${f(rv.setHead, 1)} m; ${rv.diameter ? `Ø${f(rv.diameter * 1000, 0)} mm, Cd ${rv.cd ?? 0.7}${rv.accumulation ? `, full open at +${rv.accumulation} m` : ''}` : `${f(rv.capacity * 1000, 1)} L/s at +10 m`}; opens in ${rv.openTime ? `${rv.openTime} s` : 'no time (assumed)'}, closes in ${rv.closeTime ? `${rv.closeTime} s` : 'no time (assumed)'}${rv.closeHead ? `, closes at ${f(rv.closeHead, 1)} m` : ''}${rv.backHead ? `, back pressure ${f(rv.backHead, 1)} m` : ''}`]);
    const o = n.outlet;
    if (o) devRows.push([n.id, o.trigger === 'pressure' ? 'Burst disc' : 'Blow-off', `Ø${f(o.diameter * 1000, 0)} mm, Cd ${o.cd ?? 0.6}; ${o.trigger === 'pressure' ? `bursts at ${f(o.burstHead, 1)} m` : o.closes ? (o.time === undefined ? 'open all the time' : `runs before the event, closes from ${f(o.time, 2)} s`) : `opens at ${f(o.time ?? 0, 2)} s`}${o.closes && o.time === undefined ? '' : `, ${o.closes ? 'closing' : 'opening'} time ${f(o.openTime ?? 0, 2)} s`}${o.initialAir ? `; ${f(o.initialAir, 3)} m³ of air in the pipe at the start` : ''}`]);
  }
  for (const p of net.pipes) if (p.checkValve) devRows.push([p.id, 'Check valve in pipe', `at ${p.from}; ${cvText(p.checkValve)}; K ${p.checkValve.kOpen ?? 1}`]);

  const opText = (ev: typeof net.event) => ev.turbineOp ? `Turbine load ${ev.turbineOp} of ${ev.targets.join(', ')} at ${ev.start} s, gate stroke ${ev.duration ?? 0} s.` : ev.kind === 'pumpTrip'
    ? `${ev.pumpMode === 'start' ? 'Pump start' : ev.pumpMode === 'ramp' ? 'Controlled pump stop' : ev.pumpMode === 'speed' ? 'Speed law' : ev.pumpMode === 'torque' ? 'Torque law' : 'Pump trip (power failure)'} of ${ev.targets.join(', ') || '—'} at ${ev.start} s${ev.pumpMode && ev.pumpMode !== 'trip' ? `, ramp ${ev.duration ?? 0} s` : ''}.`
    : ev.kind === 'none' ? 'No event (steady state held).'
      : `Valve ${ev.kind === 'valveClose' ? 'closure' : 'opening'} of ${ev.targets.join(', ')} at ${ev.start} s: ${ev.curve ? `operating curve ${ev.curve.map(([a, b]) => `${a} s → ${b}`).join(', ')}` : `stroke ${ev.duration ?? 0} s to ${ev.finalOpening ?? (ev.kind === 'valveClose' ? 0 : 1)}, law exponent ${ev.exponent ?? 1}`}.`;
  const evs = [net.event, ...(net.extraEvents ?? [])].filter((e) => e.kind !== 'none');
  const evText = evs.length ? evs.map((e, k) => (evs.length > 1 ? `(${k + 1}) ` : '') + opText(e)).join(' ') : opText(net.event);

  const slams = (r.slams ?? []).filter((s) => s.joukowsky >= 0.5);
  const uncFails = (opt.unc?.checks ?? []).filter((c) => c.level === 'fail' && !fails.some((q) => q.title === c.title));
  const summaryRows: Cell[][] = [
    ['Highest pressure', `${Px(worstMax.p, 1)} ${uP} in ${worstMax.pipe} at ${Lx(worstMax.s, 0)} ${uL}, t = ${f(worstMax.t, 2)} s (${Math.round((worstMax.p / worstMax.cls) * 100)} % of class ${Px(worstMax.cls, 0)} ${uP})`],
    ['Lowest pressure', `${Px(worstMin.p, 1)} ${uP} in ${worstMin.pipe} at ${Lx(worstMin.s, 0)} ${uL}, t = ${f(worstMin.t, 2)} s (limit ${Px(st.minPressure, 1)} ${uP})`],
    ['Column separation', cav.v > 1e-4 ? `largest cavity ${f(cav.v * 1000, 0)} L in ${cav.pipe} at ${Lx(cav.s, 0)} ${uL}` : 'none'],
    ['Slams', slams.length ? slams.slice(0, 5).map((s) => `${s.kind === 'airValve' ? 'air valve' : 'check valve'} ${s.id} at ${f(s.t, 2)} s, a·v/g = ${Hx(s.joukowsky, 1)} ${uH}`).join('; ') : 'none'],
    ['Design checks', `${fails.length} to fix, ${warns.length} warnings, ${checks.filter((c) => c.level === 'pass').length} passed`],
    ...(opt.unc ? [['With uncertain inputs', `highest head ${Hx(opt.unc.spread.maxHead[0], 1)} to ${Hx(opt.unc.spread.maxHead[1], 1)} ${uH}, lowest pressure ${Px(opt.unc.spread.minPressure[0], 1)} to ${Px(opt.unc.spread.minPressure[1], 1)} ${uP} over ${opt.unc.runs.length} runs (${opt.unc.runs.slice(1).map((x) => x.label.replace(/ \(.*\)/, '').toLowerCase()).join(', ')})${uncFails.length ? `. Fails only in the worst of them: ${uncFails.map((c) => c.title).join('; ')}` : '. No further check fails in the worst of them'}`]] : []),
  ];

  const css = `
  @page { size: A4; margin: 14mm 12mm 16mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 10.5pt/1.5 Inter, "IBM Plex Sans Arabic", "Segoe UI", system-ui, sans-serif; color: #17202e; background: #fff; padding: 26px 30px; max-width: 980px; margin: 0 auto; }
  h1 { font-size: 26pt; line-height: 1.15; margin: 10px 0 8px; letter-spacing: -0.015em; font-weight: 650; }
  h2 { font-size: 14.5pt; margin: 28px 0 10px; padding-bottom: 6px; border-bottom: 1px solid #ccd5e1; break-after: avoid; letter-spacing: -0.005em; }
  h3 { font-size: 11pt; margin: 16px 0 6px; break-after: avoid; }
  .verdict { display: flex; gap: 12px; align-items: flex-start; border-radius: 8px; padding: 12px 16px; margin: 8px 0 14px; background: #eefaf2; border-inline-start: 4px solid #15803d; } .verdict.bad { background: #fdf1f1; border-color: #b91c1c; } .verdict b { font-size: 12.5pt; } .verdict p { margin: 3px 0 0; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 0 0 14px; break-inside: avoid; } .tile { border: 1px solid #dbe2ec; border-radius: 8px; padding: 9px 12px; } .tile span { display: block; font-size: 8.4pt; color: #5b6880; } .tile b { display: block; font-size: 15pt; font-weight: 650; margin: 1px 0; } .tile.bad b { color: #b91c1c; }
  .muted { color: #5b6880; }
  .title { min-height: 120mm; display: flex; flex-direction: column; justify-content: space-between; break-after: page; }
  .brand { display: flex; align-items: center; gap: 9px; font-weight: 600; font-size: 10.5pt; color: #0f1b2d; padding-bottom: 16px; border-bottom: 3px solid #0f1b2d; margin-bottom: 22mm; } .brand svg { flex: none; }
  .meta td { padding: 4px 14px 4px 0; border: 0; }
  .meta { border-top: 1px solid #ccd5e1; } .meta td { border-bottom: 1px solid #e6ebf2 !important; font-size: 10pt; } .meta td:first-child { color: #5b6880; width: 26%; }
  table { border-collapse: collapse; width: 100%; font-size: 8.6pt; margin: 6px 0 10px; }
  th { background: #eef2f7; text-align: left; font-weight: 600; }
  th, td { border: 0; border-bottom: 1px solid #e3e9f1; padding: 4px 6px; vertical-align: top; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .kv td:first-child { width: 28%; font-weight: 600; background: none; color: #33415a; }
  .lvl { font-weight: 700; text-transform: uppercase; font-size: 7.5pt; }
  .fail { color: #b91c1c; } .warn { color: #b45309; } .pass { color: #15803d; } .info { color: #0e7490; }
  figure { margin: 6px 0 12px; break-inside: avoid; }
  figcaption { font-size: 8.6pt; color: #5b6880; margin-top: 2px; }
  .charts2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 14px; }
  svg.chart { width: 100%; height: auto; font: 9px Inter, system-ui, sans-serif; fill: #3a475c; }
  svg .g { stroke: #e8edf4; stroke-width: 1; } svg .frame { fill: none; stroke: #b4c0d0; }
  svg .ax { font-size: 10px; fill: #1c1917; } svg .mk { stroke: #c3cddb; stroke-dasharray: 2 3; } svg .mkt { font-size: 8px; fill: #5b6880; }
  .page { break-before: page; }
  .foot { margin-top: 24px; font-size: 8pt; color: #5b6880; border-top: 1px solid #dbe2ec; padding-top: 6px; }
  @media print { body { padding: 0; } .title { min-height: 230mm; } .brand { margin-bottom: 60mm; } .noprint { display: none; } }
  `;
  const settingsRows = [
    ['Friction', FRICTION[st.friction].name],
    ...(st.start === 'typed' ? [['Start of the run', `Typed heads and flows. ${typedStart(net).notes.join(' ')}`]] : []),
    ['Unsteady friction', st.unsteadyFriction ? 'On (Brunone–Vítkovský, Vardy shear-decay coefficient)' : 'Off (quasi-steady)'],
    ['Column separation', `Discrete gas cavity model, free gas fraction ${st.gasFraction}`],
    ['Time step', `${f(r.dt, 5)} s, ${r.steps.toLocaleString()} steps, ${r.reaches.toLocaleString()} computing reaches`],
    ['Wave-speed adjustment', `at most ${f(r.maxAdjust * 100, 3)} %${r.grid ? ` (mean ${f(r.grid.adjust.mean * 100, 3)}, RMS ${f(r.grid.adjust.rms * 100, 3)})` : ''} (limit ${f(st.maxAdjust * 100, 2)} %); pipe lengths unchanged${r.rigidPipes.length ? `; ${r.rigidPipes.length} short pipe${r.rigidPipes.length === 1 ? ' as a rigid column' : 's as rigid columns'}` : ''}`],
    ['Simulation length', r.settle?.watch ? `${Math.round(r.settle.watch.at)} s, chosen by the program (${st.duration} to ${st.maxDuration ?? 3600} s allowed): the extremes last changed at ${Math.round(r.settle.watch.calm)} s${r.settle.watch.pending.length || r.settle.watch.beyond.length ? `. Still open: ${esc([...r.settle.watch.pending, ...r.settle.watch.beyond].join('; '))}` : ' and nothing still to come can change them'}` : `${st.duration} s (fixed)`],
    ...(r.accuracy ? [['Accuracy', `${{ auto: 'Best accuracy (automatic)', quick: 'Quick', standard: 'Standard', high: 'High', exact: 'Exact geometry', custom: 'Custom' }[r.accuracy.level]}${r.accuracy.rows.length > 1 ? `: ${r.accuracy.rows.map((q) => `step ${f(q.dt, 4)} s: ${Px(q.high, 1)} / ${Px(q.low, 1)} ${uP}`).join('; ')} (highest / lowest pressure)${r.accuracy.worstOf ? `. The envelopes hold the worst of the ${r.accuracy.worstOf} finest runs` : ''}` : ', one run'}`]] : []),
    ['Verification', opt.trust ? { html: `<b>${{ verified: 'Verified', check: 'To be checked', outside: 'Outside what was tested' }[opt.trust.verdict]}</b>. ${opt.trust.lines.map((l) => `${esc(l.text)}${l.detail ? ` (${esc(l.detail)})` : ''}`).join('. ')}.` } : 'Not made for this run'],
    ...(r.stopped ? [['Stopped pumps', r.stopped.passes && r.stopped.shut ? `Run both ways, the worse at every point: check valves open again ${Px(r.stopped.passes.high, 1)} / ${Px(r.stopped.passes.low, 1)} ${uP}; stay shut ${Px(r.stopped.shut.high, 1)} / ${Px(r.stopped.shut.low, 1)} ${uP} (highest / lowest pressure)` : st.stoppedPump === 'shut' ? 'Let nothing through once their check valves have shut' : r.stopped.passed > 1e-3 ? 'Water may pass when the suction stands above the delivery' : 'No water was drawn through them']] : []),
    ['Demands', st.pressureDependentDemand ? 'Pressure-dependent during the transient' : 'Fixed'],
    ['Minimum pressure limit', `${Px(st.minPressure, 1)} ${uP}`],
    ['Liquid', `${st.fluid?.name ?? 'Water 20 °C'}${st.siteElevation ? `, site ${Lx(st.siteElevation, 0)} ${uL} above sea level` : ''}`],
    ['Units', `${U.system}: length ${uL}, diameter ${uD}, flow ${uQ}, pressure ${uP}, head ${uH}`],
  ];
  const checkRows = [...checks].sort((a, b) => ({ fail: 0, warn: 1, info: 2, pass: 3 })[a.level] - ({ fail: 0, warn: 1, info: 2, pass: 3 })[b.level]);
  const pumpRows = net.pumps.map((p) => [p.group ? `${p.id} (${p.group.units} equal pumps${r.steady.running?.[p.id] ? `, ${r.steady.running[p.id]} running` : ''}${p.vsd ? `; speed holds ${p.vsd.setFlow ? `${f(p.vsd.setFlow * 1000, 1)} L/s` : `${f(p.vsd.setPressure, 1)} m at ${p.vsd.node}`}` : ''})` : p.id, p.from, p.to, p.curve.map(([q, h]) => `${f(q * 1000, 1)} L/s @ ${f(h, 1)} m`).join('; '), `${Math.round(p.efficiency * 100)} %`, p.speed, f(p.inertia, 2), p.checkValve ? cvText(p.checkSpec) : 'none', p.on ? 'running' : 'off', f((r.steady.flows[p.id] ?? 0) * 1000, 1)]);
  const valveRows = net.valves.map((v) => [v.id, v.from, v.to, f(v.diameter * 1000, 0), v.k0, `${v.opening} (${f(valveArea(v, v.opening) * 100, 1)} % area)`, v.law ?? 'area', v.check ? cvText(v.checkSpec) : '–', v.control ? `${v.control.type} ${v.control.type === 'FCV' ? `${f(v.control.set * 1000, 1)} L/s` : `${f(v.control.set, 1)} m`}${v.control.active ? `, active (τ ${v.control.responseTime ?? 3} s)` : ', locked'}` : '–', f((r.steady.flows[v.id] ?? 0) * 1000, 1)]);
  const resDev: (string | number)[][] = [], airRows = airCheck(net, r);
  for (const [id, v] of Object.entries(r.vessels)) resDev.push([id, 'Air vessel', `gas ${f(v.minGas, 2)}–${f(v.maxGas, 2)} m³ (start ${f(v.initialGas, 2)}); lowest water ${f(v.volume - v.maxGas, 2)} m³${v.emptied ? '; EMPTIED' : ''}`]);
  for (const [id, tk] of Object.entries(r.tanks ?? {})) resDev.push([id, tk.oneWay ? 'One-way tank' : 'Standpipe', `level ${f(tk.minLevel, 2)}–${f(tk.maxLevel, 2)} m${tk.spilled > 1e-6 ? `; spilled ${f(tk.spilled, 2)} m³` : ''}${tk.emptied ? '; EMPTIED' : ''}`]);
  for (const [id, v] of Object.entries(r.savs ?? {})) resDev.push([id, 'Anticipator valve', v.opened ? `opened ${v.opened}×, max ${f(v.maxFlow * 1000, 0)} L/s` : 'did not open']);
  for (const [id, v] of Object.entries(r.reliefs ?? {})) resDev.push([id, 'Relief valve', v.maxFlow > 1e-6 ? `max ${f(v.maxFlow * 1000, 0)} L/s, ${f(v.volume, 2)} m³` : 'did not open']);
  for (const [id, a] of Object.entries(r.airValves)) resDev.push([id, 'Air valve', a.maxAir > 1e-6 ? `up to ${f(a.maxAir * 1000, 1)} L of air${a.air[a.air.length - 1] > 1e-4 ? ', some left at the end' : ''}` : 'no air admitted']);
  for (const [id, c] of Object.entries(r.checkValves ?? {})) resDev.push([id, `Check valve (${c.where})`, `${c.mode}; ${c.closures ? `closed ${c.closures}×, ` : ''}max reverse ${f(c.maxReverseVelocity, 3)} m/s${c.closures ? `, ${f(c.reverseVelocityAtClosure, 3)} m/s at closure` : ''}`]);
  for (const tr of turbineSpeeds(net, r)) resDev.push([tr.id, 'Turbine', tr.mode === 'rejection' ? `load rejection: speed rise ${f((tr.maxSpeed - 1) * 100, 1)} % at ${f(tr.tMax, 2)} s; rated output ${f(tr.ratedPower, 0)} kW` : `synchronised; rated output ${f(tr.ratedPower, 0)} kW`]);
  for (const [id, o] of Object.entries(r.outlets ?? {})) resDev.push([id, 'Outlet / burst disc', o.openedAt >= 0 ? `opened ${f(o.openedAt, 2)} s, max ${f(o.maxFlow * 1000, 0)} L/s, ${f(o.volume, 2)} m³` : 'did not open']);

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(net.name)} · transient analysis report</title><style>${css}</style></head><body>
<section class="title">
  <div>
    <div class="brand"><svg width="26" height="26" viewBox="0 0 26 26"><rect width="26" height="26" rx="6" fill="#0f1b2d"/><path d="M4 14h4l2.4-7 4 12 2.4-7H22" fill="none" stroke="#f26a1b" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>SurgeSpace · transient analysis report</div>
    <h1>${esc(net.name)}</h1>
    ${net.description ? `<p class="muted">${esc(net.description)}</p>` : ''}
  </div>
  <table class="meta">
    ${info.projectNo ? `<tr><td>Project no.</td><td>${esc(info.projectNo)}</td></tr>` : ''}
    ${info.client ? `<tr><td>Client</td><td>${esc(info.client)}</td></tr>` : ''}
    <tr><td>Event</td><td>${esc(evText)}</td></tr>
    <tr><td>Prepared by</td><td>${esc(info.preparedBy ?? '')}</td></tr>
    <tr><td>Checked by</td><td>${esc(info.checkedBy ?? '')}</td></tr>
    <tr><td>Revision</td><td>${esc(info.revision ?? '')}</td></tr>
    <tr><td>Date</td><td>${now.toISOString().slice(0, 10)}</td></tr>
    <tr><td>Software</td><td>SurgeSpace ${esc(opt.version)}${opt.licensee ? ` · licensed to ${esc(opt.licensee)}` : ''}</td></tr>
  </table>
  ${info.notes ? `<div><h3>Notes</h3><p>${esc(info.notes).replace(/\n/g, '<br>')}</p></div>` : '<div></div>'}
</section>

${info.narrative?.trim() ? `<section class="narrative"><h2>Report narrative</h2>${info.narrativeByAI ? '<p class="muted small">Drafted with the SurgeSpace AI copilot from the model and results below, then reviewed by the engineer.</p>' : ''}${mdToHtml(info.narrative, 3)}</section>` : ''}

<h2>1. Summary of findings</h2>
<div class="verdict ${fails.length ? 'bad' : ''}"><div><b>${fails.length ? `${fails.length} design check${fails.length > 1 ? 's' : ''} fail${fails.length > 1 ? '' : 's'}` : checks.some((c) => c.level === 'warn') ? 'No design check fails' : 'The system passes every design check'}</b>${cause ? `<p>${esc(cause)}</p>` : ''}</div></div>
<div class="tiles">
  <div class="tile ${worstMax.p > worstMax.cls ? 'bad' : ''}"><span>Highest pressure</span><b>${Px(worstMax.p, 1)} ${uP}</b><span>${Math.round((worstMax.p / worstMax.cls) * 100)} % of class · ${esc(worstMax.pipe)}</span></div>
  <div class="tile ${worstMin.p < st.minPressure ? 'bad' : ''}"><span>Lowest pressure</span><b>${Px(worstMin.p, 1)} ${uP}</b><span>limit ${Px(st.minPressure, 1)} ${uP} · ${esc(worstMin.pipe)}</span></div>
  <div class="tile"><span>Largest vapour cavity</span><b>${cav.v > 1e-5 ? `${f(cav.v * 1000, cav.v > 0.01 ? 0 : 1)} L` : 'none'}</b><span>${cav.v > 1e-5 ? esc(cav.pipe) : 'the water column stays whole'}</span></div>
  <div class="tile"><span>Valve slams</span><b>${slams.filter((s) => s.joukowsky > 5).length}</b><span>of more than ${Hx(5, 0)} ${uH}</span></div>
</div>
${assumed.length ? `<div class="verdict bad"><div><b>Preliminary: ${assumed.length} value${assumed.length > 1 ? 's are' : ' is'} assumed</b><p>Not yet entered or confirmed: ${esc(assumed.slice(0, 40).map((a) => `${a.ref.id} (${a.label.toLowerCase()})`).join(', '))}${assumed.length > 40 ? '…' : ''}. The results stand on them.</p></div></div>` : ''}
${table(['Item', 'Result'], summaryRows, { cls: 'kv' })}
${fails.length ? `<h3>To fix</h3><ul>${fails.map((c) => `<li><b>${esc(c.title)}</b>: ${esc(c.detail)}</li>`).join('')}</ul>` : '<p class="pass"><b>No check failed.</b></p>'}
${warns.length ? `<h3>Warnings</h3><ul>${warns.map((c) => `<li><b>${esc(c.title)}</b>: ${esc(c.detail)}</li>`).join('')}</ul>` : ''}
${sections.length > 1 ? `<h3>Profiles</h3>${table(['Profile', `Length (${uL})`, `Highest pressure (${uP})`, `at (${uL})`, `Lowest pressure (${uP})`, `at (${uL})`, `Below the limit (${uL})`], sectionRows)}` : ''}${profSvg}

${opt.preview ? '<div class="foot">Preview: the title page and the summary. The full report continues with the method, input data, results for every node and pipe, devices, checks and time histories.</div></body></html>' : ''}<!--CUT-->
<h2 class="page">2. Model and method</h2>
<p>${net.nodes.length} nodes (${net.nodes.filter((n) => n.kind === 'reservoir').length} fixed heads), ${net.pipes.length} pipes (${f(net.pipes.reduce((s2, p) => s2 + p.length, 0) / 1000, 2)} km), ${net.pumps.length} pumps, ${net.valves.length} valves, ${devRows.length} protection device${devRows.length === 1 ? '' : 's'}.</p>
<p><b>Event.</b> ${esc(evText)}</p>
${table(['Setting', 'Value'], settingsRows, { cls: 'kv' })}
<p class="muted">Method: method of characteristics on exact pipe geometry; implicit boundary conditions solved together with the pumps, valves and devices at each node; steady state by the global gradient algorithm (as EPANET). Slams are found where a check valve or an air valve closes on moving water; the slam surge is a·v/g for the velocity stopped (the model resolves the same jump at a fine time step), and the peak pressure just after is taken from the model.</p>

<!--IN--><h2>3. Input data</h2>
<h3>3.1 Pipes</h3>
${table(['Pipe', 'From', 'To', `Length (${uL})`, `ID (${uD})`, FRICTION[st.friction].short, `a (${uV})`, 'Minor K', `Class (${uP})`, 'Check valve'], net.pipes.map((p) => [p.id, p.from, p.to, Lx(p.length, 1), Dx(p.diameter, 1), p.roughness, Vx(p.wavespeed, 0), p.minorLoss ?? 0, p.pressureClass ? Px(p.pressureClass, 0) : `${Px(DEFAULT_CLASS, 0)}*`, p.checkValve ? cvText(p.checkValve) : (p.closed ? 'closed' : '–')]))}
<h3>3.2 Nodes</h3>
${table(['Node', 'Type', `Level (${uH})`, `Demand (${uQ})`, `Water level (${uH})`], net.nodes.map((n) => [n.id, n.kind === 'reservoir' ? (n.headSchedule ? 'varying-level source' : 'source') : 'junction', Hx(n.elev, 2), n.kind === 'junction' ? Qx(n.demand ?? 0, 2) : '–', n.kind === 'reservoir' ? Hx(n.head ?? n.elev, 2) : '–']))}
${pumpRows.length ? `<h3>3.3 Pumps</h3>${table(['Pump', 'Suction', 'Discharge', 'Head curve', 'Eff.', 'rpm', 'I (kg·m²)', 'Check valve', 'Status', 'Steady Q (L/s)'], pumpRows)}` : ''}
${valveRows.length ? `<h3>3.4 Valves</h3>${table(['Valve', 'From', 'To', 'D (mm)', 'K open', 'Stroke', 'Characteristic', 'Check valve', 'Control', 'Steady Q (L/s)'], valveRows)}` : ''}
${devRows.length ? `<h3>3.5 Protection devices</h3>${table(['Where', 'Device', 'Data'], devRows)}${dipTables.join('')}` : ''}
${net.pipes.some((p) => !p.pressureClass) ? `<p class="muted">* no class given; ${Px(DEFAULT_CLASS, 0)} ${uP} assumed for the checks.</p>` : ''}${devRows.length && uP !== 'm' ? '<p class="muted">The data of the devices are in SI units.</p>' : ''}
${net.sources?.length ? `<h3>3.6 Basis of the model (sources)</h3><p class="muted">The model was built from documents. Each value with where it came from; values marked assumed are typical values to be confirmed.</p>${table(['Item', 'Value', 'Source'], net.sources.map((x) => [x.what, x.value, /^assumed/.test(x.from) ? { html: `<b>${esc(x.from)}</b>` } : x.from]))}` : ''}
<!--/IN-->
<!--RES--><h2 class="page">4. Results by node</h2>
${table(['Node', `Level (${uH})`, `Demand (${uQ})`, `Steady head (${uH})`, `Steady p (${uP})`, `Max head (${uH})`, `Max p (${uP})`, 't max (s)', `Min head (${uH})`, `Min p (${uP})`, 't min (s)'], nodeRows)}

<h2>5. Results by pipe</h2>
${table(['Pipe', 'From', 'To', `Steady Q (${uQ})`, `V (${uV})`, `Max p (${uP})`, `at (${uL}) @ t`, `Min p (${uP})`, `at (${uL}) @ t`, 'Class (% used)', 'Cavity (L)', 'a adjusted'], pipeRows)}
<h3>Unbalanced axial forces (anchors and thrust blocks)</h3>
<p class="muted">Largest force along a straight section during the run, F = ρ g A (h₁ − h₂); the surge part excludes the steady force.</p>
${table(['Pipe', 'Largest force (kN)', 'at (s)', 'Steady (kN)', 'Surge part (kN)'], pipeForces(net, r).sort((a, b) => Math.abs(b.maxForce) - Math.abs(a.maxForce)).slice(0, 60).map((x) => [x.id, f(x.maxForce, 1), f(x.tMax, 2), f(x.steadyForce, 1), f(x.maxDelta, 1)]))}
<!--/RES-->
${resDev.length || slams.length ? `<h2 class="page">6. Protection devices and slams</h2>
${resDev.length ? table(['Where', 'Device', 'Result'], resDev) : ''}
${airRows.length ? `<h3>Air in the pipes</h3><p class="muted">${net.settings.airFront === 'valve' ? 'The air is taken to stand at its valve.' : 'The water surface is followed down the pipe on each side of the valve.'} The air is not carried along in this run. On a downward slope flowing water holds an air pocket up to (a + 0.56 √sin S) √(gD), a = 0.45 to 0.61 by its size (Escarameia 2005).</p>${table(['Air valve', 'Most air (m³)', 'Left at the end (m³)', `Reach along the pipe (${uL})`, `Design velocity (${uV})`, `Carried off above (${uV})`, 'When the flow is back'], airRows.map((a) => [a.node, f(a.volume, 3), f(a.left, 3), Lx(a.length), Vx(a.velocity, 2), Vx(a.holding, 2), a.fate === 'stays' ? 'stays at the valve' : a.fate === 'rises' ? 'goes on up the pipe: the valve is not at the high point' : `carried off${a.to ? ` to ${a.to}` : ''}, ${Lx(a.goes)} ${uL}`]))}` : ''}
${slams.length ? `<h3>Slams</h3>${table(['Time (s)', 'Where', `Water stopped (${uV})`, `Slam surge a·v/g (${uH})`, `Peak pressure after (${uP})`], slams.slice(0, 60).map((s) => [f(s.t, 3), `${s.kind === 'airValve' ? 'Air valve' : 'Check valve'} ${s.id}`, Vx(s.velocity, 3), Hx(s.joukowsky, 1), Px(s.peakPressure, 1)]))}` : ''}` : ''}

<h2 class="page">7. Design checks</h2>
${table(['Level', 'Check', 'Detail'], checkRows.map((c) => [{ html: `<span class="lvl ${c.level}">${c.level}</span>` }, c.title, c.detail]))}

<!--HIS--><h2 class="page">8. Time histories</h2>
<div class="charts2">${histCharts}</div>
${devCharts.length ? `<h3>Pumps, devices and valves</h3><div class="charts2">${devCharts.join('')}</div>` : ''}
<!--/HIS-->
${opt.day ? `<h2 class="page">9. Daily operation and electricity</h2>\n${dailySection(net, opt.day, U)}` : ''}
${r.warnings.length ? `<h2>${opt.day ? 10 : 9}. Notes from the solver</h2><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
<div class="foot">Generated by SurgeSpace ${esc(opt.version)} on ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC. Results depend on the input data; check them against the design criteria and good engineering judgement. Gravity ${G} m/s².</div>
</body></html>`;
  let out = opt.preview ? html.slice(0, html.indexOf('<!--CUT-->')) : html;
  const cut = (k: string) => { const a = out.indexOf(`<!--${k}-->`), b = out.indexOf(`<!--/${k}-->`); if (a >= 0 && b > a) out = out.slice(0, a) + out.slice(b); };
  if (!inc.inputs) cut('IN'); if (!inc.results) cut('RES'); if (!inc.histories) cut('HIS');
  // the parts of the input data are numbered one after the other: a model without valves has no gap where they would be
  const done = opt.lang === 'ar' ? toArabic(out) : out; let k = 0;
  return done.replace(/<h3>(3|٣)\.[\d٠-٩]+ /g, (_, d: string) => `<h3>${d}.${d === '3' ? ++k : (++k).toLocaleString('ar-EG')} `);
}
