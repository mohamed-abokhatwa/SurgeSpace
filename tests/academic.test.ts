// Free licences for students and teachers: applying alone with an e-mail code, unknown universities waiting for the seller,
// two computers, the one-year end and the renewal, older versions kept out, floods held off, and what they tell us. On both
// stores, and on a database that already holds sold licences when the new tables arrive.
import { readFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import * as ed from '@noble/ed25519';
import { checkCode, features, machineIdFrom } from '../src/license/core';
import { recognised, type Academic } from '../src/license/server/academic';
import { adminRoute, appRoute, mayUse, type Ctx, type Store } from '../src/license/server/logic';
import { markAcademic } from '../src/report/mark';
import { memoryStore } from '../src/license/server/memoryStore';
import { d1Store, type D1Like } from '../licence-server/src/d1Store';
let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || info === '' ? '' : ` — ${JSON.stringify(info)}`}`); ok ? pass++ : fail++; };
const sql = (f: string) => readFileSync(`licence-server/migrations/${f}`, 'utf8');
const wrap = (db: DatabaseSync): D1Like => ({ prepare: (q) => ({ bind: (...v: unknown[]) => { const st = db.prepare(q), a = v.map((x) => (x === undefined ? null : x)) as never[]; return { first: async <T,>() => (st.get(...a) as T) ?? null, all: async <T,>() => ({ results: st.all(...a) as T[] }), run: async () => ({ meta: { last_row_id: Number(st.run(...a).lastInsertRowid) } }) }; } }) });

const sk = ed.utils.randomSecretKey(), pk = await ed.getPublicKeyAsync(sk), DAY = 86_400_000, T0 = Date.parse('2027-01-10T09:00:00Z'), d = (ms: number) => Math.floor(ms / DAY);
const [A, B, C, D] = [1, 2, 3, 4].map((k) => machineIdFrom(new Uint8Array(16).fill(k)));

t('university addresses are known by their registry', ['a@ksu.edu.sa', 'a@mit.edu', 'a@eng.cam.ac.uk', 'a@s.cu.edu.eg'].every((e) => recognised(e, [])));
t('look-alikes and open providers are not', !['a@gmail.com', 'a@edu.sa', 'a@myedu.com', 'a@ksu.edu.sa.example.com', 'a@tu-x.de', 'a@evil-tu-x.de'].some((e) => recognised(e, e === 'a@evil-tu-x.de' ? ['tu-x.de'] : [])));
t('a listed university counts with its departments', recognised('a@tu-x.de', ['tu-x.de']) && recognised('a@bau.tu-x.de', ['tu-x.de']));
t('versions compared as numbers', mayUse('3.4.0') && mayUse('3.10.0') && mayUse('4.0.0') && !mayUse('3.3.1') && !mayUse(''));
t('academic plan has every feature', features('academic').maxPipes === Infinity && features('academic').exportFiles && features('academic').uncertainty);

{ const html = '<!doctype html><html lang="en"><head><style>@page { size: A4; }</style></head><body class="x"><p>One</p></body></html>', m = markAcademic(html), ar = markAcademic(html.replace('lang="en"', 'lang="ar"'));
  t('a report is marked once, in its language', m.split('class="acad"').length === 2 && markAcademic(m) === m && m.includes('@bottom-center{content:"Academic licence – not for commercial use"') && /أكاديمية/.test(ar) && !ar.includes('Academic licence') && m.includes('<p>One</p>'));
  // the Mac takes the page rules out before it prints; one with a box inside has to go as a whole
  const rest = m.replace(/@page[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, ''), css = [...rest.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((x) => x[1]).join(''); t('no brace is left behind when the page rules go', !css.includes('@page') && css.split('{').length === css.split('}').length); }

async function suite(label: string, store: Store) {
  const box: { to: string; subject: string; text: string }[] = [], seller: string[] = [];
  const ctx = (now = T0, x: Partial<Ctx> = {}): Ctx => ({ store, privateKey: sk, now, mail: async (s) => { seller.push(s); return 'sent'; }, mailTo: async (to, subject, text) => { box.push({ to, subject, text }); return 'sent'; }, ...x });
  const L = (n: string) => `${label}: ${n}`, v = { version: '3.4.0', platform: 'Windows' }, codeOf = () => box[box.length - 1].text.match(/SurgeSpace: (\d{6})/)?.[1] ?? '';
  const form = (email: string, machine = A, more = {}) => ({ email, name: 'Huda', role: 'student', university: 'King Test University', field: 'Hydraulics', agree: true, machine, ...v, ...more });
  const go = async (p: string, b: Record<string, unknown>, c = ctx()) => (await appRoute(p, b, c)).body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const admin = async (p: string, b: Record<string, unknown> = {}, c = ctx()) => (await adminRoute(p, b, c)).body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const one = async (email: string) => ((await admin('/admin/academics')).academics as (Academic & { until: string; code: string; computers: number })[]).find((x) => x.email === email)!;

  // ── a student at a recognised university ──
  const e1 = 'huda@student.ktu.edu.sa';
  t(L('the terms have to be accepted'), (await go('/academic/apply', form(e1, A, { agree: false }))).error === 'agree');
  t(L('a wrong address is refused'), (await go('/academic/apply', form('huda@ktu'))).error === 'bad-email' && (await go('/academic/apply', form('a,b@ktu.edu.sa'))).error === 'bad-email');
  t(L('an older version is told to update'), (await go('/academic/apply', form(e1, A, { version: '3.3.1' }))).error === 'old-version');
  const a1 = await go('/academic/apply', form('Huda@Student.KTU.edu.sa'));
  t(L('a code goes to the address'), a1.state === 'code' && box.length === 1 && box[0].to === e1 && /^\d{6}$/.test(codeOf()));
  t(L('the code is not in the answer, nor on the licence page'), !JSON.stringify(a1).includes(codeOf()) && !/code_hash|pending/.test(JSON.stringify(await admin('/admin/academics'))));
  const wrong = codeOf() === '111111' ? '222222' : '111111';
  t(L('a wrong code is refused'), (await go('/academic/confirm', { email: e1, code: wrong, machine: A, ...v })).error === 'code-wrong');
  t(L('a code ends after 30 minutes'), (await go('/academic/confirm', { email: e1, code: codeOf(), machine: A, ...v }, ctx(T0 + 31 * 60_000))).error === 'code-old');
  const right = codeOf(), c1 = await go('/academic/confirm', { email: e1, code: ` ${right.slice(0, 3)} ${right.slice(3)} `, machine: A, ...v });
  const k1 = await checkCode(String(c1.key), pk, A, d(T0));
  t(L('the right code starts the year on this computer'), c1.ok && c1.state === 'active' && c1.until === '2028-01-09' && k1.ok && k1.payload.p === 'academic' && k1.payload.x === d(T0) + 364, c1);
  t(L('the licence code follows by e-mail'), box[box.length - 1].text.includes(String(c1.code)));
  t(L('a code works once'), (await go('/academic/confirm', { email: e1, code: right, machine: B, ...v })).error === 'code-old');
  t(L('the application came from the daily check-in too'), (await go('/checkin', { code: c1.code, machine: A, ...v })).state === 'active');

  // ── two computers, and a new one in place of an old one ──
  t(L('older versions cannot use the licence code'), (await go('/activate', { code: c1.code, machine: B, version: '3.3.1' })).error === 'old-version');
  t(L('the second computer takes the licence code'), (await go('/activate', { code: c1.code, machine: B, ...v }, ctx(T0 + DAY))).ok === true);
  const third = await go('/activate', { code: c1.code, machine: C, ...v });
  t(L('a third one is told what to do'), third.error === 'in-use' && /Apply again/.test(third.message));
  await go('/academic/apply', form(e1, C), ctx(T0 + 2 * DAY));
  const m3 = await go('/academic/confirm', { email: e1, code: codeOf(), machine: C, ...v }, ctx(T0 + 2 * DAY));
  t(L('its owner puts it in place of the one longest not seen'), m3.ok && m3.until === '2028-01-09' && (await go('/checkin', { code: c1.code, machine: A, ...v })).state === 'freed' && (await go('/checkin', { code: c1.code, machine: B, ...v }, ctx(T0 + 2 * DAY))).state === 'active', m3);
  await go('/academic/apply', form(e1, D), ctx(T0 + 3 * DAY));
  t(L('but not again within 30 days'), (await go('/academic/confirm', { email: e1, code: codeOf(), machine: D, ...v }, ctx(T0 + 3 * DAY))).error === 'in-use');
  t(L('applying early does not lengthen the year'), (await one(e1)).until === '2028-01-09');

  // ── the renewal ──
  const at = (iso: string) => Date.parse(`${iso}T10:00:00Z`);
  await go('/academic/apply', form(e1, C, { role: 'teacher' }), ctx(at('2027-12-10')));
  const early = await go('/academic/confirm', { email: e1, code: codeOf(), machine: C, ...v }, ctx(at('2027-12-10')));
  t(L('31 days before the end it cannot be renewed yet'), early.until === '2028-01-09' && /from 2027-12-11/.test(early.message), early);
  await go('/academic/apply', form(e1, C, { role: 'teacher' }), ctx(at('2027-12-11')));
  const ren = await go('/academic/confirm', { email: e1, code: codeOf(), machine: C, ...v }, ctx(at('2027-12-11')));
  t(L('from 30 days before the end it gets one more year, with no day lost'), ren.renewed === true && ren.until === '2029-01-08' && ren.code === c1.code, ren);
  t(L('what was typed at the renewal is kept'), (await one(e1)).role === 'teacher');
  t(L('an ended licence stops'), (await go('/activate', { code: c1.code, machine: C, ...v }, ctx(at('2029-01-09')))).error === 'expired');
  await go('/academic/apply', form(e1, C), ctx(at('2029-03-01')));
  t(L('and a late renewal counts from its day'), (await go('/academic/confirm', { email: e1, code: codeOf(), machine: C, ...v }, ctx(at('2029-03-01')))).until === '2030-02-28');

  // ── a university that is not known yet ──
  const e2 = 'jan@tu-test.de'; await go('/academic/apply', form(e2, D, { name: 'Jan', university: 'TU Test' }));
  const w = await go('/academic/confirm', { email: e2, code: codeOf(), machine: D, ...v });
  t(L('an unknown university waits for the seller, who is told'), w.state === 'waiting' && !w.key && seller.some((s) => /to approve · Jan/.test(s)));
  t(L('waiting is told to that computer only'), (await go('/academic/status', { email: e2, machine: D, ...v })).state === 'waiting' && (await go('/academic/status', { email: e2, machine: A, ...v })).state === 'unknown');
  t(L('it stands first on the licence page'), (await admin('/admin/academics')).academics[0].email === e2);
  const ap = await admin('/admin/academic/approve', { email: e2, recognise: true });
  const st = await go('/academic/status', { email: e2, machine: D, ...v });
  t(L('once approved the computer unlocks by itself'), ap.ok && st.state === 'active' && (await checkCode(String(st.key), pk, D, d(T0))).ok && st.code === ap.code);
  t(L('the person gets the licence code by e-mail'), box.some((m) => m.to === e2 && m.text.includes(ap.code)));
  await go('/academic/apply', form('eva@bau.tu-test.de', B, { name: 'Eva' }));
  t(L('the next one from there does not wait'), (await go('/academic/confirm', { email: 'eva@bau.tu-test.de', code: codeOf(), machine: B, ...v })).state === 'active');
  await go('/academic/apply', form('x@gmail.com', C)); await go('/academic/confirm', { email: 'x@gmail.com', code: codeOf(), machine: C, ...v });
  t(L('an open provider cannot be made a university'), (await admin('/admin/academic/approve', { email: 'x@gmail.com', recognise: true })).ok === false && (await admin('/admin/academic/university', { domain: 'Hotmail.com' })).ok === false);
  await admin('/admin/academic/refuse', { email: 'x@gmail.com' });
  t(L('declined: told, and not asked again'), (await go('/academic/status', { email: 'x@gmail.com', machine: C, ...v })).state === 'refused' && (await go('/academic/apply', form('x@gmail.com', C))).error === 'refused');
  await admin('/admin/academic/university', { domain: 'https://www.uni-z.ch/en' });
  t(L('universities can be added and removed by hand'), (await admin('/admin/academics')).universities.some((u: { domain: string }) => u.domain === 'uni-z.ch') && (await admin('/admin/academic/university', { domain: 'uni-z.ch', remove: true })).ok && !(await admin('/admin/academics')).universities.some((u: { domain: string }) => u.domain === 'uni-z.ch'));

  // ── stopped by the seller ──
  const id = ((await admin('/admin/licences')).licences as { id: number; code: string; plan: string }[]).find((l) => l.code === ap.code)!;
  await admin('/admin/revoke', { id: id.id });
  t(L('a stopped licence ends at the check-in and cannot be applied for again'), id.plan === 'academic' && (await go('/checkin', { code: ap.code, machine: D, ...v })).state === 'revoked' && (await go('/academic/apply', form(e2, D))).error === 'stopped');

  // ── limits ──
  for (let k = 0; k < 5; k++) await go('/academic/apply', form('many@ktu.edu.sa', ''), ctx(T0 + 9 * DAY));
  t(L('five codes a day for one address'), (await go('/academic/apply', form('many@ktu.edu.sa', ''), ctx(T0 + 9 * DAY))).error === 'too-many' && (await go('/academic/apply', form('many@ktu.edu.sa', ''), ctx(T0 + 10 * DAY))).state === 'code');
  for (let k = 0; k < 6; k++) await go('/academic/confirm', { email: 'many@ktu.edu.sa', code: codeOf() === '000000' ? '1' : '000000' }, ctx(T0 + 10 * DAY));
  t(L('six wrong codes end it, even for the right one'), (await go('/academic/confirm', { email: 'many@ktu.edu.sa', code: codeOf() }, ctx(T0 + 10 * DAY))).error === 'code-tries');
  await go('/academic/apply', form('p@ktu.edu.sa', ''), ctx(T0 + 11 * DAY, { codesPerDay: 1 }));
  t(L('the e-mail service is not run dry'), (await go('/academic/apply', form('q@ktu.edu.sa', ''), ctx(T0 + 11 * DAY, { codesPerDay: 1 }))).error === 'busy');
  t(L('an e-mail that fails is told'), (await go('/academic/apply', form('r@ktu.edu.sa', ''), ctx(T0 + 12 * DAY, { mailTo: async () => 'failed' }))).error === 'mail');

  // ── from the website, and without an e-mail service ──
  await go('/academic/apply', { ...form('web@ktu.edu.sa', ''), version: '' }, ctx(T0 + 13 * DAY));
  const web = await go('/academic/confirm', { email: 'web@ktu.edu.sa', code: codeOf() }, ctx(T0 + 13 * DAY));
  t(L('on the website the licence code is shown instead'), web.ok && !web.key && /^SSL-/.test(web.code) && (await one('web@ktu.edu.sa')).computers === 0);
  const off = { mailTo: undefined }, o = await go('/academic/apply', form('late@ktu.edu.sa', C), ctx(T0 + 14 * DAY, off));
  t(L('without an e-mail service everybody waits for the seller'), o.state === 'waiting' && (await one('late@ktu.edu.sa')).confirmed === '');
  await admin('/admin/academic/approve', { email: 'late@ktu.edu.sa' }, ctx(T0 + 14 * DAY, off));
  t(L('and unlocks after the approval'), (await go('/academic/status', { email: 'late@ktu.edu.sa', machine: C, ...v }, ctx(T0 + 15 * DAY, off))).state === 'active');

  // ── feedback ──
  await go('/feedback', { kind: 'academic', rating: 4, course: 'Hydraulics 2', missing: 'More exercises', difficult: 'Pump inertia', build: '3.4.0', where: 'results' });
  const fb = (await admin('/admin/feedback')).feedback[0];
  t(L('feedback keeps the rating, the course, what is missing and what was difficult'), fb.kind === 'academic' && fb.rating === 4 && fb.course === 'Hydraulics 2' && fb.missing === 'More exercises' && fb.difficult === 'Pump inertia' && fb.message === '4 of 5');
  await go('/feedback', { message: 'hello', level: 'info' });
  t(L('messages of older versions arrive as before'), (await admin('/admin/feedback')).feedback[0].message === 'hello' && (await go('/feedback', { rating: 0 })).ok === false);
}
await suite('memory', memoryStore());
const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); db.exec(sql('0001_init.sql'));
// what the live database holds today
db.exec(`INSERT INTO licences (code,name,plan,seats,paid_until,created) VALUES ('SSL-OLD1','Delta','personal',1,'2027-11-02','2026-11-03'),('SSL-OLD2','Utility','company',5,NULL,'2026-11-04');
  INSERT INTO machines (licence_id,machine,first_seen,last_checkin) VALUES (1,'M1','x','y'),(2,'M2','x','y'); INSERT INTO feedback (at,level,message) VALUES ('2026-11-05','info','before');`);
db.exec(sql('0002_academic.sql'));
const live = d1Store(wrap(db)), ls = await live.licences();
t('the licences that were sold, their computers and messages are untouched by the new tables', ls.length === 2 && ls[0].plan === 'personal' && ls[1].plan === 'company' && ls[1].seats === 5 && (await live.machines(1)).length === 1 && (await live.machines(2)).length === 1 && (await live.feedback())[0].message === 'before' && !('kind' in ls[0]));
await suite('database', live);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
