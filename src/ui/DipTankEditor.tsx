// Dipping-tube tank: the inputs an engineer has (diameter, levels, tube), a drawing to scale, and the calculation sheet
// that follows from them. "Size it for me" runs the surge for combinations of volume and tube length.
import { createContext, useContext, useMemo, useState } from 'react';
import { dipSheet } from '../engine/dipping';
import { solveSteady } from '../engine/steady';
import type { TransientResult } from '../engine/transient';
import type { NetNode, Network, SurgeVessel } from '../engine/types';
import type { DipLimits, DipSizing } from '../app/dipTank';
import { tr } from '../app/i18n';
import { fmtQ, useUnits } from '../app/units';
import { Num } from './DeviceEditors';

export interface DipCtx { net: Network; result: TransientResult | null; busy: boolean; locked: boolean; size: (node: string, limits: DipLimits) => Promise<DipSizing | null> }
export const DipContext = createContext<DipCtx | null>(null);

type SetNode = (id: string, f: (n: NetNode) => NetNode) => void;

export function DipTankEditor({ n, setNode }: { n: NetNode; setNode: SetNode }) {
  const units = useUnits(), ctx = useContext(DipContext), v = n.vessel!, tube = v.dipTube!;
  const set = (p: Partial<SurgeVessel>) => setNode(n.id, (x) => ({ ...x, vessel: { ...x.vessel!, ...p } }));
  const setTube = (p: Partial<typeof tube>) => set({ dipTube: { ...tube, ...p } });
  // the pressure at the tank before the surge comes from the model itself
  const net = ctx?.net, head = useMemo(() => { if (!net || net.pipes.length > 2000) return ctx?.result?.steady.heads[n.id]; try { return solveSteady(net).heads.get(n.id); } catch { return undefined; } }, [net, n.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = dipSheet(v, n.elev, net?.settings ?? {}, head);
  const [lim, setLim] = useState<DipLimits>({}), [out, setOut] = useState<DipSizing | null>(null);
  const q = (x: number, d = 2) => fmtQ(x, 'elevation', d, units), vol = (x: number, d = 2) => fmtQ(x, 'volume', d, units), pr = (x: number) => fmtQ(x, 'pressureHead', 1, units).replace('-', '−');
  /** Another diameter or height gives another volume; the engine keeps the volume. */
  const size = (D: number, H: number) => set({ shape: 'vertical', diameter: D, volume: +((Math.PI / 4) * D * D * H).toFixed(4) });
  const last = ctx?.result?.vessels[n.id], pMin = last && ctx?.result ? ctx.result.nodeMin[n.id] - n.elev : undefined, limit = net?.settings.minPressure ?? -3;
  return (
    <div className="dip">
      <DipSketch s={s} tubeD={tube.diameter} q={q} />
      <div className="label">{tr('Tank')}</div>
      <div className="grid2">
        <Num label="Tank diameter (m)" value={s.D} onChange={(x) => x && x > 0.05 && size(x, s.H)} />
        <Num label="Tank height (m)" value={s.H} onChange={(x) => x && x > 0.05 && size(s.D, x)} />
        <Num label="Bottom level (m)" value={s.bottom} onChange={(x) => x !== undefined && set({ bottomElev: x })} />
        <Num label="Top level (m)" value={s.top} onChange={(x) => x !== undefined && x > s.bottom + 0.05 && size(s.D, x - s.bottom)} />
      </div>
      <div className="label">{tr('Dipping tube')}</div>
      <div className="grid2">
        <Num label="Tube length (m)" value={tube.length} onChange={(x) => setTube({ length: Math.max(x ?? 0.1, 0.05) })} />
        <Num label="Tube diameter (mm)" value={tube.diameter} scale={1000} digits={0} onChange={(x) => setTube({ diameter: Math.max(x ?? 0.05, 0.01) })} />
        <Num label="Air inlet Ø (mm)" value={tube.airIn ?? tube.diameter} scale={1000} digits={0} onChange={(x) => setTube({ airIn: x })} />
        <Num label="Air outlet Ø (mm)" value={tube.airOut ?? tube.airIn ?? tube.diameter} scale={1000} digits={0} onChange={(x) => setTube({ airOut: x })} />
      </div>
      <div className="label">{tr('Connection to the line')}</div>
      <div className="grid2">
        <Num label="Diameter (mm)" value={v.connDiameter} scale={1000} list="dn-sizes" digits={0} onChange={(x) => set({ connDiameter: Math.max(x ?? 0.1, 0.01) })} />
        <Num label="Length (m)" value={v.connLength} optional onChange={(x) => set({ connLength: x })} />
        <Num label="K out (to pipe)" value={v.kOut} step={0.1} onChange={(x) => set({ kOut: Math.max(x ?? 0, 0) })} />
        <Num label="K in (to tank)" value={v.kIn} step={0.1} onChange={(x) => set({ kIn: Math.max(x ?? 0, 0) })} />
      </div>
      <div className="label">{tr('Calculation sheet')}</div>
      <table className="dip-t"><tbody>
        <Row k="Tank volume" f="π/4 · D² · H" v={vol(s.volume)} />
        <Row k="Compression chamber" f="π/4 · (D² − d²) · L" v={vol(s.chamber, 3)} />
        <Row k="Tube end level" f="top − L" v={q(s.tubeEnd)} />
        <Row k="Hydraulic grade line at the tank" f={tr('from the model, before the surge')} v={head === undefined ? '—' : q(head)} />
        <Row k="Atmospheric pressure" f={net?.settings.siteElevation ? `${tr('site at')} ${q(net.settings.siteElevation, 0)}` : tr('sea level: set the site level in Run Setup')} v={fmtQ(s.atm, 'head', 2, units)} />
        <Row k="Air at the start" f={s.gasGiven ? tr('given') : tr('trapped when the tank fills, compressed to line pressure')} v={s.gas0 === undefined ? '—' : vol(s.gas0, 3)} />
        <Row k="Water level at the start" v={s.level0 === undefined ? '—' : q(s.level0)} />
        <Row k="Water out before outside air enters" v={s.before === undefined ? '—' : vol(s.before)} />
        <Row k="Water below the tube, left to feed the line" v={vol(s.below)} />
        <Row k="Lowest pressure of the trapped air" f={tr('just before the tube is uncovered')} v={s.sag === undefined ? '—' : pr(s.sag)} />
        {pMin !== undefined && <Row k="Lowest pressure at the tank connection" f={tr('last run')} v={pr(pMin)} bad={pMin < limit} />}
      </tbody></table>
      {s.notes.map((x) => <p key={x} className="dev-warn">{tr(x)}</p>)}
      <details className="dip-more"><summary>{tr('Air volume and gas law')}</summary>
        <div className="grid2">
          <label className="field"><span>{tr('Air at the start')}</span><select value={s.gasGiven ? 'volume' : 'auto'} onChange={(e) => set(e.target.value === 'volume' ? { gasInput: 'volume', gasVolume: +(s.gas0 ?? s.chamber * 0.1).toFixed(4) } : { gasInput: undefined })}><option value="auto">{tr('Calculated (no compressor)')}</option><option value="volume">{tr('Given')}</option></select></label>
          {s.gasGiven && <Num label="Air volume (m³)" value={v.gasVolume} digits={4} onChange={(x) => set({ gasVolume: Math.min(Math.max(x ?? 0, 0), v.volume) })} />}
          <Num label="Polytropic n" value={v.n} step={0.05} onChange={(x) => set({ n: Math.min(Math.max(x ?? 1.2, 1), 1.4) })} />
        </div>
      </details>
      {ctx && (
        <div className="dip-size">
          <b>{tr('Size it for me')}{ctx.locked && <span className="pro-tag">Pro</span>}</b>
          <p className="hint">{tr('Finds the smallest tank, and the tube length that serves it best, by surge runs of the operation in this model. Limit:')} {pr(limit)}.</p>
          <div className="grid2">
            <Num label="Largest height (m)" value={lim.maxHeight} optional onChange={(x) => setLim({ ...lim, maxHeight: x })} />
            <Num label="Largest diameter (m)" value={lim.maxDiameter} optional onChange={(x) => setLim({ ...lim, maxDiameter: x })} />
          </div>
          <button className="btn primary" disabled={ctx.busy} onClick={() => void ctx.size(n.id, lim).then((r) => r && setOut(r))}>{ctx.busy ? tr('Running…') : tr('Find the tank')}</button>
          {out && out.node === n.id && <div className={`dip-out ${out.ok ? 'good' : 'bad'}`}><p>{out.message} <span className="muted">{out.tried.length} {tr('combinations tried.')}</span></p>
            {out.vessel && <button className="btn small" onClick={() => { set({ ...out.vessel!, gasInput: undefined }); setOut(null); }}>{out.ok ? tr('Use this tank') : tr('Use it anyway')}</button>}</div>}
        </div>
      )}
    </div>
  );
}

function Row({ k, f, v, bad }: { k: string; f?: string; v: string; bad?: boolean }) {
  return <tr><th scope="row">{tr(k)}{f && <small>{f}</small>}</th><td className={`num ${bad ? 'bad' : ''}`}>{v}</td></tr>;
}

/** The tank to scale (its width is kept readable), with the levels that matter. */
function DipSketch({ s, tubeD, q }: { s: ReturnType<typeof dipSheet>; tubeD: number; q: (x: number, d?: number) => string }) {
  const h = 172, y0 = 16, w = Math.max(46, Math.min(120, (h * s.D) / s.H)), x0 = 30 + (120 - w) / 2, Y = (z: number) => y0 + (h * (s.top - z)) / s.H, tw = Math.max(5, Math.min(w * 0.4, (w * tubeD) / s.D)), cx = x0 + w / 2;
  const marks = [{ z: s.top, t: tr('Top') }, ...(s.level0 !== undefined ? [{ z: s.level0, t: tr('Water at the start') }] : []), { z: s.tubeEnd, t: tr('Tube end') }, { z: s.bottom, t: tr('Bottom') }];
  // labels keep 15 px apart
  const ys = marks.map((m) => Y(m.z)); for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + 15); for (let i = ys.length - 1, lim = y0 + h + 4; i >= 0; i--, lim = ys[i + 1] - 15) ys[i] = Math.min(ys[i], lim);
  const wl = s.level0 ?? s.tubeEnd;
  return (
    <svg className="dip-svg" viewBox="0 0 352 206" role="img" aria-label={tr('Dipping-tube tank to scale')}>
      <rect x={x0} y={Y(wl)} width={w} height={Math.max(0, Y(s.bottom) - Y(wl))} className="w" />
      <rect x={x0} y={Y(s.top)} width={w} height={Math.max(0, Y(wl) - Y(s.top))} className="g" />
      <line x1={x0} x2={x0 + w} y1={Y(s.tubeEnd)} y2={Y(s.tubeEnd)} className="d" />
      <rect x={x0} y={y0} width={w} height={h} className="b" />
      <rect x={cx - tw / 2} y={y0 - 10} width={tw} height={Y(s.tubeEnd) - y0 + 10} className="t" />
      <path d={`M${cx} ${y0 + h}v14`} className="c" />
      {marks.map((m, i) => <g key={m.t}><path d={`M${x0 + w + 3} ${Y(m.z)}L172 ${ys[i]}h6`} className="l" /><text x={182} y={ys[i] + 4}>{m.t} <tspan className="n">{q(m.z)}</tspan></text></g>)}
    </svg>
  );
}
