// The free academic licence in the program: applying (form, code from the e-mail, done), waiting for an approval, renewing,
// and the small card that asks once how it is going.
import { useEffect, useState } from 'react';
import { ACADEMIC_NOTE } from './core';
import { applyAcademic, checkIn, confirmAcademic, type LicenceState } from './licence';
import { askNow, answered, subscribeAsk } from './ask';

export function AcademicPanel({ lic, onDone }: { lic: LicenceState; onDone: (text: string) => void }) {
  const [f, setF] = useState({ name: '', email: lic.academic?.email ?? '', role: 'student', university: '', field: '', agree: false });
  const [step, setStep] = useState<'form' | 'code'>('form'), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (go: () => Promise<{ ok: boolean; message: string; state?: string }>, next: (state?: string, text?: string) => void) => {
    setBusy(true); setMsg(null);
    try { const r = await go(); setMsg({ ok: r.ok, text: r.message }); if (r.ok) next(r.state, r.message); } finally { setBusy(false); }
  };
  const apply = () => run(() => applyAcademic(f), (s) => { if (s === 'code') { setCode(''); setStep('code'); } });
  if (lic.academic?.waiting && step === 'form' && !lic.renew) return (
    <div className="card acad-card"><b>Your application is being looked at</b>
      <span className="small muted">{lic.academic.email} · SurgeSpace unlocks by itself once it is approved.</span>
      <div className="row"><button className="btn small" disabled={busy} onClick={() => void run(() => checkIn(true), (_, t) => { if (t) setMsg({ ok: true, text: t }); })}>Check now</button></div>
      {msg && <span className="small" role="status">{msg.text}</span>}</div>);
  if (step === 'code') return (
    <form className="card acad-card" onSubmit={(e) => { e.preventDefault(); void run(() => confirmAcademic(f.email, code), (s, t) => { if (s === 'waiting') setStep('form'); else onDone(t ?? ''); }); }}>
      <b>Type the code from the e-mail</b>
      <span className="small muted">Sent to {f.email}. Look in the junk folder too.</span>
      <div className="row acad-code"><input aria-label="Code" className="mono" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" />
        <button className="btn primary" type="submit" disabled={busy || code.replace(/\D/g, '').length !== 6}>{lic.renew ? 'Renew' : 'Start my licence'}</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => void apply()}>Send a new code</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={() => { setMsg(null); setStep('form'); }}>Back</button></div>
      {msg && <span className="small" role="status" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>{msg.text}</span>}
    </form>);
  return (
    <form className="card acad-card" onSubmit={(e) => { e.preventDefault(); void apply(); }}>
      <b>{lic.renew ? 'Renew the academic licence for a year' : 'Free for students and teachers, for one year'}</b>
      <span className="small muted">{lic.renew ? 'If you still study or teach, send the form again: a code goes to your e-mail address.' : `Every feature, on two computers, and it can be renewed. Reports carry the line “${ACADEMIC_NOTE}”.`}</span>
      <div className="acad-grid">
        <label className="field"><span>I am a</span><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="student">Student</option><option value="teacher">Teacher or professor</option></select></label>
        <label className="field"><span>University e-mail</span><input type="email" required maxLength={120} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@university.edu" /></label>
        <label className="field"><span>Name</span><input required maxLength={120} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span>University</span><input required maxLength={160} value={f.university} onChange={(e) => setF({ ...f, university: e.target.value })} /></label>
        <label className="field wide"><span>Course or field (optional)</span><input maxLength={120} value={f.field} onChange={(e) => setF({ ...f, field: e.target.value })} /></label>
      </div>
      <label className="row small acad-agree"><input type="checkbox" checked={f.agree} onChange={(e) => setF({ ...f, agree: e.target.checked })} /> <span>I use it for teaching, study or research only, not for commercial work.</span></label>
      <div className="row"><button className="btn primary" type="submit" disabled={busy || !f.agree}>{busy ? 'Sending…' : 'Continue'}</button>
        <span className="small muted">With another address it works too; we then look at the application ourselves.</span></div>
      {msg && <span className="small" role="status" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>{msg.text}</span>}
    </form>);
}

/** Asked once after some runs, and once after a renewal; it can always be put away. */
export function AcademicAsk({ onTell }: { onTell: () => void }) {
  const [why, setWhy] = useState(askNow());
  useEffect(() => subscribeAsk(() => setWhy(askNow())), []);
  if (!why) return null;
  return (
    <div className="ask card" role="complementary" aria-label="Feedback">
      <b>{why === 'renewed' ? 'Welcome to another year' : 'How is SurgeSpace working for you?'}</b>
      <span className="small muted">Two minutes from you decide what we improve for students and teachers.</span>
      <div className="row"><button className="btn primary small" onClick={() => { answered(); onTell(); }}>Tell us</button><button className="btn ghost small" onClick={answered}>Not now</button></div>
    </div>);
}

/** Reminds once a day, from a month before the end of an academic licence. */
export function RenewNote({ lic }: { lic: LicenceState }) {
  const due = !!lic.renew && !lic.checking, left = lic.daysLeft;
  useEffect(() => {
    if (!due) return; const day = new Date().toDateString();
    try { if (localStorage.getItem('surgespace.renewNote') === day) return; localStorage.setItem('surgespace.renewNote', day); } catch { return; }
    window.dispatchEvent(new CustomEvent('surgespace-toast', { detail: [left ? `Your academic licence ends in ${left} day${left === 1 ? '' : 's'}. Press “Academic” at the top right to renew it for a year.` : 'Your academic licence has ended. Your projects stay; press “Free” at the top right to renew it.'] }));
  }, [due]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
