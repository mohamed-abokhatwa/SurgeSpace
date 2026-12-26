// Autopilot: the engineer drops the documents and describes the system in any language; the app reads them, asks
// only what blocks the model, builds and verifies it, runs every credible case, designs and ranks the protection,
// and writes the report in the language of the description. The engineer watches, answers, and judges the result.
import { LimitField, MarginField } from './LimitField';
import { RECOMMENDED_MIN_PRESSURE } from '../engine/types';
import { BeforeAfter, lineEnds } from './BeforeAfter';
import { studyQuality } from '../app/autopilot/quality';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAI, activeConfig } from '../ai/accounts';
import { readDocument, ruleEvidence, type IntakeDoc } from '../app/intake';
import { runAutopilot, STAGES, detectLanguage, type AutopilotDeps, type AutopilotState, type Question, type Stage } from '../app/autopilot/pipeline';
import { ClosingTable } from './ClosingTable';
import { governingRun, type Rates } from '../app/autopilot/protect';
import type { ScenarioResult } from '../app/autopilot/scenarios';
import { autopilotProject } from '../app/autopilot/project';
import { autopilotReport, toWordDoc } from '../report/autopilotReport';
import { buildReport } from '../report/report';
import type { Check } from '../engine/analysis';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import { call, runStudy, verifyRun } from './client';
import { download } from './util';
import { Ic } from './Icons';
import { RatesEditor } from './RatesEditor';
import { tr } from '../app/i18n';

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.bmp,.xlsx,.xlsm,.xls,.csv,.tsv,.dxf,.dwg,.txt,.md';
const f0 = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en') : '–');
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');

export interface AutopilotSetup { name: string; narrative: string; docs: IntakeDoc[]; rates: Rates; /** Lowest pressure allowed; blank: from the description, else the recommended value. */ minPressure?: number; /** Margin above it, m. */ pressureMargin?: number }

export function AutopilotWorkspace({ setup, setSetup, onClose, onOpenAccounts, onOpen }: {
  setup: AutopilotSetup;
  setSetup: (f: (s: AutopilotSetup) => AutopilotSetup) => void;
  onClose: () => void;
  onOpenAccounts: () => void;
  /** Open the result as the project (the recommended design with every case). */
  onOpen: (net: Network, notes: string[]) => void;
}) {
  const ai = useAI();
  const hasAI = ai.accounts.length > 0 && ai.consent;
  const [S, setS] = useState<AutopilotState | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[] | null>(null);
  const answer = useRef<((a: Record<string, string | number>) => void) | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [view, setView] = useState<'summary' | 'report' | 'log'>('summary');
  const set = (p: Partial<AutopilotSetup>) => setSetup((s) => ({ ...s, ...p }));

  const addFiles = async (files: FileList | File[]) => {
    setErr(null);
    for (const f of Array.from(files)) {
      setBusy(`${tr('Opening')} ${f.name}…`);
      try { const d = await readDocument(f, (m) => setBusy(m)); setSetup((s) => ({ ...s, docs: [...s.docs, d] })); }
      catch (e) { setErr(`${f.name}: ${(e as Error).message}`); }
    }
    setBusy(null);
  };

  const studyDeps = (rates: Partial<Rates>): Pick<AutopilotDeps, 'study' | 'report'> => ({
    study: async (net, r, onProgress) => runStudy(net, { rates: r ?? rates, onMessage: onProgress }),
    report: async (st) => {
      let detailed: string | undefined;
      const g = st.study && st.scenarios ? governingRun(st.study, st.scenarios) : null;
      if (g) {
        try {
          const o = await call<{ result: TransientResult; checks: Check[] }>({ type: 'run', net: g }, (m) => setBusy(`${tr('Detailed run of the recommended design')} · ${m}`));
          const trust = await verifyRun(g, o.result).catch(() => null);
          detailed = buildReport(g, o.result, o.checks, { trust, version: __APP_VERSION__, lang: st.brief?.language === 'ar' ? 'ar' : 'en' });
        } catch { /* the summary report is still written */ }
      }
      return autopilotReport(st, { version: __APP_VERSION__, detailedHtml: detailed, currency: rates.currency });
    },
  });

  const start = async () => {
    setErr(null); setView('summary');
    const ac = new AbortController(); abort.current = ac;
    let aiDeps: AutopilotDeps['ai'];
    if (hasAI) {
      const cfg = await activeConfig();
      if (cfg) {
        const { briefAI, extractDoc } = await import('../ai/intakeAI');
        aiDeps = { brief: (n) => briefAI(cfg, n, ac.signal), extract: (d, ctx, onPage) => extractDoc(cfg, d, ctx, (m) => { onPage(m); setBusy(`${tr('AI is reading')} ${d.name} · ${m}`); }, ac.signal) };
      }
    }
    setRunning(true);
    try {
      await runAutopilot({ name: setup.name, narrative: setup.narrative, docs: setup.docs, rates: setup.rates, minPressure: setup.minPressure, pressureMargin: setup.pressureMargin }, {
        ai: aiDeps,
        ask: (qs) => new Promise((res) => { setQuestions(qs); answer.current = (a) => { setQuestions(null); answer.current = null; res(a); }; }),
        ...studyDeps(setup.rates),
        signal: ac.signal,
      }, (s) => { setS(s); setBusy(s.log[s.log.length - 1]?.text ?? null); });
    } finally { setRunning(false); setBusy(null); abort.current = null; }
  };
  const stop = () => { abort.current?.abort(); answer.current?.({}); };

  /** Different unit rates: the cases are not changed; the protection is designed and ranked again, and the report rewritten. */
  const rerank = async () => {
    if (!S?.built) return;
    setRunning(true); setErr(null);
    try {
      const d = studyDeps(setup.rates);
      const r = await d.study(S.built.net, setup.rates, (m) => setBusy(m));
      let next: AutopilotState = { ...S, scenarios: r.scenarios, study: r.study, stage: 'report', log: [...S.log, { t: Date.now(), stage: 'protect', text: `Protection designed again with the new unit rates: ${r.study.best?.name ?? 'no option passes every case'}.`, kind: 'decide' }] };
      setS(next);
      const html = await d.report(next);
      next = { ...next, stage: 'done', report: { html, language: next.brief?.language ?? 'en' } };
      setS(next);
    } catch (e) { setErr((e as Error).message); } finally { setRunning(false); setBusy(null); }
  };

  const done = S?.stage === 'done' && !S.error;
  const phase: 'setup' | 'run' | 'judge' = done ? 'judge' : S && (running || S.error) ? 'run' : 'setup';
  const fileBase = setup.name.replace(/[^\w؀-ۿ-]+/g, '_') || 'Autopilot';

  return (
    <div className="intake autopilot" role="dialog" aria-label={tr('Autopilot')}>
      <header className="intake-head">
        <div className="intake-title"><Ic name="ai" size={18} /><b>{tr('Autopilot')}</b><input className="intake-name" value={setup.name} disabled={running} onChange={(e) => set({ name: e.target.value })} aria-label={tr('Project name')} /></div>
        <nav className="intake-steps" aria-label={tr('Progress')}>
          {STAGES.map(([s, l], i) => { const k = S ? STAGES.findIndex(([x]) => x === S.stage) : -1; const st = S?.stage === 'done' || i < k ? 'done' : i === k ? 'on' : ''; return <span key={s} className={`istep ${st} ${S?.error && i === k ? 'bad' : ''}`}><span className="istep-n">{st === 'done' ? '✓' : i + 1}</span>{tr(l)}</span>; })}
        </nav>
        <button className="btn ghost small icon" onClick={() => { if (running) stop(); onClose(); }} aria-label={tr('Close')}><Ic name="close" size={16} /></button>
      </header>
      {busy && !questions && <div className="intake-busy"><span className="spinner" /><span className="ap-busy-text">{busy}</span>{running && <button className="btn small ghost" onClick={stop}>{tr('Stop')}</button>}</div>}
      {(err || S?.error) && <div className="intake-err" role="alert">{err ?? S?.error}<button className="btn small ghost" onClick={() => { setErr(null); if (S?.error) setS(null); }}>×</button></div>}
      <div className="intake-body">
        {phase === 'setup' && <SetupView setup={setup} set={set} hasAI={hasAI} accounts={ai.accounts.length > 0} busy={!!busy} addFiles={addFiles} onOpenAccounts={onOpenAccounts} start={() => void start()} />}
        {phase === 'run' && S && <RunView S={S} questions={questions} onAnswer={(a) => answer.current?.(a)} />}
        {phase === 'judge' && S && (
          <div className="ap-judge">
            <div className="seg ap-tabs" role="tablist">
              {(['summary', 'report', 'log'] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{tr(v === 'summary' ? 'Result' : v === 'report' ? 'Report' : 'What was done')}</button>)}
            </div>
            {view === 'summary' && <JudgeView S={S} rates={setup.rates} setRates={(r) => set({ rates: r })} rerank={() => void rerank()} running={running}
              open={() => { const p = autopilotProject(S.built!.net, S.scenarios ?? [], S.study!, setup.name); onOpen(p, [S.study?.best ? `${tr('Recommended')}: ${S.study.best.name}` : tr('No option passed every case'), `${(S.scenarios ?? []).length} ${tr('cases are in the Cases tab')}`, ...S.assumptions.slice(0, 4).map((a) => `${tr('Assumed')}: ${a.what} = ${a.value}`)]); }} />}
            {view === 'report' && S.report && <ReportView html={S.report.html} base={fileBase} />}
            {view === 'log' && <LogView S={S} />}
          </div>
        )}
      </div>
      <footer className="intake-foot">
        <span className="small muted">{setup.docs.length} {tr(setup.docs.length === 1 ? 'document' : 'documents')}{S ? ` · ${S.evidence.length} ${tr('facts')} · ${S.assumptions.length} ${tr(S.assumptions.length === 1 ? 'assumption' : 'assumptions')}` : ''}</span>
        <span style={{ flex: 1 }} />
        {phase !== 'setup' && !running && <button className="btn" onClick={() => { setS(null); setQuestions(null); }}>{tr('Change the input and start again')}</button>}
        {phase === 'judge' && S?.study && <button className="btn primary" onClick={() => { const p = autopilotProject(S.built!.net, S.scenarios ?? [], S.study!, setup.name); onOpen(p, [S.study?.best ? `${tr('Recommended')}: ${S.study.best.name}` : tr('No option passed every case')]); }}>{tr('Open the recommended model')}</button>}
      </footer>
    </div>
  );
}

function SetupView({ setup, set, hasAI, accounts, busy, addFiles, onOpenAccounts, start }: {
  setup: AutopilotSetup; set: (p: Partial<AutopilotSetup>) => void; hasAI: boolean; accounts: boolean; busy: boolean;
  addFiles: (f: FileList | File[]) => Promise<void>; onOpenAccounts: () => void; start: () => void;
}) {
  const inp = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [showRates, setShowRates] = useState(false);
  const lang = setup.narrative.trim() ? detectLanguage(setup.narrative) : null;
  // what each document gives without AI, shown beside its name
  const byRule = useMemo(() => new Map(setup.docs.map((d) => [d.id, ruleEvidence(d).summary])), [setup.docs]);
  const drawings = setup.docs.filter((d) => !byRule.get(d.id)).length;
  const ready = setup.narrative.trim().length > 20 || setup.docs.length > 0;
  return (
    <div className="ap-setup">
      <div className="ap-intro">
        <h2>{tr('Describe the system and drop the documents. The rest is automatic.')}</h2>
        <p className="muted">{tr('SurgeSpace reads everything, asks only what it cannot find, builds and checks the model, runs every credible surge case, designs and ranks the protection, and writes the report in the language of your description. You watch, answer, and judge the result.')}</p>
      </div>
      <div className="ap-cols">
        <div className="ap-left">
        <label className="ap-narr card">
          <span className="ap-lab"><b>{tr('Your description')}</b><span className="small muted">{tr('Any language')}{lang ? ` · ${lang.toUpperCase()}` : ''}</span></span>
          <textarea dir="auto" rows={11} value={setup.narrative} onChange={(e) => set({ narrative: e.target.value })}
            placeholder={tr('e.g. A 5 km DN600 ductile iron rising main from the wet well (water level 100 m) to the reservoir (150 m), two duty pumps of 250 L/s each, PN16. Power failure is the main concern; the line valve at the reservoir closes in 60 s.')} />
          <span className="small muted">{tr('Say what the documents do not: which line, which pumps run, levels, how the system is operated, and limits (minimum pressure, pipe class).')}</span>
        </label>
  <div className="card ap-limit"><LimitField value={setup.minPressure ?? RECOMMENDED_MIN_PRESSURE} onChange={(v) => set({ minPressure: v })} /><MarginField value={setup.pressureMargin} limit={setup.minPressure ?? RECOMMENDED_MIN_PRESSURE} onChange={(v) => set({ pressureMargin: v || undefined })} /><span className="small muted">{tr('The protection is designed for this limit. A limit written in your description is used when you leave this as it is.')}</span></div>
        </div>
        <div className="ap-files">
          <div className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); }} onClick={() => inp.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && inp.current?.click()}>
            <input ref={inp} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { if (e.target.files?.length) void addFiles(e.target.files); e.target.value = ''; }} />
            <svg viewBox="0 0 64 48" width="56" height="42" aria-hidden><path d="M6 40h52M10 40V14l10-6 10 6v26M34 40V22h20v18" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M32 4v18m-6-6 6 6 6-6" fill="none" stroke="var(--accent)" strokeWidth="2.4" /></svg>
            <b>{tr('Drop drawings, long sections, pump data sheets, spreadsheets')}</b>
            <span className="small muted">PDF · {tr('images')} · Excel / CSV · DWG / DXF · {tr('text')}</span>
          </div>
          {setup.docs.length > 0 && (
            <ul className="ap-doclist">
              {setup.docs.map((d) => (
                <li key={d.id}><span className="mono ap-kind">{d.kind.toUpperCase()}</span><span className="ap-dn" title={d.name}>{d.name}</span>
                  <span className="small muted">{d.kind === 'pdf' ? `${d.pages.length} ${tr(d.pages.length === 1 ? 'page' : 'pages')}` : d.kind === 'sheet' ? `${d.sheets?.length ?? 0} ${tr('sheets')}` : ''}</span>
                  {byRule.get(d.id) && <span className="small ap-got" title={byRule.get(d.id)}>✓ {byRule.get(d.id)}</span>}
                  <button className="btn ghost small" disabled={busy} onClick={() => set({ docs: setup.docs.filter((x) => x.id !== d.id) })} aria-label={`${tr('Remove')} ${d.name}`}>×</button></li>
              ))}
            </ul>
          )}
          {!hasAI && (
            <div className="card ap-noai small">
              <b>{tr(accounts ? 'Allow the AI to read your documents (AI → Accounts).' : 'No AI account yet.')}</b>
              <span className="muted">{tr('Without AI, spreadsheets, long sections in CAD drawings, stated values and the description are read by rules; scans and other drawings need your AI account.')}{drawings ? ` ${drawings} ${tr('documents need it.')}` : ''}</span>
              <button className="btn small" onClick={onOpenAccounts}>{tr(accounts ? 'AI accounts' : 'Add an AI account')}</button>
            </div>
          )}
        </div>
      </div>
      <details className="ap-rates card" open={showRates} onToggle={(e) => setShowRates((e.target as HTMLDetailsElement).open)}>
        <summary><b>{tr('Unit rates for ranking the protection')}</b> <span className="small muted">{tr('indicative installed costs; set your own')} ({setup.rates.currency})</span></summary>
        <RatesEditor rates={setup.rates} setRates={(r) => set({ rates: r })} />
      </details>
      <div className="ap-go">
        <button className="btn primary big" disabled={!ready || busy} onClick={start}><Ic name="run" /> {tr('Start the Autopilot')}</button>
        <span className="small muted">{tr('It stops only to ask what blocks the model. Every assumption is listed in the report.')}</span>
      </div>
    </div>
  );
}

function RunView({ S, questions, onAnswer }: { S: AutopilotState; questions: Question[] | null; onAnswer: (a: Record<string, string | number>) => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [S.log.length]);
  return (
    <div className="ap-run">
      <ol className="ap-timeline">
        {STAGES.map(([s, l]) => {
          const k = STAGES.findIndex(([x]) => x === S.stage), i = STAGES.findIndex(([x]) => x === s);
          const st = S.stage === 'done' || i < k ? 'done' : i === k ? (S.error ? 'bad' : 'on') : '';
          const lines = S.log.filter((x) => x.stage === s);
          return <li key={s} className={st}><span className="ap-dot">{st === 'done' ? '✓' : st === 'bad' ? '!' : i + 1}</span><div><b>{tr(l)}</b>{lines.length > 0 && <span className="small muted">{lines[lines.length - 1].text}</span>}</div></li>;
        })}
      </ol>
      <div className="ap-main">
        {questions && <QuestionCards qs={questions} onAnswer={onAnswer} />}
        <div className="ap-log card" aria-live="polite">
          {S.log.map((l, i) => <div key={i} className={`ap-line ${l.kind}`}><span className="ap-stage">{tr(STAGES.find(([x]) => x === l.stage)?.[1] ?? l.stage)}</span><span className="ap-txt">{l.text}</span></div>)}
          <div ref={end} />
        </div>
      </div>
    </div>
  );
}

function QuestionCards({ qs, onAnswer }: { qs: Question[]; onAnswer: (a: Record<string, string | number>) => void }) {
  const [a, setA] = useState<Record<string, string | number>>(() => Object.fromEntries(qs.map((q) => [q.id, q.suggested ?? ''])));
  const missing = qs.filter((q) => a[q.id] === '' || a[q.id] === undefined);
  return (
    <div className="ap-questions card" role="group" aria-label={tr('Questions')}>
      <div className="ap-q-head"><Ic name="help" /> <b>{qs.length === 1 ? tr('One question before the model can be built') : `${qs.length} ${tr('questions before the model can be built')}`}</b></div>
      {qs.map((q) => (
        <div key={q.id} className="ap-q">
          <b>{q.text}</b>
          <span className="small muted">{q.why}</span>
          {q.options.length > 0 ? (
            <div className="ap-opts">
              {q.options.map((o) => <label key={String(o.value)} className={`ap-opt ${a[q.id] === o.value ? 'on' : ''}`}><input type="radio" name={q.id} checked={a[q.id] === o.value} onChange={() => setA({ ...a, [q.id]: o.value })} />{o.label}</label>)}
              <label className="ap-opt"><input type="radio" name={q.id} checked={!q.options.some((o) => o.value === a[q.id])} onChange={() => setA({ ...a, [q.id]: '' })} />{tr('Other')}:
                <input className="ap-qin" dir="auto" value={q.options.some((o) => o.value === a[q.id]) ? '' : String(a[q.id] ?? '')} onChange={(e) => setA({ ...a, [q.id]: num(e.target.value) })} /></label>
            </div>
          ) : (
            <span className="ap-qrow"><input className="ap-qin" dir="auto" autoFocus={q === qs[0]} value={String(a[q.id] ?? '')} onChange={(e) => setA({ ...a, [q.id]: num(e.target.value) })} aria-label={q.text} />{q.unit && <span className="muted">{q.unit}</span>}</span>
          )}
        </div>
      ))}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={missing.length > 0} onClick={() => onAnswer(a)}>{tr('Continue')}</button>
        {missing.length > 0 && <span className="small muted">{missing.length} {tr('still to answer')}</span>}
      </div>
    </div>
  );
}
const num = (s: string): string | number => { const t = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').trim(); const n = Number(t); return t !== '' && Number.isFinite(n) ? n : s; };

function JudgeView({ S, rates, setRates, rerank, running, open }: { S: AutopilotState; rates: Rates; setRates: (r: Rates) => void; rerank: () => void; running: boolean; open: () => void }) {
  const st = S.study!, best = st.best;
  const cur = rates.currency;
  const baseOf = useMemo(() => new Map(st.base.map((r) => [r.id, r])), [st]);
  const figRoute = useMemo((): [string, string] | null => { const n = S.built?.net, from = n?.pumps[0]?.to ?? n?.nodes.find((x) => x.kind === 'reservoir')?.id, to = n && from ? lineEnds(n, from)[0] : undefined; return from && to ? [from, to] : null; }, [S.built]);
  const [showRates, setShowRates] = useState(false);
  const cell = (r?: ScenarioResult) => (r ? <><span className={r.pass ? 'pass' : 'fail'}>{tr(r.pass ? 'pass' : 'fail')}</span> <span className="small muted">{f1(r.maxP)} / {f1(r.minP)} m</span></> : '–');
  return (
    <div className="ap-result">
      <div className={`ap-verdict card ${best?.pass ? 'good' : 'bad'}`}>
        <div>
          <span className="small muted">{tr(best?.id === 'none' ? 'Result' : 'Recommended protection')}</span>
          <h2>{best ? (best.id === 'none' ? tr('No new protection is needed') : best.name) : tr('No option passed every case')}</h2>
          {best && <p className="muted">{best.description}</p>}
          <div className="ap-pills">
            {best && <span className="pill">{best.cost ? `${f0(best.cost)} ${cur}` : tr('no cost')}</span>}
            {best && <span className={`pill ${best.pass ? 'good' : 'bad'}`}>{best.results.filter((r) => r.pass).length} / {best.results.length} {tr('cases pass')}</span>}
            {st.robustness && <span className={`pill ${st.robustness.pass ? 'good' : 'warn'}`}>{tr(st.robustness.pass ? 'Holds under uncertain inputs' : 'Allow a margin: uncertain inputs')}</span>}
            <span className="pill">{S.assumptions.length} {tr(S.assumptions.length === 1 ? 'assumption' : 'assumptions')}</span>
          </div>
          {best && best.items.length > 0 && <ItemList items={best.items} cur={cur} />}
        </div>
        <div className="ap-verdict-act">
          <button className="btn primary big" onClick={open}><Ic name="open" /> {tr('Open the recommended model')}</button>
          <span className="small muted">{tr('With every case as a scenario, to run, play and check yourself.')}</span>
        </div>
      </div>

      <section>
        <h3>{tr('Cases')} <span className="small muted">{tr('highest / lowest pressure head')}</span></h3>
        <table className="tbl ap-tbl"><thead><tr><th>{tr('Case')}</th><th style={{ minWidth: 165 }}>{tr('Without new protection')}</th><th style={{ minWidth: 165 }}>{tr(best?.id === 'none' ? 'As built' : 'With the recommendation')}</th></tr></thead>
          <tbody>{(S.scenarios ?? []).map((sc) => <tr key={sc.id}><td>{sc.governing && <span className="pill small">{tr('governing')}</span>} {sc.name}<div className="small muted">{sc.why}</div></td><td>{cell(baseOf.get(sc.id))}</td><td>{cell(best?.results.find((r) => r.id === sc.id))}</td></tr>)}</tbody></table>
        {st.told?.map((t) => <p key={t} className="small muted">{t}</p>)}
      </section>

      {best && best.id !== 'none' && S.built && figRoute && <section className="ap-fig"><BeforeAfter net={S.built.net} after={best.net} before={st.base} results={best.results} route={figRoute} /></section>}

      {!!st.closing?.length && <section><ClosingTable list={st.closing} /></section>}

      <section>
        <h3>{tr('Options compared')}</h3>
        <table className="tbl ap-tbl"><thead><tr><th>{tr('Option')}</th><th>{tr('Cost')} ({cur})</th><th>{tr('Cases')}</th><th>{tr('Fails')}</th></tr></thead>
          <tbody>{st.options.map((o) => <tr key={o.id + o.name} className={o === best ? 'ap-best' : ''}><td>{o === best && '★ '}{o.name}</td><td className="num">{f0(o.cost)}</td><td><span className={o.pass ? 'pass' : 'fail'}>{o.results.filter((r) => r.pass).length} / {o.results.length}</span></td><td className="small muted">{o.results.filter((r) => !r.pass).map((r) => r.name).join('; ') || '–'}</td></tr>)}</tbody></table>
        <details className="ap-rates" open={showRates} onToggle={(e) => setShowRates((e.target as HTMLDetailsElement).open)}>
          <summary className="small">{tr('Change the unit rates and rank again')}</summary>
          <RatesEditor rates={rates} setRates={setRates} />
          <button className="btn small" disabled={running} onClick={rerank}>{tr('Design and rank again')}</button>
        </details>
      </section>

      <section className="ap-two">
        <div>
          <h3>{tr('Questions and assumptions')}</h3>
          <ul className="ap-assume">
            {S.questions.map((q) => <li key={q.id}><span className="pill small">{tr('asked')}</span> {q.text}: <b>{String(S.answers[q.id] ?? '–')}</b>{q.unit ? ` ${q.unit}` : ''}</li>)}
            {S.assumptions.map((a, i) => <li key={i}><span className={`pill small ${a.confidence === 'low' ? 'warn' : ''}`}>{tr('assumed')}</span> {a.what}: <b>{a.value}</b> <span className="small muted">{a.why}</span></li>)}
          </ul>
        </div>
        <div>
          <h3>{tr('Model checked against the documents')}</h3>
          <ul className="ap-assume">{(S.built?.verify ?? []).map((v, i) => <li key={i}><span className={v.ok ? 'pass' : 'fail'}>{v.ok ? '✓' : '✗'}</span> {v.what} <span className="small muted">{v.detail}</span></li>)}</ul>
          {(S.built?.basis.checks?.length ?? 0) > 0 && <><h3>{tr('Documents compared with each other')}</h3>
            <ul className="ap-assume">{S.built!.basis.checks!.map((c, i) => <li key={i}><span className={/differ|cannot be right/.test(c) ? 'warn' : 'pass'}>{/differ|cannot be right/.test(c) ? '!' : '✓'}</span> {c}</li>)}</ul></>}
          <h3>{tr('Checks of the calculation')}</h3>
          <ul className="ap-assume">{studyQuality(st).map((q) => <li key={q.what}><span className={q.ok ? 'pass' : 'fail'}>{q.ok ? '✓' : '✗'}</span> {tr(q.what)} <span className="small muted">{q.detail}</span></li>)}</ul>
        </div>
      </section>
      <p className="small muted ap-disclaimer">{tr('The Autopilot proposes; the engineer decides. Check the assumptions, open the model and review the scenarios before the design is issued.')}</p>
    </div>
  );
}

function ReportView({ html, base }: { html: string; base: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  return (
    <div className="ap-report">
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <button className="btn primary" onClick={() => frame.current?.contentWindow?.print()}>{tr('Print / Save as PDF')}</button>
        <button className="btn" onClick={() => download(`${base}-surge-study.doc`, toWordDoc(html), 'application/msword')}>{tr('Download Word')}</button>
        <button className="btn" onClick={() => download(`${base}-surge-study.html`, html, 'text/html')}>{tr('Download HTML')}</button>
      </div>
      <iframe ref={frame} className="ap-frame" title={tr('Report')} srcDoc={html} />
    </div>
  );
}

function LogView({ S }: { S: AutopilotState }) {
  return (
    <div className="ap-log card">
      {S.log.map((l, i) => <div key={i} className={`ap-line ${l.kind}`}><span className="ap-stage">{tr(STAGES.find(([x]) => x === l.stage)?.[1] ?? l.stage as Stage)}</span><span className="ap-txt">{l.text}</span></div>)}
      {S.study?.log.length ? <><h4>{tr('Protection design')}</h4>{S.study.log.map((l, i) => <div key={`p${i}`} className="ap-line do">{l}</div>)}</> : null}
    </div>
  );
}

/** What the design adds; many air valves are one line that opens, not a page of them. */
function ItemList({ items, cur }: { items: { what: string; qty: string; cost: number }[]; cur: string }) {
  const line = (i: { what: string; qty: string; cost: number }, k: number) => <li key={k}>{i.what} <span className="muted">({i.qty})</span>{i.cost ? <span className="muted"> · {f0(i.cost)} {cur}</span> : null}</li>;
  const av = items.filter((i) => /^Air valve/.test(i.what)), many = av.length > 6;
  return (
    <ul className="ap-items">
      {(many ? items.filter((i) => !av.includes(i)) : items).map(line)}
      {many && <li><details><summary>{av.length} {tr('air valves')} <span className="muted">({[...new Set(av.map((i) => i.qty))].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).join(', ')}) · {f0(av.reduce((s, i) => s + i.cost, 0))} {cur}</span></summary><ul>{av.map(line)}</ul></details></li>}
    </ul>
  );
}
