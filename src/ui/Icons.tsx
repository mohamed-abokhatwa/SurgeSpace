// Line icons (24 × 24, currentColor) for the elements and the commands. Drawn for SurgeSpace.
import type { ReactNode } from 'react';
import type { ElementKind } from '../app/elements';

const P = ({ children, size = 18, title }: { children: ReactNode; size?: number; title?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
    {title && <title>{title}</title>}
    {children}
  </svg>
);

export const ELEMENT_ICONS: Record<ElementKind, ReactNode> = {
  junction: <><path d="M3 12h6M15 12h6" /><circle cx="12" cy="12" r="3" /></>,
  reservoir: <><path d="M2.5 7l4 11h11l4-11" /><path d="M4 11h16" /><path d="M10.3 7.2h3.4L12 9.4z" fill="currentColor" /><path d="M8 14.5h8" /></>,
  tank: <><path d="M4 6v12a1.5 1.5 0 001.5 1.5h13A1.5 1.5 0 0020 18V6" /><path d="M4 11h16" /><path d="M10.3 7.2h3.4L12 9.4z" fill="currentColor" /></>,
  levelSource: <><path d="M4 8v10a1.5 1.5 0 001.5 1.5h13A1.5 1.5 0 0020 18V8" /><path d="M4 13c2-1.6 3.4 1.6 5.4 0s3.4 1.6 5.3 0 3.3 1.2 5.3 0" /><path d="M12 9V3M9.8 5L12 2.8 14.2 5" /></>,
  pipe: <><path d="M3 17L10 10l4 3 7-7" /><circle cx="3" cy="17" r="1.6" /><circle cx="21" cy="6" r="1.6" /></>,
  pump: <><path d="M2 12.5h2.4M4.4 9.8v5.4M21.6 5.6v6" /><path d="M21.6 6.4H11.2a6.4 6.4 0 106.3 7.6c.2-1.1.2-2 .1-3.2h4" /><path d="M11.2 12.8c.2-2 1.4-3 3-3.2M11.2 12.8c-1.9-.8-2.6-2-2.2-3.6M11.2 12.8c-1.6 1.2-3 1.2-4.2.1M11.2 12.8c.3 2-.4 3.2-1.9 3.8M11.2 12.8c1.8.9 2.3 2.2 1.7 3.8" /></>,
  subPump: <><path d="M4 8v11a1.5 1.5 0 001.5 1.5h13A1.5 1.5 0 0020 19V8" /><path d="M4 12h5M15 12h5" strokeDasharray="2 2" /><rect x="9.5" y="13" width="5" height="5" rx="1.4" fill="currentColor" /><path d="M10 11h4M12 13V3h8" /></>,
  turbine: <><path d="M2 12h4M18 12h4" /><circle cx="12" cy="12" r="6" /><path d="M12 6c-2 2-2 4 0 6s2 4 0 6M6 12c2-2 4-2 6 0s4 2 6 0" /></>,
  lineValve: <><path d="M2 14h3M19 14h3" /><path d="M5 9.5v9l14-9v9z" /><path d="M12 14V6" /><ellipse cx="12" cy="5" rx="4" ry="1.4" /></>,
  nrv: <><path d="M2 12h3M19 12h3" /><rect x="5" y="6.5" width="14" height="11" rx="2" /><path d="M8 9v6M8 9l5.5 4" strokeWidth={2} /><path d="M12.5 14.7h4M15 13.2l1.5 1.5-1.5 1.5" strokeWidth={1.3} /></>,
  prv: <><path d="M2 15h3M19 15h3" /><path d="M5 10.5v9l14-9v9z" /><path d="M12 15V7" /><path d="M8 7a4 4 0 018 0z" /><path d="M16 6h4.5v7" strokeDasharray="2 1.8" /></>,
  psv: <><path d="M2 15h3M19 15h3" /><path d="M5 10.5v9l14-9v9z" /><path d="M12 15V7" /><path d="M8 7a4 4 0 018 0z" /><path d="M8 6H3.5v7" strokeDasharray="2 1.8" /></>,
  fcv: <><path d="M2 16h3M19 16h3" /><path d="M5 11.5v9l14-9v9z" /><path d="M12 16V8.5" /><path d="M6.5 8.5a5.5 5.5 0 0111 0z" /><path d="M9.5 6.3h5M13 4.9l1.5 1.4L13 7.7" strokeWidth={1.3} /></>,
  orifice: <><path d="M2 12h8M14 12h8" /><path d="M10 4v5M10 15v5M14 4v5M14 15v5" /><path d="M10 4h4M10 20h4" /></>,
  airVessel: <><rect x="7" y="2.5" width="10" height="15" rx="5" /><path d="M7 10h10" /><path d="M8.6 16.3L7.4 20M15.4 16.3l1.2 3.7M12 17.5V21M4 21h16" /></>,
  dipTank: <><rect x="7" y="5" width="10" height="13" rx="4.5" /><path d="M7 12h3.4M13.6 12H17" /><path d="M10.4 2v11M13.6 2v11M8.8 2h6.4" /><path d="M12 18v3M4 21h16" /></>,
  airValve: <><path d="M12 18.5V21M4 21h16" /><path d="M8 7.5h8v7l-2 4h-4l-2-4z" /><path d="M6.5 5.5C8 3 16 3 17.5 5.5z" /><circle cx="12" cy="11.5" r="2.2" fill="currentColor" /></>,
  standpipe: <><path d="M7 3v16h10V3" /><path d="M7 10h10" /><path d="M12 19v2M4 21h16" /></>,
  feedTank: <><path d="M5 3v9h14V3" /><path d="M5 7h14" /><path d="M12 12v2M8.5 14h7L12 18.5zM8.5 18.5h7M12 18.5V21M4 21h16" /></>,
  anticipator: <><path d="M12 19.5V21M4 21h16" /><path d="M8 19.5h8l-4-6zM12 13.5l6-4v8z" /><path d="M12 13.5V8" /><path d="M8 8a4 4 0 018 0z" /><path d="M12.6 4.8l-1.3 1.3h1.6l-1.2 1.2" strokeWidth={1.2} /></>,
  relief: <><path d="M12 19.5V21M4 21h16" /><path d="M8 19.5h8l-4-6zM12 13.5l6-4v8z" /><path d="M12 13.5V11l-2.5-1 5-1.8-5-1.8 5-1.8L12 3.5M9 2.5h6" /></>,
  blowoff: <><path d="M12 15.5V21M4 21h16" /><path d="M9.5 9.5h5l1.8 6H7.7z" fill="currentColor" /><path d="M12 6.5V3M7.8 7L6 4M16.2 7L18 4" /></>,
  burstDisc: <><path d="M12 15V21M4 21h16" /><path d="M6 15h12M6 8h12" /><path d="M8 12.8c2.5-3 5.5-3 8 0" strokeWidth={2} /></>,
};
export const ElIcon = ({ kind, size }: { kind: ElementKind; size?: number }) => <P size={size}>{ELEMENT_ICONS[kind]}</P>;

const ACTIONS = {
  select: <path d="M5 3l14 8-6 1.5L10 19z" />,
  pan: <><path d="M12 3v18M3 12h18" /><path d="M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" /></>,
  run: <path d="M7 4l13 8-13 8z" fill="currentColor" />,
  undo: <><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 010 10h-3" /></>,
  redo: <><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 000 10h3" /></>,
  open: <><path d="M3 7h6l2 2h10v10H3z" /></>,
  save: <><path d="M5 3h11l3 3v15H5z" /><path d="M8 3v5h7V3M8 21v-6h8v6" /></>,
  new: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M12 11v6M9 14h6" /></>,
  import: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></>,
  export: <><path d="M12 15V3M7 8l5-5 5 5" /><path d="M4 21h16" /></>,
  report: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 15h7M9 18h4" /></>,
  table: <><rect x="3" y="4" width="18" height="16" rx="1.5" /><path d="M3 9h18M3 14h18M9 4v16" /></>,
  cases: <><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="8" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /><path d="M17 14v6M14 17h6" /></>,
  health: <><path d="M12 21s-7-4.5-9-9.5C1.5 7 5 3 8.5 4.5 10 5 11 6 12 7.5 13 6 14 5 15.5 4.5 19 3 22.5 7 21 11.5 19 16.5 12 21 12 21z" /><path d="M7 12h3l1.5-3 2 5 1.5-2h2" /></>,
  setup: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>,
  catalogue: <><path d="M4 4h6a2 2 0 012 2v14a2 2 0 00-2-2H4z" /><path d="M20 4h-6a2 2 0 00-2 2v14a2 2 0 012-2h6z" /></>,
  wave: <><path d="M2 12c2-6 4-6 6 0s4 6 6 0 4-6 6 0 2 3 2 3" /></>,
  target: <><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></>,
  profile: <><path d="M3 18l5-7 4 3 4-6 5 4" /><path d="M3 21h18" /></>,
  graph: <><path d="M3 3v18h18" /><path d="M6 15l4-5 3 3 6-7" /></>,
  ops: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 015 .5c0 2-2.5 2-2.5 4M12 17v.01" /></>,
  fit: <><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></>,
  grid: <><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></>,
  magnet: <><path d="M6 3v8a6 6 0 0012 0V3h-4v8a2 2 0 01-4 0V3z" /></>,
  labels: <><path d="M3 7l4-4h8l4 4v10l-4 4H7l-4-4z" /><path d="M9 10h6M9 14h4" /></>,
  sizing: <><path d="M4 20L20 4M4 20v-6M4 20h6M20 4v6M20 4h-6" /></>,
  uncertainty: <><path d="M3 18c4 0 5-12 9-12s5 12 9 12" /><path d="M3 18c4 0 5-6 9-6s5 6 9 6" opacity=".5" /></>,
  delete: <><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></>,
  find: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
  theme: <><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 000 16z" fill="currentColor" /></>,
  units: <><path d="M3 17h18M6 17v-4M9 17v-6M12 17v-4M15 17v-6M18 17v-4" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></>,
  ai: <><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>,
  chat: <><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8M8 12h5" /></>,
  shield: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
};
export type ActionIcon = keyof typeof ACTIONS;
export const Ic = ({ name, size, title }: { name: ActionIcon; size?: number; title?: string }) => <P size={size} title={title}>{ACTIONS[name]}</P>;
