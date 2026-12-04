// The File screen: a full page over the workspace (as in desktop office software) with every file command on the
// left and the recent projects on the right; commands with a list (open an example, export a drawing) show the
// list in the right pane.
import { useEffect, useState } from 'react';
import type { MenuItem } from './MenuBar';
import { listRecent, timeAgo, type RecentEntry } from '../app/recent';
import { NetThumb } from './Thumb';
import { tr } from '../app/i18n';
import { Ic } from './Icons';

export function Backstage({ items, onClose, onRecent, projectName }: { items: MenuItem[]; onClose: () => void; onRecent: (e: RecentEntry) => void; projectName: string }) {
  const [sub, setSub] = useState<{ label: string; items: MenuItem[] } | null>(null);
  const [recent, setRecent] = useState<RecentEntry[] | null>(null);
  useEffect(() => { void listRecent().then(setRecent); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const act = (it: Exclude<MenuItem, 'sep'>) => {
    if (it.sub) { setSub({ label: it.label, items: it.sub }); return; }
    it.action?.(); onClose();
  };
  return (
    <div className="backstage" role="dialog" aria-label={tr('File')}>
      <nav className="bs-nav">
        <button className="bs-back" onClick={onClose} aria-label={tr('Back to the workspace')}><span aria-hidden="true">←</span> {tr('Back')}</button>
        <div className="bs-project" title={projectName}>{projectName}</div>
        {items.map((it, k) => it === 'sep' ? <div key={k} className="bs-sep" /> : (
          <button key={k} className={`menu-item bs-item ${sub?.label === it.label ? 'on' : ''}`} disabled={it.disabled} title={it.hint}
            onMouseEnter={() => { if (it.sub) setSub({ label: it.label, items: it.sub }); }}
            onClick={() => act(it)}>
            <span className="menu-check" aria-hidden="true" />
            <span className="menu-label">{tr(it.label)}</span>
            <span className="menu-kbd">{it.sub ? '›' : it.shortcut ?? ''}</span>
          </button>
        ))}
      </nav>
      <section className="bs-main">
        {sub ? (
          <>
            <h2>{tr(sub.label)}</h2>
            <div className="bs-list">
              {sub.items.map((it, k) => it === 'sep' ? <div key={k} className="bs-sep" /> : (
                <button key={k} className="menu-item bs-row" disabled={it.disabled} title={it.hint} onClick={() => { it.action?.(); onClose(); }}>
                  <span className="menu-check" aria-hidden="true">{it.checked ? '✓' : ''}</span>
                  <span className="menu-label">{tr(it.label)}</span>
                  <span className="menu-kbd">{it.hint ?? ''}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h2>{tr('Recent')}</h2>
            {recent && recent.length ? (
              <div className="thumb-grid">
                {recent.slice(0, 9).map((r) => (
                  <button key={r.id} className="thumb-card" onClick={() => { onRecent(r); onClose(); }}>
                    <NetThumb net={r.net} />
                    <span className="thumb-tx"><b>{r.name}</b><span>{timeAgo(r.when)} · {r.pipes} {tr('pipes')}</span></span>
                  </button>
                ))}
              </div>
            ) : <p className="muted">{tr('Projects you open, save or build appear here.')}</p>}
            <p className="small muted bs-foot"><Ic name="info" size={14} /> {tr('Every change is also kept on this device; Recover autosaved model brings back the last session.')}</p>
          </>
        )}
      </section>
    </div>
  );
}
