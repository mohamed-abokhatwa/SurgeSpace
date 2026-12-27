import { thin } from '../app/thin';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { fmt, placeNames } from './util';

export interface Series {
  name: string;
  color: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  dash?: string;
  width?: number;
  /** Fill down to the bottom of the chart (ground). */
  fillBelow?: string;
  hideInLegend?: boolean;
  /** Draw but do not let it set the axis range (e.g. a pipe-class line far above the data). */
  noScale?: boolean;
  /** Not drawn and not in the legend; only holds the axis range (so the axes stay still while a curve builds up). */
  scaleOnly?: boolean;
  /** Name written on the line itself, at its right end. */
  tag?: string;
}
export interface Band {
  name: string;
  color: string;
  x: ArrayLike<number>;
  lo: ArrayLike<number>;
  hi: ArrayLike<number>;
}
export interface Marker {
  x: number;
  label: string;
}
/** A value called out on the curve itself (the highest and lowest pressure, a cavity). */
export interface Note { x: number; y: number; text: string; color: string; below?: boolean }

/** Gives its children the height left over in the parent, so a chart fills the panel it is in. */
export function Fill({ min = 160, children }: { min?: number; children: (h: number, w: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState({ h: 0, w: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setS({ h: el.clientHeight, w: el.clientWidth });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className="fill"><div className="fill-in">{s.h > 0 && children(Math.max(min, s.h), s.w)}</div></div>;
}

/** Colour of a curve as text: nearer to the ink, so it reads on the light and on the dark panel. */
const ink = (c: string) => `color-mix(in srgb, ${c} 68%, var(--text))`;

/** The name of a scale in the height there is: whole, its last part, or its unit alone. */
const fitLabel = (t: string, room: number) => { const last = t.replace(/^.*\/ (?=[^(]*\()/, '').replace(/^./, (c) => c.toUpperCase()), unit = /\([^()]*\)$/.exec(t)?.[0] ?? t; return [t, last].find((x) => x.length * 6.1 <= room) ?? unit; };

function ticks(lo: number, hi: number, n = 6) {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const steps = [0.5, 1, 2, 2.5, 5, 10].map((m) => m * mag), at = (step: number) => { const out: number[] = []; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10)); return out; };
  let k = steps.findIndex((s) => s >= step0); if (k < 0) k = steps.length - 1; while (k > 0 && at(steps[k]).length < 2) k--; // one number is no scale
  return { out: at(steps[k]), step: steps[k] };
}

export function Chart({
  series, bands = [], markers = [], notes = [], xLabel, yLabel, vLine, height = 260, yUnit = 'm', xUnit = 'm', onHoverX, onPickX, pinX, legendTop, dot, tools, xRange, noLegend, bare, cursorX, zoomX, onZoom, lead,
}: {
  notes?: Note[];
  /** Click on the plot: the x value there. */
  onPickX?: (x: number) => void;
  /** A place marked by the user. */
  pinX?: number;
  /** Legend above the plot (each entry shows or hides its curve); the height then includes it. */
  legendTop?: boolean;
  /** What belongs to this chart (its route, say): on a line of its own over the legend, with the tools. */
  lead?: ReactNode;
  noLegend?: boolean;
  /** Stacked charts share the time axis: only the last one writes it. */
  bare?: boolean;
  /** Cursor and zoom shared with the other charts of a stack. */
  cursorX?: number | null;
  zoomX?: [number, number] | null;
  onZoom?: (z: [number, number] | null) => void;
  /** The present value on the curve. */
  dot?: { x: number; y: number; color: string };
  tools?: ReactNode;
  xRange?: [number, number];
  series: Series[];
  bands?: Band[];
  markers?: Marker[];
  xLabel: string;
  yLabel: string;
  vLine?: number;
  height?: number;
  yUnit?: string;
  xUnit?: string;
  onHoverX?: (x: number | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hx, setHx] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const clip = useId(), grab = useRef(false); // the marker is being pulled along
  const [off, setOff] = useState<string[]>([]);
  const [ownZoom, setOwnZoom] = useState<[number, number] | null>(null);
  const zoom = onZoom ? zoomX ?? null : ownZoom, setZoom = onZoom ?? setOwnZoom;
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const keyOf = (n: string) => n.replace(/[\d.,]+ s$/, 's');
  const all = series, allBands = bands;
  series = off.length ? series.filter((q) => !off.includes(keyOf(q.name))) : series;
  bands = off.length ? bands.filter((q) => !off.includes(keyOf(q.name))) : bands;
  const wide = (v: number) => fmt(v, 0).length; // the scale needs the room its longest number takes
  const rough = [series, bands].length ? series.reduce((w0, s) => { if (s.noScale) return w0; let a = 0; for (let i = 0; i < s.y.length; i++) if (Number.isFinite(s.y[i])) a = Math.max(a, Math.abs(s.y[i])); return Math.max(w0, a); }, 0) : 0;
  const m = { l: Math.max(60, 26 + 7.2 * (wide(-rough) + 1)), r: 16, t: notes.length || (onPickX && pinX !== undefined) ? 26 : bare ? 8 : 14, b: bare ? 10 : 40 };
  const { x0, x1, y0, y1 } = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const win = zoom ?? xRange;
    const scan = (xs: ArrayLike<number>, ys: ArrayLike<number>) => {
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i], y = ys[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (win && (x < win[0] || x > win[1])) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    };
    series.filter((s) => !s.noScale).forEach((s) => scan(s.x, s.y));
    bands.forEach((b) => { scan(b.x, b.lo); scan(b.x, b.hi); });
    if (!Number.isFinite(x0)) return { x0: 0, x1: 1, y0: 0, y1: 1 };
    const pad = (y1 - y0) * 0.06 || 1;
    if (win) { x0 = win[0]; x1 = win[1]; }
    return { x0, x1: x1 === x0 ? x0 + 1 : x1, y0: y0 - (markers.length ? (y1 - y0) * 0.13 || 1 : pad), y1: y1 + pad }; // names of the points stand in a strip of their own under the lines
  }, [series, bands, zoom, xRange?.[0], xRange?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const iw = Math.max(w - m.l - m.r, 50);
  const slim = !!legendTop && height < 200; // in a low panel the curves need the room more than their list does
  const headH = legendTop ? (lead ? (slim ? 34 : 58) : slim ? 4 : 30) : 0;
  const svgH = height - headH;
  const ih = Math.max(svgH - m.t - m.b, 30);
  const X = (x: number) => m.l + ((x - x0) / (x1 - x0)) * iw;
  const Y = (y: number) => m.t + (1 - (y - y0) / (y1 - y0)) * ih;
  const path = (xs: ArrayLike<number>, ys: ArrayLike<number>) => {
    let d = '';
    let pen = false;
    for (const i of thin(ys, Math.ceil(iw))) {
      const y = ys[i];
      if (!Number.isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(xs[i]).toFixed(1)},${Y(y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const xt = ticks(x0, x1, Math.max(3, Math.floor(iw / 90)));
  const yt = ticks(y0, y1, Math.max(3, Math.min(9, Math.floor(ih / 42))));
  const atPx = (e: { clientX: number; currentTarget: Element }) => { const b = e.currentTarget.getBoundingClientRect(); return e.clientX - b.left; };
  const toX = (px: number) => x0 + ((Math.max(m.l, Math.min(m.l + iw, px)) - m.l) / iw) * (x1 - x0);
  const readout = useMemo(() => {
    if (hx === null) return null;
    return series.filter((s) => !s.hideInLegend && !s.scaleOnly).map((s) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < s.x.length; i++) { const d = Math.abs(s.x[i] - hx); if (d < bd) { bd = d; best = i; } }
      return { name: s.name, color: s.color, v: s.y[best] };
    });
  }, [hx, series]);
  const names = new Set<string>();
  const entry = (name: string, sw: ReactNode) => {
    const k = keyOf(name);
    if (!name || names.has(k)) return null;
    names.add(k);
    const hidden = off.includes(k);
    return <button key={k} type="button" className={`lgd ${hidden ? 'off' : ''}`} aria-pressed={!hidden} title={hidden ? 'Show' : 'Hide'} onClick={() => setOff((o) => (hidden ? o.filter((z) => z !== k) : [...o, k]))}>{sw}<span>{name}</span></button>;
  };
  const legend = (
    <div className={`chart-legend ${legendTop ? 'top' : ''}`}>
      <div className="lgds">
        {all.filter((q) => !q.hideInLegend && !q.scaleOnly).map((q) => entry(q.name, <svg width="18" height="8" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke={q.color} strokeWidth="2.4" strokeDasharray={q.dash} /></svg>))}
        {allBands.map((b) => entry(b.name, <i style={{ background: b.color }} />))}
      </div>
      {!lead && tools}
    </div>
  );
  // the call-outs, and the names written on the lines where nothing else stands: above or below the line, at either end
  type Box = [number, number, number, number]; const hit = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const taken: Box[] = [], calls = notes.filter((q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1).map((q) => {
    const tw = q.text.length * 6.5 + 14, cx = X(q.x), cy = Y(q.y), inX = (v: number) => Math.max(m.l + 2, Math.min(m.l + iw - tw - 2, v)), inY = (v: number) => Math.max(2, Math.min(m.t + ih - 22, v));
    const own = q.below ? cy + 12 : cy - 32, other = q.below ? cy - 32 : cy + 12, places: [number, number][] = []; // its own side first, then beside, then the other side
    for (const y of [own, other]) for (const x of [cx - tw / 2, cx - tw - 8, cx + 8, cx - 1.7 * tw, cx + 0.7 * tw]) places.push([inX(x), inY(y)]);
    const box = ([x, y]: [number, number]): Box => [x - 2, y - 1, x + tw + 2, y + 21], at = places.find((p) => !taken.some((t) => hit(t, box(p)))) ?? places[0];
    taken.push(box(at));
    return { q, tw, cx, cy, lx: at[0], ly: at[1] };
  });
  const tags: { q: Series; x: number; y: number; end: boolean }[] = [];
  for (const q of series) {
    if (!q.tag || q.scaleOnly) continue;
    const tw = q.tag.length * 5.5 + 4;
    const span = (o: Series, a: number, b: number) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < o.x.length; i++) { const px = X(o.x[i]); if (Number.isFinite(o.y[i]) && ((px >= a && px <= b) || (i > 0 && X(o.x[i - 1]) < a && px > b))) { const v = Y(o.y[i]); if (v < lo) lo = v; if (v > hi) hi = v; } } return [lo, hi]; };
    let best: { x: number; y: number; end: boolean; box: Box; bad: number } | null = null;
    for (const [k, [end, up]] of ([[true, true], [true, false], [false, true], [false, false]] as const).entries()) {
      const a = end ? m.l + iw - 5 - tw : m.l + 5, [lo, hi] = span(q, a, a + tw); if (!Number.isFinite(lo)) continue;
      const y = up ? lo - 5 : hi + 13, box: Box = [a, y - 10, a + tw, y + 3];
      let bad = k * 0.1 + (box[1] < m.t || box[3] > m.t + ih - (markers.length ? 17 : 0) ? 8 : 0) + 6 * taken.filter((t) => hit(t, box)).length;
      for (const o of series) if (o !== q && !o.scaleOnly) { const [l, h] = span(o, a, a + tw); if (l < box[3] && h > box[1]) bad += 1; }
      if (!best || bad < best.bad) best = { x: end ? a + tw : a, y, end, box, bad };
    }
    if (best && best.bad < 6) { taken.push(best.box); tags.push({ q, x: best.x, y: best.y, end: best.end }); }
  }
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%' }}>
      {legendTop && lead && <div className="chart-lead">{lead}<span />{tools}</div>}
      {legendTop && !slim && legend}
      {zoom && <button type="button" className="btn small zoom-out" style={{ top: headH + 6 }} onClick={() => setZoom(null)}>Whole range</button>}
      <svg width={w} height={svgH} className="chart-svg" role="img" aria-label={`${yLabel} against ${xLabel}`}
        style={{ cursor: onPickX ? 'crosshair' : undefined, touchAction: 'pan-y' }}
        onPointerDown={(e) => { if (e.button !== 0) return; const px = atPx(e); if (px >= m.l && px <= m.l + iw) { grab.current = !!onPickX && pinX !== undefined && Math.abs(px - X(pinX)) < 9; setDrag([px, px]); e.currentTarget.setPointerCapture?.(e.pointerId); } }}
        onPointerMove={(e) => {
          const px = atPx(e);
          if (grab.current) onPickX?.(toX(px)); else if (drag) { setDrag([drag[0], px]); }
          if (px < m.l || px > m.l + iw) { setHx(null); onHoverX?.(null); return; }
          const x = toX(px);
          setHx(x);
          onHoverX?.(x);
        }}
        onPointerUp={(e) => {
          if (!drag) return;
          const a = Math.min(drag[0], atPx(e)), b = Math.max(drag[0], atPx(e));
          setDrag(null);
          if (grab.current) { grab.current = false; return; }
          if (b - a > 12) setZoom([toX(a), toX(b)]); else onPickX?.(toX(a));
        }}
        onDoubleClick={() => setZoom(null)}
        onPointerLeave={() => { setHx(null); onHoverX?.(null); }}>
        <rect x={m.l} y={m.t} width={iw} height={ih} fill="var(--plot, transparent)" />
        {yt.out.map((v) => (
          <g key={`y${v}`}>
            <line x1={m.l} x2={m.l + iw} y1={Y(v)} y2={Y(v)} stroke="var(--line)" />
            <text x={m.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{fmt(v, yt.step < 0.1 ? 2 : yt.step < 1 || yt.step === 2.5 ? 1 : 0)}</text>
          </g>
        ))}
        {xt.out.map((v) => (
          <g key={`x${v}`}>
            <line x1={X(v)} x2={X(v)} y1={m.t} y2={m.t + ih} stroke="var(--line)" opacity="0.6" />
            {!bare && (() => { const q = fmt(v, xt.step < 0.1 ? 2 : xt.step < 1 || xt.step === 2.5 ? 1 : 0); return <text x={Math.min(X(v), m.l + iw + m.r - 2 - q.length * 3.4)} y={m.t + ih + 15} textAnchor="middle" fontSize="12" fill="var(--muted)">{q}</text>; })()}
          </g>
        ))}
        {!bare && <text x={m.l + iw / 2} y={svgH - 5} textAnchor="middle" fontSize="12" fill="var(--muted)">{xLabel}</text>}
        <text transform={`translate(13 ${m.t + ih / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fill="var(--muted)">{fitLabel(yLabel, ih + m.t + (bare ? 0 : 12))}</text>
        <clipPath id={clip}><rect x={m.l} y={m.t} width={iw} height={ih} /></clipPath>
        <g clipPath={`url(#${clip})`}>
          {series.filter((s) => s.fillBelow).map((s) => (
            <path key={`f${s.name}`} d={`${path(s.x, s.y)}L${X(s.x[s.x.length - 1])},${m.t + ih}L${X(s.x[0])},${m.t + ih}Z`} fill={s.fillBelow} stroke="none" />
          ))}
          {bands.map((b) => {
            let d = '';
            const st = Math.max(1, Math.floor(b.x.length / (iw * 1.5)));
            const idx: number[] = [];
            for (let i = 0; i < b.x.length; i += st) idx.push(i);
            if (idx[idx.length - 1] !== b.x.length - 1) idx.push(b.x.length - 1);
            idx.forEach((i, k) => (d += `${k ? 'L' : 'M'}${X(b.x[i]).toFixed(1)},${Y(b.hi[i]).toFixed(1)}`));
            for (let k = idx.length - 1; k >= 0; k--) d += `L${X(b.x[idx[k]]).toFixed(1)},${Y(b.lo[idx[k]]).toFixed(1)}`;
            return <path key={`b${b.name}`} d={d + 'Z'} fill={b.color} stroke="none" />;
          })}
          {series.filter((s) => !s.scaleOnly).map((s) => (
            <path key={s.name} d={path(s.x, s.y)} fill="none" stroke={s.color} strokeWidth={s.width ?? 1.6} strokeDasharray={s.dash} strokeLinejoin="round" />
          ))}
          {(() => {
            const names = placeNames(markers.map((mk) => ({ x: X(mk.x), label: mk.label })), m.l, m.l + iw);
            return markers.map((mk, k) => {
              const px = X(mk.x), side = names.get(k);
              return (
                <g key={`m${mk.label}${mk.x}`}>
                  <line x1={px} x2={px} y1={m.t} y2={m.t + ih} stroke="var(--faint)" strokeDasharray="2 4" />
                  {side && <text x={px + (side === 'end' ? -3 : 3)} y={m.t + ih - 6} textAnchor={side} fontSize="11" fill="var(--muted)" stroke="var(--panel)" strokeWidth="3" paintOrder="stroke">{mk.label}</text>}
                </g>
              );
            });
          })()}
          {vLine !== undefined && Number.isFinite(vLine) && <line x1={X(vLine)} x2={X(vLine)} y1={m.t} y2={m.t + ih} stroke="var(--accent)" strokeWidth="1.5" />}
          {pinX !== undefined && <g><line x1={X(pinX)} x2={X(pinX)} y1={m.t} y2={m.t + ih} stroke="var(--select)" strokeWidth="1.5" strokeDasharray="5 3" />{onPickX && <g style={{ cursor: 'ew-resize' }}><rect x={X(pinX) - 8} y={m.t} width={16} height={ih} fill="transparent" /></g>}</g>}
          {tags.map(({ q, x, y, end }) => <text key={`t${q.name}`} x={x} y={y} textAnchor={end ? 'end' : 'start'} fontSize="11" fill={ink(q.color)} stroke="var(--panel)" strokeWidth="3" paintOrder="stroke">{q.tag}</text>)}
          {dot && <circle cx={X(dot.x)} cy={Y(dot.y)} r="4.5" fill={dot.color} stroke="var(--panel)" strokeWidth="2" />}
          {drag && Math.abs(drag[1] - drag[0]) > 3 && <rect x={Math.min(drag[0], drag[1])} y={m.t} width={Math.abs(drag[1] - drag[0])} height={ih} fill="var(--select)" opacity="0.14" />}
          {hx === null && cursorX != null && <line x1={X(cursorX)} x2={X(cursorX)} y1={m.t} y2={m.t + ih} stroke="var(--text)" strokeOpacity="0.35" />}
          {hx !== null && <line x1={X(hx)} x2={X(hx)} y1={m.t} y2={m.t + ih} stroke="var(--text)" strokeOpacity="0.35" />}
        </g>
        {pinX !== undefined && onPickX && pinX >= x0 && pinX <= x1 && <g pointerEvents="none"><rect x={X(pinX) - 9} y={m.t - 14} width={18} height={14} rx={4} fill="var(--select)" /><path d={`M${X(pinX) - 2.5},${m.t - 10.5} l-3.5,3.5 l3.5,3.5 M${X(pinX) + 2.5},${m.t - 10.5} l3.5,3.5 l-3.5,3.5`} stroke="#fff" strokeWidth="1.6" fill="none" /></g>}
        {calls.map(({ q, tw, cx, cy, lx, ly }) => {
          return (
            <g key={q.text} pointerEvents="none">
              <line x1={cx} x2={cx} y1={cy} y2={ly > cy ? ly : ly + 20} stroke={q.color} strokeWidth="1.2" />
              <circle cx={cx} cy={cy} r="4.5" fill={q.color} stroke="var(--panel)" strokeWidth="2" />
              <rect x={lx} y={ly} width={tw} height={20} rx={5} fill="var(--panel)" stroke={q.color} />
              <text x={lx + tw / 2} y={ly + 14} textAnchor="middle" fontSize="12" fontWeight="600" fill={ink(q.color)}>{q.text}</text>
            </g>
          );
        })}
      </svg>
      {!legendTop && !noLegend && legend}
      {readout && hx !== null && (
        <div className="card small" style={{ position: 'absolute', zIndex: 3, top: headH + 8, left: X(hx) + 205 > w ? Math.max(0, X(hx) - 205) : X(hx) + 12, width: 192, padding: '7px 10px', pointerEvents: 'none' }}>
          <div className="mono" style={{ fontWeight: 600 }}>{fmt(hx, 1)} {xUnit}</div>
          {readout.map((r) => (
            <div key={r.name} className="row" style={{ justifyContent: 'space-between' }}>
              <span style={{ color: r.color }}>{r.name}</span>
              <span className="mono">{fmt(r.v, 1)} {yUnit}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
