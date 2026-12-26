// The one window every dialog of the program uses: the same head, close button, body and foot.
import { useEffect, type FormEventHandler, type ReactNode } from 'react';
import { tr } from '../app/i18n';
import { Ic } from './Icons';

export function Modal({ title, label = title, onClose, children, wide, footer, icon, cls = '', width, onSubmit }: { title: string; label?: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode; icon?: ReactNode; cls?: string; width?: number; onSubmit?: FormEventHandler<HTMLFormElement> }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const inside = <>
    <div className="modal-head">{icon}<b>{tr(title)}</b><button type="button" className="btn ghost small icon" onClick={onClose} aria-label={tr('Close')}><Ic name="close" size={16} /></button></div>
    <div className="modal-body">{children}</div>
    {footer && <div className="modal-foot">{footer}</div>}
  </>, p = { className: `modal ${wide ? 'wide' : ''} ${cls}`, role: 'dialog', 'aria-modal': true, 'aria-label': tr(label), style: width ? { width: `min(${width}px, 100%)` } : undefined };
  return <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>{onSubmit ? <form {...p} onSubmit={onSubmit}>{inside}</form> : <div {...p}>{inside}</div>}</div>;
}
