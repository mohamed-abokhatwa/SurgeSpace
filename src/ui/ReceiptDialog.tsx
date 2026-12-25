// The receipt of an import: what was read, what the program put in, what it left out. What can change the answer waits for a yes.
import { PN_CLASSES } from '../app/catalogues';
import { tr } from '../app/i18n';
import { asksClass, confirmReceipt, giveClass, openReceipt, type ReceiptGroup, type ReceiptItem } from '../app/receipt';
import type { Network } from '../engine/types';

const TITLE: Record<ReceiptGroup, [string, string]> = {
  left: ['In the file, but not used', 'The program found these values and does not work with them, or reads them in another way.'],
  assumed: ['Not in the file: put in by the program', 'Replace them with the real values, or confirm that they are right.'],
  read: ['Read from the file', ''],
};
export function ReceiptDialog({ net, setNet, setClass, onClose }: { net: Network; setNet: (f: (n: Network) => Network, label?: string) => void; setClass: (f: (n: Network) => Network, label?: string) => void; onClose: () => void }) {
  const r = net.receipt; if (!r) return null; const open = openReceipt(net);
  const row = (i: ReceiptItem) => <li key={i.key} className={i.must ? (i.ok ? 'done' : 'must') : ''}>
    {asksClass(i) ? <span className={`rc-dot ${i.ok ? '' : 'on'}`} aria-hidden /> : i.must ? <input type="checkbox" checked={!!i.ok} aria-label={i.text} onChange={(e) => setNet((n) => confirmReceipt(n, [i.key], e.target.checked), 'Confirm import')} /> : <span className="rc-dot" aria-hidden />}
    <div><span>{tr(i.text)}</span>{i.detail && <bdi dir="ltr" className="small muted">{i.detail}</bdi>}
      {asksClass(i) && <label className="rc-ask"><b>{tr('Class of the pipes')}</b><select value={i.none ? 'none' : i.ok ? PN_CLASSES.find((c) => Math.abs(c * 10.197 - (net.pipes[0]?.pressureClass ?? 0)) < 0.5 * c) ?? '' : ''} onChange={(e) => e.target.value && setClass((n) => giveClass(n, e.target.value === 'none' ? null : +(Number(e.target.value) * 10.197).toFixed(1)), 'Pressure class')}><option value="">{tr('Choose…')}</option>{PN_CLASSES.map((c) => <option key={c} value={c}>{`PN ${c}`}</option>)}<option value="none">{tr('Not known: judge without it')}</option></select></label>}</div></li>;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal card receipt" role="dialog" aria-modal="true" aria-label={tr('Import receipt')} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0, fontSize: 18 }}>{tr('Import receipt')}</h2><button className="btn ghost" onClick={onClose} aria-label={tr('Close')}>×</button></div>
        <p className="small muted" style={{ marginTop: 4 }}><bdi dir="ltr">{r.file}</bdi> · {open ? `${open} ${tr(open === 1 ? 'item can change the answer and waits for you' : 'items can change the answer and wait for you')}` : tr('everything is confirmed')}</p>
        <div className="rc-body">{(['left', 'assumed', 'read'] as const).map((g) => { const list = r.items.filter((i) => i.group === g).sort((a, b) => +!!b.must - +!!a.must); if (!list.length) return null; return (
          <section key={g}><h3>{tr(TITLE[g][0])}</h3>{TITLE[g][1] && <p className="small muted">{tr(TITLE[g][1])}</p>}<ul>{list.map(row)}</ul></section>); })}</div>
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <p className="small muted" style={{ marginInlineEnd: 'auto' }}>{open ? tr('A run works as it is. Protection is designed once these are confirmed.') : ''}</p>
          {!!open && <button className="btn" onClick={() => setNet((n) => confirmReceipt(n), 'Confirm import')}>{tr('I have checked them all')}</button>}
          <button className="btn primary" onClick={onClose}>{open ? tr('Later') : tr('Done')}</button>
        </div>
      </div>
    </div>
  );
}
