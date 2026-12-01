// Parts bin, Inspector and the simulation readout panel.
import { S, bus, commit, recompute, clearSel } from './state.js';
import { LIB, CATEGORIES, getDef, searchLibrary, pinsOf, valueOf, defaultProps } from '/core/library.js';
import { partInView, WIRE_COLORS } from '/core/model.js';
import { partPreviewSVG } from '/core/render.js';
import { splitKey } from '/core/netlist.js';
import { breadboardMap } from '/core/check.js';
import { esc, formatValue, VIEW_NAMES } from '/core/util.js';
import { ICON } from './icons.js';

const $ = (s, r = document) => r.querySelector(s);

// ───────────────────────── Parts bin ─────────────────────────
export class PartsBin {
  constructor(root, search, canvas) {
    this.root = root; this.search = search; this.canvas = canvas;
    this.open = new Set(JSON.parse(localStorage.getItem('bt.cats') || '["Breadboards","Basic","Input","Output","Microcontrollers"]'));
    search.addEventListener('input', () => this.render());
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const first = this.root.querySelector('.tile'); if (first) bus.emit('add-part', first.dataset.type); }
      if (e.key === 'Escape') { search.value = ''; this.render(); search.blur(); }
    });
    root.addEventListener('dragstart', e => {
      const t = e.target.closest('.tile');
      if (!t) return;
      canvas.dragType = t.dataset.type;
      e.dataTransfer.setData('text/benchtop-part', t.dataset.type);
      e.dataTransfer.effectAllowed = 'copy';
      bus.emit('hint', 'Drop it on the canvas — on a breadboard its legs snap into the holes (green squares).');
    });
    root.addEventListener('dragend', () => { canvas.dragType = null; });
    root.addEventListener('click', e => { const t = e.target.closest('.tile'); if (t) bus.emit('add-part', t.dataset.type); });
    root.addEventListener('toggle', e => {
      const d = e.target.closest?.('details');
      if (!d || this.search.value) return;
      if (d.open) this.open.add(d.dataset.cat); else this.open.delete(d.dataset.cat);
      localStorage.setItem('bt.cats', JSON.stringify([...this.open]));
    }, true);
  }

  render() {
    const q = this.search.value.trim();
    const defs = searchLibrary(q);
    const v = S.view === 'code' ? 'bb' : S.view;
    const byCat = new Map();
    for (const d of defs) { if (!byCat.has(d.category)) byCat.set(d.category, []); byCat.get(d.category).push(d); }
    let html = '';
    for (const cat of CATEGORIES) {
      const list = byCat.get(cat);
      if (!list?.length) continue;
      const open = q || this.open.has(cat);
      html += `<details class="cat" data-cat="${cat}" ${open ? 'open' : ''}><summary>${cat} <span class="n">${list.length}</span></summary><div class="tiles">`;
      for (const d of list) {
        const view = d.views.includes(v) ? v : d.views[0];
        const only = d.views.length === 1 ? ` (${VIEW_NAMES[d.views[0]]} only)` : '';
        html += `<div class="tile" draggable="true" data-type="${d.type}" title="${esc(d.title + only + '\n' + (d.description || ''))}"><div class="thumb">${partPreviewSVG(d.type, view, 54)}</div><div class="name">${esc(d.title)}</div></div>`;
      }
      html += '</div></details>';
    }
    if (!q && !byCat.get('My Parts')?.length) html = `<details class="cat" open><summary>My Parts <span class="n">0</span></summary><div style="font-size:11.5px;color:var(--text-3);padding:2px 4px 8px">Make your own part with <b>+ New part</b> — any module, chip or connector.</div></details>` + html;
    if (q.length > 1) {
      clearTimeout(this.fzT);
      this.fzT = setTimeout(async () => {
        try {
          const r = await (await fetch('/api/fritzing-parts?limit=30&q=' + encodeURIComponent(q))).json();
          if (!r.parts?.length || this.search.value.trim() !== q) return;
          this.root.insertAdjacentHTML('beforeend', `<details class="cat" open><summary>From Fritzing library <span class="n">${r.parts.length}</span></summary><div class="tiles">${r.parts.map(p => `<div class="tile" data-type="fzlib:${esc(p.moduleId)}" title="${esc(p.title + ' — ' + p.family)}"><div class="thumb"><img src="/api/fritzing-parts/thumb?id=${encodeURIComponent(p.moduleId)}" style="max-width:54px;max-height:44px" loading="lazy"></div><div class="name">${esc(p.title)}</div></div>`).join('')}</div></details>`);
        } catch { /* no Fritzing */ }
      }, 250);
    }
    this.root.innerHTML = html || `<p style="color:var(--text-3);padding:12px">No parts match “${esc(q)}”. Try the Generic IC or Pin Header for anything missing.</p>`;
  }
}

// ───────────────────────── Inspector ─────────────────────────
export class Inspector {
  constructor(root, canvas) {
    this.root = root; this.canvas = canvas;
    this.check = null;
    root.addEventListener('mouseover', e => {
      const r = e.target.closest('[data-pinkey]');
      if (r) canvas.highlightNet(r.dataset.pinkey);
    });
    root.addEventListener('mouseout', e => { if (e.target.closest('[data-pinkey]')) canvas.clearHighlight(); });
  }

  render() {
    if (!S.doc) return;
    const sp = [...S.sel.parts].filter(id => S.doc.parts[id]);
    const sw = [...S.sel.wires].filter(id => S.doc.wires[id]);
    const sn = [...S.sel.notes].filter(id => S.doc.notes[id]);
    const total = sp.length + sw.length + sn.length;
    if (total === 0) return this.renderProject();
    if (total > 1) return this.renderMulti(sp, sw, sn);
    if (sp.length) return this.renderPart(S.doc.parts[sp[0]]);
    if (sw.length) return this.renderWire(S.doc.wires[sw[0]]);
    return this.renderNote(S.doc.notes[sn[0]]);
  }

  renderProject() {
    const d = S.doc;
    const parts = Object.values(d.parts).filter(p => getDef(p.type).views.length > 1 && !getDef(p.type).breadboard);
    const rs = S.rats;
    const v = S.view === 'code' ? 'bb' : S.view;
    const routing = ['bb', 'sch', 'pcb'].map(k => `<div class="stat"><span>${VIEW_NAMES[k]}</span><span style="color:${rs[k]?.length ? 'var(--warn)' : 'var(--ok)'}">${rs[k]?.length ? `${rs[k].length} to wire` : '✓ complete'}</span></div>`).join('');
    const tips = {
      bb: ['Drag parts from the left onto the breadboard — their legs snap into the holes.', 'Hover any hole to see which holes are connected to it.', 'Drag from a pin or hole to draw a jumper wire. Click a wire to change its colour.', 'Dashed lines are connections made in another view that still need a wire here.'],
      sch: ['Drag from a pin to draw a wire. Wires snap to the grid.', 'Use Ground and Power symbols instead of long wires — same-named symbols are connected.', 'Click “Autoroute” to draw all remaining connections automatically.'],
      pcb: ['Add a “PCB (rectangle)” from the PCB category to set the board size.', 'Drag from a pad to draw a copper trace. Switch Top/Bottom layer in the toolbar.', 'Autoroute draws traces for you; Export → Gerber makes files for a PCB factory.'],
    }[v] || [];
    this.root.innerHTML = `
      <div class="insp-sec"><h3>Project</h3>
        <div class="field"><label>Name</label><input type="text" id="pName" value="${esc(d.name)}"></div>
        <div class="field"><label>Notes</label><textarea id="pDesc" style="font-family:var(--font);font-size:12px" placeholder="What does this circuit do?">${esc(d.meta?.description || '')}</textarea></div>
        <div class="stat"><span>Parts</span><span>${parts.length}</span></div>
        <div class="stat"><span>Wires</span><span>${Object.keys(d.wires).length}</span></div>
        <div class="stat"><span>Nets</span><span>${S.nc?.nets.length || 0}</span></div>
      </div>
      <div class="insp-sec"><h3>Routing</h3>${routing}</div>
      ${this.checkHTML()}
      <div class="insp-sec"><h3>Tips · ${VIEW_NAMES[v]}</h3><ul class="tip-list">${tips.map(t => `<li>${t}</li>`).join('')}</ul></div>`;
    $('#pName', this.root).addEventListener('change', e => commit([{ op: 'rename', name: e.target.value }], 'Rename project'));
    $('#pDesc', this.root).addEventListener('change', e => commit([{ op: 'setMeta', meta: { description: e.target.value } }], 'Edit notes'));
    this.bindIssues();
  }

  checkHTML() {
    if (!this.check) return '';
    const items = this.check.issues.length ? this.check.issues.map((i, n) => `<div class="issue ${i.level}" data-issue="${n}"><span class="i">${i.level === 'error' ? '✕' : i.level === 'warn' ? '!' : 'i'}</span><span>${esc(i.msg)}</span></div>`).join('') : `<div class="issue ok"><span class="i">✓</span><span>No problems found. Nice work!</span></div>`;
    return `<div class="insp-sec"><h3>Check results</h3><div class="issues">${items}</div></div>`;
  }

  bindIssues() {
    for (const el of this.root.querySelectorAll('[data-issue]')) el.addEventListener('click', () => {
      const i = this.check.issues[Number(el.dataset.issue)];
      if (i.view && i.view !== S.view) bus.emit('set-view', i.view);
      if (i.part && S.doc.parts[i.part]) { clearSel(); S.sel.parts.add(i.part); bus.emit('selection'); bus.emit('reveal', i.part); }
    });
  }

  renderMulti(sp, sw, sn) {
    this.root.innerHTML = `<div class="insp-sec"><h3>Selection</h3>
      <div class="stat"><span>Parts</span><span>${sp.length}</span></div><div class="stat"><span>Wires</span><span>${sw.length}</span></div>${sn.length ? `<div class="stat"><span>Notes</span><span>${sn.length}</span></div>` : ''}
      <div class="btn-row" style="margin-top:10px">${sp.length ? `<button class="btn" data-act="rotate">${ICON.rotR} Rotate</button><button class="btn" data-act="duplicate">${ICON.copy} Duplicate</button>` : ''}<button class="btn danger" data-act="delete">${ICON.trash} Delete</button></div></div>${this.checkHTML()}`;
    this.bindActs();
    this.bindIssues();
  }

  bindActs() {
    for (const b of this.root.querySelectorAll('[data-act]')) b.addEventListener('click', () => bus.emit('command', b.dataset.act));
  }

  renderPart(part) {
    const def = getDef(part.type);
    const props = { ...defaultProps(def), ...part.props };
    const v = S.view === 'code' ? 'bb' : S.view;
    const inView = partInView(part, v);
    const val = valueOf(part);
    let html = `<div class="insp-sec"><div class="insp-head"><div class="pv">${partPreviewSVG(part.type, def.views.includes(v) ? v : def.views[0], 56)}</div><div><div class="t">${esc(def.title)}</div><div class="d">${esc(def.description || '')}</div></div></div></div>`;
    if (def.custom) html += `<div class="insp-sec"><button class="btn" data-editpart>✎ Edit this part type</button></div>`;
    if (part.type === 'custom-module' || part.type === 'generic-ic') html += `<div class="insp-sec"><button class="btn" data-savepart>★ Save as a reusable part…</button></div>`;
    html += `<div class="insp-sec"><h3>Properties</h3><div class="field"><label>Label</label><input type="text" data-label value="${esc(part.label)}"></div>`;
    for (const pd of def.props || []) html += this.propField(pd, props[pd.key], part);
    html += `</div>`;
    if (!inView) html += `<div class="insp-sec"><div class="issue info"><span class="i">i</span><span>${esc(part.label)} only appears in the ${def.views.map(x => VIEW_NAMES[x]).join(' / ')} view.</span></div></div>`;
    else {
      const pl = part.views[v] || {};
      html += `<div class="insp-sec"><h3>Placement · ${VIEW_NAMES[v]}</h3><div class="btn-row"><button class="btn" data-act="rotate-ccw" title="Rotate left">${ICON.rotL}</button><button class="btn" data-act="rotate" title="Rotate right (R)">${ICON.rotR}</button>${v !== 'bb' ? `<button class="btn" data-act="flip" title="Flip">${ICON.flip}</button>` : ''}<button class="btn" data-act="duplicate">${ICON.copy} Duplicate</button><button class="btn danger" data-act="delete">${ICON.trash}</button></div>
        <div class="field" style="margin-top:10px"><label>Position</label><div style="display:flex;gap:6px"><input type="number" step="${v === 'pcb' ? 2.5 : 10}" data-pos="x" value="${pl.x}"><input type="number" step="${v === 'pcb' ? 2.5 : 10}" data-pos="y" value="${pl.y}"></div></div>
        <div class="field"><label>Rotation</label><span>${pl.rot || 0}°${pl.flip ? ' · flipped' : ''}</span></div></div>`;
    }
    // pins
    const pins = pinsOf(part.type, part.props);
    const holes = (!def.breadboard && partInView(part, 'bb') && breadboardMap(S.doc)?.[part.label]) || {};
    if (!def.breadboard && pins.length) {
      const rows = pins.map(p => {
        const k = part.id + ':' + p.id;
        const net = S.nc?.pinNet.get(k);
        const vlt = S.sim.on ? S.sim.result?.pinV?.[k] : null;
        return `<div class="pinrow" data-pinkey="${esc(k)}" title="${esc(p.desc || '')}"><span class="dot ${net ? 'on' : ''}"></span><span class="nm">${esc(p.name === p.id || /^Pin \d+$/.test(p.name) ? p.id : `${p.id} · ${p.name}`)}</span><span class="net">${vlt != null ? vlt.toFixed(2) + 'V' : net ? esc(net.name) : holes[p.id] ? 'in ' + esc(holes[p.id].split('.').pop()) : '—'}</span></div>`;
      }).join('');
      html += `<div class="insp-sec"><h3>Pins (${pins.length})</h3><div class="pins">${rows}</div></div>`;
    } else if (def.breadboard) {
      html += `<div class="insp-sec"><h3>How it works</h3><ul class="tip-list"><li>Each numbered column has two groups of 5 connected holes: <b>a–e</b> and <b>f–j</b>.</li><li>The middle gap separates them — chips straddle it so each pin gets its own column.</li>${pins.some(p => p.rail) ? '<li>The long <b style="color:#d9363e">+</b> and <b style="color:#2d63c8">−</b> rails run along the edges: use them for power and ground.</li>' : ''}<li>Hover a hole to see everything it connects to.</li></ul></div>`;
    }
    // simulation readout
    const st = S.sim.on ? S.sim.result?.parts?.[part.id] : null;
    if (st) html += this.simSection(part, st);
    html += this.checkHTML();
    this.root.innerHTML = html;
    this.bindPart(part);
    this.root.querySelector('[data-editpart]')?.addEventListener('click', () => bus.emit('new-part', def.spec));
    this.root.querySelector('[data-savepart]')?.addEventListener('click', () => {
      const isIC = part.type === 'generic-ic';
      const pins = pinsOf(part.type, part.props).map(p => ({ name: p.name, kind: p.kind }));
      bus.emit('new-part', { title: isIC ? props.chip : props.name, label: isIC ? props.chip : props.name, package: isIC ? 'dip' : 'module', color: props.color, pins });
    });
    this.bindActs();
    this.bindIssues();
  }

  simSection(part, st) {
    let rows = '';
    if (st.state?.reads) {
      for (const [pin, r] of Object.entries(st.state.reads)) {
        if (r.out) rows += `<div class="stat"><span>${pin} (output ${r.out})</span><span>${formatValue(Math.abs(r.current || 0), 'A')}</span></div>`;
        else if (Math.abs(r.v) > 0.001 || S.nc?.pinNet.get(part.id + ':' + pin)) rows += `<div class="stat"><span>${pin} reads</span><span>${r.digital}${r.analog != null ? ` · analogRead ${r.analog}` : ''} · ${r.v.toFixed(2)}V</span></div>`;
      }
    }
    for (const [k, i] of Object.entries(st.i || {})) if (!k.startsWith('IO_') && !k.startsWith('S') && Math.abs(i) > 1e-7) rows += `<div class="stat"><span>Current ${k === 'D' || k === 'R' ? '' : k}</span><span>${formatValue(Math.abs(i), 'A')}</span></div>`;
    if (st.state?.text) rows += `<div class="stat"><span>Reading</span><span>${esc(st.state.text)}</span></div>`;
    if (st.state?.brightness != null) rows += `<div class="stat"><span>Brightness</span><span>${Math.round(st.state.brightness * 100)}%</span></div>`;
    if (!rows) return '';
    return `<div class="insp-sec"><h3 style="color:var(--sim)">Simulation</h3>${rows}</div>`;
  }

  propField(pd, value, part) {
    const id = `pp_${pd.key}`;
    const help = pd.help ? `<div class="help">${esc(pd.help)}</div>` : '';
    switch (pd.kind) {
      case 'select': return `<div class="field"><label for="${id}">${esc(pd.label)}</label><select id="${id}" data-prop="${pd.key}">${pd.options.map(o => `<option ${String(o) === String(value) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${help}</div>`;
      case 'combo': return `<div class="field"><label for="${id}">${esc(pd.label)}</label><input type="text" id="${id}" list="${id}_l" data-prop="${pd.key}" value="${esc(value)}"><datalist id="${id}_l">${pd.options.map(o => `<option value="${esc(o)}">`).join('')}</datalist>${help}</div>`;
      case 'number': return `<div class="field"><label for="${id}">${esc(pd.label)}</label><input type="number" id="${id}" data-prop="${pd.key}" data-num value="${esc(value)}" ${pd.min != null ? `min="${pd.min}" max="${pd.max}"` : ''}>${help}</div>`;
      case 'range': return `<div class="field"><label for="${id}">${esc(pd.label)}</label><div class="range"><input type="range" id="${id}" data-prop="${pd.key}" data-num data-live min="${pd.min}" max="${pd.max}" value="${esc(value)}"><span>${esc(value)}${pd.unit || ''}</span></div>${help}</div>`;
      case 'bool': return `<div class="field"><label>${esc(pd.label)}</label><label class="toggle"><input type="checkbox" data-prop="${pd.key}" data-bool ${value === true || value === 'true' ? 'checked' : ''}><span></span></label>${help}</div>`;
      case 'textarea': return `<div class="field"><label for="${id}">${esc(pd.label)}</label><textarea id="${id}" data-prop="${pd.key}">${esc(value)}</textarea>${help}</div>`;
      case 'pinmodes': {
        if (S.sim.on && S.sim.runner?.running && S.sim.runner.mcu?.id === part.id) return `<div style="margin:12px 0 4px;font-size:12px;color:var(--sim);font-weight:600">Pins are controlled by the running sketch</div><div style="font-size:11px;color:var(--text-3)">Untick “running” in the simulation panel to set them by hand.</div>`;
        const io = value || {};
        const rows = pd.pins.map(pin => `<label>${pin}<select data-io="${pin}">${pd.options.map(o => `<option ${(io[pin] || 'INPUT') === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`).join('');
        return `<div style="margin:12px 0 4px;font-size:12px;color:var(--text-2);font-weight:600">${esc(pd.label)}</div><div style="font-size:11px;color:var(--text-3);margin-bottom:6px">${esc(pd.help || '')}</div><div class="pinmodes">${rows}</div>`;
      }
      default: return `<div class="field"><label for="${id}">${esc(pd.label)}</label><input type="text" id="${id}" data-prop="${pd.key}" value="${esc(value)}">${help}</div>`;
    }
  }

  bindPart(part) {
    const r = this.root;
    $('[data-label]', r)?.addEventListener('change', e => commit([{ op: 'updatePart', id: part.id, label: e.target.value.trim() }], 'Rename part'));
    for (const el of r.querySelectorAll('[data-prop]')) {
      const key = el.dataset.prop;
      const read = () => el.dataset.bool != null ? el.checked : el.dataset.num != null ? Number(el.value) : el.value;
      if (el.dataset.live != null) {
        el.addEventListener('input', () => {
          el.nextElementSibling.textContent = el.value + (getDef(part.type).props.find(p => p.key === key).unit || '');
          const p = S.doc.parts[part.id];
          if (p) { p.props[key] = read(); recompute(); bus.emit('live-update'); }
        });
      }
      el.addEventListener('change', () => commit([{ op: 'updatePart', id: part.id, props: { [key]: read() } }], `Change ${key}`));
    }
    for (const el of r.querySelectorAll('[data-io]')) el.addEventListener('change', () => {
      const io = { ...(S.doc.parts[part.id].props.io || {}) };
      if (el.value === 'INPUT') delete io[el.dataset.io]; else io[el.dataset.io] = el.value;
      commit([{ op: 'updatePart', id: part.id, props: { io } }], `Set ${el.dataset.io} ${el.value}`);
    });
    for (const el of r.querySelectorAll('[data-pos]')) el.addEventListener('change', () => {
      const v = S.view;
      commit([{ op: 'movePart', id: part.id, view: v, [el.dataset.pos]: Number(el.value) }], 'Move part');
    });
  }

  renderWire(w) {
    const end = e => e.part ? `${S.doc.parts[e.part]?.label}.${e.pin}` : `free end (${e.x}, ${e.y})`;
    let html = `<div class="insp-sec"><div class="insp-head"><div class="pv">${ICON[w.view === 'pcb' ? 'pcb' : w.view === 'sch' ? 'sch' : 'bb']}</div><div><div class="t">${w.view === 'pcb' ? 'Copper trace' : 'Wire'}</div><div class="d">${esc(end(w.a))} → ${esc(end(w.b))}</div></div></div></div>`;
    if (w.view === 'bb') {
      html += `<div class="insp-sec"><h3>Colour</h3><div class="swatches">${Object.entries(WIRE_COLORS).map(([n, c]) => `<button data-color="${c}" title="${n}" style="background:${c}" class="${(w.color || '#2d63c8') === c ? 'on' : ''}"></button>`).join('')}</div><div style="font-size:11.5px;color:var(--text-3);margin-top:8px">Tip: red for +, black for GND makes circuits easier to read.</div></div>`;
    }
    if (w.view === 'pcb') {
      html += `<div class="insp-sec"><h3>Trace</h3><div class="field"><label>Layer</label><select data-layer><option value="top" ${w.layer !== 'bottom' ? 'selected' : ''}>Top</option><option value="bottom" ${w.layer === 'bottom' ? 'selected' : ''}>Bottom</option></select></div>
        <div class="field"><label>Width</label><select data-width>${[['12 mil', 1.2], ['16 mil', 1.6], ['24 mil (standard)', 2.4], ['32 mil', 3.2], ['48 mil (power)', 4.8]].map(([l, v]) => `<option value="${v}" ${Number(w.width || 2.4) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>`;
    }
    html += `<div class="insp-sec"><div class="btn-row">${w.points?.length ? `<button class="btn" data-wact="straight">Straighten</button>` : ''}<button class="btn danger" data-act="delete">${ICON.trash} Delete</button></div><div style="font-size:11.5px;color:var(--text-3);margin-top:10px">Drag the wire to add a bend; double-click a bend handle to remove it. Drag an end handle onto another pin to reconnect.</div></div>`;
    html += this.checkHTML();
    this.root.innerHTML = html;
    for (const b of this.root.querySelectorAll('[data-color]')) b.addEventListener('click', () => { bus.wireColor = b.dataset.color; commit([{ op: 'updateWire', id: w.id, color: b.dataset.color }], 'Wire colour'); });
    $('[data-layer]', this.root)?.addEventListener('change', e => commit([{ op: 'updateWire', id: w.id, layer: e.target.value }], 'Change layer'));
    $('[data-width]', this.root)?.addEventListener('change', e => commit([{ op: 'updateWire', id: w.id, width: Number(e.target.value) }], 'Trace width'));
    $('[data-wact="straight"]', this.root)?.addEventListener('click', () => commit([{ op: 'updateWire', id: w.id, points: [] }], 'Straighten wire'));
    this.bindActs();
    this.bindIssues();
  }

  renderNote(n) {
    this.root.innerHTML = `<div class="insp-sec"><h3>Note</h3><div class="field" style="grid-template-columns:1fr"><textarea data-note style="height:120px;font-family:var(--font);font-size:12.5px">${esc(n.text)}</textarea></div>
      <div class="field"><label>Size</label><div style="display:flex;gap:6px"><input type="number" data-nw value="${n.w}"><input type="number" data-nh value="${n.h}"></div></div>
      <div class="btn-row"><button class="btn danger" data-act="delete">${ICON.trash} Delete</button></div></div>`;
    $('[data-note]', this.root).addEventListener('change', e => commit([{ op: 'updateNote', id: n.id, text: e.target.value }], 'Edit note'));
    $('[data-nw]', this.root).addEventListener('change', e => commit([{ op: 'updateNote', id: n.id, w: Number(e.target.value) }], 'Resize note'));
    $('[data-nh]', this.root).addEventListener('change', e => commit([{ op: 'updateNote', id: n.id, h: Number(e.target.value) }], 'Resize note'));
    this.bindActs();
  }
}

// ───────────────────────── Simulation panel ─────────────────────────
export function renderSimPanel(el) {
  if (!S.sim.on || !S.sim.result) { el.hidden = true; return; }
  const r = S.sim.result;
  let body = '';
  const warns = r.warnings || [];
  body += warns.length ? warns.map(w => `<div class="issue ${w.level}" style="margin-bottom:6px"><span class="i">${w.level === 'error' ? '✕' : w.level === 'warn' ? '!' : 'i'}</span><span>${esc(w.msg)}</span></div>`).join('') : '';
  const lines = [];
  for (const p of Object.values(S.doc.parts)) {
    const st = r.parts[p.id]?.state;
    if (!st) continue;
    if (p.type === 'led') lines.push([p.label, st.burnt ? '💥 burnt out' : st.brightness > 0.02 ? `on · ${formatValue(st.current, 'A')}` : 'off']);
    else if (p.type === 'rgb-led') lines.push([p.label, `R ${Math.round(st.r * 100)}% G ${Math.round(st.g * 100)}% B ${Math.round(st.b * 100)}%`]);
    else if (st.text) lines.push([p.label, st.text]);
    else if (st.speed != null) lines.push([p.label, Math.abs(st.speed) > 0.08 ? `spinning ${st.speed > 0 ? '↻' : '↺'} ${Math.round(Math.abs(st.speed) * 100)}%` : 'stopped']);
    else if (st.on != null) lines.push([p.label, st.on ? 'ON' : 'off']);
    else if (st.reads) for (const [pin, rd] of Object.entries(st.reads)) if (!rd.out && S.nc?.pinNet.get(p.id + ':' + pin)) lines.push([`${p.label} ${pin}`, `${rd.digital}${rd.analog != null ? ` · ${rd.analog}` : ''} (${rd.v.toFixed(2)}V)`]);
  }
  body += lines.map(([a, b]) => `<div class="reading"><span>${esc(a)}</span><code>${esc(b)}</code></div>`).join('');
  const runner = S.sim.runner;
  const board = runner?.findBoard?.();
  if (board) {
    const hasCode = /void\s+(loop|setup)\s*\(/.test(S.doc.code?.text || '');
    body += `<div class="reading" style="margin-top:6px"><span>Sketch on ${esc(board.label)}</span><span>${!hasCode ? '<span style="color:var(--text-3)">no sketch in Code tab</span>' : `<label style="display:inline-flex;gap:5px;align-items:center;cursor:pointer"><input type="checkbox" data-run ${runner.running ? 'checked' : ''}> ${runner.running ? 'running' : S.sim.sketchError ? '<span style="color:var(--err)">error</span>' : 'stopped'}</label>`}</span></div>`;
    if (S.sim.sketchError) body += `<div class="issue error" style="margin:4px 0"><span class="i">✕</span><span>${esc(S.sim.sketchError)}</span></div>`;
    if (S.sim.serial.length) body += `<div style="font-size:11px;color:var(--text-3);margin-top:6px">Serial monitor</div><pre class="serial">${esc(S.sim.serial.slice(-12).map(l => l.text).join('\n'))}</pre>`;
  }
  if (S.sim.tr && (S.sim.tr.c.dynamic || runner?.running)) body += `<div class="reading"><span>Circuit time</span><code>${S.sim.tr.t.toFixed(2)} s</code></div>`;
  if (!body) body = `<div style="color:var(--text-3);font-size:12px">Nothing to report yet. Connect a power source (battery or Arduino) to see LEDs light up. Hover pins to read voltages.</div>`;
  el.innerHTML = `<h4><span class="live"></span>Simulation running${r.ok ? '' : ' (did not fully converge)'}</h4><div class="body">${body}<div style="color:var(--text-3);font-size:11px;margin-top:6px">Click buttons/switches on the canvas · hover pins for voltages · the Arduino runs the sketch from the Code tab</div></div>`;
  el.hidden = false;
  el.querySelector('[data-run]')?.addEventListener('change', e => bus.emit('sim-sketch', e.target.checked));
}
