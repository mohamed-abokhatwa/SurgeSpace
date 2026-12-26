// Properties panel: everything about the selected element(s), in display units, with results after a run.
// Several pipes selected → bulk edit. Identity (rename), location, data, devices, check valves and results.
import { useEffect, useState, type ReactNode } from 'react';
import type { TransientResult } from '../engine/transient';
import { area, type Network, type NetNode, type Pipe, type Pump, type Valve } from '../engine/types';
import { dutyIndex, estimateInertia, pumpRatedQ } from '../engine/hydraulics';
import { DEFAULT_MOTOR_CURVE } from '../engine/devices';
import { turbineK, turbineSpeeds } from '../engine/results';
import { DeviceEditors, DeviceDatalists } from './DeviceEditors';
import { CheckValveEditor, PairsField, ValveLinkEditor } from './ValveEditors';
import { CurveEditor } from './CurveEditor';
import { EL, nodeDevices, nodeKind, valveKind } from '../app/elements';
import { dutyCurve, isAssumed } from '../app/guess';
import { matchName, pipeLengthFromDrawing, renameElement, reversePipe, type ElRef } from '../app/edit';
import { fmtQ, unitOf, useUnits, type Quantity } from '../app/units';
import { DEFAULT_FLUID, PIPE_MATERIALS, typicalWall, waveSpeed } from '../app/catalogues';
import { ElIcon } from './Icons';
import { tr } from '../app/i18n';
import { FIELDS, applyFields, type ElType } from '../app/schema';
import { anyOff } from '../engine/active';
import { setUse, toDryPump, toSubmersible } from '../app/edit';
import { defaultTank, tankBase } from '../engine/tanks';
import { TankForm } from './TankEditor';
import { FRICTION, materialRough } from '../app/friction';

type SetNet = (f: (n: Network) => Network, label?: string) => void;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
/** no "-0" when a value rounds to zero */
const nz = (x: number) => (Math.abs(x) < 0.5 ? 0 : x);

/** Number field in display units; the model value is SI. */
export function QNum({ label, q, value, onChange, digits = 3, step, placeholder, disabled, assumed }: { assumed?: boolean; label: string; q: Quantity; value: number | undefined; onChange: (v: number | undefined) => void; digits?: number; step?: number; placeholder?: string; disabled?: boolean }) {
  const units = useUnits();
  const { f, u } = unitOf(q, units);
  const shown = value === undefined || !Number.isFinite(value) ? '' : String(+(value * f).toFixed(digits));
  const [txt, setTxt] = useState(shown);
  useEffect(() => setTxt(shown), [shown]);
  return (
    <label className={`field ${assumed ? 'assumed' : ''}`}><span>{label}{u ? <em className="unit"> {u}</em> : null}{assumed && <i className="as-dot" title={tr('Assumed value: enter the real one')} />}</span>
      <input type="number" step={step ?? 'any'} value={txt} placeholder={placeholder} disabled={disabled}
        onChange={(e) => { setTxt(e.target.value); const v = num(e.target.value); onChange(Number.isFinite(v) ? v / f : undefined); }} />
    </label>
  );
}
export function Group({ title, children, right, open = true }: { title: string; children: ReactNode; right?: ReactNode; open?: boolean }) {
  return (
    <details className="pgroup" open={open}>
      <summary><span>{title}</span>{right}</summary>
      <div className="pgroup-body">{children}</div>
    </details>
  );
}
/** Is this element part of the case being edited? */
export function UseSwitch({ net, setNet, refs }: { net: Network; setNet: SetNet; refs: ElRef[] }) {
  const has = new Set(refs.map((r) => `${r.type}:${r.id}`)), all = [...net.nodes.map((x) => ({ k: `node:${x.id}`, off: x.off })), ...net.pipes.map((x) => ({ k: `pipe:${x.id}`, off: x.off })), ...net.pumps.map((x) => ({ k: `pump:${x.id}`, off: x.off })), ...net.valves.map((x) => ({ k: `valve:${x.id}`, off: x.off }))].filter((x) => has.has(x.k)), on = all.filter((x) => !x.off).length;
  const one = refs.length === 1 && refs[0].type !== 'node' ? [...net.pipes, ...net.pumps, ...net.valves].find((l) => l.id === refs[0].id) : undefined, dead = one && !one.off ? [one.from, one.to].filter((id) => net.nodes.find((n) => n.id === id)?.off) : [];
  return <>
    <label className="row dev-check use-switch"><input type="checkbox" checked={on === all.length} ref={(e) => { if (e) e.indeterminate = on > 0 && on < all.length; }} onChange={(e) => setNet((n) => setUse(n, refs, e.target.checked), e.target.checked ? 'Put in use' : 'Take out of use')} /> {tr('In use')}{net.cases && net.cases.length > 1 ? ` ${tr('in this scenario')}` : ''}</label>
    {on < all.length && <p className="hint">{tr('Out of use: it stays on the drawing, and nothing is calculated with it. Its pipes go with a node.')}</p>}
    {dead.length > 0 && <p className="hint warn">{tr('It is out of use, because its end is')}: {dead.join(', ')}.</p>}
  </>;
}
function IdField({ id, type, net, setNet, onRenamed }: { id: string; type: ElRef['type']; net: Network; setNet: SetNet; onRenamed: (id: string) => void }) {
  const [v, setV] = useState(id);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setV(id); setErr(null); }, [id]);
  const commit = () => {
    if (v === id) return;
    const r = renameElement(net, type, id, v);
    if (!r.ok) { setErr(r.error ?? 'Not allowed'); return; }
    setErr(null);
    setNet(() => r.net, 'Rename');
    onRenamed(v.trim());
  };
  return (
    <label className="field"><span>ID</span>
      <input value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} aria-invalid={!!err} />
      {err && <small className="bad">{err}</small>}
    </label>
  );
}
const Stat = ({ v, l }: { v: string; l: string }) => <div className="stat"><b>{v}</b><span>{l}</span></div>;

/** The head of the Properties panel: the element's icon, name, type and its key figures at a glance. */
function Hero({ kind, id, sub, chips, warn }: { kind: Parameters<typeof ElIcon>[0]['kind']; id: string; sub: string; chips: [string, string][]; warn?: string }) {
  return (
    <div className="props-hero">
      <div className="ph-top">
        <span className="ph-icon"><ElIcon kind={kind} size={26} /></span>
        <div className="ph-name"><b>{id}</b><span>{sub}</span></div>
      </div>
      {chips.length > 0 && <div className="ph-chips">{chips.map(([l, v]) => <div key={l} className="ph-chip"><span>{l}</span><b>{v}</b></div>)}</div>}
      {warn && <div className="ph-warn" role="alert">{warn}</div>}
    </div>
  );
}

/** Three-point pump curve from a duty point: shut-off 133 % of the duty head, run-out at 150 % flow. */
function DutyQuick({ fQ, fH, onMake }: { fQ: { f: number; u: string }; fH: { f: number; u: string }; onMake: (q: number, h: number) => void }) {
  const [q, setQ] = useState(''), [h, setH] = useState('');
  const ok = Number(q) > 0 && Number(h) > 0;
  return (
    <div className="duty-quick">
      <span className="dq-l">The flow and head the pump is bought for</span>
      <label className="field"><span>Flow <em className="unit">{fQ.u}</em></span><input type="number" value={q} onChange={(e) => setQ(e.target.value)} placeholder="duty" /></label>
      <label className="field"><span>Head <em className="unit">{fH.u}</em></span><input type="number" value={h} onChange={(e) => setH(e.target.value)} placeholder="duty" /></label>
      <button type="button" className="btn small primary" disabled={!ok} onClick={() => { onMake(Number(q) / fQ.f, Number(h) / fH.f); setQ(''); setH(''); }}>Make the curve</button>
    </div>
  );
}

type PropsOf = Parameters<typeof PropertiesOf>[0];
export function Properties(p: PropsOf) {
  const { net, selected } = p, shown = selected.length > 0 && ((net.cases?.length ?? 0) > 1 || anyOff(net));
  return <>{shown && <div className="use-bar"><UseSwitch net={net} setNet={p.setNet} refs={selected} /></div>}<PropertiesOf {...p} /></>;
}
function PropertiesOf({ net, setNet, selected, result, onSelect, overview, fails = 0, stale = false, onStep }: { overview?: ReactNode; net: Network; setNet: SetNet; selected: ElRef[]; result: TransientResult | null; onSelect: (r: ElRef[]) => void; fails?: number; stale?: boolean; onStep?: (step: 'build' | 'operate' | 'results' | 'protect' | 'report') => void }) {
  const units = useUnits();
  // an element deleted or undone since it was selected is no selection
  selected = selected.filter((r) => (r.type === 'node' ? net.nodes : r.type === 'pipe' ? net.pipes : r.type === 'pump' ? net.pumps : net.valves).some((x) => x.id === r.id));
  if (!selected.length && overview) return <>{overview}</>;
  if (!selected.length) return <ModelSummary net={net} result={result} fails={fails} stale={stale} onStep={onStep} />;
  if (selected.length > 1) return <MultiEdit net={net} setNet={setNet} selected={selected} onSelect={onSelect} />;
  const sel = selected[0];
  const renamed = (id: string) => onSelect([{ ...sel, id }]);
  if (sel.type === 'node') {
    const n = net.nodes.find((x) => x.id === sel.id);
    if (!n) return <div className="empty">Not found.</div>;
    const setNode = (id: string, f: (n: NetNode) => NetNode) => setNet((m) => ({ ...m, nodes: m.nodes.map((x) => (x.id === id ? f(x) : x)) }));
    const set = (p: Partial<NetNode>) => setNode(n.id, (x) => ({ ...x, ...p }));
    const kind = nodeKind(n);
    const st = result?.steady.heads[n.id];
    return (
      <div className="props">
        <Hero kind={kind} id={n.id} sub={n.kind === 'reservoir' ? EL[kind].name : nodeDevices(n).length ? `Junction with ${nodeDevices(n).map((k) => EL[k].name.toLowerCase()).join(', ')}` : 'Junction'} chips={n.kind === 'reservoir' ? [
          ['Water level', fmtQ(n.head ?? n.elev, 'head', 2, units)], ['Bottom', fmtQ(tankBase(n), 'elevation', 2, units)], ['Depth', fmtQ((n.head ?? n.elev) - tankBase(n), 'head', 2, units)],
        ] : [
          ['Elevation', fmtQ(n.elev, 'elevation', 2, units)], ['Demand', fmtQ(n.demand ?? 0, 'flow', 1, units)],
          ...(result ? [['Pressure range', `${fmtQ(nz(result.nodeMin[n.id] - n.elev), 'pressureHead', 0, units)} … ${fmtQ(nz(result.nodeMax[n.id] - n.elev), 'pressureHead', 0, units)}`] as [string, string]] : []),
        ]} warn={n.kind === 'reservoir' && (n.head ?? n.elev) < n.elev ? `The water level is below the bottom: the pressure there would be ${fmtQ((n.head ?? n.elev) - n.elev, 'pressureHead', 1, units)}. Raise the water level or lower the bottom.` : undefined} />
        <Group title="Identity">
          <div className="grid2">
            <IdField id={n.id} type="node" net={net} setNet={setNet} onRenamed={renamed} />
            <label className="field"><span>Label</span><input value={n.label ?? ''} onChange={(e) => set({ label: e.target.value || undefined })} placeholder="optional" /></label>
          </div>
          <label className="field" style={{ marginTop: 8 }}><span>Type</span>
            <select value={n.kind === 'reservoir' ? nodeKind(n) : 'junction'} onChange={(e) => {
              const v = e.target.value;
              const patch: Partial<NetNode> = v === 'junction' ? { kind: 'junction', headSchedule: undefined, storage: undefined, surface: undefined, topInlet: undefined, demand: n.demand ?? 0 }
                : { kind: 'reservoir', head: n.head ?? n.elev + 5, surface: undefined, storage: v === 'tank' ? n.storage ?? defaultTank({ elev: n.elev, head: n.head ?? n.elev + 5 }) : undefined, ...(v === 'tank' ? { topInlet: undefined, ...(n.storage ? {} : { guess: [...new Set([...(n.guess ?? []), 'storage'])] }) } : {}), headSchedule: v === 'levelSource' ? n.headSchedule ?? { mode: 'sine', amplitude: 1, period: 30, phase: 0 } : undefined };
              let nid = n.id;
              setNet((m) => { const r = matchName({ ...m, nodes: m.nodes.map((x) => (x.id === n.id ? { ...x, ...patch } : x)) }, n.id); nid = r.id; return r.net; }, 'Node type');
              if (nid !== n.id) renamed(nid);
            }}>
              <option value="junction">Junction</option>
              <option value="reservoir">{tr('Reservoir: its level stays')}</option>
              <option value="tank">{tr('Tank: its level moves with what flows in and out')}</option>
              <option value="levelSource">{tr('Source whose level follows a curve')}</option>
            </select>
          </label>
        </Group>
        <Group title="Location">
          <div className="grid3">
            <QNum label="X" q="length" value={n.x} digits={2} onChange={(v) => v !== undefined && set({ x: v })} />
            <QNum label="Y" q="length" value={n.y} digits={2} onChange={(v) => v !== undefined && set({ y: v })} />
            <QNum label={n.storage ? tr('Level of the pipe') : n.kind === 'reservoir' ? 'Bottom' : 'Elevation'} q="elevation" assumed={isAssumed(n, 'elev')} value={n.elev} digits={3} onChange={(v) => {
              if (v === undefined) return;
              if (n.storage) { set({ elev: v, storage: { ...n.storage, base: tankBase(n) } }); return; } // the tank stays where it is: only its pipe moves
              // a source keeps its water above its bottom: raising the bottom past the water carries the water up with it
              if (n.kind === 'reservoir' && (n.head ?? n.elev) < v) set({ elev: v, head: v + Math.max((n.head ?? n.elev) - n.elev, 1) });
              else set({ elev: v });
            }} />
          </div>
        </Group>
        {n.kind === 'junction' ? (
          <Group title="Demand">
            <QNum label="Base demand" q="flow" value={n.demand ?? 0} onChange={(v) => set({ demand: v ?? 0 })} />
            <label className="field"><span>Emitter / leakage C <em className="unit">L/s at 1 m</em></span><input type="number" step="any" min={0} value={n.emitter ? +(n.emitter * 1000).toPrecision(6) : ''} placeholder="none" onChange={(e) => { const v = Number(e.target.value); set({ emitter: v > 0 ? v / 1000 : undefined }); }} /></label>
            <label className="field"><span>{tr('Change of the outflow during the surge')}</span><select value={n.flowSchedule?.mode ?? ''} onChange={(e) => set({ flowSchedule: !e.target.value ? undefined : e.target.value === 'sine' ? { mode: 'sine', amplitude: 0.01, period: 20 } : { mode: 'table', table: [[0, 0], [1, 0], [3, 0.01]] } })}><option value="">{tr('None')}</option><option value="table">{tr('Table over time')}</option><option value="sine">{tr('Sine wave')}</option></select></label>
            {n.flowSchedule?.mode === 'sine' && <div className="grid2"><QNum label={tr('Amplitude')} q="flow" value={n.flowSchedule.amplitude} onChange={(v) => set({ flowSchedule: { ...n.flowSchedule!, amplitude: v ?? 0 } })} /><QNum label={tr('Period')} q="time" value={n.flowSchedule.period} onChange={(v) => set({ flowSchedule: { ...n.flowSchedule!, period: v ?? 10 } })} /></div>}
            {n.flowSchedule?.mode === 'table' && <PairsField label="Time (s), added outflow (L/s) — start at 0, 0" value={n.flowSchedule.table?.map(([t, q]) => [t, +(q * 1000).toFixed(4)] as [number, number])} onChange={(t) => set({ flowSchedule: { ...n.flowSchedule!, table: t.map(([x, q]) => [x, q / 1000] as [number, number]) } })} rows={5} />}
            <p className="hint">Demands follow the pressure during the run when “pressure-dependent demands” is on in Run Setup. An emitter discharges C·p^γ (leakage, sprinklers, hydrants) in every engine.</p>
          </Group>
        ) : n.storage && !n.headSchedule ? <TankForm n={n} net={net} set={set} /> : (
          <Group title="Water level">
            <QNum label="Water surface level" q="head" assumed={isAssumed(n, 'head')} value={n.head ?? n.elev} onChange={(v) => v !== undefined && set({ head: v })} />
            <label className="row dev-check"><input type="checkbox" checked={n.topInlet !== undefined} onChange={(e) => set({ topInlet: e.target.checked ? +((n.head ?? n.elev) + 0.5).toFixed(2) : undefined })} /> {tr('The pipe fills this tank from the top')}</label>
            {n.topInlet !== undefined && <><QNum label="Level of the inlet" q="elevation" value={n.topInlet} digits={2} onChange={(v) => v !== undefined && set({ topInlet: v })} />
              <p className="hint">{tr('The line ends in the air at this level. The tank can never feed it back, and air follows the water when the line drains.')}</p></>}
            {n.headSchedule && (
              <>
                <label className="field" style={{ marginTop: 8 }}><span>Level varies by</span>
                  <select value={n.headSchedule.mode} onChange={(e) => set({ headSchedule: { ...n.headSchedule!, mode: e.target.value as 'sine' | 'table', table: n.headSchedule!.table ?? [[0, 0], [10, 1], [20, 0]] } })}>
                    <option value="sine">Sine wave (tide, waves, sloshing)</option>
                    <option value="table">Time table (change from the steady level)</option>
                  </select>
                </label>
                {n.headSchedule.mode === 'sine' ? (
                  <div className="grid3" style={{ marginTop: 8 }}>
                    <QNum label="Amplitude" q="head" value={n.headSchedule.amplitude} onChange={(v) => set({ headSchedule: { ...n.headSchedule!, amplitude: v ?? 0 } })} />
                    <QNum label="Period" q="time" value={n.headSchedule.period} onChange={(v) => set({ headSchedule: { ...n.headSchedule!, period: v ?? 10 } })} />
                    <label className="field"><span>Phase <em className="unit">°</em></span><input type="number" value={n.headSchedule.phase ?? 0} onChange={(e) => set({ headSchedule: { ...n.headSchedule!, phase: num(e.target.value) || 0 } })} /></label>
                  </div>
                ) : <PairsField label="Time (s), change of level (m) — start at 0, 0" value={n.headSchedule.table} onChange={(t) => set({ headSchedule: { ...n.headSchedule!, table: t } })} rows={6} />}
                <p className="hint">The steady state uses the level above; during the run the level moves by the schedule.</p>
              </>
            )}
          </Group>
        )}
        {result && n.kind === 'junction' && (
          <Group title="Results">
            <div className="stats">
              <Stat v={fmtQ((st ?? NaN) - n.elev, 'pressureHead', 1, units)} l="Steady pressure" />
              <Stat v={fmtQ(result.nodeMax[n.id] - n.elev, 'pressureHead', 1, units)} l="Maximum pressure" />
              <Stat v={fmtQ(result.nodeMin[n.id] - n.elev, 'pressureHead', 1, units)} l="Minimum pressure" />
              <Stat v={fmtQ(result.nodeMax[n.id], 'head', 1, units)} l="Maximum head" />
            </div>
          </Group>
        )}
        {n.kind === 'junction' && (
          <Group title="Protection devices on this junction">
            <DeviceEditors n={n} setNode={setNode} result={result} />
          </Group>
        )}
      </div>
    );
  }
  if (sel.type === 'pipe') {
    const p = net.pipes.find((x) => x.id === sel.id);
    if (!p) return <div className="empty">Not found.</div>;
    return <PipeProps net={net} setNet={setNet} p={p} result={result} onRenamed={renamed} />;
  }
  if (sel.type === 'pump') {
    const p = net.pumps.find((x) => x.id === sel.id);
    if (!p) return <div className="empty">Not found.</div>;
    return <PumpProps net={net} setNet={setNet} p={p} result={result} onRenamed={renamed} />;
  }
  const v = net.valves.find((x) => x.id === sel.id);
  if (!v) return <div className="empty">Not found.</div>;
  const kind = valveKind(v);
  const setValve = (f: (v: Valve) => Valve) => setNet((n) => ({ ...n, valves: n.valves.map((x) => (x.id === v.id ? f(x) : x)) }));
  return (
    <div className="props">
      <Hero kind={kind} id={v.id} sub={`${EL[kind].name} · ${v.from} → ${v.to}`} chips={[
        ['Bore', fmtQ(v.diameter, 'diameter', 0, units)], ['Opening', `${Math.round((v.opening ?? 1) * 100)} %`],
        ...(v.control ? [['Set point', v.control.type === 'FCV' ? fmtQ(v.control.set, 'flow', 1, units) : fmtQ(v.control.set, 'pressureHead', 1, units)] as [string, string]] : []),
        ...(result?.steady.flows[v.id] !== undefined ? [['Steady flow', fmtQ(result.steady.flows[v.id], 'flow', 1, units)] as [string, string]] : []),
      ]} />
      <Group title="Identity">
        <div className="grid2">
          <IdField id={v.id} type="valve" net={net} setNet={setNet} onRenamed={renamed} />
          <label className="field"><span>Label</span><input value={v.label ?? ''} onChange={(e) => setValve((x) => ({ ...x, label: e.target.value || undefined }))} placeholder="optional" /></label>
        </div>
        <ConnFields net={net} from={v.from} to={v.to} onChange={(from, to) => setValve((x) => ({ ...x, from, to }))} />
        <label className="row small" style={{ marginTop: 8 }}><input type="checkbox" checked={!!v.orifice} onChange={(e) => setValve((x) => ({ ...x, orifice: e.target.checked || undefined }))} /> Fixed restriction (inline orifice, never operated)</label>
      </Group>
      {v.turbine && <TurbineGroup v={v} setValve={setValve} net={net} result={result} />}
      <Group title={v.turbine ? 'Wicket gate (as a valve)' : 'Valve data'} open={!v.turbine}>
        <DeviceDatalists />
        <ValveLinkEditor v={v} result={result} setValve={setValve} />
      </Group>
      {!v.turbine && !v.control && (
        <Group title="Fixed-loss valve types" open={v.pbv !== undefined || !!v.gpv}>
          <label className="field"><span>Behaviour in the steady state</span>
            <select value={v.pbv !== undefined ? 'pbv' : v.gpv ? 'gpv' : ''} onChange={(e) => setValve((x) => { const y = { ...x }; delete y.pbv; delete y.gpv; if (e.target.value === 'pbv') y.pbv = 10; if (e.target.value === 'gpv') y.gpv = [[0, 0], [0.05, 2], [0.1, 8]]; return y; })}>
              <option value="">Loss from K and opening</option>
              <option value="pbv">Pressure breaker: fixed head drop</option>
              <option value="gpv">General purpose: head loss curve</option>
            </select>
          </label>
          {v.pbv !== undefined && <QNum label="Head drop" q="head" value={v.pbv} onChange={(x) => x !== undefined && setValve((y) => ({ ...y, pbv: x }))} />}
          {v.gpv && (
            <CurveEditor xLabel={`Flow (${unitOf('flow', units).u})`} yLabel={`Head loss (${unitOf('head', units).u})`} minPoints={2}
              value={v.gpv.map(([q, h]) => [+(q * unitOf('flow', units).f).toFixed(4), +(h * unitOf('head', units).f).toFixed(3)] as [number, number])}
              onChange={(pts) => setValve((y) => ({ ...y, gpv: pts.map(([q, h]) => [q / unitOf('flow', units).f, h / unitOf('head', units).f] as [number, number]) }))} />
          )}
          <p className="hint">As in EPANET. In the surge run the valve keeps its steady head loss as a fixed restriction (and still follows any operation).</p>
        </Group>
      )}
      {result?.valves[v.id] && (
        <Group title="Results">
          <div className="stats">
            <Stat v={fmtQ(result.steady.flows[v.id], 'flow', 1, units)} l="Steady flow" />
            <Stat v={fmtQ(Math.max(...Array.from(result.valves[v.id].flow).map(Math.abs)), 'flow', 1, units)} l="Largest flow" />
          </div>
        </Group>
      )}
    </div>
  );
}

function ConnFields({ net, from, to, onChange }: { net: Network; from: string; to: string; onChange: (from: string, to: string) => void }) {
  const ids = net.nodes.map((n) => n.id);
  return (
    <div className="grid2" style={{ marginTop: 8 }}>
      <label className="field"><span>From node</span><select value={from} onChange={(e) => onChange(e.target.value, to)}>{!ids.includes(from) && <option>{from}</option>}{ids.map((id) => <option key={id}>{id}</option>)}</select></label>
      <label className="field"><span>To node</span><select value={to} onChange={(e) => onChange(from, e.target.value)}>{!ids.includes(to) && <option>{to}</option>}{ids.map((id) => <option key={id}>{id}</option>)}</select></label>
    </div>
  );
}

function PipeProps({ net, setNet, p, result, onRenamed }: { net: Network; setNet: SetNet; p: Pipe; result: TransientResult | null; onRenamed: (id: string) => void }) {
  const units = useUnits();
  const set = (q: Partial<Pipe>) => setNet((n) => ({ ...n, pipes: n.pipes.map((x) => (x.id === p.id ? { ...x, ...q } : x)) }));
  const drawn = pipeLengthFromDrawing(net, p);
  const mat = PIPE_MATERIALS.find((m) => m.name === p.material);
  const fluid = net.settings.fluid ?? DEFAULT_FLUID;
  const wallM = (p.wall ?? (mat ? typicalWall(mat, p.diameter) * 1000 : NaN)) / 1000;
  const aCalc = mat && wallM > 0 ? waveSpeed({ D: p.diameter, e: wallM, E: mat.E, nu: mat.poisson, K: fluid.bulkModulus ?? 2.19, rho: fluid.density, restraint: 'anchoredJoints' }) : NaN;
  const e = result?.envelopes.find((x) => x.id === p.id);
  let maxP = -Infinity, minP = Infinity;
  if (e) for (let i = 0; i < e.s.length; i++) { maxP = Math.max(maxP, e.hMax[i] - e.z[i]); minP = Math.min(minP, e.hMin[i] - e.z[i]); }
  const q = result?.steady.flows[p.id];
  const rigid = result?.rigidPipes.includes(p.id);
  const fr = net.settings.friction;
  return (
    <div className="props">
      <Hero kind="pipe" id={p.id} sub={`Pipe · ${p.from} → ${p.to}${p.material ? ` · ${p.material}` : ''}`} chips={[
        ['Length', fmtQ(p.length, 'length', 1, units)], ['Diameter', fmtQ(p.diameter, 'diameter', 0, units)], ['Wave speed', fmtQ(p.wavespeed, 'wavespeed', 0, units)],
        ['Wave time 2L/a', `${(2 * p.length / Math.max(p.wavespeed, 1)).toFixed(2)} s`],
        ...(result && Number.isFinite(maxP) ? [['Pressure range', `${fmtQ(nz(minP), 'pressureHead', 0, units)} … ${fmtQ(nz(maxP), 'pressureHead', 0, units)}`] as [string, string]] : []),
      ]} />
      <Group title="Identity">
        <div className="grid2">
          <IdField id={p.id} type="pipe" net={net} setNet={setNet} onRenamed={onRenamed} />
          <label className="field"><span>Label</span><input value={p.label ?? ''} onChange={(e) => set({ label: e.target.value || undefined })} placeholder="optional" /></label>
        </div>
        <ConnFields net={net} from={p.from} to={p.to} onChange={(from, to) => set({ from, to })} />
        <div className="row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
          <button className="btn small" onClick={() => setNet((n) => reversePipe(n, p.id), 'Reverse pipe')}>Reverse direction</button>
          {p.vertices?.length ? <button className="btn small" onClick={() => set({ vertices: undefined })}>Remove {p.vertices.length} bend{p.vertices.length > 1 ? 's' : ''}</button> : null}
          <label className="row small"><input type="checkbox" checked={!!p.closed} onChange={(e) => set({ closed: e.target.checked || undefined })} /> Closed</label>
        </div>
      </Group>
      <Group title="Geometry">
        <div className="grid2">
          <QNum label="Length" q="length" assumed={isAssumed(p, 'length')} value={p.length} digits={2} onChange={(v) => v !== undefined && set({ length: v })} />
          <QNum label="Internal diameter" q="diameter" assumed={isAssumed(p, 'diameter')} value={p.diameter} digits={1} onChange={(v) => v !== undefined && set({ diameter: v })} />
        </div>
        <p className="hint">Drawn length {fmtQ(drawn, 'length', 1, units)}{Math.abs(drawn - p.length) > 0.5 ? <> · <button className="linkbtn" onClick={() => set({ length: Math.round(drawn * 100) / 100 })}>use it</button></> : ' (matches)'}</p>
      </Group>
      <Group title="Material and wave speed">
        <label className="field"><span>Material</span>
          <select value={p.material ?? ''} onChange={(e) => {
            const m = PIPE_MATERIALS.find((x) => x.name === e.target.value);
            set({ material: e.target.value || undefined, ...(m ? { roughness: materialRough(m, fr) } : {}) });
          }}>
            <option value="">Not set</option>
            {PIPE_MATERIALS.map((m) => <option key={m.id}>{m.name}</option>)}
          </select>
        </label>
        <div className="grid2" style={{ marginTop: 8 }}>
          <label className="field"><span>{FRICTION[fr].rough}</span><input type="number" step="any" value={p.roughness} onChange={(e) => set({ roughness: num(e.target.value) || 0 })} /></label>
          <label className="field"><span>Wall thickness <em className="unit">mm</em></span><input type="number" step="any" value={p.wall ?? ''} placeholder={mat ? (typicalWall(mat, p.diameter) * 1000).toFixed(1) : 'optional'} onChange={(e) => set({ wall: num(e.target.value) || undefined })} /></label>
          <QNum label="Wave speed" q="wavespeed" assumed={isAssumed(p, 'material')} value={p.wavespeed} digits={1} onChange={(v) => v !== undefined && set({ wavespeed: v })} />
          <QNum label="Pressure class" q="pressureHead" value={p.pressureClass} digits={1} placeholder="optional" onChange={(v) => set({ pressureClass: v })} />
        </div>
        {Number.isFinite(aCalc) && <p className="hint">Calculated for {mat!.name.toLowerCase()}, {fluid.name.toLowerCase()}, restrained: <b>{fmtQ(aCalc, 'wavespeed', 0, units)}</b> · <button className="linkbtn" onClick={() => set({ wavespeed: Math.round(aCalc) })}>use it</button></p>}
        <label className="field" style={{ marginTop: 8 }}><span>Minor loss coefficient ΣK</span><input type="number" step="any" value={p.minorLoss ?? 0} onChange={(e) => set({ minorLoss: num(e.target.value) || 0 })} /></label>
      </Group>
      <Group title="Viscoelastic wall (PE, PVC)" open={!!p.viscoelastic} right={p.viscoelastic ? <span className="pill good">{p.viscoelastic.J.length} element{p.viscoelastic.J.length > 1 ? 's' : ''}</span> : undefined}>
        <label className="row small"><input type="checkbox" checked={!!p.viscoelastic} onChange={(e) => set({ viscoelastic: e.target.checked ? { J: [0.1, 0.1, 0.09], tau: [0.05, 0.5, 1.5] } : undefined })} /> Creep of the pipe wall damps and slows the waves</label>
        {p.viscoelastic && (
          <CurveEditor chart={false} sortX={false} xLabel="Creep compliance J (1/GPa)" yLabel="Retardation time τ (s)" value={p.viscoelastic.J.map((jj, k) => [jj, p.viscoelastic!.tau[k]] as [number, number])}
            onChange={(rows) => { const ok = rows.filter((r) => r[0] >= 0 && r[1] >= 0); if (ok.length) set({ viscoelastic: { J: ok.map((r) => r[0]), tau: ok.map((r) => Math.max(r[1], 1e-3)) } }); }} />
        )}
        {p.viscoelastic && !p.wall && <p className="hint bad">Enter the wall thickness (Material and wave speed): it is needed for the wall stress.</p>}
        <p className="hint">Use the instantaneous wave speed. The starting values are indicative for HDPE from published tests; calibrate them to the pipe (or to field records) for design.</p>
      </Group>
      <Group title="Long section" open={!!p.profile?.length}>
        <PairsField label="Chainage from start (m), pipe level (m)" value={p.profile?.map((x) => [x.s, x.z] as [number, number])} onChange={(v) => set({ profile: v.length ? v.map(([s, z]) => ({ s, z })).sort((a, b) => a.s - b.s) : undefined })} rows={5} note="High and low points between the end nodes; used for cavity checks and the profile." />
      </Group>
      <Group title="Non-return valve" open={!!p.checkValve} right={p.checkValve ? <span className="pill good">fitted</span> : undefined}>
        <label className="row small"><input type="checkbox" checked={!!p.checkValve} onChange={(e) => set({ checkValve: e.target.checked ? p.checkValve ?? { mode: 'ideal', kOpen: 1 } : undefined })} /> At the start of the pipe ({p.from}), flow only towards {p.to}</label>
        {p.checkValve && <CheckValveEditor spec={p.checkValve} showLoss boreHint={p.diameter} onChange={(s) => set({ checkValve: s })} />}
      </Group>
      {result && (
        <Group title="Results">
          <div className="stats">
            <Stat v={fmtQ(q, 'flow', 1, units)} l="Steady flow" />
            <Stat v={fmtQ(Math.abs(q ?? 0) / area(p.diameter), 'velocity', 2, units)} l="Steady velocity" />
            <Stat v={fmtQ(maxP, 'pressureHead', 1, units)} l="Maximum pressure" />
            <Stat v={fmtQ(minP, 'pressureHead', 1, units)} l="Minimum pressure" />
          </div>
          <p className="hint">{rigid ? 'Modelled as a rigid water column (too short to carry a wave at this time step).' : `Wave speed adjusted by ${((result.pipeAdjust[p.id] ?? 0) * 100).toFixed(3)} %; length unchanged.`}</p>
        </Group>
      )}
    </div>
  );
}

function PumpProps({ net, setNet, p, result, onRenamed }: { net: Network; setNet: SetNet; p: Pump; result: TransientResult | null; onRenamed: (id: string) => void }) {
  const units = useUnits(), [ask, setAsk] = useState(false);
  const set = (q: Partial<Pump>) => setNet((n) => ({ ...n, pumps: n.pumps.map((x) => (x.id === p.id ? { ...x, ...q } : x)) }));
  const qr = pumpRatedQ(p);
  const hr = p.curve[dutyIndex(p)]?.[1] ?? 0;
  const est = estimateInertia((998.2 * 9.80665 * qr * hr) / p.efficiency / 1000, p.speed);
  const parallel = net.pumps.filter((x) => x.from === p.from && x.to === p.to).length;
  const fQ = unitOf('flow', units), fH = unitOf('head', units);
  const duty = result && result.steady.flows[p.id] !== undefined && result.steady.heads[p.to] !== undefined ? { q: result.steady.flows[p.id], h: result.steady.heads[p.to] - result.steady.heads[p.from] } : null;
  const shaft = duty ? (998.2 * 9.80665 * Math.abs(duty.q) * duty.h) / Math.max(p.efficiency, 0.05) : (998.2 * 9.80665 * qr * hr) / Math.max(p.efficiency, 0.05);
  return (
    <div className="props">
      <Hero kind="pump" id={p.id} sub={`Pump · ${p.from} → ${p.to}${parallel > 1 ? ` · ${parallel} in parallel` : ''}`} chips={[
        [duty ? 'Duty flow (run)' : 'Rated flow', fmtQ(duty ? duty.q : qr, 'flow', 1, units)],
        [duty ? 'Duty head (run)' : 'Rated head', fmtQ(duty ? duty.h : hr, 'head', 1, units)],
        ['Shaft power', fmtQ(shaft / 1000, 'power', 0, units)],
        ['Inertia', fmtQ(p.inertia, 'inertia', 2, units)],
        ['State', p.on ? 'Running' : 'Stopped'],
      ]} />
      <Group title="Identity">
        <div className="grid2">
          <IdField id={p.id} type="pump" net={net} setNet={setNet} onRenamed={onRenamed} />
          <label className="field"><span>Label</span><input value={p.label ?? ''} onChange={(e) => set({ label: e.target.value || undefined })} placeholder="optional" /></label>
        </div>
        <ConnFields net={net} from={p.from} to={p.to} onChange={(from, to) => set({ from, to })} />
        <label className="row small" style={{ marginTop: 8 }}><input type="checkbox" checked={p.on} onChange={(e) => set({ on: e.target.checked })} /> Running in the steady state</label>
      </Group>
      <Group title="Duty point" right={isAssumed(p, 'curve') ? <span className="pill warn">{tr('assumed')}</span> : undefined}>
        <DutyQuick fQ={fQ} fH={fH} onMake={(q, h) => set({ curve: dutyCurve(q, h) })} />
      </Group>
      <Group title="Head curve" right={<span className="pill">{p.curve.length === 1 ? 'one point' : p.curve.length === 3 ? 'three points' : `${p.curve.length} points`}</span>}>
        <PairsField key={`${fQ.u}-${fH.u}`} label={`Flow (${fQ.u}), head (${fH.u})`} smooth value={p.curve.map(([qq, h]) => [+(qq * fQ.f).toFixed(4), +(h * fH.f).toFixed(3)] as [number, number])}
          marker={duty ? { x: duty.q * fQ.f, y: duty.h * fH.f, label: 'Duty (last run)' } : undefined}
          note="Shut-off, duty and run-out points (three points give a smooth curve); more points follow the curve point by point."
          onChange={(v) => v.length >= 1 && set({ curve: v.map(([qq, h]) => [qq / fQ.f, h / fH.f] as [number, number]) })} />
        <div className="grid3" style={{ marginTop: 10 }}>
          <label className="field"><span>Efficiency at duty <em className="unit">%</em></span><input type="number" value={Math.round(p.efficiency * 1000) / 10} onChange={(e) => set({ efficiency: (num(e.target.value) || 0) / 100 })} /></label>
          <label className="field"><span>Rated speed <em className="unit">rpm</em></span><input type="number" value={p.speed} onChange={(e) => set({ speed: num(e.target.value) || 0 })} /></label>
          <QNum label="Constant power" q="power" value={p.power} placeholder="curve used" onChange={(v) => set({ power: v || undefined })} />
        </div>
      </Group>
      <Group title={tr('Submersible pump')} open={!!p.submersible}>
        <label className="row small"><input type="checkbox" checked={!!p.submersible} onChange={(e) => { const on = e.target.checked, all = net.pumps.filter((q) => q.from === p.from && q.to === p.to).map((q) => q.id), J = +(est * (on ? 0.25 : 1)).toFixed(4), next = on ? toSubmersible(net, p.id) : toDryPump(net, p.id); setAsk(on && !next); if (next) setNet(() => ({ ...next, pumps: next.pumps.map((q) => (all.includes(q.id) ? { ...q, inertia: J } : q)) }), on ? 'Submersible pump' : 'Dry pump'); }} /> {tr('The pump hangs in the water of the well or tank it draws from')}</label>
        {ask && !p.submersible && <label className="field" style={{ marginTop: 6 }}><span>{tr('It draws from a line. In which well or tank does it hang?')}</span><select defaultValue="" onChange={(e) => { const next = toSubmersible(net, p.id, e.target.value); if (next) { setNet(() => ({ ...next, pumps: next.pumps.map((q) => (q.id === p.id ? { ...q, inertia: +(est * 0.25).toFixed(4) } : q)) }), 'Submersible pump'); setAsk(false); } }}><option value="" disabled>{tr('Choose…')}</option>{net.nodes.filter((n) => n.kind === 'reservoir').map((n) => <option key={n.id} value={n.id}>{n.label || n.id}</option>)}</select></label>}
        {p.submersible && <p className="hint">{tr('It stands in the well; the pipe above it is its riser. Its rotor is thin, so it stops much faster than a dry pump and the pressure falls more sharply. A quarter of the usual inertia was put in: enter the inertia of the maker.')}</p>}
      </Group>
      <Group title="Inertia">
        <QNum label="Pump + motor inertia" q="inertia" assumed={isAssumed(p, 'inertia')} value={p.inertia} digits={3} onChange={(v) => v !== undefined && set({ inertia: v })} />
        <p className="hint">Thorley estimate for this duty: <b>{fmtQ(est, 'inertia', 2, units)}</b> · <button className="linkbtn" onClick={() => set({ inertia: +est.toFixed(2) })}>use it</button></p>
      </Group>
      <Group title={tr('Pump group')} open={!!p.group} right={isAssumed(p, 'group') ? <span className="pill warn">{tr('assumed')}</span> : p.group ? <span className="pill good">{p.group.units} ×</span> : undefined}>
        <label className="row small"><input type="checkbox" checked={!!p.group} onChange={(e) => set({ group: e.target.checked ? { units: 3 } : undefined })} /> {tr('This element stands for several equal pumps in parallel')}</label>
        {p.group && (
          <div className="grid2" style={{ marginTop: 6 }}>
            <label className="field"><span>{tr('Pumps, without stand-by')}</span><input type="number" min={1} max={50} step={1} value={p.group.units} onChange={(e) => { const u = Math.max(1, Math.min(50, Math.round(num(e.target.value) || 1))); set({ group: { ...p.group!, units: u, ...(p.group!.running ? { running: Math.min(u, p.group!.running) } : {}) } }); }} /></label>
            <label className="field"><span>{tr('Running before the event')}</span><select value={p.group.running ?? ''} onChange={(e) => set({ group: { ...p.group!, running: e.target.value ? Number(e.target.value) : undefined } })}><option value="">{p.vsd ? tr('As many as the set point needs') : tr('All')}</option>{Array.from({ length: p.group.units }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          </div>
        )}
        {p.group && <p className="hint">{tr('Curve, inertia, power and check valve are those of one pump.')}{result?.steady.running?.[p.id] ? ` ${tr('Running in the last run')}: ${result.steady.running[p.id]}.` : ''} {tr('An operation can stop all of them or only some (Operations).')}</p>}
      </Group>
      <Group title="Variable-speed drive" open={!!p.vsd} right={p.vsd ? <span className="pill good">holds {p.vsd.setFlow ? fmtQ(p.vsd.setFlow, 'flow', 1, units) : `${p.vsd.setPressure} m`}</span> : undefined}>
        <label className="row small"><input type="checkbox" checked={!!p.vsd} onChange={(e) => set({ vsd: e.target.checked ? { node: p.to, setPressure: 30 } : undefined })} /> Speed controlled to hold a pressure or a flow</label>
        {p.vsd && <label className="field" style={{ marginTop: 6 }}><span>{tr('What it holds')}</span><select value={p.vsd.setFlow ? 'flow' : 'pressure'} onChange={(e) => set({ vsd: { ...p.vsd!, setFlow: e.target.value === 'flow' ? +(qr * (p.group?.units ?? 1)).toFixed(5) : undefined } })}><option value="pressure">{tr('The pressure at a node')}</option><option value="flow">{tr('The flow through it')}</option></select></label>}
        {p.vsd && (
          <div className="grid2" style={{ marginTop: 6 }}>
            {p.vsd.setFlow ? <QNum label="Set flow" q="flow" value={p.vsd.setFlow} onChange={(v) => v && set({ vsd: { ...p.vsd!, setFlow: v } })} /> : <>
            <label className="field"><span>Controlled node</span><select value={p.vsd.node} onChange={(e) => set({ vsd: { ...p.vsd!, node: e.target.value } })}>{net.nodes.map((n) => <option key={n.id}>{n.id}</option>)}</select></label>
            <QNum label="Set pressure" q="pressureHead" value={p.vsd.setPressure} onChange={(v) => v !== undefined && set({ vsd: { ...p.vsd!, setPressure: v } })} /></>}
            <label className="field"><span>Gain <em className="unit">speed per m</em></span><input type="number" step="0.005" value={p.vsd.kp ?? 0.02} onChange={(e) => set({ vsd: { ...p.vsd!, kp: num(e.target.value) } })} /></label>
            <label className="field"><span>Integral time <em className="unit">s</em></span><input type="number" value={p.vsd.ti ?? 5} onChange={(e) => set({ vsd: { ...p.vsd!, ti: num(e.target.value) || 5 } })} /></label>
            <label className="field"><span>Speed range <em className="unit">%</em></span><input value={`${Math.round((p.vsd.minSpeed ?? 0.3) * 100)}–${Math.round((p.vsd.maxSpeed ?? 1.05) * 100)}`} onChange={(e) => { const [a, b] = e.target.value.split(/[–-]/).map(Number); if (a > 0 && b > a) set({ vsd: { ...p.vsd!, minSpeed: a / 100, maxSpeed: b / 100 } }); }} /></label>
            <label className="field"><span>Ramp 0→100 % <em className="unit">s</em></span><input type="number" value={p.vsd.rampTime ?? 10} onChange={(e) => set({ vsd: { ...p.vsd!, rampTime: num(e.target.value) || 10 } })} /></label>
          </div>
        )}
        <p className="hint">The steady speed is found to meet the set pressure; in the surge run a PI controller keeps adjusting the speed until the pump trips or ramps by an operation.</p>
      </Group>
      <Group title="Motor start" open={!!p.motor} right={p.motor ? <span className="pill good">{p.motor.starter === 'starDelta' ? 'star–delta' : p.motor.starter === 'soft' ? 'soft starter' : 'direct on line'}</span> : undefined}>
        <label className="field"><span>Starter (used by a pump start operation)</span>
          <select value={p.motor?.starter ?? (p.motor ? 'dol' : '')} onChange={(e) => set({ motor: e.target.value ? { ...p.motor, starter: e.target.value as 'dol' | 'starDelta' | 'soft' } : undefined })}>
            <option value="">Set ramp (speed rises linearly over the start time)</option>
            <option value="dol">Direct on line (motor torque curve)</option>
            <option value="starDelta">Star–delta</option>
            <option value="soft">Soft starter (voltage ramp)</option>
          </select>
        </label>
        {p.motor && (
          <div className="grid2">
            {p.motor.starter === 'starDelta' && <label className="field"><span>Switch to delta at <em className="unit">% speed</em></span><input type="number" value={Math.round((p.motor.switchSpeed ?? 0.8) * 100)} onChange={(e) => set({ motor: { ...p.motor!, switchSpeed: (num(e.target.value) || 80) / 100 } })} /></label>}
            {p.motor.starter === 'soft' && <>
              <label className="field"><span>Initial voltage <em className="unit">%</em></span><input type="number" value={Math.round((p.motor.softInitial ?? 0.35) * 100)} onChange={(e) => set({ motor: { ...p.motor!, softInitial: (num(e.target.value) || 35) / 100 } })} /></label>
              <label className="field"><span>Voltage ramp <em className="unit">s</em></span><input type="number" value={p.motor.softRamp ?? 10} onChange={(e) => set({ motor: { ...p.motor!, softRamp: num(e.target.value) || 10 } })} /></label>
            </>}
            <div style={{ gridColumn: '1 / -1' }}>
              <CurveEditor title="Motor torque–speed curve" xLabel="Speed (%)" yLabel="Torque (% full load)" minPoints={2}
                value={(p.motor.curve ?? DEFAULT_MOTOR_CURVE).map(([a, b]) => [+(a * 100).toFixed(2), +(b * 100).toFixed(2)] as [number, number])}
                onChange={(rows) => set({ motor: { ...p.motor!, curve: rows.length >= 2 ? rows.map(([a, b]) => [a / 100, b / 100] as [number, number]) : undefined } })}
                note="Starts with a typical design B motor; replace it with the motor data sheet." />
            </div>
          </div>
        )}
        <p className="hint">With a starter, a pump start follows the motor torque, the pump torque and the inertia, so the run-up time is computed rather than set.</p>
      </Group>
      <Group title="Four-quadrant behaviour" open={!!p.fourQuadrant} right={p.fourQuadrant ? <span className="pill good">{p.fourQuadrant}</span> : undefined}>
        <label className="field"><span>Reverse flow and reverse rotation</span>
          <select value={p.fourQuadrant ?? ''} onChange={(e) => set({ fourQuadrant: (e.target.value || undefined) as typeof p.fourQuadrant })}>
            <option value="">Off — normal pump zone (with a non-return valve)</option>
            <option value="generic">Generic — derived from this pump curve</option>
            <option value="suter">Manufacturer data (Suter curves)</option>
          </select>
        </label>
        {p.fourQuadrant && <label className="row small"><input type="checkbox" checked={!!p.noReverse} onChange={(e) => set({ noReverse: e.target.checked || undefined })} /> {tr('A ratchet stops reverse rotation')}</label>}
        {p.fourQuadrant === 'suter' && (
          <label className="field" style={{ marginTop: 6 }}><span>Suter data: one row per angle — θ (°), WH, WB, with θ = atan(speed ratio / flow ratio)</span>
            <textarea rows={6} defaultValue={p.suter ? p.suter.theta.map((t, i) => `${t}\t${p.suter!.wh[i]}\t${p.suter!.wb[i]}`).join('\n') : ''} placeholder={'0\t-0.55\t-0.43\n5\t-0.48\t-0.26\n…'}
              onBlur={(e) => { const rows = e.target.value.split(/\n/).map((l) => l.trim().split(/[\s,;]+/).map(Number)).filter((r) => r.length >= 3 && r.every(Number.isFinite)).sort((a, b) => a[0] - b[0]); set({ suter: rows.length ? { theta: rows.map((r) => r[0]), wh: rows.map((r) => r[1]), wb: rows.map((r) => r[2]) } : undefined }); }} />
          </label>
        )}
        <p className="hint">Use it for pumps without a non-return valve (or with a slow one): after a trip the flow reverses and the pump can turn backwards like a turbine. The generic characteristic is an approximation; paste the manufacturer's Suter data for final design.</p>
      </Group>
      <Group title={tr('Pump control valve')} open={!!p.controlValve} right={p.controlValve ? <span className="pill good">{p.controlValve.closeTime} s</span> : undefined}>
        <label className="row small"><input type="checkbox" checked={!!p.controlValve} onChange={(e) => set({ controlValve: e.target.checked ? { closeTime: 20, law: 'butterfly' } : undefined })} /> {tr('A valve on the discharge that opens and closes with the pump')}</label>
        {p.controlValve && (() => { const c = p.controlValve!, put = (o: Partial<typeof c>) => set({ controlValve: { ...c, ...o } }); return <>
          <div className="grid2" style={{ marginTop: 6 }}>
            <QNum label={tr('Closes in')} q="time" value={c.closeTime} onChange={(v) => v !== undefined && put({ closeTime: Math.max(0, v) })} />
            <QNum label={tr('Starts closing after')} q="time" value={c.closeDelay ?? 0} onChange={(v) => put({ closeDelay: v || undefined })} />
            <QNum label={tr('Opens in')} q="time" value={c.openTime ?? c.closeTime} onChange={(v) => put({ openTime: v })} />
            <QNum label={tr('Starts opening after')} q="time" value={c.openDelay} placeholder={tr('at full speed')} onChange={(v) => put({ openDelay: v })} />
            <label className="field"><span>{tr('Valve type')}</span><select value={c.law ?? 'butterfly'} onChange={(e) => put({ law: e.target.value as typeof c.law })}>{(['butterfly', 'ball', 'globe', 'gate', 'needle', 'area'] as const).map((k) => <option key={k} value={k}>{tr(k === 'area' ? 'Linear area' : k[0].toUpperCase() + k.slice(1))}</option>)}</select></label>
            <label className="field"><span>{tr('Loss coefficient, open')}</span><input type="number" step="0.1" min={0} value={c.kOpen ?? 1.5} onChange={(e) => put({ kOpen: Math.max(0.001, num(e.target.value) || 1.5) })} /></label>
          </div>
          <label className="row small" style={{ marginTop: 6 }}><input type="checkbox" checked={!!c.valveFirst} onChange={(e) => put({ valveFirst: e.target.checked || undefined })} /> {tr('Controlled stop: the valve closes first, then the pump is switched off')}</label>
          {!p.checkValve && !p.fourQuadrant && <p className="hint">{tr('Without a non-return valve water runs back through the pump until the valve is shut: set the four-quadrant behaviour too.')}</p>}
        </>; })()}
      </Group>
      <Group title="Discharge non-return valve" open={p.checkValve} right={p.checkValve ? <span className="pill good">fitted</span> : undefined}>
        <DeviceDatalists />
        <label className="row small"><input type="checkbox" checked={p.checkValve} onChange={(e) => set({ checkValve: e.target.checked })} /> Non-return valve on the discharge</label>
        {p.checkValve && <CheckValveEditor spec={p.checkSpec ?? { mode: 'ideal' }} boreHint={net.pipes.find((x) => x.from === p.to || x.to === p.to)?.diameter} onChange={(s) => set({ checkSpec: s })} />}
      </Group>
      {result?.pumps[p.id] && (
        <Group title="Results">
          <div className="stats">
            <Stat v={fmtQ(result.steady.flows[p.id], 'flow', 1, units)} l="Steady flow" />
            <Stat v={`${(Math.min(...Array.from(result.pumps[p.id].speed)) * 100).toFixed(0)} %`} l="Lowest speed" />
            <Stat v={result.pumps[p.id].reverseFlow ? 'Yes' : 'No'} l="Reverse flow" />
          </div>
        </Group>
      )}
    </div>
  );
}

function MultiEdit({ net, setNet, selected, onSelect }: { net: Network; setNet: SetNet; selected: ElRef[]; onSelect: (r: ElRef[]) => void }) {
  const pipes = selected.filter((r) => r.type === 'pipe').map((r) => r.id);
  const nodes = selected.filter((r) => r.type === 'node').map((r) => r.id);
  const ps = new Set(pipes), ns = new Set(nodes);
  const setPipes = (q: Partial<Pipe>) => setNet((n) => ({ ...n, pipes: n.pipes.map((p) => (ps.has(p.id) ? { ...p, ...q } : p)) }), 'Edit pipes');
  const setNodes = (q: Partial<NetNode>) => setNet((n) => ({ ...n, nodes: n.nodes.map((x) => (ns.has(x.id) ? { ...x, ...q } : x)) }), 'Edit nodes');
  const first = net.pipes.find((p) => ps.has(p.id));
  const same = <K extends keyof Pipe>(k: K) => { const v = first?.[k]; return net.pipes.filter((p) => ps.has(p.id)).every((p) => p[k] === v) ? v : undefined; };
  const totalL = net.pipes.filter((p) => ps.has(p.id)).reduce((s, p) => s + p.length, 0);
  const units = useUnits();
  return (
    <div className="props">
      <div className="props-head"><div><b>{selected.length} elements selected</b><span>{nodes.length} nodes · {pipes.length} pipes{pipes.length ? ` · ${fmtQ(totalL, 'length', 0, units)}` : ''}</span></div></div>
      {pipes.length > 0 && (
        <Group title={`Edit ${pipes.length} pipes together`}>
          <div className="grid2">
            <QNum label="Diameter" q="diameter" value={same('diameter') as number | undefined} placeholder="various" digits={1} onChange={(v) => v && setPipes({ diameter: v })} />
            <QNum label="Wave speed" q="wavespeed" value={same('wavespeed') as number | undefined} placeholder="various" onChange={(v) => v && setPipes({ wavespeed: v })} />
            <label className="field"><span>Roughness</span><input type="number" step="any" placeholder="various" value={(same('roughness') as number | undefined) ?? ''} onChange={(e) => num(e.target.value) >= 0 && setPipes({ roughness: num(e.target.value) })} /></label>
            <QNum label="Pressure class" q="pressureHead" value={same('pressureClass') as number | undefined} placeholder="various" onChange={(v) => v && setPipes({ pressureClass: v })} />
          </div>
          <label className="field" style={{ marginTop: 8 }}><span>Material</span>
            <select value={(same('material') as string | undefined) ?? ''} onChange={(e) => { const m = PIPE_MATERIALS.find((x) => x.name === e.target.value); setPipes({ material: e.target.value || undefined, ...(m ? { roughness: materialRough(m, net.settings.friction) } : {}) }); }}>
              <option value="">— various / not set —</option>
              {PIPE_MATERIALS.map((m) => <option key={m.id}>{m.name}</option>)}
            </select>
          </label>
        </Group>
      )}
      {nodes.length > 0 && (
        <Group title={`Edit ${nodes.length} nodes together`}>
          <div className="grid2">
            <QNum label="Elevation" q="elevation" value={undefined} placeholder="type to set all" onChange={(v) => v !== undefined && setNodes({ elev: v })} />
            <QNum label="Demand" q="flow" value={undefined} placeholder="type to set all" onChange={(v) => v !== undefined && setNodes({ demand: v })} />
          </div>
        </Group>
      )}
      <SchemaBulkEdit setNet={setNet} selected={selected} />
      <Group title="Selection">
        <div className="sel-list">{selected.slice(0, 200).map((r) => <button key={`${r.type}:${r.id}`} className="chip" onClick={() => onSelect([r])}>{r.id}</button>)}</div>
      </Group>
    </div>
  );
}

/** Set any field of the element schema on every selected element of one type (values in the schema's units). */
function SchemaBulkEdit({ setNet, selected }: { setNet: SetNet; selected: ElRef[] }) {
  const types = (['pipe', 'pump', 'valve', 'node'] as ElType[]).filter((t) => selected.some((r) => r.type === t));
  const [type, setType] = useState<ElType>(types[0] ?? 'pipe');
  const t = types.includes(type) ? type : types[0];
  const defs = t ? FIELDS[t] : [];
  const [key, setKey] = useState('');
  const [val, setVal] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (!t) return null;
  const d = defs.find((x) => x.key === key) ?? defs[0];
  const ids = new Set(selected.filter((r) => r.type === t).map((r) => r.id));
  const apply = () => {
    const v = d.type === 'boolean' ? val === 'true' : d.type === 'number' ? Number(val) : val;
    const errs = new Set<string>();
    const listKey = t === 'node' ? 'nodes' : t === 'pipe' ? 'pipes' : t === 'pump' ? 'pumps' : 'valves';
    setNet((n) => ({ ...n, [listKey]: (n[listKey] as { id: string }[]).map((e) => { if (!ids.has(e.id)) return e; const r = applyFields(t, e, { [d.key]: v }); r.errors.forEach((x) => errs.add(x)); return r.errors.length ? e : r.el; }) }), `Set ${d.label}`);
    setMsg(errs.size ? [...errs].join(' ') : `${d.label} set on ${ids.size} ${t}${ids.size > 1 ? 's' : ''}.`);
  };
  return (
    <Group title="Set any field on the selection" open={false}>
      <div className="grid2">
        {types.length > 1 && <label className="field"><span>Elements</span><select value={t} onChange={(e) => { setType(e.target.value as ElType); setKey(''); }}>{types.map((x) => <option key={x} value={x}>{x}s</option>)}</select></label>}
        <label className="field"><span>Field</span><select value={d.key} onChange={(e) => { setKey(e.target.value); setVal(''); setMsg(null); }}>{defs.map((f) => <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>)}</select></label>
        <label className="field"><span>Value</span>{d.type === 'enum' || d.type === 'boolean'
          ? <select value={val} onChange={(e) => setVal(e.target.value)}><option value="">—</option>{(d.type === 'boolean' ? ['true', 'false'] : d.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
          : <input value={val} onChange={(e) => setVal(e.target.value)} placeholder={d.type === 'number' ? 'number' : 'text'} />}</label>
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}><button className="btn small primary" disabled={val === ''} onClick={apply}>Apply to {ids.size}</button><span className="muted small">{d.help}</span></div>
      {msg && <p className="hint">{msg}</p>}
    </Group>
  );
}

/** With nothing selected: the project at a glance and where it stands in the workflow, each step a link. */
function ModelSummary({ net, result, fails, stale, onStep }: { net: Network; result: TransientResult | null; fails: number; stale: boolean; onStep?: (step: 'build' | 'operate' | 'results' | 'protect' | 'report') => void }) {
  const units = useUnits();
  const L = net.pipes.reduce((s, p) => s + p.length, 0);
  const sources = net.nodes.filter((n) => n.kind === 'reservoir').length;
  const devices = net.nodes.filter((n) => nodeDevices(n).length).length;
  const ran = !!result && !stale;
  const steps: { id: 'build' | 'operate' | 'results' | 'protect' | 'report'; done: boolean; bad?: boolean; title: string; sub: string }[] = [
    { id: 'build', done: net.pipes.length > 0 && sources > 0, title: 'Network', sub: net.pipes.length ? `${net.pipes.length} pipes · ${fmtQ(L, 'length', 0, units)} · ${sources} source${sources === 1 ? '' : 's'}` : 'Draw the pipes, or import a model' },
    { id: 'operate', done: net.event.kind !== 'none', title: 'Operation', sub: net.event.kind === 'none' ? 'Set the pump trip or valve closure' : `${1 + (net.extraEvents?.length ?? 0)} operation${net.extraEvents?.length ? 's' : ''} in the run` },
    { id: 'results', done: ran, title: 'Surge run', sub: !result ? 'Not run yet' : stale ? 'The model changed since the run' : `Run in ${(result.runtimeMs / 1000).toFixed(1)} s · ${result.reaches.toLocaleString()} reaches` },
    { id: 'protect', done: ran && !fails, bad: ran && fails > 0, title: 'Design checks', sub: !ran ? 'After the run' : fails ? `${fails} check${fails > 1 ? 's' : ''} fail: add or size protection` : `All pass${devices ? ` · ${devices} protected node${devices > 1 ? 's' : ''}` : ''}` },
    { id: 'report', done: false, title: 'Report', sub: ran ? 'Write the detailed report' : 'After the run' },
  ];
  return (
    <div className="props overview">
      <div className="ov-head"><b>{net.name || tr('Untitled model')}</b>{net.description && <span>{net.description}</span>}</div>
      <ol className="ov-steps">
        {steps.map((st, i) => (
          <li key={st.id}>
            <button className={`ov-step ${st.done ? 'done' : ''} ${st.bad ? 'bad' : ''}`} onClick={() => onStep?.(st.id)}>
              <span className="ov-n" aria-hidden="true">{st.done ? '✓' : st.bad ? '!' : i + 1}</span>
              <span className="ov-t"><b>{tr(st.title)}</b><span>{tr(st.sub)}</span></span>
              <span className="ov-go" aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ol>
      <dl className="ov-facts">
        <div><dt>{tr('Nodes')}</dt><dd>{net.nodes.length}</dd></div>
        <div><dt>{tr('Pipes')}</dt><dd>{net.pipes.length}</dd></div>
        <div><dt>{tr('Pumps')}</dt><dd>{net.pumps.length}</dd></div>
        <div><dt>{tr('Valves')}</dt><dd>{net.valves.length}</dd></div>
        <div><dt>{tr('Protected nodes')}</dt><dd>{devices}</dd></div>
        <div><dt>{tr('Pipe length')}</dt><dd>{fmtQ(L, 'length', 0, units)}</dd></div>
      </dl>
      <p className="ov-tip">{tr('Select an element on the drawing or in the Explorer to edit it. Shift-drag selects several.')}</p>
    </div>
  );
}

function TurbineGroup({ v, setValve, net, result }: { v: Valve; setValve: (f: (v: Valve) => Valve) => void; net: Network; result: TransientResult | null }) {
  const units = useUnits();
  const t = v.turbine!;
  const setT = (p: Partial<NonNullable<Valve['turbine']>>) => setValve((x) => {
    const nt = { ...x.turbine!, ...p };
    return { ...x, turbine: nt, k0: +turbineK(nt, x.diameter).toFixed(3) };
  });
  const run = result ? turbineSpeeds(net, result).find((r) => r.id === v.id) : undefined;
  const P = (998.2 * 9.80665 * t.ratedFlow * t.ratedHead * t.efficiency) / 1000;
  return (
    <Group title="Turbine and generator">
      <div className="grid2">
        <QNum label="Rated net head" q="head" value={t.ratedHead} onChange={(x) => x && setT({ ratedHead: x })} />
        <QNum label="Rated flow" q="flow" value={t.ratedFlow} onChange={(x) => x && setT({ ratedFlow: x })} />
        <label className="field"><span>Efficiency <em className="unit">%</em></span><input type="number" value={Math.round(t.efficiency * 1000) / 10} onChange={(e) => setT({ efficiency: (num(e.target.value) || 90) / 100 })} /></label>
        <label className="field"><span>Synchronous speed <em className="unit">rpm</em></span><input type="number" value={t.speed} onChange={(e) => setT({ speed: num(e.target.value) || 750 })} /></label>
        <QNum label="Turbine + generator inertia" q="inertia" value={t.inertia} onChange={(x) => x && setT({ inertia: x })} />
        <label className="field" style={{ gridColumn: '1 / -1' }}><span><input type="checkbox" checked={!!t.governor} onChange={(e) => setT({ governor: e.target.checked ? { kp: 3, ti: 5, closeTime: 8 } : undefined })} /> Speed governor on load rejection (gates follow a PI controller on the speed)</span></label>
        {t.governor && <>
          <label className="field"><span>Gain <em className="unit">gate per speed</em></span><input type="number" step="0.5" value={t.governor.kp ?? 3} onChange={(e) => setT({ governor: { ...t.governor!, kp: num(e.target.value) || 3 } })} /></label>
          <label className="field"><span>Integral time <em className="unit">s</em></span><input type="number" value={t.governor.ti ?? 5} onChange={(e) => setT({ governor: { ...t.governor!, ti: num(e.target.value) || 5 } })} /></label>
          <label className="field"><span>Fastest gate closure <em className="unit">s</em></span><input type="number" value={t.governor.closeTime} onChange={(e) => setT({ governor: { ...t.governor!, closeTime: num(e.target.value) || 8 } })} /></label>
        </>}
        <label className="field" style={{ gridColumn: '1 / -1' }}><span>Runner characteristic (flow and efficiency change with speed)</span>
          <select value={t.characteristic?.kind ?? ''} onChange={(e) => setT({ characteristic: e.target.value ? { ...t.characteristic, kind: e.target.value as 'francisLow' } : undefined })}>
            <option value="">None — passes flow like a valve (gate only)</option>
            <option value="francisLow">Francis, low specific speed (flow falls towards runaway)</option>
            <option value="francisHigh">Francis, high specific speed</option>
            <option value="kaplan">Kaplan / propeller (flow rises with speed)</option>
            <option value="pelton">Pelton (jet flow independent of speed)</option>
          </select>
        </label>
        {t.characteristic && <label className="field"><span>Runaway speed <em className="unit">× rated</em></span><input type="number" step="0.05" placeholder="by type" value={t.characteristic.runaway ?? ''} onChange={(e) => setT({ characteristic: { ...t.characteristic!, runaway: num(e.target.value) || undefined } })} /></label>}
        <label className="field" style={{ gridColumn: '1 / -1' }}><span><input type="checkbox" checked={!!t.loadTorque} onChange={(e) => setT({ loadTorque: e.target.checked ? [[0, +((P * 1000) / ((2 * Math.PI * t.speed) / 60)).toFixed(0)], [2, 0]] : undefined })} /> The generator keeps a torque after the load rejection</span></label>
        {t.loadTorque && <div style={{ gridColumn: '1 / -1' }}><PairsField label="Time from the rejection (s), torque of the generator (N·m)" value={t.loadTorque} onChange={(c) => setT({ loadTorque: c })} rows={4} /></div>}
        <QNum label="Gate bore" q="diameter" value={v.diameter} digits={1} onChange={(x) => x && setValve((y) => ({ ...y, diameter: x, k0: +turbineK(y.turbine!, x).toFixed(3) }))} />
      </div>
      <p className="hint">Rated output {fmtQ(P, 'power', 0, units)}. The gates are sized so the turbine passes the rated flow at the rated head (K = {v.k0}). Operate it in Operations → Turbine load rejection / acceptance.</p>
      {run && (
        <div className="stats" style={{ marginTop: 8 }}>
          <Stat v={`${((run.maxSpeed - 1) * 100).toFixed(1)} %`} l="Largest speed rise" />
          <Stat v={`${run.tMax.toFixed(2)} s`} l="Time of peak speed" />
          <Stat v={fmtQ(run.power[0], 'power', 0, units)} l="Steady output" />
        </div>
      )}
    </Group>
  );
}
