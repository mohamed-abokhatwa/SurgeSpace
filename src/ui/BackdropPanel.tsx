// Drawings under the model: CAD files, GIS layers, pictures and PDF sheets, each with its layers, colour and strength, and its place.
import { useState } from 'react';
import { placeByPoints, placeOver, placedBox, type Pt } from '../app/backdrop';
import { BACKDROP_TYPES, openDrawings, openPicture, type DrawingUnit } from '../app/backdropFiles';
import { tr } from '../app/i18n';
import type { Backdrop, Network } from '../engine/types';
import { QNum } from './Properties';

type Aim = { label: string; onPoint: (p: { x: number; y: number }, node?: string) => void } | null;
export interface BackdropProps { net: Network; setDrops: (f: (d: Backdrop[]) => Backdrop[], label?: string, crs?: Network['crs']) => void; onToast: (m: string[]) => void; onShow: (box: { x0: number; y0: number; x1: number; y1: number }) => void; aim: Aim; setAim: (a: Aim) => void; onMap: () => void }
const COLOURS = ['#6b7a8d', '#1f6feb', '#0f766e', '#b45309', '#a21caf', '#b91c1c'];
const readUrl = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f); });
const sizeOf = (src: string) => new Promise<{ w: number; h: number }>((ok, no) => { const i = new Image(); i.onload = () => ok({ w: i.width, h: i.height }); i.onerror = () => no(new Error('This picture cannot be read.')); i.src = src; });

export function BackdropPanel({ net, setDrops, onToast, onShow, aim, setAim, onMap }: BackdropProps) {
  const drops = net.backdrops ?? [], [busy, setBusy] = useState(false), [unit, setUnit] = useState<DrawingUnit>('auto'), [open, setOpen] = useState<string | null>(null), [over, setOver] = useState(false);
  const one = (id: string, f: (b: Backdrop) => Backdrop, label = 'Background') => setDrops((d) => d.map((b) => (b.id === id ? f(b) : b)), label);
  const take = async (list: FileList | File[]) => {
    const files = [...list]; if (!files.length) return; setBusy(true); await new Promise((r) => setTimeout(r, 30));
    const got: Backdrop[] = [], notes: string[] = []; let crs: Network['crs'];
    try {
      const e = (f: File) => f.name.split('.').pop()!.toLowerCase(), bare = (n: string) => n.replace(/\.\w+$/, '').toLowerCase(), vector = files.filter((f) => /^(dwg|dxf|shp|dbf|prj|cpg|zip|geojson|json|kml|kmz)$/.test(e(f))), pics = files.filter((f) => /^(png|jpe?g|webp|gif|bmp|pdf)$/.test(e(f)));
      if (!vector.length && !pics.length) throw new Error(tr('No drawing was found among these files. DWG, DXF, shapefile, GeoJSON, KML, pictures and PDF can be shown.'));
      if (vector.length) { const r = await openDrawings(await Promise.all(vector.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))), net, unit); got.push(...r.drops); notes.push(...r.notes); crs = r.crs; }
      for (const f of pics) {
        const wf = files.find((x) => /^(pgw|pngw|jgw|jpgw|wld)$/.test(e(x)) && bare(x.name) === bare(f.name)); let src: string, name = f.name;
        if (e(f) === 'pdf') { const { readDocument } = await import('../app/intake'), d = await readDocument(f); if (!d.pages.length) throw new Error(`${f.name}: ${tr('no page could be read.')}`); src = d.pages[0].image; if (d.pages.length > 1) { name = `${f.name} (1)`; notes.push(`${f.name}: ${tr('its first page is shown.')}`); } } else src = await readUrl(f);
        const { w, h } = await sizeOf(src), r = openPicture(name, src, w, h, wf && await wf.text(), net); got.push(r.drop); if (r.note) notes.push(r.note);
      }
      setDrops((d) => [...d, ...got], 'Add a background', crs); setOpen(got[0].id); if (notes.length) onToast(notes); if (!net.nodes.length || got.length) { const b = placedBox(got[0]); if (!net.nodes.length) onShow(b); }
    } catch (x) { onToast([(x as Error).message]); } finally { setBusy(false); }
  };
  const pick = () => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = BACKDROP_TYPES; i.onchange = () => void take(i.files ?? []); i.click(); };
  /** Two points of the drawing, each followed by the place it belongs to. */
  const lineUp = (b: Backdrop) => {
    const pts: Pt[] = [], ask = [tr('Click a clear point of the drawing (1 of 2)'), tr('Now click where that point belongs: a node of the model, or any place'), tr('Click a second point of the drawing, far from the first (2 of 2)'), tr('And where the second point belongs')];
    const next = (): Aim => ({ label: ask[pts.length], onPoint: (p, node) => { const n = pts.length % 2 && node ? net.nodes.find((x) => x.id === node) : undefined; pts.push(n ? [n.x, n.y] : [p.x, p.y]); if (pts.length < 4) return setAim(next()); setAim(null); if (Math.hypot(pts[2][0] - pts[0][0], pts[2][1] - pts[0][1]) < 1e-6 || Math.hypot(pts[3][0] - pts[1][0], pts[3][1] - pts[1][1]) < 1e-6) return onToast([tr('The two points must be apart.')]); one(b.id, (x) => placeByPoints(x, pts[0], pts[1], pts[2], pts[3]), 'Line up the background'); } });
    setAim(next());
  };
  return (
    <div className={`backdrops ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files); }}>
      <button className="btn primary small" style={{ width: '100%' }} disabled={busy} onClick={pick}>{busy ? tr('Reading…') : `+ ${tr('Add a drawing or picture')}`}</button>
      <p className="hint">{tr('DWG, DXF, shapefile (with its .dbf and .prj, or a zip), GeoJSON, Google Earth (KML, KMZ), a picture or a PDF sheet. They lie under the model and change nothing in it.')}</p>
      <button className="btn small" style={{ width: '100%' }} onClick={onMap}>{tr('Street or satellite map…')}</button>
      <label className="row small bd-unit"><span>{tr('Units of CAD files')}</span><select className="cell boxed" value={unit} onChange={(e) => setUnit(e.target.value as DrawingUnit)}><option value="auto">{tr('find out')}</option><option value="m">m</option><option value="mm">mm</option><option value="cm">cm</option><option value="ft">ft</option></select></label>
      {aim && <div className="bd-aim" role="status">{aim.label}<button className="linkbtn small" onClick={() => setAim(null)}>{tr('Cancel')}</button></div>}
      {[...drops].reverse().map((b) => {
        const on = open === b.id, i = drops.indexOf(b), set = (p: Partial<Backdrop>) => one(b.id, (x) => ({ ...x, ...p })), box = placedBox(b), lay = b.layers ?? [], shown = lay.filter((l) => l.on).length;
        return <section key={b.id} className={`bd ${b.on ? '' : 'off'}`}>
          <header><input type="checkbox" checked={b.on} onChange={(e) => set({ on: e.target.checked })} aria-label={`${tr('Show')} ${b.name}`} /><button className="bd-name" aria-expanded={on} onClick={() => setOpen(on ? null : b.id)} title={b.name}><b>{b.name}</b><small>{b.kind === 'picture' ? tr('picture') : `${b.kind === 'cad' ? 'CAD' : 'GIS'} · ${shown} / ${lay.length} ${tr('layers')}`}</small></button><span className="muted">{on ? '▴' : '▾'}</span></header>
          {on && <div className="bd-body">
            <label className="bd-op"><span>{tr('Strength')}</span><input type="range" min={5} max={100} value={Math.round(b.opacity * 100)} onChange={(e) => set({ opacity: Number(e.target.value) / 100 })} /><em>{Math.round(b.opacity * 100)} %</em></label>
            {b.layers && <div className="bd-col">{COLOURS.map((c) => <button key={c} className={`bd-dot ${!b.own && (b.color ?? COLOURS[0]) === c ? 'on' : ''}`} style={{ background: c }} onClick={() => set({ color: c === COLOURS[0] ? undefined : c, own: false })} aria-label={`${tr('Colour')} ${c}`} />)}{lay.some((l) => l.color) && <label className="row small"><input type="checkbox" checked={!!b.own} onChange={(e) => set({ own: e.target.checked })} />{tr('its own colours')}</label>}{lay.some((l) => l.texts) && <label className="row small"><input type="checkbox" checked={!b.noText} onChange={(e) => set({ noText: !e.target.checked })} />{tr('texts')}</label>}</div>}
            {lay.length > 1 && <><div className="row small bd-all"><button className="linkbtn small" onClick={() => set({ layers: lay.map((l) => ({ ...l, on: true })) })}>{tr('All layers')}</button><button className="linkbtn small" onClick={() => set({ layers: lay.map((l) => ({ ...l, on: false })) })}>{tr('None')}</button></div>
              <div className="bd-layers">{lay.map((l, k) => <label key={l.name} title={l.name}><input type="checkbox" checked={l.on} onChange={(e) => set({ layers: lay.map((x, j) => (j === k ? { ...x, on: e.target.checked } : x)) })} /><i style={{ background: (b.own && l.color) || b.color || COLOURS[0] }} /><span>{l.name}</span><em>{l.count.toLocaleString()}</em></label>)}</div></>}
            <div className="row bd-act"><button className="btn small" onClick={() => onShow(box)}>{tr('Show it')}</button><button className="btn small" onClick={() => lineUp(b)}>{tr('Line up with two points')}</button>{net.nodes.length > 0 && <button className="btn small" onClick={() => one(b.id, (x) => placeOver(x, net, x.kind === 'picture'))}>{tr('Put over the model')}</button>}{(b.dx !== 0 || b.dy !== 0 || b.scale !== 1) && <button className="btn small" onClick={() => set({ dx: 0, dy: 0, scale: 1 })}>{tr('Its own place')}</button>}</div>
            <details><summary>{tr('Place and size')}</summary><div className="grid2"><QNum label={tr('Left (X)')} q="length" value={box.x0} onChange={(v) => v !== undefined && set({ dx: v - b.x0 })} /><QNum label={tr('Bottom (Y)')} q="length" value={box.y0} onChange={(v) => v !== undefined && set({ dy: v - b.y0 })} /><QNum label={tr('Width')} q="length" value={box.x1 - box.x0} onChange={(v) => v !== undefined && v > 0 && set({ scale: v / (b.x1 - b.x0) })} /></div></details>
            <div className="row bd-act">{i < drops.length - 1 && <button className="linkbtn small" onClick={() => setDrops((d) => { const a = [...d]; [a[i], a[i + 1]] = [a[i + 1], a[i]]; return a; })}>{tr('Bring forward')}</button>}{i > 0 && <button className="linkbtn small" onClick={() => setDrops((d) => { const a = [...d]; [a[i], a[i - 1]] = [a[i - 1], a[i]]; return a; })}>{tr('Send back')}</button>}<button className="linkbtn small" onClick={() => setDrops((d) => d.filter((x) => x.id !== b.id), 'Remove a background')}>{tr('Remove')}</button></div>
          </div>}
        </section>;
      })}
    </div>
  );
}
