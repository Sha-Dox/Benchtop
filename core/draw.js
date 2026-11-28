// SVG drawing helpers for the three views. Every helper returns plain strings so the
// same code renders in the browser and in server-side exports.
import { esc, r2 } from './util.js';

export const SCH = '#1d2433';            // schematic ink
export const SILK = '#f4f4f0';           // pcb silkscreen
export const COPPER = '#d4a24c';
export const FONT = "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif";
export const MONO = "'SF Mono', Menlo, Consolas, monospace";

export function text(x, y, s, o = {}) {
  const { size = 6, anchor = 'middle', fill = SCH, weight = 400, family = FONT, rotate, baseline = 'central', cls, opacity } = o;
  const tr = rotate ? ` transform="rotate(${rotate} ${r2(x)} ${r2(y)})"` : '';
  return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" font-family="${family}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="${baseline}" fill="${fill}"${opacity != null ? ` opacity="${opacity}"` : ''}${cls ? ` class="${cls}"` : ''}${tr}>${esc(s)}</text>`;
}

export const line = (x1, y1, x2, y2, o = {}) =>
  `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="${o.stroke || SCH}" stroke-width="${o.w ?? 1}" stroke-linecap="${o.cap || 'round'}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}/>`;

export const poly = (pts, o = {}) =>
  `<polyline points="${pts.map(p => r2(p[0]) + ',' + r2(p[1])).join(' ')}" fill="${o.fill || 'none'}" stroke="${o.stroke || SCH}" stroke-width="${o.w ?? 1}" stroke-linejoin="round" stroke-linecap="round"/>`;

export const polygon = (pts, o = {}) =>
  `<polygon points="${pts.map(p => r2(p[0]) + ',' + r2(p[1])).join(' ')}" fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.w ?? 1}" stroke-linejoin="round"/>`;

export const rect = (x, y, w, h, o = {}) =>
  `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}"${o.rx ? ` rx="${o.rx}"` : ''} fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.w ?? 1}"${o.opacity != null ? ` opacity="${o.opacity}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}/>`;

export const circle = (cx, cy, r, o = {}) =>
  `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r)}" fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.w ?? 1}"${o.opacity != null ? ` opacity="${o.opacity}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}/>`;

export const path = (d, o = {}) =>
  `<path d="${d}" fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.w ?? 1}" stroke-linejoin="round" stroke-linecap="round"${o.opacity != null ? ` opacity="${o.opacity}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}/>`;

export function box(pins, extra = 2) {
  const xs = Object.values(pins).map(p => p[0]), ys = Object.values(pins).map(p => p[1]);
  const x0 = Math.min(...xs) - extra, y0 = Math.min(...ys) - extra;
  return [x0, y0, Math.max(...xs) + extra - x0, Math.max(...ys) + extra - y0];
}

// ───────────────────────── Schematic symbols ─────────────────────────
// Pins sit on the 0.1" (10 unit) grid at the end of each lead.

export function schTwoLead(body, len = 40) {
  return { svg: body, pins: { '1': [0, 0], '2': [len, 0] }, box: [-1, -10, len + 2, 20] };
}

export function schResistor() {
  const z = [[0, 0], [10, 0], [11.5, -4], [14.5, 4], [17.5, -4], [20.5, 4], [23.5, -4], [26.5, 4], [28.5, 0], [40, 0]];
  return schTwoLead(poly(z));
}

export function schVarResistor(kind) {
  const base = schResistor();
  let extra = '';
  if (kind === 'ldr') {
    extra = arrow(4, -16, 13, -8) + arrow(10, -18, 19, -10);
  } else if (kind === 'ntc') {
    extra = poly([[10, 9], [16, 9], [30, -9]]) + text(32, 9, '-t°', { size: 5 });
  }
  return { ...base, svg: base.svg + extra, box: [-1, -20, 42, 30] };
}

function arrow(x1, y1, x2, y2, o = {}) {
  const a = Math.atan2(y2 - y1, x2 - x1), s = 3;
  const p1 = [x2 - s * Math.cos(a - 0.45), y2 - s * Math.sin(a - 0.45)];
  const p2 = [x2 - s * Math.cos(a + 0.45), y2 - s * Math.sin(a + 0.45)];
  return line(x1, y1, x2, y2, o) + polygon([[x2, y2], p1, p2], { fill: o.stroke || SCH });
}
export { arrow as schArrow };

export function schPot() {
  const r = schResistor();
  return {
    svg: r.svg + arrow(20, -20, 20, -5.5),
    pins: { '1': [0, 0], '2': [20, -20], '3': [40, 0] },
    box: [-1, -21, 42, 28],
  };
}

export function schCap(polar) {
  let s = line(0, 0, 17, 0) + line(17, -8, 17, 8, { w: 1.4 });
  if (polar) s += path('M 25 -8 Q 21 0 25 8', { stroke: SCH, w: 1.4 }) + line(21.5, 0, 40, 0) + text(12, -7, '+', { size: 6 });
  else s += line(23, -8, 23, 8, { w: 1.4 }) + line(23, 0, 40, 0);
  return schTwoLead(s);
}

export function schInductor() {
  let d = 'M 0 0 L 8 0';
  for (let i = 0; i < 4; i++) d += ` a 3 3 0 0 1 6 0`;
  d += ' L 40 0';
  return schTwoLead(path(d, { stroke: SCH }));
}

export function schCrystal() {
  return schTwoLead(line(0, 0, 13, 0) + line(13, -7, 13, 7, { w: 1.3 }) + rect(16, -8, 8, 16, { stroke: SCH }) + line(27, -7, 27, 7, { w: 1.3 }) + line(27, 0, 40, 0));
}

export function schDiode({ led = false, zener = false, color = SCH } = {}) {
  let s = line(0, 0, 13, 0) + polygon([[13, -7], [13, 7], [26, 0]], { fill: led ? color : 'none', stroke: SCH }) + line(26, 0, 40, 0);
  if (zener) s += poly([[23, -9], [26, -7], [26, 7], [29, 9]]);
  else s += line(26, -7, 26, 7, { w: 1.3 });
  if (led) s += arrow(19, -9, 25, -16) + arrow(24, -7, 30, -14);
  return { svg: s, pins: { anode: [0, 0], cathode: [40, 0] }, box: [-1, -17, 42, 26] };
}

export function schRGB() {
  // common cathode: R,G,B anodes on the left, cathode right
  let s = '';
  const ys = [-20, 0, 20], cols = ['#d33', '#2a2', '#36c'];
  ys.forEach((y, i) => {
    s += line(0, y, 12, y) + polygon([[12, y - 5], [12, y + 5], [22, y]], { fill: cols[i], stroke: SCH }) + line(22, y - 5, 22, y + 5, { w: 1.3 }) + line(22, y, 30, y);
  });
  s += line(30, -20, 30, 20) + line(30, 0, 40, 0);
  return { svg: s, pins: { red: [0, -20], green: [0, 0], blue: [0, 20], cathode: [40, 0] }, box: [-1, -26, 42, 52] };
}

export function schSwitch() {
  const s = line(0, 0, 12, 0) + circle(13.5, 0, 1.6, { stroke: SCH, fill: '#fff' }) + line(14.5, -1, 27, -8, { w: 1.2 }) + circle(26.5, 0, 1.6, { stroke: SCH, fill: '#fff' }) + line(28, 0, 40, 0);
  return { svg: s, pins: { '1': [0, 0], '2': [40, 0] }, box: [-1, -10, 42, 16] };
}

export function schSPDT() {
  const s = line(0, 0, 12, 0) + circle(13.5, 0, 1.6, { stroke: SCH, fill: '#fff' }) + line(14.5, -1, 26, -9) +
    circle(28, -10, 1.6, { stroke: SCH, fill: '#fff' }) + circle(28, 10, 1.6, { stroke: SCH, fill: '#fff' }) + line(29.5, -10, 40, -10) + line(29.5, 10, 40, 10);
  return { svg: s, pins: { '1': [40, -10], '2': [0, 0], '3': [40, 10] }, box: [-1, -14, 42, 28] };
}

export function schButton4() {
  const s = line(0, 0, 10, 0) + line(0, 20, 10, 20) + line(10, 0, 10, 20) + line(10, 10, 13, 10) + circle(14.5, 10, 1.5, { stroke: SCH, fill: '#fff' }) +
    line(40, 0, 30, 0) + line(40, 20, 30, 20) + line(30, 0, 30, 20) + line(30, 10, 27, 10) + circle(25.5, 10, 1.5, { stroke: SCH, fill: '#fff' }) +
    line(12, 4, 28, 4, { w: 1.3 }) + line(20, 4, 20, -4) + line(16, -4, 24, -4);
  return { svg: s, pins: { '1': [0, 0], '2': [0, 20], '3': [40, 0], '4': [40, 20] }, box: [-1, -6, 42, 28] };
}

export function schBattery(cells = 2) {
  let s = line(0, 0, 12, 0);
  let x = 12;
  for (let i = 0; i < cells; i++) {
    s += line(x, -9, x, 9, { w: 1.2 }) + line(x + 4, -4.5, x + 4, 4.5, { w: 2.2, cap: 'butt' });
    if (i < cells - 1) s += line(x + 4, 0, x + 8, 0, { dash: '1 1.5' });
    x += 8;
  }
  s += line(x - 4, 0, 40, 0) + text(8, -8, '+', { size: 6 });
  return { svg: s, pins: { '+': [0, 0], '-': [40, 0] }, box: [-1, -12, 42, 22] };
}

export function schGround() {
  const s = line(0, 0, 0, 8) + line(-8, 8, 8, 8, { w: 1.3 }) + line(-5, 11, 5, 11, { w: 1.3 }) + line(-2, 14, 2, 14, { w: 1.3 });
  return { svg: s, pins: { '1': [0, 0] }, box: [-9, -1, 18, 17] };
}

export function schPowerSym(label) {
  const s = line(0, 0, 0, -8) + line(-7, -8, 7, -8, { w: 1.4 }) + text(0, -13, label, { size: 6, weight: 600 });
  return { svg: s, pins: { '1': [0, 0] }, box: [-10, -18, 20, 19] };
}

export function schNetLabel(name) {
  const w = Math.max(16, name.length * 3.6 + 8);
  const s = polygon([[0, 0], [5, -5], [5 + w, -5], [5 + w, 5], [5, 5]], { fill: '#fff8d6', stroke: SCH, w: 0.8 }) + text(5 + w / 2, 0.3, name, { size: 5.5, weight: 600 });
  return { svg: s, pins: { '1': [0, 0] }, box: [-1, -6, w + 7, 12] };
}

export function schBJT(pnp = false) {
  let s = circle(18, 0, 13, { stroke: SCH }) + line(0, 0, 12, 0) + line(12, -8, 12, 8, { w: 1.6 }) +
    line(12, -4, 24, -12) + line(24, -12, 30, -12) + line(30, -12, 30, -20) +
    line(12, 4, 24, 12) + line(24, 12, 30, 12) + line(30, 12, 30, 20);
  if (pnp) s += polygon([[13, 4.5], [18.5, 5.4], [16, 9.2]], { fill: SCH });
  else s += polygon([[24, 12], [18.2, 11.8], [20.5, 7.8]], { fill: SCH });
  return { svg: s, pins: { B: [0, 0], C: [30, -20], E: [30, 20] }, box: [-1, -21, 33, 42] };
}

export function schMOSFET(p = false) {
  let s = circle(18, 0, 13, { stroke: SCH }) + line(0, 0, 10, 0) + line(10, -8, 10, 8, { w: 1.2 }) +
    line(13, -9, 13, -4, { w: 1.6 }) + line(13, -2.5, 13, 2.5, { w: 1.6 }) + line(13, 4, 13, 9, { w: 1.6 }) +
    line(13, -6.5, 30, -6.5) + line(30, -6.5, 30, -20) + line(13, 6.5, 30, 6.5) + line(30, 6.5, 30, 20) + line(13, 0, 30, 0) + line(30, 0, 30, 6.5);
  s += p ? polygon([[22, 0], [17, -2.5], [17, 2.5]], { fill: SCH }) : polygon([[14, 0], [19, -2.5], [19, 2.5]], { fill: SCH });
  return { svg: s, pins: { G: [0, 0], D: [30, -20], S: [30, 20] }, box: [-1, -21, 33, 42] };
}

export function schRegulator(name) {
  const s = rect(10, -12, 40, 26, { stroke: SCH, fill: '#fff' }) + line(0, 0, 10, 0) + line(50, 0, 60, 0) + line(30, 14, 30, 20) +
    text(30, -4, name, { size: 5.5, weight: 600 }) + text(15, 4, 'IN', { size: 4.5, anchor: 'start' }) + text(45, 4, 'OUT', { size: 4.5, anchor: 'end' }) + text(30, 10, 'GND', { size: 4.5 });
  return { svg: s, pins: { IN: [0, 0], OUT: [60, 0], GND: [30, 20] }, box: [-1, -13, 62, 34] };
}

export function schCircleSym(letter, o = {}) {
  const s = line(0, 0, 10, 0) + circle(20, 0, 10, { stroke: SCH, fill: '#fff' }) + text(20, 0.5, letter, { size: 8, weight: 600 }) + line(30, 0, 40, 0) + (o.extra || '');
  return { svg: s, pins: { '1': [0, 0], '2': [40, 0] }, box: [-1, -12, 42, 24] };
}

export function schBuzzer() {
  const s = line(0, 0, 14, 0) + line(14, 0, 14, -4) + line(26, 0, 26, -4) + line(26, 0, 40, 0) +
    path('M 10 -4 L 30 -4 A 10 10 0 0 0 10 -4 Z', { stroke: SCH, fill: '#fff' }) + text(8, 5, '+', { size: 5 });
  return { svg: s, pins: { '+': [0, 0], '-': [40, 0] }, box: [-1, -16, 42, 22] };
}

export function schSpeaker() {
  const s = line(0, 0, 14, 0) + line(26, 0, 40, 0) + line(14, 0, 14, -6) + line(26, 0, 26, -6) + rect(12, -14, 16, 8, { stroke: SCH, fill: '#fff' }) +
    polygon([[12, -14], [6, -24], [34, -24], [28, -14]], { stroke: SCH, fill: '#fff' });
  return { svg: s, pins: { '1': [0, 0], '2': [40, 0] }, box: [-1, -25, 42, 27] };
}

export function schFuse() {
  return schTwoLead(line(0, 0, 10, 0) + rect(10, -4, 20, 8, { stroke: SCH, fill: '#fff' }) + line(10, 0, 30, 0) + line(30, 0, 40, 0));
}

// Generic box symbol. spec: {title, left:[pinId], right:[pinId], top:[], bottom:[], names:{pinId:label}, width}
export function schBox(spec) {
  const { left = [], right = [], top = [], bottom = [], names = {}, title = '', subtitle = '' } = spec;
  const longestL = Math.max(0, ...left.map(p => String(names[p] ?? p).length));
  const longestR = Math.max(0, ...right.map(p => String(names[p] ?? p).length));
  let w = spec.width || Math.max(40, Math.ceil((longestL + longestR) * 3.3 / 10) * 10 + 20, Math.max(top.length, bottom.length) * 10 + 10);
  w = Math.ceil(w / 10) * 10;
  const rows = Math.max(left.length, right.length, 2);
  const topPad = top.length ? 20 : 10;
  const h = rows * 10 + 10;
  const bx = 10, by = 0; // box left at x=10, top at y=0 -> pins left at x=0
  const pins = {};
  let s = rect(bx, by, w, h, { stroke: SCH, fill: '#fffdf4', w: 1.2 });
  left.forEach((id, i) => {
    const y = by + 10 + i * 10;
    pins[id] = [0, y];
    s += line(0, y, bx, y) + text(bx + 2, y, names[id] ?? id, { size: 4.6, anchor: 'start', family: MONO });
  });
  right.forEach((id, i) => {
    const y = by + 10 + i * 10;
    pins[id] = [bx + w + 10, y];
    s += line(bx + w, y, bx + w + 10, y) + text(bx + w - 2, y, names[id] ?? id, { size: 4.6, anchor: 'end', family: MONO });
  });
  const offT = bx + (w - (top.length - 1) * 10) / 2;
  top.forEach((id, i) => {
    const x = Math.round((offT + i * 10) / 10) * 10;
    pins[id] = [x, by - 10];
    s += line(x, by - 10, x, by) + text(x, by + 5, names[id] ?? id, { size: 4.2, family: MONO, rotate: 0 });
  });
  const offB = bx + (w - (bottom.length - 1) * 10) / 2;
  bottom.forEach((id, i) => {
    const x = Math.round((offB + i * 10) / 10) * 10;
    pins[id] = [x, by + h + 10];
    s += line(x, by + h, x, by + h + 10) + text(x, by + h - 5, names[id] ?? id, { size: 4.2, family: MONO });
  });
  if (title) s += text(bx + w / 2, by - (top.length ? 16 : 4), title, { size: 5.5, weight: 700 });
  if (subtitle) s += text(bx + w / 2, by + h + (bottom.length ? 16 : 5), subtitle, { size: 4.5, fill: '#667' });
  return { svg: s, pins, box: [-1, by - topPad, w + 22, h + topPad + (bottom.length ? 12 : 8)] };
}

// ───────────────────────── PCB footprints ─────────────────────────
// pads: {id: {x, y, shape:'circle'|'rect'|'oval', w, h, drill}}
export const PAD = 7.5, DRILL = 3.8;

export function padSvg(p) {
  const fill = COPPER;
  let s;
  if (p.shape === 'rect') s = rect(p.x - p.w / 2, p.y - p.h / 2, p.w, p.h, { fill, cls: 'pad' });
  else if (p.shape === 'oval') s = rect(p.x - p.w / 2, p.y - p.h / 2, p.w, p.h, { fill, rx: Math.min(p.w, p.h) / 2, cls: 'pad' });
  else s = circle(p.x, p.y, p.w / 2, { fill, cls: 'pad' });
  if (p.drill) s += circle(p.x, p.y, p.drill / 2, { fill: '#1c1c1c', cls: 'drill' });
  return s;
}

export function footprint(pads, silk, extraBox) {
  const pins = {}, padMap = {};
  let s = '';
  for (const [id, p] of Object.entries(pads)) {
    const pad = { shape: 'circle', w: PAD, h: PAD, drill: DRILL, ...p };
    padMap[id] = pad;
    pins[id] = [pad.x, pad.y];
    s += padSvg(pad);
  }
  const silkSvg = `<g class="silk" stroke="${SILK}" fill="none" stroke-width="0.8">${silk || ''}</g>`;
  const b = extraBox || box(pins, 6);
  return { svg: silkSvg + s, pins, pads: padMap, box: b, silk: silk || '' };
}

export function fpRow(ids, opts = {}) {
  const { pitch = 10, dx = 0, dy = 0, vertical = false, firstSquare = true } = opts;
  const pads = {};
  ids.forEach((id, i) => {
    pads[id] = { x: dx + (vertical ? 0 : i * pitch), y: dy + (vertical ? i * pitch : 0), shape: firstSquare && i === 0 ? 'rect' : 'circle' };
  });
  return pads;
}

export function fpAxial(span = 40, ids = ['1', '2']) {
  const pads = { [ids[0]]: { x: 0, y: 0, shape: 'rect' }, [ids[1]]: { x: span, y: 0 } };
  const silk = `<rect x="${span / 2 - 12}" y="-4.5" width="24" height="9" rx="2"/><line x1="6" y1="0" x2="${span / 2 - 12}" y2="0"/><line x1="${span / 2 + 12}" y1="0" x2="${span - 6}" y2="0"/>`;
  return footprint(pads, silk, [-6, -8, span + 12, 16]);
}

export function fpRadial(ids = ['1', '2'], d = 20, pitch = 10, polar = false) {
  const pads = { [ids[0]]: { x: 0, y: 0, shape: 'rect' }, [ids[1]]: { x: pitch, y: 0 } };
  let silk = `<circle cx="${pitch / 2}" cy="0" r="${d / 2}"/>`;
  if (polar) silk += `<line x1="${-d / 2 + pitch / 2 - 4}" y1="-6" x2="${-d / 2 + pitch / 2 - 4}" y2="-2"/><line x1="${-d / 2 + pitch / 2 - 6}" y1="-4" x2="${-d / 2 + pitch / 2 - 2}" y2="-4"/>`;
  return footprint(pads, silk, [pitch / 2 - d / 2 - 2, -d / 2 - 2, d + 4, d + 4]);
}

export function fpTO92(ids) {
  const pads = fpRow(ids, {});
  const silk = `<path d="M -4 4 L 24 4 A 15 15 0 0 0 -4 4 Z"/>`;
  return footprint(pads, silk, [-6, -10, 32, 16]);
}

export function fpTO220(ids) {
  const pads = {};
  ids.forEach((id, i) => pads[id] = { x: i * 10, y: 0, shape: i === 0 ? 'rect' : 'oval', w: 7.5, h: 10 });
  const silk = `<rect x="-11" y="-8" width="42" height="14"/><line x1="-11" y1="-5" x2="31" y2="-5"/>`;
  return footprint(pads, silk, [-12, -9, 44, 17]);
}

// DIP: pins 1..n/2 along the bottom row (left→right), n/2+1..n along the top row (right→left).
export function dipPositions(n, rowSpacing = 30) {
  const half = n / 2, pos = {};
  for (let k = 1; k <= half; k++) pos[String(k)] = [10 * (k - 1), rowSpacing];
  for (let j = 1; j <= half; j++) pos[String(half + j)] = [10 * (half - j), 0];
  return pos;
}

export function fpDIP(n, rowSpacing = 30, idMap = null) {
  const pos = dipPositions(n, rowSpacing), pads = {};
  for (const [k, [x, y]] of Object.entries(pos)) pads[idMap ? idMap[k] : k] = { x, y, shape: k === '1' ? 'rect' : 'oval', w: 6.5, h: 9 };
  const w = (n / 2 - 1) * 10;
  const silk = `<rect x="-6" y="6" width="${w + 12}" height="${rowSpacing - 12}"/><path d="M -6 ${rowSpacing / 2 - 3} A 3 3 0 0 1 -6 ${rowSpacing / 2 + 3}"/>`;
  return footprint(pads, silk, [-8, -6, w + 16, rowSpacing + 12]);
}

export function fpHeader(ids, rows = 1, opts = {}) {
  const pads = {};
  const perRow = Math.ceil(ids.length / rows);
  ids.forEach((id, i) => {
    const r = rows === 1 ? 0 : Math.floor(i / perRow), c = rows === 1 ? i : i % perRow;
    pads[id] = { x: c * 10, y: r * 10, shape: i === 0 ? 'rect' : 'circle', w: 7, h: 7 };
  });
  const silk = `<rect x="-5" y="-5" width="${perRow * 10}" height="${rows * 10}"/>` + (opts.silk || '');
  return footprint(pads, silk, opts.box || [-6, -6, perRow * 10 + 2, rows * 10 + 2]);
}

// Footprint whose pads sit at given positions (e.g. dev boards). outline: [x,y,w,h]
export function fpAt(pinPos, outline, opts = {}) {
  const pads = {};
  Object.entries(pinPos).forEach(([id, [x, y]], i) => {
    pads[id] = { x, y, shape: (opts.square || []).includes(id) ? 'rect' : 'circle', w: 7, h: 7 };
  });
  let silk = outline ? `<rect x="${outline[0]}" y="${outline[1]}" width="${outline[2]}" height="${outline[3]}" rx="${opts.rx || 3}"/>` : '';
  silk += opts.silk || '';
  return footprint(pads, silk, outline ? [outline[0] - 1, outline[1] - 1, outline[2] + 2, outline[3] + 2] : null);
}

// ───────────────────────── Breadboard-view art ─────────────────────────
export const LEG = '#9aa0a6';

export function leg(x1, y1, x2, y2, w = 1.6) {
  return `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="${LEG}" stroke-width="${w}" stroke-linecap="round"/>`;
}

export function headerStrip(pts, o = {}) {
  // black plastic header with gold pins at given points
  let s = '';
  for (const [x, y] of pts) {
    s += rect(x - 5, y - 5, 10, 10, { fill: o.female ? '#1e1e1e' : '#262626' });
    s += o.female ? rect(x - 2.2, y - 2.2, 4.4, 4.4, { fill: '#0b0b0b' }) : rect(x - 1.6, y - 1.6, 3.2, 3.2, { fill: '#d9b75a' });
  }
  return s;
}

export function gradient(id, stops, vertical = true) {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient></defs>`;
}

export function screwTerminal(pts) {
  let s = '';
  for (const [x, y] of pts) {
    s += rect(x - 5, y - 6, 10, 12, { fill: '#2f7fd6', stroke: '#1d5aa0', w: 0.6 }) + circle(x, y, 3, { fill: '#c9ccd1', stroke: '#8a8f96', w: 0.6 }) + line(x - 2, y, x + 2, y, { stroke: '#666', w: 0.8 });
  }
  return s;
}

// A breakout module: PCB with a header row along the bottom edge (pins at y=0).
export function moduleBB({ ids, labels = {}, width, height, color = '#1f5fa8', art = '', title = '', pitch = 10, offsetX = 0, labelColor = '#fff' }) {
  const n = ids.length;
  const w = width || Math.max(n * pitch + 10, 40);
  const x0 = offsetX + ((n - 1) * pitch) / 2 - w / 2;
  const y0 = -height - 2;
  const pins = {};
  let s = rect(x0, y0, w, height, { fill: color, rx: 2, stroke: 'rgba(0,0,0,.35)', w: 0.6 });
  // mounting holes
  s += circle(x0 + 4, y0 + 4, 1.8, { fill: '#e8e2c8', stroke: '#b6a36a', w: 0.5 }) + circle(x0 + w - 4, y0 + 4, 1.8, { fill: '#e8e2c8', stroke: '#b6a36a', w: 0.5 });
  s += art;
  ids.forEach((id, i) => {
    const x = offsetX + i * pitch;
    pins[id] = [x, 0];
    s += rect(x - 4, -6, 8, 4.5, { fill: '#222' }) + leg(x, -2, x, 0, 1.4);
    s += text(x, y0 + height - 6, labels[id] ?? id, { size: 3.4, fill: labelColor, weight: 600, rotate: n > 6 ? -90 : 0 });
  });
  if (title) s += text(x0 + w / 2, y0 + 9, title, { size: 4.2, fill: labelColor, weight: 700 });
  return { svg: s, pins, box: [x0, y0, w, height + 2] };
}
