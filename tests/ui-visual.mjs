// The look, checked: every stage in light and dark, and in Arabic, photographed (saved for review; CI keeps them
// as an artifact) and checked for the faults that make an interface look broken: horizontal scrolling, a title bar
// or stage row that overflows, overlays on the drawing that cover each other, text below the contrast it needs,
// and orange used for anything but the brand and the main action.  npm run build:demo && node tests/ui-visual.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hurry } from './ui-hurry.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.SHOTS ?? join(here, '..', 'visual-shots');
mkdirSync(out, { recursive: true });
const port = 4398;
const srv = spawn('npx', ['vite', 'preview', '--outDir', 'dist-demo', '--port', String(port), '--strictPort'], { stdio: 'ignore', shell: process.platform === 'win32' });
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };

const lum = (c) => { const m = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

try {
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch();
  for (const [theme, lang, w, h] of [['light', 'en', 1440, 900], ['dark', 'en', 1440, 900], ['light', 'ar', 1440, 900], ['light', 'en', 1280, 800]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(([th, lg]) => { localStorage.setItem('surgespace.theme', th); localStorage.setItem('surgespace.lang', lg); localStorage.setItem('surgespace.tour', 'seen'); }, [theme, lang]);
    const p = await ctx.newPage();
    await hurry(p);
    const errs = [];
    p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto(`http://localhost:${port}/`);
    await p.waitForSelector('.statusbar', { timeout: 20000 });
    await p.waitForTimeout(1500);
    const tag = `${theme}-${lang}-${w}`;
    await p.screenshot({ path: join(out, `${tag}-0-start.png`) });
    await p.locator('.start-go').click();
    await p.waitForFunction(() => document.querySelector('.statusbar')?.textContent?.includes('Run OK') || document.querySelectorAll('.kpi').length > 0, null, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(800);
    const faults = [];
    for (let k = 0; k < 5; k++) {
      await p.locator('.stage').nth(k).click();
      await p.waitForTimeout(500);
      const name = (await p.locator('.stage.on .stage-l').textContent()).trim();
      await p.screenshot({ path: join(out, `${tag}-${k + 1}-${['build', 'operate', 'results', 'protect', 'report'][k]}.png`) });
      const f = await p.evaluate(() => {
        const o = [];
        if (document.documentElement.scrollWidth > innerWidth + 1) o.push('the page scrolls sideways');
        for (const sel of ['.titlebar', '.stagebar']) { const e = document.querySelector(sel); if (e && e.scrollWidth > e.clientWidth + 1) o.push(`${sel} overflows by ${e.scrollWidth - e.clientWidth} px`); }
        const boxes = ['.map-tools', '.view-tools', '.player', '.zoom-tools'].map((s) => [s, document.querySelector(s)?.getBoundingClientRect()]).filter(([, r]) => r && r.width && r.height);
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const [a, ra] = boxes[i], [c, rc] = boxes[j];
          if (ra.left < rc.right - 1 && ra.right > rc.left + 1 && ra.top < rc.bottom - 1 && ra.bottom > rc.top + 1) o.push(`${a} covers ${c}`);
        }
        return o;
      });
      faults.push(...f.map((x) => `${name}: ${x}`));
    }
    t(`${tag}: every stage lays out cleanly`, !faults.length, faults.join('; '));
    const cs = await p.evaluate(() => { const g = (v) => { const d = document.createElement('div'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }; return { text: g('--text'), muted: g('--muted'), panel: g('--panel'), bg: g('--bg'), faint: g('--faint'), select: g('--select'), bad: g('--bad'), good: g('--good') }; });
    const pairs = [['text', 'panel', 7], ['muted', 'panel', 4.5], ['muted', 'bg', 4.5], ['select', 'panel', 4.5], ['bad', 'panel', 4.5], ['good', 'panel', 4.5], ['faint', 'panel', 2.5]];
    const low = pairs.map(([a, c, min]) => [a, c, contrast(cs[a], cs[c]), min]).filter(([, , r, min]) => r < min);
    t(`${tag}: text colours have the contrast they need`, !low.length, low.map(([a, c, r, min]) => `${a} on ${c} ${r.toFixed(2)} < ${min}`).join('; '));
    // orange is for the brand and the one main action: count orange-filled elements in the workspace
    const orange = await p.evaluate(() => [...document.querySelectorAll('.app2 *')].filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false; const c = getComputedStyle(e).backgroundColor.match(/\d+/g)?.map(Number); return c && c[0] > 220 && c[1] > 80 && c[1] < 140 && c[2] < 60 && (c[3] === undefined || c[3] > 0); }).map((e) => e.className || e.tagName));
    t(`${tag}: orange fills only the main action and the active stage`, orange.length <= 3, orange.join(', '));
    t(`${tag}: no script errors`, !errs.length, errs.join(' | '));
    await ctx.close();
  }
  await b.close();
} catch (e) {
  console.log('FAIL', e.message); fail++;
} finally {
  srv.kill();
  console.log(`\n${pass} passed, ${fail} failed · screenshots in ${out}`);
  process.exit(fail ? 1 : 0);
}
