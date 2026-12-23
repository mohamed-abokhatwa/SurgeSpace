// Autopilot engine stages: the standard cases for each kind of system, and the protection designed, tested against
// every case, costed and ranked.
import { gravityValve, hydroPlant, loopedNetwork, risingMain } from '../src/engine/cases';
import { standardScenarios, runScenarios, systemKind, studyDuration } from '../src/app/autopilot/scenarios';
import { designProtection, DEFAULT_RATES } from '../src/app/autopilot/protect';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`); ok ? pass++ : fail++; };

// cases
{
  const net = risingMain(false);
  const sc = standardScenarios(net);
  const names = sc.map((s) => s.name);
  t('a pumped main is recognised', systemKind(net) === 'pumped');
  t('pumped main: power failure (all and one pump), controlled stop and pump start', ['Power failure, all running pumps', 'Power failure, one pump running', 'Controlled stop', 'Start of an additional pump'].every((n) => names.some((x) => x.startsWith(n))), names.join(' | '));
  t('the model\'s own operation is not run twice', names.filter((n) => n.startsWith('Power failure, all')).length === 1 && !names.includes('As modelled'));
  t('one governing case', sc.filter((s) => s.governing).length === 1 && sc.find((s) => s.governing)!.name.startsWith('Power failure, all'));
  const d = studyDuration(net);
  t('the run covers at least ten wave round trips', d >= 10 * 2 * 5000 / 1100 - 1 && d <= 300, `${d} s`);
  const rs = runScenarios(net, sc);
  const pf = rs.find((r) => r.name.startsWith('Power failure, all'))!, stop = rs.find((r) => r.name.startsWith('Controlled stop'))!;
  t('unprotected main fails on power failure; the soft stop is milder', !pf.pass && stop.minP > pf.minP + 1, `${pf.minP.toFixed(1)} m vs ${stop.minP.toFixed(1)} m`);
  const g = standardScenarios(gravityValve());
  t('gravity main: the valve is closed and opened in a credible time', g.some((s) => s.name.startsWith('Closure of LV')) && g.some((s) => s.name.startsWith('Opening of LV')));
  t('hydro plant: load rejection', standardScenarios(hydroPlant()).some((s) => s.name.startsWith('Load rejection')));
}

// protection
{
  const net = risingMain(false);
  const st = designProtection(net, standardScenarios(net));
  t('rising main: an air vessel is recommended and passes every case', !!st.best && st.best.id === 'vessel' && st.best.results.every((r) => r.pass), st.best?.name);
  t('the recommendation is the cheapest option that passes', st.options.filter((o) => o.pass).every((o) => o.cost >= st.best!.cost - 0.1 * st.best!.cost));
  t('options that fail are listed after those that pass, with their failing cases', st.options.findIndex((o) => !o.pass) > st.options.findIndex((o) => o.pass) && st.options.some((o) => !o.pass && o.results.some((r) => !r.pass)));
  t('costs come from the unit rates', Math.abs(st.best!.cost - (DEFAULT_RATES.vesselFixed + DEFAULT_RATES.vesselPerM3 * st.best!.net.nodes.find((n) => n.vessel)!.vessel!.volume ** 0.8)) < 1);
  t('the recommendation holds under uncertain inputs', !!st.robustness?.pass, st.robustness ? `${st.robustness.minPressure.toFixed(1)} m, ${Math.round(st.robustness.maxRatio * 100)} %` : '');
  const cheap = designProtection(net, standardScenarios(net), { rates: { vesselFixed: 1000, vesselPerM3: 10 } });
  t('changing the rates changes the costs', cheap.best!.cost < st.best!.cost);
  const ok = designProtection(risingMain(true), standardScenarios(risingMain(true)));
  t('a protected main needs nothing more', ok.best?.id === 'none' && ok.best.cost === 0);
  const g = designProtection(gravityValve(), standardScenarios(gravityValve()));
  t('gravity main: a slower closure is enough', g.best?.id === 'slower' && g.best.items.some((i) => /at least \d+ s/.test(i.what)), g.best?.items.map((i) => i.what).join('; '));
  const h = designProtection(hydroPlant(), standardScenarios(hydroPlant()));
  t('hydro plant: slower gate closure', h.best?.id === 'slower', h.best?.name);
  const lp = designProtection(loopedNetwork(), standardScenarios(loopedNetwork()));
  t('looped network: a design that passes every case at full accuracy is found', !!lp.best && lp.best.pass && lp.best.results.every((r) => r.pass) && lp.best.net.settings.maxAdjust === loopedNetwork().settings.maxAdjust, `${lp.best?.name}: ${lp.best?.items.map((i) => `${i.what} ${i.qty}`).join(', ')}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
