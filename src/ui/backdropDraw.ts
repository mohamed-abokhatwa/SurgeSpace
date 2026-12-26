// Drawings under the model on the screen: paths are built once for a drawing, painted into a picture for the view, and the picture is moved
// along while the view changes, so that a drawing with a million points does not slow the map or the playback.
import { unpackLines } from '../app/backdrop';
import type { Backdrop, BackdropLayer } from '../engine/types';

const paths = new WeakMap<BackdropLayer, { line?: Path2D; dots?: number[][] }>();
function pathOf(l: BackdropLayer) { let p = paths.get(l); if (p) return p; p = {}; if (l.lines) { const q = new Path2D(); for (const s of unpackLines(l.lines)) s.forEach(([x, y], i) => (i ? q.lineTo(x, -y) : q.moveTo(x, -y))); p.line = q; } if (l.dots) p.dots = unpackLines(l.dots)[0]; paths.set(l, p); return p; }

export interface BackView { s: number; ox: number; oy: number; w: number; h: number; dpr: number }
export interface BackLook { ink: string; dark: boolean }
/** Colours of a drawing made for black paper, or for white, so that they can be seen on this one. */
function seen(hex: string, dark: boolean): string { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), y = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; if (dark ? y > 90 : y < 165) return hex; const k = dark ? 0.55 : Math.min(1, 150 / y); return `rgb(${c.map((v) => Math.round(dark ? v + (255 - v) * k : v * k)).join()})`; }

/** One drawing, painted at its place. */
export function paintBackdrop(ctx: CanvasRenderingContext2D, b: Backdrop, v: BackView, look: BackLook) {
  if (!b.layers) return; const X0 = (b.x0 + b.dx - v.ox) * v.s, Y0 = (-(b.y0 + b.dy) - v.oy) * v.s, k = v.s * b.scale; ctx.lineJoin = 'round';
  for (const l of [...b.layers].reverse()) {
    if (!l.on) continue; const p = pathOf(l), col = b.own && l.color ? seen(l.color, look.dark) : b.color ?? look.ink; ctx.strokeStyle = col; ctx.fillStyle = col;
    if (p.line) { ctx.setTransform(k * v.dpr, 0, 0, k * v.dpr, X0 * v.dpr, Y0 * v.dpr); ctx.lineWidth = 1 / k; ctx.stroke(p.line); }
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    if (p.dots) for (const [x, y] of p.dots) { const sx = X0 + x * k, sy = Y0 - y * k; if (sx > -4 && sy > -4 && sx < v.w + 4 && sy < v.h + 4) ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3); }
    if (l.texts && !b.noText) for (const [x, y, h, rot, t] of l.texts) { const px = b.kind === 'gis' ? 11 : h * k; if (px < 5.5 || px > 400 || (b.kind === 'gis' && k < 0.05)) continue; const sx = X0 + x * k, sy = Y0 - y * k; if (sx < -600 || sy < -400 || sx > v.w + 400 || sy > v.h + 400) continue; ctx.save(); ctx.translate(sx, sy); if (rot) ctx.rotate((-rot * Math.PI) / 180); ctx.font = `${px.toFixed(1)}px sans-serif`; ctx.textAlign = 'left'; ctx.direction = 'ltr'; ctx.fillText(t, b.kind === 'gis' ? 4 : 0, b.kind === 'gis' ? -4 : 0); ctx.restore(); }
  }
}

/** The drawings of a project as one picture for a view. `draw` says whether the picture is already right for the view. */
export class BackPicture {
  private c: HTMLCanvasElement | null = null; private at: BackView | null = null; private key: unknown = null; private slow = 0; private moved = 0;
  draw(ctx: CanvasRenderingContext2D, drops: Backdrop[], v: BackView, look: BackLook, key: unknown, now: number): boolean {
    const list = drops.filter((b) => b.on && b.layers); if (!list.length) return true;
    const a = this.at, same = !!a && this.key === key && a.w === v.w && a.h === v.h && a.dpr === v.dpr, still = same && a!.s === v.s && a!.ox === v.ox && a!.oy === v.oy;
    if (same && !still) { if (!this.moved) this.moved = now; } // a slow drawing follows the view as a picture, and is painted again when the view rests or after a while
    if (!still && (!same || this.slow < 14 || now - this.moved > Math.max(140, this.slow * 3))) {
      const t = performance.now(), c = (this.c ??= document.createElement('canvas')); c.width = Math.round(v.w * v.dpr); c.height = Math.round(v.h * v.dpr); const g = c.getContext('2d')!;
      for (const b of list) { g.globalAlpha = Math.max(0.05, Math.min(1, b.opacity)); paintBackdrop(g, b, v, look); } this.at = { ...v }; this.key = key; this.slow = performance.now() - t; this.moved = 0;
    }
    const q = this.at!, k = v.s / q.s; ctx.drawImage(this.c!, (q.ox - v.ox) * v.s, (q.oy - v.oy) * v.s, v.w * k, v.h * k); return q.s === v.s && q.ox === v.ox && q.oy === v.oy;
  }
}
