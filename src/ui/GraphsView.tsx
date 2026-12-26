// Graph builder: plot any variable of any element against time, several on one chart, in display units;
// export the series to CSV. The element-by-element device histories stay available under "All devices".
import { useMemo, useState } from 'react';
import type { TransientResult } from '../engine/transient';
import { turbineSpeeds } from '../engine/results';
import { forceHistory } from '../engine/forces';
import { area, type Network } from '../engine/types';
import { Chart, Fill, type Series } from './Chart';
import { tr } from '../app/i18n';
import { HistoryView } from './HistoryView';
import { unitOf, useUnits, type Quantity } from '../app/units';
import type { ElRef } from '../app/edit';
import { download } from './util';

const COLORS = ['#e0620c', '#2563eb', '#16a34a', '#a855f7', '#e11d48', '#0891b2', '#ca8a04', '#64748b'];
export interface GraphItem { ref: ElRef; v: string }
interface VarDef { v: string; label: string; q: Quantity | null; unit?: string; get: (net: Network, r: TransientResult, id: string) => ArrayLike<number> | null }

const VARS: Record<ElRef['type'], VarDef[]> = {
  node: [
    { v: 'p', label: 'Pressure', q: 'pressureHead', get: (n, r, id) => { const h = r.nodeHead[id], z = n.nodes.find((x) => x.id === id)?.elev ?? 0; return h ? Array.from(h, (x) => x - z) : null; } },
    { v: 'h', label: 'Head (HGL)', q: 'head', get: (_n, r, id) => r.nodeHead[id] ?? null },
    { v: 'gas', label: 'Vessel gas volume', q: 'volume', get: (_n, r, id) => r.vessels[id]?.gas ?? null },
    { v: 'lvl', label: 'Vessel / tank level', q: 'elevation', get: (_n, r, id) => r.vessels[id]?.level ?? r.tanks[id]?.level ?? null },
    { v: 'chl', label: 'Surge tank chamber level', q: 'elevation', get: (_n, r, id) => r.tanks[id]?.chamber?.level ?? null },
    { v: 'air', label: 'Air volume at air valve', q: 'volume', get: (_n, r, id) => r.airValves[id]?.air ?? null },
    { v: 'dq', label: 'Device discharge', q: 'flow', get: (_n, r, id) => r.savs[id]?.flow ?? r.reliefs[id]?.flow ?? r.outlets[id]?.flow ?? null },
  ],
  pipe: [
    { v: 'q', label: 'Flow (mid-pipe)', q: 'flow', get: (_n, r, id) => r.frameFlows[id] ?? null },
    { v: 'vel', label: 'Velocity (mid-pipe)', q: 'velocity', get: (n, r, id) => { const q = r.frameFlows[id], p = n.pipes.find((x) => x.id === id); return q && p ? Array.from(q, (x) => x / area(p.diameter)) : null; } },
    { v: 'hs', label: 'Head at start', q: 'head', get: (_n, r, id) => { const s = r.frameSamples[id], h = r.frameHeads[id]; if (!s || !h) return null; const ns = s.length; return Array.from({ length: h.length / ns }, (_, f) => h[f * ns]); } },
    { v: 'frc', label: 'Axial force (worst section)', q: null, unit: 'kN', get: (n, r, id) => forceHistory(n, r, id)?.f ?? null },
    { v: 'he', label: 'Head at end', q: 'head', get: (_n, r, id) => { const s = r.frameSamples[id], h = r.frameHeads[id]; if (!s || !h) return null; const ns = s.length; return Array.from({ length: h.length / ns }, (_, f) => h[f * ns + ns - 1]); } },
  ],
  pump: [
    { v: 'spd', label: 'Speed', q: null, unit: '%', get: (_n, r, id) => (r.pumps[id] ? Array.from(r.pumps[id].speed, (x) => x * 100) : null) },
    { v: 'q', label: 'Flow', q: 'flow', get: (_n, r, id) => r.pumps[id]?.flow ?? null },
  ],
  valve: [
    { v: 'tspeed', label: 'Turbine speed', q: null, unit: '%', get: (n, r, id) => { const t = turbineSpeeds(n, r).find((x) => x.id === id); return t ? Array.from(t.speed, (x) => x * 100) : null; } },
    { v: 'tpower', label: 'Turbine power', q: 'power', get: (n, r, id) => turbineSpeeds(n, r).find((x) => x.id === id)?.power ?? null },
    { v: 'open', label: 'Flow area', q: null, unit: '%', get: (_n, r, id) => (r.valves[id] ? Array.from(r.valves[id].opening, (x) => x * 100) : null) },
    { v: 'q', label: 'Flow', q: 'flow', get: (_n, r, id) => r.valves[id]?.flow ?? null },
  ],
};

/** Another run drawn beside the present one: a kept run or a case of the project. */
export interface OtherRun { id: string; name: string; net: Network; result: TransientResult }
const DASH = [undefined, '7 4', '2 4', '10 4 2 4', '1 3', '12 3'];

export function GraphsView({ net, result, items, setItems, selected, tNow, tEnd, building, others = [], off, setOff, onKeep, kept }: {
  net: Network; result: TransientResult; items: GraphItem[]; setItems: (f: (i: GraphItem[]) => GraphItem[]) => void; selected: ElRef[]; tNow: number; tEnd: number; building?: boolean;
  others?: OtherRun[]; off: string[]; setOff: (f: (o: string[]) => string[]) => void; onKeep: () => void; kept: boolean;
}) {
  const units = useUnits();
  const [tab, setTab] = useState<'builder' | 'devices'>('builder');
  const [cur, setCur] = useState<number | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [who, setWho] = useState('');
  const shown = others.filter((o) => !off.includes(o.id));
  const t = result.times;
  // charts grouped by quantity so units never mix on one axis; stacked over one time axis
  const charts = useMemo(() => {
    const byQ = new Map<string, { title: string; unit: string; series: Series[] }>();
    items.forEach((it, k) => {
      const def = VARS[it.ref.type].find((d) => d.v === it.v);
      if (!def) return;
      const { f, u } = def.q ? unitOf(def.q, units) : { f: 1, u: def.unit ?? '' };
      const key = `${def.q ?? def.unit}`;
      const put = (n: Network, r: TransientResult, name: string, j: number) => {
        const y = def.get(n, r, it.ref.id); if (!y) return;
        if (!byQ.has(key)) byQ.set(key, { title: def.label.replace(/ \(.*\)/, ''), unit: u, series: [] });
        byQ.get(key)!.series.push({ name: `${it.ref.id} · ${def.label}${name ? ` · ${name}` : ''}`, color: COLORS[k % COLORS.length], x: r.times, y: f === 1 ? y : Array.from(y, (v) => v * f), dash: DASH[j % DASH.length], width: j ? 1.4 : 1.9 });
      };
      put(net, result, '', 0);
      shown.forEach((o, j) => put(o.net, o.result, o.name, j + 1));
    });
    return [...byQ.values()];
  }, [items, net, result, units, shown.map((o) => o.id).join('|'), others]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (refs: ElRef[]) => setItems((c) => {
    const next = [...c];
    for (const r of refs) { const def = VARS[r.type].find((d) => d.get(net, result, r.id) && !next.some((x) => x.ref.id === r.id && x.v === d.v)); if (def) next.push({ ref: r, v: def.v }); }
    return next;
  });
  const all: ElRef[] = useMemo(() => [...net.nodes.map((n) => ({ type: 'node' as const, id: n.id })), ...net.pumps.map((n) => ({ type: 'pump' as const, id: n.id })), ...net.valves.map((n) => ({ type: 'valve' as const, id: n.id })), ...net.pipes.map((n) => ({ type: 'pipe' as const, id: n.id }))], [net]);
  const csv = () => {
    const cols = items.map((it) => { const def = VARS[it.ref.type].find((d) => d.v === it.v)!; const y = def.get(net, result, it.ref.id); const { f, u } = def.q ? unitOf(def.q, units) : { f: 1, u: def.unit ?? '' }; return { name: `${it.ref.id} ${def.label} (${u})`, y, f }; }).filter((c) => c.y);
    const rows = [['time (s)', ...cols.map((c) => c.name)].join(',')];
    for (let i = 0; i < t.length; i++) rows.push([t[i].toFixed(4), ...cols.map((c) => (c.y![i] * c.f).toFixed(4))].join(','));
    download(`${net.name.replace(/[^\w-]+/g, '_')}-graphs.csv`, rows.join('\n'), 'text/csv');
  };
  return (
    <div className="gv">
      <aside className="gv-side">
        <div className="seg mini"><button className={`seg-btn ${tab === 'builder' ? 'on' : ''}`} onClick={() => setTab('builder')}>{tr('My graphs')}</button><button className={`seg-btn ${tab === 'devices' ? 'on' : ''}`} onClick={() => setTab('devices')}>{tr('All devices')}</button></div>
        {tab === 'builder' && <>
          <ul className="gv-items">{items.map((it, k) => (
            <li key={k}><i style={{ background: COLORS[k % COLORS.length] }} /><b>{it.ref.id}</b>
              <select value={it.v} aria-label={`${it.ref.id}: ${tr('value')}`} onChange={(e) => setItems((c) => c.map((x, j) => (j === k ? { ...x, v: e.target.value } : x)))}>{VARS[it.ref.type].filter((d) => d.get(net, result, it.ref.id)).map((d) => <option key={d.v} value={d.v}>{tr(d.label)}</option>)}</select>
              <button className="x" onClick={() => setItems((c) => c.filter((_, j) => j !== k))} aria-label={tr('Remove')}>×</button></li>))}</ul>
          <div className="gv-add"><input list="gv-els" value={who} placeholder={tr('Add an element…')} aria-label={tr('Add an element')} onChange={(e) => { const v = e.target.value, el = all.find((x) => x.id === v); if (el) { add([el]); setWho(''); } else setWho(v); }} /><datalist id="gv-els">{all.slice(0, 600).map((x) => <option key={`${x.type}${x.id}`} value={x.id}>{x.type}</option>)}</datalist></div>
          {selected.length > 0 && <button className="btn small" onClick={() => add(selected)}>{selected.length === 1 ? `+ ${selected[0].id}` : `+ ${selected.length} ${tr('selected')}`}</button>}
          <div className="gv-cmp"><b>{tr('Compare with')}</b>
            {others.map((o, j) => <label key={o.id}><input type="checkbox" checked={!off.includes(o.id)} onChange={() => setOff((x) => (x.includes(o.id) ? x.filter((y) => y !== o.id) : [...x, o.id]))} /><svg width="22" height="6" aria-hidden="true"><line x2="22" y1="3" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray={DASH[(shown.indexOf(o) + 1 || j + 1) % DASH.length]} /></svg><span>{o.name}</span></label>)}
            <button className="btn small" onClick={onKeep} title={tr('Keeps this run; change the model, run again, and both are drawn')}>{kept ? tr('Keep this run instead') : tr('Keep this run to compare')}</button>
          </div>
          <button className="linkish small" onClick={csv} disabled={!items.length}>{tr('Export CSV')}</button>
        </>}
      </aside>
      <div className="gv-main">
        {tab === 'devices' ? <HistoryView net={net} result={result} nodes={items.filter((i) => i.ref.type === 'node').map((i) => i.ref.id)} tNow={tNow} />
          : !charts.length ? <div className="empty">{tr('Click elements on the drawing, or add them at the left.')}</div>
            : <Fill>{(h) => { const last = 40, each = Math.max(66, (h - last - 6) / charts.length); return charts.map((c, i) => {
              // while the surge plays, each history is drawn up to the present moment (the full curve holds the axes)
              const nNow = t.findIndex((v) => v > tNow), n = building && nNow > 0 ? Math.max(2, nNow) : t.length;
              const series = n < t.length ? [...c.series.map((q) => (q.x === t ? { ...q, x: Array.prototype.slice.call(q.x, 0, n), y: Array.prototype.slice.call(q.y, 0, n) } : q)), ...c.series.filter((q) => q.x === t).map((q) => ({ ...q, name: q.name + ' ·', scaleOnly: true }))] : c.series;
              const end = i === charts.length - 1;
              return <div key={c.title + c.unit} className="gv-ch"><Chart series={series} xLabel={tr('Time (s)')} yLabel={`${tr(c.title)} (${c.unit})`} yUnit={c.unit} xUnit="s" vLine={tNow} height={each + (end ? last - 10 : 0)} noLegend bare={!end} xRange={[0, tEnd]} cursorX={cur} onHoverX={setCur} zoomX={zoom} onZoom={setZoom} /></div>;
            }); }}</Fill>}
      </div>
    </div>
  );
}
