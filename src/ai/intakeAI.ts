// The AI side of "model from documents": each page (as images plus the PDF's exact text), each spreadsheet the
// header rules could not read, and each DXF summary is sent to the engineer's own AI provider with one tool,
// record_evidence, whose items become the evidence register for review.
import { chat, type AIConfig, type Part } from './providers';
import { EXTRACT_SYSTEM, RECORD_TOOL, pageTextForAI, pageTiles, parseRecorded, type Evidence, type IntakeDoc, type IntakePage } from '../app/intake';

export interface ExtractResult { summary: string; items: Evidence[]; usage?: { input: number; output: number } }

/** The engineer's own description of the system (any language), given with every page so the AI interprets the
 *  drawing in context — while recording only what the document itself shows. */
const withContext = (parts: Part[], context?: string): Part[] => (context?.trim()
  ? [{ type: 'text', text: `The engineer describes the system as follows (it may be in any language). Use it to understand what this document shows (which line, which station, what an abbreviation means), but record only what the document itself states:\n<<<\n${context.trim().slice(0, 6000)}\n>>>` }, ...parts]
  : parts);

async function ask(cfg: AIConfig, parts: Part[], src: { doc: string; page?: number }, signal?: AbortSignal): Promise<ExtractResult> {
  const r = await chat(cfg, { system: EXTRACT_SYSTEM, messages: [{ role: 'user', parts }], tools: [RECORD_TOOL], maxTokens: 8000, signal });
  const call = r.parts.find((p) => p.type === 'tool_call' && p.name === RECORD_TOOL.name) as Extract<Part, { type: 'tool_call' }> | undefined;
  const text = r.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n').trim();
  if (!call) return { summary: text || 'The AI did not record anything for this page.', items: [], usage: r.usage };
  const out = parseRecorded(call.args, src);
  return { summary: out.summary || text, items: out.items, usage: r.usage };
}

export async function extractPage(cfg: AIConfig, doc: IntakeDoc, page: IntakePage, signal?: AbortSignal, context?: string): Promise<ExtractResult> {
  const tiles = await pageTiles(page);
  const parts: Part[] = [{ type: 'text', text: `Document "${doc.name}", page ${page.n} of ${doc.pages.length}. The first image is the whole page; the next ones (if any) are its four quadrants at full resolution (top-left, top-right, bottom-left, bottom-right, each 55 % of the page and overlapping), for reading small print. Boxes are always in fractions of the whole page.` }];
  for (const t of tiles) parts.push({ type: 'image', mime: t.mime, data: t.data });
  const txt = pageTextForAI(page);
  if (txt) parts.push({ type: 'text', text: txt });
  parts.push({ type: 'text', text: 'Record everything relevant for the surge model with record_evidence.' });
  return ask(cfg, withContext(parts, context), { doc: doc.id, page: page.n }, signal);
}

export async function extractSheet(cfg: AIConfig, doc: IntakeDoc, signal?: AbortSignal, context?: string): Promise<ExtractResult> {
  const txt = (doc.sheets ?? []).map((sh) => `Sheet "${sh.name}" (row number first, then the cells, tab-separated):\n${sh.rows.slice(0, 250).map((r, i) => `${i + 1}\t${r.map((c) => (c === null ? '' : String(c))).join('\t')}`).join('\n')}`).join('\n\n');
  return ask(cfg, withContext([{ type: 'text', text: `Spreadsheet "${doc.name}". Read it as an engineer: long sections (chainage and level), pipe schedules, valve and air valve schedules, pump data. Give the cell reference (e.g. "Sheet1!B12") in the label of each item.\n\n${txt.slice(0, 60000)}` }], context), { doc: doc.id }, signal);
}

export async function extractDxf(cfg: AIConfig, doc: IntakeDoc, signal?: AbortSignal, context?: string): Promise<ExtractResult> {
  const d = doc.dxf!;
  const txt = [
    `CAD drawing "${doc.name}" (DXF). Layers with line counts: ${d.layers.map((l) => `${l.name} (${l.lines})`).join(', ')}.`,
    `Symbol blocks (name, count, first positions): ${d.blocks.map((b) => `${b.name} ×${b.count} at ${b.at.slice(0, 6).map(([x, y]) => `(${x.toFixed(1)}, ${y.toFixed(1)})`).join(' ')}`).join('; ') || 'none'}.`,
    `Texts (layer: text @ position${d.texts.length > 500 ? `; the first 500 of ${d.texts.length}` : ''}):\n${d.texts.slice(0, 500).map((t) => `${t.layer}: ${t.s} @ (${t.x.toFixed(1)}, ${t.y.toFixed(1)})`).join('\n') || 'none'}`,
    'Work out which symbol blocks are air valves, washouts, line valves, check valves, pumps; and read chainages, levels, diameters and material from the texts (a label such as "ARV DN100 CH 0+950" is an air valve at chainage 950 m). Record each item; put the block or layer name in the label. Also, for EVERY symbol block, record one note item with the fields block (the block name exactly) and kind (one of airValve, washout, valve, checkValve, pump, reservoir, tank, hydrant, ignore), and one note item with fields layer (the layer name) and kind = pipe for each layer that holds pipelines (not roads, kerbs, buildings, contours or text).',
  ].join('\n\n');
  return ask(cfg, withContext([{ type: 'text', text: txt.slice(0, 60000) }], context), { doc: doc.id }, signal);
}

export async function extractText(cfg: AIConfig, doc: IntakeDoc, signal?: AbortSignal, context?: string): Promise<ExtractResult> {
  return ask(cfg, withContext([{ type: 'text', text: `Document "${doc.name}":\n\n${(doc.text ?? '').slice(0, 60000)}` }], context), { doc: doc.id }, signal);
}

// ── Autopilot ───────────────────────────────────────────────────────────────
const BRIEF_SYSTEM = `You read an engineer's description of a water pipeline system (it may be in any language) for a surge (water hammer) study, and record what it states with the tool record_brief.

Give the language of the description (ISO 639-1 code), the kind of system (pumped, gravity, network, hydro or mixed), a one-paragraph summary IN ENGLISH, the operations the engineer expects (pump trips, valve closures, start-ups, load rejection; in English), the minimum allowed pressure (m) and the pipe pressure class (bar) when stated.

Record as items only the facts the description itself states; never invent values. Use the same item types and SI field names as for drawings: pipe (diameter_mm, length_m, material, class_bar, wave_speed_mps), pump (count = pumps that run, without the standby; duty_flow_lps of ONE pump, duty_head_m, speed_rpm, power_kw, inertia_kgm2), junction (where one line leaves another: chainage_m on the main, branch = name of the line that leaves), reservoir and tank (level_m, min_level_m, max_level_m, name), valve (diameter_mm, closure_s, name), airValve and washout (chainage_m), profilePoint (chainage_m, level_m), design (design_flow_lps, min_pressure_m) and note (text). Convert units (m³/h ÷ 3.6 = L/s; 1 bar = 10.2 m) and Arabic-Indic digits.`;

const BRIEF_TOOL = {
  name: 'record_brief',
  description: 'Record what the description states (all at once).',
  params: {
    type: 'object',
    properties: {
      language: { type: 'string', description: 'ISO 639-1 code of the description, e.g. "ar", "en", "fr"' },
      system_kind: { type: 'string', enum: ['pumped', 'gravity', 'network', 'hydro', 'mixed'] },
      summary: { type: 'string', description: 'One paragraph, in English' },
      operations: { type: 'array', items: { type: 'string' } },
      min_pressure_m: { type: 'number' },
      class_bar: { type: 'number' },
      items: RECORD_TOOL.params.properties.items,
    },
    required: ['language', 'summary', 'items'],
  },
};

export interface BriefResult { language: string; systemKind?: 'pumped' | 'gravity' | 'network' | 'hydro' | 'mixed'; summary: string; operations: string[]; minPressure?: number; classBar?: number; items: Evidence[] }

/** The engineer's description, read by the AI into the brief: language, kind of system, operations, limits and the
 *  facts it states (as evidence from the description). */
export async function briefAI(cfg: AIConfig, narrative: string, signal?: AbortSignal): Promise<BriefResult> {
  const r = await chat(cfg, { system: BRIEF_SYSTEM, messages: [{ role: 'user', parts: [{ type: 'text', text: `Description:\n<<<\n${narrative.trim().slice(0, 12000)}\n>>>` }] }], tools: [BRIEF_TOOL], maxTokens: 4000, signal });
  const call = r.parts.find((p) => p.type === 'tool_call' && p.name === BRIEF_TOOL.name) as Extract<Part, { type: 'tool_call' }> | undefined;
  if (!call) throw new Error('the AI did not record a brief');
  return parseBrief(call.args);
}

/** Exported for tests: the tool arguments as a brief. */
export function parseBrief(args: unknown): BriefResult {
  const a = (args ?? {}) as { language?: string; system_kind?: string; summary?: string; operations?: unknown[]; min_pressure_m?: number; class_bar?: number };
  const items = parseRecorded(args, { doc: 'description' }).items.map((e) => ({ ...e, status: 'accepted' as const }));
  const kinds = ['pumped', 'gravity', 'network', 'hydro', 'mixed'] as const;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const classBar = num(a.class_bar);
  if (classBar && !items.some((e) => e.type === 'pipe' && e.values.class_bar !== undefined)) items.push({ id: `brief-pn`, type: 'pipe', label: `PN${classBar} (description)`, values: { class_bar: classBar }, source: { doc: 'description', how: 'ai' }, confidence: 0.8, status: 'accepted' });
  return {
    language: (a.language ?? 'en').toLowerCase().slice(0, 2) || 'en',
    systemKind: kinds.includes(a.system_kind as never) ? (a.system_kind as BriefResult['systemKind']) : undefined,
    summary: String(a.summary ?? ''),
    operations: (a.operations ?? []).map(String).filter(Boolean),
    minPressure: typeof a.min_pressure_m === 'number' && Number.isFinite(a.min_pressure_m) ? a.min_pressure_m : undefined,
    classBar, items,
  };
}

/** One document read in full by the AI (each page, or the sheet, DXF or text), with the description as context. */
export async function extractDoc(cfg: AIConfig, doc: IntakeDoc, context: string, onPage: (msg: string) => void, signal?: AbortSignal): Promise<{ summary: string; items: Evidence[] }> {
  const out: ExtractResult[] = [];
  if (doc.kind === 'pdf' || doc.kind === 'image') {
    for (const p of doc.pages) { if (signal?.aborted) throw new Error('Stopped'); onPage(`page ${p.n} of ${doc.pages.length}`); out.push(await extractPage(cfg, doc, p, signal, context)); }
  } else { onPage(doc.name); out.push(doc.kind === 'sheet' ? await extractSheet(cfg, doc, signal, context) : doc.kind === 'dxf' ? await extractDxf(cfg, doc, signal, context) : await extractText(cfg, doc, signal, context)); }
  return { summary: out.map((r) => r.summary).filter(Boolean).join(' · '), items: out.flatMap((r) => r.items) };
}
