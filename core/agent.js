// Higher-level editing helpers shared by the UI, templates, the CLI and the MCP server.
import { getDef, geom, pinsOf } from './library.js';
import { applyOps, findPart, matchPin, pinPos, placement, resolvePin, newDoc, localPins, toLocal } from './model.js';
import { xform, snap } from './util.js';
import { routeOne, orthogonalize } from './autoroute.js';

function findBreadboard(doc, ref) {
  if (ref) { const p = findPart(doc, ref); if (!p) throw new Error(`No breadboard "${ref}"`); return p; }
  const b = Object.values(doc.parts).find(p => getDef(p.type).breadboard);
  if (!b) throw new Error('There is no breadboard in this project. Add one first (type "breadboard", "breadboard-half" or "breadboard-mini").');
  return b;
}

// Ops that move `partRef` so its pin (default: first pin) sits in breadboard hole `holeRef` ("e10" or "BB1.e10").
export function placeOnBreadboardOps(doc, partRef, holeRef, opts = {}) {
  const part = findPart(doc, partRef);
  if (!part) throw new Error(`No part "${partRef}"`);
  if (!getDef(part.type).views.includes('bb')) throw new Error(`${part.label} has no breadboard view`);
  let boardRef = opts.breadboard, hole = String(holeRef);
  if (hole.includes('.')) { boardRef = hole.slice(0, hole.indexOf('.')); hole = hole.slice(hole.indexOf('.') + 1); }
  const bb = findBreadboard(doc, boardRef);
  const holeId = matchPin(bb, hole);
  const H = pinPos(doc, bb.id, holeId, 'bb');
  const lp = localPins(part, 'bb');
  const pinId = opts.pin != null ? matchPin(part, opts.pin) : Object.keys(lp)[0];
  const rot = opts.rot != null ? Number(opts.rot) : placement(part, 'bb').rot || 0;
  const q = xform(lp[pinId], { x: 0, y: 0, rot });
  return [{ op: 'movePart', id: part.id, view: 'bb', x: H[0] - q[0], y: H[1] - q[1], rot }];
}

// Wire ops between two pin refs. Schematic wires get a tidy right-angle route.
export function connectOps(doc, from, to, opts = {}) {
  const view = opts.view || 'sch';
  const a = resolvePin(doc, from), b = resolvePin(doc, to);
  const op = { op: 'addWire', view, a, b };
  if (opts.color) op.color = opts.color;
  if (opts.layer) op.layer = opts.layer;
  if (opts.width) op.width = opts.width;
  if (view === 'bb' && !opts.color) op.color = autoWireColor(doc, a, b);
  if (opts.points) op.points = opts.points;
  else if ((view === 'sch' || (view === 'bb' && opts.route !== false)) && opts.straight !== true && a.part && b.part) {
    const routed = routeOne(doc, view, a, b);
    if (routed && routed.length === 1) { op.points = routed[0].points; return [op]; }
    else { const pa = pinPos(doc, a.part, a.pin, view), pb = pinPos(doc, b.part, b.pin, view); if (pa && pb) op.points = orthogonalize([pa, pb]).slice(1, -1).map(p => ({ x: p[0], y: p[1] })); }
  } else if (view === 'sch' && opts.straight !== true) {
    const pa = a.part ? pinPos(doc, a.part, a.pin, view) : [a.x, a.y];
    const pb = b.part ? pinPos(doc, b.part, b.pin, view) : [b.x, b.y];
    if (pa && pb && pa[0] !== pb[0] && pa[1] !== pb[1]) {
      const mx = snap((pa[0] + pb[0]) / 2, 10);
      op.points = [{ x: mx, y: pa[1] }, { x: mx, y: pb[1] }];
    }
  }
  if (view === 'bb' && !opts.color) op.color = autoWireColor(doc, a, b);
  return [op];
}

export function autoWireColor(doc, a, b) {
  const kinds = [a, b].map(e => {
    if (!e.part) return '';
    const p = doc.parts[e.part];
    const pin = pinsOf(p.type, p.props).find(x => x.id === e.pin);
    if (pin?.rail) return pin.rail.endsWith('P') ? 'power' : 'gnd';
    return pin?.kind || '';
  });
  if (kinds.includes('gnd')) return 'black';
  if (kinds.includes('power')) return 'red';
  return null;
}

// Convenience builder: sequential ops with helpers (used by templates and tests).
export class Builder {
  constructor(doc = newDoc()) { this.doc = doc; }
  apply(ops) { const r = applyOps(this.doc, ops); this.doc = r.doc; return r.results; }
  add(type, label, props = {}, at = undefined) { return this.apply([{ op: 'addPart', type, label, props, ...(at ? { at } : {}) }])[0].label; }
  place(label, hole, opts = {}) { this.apply(placeOnBreadboardOps(this.doc, label, hole, opts)); return this; }
  move(label, view, x, y, rot = 0) { this.apply([{ op: 'movePart', id: label, view, x, y, rot }]); return this; }
  wire(view, from, to, opts = {}) { this.apply(connectOps(this.doc, from, to, { ...opts, view })); return this; }
}

// Bend one leg of a part (resistor, LED…) so that pin reaches a breadboard hole or any pin.
export function bendLegOps(doc, partRef, pinRef, targetRef) {
  const part = findPart(doc, partRef);
  if (!part) throw new Error(`No part "${partRef}"`);
  if (!getDef(part.type).bendable) throw new Error(`${part.label} (${getDef(part.type).title}) doesn't have bendable legs`);
  const pin = matchPin(part, pinRef);
  let target = String(targetRef);
  if (!target.includes('.')) { const bb = findBreadboard(doc); target = bb.label + '.' + target; }
  const t = resolvePin(doc, target);
  const w = pinPos(doc, t.part, t.pin, 'bb');
  if (!w) throw new Error(`${target} isn't in the breadboard view`);
  return [{ op: 'updatePart', id: part.id, legs: { [pin]: toLocal(w, placement(part, 'bb')) } }];
}
