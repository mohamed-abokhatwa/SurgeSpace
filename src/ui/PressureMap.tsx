// Distance-time map: the whole surge in one picture. Across: the line, from end to end. Up: time. Each pressure wave is
// a slanted band; where two meet, or a cavity collapses, the colour jumps.
import type { ReactNode } from 'react';
import { placeNames } from './util';
import { useEffect, useMemo, useRef, useState } from 'react';
import { at, routeSamples } from '../app/routeSamples';
import { unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import type { TransientResult } from '../engine/transient';
import { HB, HV, type Network } from '../engine/types';
import type { PipePoint } from './ProfileView';
import { Waterfall } from './Waterfall';

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ramp = (stops: [number, RGB][]) => (t: number) => { for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0])); return stops[stops.length - 1][1]; };
const CHANGE = (dark: boolean) => ramp([[0, [23, 55, 148]], [0.25, [59, 130, 246]], [0.5, dark ? [22, 34, 53] : [247, 249, 252]], [0.75, [249, 146, 60]], [1, [176, 42, 16]]]);

export function PressureMap({ net, result, path, lead, framePos, fEnd, height, onPick }: { net: Network; result: TransientResult; path: string[]; lead?: ReactNode; framePos: number; fEnd: number; height: number; onPick?: (p: PipePoint, f: number) => void }) {
  const units = useUnits();
  const [view, setView] = useState<'map' | '3d'>('map');
  const [span, setSpan] = useState<'first' | 'all'>('first');
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(700);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect(); }, [view]);
  const route = useMemo(() => routeSamples(net, result, path), [net, result, path]);
  const T = result.times;
  // the first waves, close enough to follow: about six trips up and down the line after the event
  const f1 = useMemo(() => {
    if (span === 'all' || !route) return fEnd;
    const speed = Math.max(...route.pieces.map((p) => net.pipes.find((x) => x.id === p.pipe)?.wavespeed ?? 1000)), t1 = (net.event.kind === 'none' ? 0 : net.event.start) + (6 * 2 * route.L) / speed;
    let f = 0; while (f < fEnd && T[f] < t1) f++;
    return Math.max(f, 2);
  }, [span, route, fEnd, net, T]);
  const M = { l: 58, r: 96, t: 10, b: 38 }, H = Math.max(120, height - (lead ? 68 : 34)), iw = Math.max(w - M.l - M.r, 50), ih = H - M.t - M.b;
  const lim = useMemo(() => {
    if (!route) return 1;
    const v: number[] = []; const df = Math.max(1, Math.floor(f1 / 160)), di = Math.max(1, Math.floor(route.ch.length / 60));
    for (let f = 0; f <= f1; f += df) for (let i = 0; i < route.ch.length; i += di) v.push(Math.abs(at(route, i, f) - at(route, i, 0)));
    v.sort((x, y) => x - y);
    return Math.max(1, v[Math.floor(v.length * 0.985)] ?? 1);
  }, [route, f1]);
  // column of the picture → the two samples beside it
  const cols = useMemo(() => {
    if (!route) return null;
    const n = Math.round(iw), i0 = new Int32Array(n), fr = new Float32Array(n);
    let k = 0;
    for (let x = 0; x < n; x++) { const c = ((x + 0.5) / n) * route.L; while (k < route.ch.length - 2 && route.ch[k + 1] < c) k++; i0[x] = k; fr[x] = Math.max(0, Math.min(1, (c - route.ch[k]) / Math.max(route.ch[k + 1] - route.ch[k], 1e-6))); }
    return { n, i0, fr };
  }, [route, iw]);
  useEffect(() => {
    const c = cv.current; if (!c || !route || !cols || view !== 'map') return;
    const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const col = CHANGE(dark), rows = Math.round(ih), img = new ImageData(cols.n, rows);
    const lut = Array.from({ length: 256 }, (_, i) => col(i / 255)), tEnd = T[f1];
    let f = f1;
    for (let y = 0; y < rows; y++) {
      const t = (1 - (y + 0.5) / rows) * tEnd;
      while (f > 0 && T[f] > t) f--;
      for (let x = 0; x < cols.n; x++) {
        const i = cols.i0[x], q = cols.fr[x], v = (at(route, i, f) - at(route, i, 0)) * (1 - q) + (at(route, i + 1, f) - at(route, i + 1, 0)) * q;
        let p = lut[Math.max(0, Math.min(255, Math.round((v / lim / 2 + 0.5) * 255)))];
        if (at(route, q < 0.5 ? i : i + 1, f) < HV - HB + 0.15) p = dark ? [196, 132, 252] : [109, 40, 217];
        const k = (y * cols.n + x) * 4; img.data[k] = p[0]; img.data[k + 1] = p[1]; img.data[k + 2] = p[2]; img.data[k + 3] = 255;
      }
    }
    c.width = cols.n; c.height = rows; c.getContext('2d')!.putImageData(img, 0, 0);
  }, [route, cols, ih, f1, lim, T, view]);
  const fL = unitOf('length', units), fP = unitOf('pressureHead', units), tEnd = T[f1];
  const nice = (hi: number, n: number) => { const raw = hi / n, m = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 5, 10].map((q) => q * m).find((q) => q >= raw)!; return Array.from({ length: Math.floor(hi / s + 1e-6) + 1 }, (_, i) => i * s); };
  const bar = (
    <>{lead && <div className="chart-lead">{lead}</div>}<div className="pm-bar">
      <div className="seg mini"><button className={`seg-btn ${view === 'map' ? 'on' : ''}`} onClick={() => setView('map')}>{tr('Map')}</button><button className={`seg-btn ${view === '3d' ? 'on' : ''}`} onClick={() => setView('3d')}>3D</button></div>
      {view === 'map' && <div className="seg mini"><button className={`seg-btn ${span === 'first' ? 'on' : ''}`} onClick={() => setSpan('first')}>{tr('First waves')}</button><button className={`seg-btn ${span === 'all' ? 'on' : ''}`} onClick={() => setSpan('all')}>{tr('Whole surge')}</button></div>}
      <span className="muted small">{view === 'map' ? tr('Change of pressure from steady') : tr('Pressure along the line at successive times')}</span>
    </div></>);
  if (!route) return <div className="empty">{`${tr('No route between')} ${path[0]} ${tr('and')} ${path[path.length - 1]}.`}</div>;
  if (view === '3d') return <div className="pm">{bar}<Waterfall net={net} result={result} path={path} framePos={framePos} height={Math.max(140, height - (lead ? 100 : 66))} /></div>;
  const find = (e: { clientX: number; clientY: number; currentTarget: Element }) => { const r = e.currentTarget.getBoundingClientRect(), x = (e.clientX - r.left - M.l) / iw, y = 1 - (e.clientY - r.top - M.t) / ih; return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null; };
  const read = (p: { x: number; y: number }) => { let f = 0; const t = p.y * tEnd; while (f < f1 && T[f] < t) f++; const c = p.x * route.L; let i = 0; while (i < route.ch.length - 1 && route.ch[i] < c) i++; return { f, i, v: at(route, i, f), t, c }; };
  const h = hover && read(hover), tNow = T[Math.min(T.length - 1, Math.round(framePos))];
  const names = placeNames(route.marks.map((m) => ({ x: M.l + (m.ch / route.L) * iw, label: m.label })), M.l, M.l + iw);
  return (
    <div ref={wrap} className="pm">{bar}
      <div className="pm-pic" style={{ height: H }}>
        <canvas ref={cv} style={{ left: M.l, top: M.t, width: iw, height: ih }} />
        <svg width={w} height={H} onPointerMove={(e) => setHover(find(e))} onPointerLeave={() => setHover(null)}
          onClick={(e) => { const p = find(e); if (!p || !onPick) return; const q = read(p), pc = route.pieces.find((x) => q.c <= x.c0 + x.L) ?? route.pieces[route.pieces.length - 1]; onPick({ pipe: pc.pipe, s: Math.max(0, Math.min(pc.L, pc.reversed ? pc.L - (q.c - pc.c0) : q.c - pc.c0)) }, q.f); }} role="img" aria-label={tr('Pressure over distance and time')}>
          <rect x={M.l} y={M.t} width={iw} height={ih} fill="none" stroke="var(--line-2)" />
          {route.marks.length < 26 && route.marks.map((m, k) => { const x = M.l + (m.ch / route.L) * iw, side = names.get(k); return <g key={k}><line x1={x} x2={x} y1={M.t} y2={M.t + ih} stroke="var(--text)" opacity="0.16" strokeDasharray="2 4" />{side && <text x={x + (side === 'end' ? -3 : 3)} y={M.t + 13} textAnchor={side} className="pm-mk">{m.label}</text>}</g>; })}
          {nice(tEnd, Math.max(2, Math.floor(ih / 44))).map((t) => <text key={t} x={M.l - 8} y={M.t + ih - (t / tEnd) * ih + 4} textAnchor="end">{+t.toFixed(3)}</text>)}
          {nice(route.L * fL.f, Math.max(2, Math.floor(iw / 110))).map((v) => <text key={v} x={M.l + (v / fL.f / route.L) * iw} y={M.t + ih + 16} textAnchor="middle">{v.toLocaleString('en-US')}</text>)}
          <text x={M.l + iw / 2} y={H - 4} textAnchor="middle">{`${tr('Distance along the route')} (${fL.u})`}</text>
          <text transform={`translate(14 ${M.t + ih / 2}) rotate(-90)`} textAnchor="middle">{tr('Time (s)')}</text>
          {tNow <= tEnd && <line x1={M.l} x2={M.l + iw} y1={M.t + ih - (tNow / tEnd) * ih} y2={M.t + ih - (tNow / tEnd) * ih} stroke="var(--text)" strokeWidth="1.6" />}
          <defs><linearGradient id="pm-g" x1="0" x2="0" y1="0" y2="1">{[0, 0.25, 0.5, 0.75, 1].map((t) => { const c = CHANGE(document.documentElement.dataset.theme === 'dark')(1 - t); return <stop key={t} offset={t} stopColor={`rgb(${c.map(Math.round).join(',')})`} />; })}</linearGradient></defs>
          <g transform={`translate(${M.l + iw + 16} ${M.t})`}><rect width="13" height={Math.min(ih, 170)} fill="url(#pm-g)" stroke="var(--line-2)" />{[1, 0, -1].map((s) => <text key={s} x="19" y={((1 - s) / 2) * Math.min(ih, 170) + (s > 0 ? 10 : s < 0 ? 0 : 4)}>{`${s > 0 ? '+' : s < 0 ? '−' : ''}${s ? (lim * fP.f).toFixed(0) : 0} ${fP.u}`}</text>)}
            <rect y={Math.min(ih, 170) + 14} width="13" height="13" fill="#6d28d9" /><text x="19" y={Math.min(ih, 170) + 25}>{tr('boils')}</text></g>
          {h && hover && <g pointerEvents="none"><line x1={M.l + hover.x * iw} x2={M.l + hover.x * iw} y1={M.t} y2={M.t + ih} stroke="var(--text)" opacity="0.5" /><line x1={M.l} x2={M.l + iw} y1={M.t + ih - hover.y * ih} y2={M.t + ih - hover.y * ih} stroke="var(--text)" opacity="0.5" />
            <g transform={`translate(${Math.min(M.l + hover.x * iw + 10, M.l + iw - 176)} ${Math.max(M.t + 4, M.t + ih - hover.y * ih - 34)})`}><rect width="172" height="26" rx="6" className="pm-tip" /><text x="10" y="17" className="pm-tipt">{`${(h.c * fL.f).toFixed(0)} ${fL.u} · ${h.t.toFixed(1)} s · ${(h.v * fP.f).toFixed(1)} ${fP.u}`}</text></g></g>}
        </svg>
      </div>
    </div>
  );
}
