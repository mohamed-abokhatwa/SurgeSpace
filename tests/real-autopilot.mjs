// The Autopilot on a folder of real project documents, through the interface, for a person to judge (not run in CI).
//   RD=/path/to/folder ANSWERS='suction=682.8;North=642.5' node tests/real-autopilot.mjs [files regex] [output folder]
// CLAUDE=1 lets the AI read through the developer's own Claude command-line sign-in: the app's requests to the AI
// service are answered by `claude -p`, so no key is needed or handled. REPLAY=folder answers from an earlier run. Needs dist-demo (npm run build:demo).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const RD = process.env.RD, re = new RegExp(process.argv[2] ?? '.'), dir = process.argv[3] ?? '/tmp/real-autopilot';
const answers = (process.env.ANSWERS ?? '').split(';').filter(Boolean).map((x) => x.split('=')).map(([k, v]) => [new RegExp(k, 'i'), v]);
mkdirSync(dir, { recursive: true });
const T0 = Date.now(), log = (...a) => { const s = `${((Date.now() - T0) / 1000).toFixed(0)}s ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`; console.log(s); appendFileSync(join(dir, 'log.txt'), `${s}\n`); };

// ── the AI service, answered by the signed-in Claude command ──
let calls = 0;
function claude(body) {
  const tool = body.tools?.[0], content = body.messages.flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content));
  if (tool) content.push({ type: 'text', text: `Answer with one JSON object only, no other text: the arguments of the tool "${tool.name}", following this schema:\n${JSON.stringify(tool.input_schema)}` });
  return new Promise((ok, no) => {
    const p = spawn('claude', ['-p', '--tools', '', '--model', process.env.MODEL ?? 'sonnet', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--system-prompt', typeof body.system === 'string' ? body.system : body.system?.map((s) => s.text).join('\n') ?? ''], { cwd: dir });
    let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', no);
    p.on('close', () => {
      const r = out.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).find((x) => x.type === 'result');
      if (!r || r.is_error) return no(new Error(r?.result ?? err.slice(0, 300) ?? 'no answer'));
      const text = String(r.result), use = { input_tokens: r.usage?.input_tokens ?? 0, output_tokens: r.usage?.output_tokens ?? 0 };
      if (tool) { const a = text.indexOf('{'), b = text.lastIndexOf('}'); try { return ok({ content: [{ type: 'tool_use', id: `c${calls}`, name: tool.name, input: JSON.parse(text.slice(a, b + 1)) }], stop_reason: 'tool_use', usage: use }); } catch { /* as text */ } }
      ok({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: use });
    });
    p.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  });
}

const port = 4600 + Math.floor(Math.random() * 300), srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true });
for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 300)); try { if ((await fetch(`http://localhost:${port}/`)).ok) break; } catch { /* starting */ } }
const b = await chromium.launch(process.platform === 'darwin' ? { channel: 'chrome' } : {}), ctx = await b.newContext({ viewport: { width: 1600, height: 950 } }), p = await ctx.newPage(), errs = [];
p.on('pageerror', (e) => errs.push(String(e)));
if (process.env.CLAUDE) await p.route('https://api.anthropic.com/**', async (r) => {
  if (r.request().method() !== 'POST') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, contentType: 'application/json', body: '{"data":[]}' });
  const t = Date.now(), n = ++calls; let j, status = 200;
  try { j = process.env.REPLAY ? JSON.parse(readFileSync(join(process.env.REPLAY, `ai-${n}.json`), 'utf8')) : await claude(r.request().postDataJSON()); } catch (e) { status = 500; j = { error: { message: e.message } }; }
  log(`  AI call ${n}: ${((Date.now() - t) / 1000).toFixed(0)} s, ${status === 200 ? `${j.content[0].input?.items?.length ?? 0} items` : j.error.message}`); writeFileSync(join(dir, `ai-${n}.json`), JSON.stringify(j, null, 1));
  await r.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(j) });
});
let k = 0; const shot = (s) => p.screenshot({ path: join(dir, `${String(++k).padStart(2, '0')}-${s}.png`) });
const menu = async (m, i) => { await p.locator('.menu-btn', { hasText: new RegExp(`^${m}$`) }).click(); await p.waitForTimeout(150); await p.locator('.menu-item', { hasText: i }).first().click(); await p.waitForTimeout(400); };
try {
  await p.goto(`http://localhost:${port}/`); await p.waitForSelector('.statusbar'); await p.locator('.start-go').click().catch(() => {}); await p.waitForTimeout(300);
  await menu('Tools', 'Licence…'); await p.getByText('Issue a demo licence').click(); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Activate' }).click(); await p.waitForTimeout(400); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  if (process.env.CLAUDE) {
    await menu('AI', 'AI accounts…');
    await p.waitForSelector('.modal'); if (await p.getByText('+ Add an account').count()) await p.getByText('+ Add an account').click();
    await p.locator('.modal input[type=password]').fill('answered-by-the-local-sign-in'); await p.getByText('Save account').click(); await p.waitForTimeout(400); // not a key: nothing leaves this computer with it
    await p.locator('.modal input[type=checkbox]').last().check(); await p.locator('.modal .modal-head button[aria-label=Close]').click();
  }
  await menu('AI', 'Autopilot'); await p.waitForSelector('.autopilot');
  await p.locator('.ap-narr textarea').fill(process.env.NARR ?? '');
  const files = readdirSync(RD).filter((f) => /\.(pdf|xlsx|dwg|dxf|csv)$/i.test(f) && re.test(f)).map((f) => join(RD, f)); log(`${files.length} files`);
  await p.locator('.autopilot .drop input[type=file]').setInputFiles(files);
  await p.waitForFunction((n) => document.querySelectorAll('.ap-doclist li').length >= n, files.length, { timeout: 120000 }).catch(() => log('not every file was opened'));
  const go = p.getByRole('button', { name: /Start the Autopilot/ }); for (let i = 0; i < 90; i++) { await p.waitForTimeout(1000); if ((await go.isEnabled()) && !(await p.locator('.autopilot .spinner').count())) break; }
  await shot('setup'); log('files opened'); await go.click();
  await p.waitForSelector('.ap-questions, .ap-verdict, .ap-error', { timeout: 3.6e6 }); await shot('questions');
  if (await p.locator('.ap-questions').count()) {
    log((await p.locator('.ap-questions').innerText()).replace(/\n+/g, ' | '));
    for (const q of await p.locator('.ap-q').all()) { const t = await q.locator('b').first().innerText(), v = answers.find(([r]) => r.test(t))?.[1]; if (v !== undefined) await q.locator('.ap-qin').last().fill(v); log('answer', t, v ?? '(suggestion kept)'); }
    await p.locator('.ap-questions').getByRole('button', { name: 'Continue' }).click();
  }
  const beat = setInterval(async () => { try { log('…', (await p.locator('.autopilot').innerText()).replace(/\n+/g, ' | ').slice(-300)); await p.screenshot({ path: join(dir, 'now.png') }); } catch { /* page busy */ } }, Number(process.env.BEAT ?? 60000));
  await p.waitForSelector('.ap-verdict, .ap-error', { timeout: 1.8e6 }); clearInterval(beat); await p.waitForTimeout(1200); await shot('result');
  const tx = await p.locator('.autopilot').innerText(); writeFileSync(join(dir, 'result.txt'), tx); log('DONE', tx.slice(0, 7000));
  for (const tab of ['What was done']) { await p.getByRole('button', { name: tab }).click().catch(() => {}); await p.waitForTimeout(300); writeFileSync(join(dir, 'log-view.txt'), await p.locator('.autopilot').innerText()); }
} catch (e) { log('ERR', e.message); await shot('error'); log((await p.locator('body').innerText()).slice(0, 1500)); }
log('page errors', errs); await b.close(); try { process.kill(-srv.pid); } catch { /* gone */ }
