// Reads the layout of a KYPipe model (.p2k). The file is a packed workbook without an open description: a run of cells, each with
// its row and column, sheet after sheet. The sheets of nodes, pipes, operating changes and fittings are read; what the numbers of a
// surge device mean could not be made certain, so devices are named in the receipt and left to the engineer.
import type { NetNode, Network, Pipe, Pump, Valve } from '../engine/types';
import { defaultSettings } from '../engine/types';
import { receiptFromNotes } from './receipt';

type Cell = string | number;
export type Sheet = Map<number, Map<number, Cell>>;
const START = [0x0a, 0x09, 0x00, 0x06, 0x10, 0x00, 0x06];

/** Numbers in four bytes: whole or a double without its lower half, and perhaps in hundredths. */
function packed(v: number): number {
  let x: number; if (v & 2) x = v >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, (v & 0xfffffffc) >>> 0, true); x = b.getFloat64(0, true); }
  return v & 1 ? x / 100 : x;
}

export function kypipeSheets(data: Uint8Array): Sheet[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), text = new TextDecoder('windows-1256'), begin: number[] = [], out: Sheet[] = [];
  for (let i = 0; i + START.length < data.length; i++) if (data[i] === START[0] && START.every((b, k) => data[i + k] === b)) begin.push(i + START.length);
  begin.forEach((from, k) => {
    const end = k + 1 < begin.length ? begin[k + 1] - START.length : data.length, rows: Sheet = new Map(); let i = from;
    const put = (r: number, c: number, x: Cell) => { if (x === '' || (typeof x === 'number' && !Number.isFinite(x))) return; let m = rows.get(r); if (!m) rows.set(r, (m = new Map())); if (!m.has(c)) m.set(c, x); };
    while (i < end - 11) {
      const t = data[i], r = v.getUint16(i + 1, true), c = v.getUint16(i + 3, true), x = v.getUint16(i + 5, true);
      if ((t === 0x03 || t === 0x7e) && r < 60000 && c < 400 && x < 600 && i + (t === 3 ? 15 : 11) <= end) { put(r, c, t === 3 ? v.getFloat64(i + 7, true) : packed(v.getInt32(i + 7, true))); i += t === 3 ? 15 : 11; continue; }
      const n = data[i + 1];
      if (t === 0x04 && n >= 9 && i + 2 + n <= end && v.getUint16(i + 8, true) === n - 9 && v.getUint16(i + 4, true) < 400) { put(v.getUint16(i + 2, true), v.getUint16(i + 4, true), text.decode(data.subarray(i + 11, i + 2 + n))); i += 2 + n; continue; }
      if (t === 0xbd && n >= 18 && (n - 6) % 6 === 0 && i + 2 + n <= end) {
        const row = v.getUint16(i + 2, true), c0 = v.getUint16(i + 4, true), c1 = v.getUint16(i + n, true), many = (n - 6) / 6;
        if (c1 - c0 + 1 === many) { for (let q = 0; q < many; q++) put(row, c0 + q, packed(v.getInt32(i + 8 + 6 * q, true))); i += 2 + n; continue; }
      }
      i++;
    }
    out.push(rows);
  });
  return out;
}

export function importKypipe(data: Uint8Array, file: string): { network: Network; notes: string[] } {
  const sheets = kypipeSheets(data), num = (m: Map<number, Cell> | undefined, c: number) => { const x = m?.get(c), y = typeof x === 'number' ? x : x ? Number(x) : NaN; return Number.isFinite(y) ? y : 0; };
  const str = (m: Map<number, Cell>, c: number) => { const x = m.get(c); return x === undefined ? '' : String(x).trim(); }, rowsOf = (s: Sheet) => [...s.keys()].sort((a, b) => a - b).map((k) => s.get(k)!);
  // the sheet of nodes is the one that numbers its rows in column 14; pipes name their two ends
  const nodeAt = sheets.findIndex((s) => { const r = rowsOf(s); return r.length > 1 && r.filter((m, i) => num(m, 14) === i + 1 && num(m, 13) > 0).length > 0.8 * r.length; });
  const pipeAt = sheets.findIndex((s, i) => { if (i === nodeAt) return false; const r = rowsOf(s); return r.length > 0 && r.filter((m) => str(m, 1) && str(m, 3) && num(m, 6) > 0 && num(m, 5) > 0).length > 0.8 * r.length; });
  if (nodeAt < 0 || pipeAt < 0) throw new Error('No nodes and pipes could be read from this KYPipe file.');
  const N = rowsOf(sheets[nodeAt]), P = rowsOf(sheets[pipeAt]).filter((m) => str(m, 1) && str(m, 3)), notes: string[] = [], name = file.replace(/\.p2k$/i, '');
  const metric = Math.max(...P.map((m) => num(m, 6))) > 60, len = metric ? 1 : 0.3048, dia = metric ? 1e-3 : 0.0254;
  const r3 = (x: number, d = 4) => Number(x.toFixed(d));
  const fit = new Map<string, number>(); for (const s of sheets) { const r = rowsOf(s); if (r.some((m) => /elbow/i.test(str(m, 0)))) for (const m of r) { const c = str(m, 1); if (c.length === 1 && !fit.has(c)) fit.set(c, num(m, 2)); } }

  const nodes: NetNode[] = [], pumps: Pump[] = [], valves: Valve[] = [], surge: string[] = [], other: string[] = [], still: string[] = [], out = new Map<string, string>(), into = new Map<string, string>();
  // (kept behind a mark such as "~$" when the engineer wrote it by hand) pump and motor together: N·m² in metric files (weight), lb·ft² in the others
  const turn = (m: Map<number, Cell>) => { const x = parseFloat(str(m, 20).replace(/^[^0-9.]+/, '')); return x > 0 && x < 1e6 ? r3(metric ? x / 9.80665 : x * 0.0421401, 3) : 0; }, noInertia: string[] = [];
  // the loss of an open valve is written as head over flow squared (m, m³/s); K follows from its bore
  const kOf = (x: number, d: number) => { const k = metric ? x * 2 * 9.80665 * ((Math.PI / 4) * d * d) ** 2 : 0; return k > 0.01 && k < 100 ? r3(k, 2) : 0; }, slow: string[] = [], lossless: string[] = [];
  const bore = (id: string) => (P.filter((m) => str(m, 1) === id || str(m, 3) === id).map((m) => num(m, 6) * dia).sort((a, b) => b - a)[0] ?? 0.3), scale = Math.max(1, Math.max(...P.map((m) => num(m, 5))) / 50);
  const flows: { p: Pump; q: number; h: number; d: number }[] = [];
  for (const m of N) {
    const id = str(m, 0) || `N${num(m, 14)}`, x = num(m, 1), y = -num(m, 2), z = r3(num(m, 3) * len, 3), kind = num(m, 13);
    if (kind === 4) { // a pump draws from the level written with it
      const level = num(m, 6) ? num(m, 6) * len : z + 1; nodes.push({ id: `${id} suction`, kind: 'reservoir', x: x - scale, y, elev: r3(Math.min(z, level - 0.5), 3), head: r3(level, 3) }, { id, kind: 'junction', x, y, elev: z });
      const eff = num(m, 5) / 100, speed = num(m, 15), p: Pump = { id: `${id} unit`, from: `${id} suction`, to: id, curve: [[0, 1]], efficiency: eff > 0.05 && eff < 1 ? eff : 0.75, speed: speed || 1480, inertia: turn(m) || 1, checkValve: true, on: !num(m, 24) };
      flows.push({ p, q: num(m, 7), h: num(m, 19) * len, d: bore(id) }); pumps.push(p); if (!p.on) still.push(id); if (!turn(m)) noInertia.push(id);
    } else if (kind === 3) nodes.push({ id, kind: 'reservoir', x, y, elev: Math.min(z, r3(num(m, 4) * len, 3)) - (num(m, 4) * len - z < 0.05 ? 0.5 : 0), head: r3(num(m, 4) * len || z + 1, 3) });
    else if (kind === 12 || /^CV/i.test(id)) { // a valve sits at a point: it gets two ends
      const a = `${id} in`, b = `${id} out`; nodes.push({ id: a, kind: 'junction', x: x - scale / 4, y, elev: z }, { id: b, kind: 'junction', x: x + scale / 4, y, elev: z }); out.set(id, b); into.set(id, a);
      const cv = /^CV/i.test(id), k = kOf(num(m, cv ? 17 : 4), bore(id)), shut = cv ? num(m, 19) : 0; if (!k) lossless.push(id); if (shut > 0 && shut < 60) slow.push(`${id} ${shut} s`);
      valves.push({ id, from: a, to: b, diameter: bore(id), k0: k || (cv ? 1 : 0.2), opening: 1, ...(cv ? { check: true, ...(shut > 0 && shut < 60 ? { checkSpec: { mode: 'delay', delay: 0, closeTime: shut } } : {}) } : {}) } as Valve);
    } else { nodes.push({ id, kind: 'junction', x, y, elev: z }); if (kind === 13) surge.push(id); else if (kind !== 1) other.push(id); }
  }
  // which side of a valve faces the pumps: the shorter way to one
  const next = new Map<string, string[]>(); for (const m of P) { const a = str(m, 1), b = str(m, 3); next.set(a, [...(next.get(a) ?? []), b]); next.set(b, [...(next.get(b) ?? []), a]); }
  const far = new Map<string, number>(), queue = N.filter((m) => num(m, 13) === 4).map((m) => str(m, 0)); for (const q of queue) far.set(q, 0); for (let i = 0; i < queue.length; i++) for (const b of next.get(queue[i]) ?? []) if (!far.has(b)) { far.set(b, far.get(queue[i])! + 1); queue.push(b); }
  const side = (id: string, o: string) => (out.has(id) ? ((far.get(o) ?? 1e9) < (far.get(id) ?? 1e9) ? into.get(id)! : out.get(id)!) : id);
  const seen = new Set<string>(), pipes: Pipe[] = P.map((m, k) => {
    const a = str(m, 1), b = str(m, 3); let id = str(m, 0) || `P${k + 1}`; while (seen.has(id)) id = `${id}'`; seen.add(id); const code = str(m, 17), K = [...code].reduce((s, c) => s + (fit.get(c) ?? 0), 0), wave = num(m, 26) * len, C = num(m, 7);
    return { id, from: side(a, b), to: side(b, a), length: r3(num(m, 5) * len), diameter: r3(num(m, 6) * dia, 5), roughness: C || 130, wavespeed: wave || 1000, pressureClass: 160, ...(K > 0 ? { minorLoss: r3(K) } : {}) } as Pipe;
  });
  // a pump behind a check valve that closes late cannot have a perfect one of its own: the water may turn through it for that time
  for (const p of pumps) { let at = p.to, last = ''; for (let k = 0; k < 40; k++) {
    const v = valves.find((x) => x.from === at || x.to === at); if (v && v.id !== last) { if (v.check) { if (v.checkSpec) { p.checkValve = false; p.fourQuadrant = 'generic'; } break; } last = v.id; at = v.from === at ? v.to : v.from; }
    const go = pipes.filter((x) => (x.from === at || x.to === at) && x.id !== last); if (go.length !== 1) break; last = go[0].id; at = go[0].from === at ? go[0].to : go[0].from;
  } }
  // litres a second or cubic metres an hour: the one that gives the pipe an ordinary velocity
  const units = metric ? [['L/s', 1e-3], ['m³/h', 1 / 3600]] as const : [['gpm', 6.30902e-5], ['cfs', 0.0283168]] as const;
  const f0 = flows.find((f) => f.q > 0), off = (u: number) => Math.abs(Math.log(Math.max((f0!.q * u) / ((Math.PI / 4) * f0!.d ** 2), 1e-9) / 1.3)), unit = f0 ? (off(units[0][1]) <= off(units[1][1]) ? units[0] : units[1]) : units[0];
  for (const f of flows) { const q = f.q * unit[1]; f.p.curve = q > 0 && f.h > 0 ? [[0, r3((4 / 3) * f.h, 2)], [r3(q, 6), r3(f.h, 2)], [r3(2 * q, 6), 0]] : [[0, 40], [0.05, 30], [0.1, 0]]; }
  const net: Network = { name, nodes, pipes, pumps, valves, event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), friction: 'HW', duration: 300, runLength: 'auto' } as Network['settings'] };
  const stop = sheets.flatMap(rowsOf).find((m) => /^trip$/i.test(str(m, 2)) && str(m, 0)), hit = stop && pumps.find((p) => p.id.toLowerCase() === `${str(stop, 0).toLowerCase()} unit`);
  if (hit) net.event = { kind: 'pumpTrip', targets: [hit.id], start: Math.max(0.5, num(stop, 1)) };
  const km = pipes.reduce((s, p) => s + p.length, 0) / 1000;
  notes.push(`${N.length} nodes and ${pipes.length} pipes (${km.toFixed(2)} km), ${pumps.length} pump${pumps.length === 1 ? '' : 's'}, ${valves.length} valve${valves.length === 1 ? "" : "s"}.`);
  if (hit) notes.push(`The pump stop of the file was kept: ${hit.id} at ${net.event.start} s.`);
  if (still.length) notes.push(`Standby in the file: ${still.join(', ')}.`);
  if (pumps.length) notes.push(`The file gives one duty point for each pump, and it was taken in ${unit[0]}; the rest of the curve was put in with 4/3 of the head at no flow. Enter the maker's curve.`);
  if (pumps.length) notes.push(...(noInertia.length < pumps.length ? [`Inertia of pump and motor from the file: ${pumps.filter((p) => !noInertia.includes(p.to)).map((p) => `${p.to} ${p.inertia} kg·m²`).join(', ')}. The unit was taken as ${metric ? 'N·m²' : 'lb·ft²'}.`] : []), ...(noInertia.length ? [`The inertia of ${noInertia.join(', ')} was not found in the file: 1 kg·m² was put in. Enter the real value.`] : []));
  if (slow.length) notes.push(`Check valves that need time to close once the flow has turned: ${slow.join(', ')}. A late check valve makes the surge much worse; make sure of this time.`);
  if (!metric) notes.push('The pipe diameters look like inches, so US units were assumed.');
  if (lossless.length) notes.push(`Losses of the valves were put in for ${lossless.join(', ')}: K 0.2 open, 1 for a check valve. Enter the real values.`);
  if (surge.length) notes.push(`Surge devices are not carried over: ${surge.join(', ')}. The point is there; enter the vessel or valve from its data sheet.`);
  if (other.length) notes.push(`Elements of another kind are not carried over: ${other.join(', ')}. A plain point stands in their place.`);
  notes.push('Pressure classes are not in the file: PN16 was put in for every pipe. Enter the real classes before the checks are used.');
  net.receipt = receiptFromNotes(file, notes);
  return { network: net, notes };
}
