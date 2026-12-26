// What a Bentley model database holds about a day of operation: time patterns, controls, the time settings and the price of electricity.
import type { ControlRule, NetNode, Network, RuleAction, RuleCondition, SimpleControl, Tariff, TimePattern } from '../engine/types';
import { tankBase, tankLevel, tankVolume } from '../engine/tanks';
import type { Row } from './sqliteRead';

const FT = 0.3048, CFS = FT ** 3, N = (x: unknown) => (typeof x === 'number' ? x : Number(x ?? 0) || 0), r = (x: number, d = 4) => +x.toFixed(d), DAY = 86400;
export interface DayDb { has: (t: string) => boolean; rows: (t: string) => Row[]; list: (t: string) => Map<number, Row[]> }

/** A value and its unit as a control writes it, in SI (m, m³/s, s; a plain number stays). */
export function dbValue(text: string): number | null {
  const m = /^\s*(-?[\d.,]+(?:[eE][-+]?\d+)?)\s*(.*?)\s*$/.exec(text); if (!m) return null; const v = Number(m[1].replace(/,(?=\d{3}\b)/g, '').replace(',', '.')), u = m[2].toLowerCase().replace(/\s+/g, ' ').replace(/³/g, '3').replace(/²/g, '2'); if (!Number.isFinite(v)) return null;
  const k: Record<string, number> = { '': 1, '%': 1, m: 1, ft: FT, in: 0.0254, mm: 0.001, cm: 0.01, 'm h2o': 1, 'mh2o': 1, 'ft h2o': FT, 'fth2o': FT, psi: 0.70307, 'psi (gauge)': 0.70307, kpa: 0.101972, bar: 10.1972, bars: 10.1972, mpa: 101.972, atm: 10.3323, 'kg/cm2': 10,
    'l/s': 1e-3, lps: 1e-3, 'l/min': 1e-3 / 60, 'm3/s': 1, 'm3/h': 1 / 3600, 'm3/hr': 1 / 3600, 'm3/day': 1 / DAY, 'm3/d': 1 / DAY, 'ml/day': 1000 / DAY, gpm: 6.30902e-5, 'gal/min': 6.30902e-5, cfs: CFS, 'ft3/s': CFS, mgd: 0.0438126, hours: 3600, hour: 3600, hr: 3600, h: 3600, min: 60, minutes: 60, sec: 1, seconds: 1, s: 1, days: DAY, day: DAY };
  return u in k ? v * k[u] : null;
}
const clockOf = (text: string): number | null => { const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i.exec(text); if (!m) return null; let h = +m[1]; if (m[4]) h = (h % 12) + (/p/i.test(m[4]) ? 12 : 0); return h * 3600 + +m[2] * 60 + +(m[3] ?? 0); };

interface Names { /** Element of the file → its name here and what it is. */ id: (element: number) => string | undefined; byLabel: (label: string) => string | undefined; net: Network }
const OPS: Record<string, RuleCondition['op']> = { '>': '>', '<': '<', '=': '=', '>=': '>=', '<=': '<=', '<>': '<>', '≥': '>=', '≤': '<=', '≠': '<>' };

/** One condition or action as the file writes it: "T-1" Hydraulic Grade > 933.5 ft. */
const piece = (text: string) => { const m = /^\s*(?:"([^"]*)"\s*)?(.+?)\s*(>=|<=|<>|≥|≤|≠|=|<|>)\s*(.+?)\s*$/.exec(text.replace(/[{}]/g, ' ')); return m ? { label: m[1], what: m[2].trim().toLowerCase(), op: OPS[m[3]], value: m[4].trim() } : null; };

function condition(text: string, el: string | undefined, o: Names, logic: RuleCondition['logic']): RuleCondition | null {
  const p = piece(text); if (!p) return null;
  if (/clock/.test(p.what)) { const c = clockOf(p.value); return c === null ? null : { logic, object: 'system', attribute: 'clocktime', op: p.op, value: c }; }
  if (/time from start|^time/.test(p.what)) { const c = dbValue(p.value) ?? clockOf(p.value); return c === null ? null : { logic, object: 'system', attribute: 'time', op: p.op, value: c }; }
  if (/system demand/.test(p.what)) { const v = dbValue(p.value); return v === null ? null : { logic, object: 'system', attribute: 'demand', op: p.op, value: v }; }
  const id = el ?? (p.label ? o.byLabel(p.label) : undefined); if (!id) return null; const n = o.net.nodes.find((x) => x.id === id), v = dbValue(p.value);
  if (n) {
    const object = n.storage ? 'tank' : n.kind === 'reservoir' ? 'reservoir' : 'junction', as = (attribute: string, value: number) => ({ logic, object, id, attribute, op: p.op, value: r(value, 5) }); if (v === null) return null;
    if (/percent full/.test(p.what) && n.storage) { const s = n.storage, a = tankVolume(s, s.minLevel); return as('level', tankLevel(s, a + (v / 100) * (tankVolume(s, s.maxLevel) - a))); }
    if (/level/.test(p.what) && n.storage) return as('level', v); if (/hydraulic grade|elevation|hgl/.test(p.what)) return n.storage ? as('level', v - tankBase(n)) : as('head', v);
    if (/pressure/.test(p.what)) return as('pressure', v); if (/demand|discharge|flow/.test(p.what)) return as('demand', v); return null;
  }
  const object = o.net.pumps.some((x) => x.id === id) ? 'pump' : o.net.pipes.some((x) => x.id === id) ? 'pipe' : 'valve';
  if (/status/.test(p.what)) return { logic, object, id, attribute: 'status', op: p.op === '<>' ? '<>' : '=', value: /off|closed/i.test(p.value) ? 'closed' : 'open' };
  if (v === null) return null; if (/discharge|flow/.test(p.what)) return { logic, object, id, attribute: 'flow', op: p.op, value: v }; if (/speed|setting|coefficient/.test(p.what)) return { logic, object, id, attribute: 'setting', op: p.op, value: v }; return null;
}
function action(text: string, el: string | undefined, o: Names): RuleAction | null {
  const p = piece(text); if (!p) return null; const link = el ?? (p.label ? o.byLabel(p.label) : undefined); if (!link || o.net.nodes.some((n) => n.id === link)) return null; const valve = o.net.valves.find((x) => x.id === link), v = dbValue(p.value);
  if (/status/.test(p.what)) return { link, status: /off|closed/i.test(p.value) ? 'closed' : 'open' };
  if (v === null) return null;
  if (/relative speed|speed factor/.test(p.what) && o.net.pumps.some((x) => x.id === link)) return { link, setting: v };
  if (valve?.control) { if (/pressure/.test(p.what) || (/discharge|flow/.test(p.what) && valve.control.type === 'FCV')) return { link, setting: v }; if (/hydraulic grade/.test(p.what)) { const at = o.net.nodes.find((n) => n.id === (valve.control!.type === 'PRV' ? valve.to : valve.from)); return at ? { link, setting: r(v - at.elev, 4) } : null; } }
  return null;
}

/** The controls the scenario works with. */
export function dbControls(db: DayDb, order: ReadonlyMap<number, number>, o: Names): { rules: ControlRule[]; simple: SimpleControl[]; unread: string[]; idle: number } {
  const none = { rules: [], simple: [], unread: [] as string[], idle: 0 }; if (!db.has('IdahoControl')) return none; const all = db.rows('IdahoControl'); if (!all.length) return none;
  const by = (t: string) => new Map((db.has(t) ? db.rows(t) : []).map((x) => [N(x.SupportElementID), x])), cond = by('IdahoControlCondition'), act = by('IdahoControlAction'), logic = by('IdahoControl_ControlType_LogicalType'), ce = by('IdahoControlCondition_SimpleConditionType_ElementType'), ae = by('IdahoControlAction_ControlActionType_SimpleActionType'), many = db.has('IdahoControlCondition_ControlConditionCollection') ? db.list('IdahoControlCondition_ControlConditionCollection') : new Map<number, Row[]>(), acts = db.has('IdahoControlAction_ActionCollection') ? db.list('IdahoControlAction_ActionCollection') : new Map<number, Row[]>();
  // the set of controls of the scenario; without one all of them work
  const op = (db.has('Operational_SystemData') ? db.rows('Operational_SystemData') : []).filter((x) => order.has(N(x.AlternativeID))).sort((a, b) => order.get(N(a.AlternativeID))! - order.get(N(b.AlternativeID))!)[0], setId = N(op?.Operational_IdahoControlSetID), member = setId ? new Set((db.has('IdahoLogicalControlSet_LogicalControlCollection') ? db.list('IdahoLogicalControlSet_LogicalControlCollection').get(setId) ?? [] : []).map((x) => N(x.LogicalControlCollection_IdahoLogicalControlID))) : null;
  const textOf = (x: Row | undefined, k: string) => String(x?.[`${k}_ExpandedDescription`] || '');
  const conds = (id: number, first: RuleCondition['logic'], deep = 0): (RuleCondition | null)[] => { const inside = many.get(id); if (inside?.length && deep < 6) return inside.flatMap((x, k) => conds(N(x.ControlConditionCollection_ControlCondition), k === 0 ? first : N(x.LogicalOperator) === 1 ? 'or' : 'and', deep + 1)); return [condition(textOf(cond.get(id), 'IdahoControlCondition'), o.id(N(ce.get(id)?.ElementType_Element)), o, first)]; };
  const doing = (id: number, deep = 0): (RuleAction | null)[] => { const inside = acts.get(id); if (inside?.length && deep < 6) return inside.flatMap((x) => doing(N(x.ActionCollection_ControlAction), deep + 1)); return [action(textOf(act.get(id), 'IdahoControlAction'), o.id(N(ae.get(id)?.SimpleActionType_Element)), o)]; };
  const out = { ...none, rules: [] as ControlRule[], simple: [] as SimpleControl[], unread: [] as string[], idle: 0 };
  for (const x of all) {
    const id = N(x.SupportElementID), logical = N(x.ControlType) !== 0; if (logical && member && !member.has(id)) { out.idle++; continue; }
    const c = conds(N(x.IdahoControl_ControlCondition), 'if'), a = doing(N(x.IdahoControl_ControlAction)), L = logic.get(id), e = L?.LogicalType_HasElse ? doing(N(L.LogicalType_ElseAction)) : [];
    if (!c.length || !a.length || c.some((q) => !q) || [...a, ...e].some((q) => !q)) { out.unread.push(textOf(x, 'IdahoControl') || `control ${id}`); continue; }
    const c0 = c[0]!, a0 = a[0]!;
    if (!logical && c.length === 1 && a.length === 1) { const s: SimpleControl = { link: a0.link, ...(a0.status ? { status: a0.status } : { setting: a0.setting }) }; if (c0.attribute === 'time') s.at = c0.value as number; else if (c0.attribute === 'clocktime') s.clock = c0.value as number; else if (c0.attribute === 'level' || c0.attribute === 'pressure') { s.node = c0.id; s.op = /</.test(c0.op) ? 'below' : 'above'; s.value = c0.value as number; } if (s.at !== undefined || s.clock !== undefined || s.node) { out.simple.push(s); continue; } }
    out.rules.push({ id: String(out.rules.length + 1), conditions: c as RuleCondition[], then: a as RuleAction[], ...(e.length ? { else: e as RuleAction[] } : {}), ...(L?.LogicalType_HasPriority ? { priority: N(L.ControlPriority) } : {}) });
  }
  return out;
}

/** The value of a pattern of the file at a time from its start: steps, or straight lines between its points. */
export function patternReader(db: DayDb) {
  const at = new Map<number, { points: [number, number][]; begin: number; smooth: boolean; last: number }>(), curves = db.has('IdahoPattern_PatternCurve') ? db.list('IdahoPattern_PatternCurve') : new Map<number, Row[]>();
  for (const x of db.has('IdahoPattern') ? db.rows('IdahoPattern') : []) { const id = N(x.SupportElementID), points = (curves.get(id) ?? []).map((q): [number, number] => [N(q.PatternCurve_TimeFromStart), N(q.PatternCurve_Multiplier)]).sort((a, b) => a[0] - b[0]); if (points.length) at.set(id, { points, begin: x.IdahoPattern_PatternStartingMultiplier === null || x.IdahoPattern_PatternStartingMultiplier === undefined ? 1 : N(x.IdahoPattern_PatternStartingMultiplier), smooth: N(x.PatternFormat) === 1, last: points[points.length - 1][0] }); }
  const value = (id: number, t: number) => { const p = at.get(id); if (!p) return 1; const s = p.last > 0 ? ((t % p.last) + p.last) % p.last : 0; let a: [number, number] = [0, p.begin]; for (const q of p.points) { if (q[0] > s + 1e-6) return p.smooth ? a[1] + ((q[1] - a[1]) * (s - a[0])) / Math.max(q[0] - a[0], 1e-9) : a[1]; a = q; } return a[1]; };
  return { has: (id: number) => at.has(id), value, points: (id: number) => at.get(id) };
}

/** Patterns, time settings and the price of electricity, put on the network. `draws`: every demand of the file with its node here and its pattern. */
export function dbDay(db: DayDb, net: Network, opts: ReadonlySet<number>, o: { draws: { node: string; q: number; k: number }[]; when: number; heads: { node: string; k: number }[]; label: (id: number) => string; prices: { pump: string; id: number }[] }): string[] {
  const notes: string[] = [], pat = patternReader(db), byNode = new Map<string, { q: number; k: number }[]>(); for (const d of o.draws) byNode.set(d.node, [...(byNode.get(d.node) ?? []), d]);
  const calc = (db.has('EpaNetEngine') ? db.rows('EpaNetEngine') : []).find((x) => opts.has(N(x.CalculationOptionsID))), time = (db.has('EpaNetEngine_TimeAnalysisType_EpsType') ? db.rows('EpaNetEngine_TimeAnalysisType_EpsType') : []).find((x) => opts.has(N(x.CalculationOptionsID)));
  const used = [...new Set([...o.draws.map((d) => d.k), ...o.heads.map((h) => h.k)])].filter((k) => k && pat.has(k)), hyd = N(time?.EpsType_HydraulicTimeStep) || 3600, hours = N(time?.EpsType_Duration) || DAY;
  // one step for all patterns: the largest that meets every point, at least a minute; straight lines are followed in quarters of an hour
  let step = Math.min(3600, hyd); const gcd = (a: number, b: number): number => (b < 0.5 ? a : gcd(b, a % b)); for (const k of used) { const p = pat.points(k)!; for (const [t] of p.points) if (t > 0) step = gcd(step, Math.round(t)); if (p.smooth) step = gcd(step, 900); } step = Math.max(60, step);
  const span = Math.max(DAY, ...used.map((k) => pat.points(k)!.last)), count = Math.min(2880, Math.max(1, Math.round(span / step))), patterns: TimePattern[] = [], made = new Map<string, string>(), names = new Set<string>();
  const add = (key: string, want: string, f: (t: number) => number) => { const had = made.get(key); if (had) return had; let id = want.replace(/[\s;]+/g, '_') || 'pattern'; for (let i = 2; names.has(id); i++) id = `${want.replace(/[\s;]+/g, '_')}_${i}`; names.add(id); made.set(key, id); patterns.push({ id, factors: Array.from({ length: count }, (_, i) => r(f(i * step), 5)) }); return id; };
  let several = 0;
  for (const n of net.nodes) {
    const ds = byNode.get(n.id); if (!ds?.some((d) => pat.has(d.k))) continue; const base = ds.reduce((q, d) => q + d.q, 0), alone = new Set(ds.map((d) => d.k)).size === 1; if (Math.abs(base) < 1e-9) continue; if (!alone) several++;
    n.pattern = alone ? add(`p${ds[0].k}`, o.label(ds[0].k), (t) => pat.value(ds[0].k, t)) : add(ds.map((d) => `${d.k}:${(d.q / base).toFixed(4)}`).sort().join(), `${n.id}_demand`, (t) => ds.reduce((q, d) => q + d.q * (d.k ? pat.value(d.k, t) : 1), 0) / base); n.dayDemand = r(base, 7);
  }
  for (const h of o.heads) { const n = net.nodes.find((x) => x.id === h.node); if (n && pat.has(h.k)) n.pattern = add(`p${h.k}`, o.label(h.k), (t) => pat.value(h.k, t)); }
  const isDay = N(calc?.TimeAnalysisType) === 1, moves = net.nodes.some((n) => n.storage);
  if (patterns.length || isDay || moves || net.rules?.length || net.controls?.length) {
    net.eps = { duration: hours, hydStep: hyd, patternStep: step, quality: 'none', ...(N(time?.EpsType_ReportingTimeStep) >= hyd ? { reportStep: N(time!.EpsType_ReportingTimeStep) } : {}), ...(calc?.EpaNetEngine_AnalysisStartTime ? { startClock: ((N(calc.EpaNetEngine_AnalysisStartTime) % DAY) + DAY) % DAY } : {}) }; if (patterns.length) net.patterns = patterns;
    notes.push(`A day of operation is ready (Daily operation): ${hours / 3600} h in steps of ${r(hyd / 60, 1)} min${patterns.length ? `, ${patterns.length} pattern${patterns.length === 1 ? '' : 's'}` : ''}${several ? `; ${several} junctions with several demands got one pattern for their sum` : ''}.`);
  }
  // electricity
  const price = o.prices.map((p) => (db.has('EnergyPricing') ? db.rows('EnergyPricing') : []).find((x) => N(x.SupportElementID) === p.id)).filter((x): x is Row => !!x), curves = db.has('EnergyPricing_EnergyPriceCurve') ? db.list('EnergyPricing_EnergyPriceCurve') : new Map<number, Row[]>(), p0 = price.find((x) => N(x.EnergyPricing_EnergyPrice) > 0 || N(x.EnergyPricing_StartEnergyPrice) > 0 || curves.get(N(x.SupportElementID))?.some((q) => N(q.EnergyPriceCurve_EnergyPrice) > 0));
  if (p0 && net.eps) {
    const start = ((N(p0.EnergyPricing_EnergyPricingStartTime) % DAY) + DAY) % DAY, tab = (curves.get(N(p0.SupportElementID)) ?? []).map((q): [number, number] => [(start + N(q.EnergyPriceCurve_TimeFromStart)) % DAY, N(q.EnergyPriceCurve_EnergyPrice)]).filter(([, v]) => v > 0), first = N(p0.EnergyPricing_StartEnergyPrice) || N(p0.EnergyPricing_EnergyPrice);
    const t: Tariff = { currency: 'USD', price: first || tab[0]?.[1] || 0, ...(tab.length ? { times: [...new Map([...(first ? [[start, first] as [number, number]] : []), ...tab]).entries()].sort((a, b) => a[0] - b[0]) } : {}), ...(p0.EnergyPricing_IncludePeakDemandCharge && N(p0.EnergyPricing_PeakDemandCharge) > 0 ? { demandCharge: N(p0.EnergyPricing_PeakDemandCharge), billingDays: N(p0.EnergyPricing_BillingPeriod) || 30 } : {}), motorEfficiency: 0.93 }; net.tariff = t;
    notes.push(`The price of electricity was read (${t.price} per kWh${t.times ? `, ${t.times.length} prices in a day` : ''}${t.demandCharge ? `, ${t.demandCharge} per kW` : ''}). The file has no currency: dollars were put in.${t.price > 1 ? ' That is far above what electricity costs, so it is perhaps a value nobody entered: check it.' : ''}${new Set(price.map((x) => N(x.SupportElementID))).size > 1 ? ' Its pumps have more than one price list: the first was taken for all.' : ''}`);
  }
  return notes;
}
export type { NetNode };
