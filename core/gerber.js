// Gerber RS-274X + Excellon drill export (zipped) for the PCB view.
import { getDef, geom } from './library.js';
import { partInView, placement, wirePoints, partBox } from './model.js';
import { xform } from './util.js';
import { fillSettings, copperItems, FILL_CLEARANCE } from './fill.js';
import { computeNets } from './netlist.js';

// ───────── tiny stroke font for silkscreen labels (grid 4×6, y up) ─────────
const FONT = {
  A: 'M0 0L0 4L2 6L4 4L4 0M0 3L4 3', B: 'M0 0L0 6L3 6L4 5L4 4L3 3L0 3M3 3L4 2L4 1L3 0L0 0', C: 'M4 1L3 0L1 0L0 1L0 5L1 6L3 6L4 5', D: 'M0 0L0 6L2 6L4 4L4 2L2 0L0 0',
  E: 'M4 0L0 0L0 6L4 6M0 3L3 3', F: 'M0 0L0 6L4 6M0 3L3 3', G: 'M4 5L3 6L1 6L0 5L0 1L1 0L3 0L4 1L4 3L2 3', H: 'M0 0L0 6M4 0L4 6M0 3L4 3', I: 'M1 0L3 0M2 0L2 6M1 6L3 6',
  J: 'M0 1L1 0L2 0L3 1L3 6', K: 'M0 0L0 6M4 6L0 2M1 3L4 0', L: 'M0 6L0 0L4 0', M: 'M0 0L0 6L2 3L4 6L4 0', N: 'M0 0L0 6L4 0L4 6', O: 'M1 0L3 0L4 1L4 5L3 6L1 6L0 5L0 1L1 0',
  P: 'M0 0L0 6L3 6L4 5L4 4L3 3L0 3', Q: 'M1 0L3 0L4 1L4 5L3 6L1 6L0 5L0 1L1 0M2 2L4 0', R: 'M0 0L0 6L3 6L4 5L4 4L3 3L0 3M2 3L4 0', S: 'M4 5L3 6L1 6L0 5L0 4L1 3L3 3L4 2L4 1L3 0L1 0L0 1',
  T: 'M0 6L4 6M2 6L2 0', U: 'M0 6L0 1L1 0L3 0L4 1L4 6', V: 'M0 6L2 0L4 6', W: 'M0 6L1 0L2 3L3 0L4 6', X: 'M0 0L4 6M0 6L4 0', Y: 'M0 6L2 3L4 6M2 3L2 0', Z: 'M0 6L4 6L0 0L4 0',
  0: 'M1 0L3 0L4 1L4 5L3 6L1 6L0 5L0 1L1 0M0 1L4 5', 1: 'M1 5L2 6L2 0M1 0L3 0', 2: 'M0 5L1 6L3 6L4 5L4 4L0 0L4 0', 3: 'M0 5L1 6L3 6L4 5L4 4L3 3L4 2L4 1L3 0L1 0L0 1M2 3L3 3',
  4: 'M3 0L3 6L0 2L4 2', 5: 'M4 6L0 6L0 3L3 3L4 2L4 1L3 0L0 0', 6: 'M3 6L1 6L0 5L0 1L1 0L3 0L4 1L4 2L3 3L0 3', 7: 'M0 6L4 6L1 0', 8: 'M1 3L0 4L0 5L1 6L3 6L4 5L4 4L3 3L1 3L0 2L0 1L1 0L3 0L4 1L4 2L3 3', 9: 'M1 0L3 0L4 1L4 5L3 6L1 6L0 5L0 4L1 3L4 3',
  '-': 'M1 3L3 3', '+': 'M1 3L3 3M2 2L2 4', '.': 'M2 0L2 0.5', '_': 'M0 0L4 0', '/': 'M0 0L4 6', ' ': '', '(': 'M2 0L1 1L1 5L2 6', ')': 'M2 0L3 1L3 5L2 6', ':': 'M2 1L2 1.5M2 4L2 4.5',
};

function textStrokes(str, x, y, h = 6) {
  // returns list of polylines in board units (y down), top-left at (x, y)
  const s = h / 6, out = [];
  let cx = x;
  for (const ch of String(str).toUpperCase()) {
    const d = FONT[ch] ?? FONT[' '];
    let cur = null;
    for (const m of d.matchAll(/([ML])([\d.]+) ([\d.]+)/g)) {
      const p = [cx + Number(m[2]) * s, y + h - Number(m[3]) * s];
      if (m[1] === 'M') { cur = [p]; out.push(cur); } else cur.push(p);
    }
    cx += 5.5 * s;
  }
  return out;
}

// ───────── SVG subset → polylines (for footprint silkscreen) ─────────
function arcPoints(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
  // SVG arc (endpoint parameterization) → points, circles only (rx == ry) — enough for footprints
  const r = rx;
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  let d2 = dx * dx + dy * dy;
  let rr = Math.max(r, Math.sqrt(d2));
  const sign = fa === fs ? -1 : 1;
  const co = sign * Math.sqrt(Math.max(0, (rr * rr - d2) / d2));
  const cx = (x1 + x2) / 2 + co * dy, cy = (y1 + y2) / 2 - co * dx;
  let a1 = Math.atan2(y1 - cy, x1 - cx), a2 = Math.atan2(y2 - cy, x2 - cx);
  let da = a2 - a1;
  if (fs && da < 0) da += 2 * Math.PI;
  if (!fs && da > 0) da -= 2 * Math.PI;
  const n = Math.max(6, Math.ceil(Math.abs(da) / 0.2));
  const pts = [];
  for (let i = 1; i <= n; i++) { const a = a1 + da * i / n; pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]); }
  return pts;
}

function svgToPolys(svg) {
  const polys = [];
  const num = s => Number(s);
  for (const m of svg.matchAll(/<(rect|circle|line|path)\b([^>]*)\/?>/g)) {
    const a = {};
    for (const am of m[2].matchAll(/([\w-]+)="([^"]*)"/g)) a[am[1]] = am[2];
    if (m[1] === 'line') polys.push([[num(a.x1), num(a.y1)], [num(a.x2), num(a.y2)]]);
    else if (m[1] === 'rect') { const x = num(a.x), y = num(a.y), w = num(a.width), h = num(a.height); polys.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]); }
    else if (m[1] === 'circle') { const cx = num(a.cx), cy = num(a.cy), r = num(a.r), pts = []; for (let i = 0; i <= 24; i++) pts.push([cx + r * Math.cos(i / 24 * 2 * Math.PI), cy + r * Math.sin(i / 24 * 2 * Math.PI)]); polys.push(pts); }
    else if (m[1] === 'path') {
      const toks = (a.d || '').match(/[MLAZQHVmlazqhv]|-?[\d.]+(?:e-?\d+)?/g) || [];
      let i = 0, cur = null, pos = [0, 0], start = [0, 0], cmd = 'M';
      const nx = () => Number(toks[i++]);
      while (i < toks.length) {
        if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++];
        if (cmd === 'M') { pos = [nx(), nx()]; start = pos; cur = [pos]; polys.push(cur); cmd = 'L'; }
        else if (cmd === 'L') { pos = [nx(), nx()]; cur?.push(pos); }
        else if (cmd === 'H') { pos = [nx(), pos[1]]; cur?.push(pos); }
        else if (cmd === 'V') { pos = [pos[0], nx()]; cur?.push(pos); }
        else if (cmd === 'h') { pos = [pos[0] + nx(), pos[1]]; cur?.push(pos); }
        else if (cmd === 'v') { pos = [pos[0], pos[1] + nx()]; cur?.push(pos); }
        else if (cmd === 'A') { const rx = nx(), ry = nx(), ph = nx(), fa = nx(), fs = nx(), x = nx(), y = nx(); cur?.push(...arcPoints(pos[0], pos[1], rx, ry, ph, fa, fs, x, y)); pos = [x, y]; }
        else if (cmd === 'Q') { const qx = nx(), qy = nx(), x = nx(), y = nx(); for (let t = 0.2; t <= 1.001; t += 0.2) cur?.push([(1 - t) ** 2 * pos[0] + 2 * (1 - t) * t * qx + t * t * x, (1 - t) ** 2 * pos[1] + 2 * (1 - t) * t * qy + t * t * y]); pos = [x, y]; }
        else if (cmd === 'Z' || cmd === 'z') { cur?.push(start); pos = start; }
        else { i++; }
      }
    }
  }
  return polys.filter(p => p.length > 1 && p.every(q => isFinite(q[0]) && isFinite(q[1])));
}

// ───────── Gerber writer ─────────
class Gerber {
  constructor(name, toXY) { this.name = name; this.toXY = toXY; this.aps = new Map(); this.body = []; this.next = 10; }
  ap(def) { if (!this.aps.has(def)) this.aps.set(def, this.next++); return this.aps.get(def); }
  c(n) { return Math.round(n * 100); } // units (0.01in) → 0.0001in
  coord([x, y]) { const [X, Y] = this.toXY([x, y]); return `X${this.c(X)}Y${this.c(Y)}`; }
  flash(def, p) { this.body.push(`D${this.ap(def)}*`, `${this.coord(p)}D03*`); }
  stroke(width, pts) {
    if (pts.length < 2) return;
    this.body.push(`D${this.ap(`C,${(width / 100).toFixed(4)}`)}*`, `${this.coord(pts[0])}D02*`);
    for (const p of pts.slice(1)) this.body.push(`${this.coord(p)}D01*`);
  }
  toString() {
    const head = ['G04 Benchtop export*', `G04 ${this.name}*`, '%FSLAX24Y24*%', '%MOIN*%', '%LPD*%'];
    for (const [def, n] of this.aps) head.push(`%ADD${n}${def}*%`);
    return [...head, 'G01*', ...this.body, 'M02*', ''].join('\n');
  }
}

function padDef(pad, rot, grow = 0) {
  let w = pad.w + grow, h = pad.h + grow;
  if (rot % 180 === 90) [w, h] = [h, w];
  const f = n => (n / 100).toFixed(4);
  if (pad.shape === 'rect') return `R,${f(w)}X${f(h)}`;
  if (pad.shape === 'oval') return w === h ? `C,${f(w)}` : `O,${f(w)}X${f(h)}`;
  return `C,${f(Math.max(w, h))}`;
}

export function gerberFiles(doc, base = 'board') {
  const board = Object.values(doc.parts).find(p => getDef(p.type).pcbBoard);
  let bx;
  if (board) bx = partBox(board, 'pcb');
  else {
    const boxes = Object.values(doc.parts).filter(p => partInView(p, 'pcb')).map(p => partBox(p, 'pcb'));
    if (!boxes.length) bx = [0, 0, 100, 100];
    else { const x0 = Math.min(...boxes.map(b => b[0])) - 10, y0 = Math.min(...boxes.map(b => b[1])) - 10; bx = [x0, y0, Math.max(...boxes.map(b => b[0] + b[2])) + 10 - x0, Math.max(...boxes.map(b => b[1] + b[3])) + 10 - y0]; }
  }
  const toXY = ([x, y]) => [x - bx[0], bx[1] + bx[3] - y];
  const L = { GTL: new Gerber('Top copper', toXY), GBL: new Gerber('Bottom copper', toXY), GTS: new Gerber('Top soldermask', toXY), GBS: new Gerber('Bottom soldermask', toXY), GTO: new Gerber('Top silkscreen', toXY), GKO: new Gerber('Board outline', toXY) };
  // ground fill: copper region first, then clear (LPC) other nets with clearance, then draw normally (LPD)
  const fs = fillSettings(doc);
  if (fs) {
    const { pads, traces } = copperItems(doc, computeNets(doc), fs.net);
    const [x, y, w, h] = fs.box;
    for (const layer of fs.layers) {
      const g = L[layer === 'top' ? 'GTL' : 'GBL'];
      const pts = [[x + 3, y + 3], [x + w - 3, y + 3], [x + w - 3, y + h - 3], [x + 3, y + h - 3], [x + 3, y + 3]];
      g.body.push('G36*', `${g.coord(pts[0])}D02*`, ...pts.slice(1).map(p => `${g.coord(p)}D01*`), 'G37*', '%LPC*%');
      for (const p of pads) if (!p.same) g.flash(padDef({ ...p, shape: p.hole ? 'circle' : p.shape }, 0, 2 * FILL_CLEARANCE), p.pos);
      for (const t of traces) if (!t.same && t.layer === layer) g.stroke(t.width + 2 * FILL_CLEARANCE, t.pts);
      g.body.push('%LPD*%');
    }
  }
  const drills = new Map(); // dia → [[x,y]]
  const addDrill = (d, p) => { const k = d.toFixed(1); if (!drills.has(k)) drills.set(k, []); drills.get(k).push(toXY(p)); };

  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, 'pcb') || getDef(part.type).pcbBoard) continue;
    const g = geom(part.type, part.props, 'pcb');
    const pl = placement(part, 'pcb');
    for (const pad of Object.values(g.pads || {})) {
      const p = xform([pad.x, pad.y], pl);
      for (const k of ['GTL', 'GBL']) L[k].flash(padDef(pad, pl.rot || 0), p);
      for (const k of ['GTS', 'GBS']) L[k].flash(padDef(pad, pl.rot || 0, 0.8), p);
      if (pad.drill) addDrill(pad.drill, p);
    }
    for (const h of g.holes || []) addDrill(h.d, xform([h.x, h.y], pl));
    // silkscreen: footprint outline + reference designator
    if (part.type !== 'via') {
      for (const poly of svgToPolys(g.silk || '')) L.GTO.stroke(0.8, poly.map(q => xform(q, pl)));
      if (g.silkText) for (const s of textStrokes(g.silkText, 0, -6, 8)) L.GTO.stroke(1, s.map(q => xform(q, pl)));
      if (getDef(part.type).views.length > 1) {
        const b = partBox(part, 'pcb');
        for (const s of textStrokes(part.label, b[0] + 1, b[1] - 8, 6)) L.GTO.stroke(0.8, s);
      }
    }
  }
  for (const w of Object.values(doc.wires)) {
    if (w.view !== 'pcb') continue;
    const pts = wirePoints(doc, w);
    if (pts) L[w.layer === 'bottom' ? 'GBL' : 'GTL'].stroke(w.width || 2.4, pts);
  }
  L.GKO.stroke(1, [[bx[0], bx[1]], [bx[0] + bx[2], bx[1]], [bx[0] + bx[2], bx[1] + bx[3]], [bx[0], bx[1] + bx[3]], [bx[0], bx[1]]]);

  const files = {};
  for (const [ext, g] of Object.entries(L)) files[`${base}.${ext}`] = g.toString();
  // Excellon
  const ex = ['M48', ';Benchtop drill file', 'INCH,TZ'];
  let t = 1;
  const tools = [...drills.keys()];
  for (const d of tools) ex.push(`T${t++}C${(Number(d) / 100).toFixed(4)}`);
  ex.push('%', 'G90', 'G05');
  t = 1;
  for (const d of tools) {
    ex.push(`T${t++}`);
    for (const [x, y] of drills.get(d)) ex.push(`X${(x / 100).toFixed(4)}Y${(y / 100).toFixed(4)}`);
  }
  ex.push('T0', 'M30', '');
  files[`${base}.TXT`] = ex.join('\n');
  files['README.txt'] = `Gerber files for "${doc.name}" exported by Benchtop.\nUnits: inches. Board size ${(bx[2] * 0.254).toFixed(1)} × ${(bx[3] * 0.254).toFixed(1)} mm.\n\n${base}.GTL top copper\n${base}.GBL bottom copper\n${base}.GTS/.GBS soldermask\n${base}.GTO top silkscreen\n${base}.GKO board outline\n${base}.TXT Excellon drills\n`;
  return files;
}

// ───────── minimal ZIP (stored) ─────────
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function zip(files) {
  const enc = new TextEncoder();
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nm = enc.encode(name);
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true);
    locals.push(new Uint8Array(lh.buffer), nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, offset, true);
    centrals.push(new Uint8Array(ch.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const csize = centrals.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  const all = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}

export function gerberZip(doc, base = 'board') {
  return Buffer.from(zip(gerberFiles(doc, base)));
}
