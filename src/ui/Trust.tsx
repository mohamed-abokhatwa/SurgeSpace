// How far the result on the screen can be trusted, said openly: verified by the second calculation, to be checked (and what),
// or outside what the program was tested with.
import { useState } from 'react';
import { tr } from '../app/i18n';
import { against, readExtremes, sameResults, whyApart } from '../app/otherResults';
import type { TransientResult } from '../engine/transient';
import type { Network } from '../engine/types';
import type { Trust, Verdict } from '../verify/trust';
import { fmtQ, useUnits } from '../app/units';

export const VERDICT: Record<Verdict, string> = { verified: 'Verified', check: 'Check this', outside: 'Outside what was tested' };
const SAY: Record<Verdict, string> = {
  verified: 'A second program, written separately and with another method, gives the same pressures, and every check of the calculation holds.',
  check: 'Something here needs an engineer’s eye before the numbers are used. It is listed below.',
  outside: 'The model holds something the second calculation does not cover, or values beyond those the program was tested with. Confirm the result in another way.',
};

export function TrustChip({ trust, busy, onOpen }: { trust: Trust | null; busy: boolean; onOpen: () => void }) {
  if (!trust && !busy) return null;
  const v = trust?.verdict, n = trust?.lines.filter((l) => l.state !== 'ok').length ?? 0;
  return <button role="listitem" className={`kpi trust-kpi ${!v ? '' : v === 'verified' ? 'good' : v === 'check' ? 'warn' : ''}`} onClick={onOpen} title={v ? tr(SAY[v]) : tr('The run is being calculated a second time by a separate program')}>
    <span className="kpi-l">{tr('Reliability')}</span><b>{v ? tr(v === 'outside' ? 'Outside' : VERDICT[v]) : '…'}</b><span className="kpi-s">{!v ? tr('being verified') : v === 'verified' ? tr('two programs agree') : v === 'check' ? `${n} ${tr(n === 1 ? 'point' : 'points')}` : tr('not tested for this')}</span></button>;
}

export function TrustCard({ trust, busy, net, result, onReference, onReceipt }: { trust: Trust | null; busy: boolean; net: Network; result: TransientResult; onReference: (o: Network['reference']) => void; onReceipt?: () => void }) {
  const units = useUnits(), [all, setAll] = useState(false), [err, setErr] = useState(''), P = (x: number) => fmtQ(x, 'pressureHead', 1, units);
  const cmp = net.reference ? against(net.reference, result) : null, lines = trust?.lines ?? [], bad = lines.filter((l) => l.state !== 'ok'), good = lines.filter((l) => l.state === 'ok');
  const pick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.rpt,.txt'; i.onchange = () => { const f = i.files?.[0]; if (f) void f.text().then((t) => { try { onReference(readExtremes(t, f.name)); setErr(''); } catch (e) { setErr((e as Error).message); } }); }; i.click(); };
  const v = trust?.verdict;
  return (
    <section className={`trustcard ${v ?? 'busy'}`} aria-label={tr('How far this result can be trusted')}>
      <div className="trust-h"><span className="trust-m" aria-hidden>{!v ? '…' : v === 'verified' ? '✓' : v === 'check' ? '!' : '?'}</span><div><b>{v ? tr(VERDICT[v]) : busy ? tr('Being verified…') : tr('Not verified')}</b><p>{v ? tr(SAY[v]) : busy ? tr('The run is being calculated a second time by a separate program') : tr('The second calculation was not made for this run.')}</p></div></div>
      {!!bad.length && <ul className="trust-l">{bad.map((l, k) => <li key={k} className={l.state}><span>{tr(l.text)}</span>{l.detail && <bdi dir="ltr">{l.detail}</bdi>}{/import/i.test(l.text) && onReceipt && <button className="linkish small" onClick={onReceipt}>{tr('Open the import receipt')}</button>}</li>)}</ul>}
      {trust?.second && <table className="grid trust-t"><thead><tr><th /><th className="num">{tr('This run')}</th><th className="num">{tr('Second calculation')}</th>{cmp && <th className="num">{tr('Other program')}</th>}</tr></thead><tbody>
        <tr><td>{tr('Highest pressure')}</td><td className="num">{P(trust.second.highest[0])}</td><td className="num">{P(trust.second.highest[1])}</td>{cmp && <td className="num">{P(cmp.highest[1])}</td>}</tr>
        <tr><td>{tr('Lowest pressure')}</td><td className="num">{P(trust.second.lowest[0])}</td><td className="num">{P(trust.second.lowest[1])}</td>{cmp && <td className="num">{P(cmp.lowest[1])}</td>}</tr>
        <tr><td>{tr('Typical difference along the pipes')}</td><td /><td className="num">{fmtQ(trust.second.typical, 'pressureHead', 2, units)}</td>{cmp && <td className="num">{fmtQ((cmp.high.mean + cmp.low.mean) / 2, 'pressureHead', 2, units)}</td>}</tr>
        <tr><td>{tr('Largest difference anywhere')}</td><td /><td className="num" title={trust.second.where}>{P(trust.second.anywhere)}</td>{cmp && <td className="num" title={`${cmp.high.at} / ${cmp.low.at}`}>{P(Math.max(Math.abs(cmp.high.worst), Math.abs(cmp.low.worst)))}</td>}</tr>
      </tbody></table>}
      {cmp && <p className="small muted">{tr('Compared with')} <bdi dir="ltr">{net.reference!.file}</bdi>: {cmp.pipes} {tr('pipes')}{cmp.missing ? `, ${cmp.missing} ${tr('not in this model')}` : ''}. <button className="linkish small" onClick={() => onReference(undefined)}>{tr('Remove')}</button></p>}
      {cmp && !sameResults(cmp) && whyApart(net, cmp).map((w) => <p className="small muted" key={w.text}>{tr(w.text)}.{w.detail && <> <bdi dir="ltr">{w.detail}</bdi></>}</p>)}
      {!!good.length && <><button className="ck-more" onClick={() => setAll((x) => !x)} aria-expanded={all}>{all ? '▾' : '▸'} {good.length} {tr(good.length === 1 ? 'check that holds' : 'checks that hold')}</button>{all && <ul className="trust-l">{good.map((l, k) => <li key={k} className="ok"><span>{tr(l.text)}</span>{l.detail && <bdi dir="ltr">{l.detail}</bdi>}</li>)}</ul>}</>}
      {!cmp && <p className="small muted">{tr('Do you have results of another program for this model?')} <button className="linkish small" onClick={pick}>{tr('Compare with its report file (.rpt)')}</button>{err && <span className="bad"> {err}</span>}</p>}
    </section>
  );
}
