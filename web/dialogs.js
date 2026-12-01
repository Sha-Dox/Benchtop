// Menus, modal dialogs (projects, help, export) and toasts.
import { S, bus, api, load } from './state.js';
import { esc } from '/core/util.js';
import { ICON } from './icons.js';

const menuLayer = () => document.getElementById('menuLayer');
const modalLayer = () => document.getElementById('modalLayer');

export function closeMenus() { menuLayer().innerHTML = ''; menuLayer().style.pointerEvents = 'none'; }

// items: [{label, k, act, danger, header, sep}]
export function menu(x, y, items) {
  closeMenus();
  const L = menuLayer();
  L.style.pointerEvents = 'auto';
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = items.map((it, i) => it.sep ? '<hr>' : it.header ? `<div class="mh">${esc(it.header)}</div>` : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon || ''}<span>${esc(it.label)}</span>${it.k ? `<span class="k">${esc(it.k)}</span>` : ''}</button>`).join('');
  L.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; closeMenus(); items[Number(b.dataset.i)].act?.(); });
  L.onpointerdown = (e) => { if (!m.contains(e.target)) closeMenus(); };
}

export function modal(title, html, { wide } = {}) {
  const L = modalLayer();
  L.innerHTML = `<div class="modal-bg"><div class="modal" style="${wide ? 'width:min(980px,95vw)' : ''}"><header><h2>${esc(title)}</h2><button class="x" aria-label="Close">×</button></header><div class="body">${html}</div></div></div>`;
  const bg = L.querySelector('.modal-bg');
  const close = () => { L.innerHTML = ''; };
  bg.addEventListener('pointerdown', e => { if (e.target === bg) close(); });
  L.querySelector('.x').addEventListener('click', close);
  return { el: L.querySelector('.modal'), close };
}
export function closeModal() { modalLayer().innerHTML = ''; }
export function modalOpen() { return !!modalLayer().innerHTML; }

let agentToast = null, agentCount = 0, agentTimer = null;
export function agentToastMsg(msg) {
  const box = document.getElementById('toasts');
  if (!agentToast || !agentToast.isConnected) { agentToast = document.createElement('div'); agentToast.className = 'toast agent'; box.appendChild(agentToast); agentCount = 0; }
  agentCount++;
  agentToast.textContent = `🤖 ${msg}${agentCount > 1 ? `  · ${agentCount} edits` : ''}`;
  agentToast.style.opacity = '1';
  clearTimeout(agentTimer);
  agentTimer = setTimeout(() => { const t = agentToast; agentToast = null; if (t) { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); } }, 3000);
}

export function toast(msg, kind = '') {
  if (document.getElementById('toasts').children.length > 4) document.getElementById('toasts').firstElementChild.remove();
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, kind === 'err' ? 5000 : 2600);
}

function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(iso).toLocaleDateString();
}

export async function openProjects() {
  const [list, templates] = await Promise.all([api('projects'), api('templates')]);
  const html = `
    <h3>Start something new</h3>
    <div class="cards">${templates.map(t => `<button class="card" data-template="${t.id}"><span class="t">${esc(t.title)}</span><span class="d">${esc(t.description)}</span></button>`).join('')}
      <button class="card" data-blank><span class="t">Blank project</span><span class="d">Nothing on the canvas at all.</span></button>
      <label class="card" style="cursor:pointer"><span class="t">Import…</span><span class="d">Open a Fritzing sketch (.fzz) or a .benchtop.json file</span><input type="file" accept=".fzz,.fz,.json,application/json" data-import hidden></label>
    </div>
    <h3>Your projects</h3>
    <div class="cards">${list.projects.map(p => `<div class="card ${p.id === S.id ? 'current' : ''}" data-open="${esc(p.id)}" role="button"><span class="t">${esc(p.name)}</span><span class="m">${p.parts} parts · ${p.wires} wires · ${ago(p.modified)}</span><button class="del" data-del="${esc(p.id)}" title="Delete project">${ICON.trash}</button></div>`).join('') || '<p style="color:var(--text-3)">No projects yet.</p>'}</div>`;
  const { el, close } = modal('Projects', html, { wide: true });
  el.addEventListener('click', async e => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const name = list.projects.find(p => p.id === del.dataset.del)?.name;
      if (!confirm(`Delete “${name}”? It is moved to the .trash folder in your Benchtop projects folder.`)) return;
      await api('projects/' + encodeURIComponent(del.dataset.del), { method: 'DELETE' });
      if (del.dataset.del === S.id) { const r = await api('current'); if (r.id) await load(r.id); }
      close(); openProjects(); return;
    }
    const open = e.target.closest('[data-open]');
    if (open) { close(); await load(open.dataset.open); return; }
    const t = e.target.closest('[data-template]');
    if (t) { const r = await api('projects', { body: { name: templates.find(x => x.id === t.dataset.template).title, template: t.dataset.template } }); close(); await load(r.id); return; }
    if (e.target.closest('[data-blank]')) { const r = await api('projects', { body: { name: 'Untitled circuit' } }); close(); await load(r.id); }
  });
  el.querySelector('[data-import]').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      if (/\.fzz?$/i.test(f.name)) {
        toast('Importing Fritzing sketch…');
        const bytes = new Uint8Array(await f.arrayBuffer());
        let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        const r = await api('import-fritzing', { body: { data: btoa(bin), name: f.name } });
        close(); await load(r.id);
        const rep = r.report;
        toast(`Imported “${r.name}”: ${rep.parts} parts${rep.breadboard.placed ? `, ${rep.breadboard.placed} on the breadboard` : ''}${rep.customParts.length ? `, ${rep.customParts.length} made into custom parts` : ''}`);
        return;
      }
      const doc = JSON.parse(await f.text());
      const r = await api('import', { body: { doc } });
      close(); await load(r.id); toast(`Imported “${r.name}”`);
    } catch (err) { toast('Import failed: ' + err.message, 'err'); }
  });
}

export function exportMenu(btn) {
  const r = btn.getBoundingClientRect();
  const base = `/api/projects/${encodeURIComponent(S.id)}/export/`;
  const dl = (f) => () => { const a = document.createElement('a'); a.href = base + f; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); };
  menu(r.left, r.bottom + 6, [
    { header: 'Images' },
    { label: 'Breadboard view (PNG)', act: dl('bb.png') }, { label: 'Schematic (PNG)', act: dl('sch.png') }, { label: 'PCB view (PNG)', act: dl('pcb.png') },
    { label: 'Print / save as PDF (current view)…', act: async () => { const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print', 'err'); w.document.write(await printableHTML()); w.document.close(); setTimeout(() => w.print(), 300); } },
    { label: 'Breadboard / Schematic / PCB (SVG)…', act: () => { dl('bb.svg')(); setTimeout(dl('sch.svg'), 300); setTimeout(dl('pcb.svg'), 600); } },
    { sep: true }, { header: 'Manufacturing' },
    { label: 'Gerber files for PCB factory (.zip)', act: dl('gerber.zip') },
    { label: 'Bill of materials (CSV)', act: dl('bom.csv') },
    { sep: true }, { header: 'Data' },
    { label: 'Netlist (JSON)', act: dl('netlist.json') }, { label: 'SPICE netlist (.cir)', act: dl('spice.cir') },
    { label: 'Arduino sketch (.ino)', act: dl('sketch.ino') }, { label: 'Project file (.benchtop.json)', act: dl('project.json') },
  ]);
}

export function openHelp() {
  const k = (s) => s.split(' ').map(x => `<span class="kbd">${esc(x)}</span>`).join(' ');
  modal('Benchtop help', `<div class="help-grid">
    <div>
      <h3>Getting started</h3>
      <ul class="tip-list">
        <li><b>Breadboard view</b>: drag parts from the left onto the breadboard. Legs snap into the holes — the green squares show where.</li>
        <li><b>Wires</b>: drag from any pin or hole to another. Drag a wire to bend it; click it to recolour.</li>
        <li><b>Connections are shared</b>: a wire drawn in one view shows up as a dashed “ratsnest” line in the other views until you wire it there too (or press Autoroute).</li>
        <li><b>Simulate</b> lights LEDs, spins motors and shows readings. Click buttons/switches while it runs. Hover any pin to see its voltage.</li>
        <li><b>Check</b> looks for mistakes: missing resistors, shorts, unconnected pins, PCB clearance problems.</li>
        <li><b>Code</b> tab: write the Arduino sketch and upload it to a real board — it also runs inside the simulator (Serial output shows in the simulation panel).</li>
        <li><b>Bendable legs</b>: drag the end of a resistor/LED leg to stretch it into another hole; double-click to straighten.</li>
        <li><b>+ New part</b> (above the parts list) makes your own reusable part. <b>Import…</b> in the Projects dialog opens Fritzing <code>.fzz</code> files.</li>
      </ul>
      <h3 style="margin-top:18px">Use with Claude Code &amp; other agents</h3>
      <p style="font-size:12.5px;color:var(--text-2)">Benchtop has an MCP server so AI agents can build and edit circuits — you watch the changes appear live here.</p>
      <pre class="cmd">claude mcp add benchtop -s user -- node ${esc(location.pathname === '/' ? '~/Benchtop' : '~/Benchtop')}/mcp/mcp.js</pre>
      <p style="font-size:12px;color:var(--text-2)">Or from any shell: <code>benchtop describe</code>, <code>benchtop add led</code>, <code>benchtop connect R1.2 LED1.anode</code> — see <code>~/Benchtop/AGENTS.md</code>.</p>
    </div>
    <div>
      <h3>Keyboard shortcuts</h3>
      <table>
        <tr><td>Switch view</td><td>${k('1 2 3 4')}</td></tr>
        <tr><td>Undo / Redo</td><td>${k('⌘Z')} ${k('⇧⌘Z')}</td></tr>
        <tr><td>Delete selection</td><td>${k('⌫')}</td></tr>
        <tr><td>Rotate</td><td>${k('R')} / ${k('⇧R')}</td></tr>
        <tr><td>Duplicate</td><td>${k('⌘D')}</td></tr>
        <tr><td>Copy / Paste</td><td>${k('⌘C')} ${k('⌘V')}</td></tr>
        <tr><td>Select all</td><td>${k('⌘A')}</td></tr>
        <tr><td>Move selection</td><td>${k('←')} ${k('→')} ${k('↑')} ${k('↓')}</td></tr>
        <tr><td>Pan</td><td>${k('Space')} + drag, or scroll</td></tr>
        <tr><td>Zoom</td><td>pinch, ${k('⌘')}+scroll, ${k('+')} ${k('−')}</td></tr>
        <tr><td>Fit to window</td><td>${k('F')}</td></tr>
        <tr><td>Simulate on/off</td><td>${k('⌘↩')}</td></tr>
        <tr><td>Check circuit</td><td>${k('⌘K')}</td></tr>
        <tr><td>Add a note</td><td>${k('N')}</td></tr>
        <tr><td>Find a part</td><td>${k('/')}</td></tr>
        <tr><td>Move a part by its pin</td><td>${k('⌥')} + drag pin</td></tr>
        <tr><td>Branch a wire</td><td>${k('⌥')} + drag wire</td></tr>
      </table>
    </div></div>`, { wide: true });
}

// Printable page for the current view (used by Export → Print / save as PDF and the self-test).
export async function printableHTML(view) {
  const v = view || (['bb', 'sch', 'pcb'].includes(S.view) ? S.view : 'bb');
  const svg = await (await fetch(`/api/projects/${encodeURIComponent(S.id)}/export/${v}.svg`)).text();
  return `<!doctype html><title>${esc(S.doc.name)}</title><style>@page{margin:12mm}body{margin:0}svg{width:100%;height:auto}</style>${svg}`;
}
