import { tr } from '../app/i18n';
import type { ReactNode } from 'react';
import { thin } from '../app/thin';
import { unitOf, useUnits } from '../app/units';
import { useMemo, useState } from 'react';
import { fmtQ } from '../app/units';
import { atVapour, cavityThreshold } from '../engine/results';
import type { PipeEnvelope, TransientResult } from '../engine/transient';
import { HB, HV, type Network } from '../engine/types';
import { Chart, type Band, type Marker, type Note, type Series } from './Chart';
import { findRoute } from './util';

export interface ProfileData {
  ch: number[];
  z: number[];
  steady: number[];
  max: number[];
  min: number[];
  uMax?: number[];
  uMin?: number[];
  cls: number[];
  /** Largest vapour cavity at each point, m³ (0 when too small to matter). */
  cav: number[];
  markers: Marker[];
  pieces: { pipe: string; c0: number; L: number; reversed: boolean }[];
  /** The last node. */
  end: string;
}

/** The figures of a profile: its length, its highest and lowest pressure and where, and how much of it falls below the limit. */
export function profileExtremes(d: ProfileData, limit: number) {
  let iM = 0, im = 0, below = 0; d.z.forEach((z, i) => { if (d.max[i] - z > d.max[iM] - d.z[iM]) iM = i; if (d.min[i] - z < d.min[im] - d.z[im]) im = i; if (i && d.min[i] - z < limit && d.min[i - 1] - d.z[i - 1] < limit) below += d.ch[i] - d.ch[i - 1]; });
  return { length: d.ch[d.ch.length - 1] ?? 0, highest: d.max[iM] - d.z[iM], highestAt: d.ch[iM], lowest: d.min[im] - d.z[im], lowestAt: d.ch[im], below, over: d.z.some((_, i) => d.max[i] > d.cls[i]) };
}

/** A value with its unit keeps its order inside an Arabic sentence. */
const iso = (s: string) => `\u2066${s}\u2069`;

/** Values of an envelope at the place s (runs with another time step keep other points). */
const atS = (s: ArrayLike<number>, v: ArrayLike<number>, x: number) => { let j = 1; while (j < s.length - 1 && s[j] < x) j++; const w = Math.max(0, Math.min(1, (x - s[j - 1]) / ((s[j] - s[j - 1]) || 1))); return v[j - 1] + w * (v[j] - v[j - 1]); };

export function buildProfile(net: Network, r: TransientResult, nodes: string[], uEnv?: PipeEnvelope[]): ProfileData | null {
  const path = findRoute(net, nodes);
  if (!path) return null;
  const out: ProfileData = { ch: [], z: [], steady: [], max: [], min: [], cls: [], cav: [], markers: [], pieces: [], end: nodes[nodes.length - 1] };
  if (uEnv) { out.uMax = []; out.uMin = []; }
  let c = 0;
  out.markers.push({ x: 0, label: nodes[0] });
  for (const h of path) {
    if (h.kind === 'pipe') {
      const e = r.envelopes.find((x) => x.id === h.id);
      const ue = uEnv?.find((x) => x.id === h.id);
      const pipe = net.pipes.find((p) => p.id === h.id)!;
      if (!e) continue;
      const th = cavityThreshold(pipe, e);
      const idxs = [...new Set([...thin(e.hMax, 250), ...thin(e.hMin, 250)])].sort((p, q) => p - q);
      if (h.reversed) idxs.reverse();
      for (const i of idxs) {
        const s = h.reversed ? pipe.length - e.s[i] : e.s[i];
        out.ch.push(c + s);
        out.z.push(e.z[i]);
        out.steady.push(e.hSteady[i]);
        out.max.push(e.hMax[i]);
        out.min.push(e.hMin[i]);
        out.cav.push(e.cavMax[i] > th ? e.cavMax[i] : 0);
        out.cls.push(e.z[i] + (pipe.pressureClass ?? 100));
        if (uEnv) { out.uMax!.push(ue ? Math.max(e.hMax[i], atS(ue.s, ue.hMax, e.s[i])) : e.hMax[i]); out.uMin!.push(ue ? Math.min(e.hMin[i], atS(ue.s, ue.hMin, e.s[i])) : e.hMin[i]); }
      }
      out.pieces.push({ pipe: h.id, c0: c, L: pipe.length, reversed: h.reversed });
      c += pipe.length;
    } else {
      out.markers.push({ x: c, label: h.id });
    }
    if (path.length < 30 && h.kind === 'pipe') out.markers.push({ x: c, label: h.to });
  }
  return out;
}

export interface PipePoint { pipe: string; s: number }

/** Rolling peak over ±3 points. The saved frames catch a steep front every few metres, which would draw the envelope as
 *  a comb; the front did pass the points in between. */
const nearPeak = (v: ArrayLike<number>, sign: 1 | -1): number[] => {
  const peak = Array.from(v, (_, i) => { let m = v[i]; for (let k = Math.max(0, i - 3); k <= Math.min(v.length - 1, i + 3); k++) if (sign * v[k] > sign * m) m = v[k]; return m; });
  return peak.map((m, i) => { let q = m; for (let k = Math.max(0, i - 3); k <= Math.min(v.length - 1, i + 3); k++) if (sign * peak[k] < sign * q) q = peak[k]; return q; });
};

export function ProfileView({ net, result, path, framePos, uEnv, showNow, height, overlay, probe, onProbe, pin, onPin, lead }: { lead?: ReactNode; net: Network; result: TransientResult; path: string[]; framePos: number; uEnv?: PipeEnvelope[]; showNow: boolean; height?: number; overlay?: { name: string; envelopes: PipeEnvelope[] }[]; probe?: PipePoint | null; onProbe?: (p: PipePoint | null) => void; pin?: PipePoint | null; onPin?: (p: PipePoint) => void }) {
  const [what, setWhat] = useState<'head' | 'pressure'>('head');
  const units = useUnits();
  const prof = useMemo(() => buildProfile(net, result, path, uEnv), [net, result, path.join('\n'), uEnv]);
  // route samples for the live line: chainage and an index into each pipe's frame data
  const live = useMemo(() => {
    if (!prof || !result.times.length) return null; // an envelope-only result has no frames to play
    const ch: number[] = [], src: { arr: Float32Array; ns: number; k: number }[] = [];
    for (const pc of prof.pieces) {
      const ss = result.frameSamples[pc.pipe], hs = result.frameHeads[pc.pipe];
      if (!ss || !hs) continue;
      const ns = ss.length;
      const ks = [...Array(ns).keys()];
      if (pc.reversed) ks.reverse();
      for (const k of ks) { ch.push(pc.c0 + (pc.reversed ? pc.L - ss[k] : ss[k])); src.push({ arr: hs, ns, k }); }
    }
    const nF = result.times.length;
    // running max / min up to each frame, so the envelope can be seen building up
    const runMax = new Float32Array(nF * ch.length), runMin = new Float32Array(nF * ch.length);
    for (let i = 0; i < ch.length; i++) {
      const { arr, ns, k } = src[i];
      let mx = -Infinity, mn = Infinity;
      for (let f = 0; f < nF; f++) {
        const v = arr[f * ns + k];
        if (v > mx) mx = v;
        if (v < mn) mn = v;
        runMax[f * ch.length + i] = mx;
        runMin[f * ch.length + i] = mn;
      }
    }
    const steady = src.map(({ arr, k }) => arr[k]);
    return { ch, src, runMax, runMin, steady };
  }, [prof, result]);
  const now = useMemo(() => {
    if (!live) return null;
    const nF = result.times.length;
    const f0 = Math.max(0, Math.min(nF - 1, Math.floor(framePos))), f1 = Math.min(nF - 1, f0 + 1), w = framePos - f0;
    const h = live.src.map(({ arr, ns, k }) => arr[f0 * ns + k] + (arr[f1 * ns + k] - arr[f0 * ns + k]) * w);
    const n = live.ch.length;
    return {
      h,
      up: h.map((v, i) => Math.max(v, live.steady[i])),
      dn: h.map((v, i) => Math.min(v, live.steady[i])),
      mx: nearPeak(live.runMax.subarray(f0 * n, f0 * n + n), 1),
      mn: nearPeak(live.runMin.subarray(f0 * n, f0 * n + n), -1),
    };
  }, [live, result, framePos]);
  if (!prof) return <div className="empty">No route between {path[0]} and {path[path.length - 1]}.</div>;
  if (!prof.ch.length) return <div className="empty" />; // the model has just been replaced and its own result is on its way
  const vap = prof.z.map((z) => z - HB + HV);
  const minLim = net.settings.minPressure;
  const under = prof.z.map((z, i) => (prof.min[i] - z < minLim ? z : NaN)), over = prof.z.map((z, i) => (prof.max[i] > prof.cls[i] ? z : NaN));
  const atEnd = framePos >= result.times.length - 1.5;
  const building = showNow && !atEnd;
  const T = result.times, f0 = Math.min(Math.floor(framePos), T.length - 1), f1 = Math.min(f0 + 1, T.length - 1);
  const tAt = T[f0] + (T[f1] - T[f0]) * (framePos - f0);
  // most important first: the legend follows this order
  const series: Series[] = [];
  if (now && live && showNow) series.push({ name: `Now ${tAt.toFixed(2)} s`, color: 'var(--accent)', x: live.ch, y: now.h, width: 2.8 });
  // While the surge plays, the final envelopes are not shown: the peak and the lowest head build up with time, as the
  // waves travel. They hold the axes still, and appear as the highest and lowest heads once the run has played out.
  if (building) {
    series.push({ name: 'Maximum head', color: '#e11d48', x: prof.ch, y: prof.max, scaleOnly: true }, { name: 'Minimum head', color: '#2563eb', x: prof.ch, y: prof.min, scaleOnly: true });
    if (now && live) series.push({ name: 'Peak so far', color: '#e11d48', x: live.ch, y: now.mx, width: 2, dash: '6 3' }, { name: 'Lowest so far', color: '#2563eb', x: live.ch, y: now.mn, width: 2, dash: '6 3' });
  } else {
    series.push({ name: 'Highest', color: '#e11d48', x: prof.ch, y: prof.max, width: 2.4 }, { name: 'Lowest', color: '#2563eb', x: prof.ch, y: prof.min, width: 2.4 });
    if (under.some(Number.isFinite)) series.push({ name: 'Below limit', color: '#dc2626', x: prof.ch, y: under, width: 6 });
    if (over.some(Number.isFinite)) series.push({ name: 'Over class', color: '#9333ea', x: prof.ch, y: over, width: 6 });
  }
  series.push(
    { name: 'Steady', color: 'var(--good)', x: prof.ch, y: prof.steady, width: 2 },
    { name: 'Pipe', color: 'var(--muted)', x: prof.ch, y: prof.z, width: 2.6, fillBelow: 'color-mix(in srgb, var(--muted) 14%, transparent)' },
    { name: 'Vapour', tag: 'vapour pressure', color: '#dc2626', x: prof.ch, y: vap, dash: '3 4', width: 1.3 },
  );
  if (Math.max(...prof.max) >= 0.8 * Math.min(...prof.cls)) series.push({ name: 'Class', color: '#a855f7', x: prof.ch, y: prof.cls, dash: '6 4', width: 1.4 });
  // other cases: their envelopes at the same chainages (interpolated along each pipe of the route)
  (overlay ?? []).forEach((o, k) => {
    const col = ['#f59e0b', '#10b981', '#8b5cf6', '#0ea5e9'][k % 4];
    const mx: number[] = [], mn: number[] = [];
    let ok = false;
    for (const pc of prof.pieces) {
      const e = o.envelopes.find((x) => x.id === pc.pipe);
      prof.ch.forEach((c, i) => {
        if (c < pc.c0 - 1e-9 || c > pc.c0 + pc.L + 1e-9 || mx[i] !== undefined) return;
        if (!e) { mx[i] = NaN; mn[i] = NaN; return; }
        const s0 = pc.reversed ? pc.L - (c - pc.c0) : c - pc.c0;
        let j = 1;
        while (j < e.s.length - 1 && e.s[j] < s0) j++;
        const w = (s0 - e.s[j - 1]) / ((e.s[j] - e.s[j - 1]) || 1);
        mx[i] = e.hMax[j - 1] + w * (e.hMax[j] - e.hMax[j - 1]);
        mn[i] = e.hMin[j - 1] + w * (e.hMin[j] - e.hMin[j - 1]);
        ok = true;
      });
    }
    if (!ok) return;
    series.push({ name: `${o.name} · max`, color: col, x: prof.ch, y: mx, width: 1.4, dash: '6 3' });
    series.push({ name: `${o.name} · min`, color: col, x: prof.ch, y: mn, width: 1.4, dash: '2 3' });
  });
  const bands: Band[] = [];
  if (!building) bands.push({ name: 'Range', color: 'color-mix(in srgb, var(--select) 13%, transparent)', x: prof.ch, lo: prof.min, hi: prof.max });
  if (prof.uMax && prof.uMin) {
    bands.push({ name: 'Worst case, up', color: 'rgba(225,29,72,0.22)', x: prof.ch, lo: prof.max, hi: prof.uMax });
    bands.push({ name: 'Worst case, down', color: 'rgba(37,99,235,0.3)', x: prof.ch, lo: prof.uMin, hi: prof.min });
  }
  if (now && live && building) {
    bands.push({ name: 'Above steady', color: 'rgba(220,38,38,0.26)', x: live.ch, lo: live.steady, hi: now.up });
    bands.push({ name: 'Below steady', color: 'rgba(37,99,235,0.24)', x: live.ch, lo: now.dn, hi: live.steady });
  }
  // display units: chainage in length units, levels in head units; as pressure, the pipe level is taken off
  const P = what === 'pressure';
  const uy = unitOf(P ? 'pressureHead' : 'head', units), ux = unitOf('length', units);
  const fL = ux.f, fH = uy.f, uL = ux.u, uH = uy.u;
  const zAt = (c: number) => { let i = 1; const n = prof.ch.length; while (i < n - 1 && prof.ch[i] < c) i++; const d = prof.ch[i] - prof.ch[i - 1]; return d ? prof.z[i - 1] + ((prof.z[i] - prof.z[i - 1]) * (c - prof.ch[i - 1])) / d : prof.z[i]; };
  const zLive = P && live ? live.ch.map(zAt) : null;
  const sx = (a2: ArrayLike<number>) => (fL === 1 ? a2 : Array.from(a2, (v) => v * fL));
  const sy = (a2: ArrayLike<number>, x: ArrayLike<number>) => { const z = !P ? null : x === prof.ch ? prof.z : zLive; return fH === 1 && !z ? a2 : Array.from(a2, (v, i) => (v - (z ? z[i] : 0)) * fH); };
  const S = series.map((q) => ({ ...q, ...(P && q.name === 'Pipe' ? { name: 'Zero', fillBelow: undefined, width: 1.4 } : {}), x: sx(q.x), y: sy(q.y, q.x) }));
  if (P) S.push({ name: 'Limit', tag: 'lowest allowed', color: '#dc2626', x: sx(prof.ch), y: prof.ch.map(() => minLim * fH), width: 1.6, dash: '8 4' });
  const B = bands.filter((q) => q.name).map((q) => ({ ...q, x: sx(q.x), lo: sy(q.lo, q.x), hi: sy(q.hi, q.x) }));
  const M = prof.markers.map((m) => ({ ...m, x: m.x * fL }));
  // the highest and lowest pressure on this route, written on the curves
  const notes: Note[] = [];
  if (!building) {
    let iM = 0, im = 0;
    prof.z.forEach((z, i) => { if (prof.max[i] - z > prof.max[iM] - prof.z[iM]) iM = i; if (prof.min[i] - z < prof.min[im] - prof.z[im]) im = i; });
    const pM = prof.max[iM] - prof.z[iM], pm = prof.min[im] - prof.z[im];
    notes.push({ x: prof.ch[iM] * fL, y: (prof.max[iM] - (P ? prof.z[iM] : 0)) * fH, text: `${tr('Highest')} ${iso(fmtQ(pM, 'pressureHead', 1, units))}`, color: '#e11d48' });
    notes.push({ x: prof.ch[im] * fL, y: (prof.min[im] - (P ? prof.z[im] : 0)) * fH, text: `${tr('Lowest')} ${iso(fmtQ(pm, 'pressureHead', 1, units))}${atVapour(pm) ? ` · ${tr('water boils')}` : ''}`, color: '#2563eb', below: true });
    const ic = prof.cav.reduce((m, v, i) => (v > prof.cav[m] ? i : m), 0);
    if (prof.cav[ic] > 0) notes.push({ x: prof.ch[ic] * fL, y: (P ? 0 : prof.z[ic]) * fH, text: `Vapour cavity ${(prof.cav[ic] * 1000).toFixed(prof.cav[ic] < 0.01 ? 1 : 0)} L`, color: '#dc2626' });
  }
  // linked with the map: the probe (pointer on a pipe there) shows as a line here, and the other way round
  const chOf = (q?: PipePoint | null) => { const pc = q ? prof.pieces.find((r) => r.pipe === q.pipe) : undefined; return pc && q ? (pc.c0 + (pc.reversed ? pc.L - q.s : q.s)) * fL : undefined; };
  const placeAt = (x: number): PipePoint | null => {
    const c = x / fL, q = prof.pieces.find((r) => c >= r.c0 - 1e-6 && c <= r.c0 + r.L + 1e-6);
    return q ? { pipe: q.pipe, s: q.reversed ? q.L - (c - q.c0) : c - q.c0 } : null;
  };
  return <Chart series={S} bands={B} markers={M} notes={notes} legendTop lead={lead} xLabel={`Distance along the route (${uL})`} yLabel={P ? `Pressure (${uH})` : `Elevation / head (${uH})`} yUnit={uH} xUnit={uL} height={height ?? 250} vLine={chOf(probe)} pinX={chOf(pin)}
    onHoverX={onProbe ? (x) => onProbe(x === null ? null : placeAt(x)) : undefined} onPickX={onPin ? (x) => { const q = placeAt(x); if (q) onPin(q); } : undefined}
    tools={<div className="seg mini" role="group" aria-label="Show">{(['head', 'pressure'] as const).map((k) => <button key={k} className={`seg-btn ${what === k ? 'on' : ''}`} onClick={() => setWhat(k)}>{k === 'head' ? 'Head' : 'Pressure'}</button>)}</div>} />;
}

/** Pressure against time at one point of a pipe, with the limits, the extremes and the present moment. */
export function PointHistory({ net, result, at, tNow, tEnd, height }: { net: Network; result: TransientResult; at: PipePoint; tNow: number; tEnd: number; height: number }) {
  const units = useUnits();
  const d = useMemo(() => {
    const e = result.envelopes.find((x) => x.id === at.pipe), ss = result.frameSamples[at.pipe], hs = result.frameHeads[at.pipe];
    if (!e || !ss || !hs) return null;
    let i = 0;
    e.s.forEach((v, j) => { if (Math.abs(v - at.s) < Math.abs(e.s[i] - at.s)) i = j; });
    // heads are saved at a few places along the pipe: read between the two that bracket the point
    const z = e.z[i], ns = ss.length, x = e.s[i];
    let k = 0; while (k < ns - 2 && ss[k + 1] < x) k++;
    const w = ns > 1 && ss[k + 1] > ss[k] ? Math.max(0, Math.min(1, (x - ss[k]) / (ss[k + 1] - ss[k]))) : 0;
    const p = Array.from(result.times, (_, f) => { const a = hs[f * ns + k]; return a + w * ((hs[f * ns + Math.min(k + 1, ns - 1)] ?? a) - a) - z; });
    // the highest and lowest values are kept for every time step, so a peak between two saved frames is added to the line
    const line = p.map((v, f) => [result.times[f], v]);
    for (const [t, v] of [[e.tMax?.[i], e.hMax[i] - z], [e.tMin?.[i], e.hMin[i] - z]] as [number | undefined, number][]) if (t !== undefined && t > 0) line.push([t, v]);
    line.sort((a, b) => a[0] - b[0]);
    return { p, line, z, max: e.hMax[i] - z, min: e.hMin[i] - z, tMax: e.tMax?.[i], tMin: e.tMin?.[i] };
  }, [result, at.pipe, at.s]);
  if (!d) return <div className="empty">No history at this point.</div>;
  const { f, u } = unitOf('pressureHead', units), T = result.times, x2 = [T[0], T[T.length - 1]];
  const y = f === 1 ? d.p : d.p.map((v) => v * f);
  let i = 0; while (i < T.length - 1 && T[i + 1] <= tNow) i++;
  const flat = (v: number) => [v * f, v * f];
  const series: Series[] = [
    { name: 'Vapour pressure', tag: d.min > 5 ? undefined : 'vapour pressure', color: '#dc2626', x: x2, y: flat(HV - HB), dash: '3 4', width: 1.3, noScale: d.min > 5 },
    { name: 'Lowest allowed', tag: d.min > 5 ? undefined : 'lowest allowed', color: '#dc2626', x: x2, y: flat(net.settings.minPressure), dash: '8 4', width: 1.4, noScale: d.min > 5 },
    { name: 'Before the event', tag: 'before the event', color: 'var(--good)', x: x2, y: flat(d.p[0]), width: 1.4 },
    { name: 'Pressure', color: 'var(--accent)', x: d.line.map((q) => q[0]), y: d.line.map((q) => q[1] * f), width: 2 },
  ];
  const notes: Note[] = [];
  if (d.tMax !== undefined && d.max - d.p[0] > 0.2) notes.push({ x: d.tMax, y: d.max * f, text: `${fmtQ(d.max, 'pressureHead', 1, units)} at ${d.tMax.toFixed(1)} s`, color: '#e11d48' });
  if (d.tMin !== undefined && d.p[0] - d.min > 0.2) notes.push({ x: d.tMin, y: d.min * f, text: `${fmtQ(d.min, 'pressureHead', 1, units)} at ${d.tMin.toFixed(1)} s`, color: '#2563eb', below: true });
  series.push({ name: '', hideInLegend: true, scaleOnly: true, color: '', x: x2, y: [d.min * f, d.max * f] });
  return <Chart series={series} notes={notes} noLegend xRange={[0, tEnd]} xLabel="Time (s)" yLabel={`Pressure (${u})`} yUnit={u} xUnit="s" height={height} vLine={tNow} dot={{ x: T[i], y: y[i], color: 'var(--accent)' }} />;
}
