// Breadboards, perfboards, stripboards, schematic-only symbols and PCB-only items.
import * as D from '../draw.js';
const { rect, circle, text, line } = D;

const ROWS_TOP = ['a', 'b', 'c', 'd', 'e'], ROWS_BOT = ['f', 'g', 'h', 'i', 'j'];

// Breadboard geometry: holes on the 0.1" grid relative to the board origin (top-left corner).
export function breadboardLayout(cols, rails) {
  const pins = {}, buses = [], pinInfo = [];
  const colX = c => 10 * c + 10;
  const yMain = rails ? 60 : 20;
  const rowY = {};
  ROWS_TOP.forEach((r, i) => rowY[r] = yMain + i * 10);
  ROWS_BOT.forEach((r, i) => rowY[r] = yMain + 70 + i * 10);
  for (let c = 1; c <= cols; c++) {
    const top = [], bot = [];
    for (const r of ROWS_TOP) { const id = r + c; pins[id] = [colX(c), rowY[r]]; top.push(id); pinInfo.push({ id, name: `Row ${r}, column ${c}`, kind: 'passive', hole: true }); }
    for (const r of ROWS_BOT) { const id = r + c; pins[id] = [colX(c), rowY[r]]; bot.push(id); pinInfo.push({ id, name: `Row ${r}, column ${c}`, kind: 'passive', hole: true }); }
    buses.push(top, bot);
  }
  const height = rails ? 230 : 150;
  if (rails) {
    const railCols = [];
    const start = cols >= 60 ? 2 : 1, groups = cols >= 60 ? 10 : 5;
    for (let g = 0; g < groups; g++) for (let k = 0; k < 5; k++) railCols.push(start + g * 6 + k);
    const railDefs = [['TP', 20, 'Top + rail', 'power'], ['TN', 30, 'Top − rail', 'gnd'], ['BP', 200, 'Bottom + rail', 'power'], ['BN', 210, 'Bottom − rail', 'gnd']];
    for (const [pre, y, name] of railDefs) {
      const bus = [];
      for (const c of railCols) { const id = pre + c; pins[id] = [colX(c), y]; bus.push(id); pinInfo.push({ id, name, kind: 'passive', hole: true, rail: pre }); }
      buses.push(bus);
    }
  }
  return { pins, buses, pinInfo, width: colX(cols) + 20, height, rowY };
}

function breadboardSVG(L, cols, rails) {
  const { width: W, height: H, pins, rowY } = L;
  let s = `<rect x="0" y="0" width="${W}" height="${H}" rx="4" fill="#f3f1ea" stroke="#d2cec2" stroke-width="1"/>`;
  s += `<rect x="4" y="${rowY.e + 6}" width="${W - 8}" height="18" rx="2" fill="#e5e2d8"/>`; // centre channel
  if (rails) {
    s += line(14, 14, W - 14, 14, { stroke: '#d9363e', w: 1.2 }) + line(14, 36, W - 14, 36, { stroke: '#2d63c8', w: 1.2 });
    s += line(14, 194, W - 14, 194, { stroke: '#d9363e', w: 1.2 }) + line(14, 216, W - 14, 216, { stroke: '#2d63c8', w: 1.2 });
    s += text(8, 20, '+', { size: 6, fill: '#d9363e', weight: 700 }) + text(8, 30, '−', { size: 7, fill: '#2d63c8', weight: 700 });
    s += text(W - 8, 20, '+', { size: 6, fill: '#d9363e', weight: 700 }) + text(W - 8, 30, '−', { size: 7, fill: '#2d63c8', weight: 700 });
    s += text(8, 200, '+', { size: 6, fill: '#d9363e', weight: 700 }) + text(8, 210, '−', { size: 7, fill: '#2d63c8', weight: 700 });
    s += text(W - 8, 200, '+', { size: 6, fill: '#d9363e', weight: 700 }) + text(W - 8, 210, '−', { size: 7, fill: '#2d63c8', weight: 700 });
  }
  let holes = '';
  for (const [, [x, y]] of Object.entries(pins)) holes += `<rect x="${x - 1.9}" y="${y - 1.9}" width="3.8" height="3.8" rx=".6"/>`;
  s += `<g fill="#3b3a36">${holes}</g>`;
  for (const r of [...ROWS_TOP, ...ROWS_BOT]) {
    s += text(8, rowY[r], r, { size: 4.2, fill: '#9a958a' }) + text(W - 8, rowY[r], r, { size: 4.2, fill: '#9a958a' });
  }
  for (let c = 1; c <= cols; c++) if (c === 1 || c % 5 === 0) {
    s += text(10 * c + 10, rowY.a - 7, String(c), { size: 4, fill: '#9a958a' }) + text(10 * c + 10, rowY.j + 7, String(c), { size: 4, fill: '#9a958a' });
  }
  return s;
}

function makeBreadboard(type, title, cols, rails, description) {
  const L = breadboardLayout(cols, rails);
  return {
    type, title, category: 'Breadboards', prefix: 'BB', views: ['bb'], description,
    keywords: 'breadboard solderless prototyping protoboard',
    breadboard: true,
    props: [],
    pins: L.pinInfo,
    buses: L.buses,
    bb: () => ({ svg: breadboardSVG(L, cols, rails), pins: L.pins, box: [0, 0, L.width, L.height] }),
  };
}

const bbFull = makeBreadboard('breadboard', 'Breadboard (full)', 63, true, 'Full-size 830-hole breadboard. Each numbered column of 5 holes (a–e, f–j) is connected inside; the long + and − rails along the edges are connected all the way across.');
const bbHalf = makeBreadboard('breadboard-half', 'Breadboard (half)', 30, true, 'Half-size 400-hole breadboard. Columns of 5 are connected; the + and − rails run along the edges.');
const bbMini = makeBreadboard('breadboard-mini', 'Breadboard (mini)', 17, false, 'Mini 170-hole breadboard without power rails.');

// Perfboard / stripboard
function protoBoard(type, title, strips) {
  return {
    type, title, category: 'Breadboards', prefix: 'PB', views: ['bb'], breadboard: true,
    description: strips ? 'Stripboard (Veroboard): each horizontal row of holes is joined by a copper strip.' : 'Perfboard: holes are NOT connected — you solder links yourself.',
    keywords: 'perfboard stripboard veroboard protoboard prototyping',
    props: [{ key: 'cols', label: 'Columns', kind: 'number', default: 30, min: 5, max: 80 }, { key: 'rows', label: 'Rows', kind: 'number', default: 15, min: 3, max: 50 }],
    pins(p) {
      const c = Number(p.cols || 30), r = Number(p.rows || 15), out = [];
      for (let y = 1; y <= r; y++) for (let x = 1; x <= c; x++) out.push({ id: `R${y}C${x}`, name: `Row ${y}, column ${x}`, kind: 'passive', hole: true });
      return out;
    },
    buses(p) {
      if (!strips) return [];
      const c = Number(p.cols || 30), r = Number(p.rows || 15), out = [];
      for (let y = 1; y <= r; y++) out.push(Array.from({ length: c }, (_, x) => `R${y}C${x + 1}`));
      return out;
    },
    bb(p) {
      const c = Number(p.cols || 30), r = Number(p.rows || 15), pins = {};
      let s = rect(0, 0, c * 10 + 10, r * 10 + 10, { fill: strips ? '#d8b77a' : '#c9a36a', rx: 2, stroke: '#a3824a' });
      for (let y = 1; y <= r; y++) {
        if (strips) s += rect(3, y * 10 - 3.5, c * 10 + 4, 7, { fill: '#d99c4e', opacity: 0.85 });
        for (let x = 1; x <= c; x++) { pins[`R${y}C${x}`] = [x * 10, y * 10]; s += circle(x * 10, y * 10, 1.6, { fill: '#3b2a12' }) + (strips ? '' : circle(x * 10, y * 10, 3, { stroke: '#d99c4e', w: 1 })); }
      }
      return { svg: s, pins, box: [0, 0, c * 10 + 10, r * 10 + 10] };
    },
  };
}

// ───────── Schematic-only symbols ─────────
const ground = {
  type: 'ground', title: 'Ground Symbol', category: 'Schematic', prefix: 'GND', views: ['sch'], netName: () => 'GND',
  description: 'Schematic ground. Every ground symbol is connected to every other one — no wire needed.',
  keywords: 'ground gnd 0v symbol schematic',
  props: [],
  pins: [{ id: '1', name: 'GND', kind: 'gnd' }],
  sch: () => D.schGround(),
};
const power = {
  type: 'power-label', title: 'Power Symbol', category: 'Schematic', prefix: 'PWR', views: ['sch'],
  description: 'Schematic power rail (5V, 3.3V, VCC…). All symbols with the same name are connected.',
  keywords: 'power vcc 5v 3.3v supply rail symbol schematic',
  props: [{ key: 'net', label: 'Net', kind: 'combo', default: '5V', options: ['5V', '3V3', 'VCC', 'VIN', '9V', '12V'] }],
  netName: p => p.net || '5V',
  value: p => p.net,
  pins: [{ id: '1', name: 'Power', kind: 'power' }],
  sch: p => D.schPowerSym(p.net || '5V'),
};
const netlabel = {
  type: 'net-label', title: 'Net Label', category: 'Schematic', prefix: 'NL', views: ['sch'],
  description: 'Names a wire. Two labels with the same name are connected — handy for tidy schematics.',
  keywords: 'net label name tag schematic',
  props: [{ key: 'net', label: 'Name', kind: 'text', default: 'SIGNAL' }],
  netName: p => p.net || 'SIGNAL',
  value: p => p.net,
  pins: [{ id: '1', name: 'Net', kind: 'passive' }],
  sch: p => D.schNetLabel(p.net || 'SIGNAL'),
};

// ───────── PCB-only ─────────
const pcbBoard = {
  type: 'pcb-board', title: 'PCB (rectangle)', category: 'PCB', prefix: 'PCB', views: ['pcb'], pcbBoard: true,
  description: 'The circuit board outline. Resize it in the Inspector; the Gerber export uses it as the board edge.',
  keywords: 'pcb board outline edge',
  props: [{ key: 'width', label: 'Width (mm)', kind: 'number', default: 80, min: 10, max: 400 }, { key: 'height', label: 'Height (mm)', kind: 'number', default: 50, min: 10, max: 400 },
    { key: 'fill', label: 'Ground fill', kind: 'select', default: 'None', options: ['None', 'Top', 'Bottom', 'Both'], help: 'Copper pour connected to the net below' }, { key: 'fillNet', label: 'Fill net', kind: 'text', default: 'GND' }],
  value: p => `${p.width}×${p.height}mm`,
  pins: [],
  pcb(p) {
    const w = Number(p.width || 80) / 0.254, h = Number(p.height || 50) / 0.254;
    return { svg: `<rect x="0" y="0" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="4" fill="#1f6b3a" stroke="#c9b458" stroke-width="1.2"/>`, pins: {}, pads: {}, box: [0, 0, w, h] };
  },
};
const hole = {
  type: 'mounting-hole', title: 'Mounting Hole', category: 'PCB', prefix: 'H', views: ['pcb'],
  description: 'Screw hole for mounting the board (M3).',
  keywords: 'hole mounting screw m3',
  props: [],
  pins: [],
  pcb: () => ({ svg: circle(0, 0, 6, { fill: '#1c1c1c', stroke: D.SILK, w: 0.8 }), pins: {}, pads: {}, holes: [{ x: 0, y: 0, d: 12.6 }], box: [-7, -7, 14, 14] }),
};
const via = {
  type: 'via', title: 'Via', category: 'PCB', prefix: 'V', views: ['pcb'],
  description: 'Connects a top-layer trace to a bottom-layer trace.',
  keywords: 'via pcb layer change',
  props: [],
  pins: [{ id: '1', name: 'Via', kind: 'passive' }],
  pcb: () => D.footprint({ '1': { x: 0, y: 0, w: 5, h: 5, drill: 2.4 } }, '', [-3, -3, 6, 6]),
};

const textNote = {
  type: 'logo-text', title: 'Silkscreen Text', category: 'PCB', prefix: 'TXT', views: ['pcb'],
  description: 'Text printed on the board (name, version…).',
  keywords: 'logo text silkscreen label',
  props: [{ key: 'text', label: 'Text', kind: 'text', default: 'My Board v1' }],
  pins: [],
  pcb: p => { const t = String(p.text || ''); return { svg: text(0, 0, t, { size: 8, fill: D.SILK, weight: 700, anchor: 'start' }), pins: {}, pads: {}, box: [-1, -6, t.length * 5 + 2, 12], silkText: t }; },
};

export default [bbFull, bbHalf, bbMini, protoBoard('perfboard', 'Perfboard', false), protoBoard('stripboard', 'Stripboard', true), ground, power, netlabel, pcbBoard, hole, via, textNote];
