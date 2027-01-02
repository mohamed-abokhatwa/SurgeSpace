// Editors for the surge protection devices at a junction: hydropneumatic tank, air valve, open surge tank,
// one-way tank, surge anticipation valve, pressure relief valve and discharge to atmosphere / rupture disk.
import { tr } from '../app/i18n';
import type { DeviceKey } from '../engine/active';
import type { ReactNode } from 'react';
import { CurveEditor } from './CurveEditor';
import { DipTankEditor } from './DipTankEditor';
import { deviceDefaults, type ElementKind } from '../app/elements';
import { ElIcon } from './Icons';
import { Group } from './PropGroup';
import { airValveModel, orificeCurve, vesselGeometry, waterDepthOf } from '../engine/devices';
import type { TransientResult } from '../engine/transient';
import type { AirValve, AirValveType, NetNode, OpenTank, ReliefValve, SurgeAnticipationValve, SurgeVessel, VesselShape } from '../engine/types';
import { fmt } from './util';
import { convertLabel, unitOf, useUnits } from '../app/units';
import { OutletEditor } from './ValveEditors';

type SetNode = (id: string, f: (n: NetNode) => NetNode) => void;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

/** Number input; `scale` converts stored SI units to the shown unit (e.g. 1000 for m → mm). Empty = undefined. */
export function Num({ label, value, onChange, scale = 1, step, list, digits = 3, optional }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; scale?: number; step?: number; list?: string; digits?: number; optional?: boolean }) {
  // the SI unit written in the label picks the display unit (m → ft, mm → in, L/s → gpm …) from the unit settings
  const units = useUnits();
  const cv = convertLabel(label, units);
  const k = cv.q && (units.system !== 'SI' || cv.q === 'flow' || cv.q === 'pressureHead') ? unitOf(cv.q, units).f : scale;
  const shownLabel = cv.q && k !== scale ? cv.label : label;
  const useList = k === scale ? list : undefined;
  const shown = value === undefined || !Number.isFinite(value) ? '' : String(+(value * k).toFixed(digits));
  return (
    <label className="field"><span>{(() => { const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(shownLabel); return m && m[2].length <= 12 ? <>{m[1]} <em className="unit">{m[2]}</em></> : shownLabel; })()}</span>
      <input type="number" step={step && k === scale ? step : 'any'} list={useList} value={shown} placeholder={optional ? 'optional' : undefined}
        onChange={(e) => { const v = num(e.target.value); onChange(Number.isFinite(v) ? v / k : undefined); }} />
    </label>
  );
}
const DN_LIST = [25, 50, 80, 100, 150, 200, 250, 300];
const SMALL_LIST = [1.6, 2.4, 3, 5, 8, 12];
export function DeviceDatalists() {
  return (
    <>
      <datalist id="dn-sizes">{DN_LIST.map((d) => <option key={d} value={d}>DN{d}</option>)}</datalist>
      <datalist id="small-sizes">{SMALL_LIST.map((d) => <option key={d} value={d} />)}</datalist>
    </>
  );
}

// ── hydropneumatic tank ──
function VesselEditor({ n, setNode, steadyHead }: { n: NetNode; setNode: SetNode; steadyHead?: number }) {
  const v = n.vessel!;
  const set = (p: Partial<SurgeVessel>) => setNode(n.id, (x) => ({ ...x, vessel: { ...x.vessel!, ...p } }));
  const g = vesselGeometry(v);
  const bottom = v.bottomElev ?? n.elev;
  const waterDepth = v.gasInput === 'precharge' ? undefined : waterDepthOf(g, v.volume - v.gasVolume);
  return (
    <>
      <div className="grid2">
        <label className="field"><span>Shape</span>
          <select value={v.shape ?? 'vertical'} onChange={(e) => set({ shape: e.target.value as VesselShape })}>
            <option value="vertical">Vertical cylinder</option>
            <option value="horizontal">Horizontal cylinder</option>
            <option value="sphere">Sphere</option>
          </select>
        </label>
        <Num label="Volume (m³)" value={v.volume} onChange={(x) => set({ volume: Math.max(x ?? 1, 0.01) })} />
        {v.shape !== 'sphere' && <Num label="Diameter (m)" value={v.diameter} optional onChange={(x) => set({ diameter: x })} />}
        <Num label="Bottom level (m)" value={v.bottomElev} optional onChange={(x) => set({ bottomElev: x })} />
      </div>
      <p className="muted dev-note">{g.shape === 'vertical' ? `Ø ${fmt(g.D, 2)} m × ${fmt(g.L, 2)} m ${tr('high')}` : g.shape === 'horizontal' ? `Ø ${fmt(g.D, 2)} m × ${fmt(g.L, 2)} m ${tr('long')}` : `Ø ${fmt(g.D, 2)} m`} · {tr('bottom at')} {fmt(bottom, 2)} m{waterDepth !== undefined ? ` · ${tr('water at the start')} ${fmt(waterDepth, 2)} m` : ''}</p>
      <div className="grid2">
        <label className="field"><span>Gas given as</span>
          <select value={v.gasInput ?? 'volume'} onChange={(e) => {
            const gi = e.target.value as 'volume' | 'precharge';
            // store a starting pre-charge (about 40 % of the operating pressure, leaving room for water) so the run uses the value shown
            set(gi === 'precharge' && v.prechargeHead === undefined ? { gasInput: gi, prechargeHead: Math.max(1, Math.round(0.4 * ((steadyHead ?? bottom + 30) - bottom))) } : { gasInput: gi });
          }}>
            <option value="volume">Initial gas volume</option>
            <option value="precharge">Bladder pre-charge</option>
          </select>
        </label>
        {v.gasInput === 'precharge'
          ? <Num label="Pre-charge (m, gauge)" value={v.prechargeHead} onChange={(x) => set({ prechargeHead: x ?? 0 })} />
          : <Num label="Initial gas (m³)" value={v.gasVolume} onChange={(x) => set({ gasVolume: Math.min(Math.max(x ?? 0, 0), v.volume) })} />}
        <Num label="Polytropic n" value={v.n} step={0.05} onChange={(x) => set({ n: Math.min(Math.max(x ?? 1.2, 1), 1.4) })} />
        <Num label="Dip tube height (m)" value={v.dipTubeHeight} optional onChange={(x) => set({ dipTubeHeight: x })} />
      </div>
      <label className="row dev-check"><input type="checkbox" checked={!!v.bladder} onChange={(e) => set({ bladder: e.target.checked })} /> {tr('Bladder: gas never reaches the pipe')}</label>
      {steadyHead !== undefined && v.gasInput === 'precharge' && (v.prechargeHead ?? 0) >= steadyHead - bottom && <p className="dev-warn">The pre-charge is at or above the operating pressure (≈{fmt(steadyHead - bottom, 1)} m): the tank would hold no water.</p>}
      <div className="label">Connection</div>
      <div className="grid2">
        <Num label="Diameter (mm)" value={v.connDiameter} scale={1000} list="dn-sizes" digits={0} onChange={(x) => set({ connDiameter: Math.max(x ?? 0.1, 0.01) })} />
        <Num label="Length (m)" value={v.connLength} optional onChange={(x) => set({ connLength: x })} />
        <label className="field"><span>Inflow path</span>
          <select value={v.inlet ?? 'orifice'} onChange={(e) => set({ inlet: e.target.value as 'orifice' | 'checkBypass', bypassDiameter: v.bypassDiameter ?? v.connDiameter / 3 })}>
            <option value="orifice">Connection, K in</option>
            <option value="checkBypass">Valve and bypass</option>
          </select>
        </label>
        <Num label="K out, to the pipe" value={v.kOut} step={0.1} onChange={(x) => set({ kOut: Math.max(x ?? 0, 0) })} />
        {v.inlet === 'checkBypass' ? (
          <>
            <Num label="Bypass Ø (mm)" value={v.bypassDiameter} scale={1000} digits={0} onChange={(x) => set({ bypassDiameter: Math.max(x ?? 0.01, 0.005) })} />
            <Num label="Bypass K" value={v.bypassK ?? 1} step={0.1} onChange={(x) => set({ bypassK: Math.max(x ?? 1, 0) })} />
          </>
        ) : <Num label="K in, to the tank" value={v.kIn} step={0.1} onChange={(x) => set({ kIn: Math.max(x ?? 0, 0) })} />}
      </div>
    </>
  );
}

// ── air valve ──
function AirValveEditor({ n, setNode }: { n: NetNode; setNode: SetNode }) {
  const a = n.airValve!;
  const set = (p: Partial<AirValve>) => setNode(n.id, (x) => ({ ...x, airValve: { ...x.airValve!, ...p } }));
  const type = a.type ?? 'double';
  const usesIn = type !== 'releaseOnly' && type !== 'curve';
  const usesOut = type === 'double' || type === 'threeStage';
  const usesSmall = type !== 'vacuumBreaker' && type !== 'curve';
  return (
    <>
      {a.treatAsJunction && <label className="row"><input type="checkbox" checked onChange={() => set({ treatAsJunction: false })} /> {tr('Left out of the run (imported as a plain junction)')}</label>}
      <div className="grid2">
        <label className="field wide"><span>Type</span>
          <select value={type} onChange={(e) => set({ type: e.target.value as AirValveType })}>
            <option value="double">Double-acting (air in and out)</option>
            <option value="threeStage">Three-stage, anti-slam</option>
            <option value="vacuumBreaker">Vacuum breaker (air in only)</option>
            <option value="releaseOnly">Air release only (small orifice out)</option>
            <option value="curve">Manufacturer flow curves</option>
          </select>
        </label>
        {usesIn && <Num label="Inflow orifice (mm)" value={a.inDiameter} scale={1000} list="dn-sizes" digits={1} onChange={(x) => set({ inDiameter: Math.max(x ?? 0.05, 0.001) })} />}
        {usesOut && <Num label={type === 'threeStage' ? 'Large outflow orifice (mm)' : 'Outflow orifice (mm)'} value={a.outDiameter} scale={1000} list="dn-sizes" digits={1} onChange={(x) => set({ outDiameter: Math.max(x ?? 0.01, 0.0005) })} />}
        {usesSmall && <Num label={type === 'double' ? 'Small orifice (mm)' : 'Small orifice (mm)'} value={a.smallDiameter ?? (type === 'double' ? undefined : Math.max(a.outDiameter / 10, 0.002))} scale={1000} list="small-sizes" digits={1} optional={type === 'double'} onChange={(x) => set({ smallDiameter: x })} />}
        {type === 'threeStage' && <Num label="Switch overpressure (m)" value={a.switchHead ?? 0.3} step={0.05} onChange={(x) => set({ switchHead: Math.max(x ?? 0.3, 0.001) })} />}
        {type === 'threeStage' && <Num label="Or switch at this air volume (L)" optional value={a.switchVolume} scale={1000} digits={1} onChange={(x) => set({ switchVolume: x && x > 0 ? x : undefined })} />}
        <Num label="Air there at the start (L)" value={a.initialAir} scale={1000} digits={1} optional onChange={(x) => set({ initialAir: x && x > 0 ? x : undefined })} />
        {type !== 'vacuumBreaker' && type !== 'releaseOnly' && type !== 'curve' && <Num label="Outlet closes slowly in (s)" value={a.closeTime} step={0.1} optional onChange={(x) => set({ closeTime: x && x > 0 ? x : undefined })} />}
        {type !== 'curve' && type !== 'releaseOnly' && <Num label="Cd inflow" value={a.cdIn ?? 0.6} step={0.05} onChange={(x) => set({ cdIn: Math.min(Math.max(x ?? 0.6, 0.1), 1) })} />}
        {type !== 'curve' && type !== 'vacuumBreaker' && <Num label="Cd outflow" value={a.cdOut ?? 0.6} step={0.05} onChange={(x) => set({ cdOut: Math.min(Math.max(x ?? 0.6, 0.1), 1) })} />}
      </div>
      {type === 'threeStage' && <p className="muted dev-note">Air leaves through the large orifice until the overpressure reaches the switch value, then only through the small orifice. The air left in the pipe cushions the returning water.</p>}
      {type === 'curve' && (
        <>
          <CurveEditor title="Air inflow (vacuum)" xLabel="Pressure difference (kPa)" yLabel="Free air flow (Nm³/h)" value={a.inCurve} onChange={(c) => set({ inCurve: c })} height={130} />
          <CurveEditor title="Air outflow" xLabel="Pressure difference (kPa)" yLabel="Free air flow (Nm³/h)" value={a.outCurve} onChange={(c) => set({ outCurve: c })} height={130} />
          <label className="row"><input type="checkbox" checked={!!a.slamCurve} onChange={(e) => set(e.target.checked ? { slamCurve: (a.outCurve ?? []).map(([p, q]): [number, number] => [p, +(q * 0.1).toFixed(1)]), switchHead: a.switchHead ?? 0.3 } : { slamCurve: undefined })} /> Anti-slam: closes to a small orifice when air leaves fast</label>
          {a.slamCurve && <><Num label="Switch overpressure (m)" value={a.switchHead ?? 0.3} step={0.05} onChange={(x) => set({ switchHead: Math.max(x ?? 0.3, 0.001) })} />
            <CurveEditor title="Air outflow after the switch" xLabel="Pressure difference (kPa)" yLabel="Free air flow (Nm³/h)" value={a.slamCurve} onChange={(c) => set({ slamCurve: c })} height={130} /></>}
          <button className="btn small" onClick={() => {
            const m = airValveModel({ ...a, type: 'double' });
            set({ inCurve: orificeCurve(m.cdAin, true), outCurve: orificeCurve(m.cdAout, false) });
          }}>Start from the orifice sizes</button>
        </>
      )}
    </>
  );
}

// ── relief valve ──
function ReliefEditor({ n, setNode }: { n: NetNode; setNode: SetNode }) {
  const r = n.relief!;
  const set = (p: Partial<ReliefValve>) => setNode(n.id, (x) => ({ ...x, relief: { ...x.relief!, ...p } }));
  const byDiameter = !!r.diameter;
  return (
    <div className="grid2">
      <Num label="Set pressure (m)" value={r.setHead} onChange={(x) => set({ setHead: x ?? 0 })} />
      <label className="field"><span>Capacity given by</span>
        <select value={byDiameter ? 'd' : 'c'} onChange={(e) => set(e.target.value === 'd' ? { diameter: 0.1 } : { diameter: undefined })}>
          <option value="d">Valve size</option>
          <option value="c">Flow at +10 m</option>
        </select>
      </label>
      {byDiameter ? (
        <>
          <Num label="Valve Ø (mm)" value={r.diameter} scale={1000} list="dn-sizes" digits={0} onChange={(x) => set({ diameter: Math.max(x ?? 0.05, 0.005) })} />
          <Num label="Cd" value={r.cd ?? 0.7} step={0.05} onChange={(x) => set({ cd: Math.min(Math.max(x ?? 0.7, 0.1), 1) })} />
          <label className="field"><span>Opened by</span>
            <select value={r.cycle ? 'clock' : 'spring'} onChange={(e) => set(e.target.value === 'clock' ? { cycle: true, openTime: r.openTime ?? 1, closeTime: r.closeTime ?? 20 } : { cycle: undefined })}>
              <option value="spring">Spring, follows the pressure</option>
              <option value="clock">Pilot, opens fully then shuts by time</option>
            </select>
          </label>
          {!r.cycle && <Num label="Fully open above it by (m)" value={r.accumulation} optional onChange={(x) => set({ accumulation: x })} />}
          {!r.cycle && <Num label="Closes at (m)" value={r.closeHead} optional onChange={(x) => set({ closeHead: x })} />}
          <Num label="Back pressure (m)" value={r.backHead} optional onChange={(x) => set({ backHead: x })} />
        </>
      ) : <Num label="Flow at +10 m (L/s)" value={r.capacity} scale={1000} digits={1} onChange={(x) => set({ capacity: Math.max(x ?? 0, 0) })} />}
      <Num label="Opening time (s)" value={r.openTime} optional onChange={(x) => set({ openTime: x && x > 0 ? x : undefined })} />
      <Num label="Closing time (s)" value={r.closeTime} optional onChange={(x) => set({ closeTime: x && x > 0 ? x : undefined })} />
      {!r.openTime && <p className="muted dev-note" style={{ gridColumn: '1 / -1' }}>Without an opening time the valve follows the pressure at once. A real valve is slower, and the peak is then higher: take the time from the maker.</p>}
    </div>
  );
}

// ── open surge tank / one-way tank ──
function TankEditor({ n, setNode }: { n: NetNode; setNode: SetNode }) {
  const t = n.tank!;
  const set = (p: Partial<OpenTank>) => setNode(n.id, (x) => ({ ...x, tank: { ...x.tank!, ...p } }));
  return (
    <>
      <div className="grid2">
        <label className="field wide"><span>Kind</span>
          <select value={t.oneWay ? 'oneway' : t.differential ? 'diff' : 'open'} onChange={(e) => { const k = e.target.value; set({ oneWay: k === 'oneway', differential: k === 'diff' ? (t.differential ?? { riserDiameter: Math.max(t.diameter / 3, 0.3), portArea: Math.PI / 4 * (t.diameter / 3) ** 2 * 0.1, portCd: 0.6 }) : undefined }); }}>
            <option value="open">Open surge tank (standpipe)</option>
            <option value="diff">Differential surge tank (riser and chamber)</option>
            <option value="oneway">One-way (feed) tank</option>
          </select>
        </label>
        <Num label={t.differential ? 'Outer chamber Ø (m)' : 'Tank Ø (m)'} value={t.diameter} onChange={(x) => set({ diameter: Math.max(x ?? 1, 0.05) })} />
        {t.differential && !t.oneWay && (
          <>
            <Num label="Riser Ø (m)" value={t.differential.riserDiameter} onChange={(x) => set({ differential: { ...t.differential!, riserDiameter: Math.min(Math.max(x ?? 0.5, 0.05), t.diameter * 0.95) } })} />
            <Num label="Riser top (m)" value={t.differential.riserTop ?? t.topElev} onChange={(x) => set({ differential: { ...t.differential!, riserTop: x } })} />
            <Num label="Port area (m²)" value={t.differential.portArea} step={0.01} onChange={(x) => set({ differential: { ...t.differential!, portArea: Math.max(x ?? 0.01, 1e-4) } })} />
            <Num label="Port Cd" value={t.differential.portCd ?? 0.6} step={0.05} onChange={(x) => set({ differential: { ...t.differential!, portCd: Math.min(Math.max(x ?? 0.6, 0.1), 1) } })} />
          </>
        )}
        <Num label="Bottom level (m)" value={t.bottomElev} onChange={(x) => set({ bottomElev: x ?? n.elev })} />
        <Num label="Top / overflow (m)" value={t.topElev} onChange={(x) => set({ topElev: x ?? n.elev + 10 })} />
        <Num label="Overflow weir length (m)" value={t.weir?.length} optional onChange={(x) => set({ weir: x && x > 0 ? { coefficient: t.weir?.coefficient ?? 1.8, length: x } : undefined })} />
        {t.weir && <Num label="Weir coefficient" value={t.weir.coefficient} step={0.05} onChange={(x) => set({ weir: { ...t.weir!, coefficient: Math.max(x ?? 1.8, 0.1) } })} />}
        {t.oneWay && <Num label="Water level (m)" value={t.initialLevel} onChange={(x) => set({ initialLevel: x })} />}
        <Num label="Connection Ø (mm)" value={t.connDiameter} scale={1000} list="dn-sizes" digits={0} onChange={(x) => set({ connDiameter: Math.max(x ?? 0.1, 0.01) })} />
        <Num label="K in" value={t.kIn} step={0.1} onChange={(x) => set({ kIn: Math.max(x ?? 0, 0) })} />
        <Num label="K out" value={t.kOut} step={0.1} onChange={(x) => set({ kOut: Math.max(x ?? 0, 0) })} />
      </div>
      {!t.oneWay && (
        <div>
          <div className="label" style={{ marginBottom: 7 }}>{tr('Area that changes with the level (optional)')}</div>
          <CurveEditor xLabel="Level (m)" yLabel="Area (m²)" minPoints={2} value={t.areaCurve} onChange={(rows) => { const ok = rows.filter((r) => r[1] > 0); set({ areaCurve: ok.length >= 2 ? ok : undefined }); }} />
        </div>
      )}
      <p className="muted dev-note">{t.oneWay ? 'A non-return valve lets water flow only from the tank into the pipe, when the pipe head falls below the tank level. Keep the water level below the steady head.' : t.differential ? 'The riser follows the pipe head directly; the chamber fills and empties through the ports, whose loss damps the oscillation. The riser overflows into the chamber. Graphs show both levels.' : 'Open to air; the water level starts at the steady head and moves with the surge. Water above the top spills.'}</p>
    </>
  );
}

// ── surge anticipation valve ──
function SavEditor({ n, setNode }: { n: NetNode; setNode: SetNode }) {
  const s = n.sav!;
  const set = (p: Partial<SurgeAnticipationValve>) => setNode(n.id, (x) => ({ ...x, sav: { ...x.sav!, ...p } }));
  return (
    <>
      <div className="grid2">
        <Num label="Valve Ø (mm)" value={s.diameter} scale={1000} list="dn-sizes" digits={0} onChange={(x) => set({ diameter: Math.max(x ?? 0.05, 0.005) })} />
        <Num label="Cd" value={s.cd ?? 0.6} step={0.05} onChange={(x) => set({ cd: Math.min(Math.max(x ?? 0.6, 0.01), 1) })} />
        <Num label="Opens below (m)" value={s.lowSet} onChange={(x) => set({ lowSet: x ?? 0 })} />
        <Num label="Also opens above (m)" value={s.highSet} optional onChange={(x) => set({ highSet: x })} />
        <Num label="Opening time (s)" value={s.openTime} onChange={(x) => set({ openTime: Math.max(x ?? 1, 0.01) })} />
        {s.closeOn !== 'pressure' && <Num label="Held open (s)" value={s.holdTime} onChange={(x) => set({ holdTime: Math.max(x ?? 0, 0) })} />}
        <Num label="Closing time (s)" value={s.closeTime} onChange={(x) => set({ closeTime: Math.max(x ?? 10, 0.01) })} />
        <label className="field wide"><span>Starts to close</span>
          <select value={s.closeOn ?? 'time'} onChange={(e) => set({ closeOn: e.target.value === 'pressure' ? 'pressure' : undefined })}>
            <option value="time">After the time it is held open</option>
            <option value="pressure">Once the pressure has recovered</option>
          </select>
        </label>
        <label className="field wide"><span>May open again</span>
          <select value={s.again ?? 'closed'} onChange={(e) => set({ again: e.target.value === 'closed' ? undefined : (e.target.value as SurgeAnticipationValve['again']) })}>
            <option value="closed">As soon as it has closed</option>
            <option value="recovered">When the pressure has recovered</option>
            <option value="never">Never</option>
          </select>
        </label>
      </div>
      <p className="muted dev-note">Opens when the pressure first drops below the low set point (the down-surge after a pump trip), so it is already open when the up-surge returns; then closes slowly. Above the high set point it opens at any moment, also while it is closing. Discharges to air.</p>
    </>
  );
}

interface Device { key: DeviceKey; kind: ElementKind; title: string; hint: string; on: boolean; add: () => Partial<NetNode>; edit: () => ReactNode }
function devicesAt(n: NetNode, setNode: SetNode, result: TransientResult | null): Device[] {
  const H0 = result?.steady.heads[n.id], p0 = H0 !== undefined ? H0 - n.elev : undefined;
  return [
    { key: 'vessel', kind: 'airVessel', title: 'Air vessel', on: !!n.vessel && !n.vessel.dipTube, hint: 'Closed tank with an air cushion (surge vessel), with or without a bladder.', add: () => ({ vessel: { volume: 10, gasVolume: 5, n: 1.2, connDiameter: 0.3, kIn: 2.5, kOut: 0.5 } }), edit: () => <VesselEditor n={n} setNode={setNode} steadyHead={H0} /> },
    { key: 'vessel', kind: 'dipTank', title: 'Dipping-tube tank', on: !!n.vessel?.dipTube, hint: 'Tank open to the air through a tube that hangs in it: no compressor.', add: () => deviceDefaults('dipTank', n), edit: () => <DipTankEditor key={n.id} n={n} setNode={setNode} /> },
    { key: 'airValve', kind: 'airValve', title: 'Air valve', on: !!n.airValve, hint: 'Admits air when the pressure drops below atmospheric, and releases it again.', add: () => ({ airValve: { inDiameter: 0.1, outDiameter: 0.025, type: 'double' } }), edit: () => <AirValveEditor key={n.id} n={n} setNode={setNode} /> },
    { key: 'tank', kind: n.tank?.oneWay ? 'feedTank' : 'standpipe', title: 'Standpipe or feed tank', on: !!n.tank, hint: 'Open standpipe, or a one-way feed tank with a non-return valve.', add: () => ({ tank: { diameter: 2, bottomElev: n.elev, topElev: Math.ceil((H0 ?? n.elev + 20) + 10), connDiameter: 0.3, kIn: 1, kOut: 1 } }), edit: () => <TankEditor n={n} setNode={setNode} /> },
    { key: 'sav', kind: 'anticipator', title: 'Anticipator valve', on: !!n.sav, hint: 'Opens on the low-pressure wave so the returning up-surge is discharged.', add: () => ({ sav: { diameter: 0.15, cd: 0.6, lowSet: Math.max(Math.round((p0 ?? 30) * 0.8), 1), openTime: 2, holdTime: 10, closeTime: 30 } }), edit: () => <SavEditor n={n} setNode={setNode} /> },
    { key: 'relief', kind: 'relief', title: 'Pressure relief valve', on: !!n.relief, hint: 'Opens above its set pressure and discharges to air.', add: () => ({ relief: { setHead: Math.round((p0 ?? 50) * 1.15), capacity: 0.1, diameter: 0.1, cd: 0.7, openTime: 0.5, closeTime: 2 } }), edit: () => <ReliefEditor n={n} setNode={setNode} /> },
    { key: 'outlet', kind: n.outlet?.trigger === 'pressure' ? 'burstDisc' : 'blowoff', title: n.outlet?.trigger === 'pressure' ? 'Burst disc' : n.outlet ? 'Blow-off' : 'Blow-off or burst disc', on: !!n.outlet, hint: 'Blow-off, hydrant or burst that opens at a set time, or a burst disc that bursts at a set pressure.', add: () => ({ outlet: { diameter: 0.1, cd: 0.6, trigger: 'time', time: 1, openTime: 0.5 } }), edit: () => <OutletEditor n={n} setOutlet={(p) => setNode(n.id, (x) => ({ ...x, outlet: { ...x.outlet!, ...p } }))} /> },
  ];
}
/** The devices a junction has, each a section with its data. */
export function DeviceEditors({ n, setNode, result }: { n: NetNode; setNode: SetNode; result: TransientResult | null }) {
  const has = devicesAt(n, setNode, result).filter((d) => d.on); if (!has.length) return null;
  const work = (k: DeviceKey, v: boolean) => setNode(n.id, (x) => { const idle = [...(x.idle ?? []).filter((q) => q !== k), ...(v ? [] : [k])]; return { ...x, idle: idle.length ? idle : undefined }; });
  return <><DeviceDatalists />{has.map((d) => { const on = !n.idle?.includes(d.key); return (
    <Group key={d.title} title={tr(d.title)} icon={<ElIcon kind={d.kind} size={18} />} right={on ? undefined : <span className="pill">{tr('out of use')}</span>}>
      {d.edit()}
      <div className="dev-foot"><label className="row" title={tr('It stays in the model with its data; only the run goes without it')}><input type="checkbox" checked={on} onChange={(e) => work(d.key, e.target.checked)} /> {tr('In use')}</label><button className="btn small ghost" onClick={() => setNode(n.id, (x) => ({ ...x, [d.key]: undefined }))}>{tr('Remove')}</button></div>
    </Group>); })}</>;
}
/** What can be added to a junction. */
export function AddDevice({ n, setNode, result }: { n: NetNode; setNode: SetNode; result: TransientResult | null }) {
  const all = devicesAt(n, setNode, result), free = all.filter((d) => !d.on && !(d.key === 'vessel' && n.vessel));
  return <Group title={tr(all.some((d) => d.on) ? 'Add another protection' : 'Add surge protection')}><div className="dev-add">{free.map((d) => <button key={d.title} type="button" title={tr(d.hint)} onClick={() => setNode(n.id, (x) => ({ ...x, ...d.add() }))}><ElIcon kind={d.kind} size={20} /><span>{tr(d.title)}</span></button>)}</div></Group>;
}
