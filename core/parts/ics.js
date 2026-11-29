// DIP integrated circuits, generic IC ("mystery part"), headers and terminals.
import * as D from '../draw.js';
const { rect, circle, text, leg } = D;

export function dipBB(n, label, rowSpacing = 30, pinLabels = null) {
  const pos = D.dipPositions(n, rowSpacing), half = n / 2;
  const w = (half - 1) * 10 + 8, x0 = -4;
  let s = '';
  for (const [, [x, y]] of Object.entries(pos)) s += rect(x - 1.6, y === 0 ? 0 : y - 4, 3.2, 4, { fill: '#b9bec5' });
  s += rect(x0, 4, w, rowSpacing - 8, { fill: '#262626', rx: 1.2 }) + rect(x0, 4, w, 1.3, { fill: '#3a3a3a' });
  s += `<path d="M ${x0} ${rowSpacing / 2 - 3} A 3 3 0 0 1 ${x0} ${rowSpacing / 2 + 3}" fill="#121212"/>` + circle(x0 + 3, rowSpacing - 7, 1, { fill: '#555' });
  s += text(x0 + w / 2, rowSpacing / 2, label, { size: Math.min(5, (w - 8) / Math.max(4, label.length) * 1.7), fill: '#e6e6e6', weight: 600, family: D.MONO });
  return { svg: s, pins: pos, box: [x0, -0.5, w, rowSpacing + 1] };
}

function makeDip({ type, title, n, names, kinds = {}, descs = {}, description, keywords, prefix = 'U', rowSpacing = 30, buses, chip, sim, category = 'ICs' }) {
  const ids = Array.from({ length: n }, (_, i) => String(i + 1));
  const half = n / 2;
  const kindOf = id => kinds[id] || (/^(GND|VSS)$/i.test(names[id]) ? 'gnd' : /^(VCC|VDD|V\+|VCC\d|AVCC)$/i.test(names[id]) ? 'power' : 'io');
  return {
    type, title, category, prefix, description, keywords,
    props: [],
    value: () => chip || title,
    pins: ids.map(id => ({ id, name: `${names[id] || id}`, num: id, kind: kindOf(id), desc: descs[names[id]] || `Pin ${id}` })),
    buses,
    bb: () => dipBB(n, chip || title, rowSpacing),
    sch: () => D.schBox({
      left: ids.slice(0, half), right: ids.slice(half).reverse(), title: chip || title,
      names: Object.fromEntries(ids.map(id => [id, `${id} ${names[id] || ''}`.trim()])),
    }),
    pcb: () => D.fpDIP(n, rowSpacing),
    sim,
  };
}

const PIN555 = { 1: 'GND', 2: 'TRIG', 3: 'OUT', 4: 'RESET', 5: 'CTRL', 6: 'THRES', 7: 'DISCH', 8: 'VCC' };
const timer555 = makeDip({
  type: 'ic-555', title: '555 Timer', chip: 'NE555', n: 8, names: PIN555,
  description: 'Classic timer IC for blinking, tones and pulses. Straddle it across the breadboard\'s middle gap.',
  keywords: '555 timer oscillator astable monostable ne555',
  descs: { TRIG: 'Starts a timing cycle when pulled below 1/3 VCC', THRES: 'Ends the cycle above 2/3 VCC', DISCH: 'Discharges the timing capacitor', OUT: 'Output', RESET: 'Tie to VCC when unused', CTRL: 'Usually 10nF to GND' },
  sim: () => [{ t: 'T555', n: 'T', vcc: '8', gnd: '1', trig: '2', out: '3', reset: '4', ctrl: '5', thres: '6', dis: '7' }],
  simState: (p, r) => ({ out: (r.v['3'] ?? 0) > 1 }),
});

const SR595 = { 1: 'QB', 2: 'QC', 3: 'QD', 4: 'QE', 5: 'QF', 6: 'QG', 7: 'QH', 8: 'GND', 9: "QH'", 10: 'SRCLR', 11: 'SRCLK', 12: 'RCLK', 13: 'OE', 14: 'SER', 15: 'QA', 16: 'VCC' };
const sr595 = makeDip({
  type: 'ic-74hc595', title: '74HC595 Shift Register', chip: '74HC595', n: 16, names: SR595,
  description: 'Turns 3 Arduino pins into 8 outputs. Data on SER, clock on SRCLK, latch with RCLK.',
  keywords: 'shift register 595 serial outputs expander',
  descs: { SER: 'Serial data in', SRCLK: 'Shift clock', RCLK: 'Latch clock', OE: 'Output enable (active low → GND)', SRCLR: 'Clear (active low → VCC)' },
});

const L293 = { 1: 'EN1,2', 2: '1A', 3: '1Y', 4: 'GND', 5: 'GND', 6: '2Y', 7: '2A', 8: 'VCC2', 9: 'EN3,4', 10: '3A', 11: '3Y', 12: 'GND', 13: 'GND', 14: '4Y', 15: '4A', 16: 'VCC1' };
const l293d = makeDip({
  type: 'ic-l293d', title: 'L293D Motor Driver', chip: 'L293D', n: 16, names: L293,
  kinds: { 8: 'power', 16: 'power', 4: 'gnd', 5: 'gnd', 12: 'gnd', 13: 'gnd' },
  description: 'Dual H-bridge: drives two DC motors forwards/backwards. VCC1 = logic 5V, VCC2 = motor supply.',
  keywords: 'motor driver h-bridge l293d',
  buses: [['4', '5', '12', '13']],
});

const LM358 = { 1: 'OUT1', 2: 'IN1-', 3: 'IN1+', 4: 'GND', 5: 'IN2+', 6: 'IN2-', 7: 'OUT2', 8: 'VCC' };
const lm358 = makeDip({ type: 'ic-lm358', title: 'LM358 Op-Amp', chip: 'LM358', n: 8, names: LM358, description: 'Dual operational amplifier.', keywords: 'opamp op-amp amplifier comparator lm358' });

const TINY85 = { 1: 'PB5/RST', 2: 'PB3', 3: 'PB4', 4: 'GND', 5: 'PB0', 6: 'PB1', 7: 'PB2', 8: 'VCC' };
const attiny85 = makeDip({ type: 'ic-attiny85', title: 'ATtiny85', chip: 'ATtiny85', n: 8, names: TINY85, kinds: { 4: 'gnd', 8: 'power' }, category: 'Microcontrollers', description: 'Tiny 8-pin microcontroller (Arduino compatible).', keywords: 'attiny85 microcontroller avr mcu' });

const M328 = { 1: 'RESET', 2: 'D0/RX', 3: 'D1/TX', 4: 'D2', 5: 'D3', 6: 'D4', 7: 'VCC', 8: 'GND', 9: 'XTAL1', 10: 'XTAL2', 11: 'D5', 12: 'D6', 13: 'D7', 14: 'D8', 15: 'D9', 16: 'D10', 17: 'D11/MOSI', 18: 'D12/MISO', 19: 'D13/SCK', 20: 'AVCC', 21: 'AREF', 22: 'GND', 23: 'A0', 24: 'A1', 25: 'A2', 26: 'A3', 27: 'A4/SDA', 28: 'A5/SCL' };
const atmega = makeDip({ type: 'ic-atmega328p', title: 'ATmega328P', chip: 'ATmega328P', n: 28, names: M328, kinds: { 7: 'power', 20: 'power', 8: 'gnd', 22: 'gnd' }, category: 'Microcontrollers', description: 'The chip inside the Arduino Uno — build your own Arduino on a breadboard.', keywords: 'atmega328 avr microcontroller arduino chip', buses: [['8', '22']] });

const NAND = { 1: '1A', 2: '1B', 3: '1Y', 4: '2A', 5: '2B', 6: '2Y', 7: 'GND', 8: '3Y', 9: '3A', 10: '3B', 11: '4Y', 12: '4A', 13: '4B', 14: 'VCC' };
const hc00 = makeDip({ type: 'ic-74hc00', title: '74HC00 Quad NAND', chip: '74HC00', n: 14, names: NAND, description: 'Four 2-input NAND logic gates.', keywords: 'logic gate nand 7400 74hc00' });

const ULN = { 1: 'IN1', 2: 'IN2', 3: 'IN3', 4: 'IN4', 5: 'IN5', 6: 'IN6', 7: 'IN7', 8: 'GND', 9: 'COM', 10: 'OUT7', 11: 'OUT6', 12: 'OUT5', 13: 'OUT4', 14: 'OUT3', 15: 'OUT2', 16: 'OUT1' };
const uln2003 = makeDip({ type: 'ic-uln2003', title: 'ULN2003 Darlington Array', chip: 'ULN2003', n: 16, names: ULN, description: '7 high-current sink drivers — for relays and stepper motors.', keywords: 'uln2003 darlington driver stepper relay' });

const OPTO = { 1: 'ANODE', 2: 'CATHODE', 3: 'NC', 4: 'EMITTER', 5: 'COLLECTOR', 6: 'BASE' };
const opto = makeDip({ type: 'ic-4n35', title: '4N35 Optocoupler', chip: '4N35', n: 6, names: OPTO, kinds: { 3: 'nc' }, description: 'Isolates two circuits using light.', keywords: 'optocoupler opto isolator 4n35 pc817' });

// ───────── Generic IC (mystery part) ─────────
const genericIC = {
  type: 'generic-ic', title: 'Generic IC', category: 'ICs', prefix: 'U',
  description: 'Any DIP chip: choose the number of pins and type their names (comma-separated) — useful for chips not in the library.',
  keywords: 'ic chip dip custom mystery generic part',
  props: [
    { key: 'chip', label: 'Chip label', kind: 'text', default: 'IC' },
    { key: 'pins', label: 'Pins', kind: 'select', default: '8', options: ['4', '6', '8', '14', '16', '18', '20', '24', '28', '40'] },
    { key: 'pinNames', label: 'Pin names', kind: 'textarea', default: '', help: 'Comma-separated, starting at pin 1. e.g. VCC, GND, SDA, SCL' },
    { key: 'width', label: 'Package width', kind: 'select', default: '300 mil', options: ['300 mil', '600 mil'] },
  ],
  value: p => p.chip,
  pins(p) {
    const n = Number(p.pins || 8), names = String(p.pinNames || '').split(',').map(s => s.trim());
    return Array.from({ length: n }, (_, i) => {
      const nm = names[i] || `${i + 1}`;
      return { id: String(i + 1), name: nm, num: String(i + 1), kind: /^gnd$/i.test(nm) ? 'gnd' : /^(vcc|vdd|5v|3v3|vin)$/i.test(nm) ? 'power' : 'io' };
    });
  },
  bb: p => dipBB(Number(p.pins || 8), p.chip || 'IC', p.width === '600 mil' ? 60 : 30),
  sch(p) {
    const n = Number(p.pins || 8), half = n / 2, names = String(p.pinNames || '').split(',').map(s => s.trim());
    const ids = Array.from({ length: n }, (_, i) => String(i + 1));
    return D.schBox({ left: ids.slice(0, half), right: ids.slice(half).reverse(), title: p.chip || 'IC', names: Object.fromEntries(ids.map((id, i) => [id, `${id} ${names[i] || ''}`.trim()])) });
  },
  pcb: p => D.fpDIP(Number(p.pins || 8), p.width === '600 mil' ? 60 : 30),
};

// ───────── Headers / terminals ─────────
const header = {
  type: 'header', title: 'Pin Header', category: 'Connectors', prefix: 'J',
  description: 'Row of pins for connecting wires, modules or other boards.',
  keywords: 'header pins connector male female jumper dupont',
  props: [
    { key: 'pins', label: 'Pins', kind: 'number', default: 4, min: 1, max: 40 },
    { key: 'rows', label: 'Rows', kind: 'select', default: '1', options: ['1', '2'] },
    { key: 'gender', label: 'Type', kind: 'select', default: 'Male', options: ['Male', 'Female'] },
    { key: 'pinNames', label: 'Pin names', kind: 'textarea', default: '', help: 'Optional, comma-separated' },
  ],
  value: p => `${p.pins}-pin`,
  pins(p) {
    const n = Math.max(1, Math.min(40, Number(p.pins || 4))) * (p.rows === '2' ? 2 : 1), names = String(p.pinNames || '').split(',').map(s => s.trim());
    return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: names[i] || `Pin ${i + 1}`, kind: 'passive' }));
  },
  bb(p) {
    const n = Math.max(1, Math.min(40, Number(p.pins || 4))), rows = p.rows === '2' ? 2 : 1, pins = {}, pts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < n; c++) { const id = String(r * n + c + 1); pins[id] = [c * 10, r * 10]; pts.push([c * 10, r * 10]); }
    return { svg: D.headerStrip(pts, { female: p.gender === 'Female' }), pins, box: [-5, -5, n * 10, rows * 10] };
  },
  sch(p) {
    const n = Math.max(1, Math.min(40, Number(p.pins || 4))) * (p.rows === '2' ? 2 : 1), names = String(p.pinNames || '').split(',').map(s => s.trim());
    const ids = Array.from({ length: n }, (_, i) => String(i + 1));
    return D.schBox({ left: ids, names: Object.fromEntries(ids.map((id, i) => [id, names[i] || id])), title: 'CONN', width: 30 });
  },
  pcb(p) {
    const n = Math.max(1, Math.min(40, Number(p.pins || 4))), rows = p.rows === '2' ? 2 : 1;
    return D.fpHeader(Array.from({ length: n * rows }, (_, i) => String(i + 1)), rows);
  },
};

const terminal = {
  type: 'screw-terminal', title: 'Screw Terminal', category: 'Connectors', prefix: 'J',
  description: 'Clamp wires (power, motors) with a screwdriver.',
  keywords: 'screw terminal block connector power',
  props: [{ key: 'pins', label: 'Positions', kind: 'select', default: '2', options: ['2', '3', '4'] }],
  value: p => `${p.pins}-pos`,
  pins: p => Array.from({ length: Number(p.pins || 2) }, (_, i) => ({ id: String(i + 1), name: `Terminal ${i + 1}`, kind: 'passive' })),
  bb(p) {
    const n = Number(p.pins || 2), pins = {}, pts = [];
    for (let i = 0; i < n; i++) { pins[String(i + 1)] = [i * 20, 0]; pts.push([i * 20, -8]); }
    let s = rect(-9, -16, n * 20 - 2, 18, { fill: '#2f7fd6', rx: 1 });
    s += D.screwTerminal(pts);
    for (let i = 0; i < n; i++) s += leg(i * 20, -2, i * 20, 0, 1.8);
    return { svg: s, pins, box: [-9, -16, n * 20 - 2, 17] };
  },
  sch(p) {
    const n = Number(p.pins || 2), ids = Array.from({ length: n }, (_, i) => String(i + 1));
    return D.schBox({ left: ids, title: 'TERM', width: 20 });
  },
  pcb(p) {
    const n = Number(p.pins || 2), pads = {};
    for (let i = 0; i < n; i++) pads[String(i + 1)] = { x: i * 20, y: 0, shape: i ? 'circle' : 'rect', w: 10, h: 10, drill: 5 };
    return D.footprint(pads, `<rect x="-10" y="-14" width="${n * 20}" height="24"/>`, [-11, -15, n * 20 + 2, 26]);
  },
};

export default [timer555, sr595, l293d, lm358, hc00, uln2003, opto, attiny85, atmega, genericIC, header, terminal];
