// Unit costs used to rank the protection options.
import { DEFAULT_RATES, type Rates } from '../app/autopilot/rates';
import { tr } from '../app/i18n';

const RATE_FIELDS: [keyof Rates, string, string][] = [
  ['dipTankFixed', 'Dipping-tube tank, fixed', 'per tank'], ['dipTankPerM3', 'Dipping-tube tank, size', '× V^0.8 (m³)'],
  ['vesselFixed', 'Air vessel, fixed', 'per vessel'], ['vesselPerM3', 'Air vessel, size', '× V^0.8 (m³)'],
  ['airValveFixed', 'Air valve, fixed', 'each'], ['airValvePerMm', 'Air valve, size', 'per mm of orifice'], ['antiSlamFactor', 'Anti-slam (three-stage)', '× air valve'],
  ['feedTankFixed', 'Feed tank, fixed', 'each'], ['feedTankPerM3', 'Feed tank, size', 'per m³'],
  ['flywheelFixed', 'Flywheel, fixed', 'per pump'], ['flywheelPerKgm2', 'Flywheel, inertia', 'per kg·m² added'],
  ['pipeClassPerMmPerM', 'Stronger pipe', 'per mm per m per class step'], ['slowerClosure', 'Slower closure', 'per valve'],
];

export function RatesEditor({ rates, setRates }: { rates: Rates; setRates: (r: Rates) => void }) {
  return (
    <div className="ap-rate-grid">
      <label className="field"><span>{tr('Currency')}</span><input value={rates.currency} onChange={(e) => setRates({ ...rates, currency: e.target.value.toUpperCase().slice(0, 4) })} /></label>
      {RATE_FIELDS.map(([k, l, u]) => (
        <label key={k} className="field"><span>{tr(l)} <i className="muted small">{tr(u)}</i></span>
          <input type="number" min={0} step="any" value={rates[k] as number} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) setRates({ ...rates, [k]: v }); }} /></label>
      ))}
      <button className="btn ghost small" onClick={() => setRates({ ...DEFAULT_RATES, currency: rates.currency })}>{tr('Default rates')}</button>
    </div>
  );
}
