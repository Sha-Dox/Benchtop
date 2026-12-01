// Parts editor back end: turn a simple JSON spec into a full part definition (all three views).
// Specs travel inside each project (doc.customParts) and live in the user's library, so they work everywhere.
import * as D from './draw.js';
import { dipBB } from './parts/ics.js';
import { slug, esc } from './util.js';

const COLORS = { Blue: '#1f5fa8', Green: '#2b7a3d', Red: '#c62828', Black: '#222222', Purple: '#5b2a86', Yellow: '#d4a017', White: '#f2f2f2' };
export const PACKAGES = ['module', 'dip', 'two-lead', 'header'];

export function normalizeSpec(spec) {
  if (spec?.kind === 'fritzing') return { ...spec, type: /^fz-[a-z0-9-]+$/.test(spec.type) ? spec.type : 'fz-' + slug(spec.moduleId || spec.title) };
  const s = { ...spec };
  s.title = String(s.title || 'My part').slice(0, 60);
  s.type = s.type && /^custom-[a-z0-9-]+$/.test(s.type) ? s.type : 'custom-' + slug(s.title);
  s.category = 'My Parts';
  s.package = PACKAGES.includes(s.package) ? s.package : 'module';
  let pins = Array.isArray(s.pins) ? s.pins : String(s.pins || '').split(/[\n,]/);
  pins = pins.map(p => typeof p === 'string' ? { name: p.trim() } : { name: String(p.name || '').trim(), kind: p.kind, desc: p.desc }).filter(p => p.name);
  if (s.package === 'two-lead') pins = (pins.length ? pins : [{ name: '1' }, { name: '2' }]).slice(0, 2);
  if (s.package === 'two-lead' && pins.length < 2) pins.push({ name: '2' });
  if (s.package === 'dip' && pins.length % 2) pins.push({ name: 'NC' });
  if (!pins.length) pins = [{ name: 'VCC' }, { name: 'GND' }, { name: 'OUT' }];
  s.pins = pins.slice(0, 64).map(p => ({ name: p.name.slice(0, 16), kind: p.kind || guessKind(p.name), ...(p.desc ? { desc: String(p.desc).slice(0, 120) } : {}) }));
  s.color = COLORS[s.color] ? s.color : 'Blue';
  s.prefix = String(s.prefix || (s.package === 'two-lead' ? 'X' : 'U')).replace(/[^A-Za-z]/g, '').slice(0, 4) || 'U';
  s.description = String(s.description || '').slice(0, 400);
  s.label = String(s.label ?? s.title).slice(0, 24);
  if (s.image && !/^data:image\/(png|jpeg|svg\+xml|webp);base64,/.test(s.image)) delete s.image;
  return s;
}

function guessKind(n) {
  if (/^(gnd|vss|-)$/i.test(n)) return 'gnd';
  if (/^(vcc|vdd|vin|5v|3v3|3\.3v|v\+|\+|vbat)$/i.test(n)) return 'power';
  return 'io';
}

function fritzingDef(spec) {
  const kindOf = n => /^(gnd|ground|vss|-)$/i.test(n) ? 'gnd' : /^(vcc|vdd|vin|5v|3v3|3\.3v|v\+|\+5v|vbat|\+)$/i.test(n) ? 'power' : 'io';
  const def = {
    type: spec.type, title: spec.title, category: 'Fritzing', prefix: spec.prefix || 'U', custom: true, spec,
    description: spec.description, keywords: 'fritzing ' + spec.title + ' ' + (spec.family || ''),
    props: [], value: () => spec.label,
    pins: spec.pins.map(p => ({ id: p.id, name: p.name, kind: kindOf(p.name), ...(p.desc ? { desc: p.desc } : {}) })),
    buses: spec.buses || [],
    views: ['bb', 'sch', 'pcb'].filter(v => spec.views[v]),
  };
  for (const v of def.views) {
    const vw = spec.views[v];
    def[v] = () => {
      const g = { svg: `<image href="${vw.image}" x="${vw.x}" y="${vw.y}" width="${vw.w}" height="${vw.h}" preserveAspectRatio="none"/>`, pins: vw.pins, box: [vw.x, vw.y, vw.w, vw.h] };
      if (v === 'pcb') {
        g.pads = {};
        for (const [id, pt] of Object.entries(vw.pins)) g.pads[id] = vw.pads?.[id] || { x: pt[0], y: pt[1], shape: 'circle', w: 7, h: 7, drill: 3.8 };
        g.silk = '';
      }
      return g;
    };
  }
  return def;
}

export function buildCustomDef(raw) {
  if (raw?.kind === 'fritzing') return fritzingDef(normalizeSpec(raw));
  const spec = normalizeSpec(raw);
  const n = spec.pins.length;
  const ids = spec.pins.map((_, i) => String(i + 1));
  const names = Object.fromEntries(ids.map((id, i) => [id, spec.pins[i].name]));
  const col = COLORS[spec.color];
  const textCol = spec.color === 'White' || spec.color === 'Yellow' ? '#222' : '#fff';
  const img = (x, y, w, h) => spec.image ? `<image href="${spec.image}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` : '';
  const left = ids.filter(id => ['power', 'gnd'].includes(spec.pins[Number(id) - 1].kind));
  const right = ids.filter(id => !left.includes(id));
  const def = {
    type: spec.type, title: spec.title, category: 'My Parts', prefix: spec.prefix, custom: true, spec,
    description: spec.description || `Custom ${spec.package} part with ${n} pins.`,
    keywords: 'custom my part ' + spec.title,
    props: [],
    value: () => spec.label,
    pins: spec.pins.map((p, i) => ({ id: ids[i], name: p.name, kind: p.kind, ...(p.desc ? { desc: p.desc } : {}) })),
    views: ['bb', 'sch', 'pcb'],
  };
  if (spec.package === 'module') {
    const w = Math.max(40, n * 10 + 14), h = 48;
    def.bb = () => D.moduleBB({ ids, labels: names, width: w, height: h, color: col, labelColor: textCol, title: spec.image ? '' : spec.label, art: img(((n - 1) * 10) / 2 - w / 2 + 6, -h + 4, w - 12, h - 16) });
    def.pcb = () => D.fpHeader(ids);
  } else if (spec.package === 'dip') {
    def.bb = () => dipBB(n, spec.label, 30);
    def.pcb = () => D.fpDIP(n, 30);
  } else if (spec.package === 'header') {
    def.bb = () => ({ svg: D.headerStrip(ids.map((_, i) => [i * 10, 0])) + ids.map((id, i) => D.text(i * 10, -8, names[id], { size: 3.4, fill: '#444', rotate: n > 4 ? -90 : 0, anchor: n > 4 ? 'start' : 'middle' })).join(''), pins: Object.fromEntries(ids.map((id, i) => [id, [i * 10, 0]])), box: [-5, -14, n * 10, 19] });
    def.pcb = () => D.fpHeader(ids);
  } else {
    def.bb = () => ({ svg: D.leg(0, 0, 9, 0) + D.leg(31, 0, 40, 0) + D.rect(9, -5, 22, 10, { fill: col, rx: 4 }) + (spec.image ? img(10, -4.5, 20, 9) : D.text(20, 0.2, spec.label.slice(0, 6), { size: 3.6, fill: textCol, weight: 700 })), pins: { '1': [0, 0], '2': [40, 0] }, box: [-1.5, -6, 43, 12] });
    def.pcb = () => D.fpAxial(40);
    def.bendable = true;
  }
  def.sch = () => spec.package === 'two-lead'
    ? { ...D.schTwoLead(D.line(0, 0, 10, 0) + D.rect(10, -6, 20, 12, { stroke: D.SCH, fill: '#fffdf4' }) + D.text(20, 0.2, spec.label.slice(0, 6), { size: 4.5 }) + D.line(30, 0, 40, 0)) }
    : D.schBox({ left: left.length ? left : ids.slice(0, Math.ceil(n / 2)), right: left.length ? right : ids.slice(Math.ceil(n / 2)), names, title: spec.title });
  return def;
}

export function specPreviewNote(spec) { return esc(normalizeSpec(spec).title); }
