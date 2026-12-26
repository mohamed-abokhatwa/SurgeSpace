// Several long sections at once: the profiles that are ticked, side by side with their own axes and figures, or all on one chart.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TransientResult } from '../engine/transient';
import type { Network, Profile } from '../engine/types';
import { tr } from '../app/i18n';
import { fmtQ, unitOf, useUnits } from '../app/units';
import { Chart, type Series } from './Chart';
import { buildProfile, profileExtremes, ProfileView, type PipePoint } from './ProfileView';
import { branchRoutes, findRoute, routeOfLinks } from './util';

const HUES = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#0891b2', '#be185d', '#a16207', '#475569'];
type Edit = (f: (n: Network) => Network) => void;

/** The list of saved profiles: tick the ones to see and print, open one alone, name, delete, or make new ones. */
export function ProfilePicker({ net, edit, route, picked, onOpen, label, head, foot }: { label?: string; head?: (close: () => void) => ReactNode; foot?: ReactNode; net: Network; edit: Edit; route: string[]; picked: string[]; onOpen: (path: string[]) => void }) {
  const [open, setOpen] = useState<{ top: number; right: number } | null>(null), box = useRef<HTMLDivElement>(null), all = net.profiles ?? [], on = all.filter((p) => p.on);
  useEffect(() => { if (!open) return; const f = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(null); }; window.addEventListener('pointerdown', f, true); return () => window.removeEventListener('pointerdown', f, true); }, [open]);
  const put = (f: (p: Profile[]) => Profile[]) => edit((n) => ({ ...n, profiles: f(n.profiles ?? []) }));
  const add = (paths: string[][]) => put((p) => { const names = new Set(p.map((x) => x.name)), out = p.slice(); for (const path of paths) { if (path.length < 2 || out.some((x) => x.path.join('\n') === path.join('\n'))) continue; let name = `${path[0]} → ${path[path.length - 1]}`; for (let i = 2; names.has(name); i++) name = `${path[0]} → ${path[path.length - 1]} (${i})`; names.add(name); out.push({ name, path, on: true }); } return out; });
  const line = picked.length ? routeOfLinks(net, picked) : null;
  return (
    <div className="pp" ref={box}>
      <button className={`btn small ${on.length ? 'on' : ''}`} aria-expanded={!!open} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen((v) => (v ? null : { top: Math.min(r.bottom + 6, window.innerHeight - 420), right: Math.max(8, window.innerWidth - r.right) })); }}>{label ?? <>{tr('Profiles')}{on.length ? ` · ${on.length}` : ''}</>} ▾</button>
      {open && <div className="pp-box" style={{ top: open.top, right: open.right }}>
        {head?.(() => setOpen(null))}
        <b className="pp-cap">{tr('Saved profiles')}</b>
        {all.length > 0 && <div className="pp-list">{all.map((p, i) => <div className="pp-row" key={i}>
          <input type="checkbox" checked={!!p.on} aria-label={`${tr('Show')} ${p.name}`} onChange={(e) => put((x) => x.map((q, j) => (j === i ? { ...q, on: e.target.checked } : q)))} /><i style={{ background: HUES[i % HUES.length] }} />
          <input className="cell" defaultValue={p.name} key={p.name} aria-label={tr('Name')} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) put((x) => x.map((q, j) => (j === i ? { ...q, name: v } : q))); }} />
          <button className="btn ghost small" onClick={() => { onOpen(p.path); setOpen(null); }}>{tr('Alone')}</button><button className="btn ghost small" aria-label={`${tr('Delete')} ${p.name}`} onClick={() => put((x) => x.filter((_, j) => j !== i))}>×</button></div>)}</div>}
        {!all.length && <p className="hint">{tr('Save the routes you want to compare. Tick two or more to see them together; the report prints every ticked one.')}</p>}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn small" disabled={!findRoute(net, route)} onClick={() => add([route])}>+ {tr('This route')}</button>
          <button className="btn small" disabled={!line} title={tr('Pick the pipes of one line on the drawing')} onClick={() => line && add([line])}>+ {tr('The picked pipes')}</button>
          <button className="btn small" onClick={() => add(branchRoutes(net))}>+ {tr('Every main branch')}</button>
          {all.length > 1 && <button className="btn ghost small" onClick={() => put((x) => x.map((q) => ({ ...q, on: !on.length })))}>{on.length ? tr('Untick all') : tr('Tick all')}</button>}
        </div>
        {foot}
      </div>}
    </div>
  );
}

export function ProfileSet({ lead, net, result, profiles, framePos, live, height, probe, onProbe, onOpen }: { lead?: ReactNode; net: Network; result: TransientResult; profiles: Profile[]; framePos: number; live: boolean; height: number; probe: PipePoint | null; onProbe: (p: PipePoint | null) => void; onOpen: (path: string[]) => void }) {
  const units = useUnits(), [over, setOver] = useState(() => { try { return localStorage.getItem('surgespace.profiles') === 'over'; } catch { return false; } }), [what, setWhat] = useState<'pressure' | 'head'>('pressure');
  const lay = (v: boolean) => { setOver(v); try { localStorage.setItem('surgespace.profiles', v ? 'over' : 'side'); } catch { /* this session only */ } };
  const all = net.profiles ?? [], hue = (p: Profile) => HUES[Math.max(0, all.findIndex((x) => x.name === p.name)) % HUES.length], q = (x: number, d = 1) => fmtQ(x, 'pressureHead', d, units);
  const data = useMemo(() => profiles.map((p) => { const d = buildProfile(net, result, p.path); return { p, d: d?.ch.length ? d : null, x: d?.ch.length ? profileExtremes(d, net.settings.minPressure) : null }; }), [net, result, profiles]);
  const uy = unitOf(what === 'pressure' ? 'pressureHead' : 'head', units), ux = unitOf('length', units), P = what === 'pressure', far = Math.max(1, ...data.map((q2) => q2.x?.length ?? 0));
  const series: Series[] = data.flatMap(({ p, d }) => { if (!d) return []; const x = d.ch.map((c) => c * ux.f), f = (v: number[]) => v.map((h, i) => (h - (P ? d.z[i] : 0)) * uy.f), c = hue(p); return [{ name: p.name, color: c, x, y: f(d.max), width: 2.2 }, { name: `${p.name}, ${tr('lowest')}`, color: c, x, y: f(d.min), width: 2.2, dash: '6 3' }, ...(P ? [] : [{ name: `${p.name}, ${tr('pipe')}`, color: c, x, y: d.z.map((z) => z * uy.f), width: 1.2, dash: '2 3', hideInLegend: true }])]; });
  if (P) series.push({ name: tr('Limit'), color: '#dc2626', x: [0, far * ux.f], y: [net.settings.minPressure * uy.f, net.settings.minPressure * uy.f], width: 1.6, dash: '8 4' });
  const figures = (x: NonNullable<(typeof data)[number]['x']>) => <><span className="hi">{tr('Highest')} <b>{q(x.highest)}</b></span><span className={x.lowest < net.settings.minPressure ? 'lo bad' : 'lo'}>{tr('Lowest')} <b>{q(x.lowest)}</b></span>{x.below > 0 && <span className="bad">{fmtQ(x.below, 'length', 0, units)} {tr('below the limit')}</span>}{x.over && <span className="bad">{tr('over the pipe class')}</span>}</>;
  const cols = Math.min(profiles.length, 3), rowH = Math.max(190, profiles.length <= cols ? height - 92 : (height - 150) / 2);
  return (
    <div className="ps">
      <div className="ps-head">{lead}<div className="seg mini" role="group" aria-label={tr('Layout')}><button className={`seg-btn ${over ? '' : 'on'}`} onClick={() => lay(false)}>{tr('Side by side')}</button><button className={`seg-btn ${over ? 'on' : ''}`} onClick={() => lay(true)}>{tr('On one chart')}</button></div>
        {over && <div className="seg mini" role="group" aria-label={tr('Show')}>{(['pressure', 'head'] as const).map((k) => <button key={k} className={`seg-btn ${what === k ? 'on' : ''}`} onClick={() => setWhat(k)}>{tr(k === 'head' ? 'Head' : 'Pressure')}</button>)}</div>}</div>
      {over ? <div className="ps-over"><div><Chart series={series} legendTop height={height - 40} xLabel={`${tr('Distance along each route')} (${ux.u})`} yLabel={`${tr(P ? 'Pressure' : 'Elevation / head')} (${uy.u})`} xUnit={ux.u} yUnit={uy.u} /></div>
        <table className="grid"><thead><tr><th>{tr('Profile')}</th><th>{tr('Length')}</th><th>{tr('Highest')}</th><th>{tr('Lowest')}</th></tr></thead><tbody>{data.map(({ p, x }) => <tr key={p.name}><td><button className="link" onClick={() => onOpen(p.path)}><i className="ps-dot" style={{ background: hue(p) }} />{p.name}</button></td>{x ? <><td className="mono">{fmtQ(x.length, 'length', 0, units)}</td><td className="mono">{q(x.highest)}</td><td className={`mono ${x.lowest < net.settings.minPressure ? 'bad' : ''}`}>{q(x.lowest)}</td></> : <td colSpan={3}>{tr('no route')}</td>}</tr>)}</tbody></table></div>
        : <div className="ps-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{data.map(({ p, x }) => <section key={p.name}><h4><i className="ps-dot" style={{ background: hue(p) }} /><button className="link" title={tr('Open it alone')} onClick={() => onOpen(p.path)}>{p.name}</button>{x && <small>{fmtQ(x.length, 'length', 0, units)}</small>}</h4>{x && <div className="ps-fig">{figures(x)}</div>}<ProfileView net={net} result={result} path={p.path} framePos={framePos} showNow={live} height={rowH} probe={probe} onProbe={onProbe} /></section>)}</div>}
    </div>
  );
}
