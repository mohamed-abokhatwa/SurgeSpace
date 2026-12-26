// Project file format: a version number and an upgrade path, so files from older versions always open.
import { asTank } from '../engine/tanks';
import { pictureDrop } from './backdrop';
import { defaultSettings, type Network } from '../engine/types';
import { casesForFile, resolveCases } from './cases';

/** Version history: 1 = SurgeSpace 1.x (no version field); 2 = 2.0 (cases, operations list, units, turbines);
 *  3 = 2.1 (fileVersion field; report narrative). */
export const FILE_VERSION = 3;

export interface ProjectFile extends Network {
  fileVersion?: number;
  app?: string;
}

/** Bring any saved project up to the current format. Throws with a plain message when the file is not a project. */
export function upgradeProject(raw: unknown): Network {
  if (!raw || typeof raw !== 'object') throw new Error('This file is not a SurgeSpace project.');
  const p = structuredClone(raw) as ProjectFile;
  if (!Array.isArray(p.nodes) || !Array.isArray(p.pipes)) throw new Error('This file is not a SurgeSpace project (no nodes or pipes).');
  const v = p.fileVersion ?? 1;
  if (v > FILE_VERSION) throw new Error(`This project was saved by a newer SurgeSpace (file version ${v}). Update the app to open it.`);
  // 1 → 2: lists that older files may lack
  p.pumps ??= [];
  p.valves ??= [];
  p.event ??= { kind: 'none', targets: [], start: 1 };
  p.event.targets ??= [];
  // a file written before the limit was stored keeps the limit it was made with
  p.settings = { ...Object.assign(defaultSettings(), { minPressure: -5 }), ...(p.settings ?? {}) };
  p.name ??= 'Untitled model';
  for (const n of p.nodes) if (n.kind !== 'reservoir' && n.kind !== 'junction') n.kind = 'junction';
  // tanks were held in two ways: one now
  p.nodes = p.nodes.map(asTank);
  // 2 → 3: nothing to convert; the version field is added on save
  if (p.cases) {
    // child cases are stored as differences: resolve them from their parents after the roots are upgraded
    for (const c of p.cases) if (c.model) c.model = upgradeProject({ ...c.model, fileVersion: v }) as typeof c.model;
    for (const c of p.cases) if (!c.model && !c.parent) throw new Error(`Case "${c.name}" has no model.`);
    p.cases = resolveCases(p.cases.map((c) => (c.model ? c : { ...c, model: undefined as never })));
    for (const c of p.cases) if (!c.model) throw new Error(`Case "${c.name}": its parent case is missing.`);
  }
  // one background picture became a list of drawings
  if (p.background?.src) { const b = p.background; p.backdrops = [pictureDrop(b.attribution ? 'Map' : 'Picture', b.src, { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }, { opacity: b.opacity, on: b.visible, ...(b.attribution ? { id: 'basemap', attribution: b.attribution } : {}) }), ...(p.backdrops ?? [])]; }
  delete p.background; for (const c of p.cases ?? []) { delete (c.model as Network).background; delete (c.model as Network).backdrops; }
  delete p.fileVersion;
  delete p.app;
  return p;
}

/** Serialise a project for saving. */
export function projectJson(net: Network): string {
  return JSON.stringify({ app: 'SurgeSpace', fileVersion: FILE_VERSION, ...net, ...(net.cases ? { cases: casesForFile(net.cases) } : {}) }, null, 1);
}
