// Client state + sync with the Benchtop server (optimistic edits, live updates over SSE).
import { applyOps } from '/core/model.js';
import { registerCustom, getDef } from '/core/library.js';
import { computeNets, ratsnest } from '/core/netlist.js';
import { simulate, Transient } from '/core/sim.js';
import { uid, clone } from '/core/util.js';

export const S = {
  id: null, rev: 0, doc: null,
  view: localStorage.getItem('bt.view') || 'bb',
  sel: { parts: new Set(), wires: new Set(), notes: new Set() },
  sim: { on: false, result: null, tr: null, runner: null, serial: [], sketchError: null },
  nc: null, rats: { bb: [], sch: [], pcb: [] },
  clientId: uid('c'),
  canUndo: false, canRedo: false,
  pcbLayer: 'top',
  projects: [],
};

const handlers = {};
export const bus = {
  on(ev, fn) { (handlers[ev] ||= []).push(fn); },
  emit(ev, ...a) { for (const f of handlers[ev] || []) f(...a); },
};

export async function api(path, opts = {}) {
  const init = { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: {} };
  if (opts.body) { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  const r = await fetch('/api/' + path, init);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data;
}

export function recompute() {
  if (!S.doc) return;
  S.nc = computeNets(S.doc);
  for (const v of ['bb', 'sch', 'pcb']) S.rats[v] = ratsnest(S.doc, v, S.nc);
  if (!S.sim.on) { S.sim.result = null; S.sim.tr = null; return; }
  const runner = S.sim.runner;
  const io = (pid) => (runner?.running && runner.mcu?.id === pid ? runner.io : null);
  const tr = new Transient(S.doc, S.nc, { prev: S.sim.tr || undefined, io });
  if (tr.c.dynamic || runner?.running) {
    if (!S.sim.tr) tr.step(0.001);
    else tr.step(1e-4);
    S.sim.tr = tr;
    S.sim.result = tr.results();
  } else {
    S.sim.tr = tr;
    S.sim.result = simulate(S.doc, S.nc, { io });
  }
}

export function setDoc(doc, rev, { silent } = {}) {
  for (const spec of Object.values(doc.customParts || {})) {
    const cur = getDef(spec.type);
    if (!cur || (cur.custom && JSON.stringify(cur.spec) !== JSON.stringify(spec))) { try { registerCustom(spec); } catch { /* ignore */ } }
  }
  S.doc = doc; if (rev != null) S.rev = rev;
  // drop selections that no longer exist
  for (const k of ['parts', 'wires', 'notes']) for (const id of [...S.sel[k]]) if (!doc[k][id]) S.sel[k].delete(id);
  recompute();
  if (!silent) bus.emit('doc');
}

export async function load(id) {
  const r = await api('projects/' + encodeURIComponent(id));
  S.id = r.id; S.canUndo = r.canUndo; S.canRedo = r.canRedo;
  S.sel.parts.clear(); S.sel.wires.clear(); S.sel.notes.clear();
  setDoc(r.doc, r.rev);
  bus.emit('project');
  bus.emit('fit');
  api('focus', { body: { id: r.id } }).catch(() => {});
}

let pending = Promise.resolve();
// Apply locally right away, then persist on the server (which also broadcasts to other clients/agents).
export function commit(ops, label) {
  if (!ops.length || !S.doc) return;
  // give new objects stable ids so the server and this client agree
  for (const o of ops) if ((o.op === 'addPart' || o.op === 'addWire' || o.op === 'addNote') && !o.id) o.id = uid(o.op === 'addPart' ? 'p' : o.op === 'addWire' ? 'w' : 'n');
  let res;
  try { res = applyOps(S.doc, ops); }
  catch (e) { bus.emit('toast', e.message, 'err'); return; }
  S.canUndo = true; S.canRedo = false;
  setDoc(res.doc);
  const id = S.id;
  pending = pending.then(() => api(`projects/${encodeURIComponent(id)}/ops`, { body: { ops, clientId: S.clientId, label, source: 'ui' } }))
    .then(r => { if (S.id === id) S.rev = r.rev; })
    .catch(async e => { bus.emit('toast', 'Could not save: ' + e.message, 'err'); if (S.id === id) await load(id); });
  return res.results;
}

export async function undo() { await pending; const r = await api(`projects/${S.id}/undo`, { body: { clientId: S.clientId } }); if (!r.undone) bus.emit('toast', 'Nothing to undo'); }
export async function redo() { await pending; const r = await api(`projects/${S.id}/redo`, { body: { clientId: S.clientId } }); if (!r.redone) bus.emit('toast', 'Nothing to redo'); }

export function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('doc', (e) => {
    const d = JSON.parse(e.data);
    if (d.id !== S.id) { if (d.source !== 'ui') bus.emit('projects-changed'); return; }
    if (d.clientId === S.clientId && !/^(Undo|Redo)/.test(d.label || '')) { S.rev = Math.max(S.rev, d.rev); return; }
    S.canUndo = true;
    if (bus.dragging) { bus.deferred = d; return; }
    const before = S.doc;
    setDoc(d.doc, d.rev);
    if (d.source && d.source !== 'ui') bus.emit('agent-edit', d, before);
  });
  es.addEventListener('focus', (e) => {
    const d = JSON.parse(e.data);
    if (d.id && d.id !== S.id && d.source && d.source !== 'ui') { load(d.id).then(() => bus.emit('toast', `🤖 Agent opened “${S.doc.name}”`, 'agent')); }
  });
  es.addEventListener('projects', () => bus.emit('projects-changed'));
  es.addEventListener('parts', () => loadCustomParts());
  es.addEventListener('hello', () => bus.emit('connected'));
  es.onerror = () => bus.emit('disconnected');
  return es;
}

export function flushDeferred() {
  const d = bus.deferred;
  bus.deferred = null;
  if (d && d.id === S.id) { setDoc(d.doc, d.rev); if (d.source !== 'ui') bus.emit('agent-edit', d); }
}

export function selection() {
  return { parts: [...S.sel.parts], wires: [...S.sel.wires], notes: [...S.sel.notes] };
}
export function clearSel() { S.sel.parts.clear(); S.sel.wires.clear(); S.sel.notes.clear(); }
export function selectOnly(kind, id) { clearSel(); if (id) S.sel[kind].add(id); bus.emit('selection'); }
export { clone };

export async function loadCustomParts() {
  try { for (const spec of await api('custom-parts')) { try { registerCustom(spec); } catch { /* ignore */ } } } catch { /* offline */ }
  bus.emit('parts-changed');
}
