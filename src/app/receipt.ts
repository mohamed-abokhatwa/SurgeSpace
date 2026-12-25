// What an import did with a file: what was read, what the program put in because the file does not say it, and what the file
// holds that was not used. Items that can change the answer have to be confirmed by the engineer before protection is designed.
import type { Network } from '../engine/types';
import type { Row } from './sqliteRead';

export type ReceiptGroup = 'read' | 'assumed' | 'left';
export interface ReceiptItem { key: string; group: ReceiptGroup; /** It can change the answer: to be confirmed. */ must?: boolean; /** The engineer does not know it either. */ none?: boolean; text: string; detail?: string; ok?: boolean }
export interface Receipt { file: string; items: ReceiptItem[] }

/** How many items still wait for the engineer. */
export const openReceipt = (n: Pick<Network, 'receipt'>) => n.receipt?.items.filter((i) => i.must && !i.ok).length ?? 0;
const tick = <T extends Pick<Network, 'receipt'>>(n: T, text: Set<string>, ok: boolean): T => (n.receipt ? { ...n, receipt: { ...n.receipt, items: n.receipt.items.map((i) => (i.must && text.has(i.text) ? { ...i, ok } : i)) } } : n);
/** Confirm items (all when none is named), here and in the other cases of the same file. */
export function confirmReceipt(n: Network, keys?: string[], ok = true): Network {
  if (!n.receipt) return n; const text = new Set(n.receipt.items.filter((i) => i.must && (keys ? keys.includes(i.key) : !asksClass(i))).map((i) => i.text));
  return { ...tick(n, text, ok), ...(n.cases ? { cases: n.cases.map((c) => ({ ...c, model: tick(c.model, text, ok) })) } : {}) };
}

const NO_CLASS = /^Pressure classes are not in the file/;
export const asksClass = (i: ReceiptItem) => NO_CLASS.test(i.text);
/** The class of every pipe, here and in the other cases of the same file; the question of the receipt is answered with it. */
export function giveClass(n: Network, head: number | null): Network {
  const mark = (m: Pick<Network, 'receipt'>) => (m.receipt ? { receipt: { ...m.receipt, items: m.receipt.items.map((i) => (asksClass(i) ? { ...i, ok: true, none: head === null } : i)) } } : {});
  if (head === null) return { ...n, ...mark(n), ...(n.cases ? { cases: n.cases.map((c) => ({ ...c, model: { ...c.model, ...mark(c.model) } })) } : {}) };
  const put = <T extends Pick<Network, 'receipt' | 'pipes'>>(m: T): T => ({ ...m, ...mark(m), pipes: m.pipes.map((p) => ({ ...p, pressureClass: head })) });
  return { ...put(n), ...(n.cases ? { cases: n.cases.map((c) => ({ ...c, model: put(c.model as Network) as typeof c.model })) } : {}) };
}

/** The notes of an importer, sorted: what it put in by itself, what it could not take, and what it read. */
export function receiptFromNotes(file: string, notes: string[], more: ReceiptItem[] = []): Receipt {
  const put = /was put in|were put in|put in for|assumed|got a wave speed|had no coordinates|widest diameter of the table/i, lost = /not supported|ignored|not carried over|taken as an open valve|modelled as an open valve|no head loss curve/i, plain = /had no coordinates/i;
  const items = notes.map((text, k): ReceiptItem => ({ key: `n${k}`, text, group: lost.test(text) ? 'left' : put.test(text) ? 'assumed' : 'read', ...((lost.test(text) || put.test(text)) && !plain.test(text) ? { must: true } : {}) }));
  return { file, items: [...items, ...more] };
}

// ── what a model database holds and was never asked for ────────────────
/** Rows that remember which of their columns were looked at. */
export class Ledger {
  private readonly seen = new Map<string, Set<string>>();
  watch(table: string, rows: Row[]): Row[] {
    let s = this.seen.get(table); if (!s) this.seen.set(table, (s = new Set())); const S = s;
    return rows.map((r) => new Proxy(r, { get: (o, k) => { S.add(String(k)); return o[k as string]; } }));
  }
  read(table: string, col: string) { return !!this.seen.get(table)?.has(col); }
}

type Rule = { text: string; must?: boolean; /** Values that say nothing. */ quiet?: (v: number, row: Row) => boolean };
const nil = (v: number) => !v;
/** Columns that mean something for a surge run, by the name the database gives them. */
const MEANS: Record<string, Rule> = {
  ShutDownType_TimeForCheckValveToClose: { must: true, text: 'The valve at the pump has its own operating time, s. A check valve that shuts as the flow reverses was put in' },
  HammerPumpValveType: { must: true, text: 'The valve at the pump is of another kind than a check valve (code in the file). A check valve was put in' },
  VariableSpeedType_ControlVariable: { must: true, text: 'The pump is driven by a torque law instead of a speed law' },
  VariableSpeedType_TimeForValveToOperate: { must: true, text: 'The valve of a pump that starts has its own operating time, s' },
  Physical_IsVariableSpeedPump: { must: true, text: 'The pump is a variable-speed pump that holds a set point. It was read as running at its set speed' },
  IdahoPumpDefinition_SpecificSpeed: { must: true, quiet: (v) => v < 3500, text: 'A pump of high specific speed (mixed or axial flow): it runs down differently from the radial pumps the program is based on' },
  ModulateValve: { must: true, text: 'The control valve keeps regulating during the surge. It was read as locked at its opening' },
  Hammer_CheckValveOpenTime: { text: 'The check valve takes time to open, s' },
  SurgeTankType: { must: true, text: 'The surge tank is a differential tank. It was read as a simple one' },
  SimpleType_WeirLength: { must: true, text: 'The surge tank spills over a weir' },
  Physical_InletValveThrottles: { must: true, text: 'The inlet valve of the tank closes as the tank fills' },
  Physical_EmitterCoefficient: { must: true, text: 'A leak or hydrant that follows the pressure (emitter)' },
  HammerNumericalEngine_SpecifyInitialConditions: { must: true, text: 'The start of the run was typed into the file instead of being calculated' },
  HammerNumericalEngine_InitializeHammerRunAtTime: { must: true, text: 'The run starts from a later hour of the day, h' },
  HammerNumericalEngine_CalculateTransientForce: { text: 'Forces on the pipes are asked for' },
  HammerNumericalEngine_VaporPressure: { text: 'Vapour pressure used there, psi. The program takes it from the liquid and the site level', quiet: (v) => Math.abs(v * 0.70307 + 10.03) < 0.25 },
  EpaNetEngine_LiquidSpecificGravity: { must: true, quiet: (v) => !v || Math.abs(v - 1) < 0.02, text: 'A liquid of another density than water (specific gravity)' },
  EpaNetEngine_UsePressureDependentDemand: { must: true, text: 'Demands that follow the pressure in the steady state' },
  Physical_TankVariableArea: { must: true, text: 'A tank whose area changes with the level' },
  DepthRatioVolumeRatioCurveCount: { must: true, text: 'A tank whose area changes with the level (table)' },
};
/** Columns without any bearing on the answer: drawing, reporting, defaults of the other program, results it keeps, or the same value in another form. */
const IDLE = /ReportPeriod|InitialTransient|PumpInitial(Flow|Head)|PumpNominalTorque|PumpDiameter|TreatA|TreatAs|Mannings|HazenWilliamsC|DarcyWeisbach|SpecifyLocalMinorLoss|UserDefinedLength|MotorEfficiency|BestEfficiencyMaxFlow|BEPFlow|Count$|PatternStart|(day|uary|March|April|May|June|July|August|ember|ober)Multiplier|PatternFormat|^PumpDefinitionType|PumpEfficiencyType|ConstantEfficiency|RelativeSpeedFactorMax|MaximumRelativeSpeedFactor|NPSH|AtmosphericPressureHead|TankCalculationModel|DataSetID|InitialStartHydraulic|InitialStopHydraulic|InitialFlow|AccuracyHead|_Accuracy|Precision|Animation|TextReports|Tolerance|Criterion|Consistency|TimeStep|MaxAdjustment|PressureWaveSpeed|RoundPipeHead|RunDuration|WaveSpeed(De|In)creaseTime|WaveSpeedReductionFactor|LevelOfPrecision|ReportPoint|ReportTimes|ShowExtreme|ShowStandard|ShowPocket|ReportHistory|LiquidLabel|KinematicViscosity|EmitterExponent|AnalysisStartTime|BaseDate|CheckCutOff|CheckFrequency|Display|Trials|CalculationType|UseSimpleControls|Physical_Zone|InstallationYear|MeanLiquidLevel|CompressionChamberVolume|TankAverageArea|ReverseSpinAllowed|FullSpeed$|AirFlowCurve$|TransitionPressure|TransitionType|AllowDisruption|ValveDischargeCoefficient|CoefficientType|^ValveType$|Gpv|ValveRelativeClosureCurve|PatternStartingRelativeClosure|HTAir|DippingTube|GasPreset|VariableLevelCurve|NodeElevation|ShutoffHead|MaxOperating|TimeAnalysis|InitialSetting|Transient(Pump|Valve|Turbine)Curve|DemandCollection|UnitDemand|FrictionMethod|ActiveTopology|Diameter$|HeadlossCoefficient$|ValveFlowSetting|ReportOr|SelectionSet|Constituent|LiquidSpecificGravity|TransientFrictionMethod|EngineCompat|IsUserDefined|RunExtendedCAV/i;

/** Data of the elements in use that was never read. `name` gives an element its label; `mine` says whether a row counts. */
export function leftBehind(led: Ledger, tables: Map<string, Row[]>, mine: (table: string, row: Row) => string | null): ReceiptItem[] {
  const out: ReceiptItem[] = [], other = new Map<string, number>();
  for (const [t, rows] of tables) {
    if (!rows.length) continue;
    for (const c of Object.keys(rows[0])) {
      if (led.read(t, c)) continue; const rule = MEANS[c]; if (!rule && (IDLE.test(c) || /ID$|Type$/.test(c))) continue;
      const hits: string[] = []; let n = 0;
      for (const r of rows) { const v = r[c]; if (v === null || v instanceof Uint8Array || v === '' || v === 0) continue; const x = Number(v); if (rule?.quiet ? rule.quiet(x, r) : Number.isFinite(x) ? nil(x) : false) continue; const who = mine(t, r); if (who === null) continue; n++; if (hits.length < 4) hits.push(`${who ? `${who}: ` : ''}${Number.isFinite(x) ? +x.toPrecision(4) : String(v).slice(0, 20)}`); }
      if (!n) continue;
      if (rule) out.push({ key: `db:${c}`, group: 'left', ...(rule.must ? { must: true } : {}), text: rule.text, detail: `${hits.join(', ')}${n > hits.length ? ` +${n - hits.length}` : ''}` }); else other.set(c, (other.get(c) ?? 0) + n);
    }
  }
  if (other.size) out.push({ key: 'db:other', group: 'left', text: 'Other data of the file that the program does not use', detail: [...other].map(([c, n]) => `${c.replace(/^(Hammer|Physical|IdahoPumpDefinition|HammerNumericalEngine|EpaNetEngine|InitialSettings)_/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} (${n})`).join(', ') });
  return out;
}
