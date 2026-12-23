// Unit rates for costing the protection options (kept apart so the app shell can hold defaults without the engine).
/** Installed-cost unit rates (indicative; set your own per project or region). */
export interface Rates {
  currency: string;
  /** Air vessel: fixed + per m³^0.8 (vessel, compressor, foundation, connection). */
  vesselFixed: number; vesselPerM3: number;
  /** Dipping-tube tank (no compressor): fixed + per m³^0.8. */
  dipTankFixed: number; dipTankPerM3: number;
  /** Air valve: fixed + per mm of large orifice; anti-slam (three-stage) multiplier. */
  airValveFixed: number; airValvePerMm: number; antiSlamFactor: number;
  /** One-way feed tank: fixed + per m³. */
  feedTankFixed: number; feedTankPerM3: number;
  /** Flywheel added to a pump: fixed per pump + per kg·m² added. */
  flywheelFixed: number; flywheelPerKgm2: number;
  /** Stronger pipe: per metre, per mm of diameter, per class step (PN6 → PN10 → PN16 …). */
  pipeClassPerMmPerM: number;
  /** Slower valve or gate closure (actuator, governor or procedure change), per valve. */
  slowerClosure: number;
}
export const DEFAULT_RATES: Rates = {
  currency: 'USD',
  vesselFixed: 30000, vesselPerM3: 9000,
  dipTankFixed: 15000, dipTankPerM3: 7000,
  airValveFixed: 1200, airValvePerMm: 25, antiSlamFactor: 1.3,
  feedTankFixed: 20000, feedTankPerM3: 3000,
  flywheelFixed: 8000, flywheelPerKgm2: 15,
  pipeClassPerMmPerM: 0.4,
  slowerClosure: 3000,
};

