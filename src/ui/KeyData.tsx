// The data a surge study stands on, in one short sheet: water levels, pump duty, pipe and levels. Every value shows
// whether it was entered or is still assumed; the same sheet is asked before a run that would use assumed values.
import { nodeKind } from '../app/elements';
import { dutyIndex } from '../engine/hydraulics';
import { useEffect, useState } from 'react';
import { DN_SIZES, PIPE_MATERIALS, PN_CLASSES } from '../app/catalogues';
import { assumptions, confirm, countAssumed, dutyCurve, isAssumed } from '../app/guess';
import { fmtQ, unitOf, useUnits, type Quantity } from '../app/units';
import { tr } from '../app/i18n';
import type { Network, NetNode, Pipe } from '../engine/types';
import { joinTank, type ElRef } from '../app/edit';
import { ElIcon } from './Icons';
import { LimitField } from './LimitField';

type SetNet = (f: (n: Network) => Network, label?: string) => void;

/** Number box that commits on Enter or when left. An assumed value shows greyed until it is entered. */
export function CommitNum({ label, q, value, assumed, onCommit, digits = 2 }: { label: string; q: Quantity; value: number; assumed: boolean; onCommit: (v: number) => void; digits?: number }) {
  const { f, u } = unitOf(q, useUnits());
  const shown = Number.isFinite(value) ? String(+(value * f).toFixed(digits)) : '';
  const [t, setT] = useState(assumed ? '' : shown);
  useEffect(() => setT(assumed ? '' : shown), [shown, assumed]);
  const commit = () => { const v = Number(t); if (t.trim() !== '' && Number.isFinite(v)) { if (assumed || Math.abs(v / f - value) > 1e-9) onCommit(v / f); } else setT(assumed ? '' : shown); };
  return (
    <label className={`kd-f ${assumed ? 'assumed' : ''}`}><span>{tr(label)}</span>
      <span className="kd-in"><input inputMode="decimal" value={t} placeholder={shown} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { commit(); const all = [...document.querySelectorAll<HTMLInputElement>('.kd input')]; all[all.indexOf(e.currentTarget) + 1]?.focus(); } }} /><em>{u}</em></span>
    </label>
  );
}

export function KeyData({ net, setNet, onSelect, onSection }: { net: Network; setNet: SetNet; onSelect: (r: ElRef[]) => void; onSection: (paste: boolean) => void }) {
  const units = useUnits();
  const left = countAssumed(net);
  const loose = (id: string) => ![...net.pipes, ...net.pumps, ...net.valves].some((l) => l.from === id || l.to === id);
  const list = assumptions(net);
  const tanks = net.nodes.filter((n) => n.kind === 'reservoir').slice(0, 6);
  const setNode = (id: string, p: Partial<NetNode>, key: string) => setNet((n) => confirm({ ...n, nodes: n.nodes.map((x) => (x.id === id ? { ...x, ...p } : x)) }, (a) => a.ref.id === id && a.key === key), 'Level');
  const setPump = (id: string, q: number, h: number) => setNet((n) => ({ ...n, pumps: n.pumps.map((x) => (x.id === id ? { ...x, curve: dutyCurve(q, h) } : x)) }), 'Pump duty');
  // the pipe row speaks for every pipe that is still assumed (or for all, when all are alike)
  const open = net.pipes.filter((p) => isAssumed(p, 'material') || isAssumed(p, 'diameter'));
  const same = (k: keyof Pipe) => net.pipes.every((p) => p[k] === net.pipes[0]?.[k]);
  const group = open.length ? open : same('diameter') && same('material') ? net.pipes : [];
  const lead = group[0], ids = new Set(group.map((p) => p.id));
  const setPipes = (p: Partial<Pipe>, keys: string[]) => setNet((n) => confirm({ ...n, pipes: n.pipes.map((x) => (ids.has(x.id) ? { ...x, ...p } : x)) }, (a) => a.ref.type === 'pipe' && ids.has(a.ref.id) && keys.includes(a.key)), 'Pipe data');
  const levels = list.filter((a) => a.key === 'elev' && net.nodes.find((n) => n.id === a.ref.id)?.kind !== 'reservoir').length;
  const lengths = list.filter((a) => a.key === 'length').length;
  const L = net.pipes.reduce((s, p) => s + p.length, 0);
  return (
    <div className="kd">
      {tanks.map((n) => (
        <section key={n.id} className="kd-row">
          <button className="kd-h" onClick={() => onSelect([{ type: 'node', id: n.id }])}><ElIcon kind={nodeKind(n)} size={18} /><b>{n.label || n.id}</b><Dot on={!isAssumed(n, 'head')} /></button>
          <div className="kd-g">
            <CommitNum label="Water level" q="head" value={n.head ?? n.elev} assumed={isAssumed(n, 'head')} onCommit={(v) => setNode(n.id, { head: v }, 'head')} />
            <CommitNum label="Bottom level" q="elevation" value={n.elev} assumed={isAssumed(n, 'elev')} onCommit={(v) => setNode(n.id, { elev: v }, 'elev')} />
          </div>
          {loose(n.id) && <p className="kd-loose">{tr('Not connected to the line.')} {joinTank(net, n.id) && <button className="linkbtn" onClick={() => setNet((m) => joinTank(m, n.id)?.net ?? m, 'Join tank')}>{tr('Join it to')} {joinTank(net, n.id)!.at}</button>}</p>}
        </section>
      ))}
      {net.pumps.slice(0, 6).map((p) => { const q = p.curve[dutyIndex(p)] ?? [0, 0], g = isAssumed(p, 'curve'); return (
        <section key={p.id} className="kd-row">
          <button className="kd-h" onClick={() => onSelect([{ type: 'pump', id: p.id }])}><ElIcon kind="pump" size={18} /><b>{p.label || p.id}</b><Dot on={!g} /></button>
          <PumpDuty key={g ? 'g' : `k${q[0]}|${q[1]}`} q={q[0]} h={q[1]} assumed={g} onSet={(a, b) => setPump(p.id, a, b)} />
        </section>); })}
      {lead && (
        <section className="kd-row">
          <button className="kd-h" onClick={() => onSelect(group.map((p) => ({ type: 'pipe', id: p.id })))}><ElIcon kind="pipe" size={18} /><b>{group.length === 1 ? lead.id : `${group.length} ${tr('pipes')}`}</b><Dot on={!open.length} /></button>
          <div className="kd-g">
            <label className={`kd-f ${isAssumed(lead, 'material') ? 'assumed' : ''}`} style={{ gridColumn: '1 / -1' }}><span>{tr('Material')}</span>
              <select value={isAssumed(lead, 'material') ? '' : lead.material ?? ''} onChange={(e) => e.target.value && setPipes({ material: e.target.value }, ['material'])}><option value="">{tr('Choose…')}</option>{PIPE_MATERIALS.map((m) => <option key={m.id}>{m.name}</option>)}</select></label>
            <label className={`kd-f ${isAssumed(lead, 'diameter') ? 'assumed' : ''}`}><span>{tr('Internal diameter')}</span>
              <span className="kd-in"><input list="kd-dn" key={`${lead.id}${lead.diameter}${isAssumed(lead, 'diameter')}`} defaultValue={isAssumed(lead, 'diameter') ? '' : String(+(lead.diameter * unitOf('diameter', units).f).toFixed(1))} placeholder={String(+(lead.diameter * unitOf('diameter', units).f).toFixed(1))}
                onBlur={(e) => { const v = Number(e.target.value); if (v > 0) { const d = v / unitOf('diameter', units).f; if (isAssumed(lead, 'diameter') || Math.abs(d - lead.diameter) > 1e-6) setPipes({ diameter: d }, ['diameter']); } }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /><em>{unitOf('diameter', units).u}</em></span></label>
            <label className="kd-f"><span>{tr('Pressure class')}</span>
              <select value={PN_CLASSES.find((c) => Math.abs(c * 10 - (lead.pressureClass ?? 0)) < c * 0.3) ?? ''} onChange={(e) => e.target.value && setPipes({ pressureClass: +(Number(e.target.value) * 10.197).toFixed(1) }, [])}><option value="">{lead.pressureClass ? fmtQ(lead.pressureClass, 'pressureHead', 0, units) : '—'}</option>{PN_CLASSES.map((c) => <option key={c} value={c}>{`PN ${c}`}</option>)}</select></label>
            {units.flow !== 'gpm' && <datalist id="kd-dn">{DN_SIZES.map((d) => <option key={d} value={d} />)}</datalist>}
          </div>
          {!isAssumed(lead, 'material') && <p className="kd-note">{tr('Wave speed')} {fmtQ(lead.wavespeed, 'wavespeed', 0, units)}</p>}
        </section>
      )}
      {net.pipes.length > 0 && (
        <section className="kd-row">
          <div className="kd-h"><ElIcon kind="junction" size={18} /><b>{tr('Levels and length')}</b><Dot on={!levels && !lengths} /></div>
          <p className="kd-note">{levels ? `${levels} ${tr(levels === 1 ? 'level is still assumed.' : 'levels are still assumed.')}` : tr('All levels entered.')} {lengths ? `${tr('The length')} (${fmtQ(L, 'length', 0, units)}) ${tr('is measured on your drawing.')}` : ''}</p>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><button className="btn small" onClick={() => onSection(false)}>{tr('Open the long section')}</button><button className="btn small" onClick={() => onSection(true)}>{tr('Paste it')}</button></div>
        </section>
      )}
      {net.pipes.length > 0 && (
        <section className="kd-row">
          <LimitField value={net.settings.minPressure} onChange={(v) => setNet((n) => ({ ...n, settings: { ...n.settings, minPressure: v } }), 'Pressure limit')} />
        </section>
      )}
      {left > 0 && <button className="kd-keep" onClick={() => setNet((n) => confirm(n), 'Confirm values')} title={list.slice(0, 30).map((a) => `${a.ref.id}: ${tr(a.label)}`).join('\n')}>{tr('The rest is right as it is')} ({left})</button>}
    </div>
  );
}

const Dot = ({ on }: { on: boolean }) => <span className={`kd-dot ${on ? 'on' : ''}`} title={on ? tr('entered') : undefined}>{on ? '✓' : tr('assumed')}</span>;

function PumpDuty({ q, h, assumed, onSet }: { q: number; h: number; assumed: boolean; onSet: (q: number, h: number) => void }) {
  const [a, setA] = useState<number | null>(assumed ? null : q), [b, setB] = useState<number | null>(assumed ? null : h);
  return (
    <div className="kd-g">
      <CommitNum label="Duty flow" q="flow" value={a ?? q} assumed={a === null} onCommit={(v) => { setA(v); if (b !== null) onSet(v, b); }} digits={2} />
      <CommitNum label="Duty head" q="head" value={b ?? h} assumed={b === null} onCommit={(v) => { setB(v); if (a !== null) onSet(a, v); }} digits={2} />
    </div>
  );
}
