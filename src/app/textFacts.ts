// Facts read from the text of a data sheet or a report by rules, without AI: pump duty, shut-off head, speed, inertia,
// pipe class, material, wall, roughness, air valve size. Each keeps the page it came from.
import type { EvType, Evidence, IntakeDoc, TextItem } from './intake';

/** The text of a page as lines, columns kept apart: items on one height, left to right, a wide gap as " | ". */
export function pageLines(items: TextItem[]): string[] {
  const rows: { y: number; it: TextItem[] }[] = [];
  for (const t of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const r = rows.find((q) => Math.abs(q.y - t.y) < 0.004);
    if (r) r.it.push(t); else rows.push({ y: t.y, it: [t] });
  }
  return rows.map((r) => { const s = r.it.sort((a, b) => a.x - b.x); return s.map((t, i) => (i && t.x - (s[i - 1].x + s[i - 1].w) > 0.02 ? ` | ${t.s}` : i ? ` ${t.s}` : t.s)).join(''); });
}

const n = (s: string) => Number(s.replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
const flowLps = (v: number, u: string) => (/h/i.test(u) ? v / 3.6 : /m/i.test(u) && !/gpm/i.test(u) ? v * 1000 : /gpm/i.test(u) ? v * 0.0630902 : v);
const FU = '(m³\\/h|m3\\/h(?:r)?|m\\^3\\/h|l\\/s|lps|m³\\/s|m3\\/s|gpm)';

export function textFacts(doc: IntakeDoc, newId: () => string): Evidence[] {
  const pages = doc.kind === 'text' ? [{ n: 1, lines: (doc.text ?? '').split(/\r?\n/) }] : doc.pages.map((p) => ({ n: p.n, lines: p.text ? pageLines(p.text) : [] }));
  const out: Evidence[] = [], seen = new Set<string>();
  const add = (page: number, type: EvType, key: string, value: number | string, label: string, confidence: number) => {
    if (typeof value === 'number' && !(Number.isFinite(value) && value > 0)) return;
    if (seen.has(`${type}.${key}`)) return; // the first statement counts
    seen.add(`${type}.${key}`);
    out.push({ id: newId(), type, label, values: { [key]: value }, source: { doc: doc.id, page, how: 'table' }, confidence, status: 'proposed' });
  };
  // the words around decide whose number it is
  const isPump = pages.some((p) => p.lines.some((l) => /shut-?\s*off head|impeller|NPSH|developed head|manometric/i.test(l)));
  for (const { n: pg, lines } of pages) for (const [li, raw] of lines.entries()) for (const cell of [raw.replace(/ \| /g, ' '), ...(raw.length < 120 && !raw.includes(' | ') ? [`${raw} ${lines[li + 1] ?? ''}`] : []), ...raw.split(' | ').reduce<string[]>((a, c, i, all) => { if (i) a.push(`${all[i - 1]} ${c}`); return a; }, [])]) {
    const l = cell.replace(/\s+/g, ' ');
    let m: RegExpExecArray | null;
    if (isPump) {
      if ((m = new RegExp(`(?:actual|rated|duty|design|requested) flow(?: rate)?(?: for single pump)?\\D{0,24}([\\d.,]+) ?${FU}`, 'i').exec(l)) || (m = new RegExp(`(?:capacity|flow rate)\\D{0,12}([\\d.,]+) ?${FU}`, 'i').exec(l))) add(pg, 'pump', 'duty_flow_lps', +flowLps(n(m[1]), m[2]).toFixed(3), `Pump duty flow ${m[1]} ${m[2]}`, 0.9);
      if ((m = /actual (?:developed |total |manometric )?head\D{0,24}([\d.,]+) ?m\b/i.exec(l)) || (m = /(?:rated|duty|design|requested|total dynamic|differential) (?:developed |total |manometric )?head(?: for single pump)?\D{0,24}([\d.,]+) ?m\b/i.exec(l))) add(pg, 'pump', 'duty_head_m', n(m[1]), `Pump duty head ${m[1]} m`, 0.9);
      if ((m = /shut-?\s?off head\D{0,24}([\d.,]+) ?m\b/i.exec(l))) add(pg, 'pump', 'shutoff_head_m', n(m[1]), `Shut-off head ${m[1]} m`, 0.9);
      if ((m = new RegExp(`max\\.? allow\\.? flow(?: rate)?\\D{0,24}([\\d.,]+) ?${FU}`, 'i').exec(l))) add(pg, 'pump', 'max_flow_lps', +flowLps(n(m[1]), m[2]).toFixed(3), `Largest allowed flow ${m[1]} ${m[2]}`, 0.9);
      if ((m = /(?:speed(?: of rotation)?|rotation speed)\D{0,24}(\d{3,4}) ?(?:rpm|1\/min|min-1)/i.exec(l))) add(pg, 'pump', 'speed_rpm', n(m[1]), `Speed ${m[1]} rpm`, 0.9);
      if ((m = /(?:moment of )?inertia\D{0,30}([\d.,]+) ?kg/i.exec(l))) add(pg, 'pump', 'inertia_kgm2', n(m[1]), `Inertia ${m[1]} kg·m²`, 0.85);
    }
    if ((m = /(\d+) total,? (?:and )?(\d+) duty/i.exec(l))) add(pg, 'pump', 'count', n(m[2]), `${m[2]} duty of ${m[1]} pumps`, 0.85);
    if ((m = /hazen[-– ]?williams.{0,90}?\b(1[0-5]\d|[89]\d)\b/i.exec(l)) || (m = /\bHW ?C ?= ?(\d{2,3})/i.exec(l))) add(pg, 'pipe', 'hw_c', n(m[1]), `Hazen–Williams C ${m[1]}`, 0.8);
    if ((m = /wall thickness\D{0,12}(\d+(?:[.,]\d+)?) ?mm/i.exec(l))) add(pg, 'pipe', 'wall_mm', n(m[1]), `Wall ${m[1]} mm`, 0.8);
    if (!isPump || /pipe/i.test(l)) {
      if ((m = /\bPN ?(\d{1,2})\b/.exec(l)) && /pipe|class|main|line/i.test(l)) add(pg, 'pipe', 'class_bar', n(m[1]), `PN${m[1]}`, 0.8);
      if (/ductile iron|\bDI pipe/i.test(l)) add(pg, 'pipe', 'material', 'Ductile iron', 'Ductile iron', 0.8);
      else if (/\bHDPE\b|PE ?100/i.test(l) && /pipe/i.test(l)) add(pg, 'pipe', 'material', 'PE100', 'PE100', 0.7);
      else if (/\bGRP\b|glass.?reinforced/i.test(l) && /pipe/i.test(l)) add(pg, 'pipe', 'material', 'GRP', 'GRP', 0.7);
    }
    if ((m = /air valve.{0,60}?(?:orifice )?(?:diameter|size)\D{0,6}(\d{2,3}) ?mm/i.exec(l))) add(pg, 'airValve', 'diameter_mm', n(m[1]), `Air valve orifice ${m[1]} mm`, 0.75);
  }
  // the settings table of a dipping-tube tank in a report
  for (const [at, { n: pg, lines: own }] of pages.entries()) {
    if (!own.some((l) => /(?:tank|vessel) volume/i.test(l)) || !own.some((l) => /dipping[- ]?tube/i.test(l))) continue;
    const lines = [...own, ...(pages[at + 1]?.lines ?? [])]; // a table may run on to the next page
    const v: Record<string, number> = {}, take = (k: string, re: RegExp, f = 1) => { for (const [i, l] of lines.entries()) { const m = re.exec(l.replace(/ \| /g, ' ').replace(/\s+/g, ' ')) ?? (l.length < 90 ? re.exec(`${l} ${lines[i + 1] ?? ''}`.replace(/ \| /g, ' ').replace(/\s+/g, ' ')) : null); if (m && v[k] === undefined && Number.isFinite(n(m[1]))) v[k] = +(n(m[1]) * f).toFixed(4); } };
    take('volume_m3', /(?:tank|vessel) volume\D{0,8}([\d.,]+) ?m[\d³]?/i); take('gas_m3', /initial (?:gas|air) volume\D{0,8}([\d.,]+) ?m[\d³]?/i); // a raised 3 stands on a line of its own
    take('tank_diameter_m', /(?:tank|vessel) diameter\D{0,8}([\d.,]+) ?m\b/i); take('tube_length_m', /tube length\D{0,8}([\d.,]+) ?m\b/i); take('tube_diameter_m', /tube diameter\D{0,8}([\d.,]+) ?mm/i, 0.001);
    take('tube_top_m', /top of (?:the )?dipping tube\D{0,20}([\d.,]+) ?m\b/i); take('tube_end_m', /bottom of (?:the )?dipping tube\D{0,20}([\d.,]+) ?m\b/i); take('bottom_m', /tank elevations?\D{0,6}([\d.,]+) ?m\b/i);
    take('conn_diameter_m', /pipe connecting (?:the )?(?:tank|vessel)\D{0,20}(\d+) ?mm/i, 0.001);
    if (v.volume_m3 && (v.tube_length_m || v.tube_top_m) && !seen.has('tank')) { seen.add('tank'); out.push({ id: newId(), type: 'note', label: `Dipping-tube tank ${v.volume_m3.toFixed(2)} m³ (proposed design)`, values: { device: 'dippingTube', ...v }, source: { doc: doc.id, page: pg, how: 'table' }, confidence: 0.85, status: 'proposed' }); }
  }
  return out;
}
