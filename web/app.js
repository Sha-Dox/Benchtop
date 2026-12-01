// Benchtop app bootstrap: wires the canvas, panels, code view, commands and keyboard together.
import { S, bus, api, load, commit, undo, redo, recompute, connectEvents, clearSel, loadCustomParts } from './state.js';
import { openPartEditor } from './parteditor.js';
import { Canvas, isTyping } from './canvas.js';
import { PartsBin, Inspector, renderSimPanel } from './panels.js';
import { CodeView } from './code.js';
import { menu, closeMenus, toast, agentToastMsg, openProjects, exportMenu, openHelp, modalOpen, closeModal } from './dialogs.js';
import { ICON } from './icons.js';
import { SketchRunner } from './arduino.js';
import { getDef, geom, defaultProps, registerCustom } from '/core/library.js';
import { partInView, placement, partBox, wirePoints, WIRE_COLORS } from '/core/model.js';
import { checkCircuit, breadboardShorts } from '/core/check.js';
import { autoroute, arrangeSchematic, rerouteWires } from '/core/autoroute.js';
import { applyOps } from '/core/model.js';
import { snap, uid, clone, esc, VIEW_NAMES, xformBox } from '/core/util.js';

const $ = s => document.querySelector(s);
const canvas = new Canvas($('#canvas'), $('#tooltip'));
const bin = new PartsBin($('#partList'), $('#partSearch'), canvas);
const insp = new Inspector($('#inspector'), canvas);
const code = new CodeView($('#codeView'));

// ───────── top bar ─────────
$('#undoBtn').innerHTML = ICON.undo; $('#redoBtn').innerHTML = ICON.redo; $('#helpBtn').innerHTML = ICON.help;
$('#checkBtn .ico').innerHTML = ICON.check; $('#exportBtn .ico').innerHTML = ICON.export;
for (const b of document.querySelectorAll('#viewTabs button')) b.querySelector('.tab-ico').innerHTML = ICON[b.dataset.view];
$('#undoBtn').onclick = () => undo();
$('#redoBtn').onclick = () => redo();
$('#helpBtn').onclick = openHelp;
$('#projectBtn').onclick = openProjects;
$('#newPartBtn').onclick = () => openPartEditor();
$('#exportBtn').onclick = (e) => exportMenu(e.currentTarget);
$('#checkBtn').onclick = runCheck;
$('#simBtn').onclick = toggleSim;
for (const b of document.querySelectorAll('#viewTabs button')) b.onclick = () => setView(b.dataset.view);
$('#zoomIn').onclick = () => canvas.zoomBy(1.25);
$('#zoomOut').onclick = () => canvas.zoomBy(0.8);
$('#zoomLabel').onclick = () => canvas.fit();

function updateSimBtn() {
  const b = $('#simBtn');
  b.classList.toggle('on', S.sim.on);
  b.querySelector('.ico').innerHTML = S.sim.on ? ICON.stop : ICON.play;
  b.querySelector('.lbl').textContent = S.sim.on ? 'Stop' : 'Simulate';
}
updateSimBtn();

// ───────── simulation loop (time-based circuits + running sketch) ─────────
const runner = new SketchRunner({
  S, getTransient: () => S.sim.tr,
  onSerial(text, nl) {
    const L = S.sim.serial;
    if (!L.length || L[L.length - 1].done) L.push({ text: '', done: false });
    L[L.length - 1].text += text;
    if (nl) L[L.length - 1].done = true;
    if (L.length > 200) L.splice(0, L.length - 200);
  },
  onPartProps(id, props) { const p = S.doc.parts[id]; if (p) Object.assign(p.props, props); },
  onError(e) { S.sim.sketchError = e.message; toast('Sketch error: ' + e.message, 'err'); renderSimPanel($('#simPanel')); },
});
S.sim.runner = runner;
let simRaf = null, lastFrame = 0, lastPanel = 0, lastInsp = 0;
function simFrame(ts) {
  simRaf = null;
  if (!S.sim.on || !S.sim.tr) return;
  const dt = lastFrame ? Math.min(0.05, (ts - lastFrame) / 1000) : 0.016;
  lastFrame = ts;
  if ((S.sim.tr.c.dynamic || runner.running) && !bus.dragging) {
    S.sim.tr.step(dt);
    runner.tick();
    S.sim.result = S.sim.tr.results();
    if (S.view !== 'code') canvas.renderParts(S.doc);
    if (ts - lastPanel > 150) { lastPanel = ts; renderSimPanel($('#simPanel')); }
    if (ts - lastInsp > 500 && S.sel.parts.size === 1 && !$('#inspector').contains(document.activeElement)) { lastInsp = ts; insp.render(); }
  }
  simRaf = requestAnimationFrame(simFrame);
}
function startSimLoop() { if (!simRaf) { lastFrame = 0; simRaf = requestAnimationFrame(simFrame); } }

async function startSketch() {
  S.sim.serial = []; S.sim.sketchError = null;
  const ok = runner.start();
  recompute();
  return ok;
}

function toggleSim() {
  S.sim.on = !S.sim.on;
  if (S.sim.on) { S.sim.tr = null; runner.mcu = runner.findBoard(); if (runner.mcu && S.sim.runSketch !== false) startSketch(); }
  else runner.stop();
  recompute();
  if (S.sim.on) startSimLoop();
  updateSimBtn();
  if (S.sim.on && S.view !== 'bb' && S.view !== 'sch') setView('bb');
  renderAll();
  if (S.sim.on) {
    const w = S.sim.result?.warnings?.filter(x => x.level === 'error').length;
    toast(w ? `Simulation running — ${w} problem${w > 1 ? 's' : ''} found` : 'Simulation running — hover pins to read voltages');
  }
}

function runCheck() {
  if (!S.doc) return;
  const c = checkCircuit(S.doc, { nc: S.nc });
  insp.check = c;
  clearSel();
  bus.emit('selection');
  const e = c.issues.filter(i => i.level === 'error').length, w = c.issues.filter(i => i.level === 'warn').length;
  toast(e || w ? `Found ${e} error${e === 1 ? '' : 's'} and ${w} warning${w === 1 ? '' : 's'} — see the Inspector` : '✓ No problems found');
}

// ───────── views ─────────
function setView(v) {
  if (!['bb', 'sch', 'pcb', 'code'].includes(v)) return;
  if (S.view === 'code' && v !== 'code') code.save();
  S.view = v;
  canvas.hideTip(); hintOverride = null;
  localStorage.setItem('bt.view', v);
  for (const b of document.querySelectorAll('#viewTabs button')) b.classList.toggle('on', b.dataset.view === v);
  const isCode = v === 'code';
  $('#codeView').hidden = !isCode;
  $('#canvas').style.visibility = isCode ? 'hidden' : 'visible';
  $('#viewToolbar').hidden = isCode;
  $('#simPanel').hidden = isCode || !S.sim.on;
  if (isCode) code.show();
  else {
    if (!canvas.cam[v]) setTimeout(() => canvas.fit(), 0);
    canvas.render();
  }
  bin.render();
  renderToolbar();
  insp.render();
  renderStatus();
  renderEmpty();
}

function renderToolbar() {
  const tb = $('#viewToolbar');
  const v = S.view;
  if (v === 'code') { tb.innerHTML = ''; return; }
  let h = '';
  if (v === 'pcb') {
    h += `<button data-tb="layer-top" class="${S.pcbLayer === 'top' ? 'on' : ''}"><span class="swatch" style="background:#f0b13f"></span>Top</button><button data-tb="layer-bottom" class="${S.pcbLayer === 'bottom' ? 'on' : ''}"><span class="swatch" style="background:#d1783a"></span>Bottom</button><span class="sep"></span>`;
    if (!Object.values(S.doc?.parts || {}).some(p => getDef(p.type).pcbBoard)) h += `<button data-tb="board">${ICON.board} Add board</button>`;
  }
  if (v === 'sch') h += `<button data-tb="arrange" title="Lay the symbols out tidily">${ICON.arrange} Arrange</button>`;
  h += `<button data-tb="autoroute" title="Draw all dashed connections automatically">${ICON.route} Autoroute</button>`;
  if (v === 'sch') h += `<button data-tb="tidy" title="Re-draw every wire neatly around the symbols">${ICON.grid} Tidy wires</button>`;
  if (v === 'bb') h += `<button data-tb="neat" class="${localStorage.getItem('bt.neat') !== '0' ? 'on' : ''}" title="Route new wires neatly around parts">${ICON.route} Neat cables</button>`;
  if (v === 'bb') h += `<button data-tb="breadboard" title="Add a breadboard">${ICON.bb} Breadboard</button>`;
  h += `<button data-tb="note" title="Add a note (N)">${ICON.note} Note</button><button data-tb="fit" title="Fit (F)">${ICON.fit}</button>`;
  tb.innerHTML = h;
}
$('#viewToolbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tb]');
  if (!b) return;
  const a = b.dataset.tb;
  if (a === 'layer-top' || a === 'layer-bottom') { S.pcbLayer = a.slice(6); renderToolbar(); canvas.render(); toast(`New traces go on the ${S.pcbLayer} layer`); }
  if (a === 'neat') { const on = localStorage.getItem('bt.neat') === '0'; localStorage.setItem('bt.neat', on ? '1' : '0'); renderToolbar(); toast(on ? 'New breadboard wires are routed neatly around parts' : 'New breadboard wires are drawn straight'); }
  if (a === 'board') bus.emit('add-part', 'pcb-board');
  if (a === 'breadboard') bus.emit('add-part', 'breadboard');
  if (a === 'note') addNote();
  if (a === 'fit') canvas.fit();
  if (a === 'arrange') { const ops = arrangeSchematic(S.doc); const rr = rerouteWires(applyOps(S.doc, ops).doc, 'sch'); commit([...ops, ...rr.ops], 'Arrange schematic'); setTimeout(() => canvas.fit(), 0); }
  if (a === 'tidy') { const rr = rerouteWires(S.doc, S.view); if (rr.ops.length) commit(rr.ops, 'Tidy wires'); toast(rr.failed.length ? `${rr.failed.length} wires could not be re-routed` : '✓ Wires re-routed'); }
  if (a === 'autoroute') doAutoroute();
});

function doAutoroute() {
  const v = S.view;
  try {
    let total = 0, failed = [];
    for (let pass = 0; pass < 2; pass++) {
      const r = autoroute(S.doc, v);
      if (r.ops.length) commit(r.ops, `Autoroute ${VIEW_NAMES[v]}`);
      total += r.routed; failed = r.failed;
      if (!r.failed.length) break;
    }
    toast(failed.length ? `Routed ${total}, ${failed.length} could not be routed (${failed.slice(0, 2).join(', ')}…). Move parts apart and try again.` : total ? `✓ Routed ${total} connection${total > 1 ? 's' : ''}` : 'Nothing left to route', failed.length ? 'err' : '');
  } catch (e) { toast(e.message, 'err'); }
}

// ───────── status / empty states ─────────
const DEFAULT_HINT = {
  bb: 'Drag parts onto the breadboard · drag from a hole or pin to draw a wire · scroll to pan, pinch to zoom',
  sch: 'Drag from a pin to draw a wire · dashed lines still need wiring (or press Autoroute)',
  pcb: 'Drag from a pad to draw a trace · pick Top/Bottom layer in the toolbar · Export → Gerber for manufacturing',
  code: 'Write the sketch for your board · Verify compiles it · Upload sends it to the board',
};
let hintOverride = null;
function renderStatus() {
  $('#hint').textContent = hintOverride || DEFAULT_HINT[S.view];
  const el = $('#routing');
  if (S.view === 'code' || !S.doc) { el.textContent = ''; return; }
  const n = S.rats[S.view]?.length || 0;
  el.className = 'routing ' + (n ? 'todo' : 'ok');
  el.textContent = n ? `${n} connection${n > 1 ? 's' : ''} still to wire` : 'Routing complete ✓';
  for (const b of document.querySelectorAll('#viewTabs button')) {
    const badge = b.querySelector('.badge');
    if (!badge) continue;
    const c = S.rats[b.dataset.view]?.length || 0;
    badge.textContent = c; badge.classList.toggle('show', c > 0);
    badge.title = `${c} connection${c === 1 ? '' : 's'} not wired in this view yet`;
  }
  $('#undoBtn').disabled = !S.canUndo;
}
function renderEmpty() {
  const el = $('#emptyHint');
  if (S.view === 'code' || !S.doc) { el.hidden = true; return; }
  const any = Object.values(S.doc.parts).some(p => partInView(p, S.view));
  if (any) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<div class="card"><h3>${S.view === 'bb' ? 'Your workbench is empty' : S.view === 'sch' ? 'No schematic yet' : 'No PCB yet'}</h3><p>${S.view === 'bb' ? 'Drag a <b>breadboard</b> and some parts from the left, or open a starter project.' : 'Parts you add in any view appear here automatically.'}</p><button class="btn primary" id="emptyOpen">Open a starter project</button></div>`;
  el.querySelector('#emptyOpen').onclick = openProjects;
}

function renderAll() {
  if (!S.doc) return;
  $('#projectName').textContent = S.doc.name;
  document.title = `${S.doc.name} — Benchtop`;
  if (S.view === 'code') code.sync(); else canvas.render();
  insp.render();
  renderStatus();
  renderEmpty();
  renderSimPanel($('#simPanel'));
  if (S.view === 'code') $('#simPanel').hidden = true;
}

// ───────── bus wiring ─────────
let lastCode = null;
bus.on('doc', () => {
  if (S.sim.on && S.doc.code?.text !== lastCode && runner.running) { startSketch(); }
  lastCode = S.doc.code?.text;
  renderAll(); renderToolbar();
});
bus.on('sim-sketch', (on) => { S.sim.runSketch = on; if (on) startSketch(); else { runner.stop(); recompute(); } renderAll(); });
bus.on('project', () => { if (S.sim.on) { runner.stop(); S.sim.tr = null; if (runner.findBoard()) startSketch(); recompute(); } });
bus.on('project', () => { insp.check = null; bin.render(); });
bus.on('selection', () => { canvas.render(); insp.render(); });
bus.on('fit', () => { if (S.view !== 'code') canvas.fit(); });
bus.on('toast', (m, k) => toast(m, k));
bus.on('hint', h => { hintOverride = h; renderStatus(); });
bus.on('coords', w => { $('#coords').textContent = `${(w[0] / 100).toFixed(2)}″, ${(w[1] / 100).toFixed(2)}″`; });
bus.on('zoom', s => { $('#zoomLabel').textContent = Math.round(s / 2 * 100) + '%'; });
bus.on('set-view', v => setView(v));
bus.on('live-update', () => { canvas.render(); renderSimPanel($('#simPanel')); });
bus.on('sim-updated', () => { renderSimPanel($('#simPanel')); insp.render(); });
bus.on('reveal', id => reveal(id));
bus.on('focus-inspector', () => $('#inspector input, #inspector select')?.focus());
bus.on('edit-note', id => { clearSel(); S.sel.notes.add(id); bus.emit('selection'); setTimeout(() => $('#inspector [data-note]')?.focus(), 30); });
bus.on('projects-changed', () => {});
bus.on('parts-changed', () => { bin.render(); if (S.doc) canvas.render(); });
bus.on('new-part', (init) => openPartEditor(init || {}));
bus.on('disconnected', () => { $('#agentPill').hidden = false; $('#agentPill .txt').textContent = 'Reconnecting…'; });
bus.on('connected', () => { if ($('#agentPill .txt').textContent === 'Reconnecting…') $('#agentPill').hidden = true; });

let agentTimer = null, fitTimer = null;
bus.on('agent-edit', (d, before) => {
  const pill = $('#agentPill');
  pill.hidden = false;
  pill.querySelector('.txt').textContent = d.source === 'agent' || d.source === 'mcp' ? 'Agent editing…' : `${d.source} editing…`;
  clearTimeout(agentTimer);
  agentTimer = setTimeout(() => { pill.hidden = true; }, 3000);
  agentToastMsg(d.label);
  if (before) {
    const added = Object.keys(S.doc.parts).filter(id => !before.parts[id]);
    requestAnimationFrame(() => { for (const id of added) canvas.partEls.get(id)?.classList.add('flash'); });
    // keep the agent's work in sight
    if (added.length && S.view !== 'code') {
      const r = $('#canvas').getBoundingClientRect();
      const [x0, y0] = canvas.toWorld(r.left, r.top), [x1, y1] = canvas.toWorld(r.right, r.bottom);
      const off = added.some(id => { const p = S.doc.parts[id]; if (!partInView(p, S.view)) return false; const b = partBox(p, S.view); return b[0] < x0 || b[1] < y0 || b[0] + b[2] > x1 || b[1] + b[3] > y1; });
      if (off) { clearTimeout(fitTimer); fitTimer = setTimeout(() => canvas.fit(), 250); }
    }
  }
});

bus.on('add-part', async (type, at) => {
  if (type.startsWith('fzlib:')) {
    try {
      const r = await api('fritzing-parts/define', { body: { moduleId: type.slice(6), project: S.id, withSpec: true } });
      registerCustom(r.spec); type = r.type; at = undefined;
    } catch (e) { return toast(e.message, 'err'); }
  }
  const def = getDef(type);
  if (!def) return;
  let v = S.view === 'code' ? 'bb' : S.view;
  const op = { op: 'addPart', type, id: uid('p') };
  if (at) op.at = { [at.view]: { x: at.x, y: at.y } };
  else if (def.views.includes(v)) {
    // place near the middle of what's visible
    const r = $('#canvas').getBoundingClientRect();
    const c = canvas.toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const g = geom(type, {}, v);
    const grid = v === 'pcb' ? 2.5 : 10;
    let x = snap(c[0] - g.box[0] - g.box[2] / 2, grid), y = snap(c[1] - g.box[1] - g.box[3] / 2, grid);
    // nudge so we don't stack exactly on top of another part
    const boxes = Object.values(S.doc.parts).filter(p => partInView(p, v) && !getDef(p.type).breadboard && !getDef(p.type).pcbBoard).map(p => partBox(p, v));
    for (let i = 0; i < 30 && boxes.some(b => Math.abs(b[0] - (x + g.box[0])) < 8 && Math.abs(b[1] - (y + g.box[1])) < 8); i++) { x += 20; y += 20; }
    op.at = { [v]: { x, y } };
  }
  const res = commit([op], `Add ${def.title}`);
  if (!res) return;
  clearSel(); S.sel.parts.add(res[0].id); bus.emit('selection');
  if (v === 'bb') bus.emit('check-shorts', [res[0].id]);
  if (!def.views.includes(v)) toast(`${def.title} lives in the ${def.views.map(x => VIEW_NAMES[x]).join('/')} view`);
});

bus.on('command', cmd => commands[cmd]?.());
bus.on('check-shorts', ids => {
  for (const id of ids) {
    const p = S.doc.parts[id];
    if (!p) continue;
    for (const w of breadboardShorts(S.doc, p.label)) toast('⚠ ' + w.msg, 'err');
  }
});

// ───────── commands ─────────
let clipboard = null;
const commands = {
  delete() {
    const ops = [];
    for (const id of S.sel.parts) if (S.doc.parts[id]) ops.push({ op: 'removePart', id });
    for (const id of S.sel.wires) if (S.doc.wires[id]) ops.push({ op: 'removeWire', id });
    for (const id of S.sel.notes) if (S.doc.notes[id]) ops.push({ op: 'removeNote', id });
    // wires already removed with their parts
    const removing = new Set([...S.sel.parts]);
    const filtered = ops.filter(o => o.op !== 'removeWire' || !(removing.has(S.doc.wires[o.id].a.part) || removing.has(S.doc.wires[o.id].b.part)));
    clearSel();
    if (filtered.length) commit(filtered, 'Delete');
  },
  rotate() { rotateSel(90); },
  'rotate-ccw'() { rotateSel(-90); },
  flip() {
    const v = S.view;
    commit([...S.sel.parts].filter(id => partInView(S.doc.parts[id], v)).map(id => ({ op: 'movePart', id, view: v, flip: !placement(S.doc.parts[id], v).flip })), 'Flip');
  },
  duplicate() { commands.copy(); commands.paste(); },
  copy() {
    const ids = new Set(S.sel.parts);
    if (!ids.size) return;
    const parts = [...ids].map(id => clone(S.doc.parts[id]));
    const wires = Object.values(S.doc.wires).filter(w => (w.a.part ? ids.has(w.a.part) : true) && (w.b.part ? ids.has(w.b.part) : true) && (w.a.part || w.b.part)).map(clone);
    clipboard = { parts, wires };
    try { localStorage.setItem('bt.clip', JSON.stringify(clipboard)); } catch { /* full */ }
  },
  paste() {
    const clip = clipboard || JSON.parse(localStorage.getItem('bt.clip') || 'null');
    if (!clip?.parts?.length) return;
    const map = {}, ops = [];
    for (const p of clip.parts) {
      const id = uid('p'); map[p.id] = id;
      const at = {};
      for (const [v, pl] of Object.entries(p.views)) at[v] = { ...pl, x: pl.x + 20, y: pl.y + 20 };
      ops.push({ op: 'addPart', type: p.type, id, props: p.props, at });
    }
    for (const w of clip.wires) {
      const e = x => x.part ? { part: map[x.part], pin: x.pin } : { x: x.x + 20, y: x.y + 20 };
      ops.push({ op: 'addWire', id: uid('w'), view: w.view, a: e(w.a), b: e(w.b), points: w.points.map(p => ({ x: p.x + 20, y: p.y + 20 })), color: w.color, layer: w.layer, width: w.width });
    }
    commit(ops, 'Paste');
    clearSel(); for (const id of Object.values(map)) S.sel.parts.add(id); bus.emit('selection');
  },
  selectAll() {
    const v = S.view;
    for (const p of Object.values(S.doc.parts)) if (partInView(p, v)) S.sel.parts.add(p.id);
    for (const w of Object.values(S.doc.wires)) if (w.view === v) S.sel.wires.add(w.id);
    for (const n of Object.values(S.doc.notes)) if (n.view === v) S.sel.notes.add(n.id);
    bus.emit('selection');
  },
  align(how) {
    const v = S.view, ids = [...S.sel.parts].filter(id => partInView(S.doc.parts[id], v));
    if (ids.length < 2) return toast('Select two or more parts to align');
    const boxes = Object.fromEntries(ids.map(id => [id, partBox(S.doc.parts[id], v)]));
    const all = Object.values(boxes);
    const ref = { left: Math.min(...all.map(b => b[0])), right: Math.max(...all.map(b => b[0] + b[2])), top: Math.min(...all.map(b => b[1])), bottom: Math.max(...all.map(b => b[1] + b[3])) };
    ref.hcenter = (ref.left + ref.right) / 2; ref.vcenter = (ref.top + ref.bottom) / 2;
    const ops = ids.map(id => { const b = boxes[id], pl = placement(S.doc.parts[id], v); let dx = 0, dy = 0;
      if (how === 'left') dx = ref.left - b[0]; if (how === 'right') dx = ref.right - (b[0] + b[2]); if (how === 'hcenter') dx = ref.hcenter - (b[0] + b[2] / 2);
      if (how === 'top') dy = ref.top - b[1]; if (how === 'bottom') dy = ref.bottom - (b[1] + b[3]); if (how === 'vcenter') dy = ref.vcenter - (b[1] + b[3] / 2);
      return { op: 'movePart', id, view: v, x: pl.x + dx, y: pl.y + dy }; });
    commit(ops, 'Align ' + how);
  },
  front() {
    const z = Math.max(0, ...Object.values(S.doc.parts).map(p => p.z || 0)) + 1;
    for (const id of S.sel.parts) S.doc.parts[id].z = z;
    canvas.render();
  },
};

function rotateSel(deg) {
  const v = S.view;
  const ops = [];
  for (const id of S.sel.parts) {
    const p = S.doc.parts[id];
    if (!p || !partInView(p, v) || getDef(p.type).breadboard && v === 'bb' && false) continue;
    const pl = placement(p, v);
    const g = geom(p.type, p.props, v);
    const b0 = xformBox(g.box, pl);
    const rot = ((pl.rot || 0) + deg + 360) % 360;
    const b1 = xformBox(g.box, { ...pl, rot });
    const grid = v === 'pcb' ? 2.5 : 10;
    const x = pl.x + snap((b0[0] + b0[2] / 2) - (b1[0] + b1[2] / 2), grid), y = pl.y + snap((b0[1] + b0[3] / 2) - (b1[1] + b1[3] / 2), grid);
    ops.push({ op: 'movePart', id, view: v, x, y, rot });
  }
  if (ops.length) { commit(ops, 'Rotate'); if (v === 'bb') bus.emit('check-shorts', ops.map(o => o.id)); }
}

function nudge(dx, dy) {
  const v = S.view;
  const ops = [...S.sel.parts].filter(id => partInView(S.doc.parts[id], v)).map(id => ({ op: 'movePart', id, view: v, dx, dy }));
  for (const id of S.sel.notes) ops.push({ op: 'updateNote', id, x: S.doc.notes[id].x + dx, y: S.doc.notes[id].y + dy });
  if (ops.length) commit(ops, 'Nudge');
}

function addNote(at) {
  const v = S.view === 'code' ? 'bb' : S.view;
  const r = $('#canvas').getBoundingClientRect();
  const c = at || canvas.toWorld(r.left + r.width / 2 - 60, r.top + r.height / 2 - 30);
  const id = uid('n');
  commit([{ op: 'addNote', id, view: v, x: snap(c[0], 5), y: snap(c[1], 5), w: 130, h: 50, text: 'Double-click to edit this note' }], 'Add note');
  bus.emit('edit-note', id);
}

function reveal(id) {
  const p = S.doc.parts[id];
  if (!p) return;
  let v = S.view;
  if (!partInView(p, v)) { v = getDef(p.type).views[0]; setView(v); }
  const b = partBox(p, v), c = canvas.camFor(), r = $('#canvas').getBoundingClientRect();
  c.tx = r.width / 2 - (b[0] + b[2] / 2) * c.s; c.ty = r.height / 2 - (b[1] + b[3] / 2) * c.s;
  canvas.applyCam();
  canvas.partEls.get(id)?.classList.add('flash');
  setTimeout(() => canvas.partEls.get(id)?.classList.remove('flash'), 1300);
}

// ───────── context menu ─────────
bus.on('context', (e, hit) => {
  const items = [];
  if (hit.kind === 'part' || (hit.kind === 'pin' && !getDef(S.doc.parts[hit.part]?.type)?.breadboard)) {
    const id = hit.part;
    if (!S.sel.parts.has(id)) { clearSel(); S.sel.parts.add(id); bus.emit('selection'); }
    const p = S.doc.parts[id];
    items.push({ header: `${p.label} · ${getDef(p.type).title}` },
      { label: 'Rotate right', k: 'R', icon: ICON.rotR, act: commands.rotate }, { label: 'Rotate left', k: '⇧R', icon: ICON.rotL, act: commands['rotate-ccw'] });
    if (S.view !== 'bb') items.push({ label: 'Flip', icon: ICON.flip, act: commands.flip });
    if (p.legs) items.push({ label: 'Straighten legs', act: () => commit([{ op: 'updatePart', id, legs: null }], 'Straighten legs') });
    if (S.sel.parts.size > 1) items.push({ header: 'Align' }, ...[['left', 'Left edges'], ['hcenter', 'Centres (horizontal)'], ['right', 'Right edges'], ['top', 'Top edges'], ['vcenter', 'Centres (vertical)'], ['bottom', 'Bottom edges']].map(([k, l]) => ({ label: l, act: () => commands.align(k) })), { sep: true });
    items.push({ label: 'Duplicate', k: '⌘D', icon: ICON.copy, act: commands.duplicate }, { label: 'Bring to front', act: commands.front }, { label: 'Show in other views', act: () => showElsewhere(id) }, { sep: true }, { label: 'Delete', k: '⌫', icon: ICON.trash, danger: true, act: commands.delete });
  } else if (hit.kind === 'wire' || hit.kind === 'handle') {
    const w = S.doc.wires[hit.wire];
    if (!S.sel.wires.has(w.id)) { clearSel(); S.sel.wires.add(w.id); bus.emit('selection'); }
    if (w.view === 'bb') { items.push({ header: 'Wire colour' }); for (const [n, c] of Object.entries(WIRE_COLORS)) items.push({ label: n[0].toUpperCase() + n.slice(1), icon: `<span class="swatch" style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${c};border:1px solid rgba(0,0,0,.2)"></span>`, act: () => commit([{ op: 'updateWire', id: w.id, color: c }], 'Wire colour') }); items.push({ sep: true }); }
    if (w.view === 'pcb') items.push({ label: `Move to ${w.layer === 'bottom' ? 'top' : 'bottom'} layer`, act: () => commit([{ op: 'updateWire', id: w.id, layer: w.layer === 'bottom' ? 'top' : 'bottom' }], 'Change layer') });
    if (w.points?.length) items.push({ label: 'Straighten', act: () => commit([{ op: 'updateWire', id: w.id, points: [] }], 'Straighten wire') });
    items.push({ label: 'Delete wire', k: '⌫', icon: ICON.trash, danger: true, act: commands.delete });
  } else if (hit.kind === 'note') {
    clearSel(); S.sel.notes.add(hit.note); bus.emit('selection');
    items.push({ label: 'Edit note', act: () => bus.emit('edit-note', hit.note) }, { label: 'Delete note', danger: true, act: commands.delete });
  } else {
    const w = canvas.toWorld(e.clientX, e.clientY);
    items.push({ label: 'Paste', k: '⌘V', act: commands.paste }, { label: 'Add note here', icon: ICON.note, act: () => addNote(w) }, { label: 'Select all', k: '⌘A', act: commands.selectAll }, { label: 'Fit to window', k: 'F', icon: ICON.fit, act: () => canvas.fit() });
    if (S.view !== 'bb') items.push({ label: 'Autoroute', icon: ICON.route, act: doAutoroute });
  }
  menu(e.clientX, e.clientY, items);
});

function showElsewhere(id) {
  const p = S.doc.parts[id];
  const views = getDef(p.type).views.filter(v => v !== S.view);
  if (!views.length) return toast('This part only exists in this view');
  setView(views[0]);
  clearSel(); S.sel.parts.add(id); bus.emit('selection'); reveal(id);
}

// ───────── keyboard ─────────
window.addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape') { if (modalOpen()) return closeModal(); closeMenus(); clearSel(); bus.emit('selection'); return; }
  if (isTyping(e) || modalOpen()) { if (mod && e.key === 's') e.preventDefault(); return; }
  if (S.view === 'code' && !mod) return;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'enter') { e.preventDefault(); toggleSim(); return; }
  if (mod && k === 'k') { e.preventDefault(); runCheck(); return; }
  if (mod && k === 's') { e.preventDefault(); toast('Benchtop saves automatically ✓'); return; }
  if (S.view === 'code') return;
  if (mod && k === 'a') { e.preventDefault(); commands.selectAll(); return; }
  if (mod && k === 'c') { commands.copy(); return; }
  if (mod && k === 'v') { e.preventDefault(); commands.paste(); return; }
  if (mod && k === 'd') { e.preventDefault(); commands.duplicate(); return; }
  if (mod) return;
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); commands.delete(); return; }
  if (k === 'r') { rotateSel(e.shiftKey ? -90 : 90); return; }
  if (k === 'f') { canvas.fit(); return; }
  if (k === 'n') { addNote(); return; }
  if (k === '/') { e.preventDefault(); $('#partSearch').focus(); return; }
  if (k === '?') { openHelp(); return; }
  if (k === '+' || k === '=') { canvas.zoomBy(1.25); return; }
  if (k === '-') { canvas.zoomBy(0.8); return; }
  if (['1', '2', '3', '4'].includes(k)) { setView(['bb', 'sch', 'pcb', 'code'][Number(k) - 1]); return; }
  const g = S.view === 'pcb' ? 2.5 : 10, m = e.shiftKey ? 5 : 1;
  if (k === 'arrowleft') { e.preventDefault(); nudge(-g * m, 0); }
  if (k === 'arrowright') { e.preventDefault(); nudge(g * m, 0); }
  if (k === 'arrowup') { e.preventDefault(); nudge(0, -g * m); }
  if (k === 'arrowdown') { e.preventDefault(); nudge(0, g * m); }
});
window.addEventListener('resize', () => canvas.applyCam());

// ───────── boot ─────────
async function boot() {
  connectEvents();
  await loadCustomParts();
  setView(S.view);
  try {
    const cur = await api('current');
    const list = await api('projects');
    const id = cur.id || list.projects[0]?.id;
    if (id) await load(id);
    else { const r = await api('projects', { body: { name: 'Blink an LED', template: 'blink' } }); await load(r.id); }
    setView(S.view);
    if (!localStorage.getItem('bt.seenWelcome')) { localStorage.setItem('bt.seenWelcome', '1'); openProjects(); }
  } catch (e) { toast('Could not reach the Benchtop server: ' + e.message, 'err'); }
}
boot();
window.benchtop = { S, canvas, commands, setView, bus, api, toggleSim, runCheck, doAutoroute, load };
if (new URLSearchParams(location.search).has('selftest')) import('./selftest.js').then(m => setTimeout(() => m.runSelfTest(), 800));
