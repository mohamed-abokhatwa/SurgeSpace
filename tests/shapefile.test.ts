// Shapefiles written by another program (pyshp, tests/fixtures/make-shapefiles.py) read into a network that runs.
import { readFileSync } from 'node:fs';
import { readPrj, shapefiles } from '../src/app/shapefile'; import { fromGeoJSON, guessFields } from '../src/app/exchange'; import { assumptions } from '../src/app/guess'; import { solveSteady } from '../src/engine/steady'; import { runTransient } from '../src/engine/transient';
let ok = 0, bad = 0; const t = (name: string, pass: boolean, info: unknown = '') => { if (pass) ok++; else bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info === '' ? '' : ` (${typeof info === 'string' ? info : JSON.stringify(info)})`}`); };
const file = (n: string) => ({ name: n, data: new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url))) });
{
  const s = await shapefiles([file('network-shp.zip')]), f = guessFields(s.g), { network: n, notes } = fromGeoJSON(s.g, f), at = (id: string) => n.nodes.find((x) => x.id === id), p = (id: string) => n.pipes.find((x) => x.id === id)!;
  t('five layers in a zip, with their coordinate system', s.g.features.length === 11 && s.crs?.kind === 'utm' && s.crs.zone === 37 && !s.crs.south);
  t('fields found by their names', f.pipeId === 'PIPE_ID' && f.id === 'NODE_ID', f); t('and the zone is not a level', f.elevation === 'ELEV' && f.diameter === 'DIAM_MM' && f.material === 'MATERIAL' && f.length === 'LEN_M' && f.level === 'WATER_LEV');
  const first = n.pipes.filter((x) => x.id.startsWith('M-2')); t('a main is parted at the tee and at the air valve that lie on it', first.length === 3 && Math.abs(first.reduce((a, x) => a + x.length, 0) - 812) < 0.01, first.map((x) => `${x.id} ${x.length.toFixed(1)} m`).join(', '));
  t('sizes, materials and wave speeds', p('M-1').diameter === 0.4 && p('M-1').material === 'Ductile iron (cement lined)' && p('M-1').wavespeed > 1000 && p('B-1').material === 'PVC-U' && p('B-1').wavespeed < 600 && p('M-3-1').material === 'PE100 (HDPE)', n.pipes.map((x) => `${x.id} ${x.wavespeed}`).join(', '));
  t('sources with their water levels', at('R-1')?.kind === 'reservoir' && at('R-1')?.head === 64 && at('R-2')?.head === 43 && at('J-1')?.elev === 21.5);
  t('the air valve and the line valve stand on the main', !!at('AV-1')?.airValve && at('AV-1')?.elev === 33 && n.valves.length === 1 && n.valves[0].from === 'V-1'); t('what the files do not say is marked as assumed', assumptions(n).some((x) => x.key === 'airValve' && x.ref.id === 'AV-1') && assumptions(n).length === 2 && Math.abs(at("J1")!.elev - 23.45) < 0.1, assumptions(n).map((x) => `${x.ref.id}:${x.key}`).join(' '));
  const st = solveSteady(n), q = st.flows.get('M-1')!; t('the network runs', st.converged && q > 0.05 && runTransient({ ...n, event: { kind: 'valveClose', targets: [n.valves[0].id], start: 1, duration: 5 }, settings: { ...n.settings, duration: 30, runLength: 'fixed' } }).ok, `${(1000 * q).toFixed(0)} L/s; ${notes.join(' ')}`);
}
{
  const s = await shapefiles([file('line-z-shp.zip')]), { network: n, notes } = fromGeoJSON(s.g), p = n.pipes[0];
  t('degrees become metres, and heights the long section', s.crs?.kind === 'utm' && Math.abs(p.length - 828) < 3 && p.profile?.[0].z === 18 && n.nodes.map((x) => x.elev).join() === '12,9', `${p.length.toFixed(1)} m; ${s.notes.join(' ')}`);
  t('a diameter of 12 is one of inches', Math.abs(p.diameter - 0.3048) < 1e-6 && notes.some((x) => /inches/.test(x)));
  let why = ''; try { await shapefiles([{ name: 'a.dbf', data: new Uint8Array(40) }]); } catch (e) { why = (e as Error).message; } t('without a .shp the reader says what to pick', /Pick the \.shp together/.test(why));
}
{
  const ft = readPrj('PROJCS["NAD_1983_StatePlane_Texas",GEOGCS["GCS",UNIT["Degree",0.0174532925199433]],UNIT["Foot_US",0.3048006096012192]]'), mer = readPrj('PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["x",UNIT["Degree",0.0174]],UNIT["Meter",1.0]]'), geo = readPrj('GEOGCS["GCS_WGS_1984",UNIT["Degree",0.0174532925199433]]');
  t('coordinate systems in feet, web maps and degrees', Math.abs(ft.unit - 0.3048006) < 1e-6 && !ft.degrees && mer.crs?.kind === 'webmercator' && geo.degrees);
  // a large layer is read quickly
  const N = 90, F: { type: 'Feature'; geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> }[] = []; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { if (i + 1 < N) F.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[i * 100, j * 100], [i * 100 + 100, j * 100]] }, properties: { DIA: 200 } }); if (j + 1 < N) F.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[i * 100, j * 100], [i * 100, j * 100 + 100]] }, properties: { DIA: 200 } }); }
  const t0 = Date.now(), big = fromGeoJSON({ type: 'FeatureCollection', features: F }).network, ms = Date.now() - t0; t('sixteen thousand pipes', big.pipes.length === 2 * N * (N - 1) && big.nodes.length === N * N && ms < 6000, `${big.pipes.length} pipes in ${ms} ms`);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
