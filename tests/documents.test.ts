// Real-project reading: stations, several Excel sheets joined into branches, long sections drawn in CAD, DWG and
// model database files, values stated in PDF text, pasted rows that cannot be read, and the lines built from them.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { briefByRules, conflicts } from '../src/app/autopilot/pipeline';
import { pumpStations, scenarioNet, standardScenarios } from '../src/app/autopilot/scenarios';
import { typicalWall, PIPE_MATERIALS } from '../src/app/catalogues';
import { closingEnds, withInletValve } from '../src/app/closing';
import { readDwg } from '../src/app/dwg';
import { buildBasis, buildFromBasis, dxfSummary, findGaps, plainText, ruleEvidence, surveyLines, type Evidence, type IntakeDoc } from '../src/app/intake';
import { longSections } from '../src/app/longSection';
import { importModelDb } from '../src/app/modelDb';
import { readRows } from '../src/app/section';
import { isStation, parseStation, remark } from '../src/app/stations';
import { textFacts } from '../src/app/textFacts';
import { solveSteady } from '../src/engine/steady';
import { defaultSettings } from '../src/engine/types';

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

// ── drawings as consultants really draw them ──
{
  // headings set by hand a little apart, names on the profile lines, the size on the pipe, stations before zero, valve words beside the chamber
  const row = (y0: number, chs: number[], z: (ch: number) => number) => {
    const o = [T('ACCU. DISTANCE', 0.3, y0 + 0), T('GROUND LEVEL ', 0, y0 - 25), T('PIPE INVERT LEVEL', 0.2, y0 - 51), T('DEPTH OF BEDDING', -0.1, y0 - 76), T('PIPE INVERT LEVEL %%C600', 300, y0 + 60), T('GROUND LEVEL', 320, y0 + 100), T('DEPTH IN METER', 60, y0 + 18)];
    chs.forEach((ch, i) => { const x = 90 + i * 50; o.push(T(ch < 0 ? `0-${String(-ch).padStart(3, '0')}` : `${Math.floor(ch / 1000)}+${String(ch % 1000).padStart(3, '0')}`, x, y0 - 7), T((z(ch) + 2.1).toFixed(3), x, y0 - 34), T(z(ch).toFixed(3), x, y0 - 60), T('2.10', x, y0 - 80)); });
    return o;
  };
  const z = (ch: number) => 700 - 0.01 * Math.abs(ch - 600), all = Array.from({ length: 47 }, (_, i) => -300 + i * 50), a = all.slice(0, 24), b = all.slice(23);
  const texts = [...row(400, a, z), ...row(0, b, z)], h = (s: string, x: number, y: number) => ({ ...T(s, x, y), h: 4 });
  // the words of the first valve end at 0+600 (x 990), 90 to the right of where they start
  texts.push(h('AIR RELEASE VALVE (%%C200mm)', 900, 480));
  for (const t0 of texts) if (t0.s === z(300).toFixed(3) || t0.s === z(350).toFixed(3)) t0.s = (Number(t0.s) + 10).toFixed(3); // typing errors: 707.000 for 697.000, at 0+300, 0+350 and, the line being even, 0+850, 0+900
  const s = longSections(texts), l = s[0];
  t('sheets with headings set by hand, one above the other, are read as one line from before zero', s.length === 1 && l.points.length === 47 && l.points[0].ch === -300 && l.points.at(-1)!.ch === 2000 && l.sheets === 2, s.map((x) => [x.points[0].ch, x.points.at(-1)!.ch, x.points.length, x.sheets]));
  t('the size written on the pipe is taken', l.points.every((p) => p.dn === 600), l.points[3]);
  t('a valve belongs to its own sheet, at the high point under its words, with its size', l.items.length === 1 && l.items[0].ch === 600 && l.items[0].dn === 200, l.items);
  t('a pipe level above the ground is a typing error: one digit put right, and said', l.fixes?.length === 4 && l.fixes.every((f) => f.what === 'pipe' && near(f.now, f.was - 10, 1e-6)) && near(l.points.find((p) => p.ch === 300)!.il!, z(300), 0.002), l.fixes);
  t('the sign after the station, as in Arabic drawings', parseStation('0+050 -', true) === -50 && parseStation('0-311', true) === -311 && parseStation('22+400') === 22400);
  t('CAD formatting codes and coded Arabic letters are cleaned', plainText('{\\fArial|b0|i0|c0|p34;Pipe Top Level}') === 'Pipe Top Level' && plainText('{\\W0.8;\\C7;AIR RELEASE VALVE (%%C100mm)}') === 'AIR RELEASE VALVE (%%C100mm)' && plainText('\\U+062E\\U+0637') === 'خط');

  // a branch that leaves the main on its way: asked for, or read from the description
  const line = (name: string, pts: [number, number][], dnm: number): Evidence[] => pts.map(([ch, lv], i) => ({ id: `${name}${i}`, type: 'profilePoint', values: { chainage_m: ch, level_m: lv, line: name, diameter_mm: dnm }, source: { doc: name, how: 'cad' }, confidence: 0.9, status: 'accepted' }));
  const main = line('القرعاء', Array.from({ length: 101 }, (_, i) => [i * 100, 700 - i * 0.5]), 600), side = line('البكيرية', Array.from({ length: 51 }, (_, i) => [i * 100, 679 + 0.1 * (i % 5)]), 400);
  const g0 = findGaps([...main, ...side]), join = g0.find((x) => x.id.startsWith('join:'));
  t('two long sections that do not meet: where one leaves the other is asked', !!join && join.critical === true && join.id === 'join:البكيرية' && !g0.some((x) => x.id === 'lines'), g0.map((x) => x.id));
  const answered = findGaps([...main, ...side], g0.map((x) => (x === join ? { ...x, status: 'answered' as const, answer: '4+000' } : x)));
  const linked = surveyLines([...main, ...side], answered).linked!;
  t('the main is cut there and the branch joined on', linked.length === 3 && linked[0].to === 'Branch 4+000' && linked[1].from === 'Branch 4+000' && linked[2].from === 'Branch 4+000' && linked[0].points.at(-1)!.ch === 4000 && linked[2].points[0].ch === 4000, linked.map((x) => `${x.from}>${x.to}`));
  t('a station that is not on the line is asked again', findGaps([...main, ...side], g0.map((x) => (x === join ? { ...x, status: 'answered' as const, answer: '44+000' } : x))).find((x) => x.id === join!.id)?.status === 'open');
  const brief = briefByRules('Saq station pumps to the Qaraa tank. The Bakriya line branches off at 4+000. 2 duty + 1 standby pumps, each 402.2 m3/h at 31.11 m, 1180 rpm, inertia 1.4 kg.m2. Suction tank level 736.67 m, Qaraa tank level 643.05 m, Bakriya tank level 681.69 m. Hazen-Williams C 130, PN25.').items;
  const has = (ty: string, k: string, v: number) => brief.some((e) => e.type === ty && near(Number(e.values[k]), v, 0.01));
  t('the description gives pumps, levels and the branch without AI', has('pump', 'count', 2) && has('pump', 'duty_flow_lps', 111.72) && has('pump', 'duty_head_m', 31.11) && has('pump', 'speed_rpm', 1180) && has('pump', 'inertia_kgm2', 1.4) && has('reservoir', 'level_m', 736.67) && has('reservoir', 'level_m', 643.05) && has('reservoir', 'level_m', 681.69) && has('junction', 'chainage_m', 4000) && has('pipe', 'hw_c', 130) && !brief.some((e) => e.values.design_flow_lps !== undefined), brief.map((e) => e.values));
  const ev2 = [...main, ...side, ...brief], gaps2 = findGaps(ev2, answered).map((x) => (x.id.startsWith('end:') ? { ...x, status: 'answered' as const, answer: x.id.includes('البكيرية') ? 681.69 : 660 } : x.status === 'open' && x.typical !== undefined ? { ...x, status: 'assumed' as const } : x));
  const { net } = await buildFromBasis(buildBasis(ev2, gaps2, []), 'Tee');
  t('Arabic names: every pipe has its own id', new Set(net.pipes.map((p) => p.id)).size === net.pipes.length && net.nodes.filter((n) => n.kind === 'reservoir').length === 3 && near(net.nodes.find((n) => n.id === 'SUMP')!.head!, 736.67, 0.01), net.pipes.map((p) => p.id));
  const sc = standardScenarios(net), only = sc.filter((x) => x.id.startsWith('pf-to-'));
  t('a main with two tanks is also run to one tank at a time, the other branch shut', only.length === 2 && only.every((x) => x.shut?.length === 1), only.map((x) => [x.name, x.shut]));
  const one = scenarioNet(net, only.find((x) => x.name.includes('البكيرية'))!);
  t('what lies behind the shut valve is left out of the case', one.nodes.filter((n) => n.kind === 'reservoir').length === 2 && one.pipes.length < net.pipes.length && (solveSteady(one).flows.get('PU-1') ?? 0) > 0.01);
  t('both tanks have an inlet whose closing time can be found', closingEnds(net).length === 2 && !!withInletValve(net, closingEnds(net)[0].tank, 'butterfly'));
}

// ── a pump schedule with two pumps ──
{
  const pump = (id: string, name: string, q: number, h: number, n: number, c: number): Evidence => ({ id, type: 'pump', label: name, values: { name, duty_flow_lps: q, duty_head_m: h, speed_rpm: n }, source: { doc: 'p', page: 1, how: 'ai' }, confidence: c, status: 'accepted' });
  const two = [pump('a', 'A44-150', 111.7, 30.5, 1180, 0.92), pump('b', 'ZE100-400', 66.7, 224.3, 3570, 0.9)], q = conflicts(two, () => 'pumps.pdf');
  t('a schedule with two pumps asks which one, once', q.length === 1 && q[0].id === 'pump:which' && q[0].options.length === 2 && String(q[0].suggested).startsWith('A44-150'), q.map((x) => [x.text, x.options.map((o) => o.label)]));
}
// ── pumps that cannot fill every tank at once ──
{
  const line = (id: string, from: string, to: string, L: number, D: number) => ({ id, from, to, length: L, diameter: D, roughness: 130, wavespeed: 1100, pressureClass: 160 });
  const node = (id: string, elev: number, head?: number) => ({ id, kind: head === undefined ? 'junction' as const : 'reservoir' as const, x: 0, y: 0, elev, ...(head !== undefined ? { head } : {}) });
  const net = { name: 'two', nodes: [node('S', 98, 100), node('a', 95), node('b', 95), node('t', 90), node('T1', 70, 75), node('T2', 70, 75)], pipes: [line('p0', 'S', 'a', 10, 0.5), line('p1', 'b', 't', 3000, 0.4), line('p2', 't', 'T1', 3000, 0.4), line('p3', 't', 'T2', 3000, 0.4)],
    pumps: [{ id: 'P', from: 'a', to: 'b', curve: [[0, 30], [0.13, 22], [0.19, 14]] as [number, number][], efficiency: 0.8, speed: 1480, inertia: 5, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip' as const, targets: ['P'], start: 1 }, settings: { ...defaultSettings(), friction: 'HW' as const } };
  const told: string[] = [], sc = standardScenarios(net, told), wide = standardScenarios({ ...net, pumps: [{ ...net.pumps[0], curve: [[0, 30], [0.3, 22], [0.5, 14]] as [number, number][] }] });
  t('pumps that would run off their curve with every tank open are studied one tank at a time, and it is said', told.length > 0 && /one tank at a time/.test(told[0]) && sc.every((s) => s.shut?.length) && sc.filter((s) => s.governing).length === 1, { told, sc: sc.map((s) => s.name) });
  // each pump with its own nodes and short pipes to the headers, as detailed models are drawn
  const own = { ...net, nodes: [...net.nodes, node('s1', 95), node('d1', 95), node('s2', 95), node('d2', 95)], pipes: [...net.pipes, line('x1', 'a', 's1', 3, 0.4), line('x2', 'a', 's2', 3, 0.4), line('x3', 'd1', 'b', 4, 0.4), line('x4', 'd2', 'b', 4, 0.4)], pumps: [{ ...net.pumps[0], id: 'P1', from: 's1', to: 'd1' }, { ...net.pumps[0], id: 'P2', from: 's2', to: 'd2' }] };
  const st = pumpStations(own), far = pumpStations({ ...own, pipes: own.pipes.map((x) => (x.id === 'x4' ? { ...x, length: 900 } : x)) });
  t('pumps on common headers are one station and fail together', st.length === 1 && st[0].key === 'a>b' && st[0].pumps.length === 2 && far.length === 2, [st.map((x) => x.key), far.map((x) => x.key)]);
  const res = own.nodes.find((x) => x.kind === 'reservoir')!.id, apart = pumpStations({ ...own, pipes: own.pipes.map((x) => (x.id === 'x1' || x.id === 'x2' ? { ...x, from: res } : x)) });
  t('also when each pump has its own suction pipe from the tank', apart.length === 1 && apart[0].pumps.length === 2 && apart[0].key.startsWith(res), apart.map((x) => x.key));
  t('pumps that can do it keep the case with every tank', wide.some((s) => s.id.startsWith('pf-all')) && wide.filter((s) => s.id.startsWith('pf-to-')).length === 2, wide.map((s) => s.id));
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
  let msg = ''; try { readDwg(new Uint8Array([...'AC1014'].map((c) => c.charCodeAt(0))), 'old.dwg'); } catch (e) { msg = (e as Error).message; }
  t('a DWG format that cannot be read says what to do', /SAVEAS/.test(msg), msg);

  // the 2007 format: the same drawing, its texts apart, one page squeezed, the pages woven with (empty) check bytes
  const obj7 = (type: number, handle: number, body: (w: W) => void, str: string, refs: (w: W) => void) => { const mk = (size: number) => { const w = new W(); w.bs(type); w.rl(size); w.h(0, handle); w.bs(0); body(w); const from = w.b.length; w.bs(str.length); for (const c of str) w.rs(c.charCodeAt(0)); w.rs(w.b.length - from); w.bit(1); const at = w.b.length; refs(w); return { w, at }; }; const by = mk(mk(0).at).w.bytes(); return [by.length & 255, by.length >> 8, ...by, 0, 0]; };
  const common7 = (w: W) => { w.bit(0); w.n(2, 2); w.bl(0); w.bit(1); w.bs(256); w.n(1, 2); w.n(0, 2); w.n(0, 2); w.n(0, 2); w.rc(0); w.bs(0); w.rc(0); };
  const parts7 = [{ h: 16, d: obj7(51, 16, (w) => { w.bl(0); w.bit(1); }, 'خط PIPE', () => {}) }, { h: 17, d: obj7(19, 17, (w) => { common7(w); w.bit(1); w.rd(100); w.n(3, 2); w.rd(350.5); w.rd(200); w.n(0, 2); w.bit(1); w.bit(1); }, '', (w) => { w.h(5, 16); }) }, { h: 18, d: obj7(1, 18, (w) => { common7(w); w.rc(0xff); w.rd(123.25); w.rd(-7); w.bit(1); w.bit(1); w.rd(2.5); }, '0+150', (w) => { w.h(5, 16); }) }];
  let o7: number[] = [1, 2, 3, 4], ph7 = 0, pl7 = 0; const map7: number[] = []; for (const p of parts7) { map7.push(p.h - ph7, ...mc(o7.length - pl7)); ph7 = p.h; pl7 = o7.length; o7 = [...o7, ...p.d]; }
  while (o7.length % 32 || o7.length < 32) o7.push(0); const lit: number[] = []; for (let i = 0; i < o7.length; i += 32) for (const k of [24, 16, 8, 0]) lit.push(...o7.slice(i + k, i + k + 8)); const run = o7.length - 23; const squeezed = [15, ...(run < 255 ? [run] : [255, (run - 255) & 255, (run - 255) >> 8]), ...lit, 0xf0, 0];
  const l8 = (v: number) => [...le(v), 0, 0, 0, 0], weave = (d: number[], k: number) => { const n = Math.ceil(((d.length + 7) & ~7) / k), out = new Array(((n * 255 + 7) >> 3) << 3).fill(0); for (let b2 = 0; b2 < n; b2++) for (let j = 0; j < k; j++) out[b2 + j * n] = d[b2 * k + j] ?? 0; return out; };
  const map7B = [(map7.length + 2) >> 8, (map7.length + 2) & 255, ...map7, 0, 0, 0, 2, 0, 0], w16 = (x: string) => [...x].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);
  const sect = (name: string, size: number, id: number, comp: number) => [...l8(size), ...l8(0xf800), ...l8(0), ...l8(0), ...l8(name.length * 2), ...l8(0), ...l8(4), ...l8(1), ...w16(name), ...l8(0), ...l8(0), ...l8(id), ...l8(size), ...l8(comp), ...l8(0), ...l8(0)];
  const size7 = o7.length + 15, smB = [...sect('AcDb:Handles', map7B.length, 3, map7B.length), ...sect('AcDb:AcDbObjects', size7, 4, squeezed.length)], pg2 = weave(smB, 239), pg3 = weave(map7B, 251), pg4 = weave(squeezed, 251), pmB = [...l8(512), ...l8(1), ...l8(pg2.length), ...l8(2), ...l8(pg3.length), ...l8(3), ...l8(pg4.length), ...l8(4)], pg1 = weave(pmB, 239); while (pg1.length < 512) pg1.push(0);
  const H7 = new Array(34).fill(0); H7[3] = 1; H7[10] = H7[11] = pmB.length; H7[22] = H7[25] = smB.length; H7[24] = 2; H7[27] = 1;
  const f7 = [...'AC1021'].map((c) => c.charCodeAt(0)); while (f7.length < 0x80) f7.push(0); f7.push(...weave([...new Array(32).fill(0), ...H7.flatMap(l8), ...new Array(3 * 239 - 5 - 32 - 272).fill(0)], 239)); while (f7.length < 0x480) f7.push(0); f7.push(...pg1, ...pg2, ...pg3, ...pg4);
  const s7 = dxfSummary(readDwg(new Uint8Array(f7), 'y.dwg'));
  t('DWG of AutoCAD 2007: its woven and squeezed pages are read, with texts in any script', s7.layers[0]?.name === 'خط PIPE' && s7.texts[0]?.s === '0+150' && near(s7.texts[0].x, 123.25, 1e-9) && /350\.5/.test(s7.raw), s7.layers);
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
  mk('HMIModelingElement', [...Array.from({ length: N }, (_, i) => ({ ElementID: 10 + i, Label: i === 0 ? 'R-1' : i === 1 ? 'PMP-1' : i === N - 1 ? 'Tank' : `J-${i}`, IsDeleted: 0, Notes: i === 5 ? 'long note '.repeat(3000) : '' })), ...Array.from({ length: N - 1 }, (_, i) => ({ ElementID: 1000 + i, Label: `P-${i + 1}`, IsDeleted: 0, Notes: '' })), { ElementID: 1, Label: 'Base', IsDeleted: 0, Notes: '' }, { ElementID: 2, Label: 'Higher sump', IsDeleted: 0, Notes: '' }]);
  mk('HMIScenario', [{ ScenarioID: 1, IsDeleted: 0, ParentID: null }, { ScenarioID: 2, IsDeleted: 0, ParentID: 1 }]); mk('HMIAlternative', [{ AlternativeID: 5, ParentID: null }, { AlternativeID: 6, ParentID: 5 }]); mk('HMIScenarioAlternative', [{ ScenarioID: 1, AlternativeID: 5 }, { ScenarioID: 2, AlternativeID: 6 }]);
  mk('IdahoReservoir', [{ DomainElementID: 10 }]); mk('StandardPump', [{ DomainElementID: 11 }]); mk('DischargeToAtmosphere', [{ DomainElementID: 10 + N - 1 }]); mk('AirValve', [{ DomainElementID: 50 }]);
  mk('BaseIdahoNode_Physical_Data', [...Array.from({ length: N }, (_, i) => ({ DomainElementID: 10 + i, ...D, Physical_NodeElevation: (i === 0 ? 20 : i === 1 ? 15 : 15 + i * 0.05) / ft })), { DomainElementID: 10, AlternativeID: 6, Physical_NodeElevation: 22 / ft }]);
  mk('BaseIdahoNode_HmiDataSetGeometry_Data', Array.from({ length: N }, (_, i) => ({ DomainElementID: 10 + i, ...D, HMIGeometry: point(i * 10, 5) })));
  mk('BaseLink_HMIDataSetTopology_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, HMITopologyStartNodeID: 10 + i, HMITopologyStopNodeID: 11 + i })));
  mk('BaseDirectedNode_HMIDataSetTopology_Data', [{ DomainElementID: 11, ...D, HMITopologyDownstreamLinkID: 1001 }, { DomainElementID: 300, ...D, HMITopologyDownstreamLinkID: 1290 }]);
  mk('BaseLink_Physical_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Physical_IsUserDefinedLength: 1, Physical_UserDefinedLength: 10 / ft })));
  mk('IdahoPipe_Physical_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Physical_PipeMaterial: 'Ductile Iron', Physical_PipeDiameter: 0.2 / ft, Physical_HazenWilliamsC: 140, Physical_DarcyWeisbachE: 0.00015 / ft, Physical_CompositeMinorLoss: 0 })));
  mk('IdahoPipe_Hammer_Data', Array.from({ length: N - 1 }, (_, i) => ({ DomainElementID: 1000 + i, ...D, Hammer_WaveSpeed: 1222 / ft })));
  // a dipping-tube tank whose volume, air space and table of levels disagree; the table is narrow at both ends
  mk('HydropneumaticTank', [{ DomainElementID: 30 }]);
  mk('HydropneumaticTank_Physical_Data', [{ DomainElementID: 30, ...D, Physical_HydropneumaticTankVolume: 7 / ft ** 3, Physical_InflowMinorLossCoefficient: 2.5 }]);
  mk('HydropneumaticTank_Hammer_Data', [{ DomainElementID: 30, ...D, HydroTankType: 2, Hammer_InitialVolumeOfGas: 1.07 / ft ** 3, Hammer_TankInletOrificeDiameter: 0.3 / ft, Hammer_HydroTankPneumRatioOfLosses: 1, Hammer_GasLawExponent: 1.2, Hammer_HTAirInflowOrificeDiameter: 1.2 / ft, Hammer_HTAirOutflowOrificeDiameter: 1.2 / ft, Hammer_DippingTubeDiameter: 1.2 / ft, Hammer_CompressionChamberVolume: 1.5 / ft ** 3, Hammer_TopElevationDippingTube: 19 / ft, Hammer_BottomElevationDippingTube: 18.36 / ft }]);
  mk('HydropneumaticTank_Hammer_VariableLevelCurve', [[16, 0.2], [16.3, 2], [18.7, 2], [19, 0.2]].map(([z, d], i) => ({ ItemID: i, DomainElementID: 30, ...D, VariableLevelCurve_LiquidLevel: z / ft, VariableLevelCurve_EquivalentDiameter: d / ft })));
  mk('AirValve_Hammer_Data', [{ DomainElementID: 50, ...D, Hammer_AirInflowOrificeDiameter: 0.05 / ft, Hammer_AirOutflowOrificeDiameter: 0.05 / ft, AirValveType: 1 }]);
  mk('StandardPump_Physical_Data', [{ DomainElementID: 11, ...D, Physical_PumpDefinitionID: 900 }]); mk('BasePump_Hammer_Data', [{ DomainElementID: 11, ...D, HammerPumpType: 0, ShutDownType_TimeDelayUntilShutdown: 5 }]);
  mk('IdahoPumpDefinition', [{ SupportElementID: 900, IdahoPumpDefinition_PumpAndMotorInertia: 2 / 0.0421401, IdahoPumpDefinition_FullSpeed: 1480 }]);
  mk('IdahoPumpDefinition_PumpCurve', [[0, 60], [0.03, 50], [0.045, 35]].map(([q, h], i) => ({ ItemID: i, SupportElementID: 900, PumpCurve_Discharge: q / ft ** 3, PumpCurve_Head: h / ft })));
  mk('IdahoPattern', [{ SupportElementID: 950, IdahoPattern_PatternStartingMultiplier: 1 }, { SupportElementID: 951, IdahoPattern_PatternStartingMultiplier: 0 }]);
  mk('IdahoPattern_PatternCurve', [[950, 3600, 0], [950, 7200, 1], [951, 3600, 1], [951, 7200, 0]].map(([k, t0, m], i) => ({ ItemID: i, SupportElementID: k, PatternCurve_TimeFromStart: t0, PatternCurve_Multiplier: m })));
  mk('IdahoDemandNode_Demand_DemandCollection', [[60, 950], [61, 951]].map(([id, k], i) => ({ ItemID: i, DomainElementID: id, ...D, DemandCollection_BaseFlow: 0.01 / ft ** 3, DemandCollection_DemandPattern: k })));
  mk('HammerNumericalEngine', [{ CalculationOptionsID: 1, TransientFrictionMethod: 0 }]);
  // Darcy–Weisbach in the calculation options; a throttled valve with the maker's characteristic and a closing law
  mk('EpaNetEngine', [{ CalculationOptionsID: 1, FrictionMethod: 0 }]); mk('HMIScenarioCalculationOptions', [{ ScenarioID: 1, CalculationOptionsID: 1 }]);
  mk('TCV', [{ DomainElementID: 300 }]); mk('BaseValve_Physical_Data', [{ DomainElementID: 300, ...D, Physical_ValveDiameter: 0.2 / ft, Physical_CompositeMinorLoss: 10 }]);
  mk('TCV_Physical_Data', [{ DomainElementID: 300, ...D, Physical_DischargeCoefficientFullyOpen: 1.2, Physical_ValveCharacteristics: 960, ValveType: 5 }]); mk('TCV_InitialSettings_Data', [{ DomainElementID: 300, ...D, InitialSettings_TCVDischargeCoefficient: 0.6, TCVCoefficientType: 2 }]);
  mk('TCV_Hammer_Data', [{ DomainElementID: 300, ...D, Hammer_OperatingRule: 961 }]); mk('ValveCharacteristics_ValveCharacteristicCurve', [[100, 0], [60, 50], [0, 100]].map(([c, a], i) => ({ ItemID: i, SupportElementID: 960, ValveCharacteristicCurve_RelativeClosure: c, ValveCharacteristicCurve_RelativeArea: a })));
  mk('IdahoPattern_TransientValveCurve', [[5, 0.6], [65, 1]].map(([t0, c], i) => ({ ItemID: i, SupportElementID: 961, TransientValveCurve_TimeFromStart: t0, TransientValveCurve_RelativeClosure: c })));
  db.close();
  const bytes = new Uint8Array(readFileSync(file)), last = importModelDb(bytes, 'm'), { network: n, notes } = importModelDb(bytes, 'm', { scenario: 1 }); rmSync(dir, { recursive: true });
  const sump = (x: typeof n) => x.nodes.find((q) => q.id === 'R-1')!.head!;
  t('a file with several scenarios opens the last one made, or the one asked for', last.scenario === 2 && near(sump(last.network), 22, 1e-3) && near(sump(n), 20, 1e-3) && last.scenarios.map((x) => x.label).join() === 'Base,Higher sump', last.notes.slice(-1));
  const later = importModelDb(bytes, 'm', { scenario: 1, time: 3600 }), open = (x: typeof n) => x.nodes.filter((q) => q.demand).map((q) => q.id).join();
  t('demands follow their time patterns: one block open at a time, never all of them', open(n) === 'J-50' && open(later.network) === 'J-51' && last.moments.length === 2 && near(last.moments[0].flow, 0.01, 1e-6), { a: open(n), b: open(later.network), m: last.moments });
  t('the friction method of the file is kept', n.settings.unsteadyFriction === false && notes.some((x) => /steady friction/.test(x)));
  const tv = n.valves[0], A2 = ((Math.PI / 4) * 0.2 ** 2) ** 2, cd = (1.2 * ft ** 3) / Math.sqrt(ft);
  t('the roughness follows the friction method of the scenario', n.settings.friction === 'DW' && near(n.pipes[3].roughness, 0.15, 1e-4), n.pipes[3].roughness);
  t('a valve keeps its characteristic, its loss when open, the position it starts from and its closing law', tv?.law === 'curve' && near(tv.opening, 0.4, 1e-3) && near(tv.k0, (2 * 9.80665 * A2) / cd ** 2, 0.01) && [n.event, ...(n.extraEvents ?? [])].some((e) => e.kind === 'valveClose' && e.targets[0] === tv.id && e.start === 5 && near(e.curve![0][1], 0.4, 1e-9) && e.curve![1][1] === 0), tv);
  const ve = n.nodes.find((x) => x.vessel)!.vessel!;
  t('a tank is as wide as its body, not as its nozzle, and its air space keeps the volume of the file', ve.volume === 7 && near(ve.diameter!, Math.sqrt((4 * 1.5) / (Math.PI * 0.64)), 1e-3) && near(ve.dipTube!.diameter, 0.1, 1e-4) && notes.some((x) => /air space above the dipping tube/.test(x)) && n.receipt!.items.some((i) => i.must && /widest diameter/.test(i.text)), ve);
  const pu = n.pumps[0], Q = solveSteady(n).flows.get(pu.id)!;
  t('a model database is opened directly: long rows, many pages, feet turned into metres', n.pipes.length === N - 1 && n.nodes.length === N + 2 && near(n.pipes[7].length, 10, 1e-3) && near(n.pipes[7].wavespeed, 1222, 0.1) && near(n.nodes.find((x) => x.id === 'J-7')!.x, 70, 0.02), notes[0]);
  t('the pump keeps its curve, inertia and stop; the free outfall is filled from above', near(pu.inertia, 2, 1e-3) && near(pu.curve[1][0], 0.03, 1e-6) && n.event.kind === 'pumpTrip' && n.nodes.find((x) => x.id === 'Tank')?.topInlet !== undefined && Q > 0.02 && n.nodes.find((x) => x.airValve)?.airValve?.inDiameter === 0.05, `${(Q * 1000).toFixed(1)} L/s`);
}

// ── long sections whose stations are plain metres, and whose rows are of uneven height ──
{
  const T = (s1: string, x: number, y: number, rot = 0) => ({ layer: 'T', s: s1, x, y, h: 3, ...(rot ? { rot } : {}) }), chs = [6.15, 45.5, 105.8, 211.4, 385.4, 571.4, 787.4, 1027.4, 1207.4, 1447.4], il = (c: number) => 655 - c / 1000;
  const a = [T('Ground Elevation ( m)', -60, 74), T('Pipe Invert Elevation ( m)', -57, 55), T('Depth ( m)', -57, 41), T('Distance ( m )', -57, 30), T('Pipe Slope %', -57, 16), T('WASH VALVE', 787, 170, 90), T('AIR VALVE', 6, 180, 90), ...chs.flatMap((c, i) => [T(c.toFixed(2), c, 26 + (i % 3), 90), T((il(c) + 2).toFixed(3), c, 67, 90), T(il(c).toFixed(3), c, 49, 90), T('2.000', c, 39, 90), ...(i ? [T((c - chs[i - 1]).toFixed(2), (c + chs[i - 1]) / 2, 31)] : [])]), T('2.4', 230, 29, 90)];
  const A = longSections(a)[0]; t('stations written as plain metres beside the lengths between them are found', A?.points.length === chs.length && near(A.points[3].ch, 211.4, 1e-9) && near(A.points[3].il!, 654.789, 1e-3) && near(A.points[3].gl!, 656.789, 1e-3) && A.items.some((q) => q.type === 'washout' && near(q.ch, 787.4, 1e-6)), A);
  const b = [T('GROUND LEVEL (m)', -97, 158), T('INVERT LEVEL (m)', -97, 116), T('DEPTH (m)', -97, 81), T('DISTANCE (m)', -97, 61), T('SLOPE', -97, 46), T('ACC. DISTANCE (m)', -97, 18), T('DIAMETER (mm)', -97, -16), T('ARV CHAMBER', 211, 232, 90), T('400', 500, -16), ...chs.map((c) => T(`${Math.floor(c / 1000)}+${(c % 1000).toFixed(2).padStart(6, '0')}`, c, -7, 90)), ...chs.flatMap((c) => [T((il(c) + 2).toFixed(3), c, 144, 90), T(il(c).toFixed(3), c, 104, 90)])];
  const B = longSections(b)[0]; t('rows of uneven height keep their own numbers, and an ARV chamber is an air valve', B?.points.length === chs.length && near(B.points[4].il!, 654.615, 1e-3) && near(B.points[4].gl!, 656.615, 1e-3) && B.points[4].dn === 400 && B.items.some((q) => q.type === 'airValve' && near(q.ch, 211.4, 1e-6)), B);
}

// ── a main that runs part full beyond its high point ──
{
  const { endAtHighPoint } = await import('../src/app/partFull'), P = (id: string, from: string, to: string, length: number) => ({ id, from, to, length, diameter: 0.3, roughness: 140, wavespeed: 625, pressureClass: 160 });
  const net = (outlet: number) => ({ name: 'h', nodes: [{ id: 'S', kind: 'reservoir', x: 0, y: 0, elev: 649, head: 650.7 }, { id: 'D', kind: 'junction', x: 1, y: 0, elev: 655 }, { id: 'A', kind: 'junction', x: 1000, y: 0, elev: 653 }, { id: 'AV', kind: 'junction', x: 1987, y: 0, elev: 660.1, airValve: { inDiameter: 0.08, outDiameter: 0.08, type: 'double' } }, { id: 'B', kind: 'junction', x: 2080, y: 0, elev: 658.3 }, { id: 'E', kind: 'reservoir', x: 2217, y: 0, elev: outlet - 1, head: outlet }], pipes: [P('1', 'D', 'A', 990), P('2', 'A', 'AV', 987), P('3', 'AV', 'B', 96), P('4', 'B', 'E', 134)], pumps: [{ id: 'P', from: 'S', to: 'D', curve: [[0, 29.63], [0.063, 21], [0.07561, 17.2]], efficiency: 0.73, speed: 1778, inertia: 1, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, settings: { ...defaultSettings(), friction: 'HW' } }) as unknown as Parameters<typeof endAtHighPoint>[0];
  const h = endAtHighPoint(net(656.9)), q = (n: Parameters<typeof endAtHighPoint>[0]) => solveSteady(n).flows.get('P')!;
  t('a main that falls beyond its high point ends at the air valve, and the pumps give less than with a siphon', h?.at === 'AV' && near(h.level, 660.4, 1e-6) && h.net.pipes.length === 2 && near(h.length, 230, 1e-6) && q(h.net) < 0.96 * q(net(656.9)), h && [q(h.net), q(net(656.9))]);
  t('a main under pressure all along is left alone', endAtHighPoint(net(666)) === null);
  const doc = { id: 'd', name: 'x.dwg', kind: 'dxf', pages: [], dxf: { layers: [], blocks: [], raw: '', texts: [...['GROUND LEVEL', 'INVERT LEVEL', 'DIAMETER', 'CHAINAGE'].map((s1, k) => ({ layer: 'T', s: s1, x: -50, y: 100 - 10 * k, h: 3 })), ...[0, 50, 100, 150, 200].flatMap((c) => [['132', 100], ['130', 90], ['300', 80], [`0+${String(c).padStart(3, '0')}`, 70]].map(([s1, y]) => ({ layer: 'T', s: String(s1), x: c, y: +y, h: 3 }))), { layer: 'T', s: '%%C 300 mm (GRP Pipes)', x: 50, y: 50, h: 3 }, { layer: 'T', s: '%%C 400 uPVC pipe', x: 90, y: 50, h: 3 }] } } as unknown as IntakeDoc;
  t('the material written beside the size of the main is read from the drawing', ruleEvidence(doc).items.some((e) => e.type === 'pipe' && e.values.material === 'GRP'), ruleEvidence(doc).items.filter((e) => e.type === 'pipe'));
}

// ── the air flow curves of a model database, against the maker's catalogue ──
{ const { airPoint } = await import('../src/app/modelDb'); const [kPa, q] = airPoint(-6.961811424, -15533.31654); // DN 150/200 at 0.52 bar absolute: 0.98 m³/s in the catalogue
  t('an air flow curve keeps the flow of the catalogue', near(kPa, 48, 2e-3) && near(q / 3600, 0.98, 1e-3), [kPa, q]); }

// ── a KYPipe model, written here cell by cell ─────────────────────────
{
  const { importKypipe } = await import('../src/app/kypipe'); const b: number[] = [0x09, 0, 6, 0x10, 0, 6]; const u16 = (x: number) => b.push(x & 255, (x >> 8) & 255), f64 = (x: number) => b.push(...new Uint8Array(new Float64Array([x]).buffer));
  const sheet = (rows: (Record<number, string | number>)[]) => { b.push(0x0a, 0x09, 0, 6, 0x10, 0, 6); rows.forEach((r, i) => { for (const [c, v] of Object.entries(r)) { if (typeof v === 'number' && Number.isInteger(v) && v >= 0) { b.push(0x7e); u16(i); u16(+c); u16(1); const q = ((v << 2) | 2) >>> 0; b.push(q & 255, (q >> 8) & 255, (q >> 16) & 255, q >>> 24); } else if (typeof v === 'number') { b.push(0x03); u16(i); u16(+c); u16(1); f64(v); } else { b.push(0x04, 9 + v.length); u16(i); u16(+c); u16(1); u16(v.length); b.push(0); for (const ch of v) b.push(ch.charCodeAt(0)); } } }); };
  sheet([{ 0: 'settings', 3: 1 }]);
  sheet([{ 0: 'Pump-1', 1: 0, 2: 5, 3: 10.5, 5: 73.5, 6: 11.25, 7: 63, 13: 4, 14: 1, 15: 1778, 19: 21, 20: '~$2.25' }, { 0: 'CV-1', 1: 10, 2: 5, 3: 10.5, 13: 12, 14: 2, 17: 42.3, 19: 1 }, { 0: 'J-1', 1: 20, 2: 5, 3: 10.75, 13: 1, 14: 3 }, { 0: 'SDO-1', 1: 30, 2: 5, 3: 10.75, 13: 13, 14: 4 }, { 1: 500, 2: 5, 3: 12, 13: 1, 14: 5 }, { 0: 'R-1', 1: 1000, 2: 5, 3: 14, 4: 14, 13: 3, 14: 6 }]);
  sheet([{ 0: 'P-1', 1: 'Pump-1', 3: 'CV-1', 5: 1.5, 6: 250, 7: 130, 17: '2', 26: 1222.6 }, { 0: 'P-2', 1: 'J-1', 3: 'CV-1', 5: 2, 6: 250, 7: 130, 26: 1222.6 }, { 0: 'P-3', 1: 'J-1', 3: 'SDO-1', 5: 10, 6: 300, 7: 140, 26: 625.9 }, { 0: 'P-4', 1: 'SDO-1', 3: 'N5', 5: 1000, 6: 300, 7: 140, 26: 625.9 }, { 0: 'P-5', 1: 'N5', 3: 'R-1', 5: 900, 6: 300, 7: 140, 26: 625.9 }]);
  sheet([{ 0: '45Elbow, long radius', 1: '1', 2: 0.2 }, { 0: '*90Elbow, standard', 1: '2', 2: 0.75 }]); sheet([{ 0: 'pump-1', 1: 2, 2: 'speed ratio', 3: 1 }, { 0: 'pump-1', 1: 2, 2: 'trip', 3: '---' }]);
  for (let i = 0; i < 20; i++) b.push(0);
  const { network: k, notes: kn } = importKypipe(new Uint8Array(b), 'line.p2k'), st = solveSteady(k), q = st.flows.get('Pump-1 unit')!;
  t('a KYPipe file: points, pipes, fittings, wave speeds and the duty of the pump', k.pipes.length === 5 && near(k.pipes[3].length, 1000, 1e-6) && near(k.pipes[0].minorLoss ?? 0, 0.75, 1e-9) && near(k.pipes[4].wavespeed, 625.9, 1e-6) && near(k.pumps[0].curve[1][0], 0.063, 1e-9) && near(k.nodes.find((x) => x.id === 'Pump-1 suction')!.head!, 11.25, 1e-9) && k.name === 'line', kn);
  t('its inertia, the loss of the check valve and the time it needs to close', near(k.pumps[0].inertia, 2.25 / 9.80665, 2e-3) && near(k.valves[0].k0, 2, 0.01) && k.valves[0].checkSpec?.closeTime === 1 && !k.pumps[0].checkValve && k.pumps[0].fourQuadrant === 'generic', JSON.stringify([k.pumps[0], k.valves[0]]));
  t('its valve faces away from the pump whichever way its pipes were drawn, and the line runs', st.converged && q > 0.04 && near(st.flows.get('P-2')!, -q, 1e-6) && k.valves[0].check === true, q);
  t('its pump stop is kept, and what was not read is said', k.event.kind === 'pumpTrip' && k.event.targets[0] === 'Pump-1 unit' && k.event.start === 2 && k.receipt!.items.some((i) => i.group === 'left' && i.must && /SDO-1/.test(i.text)) && k.receipt!.items.some((i) => /Inertia of pump and motor from the file: Pump-1 0.229/.test(i.text)) && k.receipt!.items.some((i) => /CV-1 1 s/.test(i.text)), k.receipt!.items.map((i) => i.text));
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
