// Shared SVG rendering of parts, wires, ratsnest and whole views (used by the browser and exports).
import { getDef, geom, valueOf, defaultProps } from './library.js';
import { partInView, placement, wirePoints, partBox } from './model.js';
import { esc, r2, transformAttr, xform, dist } from './util.js';
import { FONT, SCH, SILK } from './draw.js';
import { fillSVG } from './fill.js';
import { computeNets } from './netlist.js';

export const VIEW_BG = { bb: '#ffffff', sch: '#ffffff', pcb: '#2b2f33' };

export const DEFS = `<defs>
<filter id="bt-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3"/></filter>
<pattern id="bt-grid-bb" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r=".55" fill="#c9cfd8"/></pattern>
<pattern id="bt-grid-sch" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#e7ebf0" stroke-width=".5"/></pattern>
<pattern id="bt-grid-pcb" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r=".45" fill="#4a5158"/></pattern>
</defs>`;

export function partInner(part, view, simState) {
  const g = geom(part.type, part.props, view);
  if (!g) return '';
  let s = g.svg;
  if (view === 'bb' && part.legs) {
    for (const [id, q] of Object.entries(part.legs)) {
      const o = g.pins[id];
      if (!o || !Array.isArray(q)) continue;
      s += `<path d="M ${o[0]} ${o[1]} L ${q[0]} ${q[1]}" stroke="#9aa0a6" stroke-width="1.6" stroke-linecap="round" fill="none"/><circle cx="${q[0]}" cy="${q[1]}" r="1" fill="#80868c"/>`;
    }
  }
  if (simState !== undefined && simState !== null) {
    const def = getDef(part.type);
    if (def.overlay) { try { s += def.overlay({ ...defaultProps(def), ...part.props }, simState, view) || ''; } catch { /* ignore */ } }
  }
  return s;
}

export function partLabelSVG(part, view) {
  const def = getDef(part.type);
  if (view === 'bb' || def.breadboard || def.pcbBoard) return '';
  const b = partBox(part, view);
  if (!b) return '';
  if (view === 'sch') {
    if (def.netName) return '';
    const val = valueOf(part);
    const tall = b[3] > b[2] * 1.2;
    const x = tall ? b[0] + b[2] + 3 : b[0] + b[2] / 2, y = tall ? b[1] + b[3] / 2 - 4 : b[1] - 4;
    const anchor = tall ? 'start' : 'middle';
    return `<g class="plabel" font-family="${FONT}" pointer-events="none"><text x="${r2(x)}" y="${r2(y - (val ? 5.5 : 0))}" font-size="5.5" font-weight="700" fill="#2457ad" text-anchor="${anchor}">${esc(part.label)}</text>${val ? `<text x="${r2(x)}" y="${r2(y)}" font-size="5" fill="#556" text-anchor="${anchor}">${esc(val)}</text>` : ''}</g>`;
  }
  if (view === 'pcb') {
    if (def.views.length === 1) return '';
    return `<text class="plabel" x="${r2(b[0] + 1)}" y="${r2(b[1] - 2)}" font-size="5" font-family="${FONT}" fill="${SILK}" font-weight="600" pointer-events="none">${esc(part.label)}</text>`;
  }
  return '';
}

export function wireColor(w) {
  if (w.view === 'pcb') return w.layer === 'bottom' ? '#d1783a' : '#f0b13f';
  if (w.view === 'sch') return w.color || SCH;
  return w.color || '#2d63c8';
}

export function wireSVG(doc, w, opts = {}) {
  const pts = wirePoints(doc, w);
  if (!pts) return '';
  const d = 'M ' + pts.map(p => r2(p[0]) + ' ' + r2(p[1])).join(' L ');
  const col = wireColor(w);
  const sel = opts.selected ? ' selected' : '';
  const attrs = `data-wire="${w.id}" class="wire wire-${w.view}${sel}"`;
  if (w.view === 'bb') {
    const width = w.width || 2.6;
    return `<g ${attrs}><path d="${d}" class="wire-hit" stroke="transparent" stroke-width="${width + 6}" fill="none"/><path d="${d}" stroke="rgba(0,0,0,.35)" stroke-width="${width + 0.9}" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" stroke="${col}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" stroke="#fff" stroke-opacity=".28" stroke-width="${width * 0.3}" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="translate(-.35 -.35)"/>${endCaps(pts, opts)}</g>`;
  }
  if (w.view === 'pcb') {
    const width = w.width || 2.4;
    return `<g ${attrs} opacity="${opts.dim ? 0.45 : 1}"><path d="${d}" class="wire-hit" stroke="transparent" stroke-width="${width + 5}" fill="none"/><path d="${d}" stroke="${col}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return `<g ${attrs}><path d="${d}" class="wire-hit" stroke="transparent" stroke-width="7" fill="none"/><path d="${d}" stroke="${col}" stroke-width="${w.width || 1}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>${opts.showEnds ? endCaps(pts, opts) : ''}</g>`;
}

function endCaps(pts, opts) {
  const a = pts[0], b = pts[pts.length - 1];
  const cls = (i) => opts.ends ? (opts.ends[i] ? 'end-ok' : 'end-open') : '';
  return `<circle cx="${r2(a[0])}" cy="${r2(a[1])}" r="1.7" class="wire-end ${cls(0)}" fill="#b9bec5"/><circle cx="${r2(b[0])}" cy="${r2(b[1])}" r="1.7" class="wire-end ${cls(1)}" fill="#b9bec5"/>`;
}

// Junction dots in schematic: points where 3+ wire ends/bends meet or a wire ends on another wire's middle.
export function junctions(doc, view = 'sch') {
  const ends = [];
  const segs = [];
  for (const w of Object.values(doc.wires)) {
    if (w.view !== view) continue;
    const pts = wirePoints(doc, w);
    if (!pts) continue;
    ends.push(pts[0], pts[pts.length - 1]);
    for (let i = 0; i < pts.length - 1; i++) segs.push([pts[i], pts[i + 1], w.id]);
  }
  const out = [];
  const seen = new Set();
  for (const p of ends) {
    const k = Math.round(p[0]) + ',' + Math.round(p[1]);
    if (seen.has(k)) continue;
    let n = 0;
    for (const [a, b] of segs) {
      if (dist(a, p) < 1 || dist(b, p) < 1) n++;
      else if (onSeg(p, a, b)) n += 2;
    }
    if (n >= 3) { seen.add(k); out.push(p); }
  }
  return out;
}
function onSeg(p, a, b) {
  const l = dist(a, b);
  return l > 0 && Math.abs(dist(a, p) + dist(p, b) - l) < 0.6;
}

export function ratsnestSVG(lines, view) {
  const col = view === 'pcb' ? '#e8e8e8' : '#7d8794';
  return lines.map(l => `<line class="rats" x1="${r2(l.pa[0])}" y1="${r2(l.pa[1])}" x2="${r2(l.pb[0])}" y2="${r2(l.pb[1])}" stroke="${col}" stroke-width="${view === 'bb' ? 0.9 : 0.7}" stroke-dasharray="3 2" data-a="${l.a}" data-b="${l.b}"/>`).join('');
}

export function noteSVG(n) {
  const lines = String(n.text || '').split('\n');
  return `<g class="note" data-note="${n.id}"><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="2" fill="#fff6bf" stroke="#e3cf6a" stroke-width=".7"/><text x="${n.x + 5}" y="${n.y + 9}" font-size="6" font-family="${FONT}" fill="#4a4120">${lines.map((l, i) => `<tspan x="${n.x + 5}" dy="${i ? 7.5 : 0}">${esc(l)}</tspan>`).join('')}</text></g>`;
}

export function partOrder(doc, view) {
  // breadboards and PCB boards go underneath everything else
  return Object.values(doc.parts).filter(p => partInView(p, view)).sort((a, b) => {
    const da = getDef(a.type), db = getDef(b.type);
    const za = da.breadboard || da.pcbBoard ? 0 : 1, zb = db.breadboard || db.pcbBoard ? 0 : 1;
    return za - zb || (a.z || 0) - (b.z || 0);
  });
}

// Full standalone SVG for a view (exports, agent previews).
export function renderView(doc, view, opts = {}) {
  const parts = partOrder(doc, view);
  let body = '';
  const boxes = [];
  const pcbBottom = [], pcbTop = [];
  for (const p of parts) {
    const st = opts.sim?.parts?.[p.id]?.state;
    body += `<g transform="${transformAttr(placement(p, view))}">${partInner(p, view, opts.sim ? st : undefined)}</g>`;
    boxes.push(partBox(p, view));
  }
  for (const w of Object.values(doc.wires)) if (w.view === view) (view === 'pcb' && w.layer === 'bottom' ? pcbBottom : pcbTop).push(wireSVG(doc, w));
  if (view === 'pcb') body = body + fillSVG(doc, opts.nc || computeNets(doc)) + pcbBottom.join('') + pcbTop.join('');
  else body += pcbTop.join('');
  if (view === 'sch') for (const j of junctions(doc)) body += `<circle cx="${r2(j[0])}" cy="${r2(j[1])}" r="1.8" fill="${SCH}"/>`;
  for (const p of parts) body += partLabelSVG(p, view);
  if (opts.ratsnest) body += ratsnestSVG(opts.ratsnest, view);
  for (const n of Object.values(doc.notes)) if (n.view === view) { body += noteSVG(n); boxes.push([n.x, n.y, n.w, n.h]); }
  for (const w of Object.values(doc.wires)) if (w.view === view) { const pts = wirePoints(doc, w); if (pts) for (const q of pts) boxes.push([q[0] - 2, q[1] - 2, 4, 4]); }
  let vb = [0, 0, 200, 150];
  if (boxes.length) {
    const x0 = Math.min(...boxes.map(b => b[0])), y0 = Math.min(...boxes.map(b => b[1]));
    const x1 = Math.max(...boxes.map(b => b[0] + b[2])), y1 = Math.max(...boxes.map(b => b[1] + b[3]));
    const m = 20;
    vb = [x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m];
  }
  const scale = opts.scale || 3;
  const title = opts.title ? `<text x="${vb[0] + 6}" y="${vb[1] + 9}" font-size="7" font-family="${FONT}" fill="${view === 'pcb' ? '#ccc' : '#666'}">${esc(opts.title)}</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.map(r2).join(' ')}" width="${Math.round(vb[2] * scale)}" height="${Math.round(vb[3] * scale)}">${DEFS}<rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="${VIEW_BG[view]}"/>${opts.grid ? `<rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="url(#bt-grid-${view})"/>` : ''}${body}${title}</svg>`;
}

export function partPreviewSVG(type, view = 'bb', size = 64) {
  const def = getDef(type);
  const v = def.views.includes(view) ? view : def.views[0];
  const g = geom(type, {}, v);
  if (!g) return '';
  const [x, y, w, h] = g.box;
  const pad = Math.max(w, h) * 0.06;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r2(x - pad)} ${r2(y - pad)} ${r2(w + 2 * pad)} ${r2(h + 2 * pad)}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${v === 'pcb' ? `<rect x="${x - pad}" y="${y - pad}" width="${w + 2 * pad}" height="${h + 2 * pad}" fill="#2b2f33"/>` : ''}${g.svg}</svg>`;
}
