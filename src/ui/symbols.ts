// The drawing language of SurgeSpace. Every element has a shape of its own that says what it does, not only that it is there:
// a gate has its handwheel, a butterfly its disc, a check valve shows the way it lets through, an air valve the float that
// shuts it, a vessel the water it holds. In-line elements are drawn along +x and turned with the pipe; devices stand on a
// stem above their node. All are plain strokes on a canvas, so thousands stay fast, and they follow the light and dark themes.
import type { NetNode, Pump, Valve } from '../engine/types';

export interface Ink { ink: string; paper: string; muted: string; water: string; air: string; alarm: string; drive: string; sel: string }
export type C2D = CanvasRenderingContext2D;

const path = (c: C2D, pts: number[], close = false) => { c.beginPath(); for (let i = 0; i < pts.length; i += 2) if (i) c.lineTo(pts[i], pts[i + 1]); else c.moveTo(pts[i], pts[i + 1]); if (close) c.closePath(); };
const ring = (c: C2D, x: number, y: number, r: number) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); };

/** In-line valve, half length r, drawn along +x (from → to). `open` 0–1. */
export function drawValve(c: C2D, v: Pick<Valve, 'law' | 'check' | 'control' | 'orifice' | 'turbine' | 'pbv' | 'gpv'>, r: number, open: number, k: Ink, up = -1): void {
  const h = r * 0.62, shut = open <= 0.01, body = () => { path(c, [-r, -h, 0, 0, -r, h], true); c.fill(); c.stroke(); path(c, [r, -h, 0, 0, r, h], true); c.fill(); c.stroke(); };
  c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = k.ink; c.fillStyle = shut ? k.alarm : k.paper;
  const w = c.lineWidth, stem = (len: number) => { path(c, [0, 0, 0, up * len]); c.stroke(); };
  if (v.orifice) { // two plates that leave a gap
    c.lineWidth = w * 1.5; path(c, [0, -r * 0.95, 0, -r * 0.3]); c.stroke(); path(c, [0, r * 0.95, 0, r * 0.3]); c.stroke(); c.lineWidth = w; path(c, [-r * 0.32, -r * 0.95, r * 0.32, -r * 0.95]); c.stroke(); path(c, [-r * 0.32, r * 0.95, r * 0.32, r * 0.95]); c.stroke(); return;
  }
  if (v.check) { // the flap hangs from the top and opens the way the water goes
    c.beginPath(); c.roundRect(-r * 0.8, -h * 1.05, r * 1.6, h * 2.1, r * 0.25); c.fillStyle = k.paper; c.fill(); c.stroke();
    path(c, [-r * 0.42, h * 0.72, -r * 0.42, -h * 0.72]); c.stroke(); const a = shut ? 0 : 0.95; c.lineWidth = w * 1.5; c.strokeStyle = shut ? k.alarm : k.ink;
    path(c, [-r * 0.42, -h * 0.72, -r * 0.42 + Math.sin(a) * h * 1.4, -h * 0.72 + Math.cos(a) * h * 1.4]); c.stroke(); c.lineWidth = w; c.strokeStyle = k.ink;
    path(c, [r * 0.18, h * 0.42, r * 0.58, h * 0.42]); c.stroke(); path(c, [r * 0.42, h * 0.16, r * 0.62, h * 0.42, r * 0.42, h * 0.68]); c.stroke(); return;
  }
  if (v.control) { // a dome that is moved by the pressure, with the line it feels on the side it holds
    body(); stem(r * 0.95); const y = up * r * 0.95; c.beginPath(); c.arc(0, y, r * 0.5, up < 0 ? Math.PI : 0, up < 0 ? 0 : Math.PI); c.closePath(); c.fillStyle = k.paper; c.fill(); c.stroke();
    const t = v.control.type; if (t === 'FCV') { path(c, [-r * 0.22, y + up * r * 0.2, r * 0.22, y + up * r * 0.2]); c.stroke(); path(c, [r * 0.06, y + up * r * 0.33, r * 0.22, y + up * r * 0.2, r * 0.06, y + up * r * 0.07]); c.stroke(); }
    else { const s = t === 'PRV' ? 1 : -1; c.setLineDash([2, 2]); c.strokeStyle = k.water; path(c, [s * r * 0.5, y, s * r * 1.35, y, s * r * 1.35, 0]); c.stroke(); c.setLineDash([]); c.strokeStyle = k.ink; ring(c, s * r * 1.35, 0, w * 1.3); c.fillStyle = k.water; c.fill(); }
    return;
  }
  switch (v.law) {
    case 'butterfly': { // a disc on a spindle between two flanges; it turns with the stroke
      path(c, [-r * 0.55, -h * 1.25, -r * 0.55, h * 1.25]); c.stroke(); path(c, [r * 0.55, -h * 1.25, r * 0.55, h * 1.25]); c.stroke();
      const a = (1 - Math.max(0, Math.min(1, open))) * (Math.PI / 2 - 0.12) + 0.12, L = h * 1.02; c.lineWidth = w * 1.9; if (shut) c.strokeStyle = k.alarm; path(c, [-Math.cos(a) * L * 0.8, Math.sin(a) * L, Math.cos(a) * L * 0.8, -Math.sin(a) * L]); c.stroke(); c.lineWidth = w; ring(c, 0, 0, w * 1.5); c.fillStyle = shut ? k.alarm : k.ink; c.fill(); c.strokeStyle = k.ink; stem(0); return; }
    case 'ball': body(); ring(c, 0, 0, h * 0.62); c.fillStyle = shut ? k.alarm : k.paper; c.fill(); c.stroke(); if (!shut) { path(c, [-h * 0.62, 0, h * 0.62, 0]); c.stroke(); } path(c, [0, up * h * 0.62, 0, up * r * 0.95, r * 0.6, up * r * 0.95]); c.stroke(); return;
    case 'globe': body(); ring(c, 0, 0, h * 0.42); c.fillStyle = shut ? k.alarm : k.ink; c.fill(); stem(r); path(c, [-r * 0.42, up * r, r * 0.42, up * r]); c.stroke(); return;
    case 'needle': body(); path(c, [-r * 0.5, 0, r * 0.35, -h * 0.34, r * 0.35, h * 0.34], true); c.fillStyle = shut ? k.alarm : k.ink; c.fill(); stem(r); return;
    case 'gate': body(); stem(r); c.beginPath(); c.ellipse(0, up * r, r * 0.52, r * 0.16, 0, 0, Math.PI * 2); c.fillStyle = k.paper; c.fill(); c.stroke(); break;
    case 'curve': body(); stem(r * 0.8); c.beginPath(); c.moveTo(-r * 0.45, up * r * 0.85); c.quadraticCurveTo(0, up * r * 0.85, r * 0.05, up * r * 1.15); c.quadraticCurveTo(r * 0.12, up * r * 1.45, r * 0.5, up * r * 1.45); c.stroke(); break;
    default: body(); stem(r); path(c, [-r * 0.42, up * r, r * 0.42, up * r]); c.stroke();
  }
  if (!shut && open < 0.999) { c.fillStyle = k.alarm; c.globalAlpha = 0.85; c.fillRect(-w * 0.9, -h, w * 1.8, 2 * h * (1 - open)); c.globalAlpha = 1; }
}

const lum = (h: string) => { const m = /^#(..)(..)(..)/.exec(h); return m ? (0.3 * parseInt(m[1], 16) + 0.59 * parseInt(m[2], 16) + 0.11 * parseInt(m[3], 16)) / 255 : 1; };

/** A centrifugal pump cut open: the spiral casing that widens towards its outlet, the eye and the vanes of the impeller; suction from the
 *  left, outlet to the right, along +x. `turn` is the angle of the impeller, `speed` 0–1; a pump at rest has grey vanes. */
export function drawPump(c: C2D, p: Pick<Pump, 'checkValve'> & { submersible?: unknown; on?: boolean }, r: number, turn: number, speed: number, k: Ink, live: boolean): void {
  const dark = lum(k.paper) < 0.5, w = c.lineWidth, run = Math.max(0, Math.min(1, Math.abs(speed))), still = p.on === false || (live && run < 0.02), N = 40; c.lineJoin = 'round'; c.lineCap = 'round';
  const steel = c.createLinearGradient(0, -r, 0, r); steel.addColorStop(0, dark ? '#4b5b75' : '#f6f8fc'); steel.addColorStop(1, dark ? '#26334a' : '#c2cfe2');
  // the casing: a spiral that grows round to the outlet, brought back to the axis
  c.beginPath(); for (let i = 0; i <= N; i++) { const a = Math.PI * (0.12 + (i / N) * 1.72), q = r * (0.93 + (0.27 * i) / N); if (i) c.lineTo(Math.cos(a) * q, Math.sin(a) * q); else c.moveTo(Math.cos(a) * q, Math.sin(a) * q); }
  c.lineTo(r * 1.5, -r * 0.42); c.lineTo(r * 1.5, r * 0.36); c.closePath(); c.fillStyle = steel; c.fill(); c.strokeStyle = k.ink; c.stroke();
  ring(c, 0, 0, r * 0.84); c.fillStyle = k.paper; c.fill(); c.lineWidth = w * 0.7; c.stroke(); c.lineWidth = w;
  // the impeller
  const v = r * 0.84; c.save(); c.rotate(turn || 0.3); c.fillStyle = still ? k.muted : k.drive; c.globalAlpha = still ? 0.8 : live ? 0.45 + 0.55 * run : 1;
  for (let i = 0; i < 6; i++) { c.rotate(Math.PI / 3); c.beginPath(); c.moveTo(v * 0.2, 0); c.quadraticCurveTo(v * 0.62, -v * 0.1, v * 0.8, v * 0.36); c.quadraticCurveTo(v * 0.52, v * 0.2, v * 0.2, v * 0.13); c.fill(); }
  ring(c, 0, 0, v * 0.2); c.fill(); c.globalAlpha = 1; ring(c, 0, 0, v * 0.08); c.fillStyle = k.paper; c.fill(); c.restore();
  // flanges at the suction and at the outlet
  c.strokeStyle = k.ink; c.fillStyle = dark ? '#3b4a63' : '#b9c6da'; for (const [x, h, t] of [[1.52, 1.15, 0.24], [-1.22, 1, 0.22]]) { c.beginPath(); c.roundRect(r * (x - t / 2), (-h / 2) * r, t * r, h * r, t * r * 0.3); c.fill(); c.stroke(); }
  if (p.checkValve) { const x = r * 2.12; path(c, [x, -r * 0.4, x, r * 0.4]); c.stroke(); path(c, [x - r * 0.34, -r * 0.3, x, 0, x - r * 0.34, r * 0.3], true); c.fillStyle = k.paper; c.fill(); c.stroke(); }
}

/** A pump that hangs in the water: motor below, bowls above, the riser going up. Drawn upright, foot at (0, 0), height h. */
export function drawSubmersible(c: C2D, h: number, speed: number, k: Ink, live: boolean): void {
  const w = h * 0.34; c.lineJoin = 'round'; c.strokeStyle = k.ink;
  c.beginPath(); c.roundRect(-w / 2, -h * 0.46, w, h * 0.46, w * 0.3); c.fillStyle = k.drive; c.globalAlpha = live ? 0.3 + 0.7 * speed : 1; c.fill(); c.globalAlpha = 1; c.stroke();
  for (let i = 0; i < 3; i++) { path(c, [-w * 0.42, -h * (0.5 + i * 0.13), w * 0.42, -h * (0.5 + i * 0.13), w * 0.26, -h * (0.6 + i * 0.13), -w * 0.26, -h * (0.6 + i * 0.13)], true); c.fillStyle = k.paper; c.fill(); c.stroke(); }
}

/** A reservoir: open water between banks, whose level does not follow the flow. */
export function drawReservoir(c: C2D, r: number, k: Ink, wave = 0): void {
  const t = -r * 0.62, b = r * 0.62, y = -r * 0.3 + wave * 0.6, side = (yy: number) => r * 1.12 - ((yy - t) / (b - t)) * r * 0.42; c.lineJoin = 'round'; c.lineCap = 'round';
  path(c, [-side(t), t, -side(b), b, side(b), b, side(t), t], true); c.fillStyle = k.paper; c.fill();
  path(c, [-side(y), y, -side(b), b, side(b), b, side(y), y], true); c.fillStyle = k.water; c.globalAlpha = 0.28; c.fill(); c.globalAlpha = 1;
  const w = c.lineWidth; c.strokeStyle = k.water; c.lineWidth = w * 0.9; path(c, [-side(y) + 1, y, side(y) - 1, y]); c.stroke();
  path(c, [-r * 0.2, y - r * 0.3, r * 0.2, y - r * 0.3, 0, y - 1], true); c.fillStyle = k.water; c.fill();
  c.lineWidth = w * 0.7; for (const [f, h] of [[0.42, 0.34], [0.26, 0.64]]) { const yy = y + (b - y) * h; path(c, [-r * f, yy, r * f, yy]); c.stroke(); }
  c.strokeStyle = k.ink; c.lineWidth = w; path(c, [-side(t), t, -side(b), b, side(b), b, side(t), t]); c.stroke();
}

/** A tank or sump. `share` of its height that is full. */
export function drawTank(c: C2D, r: number, share: number, k: Ink, wave = 0): void {
  const t = -r * 0.72, b = r * 0.72, y = b - (b - t) * Math.max(0.06, Math.min(0.94, share)) + wave; c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath(); c.moveTo(-r, t); c.lineTo(-r, b - r * 0.2); c.quadraticCurveTo(-r, b, -r + r * 0.2, b); c.lineTo(r - r * 0.2, b); c.quadraticCurveTo(r, b, r, b - r * 0.2); c.lineTo(r, t); c.fillStyle = k.paper; c.fill();
  c.save(); c.clip(); c.fillStyle = k.water; c.globalAlpha = 0.28; c.fillRect(-r, y, 2 * r, b - y); c.globalAlpha = 1; c.restore();
  const w = c.lineWidth; c.strokeStyle = k.water; c.lineWidth = w * 0.9; path(c, [-r + 1, y, r - 1, y]); c.stroke(); // the water surface and its mark
  path(c, [-r * 0.2, y - r * 0.32, r * 0.2, y - r * 0.32, 0, y - 1], true); c.fillStyle = k.water; c.fill();
  c.strokeStyle = k.ink; c.lineWidth = w; c.beginPath(); c.moveTo(-r, t); c.lineTo(-r, b - r * 0.2); c.quadraticCurveTo(-r, b, -r + r * 0.2, b); c.lineTo(r - r * 0.2, b); c.quadraticCurveTo(r, b, r, b - r * 0.2); c.lineTo(r, t); c.stroke();
}

export type DeviceKind = 'vessel' | 'dip' | 'air' | 'standpipe' | 'feed' | 'sav' | 'relief' | 'blowoff' | 'disc';
/** Devices of a node in the order they are drawn, left to right. */
export function devicesOf(n: NetNode): DeviceKind[] {
  const o: DeviceKind[] = []; if (n.relief) o.push('relief'); if (n.sav) o.push('sav'); if (n.vessel) o.push(n.vessel.dipTube ? 'dip' : 'vessel'); if (n.airValve) o.push('air'); if (n.tank) o.push(n.tank.oneWay ? 'feed' : 'standpipe'); if (n.outlet) o.push(n.outlet.trigger === 'pressure' ? 'disc' : 'blowoff'); return o;
}
export interface DeviceLook { /** Water share of a tank, 0–1. */ fill?: number; /** Air or water passing. */ active?: boolean; form?: string; off?: boolean; bladder?: boolean; pulse?: number }
/** A device standing on its node at (0, 0), u = its unit size (about 10 px). Returns its height. */
export function drawDevice(c: C2D, d: DeviceKind, u: number, look: DeviceLook, k: Ink): number {
  const w = c.lineWidth; c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = k.ink; const f = Math.max(0, Math.min(1, look.fill ?? 0.5)), stem = (h: number) => { path(c, [0, 0, 0, -h]); c.stroke(); };
  if (look.off) { c.globalAlpha = 0.4; c.setLineDash([2, 2]); }
  const done = (h: number) => { c.globalAlpha = 1; c.setLineDash([]); c.lineWidth = w; return h; };
  const water = (draw: () => void, x: number, y: number, ww: number, hh: number) => { c.save(); draw(); c.clip(); c.fillStyle = k.water; c.globalAlpha *= 0.55; c.fillRect(x, y + hh * (1 - f), ww, hh * f); c.restore(); path(c, [x + w, y + hh * (1 - f), x + ww - w, y + hh * (1 - f)]); c.strokeStyle = k.water; c.stroke(); c.strokeStyle = k.ink; };
  switch (d) {
    case 'vessel': case 'dip': {
      const lying = look.form === 'horizontal', ball = look.form === 'sphere', W = lying ? u * 2.9 : ball ? u * 2 : u * 1.45, H = lying ? u * 1.4 : ball ? u * 2 : u * 2.7, s = u * 0.8, shell = () => { c.beginPath(); c.roundRect(-W / 2, -s - H, W, H, Math.min(W, H) / 2); };
      stem(s); shell(); c.fillStyle = k.paper; c.fill(); water(shell, -W / 2, -s - H, W, H); shell(); c.stroke();
      path(c, [-W * 0.32, -s + u * 0.02, -W * 0.42, -s + u * 0.5]); c.stroke(); path(c, [W * 0.32, -s + u * 0.02, W * 0.42, -s + u * 0.5]); c.stroke();
      if (look.bladder) { c.setLineDash([2, 1.6]); c.beginPath(); c.ellipse(0, -s - H * 0.62, W * 0.32, H * 0.26, 0, 0, Math.PI * 2); c.strokeStyle = k.air; c.stroke(); c.setLineDash([]); c.strokeStyle = k.ink; }
      if (d === 'dip') { const g = u * 0.22; path(c, [-g, -s - H - u * 0.55, -g, -s - H * 0.42]); c.stroke(); path(c, [g, -s - H - u * 0.55, g, -s - H * 0.42]); c.stroke(); path(c, [-g * 2, -s - H - u * 0.55, g * 2, -s - H - u * 0.55]); c.stroke(); return done(s + H + u * 0.6); }
      return done(s + H); }
    case 'air': { // body with the ball float that shuts the opening, and a cowl over it
      const s = u * 0.55, W = u * 1.05, H = u * 1.35, y = -s - H; stem(s);
      c.beginPath(); c.moveTo(-W * 0.3, -s); c.lineTo(-W / 2, -s - H * 0.28); c.lineTo(-W / 2, y + H * 0.12); c.quadraticCurveTo(-W / 2, y, -W * 0.3, y); c.lineTo(W * 0.3, y); c.quadraticCurveTo(W / 2, y, W / 2, y + H * 0.12); c.lineTo(W / 2, -s - H * 0.28); c.lineTo(W * 0.3, -s); c.closePath();
      c.fillStyle = k.paper; c.fill(); c.stroke();
      const by = look.active ? -s - H * 0.36 : y + H * 0.33; ring(c, 0, by, W * 0.27); c.fillStyle = look.active ? k.paper : k.air; c.fill(); c.strokeStyle = k.air; c.stroke(); c.strokeStyle = k.ink;
      const cy = y - u * 0.3; path(c, [-W * 0.2, y, -W * 0.2, cy]); c.stroke(); path(c, [W * 0.2, y, W * 0.2, cy]); c.stroke(); c.beginPath(); c.moveTo(-W * 0.62, cy + u * 0.12); c.quadraticCurveTo(0, cy - u * 0.42, W * 0.62, cy + u * 0.12); c.closePath(); c.fillStyle = k.paper; c.fill(); c.stroke();
      if (look.form === 'threeStage') { path(c, [W / 2, y + H * 0.24, W * 0.85, y + H * 0.24, W * 0.85, y - u * 0.08]); c.stroke(); ring(c, W * 0.85, y - u * 0.16, w * 1.1); c.fillStyle = k.air; c.fill(); }
      if (look.active) { const q = (look.pulse ?? 0) % 1; c.strokeStyle = k.air; c.globalAlpha = 1 - q * 0.7; for (const sx of [-1, 1]) { path(c, [sx * W * (0.95 + 0.35 * q), cy - u * 0.05 - u * 0.3 * q, sx * W * (0.75 + 0.35 * q), cy + u * 0.12 - u * 0.3 * q]); c.stroke(); } }
      return done(s + H + u * 0.7); }
    case 'standpipe': case 'feed': {
      const feed = d === 'feed', W = feed ? u * 1.7 : u * 0.95, H = feed ? u * 1.35 : u * 2.9, s = feed ? u * 1.35 : u * 0.45, shell = () => { c.beginPath(); c.rect(-W / 2, -s - H, W, H); }; stem(s); shell(); c.fillStyle = k.paper; c.fill(); water(shell, -W / 2, -s - H, W, H); path(c, [-W / 2, -s - H, -W / 2, -s, W / 2, -s, W / 2, -s - H]); c.stroke();
      if (feed) { path(c, [-u * 0.36, -s * 0.78, u * 0.36, -s * 0.78, 0, -s * 0.3], true); c.fillStyle = k.paper; c.fill(); c.stroke(); path(c, [-u * 0.36, -s * 0.28, u * 0.36, -s * 0.28]); c.stroke(); } else { path(c, [W / 2, -s - H * 0.94, W * 0.95, -s - H * 0.94, W * 0.95, -s - H * 0.8]); c.stroke(); }
      return done(s + H); }
    case 'relief': case 'sav': { // angle valve: water comes from below and leaves to the side; a spring, or a pilot that acts first
      const s = u * 0.5, h = u * 0.62; stem(s); c.fillStyle = look.active ? k.alarm : k.paper; const y = -s - h; path(c, [-h * 0.72, -s, h * 0.72, -s, 0, y], true); c.fill(); c.stroke(); path(c, [h * 1.05, y - h * 0.72, h * 1.05, y + h * 0.72, 0, y], true); c.fill(); c.stroke();
      if (d === 'relief') { const g = u * 0.26, z = [0, y]; for (let i = 1; i <= 5; i++) z.push(i % 2 ? g : -g, y - (i * u) / 5.2); z.push(0, y - u * 1.15); path(c, z); c.stroke(); path(c, [-g * 1.5, y - u * 1.15, g * 1.5, y - u * 1.15]); c.stroke(); return done(s + h + u * 1.2); }
      path(c, [0, y, 0, y - u * 0.55]); c.stroke(); c.beginPath(); c.arc(0, y - u * 0.55, u * 0.46, Math.PI, 0); c.closePath(); c.fillStyle = k.paper; c.fill(); c.stroke(); path(c, [-u * 0.1, y - u * 0.95, u * 0.1, y - u * 0.78, -u * 0.1, y - u * 0.74, u * 0.1, y - u * 0.6]); c.strokeStyle = k.alarm; c.stroke();
      return done(s + h + u * 1.05); }
    case 'blowoff': { const s = u * 0.8; stem(s); path(c, [-u * 0.45, -s, u * 0.45, -s, u * 0.26, -s - u * 0.55, -u * 0.26, -s - u * 0.55], true); c.fillStyle = look.active ? k.water : k.paper; c.fill(); c.stroke(); if (look.active) { const q = (look.pulse ?? 0) % 1; c.strokeStyle = k.water; for (const a of [-0.5, 0, 0.5]) { path(c, [Math.sin(a) * u * (0.6 + q), -s - u * (0.75 + 0.6 * q), Math.sin(a) * u * (0.9 + q), -s - u * (1.05 + 0.6 * q)]); c.stroke(); } } return done(s + u * 0.6); }
    case 'disc': { const s = u * 0.8; stem(s); path(c, [-u * 0.62, -s, u * 0.62, -s]); c.stroke(); path(c, [-u * 0.62, -s - u * 0.5, u * 0.62, -s - u * 0.5]); c.stroke(); c.beginPath(); c.moveTo(-u * 0.45, -s - u * 0.25); if (look.active) { c.lineTo(-u * 0.1, -s - u * 0.6); c.moveTo(u * 0.45, -s - u * 0.25); c.lineTo(u * 0.1, -s - u * 0.6); } else c.quadraticCurveTo(0, -s - u * 0.55, u * 0.45, -s - u * 0.25); c.strokeStyle = k.alarm; c.stroke(); return done(s + u * 0.6); }
  }
}
