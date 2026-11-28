// Ground fill (copper pour) for the PCB: the board area becomes copper connected to GND,
// with clearance around everything that belongs to another net.
import { getDef, geom, defaultProps } from './library.js';
import { partInView, placement, partBox, wirePoints } from './model.js';
import { xform, r2 } from './util.js';

export const FILL_CLEARANCE = 2; // 20 mil

export function fillSettings(doc) {
  const board = Object.values(doc.parts).find(p => getDef(p.type).pcbBoard);
  if (!board) return null;
  const props = { ...defaultProps(getDef(board.type)), ...board.props };
  const layers = { None: [], Top: ['top'], Bottom: ['bottom'], Both: ['top', 'bottom'] }[props.fill] || [];
  if (!layers.length) return null;
  return { board, box: partBox(board, 'pcb'), layers, net: String(props.fillNet || 'GND').toUpperCase() };
}

// Everything copper on the board, tagged with "same net as the fill?"
export function copperItems(doc, nc, fillNet) {
  const vc = nc.perView.pcb;
  const net = nc.nets.find(n => n.name === fillNet);
  const fillRoots = new Set(net ? net.keys.filter(k => vc.pins.has(k)).map(k => vc.uf.find(k)) : []);
  const pads = [], traces = [];
  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, 'pcb')) continue;
    const g = geom(part.type, part.props, 'pcb');
    const pl = placement(part, 'pcb');
    for (const [id, pad] of Object.entries(g.pads || {})) {
      const k = part.id + ':' + id;
      const rot = (pl.rot || 0) % 180 === 90;
      pads.push({ pos: xform([pad.x, pad.y], pl), w: rot ? pad.h : pad.w, h: rot ? pad.w : pad.h, shape: pad.shape, same: fillRoots.has(vc.uf.find(k)) });
    }
    for (const h of g.holes || []) pads.push({ pos: xform([h.x, h.y], pl), w: h.d, h: h.d, shape: 'circle', same: false, hole: true });
  }
  for (const w of Object.values(doc.wires)) {
    if (w.view !== 'pcb') continue;
    const pts = wirePoints(doc, w);
    if (pts) traces.push({ pts, width: w.width || 2.4, layer: w.layer || 'top', same: fillRoots.has(vc.uf.find('w:' + w.id)) });
  }
  return { pads, traces };
}

// SVG for the PCB view (drawn under traces and pads).
export function fillSVG(doc, nc) {
  const fs = fillSettings(doc);
  if (!fs) return '';
  const { pads, traces } = copperItems(doc, nc, fs.net);
  const [x, y, w, h] = fs.box;
  let out = '';
  for (const layer of fs.layers) {
    const id = 'bt-fill-' + layer;
    let mask = `<rect x="${r2(x + 3)}" y="${r2(y + 3)}" width="${r2(w - 6)}" height="${r2(h - 6)}" rx="3" fill="#fff"/>`;
    for (const p of pads) if (!p.same) mask += p.shape === 'circle' || p.hole
      ? `<circle cx="${p.pos[0]}" cy="${p.pos[1]}" r="${r2(Math.max(p.w, p.h) / 2 + FILL_CLEARANCE)}" fill="#000"/>`
      : `<rect x="${r2(p.pos[0] - p.w / 2 - FILL_CLEARANCE)}" y="${r2(p.pos[1] - p.h / 2 - FILL_CLEARANCE)}" width="${r2(p.w + 2 * FILL_CLEARANCE)}" height="${r2(p.h + 2 * FILL_CLEARANCE)}" rx="${p.shape === 'oval' ? r2(Math.min(p.w, p.h) / 2 + FILL_CLEARANCE) : 0}" fill="#000"/>`;
    for (const t of traces) if (!t.same && t.layer === layer) mask += `<polyline points="${t.pts.map(q => r2(q[0]) + ',' + r2(q[1])).join(' ')}" fill="none" stroke="#000" stroke-width="${r2(t.width + 2 * FILL_CLEARANCE)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    out += `<mask id="${id}" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}">${mask}</mask><rect class="copper-fill" x="${x}" y="${y}" width="${w}" height="${h}" fill="${layer === 'top' ? '#f0b13f' : '#d1783a'}" opacity="${layer === 'top' ? 0.42 : 0.3}" mask="url(#${id})" pointer-events="none"/>`;
  }
  return out;
}
