// The route of the long section picked on the drawing, node by node, and the choice of the point whose pressure is drawn over time.
import { useMemo } from 'react';
import { tr } from '../app/i18n';
import { fmtQ, useUnits } from '../app/units';
import type { Network } from '../engine/types';
import type { PipePoint } from './ProfileView';
import { findRoute, pointAtNode } from './util';
import { Ic } from './Icons';

export function RouteBar({ net, path, onUndo, onDone, onSave, onCancel }: { net: Network; path: string[]; onUndo: () => void; onDone: () => void; onSave: () => void; onCancel: () => void }) {
  const units = useUnits(), L = useMemo(() => (path.length > 1 ? (findRoute(net, path) ?? []).reduce((s, h) => s + h.length, 0) : 0), [net, path]);
  return <div className="route-bar" role="region" aria-label={tr('Pick the route')}>
    <Ic name="profile" size={18} />
    <div className="rb-say"><b>{!path.length ? tr('Click where the long section starts') : path.length === 1 ? tr('Now click where it goes: a node or a pipe') : tr('Click on to lead it further, or finish')}</b><span>{path.length ? `${path[0]}${path.length > 2 ? ` → … ${path.length - 2} →` : path.length > 1 ? ' →' : ''} ${path.length > 1 ? path[path.length - 1] : ''}${L ? ` · ${fmtQ(L, 'length', 0, units)}` : ''}` : tr('Between two clicks it follows the shortest way; click in between to lead it another way.')}</span></div>
    <button className="btn small" disabled={!path.length} onClick={onUndo}>{tr('Undo click')}</button><button className="btn small" disabled={path.length < 2} onClick={onSave}>{tr('Finish and save')}</button><button className="btn primary small" disabled={path.length < 2} onClick={onDone}>{tr('Finish')}</button><button className="btn ghost small" onClick={onCancel} aria-label={tr('Cancel')}>×</button>
  </div>;
}

export function PointPicker({ net, path, at, low, high, onPin, picking, onPick }: { net: Network; path: string[]; at: PipePoint; low: PipePoint | null; high: PipePoint | null; onPin: (p: PipePoint | null) => void; picking: boolean; onPick: () => void }) {
  const units = useUnits(), hops = useMemo(() => findRoute(net, path) ?? [], [net, path]), onRoute = useMemo(() => new Set(hops.filter((h) => h.kind === 'pipe').map((h) => h.id)), [hops]);
  const nodes = useMemo(() => { const all = [path[0], ...hops.map((h) => h.to)]; if (all.length <= 60) return [...new Set(all)]; const special = new Set(net.nodes.filter((n) => n.vessel || n.airValve || n.tank || n.relief || n.sav || n.kind === 'reservoir').map((n) => n.id)), step = Math.ceil(all.length / 40); return [...new Set(all.filter((id, i) => special.has(id) || i % step === 0 || i === all.length - 1))]; }, [hops, path, net.nodes]);
  const same = (p: PipePoint | null) => !!p && p.pipe === at.pipe && Math.abs(p.s - at.s) < 0.5, pipe = net.pipes.find((p) => p.id === at.pipe), node = pipe && (at.s < 0.5 ? pipe.from : at.s > pipe.length - 0.5 ? pipe.to : undefined), value = same(low) ? '#low' : same(high) ? '#high' : node && nodes.includes(node) ? `n:${node}` : '#here';
  return <div className="duo-t"><b>{tr('Pressure over time')}</b>
    <select className="cell boxed" value={value} aria-label={tr('Point')} onChange={(e) => { const v = e.target.value; onPin(v === '#low' ? low : v === '#high' ? high : v.startsWith('n:') ? pointAtNode(net, v.slice(2), onRoute) : at); }}>
      {value === '#here' && <option value="#here">{node ?? `${at.pipe} · ${fmtQ(at.s, 'length', 0, units)}`}</option>}
      {low && <option value="#low">{tr('Lowest')} ({low.pipe} · {fmtQ(low.s, 'length', 0, units)})</option>}{high && <option value="#high">{tr('Highest')} ({high.pipe} · {fmtQ(high.s, 'length', 0, units)})</option>}
      <optgroup label={tr('Along the route')}>{nodes.map((id) => <option key={id} value={`n:${id}`}>{id}</option>)}</optgroup></select>
    <button className={`btn small ${picking ? 'on' : ''}`} aria-pressed={picking} aria-label={tr('Pick on the drawing')} onClick={onPick} title={tr('Click any pipe or node of the drawing. The blue marker in the long section can be pulled, too.')}><Ic name="target" size={14} /><span>{tr('Pick on the drawing')}</span></button></div>;
}
