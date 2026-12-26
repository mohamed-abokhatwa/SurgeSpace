// The Report stage: the report itself on screen, following the model, with its details and exports beside it.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Check } from '../engine/analysis';
import type { TransientResult } from '../engine/transient';
import type { Network, ReportInfo } from '../engine/types';
import { buildReport } from '../report/report';
import { toWordDoc } from '../report/autopilotReport';
import { clientPage } from '../report/clientPage';
import { useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { call } from './client';
import type { EPSResult } from '../engine/eps';
import { download } from './util';

export function ReportStage({ net, result, trust, checks, route, nodes, version, full, onSaveInfo, onDraftAI, onNeedPro }: {
  net: Network; result: TransientResult; trust?: import('../verify/trust').Trust | null; checks: Check[]; route: [string, string]; nodes: string[]; version: string; full: boolean;
  onSaveInfo: (info: ReportInfo) => void; onDraftAI: () => void; onNeedPro: () => void;
}) {
  const units = useUnits();
  const [info, setInfo] = useState<ReportInfo>(net.report ?? {});
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const [inc, setInc] = useState({ inputs: true, results: true, histories: true });
  const frame = useRef<HTMLIFrameElement>(null);
  const seen = useRef(net.report);
  useEffect(() => { if (net.report !== seen.current) { seen.current = net.report; setInfo(net.report ?? {}); } }, [net.report]);
  const [html, setHtml] = useState('');
  // the day of operation is calculated for the model as it stands: a result from before a change is never printed
  const daily = !!(net.eps || net.tariff || net.patterns?.length || net.controls?.length), [withDay, setWithDay] = useState(!!net.tariff || !!net.eps), [day, setDay] = useState<EPSResult | null>(null), [dayErr, setDayErr] = useState('');
  useEffect(() => {
    if (!daily || !withDay || !full) { setDay(null); setDayErr(''); return; } let live = true; setDay(null);
    void call<{ eps: EPSResult }>({ type: 'eps', net }).then((o) => { if (live) { setDay(o.eps); setDayErr(''); } }, (e) => { if (live) setDayErr((e as Error).message); }); return () => { live = false; };
  }, [daily, withDay, full, net.nodes, net.pipes, net.pumps, net.valves, net.patterns, net.controls, net.rules, net.eps, net.tariff]); // eslint-disable-line react-hooks/exhaustive-deps
  // a moment after the last keystroke, so typing stays light
  const args = useMemo(() => ({ ...net, report: info }), [net, info]);
  useEffect(() => {
    const t = setTimeout(() => {
      const y = frame.current?.contentWindow?.scrollY ?? 0;
      setHtml(buildReport(args, result, checks, { version, route, nodes, units, lang, include: inc, trust, day, preview: !full }));
      setTimeout(() => frame.current?.contentWindow?.scrollTo(0, y), 120);
    }, html ? 450 : 0);
    return () => clearTimeout(t);
  }, [args, result, trust, day, checks, version, route, nodes.join(), units, lang, inc, full]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (k: keyof ReportInfo, v: string) => { const n = { ...info, [k]: v || undefined }; setInfo(n); seen.current = n; onSaveInfo(n); };
  const field = (k: Exclude<keyof ReportInfo, 'narrativeByAI'>, label: string, rows = 0) => (
    <label className="field"><span>{tr(label)}</span>{rows ? <textarea rows={rows} value={info[k] ?? ''} onChange={(e) => save(k, e.target.value)} /> : <input value={info[k] ?? ''} onChange={(e) => save(k, e.target.value)} />}</label>);
  const base = net.name.replace(/[^\w-]+/g, '_') || 'surge';
  const pro = (f: () => void) => () => (full ? f() : onNeedPro());
  return (
    <div className="rst">
      <aside className="rst-side">
        <div className="rst-out">
          <button className="btn primary" onClick={pro(() => frame.current?.contentWindow?.print())}>{tr('Print or save as PDF')}</button>
          <button className="btn" onClick={pro(() => download(`${base}-report.doc`, toWordDoc(html), 'application/msword'))}>Word</button>
          <button className="btn" onClick={pro(() => download(`${base}-report.html`, html, 'text/html'))}>{tr('Web page')}</button>
          {!full && <p className="rst-pro"><span className="pro-tag">Pro</span> {tr('The preview shows the first pages. Printing and saving need SurgeSpace Pro or the evaluation.')}</p>}
        </div>
        <div className="rst-share">
          <b>{tr('For the client')}</b>
          <p>{tr('One page that plays the surge along the line, with the findings in plain words. It opens in any browser, without SurgeSpace.')}</p>
          <button className="btn" onClick={pro(() => download(`${base}-surge.html`, clientPage(args, result, checks, { route, units }), 'text/html'))}>{tr('Save the client page')}</button>
        </div>
        <div className="grid2">{field('projectNo', 'Project no.')}{field('revision', 'Revision')}</div>
        {field('client', 'Client')}
        <div className="grid2">{field('preparedBy', 'Prepared by')}{field('checkedBy', 'Checked by')}</div>
        {field('notes', 'Notes', 3)}
        <label className="field"><span className="row" style={{ justifyContent: 'space-between' }}>{tr('Text of the report')}{info.narrativeByAI ? ` · ${tr('drafted by AI')}` : ''}<button type="button" className="linkish small" onClick={onDraftAI}>{tr('Draft with AI')}</button></span>
          <textarea rows={6} value={info.narrative ?? ''} placeholder={tr('Introduction, discussion, recommendations. Optional.')} onChange={(e) => save('narrative', e.target.value)} /></label>
        <div className="rst-inc"><b>{tr('Include')}</b>{([['inputs', 'Input data'], ['results', 'Results of every node and pipe'], ['histories', 'Time histories']] as const).map(([k, l]) => <label key={k}><input type="checkbox" checked={inc[k]} onChange={() => setInc({ ...inc, [k]: !inc[k] })} /> {tr(l)}</label>)}
          {daily && <label><input type="checkbox" checked={withDay} onChange={() => setWithDay(!withDay)} /> {tr('Daily operation and electricity')}</label>}{dayErr && <p className="small muted">{dayErr}</p>}
          <label className="field" style={{ marginTop: 6 }}><span>{tr('Language')}</span><select value={lang} onChange={(e) => setLang(e.target.value as 'en')}><option value="en">English</option><option value="ar">العربية</option></select></label></div>
      </aside>
      <iframe ref={frame} title={tr('Report')} className="rst-frame" srcDoc={html} />
    </div>
  );
}
