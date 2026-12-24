// Survey stations as people write them: 4+650, 0-180 (before zero), CH 1+200.5, KM 12+340, or plain metres.
const PLUS = /^(?:ch(?:ainage)?|km|sta(?:tion)?|st)?[\s.:]*([-−–]?)\s*(\d+)\s*\+\s*(\d{1,3}(?:[.,]\d+)?)(\s*[-−–])?$/i; // "0+050 -": the sign of an Arabic drawing, 50 m before zero
const MINUS = /^(?:ch(?:ainage)?|km|sta(?:tion)?|st)?[\s.:]*(\d+)\s*[-−–]\s*(\d{2,3}(?:[.,]\d+)?)$/i;
const dec = (s: string) => Number(s.replace(',', '.'));

/** A station in metres, or null when the text is not one. "0-180" is 180 m before zero: read so only when the list it
 *  comes from is written in stations (`inStations`), because "1-250" can also be a pipe number. */
export function parseStation(v: unknown, inStations = false): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = PLUS.exec(s);
  if (m) return (m[1] || m[4] ? -1 : 1) * (Number(m[2]) * 1000 + dec(m[3]));
  if (inStations && (m = MINUS.exec(s))) return -(Number(m[1]) * 1000 + dec(m[2]));
  const n = Number(s.replace(/,(?=\d{3}(\D|$))/g, ''));
  return Number.isFinite(n) && s !== '' ? n : null;
}
export const isStation = (v: unknown) => typeof v === 'string' && PLUS.test(v.trim());
/** A list written in stations: at least a third of its filled cells look like 1+250. */
export const inStations = (vals: unknown[]) => { const f = vals.filter((v) => v !== null && v !== undefined && String(v).trim() !== ''); return f.length > 0 && f.filter(isStation).length >= f.length / 3; };

export const formatStation = (m: number) => { const a = Math.abs(m), km = Math.floor(a / 1000 + 1e-9), r = a - km * 1000; return `${km}${m < 0 ? '-' : '+'}${r.toFixed(Math.abs(r - Math.round(r)) < 0.05 ? 0 : 1).padStart(Math.abs(r - Math.round(r)) < 0.05 ? 3 : 5, '0')}`; };

/** Valve chambers noted in the remarks of a survey ("1+825 Air valve Invert Level 650.626"). */
export function remark(text: string): { kind: 'airValve' | 'washout'; station?: number; level?: number } | null {
  const s = text.replace(/\s+/g, ' ');
  const air = /\bair\s*(?:release\s*)?valve|\bA\.?R?\.?V\b|محبس هواء|صمام هواء/i.test(s), wash = /wash\s*-?\s*(?:out|valve)|scour|\bW\.?O\b|غسيل/i.test(s);
  if (!air && !wash) return null;
  const st = /(\d+\s*\+\s*\d{3}(?:\.\d+)?)/.exec(s), lv = /level\D{0,6}(\d{1,4}\.\d+)/i.exec(s);
  return { kind: air ? 'airValve' : 'washout', ...(st ? { station: parseStation(st[1].replace(/\s/g, ''))! } : {}), ...(lv ? { level: Number(lv[1]) } : {}) };
}
