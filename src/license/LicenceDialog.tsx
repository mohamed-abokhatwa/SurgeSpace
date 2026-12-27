import { useState, useSyncExternalStore } from 'react';
import { Modal } from '../ui/Modal';
import { Ic } from '../ui/Icons';
import { dayToDate } from './core';
import { AcademicPanel } from './Academic';
import { activate, askMoreTime, checkIn, DEMO, demoIssue, demoMail, getLicence, planLabel, removeLicence, requestLicence, sendFeedback, startTrial, subscribeLicence } from './licence';

export const useLicence = () => useSyncExternalStore(subscribeLicence, getLicence);

const date = (d: number | null | undefined) => (d === null || d === undefined ? 'perpetual' : dayToDate(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));
type Msg = { ok: boolean; text: string } | null;

export function LicenceDialog({ reason, academic = false, onClose }: { reason?: string; academic?: boolean; onClose: () => void }) {
  const lic = useLicence();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [copied, setCopied] = useState(false);
  const [panel, setPanel] = useState<'none' | 'more' | 'request' | 'remove' | 'academic'>(academic ? 'academic' : 'none');
  const [more, setMore] = useState({ note: '', reply: '' });
  const [req, setReq] = useState({ kind: 'personal', name: '', company: '', email: '', note: '' });
  const run = async (f: () => Promise<{ ok: boolean; message: string }>, after?: () => void) => {
    setBusy(true); setMsg(null);
    try { const r = await f(); setMsg({ ok: r.ok, text: r.message }); if (r.ok) after?.(); } finally { setBusy(false); }
  };
  const p = lic.payload;
  const licensed = lic.source === 'licence';

  return (
    <Modal title="SurgeSpace licence" label="Licence" onClose={onClose} width={700} icon={<Ic name="shield" />}>
        {reason && <div className="hint" style={{ marginTop: 10, borderStyle: 'solid', borderColor: 'var(--accent)', color: 'var(--text)' }}>{reason}</div>}

        <div className="card" style={{ marginTop: 12, boxShadow: 'none' }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div>
              <div className="small muted">Current plan</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{planLabel(lic)}</div>
            </div>
            {licensed && p && (
              <div className="small" style={{ textAlign: 'right' }}>
                <div><b>{p.n}</b></div>
                {p.p === 'academic' && <div className="muted">For teaching, study and research, not for commercial use</div>}
                <div className="muted mono">{lic.code}</div>
                <div className="muted">Until {date(p.x)}</div>
                {lic.lastCheckin && <div className="muted">Last check-in {new Date(lic.lastCheckin).toLocaleString()}</div>}
              </div>
            )}
            {lic.source === 'trial' && p && <div className="small muted" style={{ textAlign: 'right' }}>Evaluation runs to {date(p.e)}</div>}
          </div>
          {lic.notice && <div className="small" style={{ color: 'var(--bad)', marginTop: 8 }}>{lic.notice}</div>}
          <div className="row small" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <span className="muted">Machine ID</span>
            <code className="mono" style={{ userSelect: 'all' }}>{lic.machineId || '…'}</code>
            <button className="btn small ghost" onClick={() => void navigator.clipboard.writeText(lic.machineId).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {})}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </div>

        {licensed ? (
          <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            <button className="btn" disabled={busy} onClick={() => void run(async () => { const r = await checkIn(true); return !r.ok && r.message === getLicence().notice ? { ok: false, message: '' } : r; })}>Check licence now</button>
            {lic.renew && panel !== 'academic' && <button className="btn primary" onClick={() => { setMsg(null); setPanel('academic'); }}>Renew for a year</button>}
            {panel === 'remove' ? (
              <>
                <span className="small">Remove the licence from this computer? To use it on another computer, Engineering Workspace frees it on the server.</span>
                <button className="btn small" onClick={() => { setPanel('none'); void removeLicence().then(() => setMsg({ ok: true, text: 'Licence removed from this computer.' })); }}>Yes, remove</button>
                <button className="btn small ghost" onClick={() => setPanel('none')}>Cancel</button>
              </>
            ) : <button className="btn ghost" onClick={() => setPanel('remove')}>Remove from this computer</button>}
          </div>
        ) : (
          <>
            <form className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void run(() => activate(code)); }}>
              <label className="field" style={{ flex: 1, minWidth: 240 }}><span>Licence code</span>
                <input className="mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="SSL-XXXX-XXXX-XXXX" spellCheck={false} autoComplete="off" />
              </label>
              <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={busy || !code.trim()} type="submit">Activate</button>
            </form>
            <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {!lic.trialUsed && <button className="btn" disabled={busy} onClick={() => void run(startTrial)}>Start 14-day evaluation</button>}
              {lic.trialUsed && <button className="btn" onClick={() => setPanel(panel === 'more' ? 'none' : 'more')}>Ask for more evaluation time</button>}
              <button className="btn" onClick={() => { setMsg(null); setPanel(panel === 'academic' ? 'none' : 'academic'); }}>{lic.renew ? 'Renew the academic licence' : 'Student or teacher? Free for a year'}</button>
              <button className="btn ghost" onClick={() => setPanel(panel === 'request' ? 'none' : 'request')}>Request a licence</button>
            </div>
            {panel === 'more' && (
              <form className="card" style={{ boxShadow: 'none', marginTop: 10, display: 'grid', gap: 8 }} onSubmit={(e) => { e.preventDefault(); void run(() => askMoreTime(more.note, more.reply), () => setPanel('none')); }}>
                <span className="small muted">The first request adds 7 days straight away. After that, Engineering Workspace decides, and the extra days arrive in the app by themselves.</span>
                <label className="field"><span>What are you evaluating? (optional)</span><input value={more.note} onChange={(e) => setMore({ ...more, note: e.target.value })} /></label>
                <label className="field"><span>Your email, for a reply (optional)</span><input type="email" value={more.reply} onChange={(e) => setMore({ ...more, reply: e.target.value })} /></label>
                <div><button className="btn primary" disabled={busy} type="submit">Ask for more time</button></div>
              </form>
            )}
            {panel === 'request' && (
              <form className="card" style={{ boxShadow: 'none', marginTop: 10, display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }} onSubmit={(e) => { e.preventDefault(); void run(() => requestLicence(req), () => setPanel('none')); }}>
                <label className="field"><span>Asking for</span><select value={req.kind} onChange={(e) => setReq({ ...req, kind: e.target.value })}><option value="personal">Personal licence (1 computer)</option><option value="company">Company licence (several computers)</option><option value="question">A question</option></select></label>
                <label className="field"><span>Email</span><input type="email" required value={req.email} onChange={(e) => setReq({ ...req, email: e.target.value })} /></label>
                <label className="field"><span>Name</span><input required value={req.name} onChange={(e) => setReq({ ...req, name: e.target.value })} /></label>
                <label className="field"><span>Company (optional)</span><input value={req.company} onChange={(e) => setReq({ ...req, company: e.target.value })} /></label>
                <label className="field" style={{ gridColumn: '1 / -1' }}><span>Message (optional)</span><input value={req.note} onChange={(e) => setReq({ ...req, note: e.target.value })} placeholder="e.g. 3 computers, 1 year" /></label>
                <div style={{ gridColumn: '1 / -1' }}><button className="btn primary" disabled={busy} type="submit">Send request</button> <span className="small muted">Your Machine ID is included.</span></div>
              </form>
            )}
          </>
        )}
        {panel === 'academic' && (!licensed || lic.renew) && <AcademicPanel lic={lic} onDone={(text) => { setPanel('none'); setMsg({ ok: true, text }); }} />}
        {DEMO && panel === 'academic' && <div className="hint" style={{ marginTop: 10 }}>Preview build: no e-mail is sent. After “Continue”, <button className="btn small" onClick={() => setMsg({ ok: true, text: demoMail() ? `The code is ${demoMail()}` : 'Send the form first.' })}>show the code</button>.</div>}
        {msg && <div className="small" style={{ marginTop: 10, color: msg.ok ? 'var(--good)' : 'var(--bad)' }} role="status">{msg.text}</div>}

        <table className="grid" style={{ marginTop: 16 }}>
          <thead><tr><th>Feature</th><th>Free</th><th>Licence, evaluation or academic</th></tr></thead>
          <tbody>
            <tr><td>Built-in examples, map, animation, profile</td><td>✓</td><td>✓</td></tr>
            <tr><td>Your own models</td><td>Up to 25 pipes</td><td>Unlimited</td></tr>
            <tr><td>Report</td><td>Preview</td><td>Print, PDF, Word, web page</td></tr>
            <tr><td>Protection designed and compared, vessel and air valve sizing</td><td>—</td><td>✓</td></tr>
            <tr><td>Autopilot: the full surge study</td><td>—</td><td>✓</td></tr>
            <tr><td>Uncertainty (worst-case) analysis</td><td>—</td><td>✓</td></tr>
            <tr><td>Export to EPANET, Excel, CAD and GIS</td><td>—</td><td>✓</td></tr>
            <tr><td>Works offline</td><td>✓</td><td>✓ (checks in daily when online; up to 60 days offline)</td></tr>
          </tbody>
        </table>

        {DEMO && !licensed && (
          <div className="hint" style={{ marginTop: 12 }}>
            Preview build: the licence server runs inside this page. <button className="btn small" onClick={() => void demoIssue().then(setCode)}>Issue a demo licence code</button> (as you would on the admin page), then press Activate.
          </div>
        )}
    </Modal>
  );
}

const RATES = ['Not useful yet', 'Weak', 'Fair', 'Good', 'Very good'];
export function TellUsDialog({ where, onClose }: { where: string; onClose: () => void }) {
  const lic = useLicence(), acad = lic.plan === 'academic';
  const [f, setF] = useState({ message: '', detail: '', reply_to: acad ? lic.academic?.email ?? '' : '', level: acad ? 'rate' : 'info', rating: 0, missing: '', difficult: '', course: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const rate = f.level === 'rate';
  const send = () => sendFeedback(rate ? { ...f, message: f.message || `${f.rating} of 5`, level: 'info', kind: 'academic', where } : { message: f.message, detail: f.detail, reply_to: f.reply_to, level: f.level, where, ...(acad ? { kind: 'academic' } : {}) });
  const text = (k: 'missing' | 'difficult' | 'detail', label: string, rows = 2) => <label className="field"><span>{label}</span><textarea rows={rows} maxLength={1500} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ fontFamily: 'var(--sans)' }} /></label>;
  return (
    <Modal title="Tell us" onClose={onClose} width={520} cls="tell" icon={<Ic name="chat" />} onSubmit={async (e) => { e.preventDefault(); if (rate && !f.rating) { setMsg({ ok: false, text: 'Please choose from one to five.' }); return; } setBusy(true); const r = await send(); setBusy(false); setMsg({ ok: r.ok, text: r.message }); if (r.ok) setTimeout(onClose, 1400); }}>
        <span className="small muted">{acad ? 'What you write goes straight to the people who make SurgeSpace. Nothing about your models is sent.' : 'A question, an idea or a problem: it goes straight to Engineering Workspace.'}</span>
        <label className="field"><span>Type</span><select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}>{acad && <option value="rate">How is it going?</option>}<option value="info">Question or idea</option><option value="problem">Something went wrong</option></select></label>
        {rate ? <>
          <div className="field"><span id="rate-l">How useful is SurgeSpace for your course?</span>
            <div className="rates" role="radiogroup" aria-labelledby="rate-l">{RATES.map((r, i) => <button type="button" key={r} role="radio" aria-checked={f.rating === i + 1} className={f.rating === i + 1 ? 'on' : ''} title={r} onClick={() => { setF({ ...f, rating: i + 1 }); setMsg(null); }}><b>{i + 1}</b><small>{r}</small></button>)}</div></div>
          {text('missing', 'What is missing?')}{text('difficult', 'What was difficult?')}
          <label className="field"><span>Course (optional)</span><input maxLength={160} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })} /></label>
        </> : <>
          <label className="field"><span>In one line</span><input required maxLength={200} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
          {text('detail', 'Details (optional)', 4)}
        </>}
        <label className="field"><span>Your email, for a reply (optional)</span><input type="email" value={f.reply_to} onChange={(e) => setF({ ...f, reply_to: e.target.value })} /></label>
        <div className="row"><button className="btn primary" disabled={busy} type="submit">Send</button>{msg && <span className="small" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>{msg.text}</span>}</div>
    </Modal>
  );
}
