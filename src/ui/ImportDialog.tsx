import { tr } from '../app/i18n';
import { useState } from 'react';
import { buildFromProfile, importDxf, importTables, parseTable } from '../engine/importers';
import { parseInp } from '../engine/inp';
import { defaultSettings, type Network } from '../engine/types';
import type { DbMoment } from '../app/modelDb';
import { download } from './util';

type Tab = 'epanet' | 'db' | 'kypipe' | 'sheet' | 'profile' | 'dxf';

const NODE_TEMPLATE = 'id\tx\ty\televation\tdemand (L/s)\ttype\thead\nR1\t0\t0\t100\t\treservoir\t105\nJ1\t500\t0\t92\t5\tjunction\t\nJ2\t1200\t150\t88\t8\tjunction\t\n';
const PIPE_TEMPLATE = 'id\tfrom\tto\tlength (m)\tdiameter (mm)\troughness (mm)\twave speed (m/s)\tclass (bar)\nP1\tR1\tJ1\t500\t300\t0.1\t1100\tPN16\nP2\tJ1\tJ2\t720\t250\t0.1\t1100\tPN16\n';
const PROFILE_TEMPLATE = 'chainage (m)\tlevel (m)\tdiameter (mm)\n0\t95\t600\n400\t101\t600\n900\t116\t600\n1200\t121\t600\n1900\t136\t600\n2600\t146\t600\n3200\t140\t600\n3800\t138\t600\n4400\t143\t600\n5000\t147\t600\n';

const SOURCES: [Tab, string, string][] = [
  ['epanet', 'EPANET', '.inp, from any network program'], ['db', 'Bentley', '.sqlite, with its scenarios'], ['kypipe', 'KYPipe', '.p2k'],
  ['sheet', 'Spreadsheet', 'Excel or CSV tables'], ['profile', 'Long section', 'chainage and level'], ['dxf', 'CAD drawing', '.dwg or .dxf: lines become pipes'],
];

export function ImportDialog({ onClose, onImport }: { onClose: () => void; onImport: (net: Network, notes: string[]) => void }) {
  const [tab, setTab] = useState<Tab>('epanet');
  const [err, setErr] = useState('');
  const [nodesText, setNodesText] = useState(NODE_TEMPLATE);
  const [pipesText, setPipesText] = useState(PIPE_TEMPLATE.replace(/PN16/g, '16'));
  const [profText, setProfText] = useState(PROFILE_TEMPLATE);
  const [prof, setProf] = useState({ diameter: 600, wavespeed: 1100, roughness: 0.1, pressureClass: 160, upstream: 'pump' as 'pump' | 'reservoir', upstreamLevel: 100, downstreamLevel: 150, flow: 500, pumps: 2 });
  const [dxfOpt, setDxfOpt] = useState({ tol: 0.5, scale: 1, diameter: 300, wavespeed: 1000, layerFilter: '' });

  const [db, setDb] = useState<{ data: Uint8Array; name: string; list: { id: number; label: string }[]; id: number; moments: DbMoment[]; time: number } | null>(null); // a model file with several scenarios: which one

  const [busyAll, setBusyAll] = useState(false);
  const openDb = async (id: number) => { if (!db) return; try { const { importModelDb } = await import('../app/modelDb'), m = importModelDb(db.data, db.name, { scenario: id }); setDb({ ...db, id, moments: m.moments, time: m.time }); } catch (e) { fail(e); } };
  const take = async (all: boolean) => {
    if (!db) return;
    try {
      const { importModelDb } = await import('../app/modelDb'), at = (time: number) => importModelDb(db.data, db.name, { scenario: db.id, time }), m = at(db.time);
      if (!all) { onImport(m.network, m.notes); return; }
      const cases = db.moments.map((q, k) => ({ id: `moment-${k}`, name: `${q.label} (${(q.time / 3600).toFixed(q.time % 3600 ? 1 : 0)} h)`, model: q.time === db.time ? m.network : at(q.time).network }));
      const on = Math.max(0, db.moments.findIndex((q) => q.time === db.time)); onImport({ ...cases[on].model, cases, activeCase: cases[on].id } as Network, m.notes);
    } catch (e) { fail(e); }
  };
  const takeScenarios = async () => {
    if (!db) return; setBusyAll(true); await new Promise((r) => setTimeout(r, 30));
    try { const { importScenarios } = await import('../app/dbScenarios'), m = importScenarios(db.data, db.name, { open: db.id, time: db.time }); onImport(m.network, m.notes); } catch (e) { fail(e); } finally { setBusyAll(false); }
  };
  const fail = (e: unknown) => setErr((e as Error).message);
  const readFile = (accept: string, cb: (f: File) => void) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => i.files?.[0] && cb(i.files[0]);
    i.click();
  };

  const fromTables = (nt: string, pt: string) => {
    const r = importTables(nt, pt);
    if (!r.nodes.length || !r.pipes.length) throw new Error('Both tables need data rows.');
    const net: Network = { name: 'Network from spreadsheet', nodes: r.nodes, pipes: r.pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: defaultSettings() };
    if (!r.nodes.some((n) => n.kind === 'reservoir')) r.notes.push('No reservoir found: set at least one node type to "reservoir" (with its water level) before running.');
    onImport(net, r.notes);
  };

  const xlsx = async (f: File) => {
    const { default: readXlsxFile } = await import('read-excel-file/browser');
    const sheets = await readXlsxFile(f);
    const pick = (re: RegExp) => sheets.find((s) => re.test(s.sheet.toLowerCase()));
    const ns = pick(/node|junction/) ?? sheets[0];
    const ps = pick(/pipe|link/) ?? sheets[1];
    if (!ps) throw new Error('The workbook needs a "Nodes" sheet and a "Pipes" sheet.');
    const toTsv = (rows: unknown[][]) => rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c))).join('\t')).join('\n');
    setNodesText(toTsv(ns.data as unknown[][]));
    setPipesText(toTsv(ps.data as unknown[][]));
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal imp" role="dialog" aria-label={tr('Import a model')} onClick={(e) => e.stopPropagation()}>
        <header><h2>{tr('Import a model')}</h2><button className="btn ghost" onClick={onClose} aria-label={tr('Close')}>×</button></header>
        <div className="imp-two">
        <nav aria-label={tr('Kind of file')}>{SOURCES.map(([k, name, what]) => <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k} onClick={() => { setTab(k); setErr(''); }}><b>{tr(name)}</b><small>{tr(what)}</small></button>)}</nav>
        <div className="imp-main">
        <h3>{tr(SOURCES.find(([k]) => k === tab)![1])}</h3>
        {err && <div className="hint" style={{ color: 'var(--bad)', borderColor: 'var(--bad)', marginBottom: 10 }}>{err}</div>}

        {tab === 'epanet' && (
          <div>
            <p className="small muted">Open an EPANET <span className="mono">.inp</span> file, exported from EPANET, WaterGEMS, WaterCAD, InfoWater or most network tools. Nodes, pipes, pumps, valves, curves and coordinates are read; wave speeds and pump inertia get defaults you can review.</p>
            <button className="btn primary" onClick={() => readFile('.inp,.txt', (f) => f.text().then((t) => { try { const r = parseInp(t, f.name.replace(/\.\w+$/, '')); onImport(r.network, r.notes); } catch (e) { fail(e); } }))}>Choose .inp file</button>
          </div>
        )}

        {tab === 'kypipe' && (
          <div>
            <p className="small muted">Open a KYPipe or Surge project: <span className="mono">name.p2k</span>. Points with their levels, pipes with lengths, friction, fittings and wave speeds, pumps with their duty point, valves, reservoirs and the pump stop are read. Vessels, the full pump curve and the inertia are not, and the receipt says so. Nothing is changed in the file.</p>
            <button className="btn primary" onClick={() => readFile('.p2k', (f) => void (async () => { try { const data = new Uint8Array(await f.arrayBuffer()), { importKypipe } = await import('../app/kypipe'), m = importKypipe(data, f.name); onImport(m.network, m.notes); } catch (e) { fail(e); } })())}>Choose .p2k file</button>
          </div>
        )}

        {tab === 'db' && (
          <div>
            <p className="small muted">Open the database a WaterGEMS, WaterCAD or other Bentley water model keeps next to its project file: <span className="mono">name.wtg.sqlite</span>. Pipes with their wave speeds, pumps with curve and inertia, valves, air valves, tanks and surge vessels (dipping-tube tanks too), levels and coordinates are read. Nothing is changed in the file.</p>
            <button className={`btn ${db ? '' : 'primary'}`} onClick={() => readFile('.sqlite,.db', (f) => void (async () => { try { setDb(null); const data = new Uint8Array(await f.arrayBuffer()), name = f.name.replace(/\.wtg\.sqlite$|\.\w+$/i, ''), { importModelDb } = await import('../app/modelDb'), m = importModelDb(data, name); if (m.scenarios.length < 2 && m.moments.length < 2) onImport(m.network, m.notes); else setDb({ data, name, list: m.scenarios, id: m.scenario, moments: m.moments, time: m.time }); } catch (e) { fail(e); } })())}>{db ? 'Choose another file' : 'Choose .sqlite file'}</button>
            {db && <div style={{ marginTop: 12 }}>
              {db.list.length > 1 && <label className="field"><span>{db.name} holds {db.list.length} scenarios. Show first</span>
                <select autoFocus value={db.id} onChange={(e) => void openDb(+e.target.value)}>{db.list.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
              {db.moments.length > 1 && <label className="field" style={{ marginTop: 8 }}><span>The demands change with time (irrigation blocks, day and night). Start the surge at</span>
                <select value={db.time} onChange={(e) => setDb({ ...db, time: +e.target.value })}>{db.moments.map((m) => <option key={m.time} value={m.time}>{(m.time / 3600).toFixed(m.time % 3600 ? 1 : 0)} h · {m.label} · {(m.flow * 1000).toFixed(0)} L/s</option>)}</select></label>}
              <div className="row" style={{ gap: 6, marginTop: 10 }}>
                {db.list.length > 1 && <button className="btn primary" disabled={busyAll} onClick={() => void takeScenarios()} title="One drawing with everything in it; what a scenario does not use stands there out of use">{busyAll ? 'Opening…' : `Open all ${db.list.length} scenarios`}</button>}
                <button className={`btn ${db.list.length > 1 ? '' : 'primary'}`} onClick={() => void take(false)}>{db.list.length > 1 ? 'Only this one' : 'Open'}</button>
                {db.moments.length > 1 && db.moments.length <= 48 && <button className="btn" title="One scenario for each moment, to run together: which one governs is not known beforehand" onClick={() => void take(true)}>Open all {db.moments.length} moments as scenarios</button>}
              </div>
            </div>}
          </div>
        )}

        {tab === 'sheet' && (
          <div>
            <p className="small muted">Paste from Excel (copy the cells including the header row), or upload a CSV / Excel workbook with sheets named <b>Nodes</b> and <b>Pipes</b>. Columns are matched by name: id, x, y, elevation, demand (L/s), type, head · id, from, to, length, diameter (mm), roughness, wave speed, class (bar or m).</p>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <button className="btn small" onClick={() => readFile('.xlsx', (f) => xlsx(f).catch(fail))}>Upload Excel (.xlsx)</button>
              <button className="btn small" onClick={() => readFile('.csv,.txt', (f) => f.text().then(setNodesText))}>Nodes CSV…</button>
              <button className="btn small" onClick={() => readFile('.csv,.txt', (f) => f.text().then(setPipesText))}>Pipes CSV…</button>
              <button className="btn small ghost" onClick={() => { download('surgespace-nodes-template.csv', NODE_TEMPLATE.replace(/\t/g, ',')); download('surgespace-pipes-template.csv', PIPE_TEMPLATE.replace(/\t/g, ',')); }}>Download templates</button>
            </div>
            <div className="grid2">
              <label className="field"><span>Nodes ({Math.max(parseTable(nodesText).length - 1, 0)} rows)</span><textarea rows={9} value={nodesText} onChange={(e) => setNodesText(e.target.value)} /></label>
              <label className="field"><span>Pipes ({Math.max(parseTable(pipesText).length - 1, 0)} rows)</span><textarea rows={9} value={pipesText} onChange={(e) => setPipesText(e.target.value)} /></label>
            </div>
            <button className="btn primary" style={{ marginTop: 10 }} onClick={() => { try { fromTables(nodesText, pipesText); } catch (e) { fail(e); } }}>Build network</button>
          </div>
        )}

        {tab === 'profile' && (
          <div>
            <p className="small muted">Paste a long-section (chainage and pipe level, optionally diameter in mm). SurgeSpace keeps every point, puts nodes at high and low points, adds air valves at the high points, and builds the source and delivery ends.</p>
            <textarea rows={8} value={profText} onChange={(e) => setProfText(e.target.value)} />
            <div className="grid2" style={{ marginTop: 8 }}>
              <label className="field"><span>Upstream end</span>
                <select value={prof.upstream} onChange={(e) => setProf({ ...prof, upstream: e.target.value as 'pump' | 'reservoir' })}>
                  <option value="pump">Pump station (pump trip study)</option>
                  <option value="reservoir">Reservoir (gravity main)</option>
                </select>
              </label>
              <label className="field"><span>Design flow (L/s)</span><input type="number" value={prof.flow} onChange={(e) => setProf({ ...prof, flow: +e.target.value })} /></label>
              <label className="field"><span>{prof.upstream === 'pump' ? 'Sump water level (m)' : 'Source water level (m)'}</span><input type="number" value={prof.upstreamLevel} onChange={(e) => setProf({ ...prof, upstreamLevel: +e.target.value })} /></label>
              <label className="field"><span>Delivery water level (m)</span><input type="number" value={prof.downstreamLevel} onChange={(e) => setProf({ ...prof, downstreamLevel: +e.target.value })} /></label>
              <label className="field"><span>Default diameter (mm)</span><input type="number" value={prof.diameter} onChange={(e) => setProf({ ...prof, diameter: +e.target.value })} /></label>
              <label className="field"><span>Wave speed (m/s)</span><input type="number" value={prof.wavespeed} onChange={(e) => setProf({ ...prof, wavespeed: +e.target.value })} /></label>
              <label className="field"><span>Roughness ε (mm)</span><input type="number" value={prof.roughness} onChange={(e) => setProf({ ...prof, roughness: +e.target.value })} /></label>
              <label className="field"><span>Pipe class (m)</span><input type="number" value={prof.pressureClass} onChange={(e) => setProf({ ...prof, pressureClass: +e.target.value })} /></label>
              {prof.upstream === 'pump' && <label className="field"><span>Duty pumps</span><input type="number" value={prof.pumps} onChange={(e) => setProf({ ...prof, pumps: +e.target.value })} /></label>}
            </div>
            <button className="btn primary" style={{ marginTop: 10 }} onClick={() => {
              try {
                const rows = parseTable(profText).filter((r) => Number.isFinite(Number(r[0]))).map((r) => [Number(r[0]), Number(r[1]), r[2] ? Number(r[2]) : undefined] as [number, number, number?]);
                const r = buildFromProfile({ ...prof, rows, diameter: prof.diameter / 1000, flow: prof.flow / 1000 });
                onImport(r.network, r.notes);
              } catch (e) { fail(e); }
            }}>Build pipeline</button>
          </div>
        )}

        {tab === 'dxf' && (
          <div>
            <p className="small muted">Open a drawing from AutoCAD, Civil 3D, BricsCAD or QGIS. Lines and polylines become pipes, their vertices become nodes. Levels come from the vertex Z or the polyline elevation; leave Z at 0 to enter levels afterwards. To see a drawing under the model without making pipes of it, use <b>Maps</b> in the left panel.</p>
            <div className="grid2">
              <label className="field"><span>Drawing units → metres (×)</span><input type="number" value={dxfOpt.scale} onChange={(e) => setDxfOpt({ ...dxfOpt, scale: +e.target.value })} /></label>
              <label className="field"><span>Snap tolerance (drawing units)</span><input type="number" value={dxfOpt.tol} onChange={(e) => setDxfOpt({ ...dxfOpt, tol: +e.target.value })} /></label>
              <label className="field"><span>Default diameter (mm)</span><input type="number" value={dxfOpt.diameter} onChange={(e) => setDxfOpt({ ...dxfOpt, diameter: +e.target.value })} /></label>
              <label className="field"><span>Wave speed (m/s)</span><input type="number" value={dxfOpt.wavespeed} onChange={(e) => setDxfOpt({ ...dxfOpt, wavespeed: +e.target.value })} /></label>
              <label className="field"><span>Only layers containing (optional)</span><input value={dxfOpt.layerFilter} placeholder="e.g. WATER" onChange={(e) => setDxfOpt({ ...dxfOpt, layerFilter: e.target.value })} /></label>
            </div>
            <button className="btn primary" style={{ marginTop: 10 }} onClick={() => readFile('.dxf,.dwg', (f) => void (/\.dwg$/i.test(f.name) ? Promise.all([import('../app/dwg'), f.arrayBuffer()]).then(([m, b]) => m.readDwg(new Uint8Array(b), f.name)) : f.text()).catch((e) => { fail(e); return ''; }).then((t) => {
              if (!t) return;
              try {
                const r = importDxf(t, { ...dxfOpt, diameter: dxfOpt.diameter / 1000, layerFilter: dxfOpt.layerFilter || undefined });
                r.notes.push(`Every pipe was put in with ${dxfOpt.diameter} mm and a wave speed of ${dxfOpt.wavespeed} m/s: the drawing does not say them. They were put in for all ${r.pipes.length} pipes.`);
                const net: Network = { name: f.name.replace(/\.\w+$/, ''), nodes: r.nodes, pipes: r.pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: defaultSettings() };
                onImport(net, r.notes);
              } catch (e) { fail(e); }
            }))}>Choose a .dwg or .dxf file</button>
          </div>
        )}
        </div></div>
      </div>
    </div>
  );
}
