// The interactive SVG canvas for the breadboard, schematic and PCB views.
import { S, bus, commit, recompute, setDoc, flushDeferred, clearSel } from './state.js';
import { getDef, geom, pinsOf, defaultProps } from '/core/library.js';
import { partInView, placement, partBox, wirePoints, pinPos, partsOnBreadboard, endPos, localPins, toLocal } from '/core/model.js';
import { partInner, partLabelSVG, wireSVG, ratsnestSVG, noteSVG, junctions, partOrder, DEFS } from '/core/render.js';
import { connectedInView, splitKey } from '/core/netlist.js';
import { fillSVG } from '/core/fill.js';
import { autoWireColor } from '/core/agent.js';
import { routeOne, orthogonalize } from '/core/autoroute.js';
import { transformAttr, xform, snap, dist, distToSeg, esc, r2, formatValue, uid, clone } from '/core/util.js';

const NS = 'http://www.w3.org/2000/svg';
const GRID = { bb: 10, sch: 10, pcb: 2.5 };
const BEND_GRID = { bb: 2.5, sch: 10, pcb: 2.5 };
const BG = { bb: '#ffffff', sch: '#ffffff', pcb: '#23272b' };

export class Canvas {
  constructor(svg, tooltip) {
    this.svg = svg;
    this.tip = tooltip;
    this.cam = JSON.parse(localStorage.getItem('bt.cam') || 'null') || {};
    this.partEls = new Map();
    this.drag = null;
    this.space = false;
    this.hoverKey = null;
    this.ghost = null;
    this.dragType = null;
    svg.innerHTML = `${DEFS}<rect id="bgGrid" x="-50000" y="-50000" width="100000" height="100000"/><g id="vp"><g id="Lparts"></g><g id="LwiresB"></g><g id="Lwires"></g><g id="Ljunc"></g><g id="Llabels"></g><g id="Lrats"></g><g id="Lnotes"></g><g id="Lpins"></g><g id="Lover"></g></g>`;
    this.vp = svg.querySelector('#vp');
    this.L = Object.fromEntries(['parts', 'wiresB', 'wires', 'junc', 'labels', 'rats', 'notes', 'pins', 'over'].map(k => [k, svg.querySelector('#L' + k)]));
    this.bgGrid = svg.querySelector('#bgGrid');
    this.bind();
  }

  get view() { return S.view; }
  camFor(v = this.view) { return this.cam[v] || (this.cam[v] = { s: 2, tx: 60, ty: 60 }); }
  saveCam() { localStorage.setItem('bt.cam', JSON.stringify(this.cam)); }

  applyCam() {
    const c = this.camFor();
    this.vp.setAttribute('transform', `translate(${r2(c.tx)} ${r2(c.ty)}) scale(${c.s})`);
    this.bgGrid.setAttribute('transform', `translate(${r2(c.tx)} ${r2(c.ty)}) scale(${c.s})`);
    bus.emit('zoom', c.s);
  }

  toWorld(cx, cy) {
    const r = this.svg.getBoundingClientRect(), c = this.camFor();
    return [(cx - r.left - c.tx) / c.s, (cy - r.top - c.ty) / c.s];
  }

  fit() {
    if (!S.doc) return;
    const boxes = [];
    for (const p of Object.values(S.doc.parts)) if (partInView(p, this.view)) boxes.push(partBox(p, this.view));
    for (const n of Object.values(S.doc.notes)) if (n.view === this.view) boxes.push([n.x, n.y, n.w, n.h]);
    for (const w of Object.values(S.doc.wires)) if (w.view === this.view) for (const q of wirePoints(S.doc, w) || []) boxes.push([q[0], q[1], 0, 0]);
    const r = this.svg.getBoundingClientRect();
    const c = this.camFor();
    if (!boxes.length || !r.width) { c.s = 2.2; c.tx = r.width / 2 - 100; c.ty = r.height / 2 - 80; this.applyCam(); return; }
    const x0 = Math.min(...boxes.map(b => b[0])), y0 = Math.min(...boxes.map(b => b[1]));
    const x1 = Math.max(...boxes.map(b => b[0] + b[2])), y1 = Math.max(...boxes.map(b => b[1] + b[3]));
    const pad = 50;
    c.s = Math.max(0.4, Math.min(6, Math.min((r.width - pad * 2) / Math.max(40, x1 - x0), (r.height - pad * 2 - 30) / Math.max(40, y1 - y0))));
    c.tx = r.width / 2 - (x0 + x1) / 2 * c.s;
    c.ty = r.height / 2 - (y0 + y1) / 2 * c.s + 12;
    this.applyCam(); this.saveCam();
  }

  zoomBy(f, cx, cy) {
    const c = this.camFor(), r = this.svg.getBoundingClientRect();
    if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
    const ns = Math.max(0.25, Math.min(16, c.s * f));
    const px = cx - r.left, py = cy - r.top;
    c.tx = px - (px - c.tx) * ns / c.s; c.ty = py - (py - c.ty) * ns / c.s; c.s = ns;
    this.applyCam(); this.saveCam();
  }

  // ─────────────────────────── rendering ───────────────────────────
  render(doc = S.doc) {
    if (!doc) return;
    const v = this.view;
    this.svg.classList.toggle('view-pcb', v === 'pcb');
    this.svg.classList.toggle('simulating', S.sim.on);
    this.svg.style.background = BG[v];
    this.bgGrid.setAttribute('fill', `url(#bt-grid-${v})`);
    this.renderParts(doc);
    this.renderWires(doc);
    this.renderLabels(doc);
    this.L.rats.innerHTML = this.drag?.type === 'move' ? '' : ratsnestSVG(S.rats[v] || [], v);
    this.L.notes.innerHTML = Object.values(doc.notes).filter(n => n.view === v).map(n => noteSVG(n).replace('class="note"', `class="note${S.sel.notes.has(n.id) ? ' selected' : ''}"`)).join('');
    this.renderPins(doc);
    this.renderOverlay(doc);
    this.applyCam();
  }

  renderParts(doc) {
    const v = this.view;
    const order = partOrder(doc, v);
    const seen = new Set();
    let prev = null;
    for (const p of order) {
      seen.add(p.id);
      const st = S.sim.on ? S.sim.result?.parts?.[p.id]?.state ?? null : undefined;
      const key = p.type + JSON.stringify(p.props) + (p.legs ? JSON.stringify(p.legs) : '') + (st !== undefined ? JSON.stringify(st) : '');
      let el = this.partEls.get(p.id);
      if (!el || el.dataset.view !== v) {
        el?.remove();
        el = document.createElementNS(NS, 'g');
        el.dataset.part = p.id; el.dataset.view = v;
        this.partEls.set(p.id, el);
      }
      if (el._key !== key) { el.innerHTML = partInner(p, v, st); el._key = key; }
      const def = getDef(p.type);
      el.setAttribute('class', 'part' + (def.interactive ? ' interactive' : '') + (def.breadboard ? ' breadboard' : ''));
      el.setAttribute('transform', transformAttr(placement(p, v)));
      const want = prev ? prev.nextSibling : this.L.parts.firstChild;
      if (want !== el) this.L.parts.insertBefore(el, want);
      prev = el;
    }
    for (const [id, el] of this.partEls) if (!seen.has(id) || el.dataset.view !== v) { el.remove(); this.partEls.delete(id); }
  }

  wireEnds(doc, w) {
    if (w.view !== 'bb') return null;
    const vc = S.nc?.perView?.bb;
    const res = [];
    for (const k of ['a', 'b']) {
      const e = w[k];
      if (e.part) { res.push(true); continue; }
      let ok = false;
      if (vc) { for (const [, pos] of vc.pins) if (Math.abs(pos[0] - e.x) < 2.5 && Math.abs(pos[1] - e.y) < 2.5) { ok = true; break; } }
      if (!ok) for (const o of Object.values(doc.wires)) { if (o === w || o.view !== 'bb') continue; const pts = wirePoints(doc, o) || []; if (pts.some(q => Math.abs(q[0] - e.x) < 2.5 && Math.abs(q[1] - e.y) < 2.5)) { ok = true; break; } }
      res.push(ok);
    }
    return res;
  }

  renderWires(doc) {
    const v = this.view;
    let top = '', bottom = '';
    for (const w of Object.values(doc.wires)) {
      if (w.view !== v) continue;
      const s = wireSVG(doc, w, { selected: S.sel.wires.has(w.id), ends: this.wireEnds(doc, w), dim: v === 'pcb' && (w.layer || 'top') !== S.pcbLayer });
      if (v === 'pcb' && w.layer === 'bottom') bottom += s; else top += s;
    }
    this.L.wiresB.innerHTML = (v === 'pcb' && S.nc && !this.drag ? fillSVG(doc, S.nc) : '') + bottom;
    this.L.wires.innerHTML = top;
    this.L.junc.innerHTML = v === 'sch' ? junctions(doc).map(j => `<circle cx="${r2(j[0])}" cy="${r2(j[1])}" r="1.9" fill="#1d2433" pointer-events="none"/>`).join('') : '';
    // in PCB view traces should sit above the footprints but the bottom layer below the top one
    if (v === 'pcb') this.vp.insertBefore(this.L.wiresB, this.L.wires);
  }

  renderLabels(doc) {
    const v = this.view;
    this.L.labels.innerHTML = v === 'bb' ? '' : Object.values(doc.parts).filter(p => partInView(p, v)).map(p => partLabelSVG(p, v)).join('');
  }

  renderPins(doc) {
    const v = this.view;
    const r = v === 'bb' ? 3.4 : v === 'sch' ? 2.6 : 3;
    let s = '';
    // breadboard holes hidden under a part's body are not grabbable (so you can drag the part)
    const covers = v === 'bb' ? Object.values(doc.parts).filter(p => partInView(p, v) && !getDef(p.type).breadboard).map(p => { const b = partBox(p, v); return [b[0] + 3, b[1] + 3, b[2] - 6, b[3] - 6]; }) : [];
    const covered = (x, y) => covers.some(b => x > b[0] && y > b[1] && x < b[0] + b[2] && y < b[1] + b[3]);
    for (const p of partOrder(doc, v)) {
      const pl = placement(p, v);
      const isBoard = getDef(p.type).breadboard;
      for (const [id, lp] of Object.entries(localPins(p, v))) {
        const [x, y] = xform(lp, pl);
        if (isBoard && covered(x, y)) continue;
        s += `<circle class="pin" data-k="${p.id}:${esc(id)}" cx="${x}" cy="${y}" r="${r}"/>`;
      }
    }
    this.L.pins.innerHTML = s;
    if (this.hoverKey) this.highlightNet(this.hoverKey);
  }

  renderOverlay(doc = S.doc) {
    const v = this.view;
    let s = '';
    for (const id of S.sel.parts) {
      const p = doc.parts[id];
      if (!p || !partInView(p, v)) continue;
      const b = partBox(p, v);
      s += `<rect class="sel-box" x="${r2(b[0] - 2)}" y="${r2(b[1] - 2)}" width="${r2(b[2] + 4)}" height="${r2(b[3] + 4)}" rx="2"/>`;
    }
    const hs = 2.6 / Math.max(0.6, this.camFor().s / 2);
    for (const id of S.sel.wires) {
      const w = doc.wires[id];
      if (!w || w.view !== v) continue;
      const pts = wirePoints(doc, w);
      if (!pts) continue;
      pts.forEach((q, i) => {
        const end = i === 0 || i === pts.length - 1;
        s += `<circle class="handle${end ? ' end' : ''}" data-handle="${w.id}:${end ? (i === 0 ? 'a' : 'b') : 'p' + (i - 1)}" cx="${r2(q[0])}" cy="${r2(q[1])}" r="${end ? hs * 1.1 : hs}"/>`;
      });
    }
    if (this.drag?.marquee) { const m = this.drag.marquee; s += `<rect class="marquee" x="${m[0]}" y="${m[1]}" width="${m[2]}" height="${m[3]}"/>`; }
    if (this.drag?.rubber) s += this.drag.rubber;
    if (this.ghost) s += this.ghost;
    this.L.over.innerHTML = s;
  }

  // highlight everything connected to a pin in this view (breadboard strips light up)
  highlightNet(k) {
    this.clearHighlight();
    const vc = S.nc?.perView?.[this.view];
    if (!vc || !vc.pins.has(k)) return;
    const { pins, wires } = connectedInView(vc, k);
    if (pins.length > 400) return;
    for (const pk of pins) this.L.pins.querySelector(`[data-k="${CSS.escape(pk)}"]`)?.classList.add('hl');
    for (const wid of wires) this.svg.querySelector(`[data-wire="${CSS.escape(wid)}"]`)?.classList.add('hl');
  }
  clearHighlight() {
    for (const el of this.svg.querySelectorAll('.hl')) el.classList.remove('hl');
  }

  // ─────────────────────────── tooltip ───────────────────────────
  showTip(html, cx, cy) {
    const r = this.svg.getBoundingClientRect();
    this.tip.innerHTML = html;
    this.tip.hidden = false;
    const tw = this.tip.offsetWidth, th = this.tip.offsetHeight;
    let x = cx - r.left + 14, y = cy - r.top + 16;
    if (x + tw > r.width - 8) x = cx - r.left - tw - 12;
    if (y + th > r.height - 8) y = cy - r.top - th - 12;
    this.tip.style.left = x + 'px'; this.tip.style.top = y + 'px';
  }
  hideTip() { this.tip.hidden = true; }

  pinTip(k) {
    const [pid, pin] = splitKey(k);
    const part = S.doc.parts[pid];
    if (!part) return '';
    const def = getDef(part.type);
    const meta = pinsOf(part.type, part.props).find(p => p.id === pin);
    const net = S.nc?.pinNet.get(k);
    let h = '';
    if (def.breadboard) {
      const vc = S.nc.perView.bb;
      const { pins } = connectedInView(vc, k);
      const holes = pins.filter(x => splitKey(x)[0] === pid).map(x => splitKey(x)[1]);
      const others = pins.filter(x => splitKey(x)[0] !== pid).map(x => { const [p2, n2] = splitKey(x); return `${S.doc.parts[p2]?.label}.${pinName(S.doc.parts[p2], n2)}`; });
      h = `<b>${esc(part.label)} hole ${esc(pin)}</b><div class="sub">${esc(meta?.name || '')}</div><div class="sub">Connected strip: ${holes.length} holes${meta?.rail ? ' (whole rail)' : ` (${esc(holeRange(holes))})`}</div>`;
      if (others.length) h += `<div>Plugged in: ${esc(others.slice(0, 6).join(', '))}${others.length > 6 ? '…' : ''}</div>`;
    } else {
      h = `<b>${esc(part.label)} · ${esc(meta?.name || pin)}</b>`;
      if (meta?.desc) h += `<div class="sub">${esc(meta.desc)}</div>`;
      if (net) h += `<div class="sub">Net: ${esc(net.name)} · ${net.pins.length} connections</div>`;
      else h += `<div class="sub">Not connected — drag from here to draw a wire</div>`;
    }
    const v = S.sim.result?.pinV?.[k];
    if (S.sim.on) h += v != null ? `<div class="volt">${v.toFixed(2)} V</div>` : `<div class="sub">floating (no voltage)</div>`;
    return h;
  }

  // ─────────────────────────── events ───────────────────────────
  bind() {
    const svg = this.svg;
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else { const c = this.camFor(); c.tx -= e.deltaX; c.ty -= e.deltaY; this.applyCam(); this.saveCamSoon(); }
    }, { passive: false });
    svg.addEventListener('pointerdown', e => this.onDown(e));
    svg.addEventListener('pointermove', e => this.onMove(e));
    svg.addEventListener('pointerup', e => this.onUp(e));
    svg.addEventListener('pointercancel', e => this.onUp(e));
    svg.addEventListener('dblclick', e => this.onDbl(e));
    svg.addEventListener('contextmenu', e => { e.preventDefault(); bus.emit('context', e, this.hitInfo(e)); });
    svg.addEventListener('pointerleave', () => { if (!this.drag) { this.hideTip(); this.clearHighlight(); this.hoverKey = null; } });
    // drag & drop from the parts bin
    svg.addEventListener('dragover', e => {
      if (!this.dragType) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
      if (this.dragType.startsWith('fzlib:')) return;
      const at = this.dropPlacement(this.dragType, e.clientX, e.clientY);
      if (at) this.showGhost(this.dragType, at);
    });
    svg.addEventListener('dragleave', () => { this.ghost = null; this.renderOverlay(); this.clearHighlight(); });
    svg.addEventListener('drop', e => {
      e.preventDefault();
      const type = this.dragType || e.dataTransfer.getData('text/benchtop-part');
      this.ghost = null; this.renderOverlay(); this.clearHighlight();
      if (!type) return;
      bus.emit('add-part', type, type.startsWith('fzlib:') ? undefined : this.dropPlacement(type, e.clientX, e.clientY));
    });
    window.addEventListener('keydown', e => { if (e.code === 'Space' && !isTyping(e)) { this.space = true; svg.style.cursor = 'grab'; } });
    window.addEventListener('keyup', e => { if (e.code === 'Space') { this.space = false; svg.style.cursor = ''; } });
  }

  saveCamSoon() { clearTimeout(this._camT); this._camT = setTimeout(() => this.saveCam(), 300); }

  hitInfo(e) {
    const t = e.target;
    const handle = t.closest?.('[data-handle]');
    if (handle) { const [wid, which] = handle.dataset.handle.split(':'); return { kind: 'handle', wire: wid, which }; }
    const pin = t.closest?.('[data-k]');
    if (pin) return { kind: 'pin', key: pin.dataset.k, part: splitKey(pin.dataset.k)[0] };
    const wire = t.closest?.('[data-wire]');
    if (wire) return { kind: 'wire', wire: wire.dataset.wire };
    const note = t.closest?.('[data-note]');
    if (note) return { kind: 'note', note: note.dataset.note };
    const part = t.closest?.('[data-part]');
    if (part) return { kind: 'part', part: part.dataset.part };
    return { kind: 'empty' };
  }

  // nearest pin to a world point within r (optionally excluding a key)
  nearestPin(w, r = 6, exclude) {
    const vc = S.nc?.perView?.[this.view];
    if (!vc) return null;
    let best = null, bd = r;
    for (const [k, pos] of vc.pins) {
      if (k === exclude) continue;
      const d = dist(w, pos);
      if (d < bd || (best && d === bd && !isHole(k))) { bd = d; best = k; }
    }
    return best;
  }

  onDown(e) {
    if (e.button === 2) return;
    this.svg.focus({ preventScroll: true });
    this.hideTip();
    const w = this.toWorld(e.clientX, e.clientY);
    if (e.button === 1 || this.space) { this.startDrag(e, { type: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...this.camFor() } }); return; }
    const hit = this.hitInfo(e);
    const v = this.view;

    // simulation: interact with buttons / switches
    if (S.sim.on && (hit.kind === 'part' || hit.kind === 'pin')) {
      const part = S.doc.parts[hit.part];
      const def = part && getDef(part.type);
      if (def?.interactive && !e.shiftKey) {
        if (def.interactive === 'momentary') {
          part.props.pressed = true; recompute(); this.render(); bus.emit('sim-updated');
          this.startDrag(e, { type: 'momentary', part: part.id });
        } else {
          const key = def.props.find(p => p.sim)?.key;
          const pd = def.props.find(p => p.key === key);
          const cur = part.props[key];
          const next = pd.kind === 'bool' ? !(cur === true || cur === 'true') : pd.options[(pd.options.indexOf(cur) + 1) % pd.options.length];
          commit([{ op: 'updatePart', id: part.id, props: { [key]: next } }], `Toggle ${part.label}`);
        }
        return;
      }
    }

    if (hit.kind === 'handle') {
      const wire = S.doc.wires[hit.wire];
      if (hit.which === 'a' || hit.which === 'b') this.startDrag(e, { type: 'end', wire: wire.id, which: hit.which, work: clone(S.doc) });
      else this.startDrag(e, { type: 'bend', wire: wire.id, index: Number(hit.which.slice(1)), work: clone(S.doc) });
      return;
    }
    if (hit.kind === 'pin') {
      const part = S.doc.parts[hit.part];
      // bendable legs (resistors, LEDs…): drag the leg end to another hole; ⌥-drag draws a wire instead
      if (v === 'bb' && getDef(part.type).bendable && !e.altKey) { this.startDrag(e, { type: 'leg', part: part.id, pin: splitKey(hit.key)[1], start: w, work: clone(S.doc) }); return; }
      // Alt/Option-drag a pin moves the part instead of starting a wire
      if (e.altKey && !getDef(part.type).breadboard && !getDef(part.type).bendable) { this.beginMove(e, hit.part, w); return; }
      this.startDrag(e, { type: 'wire', from: hit.key, start: w, moved: false });
      return;
    }
    if (hit.kind === 'wire') {
      const wire = S.doc.wires[hit.wire];
      if (e.shiftKey) { S.sel.wires.has(wire.id) ? S.sel.wires.delete(wire.id) : S.sel.wires.add(wire.id); bus.emit('selection'); this.renderWires(S.doc); this.renderOverlay(); return; }
      if (!S.sel.wires.has(wire.id)) { clearSel(); S.sel.wires.add(wire.id); bus.emit('selection'); this.renderWires(S.doc); this.renderOverlay(); }
      if (e.altKey) { const pts = wirePoints(S.doc, wire); const p = nearestPoint(pts, w); this.startDrag(e, { type: 'wire', fromPoint: p, start: w, moved: false }); return; }
      this.startDrag(e, { type: 'bendNew', wire: wire.id, start: w, work: clone(S.doc) });
      return;
    }
    if (hit.kind === 'note') {
      if (!S.sel.notes.has(hit.note)) { if (!e.shiftKey) clearSel(); S.sel.notes.add(hit.note); bus.emit('selection'); this.render(); }
      this.beginMove(e, null, w);
      return;
    }
    if (hit.kind === 'part') { this.beginMove(e, hit.part, w); return; }
    // empty
    if (!e.shiftKey) { clearSel(); bus.emit('selection'); this.render(); }
    this.startDrag(e, { type: 'marquee', start: w, add: e.shiftKey });
  }

  beginMove(e, partId, w) {
    if (partId) {
      if (e.shiftKey) { S.sel.parts.has(partId) ? S.sel.parts.delete(partId) : S.sel.parts.add(partId); bus.emit('selection'); this.renderOverlay(); }
      else if (!S.sel.parts.has(partId)) { clearSel(); S.sel.parts.add(partId); bus.emit('selection'); this.render(); }
    }
    const v = this.view;
    const ids = new Set([...S.sel.parts].filter(id => S.doc.parts[id] && partInView(S.doc.parts[id], v)));
    // dragging a breadboard carries everything plugged into it
    if (v === 'bb') for (const id of [...ids]) if (getDef(S.doc.parts[id].type).breadboard) for (const c of partsOnBreadboard(S.doc, id)) ids.add(c);
    const work = clone(S.doc);
    const startPos = Object.fromEntries([...ids].map(id => [id, { ...placement(work.parts[id], v) }]));
    // wire points that ride along: bends of wires whose both ends are on moving parts, free ends inside moved breadboards
    const bbBoxes = [...ids].filter(id => getDef(work.parts[id].type).breadboard).map(id => partBox(work.parts[id], v));
    const ride = [];
    for (const wr of Object.values(work.wires)) {
      if (wr.view !== v) continue;
      const aIn = wr.a.part ? ids.has(wr.a.part) : inBoxes([wr.a.x, wr.a.y], bbBoxes);
      const bIn = wr.b.part ? ids.has(wr.b.part) : inBoxes([wr.b.x, wr.b.y], bbBoxes);
      if ((aIn && bIn) || (bbBoxes.length && wr.points.every(p => inBoxes([p.x, p.y], bbBoxes)) && (aIn || bIn))) {
        ride.push({ id: wr.id, pts: wr.points.map(p => ({ ...p })), a: wr.a.part ? null : { ...wr.a }, b: wr.b.part ? null : { ...wr.b } });
      }
    }
    const notes = [...S.sel.notes].filter(id => work.notes[id]).map(id => ({ id, x: work.notes[id].x, y: work.notes[id].y }));
    this.startDrag(e, { type: 'move', ids: [...ids], startPos, ride, notes, start: w, work, moved: false });
  }

  startDrag(e, d) {
    this.drag = d;
    bus.dragging = true;
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.type === 'pan') this.svg.classList.add('panning');
  }

  onMove(e) {
    const w = this.toWorld(e.clientX, e.clientY);
    bus.emit('coords', w);
    const d = this.drag;
    if (!d) return this.hover(e, w);
    const v = this.view;
    switch (d.type) {
      case 'pan': {
        const c = this.camFor();
        c.tx = d.cam.tx + (e.clientX - d.sx); c.ty = d.cam.ty + (e.clientY - d.sy);
        this.applyCam(); return;
      }
      case 'move': {
        const g = GRID[v];
        let dx = w[0] - d.start[0], dy = w[1] - d.start[1];
        if (!d.moved && Math.hypot(dx, dy) * this.camFor().s < 3) return;
        d.moved = true;
        dx = snap(dx, g); dy = snap(dy, g);
        if (dx === d.dx && dy === d.dy) return;
        d.dx = dx; d.dy = dy;
        for (const id of d.ids) { const s0 = d.startPos[id]; d.work.parts[id].views[v] = { ...s0, x: s0.x + dx, y: s0.y + dy }; }
        for (const r of d.ride) {
          const wr = d.work.wires[r.id];
          wr.points = r.pts.map(p => ({ x: p.x + dx, y: p.y + dy }));
          if (r.a) wr.a = { x: r.a.x + dx, y: r.a.y + dy };
          if (r.b) wr.b = { x: r.b.x + dx, y: r.b.y + dy };
        }
        for (const n of d.notes) { d.work.notes[n.id].x = n.x + dx; d.work.notes[n.id].y = n.y + dy; }
        this.renderLive(d.work);
        if (v === 'bb' && d.ids.length === 1) this.previewInsertion(d.work, d.ids[0]);
        return;
      }
      case 'wire': {
        if (!d.moved && dist(w, d.start) * this.camFor().s < 4) return;
        d.moved = true;
        const a = d.from ? (pinPos(S.doc, ...splitKey(d.from), v)) : d.fromPoint;
        const target = this.nearestPin(w, 7 / Math.max(1, this.camFor().s / 2.5), d.from);
        d.target = target;
        let b = target ? S.nc.perView[v].pins.get(target) : snapPt(w, BEND_GRID[v]);
        d.end = b;
        const pts = this.routeShape(a, b);
        const col = v === 'bb' ? (this.wireColorFor(d.from, target) || '#2d63c8') : v === 'pcb' ? (S.pcbLayer === 'bottom' ? '#d1783a' : '#f0b13f') : '#1d2433';
        const wd = v === 'bb' ? 2.6 : v === 'pcb' ? 2.4 : 1;
        d.rubber = `<polyline class="rubber" points="${pts.map(p => r2(p[0]) + ',' + r2(p[1])).join(' ')}" fill="none" stroke="${col}" stroke-width="${wd}" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>` + (target ? `<circle class="rubber" cx="${b[0]}" cy="${b[1]}" r="4.5" fill="none" stroke="#1e9e57" stroke-width="1.2"/>` : '');
        this.renderOverlay();
        if (target) this.highlightNet(target); else this.clearHighlight();
        return;
      }
      case 'leg': {
        if (!d.moved && dist(w, d.start) * this.camFor().s < 4) return;
        d.moved = true;
        const p = d.work.parts[d.part];
        const q = snapPt(w, 10);
        p.legs = { ...(p.legs || {}), [d.pin]: toLocal(q, placement(p, 'bb')) };
        this.renderLive(d.work);
        this.previewInsertion(d.work, d.part);
        return;
      }
      case 'end': {
        const target = this.nearestPin(w, 7 / Math.max(1, this.camFor().s / 2.5));
        const wr = d.work.wires[d.wire];
        d.target = target;
        if (target) { const [part, pin] = splitKey(target); wr[d.which] = { part, pin }; }
        else { const p = snapPt(w, BEND_GRID[v]); wr[d.which] = { x: p[0], y: p[1] }; }
        d.moved = true;
        this.renderLive(d.work);
        return;
      }
      case 'bend':
      case 'bendNew': {
        const p = snapPt(w, BEND_GRID[v]);
        if (d.type === 'bendNew') {
          if (dist(w, d.start) * this.camFor().s < 4) return;
          const wr = d.work.wires[d.wire];
          const pts = wirePoints(d.work, wr);
          let best = 0, bd = Infinity;
          for (let i = 0; i < pts.length - 1; i++) { const dd = distToSeg(d.start, pts[i], pts[i + 1]); if (dd < bd) { bd = dd; best = i; } }
          wr.points.splice(best, 0, { x: p[0], y: p[1] });
          d.type = 'bend'; d.index = best;
        }
        d.work.wires[d.wire].points[d.index] = { x: p[0], y: p[1] };
        d.moved = true;
        this.renderLive(d.work);
        return;
      }
      case 'marquee': {
        const x = Math.min(w[0], d.start[0]), y = Math.min(w[1], d.start[1]);
        d.marquee = [x, y, Math.abs(w[0] - d.start[0]), Math.abs(w[1] - d.start[1])].map(r2);
        this.renderOverlay();
        return;
      }
    }
  }

  renderLive(work) {
    this.renderParts(work);
    this.renderWires(work);
    this.renderLabels(work);
    this.L.rats.innerHTML = '';
    if (this.view === 'sch') this.L.junc.innerHTML = '';
    this.L.pins.innerHTML = '';
    this.renderOverlay(work);
  }

  // while dragging a part over a breadboard, show which holes its legs will land in
  previewInsertion(work, id) {
    const p = work.parts[id];
    const g = geom(p.type, p.props, 'bb');
    const pl = placement(p, 'bb');
    const holes = [];
    for (const b of Object.values(work.parts)) {
      if (!getDef(b.type).breadboard || b.id === id) continue;
      const bg = geom(b.type, b.props, 'bb'), bpl = placement(b, 'bb');
      const map = new Map(Object.values(bg.pins).map(lp => { const q = xform(lp, bpl); return [Math.round(q[0]) + ',' + Math.round(q[1]), q]; }));
      for (const lp of Object.values(localPins(p, 'bb'))) { const q = xform(lp, pl); const h = map.get(Math.round(q[0]) + ',' + Math.round(q[1])); if (h) holes.push(h); }
    }
    this.L.over.insertAdjacentHTML('beforeend', holes.map(h => `<rect x="${h[0] - 2.6}" y="${h[1] - 2.6}" width="5.2" height="5.2" rx="1" fill="none" stroke="#1e9e57" stroke-width="1.2" pointer-events="none"/>`).join(''));
  }

  onUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    bus.dragging = false;
    this.svg.classList.remove('panning');
    try { this.svg.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const v = this.view;
    switch (d.type) {
      case 'pan': this.saveCam(); break;
      case 'momentary': {
        const part = S.doc.parts[d.part];
        if (part) { part.props.pressed = false; recompute(); this.render(); bus.emit('sim-updated'); }
        break;
      }
      case 'move': {
        if (!d.moved || (!d.dx && !d.dy)) { this.render(); break; }
        const ops = [];
        for (const id of d.ids) { const p = d.work.parts[id].views[v]; ops.push({ op: 'movePart', id, view: v, x: p.x, y: p.y, ...(v === 'pcb' || !GRID[v] ? { free: true } : {}) }); }
        for (const r of d.ride) { const wr = d.work.wires[r.id]; ops.push({ op: 'updateWire', id: r.id, points: wr.points, ...(r.a ? { a: wr.a } : {}), ...(r.b ? { b: wr.b } : {}) }); }
        for (const n of d.notes) ops.push({ op: 'updateNote', id: n.id, x: d.work.notes[n.id].x, y: d.work.notes[n.id].y });
        commit(ops, d.ids.length > 1 ? `Move ${d.ids.length} parts` : 'Move part');
        if (v === 'bb') bus.emit('check-shorts', d.ids);
        break;
      }
      case 'wire': {
        this.clearHighlight();
        if (!d.moved) {
          if (d.from) { const [pid] = splitKey(d.from); if (!getDef(S.doc.parts[pid].type).breadboard) { clearSel(); S.sel.parts.add(pid); bus.emit('selection'); } }
          this.render(); break;
        }
        const a = d.from ? toEnd(d.from) : { x: d.fromPoint[0], y: d.fromPoint[1] };
        const bpos = d.end;
        if (!d.target && a.part && dist(pinPos(S.doc, a.part, a.pin, v), bpos) < 3) { this.render(); break; }
        const b = d.target ? toEnd(d.target) : { x: bpos[0], y: bpos[1] };
        const apos = d.from ? pinPos(S.doc, a.part, a.pin, v) : d.fromPoint;
        const pts = this.routeShape(apos, bpos).slice(1, -1).map(p => ({ x: r2(p[0]), y: r2(p[1]) }));
        const op = { op: 'addWire', view: v, a, b, points: pts };
        if (v === 'bb') op.color = this.wireColorFor(d.from, d.target) || bus.wireColor || '#2d63c8';
        // neat cables: route the new breadboard wire around parts (toolbar toggle)
        if (v === 'bb' && localStorage.getItem('bt.neat') !== '0') { let routed = false; if (a.part && b.part) try { const r = routeOne(S.doc, 'bb', a, b); if (r?.length === 1) { op.points = r[0].points; routed = true; } } catch { /* fall back */ } if (!routed) op.points = orthogonalize([apos, bpos]).slice(1, -1).map(p => ({ x: r2(p[0]), y: r2(p[1]) })); }
        if (v === 'pcb') { op.layer = S.pcbLayer; op.width = 2.4; }
        const res = commit([op], 'Add wire');
        if (res) { clearSel(); S.sel.wires.add(res[0].id); bus.emit('selection'); this.render(); }
        break;
      }
      case 'leg': {
        if (!d.moved) { clearSel(); S.sel.parts.add(d.part); bus.emit('selection'); this.render(); break; }
        commit([{ op: 'updatePart', id: d.part, legs: { [d.pin]: d.work.parts[d.part].legs[d.pin] } }], 'Bend leg');
        bus.emit('check-shorts', [d.part]);
        break;
      }
      case 'end':
      case 'bend': {
        if (!d.moved) { this.render(); break; }
        const wr = d.work.wires[d.wire];
        commit([{ op: 'updateWire', id: d.wire, a: wr.a, b: wr.b, points: wr.points }], d.type === 'end' ? 'Reconnect wire' : 'Bend wire');
        break;
      }
      case 'bendNew': this.render(); break;
      case 'marquee': {
        const m = d.marquee;
        if (m && m[2] > 1 && m[3] > 1) {
          const inside = b => b[0] >= m[0] && b[1] >= m[1] && b[0] + b[2] <= m[0] + m[2] && b[1] + b[3] <= m[1] + m[3];
          for (const p of Object.values(S.doc.parts)) if (partInView(p, v) && inside(partBox(p, v))) S.sel.parts.add(p.id);
          for (const wr of Object.values(S.doc.wires)) if (wr.view === v && (wirePoints(S.doc, wr) || []).every(q => inside([q[0], q[1], 0, 0]))) S.sel.wires.add(wr.id);
          for (const n of Object.values(S.doc.notes)) if (n.view === v && inside([n.x, n.y, n.w, n.h])) S.sel.notes.add(n.id);
          bus.emit('selection');
        }
        this.render();
        break;
      }
    }
    flushDeferred();
  }

  onDbl(e) {
    const hit = this.hitInfo(e);
    if (hit.kind === 'handle' && hit.which.startsWith('p')) {
      const wr = S.doc.wires[hit.wire];
      const pts = wr.points.filter((_, i) => i !== Number(hit.which.slice(1)));
      commit([{ op: 'updateWire', id: wr.id, points: pts }], 'Remove bend');
    } else if (hit.kind === 'note') bus.emit('edit-note', hit.note);
    else if (hit.kind === 'part') bus.emit('focus-inspector', hit.part);
    else if (hit.kind === 'pin' && this.view === 'bb') {
      const part = S.doc.parts[hit.part], pin = splitKey(hit.key)[1];
      if (part?.legs?.[pin]) commit([{ op: 'updatePart', id: part.id, legs: { [pin]: null } }], 'Straighten leg');
    }
  }

  hover(e, w) {
    const hit = this.hitInfo(e);
    let key = null;
    if (hit.kind === 'pin') key = hit.key;
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      if (key) this.highlightNet(key); else this.clearHighlight();
    }
    if (key) {
      this.showTip(this.pinTip(key), e.clientX, e.clientY);
      const bp = this.view === 'bb' && getDef(S.doc.parts[splitKey(key)[0]]?.type)?.bendable;
      bus.emit('hint', bp ? 'Drag this leg end to bend the leg into another hole · ⌥-drag draws a wire · double-click straightens it' : 'Drag from a pin or hole to draw a wire. Highlighted holes/pins are connected to it.');
      return;
    }
    if (hit.kind === 'wire') {
      const wr = S.doc.wires[hit.wire];
      const end = x => x.part ? `${S.doc.parts[x.part]?.label}.${pinName(S.doc.parts[x.part], x.pin)}` : 'free end';
      let h = `<b>Wire</b> <span class="sub">${esc(end(wr.a))} → ${esc(end(wr.b))}</span>`;
      if (S.sim.on) {
        const k = wr.a.part ? wr.a.part + ':' + wr.a.pin : wr.b.part ? wr.b.part + ':' + wr.b.pin : null;
        const vv = k && S.sim.result?.pinV?.[k];
        if (vv != null) h += `<div class="volt">${vv.toFixed(2)} V</div>`;
      }
      this.showTip(h, e.clientX, e.clientY);
      bus.emit('hint', 'Drag a wire to bend it · double-click a bend to remove it · Alt-drag to branch a new wire');
      return;
    }
    if (hit.kind === 'part') {
      const p = S.doc.parts[hit.part];
      const def = getDef(p.type);
      if (S.sim.on && def.interactive) { this.showTip(`<b>${esc(p.label)}</b> <span class="sub">Click to ${def.interactive === 'momentary' ? 'press' : 'flip'}</span>`, e.clientX, e.clientY); return; }
      this.hideTip();
      bus.emit('hint', def.breadboard ? 'Breadboard: holes in each numbered column (a–e, f–j) are connected. Hover a hole to see its strip.' : `${p.label}: drag to move · R to rotate · Delete to remove`);
      return;
    }
    this.hideTip();
    bus.emit('hint', null);
  }

  wireColorFor(fromKey, toKey) {
    const a = fromKey ? toEnd(fromKey) : {}, b = toKey ? toEnd(toKey) : {};
    const c = autoWireColor(S.doc, a, b);
    return c ? { red: '#d9363e', black: '#262626' }[c] : null;
  }

  // default wire shape while drawing: straight on breadboard, right-angled in schematic/PCB
  routeShape(a, b) {
    if ((this.view === 'bb' && localStorage.getItem('bt.neat') === '0') || !a || !b || a[0] === b[0] || a[1] === b[1]) return [a, b];
    return [a, [b[0], a[1]], b];
  }

  // drop position: centre the part on the cursor, snap to the grid (pins land in breadboard holes)
  dropPlacement(type, cx, cy) {
    const v = this.view;
    const def = getDef(type);
    if (!def) return null;
    const view = def.views.includes(v) ? v : def.views[0];
    const g = geom(type, {}, view);
    const w = this.toWorld(cx, cy);
    const first = Object.values(g.pins)[0] || [g.box[0], g.box[1]];
    const cxl = g.box[0] + g.box[2] / 2, cyl = g.box[1] + g.box[3] / 2;
    const grid = GRID[view];
    const x = snap(w[0] - cxl + first[0], grid) - first[0], y = snap(w[1] - cyl + first[1], grid) - first[1];
    return { view, x: snap(x, grid), y: snap(y, grid) };
  }

  showGhost(type, at) {
    if (at.view !== this.view) return;
    const g = geom(type, {}, at.view);
    this.ghost = `<g transform="translate(${at.x} ${at.y})" opacity=".55" pointer-events="none">${g.svg}</g>`;
    this.renderOverlay();
    if (at.view === 'bb') {
      const fake = { ...S.doc, parts: { ...S.doc.parts, __ghost: { id: '__ghost', type, props: {}, views: { bb: { x: at.x, y: at.y, rot: 0 } } } } };
      this.previewInsertion(fake, '__ghost');
    }
  }
}

function inBoxes(p, boxes) { return boxes.some(b => p[0] >= b[0] && p[1] >= b[1] && p[0] <= b[0] + b[2] && p[1] <= b[1] + b[3]); }
function snapPt(p, g) { return [snap(p[0], g), snap(p[1], g)]; }
function toEnd(k) { const [part, pin] = splitKey(k); return { part, pin }; }
function isHole(k) { const [pid] = splitKey(k); const p = S.doc.parts[pid]; return p && getDef(p.type).breadboard; }
function nearestPoint(pts, w) {
  let best = pts[0], bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((w[0] - a[0]) * dx + (w[1] - a[1]) * dy) / l2));
    const q = [a[0] + t * dx, a[1] + t * dy];
    const d = dist(q, w);
    if (d < bd) { bd = d; best = q; }
  }
  return [r2(best[0]), r2(best[1])];
}
export function pinName(part, pin) {
  if (!part) return pin;
  const m = pinsOf(part.type, part.props).find(p => p.id === pin);
  return m && m.name && !/^Pin \d+$|^Row /.test(m.name) && m.name.length < 14 ? m.name.replace(/\s*\(.*\)$/, '') : pin;
}
function holeRange(holes) {
  if (!holes.length) return '';
  const sorted = holes.slice().sort();
  return sorted.length > 1 ? `${sorted[0]}–${sorted[sorted.length - 1]}` : sorted[0];
}
export function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}
