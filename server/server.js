#!/usr/bin/env node
// Benchtop local server: serves the app, stores projects, applies edit ops (UI + agents share one
// history), pushes live updates over Server-Sent Events and runs exports / Arduino uploads.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { newDoc, applyOps, migrate } from '../core/model.js';
import { LIB, describeDef, searchLibrary, getDef, registerCustom } from '../core/library.js';
import { normalizeSpec } from '../core/custom.js';
import { computeNets, netlistJSON, routingStatus } from '../core/netlist.js';
import { simulate } from '../core/sim.js';
import { checkCircuit, bomCSV, bom, spice, describe, breadboardMap, breadboardShorts } from '../core/check.js';
import { renderView, partPreviewSVG } from '../core/render.js';
import { autoroute, arrangeSchematic, rerouteWires } from '../core/autoroute.js';
import { placeOnBreadboardOps, connectOps, bendLegOps } from '../core/agent.js';
import { TEMPLATES, buildTemplate } from '../core/templates.js';
import { gerberZip } from '../core/gerber.js';
import { importFritzing } from '../core/fritzing.js';
import { searchFritzing, fritzingSpec, fritzingThumb, fritzingAvailable } from '../core/fzparts.js';
import { slug, VIEWS, clone } from '../core/util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.BENCHTOP_PORT || 47820);
const DATA = process.env.BENCHTOP_DATA || path.join(os.homedir(), 'Documents', 'Benchtop');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
fs.mkdirSync(DATA, { recursive: true });

// ───────────────────────── project store ─────────────────────────
const projects = new Map(); // id → {id, file, doc, rev, undo, redo, timer}
const STATE_FILE = path.join(DATA, '.benchtop-state.json');
let state = { current: null };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch { /* first run */ }
const saveState = () => fs.writeFile(STATE_FILE, JSON.stringify(state), () => {});

const fileFor = id => path.join(DATA, id + '.benchtop.json');

// ───────── user parts library (parts editor) ─────────
const PARTS_FILE = path.join(DATA, 'my-parts.json');
let myParts = {};
try { myParts = JSON.parse(fs.readFileSync(PARTS_FILE, 'utf8')); } catch { /* none yet */ }
for (const spec of Object.values(myParts)) { try { registerCustom(spec); } catch (e) { console.error('bad custom part', e.message); } }
const saveParts = () => fs.writeFileSync(PARTS_FILE, JSON.stringify(myParts, null, 1));

function loadProject(id) {
  if (projects.has(id)) return projects.get(id);
  const file = fileFor(id);
  if (!/^[\w.-]+$/.test(id) || !fs.existsSync(file)) return null;
  const doc = migrate(JSON.parse(fs.readFileSync(file, 'utf8')));
  const p = { id, file, doc, rev: 1, undo: [], redo: [], timer: null };
  projects.set(id, p);
  return p;
}

function saveSoon(p) {
  clearTimeout(p.timer);
  p.timer = setTimeout(() => saveNow(p), 250);
}
function saveNow(p) {
  clearTimeout(p.timer);
  const tmp = p.file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(p.doc, null, 1));
  fs.renameSync(tmp, p.file);
}

function listProjects() {
  const out = [];
  for (const f of fs.readdirSync(DATA)) {
    if (!f.endsWith('.benchtop.json')) continue;
    const id = f.slice(0, -'.benchtop.json'.length);
    try {
      const p = projects.get(id);
      const doc = p ? p.doc : JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
      out.push({ id, name: doc.name, modified: doc.modified, parts: Object.keys(doc.parts || {}).length, wires: Object.keys(doc.wires || {}).length });
    } catch { /* skip corrupt */ }
  }
  return out.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
}

function uniqueId(name) {
  const base = slug(name);
  let id = base, i = 2;
  while (fs.existsSync(fileFor(id)) || projects.has(id)) id = `${base}-${i++}`;
  return id;
}

function createProject(name, template, doc) {
  const d = doc ? migrate(clone(doc)) : buildTemplate(template, name);
  if (name) d.name = name;
  d.created = d.modified = new Date().toISOString();
  const id = uniqueId(d.name);
  const p = { id, file: fileFor(id), doc: d, rev: 1, undo: [], redo: [], timer: null };
  projects.set(id, p);
  saveNow(p);
  broadcast('projects', {});
  return p;
}

function getProject(ref) {
  const id = ref === 'current' || !ref ? state.current : ref;
  let p = id && loadProject(id);
  if (!p && ref && ref !== 'current') {
    const r = String(ref).toLowerCase();
    const hit = listProjects().find(x => x.name.toLowerCase() === r) || listProjects().find(x => x.name.toLowerCase().includes(r));
    if (hit) p = loadProject(hit.id);
  }
  if (!p) throw httpError(404, ref && ref !== 'current' ? `No project "${ref}"` : 'No project is open. Create one with create_project or open one in the app.');
  return p;
}

function commit(p, ops, meta = {}) {
  const { doc, results } = applyOps(p.doc, ops);
  p.undo.push({ doc: p.doc, label: meta.label || describeOps(ops) });
  if (p.undo.length > 300) p.undo.shift();
  p.redo = [];
  p.doc = doc;
  p.rev++;
  saveSoon(p);
  broadcast('doc', { id: p.id, rev: p.rev, doc: p.doc, source: meta.source || 'ui', clientId: meta.clientId || null, label: meta.label || describeOps(ops) });
  return results;
}

function describeOps(ops) {
  if (ops.length === 1) {
    const o = ops[0];
    switch (o.op) {
      case 'addPart': return `Add ${getDef(o.type)?.title || o.type}`;
      case 'removePart': return 'Delete part';
      case 'movePart': return 'Move part';
      case 'addWire': return 'Add wire';
      case 'removeWire': return 'Delete wire';
      case 'updatePart': return 'Edit part';
      case 'updateWire': return 'Edit wire';
      case 'setCode': return 'Edit code';
      default: return o.op;
    }
  }
  const adds = ops.filter(o => o.op === 'addPart').length, wires = ops.filter(o => o.op === 'addWire').length;
  if (adds || wires) return [adds && `${adds} part${adds > 1 ? 's' : ''}`, wires && `${wires} wire${wires > 1 ? 's' : ''}`].filter(Boolean).join(' + ');
  return `${ops.length} changes`;
}

function undo(p, meta = {}) {
  const u = p.undo.pop();
  if (!u) return false;
  p.redo.push({ doc: p.doc, label: u.label });
  p.doc = u.doc; p.rev++;
  saveSoon(p);
  broadcast('doc', { id: p.id, rev: p.rev, doc: p.doc, source: meta.source || 'ui', clientId: meta.clientId, label: 'Undo ' + u.label });
  return u.label;
}
function redo(p, meta = {}) {
  const r = p.redo.pop();
  if (!r) return false;
  p.undo.push({ doc: p.doc, label: r.label });
  p.doc = r.doc; p.rev++;
  saveSoon(p);
  broadcast('doc', { id: p.id, rev: p.rev, doc: p.doc, source: meta.source || 'ui', clientId: meta.clientId, label: 'Redo ' + r.label });
  return r.label;
}

function focus(id, source = 'ui') {
  state.current = id;
  saveState();
  broadcast('focus', { id, source });
}

// ───────────────────────── SSE ─────────────────────────
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();

// ───────────────────────── helpers ─────────────────────────
function httpError(status, msg) { const e = new Error(msg); e.status = status; return e; }

async function readBody(req, limit = 60e6) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw httpError(413, 'Body too large'); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8');
  if (!s) return {};
  try { return JSON.parse(s); } catch { throw httpError(400, 'Invalid JSON body'); }
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...extra });
  res.end(buf);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/web/index.html' : urlPath;
  if (!rel.startsWith('/web/') && !rel.startsWith('/core/')) return false;
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep)) return false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  const data = fs.readFileSync(file);
  send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  return true;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 180000, maxBuffer: 20e6, ...opts }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

const ARDUINO_CLI = ['/opt/homebrew/bin/arduino-cli', '/usr/local/bin/arduino-cli', path.join(os.homedir(), 'bin/arduino-cli')].find(f => fs.existsSync(f)) || 'arduino-cli';

async function svgToPng(svg, maxSize = 1600) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'benchtop-'));
  try {
    // qlmanage renders a square thumbnail; pad the SVG to a square, then crop with sips.
    const m = svg.match(/viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/);
    let [x, y, w, h] = m ? m.slice(1).map(Number) : [0, 0, 100, 100];
    const S = Math.max(w, h);
    const sq = svg.replace(/viewBox="[^"]+" width="\d+" height="\d+"/, `viewBox="${x - (S - w) / 2} ${y - (S - h) / 2} ${S} ${S}" width="${maxSize}" height="${maxSize}"`);
    const f = path.join(dir, 'view.svg');
    await fsp.writeFile(f, sq);
    const r = await run('/usr/bin/qlmanage', ['-t', '-s', String(maxSize), '-o', dir, f], { timeout: 30000 });
    const png = f + '.png';
    if (!fs.existsSync(png)) throw new Error('PNG render failed: ' + r.stderr.slice(0, 200));
    const cw = Math.round(maxSize * w / S), ch = Math.round(maxSize * h / S);
    await run('/usr/bin/sips', ['-c', String(ch), String(cw), png], { timeout: 30000 });
    return await fsp.readFile(png);
  } finally {
    fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function viewSVG(p, view, q) {
  if (!VIEWS.includes(view)) throw httpError(400, 'view must be bb, sch or pcb');
  const nc = computeNets(p.doc);
  const sim = q.get('sim') === '1' || q.get('sim') === 'true' ? simulate(p.doc, nc) : null;
  const rs = routingStatus(p.doc, nc);
  return renderView(p.doc, view, { sim, ratsnest: rs[view].lines, scale: Number(q.get('scale')) || 3, grid: q.get('grid') === '1', title: q.get('title') === '0' ? '' : `${p.doc.name} — ${{ bb: 'Breadboard', sch: 'Schematic', pcb: 'PCB' }[view]}` });
}

// ───────────────────────── Arduino ─────────────────────────
async function arduinoCompile(p, fqbn, upload, port) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'benchtop-sketch-'));
  const name = 'sketch';
  const sk = path.join(dir, name);
  await fsp.mkdir(sk);
  await fsp.writeFile(path.join(sk, name + '.ino'), p.doc.code.text || '');
  const board = fqbn || p.doc.code.fqbn || guessFqbn(p.doc) || 'arduino:avr:uno';
  const args = ['compile', '--fqbn', board, '--no-color'];
  if (upload) { if (!port) throw httpError(400, 'Choose a port to upload to'); args.push('--upload', '--port', port); }
  args.push(sk);
  const r = await run(ARDUINO_CLI, args, { timeout: 300000 });
  fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  return { ok: r.code === 0, fqbn: board, output: (r.stdout + '\n' + r.stderr).replaceAll(sk, name).trim() };
}

function guessFqbn(doc) {
  for (const p of Object.values(doc.parts)) { const b = getDef(p.type)?.board; if (b?.fqbn) return b.fqbn; }
  return null;
}

// ───────────────────────── routes ─────────────────────────
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after 'api'
  const q = url.searchParams;
  const M = req.method;
  const body = (M === 'POST' || M === 'PUT' || M === 'PATCH') ? await readBody(req) : {};
  const meta = { source: body.source || req.headers['x-benchtop-source'] || 'ui', clientId: body.clientId || null, label: body.label };

  if (parts[0] === 'health') return send(res, 200, { ok: true, app: 'benchtop', version: VERSION, data: DATA, current: state.current, pid: process.pid });

  if (parts[0] === 'events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ current: state.current, version: VERSION })}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (parts[0] === 'library') {
    if (parts[1]) {
      const def = LIB[parts[1]];
      if (!def) throw httpError(404, `Unknown part type "${parts[1]}"`);
      return send(res, 200, { ...describeDef(def, true), previews: Object.fromEntries(def.views.map(v => [v, partPreviewSVG(def.type, v, 160)])) });
    }
    const list = searchLibrary(q.get('q') || '');
    return send(res, 200, list.map(d => describeDef(d, q.get('pins') === '1')));
  }

  if (parts[0] === 'custom-parts') {
    if (M === 'GET') return send(res, 200, Object.values(myParts));
    if (M === 'POST') {
      const spec = normalizeSpec(body.spec || body);
      if (LIB[spec.type] && !LIB[spec.type].custom) throw httpError(400, `"${spec.type}" is a built-in part type — choose another name`);
      registerCustom(spec);
      myParts[spec.type] = spec; saveParts();
      broadcast('parts', { type: spec.type });
      let rev;
      if (body.project) { const p = getProject(body.project); commit(p, [{ op: 'defineType', spec }], { ...meta, label: `Define part ${spec.title}` }); rev = p.rev; }
      const def = LIB[spec.type];
      return send(res, 200, { type: spec.type, title: def.title, pins: def.pins.map(p => `${p.id} (${p.name})`), rev });
    }
    if (M === 'DELETE' && parts[1]) { delete myParts[decodeURIComponent(parts[1])]; saveParts(); broadcast('parts', {}); return send(res, 200, { ok: true }); }
  }

  if (parts[0] === 'fritzing-parts') {
    if (!fritzingAvailable()) return send(res, 200, { available: false, parts: [] });
    if (parts[1] === 'thumb') { const svg = fritzingThumb(q.get('id')); if (!svg) throw httpError(404, 'no artwork'); return send(res, 200, svg, 'image/svg+xml', { 'Cache-Control': 'max-age=86400' }); }
    if (parts[1] === 'define' && M === 'POST') {
      const spec = fritzingSpec(body.moduleId);
      registerCustom(spec);
      let rev;
      if (body.project) { const p = getProject(body.project); commit(p, [{ op: 'defineType', spec }], { ...meta, label: `Use Fritzing part ${spec.title}` }); rev = p.rev; }
      return send(res, 200, { type: spec.type, title: spec.title, pins: spec.pins.map(p => `${p.id} (${p.name})`), views: Object.keys(spec.views), spec: body.withSpec ? spec : undefined, rev });
    }
    return send(res, 200, { available: true, parts: searchFritzing(q.get('q') || '', Number(q.get('limit')) || 60) });
  }

  if (parts[0] === 'templates') return send(res, 200, Object.entries(TEMPLATES).map(([id, t]) => ({ id, title: t.title, description: t.description })));

  if (parts[0] === 'current') return send(res, 200, { id: state.current });
  if (parts[0] === 'focus' && M === 'POST') { const p = getProject(body.id); focus(p.id, meta.source); return send(res, 200, { id: p.id }); }

  if (parts[0] === 'import-fritzing' && M === 'POST') {
    let buf, name = body.name || 'sketch.fzz';
    if (body.path) { const f = path.resolve(String(body.path).replace(/^~/, os.homedir())); buf = fs.readFileSync(f); name = path.basename(f); }
    else if (body.data) buf = Buffer.from(String(body.data), 'base64');
    else throw httpError(400, 'Send {path} or {data (base64), name}');
    const { doc, report } = importFritzing(buf, name);
    const p = createProject(body.projectName || doc.name, null, doc);
    if (body.focus !== false) focus(p.id, meta.source);
    return send(res, 200, { id: p.id, name: p.doc.name, report });
  }

  if (parts[0] === 'import' && M === 'POST') {
    const doc = body.doc || body;
    if (!doc.parts) throw httpError(400, 'Not a Benchtop project');
    const p = createProject(body.name || doc.name || 'Imported circuit', null, doc);
    if (body.focus !== false) focus(p.id, meta.source);
    return send(res, 200, { id: p.id, name: p.doc.name });
  }

  if (parts[0] === 'arduino' && parts[1] === 'ports') {
    const r = await run(ARDUINO_CLI, ['board', 'list', '--format', 'json'], { timeout: 20000 });
    let ports = [];
    try {
      const j = JSON.parse(r.stdout);
      ports = (j.detected_ports || j || []).map(x => ({ address: x.port?.address, label: x.port?.label || x.port?.address, protocol: x.port?.protocol, board: x.matching_boards?.[0]?.name || null, fqbn: x.matching_boards?.[0]?.fqbn || null })).filter(x => x.address && x.protocol === 'serial');
    } catch { /* cli missing */ }
    return send(res, 200, { ports, cli: r.code === 0 });
  }

  if (parts[0] !== 'projects') throw httpError(404, 'Unknown endpoint');

  if (!parts[1]) {
    if (M === 'GET') return send(res, 200, { current: state.current, projects: listProjects() });
    if (M === 'POST') {
      const p = createProject(body.name || 'Untitled circuit', body.template || null);
      if (body.focus !== false) focus(p.id, meta.source);
      return send(res, 200, { id: p.id, name: p.doc.name, rev: p.rev });
    }
  }

  const p = getProject(decodeURIComponent(parts[1]));
  const action = parts[2] || '';

  if (!action) {
    if (M === 'GET') return send(res, 200, { id: p.id, rev: p.rev, doc: p.doc, canUndo: p.undo.length > 0, canRedo: p.redo.length > 0 });
    if (M === 'DELETE') {
      saveNow(p);
      const trash = path.join(DATA, '.trash');
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(p.file, path.join(trash, `${p.id}-${Date.now()}.benchtop.json`));
      projects.delete(p.id);
      if (state.current === p.id) { state.current = listProjects()[0]?.id || null; saveState(); broadcast('focus', { id: state.current }); }
      broadcast('projects', {});
      return send(res, 200, { deleted: p.id });
    }
  }

  switch (action) {
    case 'ops': {
      if (!Array.isArray(body.ops)) throw httpError(400, 'Body must be {ops:[...]}');
      if (body.baseRev && body.baseRev !== p.rev && body.strict) throw httpError(409, 'Project changed; reload');
      const results = commit(p, body.ops, meta);
      if (meta.source !== 'ui' && state.current !== p.id) focus(p.id, meta.source);
      return send(res, 200, { rev: p.rev, results });
    }
    case 'undo': { const l = undo(p, meta); return send(res, 200, { rev: p.rev, undone: l || null }); }
    case 'redo': { const l = redo(p, meta); return send(res, 200, { rev: p.rev, redone: l || null }); }
    case 'duplicate': {
      const np = createProject(body.name || p.doc.name + ' copy', null, p.doc);
      if (body.focus !== false) focus(np.id, meta.source);
      return send(res, 200, { id: np.id, name: np.doc.name });
    }
    case 'describe': return send(res, 200, describe(p.doc, { positions: q.get('positions') !== '0' }));
    case 'netlist': return send(res, 200, netlistJSON(p.doc));
    case 'breadboard': return send(res, 200, breadboardMap(p.doc) || {});
    case 'check': {
      const c = checkCircuit(p.doc);
      return send(res, 200, { issues: c.issues, routing: c.routing });
    }
    case 'simulate': {
      const s = simulate(p.doc);
      const out = { converged: s.ok, warnings: s.warnings, nets: Object.fromEntries(Object.entries(s.nets).map(([k, v]) => [k, v == null ? 'floating' : +v.toFixed(3)])), parts: {} };
      for (const part of Object.values(p.doc.parts)) {
        const r = s.parts[part.id];
        if (!r || (!r.state && !Object.keys(r.i).length)) continue;
        out.parts[part.label] = { ...(r.state ? { state: r.state } : {}), ...(Object.keys(r.i).length ? { currents: Object.fromEntries(Object.entries(r.i).map(([k, v]) => [k, +v.toExponential(3)])) } : {}) };
      }
      return send(res, 200, out);
    }
    case 'bom': return send(res, 200, bom(p.doc));
    case 'autoroute': {
      const view = body.view || q.get('view') || 'sch';
      const r = autoroute(p.doc, view, body);
      if (r.ops.length) commit(p, r.ops, { ...meta, label: `Autoroute ${view}` });
      return send(res, 200, { rev: p.rev, routed: r.routed, failed: r.failed });
    }
    case 'arrange': {
      const ops = arrangeSchematic(p.doc);
      const moved = applyOps(p.doc, ops).doc;
      const rr = rerouteWires(moved, 'sch');
      commit(p, [...ops, ...rr.ops], { ...meta, label: 'Arrange schematic' });
      return send(res, 200, { rev: p.rev, rerouted: rr.routed, failed: rr.failed });
    }
    case 'tidy': {
      const view = body.view || 'sch';
      const rr = rerouteWires(p.doc, view);
      if (rr.ops.length) commit(p, rr.ops, { ...meta, label: `Tidy ${view} wires` });
      return send(res, 200, { rev: p.rev, rerouted: rr.routed, failed: rr.failed });
    }
    case 'place': {
      const ops = placeOnBreadboardOps(p.doc, body.part, body.hole, body);
      const results = commit(p, ops, { ...meta, label: `Place ${body.part} at ${body.hole}` });
      const lbl = p.doc.parts[results[0].id]?.label;
      const pins = breadboardMap(p.doc)?.[lbl] || {};
      const total = (await import('../core/library.js')).pinsOf(p.doc.parts[results[0].id].type, p.doc.parts[results[0].id].props).length;
      const warnings = breadboardShorts(p.doc, lbl).map(w => w.msg);
      if (Object.keys(pins).length < total) warnings.push(`${total - Object.keys(pins).length} of ${total} pins are not in a breadboard hole.`);
      return send(res, 200, { rev: p.rev, results, pins, ...(warnings.length ? { warnings } : {}) });
    }
    case 'bend': {
      const ops = bendLegOps(p.doc, body.part, body.pin, body.to);
      commit(p, ops, { ...meta, label: `Bend ${body.part}.${body.pin} → ${body.to}` });
      const lbl = p.doc.parts[ops[0].id]?.label;
      return send(res, 200, { rev: p.rev, pins: breadboardMap(p.doc)?.[lbl] || {}, warnings: breadboardShorts(p.doc, lbl).map(w => w.msg) });
    }
    case 'connect': {
      const ops = connectOps(p.doc, body.from, body.to, body);
      const results = commit(p, ops, { ...meta, label: `Wire ${body.from} → ${body.to}` });
      return send(res, 200, { rev: p.rev, results });
    }
    case 'render': {
      const view = q.get('view') || 'bb';
      const svg = viewSVG(p, view, q);
      if (q.get('format') === 'svg') return send(res, 200, svg, 'image/svg+xml');
      return send(res, 200, await svgToPng(svg, Number(q.get('size')) || 1600), 'image/png');
    }
    case 'export': {
      const file = parts[3] || '';
      const base = slug(p.doc.name);
      const dl = (name) => ({ 'Content-Disposition': `attachment; filename="${name}"` });
      const m = file.match(/^(bb|sch|pcb)\.(svg|png)$/);
      if (m) {
        const svg = viewSVG(p, m[1], q);
        if (m[2] === 'svg') return send(res, 200, svg, 'image/svg+xml', dl(`${base}-${m[1]}.svg`));
        return send(res, 200, await svgToPng(svg, Number(q.get('size')) || 2400), 'image/png', dl(`${base}-${m[1]}.png`));
      }
      if (file === 'bom.csv') return send(res, 200, bomCSV(p.doc), 'text/csv; charset=utf-8', dl(`${base}-bom.csv`));
      if (file === 'netlist.json') return send(res, 200, JSON.stringify(netlistJSON(p.doc), null, 2), 'application/json', dl(`${base}-netlist.json`));
      if (file === 'spice.cir') return send(res, 200, spice(p.doc), 'text/plain; charset=utf-8', dl(`${base}.cir`));
      if (file === 'sketch.ino') return send(res, 200, p.doc.code.text || '', 'text/plain; charset=utf-8', dl(`${base}.ino`));
      if (file === 'project.json') return send(res, 200, JSON.stringify(p.doc, null, 1), 'application/json', dl(`${base}.benchtop.json`));
      if (file === 'gerber.zip') return send(res, 200, gerberZip(p.doc, base), 'application/zip', dl(`${base}-gerber.zip`));
      throw httpError(404, 'Unknown export. Try bb.svg, sch.png, pcb.svg, bom.csv, netlist.json, spice.cir, sketch.ino, project.json, gerber.zip');
    }
    case 'compile': return send(res, 200, await arduinoCompile(p, body.fqbn, false));
    case 'upload': return send(res, 200, await arduinoCompile(p, body.fqbn, true, body.port));
  }
  throw httpError(404, 'Unknown endpoint');
}

function hostOk(req) {
  const h = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(h)) return false;
  const o = req.headers.origin;
  if (o && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o) && o !== 'null') return false;
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    if (!hostOk(req)) return send(res, 403, { error: 'Forbidden host' });
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method === 'GET' && serveStatic(req, res, url.pathname)) return;
    send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message });
    else res.end();
  }
});

// ensure there's always something to open
if (!listProjects().length) { const p = createProject('Blink an LED', 'blink'); state.current = p.id; saveState(); }
if (!state.current || !fs.existsSync(fileFor(state.current))) { state.current = listProjects()[0]?.id || null; saveState(); }

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error(`Benchtop is already running on http://localhost:${PORT}`); process.exit(3); }
  throw e;
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Benchtop ${VERSION} running at http://localhost:${PORT}  (projects in ${DATA})`);
  if (process.argv.includes('--open')) spawn('open', [`http://localhost:${PORT}`], { detached: true, stdio: 'ignore' }).unref();
});

const flushAll = () => { for (const p of projects.values()) if (p.timer) saveNow(p); };
process.on('SIGINT', () => { flushAll(); process.exit(0); });
process.on('SIGTERM', () => { flushAll(); process.exit(0); });
