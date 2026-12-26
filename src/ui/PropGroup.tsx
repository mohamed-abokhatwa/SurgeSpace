// The sections of the Properties panel. A section that can be switched on or off has its switch in the head, so what an element has is read at a glance.
import type { ReactNode } from 'react';

export interface GroupToggle { on: boolean; set: (v: boolean) => void; /** What it does: read when it is off, and said aloud with the switch. */ say: string }
export function Group({ title, children, right, open = true, toggle, icon }: { title: string; children?: ReactNode; right?: ReactNode; open?: boolean; toggle?: GroupToggle; icon?: ReactNode }) {
  return (
    <details className={`pgroup ${toggle ? (toggle.on ? 'tg on' : 'tg') : ''}`} open={toggle ? toggle.on : open}>
      <summary>{icon && <i className="pg-ic">{icon}</i>}<span>{title}</span>{right}{toggle && <input type="checkbox" role="switch" checked={toggle.on} title={toggle.say} aria-label={`${title}: ${toggle.say}`} onChange={(e) => toggle.set(e.target.checked)} />}</summary>
      <div className="pgroup-body">{toggle && !toggle.on && <p className="psay">{toggle.say}</p>}{children}</div>
    </details>
  );
}
