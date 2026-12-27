// Autopilot: the user drops the documents and describes the system in any language; SurgeSpace reads, asks only
// what blocks it, builds and verifies the model, runs every credible case, designs and compares the protection and
// writes the report. The heavy steps (AI reading, surge runs) come in as dependencies, so the same conductor runs
// in the app (AI provider + engine worker + question cards) and in the tests (stand-ins).
import { dipSheet } from '../../engine/dipping';
import { solveSteady } from '../../engine/steady';
import { barometricHead, RECOMMENDED_MIN_PRESSURE } from '../../engine/types';
import { buildBasis, buildFromBasis, findGaps, materialId, notSaid, planDocs, ruleEvidence, surveyLines, verifyModel, EV_TYPES, type BuildBasis, type Evidence, type EvType, type Gap, type IntakeDoc } from '../intake';
import { finishPlanNetwork, guessPipeLayers, guessSymbol, guessUnits, networkFromItems, planToNetwork, verifyNetwork, SYMBOL_KINDS, type EndRole, type SymbolKind } from '../planNetwork';
import { parseStation } from '../stations';
import { healthCheck, siteLevel } from '../health';
import type { Network } from '../../engine/types';
import type { Scenario } from './scenarios';
import type { ProtectionStudy, Rates } from './protect';

export type Stage = 'brief' | 'read' | 'ask' | 'build' | 'cases' | 'protect' | 'report' | 'done';
export const STAGES: [Stage, string][] = [['brief', 'Brief'], ['read', 'Read'], ['ask', 'Ask'], ['build', 'Build and verify'], ['cases', 'Cases'], ['protect', 'Protect'], ['report', 'Report']];

export interface Brief {
  /** ISO 639-1 code of the description (the report's language). */
  language: string;
  systemKind?: 'pumped' | 'gravity' | 'network' | 'hydro' | 'mixed';
  /** One paragraph in English. */
  summary: string;
  operations: string[];
  minPressure?: number;
  classBar?: number;
  /** Facts the description states (e.g. "two duty pumps of 250 L/s"), as evidence from the description. */
  items: Evidence[];
}

export interface Question {
  id: string;
  text: string;
  why: string;
  /** Choices (e.g. conflicting values with their sources); empty = a value to type. */
  options: { label: string; value: string | number }[];
  suggested?: string | number;
  /** Nearly every source agrees: the value is taken and noted, nobody is asked. */
  settled?: boolean;
  unit?: string;
  /** The gap or the conflicting quantity this answers. */
  ref: { gap?: string; conflict?: { type: EvType; field: string }; /** Which of several pumps in one schedule. */ pump?: boolean };
}
export interface Assumption { what: string; value: string; why: string; confidence: 'low' | 'medium' | 'high' }
export interface LogLine { t: number; stage: Stage; text: string; kind: 'do' | 'decide' | 'warn' | 'ok' }

export interface AutopilotState {
  stage: Stage;
  name: string;
  narrative: string;
  brief?: Brief;
  docs: IntakeDoc[];
  evidence: Evidence[];
  gaps: Gap[];
  summaries: Record<string, string>;
  questions: Question[];
  answers: Record<string, string | number>;
  assumptions: Assumption[];
  built?: { net: Network; notes: string[]; verify: { what: string; ok: boolean; detail: string }[]; mode: 'line' | 'network' | 'items'; basis: BuildBasis };
  scenarios?: Scenario[];
  study?: ProtectionStudy;
  report?: { html: string; language: string };
  log: LogLine[];
  error?: string;
}

export interface AutopilotDeps {
  /** AI reading (absent = no AI account: spreadsheets and DXF by rules only). */
  ai?: {
    brief: (narrative: string) => Promise<Omit<Brief, 'items'> & { items: Evidence[] }>;
    extract: (doc: IntakeDoc, context: string, onPage: (msg: string) => void) => Promise<{ summary: string; items: Evidence[] }>;
  };
  /** Ask the engineer (only blocking questions); resolves with the answers by question id. */
  ask: (qs: Question[]) => Promise<Record<string, string | number>>;
  /** Cases and protection (in the app: the engine worker). */
  study: (net: Network, rates: Partial<Rates> | undefined, onProgress: (m: string) => void) => Promise<{ scenarios: Scenario[]; study: ProtectionStudy }>;
  /** The report (HTML) in the language of the description. */
  report: (s: AutopilotState) => Promise<string>;
  signal?: AbortSignal;
}

/** The script of the description decides the report language when no AI says otherwise. */
export function detectLanguage(text: string): string {
  const t = text.replace(/[\s\d\p{P}]/gu, '');
  if (!t) return 'en';
  const share = (re: RegExp) => (t.match(re)?.length ?? 0) / t.length;
  if (share(/\p{Script=Arabic}/gu) > 0.3) return 'ar';
  if (share(/\p{Script=Cyrillic}/gu) > 0.3) return 'ru';
  if (share(/\p{Script=Han}/gu) > 0.3) return 'zh';
  if (/[àâçéèêëîïôûùüÿœæ]/i.test(t) && /\b(le|la|les|des|une|pompe)\b/i.test(text)) return 'fr';
  if (/[äöüß]/i.test(t) && /\b(die|der|das|und|Pumpe)\b/i.test(text)) return 'de';
  if (/[ñáéíóú]/i.test(t) && /\b(el|la|los|las|bomba|tubería)\b/i.test(text)) return 'es';
  return 'en';
}

/** The brief without AI: the language, and numbers the rules can read from the description (DN, flow, levels). */
export function briefByRules(narrative: string): Brief {
  const items: Evidence[] = [];
  const add = (type: EvType, values: Record<string, number | string>, label: string) => items.push({ id: `nb${items.length}`, type, label, values, source: { doc: 'description', how: 'user' }, confidence: 0.7, status: 'accepted' });
  const n = narrative.replace(/٫/g, '.').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const dn = /\bDN\s?(\d{2,4})\b/i.exec(n) ?? /(\d{2,4})\s?mm\b/i.exec(n);
  if (dn) add('pipe', { diameter_mm: Number(dn[1]) }, `DN${dn[1]} (description)`);
  const q = /(\d+(?:\.\d+)?)\s?(l\/s|lps|لتر\/ث)/i.exec(n) ?? /(\d+(?:\.\d+)?)\s?(m3\/h|m³\/h|م3\/س)/i.exec(n);
  // "each 402 m³/h at 31.1 m" is one pump, not the system
  const near = q ? n.slice(Math.max(0, q.index - 30), q.index + q[0].length + 25) : '', each = /\b(each|per pump|one pump)\b|لكل مضخة/i.test(near);
  if (q && each) { const f = /m/i.test(q[2]) || /م/.test(q[2]) ? Number(q[1]) / 3.6 : Number(q[1]); add('pump', { duty_flow_lps: +f.toFixed(3) }, 'Flow of one pump (description)'); }
  // "at 31 m" is a pump head only after a flow or the word pump; elsewhere it is a level or a place on the line
  const hd = /(?:head(?: of)?|against|@)\s*(\d+(?:\.\d+)?)\s?m\b(?!³|3|m)/i.exec(n) ?? /(?:l\/s|lps|m3\/h|m³\/h|\bpumps?)(?:\s+each)?\s*,?\s+at\s+(\d+(?:\.\d+)?)\s?m\b(?!³|3|m)/i.exec(n); if (hd) add('pump', { duty_head_m: Number(hd[1]) }, 'Pump head (description)');
  const rpm = /(\d{3,4})\s?rpm\b/i.exec(n); if (rpm) add('pump', { speed_rpm: Number(rpm[1]) }, 'Pump speed (description)');
  const inr = /inertia\D{0,25}(\d+(?:\.\d+)?)\s?kg/i.exec(n); if (inr) add('pump', { inertia_kgm2: Number(inr[1]) }, 'Inertia (description)');
  const hwC = /(?:hazen[-– ]?williams|\bHW)\D{0,14}(\d{2,3})\b/i.exec(n) ?? /\bC\s?=\s?(\d{2,3})\b/.exec(n); if (hwC) add('pipe', { hw_c: Number(hwC[1]) }, `Hazen–Williams C ${hwC[1]} (description)`);
  // "from a wet well at water level 100 m to a reservoir at 150 m"
  const place = (way: string) => new RegExp(`\\b(?:${way})\\s+(?:(?:a|an|the)\\s+)?((?:[\\p{L}'’-]+\\s+){0,2}?(?:wet ?well|sump|reservoir|tank|pond|lake|works))(?:\\s*\\(\\s*|\\s*,?\\s*(?=(?:at|with|of|is|its|water|top|level|elevation|el)\\b))(?:(?:at|with|of|is|its|a|water|top|level|surface|elevation|el\\.?)\\s+){0,6}[+]?(\\d{1,4}(?:\\.\\d+)?)\\s?m\\b(?![³3/²])`, 'iu').exec(n);
  const from = place('from|out of'), to = place('to|into|up to|feeds|fills'); if (from) for (const m of to ? [from, to] : [from]) add('reservoir', { level_m: Number(m[2]), name: m === from && !/suction|sump|well|source/i.test(m[1]) ? `Source ${m[1]}` : m[1] }, `${m[1]}, ${m[2]} m (description)`);
  // "Qaraa tank level 643.05 m", "suction level 736.67"
  for (const m of n.matchAll(/(suction|sump|[\p{L}][\p{L}\p{M}'’-]+)\s+(?:(?:tank|reservoir|water|inlet|pit|top)\s+){0,3}level\s*(?:is|of|at|=|:)?\s*[+]?(\d{1,4}(?:\.\d+)?)\s?m?\b/giu)) if (!/^(the|tank|water|ground|invert|pipe|top|bottom|and|low|high|max|min|inlet|at|a|with|its|well)$/i.test(m[1]) && !(from && m.index >= from.index && m.index < from.index + from[0].length) && !(from && to && m.index >= to.index && m.index < to.index + to[0].length)) add('reservoir', { level_m: Number(m[2]), name: m[1] }, `${m[1]} level ${m[2]} m (description)`);
  // "the Bakriya line branches off at 22+400"
  for (const m of n.matchAll(/(?:(?:line|branch|pipe(?:line)?|main) (?:to|for) )?([\p{L}][\p{L}\p{M}'’-]+)(?:\s+(?:line|branch|pipe(?:line)?|main))?\s+(?:branches|leaves|tees|takes|joins|connects|is connected|splits)[^.\n]{0,50}?(\d+\+\d{3})/giu)) { const ch = parseStation(m[2]); if (ch !== null) add('junction', { chainage_m: ch, branch: m[1] }, `${m[1]} leaves at ${m[2]} (description)`); }
  if (q && !each) add('design', { design_flow_lps: /m/i.test(q[2]) || /م/.test(q[2]) ? Number(q[1]) / 3.6 : Number(q[1]) }, 'Design flow (description)');
  const mats: [RegExp, string][] = [[/ductile|DI\b|حديد مرن|دكتايل/i, 'Ductile iron'], [/steel|فولاذ|حديد صلب/i, 'Carbon steel'], [/\bHDPE|PE100|بولي ?إيثيلين/i, 'PE100'], [/\bPVC|بي في سي/i, 'PVC-U'], [/\bGRP|فايبر/i, 'GRP']];
  for (const [re, m] of mats) if (re.test(n)) { add('pipe', { material: m }, `${m} (description)`); break; }
  const pn = /\bPN\s?(\d{1,2})\b/i.exec(n);
  if (pn) add('pipe', { class_bar: Number(pn[1]) }, `PN${pn[1]} (description)`);
  const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'], said = new RegExp(`\\b(${WORDS.join('|')})\\s+(?:duty|working|running|identical|equal|parallel)?\\s*pumps?\\b`, 'i').exec(n);
  const pumps = /(\d+)\s*(?:duty|working|running)\b/i.exec(n) ?? /(\d+)\s*pumps?|(\d+)\s*مضخ/i.exec(n);
  if (pumps || said) add('pump', { count: pumps ? Number(pumps[1] ?? pumps[2]) : WORDS.indexOf(said![1].toLowerCase()) + 1 }, 'Duty pumps (description)');
  const kind: Brief['systemKind'] = /turbine|hydro|توربين/i.test(n) ? 'hydro' : /pump|مضخ/i.test(n) ? 'pumped' : /gravity|انحدار|بالجاذبية/i.test(n) ? 'gravity' : undefined;
  const low = /(?:minimum|lowest|min\.?)[^.\n]{0,30}?pressure[^\d.\n−-]{0,30}([−-]?\d+(?:\.\d+)?)\s?m\b/i.exec(n) ?? /(?:أدنى|أقل)\s?ضغط[^\d\n−-]{0,20}([−-]?\d+(?:\.\d+)?)/.exec(n), lowest = low ? Number(low[1].replace('−', '-')) : NaN;
  return { language: detectLanguage(narrative), systemKind: kind, summary: narrative.slice(0, 600), operations: [], items, ...(lowest <= 20 && lowest >= -10 ? { minPressure: lowest } : {}) };
}

/** Conflicting values of one quantity (more than 5 % apart, or different text) among the accepted evidence. */
const KEY_FIELDS: [EvType, string, string][] = [['pipe', 'diameter_mm', 'Internal diameter of the main (mm)'], ['pipe', 'material', 'Pipe material'], ['design', 'design_flow_lps', 'Design flow (L/s)'], ['pump', 'duty_flow_lps', 'Pump duty flow (L/s)'], ['pump', 'duty_head_m', 'Pump duty head (m)'], ['pump', 'count', 'Number of duty pumps'], ['pump', 'speed_rpm', 'Pump speed (rpm)']];
/** A pump described as a whole: at least two of flow, head and speed. */
const wholePump = (e: Evidence) => e.type === 'pump' && ['duty_flow_lps', 'duty_head_m', 'speed_rpm'].filter((k) => e.values[k] !== undefined && e.values[k] !== '').length >= 2;
const pumpName = (e: Evidence) => [String(e.values.name ?? e.label ?? 'pump').slice(0, 70), e.values.duty_flow_lps !== undefined ? `${(+e.values.duty_flow_lps * 3.6).toFixed(0)} m³/h` : '', e.values.duty_head_m !== undefined ? `${e.values.duty_head_m} m` : '', e.values.speed_rpm !== undefined ? `${e.values.speed_rpm} rpm` : ''].filter(Boolean).join(', ');
export function conflicts(ev: Evidence[], docName: (id: string) => string): Question[] {
  const out: Question[] = [], sized = surveyLines(ev).linked?.some((l) => l.points.some((p) => p.dn));
  // a schedule that lists several pumps: one question, which of them, instead of one for every figure
  const pumps = ev.filter((e) => e.status !== 'rejected' && wholePump(e));
  const which = pumps.filter((e, i) => pumps.findIndex((q) => pumpName(q) === pumpName(e)) === i), far = (k: string) => { const v = which.map((e) => Number(e.values[k])).filter(Number.isFinite); return v.length > 1 && Math.max(...v) > 1.05 * Math.min(...v); };
  const several = which.length > 1 && new Set(which.map((e) => String(e.values.name ?? e.label ?? ''))).size > 1 && which.every((e) => e.source.doc === which[0].source.doc) && (far('duty_flow_lps') || far('duty_head_m'));
  if (several) { const by = [...which].sort((a, b) => b.confidence - a.confidence); out.push({ id: 'pump:which', text: 'Which pump serves this line?', why: `${docName(by[0].source.doc)} lists ${which.length} pumps that differ. Their flow, head and speed come together.`, options: by.map((e) => ({ label: pumpName(e), value: pumpName(e) })), suggested: pumpName(by[0]), ref: { pump: true } }); }
  for (const [type, field, label] of KEY_FIELDS) {
    if (several && type === 'pump') continue;
    if (sized && field === 'diameter_mm') continue; // the long sections say which diameter is where
    const vals = ev.filter((e) => e.status !== 'rejected' && e.type === type && e.values[field] !== undefined && e.values[field] !== '');
    const groups: { value: string | number; items: Evidence[] }[] = [];
    for (const e of vals) {
      const v = e.values[field];
      const g = groups.find((x) => (typeof v === 'number' && typeof x.value === 'number' ? Math.abs(v - x.value) <= 0.05 * Math.max(Math.abs(v), Math.abs(x.value), 1e-9) : field === 'material' ? materialId(String(v)) === materialId(String(x.value)) : String(v).toLowerCase() === String(x.value).toLowerCase()));
      if (g) g.items.push(e); else groups.push({ value: v, items: [e] });
    }
    if (groups.length < 2) continue;
    // the suggestion: the value with the most support (confidence-weighted), the description counting as strong
    const score = (g: (typeof groups)[number]) => g.items.reduce((s, e) => s + e.confidence * (e.source.doc === 'description' ? 1.5 : 1), 0);
    groups.sort((a, b) => score(b) - score(a));
    const lead = score(groups[0]) / Math.max(score(groups[1]), 1e-9);
    out.push({
      settled: lead >= 3,
      id: `conflict:${type}:${field}`, text: `The documents disagree on: ${label}`, why: 'Two sources give different values; the model can only use one.',
      options: groups.map((g) => ({ label: `${g.value} — ${[...new Set(g.items.map((e) => `${docName(e.source.doc)}${e.source.page ? ` p${e.source.page}` : ''}`))].join(', ')}`, value: g.value })),
      suggested: groups[0].value, ref: { conflict: { type, field } },
    });
  }
  return out;
}

/** Keep the chosen value of a disagreement: the evidence that says otherwise is set aside. */
function settle(ev: Evidence[], q: Question, a: string | number): Evidence[] {
  const { type, field } = q.ref.conflict!;
  const same = (v: string | number) => (typeof a === 'number' && typeof v === 'number' ? Math.abs(v - a) <= 0.05 * Math.abs(a) : field === 'material' ? materialId(String(v)) === materialId(String(a)) : String(v).toLowerCase() === String(a).toLowerCase());
  // only the value that lost goes: the same page may give the flow, the head and the speed as well
  return ev.map((e) => { if (e.type !== type || e.values[field] === undefined || e.values[field] === '' || same(e.values[field])) return e; const { [field]: _lost, ...rest } = e.values; void _lost; return Object.keys(rest).some((k) => !['name', 'label', 'line'].includes(k)) ? { ...e, values: rest } : { ...e, status: 'rejected' as const }; });
}

/** Blocking questions from the gaps (critical, no typical value); everything else becomes an assumption. */
export function triageGaps(gaps: Gap[]): { questions: Question[]; assume: Gap[] } {
  const questions: Question[] = [], assume: Gap[] = [];
  for (const g of gaps) {
    if (g.status !== 'open') continue;
    if (g.critical && g.typical === undefined) questions.push({ id: `gap:${g.id}`, text: g.question, why: g.why, options: (g.options ?? []).map((o) => ({ label: o, value: o })), unit: g.unit, ...(g.hint !== undefined ? { suggested: g.hint } : {}), ref: { gap: g.id } });
    else assume.push(g);
  }
  return { questions, assume };
}

const now = () => Date.now();

/** Run the whole study. `onUpdate` receives every change of state (for the screen). */
export async function runAutopilot(input: { name: string; narrative: string; docs: IntakeDoc[]; rates?: Partial<Rates>; minPressure?: number; pressureMargin?: number }, deps: AutopilotDeps, onUpdate: (s: AutopilotState) => void): Promise<AutopilotState> {
  let S: AutopilotState = { stage: 'brief', name: input.name, narrative: input.narrative, docs: input.docs, evidence: [], gaps: [], summaries: {}, questions: [], answers: {}, assumptions: [], log: [] };
  const set = (p: Partial<AutopilotState>) => { S = { ...S, ...p }; onUpdate(S); };
  const log = (text: string, kind: LogLine['kind'] = 'do') => set({ log: [...S.log, { t: now(), stage: S.stage, text, kind }] });
  const stop = () => { if (deps.signal?.aborted) throw new Error('Stopped by the user.'); };
  const docName = (id: string) => (id === 'description' ? 'your description' : S.docs.find((d) => d.id === id)?.name ?? id);
  try {
    // ── 1 · brief ──
    log('Reading your description of the system…');
    let brief: Brief;
    if (deps.ai && input.narrative.trim()) {
      try { const b = await deps.ai.brief(input.narrative); brief = { ...b, items: b.items.map((e) => ({ ...e, source: { ...e.source, doc: 'description' }, status: 'accepted' as const })) };
        // what the rules read as well: pumps on duty (not the standby), and anything the AI left out
        const rule = briefByRules(input.narrative).items, duty = rule.find((e) => e.type === 'pump' && e.values.count !== undefined);
        if (duty && /\d+\s*(duty|working|running)\b/i.test(input.narrative)) for (const e of brief.items) if (e.type === 'pump' && e.values.count !== undefined) e.values.count = duty.values.count;
        brief.items.push(...notSaid(rule.filter((e) => e.type !== 'reservoir'), brief.items).filter((e) => e.type !== 'junction' || !brief.items.some((x) => x.type === 'junction' && x.values.branch !== undefined))); }
      catch (e) { log(`The AI could not read the description (${(e as Error).message}); reading it by rules.`, 'warn'); brief = briefByRules(input.narrative); }
    } else brief = briefByRules(input.narrative);
    set({ brief, evidence: [...brief.items] });
    log(`Language: ${({ en: 'English', ar: 'Arabic', fr: 'French', es: 'Spanish', de: 'German', tr: 'Turkish', ur: 'Urdu', hi: 'Hindi', zh: 'Chinese', ru: 'Russian', pt: 'Portuguese', it: 'Italian' } as Record<string, string>)[brief.language] ?? brief.language}. ${brief.systemKind ? `System: ${brief.systemKind}. ` : ''}${brief.items.length} fact${brief.items.length === 1 ? '' : 's'} taken from the description.`, 'decide');
    stop();

    // ── 2 · read ──
    set({ stage: 'read' });
    for (const d of S.docs) {
      stop();
      // tables, long sections in drawings and stated values are read by rule; AI reads what is left
      const rule = ruleEvidence(d), rules = rule.items.map((e) => ({ ...e, status: 'accepted' as const })), whole = d.kind === 'sheet' || d.kind === 'dxf';
      if (rules.length && (whole || !deps.ai)) { set({ evidence: [...S.evidence, ...rules], summaries: { ...S.summaries, [d.id]: rule.summary } }); log(`${d.name}: ${rule.summary}, no AI needed.`, 'ok'); continue; }
      if (!deps.ai) { if (d.kind !== 'dxf') log(`${d.name}: no values could be read by rule; with an AI account it can be read too. Skipped.`, 'warn'); continue; }
      log(`Reading ${d.name}…`);
      const r = await deps.ai.extract(d, input.narrative, (m) => log(m));
      // full auto: what the AI read is accepted; low confidence is kept but listed as an assumption to check
      const ai = r.items.map((e) => ({ ...e, status: 'accepted' as const })), items = [...ai, ...notSaid(rules, ai)];
      set({ evidence: [...S.evidence, ...items], summaries: { ...S.summaries, [d.id]: r.summary } });
      log(`${d.name}: ${items.length} item${items.length === 1 ? '' : 's'}. ${r.summary}`, 'ok');
    }

    // ── 3 · ask ──
    set({ stage: 'ask' });
    const fewProfile0 = S.evidence.filter((e) => e.type === 'profilePoint' && e.status !== 'rejected').length < 2;
    const hasPlan = fewProfile0 && planDocs(S.docs, S.evidence).length > 0;
    const hasItems = fewProfile0 && S.evidence.some((e) => e.type === 'pipe' && e.values.from !== undefined && e.values.to !== undefined);
    let gaps = findGaps(S.evidence, [], hasPlan || hasItems);
    const tri = triageGaps(gaps);
    const all = [...conflicts(S.evidence, docName), ...tri.questions], qs = all.filter((q) => !q.settled);
    for (const q of all.filter((x) => x.settled)) {
      set({ evidence: settle(S.evidence, q, q.suggested!) });
      log(`${q.text.replace('The documents disagree on: ', '')}: ${q.suggested}, as nearly every source says. Elsewhere: ${q.options.slice(1).map((o) => o.label).join('; ')}.`, 'decide');
      S.assumptions.push({ what: q.text.replace('The documents disagree on: ', ''), value: String(q.suggested), why: `Nearly every source gives it. Elsewhere: ${q.options.slice(1).map((o) => o.label).join('; ')}.`, confidence: 'high' });
    }
    if (qs.length) {
      log(`${qs.length} question${qs.length > 1 ? 's' : ''} only you can answer; the rest is assumed and listed.`, 'decide');
      set({ questions: qs });
      const ans = await deps.ask(qs);
      stop();
      set({ answers: { ...S.answers, ...ans } });
      // answers: a conflict keeps the chosen value (others rejected); a gap is answered
      let ev = S.evidence;
      for (const q of qs) {
        const a = ans[q.id] ?? q.suggested;
        if (a === undefined || a === '') continue;
        if (q.ref.pump) {
          if (ev.some((e) => wholePump(e) && pumpName(e) === a)) ev = ev.map((e) => (wholePump(e) && pumpName(e) !== a ? { ...e, status: 'rejected' as const } : e));
          log(`Pump of this line: ${a}.`, 'decide');
        }
        if (q.ref.conflict) {
          ev = settle(ev, q, a);
          log(`${q.text.replace('The documents disagree on: ', '')}: ${a}.`, 'decide');
        }
        if (q.ref.gap === 'profile' && typeof a === 'string') {
          // a long section typed as lines "chainage, level"
          a.split(/\n+/).map((l) => l.trim().split(/[,;\t ]+/).map(Number)).filter((p) => p.length >= 2 && p.every(Number.isFinite)).forEach((p, i) => ev.push({ id: `ans-p${i}`, type: 'profilePoint', values: { chainage_m: p[0], level_m: p[1] }, source: { doc: 'description', how: 'user' }, confidence: 1, status: 'accepted' }));
        }
      }
      gaps = findGaps(ev, gaps.map((g) => { const a = ans[`gap:${g.id}`]; return a !== undefined && a !== '' && g.id !== 'profile' ? { ...g, status: 'answered' as const, answer: a } : g; }), hasPlan || hasItems);
      set({ evidence: ev });
    } else log('Nothing blocks the model: no questions needed.', 'ok');
    // what was read with little certainty and is used: listed to be checked (levels were asked; notes and unused graphs are not in the model)
    const doubt = S.evidence.filter((e) => e.status === 'accepted' && e.source.how === 'ai' && e.confidence < 0.6 && !['note', 'tank', 'reservoir'].includes(e.type));
    const firm = S.evidence.some((e) => e.type === 'profilePoint' && e.source.how !== 'ai'), pts = firm ? [] : doubt.filter((e) => e.type === 'profilePoint');
    if (pts.length) S.assumptions.push({ what: 'Long section', value: `${pts.length} points`, why: 'Read from a graph with low confidence; check them on the page.', confidence: 'low' });
    for (const e of doubt.filter((x) => x.type !== 'profilePoint')) S.assumptions.push({ what: `${e.label ?? e.type} (${docName(e.source.doc)}${e.source.page ? ` p${e.source.page}` : ''})`, value: Object.entries(e.values).map(([k, v]) => `${k} ${v}`).join(', '), why: 'Read with low confidence; check it on the page.', confidence: 'low' });
    // everything still open with a typical value is assumed
    gaps = gaps.map((g) => (g.status === 'open' && g.typical !== undefined ? { ...g, status: 'assumed' as const } : g));
    for (const g of gaps.filter((x) => x.status === 'assumed')) S.assumptions.push({ what: g.question, value: `${g.typical}${g.unit && typeof g.typical === 'number' ? ` ${g.unit}` : ''}`, why: `Not in the documents: a typical value. ${g.why}`, confidence: 'medium' });
    set({ gaps, assumptions: [...S.assumptions] });
    const still = gaps.filter((g) => g.critical && g.status === 'open');
    if (still.length) throw new Error(`The model cannot be built yet: ${still.map((g) => g.question.toLowerCase()).join('; ')}. Add the document that shows it, or answer the question.`);

    // ── 4 · build and verify ──
    set({ stage: 'build' });
    const basis = buildBasis(S.evidence, gaps, S.docs);
    const fewProfile = S.evidence.filter((e) => e.type === 'profilePoint' && e.status !== 'rejected').length < 2;
    const mode: 'line' | 'network' | 'items' = hasPlan && fewProfile ? 'network' : hasItems && fewProfile ? 'items' : 'line';
    for (const c of basis.checks ?? []) log(c, /differ|cannot be right/.test(c) ? 'warn' : 'ok');
    log(mode === 'line' ? ((basis.lines?.length ?? 0) > 1 ? `Building ${basis.lines!.length} lines: ${basis.lines!.map((l) => `${l.from} to ${l.to}`).join(', ')}…` : 'Building a single main from the long section…') : mode === 'network' ? 'Building the network from the plan drawing…' : 'Building the network from the schedules…');
    let net: Network, notes: string[], verify: { what: string; ok: boolean; detail: string }[];
    if (mode === 'line') {
      const b = await buildFromBasis(basis, S.name);
      net = { ...b.net, sources: basis.trace };
      notes = b.notes;
      verify = await verifyModel(net, basis);
    } else {
      const opts = { diameterMm: basis.diameterMm, material: materialId(basis.material), classM: basis.classM };
      let r;
      if (mode === 'items') r = networkFromItems(S.evidence, opts, S.name);
      else {
        const d = planDocs(S.docs, S.evidence)[0];
        const aiSym: Record<string, SymbolKind> = {}, aiLayers: string[] = [];
        for (const e of S.evidence) if (e.status !== 'rejected' && e.type === 'note' && e.source.doc === d.id) {
          if (e.values.block && SYMBOL_KINDS.includes(String(e.values.kind) as SymbolKind)) aiSym[String(e.values.block)] = String(e.values.kind) as SymbolKind;
          if (e.values.layer && String(e.values.kind) === 'pipe') aiLayers.push(String(e.values.layer));
        }
        const layers = aiLayers.filter((l) => d.dxf!.layers.some((x) => x.name === l));
        r = planToNetwork(d.dxf!, { layers: layers.length ? layers : guessPipeLayers(d.dxf!), units: guessUnits(d.dxf!), symbols: Object.fromEntries(d.dxf!.blocks.map((b) => [b.name, aiSym[b.name] ?? guessSymbol(b.name)])), ...opts }, S.name);
      }
      const roles: Record<string, EndRole> = {};
      for (const id of r.ends) { const n = r.net.nodes.find((x) => x.id === id)!; roles[id] = n.kind === 'reservoir' ? { role: 'source', level: n.head ?? n.elev } : { role: 'closed' }; }
      for (const n of r.net.nodes) if (n.kind === 'reservoir' && !roles[n.id]) roles[n.id] = { role: 'source', level: n.head ?? n.elev };
      const f = finishPlanNetwork(r.net, roles, { totalDemandLps: basis.flowLps || undefined });
      net = f.net;
      if (basis.curve && net.pumps.length) net = { ...net, pumps: net.pumps.map((p) => ({ ...p, curve: basis.curve!.map(([q, h]) => [q / 1000, h] as [number, number]), ...(basis.inertia ? { inertia: basis.inertia } : {}) })) };
      net = { ...net, sources: [{ what: 'Network', value: `${net.nodes.length} nodes, ${net.pipes.length} pipes`, from: mode === 'items' ? 'schedules and plans read' : 'plan drawing' }, ...basis.trace] };
      notes = [...r.notes, ...f.notes];
      verify = await verifyNetwork(net);
    }
    // the lowest pressure allowed belongs to the project: set by the engineer, else written in the description, else recommended
    const limit = input.minPressure ?? brief.minPressure ?? RECOMMENDED_MIN_PRESSURE; net = { ...net, settings: { ...net.settings, minPressure: limit, ...(input.pressureMargin ? { pressureMargin: input.pressureMargin } : {}) } };
    if (input.minPressure === undefined && brief.minPressure === undefined) S.assumptions.push({ what: 'Lowest pressure allowed', value: `${limit} m`, why: 'The recommended value; it decides the size of the protection. Change it before starting, or in Run Setup.', confidence: 'medium' });
    else log(`Lowest pressure allowed: ${limit} m (${input.minPressure !== undefined ? 'set by you' : 'from the description'}).`, 'decide');
    if (input.pressureMargin) log(`Margin above it: ${input.pressureMargin} m (set by you).`, 'decide');
    // surveyed levels are heights above the sea: the air is thinner up there, and the water boils sooner
    const site = siteLevel(net); if (net.settings.siteElevation === undefined && site) { net = { ...net, settings: { ...net.settings, siteElevation: site } }; S.assumptions.push({ what: 'Site level', value: `${site} m above sea level`, why: `Taken from the pipe levels; it sets the atmospheric pressure (${barometricHead(site).toFixed(2)} m instead of 10.33 m).`, confidence: 'high' }); }
    set({ assumptions: [...S.assumptions] });
    // the health check fixes what it can by itself
    for (let k = 0; k < 3; k++) {
      const errs = healthCheck(net).filter((i) => i.level === 'error');
      if (!errs.length) break;
      const fixable = errs.filter((i) => i.fix);
      if (!fixable.length) throw new Error(`The model has errors that need you: ${errs.map((i) => i.title).join('; ')}.`);
      for (const i of fixable) { net = i.fix!.apply(net); log(`Fixed: ${i.title} (${i.fix!.label.toLowerCase()}).`, 'decide'); }
    }
    if (net.proposal?.vessel.dipTube && net.pumps[0]) { // the calculation sheet of the proposed tank, against this model
      const at = net.nodes.find((x) => x.id === net.pumps[0].to), given = Number(basis.proposed?.hgl_m), head = at ? solveSteady(net).heads.get(at.id) : undefined;
      if (at && head !== undefined) { const s = dipSheet(net.proposal.vessel, at.elev, net.settings, head); log(`Proposed dipping-tube tank: ${s.chamber.toFixed(2)} m³ around the tube, ${s.gas0!.toFixed(3)} m³ of air at the start; that air falls to ${s.sag?.toFixed(1) ?? '—'} m just before the tube is uncovered.`, 'ok'); if (Number.isFinite(given) && Math.abs(given - head) > 3) log(`Its calculation sheet uses a hydraulic grade line of ${given} m; this model gives ${head.toFixed(1)} m, so the air volume differs from the sheet.`, 'warn'); }
    }
    set({ built: { net, notes, verify, mode, basis } });
    const bad = verify.filter((v) => !v.ok);
    log(`Model: ${net.nodes.length} nodes, ${net.pipes.length} pipes, ${net.pumps.length} pumps. Checks against the documents: ${verify.length - bad.length} of ${verify.length} agree.`, bad.length ? 'warn' : 'ok');
    for (const v of bad) log(`${v.what}: ${v.detail}`, 'warn');
    stop();

    // ── 5 · cases and 6 · protection (the engine worker) ──
    set({ stage: 'cases' });
    log('Listing the credible surge events and running each one…');
    const st = await deps.study(net, input.rates, (m) => { if (/^Testing|^Sizing|^Air valve plan|^Recommended|holds|No single/.test(m) && S.stage !== 'protect') set({ stage: 'protect' }); log(m); });
    set({ scenarios: st.scenarios, study: st.study, stage: 'protect' });
    const fails = st.study.base.filter((r) => !r.pass).length;
    log(`${st.scenarios.length} cases; ${fails ? `${fails} fail without protection` : 'all pass as built'}.`, fails ? 'warn' : 'ok');
    log(st.study.best ? `Recommended: ${st.study.best.name}${st.study.best.cost ? `, about ${Math.round(st.study.best.cost).toLocaleString()} ${input.rates?.currency ?? 'USD'}` : ''}.` : 'No option passes every case on its own: the engineer must decide (see the comparison).', st.study.best ? 'decide' : 'warn');
    stop();

    // ── 7 · report ──
    set({ stage: 'report' });
    log(`Writing the report (${brief.language === 'ar' ? 'Arabic' : brief.language === 'en' ? 'English' : brief.language})…`);
    const html = await deps.report(S);
    set({ report: { html, language: brief.language }, stage: 'done' });
    log('Done. Review the results and judge the recommendation.', 'ok');
  } catch (e) {
    set({ error: (e as Error).message });
    log((e as Error).message, 'warn');
  }
  return S;
}

export { EV_TYPES };
