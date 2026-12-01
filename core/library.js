// Part library registry + geometry cache.
import basic from './parts/basic.js';
import ics from './parts/ics.js';
import boards from './parts/boards.js';
import modules from './parts/modules.js';
import boards2 from './parts/boards2.js';
import extra from './parts/extra.js';

export const CATEGORIES = ['My Parts', 'Fritzing', 'Breadboards', 'Basic', 'Input', 'Output', 'Displays', 'Power', 'Microcontrollers', 'ICs', 'Modules', 'Connectors', 'Tools', 'Schematic', 'PCB'];

const ALL = [...boards2, ...basic, ...ics, ...boards, ...modules, ...extra];
export const LIB = {};
for (const d of ALL) {
  if (LIB[d.type]) throw new Error('duplicate part type ' + d.type);
  d.views = d.views || ['bb', 'sch', 'pcb'];
  LIB[d.type] = d;
}

// Custom part types made in the parts editor (or by agents). Re-registering replaces the definition.
let buildCustom = null;
export function setCustomBuilder(fn) { buildCustom = fn; }
export function registerCustom(spec) {
  if (!buildCustom) throw new Error('custom builder not loaded');
  const def = buildCustom(spec);
  if (LIB[def.type] && !LIB[def.type].custom) throw new Error(`"${def.type}" is a built-in part type`);
  def.views = def.views || ['bb', 'sch', 'pcb'];
  LIB[def.type] = def;
  for (const k of [...cache.keys()]) if (k.startsWith(def.type + '|')) cache.delete(k);
  return def;
}

export function getDef(type) {
  return LIB[type];
}

export function defaultProps(def) {
  const o = {};
  for (const p of def.props || []) o[p.key] = typeof p.default === 'object' ? JSON.parse(JSON.stringify(p.default)) : p.default;
  return o;
}

const cache = new Map();
const CACHE_MAX = 4000;

// Geometry for one part in one view (svg + pin positions + box), cached by props.
export function geom(type, props, view) {
  const def = LIB[type];
  if (!def || !def[view] || !def.views.includes(view)) return null;
  const key = type + '|' + view + '|' + JSON.stringify(props || {});
  let g = cache.get(key);
  if (!g) {
    g = def[view]({ ...defaultProps(def), ...(props || {}) });
    if (cache.size > CACHE_MAX) cache.clear();
    cache.set(key, g);
  }
  return g;
}

export function pinsOf(type, props) {
  const def = LIB[type];
  if (!def) return [];
  const p = { ...defaultProps(def), ...(props || {}) };
  return typeof def.pins === 'function' ? def.pins(p) : def.pins;
}

export function busesOf(type, props) {
  const def = LIB[type];
  if (!def || !def.buses) return [];
  return typeof def.buses === 'function' ? def.buses({ ...defaultProps(def), ...(props || {}) }) : def.buses;
}

export function valueOf(part) {
  const def = LIB[part.type];
  if (!def || !def.value) return '';
  try { return String(def.value({ ...defaultProps(def), ...(part.props || {}) }) ?? ''); } catch { return ''; }
}

// Compact description for agents / the parts bin.
export function describeDef(def, withPins = true) {
  const o = { type: def.type, title: def.title, category: def.category, description: def.description, views: def.views };
  if (def.props?.length) o.props = def.props.map(p => ({ key: p.key, label: p.label, kind: p.kind, default: p.default, ...(p.options && p.kind !== 'pinmodes' ? { options: p.options } : {}), ...(p.kind === 'pinmodes' ? { pins: p.pins, options: p.options } : {}), ...(p.min != null ? { min: p.min, max: p.max } : {}) }));
  if (withPins) {
    const pins = pinsOf(def.type, {});
    o.pins = pins.length > 60 ? `${pins.length} holes, ids like a1..j${Math.round(pins.length / 10)} and rails TP#/TN#/BP#/BN#` : pins.map(p => ({ id: p.id, name: p.name, ...(p.desc ? { desc: p.desc } : {}) }));
  }
  return o;
}

export function searchLibrary(q) {
  const s = String(q || '').toLowerCase().trim();
  const defs = Object.values(LIB);
  if (!s) return defs;
  const words = s.split(/\s+/);
  return defs.map(d => {
    const hay = (d.type + ' ' + d.title + ' ' + d.category + ' ' + (d.keywords || '') + ' ' + (d.description || '')).toLowerCase();
    let score = 0;
    for (const w of words) { if (!hay.includes(w)) return null; score += (d.title.toLowerCase().includes(w) ? 3 : 0) + (d.type.includes(w) ? 2 : 0) + 1; }
    return [score, d];
  }).filter(Boolean).sort((a, b) => b[0] - a[0]).map(x => x[1]);
}
