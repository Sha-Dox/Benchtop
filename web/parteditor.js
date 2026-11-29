// Parts editor: make your own reusable part types (module / chip / two-lead / header) with live previews.
import { S, bus, api } from './state.js';
import { buildCustomDef, normalizeSpec } from '/core/custom.js';
import { modal, toast } from './dialogs.js';
import { esc } from '/core/util.js';

const KINDS = ['io', 'power', 'gnd', 'passive', 'nc'];

function previewSVG(def, view, size = 170) {
  const g = def[view]();
  const [x, y, w, h] = g.box;
  const pad = Math.max(w, h) * 0.08;
  const pins = Object.values(g.pins).map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="${Math.max(w, h) / 90 + 0.6}" fill="none" stroke="#e0338a" stroke-width=".6"/>`).join('');
  return `<svg viewBox="${x - pad} ${y - pad} ${w + 2 * pad} ${h + 2 * pad}" width="${size}" height="${size * 0.75}" style="background:${view === 'pcb' ? '#2b2f33' : '#fff'};border:1px solid var(--line);border-radius:8px">${g.svg}${pins}</svg>`;
}

export function openPartEditor(initial = {}) {
  let spec = normalizeSpec({ title: 'My part', package: 'module', pins: 'VCC, GND, SIG', color: 'Blue', ...initial });
  const pinText = sp => sp.pins.map(p => p.kind && p.kind !== 'io' ? `${p.name} : ${p.kind}` : p.name).join('\n');
  const html = `<div style="display:grid;grid-template-columns:330px 1fr;gap:22px">
    <div>
      <div class="field"><label>Name</label><input type="text" data-k="title" value="${esc(spec.title)}"></div>
      <div class="field"><label>Printed label</label><input type="text" data-k="label" value="${esc(spec.label)}"></div>
      <div class="field"><label>Package</label><select data-k="package">${[['module', 'Breakout module'], ['dip', 'Chip (DIP)'], ['two-lead', 'Two-lead component'], ['header', 'Pin header / connector']].map(([v, l]) => `<option value="${v}" ${spec.package === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Colour</label><select data-k="color">${['Blue', 'Green', 'Red', 'Black', 'Purple', 'Yellow', 'White'].map(c => `<option ${spec.color === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>Label prefix</label><input type="text" data-k="prefix" value="${esc(spec.prefix)}" style="width:70px"></div>
      <div class="field" style="align-items:start"><label>Pins<br><span style="font-size:11px;color:var(--text-3)">one per line, in order.<br>add “: power”, “: gnd”<br>or “: nc” if needed</span></label><textarea data-k="pins" style="height:150px">${esc(pinText(spec))}</textarea></div>
      <div class="field" style="align-items:start"><label>Description</label><textarea data-k="description" style="height:56px;font-family:var(--font);font-size:12px">${esc(spec.description)}</textarea></div>
      <div class="field"><label>Picture</label><div><input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" data-img style="font-size:11px"> ${spec.image ? '<button class="btn small" data-noimg>Remove</button>' : ''}<div style="font-size:11px;color:var(--text-3)">Optional photo/drawing shown on the board</div></div></div>
    </div>
    <div>
      <h3>Preview</h3>
      <div data-prev style="display:flex;flex-wrap:wrap;gap:10px"></div>
      <p style="font-size:12px;color:var(--text-2);margin-top:14px">Your part appears under <b>My Parts</b> in the parts bin and can be used in every project. Agents can make parts the same way (<code>create_part_type</code>).</p>
      <div class="btn-row" style="margin-top:16px"><button class="btn primary" data-save="add">Save &amp; add to canvas</button><button class="btn" data-save="only">Save</button></div>
    </div></div>`;
  const { el, close } = modal(initial.type ? `Edit part — ${spec.title}` : 'New part', html, { wide: true });
  const read = () => {
    const get = k => el.querySelector(`[data-k="${k}"]`).value;
    const pins = get('pins').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [name, kind] = l.split(':').map(x => x.trim()); return { name, kind: KINDS.includes((kind || '').toLowerCase()) ? kind.toLowerCase() : undefined }; });
    spec = normalizeSpec({ ...spec, type: initial.type || undefined, title: get('title'), label: get('label'), package: get('package'), color: get('color'), prefix: get('prefix'), description: get('description'), pins });
  };
  const preview = () => {
    try { read(); const def = buildCustomDef(spec); el.querySelector('[data-prev]').innerHTML = ['bb', 'sch', 'pcb'].map(v => `<div style="text-align:center;font-size:11px;color:var(--text-3)">${previewSVG(def, v)}<div>${{ bb: 'Breadboard', sch: 'Schematic', pcb: 'PCB' }[v]}</div></div>`).join(''); }
    catch (e) { el.querySelector('[data-prev]').textContent = e.message; }
  };
  el.addEventListener('input', preview);
  el.addEventListener('change', preview);
  el.querySelector('[data-img]').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 600000) return toast('Picture is too big (max 600 KB)', 'err');
    spec.image = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
    preview();
  });
  el.querySelector('[data-noimg]')?.addEventListener('click', () => { delete spec.image; preview(); });
  for (const b of el.querySelectorAll('[data-save]')) b.addEventListener('click', async () => {
    read();
    try {
      const r = await api('custom-parts', { body: { spec, project: S.id } });
      close();
      toast(`Saved “${spec.title}” to My Parts`);
      if (b.dataset.save === 'add' && !initial.type) setTimeout(() => bus.emit('add-part', r.type), 150);
    } catch (e) { toast(e.message, 'err'); }
  });
  preview();
}
