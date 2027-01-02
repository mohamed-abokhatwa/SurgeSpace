// Autopilot, end to end in the interface: an Arabic description, a long-section CSV and a pump data sheet (PDF)
// are given; a local stand-in for the Anthropic API answers record_brief and record_evidence (and checks that the
// description is sent with the page); only the two water levels are asked; the cases and protection run; the
// result, the Arabic report and the Word edition are checked; the recommended model opens with every case.
// npm run build:demo && node tests/ui-autopilot.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hurry } from './ui-hurry.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shots = process.env.SHOTS;
const port = 4397;
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const tmp = join(tmpdir(), `ss-autopilot-${process.pid}`); mkdirSync(tmp, { recursive: true });
const csv = join(tmp, 'long-section.csv');
writeFileSync(csv, 'Chainage (m),Invert level (m)\n0,96\n500,104\n900,116\n1200,121\n1900,136\n2600,146\n3200,140\n3800,138\n4400,143\n5000,147\n');
const narrative = 'خط ضخ DN600 من حديد الدكتايل بطول 5 كم من البئر إلى الخزان، مضختان عاملتان، والتصرف التصميمي 500 لتر/ث. فئة الأنابيب PN16. أهم حالة هي انقطاع الكهرباء.';

const F = (o) => Object.entries(o).map(([name, value]) => ({ name, value: String(value) }));
const brief = { language: 'ar', system_kind: 'pumped', summary: 'A 5 km DN600 ductile iron rising main lifting 500 L/s with two duty pumps; power failure is the main concern.', operations: ['Power failure of both pumps'], class_bar: 16,
  items: [{ type: 'pipe', fields: F({ diameter_mm: 600, material: 'Ductile iron' }), confidence: 0.9 }, { type: 'design', fields: F({ design_flow_lps: 500 }), confidence: 0.9 }] };
const sheet = { summary: 'Pump data sheet: duty 250 L/s at 74 m, 1480 rpm', items: [
  { type: 'pump', fields: F({ count: 2, duty_flow_lps: 250, duty_head_m: 74, speed_rpm: 1480 }), confidence: 0.9 },
  ...[[0, 98], [250, 74], [375, 52]].map(([q, h]) => ({ type: 'pumpCurvePoint', fields: F({ flow_lps: q, head_m: h }), confidence: 0.85 })),
] };

try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  await hurry(p);
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  const calls = [];
  await p.route('https://api.anthropic.com/**', async (route) => {
    const body = route.request().postDataJSON();
    const tool = body.tools?.[0]?.name;
    const text = body.messages[0].content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    calls.push({ tool, text });
    const input = tool === 'record_brief' ? brief : sheet;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'tool_use', id: 'tu_1', name: tool, input }], stop_reason: 'tool_use', usage: { input_tokens: 3000, output_tokens: 400 } }) });
  });
  await p.goto(`http://localhost:${port}/`);
  await p.waitForSelector('.statusbar', { timeout: 20000 });
  await p.waitForTimeout(800);
  await p.locator('.start-go').click().catch(() => {});
  await p.waitForTimeout(300);
  // free plan: the Autopilot asks for the licence; then an evaluation as a new user would start one
  await p.locator('.menu-btn', { hasText: /^AI$/ }).click();
  await p.locator('.menu-item', { hasText: 'Autopilot' }).first().click();
  await p.waitForTimeout(400);
  t('free plan: the Autopilot points to the licence', await p.locator('.autopilot').count() === 0 && await p.locator('.modal').count() > 0);
  await p.getByText('Start 14-day evaluation').click({ timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(600);
  for (let i = 0; i < 3 && await p.locator('.modal-back').count(); i++) { await p.locator('.modal-back button[aria-label=Close]').first().click().catch(() => p.keyboard.press('Escape')); await p.waitForTimeout(200); }
  // an AI account, with consent
  await p.locator('.menu-btn', { hasText: /^AI$/ }).click();
  await p.locator('.menu-item', { hasText: 'AI accounts…' }).click();
  await p.waitForSelector('.modal');
  if (await p.getByText('+ Add an account').count()) await p.getByText('+ Add an account').click();
  await p.locator('.modal input[type=password]').fill('test-key-not-real');
  await p.getByText('Save account').click();
  await p.waitForTimeout(400);
  await p.locator('.modal input[type=checkbox]').last().check();
  await p.locator('.modal .modal-head button[aria-label=Close]').click();

  // from the start page card
  await p.locator('.menu-btn', { hasText: /^File$/ }).click();
  await p.locator('.menu-item', { hasText: 'Start page' }).first().click();
  await p.waitForSelector('.start');
  await p.getByText('Autopilot: the full surge study').click();
  await p.waitForSelector('.autopilot', { timeout: 5000 });
  t('Autopilot opens from the start page card', await p.locator('.ap-setup').count() === 1);
  await p.locator('.ap-narr textarea').fill(narrative);
  t('the language of the description is recognised as you type', (await p.locator('.ap-lab').textContent()).includes('AR'));
  await p.locator('.autopilot .drop input[type=file]').setInputFiles([csv, join(here, 'fixtures', 'long-section.pdf')]);
  await p.waitForFunction(() => document.querySelectorAll('.ap-doclist li').length === 2 && !document.querySelector('.intake-busy'), null, { timeout: 15000 });
  t('both documents listed', (await p.locator('.ap-doclist').textContent()).includes('long-section.csv'));
  await p.locator('.ap-rates summary').first().click();
  t('unit rates can be edited before the start', await p.locator('.ap-rate-grid input').count() >= 12);
  if (shots) await p.screenshot({ path: `${shots}/autopilot-1-setup.png` });

  await p.getByRole('button', { name: /Start the Autopilot/ }).click();
  await p.waitForSelector('.ap-questions', { timeout: 30000 });
  const qs = await p.locator('.ap-q').count();
  t('it stops only to ask what blocks the model (the two water levels)', qs === 2, `${qs} questions: ${(await p.locator('.ap-q b').allTextContents()).join(' | ')}`);
  t('the description went to the AI with the brief tool, and as context with the data sheet', calls[0]?.tool === 'record_brief' && calls.some((c) => c.tool === 'record_evidence' && c.text.includes('DN600')), calls.map((c) => c.tool).join(','));
  t('the timeline shows the stages done so far', await p.locator('.ap-timeline li.done').count() >= 2);
  if (shots) await p.screenshot({ path: `${shots}/autopilot-2-question.png` });
  const inputs = p.locator('.ap-q .ap-qin');
  const labels = await p.locator('.ap-q b').allTextContents();
  for (let i = 0; i < qs; i++) await inputs.nth(i).fill(/end|tank|reservoir|downstream/i.test(labels[i]) && !/start|suction|sump|well/i.test(labels[i]) ? '150' : '100');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.waitForSelector('.ap-verdict', { timeout: 900000 });
  if (shots) await p.screenshot({ path: `${shots}/autopilot-3-result.png` });
  const verdict = await p.locator('.ap-verdict h2').textContent();
  t('the protection is recommended and passes every case', /vessel/i.test(verdict) && (await p.locator('.ap-verdict .pill.good').first().textContent()).match(/(\d+) \/ \1/), verdict);
  t('cases compared without and with the recommendation', await p.locator('.ap-tbl').first().locator('tbody tr').count() >= 4 && await p.locator('.ap-tbl').first().locator('.fail').count() > 0);
  const tableOf = (title) => p.locator('.ap-result section', { hasText: title }).first().locator('.ap-tbl');
  t('options compared with their costs', await tableOf('Options compared').locator('tbody tr').count() >= 3);
  t('the shortest safe closing time of the tank inlet valve is given', /\d+ s/.test(await tableOf('How fast the tank inlet valves may close').locator('tbody tr').first().innerText()));
  t('questions and assumptions listed', (await p.locator('.ap-assume').first().textContent()).includes('asked'));

  await p.getByRole('tab', { name: 'Report' }).click();
  await p.waitForSelector('.ap-frame');
  const html = await p.locator('.ap-frame').evaluate((f) => f.srcdoc);
  t('report in Arabic, right to left, with the detailed appendix', html.includes('dir="rtl"') && html.includes('الحماية الموصى بها') && html.length > 20000, `${Math.round(html.length / 1000)} kB`);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Word', exact: true }).click()]);
  const doc = readFileSync(await dl.path(), 'latin1');
  t('Word edition: a true .docx, right to left, with tables', dl.suggestedFilename().endsWith('.docx') && doc.startsWith('PK') && doc.includes('word/document.xml') && doc.includes('<w:bidi/>') && doc.includes('<w:tblHeader/>'), dl.suggestedFilename());
  if (shots) await p.screenshot({ path: `${shots}/autopilot-4-report.png` });
  await p.getByRole('tab', { name: 'What was done' }).click();
  t('the log of what was done and decided', await p.locator('.ap-line').count() > 10);

  await p.getByRole('tab', { name: 'Result' }).click();
  await p.locator('.ap-verdict-act button').click();
  await p.waitForSelector('.autopilot', { state: 'detached', timeout: 5000 });
  await p.waitForTimeout(1500);
  const casesNow = await p.evaluate(() => document.body.innerText.includes('Recommended ·'));
  t('the recommended model opens, with its cases', casesNow);
  if (shots) await p.screenshot({ path: `${shots}/autopilot-5-opened.png` });
  t('no page errors', errs.length === 0, errs.join(' | ').slice(0, 300));
  await b.close();
} catch (e) {
  console.log('FAIL', e.message); fail++;
} finally {
  srv.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
