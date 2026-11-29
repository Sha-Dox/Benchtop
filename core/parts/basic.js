// Basic components: passives, LEDs, switches, semiconductors, power, outputs, meters.
import { parseValue, formatValue, resistorBands } from '../util.js';
import * as D from '../draw.js';
const { rect, circle, line, path, text, leg, polygon } = D;

const RES_VALUES = ['10Ω', '47Ω', '100Ω', '150Ω', '220Ω', '330Ω', '470Ω', '680Ω', '1kΩ', '2.2kΩ', '4.7kΩ', '10kΩ', '22kΩ', '47kΩ', '100kΩ', '1MΩ'];

export const LED_COLORS = {
  Red: { fill: '#e5322d', glow: '#ff3b2f', vf: 1.9 },
  Orange: { fill: '#f08a24', glow: '#ff9a2e', vf: 2.0 },
  Yellow: { fill: '#f2cf1d', glow: '#ffe14a', vf: 2.1 },
  Green: { fill: '#2fb04a', glow: '#3cff6a', vf: 2.2 },
  Blue: { fill: '#2f6fe0', glow: '#4f8dff', vf: 3.1 },
  White: { fill: '#eef2f6', glow: '#ffffff', vf: 3.1 },
  Purple: { fill: '#8a3fe0', glow: '#b06bff', vf: 3.2 },
  Infrared: { fill: '#4a4f5a', glow: '#b9a3ff', vf: 1.25 },
};

function glow(cx, cy, r, color, b) {
  if (!(b > 0.02)) return '';
  const o = Math.min(1, 0.25 + b * 0.75);
  return `<g class="sim-glow" pointer-events="none"><circle cx="${cx}" cy="${cy}" r="${r * (1.6 + b * 1.6)}" fill="${color}" opacity="${(o * 0.35).toFixed(2)}" filter="url(#bt-glow)"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" opacity="${o.toFixed(2)}"/><circle cx="${cx}" cy="${cy}" r="${r * 0.45}" fill="#fff" opacity="${(b * 0.9).toFixed(2)}"/></g>`;
}
function smoke(cx, cy) {
  return `<g class="sim-smoke" pointer-events="none"><circle cx="${cx}" cy="${cy - 8}" r="6" fill="#777" opacity=".45"/><circle cx="${cx + 5}" cy="${cy - 15}" r="5" fill="#888" opacity=".35"/><circle cx="${cx - 3}" cy="${cy - 21}" r="4" fill="#999" opacity=".25"/><text x="${cx}" y="${cy + 3}" font-size="7" text-anchor="middle">💥</text></g>`;
}
export { glow, smoke };

// ───────── Resistor ─────────
const resistor = {
  type: 'resistor', bendable: true, title: 'Resistor', category: 'Basic', prefix: 'R',
  description: 'Limits current. The coloured bands show its value. Put one in series with every LED.',
  keywords: 'ohm resistance current limit pullup pulldown',
  props: [
    { key: 'resistance', label: 'Resistance', kind: 'combo', default: '220Ω', options: RES_VALUES },
    { key: 'tolerance', label: 'Tolerance', kind: 'select', default: '±5%', options: ['±1%', '±2%', '±5%', '±10%'] },
    { key: 'spacing', label: 'Leg spacing', kind: 'select', default: '400 mil', options: ['300 mil', '400 mil', '500 mil', '600 mil', '700 mil', '800 mil'] },
  ],
  value: p => p.resistance,
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb(p) {
    const span = parseInt(p.spacing) / 10 || 40, cx = span / 2;
    const bands = resistorBands(parseValue(p.resistance));
    let s = leg(0, 0, cx - 11, 0) + leg(cx + 11, 0, span, 0);
    s += path(`M ${cx - 12} -3.6 q 0 -1.2 1.6 -1.2 h 3 q 1.2 0 2 .8 h 10.8 q .8 -.8 2 -.8 h 3 q 1.6 0 1.6 1.2 v 7.2 q 0 1.2 -1.6 1.2 h -3 q -1.2 0 -2 -.8 h -10.8 q -.8 .8 -2 .8 h -3 q -1.6 0 -1.6 -1.2 z`, { fill: '#dcc392', stroke: '#b29a66', w: 0.5 });
    const xs = [cx - 8.5, cx - 4.5, cx - 1, cx + 6.5];
    bands.forEach((c, i) => s += rect(xs[i], i === 0 || i === 3 ? -4.8 : -4, 2, i === 0 || i === 3 ? 9.6 : 8, { fill: c }));
    s += rect(cx - 12, -3.6, 24, 1.6, { fill: '#fff', opacity: 0.25 });
    return { svg: s, pins: { '1': [0, 0], '2': [span, 0] }, box: [-1.5, -5.5, span + 3, 11] };
  },
  sch: () => D.schResistor(),
  pcb: p => D.fpAxial(parseInt(p.spacing) / 10 || 40),
  sim: p => [{ t: 'R', n: 'R', a: '1', b: '2', r: Math.max(1e-3, parseValue(p.resistance) || 1) }],
};

// ───────── Potentiometer ─────────
const potentiometer = {
  type: 'potentiometer', title: 'Potentiometer', category: 'Basic', prefix: 'R',
  description: 'A knob-controlled variable resistor. The middle pin (wiper) slides between the outer pins — great as a voltage divider.',
  keywords: 'pot knob variable resistor trimmer dial',
  props: [
    { key: 'resistance', label: 'Resistance', kind: 'combo', default: '10kΩ', options: ['1kΩ', '5kΩ', '10kΩ', '50kΩ', '100kΩ'] },
    { key: 'position', label: 'Knob position', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true, help: '100% = wiper at leg 1, 0% = wiper at leg 3' },
  ],
  value: p => p.resistance,
  pins: [{ id: '1', name: 'Leg 1', kind: 'passive' }, { id: '2', name: 'Wiper', kind: 'passive', desc: 'Middle pin – the voltage changes as you turn the knob' }, { id: '3', name: 'Leg 3', kind: 'passive' }],
  bb(p) {
    const ang = -135 + 270 * (Number(p.position ?? 50) / 100);
    let s = leg(0, -4, 0, 0) + leg(10, -4, 10, 0) + leg(20, -4, 20, 0);
    s += rect(-5, -27, 30, 24, { fill: '#2a63b8', rx: 2, stroke: '#1d4a8c', w: 0.6 });
    s += circle(10, -15, 9, { fill: '#e9e9e9', stroke: '#bdbdbd', w: 0.8 }) + circle(10, -15, 6, { fill: '#f7f7f7' });
    s += `<g transform="rotate(${ang} 10 -15)"><rect x="9" y="-24" width="2" height="7" rx="1" fill="#555"/></g>`;
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0], '3': [20, 0] }, box: [-5, -27, 30, 28] };
  },
  sch: () => D.schPot(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 10, y: 0 }, '3': { x: 20, y: 0 } }, `<rect x="-6" y="-22" width="32" height="27"/><circle cx="10" cy="-9" r="9"/>`, [-7, -23, 34, 30]),
  sim(p) {
    const R = parseValue(p.resistance) || 10000, k = Math.max(0, Math.min(1, Number(p.position ?? 50) / 100));
    return [{ t: 'R', n: 'A', a: '1', b: '2', r: Math.max(0.5, R * (1 - k)) }, { t: 'R', n: 'B', a: '2', b: '3', r: Math.max(0.5, R * k) }];
  },
};

// ───────── Photocell / thermistor ─────────
const photocell = {
  type: 'photocell', bendable: true, title: 'Photocell (LDR)', category: 'Input', prefix: 'R',
  description: 'Light-dependent resistor: bright light → low resistance, darkness → high resistance.',
  keywords: 'ldr light sensor photoresistor',
  props: [{ key: 'light', label: 'Light level', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true }],
  value: () => 'LDR',
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb() {
    let s = leg(0, -6, 0, 0) + leg(10, -6, 10, 0) + circle(5, -12, 8, { fill: '#e7d6b5', stroke: '#b9a27a', w: 0.6 });
    s += path('M 0 -16 h 7 v 2 h -6 v 2 h 6 v 2 h -6 v 2 h 7', { stroke: '#c0522b', w: 1 });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-3, -20, 16, 21] };
  },
  sch: () => D.schVarResistor('ldr'),
  pcb: () => D.fpRadial(['1', '2'], 18),
  sim: p => [{ t: 'R', n: 'R', a: '1', b: '2', r: Math.pow(10, 6 - 3 * (Number(p.light ?? 50) / 100)) }],
  simInfo: (p) => `≈ ${formatValue(Math.pow(10, 6 - 3 * (Number(p.light ?? 50) / 100)), 'Ω')} at this light level`,
};

const thermistor = {
  type: 'thermistor', bendable: true, title: 'Thermistor (NTC 10k)', category: 'Input', prefix: 'TH',
  description: 'Resistance falls as temperature rises (10kΩ at 25°C).',
  keywords: 'temperature ntc sensor',
  props: [{ key: 'temperature', label: 'Temperature', kind: 'range', default: 25, min: -20, max: 100, unit: '°C', sim: true }],
  value: () => '10k NTC',
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb() {
    const s = leg(0, -6, 0, 0) + leg(10, -6, 10, 0) + path('M -1 -6 Q -2 -18 5 -18 Q 12 -18 11 -6 Z', { fill: '#2b2b2b' }) + text(5, -11, '103', { size: 3, fill: '#ddd' });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-3, -19, 16, 20] };
  },
  sch: () => D.schVarResistor('ntc'),
  pcb: () => D.fpRadial(['1', '2'], 12),
  sim: p => { const T = Number(p.temperature ?? 25) + 273.15; return [{ t: 'R', n: 'R', a: '1', b: '2', r: 10000 * Math.exp(3950 * (1 / T - 1 / 298.15)) }]; },
};

// ───────── Capacitors / inductor / crystal ─────────
const capacitor = {
  type: 'capacitor', bendable: true, title: 'Ceramic Capacitor', category: 'Basic', prefix: 'C',
  description: 'Stores a small charge. Used for decoupling and filtering. Not polarised.',
  keywords: 'cap ceramic decoupling 104 filter',
  props: [{ key: 'capacitance', label: 'Capacitance', kind: 'combo', default: '100nF', options: ['10pF', '22pF', '100pF', '1nF', '10nF', '100nF', '1µF'] }],
  value: p => p.capacitance,
  pins: [{ id: '1', name: 'Leg 1', kind: 'passive' }, { id: '2', name: 'Leg 2', kind: 'passive' }],
  bb(p) {
    const c = parseValue(p.capacitance), pf = c / 1e-12;
    let code = '?';
    if (isFinite(pf) && pf >= 10) { const e = Math.floor(Math.log10(pf)) - 1; code = String(Math.round(pf / Math.pow(10, e))).slice(0, 2) + e; }
    else if (isFinite(pf)) code = String(Math.round(pf));
    let s = leg(0, -6, 0, 0) + leg(10, -6, 10, 0) + path('M -3 -7 Q -4 -19 5 -19 Q 14 -19 13 -7 Q 5 -4 -3 -7 Z', { fill: '#e6a33a', stroke: '#b97b1d', w: 0.5 });
    s += text(5, -12, code, { size: 3.6, fill: '#5a3a08', weight: 700 });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-4, -20, 18, 21] };
  },
  sch: () => D.schCap(false),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 10, y: 0 } }, `<rect x="-5" y="-4" width="20" height="8" rx="3"/>`, [-6, -5, 22, 10]),
  sim: p => [{ t: 'C', n: 'C', a: '1', b: '2', c: parseValue(p.capacitance) || 1e-7 }],
};

const electrolytic = {
  type: 'electrolytic', bendable: true, title: 'Electrolytic Capacitor', category: 'Basic', prefix: 'C',
  description: 'Large-value capacitor. Polarised: the stripe marks the negative (−) leg.',
  keywords: 'cap polarized electrolytic bulk',
  props: [
    { key: 'capacitance', label: 'Capacitance', kind: 'combo', default: '100µF', options: ['1µF', '10µF', '47µF', '100µF', '220µF', '470µF', '1000µF'] },
    { key: 'voltage', label: 'Voltage rating', kind: 'select', default: '25V', options: ['6.3V', '10V', '16V', '25V', '35V', '50V'] },
  ],
  value: p => p.capacitance,
  pins: [{ id: '+', name: 'Positive (+)', kind: 'passive', desc: 'Longer leg' }, { id: '-', name: 'Negative (−)', kind: 'passive', desc: 'Leg on the striped side' }],
  bb(p) {
    let s = leg(0, -4, 0, 0) + leg(10, -4, 10, 0) + rect(-4, -30, 18, 26, { fill: '#2a4fa3', rx: 2.5 }) + rect(9, -30, 5, 26, { fill: '#cfd8ec', rx: 1 });
    s += text(11.5, -22, '−', { size: 5, fill: '#2a4fa3', weight: 700 }) + text(11.5, -12, '−', { size: 5, fill: '#2a4fa3', weight: 700 });
    s += text(3, -17, p.capacitance, { size: 3.2, fill: '#fff', rotate: -90 }) + rect(-4, -30, 18, 3, { fill: '#9aa6c2', rx: 1.5 });
    return { svg: s, pins: { '+': [0, 0], '-': [10, 0] }, box: [-4, -30, 18, 31] };
  },
  sch: () => { const c = D.schCap(true); return { ...c, pins: { '+': [0, 0], '-': [40, 0] } }; },
  pcb: () => D.fpRadial(['+', '-'], 22, 10, true),
  sim: p => [{ t: 'C', n: 'C', a: '+', b: '-', c: parseValue(p.capacitance) || 1e-4, polar: true }],
};

const inductor = {
  type: 'inductor', bendable: true, title: 'Inductor', category: 'Basic', prefix: 'L',
  description: 'A coil that resists changes in current. Behaves like a wire at DC.',
  keywords: 'coil choke inductance',
  props: [{ key: 'inductance', label: 'Inductance', kind: 'combo', default: '100µH', options: ['10µH', '47µH', '100µH', '1mH', '10mH'] }],
  value: p => p.inductance,
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb() {
    let s = leg(0, 0, 9, 0) + leg(31, 0, 40, 0) + rect(9, -5, 22, 10, { fill: '#3d8b4f', rx: 4.5 });
    [13, 17, 21, 25].forEach(x => s += rect(x, -5, 1.6, 10, { fill: '#b8862c' }));
    return { svg: s, pins: { '1': [0, 0], '2': [40, 0] }, box: [-1.5, -6, 43, 12] };
  },
  sch: () => D.schInductor(),
  pcb: () => D.fpAxial(40),
  sim: p => [{ t: 'L', n: 'L', a: '1', b: '2', l: parseValue(p.inductance) || 1e-4 }, { t: 'R', n: 'RS', a: '1', b: '2', r: 1e6 }],
};

const crystal = {
  type: 'crystal', bendable: true, title: 'Crystal', category: 'Basic', prefix: 'Y',
  description: 'Quartz crystal that sets a precise clock frequency for microcontrollers.',
  keywords: 'xtal oscillator clock 16mhz',
  props: [{ key: 'frequency', label: 'Frequency', kind: 'combo', default: '16MHz', options: ['32.768kHz', '8MHz', '12MHz', '16MHz', '20MHz'] }],
  value: p => p.frequency,
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb(p) {
    const s = leg(0, -4, 0, 0) + leg(20, -4, 20, 0) + rect(-6, -14, 32, 10, { fill: '#c8ccd2', rx: 5, stroke: '#8e949c', w: 0.6 }) + text(10, -9, p.frequency, { size: 3.6, fill: '#333' });
    return { svg: s, pins: { '1': [0, 0], '2': [20, 0] }, box: [-6, -14, 32, 15] };
  },
  sch: () => D.schCrystal(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0 }, '2': { x: 20, y: 0 } }, `<rect x="-8" y="-6" width="36" height="12" rx="6"/>`, [-9, -7, 38, 14]),
  sim: () => [],
};

// ───────── LEDs / diodes ─────────
function ledVf(p) { return (LED_COLORS[p.color] || LED_COLORS.Red).vf; }

const led = {
  type: 'led', bendable: true, title: 'LED', category: 'Output', prefix: 'LED',
  description: 'Light-emitting diode. Current flows from the long leg (anode +) to the short leg (cathode −). Always use a series resistor.',
  keywords: 'light diode lamp indicator',
  props: [
    { key: 'color', label: 'Colour', kind: 'select', default: 'Red', options: Object.keys(LED_COLORS) },
    { key: 'size', label: 'Size', kind: 'select', default: '5mm', options: ['3mm', '5mm'] },
  ],
  value: p => p.color,
  pins: [{ id: 'cathode', name: 'Cathode (−)', kind: 'passive', desc: 'Short leg, flat side of the rim. Goes towards GND.' }, { id: 'anode', name: 'Anode (+)', kind: 'passive', desc: 'Long (bent) leg. Goes towards + / the signal.' }],
  bb(p) {
    const c = LED_COLORS[p.color] || LED_COLORS.Red, big = p.size !== '3mm';
    const w = big ? 14 : 10, x0 = 5 - w / 2, top = big ? -30 : -24;
    let s = leg(0, -9, 0, 0) + path('M 10 -9 L 10 -5 L 12 -3 L 10 -1 L 10 0', { stroke: D.LEG, w: 1.6 });
    s += rect(x0 - 1.5, -10, w + 3, 2.6, { fill: c.fill, opacity: 0.9 }) + rect(x0 - 1.5, -10, 2, 2.6, { fill: '#000', opacity: 0.18 });
    s += path(`M ${x0} -8.5 L ${x0} ${top + w / 2} A ${w / 2} ${w / 2} 0 0 1 ${x0 + w} ${top + w / 2} L ${x0 + w} -8.5 Z`, { fill: c.fill, opacity: 0.88, stroke: 'rgba(0,0,0,.25)', w: 0.5 });
    s += path(`M ${x0 + 2.5} ${top + w / 2} A ${w / 2 - 2.5} ${w / 2 - 2.5} 0 0 1 ${x0 + 5} ${top + 2.6}`, { stroke: '#fff', w: 1.2, opacity: 0.6 });
    s += text(10, 4.5, '+', { size: 4, fill: '#c22', weight: 700 });
    return { svg: s, pins: { cathode: [0, 0], anode: [10, 0] }, box: [x0 - 2, top, w + 4, -top + 5], glow: [5, top + w / 2 + 2, w / 2] };
  },
  sch: p => D.schDiode({ led: true, color: (LED_COLORS[p.color] || LED_COLORS.Red).fill }),
  pcb: p => D.fpRadial(['anode', 'cathode'], p.size === '3mm' ? 14 : 20),
  sim: p => [{ t: 'D', n: 'D', a: 'anode', k: 'cathode', vf: ledVf(p), imax: 0.03, led: true }],
  simState(p, r) {
    const i = r.i.D || 0;
    return { brightness: Math.max(0, Math.min(1, i / 0.015)), burnt: i > 0.045, current: i };
  },
  overlay(p, st, view) {
    if (!st) return '';
    const c = LED_COLORS[p.color] || LED_COLORS.Red;
    if (view === 'bb') {
      const big = p.size !== '3mm', w = big ? 14 : 10, top = big ? -30 : -24;
      return (st.burnt ? smoke(5, top + 4) : glow(5, top + w / 2 + 2, w / 2 - 0.5, c.glow, st.brightness));
    }
    if (view === 'sch') return st.burnt ? smoke(20, -6) : glow(20, 0, 5, c.glow, st.brightness);
    return '';
  },
};

const rgbled = {
  type: 'rgb-led', bendable: true, title: 'RGB LED (common cathode)', category: 'Output', prefix: 'LED',
  description: 'Three LEDs (red, green, blue) in one package sharing the long cathode leg (GND). Mix colours by driving each leg.',
  keywords: 'rgb led colour multicolor',
  props: [],
  value: () => 'RGB',
  pins: [{ id: 'red', name: 'Red anode', kind: 'passive' }, { id: 'cathode', name: 'Common cathode (−)', kind: 'passive', desc: 'Longest leg → GND' }, { id: 'green', name: 'Green anode', kind: 'passive' }, { id: 'blue', name: 'Blue anode', kind: 'passive' }],
  bb() {
    let s = leg(0, -9, 0, 0) + leg(10, -9, 10, 0) + leg(20, -9, 20, 0) + leg(30, -9, 30, 0);
    s += path('M 5 -9 L 5 -28 A 10 10 0 0 1 25 -28 L 25 -9 Z', { fill: '#eef0f4', opacity: 0.92, stroke: 'rgba(0,0,0,.2)', w: 0.5 }) + rect(3, -10, 24, 2.6, { fill: '#e6e8ec' });
    s += text(0, 4.5, 'R', { size: 3.2, fill: '#c22' }) + text(20, 4.5, 'G', { size: 3.2, fill: '#2a2' }) + text(30, 4.5, 'B', { size: 3.2, fill: '#33c' });
    return { svg: s, pins: { red: [0, 0], cathode: [10, 0], green: [20, 0], blue: [30, 0] }, box: [-2, -38, 34, 43] };
  },
  sch: () => D.schRGB(),
  pcb: () => D.footprint({ red: { x: 0, y: 0, shape: 'rect' }, cathode: { x: 10, y: 0 }, green: { x: 20, y: 0 }, blue: { x: 30, y: 0 } }, `<circle cx="15" cy="0" r="11"/>`, [3, -12, 24, 24]),
  sim: () => [{ t: 'D', n: 'R', a: 'red', k: 'cathode', vf: 1.9, led: true }, { t: 'D', n: 'G', a: 'green', k: 'cathode', vf: 2.9, led: true }, { t: 'D', n: 'B', a: 'blue', k: 'cathode', vf: 3.0, led: true }],
  simState(p, r) {
    const b = k => Math.max(0, Math.min(1, (r.i[k] || 0) / 0.015));
    return { r: b('R'), g: b('G'), b: b('B'), burnt: ['R', 'G', 'B'].some(k => (r.i[k] || 0) > 0.045) };
  },
  overlay(p, st, view) {
    if (!st) return '';
    const m = Math.max(st.r, st.g, st.b);
    if (st.burnt) return smoke(15, -30);
    const col = `rgb(${Math.round(255 * st.r / (m || 1))},${Math.round(255 * st.g / (m || 1))},${Math.round(255 * st.b / (m || 1))})`;
    return view === 'bb' ? glow(15, -26, 9, col, m) : view === 'sch' ? glow(18, 0, 6, col, m) : '';
  },
};

const DIODES = {
  '1N4007': { vf: 0.75, n: 1.9, desc: 'General-purpose rectifier' },
  '1N4148': { vf: 0.68, n: 1.8, desc: 'Small-signal switching diode' },
  '1N5819 (Schottky)': { vf: 0.32, n: 1.1, desc: 'Low forward drop' },
  'Zener 5.1V': { vf: 0.7, n: 1.8, zener: 5.1, desc: 'Regulates to 5.1V in reverse' },
  'Zener 3.3V': { vf: 0.7, n: 1.8, zener: 3.3, desc: 'Regulates to 3.3V in reverse' },
};
const diode = {
  type: 'diode', bendable: true, title: 'Diode', category: 'Basic', prefix: 'D',
  description: 'Lets current flow one way only (from anode to the striped cathode).',
  keywords: 'rectifier 1n4007 1n4148 schottky zener flyback',
  props: [{ key: 'model', label: 'Type', kind: 'select', default: '1N4007', options: Object.keys(DIODES) }],
  value: p => p.model,
  pins: [{ id: 'anode', name: 'Anode (+)', kind: 'passive' }, { id: 'cathode', name: 'Cathode (−)', kind: 'passive', desc: 'Striped end' }],
  bb(p) {
    const small = p.model === '1N4148';
    let s = leg(0, 0, 40, 0);
    s += small ? rect(13, -3, 14, 6, { fill: '#d86d3b', rx: 1.5, opacity: 0.9 }) + rect(23, -3, 2.2, 6, { fill: '#1c1c1c' })
      : rect(12, -4, 16, 8, { fill: '#232323', rx: 1.5 }) + rect(24, -4, 2.4, 8, { fill: '#c9ccd1' });
    return { svg: s, pins: { anode: [0, 0], cathode: [40, 0] }, box: [-1.5, -5, 43, 10] };
  },
  sch: p => D.schDiode({ zener: !!DIODES[p.model]?.zener }),
  pcb: () => { const f = D.fpAxial(40, ['anode', 'cathode']); f.svg += `<line x1="27" y1="-4.5" x2="27" y2="4.5" stroke="${D.SILK}" stroke-width="1.4"/>`; return f; },
  sim(p) {
    const d = DIODES[p.model] || DIODES['1N4007'];
    const el = [{ t: 'D', n: 'D', a: 'anode', k: 'cathode', vf: d.vf, nf: d.n }];
    if (d.zener) el.push({ t: 'D', n: 'Z', a: 'cathode', k: 'anode', vf: d.zener, nf: 1.2 });
    return el;
  },
};

// ───────── Switches ─────────
const pushbutton = {
  type: 'pushbutton', title: 'Pushbutton', category: 'Input', prefix: 'S',
  description: 'Momentary tactile button. Legs on the same side (1+2, 3+4) are always connected; pressing joins the two sides. Place it across the middle gap of the breadboard.',
  keywords: 'button switch tactile momentary push',
  props: [{ key: 'pressed', label: 'Pressed', kind: 'bool', default: false, sim: true, help: 'In simulation, click the button to press it' }],
  pins: [{ id: '1', name: 'Leg 1 (side A)', kind: 'passive' }, { id: '2', name: 'Leg 2 (side A)', kind: 'passive' }, { id: '3', name: 'Leg 3 (side B)', kind: 'passive' }, { id: '4', name: 'Leg 4 (side B)', kind: 'passive' }],
  buses: [['1', '2'], ['3', '4']],
  interactive: 'momentary',
  bb(p) {
    const pr = p.pressed === true || p.pressed === 'true';
    let s = '';
    for (const [x, y] of [[0, 0], [20, 0], [0, 30], [20, 30]]) s += leg(x, y, x + (x ? -2 : 2), y + (y ? -3 : 3), 2);
    s += rect(-2, 3, 24, 24, { fill: '#3b3f45', rx: 2, stroke: '#24272b', w: 0.6 }) + rect(0, 5, 20, 20, { fill: '#4a4f56', rx: 1.5 });
    s += circle(10, 15, pr ? 6.2 : 7, { fill: pr ? '#1a1a1a' : '#222', stroke: '#000', w: 0.5 }) + circle(10, 15, 4.5, { fill: pr ? '#2e2e2e' : '#363636' });
    for (const [x, y] of [[1.5, 6.5], [18.5, 6.5], [1.5, 23.5], [18.5, 23.5]]) s += circle(x, y, 1, { fill: '#2a2d31' });
    return { svg: s, pins: { '1': [0, 0], '2': [0, 30], '3': [20, 0], '4': [20, 30] }, box: [-2, -1, 24, 32] };
  },
  sch: () => D.schButton4(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 0, y: 30 }, '3': { x: 20, y: 0 }, '4': { x: 20, y: 30 } }, `<rect x="-4" y="3" width="28" height="24"/><circle cx="10" cy="15" r="7"/>`, [-6, -5, 32, 40]),
  sim: p => [{ t: 'SW', n: 'S', a: '1', b: '3', closed: p.pressed === true || p.pressed === 'true' }],
};

const slideswitch = {
  type: 'slide-switch', title: 'Slide Switch (SPDT)', category: 'Input', prefix: 'S',
  description: 'The middle pin connects to either the left or the right pin depending on the slider.',
  keywords: 'switch toggle spdt slide on off',
  props: [{ key: 'position', label: 'Slider', kind: 'select', default: 'Left', options: ['Left', 'Right'], sim: true }],
  pins: [{ id: '1', name: 'Left', kind: 'passive' }, { id: '2', name: 'Common', kind: 'passive', desc: 'Middle pin' }, { id: '3', name: 'Right', kind: 'passive' }],
  interactive: 'toggle',
  bb(p) {
    const left = p.position !== 'Right';
    let s = leg(0, -3, 0, 0) + leg(10, -3, 10, 0) + leg(20, -3, 20, 0) + rect(-6, -14, 32, 11, { fill: '#2d2f33', rx: 1.5 }) + rect(-6, -14, 32, 2, { fill: '#c7cbd1' });
    s += rect(left ? 0 : 10, -20, 10, 8, { fill: '#555a60', rx: 1, stroke: '#222', w: 0.5 });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0], '3': [20, 0] }, box: [-6, -20, 32, 21] };
  },
  sch: () => D.schSPDT(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 10, y: 0 }, '3': { x: 20, y: 0 } }, `<rect x="-8" y="-6" width="36" height="12"/>`, [-9, -7, 38, 14]),
  sim: p => [{ t: 'SW', n: 'S', a: '2', b: p.position === 'Right' ? '3' : '1', closed: true }],
};

const toggleswitch = {
  type: 'toggle-switch', title: 'Toggle Switch (on/off)', category: 'Input', prefix: 'S',
  description: 'Simple on/off switch with two pins.',
  keywords: 'switch spst on off power',
  props: [{ key: 'on', label: 'On', kind: 'bool', default: false, sim: true }],
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  interactive: 'toggle',
  bb(p) {
    const on = p.on === true || p.on === 'true';
    let s = leg(0, -3, 0, 0) + leg(20, -3, 20, 0) + rect(-5, -12, 30, 9, { fill: '#c7cbd1', rx: 1.5, stroke: '#8a9098', w: 0.6 }) + circle(10, -12, 4, { fill: '#9aa0a8' });
    s += line(10, -12, on ? 16 : 4, -24, { stroke: '#d9dce0', w: 3 }) + text(10, -6.5, on ? 'ON' : 'OFF', { size: 3.2, fill: '#333', weight: 700 });
    return { svg: s, pins: { '1': [0, 0], '2': [20, 0] }, box: [-5, -26, 30, 27] };
  },
  sch: () => D.schSwitch(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 20, y: 0 } }, `<rect x="-7" y="-6" width="34" height="12"/>`, [-8, -7, 36, 14]),
  sim: p => [{ t: 'SW', n: 'S', a: '1', b: '2', closed: p.on === true || p.on === 'true' }],
};

// ───────── Transistors / MOSFET / regulator ─────────
const BJTS = {
  '2N2222 (NPN)': { order: ['E', 'B', 'C'], pnp: false, beta: 150 },
  '2N3904 (NPN)': { order: ['E', 'B', 'C'], pnp: false, beta: 200 },
  'BC547 (NPN)': { order: ['C', 'B', 'E'], pnp: false, beta: 250 },
  '2N3906 (PNP)': { order: ['E', 'B', 'C'], pnp: true, beta: 180 },
  'BC557 (PNP)': { order: ['C', 'B', 'E'], pnp: true, beta: 220 },
};
function to92bb(label, ids) {
  let s = leg(0, -6, 0, 0) + leg(10, -6, 10, 0) + leg(20, -6, 20, 0);
  s += path('M -3 -6 L -3 -18 Q -3 -25 10 -25 Q 23 -25 23 -18 L 23 -6 Z', { fill: '#2b2b2b', stroke: '#111', w: 0.5 }) + rect(-3, -8, 26, 2.5, { fill: '#3a3a3a' });
  s += text(10, -16, label, { size: 3.3, fill: '#ddd', weight: 600 });
  ids.forEach((id, i) => s += text(i * 10, 4.5, id, { size: 3.2, fill: '#666' }));
  return { svg: s, pins: Object.fromEntries(ids.map((id, i) => [id, [i * 10, 0]])), box: [-3, -25, 26, 31] };
}
const transistor = {
  type: 'transistor', bendable: true, title: 'Transistor (BJT)', category: 'Basic', prefix: 'Q',
  description: 'A small current into the Base lets a larger current flow from Collector to Emitter (NPN). Used as an electronic switch.',
  keywords: 'npn pnp bjt 2n2222 bc547 2n3904 2n3906 switch amplifier',
  props: [{ key: 'model', label: 'Model', kind: 'select', default: '2N2222 (NPN)', options: Object.keys(BJTS) }],
  value: p => p.model.split(' ')[0],
  pins: [{ id: 'B', name: 'Base', kind: 'passive', desc: 'Control pin – use a resistor (≈1kΩ)' }, { id: 'C', name: 'Collector', kind: 'passive' }, { id: 'E', name: 'Emitter', kind: 'passive' }],
  bb: p => to92bb(p.model.split(' ')[0], (BJTS[p.model] || BJTS['2N2222 (NPN)']).order),
  sch: p => D.schBJT((BJTS[p.model] || {}).pnp),
  pcb: p => D.fpTO92((BJTS[p.model] || BJTS['2N2222 (NPN)']).order),
  sim: p => { const m = BJTS[p.model] || BJTS['2N2222 (NPN)']; return [{ t: 'Q', n: 'Q', c: 'C', b: 'B', e: 'E', pnp: m.pnp, beta: m.beta }]; },
};

const MOSFETS = { 'IRLZ44N (logic N)': { p: false, vth: 1.5, k: 20 }, 'IRF520 (N)': { p: false, vth: 3.5, k: 3 }, 'IRF9540 (P)': { p: true, vth: 3, k: 3 } };
function to220bb(label, ids) {
  let s = '';
  ids.forEach((id, i) => s += leg(i * 10, -10, i * 10, 0, 2));
  s += rect(-9, -48, 38, 16, { fill: '#c2c6cc', stroke: '#8d939b', w: 0.6 }) + circle(10, -41, 3.4, { fill: '#e8e8e8', stroke: '#8d939b', w: 0.6 });
  s += rect(-9, -33, 38, 23, { fill: '#262626', rx: 1 }) + text(10, -22, label, { size: 3.4, fill: '#eee', weight: 600 });
  ids.forEach((id, i) => s += text(i * 10, 4.5, id, { size: 3.2, fill: '#666' }));
  return { svg: s, pins: Object.fromEntries(ids.map((id, i) => [id, [i * 10, 0]])), box: [-9, -48, 38, 54] };
}
const mosfet = {
  type: 'mosfet', title: 'MOSFET', category: 'Basic', prefix: 'Q',
  description: 'Voltage-controlled switch for big loads (motors, LED strips). Gate voltage turns Drain→Source on.',
  keywords: 'mosfet fet irlz44n irf520 power switch',
  props: [{ key: 'model', label: 'Model', kind: 'select', default: 'IRLZ44N (logic N)', options: Object.keys(MOSFETS) }],
  value: p => p.model.split(' ')[0],
  pins: [{ id: 'G', name: 'Gate', kind: 'passive' }, { id: 'D', name: 'Drain', kind: 'passive' }, { id: 'S', name: 'Source', kind: 'passive' }],
  bb: p => to220bb(p.model.split(' ')[0], ['G', 'D', 'S']),
  sch: p => D.schMOSFET((MOSFETS[p.model] || {}).p),
  pcb: () => D.fpTO220(['G', 'D', 'S']),
  sim: p => { const m = MOSFETS[p.model] || MOSFETS['IRLZ44N (logic N)']; return [{ t: 'M', n: 'M', d: 'D', g: 'G', s: 'S', p: m.p, vth: m.vth, k: m.k }]; },
};

const REGS = { '7805 (5V)': 5, '7809 (9V)': 9, '7812 (12V)': 12, 'LM1117 (3.3V)': 3.3 };
const regulator = {
  type: 'regulator', title: 'Voltage Regulator', category: 'Power', prefix: 'U',
  description: 'Turns a higher input voltage into a steady lower one (e.g. 9V → 5V). Pins: IN, GND, OUT.',
  keywords: '7805 regulator ldo lm1117 power supply 5v 3.3v',
  props: [{ key: 'model', label: 'Model', kind: 'select', default: '7805 (5V)', options: Object.keys(REGS) }],
  value: p => p.model.split(' ')[0],
  pins: [{ id: 'IN', name: 'Input', kind: 'power' }, { id: 'GND', name: 'Ground', kind: 'gnd' }, { id: 'OUT', name: 'Output', kind: 'power' }],
  bb: p => to220bb(p.model.split(' ')[0], ['IN', 'GND', 'OUT']),
  sch: p => D.schRegulator(p.model.split(' ')[0]),
  pcb: () => D.fpTO220(['IN', 'GND', 'OUT']),
  sim: p => [{ t: 'REG', n: 'U', in: 'IN', out: 'OUT', gnd: 'GND', v: REGS[p.model] || 5, drop: p.model.startsWith('LM1117') ? 1.1 : 2 }],
};

// ───────── Power sources ─────────
const battery9v = {
  type: 'battery-9v', title: '9V Battery', category: 'Power', prefix: 'BAT',
  description: 'A 9-volt battery with snap leads. Red lead = +, black lead = −. Plug the leads into the breadboard power rails.',
  keywords: 'battery 9v power supply source',
  props: [],
  value: () => '9V',
  pins: [{ id: '+', name: 'Positive (+)', kind: 'power', desc: 'Red lead' }, { id: '-', name: 'Negative (−)', kind: 'gnd', desc: 'Black lead' }],
  bb() {
    let s = path('M -32 -14 C -16 -14 -12 0 -2 0', { stroke: '#d22', w: 2.6 }) + path('M -32 -4 C -18 -4 -14 10 -2 10', { stroke: '#222', w: 2.6 });
    s += rect(-2, -1.2, 3, 2.4, { fill: '#cfcfcf' }) + rect(-2, 8.8, 3, 2.4, { fill: '#cfcfcf' });
    s += rect(-92, -36, 60, 50, { fill: '#2a2a2a', rx: 3 }) + rect(-92, -36, 60, 22, { fill: '#e2b23a', rx: 3 }) + rect(-92, -18, 60, 4, { fill: '#e2b23a' });
    s += rect(-33, -30, 5, 10, { fill: '#b6bcc4', rx: 1 }) + rect(-33, -12, 5, 10, { fill: '#b6bcc4', rx: 1 });
    s += text(-62, -26, '9V', { size: 10, weight: 800, fill: '#222' }) + text(-62, 0, 'BATTERY', { size: 5, fill: '#eee', weight: 700 });
    return { svg: s, pins: { '+': [0, 0], '-': [0, 10] }, box: [-92, -36, 94, 50] };
  },
  sch: () => D.schBattery(2),
  pcb: () => D.footprint({ '+': { x: 0, y: 0, shape: 'rect' }, '-': { x: 10, y: 0 } }, `<rect x="-6" y="-6" width="22" height="12"/><text x="-9" y="2" font-size="5" fill="${D.SILK}" stroke="none">+</text>`, [-10, -7, 28, 14]),
  sim: () => [{ t: 'V', n: 'V', p: '+', m: '-', v: 9, r: 1.5 }],
};

const aapack = {
  type: 'battery-aa', title: 'AA Battery Pack', category: 'Power', prefix: 'BAT',
  description: 'Holder for AA cells (1.5V each). Red lead = +, black lead = −.',
  keywords: 'battery aa pack holder cells power',
  props: [{ key: 'cells', label: 'Cells', kind: 'select', default: '4', options: ['2', '3', '4', '6'] }],
  value: p => (Number(p.cells || 4) * 1.5) + 'V',
  pins: [{ id: '+', name: 'Positive (+)', kind: 'power', desc: 'Red lead' }, { id: '-', name: 'Negative (−)', kind: 'gnd', desc: 'Black lead' }],
  bb(p) {
    const n = Number(p.cells || 4), h = n * 16 + 8, y0 = 5 - h / 2;
    let s = path(`M -30 ${y0 + 8} C -14 ${y0 + 8} -12 0 -2 0`, { stroke: '#d22', w: 2.4 }) + path(`M -30 ${y0 + 16} C -16 ${y0 + 16} -12 10 -2 10`, { stroke: '#222', w: 2.4 });
    s += rect(-2, -1.2, 3, 2.4, { fill: '#cfcfcf' }) + rect(-2, 8.8, 3, 2.4, { fill: '#cfcfcf' });
    s += rect(-100, y0, 70, h, { fill: '#1f1f1f', rx: 3 });
    for (let i = 0; i < n; i++) {
      const y = y0 + 5 + i * 16;
      s += rect(-96, y, 60, 13, { fill: '#2c2c2c', rx: 6 }) + rect(-96, y, 18, 13, { fill: '#c0c4ca', rx: 5 }) + rect(-82, y, 40, 13, { fill: '#d6493a' }) + text(-62, y + 6.5, 'AA 1.5V', { size: 3.8, fill: '#fff', weight: 700 });
    }
    return { svg: s, pins: { '+': [0, 0], '-': [0, 10] }, box: [-100, y0, 102, h] };
  },
  sch: p => D.schBattery(Math.min(4, Number(p.cells || 4))),
  pcb: () => battery9v.pcb(),
  sim: p => [{ t: 'V', n: 'V', p: '+', m: '-', v: 1.5 * Number(p.cells || 4), r: 0.15 * Number(p.cells || 4) }],
};

const supply = {
  type: 'power-supply', title: 'DC Power Supply', category: 'Power', prefix: 'PS',
  description: 'Adjustable bench power supply. Set the voltage in the Inspector.',
  keywords: 'power supply bench dc adjustable source lab',
  props: [{ key: 'voltage', label: 'Voltage', kind: 'combo', default: '5V', options: ['3.3V', '5V', '9V', '12V', '24V'] }],
  value: p => p.voltage,
  views: ['bb', 'sch'],
  pins: [{ id: '+', name: 'Positive (+)', kind: 'power' }, { id: '-', name: 'Negative (−)', kind: 'gnd' }],
  bb(p) {
    let s = path('M -30 -16 C -14 -16 -12 0 -2 0', { stroke: '#d22', w: 2.4 }) + path('M -30 -4 C -16 -4 -12 10 -2 10', { stroke: '#222', w: 2.4 });
    s += rect(-2, -1.2, 3, 2.4, { fill: '#cfcfcf' }) + rect(-2, 8.8, 3, 2.4, { fill: '#cfcfcf' });
    s += rect(-110, -40, 80, 56, { fill: '#e8e9ec', rx: 4, stroke: '#9aa', w: 0.8 }) + rect(-104, -34, 46, 18, { fill: '#10261a', rx: 2 });
    s += text(-81, -25, String(p.voltage).replace(/\s/g, ''), { size: 9, fill: '#4dff88', family: D.MONO, weight: 700 });
    s += circle(-44, -25, 7, { fill: '#555', stroke: '#333' }) + circle(-90, 3, 4.5, { fill: '#d22' }) + circle(-72, 3, 4.5, { fill: '#222' });
    return { svg: s, pins: { '+': [0, 0], '-': [0, 10] }, box: [-110, -40, 112, 56] };
  },
  sch: () => D.schCircleSym('', { extra: text(13, -6, '+', { size: 6 }) + text(27, -6, '−', { size: 6 }) + line(20, -6, 20, 6, { w: 0.9 }) }),
  sim: p => [{ t: 'V', n: 'V', p: '+', m: '-', v: parseValue(p.voltage) || 5, r: 0.05 }],
};
supply.sch = () => { const s = D.schCircleSym('', { extra: text(12, -7, '+', { size: 6 }) + line(16, -3, 24, -3) + line(16, 3, 24, 3) }); return { ...s, pins: { '+': [0, 0], '-': [40, 0] } }; };

// ───────── Outputs ─────────
const buzzer = {
  type: 'buzzer', title: 'Buzzer', category: 'Output', prefix: 'BZ',
  description: 'Active buzzer: beeps when powered (+ to the signal, − to GND).',
  keywords: 'buzzer piezo beeper sound alarm',
  props: [],
  pins: [{ id: '+', name: 'Positive (+)', kind: 'passive' }, { id: '-', name: 'Negative (−)', kind: 'passive' }],
  bb() {
    let s = circle(10, -2, 13, { fill: '#1d1d1d', stroke: '#000', w: 0.6 }) + circle(10, -2, 3, { fill: '#0b0b0b' }) + circle(10, -2, 9, { stroke: '#2e2e2e', w: 0.8 }) + text(1, -9, '+', { size: 5, fill: '#ddd' });
    return { svg: s, pins: { '+': [0, 0], '-': [20, 0] }, box: [-3, -15, 26, 26] };
  },
  sch: () => D.schBuzzer(),
  pcb: () => D.fpRadial(['+', '-'], 26, 20),
  sim: () => [{ t: 'R', n: 'R', a: '+', b: '-', r: 220, onlyForward: true }],
  simState: (p, r) => ({ on: (r.i.R || 0) > 0.004 }),
  overlay: (p, st, view) => st?.on && view !== 'pcb' ? `<g class="sim-sound" pointer-events="none" stroke="#e8590c" fill="none" stroke-width="1.2"><path d="M 26 -10 q 5 8 0 16"/><path d="M 31 -14 q 8 12 0 24"/></g>` : '',
};

const speaker = {
  type: 'speaker', title: 'Speaker', category: 'Output', prefix: 'SPK',
  description: '8Ω speaker. Drive it with tone() through a resistor or an amplifier.',
  keywords: 'speaker sound audio tone',
  props: [],
  pins: [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }],
  bb() {
    let s = path('M 0 0 C 0 -10 4 -12 4 -16', { stroke: '#d22', w: 1.8 }) + path('M 10 0 C 10 -10 16 -12 16 -16', { stroke: '#222', w: 1.8 });
    s += circle(10, -34, 20, { fill: '#2b2b2b', stroke: '#111' }) + circle(10, -34, 14, { fill: '#3a3a3a' }) + circle(10, -34, 5, { fill: '#555' });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-10, -54, 40, 55] };
  },
  sch: () => D.schSpeaker(),
  pcb: () => D.fpHeader(['1', '2']),
  sim: () => [{ t: 'R', n: 'R', a: '1', b: '2', r: 8 }],
};

const motor = {
  type: 'dc-motor', title: 'DC Motor', category: 'Output', prefix: 'M',
  description: 'Spins when current flows; reverse the wires to reverse direction. Needs a transistor/driver – an Arduino pin cannot power it directly.',
  keywords: 'motor dc hobby fan spin',
  props: [],
  pins: [{ id: '1', name: 'Lead 1', kind: 'passive' }, { id: '2', name: 'Lead 2', kind: 'passive' }],
  bb() {
    let s = path('M 0 0 C 0 -8 2 -10 2 -14', { stroke: '#d22', w: 1.8 }) + path('M 10 0 C 10 -8 8 -10 8 -14', { stroke: '#222', w: 1.8 });
    s += rect(-12, -50, 34, 36, { fill: '#c6cad0', rx: 6, stroke: '#8f959c', w: 0.8 }) + rect(-12, -50, 34, 6, { fill: '#aeb3ba', rx: 3 }) + rect(3, -58, 4, 8, { fill: '#8f959c' });
    s += text(5, -30, 'M', { size: 9, weight: 800, fill: '#555' });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-12, -70, 34, 71] };
  },
  sch: () => D.schCircleSym('M'),
  pcb: () => D.fpHeader(['1', '2']),
  sim: () => [{ t: 'R', n: 'R', a: '1', b: '2', r: 10 }],
  simState: (p, r) => ({ speed: Math.max(-1, Math.min(1, (r.i.R || 0) / 0.25)) }),
  overlay(p, st, view) {
    if (!st || Math.abs(st.speed) < 0.08 || view === 'pcb') return '';
    const cx = view === 'bb' ? 5 : 20, cy = view === 'bb' ? -62 : 0, dur = (1.2 / Math.abs(st.speed)).toFixed(2);
    return `<g pointer-events="none" transform="translate(${cx} ${cy})"><g class="sim-spin" style="animation-duration:${dur}s;animation-direction:${st.speed > 0 ? 'normal' : 'reverse'}"><rect x="-14" y="-1.5" width="28" height="3" rx="1.5" fill="#e8590c"/><rect x="-1.5" y="-14" width="3" height="28" rx="1.5" fill="#e8590c" opacity=".8"/></g></g>`;
  },
};

const servo = {
  type: 'servo', title: 'Servo Motor', category: 'Output', prefix: 'M',
  description: 'Hobby servo: brown = GND, red = 5V, orange = signal (PWM pin). Rotates to an angle you set in code.',
  keywords: 'servo sg90 motor angle pwm',
  props: [{ key: 'angle', label: 'Angle', kind: 'range', default: 90, min: 0, max: 180, unit: '°', help: 'Horn position (preview)' }],
  pins: [{ id: 'GND', name: 'Ground (brown)', kind: 'gnd' }, { id: 'V+', name: 'Power 5V (red)', kind: 'power' }, { id: 'SIG', name: 'Signal (orange)', kind: 'in' }],
  bb(p) {
    const ang = Number(p.angle ?? 90) - 90;
    let s = '';
    [['#6b3b1f', 0], ['#d22', 10], ['#ef8a17', 20]].forEach(([c, x]) => s += path(`M ${x} -4 C ${x} -14 ${6 + x / 2} -14 ${6 + x / 2} -22`, { stroke: c, w: 2 }));
    s += rect(-5, -6, 30, 6, { fill: '#1d1d1d', rx: 1 });
    s += rect(-14, -66, 48, 44, { fill: '#2c64c4', rx: 3 }) + rect(-20, -52, 60, 6, { fill: '#2c64c4', rx: 2 }) + text(10, -30, 'SG90', { size: 5, fill: '#dde8ff', weight: 700 });
    s += circle(0, -52, 9, { fill: '#2457ad' }) + `<g transform="rotate(${ang} 0 -52)"><path d="M -3 -52 L -2 -78 Q 0 -81 2 -78 L 3 -52 Z" fill="#f2f2f2" stroke="#bbb" stroke-width=".6"/><circle cx="0" cy="-52" r="4.5" fill="#f2f2f2" stroke="#bbb" stroke-width=".6"/></g>`;
    return { svg: s, pins: { GND: [0, 0], 'V+': [10, 0], SIG: [20, 0] }, box: [-20, -82, 60, 83] };
  },
  sch: () => D.schBox({ left: ['SIG', 'V+', 'GND'], title: 'SERVO', names: { 'V+': '+5V' }, width: 40 }),
  pcb: () => D.fpHeader(['GND', 'V+', 'SIG']),
  sim: () => [{ t: 'R', n: 'R', a: 'V+', b: 'GND', r: 500 }, { t: 'R', n: 'S', a: 'SIG', b: 'GND', r: 1e6 }],
};

// ───────── Instruments ─────────
const multimeter = {
  type: 'multimeter', title: 'Multimeter', category: 'Tools', prefix: 'MM',
  description: 'Measures voltage (V), current (A) or resistance (Ω) between its red (V) and black (COM) probes while simulating.',
  keywords: 'meter voltmeter ammeter ohmmeter measure probe test',
  props: [{ key: 'mode', label: 'Mode', kind: 'select', default: 'Voltage (V)', options: ['Voltage (V)', 'Current (A)', 'Resistance (Ω)'] }],
  views: ['bb', 'sch'],
  pins: [{ id: 'COM', name: 'COM (black probe)', kind: 'passive' }, { id: 'V', name: 'V/Ω/A (red probe)', kind: 'passive' }],
  bb(p) {
    let s = path('M 0 0 C 0 -20 -20 -20 -24 -36', { stroke: '#222', w: 2 }) + path('M 10 0 C 10 -20 26 -24 24 -36', { stroke: '#d22', w: 2 });
    s += rect(-1.2, -6, 2.4, 6, { fill: '#c0c0c0' }) + rect(8.8, -6, 2.4, 6, { fill: '#c0c0c0' });
    s += rect(-30, -110, 70, 76, { fill: '#f2c230', rx: 6, stroke: '#b8901a', w: 0.8 }) + rect(-24, -104, 58, 24, { fill: '#9fb39a', rx: 2 });
    s += circle(5, -58, 12, { fill: '#2b2b2b' }) + line(5, -58, 5, -68, { stroke: '#eee', w: 2 });
    s += text(5, -38, p.mode?.split(' ')[0] || 'Voltage', { size: 4.2, fill: '#3a2c00', weight: 700 });
    return { svg: s, pins: { COM: [0, 0], V: [10, 0] }, box: [-30, -110, 70, 111] };
  },
  sch: () => { const s = D.schCircleSym('V'); return { ...s, pins: { V: [0, 0], COM: [40, 0] } }; },
  sim(p) {
    const m = p.mode || 'Voltage (V)';
    if (m.startsWith('Current')) return [{ t: 'R', n: 'A', a: 'V', b: 'COM', r: 0.01 }];
    if (m.startsWith('Resistance')) return [{ t: 'I', n: 'I', p: 'V', m: 'COM', i: 1e-3 }];
    return [{ t: 'R', n: 'R', a: 'V', b: 'COM', r: 1e7 }];
  },
  simState(p, r) {
    const m = p.mode || 'Voltage (V)';
    const v = (r.v.V ?? 0) - (r.v.COM ?? 0);
    if (m.startsWith('Current')) return { text: formatValue(r.i.A || 0, 'A') };
    if (m.startsWith('Resistance')) return { text: Math.abs(v) > 1000 ? 'OL' : formatValue(Math.abs(v) / 1e-3, 'Ω') };
    return { text: (Math.abs(v) < 1e-4 ? '0.00' : v.toFixed(2)) + ' V' };
  },
  overlay(p, st, view) {
    if (!st) return '';
    if (view === 'bb') return `<text x="5" y="-92" font-size="12" text-anchor="middle" dominant-baseline="central" font-family="${D.MONO}" font-weight="700" fill="#1b2a18" pointer-events="none">${st.text}</text>`;
    return `<g pointer-events="none"><rect x="2" y="-26" width="36" height="12" rx="2" fill="#203a1c"/><text x="20" y="-20" font-size="7" text-anchor="middle" dominant-baseline="central" font-family="${D.MONO}" fill="#7dff8a">${st.text}</text></g>`;
  },
};

const oscilloscope = {
  type: 'oscilloscope', title: 'Oscilloscope', category: 'Tools', prefix: 'OSC',
  description: 'Shows how voltages change over time while simulating — watch capacitors charge and 555 timers oscillate. CH1/CH2 are measured against GND.',
  keywords: 'oscilloscope scope waveform graph signal time',
  props: [{ key: 'volts', label: 'Volts / division', kind: 'select', default: '2', options: ['0.5', '1', '2', '5'] }, { key: 'window', label: 'Time window', kind: 'select', default: '2 s', options: ['0.1 s', '0.5 s', '2 s'] }],
  views: ['bb', 'sch'],
  pins: [{ id: 'CH1', name: 'Channel 1 (yellow probe)', kind: 'passive' }, { id: 'CH2', name: 'Channel 2 (blue probe)', kind: 'passive' }, { id: 'GND', name: 'Ground clip', kind: 'passive' }],
  bb() {
    let s = path('M 0 0 C 0 -16 -18 -16 -22 -30', { stroke: '#e6b800', w: 2 }) + path('M 10 0 C 10 -16 12 -20 10 -30', { stroke: '#2d63c8', w: 2 }) + path('M 20 0 C 20 -16 36 -16 40 -30', { stroke: '#222', w: 2 });
    for (const x of [0, 10, 20]) s += rect(x - 1.2, -6, 2.4, 6, { fill: '#c0c0c0' });
    s += rect(-60, -140, 140, 110, { fill: '#3a3f46', rx: 6 }) + rect(-52, -132, 100, 76, { fill: '#0b1a12', rx: 2 });
    for (let i = 1; i < 5; i++) s += line(-52 + i * 20, -132, -52 + i * 20, -56, { stroke: '#1d3b2a', w: 0.4 });
    for (let i = 1; i < 4; i++) s += line(-52, -132 + i * 19, 48, -132 + i * 19, { stroke: '#1d3b2a', w: 0.4 });
    s += circle(64, -120, 6, { fill: '#555' }) + circle(64, -100, 6, { fill: '#555' }) + text(-2, -44, 'CH1  CH2  GND', { size: 5, fill: '#ccc' });
    return { svg: s, pins: { CH1: [0, 0], CH2: [10, 0], GND: [20, 0] }, box: [-60, -140, 140, 141] };
  },
  sch: () => D.schBox({ left: ['CH1', 'CH2', 'GND'], title: 'SCOPE', width: 40 }),
  sim: () => [{ t: 'R', n: 'R1', a: 'CH1', b: 'GND', r: 1e7 }, { t: 'R', n: 'R2', a: 'CH2', b: 'GND', r: 1e7 }],
  simState(p, r) {
    const win = parseFloat(p.window) || 2;
    const h = r.hist;
    const v1 = (r.v.CH1 ?? 0) - (r.v.GND ?? 0), v2 = (r.v.CH2 ?? 0) - (r.v.GND ?? 0);
    if (!h || !h.t.length) return { now: [v1, v2], win, pts1: [], pts2: [], t: r.t };
    const t1 = h.t[h.t.length - 1], t0 = t1 - win;
    const step = Math.max(1, Math.floor(h.t.length / 300));
    const pts1 = [], pts2 = [];
    for (let i = 0; i < h.t.length; i += step) { if (h.t[i] < t0) continue; pts1.push([(h.t[i] - t0) / win, h.ch1[i]]); pts2.push([(h.t[i] - t0) / win, h.ch2[i]]); }
    return { now: [v1, v2], win, pts1, pts2, t: r.t };
  },
  overlay(p, st, view) {
    if (!st || view !== 'bb') return '';
    const vd = parseFloat(p.volts) || 1;
    const X = f => -52 + f * 100, Y = v => -56 - Math.max(-1, Math.min(77, v / vd * 19));
    const pl = (pts, c) => pts.length > 1 ? `<polyline points="${pts.map(([f, v]) => X(f).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" fill="none" stroke="${c}" stroke-width="1"/>` : `<line x1="-52" x2="48" y1="${Y(c === '#ffd23f' ? st.now[0] : st.now[1])}" y2="${Y(c === '#ffd23f' ? st.now[0] : st.now[1])}" stroke="${c}" stroke-width="1"/>`;
    return `<g pointer-events="none">${pl(st.pts2, '#58a6ff')}${pl(st.pts1, '#ffd23f')}<text x="-50" y="-126" font-size="5" fill="#ffd23f" font-family="${D.MONO}">CH1 ${st.now[0].toFixed(2)}V</text><text x="0" y="-126" font-size="5" fill="#58a6ff" font-family="${D.MONO}">CH2 ${st.now[1].toFixed(2)}V</text><text x="46" y="-60" font-size="4" fill="#7a8" text-anchor="end" font-family="${D.MONO}">${vd}V/div · ${st.win}s</text></g>`;
  },
};

export default [oscilloscope, resistor, potentiometer, photocell, thermistor, capacitor, electrolytic, inductor, crystal, led, rgbled, diode,
  pushbutton, slideswitch, toggleswitch, transistor, mosfet, regulator, battery9v, aapack, supply, buzzer, speaker, motor, servo, multimeter];
