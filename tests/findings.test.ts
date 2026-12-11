// Findings from the published worked examples: run lengths, the rising-main flow, pressure class units, the
// optimiser's vessel gas and polish, and the script fields that were missing.
import { risingMain, townSupply } from '../src/engine/cases';
import { solveSteady } from '../src/engine/steady';
import { runSettled, runTooShort, runTransient, withDuration } from '../src/engine/transient';
import { sizeVessel } from '../src/engine/analysis';
import { applyDesign, candidates, optimiseProtection } from '../src/engine/optimise';
import { parseClass } from '../src/app/intake';
import { applyFields } from '../src/app/schema';
import { execute, localContext } from '../src/app/commands';
import { importTables } from '../src/engine/importers';
import type { Network, Pump, Valve } from '../src/engine/types';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };
const dur = (n: Network, d: number): Network => ({ ...n, settings: { ...n.settings, duration: d } });
const lowest = (r: ReturnType<typeof runTransient>) => { let lo = Infinity, at = 0; for (const e of r.envelopes) for (let i = 0; i < e.s.length; i++) { const p = e.hMin[i] - e.z[i]; if (p < lo) { lo = p; at = e.tMin?.[i] ?? 0; } } return { lo, at }; };

(async () => {
  {
    // the rising main lifts the 500 L/s its description states, at the pumps' duty point
    const n = risingMain();
    const st = solveSteady(n);
    const q = st.flows.get('M1')! * 1000, h = st.heads.get('PS-D')! - st.heads.get('PS-S')!;
    t('rising main: 500 L/s at the 74 m duty point', Math.abs(q - 500) < 5 && Math.abs(h - 74) < 0.5 && /500 L\/s/.test(n.description ?? ''), `${q.toFixed(1)} L/s at ${h.toFixed(2)} m`);
  }
  {
    // the example's own length reaches the lowest pressure; a long run finds nothing lower
    const n = risingMain(false);
    const r = runTransient(n), long = runTransient(withDuration(n, 900));
    const a = lowest(r), b = lowest(long);
    t('rising main (no vessel): default run catches the lowest pressure', Math.abs(a.lo - b.lo) < 0.1 && !runTooShort(r).length, `${n.settings.duration} s: ${a.lo.toFixed(2)} m at ${a.at.toFixed(0)} s; 900 s: ${b.lo.toFixed(2)} m`);
    // with the vessel, the lowest pressure comes late (air expelled at the high point): a 60 s run is lengthened
    const v = risingMain(true), vl = lowest(runTransient(withDuration(v, 900)));
    const s = runSettled(dur(v, 60)), sl = lowest(s);
    t('rising main: a 60 s run is lengthened until it reaches the late lowest pressure', vl.at > 60 && s.warnings.some((w) => w.startsWith('Run lengthened from 60 s')) && Math.abs(sl.lo - vl.lo) < 0.1, `${sl.lo.toFixed(2)} m at ${sl.at.toFixed(0)} s vs ${vl.lo.toFixed(2)} m at ${vl.at.toFixed(0)} s in 900 s · ${s.warnings[0]}`);
    const dv = lowest(runTransient(v));
    t('rising main (vessel): the example length reaches it too', Math.abs(dv.lo - vl.lo) < 0.1, `${v.settings.duration} s: ${dv.lo.toFixed(2)} m`);
  }
  {
    // town: the vessel's return swing comes after 40 s
    const n = townSupply();
    const r40 = runTransient(dur(n, 40));
    t('town: 40 s is too short (vessel not swung back), the example length is not', runTooShort(r40).length > 0 && !runTooShort(runTransient(n)).length, `${runTooShort(r40).join('; ')} · example ${n.settings.duration} s`);
  }
  {
    // vessel sizing judges each trial on a settled run: a short run length no longer undersizes the vessel
    const short = sizeVessel(dur(risingMain(false), 50), 'PS-D');
    const long = sizeVessel(dur(risingMain(false), 600), 'PS-D');
    t('vessel sizing: a 50 s run length no longer undersizes the vessel', short.ok && long.ok && short.volume >= 0.95 * long.volume && short.volume <= 1.25 * long.volume, `${short.volume} m³ vs ${long.volume} m³ from 600 s`);
  }
  {
    // pressure class units
    const c = (v: string | number, k?: string) => parseClass(v, k);
    t('class: PN16 / "16 bar" / class_bar 16 → 163 m', c('PN16').m === 163 && c('16 bar').m === 163 && c(16, 'class_bar').m === 163);
    t('class: class_m 16 stays 16 m; "160 m" is 160 m', c(16, 'class_m').m === 16 && c('160 m').m === 160 && c('160 m').note === '');
    t('class: the engineer answers in bar', c('10', 'gap').m === 102);
    t('class: a bare standard rating is read as PN with a note', c(25).m === 255 && /no unit: read as PN25/.test(c(25).note), c(25).note);
    t('class: other bare numbers are metres, with a note', c(50).m === 50 && /metres/.test(c(50).note) && c(163).m === 163, c(50).note);
    const csv = (head: string) => importTables('id,x,y,elevation\nA,0,0,10\nB,100,0,10', `id,from,to,length,diameter,${head}\nP1,A,B,100,300,16`);
    const pm = csv('class (m)'), pb = csv('PN (bar)'), pg = csv('class');
    t('CSV: the class column header sets the unit', pm.pipes[0].pressureClass === 16 && Math.abs(pb.pipes[0].pressureClass! - 163.2) < 0.1 && Math.abs(pg.pipes[0].pressureClass! - 163.2) < 0.1 && pg.notes.some((x) => /names no unit/.test(x)), `${pm.pipes[0].pressureClass} / ${pb.pipes[0].pressureClass} / ${pg.pipes[0].pressureClass}`);
  }
  {
    // optimiser: the vessel's gas fraction is a choice, and the polish leaves no device that can go
    const net = risingMain(false);
    const vars = candidates(net);
    t('optimiser: a gas fraction choice for each vessel', vars.some((v) => v.kind === 'vesselGas' && v.node === 'PS-D' && v.options.length >= 4));
    const r = optimiseProtection(net, { vars, minPressure: -5, population: 8, generations: 4, seed: 11 });
    const st = solveSteady(net);
    const feasible = (genes: number[]) => {
      const trial = applyDesign(net, vars, genes);
      const res = runSettled(trial, { steady: st, envelopeOnly: true });
      let minP = Infinity, ratio = 0;
      for (const e of res.envelopes) { const cls = trial.pipes.find((p) => p.id === e.id)?.pressureClass ?? 160; for (let i = 0; i < e.s.length; i++) { minP = Math.min(minP, e.hMin[i] - e.z[i]); ratio = Math.max(ratio, (e.hMax[i] - e.z[i]) / cls); } }
      return minP >= -5 - 1e-6 && ratio <= 1 && !Object.values(res.vessels).some((v) => v.emptied);
    };
    const removable = vars.map((v, k) => k).filter((k) => vars[k].kind !== 'vesselGas' && r.best.genes[k] > 0 && feasible(r.best.genes.map((g, j) => (j === k ? 0 : g))));
    const design = vars.map((v, k) => `${v.kind}@${v.node} ${v.options[r.best.genes[k]]}`).join(', ');
    t('optimiser: feasible, and no device in it can be removed', r.best.feasible && !removable.length, design);
    const gas = vars.findIndex((v) => v.kind === 'vesselGas'), ves = vars.findIndex((v) => v.kind === 'vessel');
    const applied = applyDesign(net, vars, r.best.genes).nodes.find((x) => x.id === 'PS-D')!;
    t('optimiser: the applied vessel uses the chosen gas fraction', !applied.vessel || Math.abs(applied.vessel.gasVolume / applied.vessel.volume - vars[gas].options[r.best.genes[gas]]) < 1e-9, `${vars[ves].options[r.best.genes[ves]]} m³ at ${vars[gas].options[r.best.genes[gas]] * 100} % gas`);
  }
  {
    // script fields: control valve in the surge run, pump non-return valve bore
    const v: Valve = { id: 'V', from: 'A', to: 'B', diameter: 0.3, k0: 0.2, opening: 1 } as Valve;
    const a = applyFields('valve', v, { control_type: 'PRV', set_point: 60, control_active: true, control_response_s: 2, control_stroke_s: 30 });
    t('valve: control type, set point, active, response and stroke from a script', !a.errors.length && a.el.control?.type === 'PRV' && a.el.control.set === 60 && a.el.control.active === true && a.el.control.responseTime === 2 && a.el.control.strokeTime === 30, a.errors.join(' '));
    const b = applyFields('valve', v, { control_active: true });
    t('valve: control fields on a plain valve are refused', b.errors.length > 0, b.errors[0]);
    const off = applyFields('valve', a.el, { control_type: 'none' });
    t('valve: control_type none removes the control', !off.el.control);
    const pump = risingMain().pumps[0] as Pump;
    const p = applyFields('pump', pump, { check_valve_bore_mm: 350 });
    t('pump: non-return valve bore from a script', !p.errors.length && Math.abs((p.el.checkSpec?.diameter ?? 0) - 0.35) < 1e-9, p.errors.join(' '));
    const p0 = applyFields('pump', p.el, { check_valve_bore_mm: 0 });
    t('pump: bore 0 returns to the discharge diameter', p0.el.checkSpec?.diameter === undefined);
  }
  {
    // run settings: demands follow pressure in the surge run; surge run from a time of day
    const ctx = localContext(townSupply());
    const s0 = await execute(ctx, 'set_run_settings', { surge_pressure_dependent_demand: false });
    const s1 = ctx.net.settings.pressureDependentDemand;
    await execute(ctx, 'set_run_settings', { surge_pressure_dependent_demand: true });
    t('set_run_settings: pressure-dependent demand in the surge run', s0.ok && s1 === false && ctx.net.settings.pressureDependentDemand === true);
    const before: Network = ctx.net;
    const r = await execute(ctx, 'surge_from_time', { time: '7:30' });
    const out = r.output as { case: string; pumps_running: string[] };
    t('surge_from_time: a new case frozen at 7:30, no patterns', r.ok && out.case === 'Surge from 7:30' && !ctx.net.patterns && !ctx.net.eps && ctx.net.cases!.length > (before.cases?.length ?? 0), JSON.stringify(r.output));
    const bad = await execute(ctx, 'surge_from_time', { time: 'noon' });
    t('surge_from_time: a bad time is refused', !bad.ok);
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
