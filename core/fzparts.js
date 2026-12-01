// Fritzing parts library bridge (Node only): browse the installed Fritzing parts (≈1800 core parts) and turn any of
// them into a Benchtop part that uses Fritzing's own breadboard / schematic / PCB artwork with exact pin positions.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseXML } from './fritzing.js';
import { slug } from './util.js';

const APP = ['/Applications/Fritzing.app/Contents/Resources/fritzing-parts', path.join(os.homedir(), 'Applications/Fritzing.app/Contents/Resources/fritzing-parts')].find(d => fs.existsSync(d));
const USER = path.join(os.homedir(), 'Documents', 'Fritzing', 'parts');

export function fritzingAvailable() { return !!APP; }

function fzpDirs() {
  const out = [];
  if (APP) for (const s of ['core', 'contrib', 'user', 'obsolete']) out.push([path.join(APP, s), s]);
  for (const s of ['user', 'contrib']) out.push([path.join(USER, s), 'my ' + s]);
  return out.filter(([d]) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}
function svgRoots() {
  const r = [];
  if (APP) r.push(path.join(APP, 'svg'));
  r.push(path.join(USER, 'svg'));
  return r;
}

// ───────── catalogue ─────────
let CATALOG = null;
export function catalog() {
  if (CATALOG) return CATALOG;
  CATALOG = [];
  for (const [dir, src] of fzpDirs()) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.fzp')) continue;
      let x;
      try { x = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
      const id = /moduleId\s*=\s*["']([^"']+)["']/.exec(x)?.[1];
      if (!id) continue;
      const title = (/<title>([^<]*)<\/title>/.exec(x)?.[1] || f).trim();
      const family = (/<property\s+name=["']family["'][^>]*>([^<]*)</i.exec(x)?.[1] || '').trim();
      const tags = [...x.matchAll(/<tag>([^<]*)<\/tag>/g)].map(m => m[1]).join(' ');
      const nconn = (x.match(/<connector\b/g) || []).length;
      const obsolete = src === 'obsolete' || /obsolete/i.test(x.slice(0, 600));
      if (obsolete) continue;
      CATALOG.push({ moduleId: id, title, family, tags, pins: nconn, source: src, file: path.join(dir, f) });
    }
  }
  return CATALOG;
}

export function searchFritzing(q, limit = 60) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const c of catalog()) {
    const hay = `${c.title} ${c.family} ${c.tags} ${c.moduleId}`.toLowerCase();
    if (!words.every(w => hay.includes(w))) continue;
    let score = words.reduce((s, w) => s + (c.title.toLowerCase().includes(w) ? 3 : 1), 0) + (c.source === 'core' ? 2 : 0);
    out.push([score, c]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, c]) => ({ moduleId: c.moduleId, title: c.title, family: c.family, pins: c.pins, source: c.source }));
}

// ───────── SVG geometry ─────────
const UNITS = { in: 100, mm: 100 / 25.4, cm: 1000 / 25.4, pt: 100 / 72, pc: 100 / 6, px: 100 / 90 };
function len(v, pxUnit = UNITS.px) {
  const m = /^\s*([-\d.e]+)\s*([a-z]*)\s*$/i.exec(String(v || ''));
  if (!m) return null;
  const u = m[2].toLowerCase();
  return parseFloat(m[1]) * (u === 'px' || !u ? pxUnit : (UNITS[u] ?? pxUnit));
}
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function parseTransform(t) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, fn, args] of String(t || '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = args.split(/[\s,]+/).filter(Boolean).map(Number);
    let n = [1, 0, 0, 1, 0, 0];
    if (fn === 'matrix' && a.length === 6) n = a;
    else if (fn === 'translate') n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
    else if (fn === 'scale') n = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else if (fn === 'rotate') {
      const r = (a[0] || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      n = [c, s, -s, c, 0, 0];
      if (a.length === 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
    }
    m = mul(m, n);
  }
  return m;
}
function pathPoints(d) {
  const toks = String(d || '').match(/[a-df-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
  const pts = [];
  let i = 0, cmd = 'M', x = 0, y = 0, sx = 0, sy = 0;
  const num = () => Number(toks[i++]);
  while (i < toks.length) {
    if (/[a-z]/i.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const P = (px, py) => { x = rel ? x + px : px; y = rel ? y + py : py; pts.push([x, y]); };
    if (C === 'Z') { x = sx; y = sy; continue; }
    if (i >= toks.length || /[a-z]/i.test(toks[i])) { continue; }
    if (C === 'M') { P(num(), num()); sx = x; sy = y; cmd = rel ? 'l' : 'L'; }
    else if (C === 'L' || C === 'T') P(num(), num());
    else if (C === 'H') { x = rel ? x + num() : num(); pts.push([x, y]); }
    else if (C === 'V') { y = rel ? y + num() : num(); pts.push([x, y]); }
    else if (C === 'C') { const bx = x, by = y; const p = [num(), num(), num(), num(), num(), num()]; pts.push(rel ? [bx + p[0], by + p[1]] : [p[0], p[1]], rel ? [bx + p[2], by + p[3]] : [p[2], p[3]]); P(p[4], p[5]); }
    else if (C === 'S' || C === 'Q') { const bx = x, by = y; const p = [num(), num(), num(), num()]; pts.push(rel ? [bx + p[0], by + p[1]] : [p[0], p[1]]); P(p[2], p[3]); }
    else if (C === 'A') { num(); num(); num(); num(); num(); P(num(), num()); }
    else i++;
  }
  return pts;
}
function elementPoints(n) {
  const a = n.attrs, f = k => parseFloat(a[k] || 0);
  switch (n.tag) {
    case 'rect': return [[f('x'), f('y')], [f('x') + f('width'), f('y') + f('height')]];
    case 'circle': return [[f('cx') - f('r'), f('cy') - f('r')], [f('cx') + f('r'), f('cy') + f('r')]];
    case 'ellipse': return [[f('cx') - f('rx'), f('cy') - f('ry')], [f('cx') + f('rx'), f('cy') + f('ry')]];
    case 'line': return [[f('x1'), f('y1')], [f('x2'), f('y2')]];
    case 'polygon': case 'polyline': { const v = String(a.points || '').split(/[\s,]+/).filter(Boolean).map(Number); const p = []; for (let i = 0; i + 1 < v.length; i += 2) p.push([v[i], v[i + 1]]); return p; }
    case 'path': return pathPoints(a.d);
    default: return null;
  }
}

// Geometry of an SVG: size in Benchtop units + world-space boxes of elements by id.
export function svgGeometry(text) {
  const root = parseXML(text).children.find(c => c.tag === 'svg' || c.tag.endsWith(':svg'));
  if (!root) return null;
  const vb = String(root.attrs.viewBox || '').split(/[\s,]+/).map(Number);
  // like Fritzing: Illustrator exports use 72 px per inch, everything else 90
  const pxUnit = /Illustrator/i.test(text.slice(0, 600)) ? 100 / 72 : UNITS.px;
  let w = len(root.attrs.width, pxUnit), h = len(root.attrs.height, pxUnit);
  if (vb.length === 4 && (!w || !h)) { w = w || vb[2] * pxUnit; h = h || vb[3] * pxUnit; }
  const sx = vb.length === 4 && vb[2] ? w / vb[2] : 1, sy = vb.length === 4 && vb[3] ? h / vb[3] : 1;
  const base = [sx, 0, 0, sy, -(vb[0] || 0) * sx, -(vb[1] || 0) * sy];
  const ids = new Map();
  const walk = (n, m) => {
    const mm = n.attrs?.transform ? mul(m, parseTransform(n.attrs.transform)) : m;
    if (n.attrs?.id) {
      const pts = elementPoints(n);
      if (pts && pts.length) {
        const tp = pts.map(([x, y]) => apply(mm, x, y));
        const xs = tp.map(p => p[0]), ys = tp.map(p => p[1]);
        const sw = parseFloat(n.attrs['stroke-width'] || 0) * Math.abs(mm[0]);
        ids.set(n.attrs.id, { tag: n.tag, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)], pts: tp, sw, r: n.tag === 'circle' ? parseFloat(n.attrs.r) * Math.abs(mm[0]) : null });
      }
    }
    for (const c of n.children || []) walk(c, mm);
  };
  walk(root, base);
  return { w, h, ids };
}

function findSvg(rel) {
  for (const r of svgRoots()) {
    for (const sub of ['core', 'contrib', 'user', 'obsolete', '']) {
      const f = path.join(r, sub, rel);
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}

// ───────── Fritzing part → Benchtop spec ─────────
export function fritzingSpecFromFzp(xml, opts = {}) {
  const doc = parseXML(xml);
  const mod = doc.children.find(c => c.tag === 'module');
  if (!mod) throw new Error('Not a Fritzing part (.fzp)');
  const k = (n, t) => (n?.children || []).find(c => c.tag === t);
  const ks = (n, t) => (n?.children || []).filter(c => c.tag === t);
  const title = (k(mod, 'title')?.text || mod.attrs.moduleId).trim();
  const props = {};
  for (const p of ks(k(mod, 'properties'), 'property')) props[(p.attrs.name || '').toLowerCase()] = p.text.trim();
  const connectors = ks(k(mod, 'connectors'), 'connector').map(c => {
    const views = {};
    for (const v of k(c, 'views')?.children || []) { const p = k(v, 'p'); if (p) views[v.tag] = { svgId: p.attrs.svgId, terminal: p.attrs.terminalId, leg: p.attrs.legId }; }
    return { id: c.attrs.id, name: c.attrs.name || c.attrs.id, desc: (k(c, 'description')?.text || '').trim(), views };
  });
  const buses = ks(k(mod, 'buses'), 'bus').map(b => ks(b, 'nodeMember').map(n => n.attrs.connectorId)).filter(b => b.length > 1);
  const viewImages = {};
  for (const v of k(mod, 'views')?.children || []) { const l = k(v, 'layers'); if (l?.attrs.image) viewImages[v.tag] = { image: l.attrs.image, layers: ks(l, 'layer').map(x => x.attrs.layerId) }; }
  const MAP = { bb: 'breadboardView', sch: 'schematicView', pcb: 'pcbView' };
  const views = {};
  for (const [v, fv] of Object.entries(MAP)) {
    const vi = viewImages[fv];
    if (!vi) continue;
    const text = opts.svgs?.[vi.image] ?? (() => { const f = findSvg(vi.image); return f ? fs.readFileSync(f, 'utf8') : null; })();
    if (!text) continue;
    const g = svgGeometry(text);
    if (!g || !g.w) continue;
    const pins = {}, pads = {};
    for (const c of connectors) {
      const cv = c.views[fv];
      if (!cv) continue;
      const leg = cv.leg && g.ids.get(cv.leg), term = cv.terminal && g.ids.get(cv.terminal), pin = g.ids.get(cv.svgId);
      let pt = null;
      if (v === 'bb' && pin) pt = [pin.box[0] + pin.box[2] / 2, pin.box[1] + pin.box[3] / 2];
      else if (v === 'bb' && leg && leg.pts.length >= 2) pt = leg.pts[0];
      else if (term) pt = [term.box[0] + term.box[2] / 2, term.box[1] + term.box[3] / 2];
      else if (pin) pt = [pin.box[0] + pin.box[2] / 2, pin.box[1] + pin.box[3] / 2];
      if (!pt) continue;
      pins[c.id] = pt;
      if (v === 'pcb' && pin) {
        const isCircle = pin.tag === 'circle';
        const outer = isCircle ? 2 * (pin.r + pin.sw / 2) : Math.max(pin.box[2], pin.box[3]);
        pads[c.id] = { x: pt[0], y: pt[1], shape: isCircle ? 'circle' : 'rect', w: isCircle ? outer : pin.box[2] + pin.sw, h: isCircle ? outer : pin.box[3] + pin.sw, drill: isCircle && pin.sw ? Math.max(1.5, 2 * (pin.r - pin.sw / 2)) : 0 };
      }
    }
    if (!Object.keys(pins).length) {
      // pinless items (board outlines, stand-offs, heatsinks…) still show their artwork
      const dataUrl0 = 'data:image/svg+xml;base64,' + Buffer.from(text.replace(/<\?xml[^>]*\?>/, '')).toString('base64');
      views[v] = { image: dataUrl0, x: 0, y: 0, w: g.w, h: g.h, pins: {}, ...(v === 'pcb' ? { pads: {} } : {}) };
      continue;
    }
    // origin = first pin; pins that are almost on the 0.1" grid get snapped exactly onto it (so they fit breadboard holes)
    const first = pins[connectors.find(c => pins[c.id])?.id];
    const ox = first[0], oy = first[1];
    const grid = v === 'pcb' ? null : 10;
    const local = {};
    for (const [id, [x, y]] of Object.entries(pins)) {
      let lx = x - ox, ly = y - oy;
      if (grid) { const gx = Math.round(lx / grid) * grid, gy = Math.round(ly / grid) * grid; if (Math.abs(gx - lx) < 4.6 && Math.abs(gy - ly) < 4.6) { lx = gx; ly = gy; } }
      local[id] = [Math.round(lx * 100) / 100, Math.round(ly * 100) / 100];
    }
    const localPads = {};
    for (const [id, p] of Object.entries(pads)) localPads[id] = { ...p, x: Math.round((p.x - ox) * 100) / 100, y: Math.round((p.y - oy) * 100) / 100 };
    const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(text.replace(/<\?xml[^>]*\?>/, '')).toString('base64');
    views[v] = { image: dataUrl, x: -ox, y: -oy, w: g.w, h: g.h, pins: local, ...(v === 'pcb' ? { pads: localPads } : {}) };
  }
  if (!Object.keys(views).length) throw new Error(`Fritzing part "${title}" has no artwork Benchtop can read`);
  return {
    kind: 'fritzing', type: 'fz-' + slug(mod.attrs.moduleId).slice(0, 50), moduleId: mod.attrs.moduleId,
    title: title.slice(0, 60), label: (props.chip || props['part number'] || props.family || title).slice(0, 16),
    description: (k(mod, 'description')?.text || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/[^{}]*\{[^}]*\}/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) || `From the Fritzing parts library (${props.family || 'part'}).`,
    family: props.family || '', prefix: /resistor/i.test(props.family) ? 'R' : /capacitor/i.test(props.family) ? 'C' : /led/i.test(props.family) ? 'LED' : 'U',
    pins: connectors.map(c => ({ id: c.id, name: c.name.slice(0, 24), desc: c.desc.slice(0, 120) })),
    buses, views,
  };
}

export function fritzingSpec(moduleId) {
  const c = catalog().find(x => x.moduleId === moduleId);
  if (!c) throw new Error(`No Fritzing part "${moduleId}"`);
  const xml = fs.readFileSync(c.file, 'utf8');
  try { return fritzingSpecFromFzp(xml); }
  catch (e) {
    // Fritzing draws some generic parts (SIP/DIP/headers) at runtime — use Benchtop's own drawing for those
    const pins = [...xml.matchAll(/<connector\b[^>]*\bname=["']([^"']*)["']/g)].map(m => ({ name: m[1] }));
    if (!pins.length) throw e;
    return { title: c.title, label: c.title.slice(0, 12), package: /dip/i.test(c.moduleId + c.title) && pins.length % 2 === 0 ? 'dip' : 'header', pins, description: `From the Fritzing parts library (${c.family || 'part'}).`, type: 'custom-fzg-' + slug(moduleId).slice(0, 40) };
  }
}

export function fritzingThumb(moduleId) {
  const c = catalog().find(x => x.moduleId === moduleId);
  if (!c) return null;
  const x = fs.readFileSync(c.file, 'utf8');
  const img = /<breadboardView>\s*<layers\s+image=["']([^"']+)["']/.exec(x)?.[1] || /<iconView>\s*<layers\s+image=["']([^"']+)["']/.exec(x)?.[1];
  const f = img && findSvg(img);
  return f ? fs.readFileSync(f) : null;
}
