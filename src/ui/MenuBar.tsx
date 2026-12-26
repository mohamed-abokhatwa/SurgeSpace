import { keyText } from '../app/keys';
import { createPortal } from 'react-dom';
import { tr } from '../app/i18n';
// Menu bar (File, Edit, View, Model, Analysis, Results, Tools, Help) with keyboard shortcuts shown,
// and the tool ribbon below it.
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type MenuItem =
  | { label: string; shortcut?: string; action?: () => void; disabled?: boolean; checked?: boolean; hint?: string; sub?: MenuItem[] }
  | 'sep';
/** `onOpen` replaces the drop-down (File opens the full-page File screen). */
export interface Menu { label: string; items: MenuItem[]; onOpen?: () => void }

export function MenuBar({ menus, left, right }: { menus: Menu[]; left?: ReactNode; right?: ReactNode }) {
  const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open === null) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="menubar titlebar" ref={ref}>
      {left}
      <div className="menus" role="menubar">
      {menus.map((m, i) => (
        <div key={m.label} className="menu-root">
          <button className={`menu-btn ${open === i ? 'on' : ''}`} role="menuitem" aria-haspopup="true" aria-expanded={open === i}
            onMouseDown={(e) => { e.preventDefault(); if (m.onOpen) { setOpen(null); m.onOpen(); return; } setOpen(open === i ? null : i); }}
            onMouseEnter={() => open !== null && !m.onOpen && setOpen(i)}>{tr(m.label)}</button>
          {open === i && <MenuList items={m.items} onDone={() => setOpen(null)} />}
        </div>
      ))}
      </div>
      {right}
    </div>
  );
}

export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const [sub, setSub] = useState<number | null>(null);
  return (
    <div className="menu-list" role="menu">
      {items.map((it, k) => it === 'sep' ? <div key={k} className="menu-sep" /> : (
        <div key={k} className="menu-item-wrap" onMouseEnter={() => setSub(it.sub ? k : null)}>
          <button className="menu-item" role="menuitem" disabled={it.disabled} title={it.hint}
            onClick={() => { if (it.sub) { setSub(k); return; } it.action?.(); onDone(); }}>
            <span className="menu-check">{it.checked ? '✓' : ''}</span>
            <span className="menu-label">{tr(it.label)}</span>
            <span className="menu-kbd">{it.sub ? '›' : keyText(it.shortcut ?? '')}</span>
          </button>
          {it.sub && sub === k && <div className="menu-sub"><MenuList items={it.sub} onDone={onDone} /></div>}
        </div>
      ))}
    </div>
  );
}

/** Small popup menu at a screen position (right-click on the drawing). */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', key); };
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 250), top = Math.min(y, window.innerHeight - 30 * items.length - 20);
  return <div ref={ref} className="context-menu" style={{ left, top }}><MenuList items={items} onDone={onClose} /></div>;
}

/** A ribbon button that opens a short list (e.g. Valves ▾: line valve, non-return valve, pressure-reducing …). */
export function RibbonDrop({ icon, label, items, title, on }: { icon: ReactNode; label: string; items: MenuItem[]; title?: string; on?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null), pop = useRef<HTMLDivElement>(null);
  // The ribbon scrolls sideways on narrow windows, which cuts off anything hanging below it: the list is drawn in a
  // layer of its own over the whole window, at the button's place.
  const [at, setAt] = useState({ left: 0, top: 0 });
  useEffect(() => {
    if (!open) return;
    const place = () => { const b = ref.current?.getBoundingClientRect(); if (b) setAt({ left: Math.max(8, Math.min(b.left, window.innerWidth - 268)), top: b.bottom + 3 }); };
    place();
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', key, true); window.removeEventListener('resize', place); };
  }, [open]);
  return (
    <div className="rdrop" ref={ref}>
      <button className={`rb ${on ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} title={title ?? label} onClick={() => setOpen((v) => !v)}>
        {icon}<span>{tr(label)} <i className="rcaret" aria-hidden="true">▾</i></span>
      </button>
      {open && createPortal(<div ref={pop} className="rpop" style={at}><MenuList items={items} onDone={() => setOpen(false)} /></div>, document.body)}
    </div>
  );
}
