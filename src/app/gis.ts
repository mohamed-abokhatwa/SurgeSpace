// GIS layers opened from the File menu: a GeoJSON file, or shapefiles (all files of the layers together, or a zip).
import { fromGeoJSON, type GeoJSON } from './exchange';
import { shapefiles, type NamedFile } from './shapefile';
import type { Network } from '../engine/types';

export async function openGis(files: NamedFile[]): Promise<{ network: Network; notes: string[] }> {
  const js = files.find((f) => /\.(geo)?json$/i.test(f.name)); let g: GeoJSON, crs: Network['crs'], said: string[] = [];
  if (js) { g = JSON.parse(new TextDecoder().decode(js.data)) as GeoJSON; if (g.type !== 'FeatureCollection') throw new Error('Not a GeoJSON FeatureCollection.'); }
  else { const s = await shapefiles(files); g = s.g; crs = s.crs; said = s.notes; }
  const r = fromGeoJSON(g); if (!r.network.pipes.length) throw new Error('These files hold no lines that could be pipes.');
  const names = [...new Set(files.map((f) => f.name.replace(/\.\w+$/, '')))];
  return { network: { ...r.network, name: names.length === 1 ? names[0] : 'GIS import', ...(crs ? { crs } : {}) }, notes: [`${r.network.pipes.length} pipes and ${r.network.nodes.length} nodes from ${names.join(', ')}. Fields were matched by name (id, elevation, diameter, material…).`, ...said, ...r.notes] };
}
