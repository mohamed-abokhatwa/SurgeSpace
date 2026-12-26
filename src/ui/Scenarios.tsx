// The scenario manager: the tree of scenarios with what each changes, the alternatives (which scenarios work with the same demands, pumps,
// protection …) as a table, the elements in use, and the results side by side.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { alternativesOf, eventLine, groupDiff, groupItems, GROUPS, modelSig, type Alternative, type Group } from '../app/alternatives';
import { addCase, combineCases, deleteCase, detachCase, editCase, ensureCases, reparent, shareWith, switchCase, syncActive } from '../app/cases';
import { setUse, type ElRef } from '../app/edit';
import { tr } from '../app/i18n';
import { fmtQ, useUnits } from '../app/units';
import type { Check } from '../engine/analysis';
import type { TransientResult } from '../engine/transient';
import type { ModelCase, Network } from '../engine/types';
import { callParallel, cancelAll } from './client';
import { Ic } from './Icons';

export interface ScenarioRow { sig: string; maxP: number; minP: number; cavity: number; slams: number; fails: number; warns: number; limit: number; error?: string }
export type ScenarioRows = Record<string, ScenarioRow>;
export interface CaseResult { id: string; name: string; envelopes: TransientResult['envelopes']; net?: Network; result?: TransientResult }
type View = 'tree' | 'alternatives' | 'active' | 'results';
const VIEWS: [View, string][] = [['tree', 'Overview'], ['alternatives', 'Alternatives'], ['active', 'Active elements'], ['results', 'Results']];
const HUE = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#0891b2', '#be185d', '#a16207', '#475569'];

const summary = (m: ModelCase['model'], r: TransientResult, checks: Check[]): Omit<ScenarioRow, 'sig'> => {
  let maxP = -Infinity, minP = Infinity, cavity = 0; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { maxP = Math.max(maxP, e.hMax[i] - e.z[i]); minP = Math.min(minP, e.hMin[i] - e.z[i]); cavity = Math.max(cavity, e.cavMax[i]); }
  return { maxP, minP, cavity, slams: (r.slams ?? []).filter((s) => s.joukowsky >= 0.5).length, fails: checks.filter((c) => c.level === 'fail').length, warns: checks.filter((c) => c.level === 'warn').length, limit: m.settings.minPressure };
};
const words = (keys: string[]) => { const by = new Map<string, string[]>(); for (const k of keys) { const i = k.indexOf(':'), t = k.slice(0, i), id = k.slice(i + 1); by.set(t, [...(by.get(t) ?? []), id]); } return [...by].filter(([t]) => t !== 'field').map(([t, ids]) => (ids.length <= 6 ? ids.join(', ') : `${ids.length} ${tr(ids.length === 1 ? t : `${t}s`)}`)).join(' · '); };

/** What a scenario leaves out, and what it takes up again. */
const useWords = (keys: string[], m: ModelCase['model']) => { const off = groupItems(m, 'use'), out = keys.filter((k) => off.has(k)), back = keys.filter((k) => !off.has(k)); return [out.length ? `${tr('out of use')}: ${words(out)}` : '', back.length ? `${tr('in use here')}: ${words(back)}` : ''].filter(Boolean).join(' — '); };

export function Scenarios({ net, setProject, rows, setRows, onResults, onOpenRun }: { net: Network; setProject: (n: Network, label: string) => void; rows: ScenarioRows; setRows: (f: (r: ScenarioRows) => ScenarioRows) => void; onResults: (r: CaseResult[]) => void; onOpenRun: () => void }) {
  const units = useUnits(), P = (v: number) => fmtQ(v, 'pressureHead', 1, units), [view, setView] = useState<View>('tree'), [picked, setPicked] = useState<string | null>(null), [ticks, setTicks] = useState<Set<string> | null>(null), [busy, setBusy] = useState<string | null>(null), [mix, setMix] = useState(false);
  const cases = useMemo(() => (net.cases?.length ? syncActive(net) : []), [net]), by = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases]);
  // the tree: a scenario under the one it builds on
  const tree = useMemo(() => { const out: { c: ModelCase; depth: number }[] = [], go = (parent: string | undefined, depth: number) => cases.filter((c) => (c.parent && by.has(c.parent) ? c.parent : undefined) === parent).forEach((c) => { out.push({ c, depth }); go(c.id, depth + 1); }); go(undefined, 0); return out; }, [cases, by]);
  const sel = by.get(picked ?? '') ?? by.get(net.activeCase ?? '') ?? cases[0], live = (id: string) => { const r = rows[id], c = by.get(id); return r && c && r.sig === modelSig(c.model) ? r : null; };
  const ticked = cases.filter((c) => !ticks || ticks.has(c.id));
  const run = async (list: ModelCase[]) => {
    if (!list.length) return; setBusy(`0 / ${list.length}`);
    try {
      const res = await callParallel<{ result: TransientResult; checks: Check[] }>(list.map((c) => ({ type: 'run' as const, net: c.model as Network })), (d, n) => setBusy(`${d} / ${n}`));
      setRows((r) => ({ ...r, ...Object.fromEntries(list.map((c, k) => { const o = res[k]; return [c.id, o instanceof Error ? { sig: modelSig(c.model), maxP: NaN, minP: NaN, cavity: NaN, slams: 0, fails: 0, warns: 0, limit: 0, error: o.message } : { sig: modelSig(c.model), ...summary(c.model, o.result, o.checks) }]; })) }));
      onResults(list.map((c, k) => { const o = res[k]; return { id: c.id, name: c.name, envelopes: o instanceof Error ? [] : o.result.envelopes, ...(o instanceof Error ? {} : { net: c.model as Network, result: o.result }) }; })); if (list.length > 1) setView('results');
    } catch { /* stopped */ } finally { setBusy(null); }
  };
  const put = (id: string, x: Partial<ModelCase>, label: string) => setProject({ ...net, cases: syncActive(net).map((c) => (c.id === id ? { ...c, ...x } : c)) }, label);
  const fresh = (base: string) => { const names = new Set(cases.map((c) => c.name)); let k = 2, n = base; while (names.has(n)) n = `${base} ${k++}`; return n; };
  const make = (child: boolean) => { const from = sel && sel.id !== net.activeCase ? switchCase(net, sel.id) : net, n = addCase(ensureCases(from), fresh(child ? `${sel?.name ?? 'Base'} – variant` : 'New scenario'), child); setProject(n, 'New scenario'); setPicked(n.activeCase!); };
  const chip = (id: string) => { const r = live(id); return !rows[id] ? null : !r ? <span className="sm-chip old">{tr('out of date')}</span> : r.error ? <span className="sm-chip bad" title={r.error}>{tr('error')}</span> : <span className={`sm-chip ${r.fails ? 'bad' : 'good'}`}>{r.fails ? `${r.fails} ${tr('to fix')}` : tr('passes')}</span>; };

  if (!cases.length) return <div className="sm-empty"><Ic name="cases" size={30} /><b>{tr('One model, several scenarios')}</b><p>{tr('Keep this model as the base and try others beside it: with and without protection, one pump or two, today and in twenty years. A scenario keeps only what it changes; the rest follows the one it builds on.')}</p><button className="btn primary" onClick={() => { const n = addCase(ensureCases(net), 'Scenario 1', true); setProject(n, 'New scenario'); setPicked(n.activeCase!); }}>{tr('Make the first scenario')}</button></div>;
  return (
    <div className="scm">
      <header className="sm-head">
        <div className="seg" role="tablist" aria-label={tr('Scenarios')}>{VIEWS.map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} className={`seg-btn ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{tr(l)}</button>)}</div>
        <span className="sm-gap" />
        {busy ? <span className="row" style={{ gap: 8 }}><span className="spinner" />{tr('Running')} {busy}<button className="btn small" onClick={() => { cancelAll(); setBusy(null); }}>{tr('Stop')}</button></span> : <button className="btn primary small" disabled={!ticked.length} onClick={() => void run(ticked)}>{`${tr('Run')} ${ticked.length} ${tr(ticked.length === 1 ? 'scenario' : 'scenarios')}`}</button>}
      </header>
      {view === 'tree' && <div className="sm-two">
        <aside className="sm-tree">
          <div className="sm-tools"><button className="btn small" onClick={() => make(true)} title={tr('Builds on the marked scenario and keeps only what it changes')}>+ {tr('Child')}</button><button className="btn small" onClick={() => make(false)} title={tr('A complete copy that follows no other')}>+ {tr('Copy')}</button>{cases.length > 1 && <button className="btn small" onClick={() => setMix(true)} title={tr('Demands of one scenario with the protection of another')}>+ {tr('Combine…')}</button>}</div>
          <ul>{tree.map(({ c, depth }) => <li key={c.id} className={`${c.id === sel?.id ? 'on' : ''} ${c.id === net.activeCase ? 'live' : ''}`} style={{ paddingInlineStart: 8 + depth * 18 }}>
            <input type="checkbox" checked={!ticks || ticks.has(c.id)} title={tr('Run it with the others')} aria-label={`${tr('Run')} ${c.name}`} onChange={() => { const s = new Set(ticks ?? cases.map((x) => x.id)); if (s.has(c.id)) s.delete(c.id); else s.add(c.id); setTicks(s.size === cases.length ? null : s); }} />
            <button onClick={() => setPicked(c.id)} onDoubleClick={() => c.id !== net.activeCase && setProject(switchCase(net, c.id), 'Switch scenario')}><b className="no-tr">{c.name}</b>{c.id === net.activeCase && <em>{tr('open')}</em>}</button>{chip(c.id)}</li>)}</ul>
        </aside>
        {sel && <Detail key={sel.id} c={sel} net={net} cases={cases} row={live(sel.id)} P={P} chip={chip(sel.id)} put={put} setProject={setProject} setPicked={setPicked} onRun={() => void run([sel])} busy={!!busy} onAlternatives={() => setView('alternatives')} />}
      </div>}
      {view === 'alternatives' && <Matrix net={net} cases={tree.map((t) => t.c)} setProject={setProject} put={put} />}
      {view === 'active' && <Active net={net} cases={tree.map((t) => t.c)} setProject={setProject} />}
      {view === 'results' && <Results cases={tree.map((t) => t.c)} live={live} P={P} chip={chip} active={net.activeCase} onOpen={(id) => { if (id !== net.activeCase) setProject(switchCase(net, id), 'Switch scenario'); onOpenRun(); }} />}
      {mix && <Combine cases={cases} start={sel?.id ?? cases[0].id} name={fresh('Combined')} onClose={() => setMix(false)} onMake={(name, base, from) => { const n = combineCases(net, name, base, from); setProject(n, 'Combine scenarios'); setPicked(n.activeCase!); setMix(false); }} />}
    </div>
  );
}

function Detail({ c, net, cases, row, P, chip, put, setProject, setPicked, onRun, busy, onAlternatives }: { c: ModelCase; net: Network; cases: ModelCase[]; row: ScenarioRow | null; P: (v: number) => string; chip: ReactNode; put: (id: string, x: Partial<ModelCase>, label: string) => void; setProject: (n: Network, l: string) => void; setPicked: (id: string | null) => void; onRun: () => void; busy: boolean; onAlternatives: () => void }) {
  const parent = cases.find((x) => x.id === c.parent), ref = parent ?? (c.id !== cases[0].id ? cases[0] : undefined), open = c.id === net.activeCase, under = new Set<string>([c.id]); for (let more = true; more; ) { more = false; for (const x of cases) if (x.parent && under.has(x.parent) && !under.has(x.id)) { under.add(x.id); more = true; } }
  const diff = useMemo(() => (ref ? GROUPS.map((g) => ({ g, keys: groupDiff(ref.model, c.model, g.key) })).filter((x) => x.keys.length) : []), [ref, c]), ids = (m: ModelCase['model']) => new Set([...m.nodes, ...m.pipes, ...m.pumps, ...m.valves].map((x) => x.id)), extra = useMemo(() => { if (!ref) return 0; const a = ids(ref.model), b = ids(c.model); return [...a].filter((x) => !b.has(x)).length + [...b].filter((x) => !a.has(x)).length; }, [ref, c]);
  return (
    <section className="sm-detail">
      <div className="sm-title"><input value={undefined} defaultValue={c.name} aria-label={tr('Name')} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) put(c.id, { name: v }, 'Rename scenario'); else e.target.value = c.name; }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />{chip}</div>
      <div className="sm-acts">{open ? <span className="sm-open"><i />{tr('Open on the drawing')}</span> : <button className="btn primary small" onClick={() => setProject(switchCase(net, c.id), 'Switch scenario')}>{tr('Open this scenario')}</button>}<button className="btn small" disabled={busy} onClick={onRun}>{tr('Run it')}</button><span className="sm-gap" />
        <button className="btn ghost small" onClick={() => { const id = Math.random().toString(36).slice(2, 9), all = syncActive(net), me = all.find((x) => x.id === c.id)!; setProject({ ...net, cases: [...all, { ...structuredClone(me), id, name: `${c.name} (${tr('copy')})` }] }, 'Duplicate scenario'); setPicked(id); }}>{tr('Duplicate')}</button>{cases.length > 1 && <button className="btn ghost small" onClick={() => { setProject(deleteCase(net, c.id), 'Delete scenario'); setPicked(null); }}>{tr('Delete')}</button>}</div>
      <dl className="sm-facts">
        <div><dt>{tr('Builds on')}</dt><dd><select className="cell boxed" value={c.parent ?? ''} onChange={(e) => setProject(e.target.value ? reparent(net, c.id, e.target.value) : detachCase(net, c.id), 'Scenario tree')}><option value="">{tr('nothing: it stands by itself')}</option>{cases.filter((x) => !under.has(x.id)).map((x) => <option key={x.id} value={x.id} className="no-tr">{x.name}</option>)}</select></dd></div>
        <div><dt>{tr('What happens')}</dt><dd>{eventLine(c.model)}</dd></div>
        <div><dt>{tr('Results')}</dt><dd>{row ? (row.error ?? <>{tr('lowest')} <b className={row.minP < row.limit ? 'bad' : ''}>{P(row.minP)}</b> · {tr('highest')} <b>{P(row.maxP)}</b></>) : <span className="muted">{tr('not run')}</span>}</dd></div>
        <div><dt>{tr('Notes')}</dt><dd><input className="cell boxed" defaultValue={c.notes ?? ''} placeholder={tr('optional')} onBlur={(e) => (e.target.value || undefined) !== c.notes && put(c.id, { notes: e.target.value || undefined }, 'Scenario notes')} /></dd></div>
      </dl>
      {ref ? <><h4>{parent ? tr('What it changes from') : tr('What differs from')} <span className="no-tr">{ref.name}</span></h4>
        {diff.length || extra ? <table className="sm-diff"><tbody>{diff.map(({ g, keys }) => <tr key={g.key}><th>{tr(g.name)}</th><td className="no-tr" dir="auto">{g.key === 'use' ? useWords(keys, c.model) : words(keys) || tr(g.what)}</td></tr>)}{extra > 0 && <tr><th>{tr('Elements')}</th><td>{extra} {tr('that only one of the two has')}</td></tr>}</tbody></table> : <p className="hint">{tr('Nothing yet: it is the same model. Open it and change what you want to try.')}</p>}</> : <p className="hint">{tr('The first scenario: the others are compared with it.')}</p>}
      <button className="linkbtn small" onClick={onAlternatives}>{tr('Which data it shares with the others')} →</button>
    </section>
  );
}

/** Scenarios against groups of data: the same letter is the same data. */
function Matrix({ net, cases, setProject, put }: { net: Network; cases: ModelCase[]; setProject: (n: Network, l: string) => void; put: (id: string, x: Partial<ModelCase>, label: string) => void }) {
  const alts = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g.key, alternativesOf(cases, g.key)])) as Record<Group, Alternative[]>, [cases]), [at, setAt] = useState<{ id: string; g: Group; top: number; left: number } | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!at) return; const f = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setAt(null); }; window.addEventListener('pointerdown', f, true); return () => window.removeEventListener('pointerdown', f, true); }, [at]);
  const of = (id: string, g: Group) => alts[g].findIndex((a) => a.users.includes(id)), now = at && cases.find((c) => c.id === at.id), list = at ? alts[at.g] : [], mine = at ? of(at.id, at.g) : -1, group = at && GROUPS.find((g) => g.key === at.g)!, linked = now && at ? now.share?.[at.g] : undefined;
  return (
    <div className="sm-pane">
      <p className="sm-say">{tr('Every column is one kind of data, every letter one set of it: scenarios with the same letter work with the same data. Click a letter to give a scenario the data of another.')}</p>
      <div className="sm-scroll"><table className="sm-matrix"><thead><tr><th>{tr('Scenario')}</th>{GROUPS.map((g) => <th key={g.key} title={tr(g.what)}>{tr(g.name)}<small>{alts[g.key].length === 1 ? tr('all the same') : `${alts[g.key].length} ${tr('sets')}`}</small></th>)}</tr></thead>
        <tbody>{cases.map((c) => <tr key={c.id} className={c.id === net.activeCase ? 'live' : ''}><th scope="row" className="no-tr">{c.name}</th>{GROUPS.map((g) => { const i = of(c.id, g.key), a = alts[g.key][i], one = alts[g.key].length === 1; return <td key={g.key}><button className={`sm-alt ${one ? 'one' : ''} ${at?.id === c.id && at.g === g.key ? 'on' : ''}`} style={one ? undefined : { color: HUE[i % HUE.length], borderColor: HUE[i % HUE.length], background: `color-mix(in srgb, ${HUE[i % HUE.length]} 10%, transparent)` }} title={`${tr(g.name)}: ${a.name}`} aria-label={`${c.name}, ${tr(g.name)}: ${a.letter}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ id: c.id, g: g.key, top: Math.min(r.bottom + 4, window.innerHeight - 260), left: Math.min(r.left, window.innerWidth - 300) }); }}>{a.letter}{c.share?.[g.key] && <i title={tr('follows its source')}>↔</i>}</button></td>; })}</tr>)}</tbody></table></div>
      {at && now && group && <div className="sm-pop" ref={box} style={{ top: at.top, left: at.left }}>
        <b>{tr(group.name)}</b><small className="no-tr">{now.name}</small>
        {list.map((a, i) => <button key={a.owner} className={i === mine ? 'on' : ''} onClick={() => { if (i !== mine) setProject(shareWith(net, at.id, at.g, a.owner), 'Alternative'); setAt(null); }}><i style={{ background: HUE[i % HUE.length] }}>{a.letter}</i><span><span className="no-tr">{a.name}</span><small>{a.users.length === 1 ? tr('one scenario') : `${a.users.length} ${tr('scenarios')}`}</small></span>{i === mine && '✓'}</button>)}
        {linked && <button onClick={() => { setProject(shareWith(net, at.id, at.g, null), 'Alternative'); setAt(null); }}><i className="cut">⤫</i><span>{tr('Stop following')} {cases.find((x) => x.id === linked)?.name}<small>{tr('keeps the data as they are now')}</small></span></button>}
        {mine >= 0 && <label>{tr('Name of this set')}<input className="cell boxed" defaultValue={list[mine].name} onBlur={(e) => { const o = list[mine].owner, v = e.target.value.trim(), c0 = cases.find((x) => x.id === o)!; if (v && v !== list[mine].name) put(o, { altNames: { ...c0.altNames, [at.g]: v } }, 'Name of an alternative'); }} /></label>}
      </div>}
    </div>
  );
}

/** Which elements each scenario works with. */
function Active({ net, cases, setProject }: { net: Network; cases: ModelCase[]; setProject: (n: Network, l: string) => void }) {
  const [q, setQ] = useState(''), [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const out: { ref: ElRef; what: string; off: Set<string>; missing: Set<string> }[] = [], names: [ElRef['type'], 'nodes' | 'pipes' | 'pumps' | 'valves'][] = [['pump', 'pumps'], ['valve', 'valves'], ['node', 'nodes'], ['pipe', 'pipes']];
    for (const [type, l] of names) { const m = new Map<string, { ref: ElRef; what: string; off: Set<string>; missing: Set<string> }>(); for (const c of cases) for (const x of c.model[l] as { id: string; off?: boolean; kind?: string; vessel?: unknown; airValve?: unknown; tank?: unknown; storage?: unknown }[]) { let r = m.get(x.id); if (!r) m.set(x.id, (r = { ref: { type, id: x.id }, what: type !== 'node' ? type : x.vessel ? 'air vessel' : x.airValve ? 'air valve' : x.tank ? 'standpipe' : x.storage ? 'tank' : x.kind === 'reservoir' ? 'reservoir' : 'junction', off: new Set(), missing: new Set(cases.map((k) => k.id)) })); r.missing.delete(c.id); if (x.off) r.off.add(c.id); } out.push(...m.values()); }
    return out;
  }, [cases]);
  const changing = rows.filter((r) => r.off.size), t = q.trim().toLowerCase(), list = (t ? rows.filter((r) => r.ref.id.toLowerCase().includes(t)) : all ? rows : changing).slice(0, 300), flip = (r: ElRef, id: string, on: boolean) => setProject(editCase(net, id, (m) => setUse(m, [r], on)), on ? 'Put in use' : 'Take out of use');
  return (
    <div className="sm-pane">
      <div className="sm-bar"><input className="cell boxed" placeholder={tr('Find an element…')} value={q} onChange={(e) => setQ(e.target.value)} /><div className="seg mini"><button className={`seg-btn ${!all ? 'on' : ''}`} onClick={() => setAll(false)}>{tr('Only what differs')} · {changing.length}</button><button className={`seg-btn ${all ? 'on' : ''}`} onClick={() => setAll(true)}>{tr('All')}</button></div><span className="muted small">{tr('An element without a tick stays on the drawing, faint, and is not calculated. A pipe goes with its ends.')}</span></div>
      {!list.length ? <div className="empty">{t ? tr('No element has this name.') : tr('Every scenario works with every element. Find one above to take it out of use somewhere.')}</div> : <div className="sm-scroll"><table className="sm-active"><thead><tr><th>{tr('Element')}</th><th>{tr('Kind')}</th>{cases.map((c) => <th key={c.id} className={c.id === net.activeCase ? 'live' : ''} title={c.name}><span>{c.name}</span></th>)}</tr></thead><tbody>{list.map((r) => <tr key={`${r.ref.type}:${r.ref.id}`}><th scope="row">{r.ref.id}</th><td className="muted">{tr(r.what)}</td>{cases.map((c) => <td key={c.id}>{r.missing.has(c.id) ? <span className="muted">–</span> : <input type="checkbox" checked={!r.off.has(c.id)} aria-label={`${r.ref.id}, ${c.name}`} onChange={(e) => flip(r.ref, c.id, e.target.checked)} />}</td>)}</tr>)}</tbody></table></div>}
    </div>
  );
}

function Results({ cases, live, P, chip, active, onOpen }: { cases: ModelCase[]; live: (id: string) => ScenarioRow | null; P: (v: number) => string; chip: (id: string) => ReactNode; active?: string; onOpen: (id: string) => void }) {
  const done = cases.map((c) => ({ c, r: live(c.id) })), ok = done.filter((x) => x.r && !x.r.error) as { c: ModelCase; r: ScenarioRow }[]; if (!ok.length) return <div className="empty">{tr('Run the scenarios to compare them here.')}</div>;
  const lo = Math.min(...ok.map((x) => x.r.minP), 0), hi = Math.max(...ok.map((x) => x.r.maxP)), w = (v: number) => ((v - lo) / Math.max(hi - lo, 1e-9)) * 100, worst = ok.reduce((a, b) => (b.r.minP < a.r.minP ? b : a)).c.id, top = ok.reduce((a, b) => (b.r.maxP > a.r.maxP ? b : a)).c.id;
  return (
    <div className="sm-pane"><div className="sm-scroll"><table className="sm-res"><thead><tr><th>{tr('Scenario')}</th><th>{tr('Lowest')}</th><th>{tr('Highest')}</th><th className="wide">{tr('Range of pressure')}</th><th>{tr('Largest cavity')}</th><th>{tr('Slams')}</th><th>{tr('Checks')}</th><th /></tr></thead>
      <tbody>{done.map(({ c, r }) => <tr key={c.id} className={c.id === active ? 'live' : ''}><th scope="row" className="no-tr">{c.name}<small>{eventLine(c.model)}</small></th>{r && !r.error ? <><td className={r.minP < r.limit ? 'bad' : ''}>{P(r.minP)}{c.id === worst && ok.some((x) => x.r.minP > r.minP + 0.05) && <small>{tr('lowest of all')}</small>}</td><td>{P(r.maxP)}{c.id === top && ok.some((x) => x.r.maxP < r.maxP - 0.05) && <small>{tr('highest of all')}</small>}</td><td className="wide"><div className="sm-range"><i className="zero" style={{ insetInlineStart: `${w(0)}%` }} /><i className="lim" style={{ insetInlineStart: `${Math.max(0, w(r.limit))}%` }} /><b style={{ insetInlineStart: `${w(r.minP)}%`, width: `${Math.max(w(r.maxP) - w(r.minP), 0.5)}%` }} />{r.minP < r.limit && <b className="bad" style={{ insetInlineStart: `${w(r.minP)}%`, width: `${Math.max(Math.min(w(r.limit), w(r.maxP)) - w(r.minP), 0.8)}%` }} />}</div></td><td>{r.cavity > 1e-5 ? `${(r.cavity * 1000).toFixed(r.cavity < 0.01 ? 1 : 0)} L` : tr('none')}</td><td>{r.slams || tr('none')}</td></> : <td colSpan={5} className="muted">{r?.error ?? tr('not run')}</td>}<td>{chip(c.id) ?? '—'}</td><td><button className="btn small" onClick={() => onOpen(c.id)}>{tr('Open')}</button></td></tr>)}</tbody></table></div>
      <p className="hint">{tr('Bars: from the lowest to the highest pressure anywhere on the line. Red: below the lowest pressure allowed. In the long section, other scenarios can be laid over the open one.')}</p></div>
  );
}

function Combine({ cases, start, name: name0, onClose, onMake }: { cases: ModelCase[]; start: string; name: string; onClose: () => void; onMake: (name: string, base: string, from: Partial<Record<Group, string>>) => void }) {
  const [name, setName] = useState(name0), [base, setBase] = useState(start), [from, setFrom] = useState<Partial<Record<Group, string>>>({}), alts = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g.key, alternativesOf(cases, g.key)])) as Record<Group, Alternative[]>, [cases]);
  const varies = GROUPS.filter((g) => alts[g.key].length > 1), same = GROUPS.length - varies.length;
  return <div className="modal-back" onClick={onClose}><div className="modal sm-combine" role="dialog" aria-label={tr('Combine scenarios')} onClick={(e) => e.stopPropagation()}>
    <div className="row" style={{ justifyContent: 'space-between' }}><h2>{tr('Combine scenarios')}</h2><button className="btn ghost" onClick={onClose} aria-label={tr('Close')}>×</button></div>
    <div className="grid2"><label className="field"><span>{tr('Name')}</span><input value={name} onChange={(e) => setName(e.target.value)} /></label><label className="field"><span>{tr('Starts from')}</span><select value={base} onChange={(e) => setBase(e.target.value)}>{cases.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
    <table className="sm-diff"><tbody>{varies.map((g) => { const own = alts[g.key].find((a) => a.users.includes(base))!; return <tr key={g.key}><th>{tr(g.name)}</th><td><select className="cell boxed" value={from[g.key] ?? own.owner} onChange={(e) => setFrom({ ...from, [g.key]: e.target.value === own.owner ? undefined : e.target.value })}>{alts[g.key].map((a) => <option key={a.owner} value={a.owner}>{a.letter} · {a.name}</option>)}</select></td></tr>; })}</tbody></table>
    {same > 0 && <p className="hint">{same} {tr('more kinds of data are the same in every scenario.')}</p>}
    <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>{tr('Cancel')}</button><button className="btn primary" disabled={!name.trim()} onClick={() => onMake(name.trim(), base, from)}>{tr('Make the scenario')}</button></div>
  </div></div>;
}
