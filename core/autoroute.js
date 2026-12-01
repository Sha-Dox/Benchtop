// Grid maze autorouter (A*) for the schematic and PCB views. Routes every ratsnest connection,
// avoiding part bodies, other nets' pins/pads and wires; PCB routes may switch layers through vias.
import { getDef, geom } from './library.js';
import { partInView, placement, partBox, wirePoints } from './model.js';
import { computeNets, ratsnest, splitKey } from './netlist.js';
import { xform, uid, r2 } from './util.js';

class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
  get size() { return this.a.length; }
}

const DIRS = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]; // 1..4 = L R U D

export function autoroute(doc, view, opts = {}) {
  if (!['bb', 'sch', 'pcb'].includes(view)) throw new Error('Autoroute works in the breadboard, schematic and PCB views');
  const schLike = view !== 'pcb'; // breadboard cables follow the schematic rules (may cross, never overlap)
  const nc = computeNets(doc);
  const exclude = new Set(opts.exclude || []);
  const lines = (opts.lines || ratsnest(doc, view, nc)).slice().sort((a, b) => Math.hypot(a.pa[0] - a.pb[0], a.pa[1] - a.pb[1]) - Math.hypot(b.pa[0] - b.pb[0], b.pa[1] - b.pb[1]));
  if (!lines.length) return { ops: [], routed: 0, failed: [] };
  const cell = view === 'sch' ? 10 : 5;
  const layers = view === 'pcb' ? 2 : 1;
  const vc = nc.perView[view];

  // bounds
  const boxes = Object.values(doc.parts).filter(p => partInView(p, view)).map(p => partBox(p, view));
  let minx = Math.min(...boxes.map(b => b[0])) - 60, miny = Math.min(...boxes.map(b => b[1])) - 60;
  let maxx = Math.max(...boxes.map(b => b[0] + b[2])) + 60, maxy = Math.max(...boxes.map(b => b[1] + b[3])) + 60;
  const board = view === 'pcb' ? Object.values(doc.parts).find(p => getDef(p.type).pcbBoard) : null;
  let bbox = null;
  if (board) { bbox = partBox(board, 'pcb'); minx = bbox[0]; miny = bbox[1]; maxx = bbox[0] + bbox[2]; maxy = bbox[1] + bbox[3]; }
  const ox = Math.floor(minx / cell) * cell, oy = Math.floor(miny / cell) * cell;
  const cols = Math.ceil((maxx - ox) / cell) + 1, rows = Math.ceil((maxy - oy) / cell) + 1;
  if (cols * rows > 400000) throw new Error('Area too large to autoroute');
  const N = cols * rows;
  const idx = (c, r, l = 0) => l * N + r * cols + c;
  const cellOf = p => [Math.round((p[0] - ox) / cell), Math.round((p[1] - oy) / cell)];
  const center = (c, r) => [ox + c * cell, oy + r * cell];

  const owner = new Int32Array(N * layers);   // 0 free, -1 blocked, >0 net id
  const dirm = new Uint8Array(N * layers);    // sch: 1 = horizontal use, 2 = vertical use, 3 = both
  const netIds = new Map();
  let nextNet = 1;
  const netId = (net) => { if (!net) return nextNet++; if (!netIds.has(net)) netIds.set(net, nextNet++); return netIds.get(net); };
  const keyNet = k => netId(nc.pinNet.get(k) || null);

  const mark = (c, r, l, own, dm = 3) => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return;
    const i = idx(c, r, l);
    if (owner[i] === -1) return;
    if (owner[i] && owner[i] !== own && owner[i] !== -2) { owner[i] = -1; return; }
    owner[i] = own; dirm[i] |= dm;
  };

  // board edge
  if (bbox) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const [x, y] = center(c, r);
    if (x < bbox[0] + 4 || y < bbox[1] + 4 || x > bbox[0] + bbox[2] - 4 || y > bbox[1] + bbox[3] - 4) for (let l = 0; l < layers; l++) owner[idx(c, r, l)] = -1;
  }

  // part bodies (schematic) and pads (pcb)
  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, view)) continue;
    const def = getDef(part.type);
    if (def.pcbBoard) continue;
    if (schLike) {
      if (view === 'bb' && (def.breadboard || def.views.length === 1)) continue;
      const b = partBox(part, view);
      const shrink = view === 'bb' ? 2 : 4;
      for (let x = Math.ceil((b[0] + shrink - ox) / cell); x * cell + ox <= b[0] + b[2] - shrink; x++)
        for (let y = Math.ceil((b[1] + shrink - oy) / cell); y * cell + oy <= b[1] + b[3] - shrink; y++) if (x >= 0 && y >= 0 && x < cols && y < rows) owner[idx(x, y)] = view === 'bb' ? -2 : -1; // bb: cables may drape over parts (costly)
    } else {
      const g = geom(part.type, part.props, 'pcb');
      for (const [id, pad] of Object.entries(g.pads || {})) {
        const pos = xform([pad.x, pad.y], placement(part, 'pcb'));
        const own = keyNet(part.id + ':' + id);
        // keep-out: pad radius + half trace width + clearance + half a cell (segments run between cell centres)
        const rad = Math.max(pad.w, pad.h) / 2 + (opts.width || 2.4) / 2 + 0.8 + cell / 2;
        const [pc, pr] = cellOf(pos);
        for (let dc = -2; dc <= 2; dc++) for (let dr = -2; dr <= 2; dr++) {
          const [x, y] = center(pc + dc, pr + dr);
          if (Math.hypot(x - pos[0], y - pos[1]) <= rad) for (let l = 0; l < layers; l++) mark(pc + dc, pr + dr, l, own);
        }
      }
      for (const h of g.holes || []) {
        const pos = xform([h.x, h.y], placement(part, 'pcb'));
        const [pc, pr] = cellOf(pos);
        for (let dc = -2; dc <= 2; dc++) for (let dr = -2; dr <= 2; dr++) { const [x, y] = center(pc + dc, pr + dr); if (Math.hypot(x - pos[0], y - pos[1]) <= h.d / 2 + 2) for (let l = 0; l < layers; l++) if (pc + dc >= 0 && pr + dr >= 0 && pc + dc < cols && pr + dr < rows) owner[idx(pc + dc, pr + dr, l)] = -1; }
      }
    }
  }
  // schematic pins
  const usedHole = k => nc.pinNet.has(k);
  if (schLike) for (const [k, pos] of vc.pins) {
    if (view === 'bb' && getDef(doc.parts[splitKey(k)[0]].type).breadboard && !usedHole(k)) continue; // empty holes: cables pass over them
    const [c, r] = cellOf(pos);
    if (c >= 0 && r >= 0 && c < cols && r < rows) { const i = idx(c, r); owner[i] = owner[i] < 0 ? keyNet(k) : (owner[i] && owner[i] !== keyNet(k) ? -1 : keyNet(k)); dirm[i] = 3; }
  }

  // existing wires
  const wireNet = new Map();
  for (const g of vc.wireGeo) {
    const root = vc.uf.find(g.wk);
    let net = null;
    for (const [k] of vc.pins) if (vc.uf.find(k) === root) { net = nc.pinNet.get(k); if (net) break; }
    wireNet.set(g.w.id, netId(net));
  }
  const rasterize = (pts, l, own) => {
    for (let s = 0; s < pts.length - 1; s++) {
      const [c0, r0] = cellOf(pts[s]), [c1, r1] = cellOf(pts[s + 1]);
      const n = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0), 1);
      const dm = r0 === r1 ? 1 : c0 === c1 ? 2 : 3;
      for (let t = 0; t <= n; t++) mark(Math.round(c0 + (c1 - c0) * t / n), Math.round(r0 + (r1 - r0) * t / n), l, own, dm);
    }
    for (const p of [pts[0], pts[pts.length - 1]]) { const [c, r] = cellOf(p); if (c >= 0 && r >= 0 && c < cols && r < rows) dirm[idx(c, r, l)] = 3; }
    for (let s = 1; s < pts.length - 1; s++) { const [c, r] = cellOf(pts[s]); if (c >= 0 && r >= 0 && c < cols && r < rows) dirm[idx(c, r, l)] = 3; }
  };
  for (const g of vc.wireGeo) if (!exclude.has(g.w.id)) rasterize(g.pts, view === 'pcb' && g.w.layer === 'bottom' ? 1 : 0, wireNet.get(g.w.id));

  const ops = [], failed = [];
  let routed = 0;
  const bendCost = view === 'pcb' ? 1.5 : 3, viaCost = 12;

  for (const line of lines) {
    const own = netId(nc.pinNet.get(line.a));
    const [sc, sr] = cellOf(line.pa), [tc, tr] = cellOf(line.pb);
    const passable = (i) => owner[i] === 0 || owner[i] === own || owner[i] === -2;
    const startLayers = view === 'pcb' ? [0, 1] : [0];
    const S = layers * N * 5;
    const gcost = new Float32Array(S).fill(Infinity);
    const prev = new Int32Array(S).fill(-1);
    const heap = new Heap();
    for (const l of startLayers) {
      const i = idx(sc, sr, l);
      if (sc < 0 || sr < 0 || sc >= cols || sr >= rows) continue;
      const st = i * 5;
      gcost[st] = 0; heap.push(Math.abs(tc - sc) + Math.abs(tr - sr), st);
    }
    let goal = -1, guard = 0;
    while (heap.size && guard++ < 600000) {
      const [, st] = heap.pop();
      const i = Math.floor(st / 5), dir = st % 5;
      const l = Math.floor(i / N), rc = i % N, r = Math.floor(rc / cols), c = rc % cols;
      if (c === tc && r === tr) { goal = st; break; }
      const g0 = gcost[st];
      for (let d = 1; d <= 4; d++) {
        const nc2 = c + DIRS[d][0], nr = r + DIRS[d][1];
        if (nc2 < 0 || nr < 0 || nc2 >= cols || nr >= rows) continue;
        const ni = idx(nc2, nr, l);
        const isTarget = nc2 === tc && nr === tr;
        let cost = 1 + (dir && dir !== d ? bendCost : 0) + (owner[ni] === -2 ? 4 : 0);
        if (!passable(ni) && !isTarget) {
          if (schLike && owner[ni] > 0) {
            const horiz = d <= 2;
            const used = dirm[ni];
            if ((horiz && (used & 1)) || (!horiz && (used & 2))) continue;
            // crossing only if we go straight through (no bend in an occupied cell)
            cost += 4;
          } else continue;
        }
        if (schLike && dir && dir !== d && owner[i] > 0 && owner[i] !== own) continue;
        const ns = ni * 5 + d;
        const ng = g0 + cost;
        if (ng < gcost[ns]) { gcost[ns] = ng; prev[ns] = st; heap.push(ng + Math.abs(tc - nc2) + Math.abs(tr - nr), ns); }
      }
      if (layers === 2) {
        const ol = 1 - l, ni = idx(c, r, ol);
        if (passable(ni) && passable(i)) {
          const ns = ni * 5 + 0;
          const ng = g0 + viaCost;
          if (ng < gcost[ns]) { gcost[ns] = ng; prev[ns] = st; heap.push(ng + Math.abs(tc - c) + Math.abs(tr - r), ns); }
        }
      }
    }
    if (goal < 0 && opts.debug) opts.debug({ owner, dirm, cols, rows, cellOf, own, sc, sr, tc, tr, N });
    if (goal < 0) {
      if (view === 'bb' && !opts.onFail && !opts.lines) { const [pa, na] = splitKey(line.a), [pb, nb] = splitKey(line.b); ops.push({ op: 'addWire', view, a: { part: pa, pin: na }, b: { part: pb, pin: nb }, color: cableColor(line.net), points: orthogonalize([line.pa, line.pb]).slice(1, -1).map(p => ({ x: r2(p[0]), y: r2(p[1]) })) }); routed++; continue; }
      failed.push(`${label(doc, line.a)} → ${label(doc, line.b)}`); if (opts.onFail) opts.onFail(line, ops); continue;
    }
    // reconstruct
    const cells = [];
    for (let s = goal; s >= 0; s = prev[s]) { const i = Math.floor(s / 5); cells.push([i % N % cols, Math.floor((i % N) / cols), Math.floor(i / N)]); }
    cells.reverse();
    // split into layer runs
    const runs = [];
    let cur = [cells[0]];
    for (let k = 1; k < cells.length; k++) {
      if (cells[k][2] !== cur[0][2]) { runs.push(cur); cur = [cells[k]]; } else cur.push(cells[k]);
    }
    runs.push(cur);
    const [pa, pin_a] = splitKey(line.a), [pb, pin_b] = splitKey(line.b);
    let startEnd = { part: pa, pin: pin_a };
    runs.forEach((run, ri) => {
      const last = ri === runs.length - 1;
      let endRef;
      if (last) endRef = { part: pb, pin: pin_b };
      else {
        const [c, r] = run[run.length - 1];
        const vid = uid('p');
        const [x, y] = center(c, r);
        ops.push({ op: 'addPart', type: 'via', id: vid, at: { pcb: { x, y, free: true } } });
        endRef = { part: vid, pin: '1' };
      }
      const pts = simplify(run.map(([c, r]) => center(c, r)));
      // drop first/last points that coincide with pin ends
      const pointsOnly = pts.slice(ri === 0 ? 0 : 1, last ? pts.length : pts.length - 1)
        .filter((p, k, arr) => !(k === 0 && ri === 0 && Math.hypot(p[0] - line.pa[0], p[1] - line.pa[1]) < 0.5) && !(k === arr.length - 1 && last && Math.hypot(p[0] - line.pb[0], p[1] - line.pb[1]) < 0.5));
      let inner = pointsOnly;
      if (view !== 'pcb') {
        const pa0 = ri === 0 ? line.pa : pts[0], pb0 = last ? line.pb : pts[pts.length - 1];
        inner = orthogonalize([pa0, ...pointsOnly, pb0]).slice(1, -1);
      }
      const op = { op: 'addWire', view, a: startEnd, b: endRef, points: inner.map(p => ({ x: r2(p[0]), y: r2(p[1]) })) };
      if (line.wire) { op.color = line.wire.color; if (line.wire.width && view !== 'pcb') op.width = line.wire.width; }
      else if (view === 'bb') op.color = cableColor(line.net);
      if (view === 'pcb') { op.layer = run[0][2] === 1 ? 'bottom' : 'top'; op.width = opts.width || 2.4; }
      ops.push(op);
      startEnd = endRef;
      if (view === 'pcb') for (const [c, r, l] of run) mark(c, r, l, own, 3);
      if (view === 'pcb') for (const [c, r] of [run[0], run[run.length - 1]]) for (let l = 0; l < 2; l++) mark(c, r, l, own, 3);
    });
    // mark directions for sch crossing rules
    if (schLike) rasterize(simplify(cells.map(([c, r]) => center(c, r))), 0, own);
    routed++;
  }
  return { ops, routed, failed };
}

function cableColor(net) { return /GND/i.test(net || '') ? '#262626' : /^(5V|3V3|VCC|VIN|9V|12V|\+)/i.test(net || '') ? '#d9363e' : '#2d63c8'; }

// Make a polyline strictly horizontal/vertical: every diagonal hop gets an elbow that continues the previous direction.
export function orthogonalize(pts) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = out[out.length - 1], q = pts[i];
    if (Math.abs(p[0] - q[0]) > 0.01 && Math.abs(p[1] - q[1]) > 0.01) {
      const prev = out[out.length - 2];
      const wasVertical = prev && Math.abs(prev[0] - p[0]) < 0.01;
      const nextVertical = pts[i + 1] && Math.abs(pts[i + 1][0] - q[0]) < 0.01;
      out.push(wasVertical || (!prev && nextVertical) ? [q[0], p[1]] : [p[0], q[1]]);
    }
    out.push(q);
  }
  return simplify(out);
}

function simplify(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) continue;
    out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function label(doc, k) {
  const [pid, pin] = splitKey(k);
  return `${doc.parts[pid]?.label}.${pin}`;
}

// Tidy schematic placement: arrange parts left→right by signal flow on a grid (sources left, boards centre).
export function arrangeSchematic(doc) {
  const parts = Object.values(doc.parts).filter(p => partInView(p, 'sch'));
  const rank = p => {
    const d = getDef(p.type);
    if (/battery|supply/.test(p.type)) return 0;
    if (d.board) return 1;
    if (d.netName) return 5;
    if (d.category === 'Input') return 2;
    if (d.category === 'Output' || d.category === 'Displays') return 4;
    return 3;
  };
  const cols = new Map();
  for (const p of parts) { const r = rank(p); if (!cols.has(r)) cols.set(r, []); cols.get(r).push(p); }
  const ops = [];
  let x = 40;
  for (const r of [...cols.keys()].sort()) {
    let y = 40, w = 0;
    for (const p of cols.get(r)) {
      const g = geom(p.type, p.props, 'sch');
      const [bx, by, bw, bh] = g.box;
      ops.push({ op: 'movePart', id: p.id, view: 'sch', x: x - bx, y: y - by, rot: 0 });
      y += Math.ceil((bh + 30) / 10) * 10;
      w = Math.max(w, bw);
    }
    x += Math.ceil((w + 60) / 10) * 10;
  }
  return ops;
}

function pinLine(doc, view, a, b, wire) {
  const pa = pinPosK(doc, a, view), pb = pinPosK(doc, b, view);
  return pa && pb ? { a, b, pa, pb, wire } : null;
}
function pinPosK(doc, k, view) {
  const [pid, pin] = splitKey(k);
  const part = doc.parts[pid];
  if (!part || !partInView(part, view)) return null;
  const g = geom(part.type, part.props, view);
  return g?.pins?.[pin] ? xform(g.pins[pin], placement(part, view)) : null;
}

// Route one new connection between two pins (used when an agent or the CLI connects pins).
export function routeOne(doc, view, a, b) {
  const line = pinLine(doc, view, a.part + ':' + a.pin, b.part + ':' + b.pin);
  if (!line) return null;
  const r = autoroute(doc, view, { lines: [line] });
  return r.failed.length ? null : r.ops;
}

// Re-route every pin-to-pin wire of a view (after parts moved): rip up and route again.
export function rerouteWires(doc, view) {
  const wires = Object.values(doc.wires).filter(w => w.view === view && w.a.part && w.b.part && (view !== 'pcb' || true));
  const lines = wires.map(w => pinLine(doc, view, w.a.part + ':' + w.a.pin, w.b.part + ':' + w.b.pin, w)).filter(Boolean);
  const byKey = new Map(lines.map(l => [l.a + '|' + l.b, l.wire]));
  const ops = wires.map(w => ({ op: 'removeWire', id: w.id }));
  const r = autoroute(doc, view, {
    lines, exclude: wires.map(w => w.id),
    onFail(line, out) { const w = byKey.get(line.a + '|' + line.b); out.push({ op: 'addWire', view, a: w.a, b: w.b, points: view === 'pcb' ? [] : orthogonalize([line.pa, line.pb]).slice(1, -1).map(p => ({ x: r2(p[0]), y: r2(p[1]) })), color: w.color, layer: w.layer, width: w.width }); },
  });
  return { ops: [...ops, ...r.ops], routed: r.routed, failed: r.failed };
}
