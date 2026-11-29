// Document model and operations. Every edit — from the UI, the CLI or an AI agent — is an op
// applied by applyOps(), so all clients share one behaviour and one undo history.
import { LIB, getDef, defaultProps, geom, pinsOf, registerCustom, setCustomBuilder } from './library.js';
import { buildCustomDef, normalizeSpec } from './custom.js';
setCustomBuilder(buildCustomDef);
import { uid, clone, xform, xformBox, snap, VIEWS } from './util.js';

export const FORMAT = 'benchtop/1';

export function newDoc(name = 'Untitled circuit') {
  const now = new Date().toISOString();
  return { format: FORMAT, name, created: now, modified: now, parts: {}, wires: {}, notes: {}, code: { text: DEFAULT_SKETCH, fqbn: '' }, meta: {}, customParts: {} };
}

export const DEFAULT_SKETCH = `// Write your Arduino sketch here.
// Click "Upload" to send it to a connected board.

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

export function partInView(part, view) {
  const def = getDef(part.type);
  return !!def && def.views.includes(view);
}

export function placement(part, view) {
  return part.views?.[view] || { x: 0, y: 0, rot: 0 };
}

// Local pin positions of a part in a view, including bent legs (breadboard view).
export function localPins(part, view) {
  const g = geom(part.type, part.props, view);
  if (!g) return {};
  if (view !== 'bb' || !part.legs) return g.pins;
  const out = { ...g.pins };
  for (const [id, p] of Object.entries(part.legs)) if (out[id] && Array.isArray(p)) out[id] = p;
  return out;
}

// World-space pin position of part.pin in view (or null).
export function pinPos(doc, partId, pinId, view) {
  const part = doc.parts[partId];
  if (!part || !partInView(part, view)) return null;
  const lp = localPins(part, view)[pinId];
  if (!lp) return null;
  return xform(lp, placement(part, view));
}

export function partBox(part, view) {
  const g = geom(part.type, part.props, view);
  if (!g) return null;
  let b = g.box;
  if (view === 'bb' && part.legs) {
    const pts = Object.values(part.legs).filter(Array.isArray);
    const x0 = Math.min(b[0], ...pts.map(q => q[0] - 2)), y0 = Math.min(b[1], ...pts.map(q => q[1] - 2));
    const x1 = Math.max(b[0] + b[2], ...pts.map(q => q[0] + 2)), y1 = Math.max(b[1] + b[3], ...pts.map(q => q[1] + 2));
    b = [x0, y0, x1 - x0, y1 - y0];
  }
  return xformBox(b, placement(part, view));
}

// Inverse of the placement transform: world point → part-local coordinates.
export function toLocal(p, pl) {
  let x = p[0] - (pl.x || 0), y = p[1] - (pl.y || 0);
  const r = ((pl.rot || 0) % 360 + 360) % 360, a = -r * Math.PI / 180, c = Math.round(Math.cos(a) * 1e9) / 1e9, s = Math.round(Math.sin(a) * 1e9) / 1e9;
  let X = x * c - y * s, Y = x * s + y * c;
  if (pl.flip) X = -X;
  return [Math.round(X * 100) / 100, Math.round(Y * 100) / 100];
}

export function endPos(doc, end, view) {
  if (!end) return null;
  if (end.part) return pinPos(doc, end.part, end.pin, view) || (end.x != null ? [end.x, end.y] : null);
  return [end.x, end.y];
}

export function wirePoints(doc, w) {
  const a = endPos(doc, w.a, w.view), b = endPos(doc, w.b, w.view);
  if (!a || !b) return null;
  return [a, ...(w.points || []).map(p => [p.x, p.y]), b];
}

// ───────── labels ─────────
export function nextLabel(doc, prefix) {
  const used = new Set(Object.values(doc.parts).map(p => p.label));
  for (let i = 1; ; i++) if (!used.has(prefix + i)) return prefix + i;
}

export function findPart(doc, ref) {
  if (!ref) return null;
  if (doc.parts[ref]) return doc.parts[ref];
  const r = String(ref).toLowerCase();
  return Object.values(doc.parts).find(p => p.label?.toLowerCase() === r) || null;
}

// "R1.1", "LED1.anode", "U1.D13", "BB1.a12", or {part, pin}
export function resolvePin(doc, ref) {
  if (ref && typeof ref === 'object') {
    if (ref.part) { const p = findPart(doc, ref.part); if (!p) throw new Error(`No part "${ref.part}"`); return { part: p.id, pin: matchPin(p, ref.pin) }; }
    if (ref.x != null) return { x: ref.x, y: ref.y };
  }
  const s = String(ref || '');
  const i = s.indexOf('.');
  if (i < 0) throw new Error(`Pin reference "${s}" should look like LABEL.PIN (e.g. R1.1 or U1.D13)`);
  const part = findPart(doc, s.slice(0, i));
  if (!part) throw new Error(`No part labelled "${s.slice(0, i)}". Parts: ${Object.values(doc.parts).map(p => p.label).join(', ') || '(none)'}`);
  return { part: part.id, pin: matchPin(part, s.slice(i + 1)) };
}

export function matchPin(part, pinRef) {
  const pins = pinsOf(part.type, part.props);
  const r = String(pinRef ?? '');
  let m = pins.find(p => p.id === r) || pins.find(p => p.id.toLowerCase() === r.toLowerCase()) ||
    pins.find(p => p.name?.toLowerCase() === r.toLowerCase()) || pins.find(p => p.num === r) ||
    pins.find(p => p.name?.toLowerCase().split(/[\s/(]/)[0] === r.toLowerCase());
  if (!m && /^(\+|-|plus|minus|pos|neg|positive|negative)$/i.test(r)) {
    const want = /^(\+|plus|pos|positive)$/i.test(r) ? ['+', 'anode', 'V+', 'VCC', '5V'] : ['-', 'cathode', 'GND'];
    m = pins.find(p => want.includes(p.id));
  }
  if (!m && /^gnd$/i.test(r)) m = pins.find(p => /^GND/i.test(p.id));
  if (!m) {
    const sample = pins.slice(0, 40).map(p => p.id).join(', ');
    throw new Error(`${part.label} (${getDef(part.type)?.title}) has no pin "${r}". Pins: ${sample}${pins.length > 40 ? ', …' : ''}`);
  }
  return m.id;
}

// ───────── auto placement ─────────
export function findFreeSpot(doc, view, box, opts = {}) {
  const boxes = Object.values(doc.parts).filter(p => partInView(p, view) && !(view === 'pcb' && getDef(p.type)?.pcbBoard)).map(p => partBox(p, view)).filter(Boolean);
  const grid = view === 'pcb' ? 5 : 10;
  const m = 12;
  const overlaps = (x, y) => boxes.some(b => x + box[0] < b[0] + b[2] + m && x + box[0] + box[2] + m > b[0] && y + box[1] < b[1] + b[3] + m && y + box[1] + box[3] + m > b[1]);
  let x0 = opts.x0 ?? 20, y0 = opts.y0 ?? 20, maxW = opts.maxW ?? 900;
  if (view === 'pcb' && !opts.x0) {
    const board = Object.values(doc.parts).find(p => getDef(p.type)?.pcbBoard);
    if (board) { const b = partBox(board, 'pcb'); x0 = b[0] + 10; y0 = b[1] + 10; maxW = b[2] - 10; }
  }
  if (view === 'bb' && opts.below !== false && !opts.x0) {
    // keep new loose parts below the breadboards so they don't get plugged in by accident
    const bbs = Object.values(doc.parts).filter(p => getDef(p.type)?.breadboard).map(p => partBox(p, 'bb'));
    if (bbs.length) { y0 = Math.max(...bbs.map(b => b[1] + b[3])) + 30; x0 = Math.min(...bbs.map(b => b[0])); }
  }
  for (let row = 0; row < 400; row++) {
    for (let col = 0; col * 20 < maxW; col++) {
      const x = snap(x0 - box[0] + col * 20, grid), y = snap(y0 - box[1] + row * 20, grid);
      if (!overlaps(x, y)) return { x, y };
    }
  }
  return { x: snap(x0, grid), y: snap(y0, grid) };
}

// ───────── operations ─────────
function normPlacement(v, view) {
  const g = view === 'pcb' ? 2.5 : 10;
  return { x: snap(Number(v.x) || 0, v.free ? 0.01 : g), y: snap(Number(v.y) || 0, v.free ? 0.01 : g), rot: ((Number(v.rot) || 0) % 360 + 360) % 360, ...(v.flip ? { flip: true } : {}) };
}

function normEnd(doc, e) {
  if (!e) throw new Error('wire end missing');
  if (typeof e === 'string') return resolvePin(doc, e);
  if (e.part) { const p = findPart(doc, e.part); if (!p) throw new Error(`No part "${e.part}"`); return { part: p.id, pin: matchPin(p, e.pin) }; }
  if (e.x != null) return { x: Number(e.x), y: Number(e.y) };
  throw new Error('bad wire end ' + JSON.stringify(e));
}

export const WIRE_COLORS = { red: '#d9363e', black: '#262626', blue: '#2d63c8', green: '#2f9e44', yellow: '#e6b800', orange: '#ef7d1a', white: '#f2f2f2', grey: '#8a8f96', purple: '#8a3fe0', brown: '#7a4a21' };

export function applyOp(doc, op) {
  switch (op.op) {
    case 'defineType': {
      const spec = normalizeSpec(op.spec || {});
      const def = registerCustom(spec);
      doc.customParts = doc.customParts || {};
      doc.customParts[def.type] = spec;
      // existing parts of this type: drop wires to pins that no longer exist
      const ids = new Set(def.pins.map(p => p.id));
      for (const w of Object.values(doc.wires)) for (const k of ['a', 'b']) if (w[k].part && doc.parts[w[k].part]?.type === def.type && !ids.has(w[k].pin)) delete doc.wires[w.id];
      return { type: def.type };
    }
    case 'addPart': {
      const def = getDef(op.type);
      if (!def) throw new Error(`Unknown part type "${op.type}". Use search_parts to find types.`);
      if (def.custom) { doc.customParts = doc.customParts || {}; if (!doc.customParts[def.type]) doc.customParts[def.type] = def.spec; }
      const id = op.id && !doc.parts[op.id] ? op.id : uid('p');
      const props = { ...defaultProps(def), ...(op.props || {}) };
      let label = op.label || nextLabel(doc, def.prefix || 'P');
      if (Object.values(doc.parts).some(p => p.label === label)) label = nextLabel(doc, def.prefix || 'P');
      const part = { id, type: def.type, label, props, views: {} };
      for (const v of def.views) {
        const at = op.at?.[v];
        if (at) part.views[v] = normPlacement(at, v);
        else {
          const g = geom(def.type, props, v);
          part.views[v] = { ...findFreeSpot(doc, v, g.box), rot: 0 };
        }
      }
      doc.parts[id] = part;
      return { id, label };
    }
    case 'updatePart': {
      const part = findPart(doc, op.id);
      if (!part) throw new Error(`No part "${op.id}"`);
      if (op.props) for (const [k, v] of Object.entries(op.props)) { if (v === null) delete part.props[k]; else part.props[k] = v; }
      if (op.legs !== undefined) {
        if (!getDef(part.type).bendable && op.legs) throw new Error(`${part.label} doesn't have bendable legs`);
        if (!op.legs || !Object.keys(op.legs).length) delete part.legs;
        else { part.legs = { ...(part.legs || {}) }; for (const [k, v] of Object.entries(op.legs)) { if (v === null) delete part.legs[k]; else part.legs[k] = [Number(v[0] ?? v.x), Number(v[1] ?? v.y)]; } if (!Object.keys(part.legs).length) delete part.legs; }
      }
      if (op.label && op.label !== part.label) {
        if (Object.values(doc.parts).some(p => p !== part && p.label === op.label)) throw new Error(`Label ${op.label} is already used`);
        part.label = op.label;
      }
      // drop wire ends that point at pins which no longer exist (e.g. fewer header pins)
      const ids = new Set(pinsOf(part.type, part.props).map(p => p.id));
      for (const w of Object.values(doc.wires)) for (const k of ['a', 'b']) if (w[k].part === part.id && !ids.has(w[k].pin)) delete doc.wires[w.id];
      return { id: part.id };
    }
    case 'movePart': {
      const part = findPart(doc, op.id);
      if (!part) throw new Error(`No part "${op.id}"`);
      const views = op.view ? [op.view] : getDef(part.type).views;
      for (const v of views) {
        if (!partInView(part, v)) continue;
        const cur = placement(part, v);
        const nx = op.x != null ? op.x : cur.x + (op.dx || 0), ny = op.y != null ? op.y : cur.y + (op.dy || 0);
        part.views[v] = normPlacement({ x: nx, y: ny, rot: op.rot != null ? op.rot : cur.rot, flip: op.flip != null ? op.flip : cur.flip, free: op.free }, v);
      }
      return { id: part.id };
    }
    case 'removePart': {
      const part = findPart(doc, op.id);
      if (!part) throw new Error(`No part "${op.id}"`);
      delete doc.parts[part.id];
      for (const w of Object.values(doc.wires)) if (w.a.part === part.id || w.b.part === part.id) {
        if (op.keepWires) {
          for (const k of ['a', 'b']) if (w[k].part === part.id) { const p = endPosFallback(doc, w, k, part); w[k] = { x: p[0], y: p[1] }; }
        } else delete doc.wires[w.id];
      }
      return { id: part.id };
    }
    case 'addWire': {
      const view = op.view || 'sch';
      if (!VIEWS.includes(view)) throw new Error('view must be bb, sch or pcb');
      const id = op.id && !doc.wires[op.id] ? op.id : uid('w');
      const a = normEnd(doc, op.a ?? op.from), b = normEnd(doc, op.b ?? op.to);
      for (const e of [a, b]) if (e.part && !partInView(doc.parts[e.part], view)) throw new Error(`${doc.parts[e.part].label} is not shown in the ${view} view`);
      const w = { id, view, a, b, points: (op.points || []).map(p => Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y }) };
      if (op.color) w.color = WIRE_COLORS[op.color] || op.color;
      if (view === 'pcb') { w.layer = op.layer === 'bottom' ? 'bottom' : 'top'; w.width = Number(op.width) || 2.4; }
      else if (op.width) w.width = Number(op.width);
      doc.wires[id] = w;
      return { id };
    }
    case 'updateWire': {
      const w = doc.wires[op.id];
      if (!w) throw new Error(`No wire "${op.id}"`);
      if (op.a) w.a = normEnd(doc, op.a);
      if (op.b) w.b = normEnd(doc, op.b);
      if (op.points) w.points = op.points.map(p => Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y });
      if (op.color !== undefined) { if (op.color) w.color = WIRE_COLORS[op.color] || op.color; else delete w.color; }
      if (op.width) w.width = Number(op.width);
      if (op.layer) w.layer = op.layer;
      return { id: w.id };
    }
    case 'removeWire': {
      if (!doc.wires[op.id]) throw new Error(`No wire "${op.id}"`);
      delete doc.wires[op.id];
      return { id: op.id };
    }
    case 'addNote': {
      const id = op.id && !doc.notes[op.id] ? op.id : uid('n');
      doc.notes[id] = { id, view: op.view || 'bb', x: Number(op.x) || 0, y: Number(op.y) || 0, w: Number(op.w) || 120, h: Number(op.h) || 60, text: String(op.text || '') };
      return { id };
    }
    case 'updateNote': {
      const n = doc.notes[op.id];
      if (!n) throw new Error(`No note "${op.id}"`);
      for (const k of ['x', 'y', 'w', 'h']) if (op[k] != null) n[k] = Number(op[k]);
      if (op.text != null) n.text = String(op.text);
      return { id: n.id };
    }
    case 'removeNote': {
      delete doc.notes[op.id];
      return { id: op.id };
    }
    case 'setCode': {
      if (op.text != null) doc.code.text = String(op.text);
      if (op.fqbn != null) doc.code.fqbn = String(op.fqbn);
      return {};
    }
    case 'rename': {
      doc.name = String(op.name || 'Untitled circuit').slice(0, 120);
      return {};
    }
    case 'setMeta': {
      Object.assign(doc.meta, op.meta || {});
      return {};
    }
    case 'replace': {
      const d = migrate(clone(op.doc));
      for (const k of Object.keys(doc)) delete doc[k];
      Object.assign(doc, d);
      return {};
    }
    case 'clear': {
      const view = op.view;
      if (!view) { doc.parts = {}; doc.wires = {}; doc.notes = {}; return {}; }
      for (const w of Object.values(doc.wires)) if (w.view === view) delete doc.wires[w.id];
      return {};
    }
    default:
      throw new Error(`Unknown op "${op.op}"`);
  }
}

function endPosFallback(doc, w, k, part) {
  const g = geom(part.type, part.props, w.view);
  const lp = g?.pins?.[w[k].pin];
  return lp ? xform(lp, placement(part, w.view)) : [0, 0];
}

// Apply a batch atomically: returns {doc, results} or throws (the input doc is untouched).
export function applyOps(doc, ops) {
  const d = clone(doc);
  const results = [];
  ops.forEach((op, i) => {
    try { results.push(applyOp(d, op) || {}); }
    catch (e) { const err = new Error(`op #${i + 1} (${op.op}): ${e.message}`); err.status = 400; throw err; }
  });
  d.modified = new Date().toISOString();
  return { doc: d, results };
}

export function migrate(d) {
  d = d || {};
  d.format = FORMAT;
  d.parts = d.parts || {};
  d.wires = d.wires || {};
  d.notes = d.notes || {};
  d.code = d.code || { text: DEFAULT_SKETCH, fqbn: '' };
  d.meta = d.meta || {};
  d.customParts = d.customParts || {};
  for (const spec of Object.values(d.customParts)) { try { registerCustom(spec); } catch { /* ignore broken spec */ } }
  for (const p of Object.values(d.parts)) {
    if (!LIB[p.type]) { delete d.parts[p.id]; continue; }
    p.props = { ...defaultProps(LIB[p.type]), ...(p.props || {}) };
    p.views = p.views || {};
    for (const v of LIB[p.type].views) if (!p.views[v]) p.views[v] = { x: 0, y: 0, rot: 0 };
  }
  for (const w of Object.values(d.wires)) {
    if ((w.a.part && !d.parts[w.a.part]) || (w.b.part && !d.parts[w.b.part])) delete d.wires[w.id];
    w.points = w.points || [];
  }
  return d;
}

// Which parts sit in (are plugged into) a breadboard part — used to drag them along with it.
export function partsOnBreadboard(doc, bbPartId) {
  const bb = doc.parts[bbPartId];
  if (!bb) return [];
  const g = geom(bb.type, bb.props, 'bb');
  const holes = new Set(Object.values(g.pins).map(p => { const w = xform(p, placement(bb, 'bb')); return Math.round(w[0]) + ',' + Math.round(w[1]); }));
  const out = [];
  for (const p of Object.values(doc.parts)) {
    if (p.id === bbPartId || !partInView(p, 'bb') || getDef(p.type).breadboard) continue;
    const pins = Object.values(localPins(p, 'bb'));
    if (!pins.length) continue;
    const inCount = pins.filter(lp => { const w = xform(lp, placement(p, 'bb')); return holes.has(Math.round(w[0]) + ',' + Math.round(w[1])); }).length;
    if (inCount > 0 && inCount >= Math.min(pins.length, 2)) out.push(p.id);
  }
  return out;
}

export function summary(doc) {
  return {
    name: doc.name,
    parts: Object.values(doc.parts).length,
    wires: Object.values(doc.wires).length,
  };
}
