// The Autopilot study report: what was given, what was assumed, every case, every protection option compared, the
// recommendation and its robustness — then the detailed engineering report of the recommended design as an appendix.
// English or Arabic (the language of the user's description; other languages get the English edition).
import type { Network } from '../engine/types';
import { dipRows } from '../engine/dipping';
import { solveSteady } from '../engine/steady';
import { closingRows } from '../app/closing';
import { studyQuality } from '../app/autopilot/quality';
import type { AutopilotState } from '../app/autopilot/pipeline';
import type { ProtectionOption } from '../app/autopilot/protect';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const f = (x: number | undefined, d = 1) => (x === undefined || !Number.isFinite(x) ? '–' : x.toFixed(d));
const money = (x: number) => Math.round(x).toLocaleString('en-US');

// ── Arabic edition: fixed phrases, and the names the engine gives to cases, options and items ──
const AR: Record<string, string> = {
  'Dipping-tube tank: calculation': 'خزان الأنبوب الغاطس: الحسابات', 'Quantity': 'الكمية', 'How': 'طريقة الحساب', 'given': 'معطى', 'from the model': 'من النموذج', 'Tank diameter D': 'قطر الخزان D', 'Tank height H': 'ارتفاع الخزان H', 'Bottom level': 'منسوب القاع', 'Top level': 'منسوب القمة', 'Tube length L': 'طول الأنبوب L', 'Tube diameter d': 'قطر الأنبوب d', 'Tank volume': 'حجم الخزان', 'Compression chamber': 'غرفة الانضغاط', 'Tube end level': 'منسوب نهاية الأنبوب', 'Hydraulic grade line before the surge': 'خط الميل الهيدروليكي قبل المطرقة', 'Atmospheric pressure': 'الضغط الجوي', 'Air at the start': 'الهواء عند البداية', 'Water level at the start': 'منسوب الماء عند البداية', 'Water out before outside air enters': 'الماء الخارج قبل دخول الهواء الخارجي', 'Water below the tube, left to feed the line': 'الماء أسفل الأنبوب لتغذية الخط', 'Lowest pressure of the trapped air': 'أدنى ضغط للهواء المحبوس',
  'Automated surge study': 'دراسة الطرق المائي الآلية', 'Prepared by SurgeSpace Autopilot for the engineer\'s review. Not approved until checked and signed by the responsible engineer.': 'أعدّها الطيّار الآلي في SurgeSpace لمراجعة المهندس. غير معتمدة حتى يدققها ويوقعها المهندس المسؤول.',
  'Date': 'التاريخ', 'System': 'المنظومة', 'Recommendation': 'التوصية', 'Indicative cost': 'التكلفة التقديرية',
  '1. Summary': '١. الملخص', '2. The system as described': '٢. المنظومة كما وصفها المهندس', '3. Sources and basis of the model': '٣. المصادر وأساس النموذج',
  '4. Questions asked and assumptions made': '٤. الأسئلة والافتراضات', '5. The model and its checks against the documents': '٥. النموذج ومطابقته للمستندات',
  '6. Surge cases (without new protection)': '٦. حالات الطرق المائي (بدون حماية إضافية)', '7. Protection options compared': '٧. مقارنة بدائل الحماية',
  '8. Recommended protection': '٨. الحماية الموصى بها', 'Appendix: detailed report of the recommended design (governing case)': 'ملحق: التقرير التفصيلي للتصميم الموصى به (الحالة الحاكمة)',
  'Item': 'البند', 'Value': 'القيمة', 'Source': 'المصدر', 'Document': 'المستند', 'What was read': 'ما تمت قراءته', 'Question': 'السؤال', 'Answer': 'الإجابة',
  'Assumption': 'الافتراض', 'Why': 'السبب', 'Confidence': 'الثقة', 'Check': 'الفحص', 'Result': 'النتيجة', 'Case': 'الحالة', 'Highest pressure (m)': 'أعلى ضغط (م)',
  'Lowest pressure (m)': 'أدنى ضغط (م)', 'Vapour cavity (L)': 'تجويف البخار (لتر)', 'Slams': 'الصدمات', 'Option': 'البديل', 'What it adds': 'ما يضيفه',
  'Cost': 'التكلفة', 'Passes every case': 'ينجح في كل الحالات', 'Margin': 'الهامش', 'Qty': 'الكمية', 'yes': 'نعم', 'no': 'لا', 'pass': 'ناجح', 'fail': 'راسب',
  'Margin above the limit': 'الهامش فوق الحد', 'Operations that need a rule': 'عمليات تحتاج قاعدة تشغيل', 'asked for': 'المطلوب', 'Cases run': 'عدد الحالات', 'Failing without new protection': 'الحالات الراسبة بدون حماية', 'Recommended option': 'البديل الموصى به', 'Worst lowest pressure with it': 'أدنى ضغط معه',
  'Highest pressure with it (% of class)': 'أعلى ضغط معه (٪ من الفئة)', 'Documents compared with each other': 'مقارنة الوثائق ببعضها', 'Checks of the calculation': 'فحوص الحساب', 'Water balance closes in every case': 'ميزان المياه متطابق في كل حالة', 'Half the time step gives the same answer': 'نصف الخطوة الزمنية يعطي النتيجة نفسها', 'The design holds with uncertain inputs': 'التصميم صامد مع عدم يقين المدخلات', 'Uncertainty check': 'فحص عدم اليقين', 'holds': 'صامد', 'allow a margin': 'يلزم هامش إضافي',
  'No option passes every case on its own; the engineer must decide. The best compromise is listed first.': 'لا يوجد بديل ينجح في كل الحالات وحده؛ القرار للمهندس. أفضل حل وسط مذكور أولاً.',
  'Every case passes with the model as it is.': 'كل الحالات ناجحة بالنموذج كما هو.', 'No questions were needed.': 'لم تكن هناك حاجة لأسئلة.', 'No assumptions.': 'لا افتراضات.',
  'Description': 'الوصف', 'Operations': 'التشغيل', 'Language': 'اللغة', 'Type of system': 'نوع المنظومة', 'Results with the recommended protection': 'النتائج مع الحماية الموصى بها',
  'Costs are indicative, from the unit rates of the study; replace them with quotations.': 'التكاليف تقديرية من أسعار الوحدات في الدراسة؛ استبدلها بعروض أسعار.',
  'The recommendation was checked against wave speed ±10 %, valve stroke ±20 %, pump inertia ±15 % and a half time step where vapour forms.': 'فُحصت التوصية مقابل سرعة موجة ±١٠٪ وزمن شوط ±٢٠٪ وعزم قصور ±١٥٪ ونصف خطوة زمنية عند تكون البخار.',
  'How fast the tank inlet valves may close': 'أسرع زمن آمن لإغلاق محابس مداخل الخزانات', 'With the pumps running and one tank served, on the recommended design. The slower of the two valve characteristics counts.': 'والمضخات تعمل وخزان واحد يستقبل الماء، على التصميم الموصى به. يُعتمد الزمن الأبطأ من خاصيتي المحبس.',
  'Tank': 'الخزان', 'Shortest safe time': 'أقصر زمن آمن', 'Twice as slow': 'بضعف الزمن', 'By valve type': 'حسب نوع المحبس', 'butterfly': 'فراشة', 'gate': 'سكينة', 'none': 'لا يوجد',
  'Model': 'النموذج', 'nodes': 'عقدة', 'pipes': 'أنبوب', 'pumps': 'مضخة', 'agree': 'مطابق', 'differ': 'مختلف', 'low': 'منخفضة', 'medium': 'متوسطة', 'high': 'عالية',
  pumped: 'خط ضخ', gravity: 'خط بالجاذبية', network: 'شبكة', hydro: 'محطة كهرومائية', mixed: 'منظومة مختلطة',
};
const AR_RE: [RegExp, string][] = [
  [/^Power failure, all running pumps/, 'انقطاع الكهرباء، جميع المضخات العاملة'], [/^Power failure, one pump running/, 'انقطاع الكهرباء، مضخة واحدة عاملة'],
  [/^Power failure, delivery to (.+) only/, 'انقطاع الكهرباء، الضخ إلى $1 فقط'],
  [/^Controlled stop in (\d+) s/, 'إيقاف متحكم به خلال $1 ث'], [/^Start of an additional pump/, 'تشغيل مضخة إضافية'], [/^Pump start/, 'تشغيل المضخة'],
  [/^Closure of (\S+) in (\d+) s/, 'إغلاق $1 خلال $2 ث'], [/^Opening of (\S+) in (\d+) s/, 'فتح $1 خلال $2 ث'], [/^Load rejection of (\S+)/, 'فصل الحمل عن $1'],
  [/ \(as modelled\)/, ' (كما في النموذج)'], [/^As modelled/, 'كما في النموذج'], [/ \(station (\S+)\)/, ' (محطة $1)'],
  [/^No further protection/, 'لا حاجة لحماية إضافية'], [/^Air vessel and air valves/, 'خزان هواء وصمامات هواء'], [/^Air vessel at the pumps/, 'خزان هواء عند المضخات'],
  [/^Air valve plan/, 'خطة صمامات الهواء'], [/^Flywheels \((\d+)× inertia\)/, 'حدافات ($1× عزم القصور)'], [/^Feed tank at (\S+)/, 'خزان تغذية عند $1'],
  [/^Slower valve closure/, 'إغلاق أبطأ للمحابس'], [/^Stronger pipe \(higher class\)/, 'أنابيب بفئة ضغط أعلى'], [/ and stronger pipe/, ' وأنابيب بفئة أعلى'],
  [/ and flywheels \((\d+)× inertia\)/, ' وحدافات ($1×)'],
  [/^Air valve \(anti-slam\) at /, 'صمام هواء مانع للصدم عند '], [/^Air valve at /, 'صمام هواء عند '], [/^Air vessel at /, 'خزان هواء عند '], [/^Flywheel on /, 'حدافة على '],
  [/^Stroke of (\S+) at least (\d+) s/, 'زمن شوط $1 لا يقل عن $2 ث'], [/^Pipe (\S+) to (\d+) m class/, 'رفع فئة الأنبوب $1 إلى $2 م'], [/^actuator \/ procedure$/, 'المشغل / الإجراء'],
];
const WHY_AR: Record<string, string> = {
  'All pumps stop at once and run down on their inertia: the largest flow change, usually the governing case for the protection.': 'تتوقف كل المضخات معاً وتتباطأ بعزم قصورها: أكبر تغير في التصرف، وغالباً الحالة الحاكمة لتصميم الحماية.',
  'With a single pump the flow is lower but the pump runs down faster on its own inertia; check valves close earlier.': 'مع مضخة واحدة يقل التصرف لكنها تتباطأ أسرع؛ تغلق محابس عدم الرجوع أبكر.',
  'A soft stop (variable-speed drive or soft starter) is the normal shutdown and should be surge-free.': 'الإيقاف المتدرج هو الإيقاف العادي ويجب أن يكون خالياً من الطرق.',
  'A pump started against a running system: the discharge check valve opens into a pressurised main.': 'تشغيل مضخة مع منظومة عاملة: يفتح محبس عدم الرجوع على خط مضغوط.',
  'Starting into an empty or still main: the column accelerates and air at high points is pushed out.': 'التشغيل على خط ساكن أو فارغ: يتسارع عمود الماء ويُطرد الهواء من النقاط العالية.',
  'A credible fastest closure for an actuated valve of this size; most of the flow is cut in the last part of the stroke.': 'أسرع إغلاق معقول لمحبس بمشغل بهذا القطر؛ ينقطع معظم التصرف في آخر الشوط.',
  'Opening accelerates the column; at a closed downstream end it can draw the pressure down.': 'الفتح يسرّع عمود الماء وقد يخفض الضغط عند نهاية مغلقة.',
  'The generator disconnects and the gates close: the penstock pressure rises and the runner speeds up.': 'ينفصل المولد وتغلق البوابات: يرتفع ضغط الأنبوب ويتسارع الدوار.',
  'The operation set in the model.': 'التشغيل المحدد في النموذج.',
};

export function autopilotReport(S: AutopilotState, o: { version: string; detailedHtml?: string; currency?: string }): string {
  const ar = S.brief?.language === 'ar';
  const T = (s: string) => (ar ? AR[s] ?? s : s);
  const N = (s: string) => { if (!ar) return s; let out = s; for (const [re, r] of AR_RE) out = out.replace(re, r); return out; };
  const cur = o.currency ?? 'USD';
  const st = S.study, best = st?.best ?? null;
  const net = best?.net ?? S.built?.net;
  const date = new Date().toISOString().slice(0, 10);
  const rows = (cells: (string | number)[][]) => cells.map((r) => `<tr>${r.map((c) => `<td>${typeof c === 'number' ? c : c}</td>`).join('')}</tr>`).join('');
  const table = (head: string[], body: (string | number)[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(T(h))}</th>`).join('')}</tr></thead><tbody>${rows(body)}</tbody></table>`;
  /** The calculation sheet of each dipping-tube tank in the design. */
  const tankSheets = (n: Network) => { const at = n.nodes.filter((x) => x.vessel?.dipTube); if (!at.length) return ''; let heads: Map<string, number> | undefined; try { heads = solveSteady(n).heads; } catch { /* shown without the line pressure */ } return at.map((x) => `<h3>${T('Dipping-tube tank: calculation')} (${esc(x.id)})</h3>${table(['Quantity', 'How', 'Value'], dipRows(x.vessel!, x.elev, n.settings, heads?.get(x.id)).map((d) => [esc(T(d.what)), esc(T(d.how)), d.value === undefined ? '–' : `${d.value.toFixed(d.digits)} ${d.unit === 'm³' ? 'm³' : 'm'}`]))}`).join(''); };
  const res = (x: { pass: boolean }) => `<span class="${x.pass ? 'pass' : 'fail'}">${T(x.pass ? 'pass' : 'fail')}</span>`;
  const optItems = (op: ProtectionOption) => op.items.slice(0, 8).map((i) => `${esc(N(i.what))} (${esc(N(i.qty))})`).join('<br>') + (op.items.length > 8 ? `<br>+ ${op.items.length - 8}` : '') || '–';

  const worstAfter = best ? best.results.reduce((a, b) => (b.minP < a.minP ? b : a), best.results[0]) : undefined;
  const maxAfter = best ? Math.max(...best.results.map((r) => r.maxRatio)) : undefined;
  const summary = st ? table(['Item', 'Value'], [
    [T('Cases run'), st.base.length],
    [T('Failing without new protection'), st.base.filter((r) => !r.pass).length],
    [T('Recommended option'), best ? esc(N(best.name)) : esc(T('No option passes every case on its own; the engineer must decide. The best compromise is listed first.'))],
    ...(best ? [[T('Indicative cost'), `${money(best.cost)} ${cur}`], [T('Worst lowest pressure with it'), `${f(worstAfter?.minP)} m (${esc(N(worstAfter?.name ?? ''))})`], [T('Highest pressure with it (% of class)'), `${Math.round((maxAfter ?? 0) * 100)} %`]] as (string | number)[][] : []),
    ...(st.operate?.length ? [[T('Operations that need a rule'), esc(st.operate.map((x) => `${N(x.name)}: ${f(x.maxP)} m`).join('; '))]] as (string | number)[][] : []),
    ...(best && st.aim && (net?.settings.pressureMargin ?? 0) > 0 ? [[T('Margin above the limit'), `${f((worstAfter?.minP ?? 0) - st.aim.limit)} m (${T('asked for')}: ${f(net!.settings.pressureMargin!)} m)`]] as (string | number)[][] : []),
    ...(st.robustness ? [[T('Uncertainty check'), `${T(st.robustness.pass ? 'holds' : 'allow a margin')} (${f(st.robustness.minPressure)} m, ${Math.round(st.robustness.maxRatio * 100)} %)`]] : []),
  ]) : '';

  const docs = S.docs.map((d) => [esc(d.name), esc(S.summaries[d.id] ?? '')]);
  const trace = (net?.sources ?? []).map((x) => [esc(x.what), esc(x.value), esc(x.from)]);
  const qa = S.questions.map((q) => [esc(q.text), esc(S.answers[q.id] ?? q.suggested ?? '–')]);
  const asm = S.assumptions.map((a) => [esc(a.what), esc(a.value), esc(a.why), T(a.confidence)]);
  const verify = (S.built?.verify ?? []).map((v) => [esc(v.what), `<span class="${v.ok ? 'pass' : 'warn'}">${T(v.ok ? 'agree' : 'differ')}</span>`, esc(v.detail)]);
  const cases = (st?.base ?? []).map((r, i) => [`<b>${esc(N(r.name))}</b><br><span class="muted">${esc(ar ? WHY_AR[S.scenarios?.[i]?.why ?? ''] ?? S.scenarios?.[i]?.why ?? '' : S.scenarios?.[i]?.why ?? '')}</span>`, `${f(r.maxP)} (${Math.round(r.maxRatio * 100)} %)`, f(r.minP), f(r.cavity * 1000, 0), r.slams, res(r)]);
  const opts = (st?.options ?? []).map((op) => [`<b>${esc(N(op.name))}</b>`, optItems(op), `${money(op.cost)} ${cur}`, op.pass ? T('yes') : `${T('no')} (${op.results.filter((r) => !r.pass).length})`, f(op.margin)]);
  const after = best ? best.results.map((r) => [esc(N(r.name)), `${f(r.maxP)} (${Math.round(r.maxRatio * 100)} %)`, f(r.minP), f(r.cavity * 1000, 0), r.slams, res(r)]) : [];
  const detailed = o.detailedHtml ? (/<body[^>]*>([\s\S]*)<\/body>/.exec(o.detailedHtml)?.[1] ?? '') : '';
  const detailedCss = o.detailedHtml ? (/<style>([\s\S]*?)<\/style>/.exec(o.detailedHtml)?.[1] ?? '') : '';

  const css = `
  @page { size: A4; margin: 14mm 12mm 16mm; }
  body { font: 10.5pt/1.5 Inter, "Segoe UI", ${ar ? '"IBM Plex Sans Arabic", "Noto Naskh Arabic", Arial,' : ''} system-ui, sans-serif; color: #1c1917; max-width: 980px; margin: 0 auto; padding: 18px; ${ar ? 'direction: rtl;' : ''} }
  h1 { font-size: 24pt; margin: 6px 0; } h2 { font-size: 13.5pt; margin: 24px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #e0620c; break-after: avoid; }
  .brand { color: #e0620c; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; font-size: 9pt; }
  .cover { min-height: 230mm; display: flex; flex-direction: column; justify-content: space-between; break-after: page; }
  .stamp { border: 2px solid #b45309; color: #b45309; padding: 10px 14px; border-radius: 8px; font-weight: 600; }
  .reco { border-${ar ? 'right' : 'left'}: 4px solid #15803d; background: #f0fdf4; padding: 12px 16px; border-radius: 6px; }
  table { border-collapse: collapse; width: 100%; font-size: 8.8pt; margin: 6px 0 12px; } th { background: #f3efeb; text-align: ${ar ? 'right' : 'left'}; }
  th, td { border: 1px solid #ddd5ce; padding: 4px 6px; vertical-align: top; } tr { break-inside: avoid; } td { unicode-bidi: plaintext; }
  .pass { color: #15803d; font-weight: 600; } .fail { color: #b91c1c; font-weight: 600; } .warn { color: #b45309; } .muted { color: #6b6460; font-size: 8.4pt; }
  blockquote { margin: 6px 0; padding: 8px 14px; background: #faf8f6; border-${ar ? 'right' : 'left'}: 3px solid #d6cfc8; white-space: pre-wrap; unicode-bidi: plaintext; }
  .appendix { break-before: page; } .foot { margin-top: 24px; font-size: 8pt; color: #6b6460; border-top: 1px solid #ddd5ce; padding-top: 6px; }
  @media print { body { padding: 0; } }`;

  return `<!doctype html><html lang="${ar ? 'ar' : 'en'}"${ar ? ' dir="rtl"' : ''}><head><meta charset="utf-8"><title>${esc(S.name)} · ${esc(T('Automated surge study'))}</title><style>${css}${detailed ? `\n/* detailed report */\n${detailedCss.replace(/body\s*\{[^}]*\}/, '').replace(/@page[^}]*\}/, '')}` : ''}</style></head><body>
<section class="cover">
  <div><div class="brand">SurgeSpace · Autopilot</div><h1>${esc(S.name)}</h1><p style="font-size:14pt">${esc(T('Automated surge study'))}</p>
  ${S.brief?.systemKind ? `<p>${esc(T('System'))}: ${esc(T(S.brief.systemKind))}</p>` : ''}</div>
  ${best ? `<div class="reco"><b>${esc(T('Recommendation'))}:</b> ${esc(N(best.name))} — ${esc(T('Indicative cost'))} ${money(best.cost)} ${cur}</div>` : ''}
  <div><p class="stamp">${esc(T('Prepared by SurgeSpace Autopilot for the engineer\'s review. Not approved until checked and signed by the responsible engineer.'))}</p><p>${esc(T('Date'))}: ${date} · SurgeSpace ${esc(o.version)}</p></div>
</section>
<h2>${T('1. Summary')}</h2>${summary}
<h2>${T('2. The system as described')}</h2>
<blockquote>${esc(S.narrative || '–')}</blockquote>
${S.brief && !ar && S.brief.summary && S.brief.summary !== S.narrative.slice(0, 600) ? `<p>${esc(S.brief.summary)}</p>` : ''}
${S.brief?.operations.length ? `<p><b>${T('Operations')}:</b> ${S.brief.operations.map(esc).join('; ')}</p>` : ''}
<h2>${T('3. Sources and basis of the model')}</h2>
${docs.length ? table(['Document', 'What was read'], docs) : ''}
${trace.length ? table(['Item', 'Value', 'Source'], trace) : ''}
<h2>${T('4. Questions asked and assumptions made')}</h2>
${qa.length ? table(['Question', 'Answer'], qa) : `<p>${T('No questions were needed.')}</p>`}
${asm.length ? table(['Assumption', 'Value', 'Why', 'Confidence'], asm) : `<p>${T('No assumptions.')}</p>`}
<h2>${T('5. The model and its checks against the documents')}</h2>
${S.built ? `<p>${T('Model')}: ${S.built.net.nodes.length} ${T('nodes')}, ${S.built.net.pipes.length} ${T('pipes')}, ${S.built.net.pumps.length} ${T('pumps')}.</p>${verify.length ? table(['Check', 'Result', 'Value'], verify) : ''}${S.built.basis.checks?.length ? `<h3>${T('Documents compared with each other')}</h3><ul>${S.built.basis.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}` : ''}
<h2>${T('6. Surge cases (without new protection)')}</h2>
${cases.length ? table(['Case', 'Highest pressure (m)', 'Lowest pressure (m)', 'Vapour cavity (L)', 'Slams', 'Result'], cases) : ''}${(st?.told ?? []).map((t) => `<p class="muted">${esc(t)}</p>`).join('')}
<h2>${T('7. Protection options compared')}</h2>
${opts.length ? table(['Option', 'What it adds', 'Cost', 'Passes every case', 'Margin'], opts) : ''}
<p class="muted">${T('Costs are indicative, from the unit rates of the study; replace them with quotations.')}</p>
<h2>${T('8. Recommended protection')}</h2>
${best ? `<div class="reco"><b>${esc(N(best.name))}</b> — ${esc(best.description)}</div>
${table(['Item', 'Qty', 'Cost'], best.items.map((i) => [esc(N(i.what)), esc(N(i.qty)), `${money(i.cost)} ${cur}`]))}${tankSheets(best.net)}
<h3>${T('Results with the recommended protection')}</h3>
${table(['Case', 'Highest pressure (m)', 'Lowest pressure (m)', 'Vapour cavity (L)', 'Slams', 'Result'], after)}
${st?.robustness ? `<p>${T('The recommendation was checked against wave speed ±10 %, valve stroke ±20 %, pump inertia ±15 % and a half time step where vapour forms.')} <b>${T(st.robustness.pass ? 'holds' : 'allow a margin')}</b>.</p>` : ''}`
    : `<p>${T(st?.base.every((r) => r.pass) ? 'Every case passes with the model as it is.' : 'No option passes every case on its own; the engineer must decide. The best compromise is listed first.')}</p>`}
${st?.closing?.length ? `<h3>${T('How fast the tank inlet valves may close')}</h3><p>${T('With the pumps running and one tank served, on the recommended design. The slower of the two valve characteristics counts.')}</p>${table(['Tank', 'Shortest safe time', 'Highest pressure (m)', 'Twice as slow', 'By valve type'], closingRows(st.closing).map((r) => [`${esc(r.tank)} (DN${Math.round(r.diameter * 1000)})`, r.time === null ? `${T('none')}${r.why ? `: ${esc(r.why)}` : ''}` : `<b>${r.time} s</b>`, r.maxP.toFixed(1), r.longer ? `${r.longer.maxP.toFixed(1)} m (${r.longer.time} s)` : '–', r.by.map((b) => `${T(b.law)} ${b.time === null ? '–' : `${b.time} s`}`).join(' · ')]))}` : ''}
${st && studyQuality(st).length ? `<h3>${T('Checks of the calculation')}</h3>${table(['Check', 'Result', 'Value'], studyQuality(st).map((q) => [esc(T(q.what)), `<span class="${q.ok ? 'pass' : 'fail'}">${T(q.ok ? 'pass' : 'fail')}</span>`, esc(q.detail)]))}` : ''}
${detailed ? `<section class="appendix"><h2>${T('Appendix: detailed report of the recommended design (governing case)')}</h2>${detailed}</section>` : ''}
<p class="foot">SurgeSpace ${esc(o.version)} · Autopilot · ${date}</p>
</body></html>`;
}

/** The same report as a Word document (Word opens HTML documents in print layout, right to left for Arabic). */
export function toWordDoc(html: string): string {
  return html
    .replace(/<html([^>]*)>/, '<html$1 xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">')
    .replace('<head>', '<head><meta name="ProgId" content="Word.Document"><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->');
}
