// Fill and drain: putting the line in service and emptying it. The water moves along the long section with time; each
// air pocket shows how high its pressure climbs and how hard the water strikes when it closes.
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { fillLineOf } from '../app/fillModel';
import { drainSag, fillLine, lineShape, type FillResult } from '../engine/filling';
import type { Network } from '../engine/types';
import { fmtQ, unitOf, useUnits } from '../app/units';
import { tr } from '../app/i18n';
import { Chart, Fill } from './Chart';

const dur = (t: number) => (t < 90 ? `${t.toFixed(0)} s` : t < 5400 ? `${(t / 60).toFixed(0)} min` : `${Math.floor(t / 3600)} h ${Math.round((t % 3600) / 60)} min`);

export function FillView({ net, route, lead }: { lead?: ReactNode; net: Network; route: string[] }) {
  const units = useUnits();
  const line = useMemo(() => fillLineOf(net, route), [net, route]);
  const sh = useMemo(() => (line ? lineShape(line) : null), [line]);
  const [mode, setMode] = useState<'fill' | 'drain'>('fill');
  const A = line ? (Math.PI / 4) * line.bore[line.bore.length - 1].D ** 2 : 1, uQ = unitOf('flow', units);
  const [q, setQ] = useState(''), [end, setEnd] = useState<'open' | 'closed'>('open'), [at, setAt] = useState(0), [dn, setDn] = useState('100');
  const [res, setRes] = useState<{ r: FillResult; net: Network } | null>(null), [f, setF] = useState(0), [play, setPlay] = useState(false), [err, setErr] = useState<string | null>(null);
  // sags that can be emptied: between the crests, and an end that is lower than what is before it
  const lows = useMemo(() => { if (!sh) return []; const e = [0, ...sh.crests, sh.L], out: number[] = []; for (let i = 1; i < e.length; i++) { let b = e[i - 1]; for (let k = 0; k <= 200; k++) { const x = e[i - 1] + ((e[i] - e[i - 1]) * k) / 200; if (sh.zAt(x) < sh.zAt(b)) b = x; } out.push(b); } return out; }, [sh]);
  const v0 = 0.3, qv = Number(q) > 0 ? Number(q) / uQ.f : v0 * A;
  const go = () => {
    if (!line) return; setErr(null); setPlay(false);
    try { const r = mode === 'fill' ? fillLine(line, { source: { kind: 'flow', q: qv }, end }) : drainSag(line, { at: lows[Math.min(at, lows.length - 1)], diameter: (Number(dn) || 100) / 1000 }); setRes({ r, net }); setF(0); setPlay(true); } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { setRes(null); }, [net, mode, route]);
  const r = res?.net === net && res.r.kind === mode ? res.r : null, N = r?.frames.length ?? 0;
  useEffect(() => { if (!play || !N) return; const t = setInterval(() => setF((x) => { if (x >= N - 1) { setPlay(false); return x; } return Math.min(N - 1, x + Math.max(1, N / 240)); }), 50); return () => clearInterval(t); }, [play, N]);
  if (!line || !sh) return <div className="empty">{tr('Choose a route with pipes.')}</div>;
  const fr = r?.frames[Math.min(N - 1, Math.round(f))];
  const P = (x: number) => fmtQ(x, 'pressureHead', 1, units);
  const slam = r ? Math.max(0, ...r.pockets.map((p) => p.slam ?? 0)) : 0;
  const cls = Math.min(...net.pipes.map((p) => p.pressureClass ?? 100));
  const fZ = unitOf('elevation', units), fL = unitOf('length', units);
  return (
    <div className="wi">
      <aside className="wi-side">
        <div><h3>{tr('Fill and drain')}</h3><p>{tr('For putting the line in service and emptying it. Slow filling lets the air out and keeps the impact small when an air pocket closes.')}</p></div>
        {lead && <div className="field"><span>{tr('Route')}</span>{lead}</div>}
        <div className="seg"><button className={`seg-btn ${mode === 'fill' ? 'on' : ''}`} onClick={() => setMode('fill')}>{tr('Fill')}</button><button className={`seg-btn ${mode === 'drain' ? 'on' : ''}`} onClick={() => setMode('drain')}>{tr('Drain')}</button></div>
        {mode === 'fill' ? <>
          <label className="field"><span>{tr('Filling flow')} <em className="unit">{uQ.u}</em></span><input inputMode="decimal" value={q} placeholder={(v0 * A * uQ.f).toFixed(1)} onChange={(e) => setQ(e.target.value)} /></label>
          <p className="kd-note">{`${tr('Velocity')} ${fmtQ(qv / A, 'velocity', 2, units)}. ${tr('Usual practice: about 0.3 m/s.')}`}</p>
          <label className="field"><span>{tr('Far end while filling')}</span><select value={end} onChange={(e) => setEnd(e.target.value as 'open')}><option value="open">{tr('Open (to a tank or to air)')}</option><option value="closed">{tr('Closed; air leaves by the air valves')}</option></select></label></>
          : <>
            <label className="field"><span>{tr('Drain at the low point')}</span><select value={at} onChange={(e) => setAt(Number(e.target.value))}>{lows.map((x, i) => <option key={i} value={i}>{`${fmtQ(x, 'length', 0, units)} · ${tr('level')} ${fmtQ(sh.zAt(x), 'elevation', 1, units)}`}</option>)}</select></label>
            <label className="field"><span>{tr('Outlet bore')} <em className="unit">mm</em></span><input inputMode="decimal" value={dn} onChange={(e) => setDn(e.target.value)} /></label></>}
        <button className="btn primary" onClick={go}>{mode === 'fill' ? tr('Fill the line') : tr('Drain it')}</button>
        {err && <p className="bad small">{err}</p>}
        {r && <>
          <div className="wi-facts"><div><span>{r.complete ? tr('Takes') : tr('Stopped after')}</span><b>{dur(r.time)}</b></div><div><span>{tr('Volume')}</span><b>{fmtQ(r.volume, 'volume', 0, units)}</b></div>
            {mode === 'fill' ? <><div><span>{tr('Highest air pressure')}</span><b>{P(Math.max(0, ...r.pockets.map((p) => p.maxP)))}</b></div><div className={slam > 15 ? 'bad' : ''}><span>{tr('Hardest impact')}</span><b>{P(slam)}</b></div></>
              : <><div><span>{tr('Largest flow')}</span><b>{fmtQ(r.maxQ, 'flow', 0, units)}</b></div><div className={Math.min(...r.pockets.map((p) => p.minP)) < net.settings.minPressure ? 'bad' : ''}><span>{tr('Deepest vacuum')}</span><b>{P(Math.min(0, ...r.pockets.map((p) => p.minP)))}</b></div></>}</div>
          {mode === 'fill' && r.complete && slam > 0 && <p className="kd-note">{slam > 15 ? `${tr('An impact above about 15 m is hard on fittings: fill more slowly.')} ${tr('About')} ${fmtQ((qv * 12) / slam, 'flow', 1, units)} ${tr('keeps it near 12 m.')}` : `${tr('The impact is small against the pipe class')} (${P(cls)}).`}</p>}
          {r.warnings.map((w) => <p key={w} className="wi-warn">{w}</p>)}
        </>}
      </aside>
      <div className="wi-main">
        <Fill>{(h, w) => { const top = Math.max(170, h * (r ? 0.6 : 1) - 34); return <>
          <LinePic sh={sh} wet={fr?.wet ?? (mode === 'drain' ? [[0, sh.L]] : [])} vents={line.vents} w={w} h={top} pockets={r?.pockets} fL={fL} fZ={fZ} slamText={(x) => P(x)} />
          {r && fr && <div className="fl-bar"><button className="btn small primary" onClick={() => { if (f >= N - 1) setF(0); setPlay((x) => !x); }}>{play ? '❚❚' : '▶'}</button><input type="range" min={0} max={N - 1} value={f} onChange={(e) => { setPlay(false); setF(Number(e.target.value)); }} aria-label={tr('Time')} /><b>{dur(fr.t)}</b></div>}
          {r && <Chart series={[{ name: mode === 'fill' ? tr('Air pressure') : tr('Vacuum'), color: '#2563eb', x: r.frames.map((x) => x.t / 60), y: r.frames.map((x) => x.p * unitOf('pressureHead', units).f), width: 2 }]} xLabel={tr('Time (min)')} yLabel={`${tr('Air pressure')} (${unitOf('pressureHead', units).u})`} yUnit={unitOf('pressureHead', units).u} xUnit="min" vLine={fr ? fr.t / 60 : undefined} noLegend height={Math.max(130, h - top - 36)} />}
        </>; }}</Fill>
      </div>
    </div>
  );
}

function LinePic({ sh, wet, vents, w, h, pockets, fL, fZ, slamText }: { sh: ReturnType<typeof lineShape>; wet: [number, number][]; vents: { ch: number; id: string }[]; w: number; h: number; pockets?: FillResult['pockets']; fL: { f: number; u: string }; fZ: { f: number; u: string }; slamText: (x: number) => string }) {
  const M = { l: 58, r: 22, t: 34, b: 36 }, n = Math.max(60, Math.min(600, Math.round(w / 2))), xs = Array.from({ length: n + 1 }, (_, i) => (sh.L * i) / n), zs = xs.map(sh.zAt), z0 = Math.min(...zs), z1 = Math.max(...zs), pad = Math.max((z1 - z0) * 0.12, 1);
  const iw = w - M.l - M.r, ih = h - M.t - M.b, X = (s: number) => M.l + (s / sh.L) * iw, Y = (z: number) => M.t + (1 - (z - z0 + pad) / (z1 - z0 + 2 * pad)) * ih;
  const part = (a: number, b: number) => [a, ...xs.filter((x) => x > a && x < b), b].map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(sh.zAt(x)).toFixed(1)}`).join('');
  const step = (lo: number, hi: number, k: number) => { const raw = (hi - lo) / k, m = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 5, 10].map((q) => q * m).find((q) => q >= raw)!; const o: number[] = []; for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) o.push(+v.toFixed(6)); return o; };
  return (
    <svg width={w} height={h} className="sec-svg" role="img" aria-label={tr('Water in the line')}>
      {step((z0 - pad) * fZ.f, (z1 + pad) * fZ.f, 4).map((v) => <g key={v}><line x1={M.l} x2={M.l + iw} y1={Y(v / fZ.f)} y2={Y(v / fZ.f)} stroke="var(--line)" /><text x={M.l - 8} y={Y(v / fZ.f) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{v}</text></g>)}
      {step(0, sh.L * fL.f, Math.max(3, Math.floor(iw / 120))).map((v) => <text key={v} x={X(v / fL.f)} y={M.t + ih + 17} textAnchor="middle" fontSize="12" fill="var(--muted)">{v.toLocaleString('en-US')}</text>)}
      <text x={M.l + iw / 2} y={h - 3} textAnchor="middle" fontSize="12" fill="var(--muted)">{`${tr('Distance')} (${fL.u})`}</text><text transform={`translate(13 ${M.t + ih / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fill="var(--muted)">{`${tr('Level')} (${fZ.u})`}</text>
      <path d={part(0, sh.L)} fill="none" stroke="var(--line-2)" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" /><path d={part(0, sh.L)} fill="none" stroke="var(--panel)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      {wet.filter(([a, b]) => b - a > 0.05).map(([a, b], i) => <path key={i} d={part(a, b)} fill="none" stroke="#3b82f6" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />)}
      {vents.map((v) => { const p = pockets?.find((x) => x.id === v.id); return <g key={v.id} transform={`translate(${X(v.ch)} ${Y(sh.zAt(v.ch)) - 8})`}><path d="M-5,0L0,-9L5,0Z" fill="var(--panel)" stroke="#0e7490" strokeWidth="1.8" /><text y="-14" textAnchor="middle" fontSize="11.5" fill="var(--text)">{v.id}{p?.slam ? ` · ${slamText(p.slam)}` : ''}</text></g>; })}
      {pockets?.filter((p) => !p.id).map((p) => <text key={p.ch} x={X(p.ch)} y={Y(sh.zAt(p.ch)) - 14} textAnchor="middle" fontSize="11.5" fill="var(--bad)">{tr('no air valve')}</text>)}
    </svg>
  );
}
