// The Autopilot's result as a project the engineer opens and judges: the recommended design on its governing case,
// with every other case as a child case (only the operation differs), plus the system without new protection.
import type { ModelCase, Network } from '../../engine/types';
import { diffModel } from '../cases';
import { scenarioNet, type Scenario } from './scenarios';
import type { ProtectionStudy } from './protect';

type Model = Omit<Network, 'cases' | 'activeCase'>;
const strip = (n: Network): Model => { const { cases: _c, activeCase: _a, ...m } = n; void _c; void _a; return structuredClone(m); };

export function autopilotProject(base: Network, scenarios: Scenario[], study: ProtectionStudy, name: string): Network {
  const best = study.best;
  const design = best?.net ?? base;
  const forCase = (sc: Scenario) => scenarioNet(design, best?.events?.[sc.id] ? { ...sc, events: best.events[sc.id] } : sc);
  const gov = scenarios.find((s) => s.governing) ?? scenarios[0];
  const label = best && best.id !== 'none' ? 'Recommended' : 'As built';
  // cases that serve one tank at a time leave a branch out: the whole network then heads the list, and every case differs from it
  const part = scenarios.some((s) => s.shut?.length), whole: Network = { ...design, event: gov?.events[0] ?? design.event, extraEvents: gov && gov.events.length > 1 ? gov.events.slice(1) : undefined };
  const root = part ? whole : gov ? forCase(gov) : design;
  const rootId = 'ap-root';
  const rootModel = { ...strip(root), name };
  const cases: ModelCase[] = [{ id: rootId, name: part ? `${label} · whole network` : `${label} · ${gov?.name ?? 'operation'}`, notes: best ? `${best.name}. ${best.description}` : undefined, model: rootModel }];
  let active = rootId, shown = rootModel;
  scenarios.filter((s) => part || s !== gov).forEach((sc, i) => {
    const m = { ...strip(forCase(sc)), name };
    cases.push({ id: `ap-${i}`, name: `${label} · ${sc.name}`, notes: sc.why, parent: rootId, diff: diffModel(rootModel, m), model: m });
    if (part && sc === gov) { active = `ap-${i}`; shown = m; }
  });
  if (best && best.id !== 'none' && gov) {
    const m = { ...strip(scenarioNet(base, gov)), name };
    cases.push({ id: 'ap-bare', name: `Without new protection · ${gov.name}`, notes: 'The system as described, for comparison.', model: m });
  }
  return { ...structuredClone(shown), cases, activeCase: active } as Network;
}
