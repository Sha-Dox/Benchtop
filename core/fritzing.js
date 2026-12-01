// Fritzing (.fzz / .fz) importer — Node only.
// Reads the sketch, resolves every part through Fritzing's own .fzp definitions (installed app, the user's
// Fritzing parts folder and parts embedded in the .fzz), rebuilds the electrical connections (wires, breadboard
// strips, internal buses), maps parts onto Benchtop types (or generates custom parts), and recreates the
// breadboard layout, schematic and PCB.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { newDoc, applyOps, migrate } from './model.js';
import { getDef, pinsOf, LIB } from './library.js';
import { normalizeSpec } from './custom.js';
import { placeOnBreadboardOps } from './agent.js';
import { arrangeSchematic, rerouteWires, autoroute as autorouteBB } from './autoroute.js';
import { layoutPCB } from './templates.js';
import { Builder } from './agent.js';
import { slug } from './util.js';
import { fritzingSpecFromFzp } from './fzparts.js';

// ───────── zip ─────────
export function unzip(buf) {
  const files = {};
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a zip / .fzz file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const data = buf.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    files[name] = method === 0 ? data : method === 8 ? zlib.inflateRawSync(data) : null;
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

// ───────── tiny XML parser ─────────
export function parseXML(s) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  const ent = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d)).replace(/&amp;/g, '&');
  while ((m = re.exec(s))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = ent(a[2] ?? a[3]);
      const node = { tag: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += ent(m[6]);
  }
  return root;
}
const kids = (n, tag) => (n?.children || []).filter(c => !tag || c.tag === tag);
const kid = (n, tag) => (n?.children || []).find(c => c.tag === tag);

// ───────── Fritzing part definitions ─────────
let INDEX = null;
function partDirs() {
  const dirs = [];
  for (const app of ['/Applications/Fritzing.app/Contents/Resources/fritzing-parts', path.join(os.homedir(), 'Applications/Fritzing.app/Contents/Resources/fritzing-parts')]) {
    for (const sub of ['core', 'contrib', 'obsolete', 'user']) dirs.push(path.join(app, sub));
  }
  const docs = path.join(os.homedir(), 'Documents', 'Fritzing', 'parts');
  for (const sub of ['user', 'contrib', 'core', 'obsolete']) dirs.push(path.join(docs, sub));
  return dirs.filter(d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}
function fzpIndex() {
  if (INDEX) return INDEX;
  INDEX = new Map();
  for (const dir of partDirs()) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.fzp')) continue;
      const file = path.join(dir, f);
      let head;
      try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(3000); const n = fs.readSync(fd, b, 0, 3000, 0); fs.closeSync(fd); head = b.slice(0, n).toString('utf8'); } catch { continue; }
      const m = head.match(/moduleId\s*=\s*"([^"]+)"/);
      if (m && !INDEX.has(m[1])) INDEX.set(m[1], file);
      if (!INDEX.has('file:' + f)) INDEX.set('file:' + f, file);
    }
  }
  return INDEX;
}

function parseFzp(xml) {
  const root = kids(parseXML(xml)).find(n => n.tag === 'module');
  if (!root) return null;
  const props = {};
  for (const p of kids(kid(root, 'properties'), 'property')) props[(p.attrs.name || '').toLowerCase()] = p.text.trim();
  const connectors = kids(kid(root, 'connectors'), 'connector').map(c => ({ id: c.attrs.id, name: c.attrs.name || c.attrs.id, desc: (kid(c, 'description')?.text || '').trim() }));
  const buses = kids(kid(root, 'buses'), 'bus').map(b => kids(b, 'nodeMember').map(n => n.attrs.connectorId));
  return { moduleId: root.attrs.moduleId, title: (kid(root, 'title')?.text || '').trim(), props, connectors, buses };
}

// ───────── mapping onto Benchtop parts ─────────
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9+-]/g, '');
function firstToken(s) { return String(s || '').split(/[\s/(,]+/)[0]; }

function chooseType(fzp, inst) {
  const fam = (fzp.props.family || '').toLowerCase(), title = (fzp.title + ' ' + fzp.moduleId).toLowerCase();
  const n = fzp.connectors.length;
  if (/breadboard/.test(fam) || /breadboard/.test(fzp.moduleId.toLowerCase())) return n >= 700 ? 'breadboard' : n >= 300 ? 'breadboard-half' : 'breadboard-mini';
  if (fzp.moduleId === 'WireModuleID' || /^(logo|text|schematic frame|ruler)/.test(fam) || /logo|ruler|frame/i.test(fzp.moduleId)) return null;
  if (/pcb|plain vanilla/.test(fam) && /board/.test(title) && n === 0) return 'pcb-board';
  if (/ground/.test(title) && n === 1) return 'ground';
  if (/power label|dc power|power symbol|vcc/.test(title) && n === 1) return 'power-label';
  if (/net label/.test(title + fam) && n === 1) return 'net-label';
  if (/arduino/.test(title)) return /nano/.test(title) ? 'arduino-nano' : /mega/.test(title) ? 'arduino-mega' : /uno/.test(title) ? 'arduino-uno' : null;
  if (/esp32/.test(title)) return 'esp32-devkit';
  if (/pico/.test(title) && /raspberry/.test(title)) return 'pi-pico';
  if (/resistor/.test(fam) && n === 2) return 'resistor';
  if (/potentiometer|trimmer/.test(fam + title) && n === 3) return 'potentiometer';
  if (/photocell|ldr|light dependent/.test(fam + title) && n === 2) return 'photocell';
  if (/rgb/.test(fam + title) && /led/.test(fam + title) && n === 4) return 'rgb-led';
  if (/led/.test(fam) && n === 2) return 'led';
  if (/electrolytic|tantalum/.test(fam + title) && n === 2) return 'electrolytic';
  if (/capacitor/.test(fam) && n === 2) return 'capacitor';
  if (/inductor/.test(fam) && n === 2) return 'inductor';
  if (/crystal/.test(fam) && n === 2) return 'crystal';
  if (/diode/.test(fam) && n === 2) return 'diode';
  if (/battery/.test(fam + title) && n === 2) return /9v/.test(title + JSON.stringify(fzp.props)) ? 'battery-9v' : 'battery-aa';
  if (/(push ?button|tactile)/.test(fam + title) && n === 4) return 'pushbutton';
  if (/(push ?button|tactile|2leadbutton)/.test(fam + title) && n === 2) return 'pushbutton-2';
  if (/switch/.test(fam) && n === 3) return 'slide-switch';
  if (/switch/.test(fam) && n === 2) return 'toggle-switch';
  if (/mosfet|fet/.test(fam + title) && n === 3) return 'mosfet';
  if (/transistor|npn|pnp/.test(fam + title) && n === 3) return 'transistor';
  if (/voltage regulator|78\d\d/.test(fam + title) && n === 3) return 'regulator';
  if (/servo/.test(fam + title) && n === 3) return 'servo';
  if (/buzzer|piezo/.test(fam + title) && n === 2) return 'buzzer';
  if (/speaker/.test(fam + title) && n === 2) return 'speaker';
  if (/motor/.test(fam + title) && n === 2) return 'dc-motor';
  if (/555/.test(title) && n === 8) return 'ic-555';
  if (/74hc595/.test(title)) return 'ic-74hc595';
  if (/l293/.test(title)) return 'ic-l293d';
  if (/lcd/.test(fam + title) && n === 16) return 'lcd-16x2';
  if (/7.?segment/.test(fam + title) && n === 10) return 'seven-segment';
  if (/ultrasonic|hc-sr04/.test(title) && n === 4) return 'hc-sr04';
  if (/multimeter/.test(title)) return 'multimeter';
  if (/oscilloscope/.test(title)) return 'oscilloscope';
  return undefined; // → custom part
}

// fzp connector → Benchtop pin id
function pinMap(type, fzp) {
  const pins = pinsOf(type, {});
  const used = new Set();
  const map = {};
  const two = pins.length === 2 && fzp.connectors.length === 2;
  const ICSP = { miso: 'D12', mosi: 'D11', sck: 'D13' };
  fzp.connectors.forEach((c, i) => {
    const cands = [c.name, firstToken(c.name), c.desc, c.id].map(norm).filter(Boolean);
    let hit = null;
    const ic = /icsp2?\s*(miso|mosi|sck|gnd|5v|reset)/i.exec(c.name);
    if (ic) { const k = ic[1].toLowerCase(); hit = pins.find(p => p.id === (ICSP[k] || (k === 'gnd' ? 'GND1' : k === '5v' ? '5V' : 'RESET'))); if (hit) { map[c.id] = hit.id; return; } }
    if (type === 'transistor' || type === 'mosfet') hit = pins.find(p => cands.some(x => x === norm(p.id) || x === norm(p.name) || x[0] === norm(p.id)));
    if (!hit) hit = pins.find(p => !used.has(p.id) && cands.some(x => x === norm(p.id) || x === norm(p.name)));
    if (!hit) hit = pins.find(p => !used.has(p.id) && cands.some(x => x && (norm(p.id).replace(/\d+$/, '') === x || norm(p.name) === x)));
    if (!hit && /^gnd/.test(cands[1] || '')) hit = pins.find(p => !used.has(p.id) && /^GND/.test(p.id)) || pins.find(p => /^GND/.test(p.id));
    if (!hit && /^reset/.test(cands[1] || '')) hit = pins.find(p => /^(RESET|RST)/.test(p.id));
    if (!hit && /^(5v|vcc)/.test(cands[1] || '')) hit = pins.find(p => p.id === '5V');
    if (!hit && /^(\+|positive|plus)/.test(cands[0] || '')) hit = pins.find(p => ['+', 'anode'].includes(p.id));
    if (!hit && /^(-|negative|minus)/.test(cands[0] || '')) hit = pins.find(p => ['-', 'cathode'].includes(p.id));
    if (!hit && two) hit = pins[i];
    if (!hit && /^\d+$/.test(c.name) && pins.find(p => p.id === c.name)) hit = pins.find(p => p.id === c.name);
    if (!hit && type === 'pushbutton') hit = pins[i];
    if (hit) { map[c.id] = hit.id; if (!/^(5V|GND)/.test(hit.id) || used.has(hit.id) === false) used.add(hit.id); }
  });
  return map;
}

function holeMap(boardType, fzConnectorId) {
  const m = /^pin(\d+)([A-JWXYZ])$/.exec(fzConnectorId);
  if (!m) return null;
  const col = Number(m[1]), row = m[2];
  if (/[A-J]/.test(row)) return row.toLowerCase() + col;
  const pre = { W: 'TP', X: 'TN', Y: 'BP', Z: 'BN' }[row];
  const ids = new Set(pinsOf(boardType, {}).map(p => p.id));
  return ids.has(pre + (col - 1)) ? pre + (col - 1) : ids.has(pre + col) ? pre + col : null;
}

function propsFor(type, inst, fzp) {
  const ip = inst.props, fp = fzp.props;
  const get = k => ip[k] ?? fp[k];
  const out = {};
  if (type === 'resistor' && get('resistance')) { const r = String(get('resistance')).replace(/Ω|ohms?/gi, '').trim(); out.resistance = r + 'Ω'; }
  if (type === 'capacitor' || type === 'electrolytic') { const c = get('capacitance'); if (c) out.capacitance = String(c).replace(/\s/g, '').replace('u', 'µ'); }
  if (type === 'led') { const c = String(get('color') || 'Red').split(/[\s(]/)[0]; const C = c[0]?.toUpperCase() + c.slice(1).toLowerCase(); if (getDef('led').props[0].options.includes(C)) out.color = C; }
  if (type === 'potentiometer' && get('maximum resistance')) out.resistance = String(get('maximum resistance')).replace(/Ω/g, '') + 'Ω';
  if (type === 'power-label') out.net = String(get('voltage') || get('net label') || inst.title || '5V').replace(/\s/g, '').toUpperCase().replace(/^\+/, '') || '5V';
  if (type === 'net-label') out.net = inst.labelText || inst.title || 'NET';
  if (type === 'pcb-board') { const w = parseFloat(ip.width), h = parseFloat(ip.height); if (w) out.width = Math.round(w); if (h) out.height = Math.round(h); }
  return out;
}

// ───────── main ─────────
export function importFritzing(buf, fileName = 'sketch.fzz') {
  let files;
  if (buf.slice(0, 2).toString() === 'PK') files = unzip(buf);
  else files = { [path.basename(fileName).replace(/\.fzz$/, '.fz')]: buf };
  const fzName = Object.keys(files).find(n => n.endsWith('.fz'));
  if (!fzName) throw new Error('No .fz sketch found inside the file');
  const xml = files[fzName].toString('utf8');
  const root = kids(parseXML(xml)).find(n => n.tag === 'module');
  if (!root) throw new Error('Not a Fritzing sketch');
  const embedded = new Map();
  const embeddedSvgs = {};
  for (const [n, data] of Object.entries(files)) {
    const m = /^svg\.(\w+)\.(.+\.svg)$/i.exec(n);
    if (m && data) embeddedSvgs[`${m[1]}/${m[2]}`] = data.toString('utf8');
  }
  for (const [n, data] of Object.entries(files)) if (n.endsWith('.fzp') && data) { const raw = data.toString('utf8'); const f = parseFzp(raw); if (f) { f.raw = raw; embedded.set(f.moduleId, f); } }

  const cache = new Map();
  const getFzp = (moduleId, p) => {
    if (cache.has(moduleId)) return cache.get(moduleId);
    let f = embedded.get(moduleId) || null;
    if (!f) {
      const idx = fzpIndex();
      const file = idx.get(moduleId) || (p && idx.get('file:' + path.basename(p)));
      if (file) try { const raw = fs.readFileSync(file, 'utf8'); f = parseFzp(raw); f.raw = raw; } catch { f = null; }
    }
    cache.set(moduleId, f);
    return f;
  };

  // instances
  const insts = [];
  for (const n of kids(kid(root, 'instances'), 'instance')) {
    const inst = { moduleId: n.attrs.moduleIdRef, index: n.attrs.modelIndex, path: n.attrs.path, title: (kid(n, 'title')?.text || '').trim(), props: {}, views: {} };
    for (const p of kids(n, 'property')) inst.props[(p.attrs.name || '').toLowerCase()] = p.attrs.value ?? p.text;
    for (const v of kids(kid(n, 'views'))) {
      const g = kid(v, 'geometry');
      const conns = kids(kid(v, 'connectors'), 'connector').map(c => ({ id: c.attrs.connectorId, layer: c.attrs.layer, to: kids(kid(c, 'connects'), 'connect').map(t => ({ id: t.attrs.connectorId, index: t.attrs.modelIndex, layer: t.attrs.layer })) }));
      inst.views[v.tag] = { layer: v.attrs.layer, geom: g?.attrs || {}, conns, color: kid(v, 'wireExtras')?.attrs.color };
    }
    inst.labelText = kids(kid(n, 'views')).map(v => kid(v, 'titleGeometry')).find(Boolean)?.attrs?.text;
    insts.push(inst);
  }
  const byIndex = new Map(insts.map(i => [i.index, i]));
  const isWire = i => i.moduleId === 'WireModuleID';
  const ratsnest = i => isWire(i) && Object.values(i.views).some(v => (Number(v.geom.wireFlags) & 16) !== 0);

  // union-find over Fritzing connectors
  const P = new Map();
  const find = a => { if (!P.has(a)) P.set(a, a); while (P.get(a) !== a) { P.set(a, P.get(P.get(a))); a = P.get(a); } return a; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) P.set(ra, rb); };
  for (const i of insts) {
    if (ratsnest(i)) continue;
    for (const v of Object.values(i.views)) for (const c of v.conns) for (const t of c.to) { const o = byIndex.get(t.index); if (o && !ratsnest(o)) union(i.index + ':' + c.id, t.index + ':' + t.id); }
    if (isWire(i)) union(i.index + ':connector0', i.index + ':connector1');
    const f = !isWire(i) && getFzp(i.moduleId, i.path);
    if (f) for (const bus of f.buses) for (let k = 1; k < bus.length; k++) union(i.index + ':' + bus[0], i.index + ':' + bus[k]);
  }

  // build the Benchtop document
  const sketchName = (root.attrs.title || path.basename(fileName).replace(/\.fzz?$/i, '')).trim() || 'Imported sketch';
  const b = new Builder(newDoc(sketchName));
  const report = { parts: 0, mapped: [], customParts: [], skipped: [], unmappedPins: [], breadboard: { placed: 0, loose: 0 }, wires: 0 };
  const partOf = new Map(); // fritzing index → {id, type, pins:{fzConn→pinId}}
  const usedLabels = new Set();
  const customs = new Map();
  for (const i of insts) {
    if (isWire(i)) continue;
    const f = getFzp(i.moduleId, i.path);
    if (!f) { report.skipped.push(`${i.title || i.moduleId} (part definition not found)`); continue; }
    let type = chooseType(f, i);
    if (type === null) continue;
    let map = type ? pinMap(type, f) : null;
    const isBoard = type && getDef(type)?.breadboard;
    if (type && !isBoard && !/^(pcb-board)$/.test(type)) {
      const mappedFrac = f.connectors.length ? Object.keys(map).length / f.connectors.length : 1;
      const needed = getDef(type).board ? 0.6 : 1;
      if (mappedFrac < needed) type = undefined;
    }
    if (type === undefined && f.raw) {
      // use the part exactly as Fritzing draws it (its own breadboard / schematic / PCB artwork)
      try {
        const spec = fritzingSpecFromFzp(f.raw, { svgs: embeddedSvgs });
        if (!customs.has(spec.type)) { b.apply([{ op: 'defineType', spec }]); customs.set(spec.type, spec); report.fritzingParts = report.fritzingParts || []; report.fritzingParts.push(spec.title); }
        type = spec.type;
        map = Object.fromEntries(f.connectors.filter(c => spec.pins.some(p => p.id === c.id)).map(c => [c.id, c.id]));
      } catch { /* fall back to a generated part */ }
    }
    if (type === undefined) {
      // generate a custom part type from the Fritzing definition
      const ctype = 'custom-fz-' + slug(f.moduleId).slice(0, 40);
      if (!customs.has(ctype)) {
        const isChip = /ic|chip|microcontroller|dip/i.test(f.props.family || '') && f.connectors.length % 2 === 0 && f.connectors.length >= 4;
        const spec = normalizeSpec({ type: ctype, title: (f.title || f.moduleId).slice(0, 60), package: isChip ? 'dip' : f.connectors.length === 2 ? 'two-lead' : 'module', pins: f.connectors.map(c => ({ name: c.name.slice(0, 16), desc: c.desc })), description: `Imported from Fritzing (${f.moduleId})`, label: (f.props.chip || f.props['part number'] || f.title || '').slice(0, 12) });
        b.apply([{ op: 'defineType', spec }]);
        customs.set(ctype, spec);
        report.customParts.push(spec.title);
      }
      type = ctype;
      map = Object.fromEntries(f.connectors.map((c, k) => [c.id, String(k + 1)]));
    }
    if (type !== 'pcb-board' && !getDef(type).breadboard) for (const c of f.connectors) if (!map[c.id] && f.connectors.length < 100) report.unmappedPins.push(`${i.title}.${c.name}`);
    let label = /^[A-Za-z]{1,6}\d{1,4}$/.test(i.title) && !usedLabels.has(i.title) && !getDef(type).breadboard ? i.title : undefined;
    const res = b.apply([{ op: 'addPart', type, ...(label ? { label } : {}), props: propsFor(type, i, f) }])[0];
    usedLabels.add(res.label);
    partOf.set(i.index, { id: res.id, label: res.label, type, map, fzp: f, inst: i });
    report.parts++;
    if (!type.startsWith('custom-fz-')) report.mapped.push(`${i.title || f.title} → ${getDef(type).title}`);
  }

  // breadboard layout
  const bbs = [...partOf.values()].filter(p => getDef(p.type).breadboard);
  const holeOf = (index, conn) => { const p = partOf.get(index); if (!p || !getDef(p.type).breadboard) return null; const h = holeMap(p.type, conn); return h ? `${p.label}.${h}` : null; };
  if (bbs.length) {
    const g0 = bbs[0].inst.views.breadboardView?.geom || {};
    bbs.forEach((bp, k) => {
      const g = bp.inst.views.breadboardView?.geom || {};
      const x = k ? Math.round((Number(g.x || 0) - Number(g0.x || 0)) * (100 / 90) / 10) * 10 : 0;
      const y = k ? Math.round((Number(g.y || 0) - Number(g0.y || 0)) * (100 / 90) / 10) * 10 : 0;
      b.apply([{ op: 'movePart', id: bp.id, view: 'bb', x, y: k && x === 0 && y === 0 ? k * 260 : y }]);
    });
    for (const p of partOf.values()) {
      if (getDef(p.type).breadboard || !getDef(p.type).views.includes('bb')) continue;
      const bbv = p.inst.views.breadboardView;
      const pinHoles = [];
      for (const c of bbv?.conns || []) for (const t of c.to) { const h = holeOf(t.index, t.id); if (h && p.map[c.id]) pinHoles.push([p.map[c.id], h]); }
      if (!pinHoles.length) { report.breadboard.loose++; continue; }
      let best = null;
      for (const rot of [0, 90, 180, 270]) {
        try {
          const trial = applyOps(b.doc, placeOnBreadboardOps(b.doc, p.label, pinHoles[0][1], { pin: pinHoles[0][0], rot })).doc;
          const { breadboardMap } = CHECK;
          const got = breadboardMap(trial)?.[p.label] || {};
          const score = pinHoles.filter(([pin, h]) => got[pin] === h).length;
          if (!best || score > best.score) best = { score, rot };
        } catch { /* hole missing */ }
      }
      if (best) {
        // upside-down bendable parts look wrong: keep them upright and bend the legs instead
        if (getDef(p.type).bendable && best.rot === 180) best.rot = 0;
        b.apply(placeOnBreadboardOps(b.doc, p.label, pinHoles[0][1], { pin: pinHoles[0][0], rot: best.rot }));
        // legs that don't line up get bent to their Fritzing holes (bendable parts), like Fritzing's rubber-band legs
        const got = CHECK.breadboardMap(b.doc)?.[p.label] || {};
        const off = pinHoles.filter(([pin, h]) => got[pin] !== h);
        if (off.length && getDef(p.type).bendable) for (const [pin, h] of off) try { b.apply(BEND(b.doc, p.label, pin, h)); } catch { /* ignore */ }
        report.breadboard.placed++;
      }
    }
  }
  // loose parts: keep Fritzing's relative layout (≈90 px per inch)
  const bbInst = bbs[0]?.inst.views.breadboardView?.geom;
  for (const p of partOf.values()) {
    if (getDef(p.type).breadboard || !getDef(p.type).views.includes('bb')) continue;
    const placed = CHECK.breadboardMap(b.doc)?.[p.label];
    if (placed && Object.keys(placed).length) continue;
    const g = p.inst.views.breadboardView?.geom;
    if (!g || g.x == null) continue;
    const k = 100 / 90;
    const x = (Number(g.x) - Number(bbInst?.x || 0)) * k, y = (Number(g.y) - Number(bbInst?.y || 0)) * k;
    const box = LIB[p.type].bb({ ...Object.fromEntries((getDef(p.type).props || []).map(pd => [pd.key, pd.default])), ...b.doc.parts[p.id].props }).box;
    b.apply([{ op: 'movePart', id: p.id, view: 'bb', x: Math.round((x - box[0]) / 10) * 10, y: Math.round((y - box[1]) / 10) * 10 }]);
  }

  // breadboard wires: follow chains of Fritzing wire segments to their real ends
  // a wire belongs to one view: flags 128 = schematic trace, 4 = PCB trace, 16 = ratsnest; otherwise it's a breadboard jumper
  const wireFlags = i => Object.values(i.views).reduce((f, v) => f | Number(v.geom.wireFlags || 0), 0);
  const wireInsts = insts.filter(i => isWire(i) && !(wireFlags(i) & (128 | 4 | 16)) && i.views.breadboardView && (i.views.breadboardView.layer || '').startsWith('breadboardWire'));
  const seen = new Set();
  const endRef = (t) => {
    const h = holeOf(t.index, t.id);
    if (h) return h;
    const p = partOf.get(t.index);
    if (p && p.map[t.id] && getDef(p.type).views.includes('bb')) return `${p.label}.${p.map[t.id]}`;
    return null;
  };
  for (const w of wireInsts) {
    if (seen.has(w.index)) continue;
    // collect the chain of wire segments, and for each loose segment end pick one target (a hole beats a leg in it)
    const chain = [], stack = [w], ends = [];
    const color = w.views.breadboardView.color;
    while (stack.length) {
      const c = stack.pop();
      if (seen.has(c.index)) continue;
      seen.add(c.index); chain.push(c);
      for (const conn of c.views.breadboardView.conns) {
        let target = null;
        const wireNbrs = [];
        for (const t of conn.to) {
          const o = byIndex.get(t.index);
          if (o && isWire(o) && o.views.breadboardView) { wireNbrs.push(o); continue; }
          const h = holeOf(t.index, t.id), r = h || endRef(t);
          if (r && (!target || h)) target = r;
        }
        if (target) ends.push(target);          // a real end: in a hole or on a pin
        else stack.push(...wireNbrs);           // a bend point: the wire continues
      }
    }
    const uniq = [...new Set(ends)];
    for (let k = 1; k < uniq.length; k++) {
      try { b.wire('bb', uniq[0], uniq[k], { color }); report.wires++; } catch { /* unplaceable end */ }
    }
  }

  // schematic + every other connection: one schematic wire chain per net
  const groups = new Map();
  for (const p of partOf.values()) {
    if (getDef(p.type).breadboard) continue;
    for (const [fzc, pin] of Object.entries(p.map)) {
      if (!getDef(p.type).views.includes('sch')) continue;
      const r = find(p.inst.index + ':' + fzc);
      if (!groups.has(r)) groups.set(r, []);
      const key = `${p.label}.${pin}`;
      if (!groups.get(r).includes(key)) groups.get(r).push(key);
    }
  }
  const schOps = [];
  for (const g of groups.values()) {
    const parts = new Set(g.map(k => k.split('.')[0]));
    if (g.length < 2 || parts.size < 2) continue;
    for (let k = 1; k < g.length; k++) schOps.push({ op: 'addWire', view: 'sch', a: g[k - 1], b: g[k] });
  }
  if (schOps.length) b.apply(schOps);
  b.apply(arrangeSchematic(b.doc));
  try { b.apply(rerouteWires(b.doc, 'sch').ops); } catch { /* keep straight */ }

  // anything the breadboard layout couldn't reproduce becomes a jumper wire
  try { b.apply(autorouteBB(b.doc, 'bb').ops); } catch { /* ignore */ }
  for (let pass = 0; pass < 2; pass++) { try { b.apply(autorouteBB(b.doc, 'sch').ops); } catch { /* ignore */ } }
  // whatever the maze router couldn't fit becomes a plain straight wire, so the schematic is always complete
  { const { ratsnest: rn, computeNets: cn, splitKey: sk } = NETLIST; const left = rn(b.doc, 'sch', cn(b.doc)); if (left.length) b.apply(left.map(l => { const [pa, na] = sk(l.a), [pb, nb] = sk(l.b); return { op: 'addWire', view: 'sch', a: { part: pa, pin: na }, b: { part: pb, pin: nb } }; })); }

  // PCB
  const board = [...partOf.values()].find(p => p.type === 'pcb-board');
  if (board) b.apply([{ op: 'removePart', id: board.id }]);
  try { layoutPCB(b); } catch { /* ignore */ }
  if (board) { const nb = Object.values(b.doc.parts).find(p => p.type === 'pcb-board'); const bp = board.inst.props; if (nb && parseFloat(bp.width)) b.apply([{ op: 'updatePart', id: nb.id, props: { width: Math.round(parseFloat(bp.width)), height: Math.round(parseFloat(bp.height)) } }]); }

  // Arduino code stored in the .fzz
  const ino = Object.keys(files).find(n => /\.(ino|pde)$/i.test(n));
  if (ino) b.apply([{ op: 'setCode', text: files[ino].toString('utf8') }]);
  b.apply([{ op: 'setMeta', meta: { description: `Imported from Fritzing file ${path.basename(fileName)}`, importedFrom: 'fritzing' } }]);
  return { doc: migrate(b.doc), report };
}

import * as CHECK from './check.js';
import { bendLegOps as BEND } from './agent.js';

import * as NETLIST from './netlist.js';
