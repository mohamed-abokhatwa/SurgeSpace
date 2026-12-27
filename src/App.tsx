import { activeNet, mergeActive, runNet } from './engine/active';
import type { AirRunState } from './ui/AirView';
import type { AirWhatIf } from './engine/airMove';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { verdictOpen } from './engine/results';
import type { AirValveSuggestion, Check, VesselSizing } from './engine/analysis';
import { EXAMPLES } from './engine/cases';
import type { PipeEnvelope, TransientResult } from './engine/transient';
import { allEvents, defaultSettings, type Network, type Backdrop } from './engine/types';
import { call, replaceRun, callParallel, cancelAll, runStudy, verifyRun } from './ui/client';
import { TrustCard, TrustChip } from './ui/Trust';
import { Logo } from './ui/Logo';
import { fileName, isDesktop, openedFiles, openProjectFile, saveFile } from './app/desktop';
import { keyText } from './app/keys';
import { trustNow, type Trust } from './verify/trust';
import { openReceipt, receiptFromNotes } from './app/receipt';
import { Canvas, colorByPipes, surgeScale, type ColorBy, type ContourBy, type ColorMode, type Tool, type ValueLabel, type ViewOpts } from './ui/Canvas';
import { Timeline } from './ui/Timeline';
import { keepSession, lastSessionText } from './app/autosave';
import { surgeTrace } from './app/surgeEnd';
import { Fill } from './ui/Chart';
import { KeyData } from './ui/KeyData';
import type { StudyState } from './ui/ProtectView';
import type { CaseRun } from './ui/StandardCases';
import { DEFAULT_RATES, type Rates } from './app/autopilot/rates';
import type { ProtectionOption } from './app/autopilot/protect';
import { scenarioNet, type Scenario, type ScenarioResult } from './app/autopilot/scenarios';
import type { Diagnosis } from './app/diagnose';
import type { WhatIfRun } from './ui/WhatIf';
import { countAssumed, settle } from './app/guess';
import { ProtectionPanel } from './ui/panels';
import { PointHistory, ProfileView, type PipePoint } from './ui/ProfileView';
import { ProfilePicker, ProfileSet } from './ui/ProfileSet';
import { LicenceDialog, TellUsDialog, useLicence } from './license/LicenceDialog';
import { getLicence, initLicence, planLabel } from './license/licence';
import { AcademicAsk, RenewNote } from './license/Academic';
import { countRun } from './license/ask';
import { canTestAirValves } from './license/core';
import { defaultRoute, findRoute, download, pressureColor, PRESSURE_STOPS } from './ui/util';
import { MenuBar, ContextMenu, RibbonDrop, type Menu, type MenuItem } from './ui/MenuBar';
import { Backstage } from './ui/Backstage';
import { resultKpis } from './app/kpis';
import { ElIcon, Ic, type ActionIcon } from './ui/Icons';
import type { DipLimits, DipSizing } from './app/dipTank';
import { DipContext } from './ui/DipTankEditor';
import { ELEMENTS, EL, deviceDefaults, nodeDevices, removeDevice, type ElementKind } from './app/elements';
import { setUse, DEFAULTS, deleteElements, duplicateNodes, insertOnPipe, lengthsFromDrawing, reversePipe, splitPipe, addNode, type ElRef, type ElementDefaults } from './app/edit';
import { fmtQ, setUnits, uLabel, toShow, useUnits } from './app/units';
import { Properties } from './ui/Properties';
import { OperationsPanel } from './ui/Operations';
import { Scenarios, type ScenarioRows } from './ui/Scenarios';
import { PointPicker, RouteBar } from './ui/Route';
import { extendRoute, pointAtNode } from './ui/util';
import { addCase, addDesignCase, surgeFromTime, switchCase, syncActive } from './app/cases';
import { epsPipeColours, type EPSColour } from './ui/epsColours';
import { clock, type EPSResult } from './engine/eps';
import { applyDir, setLang, tr, useLang } from './app/i18n';
import type { Design, OptVar } from './engine/optimise';
import { Explorer } from './ui/Explorer';
import { GraphsView, type GraphItem } from './ui/GraphsView';
import { healthCheck } from './app/health';
import type { CommandContext, RunOutput } from './app/commands';
import { projectJson, upgradeProject } from './app/project';
import { AI_TASKS } from './ai/tasks';
import { initAITransport } from './ai/transport';
import { useAI } from './ai/accounts';
import { StartPage } from './ui/StartPage';
import type { IntakeSession } from './ui/IntakeWorkspace';
import type { AutopilotSetup } from './ui/AutopilotWorkspace';
import { RunScreen, type RunProg } from './ui/RunScreen';
import { Tour } from './ui/Tour';
import { Palette } from './ui/Palette';
import { PressureMap } from './ui/PressureMap';
import { addRecent, type RecentEntry } from './app/recent';
import { bootDone, bootStep } from './app/boot';

type LeftTab = 'explorer' | 'operations' | 'library' | 'backdrops';
/** The workflow stages: each shows its own tools, panels and results. */
export type Stage = 'build' | 'operate' | 'results' | 'protect' | 'report';
const STAGES: [Stage, string][] = [['build', 'Build'], ['operate', 'Operate'], ['results', 'Run & Results'], ['protect', 'Protect'], ['report', 'Report']];
type BottomTab = 'report' | 'whatif' | 'forces' | 'air' | 'filling' | 'section' | 'profile' | 'graphs' | 'checks' | 'tables' | 'cases' | 'events' | 'protection' | 'uncertainty' | 'log' | 'eps' | 'live';
/** The results-dock tabs of each stage (Charts holds the long section, the waterfall and the time histories). */
const DOCK_TABS: Record<Stage, BottomTab[]> = {
  build: ['section', 'tables'],
  operate: ['cases', 'events', 'filling', 'eps', 'live', 'tables'],
  results: ['profile', 'checks', 'forces', 'air', 'tables'],
  protect: ['protection', 'whatif', 'uncertainty', 'checks'],
  report: ['report', 'checks', 'profile', 'tables'],
};
const LEFT_OF: Partial<Record<Stage, LeftTab>> = { build: 'explorer', operate: 'operations', results: 'explorer' };
interface UncertaintyOut { runs: { label: string; maxHead: number; minPressure: number }[]; envelopes: PipeEnvelope[]; spread: { maxHead: [number, number]; minPressure: [number, number] } }

// panels and dialogs load when first opened, so the app starts quickly
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyNamed<M extends Record<string, any>, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  return lazy(() => load().then((m) => ({ default: m[name] as ComponentType<unknown> }))) as unknown as M[K];
}
const WhatIf = lazyNamed(() => import('./ui/WhatIf'), 'WhatIf');
const AirView = lazyNamed(() => import('./ui/AirView'), 'AirView');
const ForcesView = lazyNamed(() => import('./ui/ForcesView'), 'ForcesView');
const FillView = lazyNamed(() => import('./ui/FillView'), 'FillView');
const ChecksPanel = lazyNamed(() => import('./ui/Checks'), 'ChecksPanel');
const ResultBrief = lazyNamed(() => import('./ui/Checks'), 'ResultBrief');
const SectionEditor = lazyNamed(() => import('./ui/SectionEditor'), 'SectionEditor');
const ProtectView = lazyNamed(() => import('./ui/ProtectView'), 'ProtectView');
const StandardCases = lazyNamed(() => import('./ui/StandardCases'), 'StandardCases');
const ImportDialog = lazyNamed(() => import('./ui/ImportDialog'), 'ImportDialog');
const ReceiptDialog = lazyNamed(() => import('./ui/ReceiptDialog'), 'ReceiptDialog');
const ReportStage = lazyNamed(() => import('./ui/ReportStage'), 'ReportStage');
const DataSheets = lazyNamed(() => import('./ui/DataSheets'), 'DataSheets');
const LivePanel = lazyNamed(() => import('./ui/LivePanel'), 'LivePanel');
const MapDialog = lazyNamed(() => import('./ui/MapDialog'), 'MapDialog');
const LibraryPanel = lazyNamed(() => import('./ui/LibraryPanel'), 'LibraryPanel');
const ScriptDialog = lazyNamed(() => import('./ui/ScriptDialog'), 'ScriptDialog');
const WizardDialog = lazyNamed(() => import('./ui/WizardDialog'), 'WizardDialog');
const IntakeWorkspace = lazyNamed(() => import('./ui/IntakeWorkspace'), 'IntakeWorkspace');
const AutopilotWorkspace = lazyNamed(() => import('./ui/AutopilotWorkspace'), 'AutopilotWorkspace');
const EPSPanel = lazyNamed(() => import('./ui/EPSPanel'), 'EPSPanel');
const BackdropPanel = lazyNamed(() => import('./ui/BackdropPanel'), 'BackdropPanel');
const CataloguesDialog = lazyNamed(() => import('./ui/Dialogs'), 'CataloguesDialog');
const FindDialog = lazyNamed(() => import('./ui/Dialogs'), 'FindDialog');
const HealthDialog = lazyNamed(() => import('./ui/Dialogs'), 'HealthDialog');
const HelpDialog = lazyNamed(() => import('./ui/Dialogs'), 'HelpDialog');
const ProjectDialog = lazyNamed(() => import('./ui/Dialogs'), 'ProjectDialog');
const RunSetupDialog = lazyNamed(() => import('./ui/Dialogs'), 'RunSetupDialog');
const AIAccountsDialog = lazyNamed(() => import('./ui/AIPanel'), 'AIAccountsDialog');
const CopilotPanel = lazyNamed(() => import('./ui/AIPanel'), 'CopilotPanel');

// after start-up, fetch the panel and dialog code in the background so they open at once
if (typeof window !== 'undefined') {
  const warm = () => { for (const f of [() => import('./ui/Dialogs'), () => import('./ui/AIPanel'), () => import('./ui/DataSheets'), () => import('./ui/EPSPanel'), () => import('./ui/ReportStage'), () => import('./ui/ImportDialog'), () => import('./ui/LivePanel'), () => import('./ui/MapDialog'), () => import('./ui/WizardDialog'), () => import('./ui/IntakeWorkspace'), () => import('./ui/AutopilotWorkspace'), () => import('./ui/ScriptDialog'), () => import('./ui/LibraryPanel')]) void f().catch(() => {}); };
  const ric = (window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  window.addEventListener('load', () => (ric ? ric(warm, { timeout: 4000 }) : setTimeout(warm, 1500)));
}
/** Small ribbon button, stacked three high (secondary commands). */
function RS({ icon, label, onClick, disabled, title, on }: { icon: ActionIcon; label: string; onClick: () => void; disabled?: boolean; title?: string; on?: boolean }) {
  return <button className={`rs ${on ? 'on' : ''}`} onClick={onClick} disabled={disabled} title={title ?? tr(label)} aria-pressed={on}><Ic name={icon} size={16} /><span>{tr(label)}</span></button>;
}
/** A ribbon group: its buttons and its name underneath. */
function RG({ cap, children, cls = '' }: { cap: string; children: ReactNode; cls?: string }) {
  return <div className={`rgroup ${cls}`}><div className="rrow">{children}</div><div className="rcap">{tr(cap)}</div></div>;
}
/** Ribbon button (defined once, outside the app, so buttons keep their state between renders). */
function RB({ icon, el, label, on, onClick, disabled, title, accent }: { icon?: ActionIcon; el?: ElementKind; label: string; on?: boolean; onClick: () => void; disabled?: boolean; title?: string; accent?: boolean }) {
  return (
    <button className={`rb ${on ? 'on' : ''} ${accent ? 'accent' : ''}`} onClick={onClick} disabled={disabled} title={title ?? label} aria-pressed={on}>
      {el ? <ElIcon kind={el} size={20} /> : <Ic name={icon!} size={20} />}
      <span>{tr(label)}</span>
    </button>
  );
}

const LOADING = <div className="muted small" style={{ padding: 12 }}>Loading…</div>;

type Dialog = 'defaults' | 'receipt' | 'whatHappens' | 'data' | null | 'import' | 'setup' | 'catalogues' | 'health' | 'project' | 'help' | 'keys' | 'about' | 'find' | 'tellus' | 'ai' | 'map' | 'script' | 'wizard';

const blankModel = (): Network => ({
  name: 'Untitled model', description: '', nodes: [], pipes: [], pumps: [], valves: [],
  event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), duration: 60 },
});
const safeName = (s: string) => s.replace(/[^\w-]+/g, '_') || 'model';
const readLS = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeLS = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

/** The licence window opened at the form for students and teachers. */
const ACAD = 'academic';
export default function App() {
  const units = useUnits();
  const lang = useLang();
  useEffect(() => { applyDir(); }, []);
  const [net, setNetRaw] = useState<Network>(() => EXAMPLES[0].make());
  const netRef = useRef(net);
  netRef.current = net;
  const [stale, setStale] = useState(true);
  const isExample = useRef(true);
  const loads = useRef(0); // counts the models opened, so a run of the previous one cannot report into this one
  // ── undo / redo: snapshots; quick edits with the same label are merged into one step ──
  const past = useRef<Network[]>([]);
  const future = useRef<Network[]>([]);
  const lastEdit = useRef<{ label: string; t: number }>({ label: '', t: 0 });
  const [, setHistTick] = useState(0);
  const [result, setResult] = useState<TransientResult | null>(null);
  const [mode, setMode] = useState<ColorMode>('max');
  const setNet = useCallback((f: (n: Network) => Network, label = 'Edit') => {
    const cur = netRef.current;
    const next = settle(cur, f(cur));
    if (next === cur) return;
    const now = Date.now();
    if (!(lastEdit.current.label === label && now - lastEdit.current.t < 900 && label !== 'Move')) {
      past.current.push(cur);
      if (past.current.length > 150) past.current.shift();
    }
    lastEdit.current = { label, t: now };
    future.current = [];
    netRef.current = next;
    setNetRaw(next);
    setStale(true);
    isExample.current = false;
    setMode((m) => (m === 'surge' || m === 'pressure' || m === 'max' || m === 'min' || m === 'steady' ? 'plain' : m));
    setHistTick((k) => k + 1);
  }, []);
  /** After a step back or forward the same element stays selected, also when the step changed its name. */
  const reselect = (was: Network, is: Network) => setSelected((sel) => {
    const ids = (n: Network, t: ElRef['type']) => (t === 'node' ? n.nodes : t === 'pipe' ? n.pipes : t === 'pump' ? n.pumps : n.valves).map((x) => x.id);
    if (sel.length > 200) return sel;
    return sel.flatMap((r) => { const now = ids(is, r.type); if (now.includes(r.id)) return [r]; const old = new Set(ids(was, r.type)), came = now.filter((id) => !old.has(id)); return came.length === 1 ? [{ type: r.type, id: came[0] }] : []; });
  });
  const undo = useCallback(() => {
    const old = past.current.pop();
    if (!old) return;
    const prev = { ...old, backdrops: netRef.current.backdrops };
    future.current.push(netRef.current);
    netRef.current = prev; reselect(future.current[future.current.length - 1], prev);
    setNetRaw(prev); setStale(true); lastEdit.current = { label: '', t: 0 }; setHistTick((k) => k + 1);
  }, []);
  const redo = useCallback(() => {
    const later = future.current.pop();
    if (!later) return;
    const nx = { ...later, backdrops: netRef.current.backdrops };
    past.current.push(netRef.current);
    netRef.current = nx; reselect(past.current[past.current.length - 1], nx);
    setNetRaw(nx); setStale(true); lastEdit.current = { label: '', t: 0 }; setHistTick((k) => k + 1);
  }, []);

  const lic = useLicence();
  const licRef = useRef(lic);
  licRef.current = lic;
  const [licReason, setLicReason] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // launch screen steps, then fade into the start page or the workspace
    bootStep('Checking licence…');
    void initLicence().finally(() => { bootStep('Opening workspace…'); requestAnimationFrame(() => requestAnimationFrame(bootDone)); });
  }, []);
  const allowed = (ok: boolean, reason: string) => { if (!ok) setLicReason(reason); return ok; };

  const [checks, setChecks] = useState<Check[]>([]);
  const [unc, setUnc] = useState<(UncertaintyOut & { checks?: Check[] }) | null>(null);
  const [airRun, setAirRun] = useState<AirRunState | null>(null);
  const [sizing, setSizing] = useState<VesselSizing | null>(null);
  const [airSugg, setAirSugg] = useState<AirValveSuggestion[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [frameRaw, setFramePos] = useState(0), framePos = result && !(frameRaw <= result.times.length - 1) ? 0 : frameRaw; // a new result may be shorter than the one before
  const [flowDashes, setFlowDashes] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [byHand, setByHand] = useState<'vessel' | 'air' | null>(null);
  const [scRows, setScRows] = useState<ScenarioRows>({}), [routing, setRouting] = useState<string[] | null>(null); // results of the scenarios; the route being picked on the drawing
  const [pin, setPin] = useState<PipePoint | null>(null); // the point whose history is drawn beside the long section
  const [wholeRun, setWholeRun] = useState(false);
  const [pasteLevels, setPasteLevels] = useState(false);
  const [study, setStudy] = useState<StudyState | null>(null);
  const [studyBusy, setStudyBusy] = useState(false);
  const [rates, setRatesRaw] = useState<Rates>(() => { try { return { ...DEFAULT_RATES, ...JSON.parse(readLS('surgespace.rates') ?? '{}') as Partial<Rates> }; } catch { return DEFAULT_RATES; } });
  const setRates = (x: Rates) => { setRatesRaw(x); writeLS('surgespace.rates', JSON.stringify(x)); };
  const [caseRun, setCaseRun] = useState<CaseRun | null>(null);
  const [casesOff, setCasesOff] = useState<Set<string>>(new Set());
  const [casesMsg, setCasesMsg] = useState<string | null>(null);
  const askedData = useRef(-1); // the opened model whose assumed values were already asked about
  const routeByHand = useRef(false);
  const [split, setSplit] = useState(() => { const v = Number(readLS('surgespace.split')); return v > 0.15 && v < 0.85 ? v : window.innerHeight < 860 ? 0.65 : 0.58; }); // on a small laptop the charts need the larger part
  const playingRef = useRef(false);
  playingRef.current = playing;
  const [speedSel, setSpeed] = useState(0); // 0 = chosen so the surge plays in about 20 s
  const [selected, setSelected] = useState<ElRef[]>([]);
  const [route, setRoute] = useState<[string, string]>(() => defaultRoute(net)), [via, setVia] = useState<string[]>([]);
  const [graphs, setGraphs] = useState<GraphItem[]>([]);
  const [left, setLeft] = useState<LeftTab>('explorer'), [look, setLook] = useState<{ box: { x0: number; y0: number; x1: number; y1: number }; key: number }>(), [aim, setAim] = useState<{ label: string; onPoint: (p: { x: number; y: number }, node?: string, link?: { type: 'pipe' | 'pump' | 'valve'; id: string; u: number }) => void } | null>(null);
  const [bottom, setBottom] = useState<BottomTab>('profile');
  const [dock, setDock] = useState<'normal' | 'max' | 'min'>('normal');
  const [dialog, setDialog] = useState<Dialog>(null);
  const runSeq = useRef(0); // the latest run asked for
  const [runProg, setRunProg] = useState<RunProg | null>(null);
  const [profView, setProfView] = useState<'section' | 'waterfall'>('section');
  const [probe, setProbe] = useState<{ pipe: string; s: number; from: 'map' | 'profile' } | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [home, setHome] = useState(() => readLS('surgespace.start') !== 'off'), homeRef = useRef(home); homeRef.current = home;
  const [showAtStart, setShowAtStartRaw] = useState(() => readLS('surgespace.start') !== 'off');
  const setShowAtStart = (v: boolean) => { setShowAtStartRaw(v); writeLS('surgespace.start', v ? 'on' : 'off'); };
  const lastSession = useMemo(() => { try { const s2 = readLS('surgespace.autosave'); return s2 ? upgradeProject(JSON.parse(s2)) : null; } catch { return null; } }, []);
  const [toast, setToast] = useState<string[] | null>(null);
  const [theme, setTheme] = useState<'auto' | 'light' | 'dark'>(() => (readLS('surgespace.theme') as 'auto' | 'light' | 'dark') || 'auto');
  const [tool, setTool] = useState<Tool>('select');
  const [viewOpts, setViewOpts] = useState<ViewOpts>({ ids: true, values: 'none', grid: true, snap: false, colorBy: 'none', north: true, fresh: readLS('surgespace.look') !== 'classic' });
  const [defaults, setDefaults] = useState<ElementDefaults>({ ...DEFAULTS, guess: true });
  const [cursorW, setCursorW] = useState<{ x: number; y: number } | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [ctx, setCtx] = useState<{ x: number; y: number; ref: ElRef | null; world: { x: number; y: number }; u?: number } | null>(null);
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);
  const [right, setRight] = useState<'props' | 'ai'>('props');
  const [stage, setStage] = useState<Stage>('build');
  const [backstage, setBackstage] = useState(false);
  const [epsRes, setEpsRes] = useState<{ r: EPSResult; net: Network } | null>(null);
  const [epsK, setEpsK] = useState(0);
  const [epsColour, setEpsColour] = useState<EPSColour>('none');
  const [caseRes, setCaseRes] = useState<{ id: string; name: string; envelopes: PipeEnvelope[]; net?: Network; result?: TransientResult }[]>([]);
  const [whatIf, setWhatIf] = useState<WhatIfRun | null>(null);
  const [keptRun, setKeptRun] = useState<{ id: string; name: string; net: Network; result: TransientResult } | null>(null);
  const [runsOff, setRunsOff] = useState<string[]>([]);
  const [overlayIds, setOverlayIds] = useState<string[]>([]);
  const [aiQueued, setAiQueued] = useState<{ prompt: string; label: string } | null>(null);
  const ai = useAI();
  useEffect(() => { void initAITransport(); }, []);
  useEffect(() => { const f = (e: Event) => setToast((e as CustomEvent<string[]>).detail); window.addEventListener('surgespace-toast', f); return () => window.removeEventListener('surgespace-toast', f); }, []);
  // the first pipe is drawn: its long section opens below the drawing
  const hadPipes = useRef(true);
  useEffect(() => {
    if (!net.pipes.length) { hadPipes.current = false; return; }
    if (!hadPipes.current && tool === 'select') { hadPipes.current = true; setSelected([]); if (stage === 'build') { setBottom('section'); setDock((d) => (d === 'min' ? 'normal' : d)); } }
  }, [net.pipes.length, tool]); // eslint-disable-line react-hooks/exhaustive-deps
  // notes leave by themselves after a while (errors stay until closed); the run log keeps them
  useEffect(() => { if (!toast || /to fix|cannot|failed|error/i.test(toast.join(' '))) return; const t = setTimeout(() => setToast(null), 14000); return () => clearTimeout(t); }, [toast]);
  // on a laptop the results need the width: the left pane folds to a strip there, and comes back for drawing
  const folded = useRef(false);
  useEffect(() => {
    if (stage === 'results' && showLeft && window.innerWidth < 1600) { folded.current = true; setShowLeft(false); }
    else if ((stage === 'build' || stage === 'operate') && folded.current) { folded.current = false; setShowLeft(true); }
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  // the last run and the model it was made for (the copilot only reads results that match the current model)
  const lastRun = useRef<{ out: RunOutput; net: Network } | null>(null);
  // copilot conversation: kept outside the model (so it never makes results look out of date) and saved with it
  const copilotRef = useRef<Network['copilot']>(undefined);

  useEffect(() => {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    writeLS('surgespace.theme', theme);
  }, [theme]);
  // autosave (recover from File menu)
  useEffect(() => {
    if (isExample.current) return;
    const t = setTimeout(() => { const full = { ...net, copilot: copilotRef.current, cases: net.cases ? syncActive(net) : undefined }; void keepSession(projectJson(full), () => projectJson({ ...full, cases: undefined, activeCase: undefined, backdrops: undefined })).then((ok) => setSavedAt(ok ? Date.now() : null)); }, 1500);
    return () => clearTimeout(t);
  }, [net]);

  /** Run the model. With `strict` (the copilot), problems are thrown as errors instead of shown. */
  const run = useCallback(async (n: Network = netRef.current, strict = false, play = false): Promise<RunOutput | undefined> => {
    const f = licRef.current.features;
    if (!isExample.current && n.pipes.length > f.maxPipes) {
      const msg = `This model has ${n.pipes.length} pipes. The Free plan runs your own models up to ${f.maxPipes} pipes (built-in examples run at any size). Start a free trial or activate a licence to run it.`;
      if (strict) throw new Error(msg);
      setLicReason(msg);
      return;
    }
    const errs = healthCheck(n).filter((i) => i.level === 'error');
    if (errs.length) {
      if (strict) throw new Error(`The model has ${errs.length} error(s) to fix first: ${errs.slice(0, 8).map((e) => `${e.title}${e.detail ? ` (${e.detail})` : ''}`).join('; ')}`);
      setToast([`The model has ${errs.length} error${errs.length > 1 ? 's' : ''} to fix first:`, ...errs.slice(0, 5).map((e) => e.title), 'Open Analysis → Model Health Check for the full list.']); return;
    }
    // values nobody entered yet: ask once per model, before the first run
    if (play && askedData.current !== loads.current && countAssumed(n) > 0) { setDialog('data'); return; }
    // with nothing happening there is no surge to see: ask what the run is for
    if (play && !allEvents(n).length && (n.pumps.length || n.valves.length)) { setDialog('whatHappens'); return; }
    const model = loads.current;
    const mine = ++runSeq.current, gone = () => model !== loads.current || mine !== runSeq.current; // another model was opened while this one was running
    setBusy('Running…');
    setPlaying(false);
    const t0 = performance.now();
    setRunProg({ stage: 'steady', t0 });
    let lastP = 0;
    try {
      replaceRun();
      const out = await call<{ result: TransientResult; checks: Check[] }>({ type: 'run', net: n }, (m, d) => {
        if (gone()) return;
        setBusy(m);
        if (!d) return;
        const tNowP = performance.now();
        if (d.stage === 'surge' && d.frac > 0 && d.frac < 1 && tNowP - lastP < 60) return; // at most ~16 updates a second
        lastP = tNowP;
        setRunProg((p) => ({ ...(p ?? { t0 }), ...d }));
      });
      if (gone()) return;
      setRunProg((p) => (p ? { ...p, stage: 'done', elapsed: (performance.now() - t0) / 1000 } : p));
      setTimeout(() => setRunProg((p) => (p?.stage === 'done' ? null : p)), 750);
      lastRun.current = { out, net: n };
      setResult(out.result); if (play && getLicence().plan === 'academic') countRun();
      setChecks(out.checks);
      setUnc(null);
      setStale(netRef.current !== n);
      setFramePos(0);
      setPin(null); setWholeRun(false);
      if (play) {
        // a run started by the user plays out from t = 0, so the surge is seen building up wave by wave
        setMode('surge'); setFlowDashes(true); setBottom((b) => (b === 'graphs' ? b : 'profile')); setDock((d) => (d === 'min' ? 'normal' : d));
        setTimeout(() => { setFramePos(0); setPlaying(true); }, 800);
      } else setMode((m) => (m === 'plain' ? 'max' : m));
      setGraphs((g) => {
        const valid = g.filter((it) => it.ref.type !== 'node' || out.result.nodeHead[it.ref.id]);
        if (valid.length) return valid;
        const hit = [n.event, ...(n.extraEvents ?? [])].flatMap((e) => e.targets), pu = n.pumps.find((x) => hit.includes(x.id)) ?? n.pumps[0], va = n.valves.find((x) => hit.includes(x.id)) ?? n.valves[0];
        const pick = [hit.includes(va?.id) ? va.from : pu?.to, n.nodes.find((x) => x.airValve || x.vessel)?.id, pu ? undefined : va?.from].filter((x): x is string => !!x && !!out.result.nodeHead[x]);
        const ids = pick.length ? pick : n.nodes.filter((x) => x.kind === 'junction').slice(0, 2).map((x) => x.id);
        return [...new Set(ids)].map((id): GraphItem => ({ ref: { type: 'node', id }, v: 'p' })).concat(va && (hit.includes(va.id) || !pu) ? [{ ref: { type: 'valve', id: va.id }, v: 'q' }, { ref: { type: 'valve', id: va.id }, v: 'open' }] : pu ? [{ ref: { type: 'pump', id: pu.id }, v: 'q' }, { ref: { type: 'pump', id: pu.id }, v: 'spd' }] : []);
      });
      const say = out.result.warnings.filter((w) => !/^Run lengthened/.test(w)); // how long the run was made stands in the run log
      if (say.length && !strict && !homeRef.current) setToast(say.slice(0, 6));
      if (!strict) setStage('results');
      return out;
    } catch (e) {
      if (gone() && !strict) return;
      setRunProg(null);
      if (strict) throw e;
      setToast([(e as Error).message]);
    } finally {
      if (!gone()) setBusy(null);
    }
  }, []);
  // every run is calculated a second time by the separate program, beside whatever goes on
  const [checked, setChecked] = useState<{ result: TransientResult; trust: Trust | null } | null>(null);
  useEffect(() => {
    if (!result || lastRun.current?.out.result !== result) return; let on = true; const n = lastRun.current.net;
    setChecked({ result, trust: null }); const t = setTimeout(() => { verifyRun(n, result).then((x) => { if (on) setChecked({ result, trust: x }); }, () => { if (on) setChecked(null); }); }, 400);
    return () => { on = false; clearTimeout(t); };
  }, [result]);
  const trust = useMemo(() => (result && checked?.result === result && checked.trust ? trustNow(net, result, checked.trust) : null), [checked, result, net]), verifying = !!result && checked?.result === result && !checked.trust;
  /** Notes about the model that do not touch the calculation: the results stay valid. */
  const annotate = useCallback((f: (n: Network) => Network) => setNetRaw((n) => { const x = f(n); netRef.current = x; return x; }), []);
  /** Drawings under the model: they change nothing that is calculated, so the results stay. */
  const setDrops = (f: (d: Backdrop[]) => Backdrop[], _label?: string, crs?: Network['crs']) => annotate((n) => { const d = f(n.backdrops ?? []); return { ...n, backdrops: d.length ? d : undefined, ...(crs && !n.crs ? { crs } : {}) }; });
  useEffect(() => { const f = () => setDialog('about'); window.addEventListener('surgespace:about', f); return () => window.removeEventListener('surgespace:about', f); }, []); // the macOS menu
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; run(); } }, [run]);

  /** The model without what is out of use in this case: what results are about. */
  const act = useMemo(() => (result ? runNet(net) : activeNet(net)), [net, !!result]); // eslint-disable-line react-hooks/exhaustive-deps
  const trace = useMemo(() => (result ? surgeTrace(result) : null), [result]);
  const fEnd = result && trace ? (wholeRun ? result.times.length - 1 : trace.fEnd) : 0;
  const speed = speedSel || (result ? [0.25, 0.5, 1, 2, 4, 8, 16].reduce((a, b) => (Math.abs(Math.log(result.times[fEnd] / 20 / b)) < Math.abs(Math.log(result.times[fEnd] / 20 / a)) ? b : a), 1) : 1);
  useEffect(() => {
    if (!playing || !result) return;
    let raf = 0, last = performance.now();
    const T = result.times, frameDt = T.length > 1 ? T[1] - T[0] : 1;
    const tick = (now: number) => {
      const adv = (((now - last) / 1000) * speed) / frameDt;
      last = now;
      setFramePos((f) => { const nf = f + adv; if (nf >= fEnd) { setPlaying(false); return fEnd; } return nf; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, result, speed, fEnd]);

  const load = (n: Network, notes: string[] = [], example = false, how: RecentEntry['how'] = 'opened') => {
    loads.current++;
    setBusy(null); setRunProg(null); setPlaying(false); setPin(null); routeByHand.current = false;
    isExample.current = example;
    setHome(false);
    if (!example) void addRecent(n, how);
    past.current = []; future.current = [];
    netRef.current = n; file.current = null;
    setNetRaw(n);
    setStale(true); setResult(null); setChecks([]); setUnc(null); setSizing(null); setAirSugg(null); setSelected([]); setGraphs([]);
    lastRun.current = null;
    copilotRef.current = n.copilot;
    setEpsRes(null); setEpsK(0); setEpsColour('none');
    setRoute(defaultRoute(n));
    setFitKey((k) => k + 1);
    setMode('plain');
    setTool('select');
    if (n.receipt && how === 'imported') { setToast(null); setDialog('receipt'); } else setToast(notes.length ? notes : null);
    if (n.nodes.some((x) => x.kind === 'reservoir') && n.pipes.length && example) setTimeout(() => run(n), 50);
  };
  const setProject = (n: Network, label: string) => {
    if (label === 'Switch scenario' || label === 'Delete scenario') {
      past.current = []; future.current = [];
      netRef.current = n; setNetRaw(n); setResult(null); setStale(true); setSelected([]); setMode('plain');
      return;
    }
    setNet(() => n, label);
  };

  // keep the profile route valid as nodes are added, renamed or deleted
  useEffect(() => {
    const ids = new Set(net.nodes.map((n) => n.id));
    if (!routeByHand.current || !ids.has(route[0]) || !ids.has(route[1]) || route[0] === route[1]) { const d = defaultRoute(net); if (d[0] !== route[0] || d[1] !== route[1]) setRoute(d); }
  }, [net.nodes, net.pipes]); // eslint-disable-line react-hooks/exhaustive-deps
  // the route on the screen: its two ends, with the nodes between them when a saved profile gives them
  const routePath = useMemo(() => (via.length && via[0] === route[0] && via[via.length - 1] === route[1] && via.every((id) => net.nodes.some((n) => n.id === id)) ? via : [route[0], route[1]]), [route, via, net.nodes]);
  const ticked = useMemo(() => (net.profiles ?? []).filter((p) => p.on), [net.profiles]), several = ticked.length > 1;
  const openPath = (p: string[]) => { routeByHand.current = true; setVia(p.length > 2 ? p : []); setRoute([p[0], p[p.length - 1]]); annotate((n) => (n.profiles?.some((x) => x.on) ? { ...n, profiles: n.profiles.map((x) => ({ ...x, on: undefined })) } : n)); };
  const routeSet = useMemo(() => new Set((routing ? [routing] : several ? ticked.map((p) => p.path) : [routePath]).flatMap((p) => (findRoute(act, p) ?? []).filter((h) => h.kind === 'pipe').map((h) => h.id))), [act, routePath, ticked, several, routing]);

  // ── the route picked on the drawing, and the point whose pressure is drawn over time ──
  const stopRouting = () => { setRouting(null); setAim(null); };
  const startRouting = () => { setTool('select'); setPlaying(false); setRouting([]); if (dock === 'max') setDock('normal'); };
  const finishRouting = (save: boolean) => { const p = routing; stopRouting(); if (!p || p.length < 2) return; openPath(p); if (save) annotate((n) => { const all = n.profiles ?? [], names = new Set(all.map((x) => x.name)); let name = `${p[0]} → ${p[p.length - 1]}`; for (let k = 2; names.has(name); k++) name = `${p[0]} → ${p[p.length - 1]} (${k})`; return { ...n, profiles: [...all, { name, path: p }] }; }); if (!['section', 'profile', 'filling'].includes(bottom)) openTab(result ? 'profile' : 'section'); };
  const pointAt = (ref: ElRef, u = 0.5): PipePoint | null => { if (ref.type === 'node') return pointAtNode(act, ref.id, routeSet); const p = ref.type === 'pipe' ? act.pipes.find((x) => x.id === ref.id) : undefined; return p ? { pipe: p.id, s: u * p.length } : null; };
  const pickPoint = () => { if (aim) { setAim(null); return; } setPlaying(false); setAim({ label: tr('Click a pipe or a node: its pressure over time is drawn'), onPoint: (_p, node, link) => { const q = node ? pointAt({ type: 'node', id: node }) : link ? pointAt({ type: link.type, id: link.id }, link.u) : null; if (q) { setPin(q); setAim(null); } } }); };
  const routeAim = routing ? { label: '', onPoint: (_p: { x: number; y: number }, node?: string, link?: { type: 'pipe' | 'pump' | 'valve'; id: string; u: number }) => { if (!node && !link) return; const next = extendRoute(act, routing, { node, link }); if (next) setRouting(next); else setToast([tr('No pipe joins this to the route so far.')]); } } : null;

  const select = useCallback((refs: ElRef[], additive?: boolean) => {
    setSelected((cur) => {
      if (!additive) return refs;
      const keys = new Set(cur.map((r) => `${r.type}:${r.id}`));
      const out = [...cur];
      for (const r of refs) { const k = `${r.type}:${r.id}`; if (keys.has(k)) { if (refs.length === 1) return out.filter((x) => `${x.type}:${x.id}` !== k); } else out.push(r); }
      return out;
    });
    if (refs.length === 1 && refs[0].type === 'node' && result?.nodeHead[refs[0].id] && !additive) {
      const id = refs[0].id;
      setGraphs((g) => (g.some((x) => x.ref.id === id) ? g : [...g.slice(-5), { ref: { type: 'node', id }, v: 'p' }]));
    }
  }, [result]);
  const edit = useCallback((f: (n: Network) => Network, sel?: ElRef[], label?: string) => {
    const empty = !netRef.current.nodes.length;
    setNet(f, label); if (sel) setSelected(sel);
    // the first source is in place: the next thing to draw is the pipe from it
    if (empty && netRef.current.nodes.length === 1 && netRef.current.nodes[0].kind === 'reservoir') setTool('pipe');
  }, [setNet]);

  const doUncertainty = async () => {
    if (!allowed(lic.features.uncertainty, 'Uncertainty (worst-case) analysis is part of SurgeSpace Pro.')) return;
    setBusy('Uncertainty runs…');
    try {
      const out = await call<{ uncertainty: UncertaintyOut; checks: Check[] }>({ type: 'uncertainty', net }, (m) => setBusy(m));
      setUnc({ ...out.uncertainty, checks: out.checks }); openTab('uncertainty'); // the checks of the run itself stay as they are
    } catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
  };
  /** The same operation with the air that came in moving along the pipes. */
  const doAirRuns = async (restart?: number) => {
    if (!allowed(lic.features.uncertainty, 'Runs with moving air are part of SurgeSpace Pro.') || !result) return;
    const n = act, base = { duration: result.settle?.duration ?? n.settings.duration, dt: result.dt }; setAirRun({ net: n, out: null, msg: tr('Running…') });
    try { const out = await call<{ air: AirWhatIf }>({ type: 'airMoves', net: n, base, restart }, (m) => setAirRun((x) => (x && !x.out ? { ...x, msg: m } : x))); setAirRun({ net: n, out: out.air }); } catch (e) { setAirRun(null); setToast([(e as Error).message]); }
  };
  /** Design, test and compare the protection; each design shows as soon as it is tested. */
  const doStudy = async () => {
    if (!allowed(lic.features.protectionSizing, 'Comparing protection options is part of SurgeSpace Pro.')) return;
    const n = netRef.current, errs = healthCheck(n).filter((i) => i.level === 'error');
    if (errs.length) { setToast(['The model has errors to fix first:', ...errs.slice(0, 5).map((e) => e.title)]); return; }
    if (openReceipt(n)) { setDialog('receipt'); setToast([tr('Before protection is designed: confirm what the import could not take from the file, or put in by itself.')]); return; }
    const live = (f: (x: StudyState) => StudyState) => setStudy((x) => (x && x.net === n ? f(x) : x));
    setStudy({ net: n, scenarios: [], base: [], options: [], message: 'Choosing the cases…' }); setStudyBusy(true);
    try {
      const out = await runStudy(n, { rates, onMessage: (m) => live((x) => ({ ...x, message: m })), onBase: (scenarios, base) => live((x) => ({ ...x, scenarios, base })), onOption: (o) => live((x) => ({ ...x, options: [...x.options.filter((q) => q.id !== o.id), o] })) });
      live((x) => ({ ...x, scenarios: out.scenarios, base: out.study.base, options: out.study.options, done: out.study, message: '' }));
    } catch (e) { const m = (e as Error).message; if (m === 'Cancelled') setStudy((x) => (x && x.options.length ? { ...x, message: '', error: tr('Stopped: only the designs tested so far are listed.') } : null)); else live((x) => ({ ...x, message: '', error: m })); }
    finally { setStudyBusy(false); }
  };
  const applyDesign = (o: ProtectionOption) => {
    setNet((n) => { const gov = study?.scenarios.find((x) => x.governing) ?? study?.scenarios[0], ev = gov && o.events?.[gov.id]; return { ...n, ...mergeActive(n, o.net), ...(ev ? { event: ev[0], extraEvents: ev.length > 1 ? ev.slice(1) : undefined } : {}) }; }, `Use ${o.name}`);
    setSelected([]); void run(undefined, false, true);
  };
  /** The design kept as a scenario on top of the open one, which stays open: the comparison and the results still hold. */
  const keepAsScenario = (o: ProtectionOption) => {
    const cur = netRef.current;
    if (cur.cases?.some((c) => c.name === o.name)) { setToast([`“${o.name}” ${tr('is already a scenario.')}`]); return; }
    const next = addDesignCase(cur, o.name, (n) => ({ ...n, ...mergeActive(n, o.net) }));
    past.current.push(cur); future.current = []; lastEdit.current = { label: 'New scenario', t: 0 }; setHistTick((k) => k + 1);
    netRef.current = next; setNetRaw(next); isExample.current = false;
    setStudy((x) => (x && x.net === cur ? { ...x, net: next } : x)); setCaseRun((x) => (x && x.net === cur ? { ...x, net: next } : x));
    setToast([`“${o.name}” ${tr('added as a scenario. Open it under Operate, Scenarios.')}`]);
  };
  const doCases = async (list: Scenario[]) => {
    const n = netRef.current;
    setCaseRun({ net: n, rows: {} }); setCasesMsg(`${tr('Running')} ${list.length} ${tr('cases')}…`);
    try {
      const out = await callParallel<{ row: ScenarioResult }>(list.map((scenario) => ({ type: 'scenario' as const, net: n, scenario })), (d, t) => setCasesMsg(`${d} ${tr('of')} ${t} ${tr('done')}`));
      setCaseRun({ net: n, rows: Object.fromEntries(list.map((x, k) => [x.id, out[k] instanceof Error ? (out[k] as Error).message : (out[k] as { row: ScenarioResult }).row])) });
    } catch (e) { if ((e as Error).message !== 'Cancelled') setToast([(e as Error).message]); } finally { setCasesMsg(null); }
  };
  const openCase = (sc: Scenario) => {
    // a case with a branch shut is another model: it opens beside this one, which stays whole
    if (sc.shut?.length) { const p = addCase(net, sc.name); setProject({ ...p, ...scenarioNet(net, sc), cases: p.cases, activeCase: p.activeCase } as Network, `Scenario: ${sc.name}`); void run(undefined, false, true); return; }
    setNet((n) => ({ ...n, event: sc.events[0] ?? { kind: 'none', targets: [], start: 1 }, extraEvents: sc.events.length > 1 ? sc.events.slice(1) : undefined, pumps: sc.pumpsOn ? n.pumps.map((p) => ({ ...p, on: sc.pumpsOn!.includes(p.id) })) : n.pumps, settings: { ...n.settings, duration: Math.max(n.settings.duration, sc.duration) } }), `Scenario: ${sc.name}`);
    void run(undefined, false, true);
  };
  const showCheck = (d: NonNullable<Diagnosis['show']>) => {
    if (d.pipe) { setSelected([{ type: 'pipe', id: d.pipe }]); if (d.s !== undefined) setPin({ pipe: d.pipe, s: d.s }); } else if (d.node) setSelected([{ type: 'node', id: d.node }]);
    if (d.t !== undefined && result) { let k = 0; while (k < result.times.length - 1 && result.times[k] < d.t!) k++; setPlaying(false); setFramePos(k); setMode('surge'); } else setMode(d.view === 'min' ? 'min' : 'max');
    setProfView('section'); setBottom('profile'); if (dock !== 'normal') setDock('normal'); if (!DOCK_TABS[stage].includes('profile')) setStage('results');
  };
  const fixCheck = (d: NonNullable<Diagnosis['fix']>) => {
    if (d.kind === 'compare') { goStage('protect'); setBottom('protection'); if (lic.features.protectionSizing && !studyBusy && (!study || study.net !== netRef.current)) void doStudy(); return; }
    if (d.kind === 'closure') { goStage('operate'); setShowLeft(true); setLeft('operations'); return; }
    if (d.ref) setSelected([{ type: d.kind === 'pump' ? 'pump' : d.kind === 'pipe' ? 'pipe' : 'node', id: d.ref }]);
    setShowRight(true); setRight('props');
  };
  /** Keep the present results, to be drawn beside the next run. */
  const keepRun = () => { if (!result) return; const at = new Date(); setKeptRun({ id: 'kept', name: `${tr('Kept run')} ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`, net, result }); setRunsOff((o) => o.filter((x) => x !== 'kept')); };
  const otherRuns = useMemo(() => [...(keptRun && keptRun.result !== result ? [keptRun] : []), ...caseRes.filter((c): c is typeof c & { net: Network; result: TransientResult } => !!c.result && !!c.net && c.id !== net.activeCase)].slice(0, 6), [keptRun, caseRes, result, net.activeCase]);
  const doSize = async (node: string) => {
    if (!allowed(lic.features.protectionSizing, 'Automatic air vessel sizing is part of SurgeSpace Pro.')) return;
    setBusy('Sizing air vessel…');
    try { const out = await call<{ sizing: VesselSizing }>({ type: 'sizeVessel', net, node }, (m) => setBusy(`Sizing air vessel · ${m}`)); setSizing(out.sizing); }
    catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
  };
  const doSizeDip = async (node: string, limits: DipLimits): Promise<DipSizing | null> => {
    if (!allowed(lic.features.protectionSizing, 'Automatic sizing of dipping-tube tanks is part of SurgeSpace Pro.')) return null;
    setBusy('Sizing the tank…');
    try { return (await call<{ dip: DipSizing }>({ type: 'sizeDip', net: netRef.current, node, limits }, (m) => setBusy(`Sizing the tank · ${m}`))).dip; }
    catch (e) { setToast([(e as Error).message]); return null; } finally { setBusy(null); }
  };
  const doAir = async () => {
    if (!allowed(lic.features.protectionSizing, 'Automatic air valve sizing is part of SurgeSpace Pro.')) return;
    setBusy('Sizing air valves…');
    try { const out = await call<{ airValves: AirValveSuggestion[] }>({ type: 'airValves', net }, (m) => setBusy(m)); setAirSugg(out.airValves); }
    catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
  };

  const doEPS = async (n: Network = netRef.current): Promise<EPSResult | undefined> => {
    if (!n.nodes.some((x) => x.kind === 'reservoir')) { setToast(['The model needs a reservoir or tank.']); return; }
    setBusy(tr('Daily operation…'));
    try {
      const out = await call<{ eps: EPSResult }>({ type: 'eps', net: n }, (m) => setBusy(m));
      setEpsRes({ r: out.eps, net: n }); setEpsK(0); openTab('eps');
      return out.eps;
    } catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
  };
  const doSkeleton = async () => {
    const cur = netRef.current;
    const { skeletonise } = await import('./engine/skeleton');
    const sk = skeletonise(cur, { keep: selected.filter((r) => r.type === 'node').map((r) => r.id) });
    if (!sk.changes.length) { setToast(['Nothing to simplify: every junction carries a demand, a device, a branch or a change of pipe.']); return; }
    const withCase = addCase(cur, 'Skeleton');
    setProject({ ...sk.net, cases: withCase.cases, activeCase: withCase.activeCase }, 'Skeletonise');
    setToast([`New scenario “Skeleton”: ${cur.pipes.length} → ${sk.net.pipes.length} pipes, ${cur.nodes.length} → ${sk.net.nodes.length} nodes. Removed junctions are kept as profile points, so levels and high points are unchanged. Selected nodes were kept.`, ...sk.changes.slice(0, 5)]);
  };
  const doOptimise = async (pipes?: 'class' | 'diameter') => {
    if (!allowed(lic.features.protectionSizing, 'Protection optimisation is part of SurgeSpace Pro.')) return;
    setBusy('Optimising protection…');
    try {
      const out = await call<{ optimise: { proven?: boolean; best: Design; evaluations: number; vars: OptVar[] } }>({ type: 'optimise', net: netRef.current, pipes }, (m) => setBusy(m));
      const { best, vars, evaluations, proven } = out.optimise;
      const cur = netRef.current;
      const withCase = addCase(cur, 'Optimised protection');
      const { applyDesign } = await import('./engine/optimise');
      setProject({ ...applyDesign(cur, vars, best.genes), cases: withCase.cases, activeCase: withCase.activeCase }, 'Optimise protection');
      const lines = vars.map((v, k) => { const x = v.options[best.genes[k]]; if (v.kind === 'vesselGas') { const vk = vars.findIndex((y) => y.node === v.node && y.kind === 'vessel'); return vk >= 0 && vars[vk].options[best.genes[vk]] > 0 ? `Air vessel at ${v.node}: starts ${Math.round(x * 100)} % gas` : ''; } return v.kind === 'pipeClass' ? `Pipe ${v.node}: class ${x.toFixed(0)} m (PN${Math.round(x / 10.2)})` : v.kind === 'pipeDiameter' ? `Pipe ${v.node}: DN${Math.round(x * 1000)}` : `${v.kind === 'vessel' ? 'Air vessel' : 'Air valve'} at ${v.node}: ${x ? (v.kind === 'vessel' ? `${x} m³` : `DN${Math.round(x * 1000)}`) : 'none'}`; }).filter(Boolean);
      setToast([best.feasible ? `Least-cost design meeting the limits (${evaluations} surge runs), applied as scenario “Optimised protection”:` : `No design met all limits; the best found (${evaluations} surge runs) is applied as scenario “Optimised protection”:`, ...lines, `Lowest pressure ${best.minP.toFixed(1)} m; highest ${(best.maxRatio * 100).toFixed(0)} % of the pipe class.${proven ? ' It also holds with the wave speed 10 % lower or higher and with half the time step.' : ''} Press Run to see it.`, ...(proven === false ? ['It only just holds: with the wave speed 10 % different or a finer time step a limit is passed. Take a larger size, or use Compare options.'] : []), 'Designed for this one event. Compare options tests a design in every standard case.']);
    } catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
  };
  const epsRef = useRef(doEPS);
  epsRef.current = doEPS;
  const surgeAt = (t: number) => {
    setProject(surgeFromTime(netRef.current, t), 'Surge from time');
    openTab('profile');
    setToast([`New scenario “Surge from ${clock(t)}”: tank levels, demands and pump states of ${clock(t)}. Set the operation and press Run. The base scenario keeps the daily data.`]);
  };

  const tNow = result ? (() => { const T = result.times, f0 = Math.min(Math.floor(framePos), T.length - 1), f1 = Math.min(f0 + 1, T.length - 1); return T[f0] + (T[f1] - T[f0]) * (framePos - f0); })() : 0;
  const sScale = useMemo(() => (result ? surgeScale(result) : 1), [result]);
  useEffect(() => { if (frameRaw !== framePos) setFramePos(framePos); }, [frameRaw, framePos]);
  const live = mode === 'surge' || mode === 'pressure';
  const togglePlay = useCallback(() => {
    if (!result) return;
    if (framePos >= fEnd) setFramePos(0);
    if (mode !== 'surge' && mode !== 'pressure') setMode('surge');
    setPlaying((p) => !p);
  }, [result, framePos, mode]);
  const fails = checks.filter((c) => c.level === 'fail').length;
  const colorByBase = useMemo(() => colorByPipes(net, result, viewOpts.colorBy), [net, result, viewOpts.colorBy, units]); // eslint-disable-line react-hooks/exhaustive-deps
  const epsCol = useMemo(() => (epsRes && bottom === 'eps' && epsColour !== 'none' ? epsPipeColours(epsRes.net, epsRes.r, epsColour, epsK) : null), [epsRes, bottom, epsColour, epsK]);
  const colorBy = epsCol ?? colorByBase;

  // ── file actions ──
  const file = useRef<string | null>(null); // where the project is kept on this computer (desktop app)
  const projectText = () => projectJson({ ...netRef.current, copilot: copilotRef.current, cases: netRef.current.cases ? syncActive(netRef.current) : undefined });
  const saveProject = (as = false) => {
    void addRecent(netRef.current, 'saved'); const name = `${safeName(netRef.current.name)}.surge.json`;
    if (!isDesktop()) { download(name, projectText(), 'application/json'); return; }
    void saveFile(name, projectText(), as ? undefined : file.current ?? undefined).then((p) => { if (p) { file.current = p; setToast([`${tr('Saved')}: ${fileName(p)}`]); } }, (e) => setToast([`${tr('The file could not be saved')}: ${e instanceof Error ? e.message : String(e)}`]));
  };
  const openText = (t: string, path?: string) => {
    let raw: unknown;
    try { raw = JSON.parse(t); } catch { setToast(['That file is not a SurgeSpace project (it is not JSON).']); return; }
    try { load(upgradeProject(raw)); file.current = path ?? null; } catch (e) { setToast([(e as Error).message]); }
  };
  const openProject = () => {
    if (isDesktop()) { void openProjectFile().then((f) => { if (f) openText(f.text, f.path); }, (e) => setToast([`${tr('The file could not be opened')}: ${String(e)}`])); return; }
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.json';
    i.onchange = () => i.files?.[0]?.text().then((t) => openText(t));
    i.click();
  };
  // a project opened from Finder or Explorer
  const openTextRef = useRef(openText); openTextRef.current = openText;
  useEffect(() => {
    if (!isDesktop()) return;
    const f = () => void openedFiles().then((l) => { const x = l.at(-1); if (x) openTextRef.current(x.text, x.path); }, () => {});
    f(); window.addEventListener('surgespace:open', f); return () => window.removeEventListener('surgespace:open', f);
  }, []);
  /** Set the operation chosen in the question before the run, then run. */
  const runWith = (event: Network['event']) => { setDialog(null); setNet((n) => ({ ...n, event }), 'Operation'); void run(netRef.current, false, true); };
  const newProject = () => { load(blankModel()); setStage('build'); setDock('min'); };
  // the surge animation on the drawing recorded as a WebM video (for reports and presentations)
  const [recording, setRecording] = useState(false);
  const recordVideo = async () => {
    const c = document.querySelector('.canvas-wrap canvas') as HTMLCanvasElement | null;
    if (!c || !result || typeof MediaRecorder === 'undefined' || !c.captureStream) { setToast(['Video recording is not available in this window.']); return; }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) { setToast(['This window cannot record video.']); return; }
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const done = new Promise<void>((r) => { rec.onstop = () => r(); });
    setRecording(true);
    // a film of about 20 s whatever the run length (the player speed is restored afterwards)
    const dur = result.times[result.times.length - 1], oldSpeed = speed;
    setSpeed(Math.max(dur / 20, 0.05));
    setMode('surge'); setFlowDashes(true); setFramePos(0);
    await new Promise((r) => setTimeout(r, 120));
    rec.start(250);
    setPlaying(true);
    await new Promise((r) => setTimeout(r, 400));
    // stop when the playback reaches the end (or after 2 minutes)
    const t0 = performance.now();
    await new Promise<void>((r) => { const iv = setInterval(() => { if (!playingRef.current || performance.now() - t0 > 120000) { clearInterval(iv); r(); } }, 150); });
    await new Promise((r) => setTimeout(r, 400));
    rec.stop(); await done;
    setRecording(false); setSpeed(oldSpeed);
    const blob = new Blob(parts, { type: mime.split(';')[0] });
    download(`${safeName(netRef.current.name)}-surge.${mime.includes('mp4') ? 'mp4' : 'webm'}`, blob);
    if (!isDesktop()) setToast([`Surge animation saved (${(blob.size / 1e6).toFixed(1)} MB). A film of about 20 s from the drawing, with the surge colours and flow.`]);
  };
  const epsTankFill = useMemo(() => {
    if (!epsRes || epsColour === 'none') return undefined;
    const r = epsRes.r, k = Math.min(epsK, r.times.length - 1);
    return (id: string) => { const n = net.nodes.find((x) => x.id === id); const lv = r.level[id]; return n?.storage && lv ? (lv[k] - n.storage.minLevel) / Math.max(n.storage.maxLevel - n.storage.minLevel, 1e-6) : null; };
  }, [epsRes, epsK, epsColour, net]);
  const openBuilt = (n: Network, notes: string[], go: boolean, vessel: boolean, label: string) => void (async () => {
        setProject(n, label); file.current = null;
        // the results on the screen belong to another model
        cancelAll(); setResult(null); setChecks([]); setUnc(null); setSizing(null); setAirSugg(null); setGraphs([]); setSelected([]); setPin(null); setPlaying(false);
        setHome(false); void addRecent(n, 'built');
        setRoute(defaultRoute(n)); setFitKey((k) => k + 1); setMode('plain'); setTool('select');
        setToast([`${label === 'New model wizard' ? 'Model built by the wizard' : label === 'Autopilot' ? 'The Autopilot study, with every case' : 'Model built from the documents'} (Undo removes it):`, ...notes]);
        if (!go) return;
        await run(n);
        if (n.pumps.length && n.nodes.some((x) => x.id === 'PS-D') && lic.features.protectionSizing && vessel) {
          openTab('protection'); setByHand('vessel');
          setBusy('Sizing air vessel…');
          try { const o = await call<{ sizing: VesselSizing }>({ type: 'sizeVessel', net: n, node: 'PS-D' }, (m) => setBusy(`Sizing air vessel · ${m}`)); setSizing(o.sizing); } catch (e) { setToast([(e as Error).message]); } finally { setBusy(null); }
        }
      })();
  // model from documents: the session (documents, evidence, answers) stays while the app is open
  const [intake, setIntake] = useState<IntakeSession | null>(null);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const newIntake = (): IntakeSession => ({ docs: [], evidence: [], gaps: [], summaries: {}, read: {}, name: 'Model from documents' });
  const startFromDocuments = () => { setIntake((s) => s ?? newIntake()); setIntakeOpen(true); };
  // Autopilot: the description, documents and rates stay while the app is open
  const [autopilot, setAutopilot] = useState<AutopilotSetup | null>(null);
  const [autopilotOpen, setAutopilotOpen] = useState(false);
  const startAutopilot = () => { if (!allowed(lic.features.protectionSizing, 'The Autopilot designs and tests the protection, which is part of SurgeSpace Pro and the 14-day evaluation.')) return; setToast(null); setAutopilot((s) => s ?? { name: 'Surge study', narrative: '', docs: [], rates: { ...rates } }); setAutopilotOpen(true); };
  const setAutopilotF = useCallback((f: (s: AutopilotSetup) => AutopilotSetup) => setAutopilot((s) => f(s ?? { name: 'Surge study', narrative: '', docs: [], rates: { ...DEFAULT_RATES } })), []);
  const setIntakeF = useCallback((f: (s: IntakeSession) => IntakeSession) => setIntake((s) => f(s ?? { docs: [], evidence: [], gaps: [], summaries: {}, read: {}, name: 'Model from documents' })), []);
  const [tourOn, setTourOn] = useState(false);
  const [palette, setPalette] = useState(false);
  const [tourInvite, setTourInvite] = useState(() => !readLS('surgespace.tour'));
  const endTour = () => { setTourOn(false); setTourInvite(false); writeLS('surgespace.tour', 'seen'); };
  const recover = async () => { const s = await lastSessionText(); if (!s) { setToast(['Nothing autosaved on this device yet.']); return; } try { load(upgradeProject(JSON.parse(s))); setToast(['Recovered the last autosaved model.']); } catch { setToast(['The autosave could not be read.']); } };
  const exportInp = () => allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.') && void import('./engine/inp').then(({ toInp }) => download(`${safeName(net.name)}.inp`, toInp(net)));
  const exportEnv = () => {
    if (!result || !allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.')) return;
    const fL = toShow(1, 'length'), fH = toShow(1, 'head'), fP = toShow(1, 'pressureHead');
    const rows = [`pipe,chainage_${uLabel('length')},elevation_${uLabel('elevation')},steady_head_${uLabel('head')},max_head_${uLabel('head')},min_head_${uLabel('head')},max_pressure_${uLabel('pressureHead')},min_pressure_${uLabel('pressureHead')},cavity_L`];
    for (const e of result.envelopes) for (let i = 0; i < e.s.length; i++) rows.push([e.id, (e.s[i] * fL).toFixed(2), (e.z[i] * fL).toFixed(3), (e.hSteady[i] * fH).toFixed(3), (e.hMax[i] * fH).toFixed(3), (e.hMin[i] * fH).toFixed(3), ((e.hMax[i] - e.z[i]) * fP).toFixed(3), ((e.hMin[i] - e.z[i]) * fP).toFixed(3), (e.cavMax[i] * 1000).toFixed(2)].join(','));
    download(`${safeName(net.name)}-envelopes.csv`, rows.join('\n'), 'text/csv');
  };
  const openReport = () => { if (!result) return; goStage('report'); setBottom('report'); setDock('max'); };
  const deleteSel = () => { if (selected.length) { edit((n) => deleteElements(n, selected), [], 'Delete'); } };
  const selectAll = () => setSelected([...net.nodes.map((n) => ({ type: 'node' as const, id: n.id })), ...net.pipes.map((p) => ({ type: 'pipe' as const, id: p.id }))]);
  const duplicate = () => {
    const ids = selected.filter((r) => r.type === 'node').map((r) => r.id);
    if (!ids.length) return;
    const span = Math.max(1, ...net.nodes.map((n) => Math.abs(n.x))) * 0.05;
    let out: string[] = [];
    edit((n) => { const r = duplicateNodes(n, ids, span, -span); out = r.ids; return r.net; }, undefined, 'Duplicate');
    setTimeout(() => setSelected(out.map((id) => ({ type: 'node', id }))), 0);
  };
  const goTo = (r: ElRef) => { setSelected([r]); };

  // ── AI copilot ──
  const aiCtx = useMemo<CommandContext>(() => ({
    getNet: () => netRef.current,
    apply: (next, label) => setNet(() => next, label),
    run: async () => { const out = await run(netRef.current, true); if (!out) throw new Error('The run did not finish.'); return out; },
    getRun: () => (lastRun.current && lastRun.current.net === netRef.current ? lastRun.current.out : null),
    sizeVessel: async (node) => {
      if (!licRef.current.features.protectionSizing) throw new Error('Automatic air vessel sizing is part of SurgeSpace Pro; the user can start a free trial. Size the vessel by trial runs instead.');
      setBusy('Sizing air vessel…');
      try { const o = await call<{ sizing: VesselSizing }>({ type: 'sizeVessel', net: netRef.current, node }, (m) => setBusy(`Sizing air vessel · ${m}`)); setSizing(o.sizing); return o.sizing; } finally { setBusy(null); }
    },
    sizeDipTank: async (node, limits) => {
      if (!licRef.current.features.protectionSizing) throw new Error('Automatic sizing of dipping-tube tanks is part of SurgeSpace Pro; the user can start a free trial. Size the tank by trial runs instead.');
      setBusy('Sizing the tank…');
      try { return (await call<{ dip: DipSizing }>({ type: 'sizeDip', net: netRef.current, node, limits }, (m) => setBusy(`Sizing the tank · ${m}`))).dip; } finally { setBusy(null); }
    },
    suggestAirValves: async () => {
      if (!licRef.current.features.protectionSizing) throw new Error('Automatic air valve sizing is part of SurgeSpace Pro; the user can start a free trial. Place air valves at the high points by hand instead.');
      setBusy('Sizing air valves…');
      try { const o = await call<{ airValves: AirValveSuggestion[] }>({ type: 'airValves', net: netRef.current }, (m) => setBusy(m)); setAirSugg(o.airValves); return o.airValves; } finally { setBusy(null); }
    },
    planAirValves: async ({ options, test }) => {
      if (test && !canTestAirValves(licRef.current.features, netRef.current.pipes.length, isExample.current)) throw new Error(`The Free plan tests air valve plans in surge runs on models up to ${licRef.current.features.maxPipes} pipes; this one has ${netRef.current.pipes.length}. The user can start a free trial. The plan itself (without the test) is available.`);
      setBusy(test ? 'Testing the air valve plan…' : 'Planning air valves…');
      try { return await call({ type: 'avPlan', net: netRef.current, options, test }, (m) => setBusy(m)); } finally { setBusy(null); }
    },
    select: (refs) => setSelected(refs),
    optimise: async (vars) => {
      setBusy('Optimising protection…');
      try { const o = await call<{ optimise: { best: Design; evaluations: number } }>({ type: 'optimise', net: netRef.current, vars }, (m) => setBusy(m)); return o.optimise; } finally { setBusy(null); }
    },
    runEPS: async () => { const r = await epsRef.current(); if (!r) throw new Error('The extended-period run did not finish (does the model have a reservoir or tank?).'); return r; },
  }), [setNet, run]);
  const openCopilot = () => { setShowRight(true); setRight('ai'); };
  const aiTask = (t: { prompt: string; label: string }) => { openCopilot(); if (!ai.accounts.length) { setDialog('ai'); return; } setAiQueued({ prompt: t.prompt, label: t.label }); };
  const applyNarrative = (md: string) => { setNetRaw((n) => ({ ...n, report: { ...(n.report ?? {}), narrative: md, narrativeByAI: true } })); setToast(['The text is now the report narrative. Review and edit it in File → Detailed report.']); };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
      if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
      if ((mod && e.key === 'Enter') || e.key === 'F5') { e.preventDefault(); run(undefined, false, true); return; }
      if (typing || dialog) return;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if (mod && ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')) { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); return; }
      if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); setDialog('find'); return; }
      if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); newProject(); return; }
      if (mod) return;
      if (routing && (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace')) { e.preventDefault(); if (e.key === 'Escape') stopRouting(); else if (e.key === 'Enter') finishRouting(false); else setRouting(routing.slice(0, -1)); return; }
      if (e.key === 'Escape') { if (aim) { setAim(null); return; } if (tool !== 'select') setTool('select'); else setSelected([]); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); return; }
      if (result && e.code === 'Space') { e.preventDefault(); togglePlay(); return; }
      if (result && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault(); setPlaying(false); if (!live) setMode('surge');
        const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1);
        setFramePos((f) => Math.max(0, Math.min(result.times.length - 1, Math.round(f) + d)));
        return;
      }
      const k = e.key.toUpperCase();
      if (k === 'S') setTool('select');
      else if (k === 'H') setTool('pan');
      else if (k === 'F') setFitKey((x) => x + 1);
      else { const el = ELEMENTS.find((x) => x.key === k); if (el) setTool(el.kind); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const pickTool = (k: Tool) => { setTool(k); if (k !== 'select' && k !== 'pan') { setStage('build'); if (result && mode !== 'plain') { setMode('plain'); setPlaying(false); } } };
  /** Show a results-dock tab, moving to the stage that holds it. */
  const openTab = (k: BottomTab) => {
    setStage((st) => {
      const has = (x: Stage) => DOCK_TABS[x].includes(k === 'graphs' ? 'profile' : k);
      return k === 'log' || has(st) ? st : (Object.keys(DOCK_TABS) as Stage[]).find(has) ?? st;
    });
    setBottom(k);
    setDock((d) => (d === 'min' ? 'normal' : d));
  };  const openScenarios = () => { openTab('cases'); setDock('max'); };

  useEffect(() => {
    const tabs = DOCK_TABS[stage];
    if (bottom !== 'log' && !tabs.includes(bottom) && !(bottom === 'graphs' && tabs.includes('profile'))) setBottom(tabs[0]);
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Move to a stage: its panels follow. The dock shows the tab last open in that stage, or the stage's first one. */
  const tabOf = useRef<Partial<Record<Stage, BottomTab>>>({});
  const goStage = (st: Stage) => {
    if (st === stage) return;
    if (bottom !== 'log') tabOf.current[stage] = bottom;
    setStage(st);
    setBottom(tabOf.current[st] ?? DOCK_TABS[st][0]);
    const l = LEFT_OF[st]; if (l) { setLeft(l); }
    setDock((d) => (st === 'protect' || st === 'report' ? 'max' : (d === 'min' && st !== 'build') || (d === 'max' && (stage === 'protect' || stage === 'report')) ? 'normal' : d));
    if (st === 'build' && mode !== 'plain') { setMode('plain'); setPlaying(false); }
    if (st !== 'build' && result && mode === 'plain') setMode('max');
  };

  // ── menus ──
  const exItems: MenuItem[] = EXAMPLES.map((ex) => { const n = ex.make(); return { label: n.name, hint: n.description, action: () => load(n, [], true) }; });
  const toolItem = (k: ElementKind): MenuItem => ({ label: EL[k].name, shortcut: EL[k].key, checked: tool === k, action: () => pickTool(k) });
  const valueLabels: [ValueLabel, string][] = [['none', 'None'], ['elevation', 'Elevation'], ['demand', 'Demand'], ['steadyPressure', 'Steady pressure'], ['maxPressure', 'Highest pressure'], ['minPressure', 'Lowest pressure'], ['diameter', 'Pipe diameter'], ['length', 'Pipe length'], ['flow', 'Steady flow'], ['velocity', 'Steady velocity']];
  const colorBys: [ColorBy, string][] = [['none', 'None'], ['diameter', 'Diameter'], ['material', 'Material'], ['class', 'Pressure class'], ['wavespeed', 'Wave speed'], ['elevation', 'Elevation'], ['velocity', 'Steady velocity']];
  const menus: Menu[] = [
    { label: 'File', onOpen: () => setBackstage(true), items: [
      { label: 'Start page', action: () => setHome(true) },
      { label: 'New model', shortcut: 'Ctrl+N', action: newProject },
      { label: 'Open project…', shortcut: 'Ctrl+O', action: openProject },
      { label: 'New model wizard…', action: () => setDialog('wizard') },
      { label: 'Autopilot: full surge study…', action: startAutopilot },
      { label: 'Model from documents (AI)…', action: startFromDocuments },
      { label: 'Open example', sub: exItems },
      { label: 'Recover autosaved model', action: recover },
      'sep',
      { label: 'Save project', shortcut: 'Ctrl+S', action: () => saveProject() },
      ...(isDesktop() ? [{ label: 'Save project as…', shortcut: 'Ctrl+Shift+S', action: () => saveProject(true) }] : []),
      'sep',
      { label: 'Import (EPANET, spreadsheet, long section, DXF)…', action: () => setDialog('import') },
      { label: 'Import receipt…', action: () => setDialog('receipt'), disabled: !net.receipt },
      { label: 'Import GIS layers (shapefile, GeoJSON)…', action: () => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => { const fs = [...(i.files ?? [])]; if (fs.length) void (async () => { try { const { openGis } = await import('./app/gis'); const r = await openGis(await Promise.all(fs.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))); load(r.network, r.notes); } catch (e) { setToast([(e as Error).message]); } })(); }; i.accept = '.shp,.dbf,.prj,.cpg,.zip,.geojson,.json'; i.click(); } },
      { label: 'Export EPANET .inp', action: exportInp },
      { label: 'Export GIS (GeoJSON, with results)', action: () => allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.') && void import('./app/exchange').then(({ toGeoJSON }) => download(`${safeName(net.name)}.geojson`, JSON.stringify(toGeoJSON(net, result, epsRes?.r ?? null)), 'application/geo+json')) },
      { label: 'Export CAD (DXF, with results)', action: () => allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.') && void import('./app/exchange').then(({ toDXF }) => download(`${safeName(net.name)}.dxf`, toDXF(net, result, Math.max(1, Math.round(Math.max(...net.nodes.map((n) => Math.abs(n.x)), 100) / 300))), 'application/dxf')) },
      { label: 'Export pipe forces (.csv)', disabled: !result, action: () => { if (result && allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.')) void import('./app/forcesCsv').then(({ forcesCsv }) => download(`${net.name.replace(/[^\w-]+/g, '_')}-pipe-forces.csv`, forcesCsv(net, result), 'text/csv')); } },
      { label: 'Export envelopes .csv', action: exportEnv, disabled: !result },
      { label: 'Export surge animation (video)', action: () => void recordVideo(), disabled: !result || recording },
      { label: 'Export drawing to scale (SVG)', sub: (['A3', 'A1'] as const).map((sh) => ({ label: `${sh} sheet`, action: async () => { const { plotSVG } = await import('./app/plot'); const p = plotSVG(net, result, { sheet: sh }); download(`${safeName(net.name)}-${sh}-1to${p.scale}.svg`, p.svg, 'image/svg+xml'); setToast([`Drawing at 1:${p.scale} on ${sh}. Print at 100 % (actual size) to keep the scale.`]); } })) },
      { label: 'Export results workbook (Excel .xlsx)', action: async () => { if (!allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.')) return; const [{ xlsx }, { resultsBook }] = await Promise.all([import('./app/xlsx'), import('./app/resultsBook')]); const bytes = xlsx(resultsBook(net, result, checks, epsRes?.r ?? null)); download(`${safeName(net.name)}-results.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } },
      'sep',
      { label: 'Project details…', action: () => setDialog('project') },
      { label: 'Detailed report…', action: openReport, disabled: !result },
    ] },
    { label: 'Edit', items: [
      { label: 'Undo', shortcut: 'Ctrl+Z', action: undo, disabled: !past.current.length },
      { label: 'Redo', shortcut: 'Ctrl+Y', action: redo, disabled: !future.current.length },
      'sep',
      { label: 'Select all', shortcut: 'Ctrl+A', action: selectAll },
      { label: 'Clear selection', shortcut: 'Esc', action: () => setSelected([]), disabled: !selected.length },
      { label: 'Duplicate nodes', shortcut: 'Ctrl+D', action: duplicate, disabled: !selected.some((r) => r.type === 'node') },
      { label: 'Delete', shortcut: 'Del', action: deleteSel, disabled: !selected.length },
      'sep',
      { label: 'Find element…', shortcut: 'Ctrl+F', action: () => setDialog('find') },
      { label: 'Command palette…', shortcut: 'Ctrl+K', action: () => setPalette(true) },
    ] },
    { label: 'View', items: [
      { label: 'Zoom to fit', shortcut: 'F', action: () => setFitKey((k) => k + 1) },
      { label: 'Grid', checked: viewOpts.grid, action: () => setViewOpts((v) => ({ ...v, grid: !v.grid })) },
      { label: 'Snap to grid', checked: viewOpts.snap, action: () => setViewOpts((v) => ({ ...v, snap: !v.snap })) },
      { label: 'Element IDs', checked: viewOpts.ids, action: () => setViewOpts((v) => ({ ...v, ids: !v.ids })) },
      { label: 'Map and terrain (basemap, elevations)…', action: () => setDialog('map') },
      { label: 'Backgrounds (CAD, GIS, pictures)…', checked: !!net.backdrops?.some((b) => b.on), action: () => { setShowLeft(true); setLeft('backdrops'); } },
      { label: 'Classic drawing style', checked: !viewOpts.fresh, action: () => setViewOpts((v) => { writeLS('surgespace.look', v.fresh ? 'classic' : 'new'); return { ...v, fresh: !v.fresh }; }) },
      { label: 'North arrow', checked: viewOpts.north, action: () => setViewOpts((v) => ({ ...v, north: !v.north })) },
      { label: 'Value labels', sub: valueLabels.map(([k, l]) => ({ label: l, checked: viewOpts.values === k, action: () => setViewOpts((v) => ({ ...v, values: k })) })) },
      { label: 'Contours', sub: ([['none', 'None'], ['elevation', 'Ground elevation'], ['steadyPressure', 'Steady pressure'], ['maxPressure', 'Highest pressure'], ['minPressure', 'Lowest pressure'], ['maxHead', 'Highest head']] as [ContourBy, string][]).map(([k, l]) => ({ label: l, checked: (viewOpts.contour ?? 'none') === k, disabled: k !== 'none' && k !== 'elevation' && !result, action: () => setViewOpts((v) => ({ ...v, contour: k })) })) },
      { label: 'Colour pipes by', sub: colorBys.map(([k, l]) => ({ label: l, checked: viewOpts.colorBy === k, action: () => { setViewOpts((v) => ({ ...v, colorBy: k })); setMode('plain'); } })) },
      'sep',
      { label: 'Model Explorer panel', checked: showLeft, action: () => setShowLeft((v) => !v) },
      { label: 'Properties panel', checked: showRight, action: () => setShowRight((v) => !v) },
      { label: 'Results dock', sub: [['normal', 'Normal'], ['max', 'Large'], ['min', 'Hidden']].map(([k, l]) => ({ label: l, checked: dock === k, action: () => setDock(k as typeof dock) })) },
      'sep',
      { label: 'Language', sub: [{ label: 'English', checked: lang === 'en', action: () => setLang('en') }, { label: 'العربية', checked: lang === 'ar', action: () => setLang('ar') }] },
      { label: 'Theme', sub: [['auto', 'Follow system'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => ({ label: l, checked: theme === k, action: () => setTheme(k as typeof theme) })) },
    ] },
    { label: 'Model', items: [
      { label: 'Select / move', shortcut: 'S', checked: tool === 'select', action: () => pickTool('select') },
      { label: 'Pan', shortcut: 'H', checked: tool === 'pan', action: () => pickTool('pan') },
      'sep',
      { label: 'Network', sub: (['junction', 'reservoir', 'tank', 'levelSource'] as ElementKind[]).map(toolItem) },
      { label: 'Links', sub: (['pipe', 'pump', 'subPump', 'turbine', 'lineValve', 'nrv', 'prv', 'psv', 'fcv', 'orifice'] as ElementKind[]).map(toolItem) },
      { label: 'Protection devices', sub: (['airVessel', 'dipTank', 'airValve', 'standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'] as ElementKind[]).map(toolItem) },
      'sep',
      { label: 'Operations…', action: () => { setLeft('operations'); setShowLeft(true); } },
      { label: 'Scenarios…', action: openScenarios },
      { label: 'Data sheets', action: () => { openTab('tables'); } },
      'sep',
      { label: 'Pipe lengths from drawing (all)', action: () => setNet((n) => lengthsFromDrawing(n), 'Lengths from drawing') },
      { label: 'Pipe lengths from drawing (selected)', action: () => setNet((n) => lengthsFromDrawing(n, selected.filter((r) => r.type === 'pipe').map((r) => r.id)), 'Lengths from drawing'), disabled: !selected.some((r) => r.type === 'pipe') },
    ] },
    { label: 'Analysis', items: [
      { label: 'Model Health Check…', action: () => setDialog('health') },
      { label: 'Run Setup…', action: () => setDialog('setup') },
      { label: 'Run surge', shortcut: 'F5', action: () => run(undefined, false, true), disabled: !!busy },
      'sep',
      { label: 'Surge events…', action: () => openTab('events') },
      { label: 'Scenarios…', action: openScenarios },
      { label: 'Surge engine', sub: [
        { label: 'Wave (method of characteristics) — fast events', checked: (net.settings.engine ?? 'wave') === 'wave', action: () => setNet((n) => ({ ...n, settings: { ...n.settings, engine: 'wave' } }), 'Engine') },
        { label: 'Rigid column — slow events, mass oscillation', checked: net.settings.engine === 'rigid', action: () => setNet((n) => ({ ...n, settings: { ...n.settings, engine: 'rigid' } }), 'Engine') },
      ] },
      'sep',
      { label: 'Compare protection options…', action: () => openTab('protection') },
      { label: 'Size an air vessel…', action: () => { openTab('protection'); setByHand('vessel'); } },
      { label: 'Plan the air valves…', action: () => { openTab('protection'); setByHand('air'); } },
      { label: 'Least-cost design', sub: [
        { label: 'Protection devices', action: () => void doOptimise(), disabled: !!busy },
        { label: 'Protection and pipe classes', action: () => void doOptimise('class'), disabled: !!busy },
        { label: 'Protection and pipe diameters', action: () => void doOptimise('diameter'), disabled: !!busy },
      ] },
      { label: 'What if…', action: () => openTab('whatif') },
      { label: 'Uncertainty…', action: () => openTab('uncertainty') },
      'sep',
      { label: 'Daily operation…', action: () => { openTab('eps'); } },
      { label: 'Run the day', action: () => void doEPS(), disabled: !!busy },
      { label: 'Fill and drain…', action: () => openTab('filling') },
      { label: 'Live data…', action: () => { openTab('live'); } },
      'sep',
      { label: 'Simplify the network (new scenario)', action: doSkeleton },
    ] },
    { label: 'Results', items: [
      { label: 'Drawing without results', checked: mode === 'plain', action: () => setMode('plain') },
      { label: 'Surge animation', checked: mode === 'surge', action: () => setMode('surge'), disabled: !result },
      { label: 'Pressure animation', checked: mode === 'pressure', action: () => setMode('pressure'), disabled: !result },
      { label: 'Highest pressure', checked: mode === 'max', action: () => setMode('max'), disabled: !result },
      { label: 'Lowest pressure', checked: mode === 'min', action: () => setMode('min'), disabled: !result },
      { label: 'Steady pressure', checked: mode === 'steady', action: () => setMode('steady'), disabled: !result },
      'sep',
      ...([['profile', 'Long section'], ['graphs', 'Time histories'], ['checks', 'Checks'], ['forces', 'Pipe forces'], ['tables', 'Tables'], ['log', 'Run log']] as [BottomTab, string][]).map(([k, l]) => ({ label: l, action: () => { openTab(k); } })),
      'sep',
      { label: 'Detailed report…', action: openReport, disabled: !result },
    ] },
    { label: 'Tools', items: [
      { label: 'Catalogues & wave speed calculator…', action: () => setDialog('catalogues') },
      { label: 'Units', sub: [{ label: 'SI (metric)', checked: units.system === 'SI', action: () => setUnits({ system: 'SI' }) }, { label: 'US customary', checked: units.system === 'US', action: () => setUnits({ system: 'US' }) }, 'sep', { label: 'More unit options…', action: () => setDialog('setup') }] },
      { label: 'Element defaults…', action: () => setDialog('defaults') },
      { label: 'Script console…', action: () => setDialog('script') },
      'sep',
      { label: 'Licence…', action: () => setLicReason(null) },
    ] },
    { label: 'AI', items: [
      { label: 'Copilot', action: openCopilot },
      { label: 'Autopilot: full surge study…', action: startAutopilot },
      { label: 'Model from documents…', action: startFromDocuments },
      'sep',
      ...AI_TASKS.map((t): MenuItem => ({ label: `${t.label}${t.needsResults && !result ? ' (run first)' : ''}`, disabled: t.needsResults && !result, action: () => aiTask(t) })),
      'sep',
      { label: 'AI accounts…', action: () => setDialog('ai') },
    ] },
    { label: 'Help', items: [
      { label: 'Quick start', action: () => setDialog('help') },
      { label: 'Take the tour', action: () => setTourOn(true) },
      { label: 'Start page', action: () => setHome(true) },
      { label: 'Keyboard shortcuts', action: () => setDialog('keys') },
      { label: 'Questions and ideas…', action: () => setDialog('tellus') },
      { label: 'About SurgeSpace', action: () => setDialog('about') },
    ] },
  ];

  // ── context menu ──
  const ctxItems = (): MenuItem[] => {
    if (!ctx) return [];
    const r = ctx.ref;
    const devItems = (id: string): MenuItem[] => (['airVessel', 'dipTank', 'airValve', 'standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'] as ElementKind[]).map((k) => {
      const n = net.nodes.find((x) => x.id === id)!;
      const has = nodeDevices(n).includes(k);
      return { label: `${has ? 'Remove' : 'Add'} ${EL[k].name.toLowerCase()}`, checked: has, action: () => edit((m) => ({ ...m, nodes: m.nodes.map((x) => (x.id !== id ? x : has ? removeDevice(x, k) : { ...x, ...deviceDefaults(k, x, m.pipes.find((p) => p.from === id || p.to === id)?.diameter ?? defaults.pipeDiameter) })) }), [{ type: 'node', id }], has ? 'Remove device' : 'Add device') };
    });
    if (!r) return [
      { label: 'Add junction here', action: () => { let id = ''; edit((n) => { const o = addNode(n, ctx.world, 'junction', defaults); id = o.id; return o.net; }); setTimeout(() => setSelected([{ type: 'node', id }]), 0); } },
      { label: 'Add a note here…', action: () => { const text = window.prompt('Note on the drawing'); if (text?.trim()) edit((n) => ({ ...n, annotations: [...(n.annotations ?? []), { id: Math.random().toString(36).slice(2, 8), x: ctx.world.x, y: ctx.world.y, text: text.trim() }] }), undefined, 'Note'); } },
      ...((net.annotations ?? []).length ? [{ label: 'Notes on the drawing', sub: net.annotations!.map((a) => ({ label: a.text.slice(0, 40), sub: [
        { label: 'Edit…', action: () => { const t2 = window.prompt('Note', a.text); if (t2 !== null) edit((n) => ({ ...n, annotations: n.annotations!.map((x) => (x.id === a.id ? { ...x, text: t2 } : x)).filter((x) => x.text.trim()) }), undefined, 'Note'); } },
        { label: 'Move here', action: () => edit((n) => ({ ...n, annotations: n.annotations!.map((x) => (x.id === a.id ? { ...x, x: ctx.world.x, y: ctx.world.y } : x)) }), undefined, 'Note') },
        { label: 'Delete', action: () => edit((n) => ({ ...n, annotations: n.annotations!.filter((x) => x.id !== a.id) }), undefined, 'Note') },
      ] })) } as MenuItem] : []),
      { label: 'Add reservoir or tank here', action: () => { let id = ''; edit((n) => { const o = addNode(n, ctx.world, 'reservoir', defaults); id = o.id; return o.net; }); setTimeout(() => setSelected([{ type: 'node', id }]), 0); } },
      'sep',
      { label: 'Zoom to fit', action: () => setFitKey((k) => k + 1) },
      { label: 'Select all', action: selectAll },
    ];
    const isOff = !!(r.type === 'node' ? net.nodes : r.type === 'pipe' ? net.pipes : r.type === 'pump' ? net.pumps : net.valves).find((x) => x.id === r.id)?.off;
    const common: MenuItem[] = [{ label: isOff ? 'Put in use' : 'Take out of use', action: () => edit((n) => setUse(n, selected.some((x) => x.type === r.type && x.id === r.id) ? selected : [r], isOff), [r], isOff ? 'Put in use' : 'Take out of use') }, { label: 'Delete', shortcut: 'Del', action: () => edit((n) => deleteElements(n, [r]), [], 'Delete') }];
    if (r.type === 'node') {
      const n = net.nodes.find((x) => x.id === r.id);
      if (!n) return common;
      return [
        { label: 'Properties', action: () => { setSelected([r]); setShowRight(true); } },
        ...(n.kind === 'junction' ? [{ label: 'Protection device', sub: devItems(r.id) } as MenuItem] : []),
        { label: n.kind === 'junction' ? 'Convert to reservoir / tank' : 'Convert to junction', action: () => edit((m) => ({ ...m, nodes: m.nodes.map((x) => (x.id !== r.id ? x : x.kind === 'junction' ? { ...x, kind: 'reservoir', head: x.head ?? x.elev + 5 } : { ...x, kind: 'junction', headSchedule: undefined, demand: 0 })) }), [r], 'Convert') },
        'sep',
        { label: 'Profile from here', action: () => { setRoute([r.id, route[1]]); openTab('profile'); } },
        { label: 'Profile to here', action: () => { setRoute([route[0], r.id]); openTab('profile'); } },
        { label: 'Add to graphs', disabled: !result, action: () => { setGraphs((g) => [...g, { ref: r, v: 'p' }]); openTab('graphs'); } },
        'sep', ...common,
      ];
    }
    if (r.type === 'pipe') {
      const p = net.pipes.find((x) => x.id === r.id);
      if (!p) return common;
      const u = ctx.u ?? 0.5;
      return [
        { label: 'Properties', action: () => { setSelected([r]); setShowRight(true); } },
        { label: 'Split pipe here', action: () => { let id = ''; edit((n) => { const o = splitPipe(n, r.id, u, defaults); id = o.node; return o.net; }, undefined, 'Split pipe'); setTimeout(() => setSelected([{ type: 'node', id }]), 0); } },
        { label: 'Insert here', sub: (['pump', 'turbine', 'lineValve', 'prv', 'psv', 'fcv', 'orifice', 'airVessel', 'dipTank', 'airValve', 'standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'] as ElementKind[]).map((k) => ({ label: EL[k].name, action: () => { let rr: ElRef | null = null; edit((n) => { const o = insertOnPipe(n, r.id, k, u, defaults); rr = { type: o.type, id: o.id }; return o.net; }, undefined, 'Insert'); setTimeout(() => rr && setSelected([rr]), 0); } })) },
        { label: p.checkValve ? 'Remove non-return valve' : 'Add non-return valve', action: () => edit((n) => ({ ...n, pipes: n.pipes.map((x) => (x.id === r.id ? { ...x, checkValve: x.checkValve ? undefined : { mode: 'ideal', kOpen: 1 } } : x)) }), [r], 'Non-return valve') },
        { label: 'Reverse direction', action: () => edit((n) => reversePipe(n, r.id), [r], 'Reverse pipe') },
        { label: 'Length from drawing', action: () => edit((n) => lengthsFromDrawing(n, [r.id]), [r], 'Length from drawing') },
        ...(p.vertices?.length ? [{ label: 'Remove bends', action: () => edit((n) => ({ ...n, pipes: n.pipes.map((x) => (x.id === r.id ? { ...x, vertices: undefined } : x)) }), [r], 'Remove bends') } as MenuItem] : []),
        { label: p.closed ? 'Open pipe' : 'Close pipe', action: () => edit((n) => ({ ...n, pipes: n.pipes.map((x) => (x.id === r.id ? { ...x, closed: !x.closed || undefined } : x)) }), [r], 'Pipe status') },
        { label: 'Add to graphs', disabled: !result, action: () => { setGraphs((g) => [...g, { ref: r, v: 'q' }]); openTab('graphs'); } },
        'sep', ...common,
      ];
    }
    return [
      { label: 'Properties', action: () => { setSelected([r]); setShowRight(true); } },
      { label: 'Add to graphs', disabled: !result, action: () => { setGraphs((g) => [...g, { ref: r, v: r.type === 'pump' ? 'spd' : 'open' }]); openTab('graphs'); } },
      { label: 'Operate in the run', action: () => { setLeft('operations'); setShowLeft(true); } },
      'sep', ...common,
    ];
  };

  // ── ribbon ──
  const tb = (k: ElementKind) => <RB key={k} el={k} label={EL[k].short} on={tool === k} onClick={() => pickTool(tool === k ? 'select' : k)} title={`${EL[k].name}${EL[k].key ? ` (${EL[k].key})` : ''} — ${EL[k].description}`} />;

  const legend = (() => {
    if (epsCol || mode === 'plain' || !result) {
      const lg = colorBy.legend;
      if (!lg) return null;
      return <div className="legend card"><div className="legend-title">{lg.title}</div><div className="lg-keys" style={{ marginTop: 0, flexDirection: 'column', gap: 3 }}>{lg.items.slice(0, 12).map((i) => <span key={i.label}><i style={{ background: i.color }} />{i.label}</span>)}</div></div>;
    }
    const dark = document.documentElement.getAttribute('data-theme') === 'dark' || (theme === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    const [c0, c1] = PRESSURE_STOPS(!!dark);
    const key = (col: string, l: string) => <span key={l}><i style={{ background: col }} />{l}</span>;
    return (
      <div className="legend card">
        <div className="legend-title">{mode === 'surge' ? tr('Change from steady') : mode === 'pressure' ? `${tr('Pressure')} · ${tNow.toFixed(2)} s` : mode === 'max' ? tr('Highest pressure') : mode === 'min' ? tr('Lowest pressure') : tr('Steady pressure')}</div>
        {mode === 'surge' ? (
          <>
            <div className="lg-scale"><span>{tr('drop')} −{fmtQ(sScale, 'head', 0, units)}</span><div className="surge-bar" /><span>{tr('rise')} +{fmtQ(sScale, 'head', 0, units)}</span></div>
          </>
        ) : (
          <>
            <div className="lg-scale"><span>0</span><div className="lg-bar" style={{ background: `linear-gradient(90deg, ${c0}, ${c1})` }} /><span>{tr('90 % of pipe class')}</span></div>
            <div className="lg-keys">
              {(mode === 'max' || mode === 'pressure') && key(pressureColor(95, 100, !!dark), tr('90–100 % of class'))}
              {(mode === 'max' || mode === 'pressure') && key(pressureColor(120, 100, !!dark), tr('over class'))}
              {(mode === 'min' || mode === 'pressure' || mode === 'steady') && key(pressureColor(net.settings.minPressure / 2, 100, !!dark, net.settings.minPressure), tr('below zero'))}
              {(mode === 'min' || mode === 'pressure') && key(pressureColor((net.settings.minPressure - 9.5) / 2, 100, !!dark, net.settings.minPressure), `${tr('below')} ${fmtQ(net.settings.minPressure, 'pressureHead', 0, units).replace('-', '−')}`)}
              {(mode === 'min' || mode === 'pressure') && key(pressureColor(-12, 100, !!dark), tr('vapour'))}
            </div>
          </>
        )}
      </div>
    );
  })();

  const mItem = (m: string, l: string) => menus.find((x) => x.label === m)?.items.find((i): i is Exclude<MenuItem, 'sep'> => i !== 'sep' && i.label === l);
  const exportItems = menus[0].items.filter((i): i is Exclude<MenuItem, 'sep'> => i !== 'sep' && i.label.startsWith('Export'));
  const showKpis = (stage === 'results' || stage === 'protect') && !!result;
  const kpi = useMemo(() => (result ? resultKpis(act, result, checks) : null), [result, checks]); // eslint-disable-line react-hooks/exhaustive-deps
  /** What to do next, in the title bar: run, fix what fails, or report. */
  const centerRef = useRef<HTMLElement>(null);
  const transport = !!result && stage !== 'build' && (stage !== 'operate' || mode === 'surge' || mode === 'pressure') && net.pipes.length > 0 && !(dock === 'max' && bottom !== 'profile' && bottom !== 'graphs' && bottom !== 'forces') && bottom !== 'filling';
  // comparing designs and reading the report need the width: the side panes step back unless something is selected
  const wide = (stage === 'protect' && ['protection', 'whatif', 'uncertainty', 'checks'].includes(bottom)) || (stage === 'operate' && bottom === 'filling') || stage === 'report';
  const leftOn = showLeft && !wide, rightOn = showRight && !(wide && !selected.length && right === 'props');
  // charts get most of the height once there are results; while drawing, the drawing does
  const splitNow = stage === 'build' ? Math.min(split, 0.46) : split;
  const keepSplit = (v: number) => { const c = Math.max(0.2, Math.min(0.8, v)); setSplit(c); writeLS('surgespace.split', c.toFixed(3)); };
  const histAt: PipePoint | null = pin && net.pipes.some((p) => p.id === pin.pipe) ? pin : kpi?.minPipe && !(kpi.minStill && kpi.maxPipe) ? { pipe: kpi.minPipe, s: kpi.minS } : kpi?.maxPipe ? { pipe: kpi.maxPipe, s: kpi.maxS } : null;
  const assumed = useMemo(() => countAssumed(net), [net]);
  const openSection = (paste: boolean) => { setDialog(null); setStage('build'); setBottom('section'); setDock((d) => (d === 'min' ? 'normal' : d)); setPasteLevels(paste); };
  // every check passes, but a longer or finer run could still change that: say so instead of a green light
  const open = useMemo(() => (result && !fails && !stale ? verdictOpen(net, result) : null), [result, fails, stale, net]);
  const proveIt = () => {
    const n = netRef.current, a = result?.accuracy, last = a?.rows[a.rows.length - 1], st = { ...n.settings };
    if (result?.settle?.watch?.pending.length) st.maxDuration = 2 * (st.maxDuration ?? 3600);
    if (a?.level === 'quick') st.accuracy = 'auto'; else st.accuracyTime = Math.min(1800, Math.max(2 * (st.accuracyTime ?? 30), last ? (last.ms * 6) / 1000 : 0));
    const m = { ...n, settings: st }; setNet(() => m); void run(m, false, true);
  };
  const overview = stage === 'build' && net.nodes.length > 0 ? (
    <div className="props overview">
      <div className="ov-head"><b>{net.name || tr('Untitled model')}</b><span>{assumed ? `${assumed} ${tr(assumed === 1 ? 'value still assumed' : 'values still assumed')}` : tr('All data entered')}</span></div>
      <KeyData net={net} setNet={setNet} onSelect={setSelected} onSection={openSection} />
    </div>
  ) : result && kpi && !stale && stage !== 'build' ? (
    <Suspense fallback={LOADING}><ResultBrief unsure={open} net={act} result={result} kpi={kpi} fails={fails} onChecks={() => { setBottom('checks'); setDock((d) => (d === 'min' ? 'normal' : d)); if (!DOCK_TABS[stage].includes('checks')) setStage('results'); }} onShow={showCheck} onNext={() => (fails ? fixCheck({ kind: 'compare', label: '' }) : open ? proveIt() : goStage('report'))} nextLabel={fails ? tr('Compare protection') : open ? tr('Take more time to prove it') : tr('Go to the report')} /></Suspense>
  ) : undefined;
  const modelErrors = useMemo(() => (result || home || !net.pipes.length ? [] : healthCheck(net).filter((i) => i.level === 'error')), [net, result, home]);
  const nextStep: { label: string; go: () => void; tone: 'go' | 'bad' | 'ok' } | null = home ? null
    : !net.pipes.length ? { label: tr('Start: draw the network'), go: () => { goStage('build'); pickTool(net.nodes.some((x) => x.kind === 'reservoir') ? 'pipe' : 'reservoir'); }, tone: 'go' }
    : stage === 'build' && assumed && (!result || stale) && !(selected.length === 0 && showRight && right === 'props') ? { label: `${tr('Next')}: ${tr('enter the data')} (${assumed})`, go: () => { setSelected([]); setShowRight(true); setRight('props'); }, tone: 'go' }
    : !result && modelErrors.length ? { label: `${tr('Next')}: ${tr('complete the model')} (${modelErrors.length})`, go: () => void run(undefined, false, true), tone: 'go' }
    : !result ? { label: `${tr('Next')}: ${tr('run the surge')}`, go: () => void run(undefined, false, true), tone: 'go' }
    : stale ? { label: tr('Model changed: run again'), go: () => void run(undefined, false, true), tone: 'go' }
    : fails ? { label: `${fails} ${tr(fails === 1 ? 'check fails' : 'checks fail')} → ${tr('Protect')}`, go: () => goStage('protect'), tone: 'bad' }
    : open ? { label: `${tr('Not proven yet')} → ${tr('take more time')}`, go: () => void proveIt(), tone: 'bad' }
    : stage === 'report' ? null
    : { label: `${tr('All checks pass')} → ${tr('Report')}`, go: () => goStage('report'), tone: 'ok' };
  const activeCase = net.cases?.find((c) => c.id === net.activeCase);
  const nodeOpts = useMemo(() => net.nodes.map((n) => <option key={n.id}>{n.id}</option>), [net.nodes]);
  const bodyCols = `${leftOn ? '288px' : '30px'} minmax(0, 1fr) ${rightOn ? (right === 'ai' ? '400px' : '340px') : '0px'}`;

  /** The route of the long section: beside the chart it belongs to. */
  const routeBar = (
                <div className="route-set">
                  <ProfilePicker net={net} edit={annotate} route={routePath} picked={selected.filter((x) => x.type !== 'node').map((x) => x.id)} onOpen={openPath}
                    label={several && bottom === 'profile' ? `${ticked.length} ${tr('profiles')}` : `${routePath[0] ?? '…'} → ${routePath[routePath.length - 1] ?? '…'}`}
                    head={(close) => <>
                      <b className="pp-cap">{tr('Route of the long section')}</b>
                      <div className="pp-ends"><select className="cell boxed" value={route[0]} aria-label={tr('Route from')} onChange={(e) => { routeByHand.current = true; setRoute([e.target.value, route[1]]); }}>{nodeOpts}</select><span>→</span><select className="cell boxed" value={route[1]} aria-label={tr('Route to')} onChange={(e) => { routeByHand.current = true; setRoute([route[0], e.target.value]); }}>{nodeOpts}</select></div>
                      <button className="btn small pp-pick" onClick={() => { close(); startRouting(); }}><Ic name="target" size={14} />{tr('Pick the route on the drawing')}</button></>}
                    foot={caseRes.length > 1 && <><b className="pp-cap">{tr('Lay over it')}</b>{caseRes.filter((c) => c.id !== net.activeCase).map((c) => <label key={c.id} className="pp-over"><input type="checkbox" checked={overlayIds.includes(c.id)} onChange={() => setOverlayIds((x) => (x.includes(c.id) ? x.filter((y) => y !== c.id) : [...x, c.id]))} />{c.name}</label>)}</>} />
                  <button className={`btn small ${routing ? 'on' : ''}`} aria-pressed={!!routing} onClick={() => (routing ? stopRouting() : startRouting())} aria-label={tr('Pick route')} title={tr('Click the way of the long section on the drawing')}><Ic name="target" size={14} /><span>{tr('Pick route')}</span></button>
                </div>
  );
  return (
    <DipContext.Provider value={{ net, result: stale ? null : result, busy: !!busy, locked: !lic.features.protectionSizing, size: doSizeDip }}>
    <div className="app2">
      {home && <StartPage plan={planLabel(lic)} offer={lic.renew ? 'renew' : lic.academic?.waiting ? 'waiting' : lic.source === 'licence' ? null : 'apply'} onAcademic={() => setLicReason(ACAD)} version={`v${__APP_VERSION__}`} showAtStart={showAtStart} setShowAtStart={setShowAtStart} autosave={lastSession}
        act={{
          blank: () => { setHome(false); newProject(); },
          wizard: () => setDialog('wizard'),
          aiDrawings: () => { setHome(false); startFromDocuments(); },
          autopilot: () => { setHome(false); startAutopilot(); },
          importFile: () => setDialog('import'),
          open: openProject,
          recent: (e) => { try { load(upgradeProject(e.net), [`Opened “${e.name}” from the copy kept on this device (${new Date(e.when).toLocaleString()}).`]); } catch (err) { setToast([(err as Error).message]); } },
          example: (id) => { const ex = EXAMPLES.find((x) => x.id === id); if (ex) load(ex.make(), [], true); },
          workspace: () => setHome(false),
          lastSession: () => { setHome(false); recover(); },
          help: () => setDialog('help'),
          tour: () => { setHome(false); setTourOn(true); },
        }} />}
      <MenuBar menus={menus}
        left={<button className="tb-logo" onClick={() => setHome(true)} title={tr('Start page')}><Logo /><span>SurgeSpace</span></button>}
        right={
          <div className="tb-rest">
            <div className="tb-quick" role="toolbar" aria-label={tr('Quick access')}>
              <button className="tb-icon" onClick={() => saveProject()} title={`${tr('Save')} (${keyText('Ctrl+S')})`} aria-label={tr('Save')}><Ic name="save" size={16} /></button>
              <button className="tb-icon" onClick={undo} disabled={!past.current.length} title={`${tr('Undo')} (${keyText('Ctrl+Z')})`} aria-label={tr('Undo')}><Ic name="undo" size={16} /></button>
              <button className="tb-icon" onClick={redo} disabled={!future.current.length} title={`${tr('Redo')} (${keyText('Ctrl+Y')})`} aria-label={tr('Redo')}><Ic name="redo" size={16} /></button>
            </div>
            <div className="tb-title" title={net.name}><b>{net.name || tr('Untitled model')}</b>{activeCase && <select className="tb-case" value={activeCase.id} aria-label={tr('Scenario')} title={tr('The scenario on the drawing')} onChange={(e) => { if (e.target.value === '#') openScenarios(); else setProject(switchCase(net, e.target.value), 'Switch scenario'); }}>{net.cases!.map((c) => <option key={c.id} value={c.id} className="no-tr">{c.name}</option>)}<option value="#">{tr('Manage scenarios…')}</option></select>}{savedAt && <span className="tb-saved">· {tr('saved')}</span>}</div>
            <div className="tb-right">
              <button className="tb-btn" onClick={startAutopilot} title={tr('Autopilot: the full surge study from your description and documents')}><Ic name="ai" size={15} /><span>{tr('Autopilot')}</span></button>
              <button className="tb-icon" onClick={() => setPalette(true)} title={`${tr('Find a command')} (${keyText('Ctrl+K')})`} aria-label={tr('Find a command')}><Ic name="find" size={16} /></button>
              <button className={`tb-icon ${showRight && right === 'ai' ? 'on' : ''}`} onClick={() => (showRight && right === 'ai' ? setRight('props') : openCopilot())} title={tr('AI copilot')} aria-label={tr('AI copilot')}><Ic name="chat" size={16} /></button>
              <button className={`plan-badge ${lic.plan}`} onClick={() => setLicReason(null)} title="Licence">{lic.checking ? '…' : planLabel(lic)}</button>
            </div>
          </div>
        } />
      <div className="stagebar">
        <nav className="stages" aria-label={tr('Stages')}>
          {STAGES.map(([k, l], i) => {
            const done = k === 'build' ? net.pipes.length > 0 : k === 'operate' ? net.event.kind !== 'none' : k === 'results' ? !!result && !stale && net.pipes.length > 0 : k === 'protect' ? !!result && !stale && !fails && net.pipes.length > 0 : false;
            return (
              <button key={k} className={`stage ${stage === k ? 'on' : ''} ${done ? 'done' : ''}`} onClick={() => goStage(k)} aria-current={stage === k ? 'step' : undefined}>
                <span className="stage-n">{done && stage !== k ? '✓' : i + 1}</span><span className="stage-l">{tr(l)}</span>
                {k === 'protect' && result && !stale && fails > 0 && <span className="stage-badge" title={`${fails} ${tr('checks fail')}`}>{fails}</span>}
              </button>
            );
          })}
        </nav>
        {!!result && !stale && assumed > 0 && stage !== 'build' && <button className="prelim" onClick={() => { goStage('build'); setSelected([]); setShowRight(true); setRight('props'); }} title={tr('These results stand on values nobody entered. Click to enter them.')}>{tr('Preliminary')} · {assumed} {tr(assumed === 1 ? 'assumed value' : 'assumed values')}</button>}
        {nextStep && <button className={`next-step ${nextStep.tone}`} onClick={nextStep.go}>{nextStep.label}</button>}
      </div>
      <div className="ribbon" role="toolbar" aria-label={tr('Tools')} data-stage={stage}>
        <div className="ribbon-scroll">
        {stage === 'build' && <>
          <RG cap="Edit"><div className="rcol">
            <RS icon="undo" label="Undo" onClick={undo} disabled={!past.current.length} title={`Undo (${keyText('Ctrl+Z')})`} />
            <RS icon="redo" label="Redo" onClick={redo} disabled={!future.current.length} title={`Redo (${keyText('Ctrl+Y')})`} />
            <RS icon="delete" label="Delete" onClick={deleteSel} disabled={!selected.length} title="Delete selection (Del)" />
          </div></RG>
          <RG cap="Draw">
            <RB icon="select" label="Select" on={tool === 'select'} onClick={() => pickTool('select')} title="Select and move (S)" />
            <RB icon="pan" label="Pan" on={tool === 'pan'} onClick={() => pickTool('pan')} title="Pan (H)" />
            {tb('pipe')}
          </RG>
          <RG cap="Network">
            {tb('junction')}
            <RibbonDrop icon={<ElIcon kind="tank" size={20} />} label="Tanks" on={tool === 'reservoir' || tool === 'tank' || tool === 'levelSource'} items={(['reservoir', 'tank', 'levelSource'] as ElementKind[]).map(toolItem)} title={tr('Reservoirs, tanks and sources whose level follows a curve')} />
            {tb('pump')}
            {tb('subPump')}
            {tb('turbine')}
            <RibbonDrop icon={<ElIcon kind="lineValve" size={20} />} label="Valves" on={(['lineValve', 'nrv', 'prv', 'psv', 'fcv', 'orifice'] as Tool[]).includes(tool)} items={(['lineValve', 'nrv', 'prv', 'psv', 'fcv', 'orifice'] as ElementKind[]).map(toolItem)} title={tr('Line, non-return and control valves, orifice')} />
          </RG>
          <RG cap="Surge protection">
            {tb('airVessel')}
            {tb('dipTank')}
            {tb('airValve')}
            <RibbonDrop icon={<ElIcon kind="standpipe" size={20} />} label="More" on={(['standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'] as Tool[]).includes(tool)} items={(['standpipe', 'feedTank', 'anticipator', 'relief', 'blowoff', 'burstDisc'] as ElementKind[]).map(toolItem)} title={tr('Standpipe, feed tank, anticipator, relief valve, blow-off, burst disc')} />
          </RG>
          <RG cap="Data"><div className="rcol">
            <RS icon="import" label="Import…" onClick={() => setDialog('import')} />
            <RS icon="table" label="Data sheets" onClick={() => openTab('tables')} />
            <RS icon="fit" label="Map and terrain…" onClick={() => setDialog('map')} />
          </div></RG>
          <RG cap="Check"><div className="rcol">
            <RS icon="health" label="Health check" onClick={() => setDialog('health')} title="Model Health Check" />
            <RS icon="setup" label="Run setup" onClick={() => setDialog('setup')} />
            <RS icon="catalogue" label="Catalogues" onClick={() => setDialog('catalogues')} />
          </div></RG>
          <RG cap="AI" cls="ai">
            <RB icon="ai" label="Copilot" on={showRight && right === 'ai'} onClick={() => (showRight && right === 'ai' ? setRight('props') : openCopilot())} title="AI copilot: build, review, protect, explain and report in plain words" />
            <RB icon="find" label="Review" onClick={() => aiTask(AI_TASKS.find((t) => t.id === 'review')!)} title="AI review of the model before running" />
          </RG>
        </>}
        {stage === 'operate' && <>
          <RG cap="Operation">
            <RB icon="ops" label="Operations" on={left === 'operations' && showLeft} onClick={() => { setLeft('operations'); setShowLeft(true); }} title="Pump trips, valve closures and starts in this run" />
            <RB icon="wave" label="Surge events" on={bottom === 'events'} onClick={() => openTab('events')} title="The events a surge study normally covers, ready to run" />
          </RG>
          <RG cap="Scenarios">
            <RB icon="cases" label="Scenarios" on={bottom === 'cases'} onClick={openScenarios} title="Scenarios, their alternatives, the elements in use, and the results side by side" />
          </RG>
          <RG cap="Daily operation">
            <RB icon="graph" label="Daily operation" on={bottom === 'eps'} onClick={() => openTab('eps')} title="Extended period: tanks, patterns, controls and water quality" />
            <RB icon="run" label="Run the day" onClick={() => { openTab('eps'); void doEPS(); }} disabled={!!busy} />
            <RB icon="wave" label="Live data" on={bottom === 'live'} onClick={() => openTab('live')} title="SCADA and field data" />
          </RG>
          <RG cap="Engine"><div className="rcol">
            <RS icon="wave" label="Wave engine" on={(net.settings.engine ?? 'wave') === 'wave'} onClick={() => setNet((n) => ({ ...n, settings: { ...n.settings, engine: 'wave' } }), 'Engine')} title="Method of characteristics: fast events" />
            <RS icon="graph" label="Rigid column" on={net.settings.engine === 'rigid'} onClick={() => setNet((n) => ({ ...n, settings: { ...n.settings, engine: 'rigid' } }), 'Engine')} title="Slow events and mass oscillation" />
            <RS icon="setup" label="Run setup" onClick={() => setDialog('setup')} />
          </div></RG>
        </>}
        {stage === 'results' && <>
          <RG cap="Playback">
            <RB icon="run" label={playing ? 'Pause' : 'Play surge'} on={playing} onClick={togglePlay} disabled={!result} title="Space" />
            <RB icon="export" label="Record video" onClick={() => void recordVideo()} disabled={!result || recording} />
          </RG>
          <RG cap="Show">
            <RibbonDrop icon={<Ic name="labels" size={20} />} label="Labels" items={valueLabels.map(([k, l]) => ({ label: l, checked: viewOpts.values === k, action: () => setViewOpts((v) => ({ ...v, values: k })) }))} />
            <RibbonDrop icon={<Ic name="profile" size={20} />} label="Contours" items={mItem('View', 'Contours')?.sub ?? []} />
          </RG>
          <RG cap="Analyse"><div className="rcol">
            <RS icon="cases" label="Scenarios" onClick={openScenarios} />
            <RS icon="uncertainty" label="Uncertainty" onClick={doUncertainty} disabled={!!busy} />
            <RS icon="table" label="Result tables" onClick={() => openTab('tables')} />
          </div></RG>
          <RG cap="Share">
            <RibbonDrop icon={<Ic name="export" size={20} />} label="Export" items={exportItems} />
            <RB icon="report" label="Report" onClick={openReport} disabled={!result} />
          </RG>
          <RG cap="AI" cls="ai">
            <RB icon="chat" label="Explain" onClick={() => aiTask(AI_TASKS.find((t) => t.id === 'explain')!)} disabled={!result} title="AI explains the results in plain language" />
          </RG>
        </>}
        {stage === 'protect' && <>
          <RG cap="Size">
            <RB icon="sizing" label="Air vessel" onClick={() => { openTab('protection'); setByHand('vessel'); }} title="Size an air vessel automatically" />
            <RB el="airValve" label="Air valves" onClick={() => { openTab('protection'); setByHand('air'); }} title="Plan and size air valves" />
          </RG>
          <RG cap="Optimise">
            <RibbonDrop icon={<Ic name="shield" size={20} />} label="Least cost" items={[
              { label: 'Protection devices', action: () => void doOptimise(), disabled: !!busy },
              { label: 'Protection and pipe classes', action: () => void doOptimise('class'), disabled: !!busy },
              { label: 'Protection and pipe diameters', action: () => void doOptimise('diameter'), disabled: !!busy },
            ]} title="Genetic algorithm over full surge runs" />
            <RB icon="uncertainty" label="Uncertainty" on={bottom === 'uncertainty'} onClick={() => openTab('uncertainty')} />
          </RG>
          <RG cap="AI" cls="ai">
            <RB icon="shield" label="AI design" onClick={() => aiTask(AI_TASKS.find((t) => t.id === 'protect')!)} title="AI designs the surge protection by running the options" />
            <RB icon="ai" label="Autopilot" onClick={startAutopilot} title="Every case, every option, ranked by cost" />
          </RG>
        </>}
        {stage === 'report' && <>
          <RG cap="Report">
            <RB icon="report" label="Detailed report" onClick={openReport} disabled={!result} />
            <RB icon="setup" label="Project details" onClick={() => setDialog('project')} />
            <RB icon="ai" label="Draft narrative" onClick={() => aiTask(AI_TASKS.find((t) => t.id === 'report')!)} title="AI drafts the report narrative from the results" />
          </RG>
          <RG cap="Share">
            <RibbonDrop icon={<Ic name="export" size={20} />} label="Export" items={exportItems} />
            <RB icon="export" label="Record video" onClick={() => void recordVideo()} disabled={!result || recording} />
            <RB icon="save" label="Save project" onClick={() => saveProject()} />
          </RG>
        </>}
        </div>
        <div className="rgroup pinned run-group"><div className="rrow">
          <button className="rb run" onClick={() => run(undefined, false, true)} disabled={!!busy} title="Run (F5)"><Ic name="run" size={20} /><span>{busy ? tr('Running') : stale && result ? tr('Run again') : tr('Run surge')}</span></button>
        </div><div className="rcap">{tr('Analysis')}</div></div>
      </div>

      <div className="body" style={{ gridTemplateColumns: bodyCols }}>
        <aside className={`pane left ${leftOn ? '' : 'folded'}`}>
          {!leftOn && <button className="unfold" onClick={() => { folded.current = false; setShowLeft(true); if (wide) goStage('build'); }} title={tr('Show the Explorer')}><i aria-hidden="true">›</i><span>{tr('Explorer')}</span></button>}
          {leftOn && <>
            <div className="pane-tabs">
              <button className={`ptab ${left === 'explorer' ? 'on' : ''}`} onClick={() => setLeft('explorer')}>{tr('Explorer')}</button>
              <button className={`ptab ${left === 'operations' ? 'on' : ''}`} onClick={() => setLeft('operations')}>{tr('Operations')}{net.event.kind !== 'none' ? <span className="badge">{1 + (net.extraEvents?.length ?? 0)}</span> : null}</button>
              <button className={`ptab ${left === 'library' ? 'on' : ''}`} onClick={() => setLeft('library')}>{tr('Library')}</button>
              <button className={`ptab ${left === 'backdrops' ? 'on' : ''}`} onClick={() => setLeft('backdrops')} title={tr('Drawings and maps under the model')}>{tr('Maps')}</button>
              <button className="fold" onClick={() => { folded.current = false; setShowLeft(false); }} title={tr('Fold this pane')} aria-label={tr('Fold this pane')}>‹</button>
            </div>
            <div className="pane-body">
              {left === 'explorer' && <Explorer net={net} selected={selected} onSelect={select} />}
              {left === 'operations' && <OperationsPanel net={net} setNet={setNet} />}
              {left === 'backdrops' && <Suspense fallback={LOADING}><BackdropPanel net={net} setDrops={setDrops} onToast={setToast} onShow={(box) => setLook((l) => ({ box, key: (l?.key ?? 0) + 1 }))} aim={aim} setAim={setAim} onMap={() => setDialog('map')} /></Suspense>}
              {left === 'library' && <Suspense fallback={LOADING}><LibraryPanel net={net} setNet={setNet} selected={selected} onToast={setToast} /></Suspense>}
            </div>
          </>}
        </aside>

        <section className="center" ref={centerRef} style={{ gridTemplateRows: `${showKpis ? 'auto ' : ''}${dock === 'max' ? '0 0 minmax(0, 1fr)' : dock === 'min' ? 'minmax(0, 1fr) 0 36px' : `minmax(120px, ${1 - splitNow}fr) 7px minmax(150px, ${splitNow}fr)`}${transport ? ' auto' : ''}` }}>
          {showKpis && kpi && (
            <div className="kpis" role="list" aria-label={tr('Results summary')}>
              <button role="listitem" className={`kpi ${kpi.maxRatio > 1 ? 'bad' : kpi.maxRatio > 0.9 ? 'warn' : 'good'}`} onClick={() => { setSelected(kpi.maxPipe ? [{ type: 'pipe', id: kpi.maxPipe }] : []); setMode('max'); setPlaying(false); }}>
                <span className="kpi-l">{tr('Highest pressure')}</span>
                <b dir="ltr">{fmtQ(kpi.maxP, 'pressureHead', 1, units)}</b>
                <span className="kpi-s">{Math.round(kpi.maxRatio * 100)} % {tr('of class')}{kpi.maxPipe && <span className="kpi-at"> · {kpi.maxPipe}</span>}</span>
              </button>
              <button role="listitem" className={`kpi ${kpi.minP < kpi.minLimit ? 'bad' : 'good'}`} onClick={() => { setSelected(kpi.minPipe ? [{ type: 'pipe', id: kpi.minPipe }] : []); setMode('min'); setPlaying(false); }}>
                <span className="kpi-l">{tr('Lowest pressure')}</span>
                <b dir="ltr">{fmtQ(kpi.minP, 'pressureHead', 1, units)}</b>
                <span className="kpi-s" title={kpi.vapour ? tr('The vapour pressure: the water starts to boil, so the pressure cannot fall any lower') : undefined}>{kpi.vapour ? tr('water boils') : <>{tr('limit')} <bdi dir="ltr">{fmtQ(kpi.minLimit, 'pressureHead', 1, units)}</bdi></>}{kpi.minPipe && <span className="kpi-at"> · {kpi.minPipe}</span>}</span>
              </button>
              <button role="listitem" className={`kpi ${kpi.cavities ? 'bad' : kpi.vapour ? 'warn' : 'good'}`} onClick={() => { setSelected(kpi.cavityPipes.slice(0, 20).map((id) => ({ type: 'pipe' as const, id }))); setMode('min'); setPlaying(false); }}>
                <span className="kpi-l">{tr('Vapour cavities')}</span>
                <b>{kpi.cavities}</b>
                <span className="kpi-s">{kpi.cavities ? `${tr('in')} ${kpi.cavityPipes.slice(0, 3).join(', ')}${kpi.cavityPipes.length > 3 ? '…' : ''}` : kpi.vapour ? tr('only tiny bubbles') : tr('none')}</span>
              </button>
              <button role="listitem" className={`kpi ${kpi.slams ? 'warn' : 'good'}`} onClick={() => openTab('checks')}>
                <span className="kpi-l">{tr('Slams')}</span>
                <b>{kpi.slams}</b>
                <span className="kpi-s">{kpi.slams ? tr('valve closures') : tr('none')}</span>
              </button>
              <button role="listitem" className={`kpi ${kpi.fails ? 'bad' : 'good'}`} onClick={() => openTab('checks')}>
                <span className="kpi-l">{tr('Design checks')}</span>
                <b dir="ltr">{kpi.checksPass} / {kpi.checksTotal}</b>
                <span className="kpi-s">{kpi.fails ? `${kpi.fails} ${tr('to fix')}` : kpi.checksPass < kpi.checksTotal ? `${kpi.checksTotal - kpi.checksPass} ${tr('to note')}` : tr('all pass')}{stale ? ` · ${tr('out of date')}` : ''}</span>
              </button>
              {!stale && <TrustChip trust={trust} busy={verifying} onOpen={() => openTab('checks')} />}
            </div>
          )}
          <div className={`canvas-wrap ${routing ? 'routing' : ''}`}>
            <Canvas ghosts={act === net ? undefined : net} net={act} result={result} envelopes={unc?.envelopes} framePos={framePos} mode={result ? mode : 'plain'} selected={selected} onSelect={select}
              route={routeSet} flowDashes={flowDashes} playing={playing} sScale={sScale} tool={tool} onEdit={edit} view={viewOpts} defaults={defaults}
              onCursor={setCursorW} fitKey={fitKey} bottomInset={0} onContext={setCtx} onToolEnd={() => setTool('select')} probe={probe?.from === 'profile' ? probe : null} tankFill={epsTankFill} aim={routeAim ?? aim} look={look} picking={routing} mark={result && bottom === 'profile' && profView === 'section' && !several && dock !== 'min' ? histAt : null} onTouch={(ref, u) => { if (result && bottom === 'profile') { const q = pointAt(ref, u); if (q) setPin(q); } }} onProbe={result && bottom === 'profile' && dock !== 'min' ? (p2) => setProbe((o) => (!p2 && !o) || (p2 && o && o.pipe === p2.pipe && Math.abs(o.s - p2.s) < 1) ? o : p2 ? { ...p2, from: 'map' } : null) : undefined} colorFn={epsCol ? epsCol.color : mode === 'plain' || !result ? colorBy.color : undefined} />
            {routing && <RouteBar net={act} path={routing} onUndo={() => setRouting((x) => (x ? x.slice(0, -1) : x))} onDone={() => finishRouting(false)} onSave={() => finishRouting(true)} onCancel={stopRouting} />}
            <div className="map-tools">
              <div className="seg" role="group" aria-label="Map view">
                <button className={`seg-btn ${mode === 'plain' || !result ? 'on' : ''}`} onClick={() => { setMode('plain'); setPlaying(false); }}>Design</button>
                {(['surge', 'pressure'] as const).map((m) => <button key={m} className={`seg-btn ${result && mode === m ? 'on' : ''}`} onClick={() => setMode(m)} disabled={!result}>{tr(m === 'surge' ? 'Surge' : 'Pressure')}</button>)}
                {(['max', 'min', 'steady'] as const).map((m) => <button key={m} className={`seg-btn ${result && mode === m ? 'on' : ''}`} onClick={() => { setMode(m); setPlaying(false); }} disabled={!result}>{tr(m === 'max' ? 'Highest' : m === 'min' ? 'Lowest' : 'Steady')}</button>)}
              </div>
              {live && result && <button className={`btn small ${flowDashes ? 'primary' : ''}`} onClick={() => setFlowDashes((v) => !v)} aria-pressed={flowDashes} title="Show flow direction and speed">Flow</button>}
              {(mode === 'plain' || !result) && (
                <select className="cell boxed" value={viewOpts.colorBy} onChange={(e) => setViewOpts((v) => ({ ...v, colorBy: e.target.value as ColorBy }))} aria-label="Colour pipes by" title="Colour pipes by">
                  {colorBys.map(([k, l]) => <option key={k} value={k}>{k === 'none' ? 'Colour by…' : l}</option>)}
                </select>
              )}
              <select className="cell boxed" value={viewOpts.values} onChange={(e) => setViewOpts((v) => ({ ...v, values: e.target.value as ValueLabel }))} aria-label="Value labels" title="Value labels">
                {valueLabels.map(([k, l]) => <option key={k} value={k}>{k === 'none' ? 'Labels…' : l}</option>)}
              </select>
              {legend}
              {stale && result && <span className="pill warn" title="The model changed since the last run">results out of date</span>}
            </div>
            <div className="view-tools" role="toolbar" aria-label="Drawing aids">
              <button className={`btn small ${viewOpts.grid ? 'on' : ''}`} title="Grid" aria-pressed={viewOpts.grid} onClick={() => setViewOpts((v) => ({ ...v, grid: !v.grid }))}><Ic name="grid" size={16} /></button>
              <button className={`btn small ${viewOpts.snap ? 'on' : ''}`} title="Snap to grid" aria-pressed={viewOpts.snap} onClick={() => setViewOpts((v) => ({ ...v, snap: !v.snap }))}><Ic name="magnet" size={16} /></button>
              <button className={`btn small ${viewOpts.ids ? 'on' : ''}`} title="Element IDs" aria-pressed={viewOpts.ids} onClick={() => setViewOpts((v) => ({ ...v, ids: !v.ids }))}><Ic name="labels" size={16} /></button>
            </div>
            {!net.nodes.length && !busy && (tool === 'select' || tool === 'pan') && (
              <div className="empty-canvas card">
                <b>Start drawing</b>
                <p className="small muted">Place a <b>reservoir or tank</b>, then click from point to point to draw the pipe. The app then asks for the levels, the pump and the pipe size.</p>
                <div className="row" style={{ gap: 6, justifyContent: 'center' }}>
                  <button className="btn small primary" onClick={() => pickTool('reservoir')}>Place a reservoir</button>
                  <button className="btn small" onClick={() => setDialog('import')}>Import…</button>
                  <button className="btn small" onClick={() => setDialog('wizard')}>Wizard…</button>
                </div>
              </div>
            )}
          </div>

          {/* over the whole middle: seen whether the drawing or the charts have the room */}
            {runProg && <RunScreen net={act} route={route} prog={runProg} onCancel={() => { cancelAll(); setBusy(null); setRunProg(null); }} />}
            {busy && !runProg && <div className="progress"><div className="card"><span className="spinner" />{busy}{(busy.includes('Sizing') || busy.includes('case') || busy.includes('Uncertainty')) && <button className="btn small" style={{ marginLeft: 10 }} onClick={() => { cancelAll(); setBusy(null); }}>Cancel</button>}</div></div>}
          <div className="splitter" role="separator" aria-orientation="horizontal" aria-label={tr('Drag to resize the drawing and the charts')} title={tr('Drag to resize · double-click to reset')} tabIndex={0}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (e.buttons !== 1 || !centerRef.current) return; const top = e.currentTarget.previousElementSibling!.getBoundingClientRect().top, bot = e.currentTarget.nextElementSibling!.getBoundingClientRect().bottom; keepSplit((bot - e.clientY) / Math.max(bot - top, 1)); }}
            onDoubleClick={() => keepSplit(0.58)}
            onKeyDown={(e) => { if (e.key === 'ArrowUp') keepSplit(splitNow + 0.04); if (e.key === 'ArrowDown') keepSplit(splitNow - 0.04); }}><i /></div>

          <div className="dock">
            <div className="dock-tabs">
              {DOCK_TABS[stage].map((k) => {
                if (k === 'air' && !net.nodes.some((n) => n.airValve && !n.airValve.treatAsJunction)) return null;
                if (k === 'profile' && stage !== 'build') return [['section', 'Long section'], ['waterfall', 'Pressure map'], ['history', 'Time histories']].map(([v, name]) => {
                  const on = v === 'history' ? bottom === 'graphs' : bottom === 'profile' && profView === v;
                  return <button key={v} className={`dtab ${on ? 'on' : ''}`} onClick={() => { if (v !== 'history') setProfView(v as 'section' | 'waterfall'); openTab(v === 'history' ? 'graphs' : 'profile'); }}>{tr(name)}</button>;
                });
                const l = ({ report: 'Report', whatif: 'What if', forces: 'Pipe forces', air: 'Air in the pipes', filling: 'Fill and drain', section: 'Long section', profile: 'Charts', graphs: 'Charts', checks: 'Checks', tables: stage === 'results' || stage === 'report' ? 'Tables' : 'Data sheets', cases: 'Scenarios', events: 'Surge events', protection: 'Compare options', uncertainty: 'Uncertainty', eps: 'Daily operation', live: 'Live data', log: 'Run log' } as Record<BottomTab, string>)[k];
                const on = bottom === k || (k === 'profile' && bottom === 'graphs');
                return <button key={k} className={`dtab ${on ? 'on' : ''} ${k === 'checks' && fails ? 'bad' : ''}`} onClick={() => openTab(k === 'profile' && bottom === 'graphs' ? 'graphs' : k)}>{tr(l)}{k === 'checks' && fails ? ` · ${fails}` : ''}</button>;
              })}
              {bottom === 'log' && <button className="dtab on">{tr('Run log')}</button>}
              <div style={{ flex: 1 }} />
              <div className="layouts" role="group" aria-label={tr('Layout')}>
                {([['min', 'Drawing only'], ['normal', 'Drawing and charts'], ['max', 'Charts only']] as const).map(([k, l]) => (
                  <button key={k} className={dock === k ? 'on' : ''} title={tr(l)} aria-label={tr(l)} aria-pressed={dock === k} onClick={() => setDock(k)}>
                    <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true"><rect x="1" y="1" width="14" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />{k === 'normal' && <rect x="1.6" y="7" width="12.8" height="5.4" rx="1" fill="currentColor" />}{k === 'max' && <rect x="1.6" y="1.6" width="12.8" height="10.8" rx="1" fill="currentColor" />}</svg>
                  </button>
                ))}
              </div>
            </div>
            {dock !== 'min' && (
              <div className={`dock-body ${bottom === 'section' || bottom === 'cases' || bottom === 'whatif' || bottom === 'filling' || (bottom === 'forces' && result) || (bottom === 'graphs' && result) || (bottom === 'report' && result) || (bottom === 'protection' && study) || (bottom === 'profile' && result) ? 'fills' : ''}`}>
                {bottom === 'section' && <Suspense fallback={LOADING}><SectionEditor net={net} setNet={setNet} path={routePath} lead={routeBar} onSelect={setSelected} paste={pasteLevels} setPaste={setPasteLevels} /></Suspense>}
                {bottom === 'tables' && <Suspense fallback={LOADING}><DataSheets key={stage === 'results' || stage === 'report' ? 'r' : 'd'} first={result && (stage === 'results' || stage === 'report') ? 'noderes' : 'pipes'} net={net} setNet={setNet} result={result} onSelect={(r) => setSelected(r)} selected={selected} /></Suspense>}
                {bottom === 'cases' && <Scenarios net={net} setProject={setProject} rows={scRows} setRows={setScRows} onResults={(r) => { setCaseRes((old) => [...old.filter((o) => !r.some((x) => x.id === o.id)), ...r]); if (r.length > 1) setOverlayIds(r.filter((c) => c.id !== net.activeCase).map((c) => c.id).slice(0, 3)); }} onOpenRun={() => { setDock('normal'); void run(undefined, false, true); }} />}
                {bottom === 'events' && <div className="sc-wrap"><Suspense fallback={LOADING}><StandardCases net={net} run={caseRun} stale={caseRun?.net !== net} running={casesMsg} off={casesOff} setOff={setCasesOff} onRun={(l) => void doCases(l)} onOpen={openCase} onStop={() => { cancelAll(); setCasesMsg(null); }} /></Suspense></div>}
                {bottom === 'report' && result && <Suspense fallback={LOADING}><ReportStage net={act} result={result} trust={trust} unc={unc} checks={checks} route={routePath} nodes={graphs.filter((g) => g.ref.type === 'node').map((g) => g.ref.id)} version={__APP_VERSION__} full={lic.features.exportFiles} onSaveInfo={(info) => setNetRaw((n) => { const x = { ...n, report: info }; netRef.current = x; return x; })} onDraftAI={() => aiTask(AI_TASKS.find((t) => t.id === 'report')!)} onNeedPro={() => allowed(false, 'Printing and saving the report is part of SurgeSpace Pro.')} /></Suspense>}
                {bottom === 'whatif' && <Suspense fallback={LOADING}><WhatIf net={net} run={whatIf} setRun={setWhatIf} locked={!lic.features.uncertainty} onNeedPro={() => allowed(false, 'The what-if study is part of SurgeSpace Pro.')} onUse={(f, l) => { setNet(f, l); void run(undefined, false, true); }} /></Suspense>}
                {bottom === 'filling' && <Suspense fallback={LOADING}><FillView net={act} route={routePath} lead={routeBar} /></Suspense>}
                {bottom === 'air' && result && <div className="pad"><Suspense fallback={LOADING}><AirView net={act} result={result} run={airRun} locked={!lic.features.uncertainty} onRun={(s) => void doAirRuns(s)} onStop={() => { cancelAll(); setAirRun(null); }} onSelect={(id) => setSelected([{ type: 'node', id }])} /></Suspense></div>}
                {bottom === 'forces' && result && <Suspense fallback={LOADING}><ForcesView net={act} result={result} tNow={tNow} tEnd={result.times[fEnd]} onSelect={(id) => setSelected([{ type: 'pipe', id }])} canExport={() => allowed(lic.features.exportFiles, 'Export is part of SurgeSpace Pro.')} /></Suspense>}
                {bottom === 'protection' && <Suspense fallback={LOADING}><ProtectView hand={byHand} setHand={setByHand} net={net} onLimit={(v) => setNet((n) => ({ ...n, settings: { ...n.settings, minPressure: v } }), 'Pressure limit')} onMargin={(v) => setNet((n) => ({ ...n, settings: { ...n.settings, pressureMargin: v || undefined } }), 'Pressure margin')} study={study} stale={!!study && study.net !== net} running={studyBusy} route={route} rates={rates} setRates={setRates} locked={!lic.features.protectionSizing} onStart={() => void doStudy()} onStop={() => { cancelAll(); setStudyBusy(false); }} onApply={applyDesign} onCase={keepAsScenario}
                  manual={<ProtectionPanel net={net} setNet={(f) => setNet(f, 'Apply sizing')} busy={!!busy} onSizeVessel={doSize} onAirValves={doAir} sizing={sizing} airSugg={airSugg} />} /></Suspense>}
                {bottom === 'eps' && <Suspense fallback={LOADING}><EPSPanel net={net} setNet={setNet} result={epsRes?.r ?? null} busy={!!busy} onRun={() => void doEPS()} k={Math.min(epsK, (epsRes?.r.times.length ?? 1) - 1)} setK={setEpsK} colour={epsColour} setColour={(c) => { setEpsColour(c); if (c !== 'none') setMode('plain'); }} onSurgeAt={surgeAt} selected={selected} /></Suspense>}
                {bottom === 'live' && <Suspense fallback={LOADING}><LivePanel net={net} setNet={setNet} eps={epsRes?.r ?? null} onToast={setToast} /></Suspense>}
                {!result && !['section', 'whatif', 'filling', 'report', 'forces', 'tables', 'cases', 'events', 'protection', 'eps', 'live'].includes(bottom) ? <div className="empty"><span>Results appear here after a run. Press <b>Run</b> (F5).</span></div> : result && (
                  <>
                    {bottom === 'profile' && (
                      <div className="profile-wrap">
                        <Fill>{(h, w) => {
                          if (several && profView === 'section') return <ProfileSet lead={routeBar} net={act} result={result} profiles={ticked} framePos={framePos} live={live} height={h} probe={probe?.from === 'map' ? probe : null} onProbe={(p2) => setProbe(p2 ? { ...p2, from: 'profile' } : null)} onOpen={openPath} />;
                          const side = w > 700 && !!histAt;
                          const main = profView === 'section'
                            ? <ProfileView lead={routeBar} probe={probe?.from === 'map' ? probe : null} onProbe={(p2) => setProbe(p2 ? { ...p2, from: 'profile' } : null)} net={act} result={result} path={routePath} framePos={framePos} uEnv={unc?.envelopes} showNow={live} height={h} overlay={[...otherRuns.filter((o) => o.id === 'kept' && !runsOff.includes('kept')).map((o) => ({ name: o.name, envelopes: o.result.envelopes })), ...caseRes.filter((c) => overlayIds.includes(c.id) && c.id !== net.activeCase)]} pin={side ? histAt : null} onPin={setPin} />
                            : <PressureMap net={act} result={result} path={routePath} lead={routeBar} framePos={framePos} fEnd={fEnd} height={h} onPick={(p2, f) => { setPin(p2); setFramePos(f); setPlaying(false); }} />;
                          return side && histAt ? <div className="duo"><div className="duo-a">{main}</div><div className="duo-b"><PointPicker net={act} path={routePath} at={histAt} low={kpi?.minPipe ? { pipe: kpi.minPipe, s: kpi.minS } : null} high={kpi?.maxPipe ? { pipe: kpi.maxPipe, s: kpi.maxS } : null} onPin={setPin} picking={!!aim} onPick={pickPoint} /><PointHistory net={act} result={result} at={histAt} tNow={tNow} tEnd={result.times[fEnd]} height={h - 32} /></div></div> : main;
                        }}</Fill>
                      </div>
                    )}
                    {bottom === 'graphs' && <GraphsView net={act} result={result} items={graphs} setItems={setGraphs} selected={selected} tNow={tNow} tEnd={result.times[fEnd]} building={playing} others={otherRuns} off={runsOff} setOff={setRunsOff} onKeep={keepRun} kept={!!keptRun} />}
                    {bottom === 'checks' && <div className="checks-2"><div>
                    {<Suspense fallback={LOADING}><ChecksPanel net={act} result={result} checks={checks} onShow={showCheck} onFix={fixCheck} /></Suspense>}
                    </div><div>
                    {!stale && <TrustCard trust={trust} busy={verifying} net={act} result={result} onReference={(o) => annotate((n) => ({ ...n, reference: o }))} onReceipt={net.receipt ? () => setDialog('receipt') : undefined} />}
                    </div></div>}
                    {bottom === 'uncertainty' && (
                      <div className={unc ? '' : 'pv-start'}><div>
                        <h3 style={{ marginTop: 0 }}>{tr('How sure are the results?')}</h3>
                        <p>{tr('Inputs are never exact. SurgeSpace runs the case again with each uncertain input at its limits and reports the worst case and the range. The long section and the drawing then show the worst case.')}</p>
                        <ul className="pv-kinds"><li>{tr('Wave speed ±10 %')}</li><li>{tr('Valve stroke ±20 %')}</li><li>{tr('Pump inertia ±15 %')}</li><li>{tr('Half the time step, friction and free gas, where vapour forms')}</li></ul>
                        <button className="btn primary" disabled={!!busy} onClick={doUncertainty}>{tr(unc ? 'Run it again' : 'Run uncertainty analysis')}</button></div>
                        {unc && (
                          <>
                            <div className="stats" style={{ marginTop: 10 }}>
                              <div className="stat"><b>{fmtQ(unc.spread.maxHead[0], 'head', 1, units)} – {fmtQ(unc.spread.maxHead[1], 'head', 1, units)}</b><span>{tr('Highest head, from the best to the worst')}</span></div>
                              <div className="stat"><b>{[...new Set(unc.spread.minPressure.map((x) => fmtQ(x, 'pressureHead', 1, units)))].join(' – ')}</b><span>{tr('Lowest pressure, from the worst to the best')}</span></div>
                            </div>
                            {(() => { const w = (unc.checks ?? []).filter((c) => c.level === 'fail'), more = w.filter((c) => !checks.some((q) => q.level === 'fail' && q.title === c.title)); return <p className={`wi-say ${w.length ? 'bad' : 'good'}`} style={{ margin: '12px 0' }}>{!w.length ? tr('Every check passes in the worst of these runs too.') : more.length ? <>{tr('Fails only in the worst of these runs')}: {more.map((c) => c.title).join('; ')}.</> : tr('The worst of these runs fails the same checks as the run itself, no more.')}</p>; })()}
                            <table className="grid" style={{ marginTop: 10 }}>
                              <thead><tr><th>{tr('Run')}</th><th>{tr('Highest head')} ({uLabel('head', units)})</th><th>{tr('Lowest pressure')} ({uLabel('pressureHead', units)})</th></tr></thead>
                              <tbody>{unc.runs.map((r) => <tr key={r.label}><td>{r.label}</td><td className="mono">{toShow(r.maxHead, 'head', units).toFixed(2)}</td><td className="mono">{toShow(r.minPressure, 'pressureHead', units).toFixed(2)}</td></tr>)}</tbody>
                            </table>
                          </>
                        )}
                      </div>
                    )}
                    {bottom === 'log' && (
                      <div>
                        <div className="stats">
                          <div className="stat"><b>{result.dt.toPrecision(3)} s</b><span>Time step</span></div>
                          <div className="stat"><b>{result.reaches.toLocaleString()}</b><span>Reaches</span></div>
                          <div className="stat"><b>{result.steps.toLocaleString()}</b><span>Steps</span></div>
                          <div className="stat"><b>{(result.maxAdjust * 100).toFixed(3)} %</b><span>Largest wave-speed change{result.grid ? ` (mean ${(result.grid.adjust.mean * 100).toFixed(2)}, RMS ${(result.grid.adjust.rms * 100).toFixed(2)})` : ''}</span></div>
                          <div className="stat"><b>{result.rigidPipes.length}</b><span>Rigid-column pipes</span></div>
                          <div className="stat"><b>{(result.runtimeMs / 1000).toFixed(2)} s</b><span>Run time</span></div>
                        </div>
                        <div className="label">Messages</div>
                        {result.warnings.length ? <ul className="small">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : <p className="small muted">No warnings.</p>}
                        <div className="label">Engine</div>
                        <p className="small muted">Method of characteristics with pipe lengths kept exactly (wave speeds within {(net.settings.maxAdjust * 100).toFixed(1)} %), discrete gas cavity model (free gas {net.settings.gasFraction}), {net.settings.unsteadyFriction ? 'unsteady friction (Brunone–Vítkovský, Vardy)' : 'quasi-steady friction'}, {net.settings.fluid?.name ?? 'water 20 °C'}{net.settings.siteElevation ? ` at ${fmtQ(net.settings.siteElevation, 'elevation', 0, units)} above sea level` : ''}. Validated against closed-form theory, EPANET 2.2, TSNet and published benchmark cases (see Help → About).</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {transport && result && trace && (
            <div className="player">
              <button className="btn primary play" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} title="Space">{playing ? '❚❚' : '▶'}</button>
              <div className="play-now"><b>{tNow.toFixed(2)} s</b><span>{tr('of')} {result.times[fEnd].toFixed(0)} s</span></div>
              <Timeline net={act} result={result} trace={trace} fEnd={fEnd} framePos={framePos} onSeek={(f) => { setFramePos(f); setPlaying(false); if (!live) setMode('surge'); }} />
              <div className="play-peaks">
                <button className="up" title="Jump to the highest rise" onClick={() => { setFramePos(trace.fMax); setPlaying(false); if (!live) setMode('surge'); }}>▲ +{fmtQ(trace.rise[trace.fMax], 'head', 1, units)} <span>{result.times[trace.fMax].toFixed(1)} s</span></button>
                <button className="dn" title="Jump to the deepest drop" onClick={() => { setFramePos(trace.fMin); setPlaying(false); if (!live) setMode('surge'); }}>▼ {fmtQ(trace.drop[trace.fMin], 'head', 1, units)} <span>{result.times[trace.fMin].toFixed(1)} s</span></button>
              </div>
              <div className="play-opts">
                <select className="cell" value={speedSel} onChange={(e) => setSpeed(+e.target.value)} aria-label="Playback speed" title="Playback speed">
                  <option value={0}>{`Auto ${speed}×`}</option>
                  {[0.25, 0.5, 1, 2, 4, 8, 16].map((q) => <option key={q} value={q}>{q}×</option>)}
                </select>
                {trace.fEnd < result.times.length - 1 && <button className="linkish small" onClick={() => setWholeRun((v) => !v)} title="After this the pressures no longer change">{wholeRun ? tr('Active part') : `${tr('Whole run')} ${result.times[result.times.length - 1].toFixed(0)} s`}</button>}
              </div>
            </div>
          )}
        </section>

        <aside className="pane right" aria-hidden={!showRight}>
          {rightOn && <>
            <div className="pane-tabs">
              <button className={`ptab ${right === 'props' ? 'on' : ''}`} onClick={() => setRight('props')}>{tr('Properties')}</button>
              <button className={`ptab ${right === 'ai' ? 'on' : ''}`} onClick={() => setRight('ai')}><span className="ai-badge sm">AI</span> {tr('Copilot')}</button>
            </div>
            <div className="pane-body" style={right === 'props' ? undefined : { display: 'none' }}><Properties net={net} setNet={setNet} selected={selected} result={result} onSelect={(r) => setSelected(r)} overview={overview} fails={fails} stale={stale} onStep={(st) => { if (st === 'results' && (!result || stale)) void run(undefined, false, true); else if (st === 'report' && result) openReport(); else goStage(st); }} /></div>
            <div className="pane-body copilot-body" style={right === 'ai' ? undefined : { display: 'none' }}>
              <Suspense fallback={LOADING}><CopilotPanel key={fitKey} ctx={aiCtx} hasResult={!!result} onAccounts={() => setDialog('ai')} onUseNarrative={applyNarrative} queued={aiQueued} done={() => setAiQueued(null)} saved={copilotRef.current} onSave={(c) => { copilotRef.current = c.length ? c : undefined; }} /></Suspense>
            </div>
          </>}
        </aside>
      </div>

      <footer className="statusbar">
        <span>{activeCase ? <>{tr('Scenario')}: <b className="no-tr">{activeCase.name}</b></> : <b>{net.name}</b>}</span>
        <span className="sep" />
        <span>{([[net.nodes, 'node', 'nodes'], [net.pipes, 'pipe', 'pipes'], [net.pumps, 'pump', 'pumps'], [net.valves, 'valve', 'valves']] as const).map(([l, a, b], k) => <span key={b} className="no-tr">{k ? ' · ' : ''}<bdi>{l.length} {tr(l.length === 1 ? a : b)}</bdi></span>)}</span>
        <span className="sep" />
        <span>{tool === 'select' ? 'Select' : tool === 'pan' ? 'Pan' : `Placing: ${EL[tool as ElementKind]?.name}`}</span>
        {selected.length > 0 && <><span className="sep" /><span>{selected.length} selected</span></>}
        <div style={{ flex: 1 }} />
        {!home && !tourOn && tourInvite && <span className="sb-tour"><button className="sb-btn" onClick={() => { setTourInvite(false); setTourOn(true); }}>{tr('New here? Take the 1-minute tour')}</button><button className="sb-btn" aria-label={tr('No thanks')} title={tr('No thanks')} onClick={endTour}>×</button></span>}
        {cursorW && <span className="mono">X {toShow(cursorW.x, 'length', units).toFixed(1)} · Y {toShow(cursorW.y, 'length', units).toFixed(1)} {uLabel('length', units)}</span>}
        <span className="sep" />
        <button className="sb-btn" onClick={() => setUnits({ system: units.system === 'SI' ? 'US' : 'SI' })} title="Switch units">{units.system} · {units.flow} · {units.pressure}</button>
        <span className="sep" />
        {savedAt && <span className="muted saved-at" title="Every change is kept on this device; File → Recover autosaved model restores it">✓ {tr('Kept on this device')} {new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
        <button className={`sb-btn ${busy ? 'warn' : stale ? 'muted' : fails ? 'bad' : open ? 'warn' : 'good'}`} disabled={!result} onClick={() => { setBottom('log'); setDock((d) => (d === 'min' ? 'normal' : d)); }} title={open ?? tr('Run log')}>{busy ? tr('Running…') : !result ? tr('Not run') : stale ? tr('Changed since run') : `● ${tr('Run OK')} · ${fails ? `${fails} ${tr(fails > 1 ? 'checks to fix' : 'check to fix')}` : open ? tr('not proven yet') : tr('all checks pass')}`}</button>
        <button className="sb-btn" onClick={() => setTheme(theme === 'auto' ? 'dark' : theme === 'dark' ? 'light' : 'auto')} title="Theme" aria-label="Theme"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">{theme === 'auto' ? <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" /></> : theme === 'dark' ? <path d="M13.5 9.8A6 6 0 0 1 6.2 2.5a6 6 0 1 0 7.3 7.3z" fill="currentColor" /> : <><circle cx="8" cy="8" r="3.2" fill="currentColor" /><path d="M8 .8v2M8 13.2v2M.8 8h2M13.2 8h2M2.9 2.9l1.4 1.4M11.7 11.7l1.4 1.4M13.1 2.9l-1.4 1.4M4.3 11.7l-1.4 1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></>}</svg></button>
      </footer>

      {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={ctxItems()} onClose={() => setCtx(null)} />}
      {backstage && <Backstage items={menus[0].items} projectName={net.name || 'Untitled model'} onClose={() => setBackstage(false)} onRecent={(e) => { try { load(upgradeProject(e.net), [`Opened “${e.name}” from the copy kept on this device (${new Date(e.when).toLocaleString()}).`]); } catch (err) { setToast([(err as Error).message]); } }} />}
      {palette && <Palette menus={menus} net={net} onGo={(r) => { setHome(false); goTo(r); }} onClose={() => setPalette(false)} />}
      {tourOn && <Tour onClose={endTour} />}
      {dialog === 'tellus' && <TellUsDialog where={`${left} · ${bottom} · ${net.name}`} onClose={() => setDialog(null)} />}
      {licReason !== undefined && <LicenceDialog reason={licReason === ACAD ? undefined : licReason ?? undefined} academic={licReason === ACAD} onClose={() => setLicReason(undefined)} />}
      <RenewNote lic={lic} />
      {lic.plan === 'academic' && !home && !runProg && dialog !== 'tellus' && <AcademicAsk onTell={() => setDialog('tellus')} />}
      <Suspense fallback={null}>
      {dialog === 'ai' && <AIAccountsDialog onClose={() => setDialog(null)} />}
      {dialog === 'script' && <ScriptDialog ctx={aiCtx} onClose={() => setDialog(null)} />}
      {autopilotOpen && autopilot && <AutopilotWorkspace setup={autopilot} setSetup={setAutopilotF} onClose={() => setAutopilotOpen(false)} onOpenAccounts={() => setDialog('ai')}
        onOpen={(n, notes) => { setAutopilotOpen(false); openBuilt(n, notes, true, false, 'Autopilot'); }} />}
      {intakeOpen && intake && <IntakeWorkspace canSize={lic.features.protectionSizing} canTest={(pipes) => canTestAirValves(lic.features, pipes)} session={intake} setSession={setIntakeF} onClose={() => setIntakeOpen(false)} onOpenAccounts={() => setDialog('ai')}
        onOpen={(n, notes, vessel) => { setIntakeOpen(false); openBuilt(n, notes, true, vessel, 'Model from documents'); }} />}
      {dialog === 'wizard' && <WizardDialog onClose={() => setDialog(null)} onBuilt={(n, notes, go) => openBuilt(n, notes, go, go, 'New model wizard')} />}
      {dialog === 'map' && <MapDialog net={net} setNet={setNet} onClose={() => setDialog(null)} onToast={setToast} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} onImport={(n, notes) => { setDialog(null); load(n.receipt || !notes.length ? n : { ...n, receipt: receiptFromNotes(n.name, notes) }, notes, false, 'imported'); setStage('build'); setDock('min'); }} />}
      {dialog === 'receipt' && <ReceiptDialog net={net} setNet={(f) => annotate(f)} setClass={(f, l) => setNet(f, l)} onClose={() => setDialog(null)} />}
      {(dialog === 'setup' || dialog === 'defaults') && <RunSetupDialog first={dialog === 'defaults' ? 'defaults' : 'run'} result={result} net={net} setNet={setNet} onClose={() => setDialog(null)} defaults={defaults} setDefaults={setDefaults} />}
      {dialog === 'catalogues' && <CataloguesDialog net={net} onClose={() => setDialog(null)} onApplyWave={selected.some((r) => r.type === 'pipe') ? (a) => { const ids = new Set(selected.filter((r) => r.type === 'pipe').map((r) => r.id)); setNet((n) => ({ ...n, pipes: n.pipes.map((p) => (ids.has(p.id) ? { ...p, wavespeed: a } : p)) }), 'Wave speed'); setDialog(null); } : undefined} />}
      {dialog === 'health' && <HealthDialog net={net} onClose={() => setDialog(null)} onGo={goTo} setNet={setNet} />}
      {dialog === 'project' && <ProjectDialog net={net} setNet={setNet} onClose={() => setDialog(null)} />}
      {(dialog === 'help' || dialog === 'keys' || dialog === 'about') && <HelpDialog onClose={() => setDialog(null)} initial={dialog === 'keys' ? 'keys' : dialog === 'about' ? 'about' : 'guide'} version={__APP_VERSION__} />}
      {dialog === 'find' && <FindDialog net={net} onClose={() => setDialog(null)} onGo={goTo} onSelect={(r) => setSelected(r)} setNet={setNet} result={result} />}
      </Suspense>
      {dialog === 'data' && (
        <div className="modal-back">
          <div className="modal card what data" role="dialog" aria-modal="true" aria-label={tr('Data for this run')}>
            <h3>{assumed ? tr('Some values are still assumed') : tr('All data entered')}</h3>
            <p className="small muted">{assumed ? tr('The run works with them, but the results mean little until the real values are in. Enter what you know; grey numbers are assumed.') : tr('The model is ready to run.')}</p>
            <KeyData net={net} setNet={setNet} onSelect={(r2) => { setSelected(r2); setDialog(null); }} onSection={openSection} />
            <div className="row what-foot"><button className="btn small" onClick={() => setDialog(null)}>{tr('Cancel')}</button><button className="btn primary" onClick={() => { askedData.current = loads.current; setDialog(null); void run(undefined, false, true); }}>{assumed ? tr('Run with assumed values') : tr('Run surge')}</button></div>
          </div>
        </div>
      )}
      {dialog === 'whatHappens' && (
        <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setDialog(null); }}>
          <div className="modal card what" role="dialog" aria-modal="true" aria-label={tr('What happens in this run?')}>
            <h3>{tr('What happens in this run?')}</h3>
            <p className="small muted">{tr('A surge needs a cause: a pump that stops or a valve that moves. Choose one, and change it later under Operations.')}</p>
            {net.pumps.length > 0 && <button className="what-opt" autoFocus onClick={() => runWith({ kind: 'pumpTrip', targets: net.pumps.map((p) => p.id), start: 1 })}><ElIcon kind="pump" size={22} /><span><b>{tr('Power failure')}</b><small>{net.pumps.length > 1 ? tr('All pumps stop at once: usually the governing case') : tr('The pump stops at once: usually the governing case')}</small></span></button>}
            {net.valves.filter((v) => !v.check && !v.turbine).slice(0, 3).map((v) => <button key={v.id} className="what-opt" onClick={() => runWith({ kind: 'valveClose', targets: [v.id], start: 1, duration: 10, exponent: 1 })}><ElIcon kind="lineValve" size={22} /><span><b>{`${v.id} ${tr('closes in 10 s')}`}</b><small>{tr('Change the time and the law under Operations')}</small></span></button>)}
            <button className="what-opt" onClick={() => { setDialog(null); setStage('operate'); setShowLeft(true); setLeft('operations'); }}><Ic name="ops" size={22} /><span><b>{tr('Something else')}</b><small>{tr('Controlled stop, pump start, load rejection, several at once')}</small></span></button>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}><button className="btn ghost small" onClick={() => { setDialog(null); void run(); }}>{tr('Only the steady state')}</button><button className="btn small" onClick={() => setDialog(null)}>{tr('Cancel')}</button></div>
          </div>
        </div>
      )}
      {toast && (
        <div className="toast card small">
          <div className="row" style={{ justifyContent: 'space-between' }}><b>Notes</b><button className="btn ghost small" onClick={() => setToast(null)}>×</button></div>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{toast.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </div>
      )}
    </div>
    </DipContext.Provider>
  );
}
