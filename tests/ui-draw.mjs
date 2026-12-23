// Drawing a pipeline from nothing, the way a new user does it: File > New, a source, pipes, a pump, a tank at the end,
// Run. Checks what went wrong for the first users: the start card in the way, a tool list cut off by the ribbon, a
// tank called J-11, the previous model's results on a new one, and small charts.
//   npm run build:demo && node tests/ui-draw.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const port = 4397;
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.addInitScript(() => localStorage.setItem('surgespace.tour', 'seen'));
  await p.goto(`http://localhost:${port}/`);
  await p.locator('.start-go').click();
  // the example is still running when the new model is opened
  await p.locator('.menu-btn', { hasText: /^File$/ }).click();
  await p.locator('.menu-item', { hasText: /^New/ }).first().click();
  await p.waitForTimeout(6000);
  const status = () => p.locator('.statusbar').textContent();
  t('a new model does not take the results of the one before', /Not run/.test(await status()) && (await p.locator('.kpis').count()) === 0 && (await p.locator('.stage.done').count()) === 0, await status());
  const card = () => p.locator('.empty-start, .canvas-start, .start-card').count();
  const text = () => p.locator('.canvas-wrap').textContent();
  const before = await text();
  await p.keyboard.press('r'); await p.waitForTimeout(150);
  const after = await text();
  t('the start card leaves when a tool is chosen', /Start drawing/.test(before) && !/Start drawing/.test(after), `${await card()} cards`);
  await p.locator('.rb', { hasText: 'Sources' }).click(); await p.waitForTimeout(150);
  const seen = await p.evaluate(() => [...document.querySelectorAll('.rpop .menu-item')].map((e) => { const r = e.getBoundingClientRect(); const q = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!q && e.contains(q); }));
  t('the Sources list lies over everything else', seen.length >= 2 && seen.every(Boolean), `${seen.length} entries`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  const c = await p.locator('.canvas-wrap').boundingBox();
  const at = async (x, y) => { await p.mouse.click(c.x + c.width * x, c.y + c.height * y); await p.waitForTimeout(170); };
  await p.keyboard.press('r'); await at(0.18, 0.3);
  t('after the first source the Pipe tool is ready', (await p.locator('.rb.on', { hasText: /^Pipe$/ }).count()) === 1);
  for (const [x, y] of [[0.18, 0.3], [0.33, 0.45], [0.55, 0.35], [0.75, 0.4], [0.8, 0.75], [0.5, 0.82]]) await at(x, y);
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  await p.locator('.rb', { hasText: /^Pump$/ }).click(); await at(0.33, 0.45); await p.keyboard.press('Escape');
  await p.keyboard.press('r'); await at(0.5, 0.82); await p.keyboard.press('Escape'); await p.waitForTimeout(150);
  const model = () => p.evaluate(() => { for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); const n = v?.net ?? v?.network ?? v; if (Array.isArray(n?.pipes)) return n; } catch { /* not a model */ } } return null; });
  await p.waitForTimeout(1500);
  const m = await model();
  const kinds = (m?.nodes ?? []).map((n) => `${n.id}:${n.kind}`);
  t('a tank put on a junction takes a tank name', kinds.includes('R-2:reservoir') && !kinds.some((k) => /^J-.*:reservoir$/.test(k)), kinds.join(' '));
  await p.keyboard.press('F5'); await p.waitForTimeout(400);
  t('a run with nothing happening asks what happens', (await p.locator('.what-opt').count()) >= 2);
  await p.locator('.what-opt').first().click();
  await p.waitForFunction(() => /Run OK/.test(document.querySelector('.statusbar')?.textContent ?? '') && !document.querySelector('.run-screen'), null, { timeout: 60000 });
  await p.waitForTimeout(1200);
  const route = await p.evaluate(() => [...document.querySelectorAll('.dock-tabs select')].slice(0, 2).map((s) => s.value).join(' > '));
  t('the long section follows the whole line', route === 'R-1 > R-2', route);
  const h = await p.evaluate(() => [...document.querySelectorAll('.duo .chart-svg')].map((e) => Math.round(e.getBoundingClientRect().height)));
  t('the charts are readable on a small laptop', h.length === 2 && h.every((v) => v >= 190), h.join(' and '));
  await p.locator('.layouts button').nth(2).click(); await p.waitForTimeout(300);
  const h2 = await p.evaluate(() => Math.round(document.querySelector('.duo .chart-svg').getBoundingClientRect().height));
  t('charts only: the section fills the window', h2 > 380, `${h2} px`);
  t('no script errors', !errs.length, errs.join(' | '));
  await b.close();
} catch (e) {
  console.log('FAIL', e.message); fail++;
} finally {
  srv.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
