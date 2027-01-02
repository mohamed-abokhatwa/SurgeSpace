// Drawing a pipeline from nothing, the way a new user does it: File > New, a source, pipes, a pump, a tank at the end,
// Run. Checks what went wrong for the first users: the start card in the way, a tool list cut off by the ribbon, a
// tank called J-11, the previous model's results on a new one, and small charts.
//   npm run build:demo && node tests/ui-draw.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { hurry } from './ui-hurry.mjs';

const port = 4397;
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await hurry(p);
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
  await p.locator('.rb', { hasText: 'Tanks' }).click(); await p.waitForTimeout(150);
  const seen = await p.evaluate(() => [...document.querySelectorAll('.rpop .menu-item')].map((e) => { const r = e.getBoundingClientRect(); const q = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!q && e.contains(q); }));
  t('the Tanks list lies over everything else', seen.length >= 2 && seen.every(Boolean), `${seen.length} entries`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  const c = await p.locator('.canvas-wrap').boundingBox();
  const at = async (x, y) => { await p.mouse.click(c.x + c.width * x, c.y + c.height * y); await p.waitForTimeout(170); };
  await p.keyboard.press('r'); await at(0.18, 0.3);
  t('after the first source the Pipe tool is ready', (await p.locator('.rb.on', { hasText: /^Pipe$/ }).count()) === 1);
  for (const [x, y] of [[0.18, 0.3], [0.33, 0.45], [0.55, 0.35], [0.75, 0.4], [0.8, 0.75], [0.5, 0.82]]) await at(x, y);
  // the tank and the pump go on while the drawing stands still (it makes room for the long section when drawing ends)
  await p.locator('.rb', { hasText: 'Tanks' }).click(); await p.locator('.rpop .menu-item').first().click(); await at(0.5, 0.82);
  await p.locator('.rb', { hasText: /^Pump$/ }).click(); await at(0.33, 0.45);
  await p.keyboard.press('Escape'); await p.waitForTimeout(100); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  const model = () => p.evaluate(() => { for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)); const n = v?.net ?? v?.network ?? v; if (Array.isArray(n?.pipes)) return n; } catch { /* not a model */ } } return null; });
  await p.waitForTimeout(1500);
  const m = await model();
  const kinds = (m?.nodes ?? []).map((n) => `${n.id}:${n.kind}`);
  t('a tank put on a junction takes a tank name', kinds.includes('R-2:reservoir') && !kinds.some((k) => /^J-.*:reservoir$/.test(k)), kinds.join(' '));
  t('the first drawing opens the long section, and everything not entered is asked for', (await p.locator('.sec-svg').count()) === 1 && (await p.locator('.kd-f.assumed').count()) >= 6 && /enter the data|run the surge/.test(await p.locator('.next-step').textContent()));
  await p.locator('.sec-pbtn').click(); await p.locator('.sec-paste textarea').fill('0\t96\n1200\t96\n2600\t140\n5000\t140'); await p.getByRole('button', { name: 'Use these levels' }).click(); await p.waitForTimeout(200);
  const fill = async (label, v, k = 0) => { const x = p.locator('.kd-f', { hasText: label }).nth(k).locator('input'); await x.fill(v); await x.press('Enter'); await p.waitForTimeout(120); };
  await fill('Water level', '100', 0); await fill('Water level', '147', 1); await fill('Duty flow', '250'); await fill('Duty head', '75'); await fill('Internal diameter', '600');
  await p.locator('.kd select').first().selectOption({ index: 1 }); await p.waitForTimeout(3500);
  const m2 = await model();
  t('levels, length, pump and pipe entered in one place', Math.abs(m2.pipes.reduce((q, x) => q + x.length, 0) - 5000) < 1 && m2.pumps[0].curve[1][0] === 0.25 && m2.pipes.every((x) => x.diameter === 0.6 && x.wavespeed > 1050) && m2.nodes.find((x) => x.id === 'R-2').head === 147, `${m2.pipes.reduce((q, x) => q + x.length, 0).toFixed(0)} m, a = ${m2.pipes[0].wavespeed} m/s`);
  await p.keyboard.press('F5'); await p.waitForTimeout(400);
  t('what is still assumed is asked once before the run', /still assumed/.test(await p.locator('.modal.data').textContent()));
  await p.getByRole('button', { name: 'Run with assumed values' }).click(); await p.waitForTimeout(400);
  t('a run with nothing happening asks what happens', (await p.locator('.what-opt').count()) >= 2);
  await p.locator('.what-opt').first().click();
  await p.waitForFunction(() => /Run OK/.test(document.querySelector('.statusbar')?.textContent ?? '') && !document.querySelector('.run-screen'), null, { timeout: 60000 });
  await p.waitForTimeout(1200);
  const route = (await p.locator('.duo-a .route-set .pp .btn').first().innerText()).replace(' ▾', ''); // beside the chart it changes
  t('the long section follows the whole line', route === 'R-1 → R-2', route);
  const h = await p.evaluate(() => [...document.querySelectorAll('.duo .chart-svg')].map((e) => Math.round(e.getBoundingClientRect().height)));
  t('the charts are readable on a small laptop', h.length === 2 && h.every((v) => v >= 190), h.join(' and '));
  await p.locator('.layouts button').nth(2).click(); await p.waitForTimeout(300);
  const h2 = await p.evaluate(() => Math.round(document.querySelector('.duo .chart-svg').getBoundingClientRect().height));
  t('charts only: the section fills the window', h2 > 340, `${h2} px`);
  t('results on assumed values say so', /Preliminary/.test(await p.locator('.stagebar').textContent()));
  await p.locator('.dtab', { hasText: 'Checks' }).click(); await p.waitForTimeout(300);
  t('a failed check says why, shows where, and offers the cure', (await p.locator('.ck.fail .ck-why').count()) > 0 && (await p.locator('.ck.fail .btn', { hasText: 'Show me' }).count()) > 0 && (await p.locator('.ck.fail .btn', { hasText: 'Compare protection' }).count()) > 0);
  await p.locator('.stage').nth(1).click(); await p.locator('.dtab', { hasText: 'Surge events' }).click(); await p.waitForTimeout(400);
  t('the standard cases are ready to run', (await p.locator('.sc-t tbody tr').count()) >= 3);
  await p.locator('.sc-head .btn.primary').click();
  await p.waitForFunction(() => document.querySelectorAll('.sc-r').length >= 3, null, { timeout: 90000 });
  t('and give one table of results', (await p.locator('.sc-r.bad').count()) >= 1);
  await p.locator('.dtab', { hasText: 'Fill and drain' }).click(); await p.getByRole('button', { name: 'Fill the line' }).click(); await p.waitForTimeout(1500);
  t('the line fills', (await p.locator('.wi-facts').count()) === 1);
  await p.locator('.stage').nth(4).click(); await p.waitForTimeout(1500);
  t('the report stage shows the report', /Summary of findings/.test(await p.evaluate(() => document.querySelector('.rst-frame')?.srcdoc ?? '')) && /Preliminary/.test(await p.evaluate(() => document.querySelector('.rst-frame')?.srcdoc ?? '')));
  // protection compared (with the evaluation licence of the preview build)
  await p.locator('.stage').nth(3).click(); await p.waitForTimeout(400);
  await p.locator('.pv-start .btn.primary').click(); await p.waitForTimeout(400);
  await p.getByText('Issue a demo licence').click(); await p.waitForTimeout(500); await p.getByRole('button', { name: 'Activate' }).click(); await p.waitForTimeout(700);
  if (await p.locator('.modal button[aria-label=Close]').count()) await p.locator('.modal button[aria-label=Close]').first().click();
  await p.locator('.pv-start .btn.primary').click();
  await p.waitForSelector('.pv-best', { timeout: 400000 });
  t('designs are tested and compared, one is recommended', (await p.locator('.pv-card.pass').count()) >= 1 && (await p.locator('.pv-card').count()) >= 4, `${await p.locator('.pv-card').count()} cards`);
  await p.getByRole('button', { name: 'Use this design' }).click();
  await p.waitForFunction(() => /all checks pass|1 value|Run OK/.test(document.querySelector('.statusbar')?.textContent ?? '') && !document.querySelector('.run-screen') && document.querySelectorAll('.kpi').length === 6, null, { timeout: 90000 }); await p.waitForTimeout(1000);
  t('the chosen design passes in the model', /all checks pass/.test(await status()), await status());
  // how sure it is: every input at its limits, compared with the very run on the screen
  await p.locator('.stage').nth(3).click(); await p.waitForTimeout(500); await p.locator('.dtab', { hasText: 'Uncertainty' }).click(); await p.getByRole('button', { name: 'Run uncertainty analysis' }).click(); await p.waitForSelector('.inf tbody tr', { timeout: 240000 });
  const near = (x) => parseFloat(x.replace('\u2212', '-')), shown = near(await p.locator('.kpi', { hasText: 'Highest pressure' }).locator('b').first().textContent()), own = near(await p.evaluate(() => document.querySelector('.inf ~ p ~ details tbody td.mono, details tbody td.mono').textContent));
  t('the uncertainty page ranks the inputs around the run on the screen', (await p.locator('.inf tbody tr').count()) >= 3 && Math.abs(shown - own) < 0.06, `${shown} and ${own} m`);
  t('no script errors', !errs.length, errs.join(' | '));
  await b.close();
} catch (e) {
  console.log('FAIL', e.message); fail++;
} finally {
  srv.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
