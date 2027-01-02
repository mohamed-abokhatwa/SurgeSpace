// A Bentley water model database (.wtg.sqlite) opened directly: nodes, pipes, pumps, valves, tanks, air valves and
// surge vessels with their data, in SI. The database keeps feet, cubic feet per second and psi whatever units were shown.
import { PIPE_MATERIALS, typicalWall } from './catalogues';
import { dutyCurve } from './guess';
import { solveSteady } from '../engine/steady';
import { turbineK } from '../engine/results';
import { typedStart } from '../engine/typed';
import { lossFromCv, tankBase } from '../engine/tanks';
import { dbControls, dbDay, type DayDb } from './dbDay';
import { curveMassFlow, orificeMassFlow, valveArea } from '../engine/devices';
import { leftBehind, Ledger, receiptFromNotes } from './receipt';
import { SqliteFile, type Row } from './sqliteRead';
import { defaultSettings, type ControlValve, type HeadSchedule, type NetNode, type Network, type Pipe, type Pump, type SurgeVessel, type TransientEvent, type Valve } from '../engine/types';

const FT = 0.3048, CFS = FT ** 3, PSI = 0.70307, LBFT2 = 0.0421401;
const GPM_M3H = 1000 / (3.785411784 * 60); // US gallons a minute in one m³/h
/** A point of an air flow curve: the file keeps psi and US gallons a minute; here kPa and m³/h of free air. */
export const airPoint = (psi: number, gpm: number): [number, number] => [r(Math.abs(psi) * 6.894757, 3), r(Math.abs(gpm) / GPM_M3H, 1)];
/** A valve's discharge coefficient there is the flow it passes at one foot of head, ft³/s: against its bore, Cd = Cv / (A √2g). */
const cdOf = (cv: number, bore: number) => (cv > 0 && bore > 0 ? cv / ((Math.PI / 4) * (bore / FT) ** 2 * Math.sqrt(2 * 32.174)) : 0);
const N = (x: unknown) => (typeof x === 'number' ? x : Number(x ?? 0) || 0);
const r = (x: number, d = 4) => +x.toFixed(d);

/** Relative discharge coefficient against the open stroke s, as that program has it for its valve types (Fok 1987): 1 − (1 − s)^k or s^k. */
export const closingShape = (law: 'butterfly' | 'needle' | 'gate' | 'globe' | 'ball'): [number, number][] => Array.from({ length: 21 }, (_, i): [number, number] => { const s = i / 20, k = { needle: 2, gate: 1.35, globe: 1, ball: 1.35, butterfly: 1.85 }[law]; return [s, r(law === 'ball' || law === 'butterfly' ? s ** k : 1 - (1 - s) ** k, 5)]; });

/** How the flow area of a surge valve follows its stroke, by the code of its type in the file. */
const strokeOf = (code: unknown): { lawCurve?: [number, number][] } => { const k = code === undefined || code === null ? undefined : (['needle', 'gate', 'globe', 'ball', 'butterfly'] as const)[N(code)]; return k && k !== 'globe' ? { lawCurve: closingShape(k) } : {}; };

export interface DbScenario { id: number; label: string; /** The scenario it builds on. */ parent?: number }
/** A moment at which the demands change: which patterns are open and what they take together. */
export interface DbMoment { time: number; label: string; flow: number }
/** `scenario`: the one to open (default: the last one made that others do not build on). */
/** What the file says about the wheel of a pump that runs backwards (one of a few specific speeds to pick from) beside what its duty says. */
const otherWheel = (file: number, p: Pump, q: number, h: number): string => {
  const own = q > 0 && h > 0 ? (p.speed * Math.sqrt(q)) / h ** 0.75 : 0; if (own > 50) return `; its duty means a specific speed of ${Math.round(own)}, not a radial wheel: enter the maker's four-quadrant data`;
  return file > 50 && own > 0 ? `; running backwards it is a radial pump here (specific speed ${Math.round(own)} by its duty), not the one of specific speed ${Math.round(file)} picked in the file` : '';
};
/** A plate that closes a round bore at an even rate: the jet through the part that is still open narrows (Weisbach) and its speed is lost behind it
 *  (Borda), so the valve takes hold long before the last moment, however little it loses when open. As relative area for `k0`. */
const jetLaw = (k0: number): [number, number][] => [0, 0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((o) => [o, o ? +Math.sqrt(k0 / (k0 / o ** 2 + (1 / ((0.62 + 0.38 * o ** 3) * o) - 1) ** 2)).toFixed(6) : 0]);

export function importModelDb(data: Uint8Array, name: string, o: { scenario?: number; /** Moment of the demand patterns, s from their start. */ time?: number; /** Names given to the elements so far: read several scenarios with one of these and an element is called the same in all. */ names?: Map<string, string> } = {}): { network: Network; notes: string[]; scenarios: DbScenario[]; scenario: number; moments: DbMoment[]; time: number } {
  const raw = new SqliteFile(data), led = new Ledger(), asked = new Map<string, Row[]>(), notes: string[] = [];
  // every row remembers what was looked at, so that what the file holds and nobody asked for can be told
  const db = { has: (t: string) => raw.has(t), rows: (t: string) => { const q = raw.rows(t); asked.set(t, q); return led.watch(t, q); } };
  if (!db.has('IdahoPipe_Physical_Data') || !db.has('HMIModelingElement')) throw new Error('This database does not hold a water model.');
  // the scenario: its alternatives, each falling back to its parent
  const scen = db.rows('HMIScenario').filter((s) => !s.IsDeleted), parents = new Set(scen.map((s) => N(s.ParentID))), leaf = scen.filter((s) => !parents.has(N(s.ScenarioID)));
  const s0 = scen.find((s) => N(s.ScenarioID) === o.scenario) ?? leaf[leaf.length - 1] ?? scen[0];
  const parentOf = new Map(db.rows('HMIAlternative').map((a) => [N(a.AlternativeID), a.ParentID === null ? 0 : N(a.ParentID)]));
  const order = new Map<number, number>(); // alternative → how close it is to the scenario
  for (const a of db.rows('HMIScenarioAlternative')) if (s0 && N(a.ScenarioID) === N(s0.ScenarioID)) { let id = N(a.AlternativeID), k = 0; while (id && !order.has(id) && k < 40) { order.set(id, k++); id = parentOf.get(id) ?? 0; } }
  const table = (t: string) => { if (!db.has(t)) return new Map<number, Row>(); const out = new Map<number, Row>(), rank = new Map<number, number>(); for (const x of db.rows(t)) { const id = N(x.DomainElementID), k = order.get(N(x.AlternativeID)) ?? 99; if (!out.has(id) || k < rank.get(id)!) { out.set(id, x); rank.set(id, k); } } return out; };
  // the rows of a table inside a row (a curve, a list of demands) belong to the same alternative as the row they stand in: a scenario with its own curve does not also have the one it replaced
  const list = (t: string) => {
    const m = new Map<number, Row[]>(), owner = t.replace(/_[^_]+$/, '_Data'), from = new Map<number, number>();
    if (owner !== t && db.has(owner)) for (const [id, x] of table(owner)) if (x.AlternativeID !== undefined) from.set(id, N(x.AlternativeID));
    for (const x of db.rows(t)) {
      const id = N(x.DomainElementID ?? x.SupportElementID); if (x.AlternativeID !== undefined) { const a = N(x.AlternativeID); if (!order.has(a)) continue; const mine = from.get(id); if (mine !== undefined) { if (a !== mine) continue; } }
      m.set(id, [...(m.get(id) ?? []), x]);
    }
    return m;
  };

  // the calculation options of the scenario: how long it runs, the wave speed of pipes that have none, a start that was typed in
  const opts = new Set(db.has('HMIScenarioCalculationOptions') ? db.rows('HMIScenarioCalculationOptions').filter((x) => s0 && N(x.ScenarioID) === N(s0.ScenarioID)).map((x) => N(x.CalculationOptionsID)) : []);
  const engines = db.has('HammerNumericalEngine') ? db.rows('HammerNumericalEngine') : [], engine = engines.find((x) => opts.has(N(x.CalculationOptionsID))) ?? engines[0], runs = N(engine?.HammerNumericalEngine_RunDurationTime) || 300;
  const label = new Map<number, string>(), gone = new Set<number>(), used = new Map<string, number>();
  for (const e of db.rows('HMIModelingElement')) { label.set(N(e.ElementID), String(e.Label ?? '').trim()); if (e.IsDeleted) gone.add(N(e.ElementID)); }
  const scenarios = scen.map((s): DbScenario => ({ id: N(s.ScenarioID), label: label.get(N(s.ScenarioID)) || `Scenario ${N(s.ScenarioID)}`, ...(N(s.ParentID) ? { parent: N(s.ParentID) } : {}) }));
  if (scen.length > 1) notes.push(`The file holds ${scen.length} scenarios${scen.length <= 6 ? ` (${scenarios.map((s) => s.label).join(', ')})` : ''}; "${scenarios.find((s) => s.id === N(s0.ScenarioID))!.label}" was taken.`);
  // one name for one element, also over several scenarios of the file read one after the other
  const taken = new Set(o.names?.values()); const uid = (want: string, key: string) => { const had = o.names?.get(key); if (had) return had; let k = used.get(want) ?? 0, id: string; do { k++; id = k > 1 ? `${want} (${k})` : want; } while (taken.has(id)); used.set(want, k); if (o.names) { o.names.set(key, id); taken.add(id); } return id; };
  const active = new Map<number, boolean>();
  for (const t of ['BaseIdahoNode', 'BaseLink', 'BaseDirectedNode']) for (const [id, x] of table(`${t}_HMIActiveTopology_Data`)) active.set(id, !!x.HMIActiveTopologyIsActive);
  const live = (id: number) => !gone.has(id) && active.get(id) !== false;
  const kinds = new Map<number, string>();
  for (const t of ['IdahoJunction', 'IdahoHydrant', 'IdahoReservoir', 'IdahoTank', 'AirValve', 'HydropneumaticTank', 'DischargeToAtmosphere', 'SurgeTank', 'CheckValve', 'StandardPump', 'VariableSpeedPumpBattery', 'PRV', 'PSV', 'PBV', 'FCV', 'TCV', 'GPV', 'OrificeBetweenTwoPipes', 'ValveWithLinearAreaChange', 'Turbine', 'SavSrv', 'RuptureDisk', 'PeriodicHeadFlow']) for (const x of db.rows(t)) kinds.set(N(x.DomainElementID), t);

  const elev = new Map<number, number>(), xy = new Map<number, [number, number]>();
  for (const t of ['BaseIdahoNode', 'BaseDirectedNode']) {
    for (const [id, x] of table(`${t}_Physical_Data`)) elev.set(id, r(N(x.Physical_NodeElevation) * FT));
    for (const [id, x] of table(`${t}_HmiDataSetGeometry_Data`)) { const g = x.HMIGeometry; if (g instanceof Uint8Array && g.length >= 21) { const v = new DataView(g.buffer, g.byteOffset, g.byteLength), le = g[0] === 1; xy.set(id, [r(v.getFloat64(5, le) * FT, 2), r(v.getFloat64(13, le) * FT, 2)]); } }
  }

  // ── nodes ──
  const nodes: NetNode[] = [], pipes: Pipe[] = [], pumps: Pump[] = [], valves: Valve[] = [], idOf = new Map<number, string>(), split = new Map<number, { s: string; d: string; down: number }>(), skipped = new Map<string, number>();
  // demands follow time patterns: the surge starts from one moment, not from the sum of everything that is ever opened
  const curve = new Map<number, [number, number][]>(), begin = new Map<number, number>();
  if (db.has('IdahoPattern')) for (const x of db.rows('IdahoPattern')) begin.set(N(x.SupportElementID), x.IdahoPattern_PatternStartingMultiplier === null || x.IdahoPattern_PatternStartingMultiplier === undefined ? 1 : N(x.IdahoPattern_PatternStartingMultiplier));
  if (db.has('IdahoPattern_PatternCurve')) for (const x of db.rows('IdahoPattern_PatternCurve')) { const k = N(x.SupportElementID); curve.set(k, [...(curve.get(k) ?? []), [N(x.PatternCurve_TimeFromStart), N(x.PatternCurve_Multiplier)]]); }
  for (const c of curve.values()) c.sort((p, q) => p[0] - q[0]);
  const factor = (k: number, t: number) => { let v = begin.get(k) ?? 1; for (const [at, m] of curve.get(k) ?? []) if (at <= t + 1e-6) v = m; return v; };
  const draws = [...list('IdahoDemandNode_Demand_DemandCollection')].flatMap(([id, a]) => a.map((x) => ({ id, q: N(x.DemandCollection_BaseFlow) * CFS, k: N(x.DemandCollection_DemandPattern) }))), when = o.time ?? 0;
  const demand = new Map<number, number>(); for (const d of draws) demand.set(d.id, (demand.get(d.id) ?? 0) + d.q * (d.k ? factor(d.k, when) : 1));
  const T = Object.fromEntries(['IdahoReservoir_Hammer_Data', 'IdahoTank_Physical_Data', 'ConventionalTank_Physical_Data', 'ConventionalTank_InitialSettings_Data', 'AirValve_Hammer_Data', 'CheckValve_Hammer_Data', 'HydropneumaticTank_Hammer_Data', 'HydropneumaticTank_Physical_Data', 'HydropneumaticTank_InitialSettings_Data', 'SurgeTank_Hammer_Data', 'BaseDirectedNode_HMIDataSetTopology_Data', 'BaseLink_HMIDataSetTopology_Data', 'BaseLink_Physical_Data', 'IdahoPipe_Physical_Data', 'IdahoPipe_Hammer_Data', 'IdahoPipe_InitialSettings_Data', 'StandardPump_Physical_Data', 'BasePump_InitialSettings_Data', 'BasePump_Hammer_Data', 'BaseValve_Physical_Data', 'BaseValve_InitialSettings_Data', 'BaseValve_Hammer_Data', 'TCV_Hammer_Data', 'TCV_Physical_Data', 'TCV_InitialSettings_Data', 'PressureValve_InitialSettings_PressureValveSetting_ValvePressureType', 'PressureValve_InitialSettings_PressureValveSetting_ValveHGLType', 'BaseLink_HmiDataSetGeometry_Data', 'SavSrv_Hammer_Data', 'RuptureDisk_Hammer_Data', 'PeriodicHeadFlow_Hammer_Data', 'VariableSpeedPumpBattery_Physical_Data', 'VariableSpeedPumpBattery_Hammer_Data', 'Turbine_Hammer_Data', 'Turbine_InitialSettings_Data', 'DischargeToAtmosphere_Hammer_Data', 'BaseOrifice_Hammer_Data', 'ValveWithLinearAreaChange_Hammer_Data', 'ValveWithLinearAreaChange_Physical_Data', 'FCV_InitialSettings_Data', 'SurgeTank_Physical_Data', 'PRV_Hammer_Data', 'PSV_Hammer_Data', 'PBV_Hammer_Data', 'FCV_Hammer_Data', 'GPV_Hammer_Data', 'GPV_Physical_Data', 'FCV_Physical_Data', 'PressureValve_InitialSettings_Data', 'PressureValve_Physical_Data', 'OrificeBetweenTwoPipes_Hammer_Data'].map((t) => [t, table(t)])) as Record<string, Map<number, Row>>;
  const levels = list('HydropneumaticTank_Hammer_VariableLevelCurve');
  // air flow curves of the makers, stored in standard cubic feet a minute (70 °F) and psi: Nm³/h and kPa here
  const airCurves = new Map([...list('AirFlowCurve_AirFlowPressureCurve')].map(([id, a]) => [id, a.map((x) => airPoint(N(x.AirFlowPressureCurve_Pressure), N(x.AirFlowPressureCurve_Flow))).sort((p, q) => p[0] - q[0])]));
  // the bore of the pipes at a point: tells whether a valve size in the file is in feet or in inches
  const bore = (id: number) => { let d = 0; for (const [k, x] of T.BaseLink_HMIDataSetTopology_Data) if (N(x.HMITopologyStartNodeID) === id || N(x.HMITopologyStopNodeID) === id) d = Math.max(d, N(T.IdahoPipe_Physical_Data.get(k)?.Physical_PipeDiameter) * FT); return d; };
  const plainOut: string[] = [], toCheck: string[] = [], timesOf = (x: Row, name: RegExp) => N(Object.entries(x).find(([k]) => name.test(k))?.[1]);
  const ratios = list('ConventionalTank_Physical_DepthRatioVolumeRatioCurve'), ways = list('DischargeToAtmosphere_Hammer_PressureHeadVsFlowCurve');
  const directed = new Set(['StandardPump', 'VariableSpeedPumpBattery', 'PRV', 'PSV', 'PBV', 'FCV', 'TCV', 'GPV', 'CheckValve', 'OrificeBetweenTwoPipes', 'ValveWithLinearAreaChange', 'Turbine']);
  // only what the pipes in use touch
  const topo = [...T.IdahoPipe_Physical_Data.keys()].filter(live).map((id) => ({ id, a: N(T.BaseLink_HMIDataSetTopology_Data.get(id)?.HMITopologyStartNodeID), b: N(T.BaseLink_HMIDataSetTopology_Data.get(id)?.HMITopologyStopNodeID) })).filter((p) => p.a && p.b);
  const touched = new Set(topo.flatMap((p) => [p.a, p.b]));
  const surge: string[] = [], levelled: { id: string; set: number }[] = [], offSize: string[] = [], freeEnds: string[] = [], bare: string[] = [], chambers: string[] = [], odd: string[] = []; let vented = 0, airs = 0, curved = 0;
  const fills: { n: NetNode; pipe: number; top?: number; start?: number; closed?: number; cv?: number; law?: 'butterfly' | 'needle' | 'gate' | 'globe' | 'ball' }[] = [], tankSays: string[] = [];
  for (const id of touched) {
    const kind = kinds.get(id) ?? 'IdahoJunction', z = elev.get(id) ?? 0, [x, y] = xy.get(id) ?? [0, 0], lb = label.get(id) || `N${id}`;
    if (directed.has(kind)) {
      const down = N(T.BaseDirectedNode_HMIDataSetTopology_Data.get(id)?.HMITopologyDownstreamLinkID) || topo.find((p) => p.a === id)?.id || 0, s = uid(`${lb}-S`, `${id}s`), d = uid(`${lb}-D`, `${id}d`);
      nodes.push({ id: s, kind: 'junction', x: x - 0.5, y, elev: z }, { id: d, kind: 'junction', x: x + 0.5, y, elev: z }); split.set(id, { s, d, down }); continue;
    }
    const nid = uid(lb, `${id}`); idOf.set(id, nid);
    const n: NetNode = { id: nid, kind: 'junction', x, y, elev: z }; nodes.push(n);
    if (demand.get(id)) n.demand = r(demand.get(id)!, 6);
    if (kind === 'IdahoReservoir') { n.kind = 'reservoir'; n.head = z; const inv = T.IdahoReservoir_Hammer_Data.get(id); const low = inv ? r(N(inv.Hammer_InvertElevation) * FT) : z - 1, none = low === 0 && z > 30; n.elev = none ? r(z - 1) : Math.min(z, low); if (n.elev >= z) n.elev = r(z - 1); if (none) bare.push(lb); } // zero is what stands there when nobody entered a bottom: it would read as a pressure of the whole height
    else if (kind === 'DischargeToAtmosphere') {
      // an orifice that is always open, a valve that opens or closes, or a table of pressures and flows; its size follows from a typical flow and pressure drop
      const h = T.DischargeToAtmosphere_Hammer_Data.get(id), b = T.BaseOrifice_Hammer_Data.get(id), what = N(h?.DischargeElementType), drop = N(b?.Hammer_OrificePressureDrop) * PSI, q = N(b?.Hammer_OrificeFlow) * CFS, tab = (ways.get(id) ?? []).map((w): [number, number] => [r(N(w.PressureHeadVsFlowCurve_PressureHead) * FT, 3), r(N(w.PressureHeadVsFlowCurve_Flow) * CFS, 6)]).sort((p1, p2) => p1[0] - p2[0]);
      const last = tab[tab.length - 1], [p0, q0] = what === 2 && last ? last : [drop, q], ends = topo.filter((p) => p.a === id || p.b === id).length, dia = p0 > 0 && q0 > 0 ? r(Math.sqrt((4 * q0) / (Math.PI * 0.6 * Math.sqrt(2 * 9.80665 * p0))), 4) : 0, t0 = N(h?.ValveType_TimeToStartOperating), T0 = N(h?.ValveType_TimeFullyOpenOrClose), typedOut = engine?.HammerNumericalEngine_SpecifyInitialConditions ? topo.reduce((a, p) => { const f = N(T.IdahoPipe_Hammer_Data.get(p.id)?.Hammer_InitialFlow); return a + (p.b === id ? f : p.a === id ? -f : 0); }, 0) : 0, /* a typed start that already flows through it: then it can only close */ shut = N(h?.ValveType_InitialStatus) === 2 && !(typedOut > 0), gas = N(h?.OrificeType_InitialGasVolume) * CFS, air = gas > 0 ? { initialAir: r(gas, 5) } : {};
      if (h && !(dia > 0)) plainOut.push(`${lb}: no size in the file, so nothing leaves there`);
      else if (!h || (what === 0 && p0 < 0.3 && ends === 1 && !gas)) { freeEnds.push(lb); n.kind = 'reservoir'; n.head = z; n.topInlet = z; n.elev = r(z - 1); }
      else if (what === 1 && shut) { n.outlet = { diameter: dia, cd: 0.6, trigger: 'time', time: r(t0, 3), openTime: r(T0, 3) }; plainOut.push(`${lb}: opens from ${r(t0, 2)} s over ${r(T0, 2)} s, Ø ${Math.round(dia * 1000)} mm`); }
      else { const moves = what === 1 && !shut && t0 < runs; n.outlet = { diameter: dia, cd: 0.6, trigger: 'time', closes: true, ...(what === 2 && tab.length > 1 ? { curve: tab } : {}), ...(moves ? { time: r(t0, 3), openTime: r(T0, 3) } : {}), ...air }; plainOut.push(`${lb}: ${moves ? `runs, and closes from ${r(t0, 2)} s over ${r(T0, 2)} s` : 'open all the time'}, Ø ${Math.round(dia * 1000)} mm${what === 2 ? ' (by its table of pressures and flows)' : ''}${gas ? `, with ${r(gas, 3)} m³ of air in front of it` : ''}`); }
    }
    else if (kind === 'IdahoTank') {
      const p = T.IdahoTank_Physical_Data.get(id), c = T.ConventionalTank_Physical_Data.get(id), i = T.ConventionalTank_InitialSettings_Data.get(id), base = c ? r(N(c.Physical_TankBaseElevation) * FT) : z;
      n.kind = 'reservoir'; n.elev = base; n.head = i ? r(N(i.InitialSettings_TankInitialElevation) * FT) : base; if (n.head < base) n.head = r(base + N(i?.InitialSettings_TankInitialLevel) * FT);
      // one tank for the day and for the surge: its levels above the bottom, its size, and the pipe that fills it
      const dT = N(c?.TankSection) === 1 && N(c?.NonCircularTankSectionType_TankAverageArea) > 0 ? Math.sqrt((4 * N(c!.NonCircularTankSectionType_TankAverageArea)) / Math.PI) * FT : N(c?.CircularTankSectionType_TankDiameter) * FT, hi = N(c?.Physical_TankMaximumElevation) * FT, lo = Math.max(base, N(c?.Physical_TankMinimumElevation) * FT), rat = ratios.get(id)?.map((q): [number, number] => [N(q.DepthRatioVolumeRatioCurve_DepthRatio), N(q.DepthRatioVolumeRatioCurve_VolumeRatio)]).sort((q1, q2) => q1[0] - q2[0]), Vt = N(c?.VariableAreaTankSectionType_TotalActiveVolume) * CFS, dead = N(c?.Physical_InactiveVolume) * CFS, form = N(c?.TankSection) === 2 && rat && rat.length > 1 && Vt > 0;
      if ((dT > 0 || form) && hi > lo) {
        const lv = (e: number) => r(Math.max(0, e - base)), D = dT > 0 ? dT : Math.sqrt((4 * Vt) / (Math.PI * (hi - lo)));
        n.storage = { initLevel: r(n.head - base), minLevel: lv(lo), maxLevel: r(Math.max(hi - base, n.head - base)), diameter: r(D), ...(c?.Physical_CanOverflow ? { overflow: true } : {}), ...(form ? { volumeCurve: [...(lo > base + 1e-3 ? [[0, 0] as [number, number]] : []), ...rat!.map(([d, v]): [number, number] => [lv(lo + d * (hi - lo)), r(dead + v * Vt)])] } : {}) };
        if (n.head < lo - 0.01 || n.head > hi + 0.01) tankSays.push(`${lb} starts at ${r(n.head, 2)} m, outside its range of ${r(lo, 2)} to ${r(hi, 2)} m`);
        const own = p?.Physical_HasSeparateInlet, top = N(p?.Physical_InletInvertLevel) * FT; if (own || (own === undefined && p?.Physical_TankFillsFromTop)) fills.push({ n, pipe: N(p!.Physical_InletPipe), ...(p!.Physical_TankFillsFromTop ? { top: r(top) } : {}), ...(p!.Physical_InletValveThrottles ? { start: r(N(p!.Physical_StartsToCloseLevel) * FT), closed: r(N(p!.Physical_FullyClosedLevel) * FT), cv: (N(p!.Physical_InletValveDischargeCoefficient) * CFS) / Math.sqrt(FT), law: (['butterfly', 'needle', 'gate', 'globe', 'ball'] as const)[N(p!.ValveType)] } : {}) });
      } else tankSays.push(`${lb} has no size in the file and was taken as a reservoir`);
    } else if (kind === 'AirValve') {
      const a = T.AirValve_Hammer_Data.get(id); if (!a) continue; airs++;
      // a slow-closing valve has one opening for both ways, the outlet's; what stands beside it belongs to another type
      const t = N(a.AirValveType), out = N(a.Hammer_AirOutflowOrificeDiameter) * FT, inD = (t === 0 && out) || N(a.Hammer_AirInflowOrificeDiameter) * FT, small = N(a.Hammer_SmallAirOutflowOrificeDiameter) * FT, large = N(a.Hammer_LargeAirOutflowDiameter) * FT;
      n.airValve = { inDiameter: r(inD, 5), outDiameter: r((t === 2 && large) || out || inD, 5), type: t === 2 ? 'threeStage' : t === 3 ? 'vacuumBreaker' : 'double', ...(small ? { smallDiameter: r(small, 5) } : {}) };
      // the slow closing of the outlet, the air that is there at the start, and the change of orifice at a volume instead of a pressure
      const slow = N(a.Hammer_TimeToClose), at0 = N(a.Hammer_InitialAirVolume) * CFS, turn = N(a.Hammer_TransitionVolume) * CFS, more = { ...(slow > 0 && t === 0 ? { closeTime: r(slow, 3) } : {}), ...(at0 > 0 ? { initialAir: r(at0, 6) } : {}), ...(t === 2 && N(a.AirValveTransitionType) === 0 && turn > 0 ? { switchVolume: r(turn, 6) } : {}) };
      if (N(a.AirFlowCalculationMethod) === 1) { // the maker's curves instead of orifices
        const inC = airCurves.get(N(a.Hammer_AirInflowOrificeAirFlowCurve)), three = t === 2, outC = airCurves.get(N(three ? a.Hammer_LargeAirOutflowOrificeAirFlowCurve : a.Hammer_AirOutflowOrificeAirFlowCurve)), slam = three ? airCurves.get(N(a.Hammer_SmallAirOutflowOrificeAirFlowCurve)) : undefined;
        if (inC?.length && outC?.length) {
          // with curves the openings written beside them are not used by that program, and often belong to another valve
          const need = Math.sqrt((4 / Math.PI) * Math.max(0, ...inC.filter(([dp]) => dp > 1).map(([dp]) => curveMassFlow(inC, dp) / orificeMassFlow(1, 101325, Math.max(101325 - dp * 1000, 1))))), wide = need > 1.03 * Math.max(inD, out);
          if (wide) odd.push(`${n.id} (${Math.round(inD * 1000)} → ${Math.round(need * 1000)} mm)`);
          n.airValve = { inDiameter: r(wide ? need : inD, 5), outDiameter: r(wide ? need : out || inD, 5), type: 'curve', inCurve: inC, outCurve: outC, ...(slam?.length ? { slamCurve: slam, switchHead: r(N(a.Hammer_TransitionPressure) * PSI, 3) } : {}) }; curved++; }
      }
      Object.assign(n.airValve, more);
    } else if (kind === 'HydropneumaticTank') {
      const h = T.HydropneumaticTank_Hammer_Data.get(id), p = T.HydropneumaticTank_Physical_Data.get(id); if (!h || !p) continue;
      const form = N(h.HydroTankType), dip = form === 2, lv = levels.get(id)?.map((q): [number, number] => [N(q.VariableLevelCurve_LiquidLevel) * FT, N(q.VariableLevelCurve_EquivalentDiameter) * FT]).sort((a, b) => a[0] - b[0]);
      // a tank described by its table of levels and diameters often has no volume or base of its own
      const vt = lv && lv.length > 1 ? lv.slice(1).reduce((q, x, i) => q + (Math.PI / 4) * (x[0] - lv[i][0]) * ((x[1] ** 2 + x[1] * lv[i][1] + lv[i][1] ** 2) / 3), 0) : 0, high = lv && lv.length > 1 ? lv[lv.length - 1][0] - lv[0][0] : 0;
      const V = N(p.Physical_HydropneumaticTankVolume) * CFS || vt, bottom = N(p.Physical_HydroTankBaseElevation) * FT || (lv?.length ? lv[0][0] : z), D = vt > 0 && Math.abs(vt - V) < 0.05 * V ? Math.sqrt((4 * vt) / (Math.PI * high)) : lv?.length ? Math.max(...lv.map((q) => q[1])) : undefined; // the table narrows to its nozzle at both ends: the body is its widest part
      if (vt > 0 && Math.abs(vt - V) >= 0.05 * V) offSize.push(`${lb} (${r(V, 1)} m³, table ${r(vt, 1)} m³)`);
      const conn = N(h.Hammer_TankInletOrificeDiameter) * FT || 0.1, k = N(p.Physical_InflowMinorLossCoefficient) || 1, ratio = N(h.Hammer_HydroTankPneumRatioOfLosses) || 1;
      // the gas typed for the surge counts only for a tank that the steady state takes as a junction; else what its water leaves free
      const water = N(T.HydropneumaticTank_InitialSettings_Data.get(id)?.InitialSettings_HydropneumaticTankInitialLiquidVolume) * CFS, free = !p.Physical_HydroTreatAsJunction && water > 0 && water < V, gas0 = free ? V - water : Math.min(N(h.Hammer_InitialVolumeOfGas) * CFS, V);
      const v: SurgeVessel = { volume: r(V), gasVolume: r(gas0), n: N(h.Hammer_GasLawExponent) || 1.2, connDiameter: r(conn), kIn: r(k * ratio), kOut: r(k), shape: 'vertical', ...(D ? { diameter: r(D) } : {}), bottomElev: r(bottom) };
      if (form === 0 && h.Hammer_HasBladder) { v.bladder = true; v.gasInput = 'precharge'; v.prechargeHead = r(N(h.Hammer_GasPresetPressure) * PSI, 2); if (!(v.prechargeHead > 0)) notes.push(`The bladder of ${lb} has no preset pressure in the file, which means air at the pressure outside: the tank then holds hardly any gas at work. Enter the real preset pressure.`); } // the bladder fills the whole tank at its preset pressure
      else if (form === 0 && !(v.gasVolume > 0)) { v.gasVolume = r(V / 3); notes.push(`Surge vessel ${lb} has no gas volume in the file: a third of the tank was put in for it. Enter its gas volume.`); }
      if (form === 1 && free) toCheck.push(`tank ${lb} is a vented tank in the file, with ${r(gas0, 2)} m³ of gas above its water: it was read as a closed tank with that gas. Its vent, which lets air in once the pressure there is below zero, is not carried over`);
      else if (form === 1) { // a tank with a vent at its top: full of water at work, and air comes and goes through the vent once the pressure has gone
        const inch = (d: unknown) => r((N(d) * FT) / 12), air = inch(h.Hammer_HTAirInflowOrificeDiameter) || 0.05; v.dipTube = { length: 0.05, diameter: Math.max(air, inch(h.Hammer_HTAirOutflowOrificeDiameter), 0.01), airIn: air, airOut: inch(h.Hammer_HTAirOutflowOrificeDiameter) || air }; v.gasVolume = 0; n.guess = [...(n.guess ?? []), 'vessel']; vented++; toCheck.push(`tank ${lb} is a vented tank in the file: it was read as a dipping-tube tank with a very short tube, full of water at work, with its vents of ${Math.round(1000 * air)} and ${Math.round(1000 * v.dipTube.airOut!)} mm`); }
      if (dip) { const top = N(h.Hammer_TopElevationDippingTube) * FT, bot = N(h.Hammer_BottomElevationDippingTube) * FT; v.dipTube = { length: r(top - bot), // these three are stored in inches, unlike every other diameter of the database
        diameter: r(N(h.Hammer_DippingTubeDiameter) * FT / 12), ...(N(h.Hammer_HTAirInflowOrificeDiameter) ? { airIn: r(N(h.Hammer_HTAirInflowOrificeDiameter) * FT / 12), airOut: r(N(h.Hammer_HTAirOutflowOrificeDiameter) * FT / 12) } : {}) }; if (v.gasVolume > 0 && !free) v.gasInput = 'volume'; vented++; // not typed for the surge: what the chamber traps as it fills
        // the air above the tube's lower end has its own volume in the file, and it sets the pressure of the return: the body is given the diameter that holds it
        const chamber = N(h.Hammer_CompressionChamberVolume) * CFS, rise = top - bot; if (chamber > 0 && rise > 0 && chamber < V && !(vt > 0 && Math.abs(vt - V) < 0.05 * V)) { // (a table of levels that agrees with the volume says it better)
          const now = v.diameter ? (Math.PI / 4) * v.diameter ** 2 * rise : 0; if (Math.abs(now - chamber) > 0.05 * chamber) { v.diameter = r(Math.sqrt((4 * chamber) / (Math.PI * rise))); chambers.push(`${lb} (${r(chamber, 2)} m³, Ø ${r(v.diameter, 2)} m)`); } } }
      n.vessel = v;
    } else if (kind === 'SurgeTank') {
      const h = T.SurgeTank_Hammer_Data.get(id), c = T.ConventionalTank_Physical_Data.get(id); if (!h || !c) continue;
      const base = N(c.Physical_TankBaseElevation) * FT, top = N(c.Physical_TankMaximumElevation) * FT, low = Math.max(base, N(c.Physical_TankMinimumElevation) * FT), form = N(c.TankSection), curve = ratios.get(id)?.map((q): [number, number] => [N(q.DepthRatioVolumeRatioCurve_DepthRatio), N(q.DepthRatioVolumeRatioCurve_VolumeRatio)]).sort((p, q) => p[0] - q[0]), V = N(c.VariableAreaTankSectionType_TotalActiveVolume) * CFS;
      // a shaft with chambers: the slope of volume against level is its area
      const areas: [number, number][] = []; if (form === 2 && curve && curve.length > 1 && V > 0) for (let k = 1; k < curve.length; k++) { const [a0, v0] = curve[k - 1], [a1, v1] = curve[k]; if (!(a1 > a0)) continue; const A = r((V * (v1 - v0)) / ((a1 - a0) * (top - low)), 3), z0 = low + a0 * (top - low), z1 = low + a1 * (top - low), e = Math.min(0.01, (z1 - z0) / 4); if (A > 0) areas.push([r(z0 + e, 3), A], [r(z1 - e, 3), A]); }
      const D = form === 1 && N(c.NonCircularTankSectionType_TankAverageArea) > 0 ? Math.sqrt((4 * N(c.NonCircularTankSectionType_TankAverageArea)) / Math.PI) * FT : areas.length ? Math.sqrt((4 * V) / (Math.PI * (top - low))) : N(c.CircularTankSectionType_TankDiameter) * FT, loss = N(h.Hammer_SurgeTankHeadlossCoefficient) || 1, wc = N(h.SimpleType_WeirCoefficient) * Math.sqrt(FT), wl = N(h.SimpleType_WeirLength) * FT;
      n.tank = { diameter: r(D) || 1, bottomElev: r(base), topElev: r(top), connDiameter: r(N(h.Hammer_TankOrificeDiameter) * FT) || 0.1, kIn: r(loss * (N(h.Hammer_SurgeTankRatioOfLosses) || 1)), kOut: loss, ...(areas.length ? { areaCurve: areas } : {}), ...(wc > 0 && wl > 0 ? { weir: { coefficient: r(wc, 3), length: r(wl, 3) } } : {}), ...(h.SimpleType_HasCheckValve ? { oneWay: true } : {}) };
      if (!T.SurgeTank_Physical_Data.get(id)?.Physical_SurgeTreatAsJunction) { const set = N(T.ConventionalTank_InitialSettings_Data.get(id)?.InitialSettings_TankInitialElevation) * FT; if (set > base) { if (n.tank.oneWay) n.tank.initialLevel = r(set, 3); else levelled.push({ id: nid, set }); } }
    }
    else if (kind === 'SavSrv' && T.SavSrv_Hammer_Data.get(id)) { // one element for a valve that opens on low pressure (type 0), on high pressure (1), or on both (2)
      const h = T.SavSrv_Hammer_Data.get(id)!, does = h.SavSrvType === undefined || h.SavSrvType === null ? 2 : N(h.SavSrvType), dA = r(N(h.Hammer_SavDiameter) * FT, 5), dR = r(N(h.Hammer_SrvDiameter) * FT, 5), low = N(h.Hammer_SavThresholdPressure) * PSI, high = N(h.Hammer_SrvThresholdPressure) * PSI, cA = cdOf(N(h.Hammer_SavDischargeCoefficient), dA), cR = cdOf(N(h.Hammer_SrvDischargeCoefficient), dR), said: string[] = [];
      if (does !== 1 && low > 0 && dA > 0) {
        const byP = N(h.SavClosureTrigger) === 1; n.sav = { diameter: dA, cd: cA > 0 ? r(Math.min(cA, 1), 4) : 0.6, lowSet: r(low, 2), again: byP ? ('recovered' as const) : ('never' as const), ...strokeOf(h.SavType), openTime: r(N(h.Hammer_TimeForSavToOpen), 3) || 1, holdTime: r(N(h.Hammer_TimeSavStaysFullyOpen), 3), ...(byP ? { closeOn: 'pressure' as const } : {}), closeTime: r(N(h.Hammer_TimeForSavToClose), 3) || 10 };
        said.push(`opens below ${n.sav.lowSet} m (${Math.round(dA * 1000)} mm, Cd ${r(n.sav.cd!, 3)}; ${n.sav.openTime} s to open, ${byP ? 'closing once the pressure is back above that' : `${n.sav.holdTime} s open`}, ${n.sav.closeTime} s to close)`);
      }
      if (does !== 0 && high > 0 && dR > 0) { // spring, lb/in: the disc lifts by a quarter of its bore when the pressure on it has pressed the spring that far
        const timed = N(h.SrvControlType) === 1, more = timed ? 0 : (N(h.Hammer_SpringConstant) / (Math.PI * (dR / 0.0254))) * PSI, tO = timed ? timesOf(h, /Srv.*Open|OpenSrv/i) : 0, tC = timed ? timesOf(h, /Srv.*Close|CloseSrv/i) : 0;
        n.relief = { setHead: r(high, 2), capacity: 0, diameter: dR, cd: cR > 0 ? r(Math.min(cR, 1), 4) : 0.7, ...(more > 0 ? { accumulation: r(more, 2) } : {}), ...(timed ? { cycle: true } : {}), ...strokeOf(h.SrvValveType), ...(tO > 0 ? { openTime: r(tO, 3) } : {}), ...(tC > 0 ? { closeTime: r(tC, 3) } : {}) }; said.push(`opens above ${n.relief.setHead} m (${Math.round(dR * 1000)} mm${more > 0 ? `, fully open ${r(more, 1)} m higher by its spring` : timed ? `, ${r(tO, 2)} s to open and ${r(tC, 2)} s to shut` : ''})`);
        if (!timed && !(more > 0)) { n.guess = [...(n.guess ?? []), 'relief']; toCheck.push(`relief valve ${lb}: it has no spring in the file, so it was taken fully open 10 % above its opening pressure`); }
      }
      if (said.length) surge.push(`${lb} ${said.join(' and ')}`); else skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
    } else if (kind === 'RuptureDisk' && N(T.RuptureDisk_Hammer_Data.get(id)?.Hammer_RuptureDiskPressureThreshold) > 0) {
      n.outlet = { trigger: 'pressure', burstHead: r(N(T.RuptureDisk_Hammer_Data.get(id)!.Hammer_RuptureDiskPressureThreshold) * PSI, 2), diameter: 0, cd: 0.6, openTime: 0 }; const b = T.BaseOrifice_Hammer_Data.get(id), dh = N(b?.Hammer_OrificePressureDrop) * PSI, q = N(b?.Hammer_OrificeFlow) * CFS, sized = dh > 0 && q > 0; n.outlet.diameter = sized ? r(Math.sqrt((4 * q) / (Math.PI * 0.6 * Math.sqrt(2 * 9.80665 * dh))), 4) : r(bore(id) || 0.1, 4);
      if (sized) plainOut.push(`${lb}: a disc that bursts at ${n.outlet.burstHead} m, Ø ${Math.round(n.outlet.diameter * 1000)} mm`); else { n.guess = [...(n.guess ?? []), 'outlet']; toCheck.push(`burst disc ${lb}: bursts at ${n.outlet.burstHead} m; its size is not in the file, the bore of the pipe was put in`); }
    } else if (kind === 'PeriodicHeadFlow' && T.PeriodicHeadFlow_Hammer_Data.get(id)) {
      const h = T.PeriodicHeadFlow_Hammer_Data.get(id)!, rows = (t: string, y: string, f: number) => (list(t).get(id) ?? []).map((q): [number, number] => [N(q[Object.keys(q).find((k) => /_Time$/.test(k))!]), N(q[y]) * f]).sort((p, q) => p[0] - q[0]);
      const hp = rows('PeriodicHeadFlow_Hammer_HeadPattern', 'HeadPattern_Head', FT), qp = rows('PeriodicHeadFlow_Hammer_FlowPattern', 'FlowPattern_Flow', CFS), wave = !!h.Hammer_Sinusoidal || (!hp.length && !qp.length), codeF = h.TransientBehavior === undefined || h.TransientBehavior === null ? undefined : N(h.TransientBehavior) === 1, byFlow = codeF !== undefined && (wave ? codeF ? !!(N(h.Hammer_FlowMeanValue) || N(h.Hammer_FlowAmplitude)) : !!(N(h.Hammer_MeanValue) || N(h.Hammer_Amplitude)) : codeF ? qp.length > 0 : hp.length > 0) ? codeF : wave ? !(N(h.Hammer_MeanValue) || N(h.Hammer_Amplitude)) && !!(N(h.Hammer_FlowMeanValue) || N(h.Hammer_FlowAmplitude)) : !hp.length, tab = byFlow ? qp : hp;
      if (wave && !N(h.Hammer_MeanValue) && !N(h.Hammer_Amplitude) && !N(h.Hammer_FlowMeanValue) && !N(h.Hammer_FlowAmplitude)) { surge.push(`${lb} has no values in this scenario and was taken as a plain junction`); continue; }
      const mean = wave ? (byFlow ? N(h.Hammer_FlowMeanValue) * CFS : N(h.Hammer_MeanValue) * FT) : tab[0]?.[1] ?? 0, sched: HeadSchedule = wave ? { mode: 'sine', amplitude: r(byFlow ? N(h.Hammer_FlowAmplitude) * CFS : N(h.Hammer_Amplitude) * FT, 6), period: r(N(h.Hammer_Period), 4) || 1, ...(N(h.Hammer_Phase) ? { phase: r((N(h.Hammer_Phase) * 180) / Math.PI, 4) } : {}) } : { mode: 'table', table: tab.map(([t, v]): [number, number] => [r(t, 4), r(v - mean, 6)]) };
      if (byFlow) { n.demand = r(mean, 6); n.flowSchedule = sched; } else { n.kind = 'reservoir'; n.head = r(mean, 3); n.elev = Math.min(z, r(mean - 1, 3)); n.headSchedule = sched; }
      if (!wave && !byFlow) surge.push(`${lb} follows its table of heads, ${tab.length} points from ${r(tab[0][1], 1)} to ${r(tab[tab.length - 1][1], 1)} m`);
      else { n.guess = [...(n.guess ?? []), byFlow ? 'flowSchedule' : 'headSchedule']; toCheck.push(`${lb}: a ${byFlow ? 'flow' : 'head'} that changes with time (${wave ? `sine, ${byFlow ? `${r(sched.amplitude! * 1000, 1)} L/s` : `${r(sched.amplitude!, 2)} m`} every ${sched.period} s` : `${tab.length} points`})${byFlow ? '; a positive flow was taken as leaving the system' : ''}`); }
    }
    else if (kind !== 'IdahoJunction' && kind !== 'IdahoHydrant') skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
  }

  // ── pipes ──
  // the friction method belongs to the calculation options of the scenario: 0 Darcy–Weisbach, 1 Hazen–Williams, 2 Manning
  const calc = db.has('EpaNetEngine') ? db.rows('EpaNetEngine') : [], method = (calc.find((x) => opts.has(N(x.CalculationOptionsID))) ?? calc[0])?.FrictionMethod, dw = method !== undefined && method !== null && N(method) === 0, mn = N(method) === 2;
  const end = (node: number, pipe: number) => { const s = split.get(node); return s ? (s.down === pipe ? s.d : s.s) : idOf.get(node)!; };
  const DI = PIPE_MATERIALS.find((m) => /ductile/i.test(m.name)); let noWave = 0, sameWave = 0;
  for (const p of topo) {
    const f = T.IdahoPipe_Physical_Data.get(p.id)!, own = N(T.IdahoPipe_Hammer_Data.get(p.id)?.Hammer_WaveSpeed) * FT, w = own || N(engine?.HammerNumericalEngine_PressureWaveSpeed) * FT, l = T.BaseLink_Physical_Data.get(p.id), g = N(T.BaseLink_HmiDataSetGeometry_Data.get(p.id)?.HMIGeometryScaledLength) * FT;
    const L = l?.Physical_IsUserDefinedLength ? N(l.Physical_UserDefinedLength) * FT : g || N(l?.Physical_UserDefinedLength) * FT, D = N(f.Physical_PipeDiameter) * FT; if (!(w > 0)) noWave++; else if (!own) sameWave++;
    const material = f.Physical_PipeMaterial ? String(f.Physical_PipeMaterial) : undefined, K = N(f.Physical_CompositeMinorLoss);
    pipes.push({ id: uid(label.get(p.id) || `P${p.id}`, `${p.id}`), from: end(p.a, p.id), to: end(p.b, p.id), length: r(Math.max(L, 0.1), 3), diameter: r(D), roughness: mn ? r(N(f.Physical_PipeMannings), 5) || 0.012 : dw ? r(N(f.Physical_DarcyWeisbachE) * FT * 1000, 4) || 0.035 : r(N(f.Physical_HazenWilliamsC) || 130, 1), wavespeed: r(w > 0 ? w : 1000, 1), pressureClass: 160, ...(material ? { material } : {}), ...(DI && /ductile/i.test(material ?? '') ? { wall: r(typicalWall(DI, D) * 1000, 1) } : {}), ...(K ? { minorLoss: r(K, 3) } : {}), ...(N(T.IdahoPipe_InitialSettings_Data.get(p.id)?.PipeStatus) === 1 ? { closed: true } : {}), ...(f.Physical_HasCheckValve ? { checkValve: { mode: 'ideal' } } : {}) });
  }

  const pipeId = new Map(topo.map((p, k) => [p.id, pipes[k].id]));
  for (const f of fills) { // the separate pipe that fills a tank
    const at = pipes.filter((p) => p.from === f.n.id || p.to === f.n.id), pipe = pipeId.get(f.pipe) ?? (at.length === 1 ? at[0].id : ''), p = at.find((q) => q.id === pipe); if (!p) { tankSays.push(`the pipe that fills ${f.n.id} is not in use in this scenario, so it has none`); continue; }
    const float = f.closed !== undefined && f.closed > (f.start ?? 0) ? { start: f.start!, closed: f.closed, diameter: p.diameter, kOpen: r(lossFromCv(f.cv || 1, p.diameter), 3), ...(f.law ? { law: f.law } : {}) } : undefined;
    f.n.storage!.inlet = { pipe, ...(f.top !== undefined ? { top: f.top } : {}), ...(float ? { float } : {}) }; tankSays.push(`${f.n.id} is filled by ${pipe}${f.top !== undefined ? `, from above, at ${r(tankBase(f.n) + f.top, 2)} m` : ''}${float ? `, through a float valve that closes between ${r(tankBase(f.n) + float.start, 2)} and ${r(tankBase(f.n) + float.closed, 2)} m` : ''}`);
  }
  if (tankSays.length) notes.push(`Tanks: ${tankSays.join('. ')}.`);

  // ── pumps and valves ──
  const defs = new Map(db.rows('IdahoPumpDefinition').map((d) => [N(d.SupportElementID), d])), pts = list('IdahoPumpDefinition_PumpCurve'), effs = list('IdahoPumpDefinition_DischargeEfficiencyCurve'), bep = new Map(db.rows('IdahoPumpDefinition_PumpEfficiencyType_BestEfficiencyPointType').map((d) => [N(d.SupportElementID), N(d.BestEfficiencyPointType_BEPEfficiency)])), always = new Map((db.has('IdahoPumpDefinition_PumpEfficiencyType_ConstantEfficiencyType') ? db.rows('IdahoPumpDefinition_PumpEfficiencyType_ConstantEfficiencyType') : []).map((d) => [N(d.SupportElementID), N(d.ConstantEfficiencyType_PumpEfficiency)]));
  const turbineSays: string[] = [], gates = new Map([...list('IdahoPattern_TransientTurbineCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [N(x.TransientTurbineCurve_TimeFromStart), r(N(x.TransientTurbineCurve_GateOpeningPercent), 4)]).sort((p, q) => p[0] - q[0])])), gateAt = new Map<number, number>();
  for (const x of db.has('IdahoPattern') ? db.rows('IdahoPattern') : []) if (gates.has(N(x.SupportElementID))) gateAt.set(N(x.SupportElementID), N(x.IdahoPattern_PatternStartingGateOpening));
  const atPump: string[] = [], locked: string[] = [], late: string[] = [], turbines: { v: Valve; table: [number, number][]; shut: boolean }[] = [], moves: TransientEvent[] = [];
  const fok = new Set<string>(); let shaped = 0, throttled = 0; const trips: { id: string; at: number }[] = [], strokes: { id: string; rule: [number, number][] }[] = [];
  const speedEvents: TransientEvent[] = [], pumpRule = new Map([...list('IdahoPattern_TransientPumpCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [N(x.TransientPumpCurve_TimeFromStart), N(x.TransientPumpCurve_RelativeSpeedMultiplier)]).sort((p, q) => p[0] - q[0])]));
  for (const x of db.has('IdahoPattern') ? db.rows('IdahoPattern') : []) { const q = pumpRule.get(N(x.SupportElementID)); if (q && q[0][0] > 0 && Math.abs(N(x.IdahoPattern_PatternStartingMultiplier) - q[0][1]) > 1e-6) q.unshift([0, N(x.IdahoPattern_PatternStartingMultiplier)]); } // the value it starts from
  // closing characteristics of the makers: relative closure and relative free area, both in per cent
  const shapes = new Map([...list('ValveCharacteristics_ValveCharacteristicCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [r(1 - N(x.ValveCharacteristicCurve_RelativeClosure) / 100, 5), r(N(x.ValveCharacteristicCurve_RelativeArea) / 100, 5)]).sort((p, q) => p[0] - q[0])]));
  const slams = new Map([...list('CheckValveDynamicCharacteristicsCurve_ReverseVelocityDecelerationCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [r(N(x.ReverseVelocityDecelerationCurve_Deceleration) * FT, 4), r(N(x.ReverseVelocityDecelerationCurve_ReverseVelocity) * FT, 4)]).sort((p, q) => p[0] - q[0])]));
  const lossCurves = new Map([...list('GpvHeadlossCurve_GpvHeadlossFlowCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [r(N(x.GpvHeadlossFlowCurve_GpvFlow) * CFS, 6), r(N(x.GpvHeadlossFlowCurve_GpvHeadloss) * FT, 4)]).sort((p, q) => p[0] - q[0])]));
  const closing = new Map([...list('IdahoPattern_TransientValveCurve')].map(([id, a]) => [id, a.map((x): [number, number] => [N(x.TransientValveCurve_TimeFromStart), N(x.TransientValveCurve_RelativeClosure)]).sort((p, q) => p[0] - q[0])]));
  const linkId = new Map<number, string>(), prices: { pump: string; id: number }[] = [], energy = table('BasePump_EnergyCost_Data');
  for (const [id, s] of split) {
    const kind = kinds.get(id)!, lid = uid(label.get(id) || `V${id}`, `${id}`); linkId.set(id, lid);
    if (kind === 'StandardPump' || kind === 'VariableSpeedPumpBattery') {
      const did = N(kind === 'StandardPump' ? T.StandardPump_Physical_Data.get(id)?.Physical_PumpDefinitionID : T.VariableSpeedPumpBattery_Physical_Data.get(id)?.Physical_VspbDefinition), d = defs.get(did), h = T.BasePump_Hammer_Data.get(id), i = T.BasePump_InitialSettings_Data.get(id);
      // points are the curve only of a pump that is defined by them: points of an earlier definition stay in the file
      const byPoints = d?.PumpDefinitionType === undefined || d?.PumpDefinitionType === null || N(d.PumpDefinitionType) === 5;
      let curve = (byPoints || !(N(d?.DesignDischarge) > 0) ? pts.get(did) ?? [] : []).map((q): [number, number] => [r(N(q.PumpCurve_Discharge) * CFS, 6), r(N(q.PumpCurve_Head) * FT, 3)]).sort((a, b) => a[0] - b[0]);
      const qd = N(d?.DesignDischarge) * CFS, hd = N(d?.DesignHead) * FT;
      if (curve.length < 3 && qd > 0 && hd > 0) curve = N(d?.ShutoffHead) > 0 && N(d?.MaxOperatingDischarge) > 0 && N(d?.PumpDefinitionType ?? 2) !== 1 ? [[0, r(N(d!.ShutoffHead) * FT, 3)], [r(qd, 6), r(hd, 3)], [r(N(d!.MaxOperatingDischarge) * CFS, 6), r(N(d!.MaxOperatingHead) * FT, 3)]] : dutyCurve(qd, hd);
      const kW = N(d?.PumpDefinitionType ?? 1) === 0 ? r(N((db.has('IdahoPumpDefinition_PumpDefinitionType_ConstantPowerType') ? db.rows('IdahoPumpDefinition_PumpDefinitionType_ConstantPowerType') : []).find((x) => N(x.SupportElementID) === did)?.ConstantPowerType_PumpPower) * 0.7457, 3) : 0; if (kW > 0) { curve = [[0.1, r((kW * 1000) / (998.2 * 9.80665 * 0.1), 3)]]; notes.push(`Pump ${lid} gives a constant power to the water in the file, ${r(kW, 1)} kW: its head falls as its flow rises. Its run-down after a trip needs the maker's curve.`); }
      else if (curve.length < 3) { curve = dutyCurve(0.05, 50); notes.push(`Pump ${lid} has no head curve that can be read: 50 L/s at 50 m was put in. Enter its curve.`); }
      // the speed it runs at before the event, by the affinity laws
      const sf = N(i?.InitialSettings_RelativeSpeedFactor) || 1; if (Math.abs(sf - 1) > 1e-6) { curve = curve.map(([q, hh]): [number, number] => [r(q * sf, 6), r(hh * sf * sf, 3)]); notes.push(`Pump ${lid} runs at ${r(sf * 100, 1)} % of its full speed: its curve was brought to that speed.`); }
      const seen = new Set<number>(); curve = curve.filter(([q]) => !seen.has(q) && !!seen.add(q));
      // the efficiency: a table of points, or the best point
      const eta = (effs.get(did) ?? []).map((x): [number, number] => [N(x.DischargeEfficiencyCurve_Discharge) * CFS, N(x.DischargeEfficiencyCurve_Efficiency)]).sort((p, q) => q[1] - p[1])[0], best = d && d.PumpEfficiencyType !== undefined && d.PumpEfficiencyType !== null && N(d.PumpEfficiencyType) === 0 ? always.get(did) ?? 0 : eta && eta[1] > 20 ? eta[1] : bep.get(did) ?? 0, known = best > 20 && best < 99;
      if (!known) notes.push(`Pump ${lid} has no efficiency in the file: 75 % was put in. It sets how fast the pump runs down.`);
      const J = N(d?.IdahoPumpDefinition_PumpAndMotorInertia) * LBFT2;
      pumps.push({ id: lid, from: s.s, to: s.d, curve, ...(kW > 0 ? { power: r(kW * sf ** 3, 3) } : {}), efficiency: r((known ? best : 75) / 100, 4), ...(eta && known && eta[0] > 0 && curve.length > 3 ? { bepFlow: r(eta[0] * sf, 6) } : {}), speed: r((N(d?.IdahoPumpDefinition_FullSpeed) || 1480) * sf, 1), inertia: r(J || 1, 4), checkValve: true, on: N(i?.PumpStatus) === 0 });
      { const p = pumps[pumps.length - 1], points = (effs.get(did) ?? []).map((x): [number, number] => [r(N(x.DischargeEfficiencyCurve_Discharge) * CFS * sf, 6), r(N(x.DischargeEfficiencyCurve_Efficiency) / 100, 4)]).filter(([, e]) => e > 0 && e < 1).sort((p1, p2) => p1[0] - p2[0]), motor = N(d?.IdahoPumpDefinition_MotorEfficiency), e = energy.get(id); // what the energy of a day needs
        if (known && points.length > 2) p.efficiencyCurve = points; if (motor > 40 && motor < 100) p.motorEfficiency = r(motor / 100, 4); if (e && e.EnergyCost_InlcudeInEnergyCalculation !== 0 && N(e.EnergyCost_EnergyPricingID)) prices.push({ pump: lid, id: N(e.EnergyCost_EnergyPricingID) }); }
      if (!(J > 0)) notes.push(`Pump ${lid} has no inertia in the file: 1 kg·m² was put in. Enter the value of pump and motor.`);
      // the valve at the pump: a check valve (0) shuts as the flow turns; a control valve (1) shuts in its own time, and one that takes for ever is none
      if (h && N(h.HammerPumpValveType) === 1 && N(h.HammerPumpType) === 0) {
        const p = pumps[pumps.length - 1], tv = N(h.ShutDownType_TimeForCheckValveToClose), wait = N(h.ShutDownType_TimeDelayUntilShutdown); p.checkValve = false; p.fourQuadrant = 'generic'; if (d && !d.IdahoPumpDefinition_ReverseSpinAllowed) p.noReverse = true;
        if (tv < 3 * runs) p.controlValve = { closeTime: r(tv, 3), kOpen: 0.05 }; atPump.push(`${lid} ${tv < 3 * runs ? `has a control valve that shuts in ${r(tv, 1)} s from the stop of the pump` : `has no valve that shuts (its closing time there is ${r(tv, 0)} s): water can run back through it`}${p.noReverse ? '; it cannot turn backwards' : ''}${otherWheel(N(d?.IdahoPumpDefinition_SpecificSpeed) / 51.65, p, qd, hd)}`); void wait;
      }
      // (a closing time beside a check valve is not used by that program: the valve shuts as the flow turns, and so it does here)
      const bat = kind === 'VariableSpeedPumpBattery' ? T.VariableSpeedPumpBattery_Physical_Data.get(id) : undefined;
      if (bat) { // equal pumps on one drive: a lead pump and those that join it, holding a pressure or a flow
        const p = pumps[pumps.length - 1], at = N(bat.Physical_VspbControlNode), node = idOf.get(at) ?? split.get(at)?.d, zc = elev.get(at) ?? 0, head = N(bat.Physical_VspbTargetHead) * FT - zc, byHead = N(bat.VspbFixedHeadType) === 0 && N(bat.Physical_VspbTargetHead) > 0, press = byHead ? 0 : N(bat.Physical_VspbTargetPressure) * PSI, flow = N(bat.Physical_VSBPTargetFlow) * CFS, byFlow = N(bat.VSBPType) === 2 && flow > 0, lag = N(T.VariableSpeedPumpBattery_Hammer_Data.get(id)?.Hammer_InitialNumberOfRunningLagPumps), top = N(bat.Physical_MaximumRelativeSpeedFactor);
        p.group = { units: 1 + N(bat.Physical_NumberOfLagPumps), ...(lag > 0 ? { running: 1 + lag } : {}) }; const hold = node && !byFlow && (press > 0 || N(bat.Physical_VspbTargetHead) > 0) ? { node, setPressure: r(press > 0 ? press : head, 2) } : flow > 0 ? { node: node ?? s.d, setPressure: 0, setFlow: r(flow, 6) } : undefined;
        if (hold) p.vsd = { ...hold, ...(top > 0 ? { maxSpeed: r(top, 4) } : {}) }; p.guess = [...(p.guess ?? []), 'group'];
        toCheck.push(`pump group ${lid}: ${p.group.units} equal pumps${hold ? `, their speed holds ${'setFlow' in hold && hold.setFlow ? `${r(hold.setFlow * 1000, 1)} L/s` : `${hold.setPressure} m at ${hold.node}`}` : ''}${bat.Physical_IsSuctionSideVSPB ? '. The file says it controls the suction side, which is not done here' : ''}`);
      }
      const speeds = pumpRule.get(N(h?.Hammer_OperatingRule)), kindP = N(h?.HammerPumpType);
      const levels2 = speeds ? speeds.filter((q, k) => k === 0 || k === speeds.length - 1 || (q[1] - speeds[k - 1][1]) * (speeds[k + 1][1] - q[1]) <= 0).map((q) => q[1]) : [], change = speeds?.findIndex((q, k) => k > 0 && Math.abs(q[1] - speeds[k - 1][1]) > 1e-6) ?? -1;
      const rated = N(h?.Hammer_PumpNominalTorque) * 1.3558179; // ft·lbf
      if (kindP >= 3 && N(h?.VariableSpeedType_ControlVariable) === 1 && speeds && change > 0 && rated > 1) { // the drive gives a torque, and the speed follows from it
        const t0 = speeds[change - 1][0], at = Math.max(0.5, r(t0, 3)); speedEvents.push({ kind: 'pumpTrip', pumpMode: 'torque', targets: [lid], start: at, duration: r(speeds[speeds.length - 1][0] - t0, 3), torque: speeds.slice(change - 1).map((q): [number, number] => [r(q[0] - t0, 3), r(q[1] * rated, 2)]) });
        if (N(i?.PumpStatus) !== 0) pumps[pumps.length - 1].on = false;
      } else if (kindP >= 3 && speeds && change > 0 && levels2.some((x) => x > 0.01 && x < 0.99)) { // a law with speeds in between: the drive follows it point by point
        const t0 = speeds[change - 1][0], s00 = speeds[change - 1][1], at = Math.max(0.5, r(t0, 3)); speedEvents.push({ kind: 'pumpTrip', pumpMode: 'speed', targets: [lid], start: at, duration: r(speeds[speeds.length - 1][0] - t0, 3), curve: speeds.slice(change - 1).map((q): [number, number] => [r(q[0] - t0, 3), r(q[1], 4)]) });
        if (s00 < 0.01 && N(i?.PumpStatus) !== 0) notes.push(`Pump ${lid} stands before its speed law begins; the law was put in for a pump that already runs. Check its start.`);
      } else if (kindP >= 3 && speeds && speeds.length > 1) { // a speed law: a start or a controlled stop
        // every rise is a start, every fall a stop; the flat parts between them are waiting time
        let k = 0, first = true;
        while (k < speeds.length - 1) {
          const up = Math.sign(speeds[k + 1][1] - speeds[k][1]); if (!up) { k++; continue; }
          let j = k + 1; while (j < speeds.length - 1 && Math.sign(speeds[j + 1][1] - speeds[j][1]) === up) j++;
          if (Math.abs(speeds[j][1] - speeds[k][1]) > 0.5) { speedEvents.push({ kind: 'pumpTrip', pumpMode: up > 0 ? 'start' : 'ramp', targets: [lid], start: Math.max(0.5, r(speeds[k][0], 3)), duration: r(speeds[j][0] - speeds[k][0], 3) }); if (first && up > 0) pumps[pumps.length - 1].on = false; first = false; }
          k = j;
        }
      } else if (h && kindP === 0) trips.push({ id: lid, at: N(h.ShutDownType_TimeDelayUntilShutdown) });
      continue;
    }
    const z = elev.get(id) ?? 0, D = N(T.BaseValve_Physical_Data.get(id)?.Physical_ValveDiameter) * FT || pipes.find((p) => p.from === s.d || p.to === s.d)?.diameter || 0.2, K = Math.max(N(T.BaseValve_Physical_Data.get(id)?.Physical_CompositeMinorLoss), 0.2);
    const v: Valve = { id: lid, from: s.s, to: s.d, diameter: r(D), k0: r(K, 3), opening: 1 };
    const setting = N(T.BaseValve_InitialSettings_Data.get(id)?.ValveSetting), idle = setting === 1; // 0 acts, 1 stands open and does nothing, 2 is shut
    const tcv = T.TCV_Hammer_Data.get(id), kv = N(T.TCV_InitialSettings_Data.get(id)?.InitialSettings_HeadlossCoefficient);
    if (kind === 'TCV') {
      const law = (['butterfly', 'needle', 'gate', 'globe', 'ball'] as const)[N(T.TCV_Physical_Data.get(id)?.ValveType)]; if (law) { v.law = 'curve'; v.lawCurve = closingShape(law); fok.add(law); }
      const shape = shapes.get(N(T.TCV_Physical_Data.get(id)?.Physical_ValveCharacteristics)); if (!law && shape && shape.length > 1) { v.law = 'curve'; v.lawCurve = shape; shaped++; }
      // the setting as a loss coefficient, or as a discharge coefficient Q = Cd·√ΔH (ft³/s, ft) against the one of the open valve
      const set = T.TCV_InitialSettings_Data.get(id), open = N(T.TCV_Physical_Data.get(id)?.Physical_DischargeCoefficientFullyOpen), now = N(set?.InitialSettings_TCVDischargeCoefficient), aFt = (Math.PI / 4) * (D / FT) ** 2;
      if (N(set?.TCVCoefficientType) === 2 && (open > 0 || now > 0) && (!idle || closing.has(N(tcv?.Hammer_OperatingRule)))) { // an inactive valve has only its open loss
        const full = Math.max(open, now); v.k0 = r((2 * 32.174 * aFt ** 2) / full ** 2, 4);
        if (now > 0 && now < 0.999 * full) { let lo = 0, hi = 1; for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (valveArea(v, m) < now / full) lo = m; else hi = m; } v.opening = r((lo + hi) / 2, 5); throttled++; }
      } else if (N(set?.TCVCoefficientType) === 3 && !idle) { if (open > 0) v.k0 = r((2 * 32.174 * aFt ** 2) / open ** 2, 4); const shut = N(set?.InitialSettings_RelativeClosure); if (shut > 0 && shut <= 1) { v.opening = r(1 - shut, 5); throttled++; } } // a relative closure
      else if (kv > 0) v.k0 = r(kv, 3);
      const rule = closing.get(N(tcv?.Hammer_OperatingRule)); if (rule && rule.length > 1 && Math.max(...rule.map((q) => q[1])) - Math.min(...rule.map((q) => q[1])) > 0.01) { strokes.push({ id: lid, rule }); if (rule[0][1] > 0.999) v.opening = 0; }
    }
    if (kind === 'CheckValve') { v.check = true; v.k0 = 0.05; const c = T.CheckValve_Hammer_Data.get(id), how = c?.CheckValveClosureType, tc = how === undefined || how === null || N(how) === 1 ? N(c?.Hammer_CheckValveClosureTime) : 0, dp = N(c?.Hammer_CheckValveThresholdPressure) * PSI, to = tc > 0 ? N(c?.Hammer_CheckValveOpenTime) : 0, dyn = N(how) === 2 ? slams.get(N(c?.Hammer_ReverseVelocityDecelerationCurve)) : undefined;
      if (tc > 0 || dp > 0 || dyn?.length) { v.checkSpec = { ...(dyn?.length ? { mode: 'dynamic' as const, dynamic: dyn } : tc > 0 ? { mode: 'delay' as const, delay: 0, closeTime: r(tc, 3), ...(to > 0 ? { openTime: r(to, 3) } : {}) } : { mode: 'ideal' as const }), ...(dp > 0 ? { openHead: r(dp, 3) } : {}) }; notes.push(`Check valve ${lid}: ${[dyn?.length ? `shuts by its dynamic characteristic, ${dyn.length} points` : '', tc > 0 ? `closes in ${r(tc, 2)} s` : '', dp > 0 ? `opens at a difference of ${r(dp, 1)} m` : ''].filter(Boolean).join(', ')}, as in the file.`); }
      else if (N(how) === 2) notes.push(`Check valve ${lid} shuts by a dynamic characteristic that is not in the file: enter it.`); }
    else if (kind === 'PRV' || kind === 'PSV' || kind === 'FCV') {
      const byHgl = N(T.PressureValve_InitialSettings_Data.get(id)?.PressureValveSetting) === 1, p = (byHgl ? 0 : N(T.PressureValve_InitialSettings_PressureValveSetting_ValvePressureType.get(id)?.ValvePressureType_ValvePressureSetting)) * PSI, g = N(T.PressureValve_InitialSettings_PressureValveSetting_ValveHGLType.get(id)?.ValveHGLType_ValveHGLSetting) * FT, q = (N(T.FCV_InitialSettings_Data.get(id)?.InitialSettings_FlowSetting) || N(T.BaseValve_Hammer_Data.get(id)?.Hammer_ValveFlowSetting)) * CFS, acts = !!T.BaseValve_Hammer_Data.get(id)?.Hammer_ModulateValve;
      const phys = T[kind === 'FCV' ? 'FCV_Physical_Data' : 'PressureValve_Physical_Data'].get(id), cv = N(phys?.ControlValveCoefficientType) === 2 ? N(phys?.Physical_CVDischargeCoefficientFullyOpen) : 0; if (cv > 0) v.k0 = r((2 * 32.174 * ((Math.PI / 4) * (D / FT) ** 2) ** 2) / cv ** 2, 4);
      if (idle || (kind === 'FCV' && !(q > 0))) notes.push(`Valve ${lid} (${kind}) does not act before the event in the file: it stands open.`);
      else { v.control = { type: kind, set: kind === 'FCV' ? r(q, 6) : r(p || g - z, 2), ...(acts ? { active: true } : {}) } as ControlValve; if (acts) { const x = T.BaseValve_Hammer_Data.get(id)!, up = Math.max(N(x.Hammer_OpeningRateCoefficient), N(x.Hammer_OpeningRateCoefficientByFlow)); locked.push(`${lid} goes on regulating during the surge${up > 0 ? '; its opening and closing rates are not carried over, so enter its response time' : ''}`); } }
      const rule = closing.get(N(T[`${kind}_Hammer_Data`].get(id)?.Hammer_OperatingRule)); if (rule && rule.length > 1 && !v.control) strokes.push({ id: lid, rule }); else if (rule && rule.some((q2, k) => k > 0 && q2[1] !== rule[k - 1][1] && rule[k - 1][0] < runs)) notes.push(`Valve ${lid} has an operating law during the surge that was not carried over: enter it as an operation.`);
    }
    else if (kind === 'ValveWithLinearAreaChange') { // it begins to shut as the run begins, and stays shut once the flow has turned
      const cv = N(T.ValveWithLinearAreaChange_Physical_Data.get(id)?.Physical_VLADischargeCoefficient), tc = N(T.ValveWithLinearAreaChange_Hammer_Data.get(id)?.Hammer_TimeToClose); if (cv > 0 && !idle) v.k0 = r((2 * 32.174 * ((Math.PI / 4) * (D / FT) ** 2) ** 2) / cv ** 2, 4); v.check = true; v.law = 'curve'; v.lawCurve = jetLaw(v.k0);
      if (tc > 0 && setting !== 2) { moves.push({ kind: 'valveClose', targets: [lid], start: 0.5, duration: r(tc, 3) }); notes.push(`Valve ${lid} shuts over ${r(tc, 2)} s from the beginning of the run; here from 0.5 s.`); }
    }
    else if (kind === 'OrificeBetweenTwoPipes') { // its size follows from a typical flow and the pressure it loses there
      v.orifice = true; const o = T.OrificeBetweenTwoPipes_Hammer_Data.get(id), dh = N(o?.Hammer_OrificePressureDrop) * PSI, q = N(o?.Hammer_OrificeFlow) * CFS;
      if (dh > 0 && q > 0) v.k0 = r((2 * 9.80665 * dh * ((Math.PI / 4) * D ** 2) ** 2) / q ** 2, 4); else notes.push(`Orifice ${lid} has no typical flow and pressure loss in the file: enter its loss.`);
    }
    else if (kind === 'PBV') { // a fixed drop of pressure
      const drop = (N(T.PressureValve_InitialSettings_Data.get(id)?.PressureValveSetting) === 1 ? 0 : N(T.PressureValve_InitialSettings_PressureValveSetting_ValvePressureType.get(id)?.ValvePressureType_ValvePressureSetting)) * PSI || N(T.PressureValve_InitialSettings_PressureValveSetting_ValveHGLType.get(id)?.ValveHGLType_ValveHGLSetting) * FT;
      if (drop > 0 && !idle) { v.pbv = r(drop, 3); notes.push(`Valve ${lid} takes ${r(drop, 1)} m of head whatever the flow, as in the file. During the surge it keeps the opening it has at the start.`); } else notes.push(`Valve ${lid} (PBV) does not act before the event in the file: it stands open.`);
    }
    else if (kind === 'GPV') { // a loss by its own table of flows and heads
      const c = lossCurves.get(N(T.GPV_Physical_Data.get(id)?.Physical_GpvHeadlossCurveID)); if (c && c.length > 1 && !idle) { v.gpv = c; notes.push(`Valve ${lid} loses head by its own table in the file, ${c.length} points.`); } else if (!idle) notes.push(`Valve ${lid} (GPV) has no table of losses in the file: enter its loss.`);
    }
    else if (kind === 'Turbine') {
      const h = T.Turbine_Hammer_Data.get(id), e = N(h?.Hammer_TurbineEfficiency), table = (list('Turbine_Hammer_TubineCurve').get(id) ?? []).map((x): [number, number] => [N(x.TubineCurve_Head) * FT, N(x.TubineCurve_Flow) * CFS]).sort((p, q) => p[0] - q[0]), H = N(h?.Hammer_TurbineInitialHead) * FT, Q = N(h?.Hammer_TurbineInitialFlow) * CFS;
      if (h && ((H > 0 && Q > 0) || table.length > 1)) {
        const ns = N(h.Hammer_SpecificSpeed); v.diameter = r(pipes.find((p) => p.to === s.s || p.from === s.s)?.diameter ?? v.diameter);
        v.turbine = { ratedHead: r(H, 3), ratedFlow: r(Q, 6), efficiency: r(e > 1 ? e / 100 : e || 0.9, 4), speed: r(N(h.Hammer_RotationalSpeed), 1) || 500, inertia: r(N(h.Hammer_MomentOfInertia) * LBFT2, 3) || 1, ...(ns > 0 ? { characteristic: { kind: ns < 40 ? 'francisLow' as const : 'francisHigh' as const } } : {}) };
        // the gates over time, and the load of the generator, N·m: 0 the load is gone at once, 1 it follows its table, 2 the unit is taken up, 3 its load changes; in 2 and 3 the speed is kept
        const pat = N(h.Hammer_GateOpeningPattern), gate = [...(gates.get(pat) ?? [])], first = gateAt.get(pat); if (first !== undefined && (!gate.length || gate[0][0] > 0)) gate.unshift([0, first]);
        const load = (list('Turbine_Hammer_ElectricalTorqueCurve').get(id) ?? []).map((x): [number, number] => [N(x.ElectricalTorqueCurve_Time), N(x.ElectricalTorqueCurve_Torque)]).sort((p, q) => p[0] - q[0]), what = N(h.OperatingCase), step = (c: [number, number][]) => { const k = c.findIndex((x, i) => i > 0 && Math.abs(x[1] - c[i - 1][1]) > 1e-9); return k < 0 ? Infinity : c[k - 1][0]; }, off = what === 0 ? 0 : what === 1 ? step(load) : Infinity, t0 = Math.min(step(gate), off);
        const shut = gate.length > 0 && gate[0][1] <= 1e-6; turbines.push({ v, table, shut }); let does = 'nothing happens to it in the file';
        if (t0 < runs) { const at = Math.max(0.5, r(t0, 3)), on = (c: [number, number][], y: (t: number) => number) => [[0, y(t0)], ...c.filter((x) => x[0] > t0).map((x) => [r(x[0] - t0, 3), x[1]])] as [number, number][], val = (c: [number, number][]) => (t: number) => { let v0 = c[0]?.[1] ?? 1; for (let i = 0; i < c.length; i++) { if (c[i][0] <= t) v0 = c[i][1]; else { if (i) v0 = c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * (t - c[i - 1][0])) / (c[i][0] - c[i - 1][0]); break; } } return v0; };
          moves.push({ kind: shut ? 'valveOpen' : 'valveClose', turbineOp: what <= 1 ? 'rejection' : 'acceptance', targets: [lid], start: at, curve: gate.length ? on(gate, val(gate)) : [[0, 1], [1, 1]] }); if (what === 1 && load.length > 1) v.turbine.loadTorque = on(load, val(load));
          does = `${['its load is lost at once', 'its load is lost', 'it is taken up', 'its load changes'][what] ?? 'its gates move'} from ${r(at, 1)} s, with the gates as in the file`; }
        const ball = N(h.Hammer_TimeDelayUntilValveOperates), bore1 = N(h.Hammer_SphericalValveDiameter) * FT, turn = N(h.Hammer_TimeForValveToOperate);
        if (ball > 0 && ball < runs && what <= 1 && bore1 > 0) { // the valve before the turbine shuts by its own clock
          const mid = uid(`${lid}-V`, `${id}v`), at = uid(`${lid} inlet valve`, `${id}w`); nodes.push({ id: mid, kind: 'junction', x: (xy.get(id)?.[0] ?? 0) - 0.25, y: xy.get(id)?.[1] ?? 0, elev: z }); v.from = mid;
          valves.push({ id: at, from: s.s, to: mid, diameter: r(bore1), k0: 0.02, opening: 1, law: 'ball' }); moves.push({ kind: 'valveClose', targets: [at], start: Math.max(0.5, r(ball, 3)), duration: r(turn, 3) || 0.1 });
          notes.push(`The spherical valve before turbine ${lid} (${Math.round(bore1 * 1000)} mm) shuts from ${r(ball, 1)} s over ${r(turn, 1)} s, as in the file.`);
        } else if (ball > 0 && ball < runs) notes.push(`The spherical valve of turbine ${lid} operates from ${r(ball, 1)} s over ${r(turn, 1)} s in the file. It was not carried over: enter it as a valve before the turbine.`);
        turbineSays.push(`${lid}: ${v.turbine.speed} rpm, ${r(v.turbine.inertia, 0)} kg·m²; ${does}${ns > 0 ? `. Its runner characteristic is the typical one of a ${ns < 40 ? 'slow' : 'faster'} Francis turbine (specific speed ${ns})` : ''}`);
      } else notes.push(`Turbine ${lid} was taken as an open valve; enter its rated head, flow and inertia.`);
    }
    if (setting === 2 || (kind === 'Turbine' && N(T.Turbine_InitialSettings_Data.get(id)?.TurbineStatus) === 1 && !turbines.some((x) => x.v === v))) { v.opening = 0; notes.push(`Valve ${lid} is closed at the start.`); }
    valves.push(v);
  }
  if (fok.size) notes.push(`The closing characteristics of that program (${[...fok].join(', ')}) were kept as curves, so that a closure passes the same flow at every stroke.`);
  if (shaped) notes.push(`${shaped} valve${shaped === 1 ? ' follows' : 's follow'} the closing characteristic in the file${throttled ? `; ${throttled} start partly closed, as set there` : ''}.`);
  if (toCheck.length) notes.push(`Elements whose values the file does not explain fully. They are in the model, marked as not confirmed: compare each with the other program. ${toCheck.map((x) => x[0].toUpperCase() + x.slice(1)).join('. ')}.`);
  // an inactive option leaves nodes nobody uses
  if (!nodes.some((n) => n.kind === 'reservoir')) notes.push('No reservoir was found in the active part of the model.');
  const how = engine?.TransientFrictionMethod, steadyF = how !== null && how !== undefined && N(how) === 0;
  const timed = engine && N(engine.RunDurationType ?? 1) === 1, limit = N(engine?.HammerNumericalEngine_VaporPressure) * PSI;
  const net: Network = { name, nodes, pipes, pumps, valves, event: trips.length ? { kind: 'pumpTrip', targets: trips.map((t) => t.id), start: Math.max(0.5, Math.min(...trips.map((t) => t.at))) } : { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), friction: mn ? 'MN' : dw ? 'DW' : 'HW', duration: Math.max(300, Math.min(timed ? Math.ceil(runs) : 0, 7200)), unsteadyFriction: !steadyF } };
  const cav = engine?.HammerNumericalEngine_RunExtendedCAV; if (airs && cav !== null && cav !== undefined) { // whether the water surface beside an air valve is followed
    if (N(cav)) notes.push('The file follows the water surface beside the air valves (its extended method), and so does this model.');
    else { net.settings.airFront = 'valve'; notes.push('The file takes the air at an air valve to stand at the valve, and that was kept, so that results can be compared. Run Setup can follow the water surface down the pipe instead, which is closer to what happens when much air comes in.'); }
  }
  if (limit < 0 && limit > -9.3) notes.push(`The file lets the water boil at −${r(-limit, 1)} m; here it boils at −10.1 m, clean water at sea level. For a site high above the sea enter its elevation in Run Setup: the lowest pressures and the spikes after them depend on it.`);
  if (timed && runs < 300) notes.push(`The run in the file ends after ${r(runs, 1)} s. Here it lasts 300 s, so that what comes later is seen too; change it in Run Setup.`);
  if (steadyF) notes.push('The file runs with steady friction, and that was kept. It damps nothing beyond the pipe friction, so spikes come out higher: the careful choice. Unsteady friction can be switched on in Run Setup.');
  for (const { id, rule } of strokes) { // time and relative closure: the stroke still open from the moment it starts to move
    const k = Math.max(0, rule.findIndex((q, i) => i > 0 && Math.abs(q[1] - rule[0][1]) > 1e-6) - 1), t0 = rule[k][0]; if (t0 >= runs) { late.push(id); continue; } const ev = { kind: rule[k + 1][1] > rule[k][1] ? ('valveClose' as const) : ('valveOpen' as const), targets: [id], start: Math.max(0.5, r(t0, 3)), curve: rule.slice(k).map((q): [number, number] => [r(q[0] - t0, 3), r(1 - q[1], 4)]) }, end2 = rule[rule.findLastIndex((q, i) => i > 0 && Math.abs(q[1] - rule[i - 1][1]) > 1e-6)][0];
    if (net.event.kind === 'none') net.event = ev; else net.extraEvents = [...(net.extraEvents ?? []), ev];
    net.settings.duration = Math.max(net.settings.duration, Math.ceil((end2 * 1.3) / 10) * 10);
    notes.push(`The operating law of valve ${id} was kept: ${r(end2 - t0, 1)} s from ${r(t0, 1)} s.`);
  }
  for (const ev of moves) { if (net.event.kind === 'none') net.event = ev; else net.extraEvents = [...(net.extraEvents ?? []), ev]; const end3 = ev.start + (ev.duration ?? ev.curve?.[ev.curve.length - 1][0] ?? 0); net.settings.duration = Math.max(net.settings.duration, Math.ceil((end3 * 1.3) / 10) * 10); }
  // a turbine is set by its table of heads and flows with the gates open: the point where the plant stands on it
  for (const { v, table, shut } of turbines) {
    const tb = v.turbine!, flowAt = (h: number) => { let k = 1; while (k < table.length - 1 && table[k][0] < h) k++; const [h0, q0] = table[k - 1], [h1, q1] = table[k]; return h1 > h0 ? q0 + ((q1 - q0) * (h - h0)) / (h1 - h0) : q1; };
    if (table.length > 1) try {
      let H = tb.ratedHead, Q = tb.ratedFlow; v.opening = 1; if (!(H > 0 && Q > 0)) { const ends = net.nodes.filter((n) => n.kind === 'reservoir').map((n) => n.head!); H = 0.9 * (Math.max(...ends) - Math.min(...ends)); Q = flowAt(H); }
      const H0 = H, Q0 = Q; for (let k = 0; k < 60; k++) { tb.ratedHead = H; tb.ratedFlow = Math.max(Q, 1e-6); v.k0 = r(turbineK(tb, v.diameter), 5); const st = solveSteady(net), h = st.heads.get(v.from)! - st.heads.get(v.to)!; if (!Number.isFinite(h) || h < 0.01 * H0) { tb.ratedHead = H0; tb.ratedFlow = Q0; notes.push(`The table of turbine ${v.id} asks for more water than the pipes can bring at any head: ${r(Q0, 2)} m³/s at ${r(H0, 1)} m was put in for it. Check the turbine and its pipes.`); break; } const done = Math.abs(h - H) < 1e-4; H = 0.5 * (H + h); Q = flowAt(H); if (done) break; }
    } catch { /* it keeps the head and flow of the file */ }
    tb.ratedHead = r(tb.ratedHead, 3); tb.ratedFlow = r(tb.ratedFlow, 6); v.k0 = r(turbineK(tb, v.diameter), 5); if (shut) v.opening = 0;
  }
  if (turbines.length) notes.push(`Turbines: ${turbines.map(({ v }, k) => `${turbineSays[k]}. With open gates it passes ${r(v.turbine!.ratedFlow, 2)} m³/s at ${r(v.turbine!.ratedHead, 1)} m`).join('. ')}.`);
  for (const ev of speedEvents) { if (net.event.kind === 'none') net.event = ev; else net.extraEvents = [...(net.extraEvents ?? []), ev]; net.settings.duration = Math.max(net.settings.duration, Math.ceil(((ev.start + (ev.duration ?? 0)) * 1.3) / 10) * 10); notes.push(`Pump ${ev.targets[0]} ${ev.pumpMode === 'speed' ? 'follows the speed law of the file from' : ev.pumpMode === 'torque' ? 'is driven by the torque law of the file from' : ev.pumpMode === 'start' ? 'starts at' : 'is slowed to a stop at'} ${r(ev.start, 1)} s over ${r(ev.duration ?? 0, 1)} s${ev.pumpMode === 'speed' || ev.pumpMode === 'torque' ? '' : ', as in the file'}.`); }
  if (late.length) notes.push(`Operating laws that begin after the end of the run in the file were left out: ${late.join(', ')}.`);
  if (surge.length) notes.push(`${surge.join('. ')}.`); if (locked.length) notes.push(`${locked.join('. ')}.`); if (atPump.length) notes.push(`Pumps: ${atPump.join('. ')}.`);
  if (plainOut.length) notes.push(`Discharges to the open air: ${plainOut.join('. ')}. Air comes in there when the pressure falls below zero.`);
  if (bare.length) notes.push(`No bottom level in the file for ${bare.slice(0, 6).join(', ')}${bare.length > 6 ? ` and ${bare.length - 6} more` : ''}: it was put 1 m below the water.`);
  if (freeEnds.length) notes.push(`${freeEnds.length === 1 ? 'Outlet' : 'Outlets'} to the open air: ${freeEnds.slice(0, 6).join(', ')}. When the flow turns, air follows the water into the pipe; no water comes back. If the end is under water, take away its top inlet.`);
  if (chambers.length) notes.push(`The air space above the dipping tube has the volume of the file, and the diameter was made to agree with it: ${chambers.join(', ')}.`);
  if (offSize.length) notes.push(`Surge vessels whose volume does not agree with their table of levels and diameters: ${offSize.join(', ')}. The volume of the file was taken, with the widest diameter of the table.`);
  if (curved) notes.push(`${curved} air valve${curved === 1 ? ' follows' : 's follow'} the makers' air flow curves in the file.`);
  if (odd.length) notes.push(`The opening written beside the air flow curve is too small for the curve. The curve was kept, and the opening follows it: ${odd.slice(0, 6).join(', ')}${odd.length > 6 ? ` and ${odd.length - 6} more` : ''}.`);
  // a start that was typed in there, heads and flows at every pipe, is taken when it holds together
  if (engine?.HammerNumericalEngine_SpecifyInitialConditions) {
    const given = topo.map((p, k) => ({ k, x: T.IdahoPipe_Hammer_Data.get(p.id) })), keep = net.nodes.map((n) => n.startHead), hs = new Map<string, number[]>();
    for (const { k, x } of given) { const p = net.pipes[k]; p.startFlow = r(N(x?.Hammer_InitialFlow) * CFS, 7); for (const [id, h] of [[p.from, x?.Hammer_InitialStartHydraulicGrade], [p.to, x?.Hammer_InitialStopHydraulicGrade]] as const) if (N(h)) hs.set(id, [...(hs.get(id) ?? []), N(h) * FT]); }
    for (const n of net.nodes) { const h = hs.get(n.id); if (h && n.kind !== 'reservoir') n.startHead = r(h.reduce((a, b) => a + b, 0) / h.length, 4); }
    const t = typedStart(net); if (!t.problems.length) { net.settings.start = 'typed'; notes.push(`The run starts from the heads and flows that were typed into the file.${t.notes.length ? ` ${t.notes.join(' ')}` : ''}`); }
    else { net.pipes.forEach((p) => delete p.startFlow); net.nodes.forEach((n, k) => { if (keep[k] === undefined) delete n.startHead; }); notes.push(`The start of the run was typed into the file, but it does not hold together here (${t.problems[0]}). The calculated steady state is used: this start was not carried over.`); }
  }
  if (levelled.length) try { const st = net.settings.start === 'typed' ? null : solveSteady(net).heads, off = st ? levelled.filter((x) => Math.abs(st.get(x.id)! - x.set) > 0.2).map((x) => `${x.id} (${r(x.set, 2)} m there, ${r(st.get(x.id)!, 2)} m here)`) : []; if (off.length) notes.push(`Surge tanks start at the head of the pipe here. In the file they have a level of their own, so water already flows to or from them before the event: ${off.join(', ')}. This level was not carried over.`); } catch { /* no steady state: said elsewhere */ }
  const km = pipes.reduce((q, p) => q + p.length, 0) / 1000;
  notes.unshift(`${nodes.length} nodes, ${pipes.length} pipes (${km.toFixed(1)} km), ${pumps.length} pump${pumps.length === 1 ? '' : 's'}, ${valves.length} valve${valves.length === 1 ? '' : 's'}, ${airs} air valves, ${nodes.filter((n) => n.vessel).length} surge vessels${vented ? ` (${vented} with a dipping tube)` : ''}.`);
  if (trips.length) notes.push(`The pump stop of the file was kept: ${trips.map((t) => t.id).join(', ')} at ${Math.min(...trips.map((t) => t.at))} s.`);
  notes.push('Pressure classes are not in the file: PN16 was put in for every pipe. Enter the real classes before the checks are used.');
  if (sameWave) notes.push(`${sameWave} ${sameWave === 1 ? 'pipe has' : 'pipes have'} no wave speed of ${sameWave === 1 ? 'its' : 'their'} own: the general one of the file was taken, ${r(N(engine?.HammerNumericalEngine_PressureWaveSpeed) * FT, 0)} m/s.`);
  if (noWave) notes.push(`${noWave} ${noWave === 1 ? 'pipe has' : 'pipes have'} no wave speed in the file: 1000 m/s was put in.`);
  for (const [k, c] of skipped) notes.push(`${c} element${c > 1 ? 's' : ''} of a kind not carried over (${k}): taken as plain junctions.`);
  // the moments that differ: an irrigation network opens one block after the other
  const here = draws.filter((d) => idOf.has(d.id)), used2 = [...new Set(here.map((d) => d.k).filter((k) => k && ((curve.get(k)?.length ?? 0) > 0 || begin.get(k) !== 1)))], times = [...new Set([0, ...used2.flatMap((k) => (curve.get(k) ?? []).map((q) => q[0]))])].sort((p, q) => p - q);
  const moments: DbMoment[] = [], seen = new Set<string>();
  if (used2.length) for (const t of times) {
    const key = used2.map((k) => factor(k, t)).join(); if (seen.has(key)) continue; seen.add(key);
    const flow = here.reduce((q, d) => q + d.q * (d.k ? factor(d.k, t) : 1), 0), open = used2.filter((k) => factor(k, t) > 0).map((k) => label.get(k) || `pattern ${k}`);
    if (flow > 0) moments.push({ time: t, label: open.length > 3 ? `${open.slice(0, 3).join(', ')} and ${open.length - 3} more` : open.join(', ') || 'constant demands', flow: r(flow, 5) });
  }
  if (moments.length > 1) { const m = [...moments].reverse().find((x) => x.time <= when + 1e-6) ?? moments[0]; notes.push(`The demands follow ${used2.length} time patterns with ${moments.length} different moments (${(Math.min(...moments.map((x) => x.flow)) * 1000).toFixed(0)} to ${(Math.max(...moments.map((x) => x.flow)) * 1000).toFixed(0)} L/s). The model stands at ${(when / 3600).toFixed(0)} h: ${m.label}, ${(m.flow * 1000).toFixed(0)} L/s. Study the other moments too: the worst one is not known beforehand.`); }
  // the day of operation: patterns, time settings, controls, prices
  { const day: DayDb = { has: db.has, rows: db.rows, list }, byLabel = new Map<string, string>(); for (const [id, x] of [...idOf, ...linkId, ...pipeId]) { const l = label.get(id); if (l && !byLabel.has(l)) byLabel.set(l, x); }
    const c = dbControls(day, order, { net, id: (e) => idOf.get(e) ?? linkId.get(e) ?? pipeId.get(e), byLabel: (l) => byLabel.get(l) }); if (c.rules.length) net.rules = c.rules; if (c.simple.length) net.controls = c.simple;
    const hgl = table('IdahoReservoir_Physical_Data'); notes.push(...dbDay(day, net, opts, { draws: draws.filter((d) => idOf.has(d.id)).map((d) => ({ node: idOf.get(d.id)!, q: d.q, k: d.k })), when, heads: [...hgl].filter(([id, x]) => idOf.has(id) && N(x.Physical_HglPattern)).map(([id, x]) => ({ node: idOf.get(id)!, k: N(x.Physical_HglPattern) })), label: (k) => label.get(k) || `pattern ${k}`, prices }));
    if (c.rules.length + c.simple.length) notes.push(`${c.rules.length + c.simple.length} control${c.rules.length + c.simple.length === 1 ? '' : 's'} of the file ${c.rules.length + c.simple.length === 1 ? 'works' : 'work'} in the day of operation.`); if (c.idle) notes.push(`${c.idle} control${c.idle === 1 ? ' is' : 's are'} not in the control set of this scenario and ${c.idle === 1 ? 'was' : 'were'} left out.`); if (c.unread.length) notes.push(`Controls that could not be read and were not carried over: ${c.unread.slice(0, 5).join('; ')}${c.unread.length > 5 ? ` and ${c.unread.length - 5} more` : ''}.`); }
  // a constant friction factor taken from the flow before the event is zero wherever the water stood still: such results are no yardstick there
  if (steadyF && pipes.length > 20) try { const q = solveSteady(net).flows, idle = pipes.filter((p) => Math.abs(q.get(p.id) ?? 0) / ((Math.PI / 4) * p.diameter ** 2) < 0.02).length; if (idle > 0.1 * pipes.length) notes.push(`In ${idle} of ${pipes.length} pipes the water hardly moves before the event. A program that takes its friction factor from that flow runs them without any friction, so its lows can be metres lower and its spikes higher than here, where friction acts as soon as the water moves.`); } catch { /* the notes do without it */ }
  // what the file holds for the elements in use and was never read
  for (const t of ['IdahoFireFlowNode_Physical_Data', 'IdahoDemandNode_Physical_Data', 'CheckValve_Hammer_Data', 'SavSrv_Hammer_Data', 'RuptureDisk_Hammer_Data', 'Turbine_Hammer_Data', 'EpaNetEngine', 'BaseValve_Hammer_Data', 'IdahoControl']) if (db.has(t) && !asked.has(t)) asked.set(t, raw.rows(t));
  const inUse = new Set([...touched, ...topo.map((p) => p.id)]), pumpDefs = new Set([...split.keys()].map((id) => N(T.StandardPump_Physical_Data.get(id)?.Physical_PumpDefinitionID))), nearest = new Map<string, Map<number, number>>();
  const best = (t: string, x: Row) => { let m = nearest.get(t); if (!m) { m = new Map(); for (const y of asked.get(t)!) { const id = N(y.DomainElementID), k = order.get(N(y.AlternativeID)) ?? 99; if (!m.has(id) || k < m.get(id)!) m.set(id, k); } nearest.set(t, m); } return (order.get(N(x.AlternativeID)) ?? 99) === m.get(N(x.DomainElementID)); };
  const left = leftBehind(led, new Map([...asked].filter(([t]) => !/^HMI|HMIDataSet|HmiDataSet/.test(t))), (t, x) => {
    if (x.DomainElementID !== undefined) { const id = N(x.DomainElementID); return inUse.has(id) && (x.AlternativeID === undefined || best(t, x)) ? label.get(id) || `${id}` : null; }
    if (x.CalculationOptionsID !== undefined) return !opts.size || opts.has(N(x.CalculationOptionsID)) ? '' : null;
    if (/^IdahoPumpDefinition/.test(t)) return pumpDefs.has(N(x.SupportElementID)) ? label.get(N(x.SupportElementID)) || '' : null;
    return x.SupportElementID !== undefined ? null : '';
  });
  net.receipt = receiptFromNotes(name, notes, left);
  return { network: net, notes, scenarios, scenario: N(s0?.ScenarioID), moments, time: when };
}
