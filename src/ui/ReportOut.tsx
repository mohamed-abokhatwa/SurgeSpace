// Taking a report out of the program: PDF, paper, Word and a web page. The same buttons for every report.
import { useState, type RefObject } from 'react';
import { canPdf, clearPrint, fileName, printReport, savePdf } from '../app/desktop';
import { tr } from '../app/i18n';
import { download, notify } from './util';

export function ReportOut({ html, base, frame, pro = (f) => f }: { html: string; base: string; frame: RefObject<HTMLIFrameElement | null>; pro?: (f: () => void) => () => void }) {
  const [busy, setBusy] = useState<'' | 'pdf' | 'word'>('');
  const doing = (k: 'pdf' | 'word', f: () => Promise<void>) => pro(() => { setBusy(k); void f().catch((e) => { clearPrint(); notify(`${tr('The file could not be saved')}: ${e instanceof Error ? e.message : String(e)}`); }).finally(() => setBusy('')); });
  const print = pro(() => void printReport(html, frame.current).catch((e) => notify(String(e))));
  return (<>
    {canPdf() ? <>
      <button className="btn primary" disabled={!!busy} onClick={doing('pdf', async () => { const p = await savePdf(`${base}.pdf`, html); if (p) notify(`${tr('Saved')}: ${fileName(p)}`); })}>{tr(busy === 'pdf' ? 'Writing the PDF…' : 'Save as PDF')}</button>
      <button className="btn" onClick={print}>{tr('Print…')}</button>
    </> : <button className="btn primary" onClick={print}>{tr('Print or save as PDF')}</button>}
    <button className="btn" disabled={!!busy} onClick={doing('word', async () => { const { DOCX, toDocx } = await import('../report/docx'); download(`${base}.docx`, await toDocx(html), DOCX); })}>{tr(busy === 'word' ? 'Writing the Word file…' : 'Word')}</button>
    <button className="btn" onClick={pro(() => download(`${base}.html`, html, 'text/html'))}>{tr('Web page')}</button>
  </>);
}
