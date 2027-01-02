// The desktop app's own ways with files and paper, on the built app with the shell played by the test: saving goes
// through the Save window the first time and to the same file after that, opening keeps the file, a project opened from
// Finder arrives, and on a Mac the report is printed without the program around it.
//   npm run build:demo && node tests/ui-desktop.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { hurry } from './ui-hurry.mjs';

const port = 4397, srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 900 } }), errs = [];
  await hurry(p);
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
    window.calls = []; window.project = null;
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args, opt) => {
      const head = opt?.headers ? Object.fromEntries(Object.entries(opt.headers).map(([k, v]) => [k, decodeURIComponent(v)])) : {};
      const bytes = args instanceof Uint8Array ? args.length : 0;
      window.calls.push({ cmd, head, bytes, name: args?.name, printed: cmd === 'save_pdf' || cmd === 'print_page' ? document.querySelector('.print-host')?.shadowRoot?.textContent.length : 0 });
      if (cmd === 'save_file') { if (/surge\.json$/.test(head['x-name'])) window.project = new TextDecoder().decode(args); return head['x-path'] ?? `/Users/x/${head['x-name']}`; }
      if (cmd === 'open_project') return { path: '/Users/x/Other.surge.json', name: 'Other.surge.json', text: window.project };
      if (cmd === 'opened_files') return window.fromFinder ? [{ path: '/Users/x/Finder.surge.json', name: 'Finder.surge.json', text: window.fromFinder }] : [];
      if (cmd === 'save_pdf') return `/Users/x/${args.name}`;
      if (cmd === 'device_id') return 'a'.repeat(32);
      return null;
    } };
  });
  await p.goto(`http://localhost:${port}/`); await p.waitForSelector('.statusbar');
  await p.locator('.start .thumb-card').filter({ hasText: 'Rising main · no protection' }).click();
  await p.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('Run OK') && !document.querySelector('.run-screen'), null, { timeout: 60000 });
  const calls = (c) => p.evaluate((k) => window.calls.filter((x) => x.cmd === k), c);
  await p.keyboard.press('Control+s'); await p.waitForTimeout(500);
  let s = await calls('save_file');
  t('the first save asks where', s.length === 1 && !s[0].head['x-path'] && /\.surge\.json$/.test(s[0].head['x-name']) && s[0].bytes > 1000, JSON.stringify(s[0]?.head));
  t('and says that it was saved', /Saved: .*surge\.json/.test(await p.locator('.toast').innerText()));
  await p.keyboard.press('Control+s'); await p.waitForTimeout(400); s = await calls('save_file');
  t('the next save goes to the same file', s[1]?.head['x-path'] === `/Users/x/${s[0].head['x-name']}`);
  await p.keyboard.press('Control+Shift+S'); await p.waitForTimeout(400); s = await calls('save_file');
  t('Save as asks again', s.length === 3 && !s[2].head['x-path']);
  await p.keyboard.press('Control+o'); await p.waitForTimeout(900); await p.keyboard.press('Control+s'); await p.waitForTimeout(400); s = await calls('save_file');
  t('an opened project is saved back to its file', s[3]?.head['x-path'] === '/Users/x/Other.surge.json');
  await p.evaluate(() => { const o = JSON.parse(window.project); (o.network ?? o).name = 'From Finder'; window.fromFinder = JSON.stringify(o); window.dispatchEvent(new Event('surgespace:open')); });
  await p.waitForTimeout(900);
  t('a project opened from Finder is shown', /From Finder/.test(await p.locator('.tb-title').innerText()), await p.locator('.tb-title').innerText());
  await p.locator('.menu-btn').filter({ hasText: /^Edit$/ }).click();
  t('shortcuts are written the Mac way', (await p.locator('.menu-kbd').allInnerTexts()).includes('⌘Z')); await p.keyboard.press('Escape');
  // the report
  await p.locator('.menu-btn').filter({ hasText: /^Tools$/ }).click(); await p.locator('.menu-item').filter({ hasText: 'Licence' }).click(); await p.getByText('Start 14-day evaluation').click(); await p.waitForTimeout(700); await p.keyboard.press('Escape');
  await p.keyboard.press('F5'); await p.waitForTimeout(500); await p.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('Run OK') && !document.querySelector('.run-screen'), null, { timeout: 60000 });
  await p.locator('.stage').nth(4).click(); await p.waitForTimeout(1800);
  await p.getByRole('button', { name: 'Save as PDF' }).click(); await p.waitForTimeout(700);
  const pdf = (await calls('save_pdf'))[0];
  t('the PDF is made from the report', pdf?.printed > 3000 && /report\.pdf$/.test(pdf.name), JSON.stringify(pdf));
  t('and the report is taken off the page again', (await p.locator('.print-host').count()) === 0);
  await p.getByRole('button', { name: 'Print…' }).click(); await p.waitForTimeout(400);
  await p.emulateMedia({ media: 'print' });
  const paper = await p.evaluate(() => { const h = document.querySelector('.print-host'), v = (e) => !!e && getComputedStyle(e).display !== 'none'; const th = h.shadowRoot.querySelector('th'), g = h.shadowRoot.querySelector('.tile'); return { report: v(h), app: v(document.querySelector('#root')), th: getComputedStyle(th).backgroundColor, tile: getComputedStyle(g).borderTopWidth, body: getComputedStyle(h.shadowRoot.querySelector('.print-body')).fontSize }; });
  t('on paper: the report alone, with its style', paper.report && !paper.app && paper.th === 'rgb(238, 242, 247)' && paper.tile === '1px', JSON.stringify(paper));
  if (process.argv[2]) await p.pdf({ path: process.argv[2], format: 'A4', margin: { top: '14mm', bottom: '15mm', left: '12mm', right: '12mm' }, printBackground: true });
  await p.emulateMedia({ media: 'screen' });
  t('no script errors', errs.length === 0, errs.slice(0, 2).join(' | '));
  await b.close();
} catch (e) { t('ran to the end', false, String(e).slice(0, 300)); } finally { srv.kill(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
