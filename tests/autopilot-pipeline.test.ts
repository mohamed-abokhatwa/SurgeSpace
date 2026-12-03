// The Autopilot conductor from start to end, without the interface: a long section spreadsheet, a pump data page
// read by a stand-in AI, and a description in Arabic. It must ask only what blocks it, build the model, run the
// cases, recommend protection that passes every case and write the report in Arabic (Word too).
import { runAutopilot, briefByRules, detectLanguage, conflicts, type AutopilotState, type Question } from '../src/app/autopilot/pipeline';
import { standardScenarios } from '../src/app/autopilot/scenarios';
import { designProtection } from '../src/app/autopilot/protect';
import { autopilotReport, toWordDoc } from '../src/report/autopilotReport';
import type { Evidence, IntakeDoc } from '../src/app/intake';
import { parseBrief } from '../src/ai/intakeAI';
import { autopilotProject } from '../src/app/autopilot/project';
import { governingRun } from '../src/app/autopilot/protect';
import { resolveCases } from '../src/app/cases';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };

// the language and the facts the rules can read from a description
t('Arabic description recognised', detectLanguage('خط ضخ بقطر ٦٠٠ مم من البئر إلى الخزان') === 'ar');
t('English description recognised', detectLanguage('A 5 km rising main from the sump to the tank') === 'en');
const nb = briefByRules('خط ضخ DN600 حديد مرن، مضختان عاملتان، التصرف 500 لتر/ث');
t('rules read DN, material and flow from an Arabic description', nb.items.some((e) => e.values.diameter_mm === 600) && nb.items.some((e) => e.values.material === 'Ductile iron') && nb.items.some((e) => e.values.design_flow_lps === 500), nb.items.map((e) => JSON.stringify(e.values)).join(' '));

// conflicting values become one question with the best-supported value suggested
{
  const ev = (doc: string, v: number, c: number): Evidence => ({ id: `${doc}${v}`, type: 'pipe', values: { diameter_mm: v }, source: { doc, how: 'ai' }, confidence: c, status: 'accepted' });
  const q = conflicts([ev('a', 600, 0.9), ev('b', 500, 0.6), ev('c', 602, 0.8)], (id) => id);
  t('conflict between documents: one question, the best-supported value suggested', q.length === 1 && q[0].suggested === 600 && q[0].options.length === 2);
}

// a full run
const longSection: IntakeDoc = { id: 'ls', name: 'Long section.xlsx', kind: 'sheet', pages: [], sheets: [{ name: 'LS', rows: [['Chainage (m)', 'Invert level (m)'], [0, 96], [500, 104], [900, 116], [1200, 121], [1900, 136], [2600, 146], [3200, 140], [3800, 138], [4400, 143], [5000, 147]] }] };
const pumpSheet: IntakeDoc = { id: 'ds', name: 'Pump data sheet.pdf', kind: 'pdf', pages: [{ n: 1, w: 800, h: 1100, image: '' }] };
const narrative = 'خط ضخ DN600 من حديد الدكتايل بطول 5 كم من البئر (منسوب الماء 100 م) إلى الخزان (منسوب الماء 150 م)، مضختان عاملتان، والتصرف التصميمي 500 لتر/ث. فئة الأنابيب PN16.';
const stand = (doc: IntakeDoc): Evidence[] => doc.id !== 'ds' ? [] : [
  { id: 'p1', type: 'pump', values: { count: 2, duty_flow_lps: 250, duty_head_m: 74, speed_rpm: 1480 }, source: { doc: 'ds', page: 1, how: 'ai' }, confidence: 0.9, status: 'proposed' },
  ...[[0, 98], [250, 74], [375, 52]].map(([q, h], i): Evidence => ({ id: `c${i}`, type: 'pumpCurvePoint', values: { flow_lps: q, head_m: h }, source: { doc: 'ds', page: 1, how: 'ai' }, confidence: 0.85, status: 'proposed' })),
];
const asked: Question[][] = [];
const seen: string[] = [];
const final: AutopilotState = await runAutopilot({ name: 'Rising main', narrative, docs: [longSection, pumpSheet] }, {
  ai: {
    brief: async (n) => ({ ...briefByRules(n), summary: 'A 5 km DN600 ductile iron rising main lifting 500 L/s with two duty pumps.', operations: ['Two duty pumps, power failure possible'] }),
    extract: async (doc, context, onPage) => { onPage(`page 1 of ${doc.name}`); if (!context.includes('DN600')) throw new Error('no context'); return { summary: 'Pump data sheet: duty 250 L/s at 74 m', items: stand(doc) }; },
  },
  ask: async (qs) => {
    asked.push(qs);
    const a: Record<string, string | number> = {};
    for (const q of qs) a[q.id] = q.ref.gap === 'startLevel' ? 100 : q.ref.gap === 'endLevel' ? 150 : q.suggested ?? '';
    return a;
  },
  study: async (net, rates, onProgress) => { const scenarios = standardScenarios(net); return { scenarios, study: designProtection(net, scenarios, { rates, onProgress }) }; },
  report: async (s) => autopilotReport(s, { version: 'test' }),
}, (s) => { if (seen[seen.length - 1] !== s.stage) seen.push(s.stage); });

t('runs through every stage to the end', !final.error && seen.join('>') === 'brief>read>ask>build>cases>protect>report>done', `${seen.join('>')} ${final.error ?? ''}`);
t('the description is given as context to the AI reading', final.evidence.some((e) => e.source.doc === 'ds'));
t('only what blocks the model is asked (the two water levels)', asked.length === 1 && asked[0].map((q) => q.ref.gap).sort().join(',') === 'endLevel,startLevel', asked.flat().map((q) => q.id).join(', '));
t('everything else assumed and listed (e.g. pump inertia); the class stated in the description is used', final.assumptions.some((a) => /inertia/i.test(a.what)) && !final.assumptions.some((a) => /class/i.test(a.what)), final.assumptions.map((a) => a.what).join('; '));
const b = final.built!;
t('model built from the long section, the data sheet and the answers', !!b && b.net.pumps.length === 2 && b.net.nodes.some((n) => n.kind === 'reservoir' && n.head === 150) && b.net.pipes.some((p) => Math.abs(p.diameter - 0.6) < 0.01));
t('checked against the documents', b.verify.length > 0 && b.verify.filter((v) => v.ok).length >= b.verify.length - 1, b.verify.map((v) => `${v.what}:${v.ok}`).join(' '));
t('every credible case run', (final.scenarios?.length ?? 0) >= 4 && final.study!.base.some((r) => !r.pass));
t('protection recommended that passes every case', !!final.study?.best && final.study.best.results.every((r) => r.pass), final.study?.best?.name);
t('a plain-language log of what was done and decided', final.log.length > 10 && final.log.some((l) => l.kind === 'decide'));
const html = final.report?.html ?? '';
t('report in Arabic (the language of the description), right to left', final.report?.language === 'ar' && html.includes('dir="rtl"') && html.includes('الحماية الموصى بها') && html.includes('انقطاع الكهرباء'));
t('report states it is for the engineer\'s review, not approved', html.includes('غير معتمدة'));
t('report lists the questions, assumptions, cases, options and costs', html.includes('الأسئلة والافتراضات') && html.includes('مقارنة بدائل الحماية') && /USD/.test(html));
const doc = toWordDoc(html);
t('Word edition opens in print layout', doc.includes('urn:schemas-microsoft-com:office:word') && doc.includes('<w:View>Print</w:View>'));

// stopping
{
  const ac = new AbortController(); ac.abort();
  const s = await runAutopilot({ name: 'x', narrative: 'pump', docs: [] }, { ask: async () => ({}), study: async () => { throw new Error('should not run'); }, report: async () => '', signal: ac.signal }, () => {});
  t('stop works', /Stopped/.test(s.error ?? ''), s.error);
}
// missing data with no answer: a clear message, no model
{
  const s = await runAutopilot({ name: 'x', narrative: '', docs: [] }, { ask: async () => ({}), study: async () => { throw new Error('no'); }, report: async () => '' }, () => {});
  t('without the essential data it stops and says what is missing', !!s.error && /long section|diameter/i.test(s.error) && !s.built, s.error?.slice(0, 120));
}

// the AI brief tool's arguments
{
  const b = parseBrief({ language: 'AR', system_kind: 'pumped', summary: 'A rising main.', operations: ['Power failure'], min_pressure_m: -5, class_bar: 16, items: [{ type: 'pipe', fields: [{ name: 'diameter_mm', value: '600' }, { name: 'material', value: 'Ductile iron' }], confidence: 0.9 }, { type: 'nonsense', fields: [] }] });
  t('AI brief parsed: language, kind, limits; facts from the description accepted; the class kept as a fact', b.language === 'ar' && b.systemKind === 'pumped' && b.minPressure === -5 && b.items.length === 2 && b.items.every((e) => e.status === 'accepted' && e.source.doc === 'description') && b.items.some((e) => e.values.class_bar === 16) && b.items.some((e) => e.values.diameter_mm === 600));
}

// the result opened as a project: the recommended design with every case
{
  const p = autopilotProject(final.built!.net, final.scenarios!, final.study!, 'Rising main');
  const cs = resolveCases(p.cases!);
  t('project opens on the recommended design and its governing case, with a case for every other case and one without protection', p.activeCase === 'ap-root' && cs.length === final.scenarios!.length + 1 && p.nodes.some((n) => n.vessel) && cs.some((c) => /^Without new protection/.test(c.name) && !c.model.nodes.some((n) => n.vessel)), cs.map((c) => c.name).join(' | '));
  t('child cases differ only in the operation', cs.filter((c) => c.parent).every((c) => c.model.nodes.some((n) => n.vessel) && !c.diff?.nodes && !c.diff?.pipes));
  const g = governingRun(final.study!, final.scenarios!);
  t('the governing case of the recommended design is ready for the detailed run', !!g && g.nodes.some((n) => n.vessel) && g.event.kind !== 'none');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
