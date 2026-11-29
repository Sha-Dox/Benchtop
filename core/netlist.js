// Connectivity: per-view connections (wires, legs in breadboard holes, buses, net labels),
// the combined netlist across views, and ratsnest lines for connections not yet drawn in a view.
import { getDef, geom, pinsOf, busesOf, defaultProps } from './library.js';
import { partInView, placement, endPos, wirePoints } from './model.js';
import { xform, dist, distToSeg, VIEWS } from './util.js';

class UF {
  constructor() { this.p = new Map(); }
  add(a) { if (!this.p.has(a)) this.p.set(a, a); }
  find(a) {
    this.add(a);
    let r = a;
    while (this.p.get(r) !== r) r = this.p.get(r);
    while (this.p.get(a) !== r) { const n = this.p.get(a); this.p.set(a, r); a = n; }
    return r;
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
  groups() {
    const g = new Map();
    for (const k of this.p.keys()) { const r = this.find(k); if (!g.has(r)) g.set(r, []); g.get(r).push(k); }
    return [...g.values()];
  }
}

const TOL = 2.5;
const key = (part, pin) => part + ':' + pin;
export const splitKey = k => { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; };

// Pin world positions in a view: Map key → [x,y]
export function pinPositions(doc, view) {
  const out = new Map();
  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, view)) continue;
    const g = geom(part.type, part.props, view);
    if (!g) continue;
    const pl = placement(part, view);
    for (const [id, lp] of Object.entries(g.pins)) out.set(key(part.id, id), xform(lp, pl));
  }
  return out;
}

function spatial(points) {
  const cell = 5, m = new Map();
  for (const [k, p] of points) {
    const c = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    if (!m.has(c)) m.set(c, []);
    m.get(c).push([k, p]);
  }
  return {
    near(p, r = TOL) {
      const out = [];
      const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const [k, q] of m.get((cx + dx) + ',' + (cy + dy)) || []) if (dist(p, q) <= r) out.push(k);
      }
      return out;
    },
  };
}

// Connectivity inside one view. Returns {uf, pins: Map(key→pos), wireEnds}
export function viewConnectivity(doc, view, opts = {}) {
  const uf = new UF();
  const pins = pinPositions(doc, view);
  for (const k of pins.keys()) uf.add(k);
  const idx = spatial(pins);

  // pins touching pins (legs in breadboard holes, header in socket…)
  for (const [k, p] of pins) for (const o of idx.near(p)) if (o !== k && splitKey(o)[0] !== splitKey(k)[0]) uf.union(k, o);

  // internal buses
  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, view)) continue;
    for (const bus of busesOf(part.type, part.props)) for (let i = 1; i < bus.length; i++) uf.union(key(part.id, bus[0]), key(part.id, bus[i]));
    if (opts.extraBuses) for (const bus of opts.extraBuses(part)) for (let i = 1; i < bus.length; i++) uf.union(key(part.id, bus[0]), key(part.id, bus[i]));
  }

  // wires
  const wires = Object.values(doc.wires).filter(w => w.view === view);
  const wireGeo = [];
  for (const w of wires) {
    const pts = wirePoints(doc, w);
    if (!pts) continue;
    const wk = 'w:' + w.id;
    uf.add(wk);
    wireGeo.push({ w, wk, pts });
    for (const [end, pos] of [[w.a, pts[0]], [w.b, pts[pts.length - 1]]]) {
      if (end.part) { if (pins.has(key(end.part, end.pin))) uf.union(wk, key(end.part, end.pin)); }
      else for (const o of idx.near(pos)) uf.union(wk, o);
    }
  }
  // wire ends touching other wires (end-to-end, end-to-bendpoint, and T-junctions in schematic/pcb)
  for (const A of wireGeo) {
    for (const [end, pos] of [[A.w.a, A.pts[0]], [A.w.b, A.pts[A.pts.length - 1]]]) {
      if (end.part) continue; // an end attached to a pin connects to that pin only
      for (const B of wireGeo) {
        if (B === A) continue;
        if (view === 'pcb' && (A.w.layer || 'top') !== (B.w.layer || 'top')) {
          // different copper layers only meet at pads/vias, handled through pins
          continue;
        }
        let touch = B.pts.some(q => dist(pos, q) <= TOL);
        if (!touch && view !== 'bb') for (let i = 0; i < B.pts.length - 1; i++) if (distToSeg(pos, B.pts[i], B.pts[i + 1]) <= 1) { touch = true; break; }
        if (touch) uf.union(A.wk, B.wk);
      }
    }
  }

  // net labels / power symbols (schematic)
  const byName = new Map();
  for (const part of Object.values(doc.parts)) {
    const def = getDef(part.type);
    if (!def.netName || !partInView(part, view)) continue;
    const n = def.netName({ ...defaultProps(def), ...part.props }).toUpperCase();
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(key(part.id, '1'));
  }
  for (const ks of byName.values()) for (let i = 1; i < ks.length; i++) uf.union(ks[0], ks[i]);

  return { uf, pins, wireGeo };
}

// Combined connectivity of all views ("the circuit").
export function computeNets(doc, opts = {}) {
  const uf = new UF();
  const perView = {};
  for (const v of VIEWS) {
    const c = viewConnectivity(doc, v, opts);
    perView[v] = c;
    for (const g of c.uf.groups()) {
      const ps = g.filter(k => !k.startsWith('w:'));
      for (const k of ps) uf.add(k);
      for (let i = 1; i < ps.length; i++) uf.union(ps[0], ps[i]);
    }
  }
  // pins that only exist logically (no geometry in any view) still belong to their parts
  for (const part of Object.values(doc.parts)) for (const p of pinsOf(part.type, part.props)) uf.add(key(part.id, p.id));

  const pinMeta = new Map();
  for (const part of Object.values(doc.parts)) for (const p of pinsOf(part.type, part.props)) pinMeta.set(key(part.id, p.id), p);

  const nets = [];
  for (const g of uf.groups()) {
    const real = g.filter(k => !pinMeta.get(k)?.hole);
    const partsIn = new Set(real.map(k => splitKey(k)[0]));
    // a lone pin, pins joined only inside one part, or empty breadboard holes — not a net
    if (partsIn.size < 2) continue;
    nets.push({ keys: g, pins: real });
  }
  nameNets(doc, nets, pinMeta);
  const pinNet = new Map();
  nets.forEach(n => n.keys.forEach(k => pinNet.set(k, n)));
  return { nets, pinNet, perView, uf, pinMeta };
}

function nameNets(doc, nets, pinMeta) {
  const used = new Set();
  let auto = 1;
  for (const n of nets) {
    let name = null;
    for (const k of n.pins) {
      const [pid] = splitKey(k);
      const part = doc.parts[pid], def = getDef(part.type);
      if (def.netName) { name = def.netName({ ...defaultProps(def), ...part.props }).toUpperCase(); break; }
    }
    if (!name) {
      const kinds = n.pins.map(k => ({ k, m: pinMeta.get(k), part: doc.parts[splitKey(k)[0]] }));
      const src = kinds.find(x => x.m?.kind === 'gnd' && (getDef(x.part.type).board || /battery|supply/.test(x.part.type)));
      if (src) name = 'GND';
      else {
        const pw = kinds.find(x => x.m?.kind === 'power' && getDef(x.part.type).board);
        if (pw) name = pw.m.name.toUpperCase();
        else {
          const io = kinds.find(x => getDef(x.part.type).board && x.m?.kind === 'io');
          if (io) name = io.m.name.toUpperCase();
          else if (kinds.some(x => x.m?.kind === 'gnd')) name = 'GND';
        }
      }
    }
    if (!name) name = 'N' + (auto++);
    let nm = name, i = 2;
    while (used.has(nm) && !/^(GND|5V|3V3|VCC|VIN)$/.test(name)) nm = name + '_' + (i++);
    used.add(nm);
    n.name = nm;
  }
}

// Ratsnest for a view: connections that exist in the circuit but are not drawn in this view.
export function ratsnest(doc, view, nc = computeNets(doc)) {
  const vc = nc.perView[view];
  const lines = [];
  for (const net of nc.nets) {
    const inView = net.keys.filter(k => vc.pins.has(k));
    if (inView.length < 2) continue;
    const groups = new Map();
    for (const k of inView) { const r = vc.uf.find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(k); }
    if (groups.size < 2) continue;
    // prefer real part pins over empty breadboard holes as endpoints
    const gl = [...groups.values()].map(ks => {
      const real = ks.filter(k => !nc.pinMeta.get(k)?.hole);
      return real.length ? real : ks;
    });
    // Prim's MST between groups using the closest pin pair
    const inTree = [gl[0]], rest = gl.slice(1);
    while (rest.length) {
      let best = null;
      for (let ri = 0; ri < rest.length; ri++) for (const t of inTree) {
        for (const a of t) for (const b of rest[ri]) {
          const d = dist(vc.pins.get(a), vc.pins.get(b));
          if (!best || d < best.d) best = { d, a, b, ri };
        }
      }
      lines.push({ a: best.a, b: best.b, pa: vc.pins.get(best.a), pb: vc.pins.get(best.b), net: net.name });
      inTree.push(rest[best.ri]);
      rest.splice(best.ri, 1);
    }
  }
  return lines;
}

export function routingStatus(doc, nc = computeNets(doc)) {
  const out = {};
  for (const v of VIEWS) {
    const r = ratsnest(doc, v, nc);
    out[v] = { unrouted: r.length, lines: r };
  }
  return out;
}

// Human/agent friendly netlist.
export function netlistJSON(doc, nc = computeNets(doc)) {
  return nc.nets.map(n => ({
    name: n.name,
    pins: n.pins.map(k => {
      const [pid, pin] = splitKey(k);
      const part = doc.parts[pid];
      const meta = nc.pinMeta.get(k);
      return `${part.label}.${pin}` + (meta?.name && meta.name !== pin && !/^Pin \d+$/.test(meta.name) ? ` (${meta.name})` : '');
    }),
  })).filter(n => n.pins.length);
}

// Which breadboard holes / pins a given pin is connected to in a view (for hover highlighting).
export function connectedInView(vc, k) {
  const r = vc.uf.find(k);
  const out = [];
  for (const kk of vc.pins.keys()) if (vc.uf.find(kk) === r) out.push(kk);
  const wires = vc.wireGeo.filter(g => vc.uf.find(g.wk) === r).map(g => g.w.id);
  return { pins: out, wires };
}
