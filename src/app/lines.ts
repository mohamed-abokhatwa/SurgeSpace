// Projects made of several surveyed lines: a common main from the pump station that splits into branches, each line in
// its own sheet or drawing. The lines are put together from their names ("Station to connection", "connection to
// Al Hasw") or, failing that, from their levels, and the model is built with long pipes that carry the survey points.
import { PIPE_MATERIALS, typicalWall, waveSpeed } from './catalogues';
import { dutyCurve } from './guess';
import { formatStation } from './stations';
import { solveSteady } from '../engine/steady';
import { defaultSettings, type NetNode, type Network, type Pipe } from '../engine/types';

export interface LinePoint { ch: number; z: number; dn?: number }
export interface SurveyLine { name: string; points: LinePoint[]; airValves: { ch: number; dn?: number; z?: number }[]; washouts: number[]; doc?: string }
export interface LinkedLine extends SurveyLine { from: string; to: string; parent?: string }

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(the|line|pipe|pipeline|main|force|forcemain|rising|profile|plan|prof|section|long|sheet|survey|to)\b/g, ' ').replace(/\s+/g, ' ').trim();
const ends = (name: string): [string, string] | null => { const m = /^(.+?)\s+(?:to|till|الى|إلى|→|->|–|-)\s+(.+)$/i.exec(name.trim()); return m && norm(m[1]) && norm(m[2]) ? [m[1].trim(), m[2].trim()] : null; };
const title = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

/** A line that leaves another somewhere along its length (a tee): the station on the other line, when it is known. */
export interface LineJoin { line: string; ch?: number }

/** Branches off the middle of the longest line: the main is cut at each tee, so what follows is lines that meet at ends. */
function teeLines(L: SurveyLine[], joins: LineJoin[]): { lines: LinkedLine[]; how: string; unjoined: { line: string; onto: string }[] } {
  const len = (l: SurveyLine) => l.points[l.points.length - 1].ch - l.points[0].ch, main = [...L].sort((a, b) => len(b) - len(a))[0];
  const P = main.points, c0 = P[0].ch, cL = P[P.length - 1].ch, mid = P[P.length >> 1].ch, short = (n: string) => { const e = ends(n); return title(e ? e[1] : n); };
  const zAt = (ch: number) => { let i = 1; while (i < P.length - 1 && P[i].ch < ch) i++; const w = (ch - P[i - 1].ch) / Math.max(P[i].ch - P[i - 1].ch, 1e-9); return +(P[i - 1].z + w * (P[i].z - P[i - 1].z)).toFixed(3); };
  const unjoined: { line: string; onto: string }[] = [], at = new Map<number, SurveyLine[]>();
  for (const l of L) if (l !== main) { const j = joins.find((x) => x.line === l.name)?.ch, ok = j !== undefined && j > c0 && j < cL; if (!ok) unjoined.push({ line: l.name, onto: main.name }); const ch = ok ? j : mid; at.set(ch, [...(at.get(ch) ?? []), l]); }
  const cuts = [...at.keys()].sort((a, b) => a - b), node = (ch: number) => `Branch ${formatStation(ch)}`, out: LinkedLine[] = [];
  const stops = [c0, ...cuts, cL], from = ends(main.name) ? title(ends(main.name)![0]) : 'Station';
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1], inside = P.filter((p) => p.ch > a + 0.5 && p.ch < b - 0.5), dn = (ch: number) => P.reduce((x, y) => (Math.abs(y.ch - ch) < Math.abs(x.ch - ch) ? y : x)).dn, pt = (ch: number): LinePoint => ({ ch, z: zAt(ch), ...(dn(ch) ? { dn: dn(ch) } : {}) });
    out.push({ ...main, name: stops.length > 2 ? `${main.name} (${i + 1})` : main.name, points: [pt(a), ...inside, pt(b)], airValves: main.airValves.filter((v) => v.ch >= a && (v.ch < b || b === cL)), washouts: main.washouts.filter((v) => v >= a && v < b), from: i ? node(a) : from, to: b === cL ? short(main.name) : node(b), ...(i ? { parent: out[out.length - 1].name } : {}) });
  }
  // the first part, then what leaves its end, and so on: every line comes after the one that feeds it
  const lines: LinkedLine[] = []; cuts.forEach((ch, i) => { lines.push(out[i]); for (const l of at.get(ch)!) lines.push({ ...l, from: node(ch), to: short(l.name), parent: out[i].name }); }); lines.push(out[out.length - 1]);
  return { lines, how: 'at the stations given', unjoined };
}

/** How the lines join: which end meets which. Returns the lines in order from the start; `unjoined` names the lines whose
 *  place on the main is not known (put at its middle until it is). */
export function linkLines(lines: SurveyLine[], joins: LineJoin[] = []): { lines: LinkedLine[]; how: string; unjoined?: { line: string; onto: string }[] } {
  const all = lines.filter((l) => l.points.length >= 2);
  if (all.length > 1 && joins.some((j) => j.ch !== undefined && all.some((l) => l.name === j.line))) return teeLines(all.map((l) => ({ ...l, points: [...l.points].sort((a, b) => a.ch - b.ch) })), joins);
  const L = lines.filter((l) => l.points.length >= 2).map((l) => ({ ...l, points: [...l.points].sort((a, b) => a.ch - b.ch) }));
  if (L.length === 1) { const e = ends(L[0].name); return { lines: [{ ...L[0], from: e ? title(e[0]) : 'Start', to: e ? title(e[1]) : 'End' }], how: 'one line' }; }
  const named = L.map((l) => ends(l.name));
  if (named.every(Boolean)) {
    // the start of the system: a place that no other line arrives at
    const to = new Set(named.map((e) => norm(e![1])));
    const roots = L.filter((_, i) => !to.has(norm(named[i]![0])));
    if (roots.length === 1) {
      const out: LinkedLine[] = [], used = new Set<number>(), queue = [L.indexOf(roots[0])];
      while (queue.length) {
        const i = queue.shift()!; if (used.has(i)) continue; used.add(i);
        const parent = out.find((o) => norm(o.to) === norm(named[i]![0]));
        out.push({ ...L[i], from: parent?.to ?? title(named[i]![0]), to: title(named[i]![1]), parent: parent?.name });
        L.forEach((_, k) => { if (!used.has(k) && norm(named[k]![0]) === norm(named[i]![1])) queue.push(k); });
      }
      if (out.length === L.length) return { lines: out, how: 'from their names' };
    }
  }
  // by level: a line starts where another ends when the pipe levels there agree within half a metre
  const gap = (a: number, b: number) => Math.abs(L[a].points[L[a].points.length - 1].z - L[b].points[0].z);
  const parent = L.map((_, b) => { let best = -1; L.forEach((_, a) => { if (a !== b && gap(a, b) < 0.5 && (best < 0 || gap(a, b) < gap(best, b))) best = a; }); return best; });
  const roots = L.map((_, i) => i).filter((i) => parent[i] < 0);
  if (roots.length === 1) {
    const out: LinkedLine[] = [], queue = [roots[0]], seen = new Set<number>();
    const splits = L.map((_, i) => i).filter((i) => parent.includes(i));
    const nm = (i: number) => { const e = ends(L[i].name); return e ? title(e[1]) : splits.includes(i) ? (splits.length > 1 ? `Connection ${splits.indexOf(i) + 1}` : 'Connection') : title(L[i].name); };
    while (queue.length) { const i = queue.shift()!; if (seen.has(i)) continue; seen.add(i); out.push({ ...L[i], from: parent[i] >= 0 ? nm(parent[i]) : L[i].name && ends(L[i].name) ? title(ends(L[i].name)![0]) : 'Station', to: nm(i), parent: parent[i] >= 0 ? L[parent[i]].name : undefined }); L.forEach((_, k) => { if (parent[k] === i) queue.push(k); }); }
    if (out.length === L.length) return { lines: out, how: 'from their levels' };
  }
  return teeLines(L, []);
}

/** Diameters along a line: a change counts when it holds for three points in a row. */
export function dnRuns(points: LinePoint[], fallback: number): { from: number; to: number; dn: number; slip?: string }[] {
  const L = points[points.length - 1].ch, P = points.filter((p) => p.dn);
  if (!P.length) return [{ from: points[0].ch, to: L, dn: fallback }];
  const runs: { from: number; to: number; dn: number; slip?: string }[] = [{ from: points[0].ch, to: L, dn: P[0].dn! }];
  for (let i = 1; i < P.length; i++) {
    const cur = runs[runs.length - 1], d = P[i].dn!;
    if (d !== cur.dn && P.slice(i, i + 3).every((p) => p.dn === d)) { const c = P[i - 1].ch; cur.to = c; runs.push({ from: c, to: L, dn: d }); }
  }
  // a short smaller pipe right at the start, with the larger one after it, is a slip of the drawing
  if (runs.length > 1 && runs[0].dn < runs[1].dn && runs[0].to - runs[0].from < 0.05 * (L - points[0].ch)) { runs[1].from = runs[0].from; runs[1].slip = `DN${runs[0].dn} is written up to ${formatStation(runs[0].to)}, DN${runs[1].dn} after it`; runs.shift(); }
  return runs;
}

export interface LinesSpec {
  name: string;
  lines: LinkedLine[];
  /** Suction water level, m; pumped or by gravity. */
  startLevel: number;
  kind: 'pumped' | 'gravity';
  /** Level where each line's end discharges into its tank, m, by the name of the end. */
  endLevels: Record<string, number>;
  diameterMm: number;
  material: string;
  wallMm?: number;
  /** Hazen–Williams C, when the documents give one. */
  hwC?: number;
  waveSpeed?: number;
  classM: number;
  pumps: number;
  curve?: [number, number][];
  dutyLps: number;
  dutyHead?: number;
  speedRpm: number;
  inertia?: number;
  airValveDn?: number;
}

const DEFAULT_AV = 80;

export function buildLines(s0: LinesSpec): { net: Network; notes: string[] } {
  // a line whose survey does not show its size takes the size of the lines it feeds
  const fed = (l: LinkedLine): number | undefined => { const k = s0.lines.filter((x) => x.from === l.to); const d = k.map((x) => x.points.find((p) => p.dn)?.dn ?? fed(x)).filter((x): x is number => !!x); return d.length ? Math.max(...d) : undefined; };
  const taken: string[] = [];
  const s = { ...s0, lines: s0.lines.map((l) => { if (l.points.some((p) => p.dn)) return l; const d = fed(l); if (!d) return l; taken.push(`${l.from} to ${l.to}: the survey does not show its diameter; DN${d}, as the lines it feeds.`); return { ...l, points: l.points.map((p) => ({ ...p, dn: d })) }; }) };
  const mat = PIPE_MATERIALS.find((x) => x.id === s.material) ?? PIPE_MATERIALS[0];
  const notes: string[] = [...taken], nodes: NetNode[] = [], pipes: Pipe[] = [], ids = new Set<string>();
  const uid = (base: string) => { let id = base, k = 2; while (ids.has(id)) id = `${base}-${k++}`; ids.add(id); return id; };
  const hw = s.hwC !== undefined;
  const pipeOf = (dn: number) => { const D = dn / 1000; return { diameter: D, material: mat.name, roughness: hw ? s.hwC! : mat.roughness, ...(s.wallMm ? { wall: s.wallMm } : {}), wavespeed: s.waveSpeed ?? Math.round(waveSpeed({ D, e: s.wallMm ? s.wallMm / 1000 : typicalWall(mat, D), E: mat.E, nu: mat.poisson, K: 2.19, rho: 998.2, restraint: 'anchoredJoints' })), pressureClass: s.classM }; };
  const total = s.lines.reduce((m, l) => m + l.points[l.points.length - 1].ch - l.points[0].ch, 0);
  // drawing: the first line runs to the right; the lines that leave its end fan out
  const place = new Map<string, { id: string; x: number; y: number }>();
  const root = s.lines[0], z0 = root.points[0].z;
  const dn0 = dnRuns(root.points, s.diameterMm)[0].dn;
  if (s.kind === 'pumped') {
    const zp = Math.min(z0, s.startLevel - 2);
    nodes.push({ id: uid('SUMP'), kind: 'reservoir', x: -0.05 * total, y: 0, elev: s.startLevel - 3, head: s.startLevel });
    nodes.push({ id: uid('PS-S'), kind: 'junction', x: -0.03 * total, y: 0, elev: zp }, { id: uid('PS-D'), kind: 'junction', x: -0.02 * total, y: 0, elev: zp });
    pipes.push({ id: 'SUCTION', from: 'SUMP', to: 'PS-S', length: 10, ...pipeOf(Math.round((dn0 * 1.25) / 50) * 50) });
    const start = uid(root.from.toUpperCase() === 'START' ? 'START' : root.from);
    nodes.push({ id: start, kind: 'junction', x: 0, y: 0, elev: z0 });
    pipes.push({ id: 'DISCHARGE', from: 'PS-D', to: start, length: +(5 + Math.abs(z0 - zp)).toFixed(1), ...pipeOf(dn0) });
    if (z0 > s.startLevel) notes.push(`The line starts ${(z0 - s.startLevel).toFixed(1)} m above the suction water level; the pumps are taken 2 m below that level.`);
    place.set(root.from, { id: start, x: 0, y: 0 });
  } else {
    const start = uid(root.from); nodes.push({ id: start, kind: 'reservoir', x: 0, y: 0, elev: z0, head: s.startLevel }); place.set(root.from, { id: start, x: 0, y: 0 });
  }
  const kids = (n: string) => s.lines.filter((l) => l.from === n);
  // a letter for each line, from the place it goes to; Arabic and other names, and a letter already taken, get the next free one
  const tags = new Map<string, string>(), free = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  for (const l of s.lines) { const own = (/[A-Za-z]/.exec(l.to.replace(/^al\s*-?/i, '')) ?? [''])[0].toUpperCase(), latin = /^[^\p{L}]*[A-Za-z]/u.test(l.to); tags.set(l.name, s.lines.length < 2 ? '' : latin && own && free.includes(own) ? own : free[0] ?? `L${tags.size + 1}`); const k = free.indexOf(tags.get(l.name)!); if (k >= 0) free.splice(k, 1); }
  const angle = new Map<string, number>([[root.name, 0]]);
  s.lines.forEach((l, li) => {
    const P = l.points, c0 = P[0].ch, cL = P[P.length - 1].ch, runs = dnRuns(P, s.diameterMm);
    const sib = kids(l.from), a0 = (() => { const par = s.lines.find((q) => q.to === l.from); const base = par ? angle.get(par.name) ?? 0 : 0; const k = sib.indexOf(l); return sib.length > 1 ? base + ((k / (sib.length - 1)) - 0.5) * -1.5 : base; })();
    angle.set(l.name, a0);
    const o = place.get(l.from)!, dir = [Math.cos(a0), Math.sin(a0)];
    const last = !kids(l.to).length;
    const xy = (ch: number) => ({ x: +(o.x + (ch - c0) * dir[0]).toFixed(1), y: +(o.y + (ch - c0) * dir[1]).toFixed(1) });
    const zAt = (ch: number) => { let i = 1; while (i < P.length - 1 && P[i].ch < ch) i++; const w = (ch - P[i - 1].ch) / Math.max(P[i].ch - P[i - 1].ch, 1e-9); return P[i - 1].z + Math.min(1, Math.max(0, w)) * (P[i].z - P[i - 1].z); };
    const tag = tags.get(l.name)!;
    // where the line is cut: air valves and changes of diameter
    const cuts: { ch: number; av?: { dn?: number } ; z: number }[] = [];
    for (const v of l.airValves) if (v.ch > c0 + 1 && v.ch < cL - 1 && !cuts.some((q) => Math.abs(q.ch - v.ch) < 1)) cuts.push({ ch: v.ch, av: { dn: v.dn }, z: v.z ?? zAt(v.ch) });
    for (const r of runs.slice(1)) { const q = cuts.find((c) => Math.abs(c.ch - r.from) < 1); if (!q) cuts.push({ ch: r.from, z: zAt(r.from) }); }
    cuts.sort((a, b) => a.ch - b.ch);
    let prev = { id: o.id, ch: c0 };
    const seg = (id: string, ch: number) => {
      const dn = (runs.find((r) => (prev.ch + ch) / 2 >= r.from && (prev.ch + ch) / 2 <= r.to) ?? runs[runs.length - 1]).dn;
      const profile = P.filter((p) => p.ch > prev.ch + 0.5 && p.ch < ch - 0.5).map((p) => ({ s: +(p.ch - prev.ch).toFixed(2), z: p.z }));
      pipes.push({ id: `${tag || 'L'}${pipes.filter((p) => new RegExp(`^${tag || 'L'}\\d+$`).test(p.id)).length + 1}`, from: prev.id, to: id, length: +(ch - prev.ch).toFixed(2), ...pipeOf(dn), ...(profile.length ? { profile } : {}) });
      prev = { id, ch };
    };
    for (const c of cuts) {
      const id = uid(`${c.av ? 'AV ' : ''}${tag}${tag ? ' ' : ''}${formatStation(c.ch)}`), d = (c.av?.dn ?? s.airValveDn ?? DEFAULT_AV) / 1000;
      nodes.push({ id, kind: 'junction', ...xy(c.ch), elev: +c.z.toFixed(3), ...(c.av ? { airValve: { inDiameter: d, outDiameter: d, type: 'double' as const } } : {}) });
      seg(id, c.ch);
    }
    const zEnd = P[P.length - 1].z;
    if (!last) { const id = uid(l.to); nodes.push({ id, kind: 'junction', ...xy(cL), elev: zEnd }); seg(id, cL); place.set(l.to, { id, ...xy(cL) }); }
    else {
      // the end: the pipe rises to the inlet of its tank and discharges there, above the water
      const lv = s.endLevels[l.to] ?? zEnd + 2, rise = Math.abs(lv - zEnd), base = uid(`${tag || 'END'}${tag ? '-END' : ''}`), tank = uid(/tank|reservoir|خزان/i.test(l.to) ? l.to : `${l.to} tank`);
      nodes.push({ id: base, kind: 'junction', ...xy(cL), elev: zEnd }); seg(base, cL);
      nodes.push({ id: tank, kind: 'reservoir', ...xy(cL + 0.02 * total), elev: +(lv - 3).toFixed(3), head: +(lv - 1).toFixed(3), topInlet: lv });
      const dn = runs[runs.length - 1].dn;
      pipes.push({ id: `${tag || 'L'}-RISER`, from: base, to: tank, length: +(rise + 5).toFixed(2), ...pipeOf(dn), profile: rise > 1 ? [{ s: 5, z: zEnd }] : undefined });
      place.set(l.to, { id: tank, ...xy(cL) });
    }
    notes.push(`${l.from} to ${l.to}: ${((cL - c0) / 1000).toFixed(2)} km, ${runs.map((r) => `DN${r.dn}${runs.length > 1 ? ` from ${formatStation(r.from)}` : ''}`).join(', ')}, ${P.length} survey points${l.airValves.length ? `, ${l.airValves.length} air valves` : ''}`);
    for (const r of runs) if (r.slip) notes.push(`${l.from} to ${l.to}: ${r.slip}. DN${r.dn} is used from the start; check the drawing.`);
    void li;
  });
  const net: Network = { name: s.name, nodes, pipes, pumps: [], valves: [], event: { kind: 'none', targets: [], start: 1 }, settings: { ...defaultSettings(), friction: hw ? 'HW' : 'DW' } };
  if (s.kind === 'pumped') {
    const q = s.dutyLps / Math.max(1, s.pumps);
    const curve: [number, number][] = s.curve ? s.curve.map(([a, b]) => [a / 1000, b]) : dutyCurve(q / 1000, s.dutyHead ?? 60);
    const P = (9.80665 * 998 * (q / 1000) * (s.dutyHead ?? curve[1][1])) / 0.75 / 1000;
    // Thorley: pump and motor inertia from power and speed
    const N = s.speedRpm / 1000, J = s.inertia ?? +(0.03768 * (P / N ** 3) ** 0.9556 + 0.0043 * (P / N) ** 1.48).toFixed(2);
    for (let k = 1; k <= Math.max(1, s.pumps); k++) net.pumps.push({ id: `PU-${k}`, from: 'PS-S', to: 'PS-D', curve, efficiency: 0.77, speed: s.speedRpm, inertia: J, checkValve: true, on: true });
    net.event = { kind: 'pumpTrip', targets: net.pumps.map((p) => p.id), start: 1 };
    if (!s.dutyHead && !s.curve) {
      // no pump data: the duty head that gives the flow
      let lo = 1, hi = 600;
      for (let i = 0; i < 40; i++) { const H = (lo + hi) / 2; const t = { ...net, pumps: net.pumps.map((p) => ({ ...p, curve: dutyCurve(q / 1000, H) })) }; const f = net.pumps.reduce((a, p) => a + (solveSteady(t).flows.get(p.id) ?? 0), 0); if (f < s.dutyLps / 1000) lo = H; else hi = H; }
      net.pumps = net.pumps.map((p) => ({ ...p, curve: dutyCurve(q / 1000, +((lo + hi) / 2).toFixed(1)) })); notes.push(`Pump head ${((lo + hi) / 2).toFixed(1)} m: the head that gives the design flow.`);
    }
  }
  const longest = Math.max(...pathLengths(net)), a = pipeOf(dn0).wavespeed;
  net.settings.duration = Math.min(600, Math.max(120, Math.ceil(((6 * longest) / a + 60) / 10) * 10));
  return { net, notes };
}

function pathLengths(net: Network): number[] {
  const d = new Map([[net.pipes[0]?.from ?? '', 0]]), q = [...d.keys()];
  while (q.length) { const n = q.shift()!; for (const l of [...net.pipes, ...net.pumps]) { const o = l.from === n ? l.to : l.to === n ? l.from : null; if (o && !d.has(o)) { d.set(o, d.get(n)! + ('length' in l ? l.length : 0)); q.push(o); } } }
  return [...d.values()];
}
