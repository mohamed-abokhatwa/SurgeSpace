// The File screen: a full page over the workspace (as in desktop office software) with every file command on the
// left and the recent projects on the right; commands with a list (open an example, export a drawing) show the
// list in the right pane.
import { keyText } from '../app/keys';
import { useEffect, useState } from 'react';
import type { MenuItem } from './MenuBar';
import { listRecent, timeAgo, type RecentEntry } from '../app/recent';
import { NetThumb } from './Thumb';
import { tr } from '../app/i18n';
import { Ic } from './Icons';

type Item = Exclude<MenuItem, 'sep'>;
/** Shorter names and an icon for the File page; what each export is for. */
const LOOK: Record<string, { icon: string; text?: string; note?: string }> = {
  'Start page': { icon: 'fit' }, 'New model': { icon: 'new', note: 'Draw the network yourself' }, 'Open project…': { icon: 'open' }, 'New model wizard…': { icon: 'profile', text: 'New from a long section…', note: 'A pumped or gravity main in four short steps' }, 'Autopilot: full surge study…': { icon: 'ai', text: 'Autopilot study…' },
  'Model from documents (AI)…': { icon: 'report', text: 'New from documents (AI)…', note: 'Drawings, data sheets and spreadsheets, read and reviewed' }, 'Open example': { icon: 'catalogue' }, 'Recover autosaved model': { icon: 'undo' }, 'Save project': { icon: 'save' },
  'Import (EPANET, spreadsheet, long section, DXF)…': { icon: 'import', text: 'Import…', note: 'EPANET, spreadsheet, long section, DXF' }, 'Import GIS layers (shapefile, GeoJSON)…': { icon: 'grid', text: 'Import GIS layers…', note: 'Shapefile, GeoJSON' },
  'Export EPANET .inp': { icon: 'wave', text: 'EPANET model', note: 'The network as an .inp file' }, 'Export GIS (GeoJSON, with results)': { icon: 'grid', text: 'GIS layer', note: 'GeoJSON with the results, for QGIS or ArcGIS' }, 'Export CAD (DXF, with results)': { icon: 'fit', text: 'CAD drawing', note: 'DXF with the results' },
  'Export envelopes .csv': { icon: 'table', text: 'Envelopes', note: 'Highest and lowest heads of every pipe, CSV' }, 'Export surge animation (video)': { icon: 'run', text: 'Surge video', note: 'The animation as a film' }, 'Export drawing to scale (SVG)': { icon: 'labels', text: 'Drawing to scale', note: 'A3 or A1 sheet with a title block' },
  'Export results workbook (Excel .xlsx)': { icon: 'table', text: 'Results in Excel', note: 'Every node, pipe and check in one workbook' }, 'Export pipe forces (.csv)': { icon: 'graph', text: 'Pipe forces', note: 'Force against time for stress analysis, CSV' }, 'Project details…': { icon: 'info' }, 'Detailed report…': { icon: 'report', text: 'Report' },
};

export function Backstage({ items, onClose, onRecent, projectName }: { items: MenuItem[]; onClose: () => void; onRecent: (e: RecentEntry) => void; projectName: string }) {
  const [sub, setSub] = useState<{ label: string; items: MenuItem[] } | null>(null);
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  useEffect(() => { void listRecent().then(setRecent); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const exports = items.filter((i): i is Item => i !== 'sep' && i.label.startsWith('Export'));
  // the exports go behind one entry, with what each is for
  const nav: MenuItem[] = [];
  for (const it of items) { if (it === 'sep') { if (nav[nav.length - 1] !== 'sep') nav.push(it); } else if (!it.label.startsWith('Export')) nav.push(it); else if (it === exports[0]) nav.push({ label: 'Export', sub: exports }); }
  const act = (it: Item) => { if (it.sub) { setSub({ label: it.label, items: it.sub }); return; } it.action?.(); onClose(); };
  const find = (l: string) => items.find((i): i is Item => i !== 'sep' && i.label === l);
  const starts = ['New model', 'New model wizard…', 'Model from documents (AI)…', 'Import (EPANET, spreadsheet, long section, DXF)…'].map(find).filter((x): x is Item => !!x);
  const cards = (list: MenuItem[]) => (
    <div className="bs-cards">
      {list.map((it, k) => it === 'sep' ? null : (
        <button key={k} className="menu-item bs-card" disabled={it.disabled} title={it.hint} onClick={() => act(it)}>
          <Ic name={(LOOK[it.label]?.icon ?? (it.checked ? 'info' : 'open')) as Parameters<typeof Ic>[0]['name']} size={20} />
          <span className="menu-label"><b>{tr(LOOK[it.label]?.text ?? it.label)}</b>{(LOOK[it.label]?.note ?? it.hint) && <small>{tr(LOOK[it.label]?.note ?? it.hint ?? '')}</small>}</span>
        </button>))}
    </div>);
  return (
    <div className="backstage" role="dialog" aria-label={tr('File')}>
      <nav className="bs-nav">
        <button className="bs-back" onClick={onClose} aria-label={tr('Back to the workspace')}><span aria-hidden="true">←</span> {tr('Back')}</button>
        {nav.map((it, k) => it === 'sep' ? <div key={k} className="bs-sep" /> : (
          <button key={k} className={`menu-item bs-item ${sub?.label === it.label ? 'on' : ''}`} disabled={it.disabled} title={it.label}
            onMouseEnter={() => { if (it.sub) setSub({ label: it.label, items: it.sub }); }} onClick={() => act(it)}>
            <Ic name={(it.label === 'Export' ? 'export' : LOOK[it.label]?.icon ?? 'open') as Parameters<typeof Ic>[0]['name']} size={17} />
            <span className="menu-label">{tr(LOOK[it.label]?.text ?? it.label)}</span>
            <span className="menu-kbd">{it.sub ? '›' : keyText(it.shortcut ?? '')}</span>
          </button>
        ))}
      </nav>
      <section className="bs-main">
        {sub ? <><h2>{tr(sub.label)}</h2>{cards(sub.items)}</> : <>
          <h2>{tr('Start something new')}</h2>{cards(starts)}
          <h2 style={{ marginTop: 34 }}>{tr('Recent')}</h2>
          {recent && recent.length ? (
            <div className="thumb-grid">
              {recent.slice(0, 9).map((r) => (
                <button key={r.id} className="thumb-card" onClick={() => { onRecent(r); onClose(); }}>
                  <NetThumb net={r.net} />
                  <span className="thumb-tx"><b>{r.name}</b><span>{timeAgo(r.when)} · {r.pipes} {tr('pipes')}</span></span>
                </button>))}
            </div>
          ) : <p className="muted">{tr('Projects you open, save or build appear here.')}</p>}
          <p className="small muted bs-foot"><Ic name="info" size={14} /> {tr('Open now')}: {projectName}. {tr('Every change is also kept on this device; Recover autosaved model brings back the last session.')}</p>
        </>}
      </section>
    </div>
  );
}
