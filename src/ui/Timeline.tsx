// Scrubber that doubles as an overview: the largest rise (red) and drop (blue) anywhere in the network at
// each moment, with the event and the peaks marked. Click or drag to jump; arrow keys step.
import { tr } from '../app/i18n';
import { thin } from '../app/thin';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import type { SurgeTrace } from '../app/surgeEnd';
import { fmt, placeNames } from './util';

export function Timeline({ net, result, trace, framePos: fpIn, onSeek, fEnd }: { net: Network; result: TransientResult; trace: SurgeTrace; framePos: number; onSeek: (f: number) => void; /** Last frame shown (the part where something moves, or the whole run). */ fEnd: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(400);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const T = result.times;
  const nF = Math.max(2, Math.min(T.length, fEnd + 1));
  const framePos = Number.isFinite(fpIn) ? Math.max(0, Math.min(nF - 1, fpIn)) : 0;
  const H = 66, top = net.event.kind !== 'none' ? 12 : 0, plotH = 50, half = (plotH - top) / 2, mid = top + half; // the name of the event has a strip of its own
  const amp = trace.amp;
  const X = (f: number) => (f / Math.max(1, nF - 1)) * w;
  const tX = (t: number) => ((t - T[0]) / Math.max(1e-9, T[nF - 1] - T[0])) * w;
  const paths = useMemo(() => {
    let up = `M0,${mid}`, dn = `M0,${mid}`;
    for (const f of thin(trace.rise, Math.ceil(w))) up += `L${X(f).toFixed(1)},${(mid - (trace.rise[f] / amp) * (half - 2)).toFixed(1)}`;
    for (const f of thin(trace.drop, Math.ceil(w))) dn += `L${X(f).toFixed(1)},${(mid - (trace.drop[f] / amp) * (half - 2)).toFixed(1)}`;
    up += `L${w},${mid}Z`; dn += `L${w},${mid}Z`;
    return { up, dn };
  }, [trace, w, nF, amp]); // eslint-disable-line react-hooks/exhaustive-deps
  const span = T[nF - 1] - T[0], raw = span / Math.max(2, Math.floor(w / 90)), mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-6)));
  const step = [1, 2, 5, 10].map((q) => q * mag).find((q) => q >= raw) ?? 10 * mag;
  const tks = Array.from({ length: Math.floor(span / step + 1e-6) + 1 }, (_, k) => k * step);
  const seekAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = ((clientX - r.left) / Math.max(r.width, 1)) * (nF - 1);
    if (Number.isFinite(f)) onSeek(Math.max(0, Math.min(nF - 1, f)));
  };
  const dragging = useRef(false);
  const ev = net.event;
  const marks: { x: number; label: string; color: string }[] = [];
  if (ev.kind !== 'none') {
    const ramp = ev.kind === 'pumpTrip' && ev.pumpMode === 'ramp';
    marks.push({ x: tX(ev.start), label: ev.kind === 'pumpTrip' ? tr(ramp ? 'Ramp' : 'Trip') : ev.kind === 'valveClose' ? tr('Close') : tr('Open'), color: 'var(--accent)' });
    if (ev.duration && (ev.kind !== 'pumpTrip' || ramp)) marks.push({ x: tX(ev.start + ev.duration), label: tr(ramp ? 'Stopped' : 'Stroke end'), color: 'var(--accent)' });
  }
  if (marks.length === 2 && marks[1].x - marks[0].x < marks[0].label.length * 6.6 + 12) { marks[0].label = ev.kind === 'pumpTrip' ? tr('Ramp to stop') : `${marks[0].label}, ${tr('stroke')}`; marks[1].label = ' '; }
  const names = placeNames(marks.map((m) => ({ x: m.x + 4, label: m.label.trim() })), 0, w, 6.6);
  const tNow = T[Math.min(nF - 1, Math.floor(framePos))] ?? 0;
  return (
    <div ref={ref} className="timeline" role="slider" tabIndex={0} aria-label="Time" aria-valuemin={0} aria-valuemax={T[nF - 1]} aria-valuenow={tNow} aria-valuetext={`${tNow.toFixed(2)} seconds`}
      onPointerDown={(e) => { dragging.current = true; (e.target as Element).setPointerCapture?.(e.pointerId); seekAt(e.clientX); }}
      onPointerMove={(e) => dragging.current && seekAt(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { onSeek(Math.min(nF - 1, Math.floor(framePos) + (e.shiftKey ? 10 : 1))); e.preventDefault(); }
        if (e.key === 'ArrowLeft') { onSeek(Math.max(0, Math.ceil(framePos) - (e.shiftKey ? 10 : 1))); e.preventDefault(); }
        if (e.key === 'Home') onSeek(0);
        if (e.key === 'End') onSeek(nF - 1);
      }}>
      <svg width={w} height={H} style={{ display: 'block' }}>
        <path d={paths.up} fill="rgba(220,38,38,0.35)" stroke="#dc2626" strokeWidth="1" />
        <path d={paths.dn} fill="rgba(37,99,235,0.3)" stroke="#2563eb" strokeWidth="1" />
        <line x1={0} x2={w} y1={mid} y2={mid} stroke="var(--line-2)" />
        {tks.map((t) => <g key={t}><line x1={tX(t)} x2={tX(t)} y1={plotH} y2={plotH + 4} stroke="var(--line-2)" /><text x={Math.min(w - 14, Math.max(8, tX(t)))} y={H - 2} textAnchor="middle" fontSize="11" fill="var(--muted)">{fmt(t, step < 1 ? 1 : 0)}</text></g>)}
        {marks.map((m, k) => (
          <g key={m.label}>
            <line x1={m.x} x2={m.x} y1={0} y2={plotH} stroke={m.color} strokeDasharray="2 3" />
            {names.has(k) && <text x={m.x + (names.get(k) === 'end' ? -4 : 4)} y={10} textAnchor={names.get(k)} fontSize="11" fontWeight="600" fill={m.color} stroke="var(--panel)" strokeWidth="3" paintOrder="stroke">{m.label}</text>}
          </g>
        ))}
        <g>
          <circle cx={X(trace.fMax)} cy={mid - (trace.rise[trace.fMax] / amp) * (half - 2)} r="3" fill="#dc2626" />
          <circle cx={X(trace.fMin)} cy={mid - (trace.drop[trace.fMin] / amp) * (half - 2)} r="3" fill="#2563eb" />
        </g>
        <line x1={X(framePos)} x2={X(framePos)} y1={0} y2={plotH} stroke="var(--text)" strokeWidth="2" />
        <circle cx={X(framePos)} cy={mid} r="4.5" fill="var(--accent)" stroke="var(--panel)" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
