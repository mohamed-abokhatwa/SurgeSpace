// The free academic licence as a student meets it (demo build: the licence rules run in the page, the code is shown instead
// of mailed): applying from the start page, a wrong and the right code, the line on the reports, the question after five
// runs and the feedback form, the renewal a month before the end, an unknown university that waits, and the Arabic form.
//   npm run build:demo && node tests/ui-academic.mjs        (SHOTS=folder keeps pictures)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { hurry } from './ui-hurry.mjs';
const port = 4397, srv = spawn('npx', ['vite', 'preview', '--outDir', process.env.OUT ?? 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: process.platform !== 'win32', shell: process.platform === 'win32' });
let pass = 0, fail = 0; const t = (n, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || !info ? '' : ` — ${info}`}`); ok ? pass++ : fail++; };
const iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1440, height: 900 } }), errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.setDefaultTimeout(15000);
  await hurry(p);
  const shot = async (n) => { if (process.env.SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } };
  const srvData = (f) => p.evaluate(`(() => { const s = JSON.parse(localStorage.getItem('surgespace.demoServer')), d = s.data; (${f})(d); localStorage.setItem('surgespace.demoServer', JSON.stringify(s)); return d; })()`);
  const code = async () => { await p.getByRole('button', { name: 'show the code' }).click(); return (await p.locator('.modal').innerText()).match(/The code is (\d{6})/)[1]; };
  const badge = () => p.locator('.plan-badge').innerText(), quiet = () => p.waitForFunction(() => !document.querySelector('.run-screen'), null, { timeout: 180000 });
  await p.goto(`http://localhost:${port}/`); await p.waitForSelector('.start'); await shot('ac-start');
  await p.locator('.start-side').getByRole('button', { name: /Student or teacher/ }).click();
  const m = p.locator('.modal'); await m.waitFor(); await shot('ac-form');
  t('the start page opens the form', await m.getByLabel('University e-mail').isVisible());
  t('the terms have to be ticked first', await m.getByRole('button', { name: 'Continue' }).isDisabled());
  const fill = async (email, uni) => { await m.getByLabel('University e-mail').fill(email); await m.getByLabel('Name', { exact: true }).fill('Huda Student'); await m.getByLabel('University', { exact: true }).fill(uni); await m.getByRole('checkbox').check(); await m.getByRole('button', { name: 'Continue' }).click(); await m.getByLabel('Code', { exact: true }).waitFor(); };
  await fill('huda@student.test.edu.sa', 'Test University');
  const c = await code(); await m.getByLabel('Code', { exact: true }).fill(c === '111111' ? '222222' : '111111'); await m.getByRole('button', { name: 'Start my licence' }).click();
  await m.getByText('That is not the code we sent').waitFor(); t('a wrong code is told', true); await shot('ac-code');
  await m.getByLabel('Code', { exact: true }).fill(c); await m.getByRole('button', { name: 'Start my licence' }).click(); await m.getByText('Your academic licence has started').waitFor(); await shot('ac-done');
  t('the licence shows its person, its end and its terms', /Huda Student · Test University/.test(await m.innerText()) && /not for commercial use/.test(await m.innerText()));
  await p.keyboard.press('Escape');
  await p.locator('.start-go').click(); await quiet(); await p.waitForTimeout(800);
  t('the plan stands at the top', (await badge()) === 'Academic', await badge());
  for (let k = 0; k < 5; k++) { if (k === 4) t('nothing is asked before the fifth run', (await p.locator('.ask').count()) === 0); await p.getByRole('button', { name: 'Run surge' }).first().click(); await p.waitForTimeout(500); await quiet(); await p.waitForTimeout(1200); }
  await p.locator('.ask').waitFor(); t('after the fifth run it asks how it is going', true); await shot('ac-ask');
  await p.locator('.ask').getByRole('button', { name: 'Tell us' }).click(); await m.getByRole('radio', { name: /Good/ }).first().waitFor();
  await m.getByRole('button', { name: 'Send' }).click(); t('a rating is needed', await m.getByText('Please choose from one to five').isVisible());
  await m.locator('.rates button').nth(3).click(); await m.getByLabel('What is missing?').fill('More exercises'); await m.getByLabel('Course (optional)').fill('Hydraulics 2'); await shot('ac-rate'); await m.getByRole('button', { name: 'Send' }).click(); await m.waitFor({ state: 'detached' });
  const fb = (await srvData('() => {}')).feedback[0]; t('the feedback arrives with its parts', fb.rating === 4 && fb.missing === 'More exercises' && fb.course === 'Hydraulics 2' && fb.kind === 'academic' && fb.reply_to === 'huda@student.test.edu.sa', JSON.stringify(fb));
  t('it is not asked again', (await p.locator('.ask').count()) === 0);
  await p.locator('.stage', { hasText: 'Report' }).click(); await p.locator('.rst iframe').waitFor(); await p.waitForTimeout(1500);
  const doc = await p.locator('.rst iframe').getAttribute('srcdoc'); t('the report carries the line, on the screen and on every page', doc.includes('<div class="acad">Academic licence – not for commercial use</div>') && doc.includes('@bottom-center')); await shot('ac-report');
  const [w] = await Promise.all([p.waitForEvent('download'), p.locator('.rst-side').getByRole('button', { name: 'Word', exact: true }).click()]); const word = (await import('node:fs')).readFileSync(await w.path(), 'utf8');
  t('and so does the foot of the Word file, once', word.split('Academic licence – not for commercial use').length === 2 && /<w:ftr[\s\S]*Academic licence – not for commercial use[\s\S]*<\/w:ftr>/.test(word), String(word.split('Academic licence').length));
  // a month before the end
  await srvData(`(d) => { d.licences[0].paid_until = '${iso(12)}'; }`);
  await p.locator('.plan-badge').click(); await m.getByRole('button', { name: 'Check licence now' }).click(); await m.getByRole('button', { name: 'Renew for a year' }).waitFor(); await shot('ac-renew');
  t('a month before the end the days are shown', /Academic · 13 days left/.test(await badge()), await badge());
  await m.getByRole('button', { name: 'Renew for a year' }).click(); await fill('huda@student.test.edu.sa', 'Test University');
  await m.getByLabel('Code', { exact: true }).fill(await code()); await m.getByRole('button', { name: 'Renew', exact: true }).click(); await m.getByText(/Renewed: your licence runs to/).waitFor();
  t('the renewal adds a year to the end', (await srvData('() => {}')).licences[0].paid_until === iso(12 + 365), JSON.stringify((await srvData('() => {}')).licences[0]));
  await p.keyboard.press('Escape'); await p.locator('.ask').waitFor(); t('and it asks once more', /another year/.test(await p.locator('.ask').innerText())); await p.locator('.ask').getByRole('button', { name: 'Not now' }).click(); t('which can be put away', (await p.locator('.ask').count()) === 0);
  // an ended licence, and a university nobody knows yet
  await srvData(`(d) => { d.licences[0].paid_until = '${iso(-2)}'; }`); await p.locator('.plan-badge').click(); await m.getByRole('button', { name: 'Check licence now' }).click(); await m.getByText('Your academic licence has ended').first().waitFor(); await shot('ac-ended');
  t('after the end the Free plan goes on and it can be renewed', (await badge()) === 'Free' && await m.getByRole('button', { name: 'Renew the academic licence' }).isVisible());
  await p.evaluate(() => { for (const k of ['code', 'key', 'academic', 'checked']) localStorage.removeItem(`surgespace.${k}`); }); await p.reload(); await p.waitForSelector('.start');
  await p.locator('.start-side').getByRole('button', { name: /Student or teacher/ }).click(); await fill('jan@tu-somewhere.de', 'TU Somewhere'); await m.getByLabel('Code', { exact: true }).fill(await code()); await m.getByRole('button', { name: 'Start my licence' }).click(); await m.getByText('Your application is being looked at').waitFor(); await shot('ac-wait');
  t('an unknown university waits', true); await srvData("(d) => { const a = d.academics.find((x) => x.email === 'jan@tu-somewhere.de'); d.licences.push({ ...d.licences[0], id: 99, code: 'SSL-TEST', name: 'Jan', email: a.email, paid_until: '" + iso(364) + "' }); a.status = 'active'; a.licence_id = 99; }");
  await p.reload(); await p.waitForFunction(() => /Academic/.test(document.querySelector('.start-side')?.textContent ?? '')); t('once approved the program unlocks by itself at the next start', true);
  await p.evaluate(() => { localStorage.setItem('surgespace.lang', 'ar'); for (const k of ['code', 'key', 'academic', 'checked']) localStorage.removeItem(`surgespace.${k}`); }); await p.reload(); await p.waitForSelector('.start'); await p.waitForTimeout(1500); await p.locator('.start-side .linkbtn').first().click(); await p.waitForTimeout(800); await shot('ac-ar');
  const ar = await m.locator('.acad-card').innerText(); t('the form in Arabic', /طالب/.test(ar) && /البريد الجامعي/.test(ar) && !/[A-Za-z]{4}/.test(ar), ar.slice(0, 200));
  t('no page errors', !errs.length, errs.join(' | ')); await b.close();
} catch (e) { t('the walk went through', false, String(e.message).split('\n').slice(0, 4).join(' ')); }
console.log(`\n${pass} passed, ${fail} failed`); try { process.kill(process.platform === 'win32' ? srv.pid : -srv.pid); } catch { /* gone */ } process.exit(fail ? 1 : 0);
