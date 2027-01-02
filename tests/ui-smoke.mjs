// Click-through smoke test of the built app (CI): every main menu, panel and dialog opens without a script error,
// a surge run and a daily-operation run complete, and the Arabic interface switches to right to left.
//   npm run build && node tests/ui-smoke.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { hurry } from './ui-hurry.mjs';

const port = 4391;
const srv = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
  await hurry(p);
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(`http://localhost:${port}/`);
  await p.waitForSelector('.statusbar', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('Run OK'), null, { timeout: 90000 });
  t('example runs on start', true);
  // start page: start cards and examples, then into the workspace
  t('start page opens with the examples', (await p.locator('.start .thumb-card').count()) >= 8 && (await p.locator('.start-card').count()) === 6);
  await p.locator('.start-go').click();
  await p.waitForTimeout(300);
  t('start page closes into the workspace', (await p.locator('.start').count()) === 0);
  // tour invitation and tour
  await p.getByRole('button', { name: /Take the 1-minute tour/ }).click();
  let steps = 0;
  for (; steps < 10 && (await p.locator('.tour').count()); steps++) { await p.locator('.tour-card .btn.primary').click(); await p.waitForTimeout(380); }
  t('tour walks through every step', steps === 7, `${steps} steps`);
  // command palette: type part of a command and press Enter
  await p.keyboard.press('Control+k');
  await p.locator('.pal-in').fill('health');
  await p.keyboard.press('Enter');
  const health = await p.waitForSelector('.modal', { timeout: 5000 }).then(() => 1, () => 0);
  t('command palette finds and runs a command', health === 1);
  await p.keyboard.press('Escape'); await p.waitForTimeout(150);
  await p.keyboard.press('Control+k');
  await p.locator('.pal-in').fill('HP2600');
  await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  t('command palette finds an element', (await p.evaluate(() => document.querySelector('.statusbar')?.textContent ?? '')).includes('1 selected'));
  // run screen with stages
  await p.locator('.rb.run').click();
  const rs = await p.waitForSelector('.run-screen', { timeout: 5000 }).then(() => 1, () => 0);
  await p.waitForFunction(() => !document.querySelector('.run-screen'), null, { timeout: 120000 }) // runs lengthen until the surge has settled;
  t('run screen shows the stages, then clears', rs === 1);
  // a run started by the user plays out from t = 0: the long section shows the building envelope, not the final one
  t('after a run the results stage opens with the summary', (await p.locator('.stage.on').textContent()).includes('Run & Results') && (await p.locator('.kpis .kpi').count()) === 6);
  await p.waitForTimeout(1500);
  t('the long section and the pressure over time are open after a run', (await p.locator('.dtab.on', { hasText: 'Long section' }).count()) === 1 && (await p.locator('.duo-b .chart-svg').count()) === 1);
  const legend = await p.locator('.dock .chart-legend, .chart-legend').first().textContent().catch(() => '') ?? '';
  const playing = await p.locator('.timeline, .tl').first().textContent().catch(() => '');
  t('after a run the surge plays from the start, building up', /Peak so far/.test(legend) && !/Maximum head/.test(legend), `${legend.slice(0, 120)} | ${String(playing).slice(0, 40)}`);
  // the pump curve is a table with a live chart
  await p.locator('.ptab', { hasText: 'Properties' }).first().click().catch(() => {});
  if (await p.locator('.unfold').count()) await p.locator('.unfold').click(); // folded to a strip while results show on a laptop
  await p.locator('.explorer').getByText('Pumps', { exact: true }).click();
  await p.locator('.explorer').getByText('PU1', { exact: true }).first().click(); await p.waitForTimeout(300);
  t('the boxes of the property sheet stand under each other', await p.evaluate(() => { const l = new Set(), r = new Set(); for (const f of document.querySelectorAll('.props .field:not(.wide)')) { const i = f.querySelector('input, select'); if (!i || !i.offsetWidth) continue; const q = i.getBoundingClientRect(); l.add(Math.round(q.left)); r.add(Math.round(q.right)); } return l.size === 1 && r.size === 1; }));
  const rows = await p.locator('.props .curve-tbl tbody tr').count();
  await p.locator('.props .curve-tbl input[data-c="1-1"]').fill('76');
  await p.locator('.props .curve-tbl input[data-c="1-1"]').press('Tab'); await p.waitForTimeout(200);
  const pts = await p.locator('.props .curve-chart .cv-pt').count();
  t('pump curve editor: three rows, editable, drawn on its chart', rows === 3 && pts === 3, `${rows} rows, ${pts} points`);
  await p.locator('.props .curve-tbl input[data-c="1-1"]').fill('74'); await p.keyboard.press('Tab');
  await p.locator('.dtab', { hasText: 'Pressure map' }).click(); await p.waitForTimeout(400);
  t('the distance-time map draws', (await p.locator('.pm-pic canvas').count()) === 1);
  await p.locator('.pm-bar .seg-btn', { hasText: '3D' }).click(); await p.waitForTimeout(400);
  t('waterfall (3D) view draws', (await p.locator('.waterfall canvas').count()) === 1);
  await p.locator('.dtab', { hasText: 'Long section' }).click();
  for (const m of ['File', 'Edit', 'View', 'Model', 'Analysis', 'Results', 'Tools', 'AI', 'Help']) {
    await p.locator('.menu-btn', { hasText: new RegExp(`^${m}$`) }).click();
    const n = await p.locator('.menu-item').count();
    await p.keyboard.press('Escape'); await p.mouse.click(5, 300); await p.waitForTimeout(80);
    t(`menu ${m} opens`, n > 2, `${n} items`);
  }
  // every stage: its ribbon and each of its dock tabs
  const seen = [];
  for (let k = 0; k < 5; k++) {
    await p.locator('.stage').nth(k).click(); await p.waitForTimeout(150);
    const n = await p.locator('.dtab').count();
    for (let j = 0; j < n; j++) { await p.locator('.dtab').nth(j).click(); await p.waitForTimeout(120); }
    seen.push(`${(await p.locator('.stage.on .stage-l').textContent()).trim()}: ${await p.locator('.ribbon .rb, .ribbon .rs').count()} tools, ${n} tabs`);
  }
  t('each stage has its own tools and results tabs', seen.length === 5 && seen.every((x) => !/ 0 tools/.test(x)), seen.join(' | '));
  await p.locator('.dtab', { hasText: 'Time histories' }).first().click().catch(() => {});
  await p.locator('.statusbar .sb-btn', { hasText: /Run OK|Changed since run/ }).click().catch(() => {}); await p.waitForTimeout(150);
  t('the run log opens from the status bar', (await p.locator('.dtab.on', { hasText: 'Run log' }).count()) === 1);
  if (await p.locator('.unfold').count()) await p.locator('.unfold').click();
  for (const tab of ['Operations', 'Library', 'Explorer']) { await p.locator('.ptab', { hasText: tab }).first().click(); await p.waitForTimeout(100); }
  await p.locator('.ptab', { hasText: 'Copilot' }).click(); await p.waitForTimeout(150);
  t('dock tabs and panes open', !errs.length, errs.join(' | '));
  const dialogs = [['Analysis', 'Model Health Check'], ['Analysis', 'Run Setup'], ['Tools', 'Catalogues'], ['Tools', 'Script console'], ['View', 'Map and terrain'], ['AI', 'AI accounts'], ['Edit', 'Find element'], ['Help', 'Quick start']];
  for (const [m, item] of dialogs) {
    await p.locator('.menu-btn', { hasText: new RegExp(`^${m}$`) }).click();
    await p.locator('.menu-item', { hasText: item }).first().click();
    const open = await p.waitForSelector('.modal', { timeout: 5000 }).then(() => 1, () => 0);
    await p.keyboard.press('Escape'); await p.waitForTimeout(100);
    t(`dialog ${item}`, open > 0);
  }
  // new model wizard: four steps, then build (without the follow-up run)
  await p.locator('.menu-btn', { hasText: /^File$/ }).click();
  await p.locator('.menu-item', { hasText: 'New from a long section' }).first().click();
  for (let k = 0; k < 3; k++) { await p.getByRole('button', { name: 'Next' }).click(); await p.waitForTimeout(80); }
  await p.locator('.modal input[type=checkbox]').uncheck();
  await p.getByRole('button', { name: 'Build the model' }).click();
  await p.waitForTimeout(800);
  t('wizard builds a model', (await p.locator('.modal').count()) === 0 && (await p.locator('text=Model built by the wizard').count()) > 0);
  // daily operation on the Town example
  await p.locator('.menu-btn', { hasText: /^File$/ }).click();
  await p.locator('.menu-item', { hasText: 'Open example' }).hover();
  await p.locator('.menu-item', { hasText: 'Town supply' }).click();
  // the example runs on opening (until its vessel has swung back) and then opens the results: wait for that run, not for the
  // "Run OK" the model before it may still show, or the results would open over the page of the next step
  await p.waitForFunction(() => /Town supply/.test(document.querySelector('.statusbar')?.textContent ?? '') && /Run OK/.test(document.querySelector('.statusbar')?.textContent ?? '') && !document.querySelector('.run-screen') && /Results/.test(document.querySelector('.stage.on')?.textContent ?? ''), null, { timeout: 180000 });
  await p.waitForTimeout(500);
  await p.locator('.stage', { hasText: 'Operate' }).click();
  await p.locator('.dtab', { hasText: 'Daily operation' }).click();
  await p.getByRole('button', { name: /^Run \d+ h$/ }).click();
  await p.waitForSelector('text=Tank levels', { timeout: 60000 });
  t('daily operation runs', true);
  await p.evaluate(() => localStorage.setItem('surgespace.lang', 'ar'));
  await p.reload(); await p.waitForTimeout(2500);
  t('Arabic interface is right to left', (await p.evaluate(() => document.documentElement.dir)) === 'rtl');
  t('start page in Arabic', (await p.evaluate(() => document.querySelector('.start')?.textContent ?? '')).includes('الطيار الآلي'));
  await p.locator('.start-go').click(); await p.waitForTimeout(300); await p.waitForFunction(() => !document.querySelector('.run-screen'), null, { timeout: 60000 }); await p.waitForTimeout(1500); // the example that opens by itself has run
  t('stages in Arabic', (await p.locator('.stagebar').textContent()).includes('البناء'));
  await p.locator('.stage').nth(1).click(); await p.waitForTimeout(200);
  await p.locator('.dtab').first().click(); await p.waitForTimeout(300);
  t('the scenario manager in Arabic', (await p.locator('.scm, .sm-empty').first().textContent()).includes('سيناريو'));
  await p.locator('.dtab').nth(1).click(); await p.waitForTimeout(300);
  const arPanel = await p.evaluate(() => document.body.innerText.includes('الحالات المطلوبة لهذا النظام'));
  t('panel contents are in Arabic', arPanel);
  await p.locator('.menu-btn').nth(2).click();
  await p.locator('.menu-item').filter({ hasText: /اللغة|Language/ }).first().hover();
  await p.locator('.menu-item', { hasText: 'English' }).first().click(); await p.waitForTimeout(300);
  t('switching back to English restores the panels', (await p.evaluate(() => document.documentElement.dir)) === 'ltr' && (await p.evaluate(() => document.body.innerText.includes('Cases to run for this system'))));
  await p.locator('.stage').nth(2).click(); await p.locator('.dtab').filter({ hasText: 'Checks' }).click(); await p.waitForTimeout(500);
  const card = await p.evaluate(() => { const e = document.querySelector('.trustcard'); if (!e) return 'no card'; const r = e.getBoundingClientRect(), k = [...e.children].map((c) => c.getBoundingClientRect()); return k.every((c, i) => c.right <= r.right + 1 && (!i || c.top >= k[i - 1].bottom - 1)) && e.scrollWidth <= e.clientWidth + 1 ? '' : 'its parts stand side by side or run out of it'; });
  t('the reliability card keeps its parts under each other and inside it', !card, card);
  t('no script errors', !errs.length, errs.join(' | '));
  await b.close();
} catch (e) { t('smoke test ran', false, e.message); } finally { srv.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
