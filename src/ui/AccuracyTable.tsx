// Accuracy of the surge run, chosen from what each level means for this model: time step, change of the wave speeds,
// calculation points and computing time. The automatic level proves its answer with half the time step.
import { useMemo, useState } from 'react';
import { levelOf, previewLevels, TARGET, TIME, type AccuracyLevel } from '../engine/accuracy';
import type { TransientResult } from '../engine/transient';
import type { Network, Settings } from '../engine/types';
import { tr } from '../app/i18n';

const NAME: Record<AccuracyLevel, string> = { auto: 'Best accuracy (recommended)', quick: 'Quick', standard: 'Standard', high: 'High', exact: 'Exact geometry', custom: 'Custom' };
const WHAT: Record<AccuracyLevel, string> = {
  auto: 'Halves the time step until the pressures stop moving all along the pipes, and says how far they can still be out. Where water boils it shows the worst of the three finest runs. Takes the longest.',
  quick: 'Wave speeds may change by up to 2 %. For first ideas.',
  standard: 'Wave speeds within 0.5 %. Survey points are joined and very short pipes simplified.',
  high: 'Half the time step, wave speeds within 0.1 %.',
  exact: 'No wave speed is changed and no survey points are joined. Short pipes can make it slow.',
  custom: 'Your own time step and limits, below.',
};
export const secs = (s: number) => (s < 1 ? '< 1 s' : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const pc = (x: number) => (x * 100 < 0.005 ? '0' : (x * 100).toFixed(2));

export function AccuracyTable({ net, result, set }: { net: Network; result: TransientResult | null; set: (p: Partial<Settings>) => void }) {
  const s = net.settings, level = levelOf(s), [more, setMore] = useState(level === 'custom');
  // the speed of this computer on this model, from its last run
  const rows = useMemo(() => {
    const last = result?.accuracy?.rows[0], T = Math.max(s.duration, result?.settle?.watch?.at ?? result?.settle?.duration ?? 0, 60);
    const rate = last && last.ms > 50 ? (last.points * ((result?.settle?.watch?.at ?? T) / last.dt)) / last.ms : 2000;
    try { return previewLevels(net, T, rate); } catch { return []; }
  }, [net, result, s.duration]);
  const std = rows.find((r) => r.level === 'standard'), list: AccuracyLevel[] = ['auto', 'quick', 'standard', 'high', 'exact', 'custom'];
  const pick = (l: AccuracyLevel) => { set({ accuracy: l }); if (l === 'custom') setMore(true); };
  return (
    <>
      <table className="grid acc-t"><thead><tr><th /><th>{tr('Level')}</th><th className="num">{tr('Time step')} (s)</th><th className="num">{tr('Points')}</th><th className="num" title={tr('Change of the wave speeds to fit the time step: largest, mean, root mean square')}>{tr('Wave speed change')} %<small>{tr('max / mean / RMS')}</small></th><th className="num">{tr('Computing time')}</th></tr></thead>
        <tbody>{list.map((l) => { const r = rows.find((q) => q.level === l) ?? (l === 'auto' ? std : undefined); return (
          <tr key={l} className={level === l ? 'on' : ''} onClick={() => pick(l)}>
            <td><input type="radio" name="accuracy" aria-label={NAME[l]} checked={level === l} onChange={() => pick(l)} /></td>
            <td><b>{tr(NAME[l])}</b><small>{tr(WHAT[l])}</small></td>
            <td className="num">{r ? (l === 'auto' ? `${r.grid.dt.toPrecision(2)} → ${(r.grid.dt / 2).toPrecision(2)} …` : r.grid.dt.toPrecision(3)) : '–'}</td>
            <td className="num">{r ? r.grid.points.toLocaleString() : '–'}{r && r.grid.rigid + r.grid.rounded > 0 && l !== 'auto' ? <small>{r.grid.rigid + r.grid.rounded} {tr(r.grid.rigid + r.grid.rounded === 1 ? 'short pipe simplified' : 'short pipes simplified')}</small> : null}</td>
            <td className="num">{r ? `${pc(r.grid.adjust.max)} / ${pc(r.grid.adjust.mean)} / ${pc(r.grid.adjust.rms)}` : '–'}</td>
            <td className="num">{r ? (l === 'auto' ? `${secs(r.seconds * 2)} – ${secs(Math.max(r.seconds * 4, Math.min((s.accuracyTime ?? TIME) + r.seconds, r.seconds * 1400)))}` : secs(r.seconds)) : '–'}</td>
          </tr>); })}</tbody></table>
      {result?.accuracy && result.accuracy.rows.length > 1 && (
        <div className="acc-last"><b>{tr('Last run')}</b>
          <table className="grid"><thead><tr><th className="num">{tr('Time step')} (s)</th><th className="num">{tr('Highest')} (m)</th><th className="num">{tr('Lowest')} (m)</th><th className="num">{tr('Computing time')}</th></tr></thead><tbody>{result.accuracy.rows.map((q) => <tr key={q.dt}><td className="num">{q.dt.toPrecision(3)}</td><td className="num">{q.high.toFixed(1)}</td><td className="num">{q.low.toFixed(1)}</td><td className="num">{secs(q.ms / 1000)}</td></tr>)}</tbody></table>
        </div>)}
      {level === 'auto' && <div className="grid2" style={{ marginTop: 10 }}>
        <label className="field"><span>{tr('Stop when half the time step changes the extremes by less than')} <em className="unit">m</em></span><input type="number" step="0.1" min={0.1} value={s.accuracyTarget ?? TARGET} onChange={(e) => set({ accuracyTarget: Math.max(0.05, Number(e.target.value) || TARGET) })} /></label>
        <label className="field"><span>{tr('Computing time it may use')} <em className="unit">s</em></span><input type="number" step="10" min={1} value={s.accuracyTime ?? TIME} onChange={(e) => set({ accuracyTime: Math.max(1, Number(e.target.value) || TIME) })} /></label>
      </div>}
      <details className="acc-more" open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)}><summary className="small">{tr('Own limits and cavity model')}</summary>
        <div className="grid2">
          <label className="field"><span>{tr('Largest time step')} <em className="unit">s</em></span><input type="number" step="0.001" value={s.timeStep ?? ''} placeholder={std ? std.grid.dt.toPrecision(3) : ''} onChange={(e) => { const v = Number(e.target.value); set({ timeStep: v > 0 ? v : undefined, accuracy: 'custom' }); }} /></label>
          <label className="field"><span>{tr('Largest wave-speed adjustment')} <em className="unit">%</em></span><input type="number" step="0.1" value={+(s.maxAdjust * 100).toFixed(3)} onChange={(e) => set({ maxAdjust: (Number(e.target.value) || 0.5) / 100, accuracy: 'custom' })} /></label>
          <label className="field"><span>{tr('Computational reach budget')}</span><input type="number" step="1000" value={s.maxReaches} onChange={(e) => set({ maxReaches: Number(e.target.value) || 60000, accuracy: 'custom' })} /></label>
          <label className="field"><span>{tr('Rigid-column limit')} (0 = {tr('automatic')}) <em className="unit">s</em></span><input type="number" step="0.005" value={s.rigidTravel} onChange={(e) => set({ rigidTravel: Number(e.target.value) || 0 })} /></label>
          <label className="field"><span>{tr('Free gas fraction (cavity model)')}</span><input type="number" step="any" value={s.gasFraction} onChange={(e) => set({ gasFraction: Number(e.target.value) || 1e-7 })} /></label>
        </div>
        <p className="hint">{tr('Pipe lengths are never changed; only wave speeds are, within the limit. Pipes too short to carry a wave at the time step become rigid water columns. Column separation uses the discrete gas cavity model; 1e-7 is the research-recommended free gas fraction.')}</p>
      </details>
    </>
  );
}

export function RunLength({ s, set, result }: { s: Settings; set: (p: Partial<Settings>) => void; result: TransientResult | null }) {
  const fixed = s.runLength === 'fixed', w = result?.settle?.watch;
  return (
    <div className="run-len">
      <div className="grid2">
        <label className="field"><span>{tr('Run length')}</span>
          <select value={fixed ? 'fixed' : 'auto'} onChange={(e) => set({ runLength: e.target.value === 'fixed' ? 'fixed' : undefined })}>
            <option value="auto">{tr('Automatic: until nothing more can change the answer')}</option>
            <option value="fixed">{tr('Fixed')}</option>
          </select></label>
        <label className="field"><span>{fixed ? tr('Simulation time') : tr('At least')} <em className="unit">s</em></span><input type="number" aria-label="Simulation time" value={s.duration} onChange={(e) => set({ duration: Math.max(Number(e.target.value) || 1, 0.1) })} /></label>
        {!fixed && <label className="field"><span>{tr('At most')} <em className="unit">s</em></span><input type="number" step={600} value={s.maxDuration ?? 3600} onChange={(e) => set({ maxDuration: Math.max(Number(e.target.value) || 3600, 10) })} /></label>}
      </div>
      <p className="hint">{fixed ? tr('The run stops at this time. The checks say if that was too early.') : tr('The run watches every point of every pipe and stops only when the operations have ended, the extremes no longer change, vessels and tanks have swung out and back, no vapour cavity or air pocket is left that could still strike, and no tank is about to run dry or overflow.')}{w && !fixed ? ` ${tr('Last run')}: ${Math.round(w.at)} s, ${tr('extremes last changed at')} ${Math.round(w.calm)} s.` : ''}</p>
    </div>
  );
}
