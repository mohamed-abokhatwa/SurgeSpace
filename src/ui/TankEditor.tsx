// One form for a tank, whatever it is used for: its levels, its size, the pipe that fills it and what happens when it is full. The day of
// operation and the surge run read the same values. All levels are levels above sea, as they stand on a drawing.
import type { NetNode, Network, StorageTank, TankInlet, ValveLaw } from '../engine/types';
import { defaultTank, tankBase, tankProblems, tankVolume } from '../engine/tanks';
import { tr } from '../app/i18n';
import { fmtQ, useUnits } from '../app/units';
import { isAssumed } from '../app/guess';
import { QNum } from './Properties';
import { Group } from './PropGroup';
import { PairsField } from './ValveEditors';

export function TankForm({ n, net, set }: { n: NetNode; net: Network; set: (p: Partial<NetNode>) => void }) {
  const units = useUnits(), s = n.storage ?? defaultTank(n), base = tankBase(n), at = (l: number) => base + l, r3 = (x: number) => Math.round(x * 1000) / 1000;
  const put = (p: Partial<StorageTank>) => { const next = { ...s, ...p }; set({ storage: next, head: r3((next.base ?? n.elev) + next.initLevel) }); };
  const pipes = net.pipes.filter((p) => p.from === n.id || p.to === n.id), other = (id: string) => { const p = pipes.find((x) => x.id === id); return p ? (p.from === n.id ? p.to : p.from) : ''; };
  const inlet = s.inlet, putIn = (p: Partial<TankInlet> | null) => put({ inlet: p === null ? undefined : { pipe: inlet?.pipe ?? pipes[0]?.id ?? '', ...inlet, ...p } }), f = inlet?.float;
  const shape = s.volumeCurve?.length ? 'table' : 'round', size = tankVolume(s, s.maxLevel) - tankVolume(s, 0), use = tankVolume(s, s.maxLevel) - tankVolume(s, s.minLevel), lv = (x: number) => fmtQ(x, 'elevation', 2, units);
  /** Moves the bottom; the other levels stay where they are when the tank stands above its pipe, and move along when it does not. */
  const bottom = (z: number) => { if (s.base === undefined) { set({ elev: z, storage: s, head: r3(z + s.initLevel) }); return; } const d = base - z, sh = (x: number) => r3(x + d); put({ base: z, initLevel: sh(s.initLevel), minLevel: Math.max(0, sh(s.minLevel)), maxLevel: sh(s.maxLevel), ...(inlet ? { inlet: { ...inlet, ...(inlet.top !== undefined ? { top: sh(inlet.top) } : {}), ...(f ? { float: { ...f, start: sh(f.start), closed: sh(f.closed) } } : {}) } } : {}) }); };
  const wrong = tankProblems(n, net);
  return (
    <div className="tank-form">
      <Group title={tr('Tank')}>
        <TankSketch s={s} base={base} fills={inlet ? (pipes.some((p) => p.id === inlet.pipe) ? inlet.pipe : undefined) : undefined} q={lv} />
        {wrong.map((w) => <p className="hint warn" key={w}>{tr(w)}</p>)}
        <div className="grid2">
          <QNum label={tr('Highest (overflow)')} q="elevation" value={at(s.maxLevel)} digits={2} onChange={(v) => v !== undefined && put({ maxLevel: r3(v - base) })} />
          <QNum label={tr('Water at the start')} q="elevation" assumed={isAssumed(n, 'head')} value={at(s.initLevel)} digits={2} onChange={(v) => v !== undefined && put({ initLevel: r3(v - base) })} />
          <QNum label={tr('Lowest in operation')} q="elevation" value={at(s.minLevel)} digits={2} onChange={(v) => v !== undefined && put({ minLevel: r3(v - base) })} />
          <QNum label={tr('Bottom')} q="elevation" value={base} digits={2} onChange={(v) => v !== undefined && bottom(v)} />
        </div>
        <label className="field wide"><span>{tr('Shape')}</span><select value={shape} onChange={(e) => put({ volumeCurve: e.target.value === 'table' ? [0, s.maxLevel / 2, s.maxLevel].map((l) => [r3(l), r3(tankVolume(s, l) - tankVolume(s, 0))] as [number, number]) : undefined, minVolume: undefined })}><option value="round">{tr('Same area at every level')}</option><option value="table">{tr('Table of levels and volumes')}</option></select></label>
        {shape === 'round' ? <div className="grid2">
          <QNum label={tr('Inside diameter')} q="length" assumed={isAssumed(n, 'storage')} value={s.diameter} digits={2} onChange={(v) => v !== undefined && v > 0 && put({ diameter: v, minVolume: undefined })} />
          <QNum label={tr('or plan area')} q="area" value={(Math.PI / 4) * s.diameter ** 2} digits={2} onChange={(v) => v !== undefined && v > 0 && put({ diameter: Math.round(Math.sqrt((4 * v) / Math.PI) * 1e5) / 1e5, minVolume: undefined })} />
        </div> : <PairsField label="Height above the bottom (m), volume (m³)" value={s.volumeCurve} onChange={(t) => put({ volumeCurve: t })} rows={5} />}
        <p className="hint">{tr('Volume')} <b>{fmtQ(size, 'volume', 0, units)}</b>, {tr('of which between the lowest and highest level')} <b>{fmtQ(use, 'volume', 0, units)}</b>.</p>
      </Group>
      <Group title={tr('Filling')}>
        <label className="field wide"><span>{tr('Pipe that fills the tank')}</span><select value={inlet?.pipe ?? ''} onChange={(e) => (e.target.value ? putIn({ pipe: e.target.value }) : putIn(null))}>
          <option value="">{tr('None: every pipe fills and empties it')}</option>
          {pipes.map((p) => <option key={p.id} value={p.id}>{p.id} ({tr('from')} {other(p.id)})</option>)}
          {inlet && !pipes.some((p) => p.id === inlet.pipe) && <option value={inlet.pipe}>{inlet.pipe}?</option>}
        </select></label>
        {!pipes.length && <p className="hint">{tr('Connect the pipes first. A second pipe can then be chosen here as the one that fills the tank.')}</p>}
        {inlet && <>
          <label className="field wide"><span>{tr('It ends')}</span><select value={inlet.top === undefined ? 'low' : 'top'} onChange={(e) => putIn({ top: e.target.value === 'top' ? r3(Math.min(s.maxLevel, Math.max(s.initLevel + 0.3, s.maxLevel - 0.3))) : undefined })}><option value="low">{tr('in the water')}</option><option value="top">{tr('above the water, and falls into the tank')}</option></select></label>
          {inlet.top !== undefined && <QNum label={tr('Level of the pipe end (its highest point)')} q="elevation" value={at(inlet.top)} digits={2} onChange={(v) => v !== undefined && putIn({ top: r3(v - base) })} />}
          <label className="row dev-check"><input type="checkbox" checked={!!f} onChange={(e) => putIn({ float: e.target.checked ? { start: r3(Math.max(s.maxLevel - 1, (s.minLevel + s.maxLevel) / 2)), closed: r3(s.maxLevel - 0.1), diameter: pipes.find((p) => p.id === inlet.pipe)?.diameter, kOpen: 5, law: 'area' } : undefined })} /> {tr('Float (altitude) valve that closes as the tank fills')}</label>
          {f && <div className="grid2">
            <QNum label={tr('Starts to close at')} q="elevation" value={at(f.start)} digits={2} onChange={(v) => v !== undefined && putIn({ float: { ...f, start: r3(v - base) } })} />
            <QNum label={tr('Shut at')} q="elevation" value={at(f.closed)} digits={2} onChange={(v) => v !== undefined && putIn({ float: { ...f, closed: r3(v - base) } })} />
            <QNum label={tr('Valve size')} q="diameter" value={f.diameter} digits={0} onChange={(v) => v !== undefined && v > 0 && putIn({ float: { ...f, diameter: v } })} />
            <label className="field"><span>{tr('Loss coefficient, fully open')}</span><input type="number" step="any" min={0} value={f.kOpen ?? 1} onChange={(e) => putIn({ float: { ...f, kOpen: Math.max(0, Number(e.target.value) || 0) } })} /></label>
            <label className="field"><span>{tr('Valve type')}</span><select value={f.law ?? 'area'} onChange={(e) => putIn({ float: { ...f, law: e.target.value as ValveLaw } })}>{(['area', 'butterfly', 'ball', 'globe', 'gate', 'needle'] as const).map((k) => <option key={k} value={k}>{tr(k === 'area' ? 'Linear area' : k[0].toUpperCase() + k.slice(1))}</option>)}</select></label>
          </div>}
          <p className="hint">{tr('No water comes back through this pipe, and no pressure wave passes between it and the other pipes. Use it when the tank has one pipe in and another out.')}</p>
        </>}
        <QNum label={tr('Water coming in from elsewhere')} q="flow" value={s.inflow ?? 0} onChange={(v) => put({ inflow: v || undefined })} />
      </Group>
      <Group title={tr('When it is full')} open={!!s.overflow || !!s.weir}>
        <label className="field wide"><span>{tr('In a day of operation')}</span><select value={s.overflow ? 'spill' : 'shut'} onChange={(e) => put({ overflow: e.target.value === 'spill' || undefined })}><option value="shut">{tr('its valve lets in only what leaves')}</option><option value="spill">{tr('it overflows')}</option></select></label>
        <label className="row dev-check"><input type="checkbox" checked={!!s.weir} onChange={(e) => put({ weir: e.target.checked ? { coefficient: 1.8, length: r3(Math.min(2, Math.PI * Math.max(s.diameter, 0.3))) } : undefined })} /> {tr('Overflow weir: the water stands above it while it spills')}</label>
        {s.weir && <div className="grid2"><QNum label={tr('Weir length')} q="length" value={s.weir.length} digits={2} onChange={(v) => v !== undefined && v > 0 && put({ weir: { ...s.weir!, length: v } })} /><label className="field"><span>{tr('Weir coefficient')}</span><input type="number" step="any" min={0} value={s.weir.coefficient} onChange={(e) => put({ weir: { ...s.weir!, coefficient: Math.max(0.1, Number(e.target.value) || 1.8) } })} /></label></div>}
        <p className="hint">{tr('In a surge run a full tank always overflows: valves at tanks are too slow to follow it. An empty one lets air follow the water into its pipe.')}</p>
      </Group>
    </div>
  );
}

function TankSketch({ s, base, fills, q }: { s: StorageTank; base: number; fills?: string; q: (x: number) => string }) {
  const h = 150, y0 = 22, x0 = 46, w = 108, i = s.inlet, f = i?.float, hi = Math.max(s.maxLevel, i?.top ?? 0, f?.closed ?? 0, 0.01), Y = (l: number) => y0 + (h * (hi - Math.max(0, Math.min(hi, l)))) / hi, wl = Y(s.initLevel);
  const marks = [{ l: s.maxLevel, t: tr('Overflow') }, ...(i?.top !== undefined ? [{ l: i.top, t: tr('Pipe end') }] : []), ...(f ? [{ l: f.closed, t: tr('Valve shut') }, { l: f.start, t: tr('Starts to close') }] : []), { l: s.initLevel, t: tr('Water') }, { l: s.minLevel, t: tr('Lowest level') }, { l: 0, t: tr('Bottom') }].sort((a, b) => b.l - a.l);
  const ys = marks.map((m) => Y(m.l)); for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k], ys[k - 1] + 15); for (let k = ys.length - 1, lim = y0 + h + 6; k >= 0; k--, lim = ys[k + 1] - 15) ys[k] = Math.min(ys[k], lim);
  const top = i?.top !== undefined ? Y(i.top) : y0 + h - 14;
  return (
    <svg className="dip-svg tank-svg" viewBox="0 0 352 200" role="img" aria-label={tr('The tank and its levels')}>
      <rect x={x0} y={wl} width={w} height={Math.max(0, y0 + h - wl)} className="w" />
      <line x1={x0} x2={x0 + w} y1={Y(s.minLevel)} y2={Y(s.minLevel)} className="d" />
      {i && <path d={i.top !== undefined ? `M12 ${y0 + h + 14}V${top}H${x0 + 14}` : `M4 ${top}H${x0}`} className="pipe" />}
      <path d={`M${x0 + w} ${y0 + h - 14}h16`} className="pipe" />
      <path d={`M${x0} ${y0 - 6}V${y0 + h}H${x0 + w}V${y0 - 6}`} className="wall" />
      {i?.top !== undefined && s.initLevel < i.top && <path d={`M${x0 + 14} ${top + 3}V${wl}`} className="fall" />}
      {f && <path d={`M${x0 - 27} ${top - 6}l14 12v-12l-14 12z`} className="valve" />}
      {i && <text x={2} y={top - 11} className="n">{fills ?? '?'}</text>}
      {marks.map((m, k) => <g key={m.t}><path d={`M${x0 + w + 3} ${Y(m.l)}L188 ${ys[k]}h5`} className="l" /><text x={196} y={ys[k] + 4}>{m.t} <tspan className="n">{q(base + m.l)}</tspan></text></g>)}
    </svg>
  );
}
