// The long section as a drawing you edit: drag the levels, double-click to add a point, or paste chainage and level
// from a spreadsheet. The hydraulic grade line of the steady state follows live.
import type { ReactNode } from 'react';
import { placeNames } from './util';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addLevel, layProfile, levelAt, readRows, removeLevel, routeSection, setLevel, type SecPoint } from '../app/section';
import { fmtQ, unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { solveSteady } from '../engine/steady';
import type { Network } from '../engine/types';
import type { ElRef } from '../app/edit';
import { Fill } from './Chart';

type SetNet = (f: (n: Network) => Network, label?: string) => void;
const nice = (lo: number, hi: number, n: number) => {
  const raw = (hi - lo) / Math.max(n, 1), mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9))), step = [1, 2, 5, 10].map((q) => q * mag).find((q) => q >= raw) ?? 10 * mag, out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * step; v += step) out.push(+v.toFixed(8));
  return out;
};

/** The picture alone: pipe, water levels, pumps and grade line. Also used by the wizard. */
export function SectionPlot({ pts, hgl, marks = [], water = [], w, h, onDrag, onAdd, onPick, picked, fL = 1, fZ = 1, uL = 'm', uZ = 'm' }: {
  pts: { ch: number; z: number; name?: string; assumed?: boolean; node?: string }[]; hgl?: { ch: number; h: number }[] | null; marks?: { ch: number; id: string; type: 'pump' | 'valve' }[]; water?: { ch: number; level: number; side: -1 | 1; assumed?: boolean }[];
  w: number; h: number; onDrag?: (i: number, z: number, end: boolean) => void; onAdd?: (ch: number, z: number) => void; onPick?: (i: number) => void; picked?: number | null; fL?: number; fZ?: number; uL?: string; uZ?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<{ i: number; y0: number; y1: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const M = { l: 58, r: 22, t: 20, b: 36 };
  const L = Math.max(pts[pts.length - 1]?.ch ?? 1, 1e-6);
  const zs = [...pts.map((p) => p.z), ...(hgl ?? []).map((p) => p.h), ...water.map((q) => q.level)].filter(Number.isFinite);
  let y0 = Math.min(...zs), y1 = Math.max(...zs);
  const pad = Math.max((y1 - y0) * 0.14, 2); y0 -= pad; y1 += pad;
  if (drag.current) { y0 = drag.current.y0; y1 = drag.current.y1; }
  const iw = Math.max(w - M.l - M.r, 60), ih = Math.max(h - M.t - M.b, 40);
  const X = (c: number) => M.l + (c / L) * iw, Y = (z: number) => M.t + (1 - (z - y0) / (y1 - y0)) * ih;
  const inv = (e: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(); return { ch: ((e.clientX - r.left - M.l) / iw) * L, z: y0 + (1 - (e.clientY - r.top - M.t) / ih) * (y1 - y0) }; };
  const round = (z: number) => { const q = (y1 - y0) / ih > 0.3 ? 1 : (y1 - y0) / ih > 0.05 ? 0.1 : 0.01; return Math.round(z / q) * q; };
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.ch).toFixed(1)},${Y(p.z).toFixed(1)}`).join('');
  const xt = nice(0, L * fL, Math.floor(iw / 110)), yt = nice(y0 * fZ, y1 * fZ, Math.floor(ih / 44));
  // names under the line: pumps and valves first, then the nodes where there is room
  const left = (ch: number, t: string) => Math.max(4, Math.min(w - 8 - t.length * 6.8, X(ch) - t.length * 3.4)), under = (y: number) => (y + 27 > M.t + ih ? -16 : 25);
  const spots = [...marks.map((m) => ({ x: left(m.ch, m.id), label: m.id })), ...pts.map((p) => ({ x: left(p.ch, p.name ?? ''), label: marks.some((m) => Math.abs(X(m.ch) - X(p.ch)) < 14) ? '' : p.name ?? '' }))], names = placeNames(spots, 0, w, 6.8);
  return (
    <svg ref={ref} width={w} height={h} className="sec-svg" role="img" aria-label={tr('Long section')}
      onDoubleClick={(e) => { const q = inv(e); if (onAdd && q.ch > 0 && q.ch < L) onAdd(q.ch, round(q.z)); }}
      onPointerMove={(e) => { if (drag.current && onDrag) onDrag(drag.current.i, round(inv(e).z), false); }}
      onPointerUp={(e) => { if (drag.current && onDrag) { const i = drag.current.i; drag.current = null; onDrag(i, round(inv(e).z), true); } }}>
      {yt.map((v) => <g key={`y${v}`}><line x1={M.l} x2={M.l + iw} y1={Y(v / fZ)} y2={Y(v / fZ)} stroke="var(--line)" /><text x={M.l - 8} y={Y(v / fZ) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{v.toLocaleString('en-US')}</text></g>)}
      {xt.map((v) => <text key={`x${v}`} x={X(v / fL)} y={M.t + ih + 17} textAnchor="middle" fontSize="12" fill="var(--muted)">{v.toLocaleString('en-US')}</text>)}
      <text x={M.l + iw / 2} y={h - 3} textAnchor="middle" fontSize="12" fill="var(--muted)">{`${tr('Distance')} (${uL})`}</text>
      <text transform={`translate(13 ${M.t + ih / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fill="var(--muted)">{`${tr('Level')} (${uZ})`}</text>
      <path d={`${line}L${X(L)},${M.t + ih}L${X(0)},${M.t + ih}Z`} className="sec-ground" />
      {water.map((q, k) => { const x = X(q.ch), bw = 30, b = levelAt(pts, q.ch); return (
        <g key={k} className={`sec-tank ${q.assumed ? 'assumed' : ''}`}>
          <rect x={q.side < 0 ? x : x - bw} y={Y(q.level)} width={bw} height={Math.max(Y(b) - Y(q.level), 2)} className="sec-water" />
          <path d={`M${q.side < 0 ? x : x - bw},${Y(q.level) - 7}V${Y(b)}H${q.side < 0 ? x + bw : x}V${Y(q.level) - 7}`} className="sec-wall" />
        </g>); })}
      {hgl && hgl.length > 1 && <path d={hgl.map((p, i) => `${i ? 'L' : 'M'}${X(p.ch).toFixed(1)},${Y(p.h).toFixed(1)}`).join('')} className="sec-hgl" />}
      {hgl && hgl.length > 1 && <text x={X(L * 0.5)} y={Y(hglAt(hgl, L * 0.5)) - 8} textAnchor="middle" className="sec-hgl-t">{tr('Hydraulic grade before the event')}</text>}
      <path d={line} className="sec-pipe" />
      {marks.map((m, k) => <g key={m.id} transform={`translate(${X(m.ch)} ${Y(levelAt(pts, m.ch))})`} className="sec-pump"><circle r="11" />{m.type === 'pump' ? <path d="M-5,6L0,-7L5,6Z" /> : <path d="M-7,-5L7,5V-5L-7,5Z" />}{names.get(k) === 'start' && <text {...(under(Y(levelAt(pts, m.ch))) > 0 ? { x: spots[k].x - X(m.ch), y: 25 } : { x: X(m.ch) + 16 + m.id.length * 7 < w ? 16 : -16, y: 4, textAnchor: X(m.ch) + 16 + m.id.length * 7 < w ? 'start' as const : 'end' as const })}>{m.id}</text>}</g>)}
      {pts.map((p, i) => {
        const x = X(p.ch), y = Y(p.z), on = hover === i || picked === i;
        const show = names.get(marks.length + i) === 'start';
        return (
          <g key={i} className={`sec-pt ${p.assumed ? 'assumed' : ''} ${p.node ? 'node' : ''} ${onDrag ? 'drag' : ''} ${on ? 'on' : ''}`}
            onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
            onPointerDown={(e) => { if (!onDrag) return; e.preventDefault(); ref.current!.setPointerCapture(e.pointerId); drag.current = { i, y0, y1 }; onPick?.(i); }}>
            <circle cx={x} cy={y} r="13" fill="transparent" /><circle cx={x} cy={y} r={p.node ? 5.5 : 4} className="dot" />
            {show && <text x={spots[marks.length + i].x} y={y + under(y) + (under(y) > 0 ? -4 : 4)}>{p.name}</text>}
            {on && <g className="sec-tip" transform={`translate(${Math.max(M.l + 44, Math.min(M.l + iw - 44, x))} ${Math.max(y - 30, 14)})`}><rect x="-46" y="-13" width="92" height="21" rx="5" /><text y="2" textAnchor="middle">{`${(p.z * fZ).toFixed(1)} ${uZ}`}</text></g>}
          </g>);
      })}
    </svg>
  );
}
const hglAt = (g: { ch: number; h: number }[], c: number) => levelAt(g.map((q) => ({ ch: q.ch, z: q.h })), c);

export function SectionEditor({ net, setNet, path, lead, onSelect, paste, setPaste }: { net: Network; setNet: SetNet; path: string[]; lead?: ReactNode; onSelect: (r: ElRef[]) => void; paste: boolean; setPaste: (v: boolean) => void }) {
  const units = useUnits();
  const { f: fL, u: uL } = unitOf('length', units), { f: fZ, u: uZ } = unitOf('elevation', units);
  const sec = useMemo(() => routeSection(net, path), [net, path]);
  const [text, setText] = useState('');
  const [pick, setPick] = useState<number | null>(null);
  const steady = useMemo(() => { if (!sec || net.pipes.length > 400) return null; try { const s = solveSteady(net); return [...s.heads.values()].every(Number.isFinite) ? s : null; } catch { return null; } }, [net, sec]);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 6000); return () => clearTimeout(t); }, [note]);
  if (!sec || sec.points.length < 2) return <div className="empty">{tr('Draw a pipe from a reservoir first; its long section appears here.')}</div>;
  const pts = sec.points.map((p) => ({ ...p, name: p.node }));
  const hgl = steady ? sec.points.filter((p) => p.node).map((p) => ({ ch: p.ch, h: steady.heads.get(p.node!)! })) : null;
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const water = sec.points.filter((p) => p.water !== undefined).map((p) => ({ ch: p.ch, level: p.water!, side: (p.ch > sec.L / 2 ? 1 : -1) as 1 | -1, assumed: !!nodes.get(p.node!)?.guess?.includes('head') }));
  const { rows, unread } = readRows(text);
  const assumed = sec.points.filter((p) => p.assumed).length;
  const hi = sec.points.reduce((m, p) => (p.z > m.z ? p : m));
  let low: { ch: number; p: number } | null = null;
  if (hgl) for (const p of sec.points) { const v = hglAt(hgl, p.ch) - p.z; if (!low || v < low.p) low = { ch: p.ch, p: v }; }
  const lay = () => { const r = layProfile(net, sec, rows.map(([c, z]) => [c / fL, z / fZ])); setNet(() => r.net, 'Long section'); setPaste(false); setText(''); setNote(Math.abs(r.scaled - 1) > 0.001 ? `${tr('Line length set to')} ${fmtQ(sec.L * r.scaled, 'length', 0, units)}` : tr('Levels applied')); };
  return (
    <div className="sec">
      <div className="sec-main">
        {lead && <div className="chart-lead">{lead}</div>}
        <div className="sec-bar">
          <span className="sec-fact">{tr('Length')} <b>{fmtQ(sec.L, 'length', 0, units)}</b></span>
          <span className="sec-fact hi">{tr('Highest point')} <b>{fmtQ(hi.z, 'elevation', 1, units)}</b> {tr('at')} {fmtQ(hi.ch, 'length', 0, units)}</span>
          {low && <span className={`sec-fact ${low.p < 0 ? 'bad' : ''}`}>{tr('Lowest pressure before the event')} <b>{fmtQ(low.p, 'pressureHead', 1, units)}</b> {tr('at')} {fmtQ(low.ch, 'length', 0, units)}</span>}
          {note && <span className="sec-fact good">✓ {note}</span>}
        </div>
        <Fill>{(h, w) => <SectionPlot pts={pts} hgl={hgl} marks={sec.links} water={water} w={w} h={h} fL={fL} fZ={fZ} uL={uL} uZ={uZ} picked={pick}
          onPick={(i) => { setPick(i); const p = sec.points[i]; onSelect([p.node ? { type: 'node', id: p.node } : { type: 'pipe', id: p.pipe! }]); }}
          onDrag={(i, z) => { const p = sec.points[i]; if (p && Math.abs(p.z - z) > 1e-9) setNet((n) => { const s2 = routeSection(n, path); return s2 ? setLevel(n, s2, s2.points[i], z) : n; }, 'Drag level'); }}
          onAdd={(ch, z) => setNet((n) => addLevel(n, sec, ch, z), 'Add level point')} />}</Fill>
      </div>
      <div className="sec-side">
        {paste ? (
          <div className="sec-paste">
            <b>{tr('Chainage and level')}</b>
            <p>{tr('Copy two columns from the spreadsheet and paste them here. The line takes this length.')}</p>
            <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={'0\t96\n1200\t120\n2600\t146\n5000\t140'} aria-label={tr('Chainage and level')} />
            <span className="muted small">{rows.length ? `${rows.length} ${tr('points')} · ${((rows[rows.length - 1][0] - rows[0][0])).toLocaleString('en-US')} ${uL}` : tr('No points yet')}</span>
            {unread.length > 0 && rows.length > 0 && <p className="sec-unread" role="alert">{unread.length} {tr(unread.length === 1 ? 'line could not be read:' : 'lines could not be read:')} <span dir="ltr">{unread.slice(0, 3).join(' · ')}{unread.length > 3 ? ' …' : ''}</span></p>}
            <div className="row" style={{ gap: 6 }}><button className="btn small primary" disabled={rows.length < 2 || rows[rows.length - 1][0] <= rows[0][0]} onClick={lay}>{tr('Use these levels')}</button><button className="btn small ghost" onClick={() => setPaste(false)}>{tr('Cancel')}</button></div>
          </div>
        ) : (<>
          <button className={`btn small sec-pbtn ${assumed ? 'primary' : ''}`} onClick={() => setPaste(true)}>{tr('Paste levels from a spreadsheet')}</button>
          <table className="sec-tbl"><thead><tr><th>{tr('Point')}</th><th>{tr('Distance')} <em>{uL}</em></th><th>{tr('Level')} <em>{uZ}</em></th><th /></tr></thead><tbody>
            {sec.points.map((p, i) => <LevelRow key={`${p.node ?? p.pipe}-${i}`} p={p} on={pick === i} fL={fL} fZ={fZ} onFocus={() => setPick(i)} onSet={(z) => setNet((n) => setLevel(n, sec, p, z), 'Level')} onRemove={p.pipe ? () => setNet((n) => removeLevel(n, p), 'Remove level point') : undefined} />)}
          </tbody></table>
        </>)}
      </div>
    </div>
  );
}

function LevelRow({ p, on, fL, fZ, onSet, onRemove, onFocus }: { p: SecPoint; on: boolean; fL: number; fZ: number; onSet: (z: number) => void; onRemove?: () => void; onFocus: () => void }) {
  const shown = String(+(p.z * fZ).toFixed(3));
  const [t, setT] = useState(p.assumed ? '' : shown);
  useEffect(() => setT(p.assumed ? '' : shown), [shown, p.assumed]);
  const commit = () => { if (t.trim() === '') { setT(p.assumed ? '' : shown); return; } const v = Number(t); if (Number.isFinite(v) && (p.assumed || Math.abs(v / fZ - p.z) > 1e-9)) onSet(v / fZ); };
  return (
    <tr className={`${on ? 'on' : ''} ${p.assumed ? 'assumed' : ''}`}>
      <td>{p.node ?? <span className="muted">·</span>}</td><td>{(p.ch * fL).toLocaleString('en-US', { maximumFractionDigits: 1 })}</td>
      <td><input inputMode="decimal" value={t} placeholder={shown} onFocus={onFocus} onChange={(e) => setT(e.target.value)} onBlur={commit} aria-label={`${tr('Level')} ${p.node ?? ''}`}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); commit(); const all = [...e.currentTarget.closest('tbody')!.querySelectorAll('input')]; const k = all.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1); all[k]?.focus(); all[k]?.select(); } }} /></td>
      <td>{onRemove && <button className="x" onClick={onRemove} aria-label={tr('Remove')}>×</button>}</td>
    </tr>
  );
}
