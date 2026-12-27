// Free one-year licences for students and teachers. Each person applies alone: a code goes to the e-mail address; with the
// address of a recognised university the licence starts as soon as the code is typed, any other address waits for the
// seller. Renewed the same way, from 30 days before the end.
import { ACADEMIC_FROM, ACADEMIC_SEATS, ACADEMIC_WINDOW, newLicenceCode, normaliseMachineId } from '../core';
import { addDays, bind, iso, mayUse, no, ok, stamp, str, type Ctx, type Info, type Licence, type Out } from './logic';

export interface Academic {
  email: string; name: string; role: string; university: string; field: string; note: string; machine: string;
  status: 'unconfirmed' | 'waiting' | 'active' | 'refused'; how: '' | 'email' | 'seller'; licence_id: number | null;
  created: string; confirmed: string; renewed: string; moved: string;
  pending: string; code_hash: string; code_until: number; code_tries: number;
}
export interface University { domain: string; added: string }

const EMAIL = /^[^\s@<>"'(),;:]+@([a-z0-9-]+\.)+[a-z]{2,}$/;
/** Addresses anybody can open: they never prove a university, and cannot be put on the list by mistake. */
const ANYONE = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|mail|yandex|zoho|qq|163|126|web|t-online|orange|free|laposte)\.[a-z.]+$/;
export const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1).toLowerCase();
/** .edu, .edu.sa, .ac.uk and the like belong to universities by the rules of their registries; others are on the seller's list. */
export function recognised(email: string, list: string[]): boolean {
  const d = domainOf(email);
  return /[a-z0-9-]\.edu$/.test(d) || /[a-z0-9-]\.(edu|ac)\.[a-z]{2}$/.test(d) || list.some((x) => d === x || d.endsWith(`.${x}`));
}
const digest = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
/** Six figures, all equally likely. */
const newCode = () => { const a = new Uint32Array(1); do crypto.getRandomValues(a); while (a[0] >= 4_294_000_000); return String(a[0] % 1_000_000).padStart(6, '0'); };
const CODE_MINUTES = 30, TRIES = 6;

const running = (l: Licence | null, c: Ctx) => !!l && l.status === 'active' && !!l.paid_until && l.paid_until >= iso(c.now);
/** From this day on it can be renewed. */
export const renewFrom = (l: Licence) => addDays(l.paid_until!, -(ACADEMIC_WINDOW - 1));
const due = (l: Licence | null, c: Ctx) => !l || !l.paid_until || iso(c.now) >= renewFrom(l);

/** Starts the year, or adds one to a licence that is ending. */
async function grant(a: Academic, how: 'email' | 'seller', c: Ctx): Promise<Licence> {
  const s = c.store, today = iso(c.now); let l = a.licence_id ? await s.licenceById(a.licence_id) : null;
  const who = `${a.name} · ${a.university}`.slice(0, 160);
  if (l) {
    if (due(l, c)) { const until = addDays(l.paid_until && l.paid_until >= today ? l.paid_until : addDays(today, -1), 365); await s.updateLicence(l.id, { paid_until: until, status: 'active', name: who }); a.renewed = stamp(c.now); }
    else await s.updateLicence(l.id, { status: 'active', name: who });
  } else {
    let code = newLicenceCode(); while (await s.licenceByCode(code)) code = newLicenceCode();
    a.licence_id = await s.addLicence({ code, name: who, email: a.email, plan: 'academic', seats: ACADEMIC_SEATS, paid_until: addDays(today, 364), status: 'active', created: stamp(c.now) });
  }
  l = (await s.licenceById(a.licence_id!))!;
  a.status = 'active'; a.how = how; await s.putAcademic(a);
  return l;
}

/** The licence on the computer that asks. Its owner may put a new computer in place of the one longest not seen, once in 30 days. */
async function onComputer(a: Academic, l: Licence, machine: string, info: Info, c: Ctx): Promise<Out> {
  const plain = { code: l.code, until: l.paid_until, name: l.name, state: 'active' };
  if (!machine) return ok(plain);
  const all = await c.store.machines(l.id);
  if (!all.some((m) => m.machine === machine) && all.length >= l.seats) {
    if (a.moved && a.moved.slice(0, 10) > addDays(iso(c.now), -30)) return no('in-use', `Your licence is in use on ${l.seats} computers, and one was replaced on ${a.moved.slice(0, 10)}. Another can be replaced 30 days after that.`);
    const old = [...all].sort((x, y) => x.last_checkin.localeCompare(y.last_checkin))[0];
    await c.store.dropMachine(l.id, old.machine); a.moved = stamp(c.now); await c.store.putAcademic(a);
  }
  const r = await bind(l, machine, info, c);
  return r.body.ok ? ok({ ...r.body, ...plain }) : r;
}

const YOURS = (l: Licence) => `Your licence code: ${l.code}\nIt runs to: ${l.paid_until}\nComputers: ${l.seats}\n\nOn another computer: open SurgeSpace, press the plan name at the top right, enter the code and press Activate.\n\nThe licence is for teaching, study and research, not for commercial work. From ${renewFrom(l)} you can renew it in SurgeSpace.`;

export async function academicRoute(path: string, b: Record<string, unknown>, info: Info, c: Ctx): Promise<Out> {
  const s = c.store, today = iso(c.now), email = str(b.email, 120).toLowerCase(), machine = normaliseMachineId(str(b.machine)) ?? '';
  if (!EMAIL.test(email)) return no('bad-email', 'Please check the e-mail address.');
  if (machine && !mayUse(info.version)) return no('old-version', `The academic licence needs SurgeSpace ${ACADEMIC_FROM} or newer. Please update SurgeSpace.`);
  const row = await s.academic(email), lic = row?.licence_id ? await s.licenceById(row.licence_id) : null;

  if (path === '/academic/apply') {
    const f = { name: str(b.name, 120), role: str(b.role) === 'teacher' ? 'teacher' : 'student', university: str(b.university, 160), field: str(b.field, 120), note: str(b.note, 1000), machine };
    if (!f.name || !f.university) return no('bad-request', 'Please give your name and your university.');
    if (b.agree !== true) return no('agree', 'Please confirm that you will use the licence for teaching, study or research only.');
    if (row?.status === 'refused') return no('refused', 'This application was declined. Write to support@engspace.app if you think this is a mistake.');
    if (lic?.status === 'revoked') return no('stopped', 'This academic licence was stopped. Write to support@engspace.app.');
    if ((await s.bump(`mail:${email}`, today)) > 5 || (machine && (await s.bump(`pc:${await digest(machine)}`, today)) > 10) || (c.who && (await s.bump(`net:${c.who}`, today)) > 200))
      return no('too-many', 'Too many tries today. Please try again tomorrow.');
    const a: Academic = row ?? { email, ...f, status: 'unconfirmed', how: '', licence_id: null, created: stamp(c.now), confirmed: '', renewed: '', moved: '', pending: '', code_hash: '', code_until: 0, code_tries: 0 };
    if (!c.mailTo) { // no e-mail service yet: everybody waits for the seller; a licence that runs is left as it is
      if (!due(lic, c)) return no('running', `You have a licence already: it runs to ${lic!.paid_until} and can be renewed from ${renewFrom(lic!)}. Enter your licence code to use it here.`);
      await s.putAcademic({ ...a, ...f, status: 'waiting' });
      return ok({ state: 'waiting', message: machine ? 'Your application was received. SurgeSpace unlocks by itself once it is approved.' : 'Your application was received. We will answer by e-mail.' });
    }
    if ((await s.bump('codes', today)) > (c.codesPerDay ?? 90)) return no('busy', 'Very many people applied today. Please try again tomorrow.');
    const code = newCode();
    await s.putAcademic({ ...a, pending: JSON.stringify(f), code_hash: await digest(`${email}:${code}`), code_until: c.now + CODE_MINUTES * 60_000, code_tries: 0 });
    const sent = await c.mailTo(email, `${code} is your SurgeSpace code`, `Hello ${f.name},\n\nYour code for the free academic licence of SurgeSpace: ${code}\n\nIt can be used for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this message.\n\nSurgeSpace · Engineering Workspace\nhttps://surgespace.engspace.app`);
    if (sent !== 'sent') return no('mail', 'The e-mail could not be sent. Check the address, or try again later.');
    return ok({ state: 'code', message: `We sent a code to ${email}. Type it here within ${CODE_MINUTES} minutes; look in the junk folder too.` });
  }

  if (path === '/academic/confirm') {
    const code = str(b.code, 20).replace(/\D/g, '');
    if (!row?.code_hash || row.code_until < c.now) return no('code-old', 'This code has ended. Ask for a new one.');
    if (row.code_tries >= TRIES) return no('code-tries', 'Too many wrong codes. Ask for a new one.');
    if ((await digest(`${email}:${code}`)) !== row.code_hash) { await s.putAcademic({ ...row, code_tries: row.code_tries + 1 }); return no('code-wrong', 'That is not the code we sent. Check it and try again.'); }
    if (lic?.status === 'revoked') return no('stopped', 'This academic licence was stopped. Write to support@engspace.app.');
    const f = JSON.parse(row.pending || '{}') as Partial<Academic>;
    const a: Academic = { ...row, ...f, machine: machine || f.machine || row.machine, confirmed: stamp(c.now), pending: '', code_hash: '', code_until: 0, code_tries: 0 };
    if (due(lic, c)) {
      if (!recognised(email, (await s.universities()).map((u) => u.domain))) {
        a.status = 'waiting'; await s.putAcademic(a);
        await c.mail?.(`SurgeSpace: academic licence to approve · ${a.name}`, `${a.name} · ${a.role}\n${email} (confirmed)\n${a.university}${a.field ? ` · ${a.field}` : ''}\n\n${a.note}\n\nThe address is not of a recognised university: approve or decline on the licence page.`, email);
        const more = running(lic, c) ? await onComputer(a, lic!, machine, info, c) : ok();
        return ok({ ...(more.body.ok ? more.body : {}), state: 'waiting', message: 'Your e-mail address is confirmed. We do not know this university yet, so we look at the application ourselves; ' + (machine ? 'SurgeSpace unlocks by itself once it is approved.' : 'we will answer by e-mail.') });
      }
      const again = !!lic, l = await grant(a, 'email', c);
      await c.mailTo?.(email, again ? 'Your SurgeSpace academic licence is renewed' : 'Your SurgeSpace academic licence', `Hello ${a.name},\n\n${again ? 'Your free academic licence is renewed for a year.' : 'Your free academic licence has started, with every feature of SurgeSpace.'}\n\n${YOURS(l)}\n\nTell us what helps and what is missing: Help, Tell us, in the program.\n\nSurgeSpace · Engineering Workspace`);
      const r = await onComputer(a, l, machine, info, c);
      return r.body.ok ? ok({ ...r.body, renewed: again, message: again ? `Renewed: your licence runs to ${l.paid_until}.` : `Your academic licence has started. It runs to ${l.paid_until}, with every feature.` }) : r;
    }
    a.status = 'active'; await s.putAcademic(a);
    const r = await onComputer(a, lic!, machine, info, c);
    return r.body.ok ? ok({ ...r.body, message: `Your licence runs to ${lic!.paid_until}. It can be renewed from ${renewFrom(lic!)}.` }) : r;
  }

  if (path === '/academic/status') { // asked by the computer the application came from, and answered to no other
    if (!row || !machine || row.machine !== machine) return ok({ state: 'unknown' });
    if (row.status === 'refused') return ok({ state: 'refused', message: 'Your application for an academic licence was declined. Write to support@engspace.app if you think this is a mistake.' });
    if (row.status === 'active' && running(lic, c)) return onComputer(row, lic!, machine, info, c);
    return ok({ state: row.status === 'waiting' ? 'waiting' : 'unknown' });
  }
  return no('not-found', 'Unknown address.', 404);
}

/** The seller's side: who applied, approve or decline, and the universities whose addresses are known. */
export async function academicAdmin(path: string, b: Record<string, unknown>, c: Ctx): Promise<Out> {
  const s = c.store, email = str(b.email, 120).toLowerCase();
  if (path === '/admin/academics') {
    const known = await s.universities(), names = known.map((u) => u.domain), rows = await Promise.all((await s.academics()).map(async (a) => {
      const l = a.licence_id ? await s.licenceById(a.licence_id) : null, ms = l ? await s.machines(l.id) : [];
      const { pending, code_hash, code_until, code_tries, ...open } = a; void pending; void code_hash; void code_until; void code_tries;
      return { ...open, domain: domainOf(a.email), known: recognised(a.email, names), anyone: ANYONE.test(domainOf(a.email)), code: l?.code ?? '', until: l?.paid_until ?? '', stopped: l?.status === 'revoked', computers: ms.length, seen: ms.map((m) => m.last_checkin).sort().pop() ?? '' };
    }));
    return ok({ academics: rows.sort((x, y) => Number(y.status === 'waiting') - Number(x.status === 'waiting') || y.created.localeCompare(x.created)), universities: known.sort((x, y) => x.domain.localeCompare(y.domain)) });
  }
  if (path === '/admin/academic/approve') {
    const a = await s.academic(email); if (!a) return no('bad', 'Unknown application.');
    if (b.recognise) { const d = domainOf(email); if (ANYONE.test(d)) return no('bad', `Anybody can open an address at ${d}, so it cannot stand for a university. Approve the person without it.`); await s.putUniversity({ domain: d, added: iso(c.now) }); }
    const again = !!a.licence_id, l = await grant(a, 'seller', c);
    const mail = await c.mailTo?.(email, again ? 'Your SurgeSpace academic licence is renewed' : 'Your SurgeSpace academic licence', `Hello ${a.name},\n\nYour free academic licence is approved, with every feature of SurgeSpace.${a.machine ? ' On the computer you applied from, it starts by itself: open SurgeSpace.' : ' Get SurgeSpace at https://surgespace.engspace.app/download.html, press the plan name at the top right, enter the code below and press Activate.'}\n\n${YOURS(l)}\n\nSurgeSpace · Engineering Workspace`);
    return ok({ code: l.code, until: l.paid_until, mail: mail ?? 'off' });
  }
  if (path === '/admin/academic/refuse') {
    const a = await s.academic(email); if (!a) return no('bad', 'Unknown application.');
    const l = a.licence_id ? await s.licenceById(a.licence_id) : null;
    // a renewal that is declined lets the year that was given run out
    await s.putAcademic({ ...a, status: running(l, c) ? 'active' : 'refused' });
    return ok();
  }
  if (path === '/admin/academic/university') {
    const d = str(b.domain, 120).toLowerCase().replace(/^.*@/, '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
    if (b.remove) { await s.dropUniversity(d); return ok(); }
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) return no('bad', 'Give the part after the @, such as tu-example.de.');
    if (ANYONE.test(d)) return no('bad', `Anybody can open an address at ${d}, so it cannot stand for a university.`);
    await s.putUniversity({ domain: d, added: iso(c.now) }); return ok({ domain: d });
  }
  return no('not-found', 'Unknown address.', 404);
}
