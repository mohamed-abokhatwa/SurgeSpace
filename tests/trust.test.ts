// What tells the user how far a result can be trusted: the second calculation, the verdict, the import receipt, the comparison
// with another program's report; and the elements added with it (pump control valve, submersible pump, wet well, outflows).
import { runTransient } from '../src/engine/transient';
import { solveSteady } from '../src/engine/steady';
import { defaultSettings, type Network } from '../src/engine/types';
import { secondRun, notCovered } from '../src/verify/second';
import { slim, trustNow, verify } from '../src/verify/trust';
import { confirmReceipt, openReceipt, receiptFromNotes } from '../src/app/receipt';
import { against, readExtremes } from '../src/app/otherResults';
import { parseInp } from '../src/engine/inp';
import { placeSubmersible } from '../src/app/edit';
import { partPumps } from '../src/engine/prepare';

let ok = 0, bad = 0; const t = (what: string, pass: boolean, more = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); };
const main = (o: Partial<Network> = {}): Network => ({
  name: 'main', nodes: [{ id: 'W', kind: 'reservoir', x: 0, y: 0, elev: 95, head: 100 }, { id: 'S', kind: 'junction', x: 10, y: 0, elev: 96 }, { id: 'D', kind: 'junction', x: 20, y: 0, elev: 96 }, { id: 'M', kind: 'junction', x: 900, y: 0, elev: 105 }, { id: 'T', kind: 'reservoir', x: 2000, y: 0, elev: 130, head: 135 }],
  pipes: [{ id: 'suc', from: 'W', to: 'S', length: 100, diameter: 0.4, roughness: 0.1, wavespeed: 1000, pressureClass: 160 }, { id: 'a', from: 'D', to: 'M', length: 900, diameter: 0.4, roughness: 0.1, wavespeed: 1000, pressureClass: 160 }, { id: 'b', from: 'M', to: 'T', length: 1100, diameter: 0.4, roughness: 0.1, wavespeed: 1000, pressureClass: 160 }],
  pumps: [{ id: 'P', from: 'S', to: 'D', curve: [[0, 60], [0.15, 46], [0.225, 28]], efficiency: 0.8, speed: 1480, inertia: 6, checkValve: true, on: true }], valves: [], event: { kind: 'pumpTrip', targets: ['P'], start: 1 }, settings: { ...defaultSettings(), duration: 40, runLength: 'fixed', accuracy: 'standard' }, ...o });
const gapOf = (n: Network) => { const st = solveSteady(n), a = runTransient(n, { steady: st }), b = secondRun(n, st, { duration: n.settings.duration, dt: a.dt })!; let v = 0; for (const x of n.nodes) v = Math.max(v, Math.abs(a.nodeMax[x.id] - b.nodeMax[x.id]), Math.abs(a.nodeMin[x.id] - b.nodeMin[x.id])); return { v, a, b, swing: a.nodeMax.D - a.nodeMin.D }; };

// ── the second calculation and the verdict ──
{ const n = main({ nodes: main().nodes.map((x) => (x.id === 'D' ? { ...x, vessel: { volume: 6, gasVolume: 2.5, n: 1.2, connDiameter: 0.2, kIn: 2, kOut: 1 } } : x)) }), g = gapOf(n); t('a line with a vessel: both calculations within 0.3 m', g.v < 0.3, `${g.v.toFixed(3)} m of ${g.swing.toFixed(0)}`);
  const v = verify(n, slim(runTransient(n))); t('it is called verified', v.verdict === 'verified' || v.lines.every((l) => l.state === 'ok' || /ended while/.test(l.text)), v.lines.filter((l) => l.state !== 'ok').map((l) => l.text).join('; '));
  const wrong = slim(runTransient(n)); wrong.envelopes = wrong.envelopes.map((e) => ({ ...e, hMax: e.hMax.map((h) => h + 12) })); t('a run that is 12 m wrong is not', verify(n, wrong).verdict === 'check'); }
{ const n = main({ nodes: main().nodes.map((x) => (x.id === 'D' ? { ...x, vessel: { volume: 3, gasVolume: 0.3, n: 1.2, connDiameter: 0.25, kIn: 2.5, kOut: 1, shape: 'vertical' as const, diameter: 1.2, bottomElev: 97, dipTube: { length: 0.8, diameter: 0.25 } } } : x)) }), g = gapOf(n); t('a dipping-tube tank is calculated twice, too', !notCovered(n).length && g.v < 0.02 * g.swing, `${g.v.toFixed(3)} m of ${g.swing.toFixed(0)}`); }
{ const n = main({ nodes: main().nodes.map((x) => (x.id === 'T' ? { ...x, topInlet: x.head! + 1 } : x)) }), g = gapOf(n); t('and a tank filled from the top', !notCovered(n).length && g.v < 0.02 * g.swing, `${g.v.toFixed(3)} m of ${g.swing.toFixed(0)}`); }
{ const n = main(); n.pumps[0].checkValve = false; t('what the second calculation cannot do is said', notCovered(n).length === 1 && verify(n, slim(runTransient(n))).verdict !== 'verified'); }
{ const n = main(); n.nodes[3].elev = 175; const v = verify(n, slim(runTransient(n))); t('a steady state below vapour pressure is refused', v.verdict === 'check' && v.lines.some((l) => /cannot exist/.test(l.text))); }
{ const n = main(); n.nodes[3].guess = ['elev']; const r = runTransient(n); t('assumed values keep a result from being verified', trustNow(n, r, { verdict: 'verified', lines: [] }).verdict === 'check'); }

// ── receipt and comparison ──
{ let n: Network = { ...main(), receipt: receiptFromNotes('x', ['4 nodes.', 'Pump P has no inertia in the file: 1 kg·m² was put in.', '2 elements of a kind not carried over (SavSrv): taken as plain junctions.']) };
  t('the receipt sorts what was read, put in and left out', n.receipt!.items.map((i) => i.group).join() === 'read,assumed,left' && openReceipt(n) === 2); n = { ...n, cases: [{ id: 'c', name: 'c', model: structuredClone(n) }] }; n = confirmReceipt(n); t('it can be confirmed, in every case of the file', openReceipt(n) === 0 && openReceipt(n.cases![0].model) === 0); }
{ const r = parseInp('[JUNCTIONS]\nJ1 10 0\n[RESERVOIRS]\nR1 50\n[PIPES]\nP1 R1 J1 100 200 130 0 Open\n[WIDGETS]\nx 1\n[OPTIONS]\nUnits LPS\n[END]\n'); t('sections of a file nobody reads are told', r.notes.some((x) => /WIDGETS \(1\)/.test(x))); }
{ const n = main(), r = runTransient(n), rows = r.envelopes.flatMap((e) => Array.from(e.s).map((s, i) => `${i ? ' ' : '+'}  ${e.id}:${i ? `${((100 * i) / (e.s.length - 1)).toFixed(2)}%` : 'AV-1T 0+500'}   ${s.toFixed(3)}   ${e.z[i].toFixed(3)}   ${e.hSteady[i].toFixed(3)}   ${(e.hMax[i] + 0.5).toFixed(3)}   ${e.hMin[i].toFixed(3)}     0.000 0     -10.0     21`)), o = readExtremes(`x\n *** Extreme Heads for Pipes ***\n\n   Point (m) (m) (m) (m) (m) (m3) (m)\n${rows.join('\n')}\n   *** Paths ***\n`, 'x.rpt'), a = against(o, r)!;
  t('the report of another program is read and compared', a.pipes === r.envelopes.length && Math.abs(a.high.mean - 0.5) < 0.02 && a.low.mean < 0.02 && a.steady.mean < 0.02, `${a.pipes} pipes, high ${a.high.mean.toFixed(3)}, low ${a.low.mean.toFixed(3)}`); }

// ── pump control valve, submersible pump, wet well, outflow that changes ──
{ const n = main({ event: { kind: 'pumpTrip', pumpMode: 'ramp', targets: ['P'], start: 1, duration: 2 } }); n.settings.duration = 60; const fast = runTransient(n), v = structuredClone(n); v.pumps[0].controlValve = { closeTime: 180, valveFirst: true, law: 'globe' }; v.settings.duration = 240; const slow = gapOf(v);
  t('a control valve that closes before the pump stops softens a controlled stop', slow.a.nodeMin.D > fast.nodeMin.D + 3, `${fast.nodeMin.D.toFixed(1)} → ${slow.a.nodeMin.D.toFixed(1)} m`); t('the pump runs until the valve is shut', slow.a.pumps.P.speed[slow.a.times.findIndex((x) => x > 170)] > 0.99); t('the second calculation agrees', slow.v < 0.03 * slow.swing + 0.3, `${slow.v.toFixed(2)} m`); t('taking a pump apart twice changes nothing', partPumps(partPumps(v)).valves.length === 1); }
{ const n0: Network = { ...main(), nodes: [], pipes: [], pumps: [] }, s = placeSubmersible(n0, { x: 0, y: 0 }, null, 1), n = s.net; const top = n.nodes.find((x) => x.id === n.pipes[0].to)!;
  n.nodes.push({ id: 'T', kind: 'reservoir', x: 500, y: 0, elev: top.elev + 10, head: top.elev + 15 }); n.pipes.push({ id: 'line', from: top.id, to: 'T', length: 1500, diameter: 0.25, roughness: 0.1, wavespeed: 1000, pressureClass: 160 }); n.event = { kind: 'pumpTrip', targets: [s.id], start: 1 }; const st = solveSteady(n), g = gapOf({ ...n, nodes: n.nodes.map((x) => (x.id === 'WELL-1' ? { ...x, surface: { ...x.surface!, diameter: 1 } } : x)) } as Network & { nodes: Network['nodes'] }).a;
  t('a submersible pump draws straight from its well', (st.flows.get(s.id) ?? 0) > 0.01, `${((st.flows.get(s.id) ?? 0) * 1000).toFixed(0)} L/s`); const w = (r: typeof g) => r.pumps[s.id].speed[r.times.findIndex((x) => x > 1.5)], dry = runTransient({ ...n, pumps: n.pumps.map((p) => ({ ...p, inertia: p.inertia * 4 })) }); t('its light rotor slows down much faster than a dry pump', w(g) < 0.75 * w(dry), `${w(g).toFixed(2)} against ${w(dry).toFixed(2)} of full speed after half a second`); }
{ const n = main(); n.nodes[0].surface = { diameter: 2, bottom: 96, top: 103, inflow: 0.1 }; const r = runTransient(n), rise = r.nodeMax.W - 100; t('a wet well fills when the pump has stopped', rise > 0.6 && r.nodeMax.W <= 103 + 1e-9, `${rise.toFixed(2)} m up`); }
{ const n = main({ event: { kind: 'none', targets: [], start: 1 } }); n.nodes[3].flowSchedule = { mode: 'table', table: [[0, 0], [1, 0], [1.05, 0.02]] }; const g = gapOf(n), want = (1000 * 0.02) / (9.80665 * Math.PI * 0.04 * 2); t('an outflow that starts at once drops the head by a·ΔQ/(2gA)', Math.abs(g.a.nodeHead.M[0] - g.a.nodeHead.M[g.a.times.findIndex((x) => x > 1.3)] - want) < 0.08 * want && g.v < 0.3, `${want.toFixed(2)} m`); }
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
