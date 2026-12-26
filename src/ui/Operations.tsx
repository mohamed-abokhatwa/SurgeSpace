// Operations: what happens during the run. Any number of operations, each with its own pumps or valves and
// timing (e.g. trip pump 1 at 1 s, trip pump 2 at 4 s, close the line valve over 30 s from 10 s).
import type { Network, TransientEvent, EventKind } from '../engine/types';
import { PairsField } from './ValveEditors';
import { valveKind, EL } from '../app/elements';
import { tr } from '../app/i18n';
import { ElIcon } from './Icons';
import { pumpRatedQ, pumpTorqueQuadratic } from '../engine/hydraulics';

type SetNet = (f: (n: Network) => Network, label?: string) => void;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

const KINDS: { kind: EventKind; mode?: string; label: string; hint: string }[] = [
  { kind: 'pumpTrip', mode: 'trip', label: 'Pump power failure', hint: 'Power is lost; the pump runs down on its inertia.' },
  { kind: 'pumpTrip', mode: 'ramp', label: 'Pump controlled stop', hint: 'A drive (VFD / soft starter) brings the speed down to zero over the ramp time.' },
  { kind: 'pumpTrip', mode: 'start', label: 'Pump start-up', hint: 'Off in the steady state; speed rises to full over the ramp time.' },
  { kind: 'pumpTrip', mode: 'speed', label: 'Pump speed law', hint: 'The drive follows a table of time and speed: any stop, start or change of speed of a running pump.' },
  { kind: 'pumpTrip', mode: 'torque', label: 'Pump torque law', hint: 'The drive gives a table of torque; the speed follows from it, the pump and its inertia.' },
  { kind: 'valveClose', label: 'Valve closing', hint: 'Valve moves towards its final stroke, by stroke time and law or by an operating curve.' },
  { kind: 'valveOpen', label: 'Valve opening', hint: 'Valve opens from its steady stroke.' },
  { kind: 'valveClose', mode: 'rejection', label: 'Turbine load rejection', hint: 'The generator disconnects: the runner speeds up while the governor closes the wicket gates over the stroke time.' },
  { kind: 'valveOpen', mode: 'acceptance', label: 'Turbine load acceptance', hint: 'The governor opens the wicket gates to take load; the unit stays synchronised to the grid.' },
];
/** Torque of a pump at its rated duty, N·m. */
const ratedTorque = (net: Network, id?: string) => { const p = net.pumps.find((x) => x.id === id); if (!p) return 1000; const t = pumpTorqueQuadratic(p), q = pumpRatedQ(p); return Math.round(t.ta + t.tb * q + t.tc * q * q); };
const keyOf = (e: TransientEvent) => (e.kind === 'pumpTrip' ? `pumpTrip:${e.pumpMode ?? 'trip'}` : e.turbineOp ? `${e.kind}:${e.turbineOp}` : e.kind);

/** Where a pressure switch usually sits: the discharge of the first running pump. */
const startNode = (net: Network, ev: TransientEvent) => (ev.kind === 'pumpTrip' ? net.pumps.find((p) => ev.targets.includes(p.id))?.to : net.valves.find((v) => ev.targets.includes(v.id))?.to) ?? net.pumps[0]?.to ?? net.nodes[0]?.id ?? '';

function OperationCard({ net, ev, index, onChange, onRemove }: { net: Network; ev: TransientEvent; index: number; onChange: (e: TransientEvent) => void; onRemove?: () => void }) {
  const set = (p: Partial<TransientEvent>) => onChange({ ...ev, ...p });
  const isPump = ev.kind === 'pumpTrip';
  const cands = isPump ? net.pumps.map((p) => ({ id: p.id, sub: 'pump' })) : net.valves.filter((v) => !v.orifice && (ev.turbineOp ? !!v.turbine : true)).map((v) => ({ id: v.id, sub: EL[valveKind(v)].short }));
  const k = KINDS.find((x) => `${x.kind}${x.mode ? ':' + x.mode : ''}` === keyOf(ev));
  return (
    <div className="op-card psheet">
      <div className="op-head">
        <span className="op-num">{index + 1}</span>
        <select value={keyOf(ev)} onChange={(e) => {
          const [kind, mode] = e.target.value.split(':') as [EventKind, string | undefined];
          const pump = kind === 'pumpTrip';
          const turb = mode === 'rejection' || mode === 'acceptance' ? (mode as 'rejection' | 'acceptance') : undefined;
          const targets = pump === isPump && !!turb === !!ev.turbineOp ? ev.targets : pump ? net.pumps.filter((p) => p.on).map((p) => p.id) : turb ? net.valves.filter((v) => v.turbine).map((v) => v.id) : net.valves.filter((v) => !v.turbine).slice(0, 1).map((v) => v.id);
          set({ kind, pumpMode: pump ? (mode as TransientEvent['pumpMode']) : undefined, torque: mode === 'torque' ? ev.torque ?? [[0, ratedTorque(net, targets[0])], [10, 0]] : undefined, turbineOp: turb, targets, duration: ev.duration ?? 5, curve: mode === 'speed' ? [[0, 1], [20, 0]] : pump || isPump ? undefined : ev.curve, finalOpening: turb === 'rejection' ? 0 : turb === 'acceptance' ? 1 : ev.finalOpening });
        }}>
          {KINDS.map((x) => <option key={x.label} value={`${x.kind}${x.mode ? ':' + x.mode : ''}`}>{tr(x.label)}</option>)}
        </select>
        {onRemove && <button className="btn ghost small" onClick={onRemove} aria-label={tr('Remove')} title={tr('Remove')}>×</button>}
      </div>
      {k && <p className="op-say">{tr(k.hint)}</p>}
      <div className="op-pick"><span>{tr(isPump ? 'Pumps' : 'Valves')}</span>
      <div className="chips">
        {cands.map((c) => {
          const on = ev.targets.includes(c.id);
          return <button key={c.id} className={`chip ${on ? 'on' : ''}`} onClick={() => set({ targets: on ? ev.targets.filter((x) => x !== c.id) : [...ev.targets, c.id] })}>{c.id} {c.sub !== 'pump' && <em>{c.sub}</em>}</button>;
        })}
        {!cands.length && <span className="muted small">{tr(isPump ? 'No pumps in the model yet.' : 'No valves in the model yet.')}</span>}
      </div></div>
      <div className="grid2">
        <label className="field"><span>{tr('Starts at')} <em className="unit">s</em></span><input type="number" step="0.1" value={ev.start} onChange={(e) => set({ start: num(e.target.value) || 0 })} /></label>
        {isPump && (ev.pumpMode === 'ramp' || ev.pumpMode === 'start') && <label className="field"><span>{tr('Ramp time')} <em className="unit">s</em></span><input type="number" step="0.5" value={ev.duration ?? 5} onChange={(e) => set({ duration: num(e.target.value) || 0 })} /></label>}
        {isPump && (() => { const g = net.pumps.filter((p) => p.group && p.group.units > 1 && ev.targets.includes(p.id)), top = Math.max(0, ...g.map((p) => p.group!.running ?? p.group!.units)); return g.length > 0 && ev.pumpMode !== 'start' && <label className="field"><span>{tr('Pumps of the group')}</span><select value={ev.units ?? ''} onChange={(e) => set({ units: e.target.value ? Number(e.target.value) : undefined })}><option value="">{tr('All that run')}</option>{Array.from({ length: top - 1 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>; })()}
        {!isPump && (
          <label className="field"><span>{tr('Movement')}</span>
            <select value={ev.curve ? 'curve' : 'stroke'} onChange={(e) => set({ curve: e.target.value === 'curve' ? [[0, ev.kind === 'valveClose' ? 1 : 0], [(ev.duration ?? 5) / 2, 0.2], [ev.duration ?? 5, ev.finalOpening ?? (ev.kind === 'valveClose' ? 0 : 1)]] : undefined })}>
              <option value="stroke">{tr('Stroke time')}</option>
              <option value="curve">{tr('Table over time')}</option>
            </select>
          </label>
        )}
        <label className="field"><span>{tr('Started by')}</span>
          <select value={ev.when ? (ev.when.below !== undefined ? 'below' : 'above') : 'time'} onChange={(e) => { const m = e.target.value; const node = ev.when?.node ?? startNode(net, ev), p = ev.when?.above ?? ev.when?.below ?? 50; set({ when: m === 'time' ? undefined : { node, delay: ev.when?.delay ?? 0, ...(m === 'above' ? { above: p } : { below: p }) } }); }}>
            <option value="time">{tr('The clock')}</option><option value="above">{tr('Pressure rising to')}</option><option value="below">{tr('Pressure falling to')}</option>
          </select></label>
        {ev.when && <label className="field"><span>{tr('Pressure')} <em className="unit">m</em></span><input type="number" step="1" value={ev.when.above ?? ev.when.below ?? 0} onChange={(e) => { const v = num(e.target.value) || 0, w = ev.when!; set({ when: { ...w, ...(w.below !== undefined ? { below: v } : { above: v }) } }); }} /></label>}
        {ev.when && <label className="field"><span>{tr('Measured at')}</span><input list="op-nodes" value={ev.when.node} onChange={(e) => set({ when: { ...ev.when!, node: e.target.value } })} aria-invalid={!net.nodes.some((n) => n.id === ev.when!.node)} /></label>}
        {ev.when && <label className="field"><span>{tr('Delay after that')} <em className="unit">s</em></span><input type="number" step="1" min={0} value={ev.when.delay ?? 0} onChange={(e) => set({ when: { ...ev.when!, delay: Math.max(0, num(e.target.value) || 0) } })} /></label>}
        {ev.kind === 'valveClose' && !ev.turbineOp && <label className="field"><span>{tr('Pause at upstream pressure')} <em className="unit">m</em></span><input type="number" step="1" value={ev.hold ?? ''} placeholder={tr('no pilot')} title={tr('A pressure-limiting pilot: the valve stops closing while the pressure in front of it is at or above this value.')} onChange={(e) => set({ hold: e.target.value === '' ? undefined : num(e.target.value) })} /></label>}
        {!isPump && !ev.curve && <label className="field"><span>{tr('Stroke time')} <em className="unit">s</em></span><input type="number" step="0.1" value={ev.duration ?? 5} onChange={(e) => set({ duration: num(e.target.value) || 0 })} /></label>}
        {!isPump && !ev.curve && <label className="field"><span>{tr('Final stroke')} <em className="unit">0–1</em></span><input type="number" step="0.05" min={0} max={1} value={ev.finalOpening ?? (ev.kind === 'valveClose' ? 0 : 1)} onChange={(e) => set({ finalOpening: num(e.target.value) })} /></label>}
        {!isPump && !ev.curve && (
          <label className="field"><span>{tr('Stroke law')}</span>
            <select value={ev.exponent ?? 1} onChange={(e) => set({ exponent: num(e.target.value) })}>
              <option value={0.5}>{tr('Fast at first')}</option>
              <option value={1}>{tr('Even')}</option>
              <option value={2}>{tr('Slow at the end')}</option>
              <option value={3}>{tr('Very slow at the end')}</option>
            </select>
          </label>
        )}
      </div>
      {ev.when && <datalist id="op-nodes">{net.nodes.slice(0, 3000).map((n) => <option key={n.id} value={n.id} />)}</datalist>}
      {ev.pumpMode === 'speed' && <PairsField label="Time from start (s), speed / rated speed" value={ev.curve} onChange={(c) => set({ curve: c.length ? c : ev.curve })} rows={5} />}
      {ev.pumpMode === 'torque' && <PairsField label="Time from start (s), torque of the motor of one pump (N·m)" value={ev.torque} onChange={(c) => set({ torque: c.length ? c : ev.torque })} rows={5} />}
      {!isPump && ev.curve && <PairsField key={ev.curve.length} label="Time from start (s), stroke (0 shut – 1 open)" value={ev.curve} onChange={(c) => set({ curve: c.length >= 2 ? c : ev.curve })} rows={6} />}
    </div>
  );
}

export function OperationsPanel({ net, setNet }: { net: Network; setNet: SetNet }) {
  const list: TransientEvent[] = [net.event, ...(net.extraEvents ?? [])];
  const hasMain = net.event.kind !== 'none';
  const write = (evs: TransientEvent[]) => setNet((n) => {
    const real = evs.filter((e) => e.kind !== 'none');
    return { ...n, event: real[0] ?? { kind: 'none', targets: [], start: 1 }, extraEvents: real.slice(1) };
  }, 'Edit operations');
  const shown = hasMain ? list : list.slice(1);
  const add = (kind: EventKind) => write([...shown, kind === 'pumpTrip'
    ? { kind, pumpMode: 'trip', targets: net.pumps.filter((p) => p.on).map((p) => p.id).slice(0, 1), start: 1 }
    : { kind, targets: net.valves.filter((v) => !v.orifice && !v.turbine).slice(0, 1).map((v) => v.id), start: 1, duration: 10, exponent: 1, finalOpening: kind === 'valveClose' ? 0 : 1 }]);
  // timeline sketch
  const T = Math.max(net.settings.duration, 1);
  return (
    <div className="ops">
      <p className="ops-say">{tr('What happens during the run. Several operations of one pump or valve follow each other in time: stop, then start again.')}</p>
      {shown.length === 0 && <div className="empty small" style={{ padding: 16 }}>{tr('No operations: the run checks the steady state only.')}</div>}
      {shown.map((ev, i) => (
        <OperationCard key={i} net={net} ev={ev} index={i} onChange={(e) => write(shown.map((x, k) => (k === i ? e : x)))} onRemove={() => write(shown.filter((_, k) => k !== i))} />
      ))}
      <div className="op-add" role="group" aria-label={tr('Add an operation')}>
        <button type="button" onClick={() => add('pumpTrip')} disabled={!net.pumps.length} title={net.pumps.length ? tr('Add a pump operation') : tr('No pumps in the model yet.')}><ElIcon kind="pump" size={20} />+ {tr('Pump')}</button>
        <button type="button" onClick={() => add('valveClose')} disabled={!net.valves.some((v) => !v.turbine)} title={net.valves.some((v) => !v.turbine) ? tr('Add a valve operation') : tr('No valves in the model yet.')}><ElIcon kind="lineValve" size={20} />+ {tr('Valve')}</button>
        <button type="button" onClick={() => write([...shown, { kind: 'valveClose', turbineOp: 'rejection', targets: net.valves.filter((v) => v.turbine).map((v) => v.id), start: 1, duration: 8, exponent: 1, finalOpening: 0 }])} disabled={!net.valves.some((v) => v.turbine)} title={net.valves.some((v) => v.turbine) ? tr('Add a turbine operation') : tr('No turbine in the model yet.')}><ElIcon kind="turbine" size={20} />+ {tr('Turbine')}</button>
      </div>
      {shown.length > 0 && (
        <div className="op-timeline" aria-label="Operations timeline">
          {shown.map((ev, i) => {
            const len = ev.kind === 'pumpTrip' ? ((ev.pumpMode ?? 'trip') === 'trip' ? 0 : ev.curve ? Math.max(...ev.curve.map((c) => c[0])) : ev.torque ? Math.max(...ev.torque.map((c) => c[0])) : ev.duration ?? 0) : ev.curve ? Math.max(...ev.curve.map((c) => c[0])) : ev.duration ?? 0;
            return (
              <div key={i} className="op-row">
                <span className="op-num small">{i + 1}</span>
                <div className="op-track">
                  <div className="op-bar" style={{ left: `${(ev.start / T) * 100}%`, width: `${Math.max(0.8, (len / T) * 100)}%` }} title={`${ev.start} s → ${(ev.start + len).toFixed(1)} s`} />
                </div>
              </div>
            );
          })}
          <div className="op-axis"><span>0 s</span><span>{(T / 2).toFixed(0)} s</span><span>{T} s</span></div>
        </div>
      )}
      <div className="psheet">
        <label className="field"><span>{tr(net.settings.runLength === 'fixed' ? 'Run length' : 'Run at least')} <em className="unit">s</em></span><input type="number" value={net.settings.duration} onChange={(e) => setNet((n) => ({ ...n, settings: { ...n.settings, duration: Math.max(num(e.target.value) || 1, 0.1) } }))} /></label>
      </div>
    </div>
  );
}
