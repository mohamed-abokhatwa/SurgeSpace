// The calculation sheet of a dipping-tube tank: volumes, levels, the air it traps when it fills, and the lowest pressure
// that air reaches just before the tube lets outside air in. The engine, the editor, the report and the automatic
// sizing all use these numbers.
import { dipChamber, dippingTubeGas, vesselGeometry, waterDepthOf, waterVolumeAt } from './devices';
import { barometricHead, type Settings, type SurgeVessel } from './types';

export interface DipSheet {
  /** Inside diameter and height of the tank, m. */
  D: number; H: number;
  /** Whole tank and the space around the tube (compression chamber), m³. */
  volume: number; chamber: number;
  /** Levels, m. */
  bottom: number; top: number; tubeEnd: number;
  /** Atmospheric pressure at the site, m of water. */
  atm: number;
  /** Air at the start of the surge, m³, and whether it was given by the user. */
  gas0?: number; gasGiven: boolean;
  /** What the air trapped at filling would be at this pressure, m³ (also when another value was given). */
  gasCalc?: number;
  /** Water level at the start, m. */
  level0?: number;
  /** Water that leaves before outside air can enter, m³, and the water below the tube end that then feeds the line. */
  before?: number; below: number;
  /** Lowest pressure of the trapped air, just before the tube is uncovered, m gauge. */
  sag?: number;
  notes: string[];
}

/** `head`: hydraulic grade line at the tank before the surge, m (left out until it is known). */
export function dipSheet(v: SurgeVessel, nodeElev: number, settings: Pick<Settings, 'siteElevation' | 'fluid'>, head?: number): DipSheet {
  const g = vesselGeometry(v), tube = v.dipTube ?? { length: 0, diameter: 0 }, bottom = v.bottomElev ?? nodeElev, notes: string[] = [];
  const atm = settings.siteElevation || settings.fluid ? barometricHead(settings.siteElevation ?? 0, settings.fluid?.density ?? 998.2) : 10.33;
  const chamber = dipChamber(g, tube), below = waterVolumeAt(g, Math.max(g.height - tube.length, 0));
  const out: DipSheet = { D: g.D, H: g.height, volume: v.volume, chamber, bottom, top: bottom + g.height, tubeEnd: bottom + g.height - Math.min(tube.length, g.height), atm, gasGiven: v.gasInput === 'volume', below, notes };
  if (tube.length >= g.height) notes.push('The tube reaches the bottom of the tank: shorten it, or the tank runs empty as soon as air enters.');
  if (tube.diameter >= 0.5 * g.D) notes.push('The tube takes up most of the tank: check its diameter.');
  if (head === undefined || !Number.isFinite(head)) return out;
  const abs = (Vg: number) => head - (bottom + waterDepthOf(g, v.volume - Vg)) + atm;
  if (head < out.top) { notes.push('The hydraulic grade line is below the top of the tank: it would not fill, so there is no air cushion. Lower the tank.'); }
  const calc = dippingTubeGas(v.volume, chamber, abs, atm), gas0 = out.gasGiven ? Math.min(Math.max(v.gasVolume, 1e-6), v.volume) : calc;
  out.gasCalc = calc; out.gas0 = gas0; out.level0 = bottom + waterDepthOf(g, v.volume - gas0); out.before = Math.max(chamber - gas0, 0);
  if (gas0 < chamber) out.sag = abs(gas0) * (gas0 / chamber) ** v.n - atm;
  if (out.gasGiven && Math.abs(gas0 - calc) > 0.25 * calc) notes.push(`The given air volume (${gas0.toFixed(3)} m³) differs from what the tank traps when it fills (${calc.toFixed(3)} m³). A compressor would be needed to keep it.`);
  return out;
}

export interface DipRow { what: string; how: string; value?: number; unit: 'm³' | 'm' | 'level' | 'pressure'; digits: number }
/** The calculation sheet as rows, for the reports and the results workbook. */
export function dipRows(v: SurgeVessel, nodeElev: number, settings: Pick<Settings, 'siteElevation' | 'fluid'>, head?: number): DipRow[] {
  const s = dipSheet(v, nodeElev, settings, head), t = v.dipTube!;
  return [
    { what: 'Tank diameter D', how: 'given', value: s.D, unit: 'm', digits: 2 }, { what: 'Tank height H', how: 'given', value: s.H, unit: 'm', digits: 2 },
    { what: 'Bottom level', how: 'given', value: s.bottom, unit: 'level', digits: 2 }, { what: 'Top level', how: 'bottom + H', value: s.top, unit: 'level', digits: 2 },
    { what: 'Tube length L', how: 'given', value: t.length, unit: 'm', digits: 2 }, { what: 'Tube diameter d', how: 'given', value: t.diameter, unit: 'm', digits: 3 },
    { what: 'Tank volume', how: 'π/4 · D² · H', value: s.volume, unit: 'm³', digits: 2 }, { what: 'Compression chamber', how: 'π/4 · (D² − d²) · L', value: s.chamber, unit: 'm³', digits: 3 },
    { what: 'Tube end level', how: 'top − L', value: s.tubeEnd, unit: 'level', digits: 2 }, { what: 'Hydraulic grade line before the surge', how: 'from the model', value: head, unit: 'level', digits: 2 },
    { what: 'Atmospheric pressure', how: settings.siteElevation ? `site at ${Math.round(settings.siteElevation)} m` : 'sea level', value: s.atm, unit: 'm', digits: 2 },
    { what: 'Air at the start', how: s.gasGiven ? 'given' : 'chamber · atmospheric / (line pressure above the water + atmospheric)', value: s.gas0, unit: 'm³', digits: 3 },
    { what: 'Water level at the start', how: 'from the air volume', value: s.level0, unit: 'level', digits: 2 },
    { what: 'Water out before outside air enters', how: 'chamber − air at the start', value: s.before, unit: 'm³', digits: 2 },
    { what: 'Water below the tube, left to feed the line', how: 'tank below the tube end', value: s.below, unit: 'm³', digits: 2 },
    { what: 'Lowest pressure of the trapped air', how: `just before the tube is uncovered (n = ${v.n})`, value: s.sag, unit: 'pressure', digits: 1 },
  ];
}
