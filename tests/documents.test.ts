// Real-project reading: stations, several Excel sheets joined into branches, long sections drawn in CAD, DWG and
// model database files, values stated in PDF text, pasted rows that cannot be read, and the lines built from them.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conflicts } from '../src/app/autopilot/pipeline';
import { typicalWall, PIPE_MATERIALS } from '../src/app/catalogues';
import { readDwg } from '../src/app/dwg';
import { buildBasis, buildFromBasis, dxfSummary, findGaps, ruleEvidence, surveyLines, type Evidence, type IntakeDoc } from '../src/app/intake';
import { longSections } from '../src/app/longSection';
import { importModelDb } from '../src/app/modelDb';
import { readRows } from '../src/app/section';
import { isStation, parseStation, remark } from '../src/app/stations';
import { textFacts } from '../src/app/textFacts';
import { solveSteady } from '../src/engine/steady';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info !== '' ? ` (${typeof info === 'string' ? info : JSON.stringify(info)})` : ''}`); ok ? pass++ : fail++; };
const near = (a: number, b: number, e: number) => Math.abs(a - b) <= e;

// ── stations and pasted rows ──
t('stations: 4+650 is 4650 m, with a half metre and a leading zero too', parseStation('4+650', true) === 4650 && parseStation('0+012.5', true) === 12.5 && isStation(' 12+000'));
t('a remark gives the valve, its station and level', (() => { const r = remark('Air Valve Chamber @ STA 1+825'); return r?.kind === 'airValve' && r.station === 1825; })(), remark('Air Valve Chamber @ STA 1+825'));
{ const r = readRows('0+000\t100\n0+500\t112\nsomething else\n1+000\t108'); t('pasted long section: stations read, the line that cannot be read is told', r.rows.length === 3 && r.rows[2][0] === 1000 && r.unread.length === 1, r.unread); }

// ── ductile iron walls ──
{ const di = PIPE_MATERIALS.find((m) => /ductile/i.test(m.name))!; t('ductile iron walls follow the standard: 6.0 mm at DN150, 6.3 mm at DN200, 9.9 mm at DN600', near(typicalWall(di, 0.15) * 1000, 6, 0.05) && near(typicalWall(di, 0.2) * 1000, 6.3, 0.05) && near(typicalWall(di, 0.6) * 1000, 9.9, 0.05)); }

// ── three lines in one workbook ──
const L = (n: number, f: (i: number) => number, dn: (ch: number) => number, note: Record<number, string> = {}) => [['Station', 'Top of pipe', 'Invert Level', 'Ground', 'Remarks'], ...Array.from({ length: n }, (_, i) => { const ch = i * 50, z = f(i), st = `${Math.floor(ch / 1000)}+${String(ch % 1000).padStart(3, '0')}`; return [st, +(z + dn(ch) / 1000).toFixed(3), +z.toFixed(3), +(z + 1.5).toFixed(3), note[ch] ?? null]; })];
const book: IntakeDoc = { id: 'x', name: 'Lines.xlsx', kind: 'sheet', pages: [], sheets: [
  { name: 'Station to connection', rows: L(61, (i) => 100 + i * 0.5, () => 300, { 1500: 'Air valve chamber' }) },
  { name: 'connection to north tank', rows: L(81, (i) => 130 - i * 0.2, (ch) => (ch < 2000 ? 200 : 150), { 1000: 'AV', 3000: 'WO' }) },
  { name: 'Connection to South Tank', rows: L(41, (i) => 130 + Math.sin(i / 6), () => 200) },
] };
const ev = ruleEvidence(book).items.map((e): Evidence => ({ ...e, status: 'accepted' }));
{
  const { linked } = surveyLines(ev);
  t('every sheet is read and the lines join by their names', linked?.length === 3 && linked[1].parent === linked[0].name && linked[2].parent === linked[0].name, linked?.map((l) => `${l.from}→${l.to}`));
  t('crown and invert give the diameter; air valves and washouts come from the remarks', linked?.[1].points[0].dn === 200 && linked[1].points.at(-1)!.dn === 150 && linked[1].airValves.length === 1 && linked[1].washouts.length === 1);
  const all = [...ev, { id: 'p', type: 'pump', values: { count: 2, duty_flow_lps: 20, duty_head_m: 75, shutoff_head_m: 95, speed_rpm: 1480 }, source: { doc: 'x', how: 'table' }, confidence: 1, status: 'accepted' } as Evidence, { id: 'm', type: 'pipe', values: { material: 'Ductile iron', class_bar: 25 }, source: { doc: 'x', how: 'table' }, confidence: 1, status: 'accepted' } as Evidence];
  let g = findGaps(all); const asked = g.filter((x) => x.critical).map((x) => x.id);
  t('only what no document says is asked: the suction level and the level of each tank inlet', asked.length === 3 && asked.includes('startLevel') && asked.filter((x) => x.startsWith('end:')).length === 2, asked);
  g = g.map((x) => ({ ...x, status: 'answered', answer: x.id === 'startLevel' ? 101 : x.id.startsWith('end:') ? 134 : x.typical } as typeof x));
  const { net, notes } = await buildFromBasis(buildBasis(all, g, [book]), 'Branches');
  const s = solveSteady(net), Q = net.pumps.reduce((q, p) => q + (s.flows.get(p.id) ?? 0), 0);
  t('the branched model runs: two tanks filled from the top, change of diameter at 2+000', net.nodes.filter((n) => n.topInlet !== undefined).length === 2 && new Set(net.pipes.map((p) => p.diameter)).size >= 3 && Q > 0.01, `${(Q * 1000).toFixed(1)} L/s; ${notes.length} notes`);
}

// ── the same line drawn in CAD ──
const T = (s: string | number, x: number, y: number, layer = 'TXT') => ({ layer, s: String(s), x, y });
const drawn = (y0: number, from: number, n: number, z: (ch: number) => number, dn: (ch: number) => number) => {
  const o = [T('GROUND ELEVATION (m)', 0, y0 + 90), T('PIPE INVERT LEVEL (m)', 0, y0 + 60), T('DEPTH (m)', 0, y0 + 30), T('ACC. DISTANCE (m)', 0, y0), T('Diameter (mm)', 0, y0 - 30)];
  for (let i = 0; i < n; i++) { const ch = from + i * 50, x = 100 + i * 50; o.push(T(`${Math.floor(ch / 1000)}+${String(ch % 1000).padStart(3, '0')}`, x, y0 - 10), T((z(ch) + 1.5).toFixed(2), x, y0 + 80), T(z(ch).toFixed(2), x, y0 + 50), T('1.50', x, y0 + 22)); if (i % 8 === 4) o.push(T(dn(ch), x + 7, y0 - 32)); }
  return o;
};
{
  const z = (ch: number) => 130 - ch * 0.004, dn = (ch: number) => (ch < 2000 ? 200 : 150);
  const texts = [...drawn(0, 0, 41, z, dn), ...drawn(-1000, 2000, 41, z, dn), T('AV Chamber No. 1', 1110, 300), T('SHEET 1 OF 2', 40, 900)];
  const s = longSections(texts);
  t('a long section drawn on two sheets is read as one line', s.length === 1 && s[0].points.length === 81 && s[0].points[0].ch === 0 && s[0].points.at(-1)!.ch === 4000 && near(s[0].points[40].il!, 122, 0.01), s.map((x) => [x.points.length, x.sheets]));
  t('with its ground, diameters and the valve chamber', near(s[0].points[10].gl!, z(500) + 1.5, 0.011) && s[0].points[0].dn === 200 && s[0].points.at(-1)!.dn === 150 && s[0].items.some((i) => i.type === 'airValve' && near(i.ch, 1000, 50)), s[0].items);
  // the table and the drawing of one line: built once, and compared
  const doc: IntakeDoc = { id: 'c', name: 'North_ForceMain_Plan&Prof.dwg', kind: 'dxf', pages: [], dxf: { layers: [], blocks: [], texts: drawn(0, 0, 81, (ch) => 130 - ch * 0.004 + (ch === 1500 ? 2 : 0), dn), raw: '' } };
  const both = surveyLines([...ev, ...ruleEvidence(doc).items.map((e): Evidence => ({ ...e, status: 'accepted' }))]);
  t('a drawing of a line that a table already gives checks it, and says where they differ', both.linked?.length === 3 && both.checks.length === 1 && both.checks[0].stations - both.checks[0].agree === 1 && both.checks[0].worst.ch === 1500, both.checks);
}

// ── a DWG written bit by bit (2000 format), read back ──
{
  class W { b: number[] = []; bit(v: number) { this.b.push(v & 1); } n(v: number, k: number) { for (let i = k - 1; i >= 0; i--) this.bit(v >> i); } rc(v: number) { this.n(v & 255, 8); } rs(v: number) { this.rc(v); this.rc(v >> 8); } rl(v: number) { this.rs(v & 65535); this.rs(v >>> 16); } rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); u.forEach((x) => this.rc(x)); } bs(v: number) { this.n(0, 2); this.rs(v); } bl(v: number) { this.n(0, 2); this.rl(v); } h(code: number, v: number) { this.n((code << 4) | 1, 8); this.rc(v); } text(s: string) { this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); } bytes() { while (this.b.length % 8) this.b.push(0); const o: number[] = []; for (let i = 0; i < this.b.length; i += 8) o.push(parseInt(this.b.slice(i, i + 8).join(''), 2)); return o; } }
  const obj = (type: number, handle: number, body: (w: W) => void, refs: (w: W) => void) => { const mk = (size: number) => { const w = new W(); w.bs(type); w.rl(size); w.h(0, handle); w.bs(0); body(w); const at = w.b.length; refs(w); return { w, at }; }; const { w } = mk(mk(0).at); const by = w.bytes(); return [by.length & 255, by.length >> 8, ...by, 0, 0]; };
  const common = (w: W) => { w.bit(0); w.n(2, 2); w.bl(0); w.bit(1); w.bs(256); w.n(1, 2); w.n(0, 2); w.n(0, 2); w.bs(0); w.rc(0); };
  const parts = [
    { h: 16, d: obj(51, 16, (w) => { w.bl(0); w.text('PIPE'); }, () => {}) },
    { h: 17, d: obj(19, 17, (w) => { common(w); w.bit(1); w.rd(100); w.n(3, 2); w.rd(350.5); w.rd(200); w.n(0, 2); w.bit(1); w.bit(1); }, (w) => { w.h(3, 0); w.h(5, 16); }) },
    { h: 18, d: obj(1, 18, (w) => { common(w); w.rc(0xff); w.rd(123.25); w.rd(-7); w.bit(1); w.bit(1); w.rd(2.5); w.text('0+150'); }, (w) => { w.h(3, 0); w.h(5, 16); }) },
  ];
  const head = [...'AC1015'].map((c) => c.charCodeAt(0)); while (head.length < 0x15) head.push(0); head[0x13] = 30;
  let at = 0x19 + 9 * 3, body: number[] = []; const map: number[] = []; let ph = 0, pl = 0; const mc = (v: number) => { const o: number[] = []; while (v > 63) { o.push((v & 127) | 128); v >>= 7; } o.push(v); return o; };
  for (const p of parts) { map.push(...((x: number) => { const o: number[] = []; while (x > 127) { o.push((x & 127) | 128); x >>= 7; } return [...o, x]; })(p.h - ph), ...mc(at - pl)); ph = p.h; pl = at; body = [...body, ...p.d]; at += p.d.length; }
  const mapB = [(map.length + 2) >> 8, (map.length + 2) & 255, ...map, 0, 0, 0, 2, 0, 0], le = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24];
  const file = new Uint8Array([...head, ...le(3), 0, ...le(0), ...le(0), 1, ...le(0), ...le(0), 2, ...le(at), ...le(mapB.length), ...body, ...mapB]);
  const s = dxfSummary(readDwg(file, 'x.dwg'));
  t('DWG: the line, its layer and the text are read', s.layers[0]?.name === 'PIPE' && s.texts[0]?.s === '0+150' && near(s.texts[0].x, 123.25, 1e-9) && /350\.5/.test(s.raw), s.layers);
  let msg = ''; try { readDwg(new Uint8Array([...'AC1021'].map((c) => c.charCodeAt(0))), 'old.dwg'); } catch (e) { msg = (e as Error).message; }
  t('a DWG format that cannot be read says what to do', /SAVEAS/.test(msg), msg);
}

// ── values stated in the text of a data sheet ──
{
  const f = textFacts({ id: 't', name: 'pump.txt', kind: 'text', pages: [], text: ['Pump data sheet', 'Requested flow rate | 100.00 m³/h | Actual flow rate | 100.00 m³/h', 'Requested developed head | 160.00 m | Actual developed head | 158.89 m', 'Shutoff head | 188.82 m', 'Max. allow. flow rate | 140.75 m³/h', 'Pump speed of rotation | 1770 rpm', 'NPSH required | 2.47 m'].join('\n') }, (() => { let k = 0; return () => `f${k++}`; })());
  const v = Object.assign({}, ...f.map((e) => e.values)) as Record<string, number>;
  t('pump duty, shut-off head, largest flow and speed are read without AI', near(v.duty_flow_lps, 27.778, 0.001) && v.duty_head_m === 158.89 && v.shutoff_head_m === 188.82 && near(v.max_flow_lps, 39.097, 0.001) && v.speed_rpm === 1770, v);
}

// ── what the AI reads beside the tables ──
{
  const ai = (id: string, type: Evidence['type'], values: Evidence['values'], confidence = 0.9, page = 1): Evidence => ({ id, type, values, source: { doc: 'r', page, how: 'ai' }, confidence, status: 'accepted' });
  const graph = Array.from({ length: 12 }, (_, i) => ai(`g${i}`, 'profilePoint', { line: 'Al Shamal', chainage_m: i * 500, level_m: 100 + i }, 0.7));
  const seen = [...ev, ...graph, ai('n', 'tank', { name: 'Al North tank', level_m: 134.5 }, 0.5, 15), ai('s', 'reservoir', { name: 'Plant' }), ai('p', 'pump', { count: 1, duty_flow_lps: 30, duty_head_m: 60 })];
  t('points read off a graph do not stand beside the tables as another line', surveyLines(seen).linked?.length === 3 && !surveyLines(seen).error);
  const g = findGaps(seen);
  t('a source without its level is still asked for; a tank level read from a graph is offered with the question', g.some((x) => x.id === 'startLevel' && x.critical) && g.find((x) => x.id === 'end:North Tank')?.hint === 134.5, g.filter((x) => x.critical).map((x) => [x.id, x.hint ?? null]));
  const q = conflicts([ai('a', 'pipe', { material: 'DI' }), ai('b', 'pipe', { material: 'Ductile iron (K9)' }), ...[1, 2, 3, 4].map((i) => ai(`q${i}`, 'pump', { duty_flow_lps: 27.8 }, 0.95)), ai('z', 'pump', { duty_flow_lps: 38.9 }, 0.8)], (x) => x);
  t('one material under two names is no disagreement; nearly every source against one is settled without asking', q.length === 1 && q[0].settled === true && q[0].suggested === 27.8, q.map((x) => [x.id, x.settled ?? null]));
}

// ── a model database ── (written with Node's own SQLite, where this Node has it)
const sqlite = await import('node:sqlite').catch(() => null);
if (!sqlite) console.log('SKIP model database: this Node has no SQLite to write the test file');
else {
  const { DatabaseSync } = sqlite as unknown as { DatabaseSync: new (p: string) => { exec: (s: string) => void; prepare: (s: string) => { run: (...a: unknown[]) => void }; close: () => void } };
  const dir = mkdtempSync(join(tmpdir(), 'ss-')), file = join(dir, 'm.sqlite'), db = new DatabaseSync(file), ft = 0.3048;
  const mk = (n: string, cols: Record<string, unknown>[]) => { const k = Object.keys(cols[0]); db.exec(`CREATE TABLE \`${n}\` (${k.map((c) => (c === 'ElementID' ? '`ElementID` INTEGER PRIMARY KEY NOT NULL' : `\`${c}\` ${typeof cols[0][c] === 'string' ? "CHAR DEFAULT 'a, b (c)'" : 'DOUBLE'}`)).join(', ')}, CONSTRAINT x UNIQUE(\`${k[0]}\`, \`${k[k.length - 1]}\`${k.length > 2 ? `, \`${k[1]}\`` : ''}))`.replace(/, CONSTRAINT x UNIQUE\([^)]*\)/, '')); const st = db.prepare(`INSERT INTO \`${n}\` VALUES (${k.map(() => '?').join(',')})`); for (const c of cols) st.run(...k.map((x) => c[x] as never)); };
  const point = (x: number, y: number) => { const b = new Uint8Array(21), v = new DataView(b.buffer); b[0] = 1; v.setUint32(1, 1, true); v.setFloat64(5, x / ft, true); v.setFloat64(13, y / ft, true); return b; };
  const N = 400, D = { AlternativeID: 5 };
  mk('HMIModelingElement', [...Array.from({ length: N }, (_, i) => ({ ElementID: 10 + i, Label: i === 0 ? 'R-1' : i === 1 ? 'PMP-1' : i === N - 1 ? 'Tank' : `J-${i}`, IsDeleted: 0, Notes: i === 5 ? 'long note '.repeat(3000) : '' })), ...Array.from({ length: N - 1 }, (_, i) => ({ ElementID: 1000 + i, Label: `P-${i + 1}`, IsDeleted: 0, Notes: '' }))]);
  mk('HMIScenario', [{ ScenarioID: 1, IsDeleted: 0 }]); mk('HMIAlternative', [{ AlternativeID: 5, ParentID: null }]); mk('HMIScenarioAlternative', [{ ScenarioID: 1, AlternativeID: 5 }]);
  mk('IdahoReservoir', [{ DomainElementID: 10 }]); mk('StandardPump', [{ DomainElementID: 11 }]); mk('DischargeToAtmosphere', [{ DomainElementID: 10 + N - 1 }]); mk('AirValve', [{ DomainElementID: 50 }]);
  mk('BaseIdahoNode_Physical_Data', Array.from({ length: N }, (_, i) => ({ DomainElementID: 10 + i, ...D, Physical_NodeElevation: (i === 0 ? 20 : i === 1 ? 15 : 15 + i * 0.05) / ft })));
  mk('BaseIdahoNode_HmiDataSetGeometry_Data', Array.from({ length: N }, (_, i) => ({ DomainElementID: 10 + i, ...D, HMIGeometry: point(i * 10, 5) })));
  mk('BaseLink_HMIDataSetTopology_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, HMITopologyStartNodeID: 10 + i, HMITopologyStopNodeID: 11 + i })));
  mk('BaseDirectedNode_HMIDataSetTopology_Data', [{ DomainElementID: 11, ...D, HMITopologyDownstreamLinkID: 1001 }]);
  mk('BaseLink_Physical_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Physical_IsUserDefinedLength: 1, Physical_UserDefinedLength: 10 / ft })));
  mk('IdahoPipe_Physical_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Physical_PipeMaterial: 'Ductile Iron', Physical_PipeDiameter: 0.2 / ft, Physical_HazenWilliamsC: 140, Physical_CompositeMinorLoss: 0 })));
  mk('IdahoPipe_Hammer_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Hammer_WaveSpeed: 1222 / ft })));
  mk('AirValve_Hammer_Data', [{ DomainElementID: 50, ...D, Hammer_AirInflowOrificeDiameter: 0.05 / ft, Hammer_AirOutflowOrificeDiameter: 0.05 / ft, AirValveType: 1 }]);
  mk('StandardPump_Physical_Data', [{ DomainElementID: 11, ...D, Physical_PumpDefinitionID: 900 }]); mk('BasePump_Hammer_Data', [{ DomainElementID: 11, ...D, HammerPumpType: 0, ShutDownType_TimeDelayUntilShutdown: 5 }]);
  mk('IdahoPumpDefinition', [{ SupportElementID: 900, IdahoPumpDefinition_PumpAndMotorInertia: 2 / 0.0421401, IdahoPumpDefinition_FullSpeed: 1480 }]);
  mk('IdahoPumpDefinition_PumpCurve', [[0, 60], [0.03, 50], [0.045, 35]].map(([q, h], i) => ({ ItemID: i, SupportElementID: 900, PumpCurve_Discharge: q / ft ** 3, PumpCurve_Head: h / ft })));
  db.close();
  const { network: n, notes } = importModelDb(new Uint8Array(readFileSync(file)), 'm'); rmSync(dir, { recursive: true });
  const pu = n.pumps[0], Q = solveSteady(n).flows.get(pu.id)!;
  t('a model database is opened directly: long rows, many pages, feet turned into metres', n.pipes.length === N - 1 && n.nodes.length === N + 1 && near(n.pipes[7].length, 10, 1e-3) && near(n.pipes[7].wavespeed, 1222, 0.1) && near(n.nodes.find((x) => x.id === 'J-7')!.x, 70, 0.02), notes[0]);
  t('the pump keeps its curve, inertia and stop; the free outfall is filled from above', near(pu.inertia, 2, 1e-3) && near(pu.curve[1][0], 0.03, 1e-6) && n.event.kind === 'pumpTrip' && n.nodes.find((x) => x.id === 'Tank')?.topInlet !== undefined && Q > 0.02 && n.nodes.find((x) => x.airValve)?.airValve?.inDiameter === 0.05, `${(Q * 1000).toFixed(1)} L/s`);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
