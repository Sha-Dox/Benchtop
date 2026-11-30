// More components: lamps, fuses, extra power sources, switches, sensors, radio modules, boards and a custom module.
import { parseValue, formatValue } from '../util.js';
import * as D from '../draw.js';
import { glow, smoke } from './basic.js';
import { module } from './modules.js';
import { mcuSim, mcuState, pinList, IO_OPTIONS } from './boards.js';
const { rect, circle, text, line, path, leg } = D;

const two = [{ id: '1', name: 'Pin 1', kind: 'passive' }, { id: '2', name: 'Pin 2', kind: 'passive' }];

const lamp = {
  type: 'lamp', bendable: true, title: 'Light Bulb', category: 'Output', prefix: 'LP',
  description: 'Small incandescent bulb (6V). Glows brighter with more current; works either way round.',
  keywords: 'lamp bulb light incandescent',
  props: [{ key: 'voltage', label: 'Rated voltage', kind: 'select', default: '6V', options: ['3V', '6V', '12V'] }],
  value: p => p.voltage,
  pins: two,
  bb() {
    let s = leg(0, -8, 0, 0) + leg(10, -8, 10, 0) + rect(-3, -16, 16, 9, { fill: '#c9ccd1', stroke: '#8f959c', w: 0.6 });
    s += circle(5, -30, 13, { fill: '#f6f7f9', stroke: '#c3c7cc', w: 0.8, opacity: 0.95 }) + path('M 2 -17 L 2 -28 Q 5 -34 8 -28 L 8 -17', { stroke: '#7a6a55', w: 0.8 });
    return { svg: s, pins: { '1': [0, 0], '2': [10, 0] }, box: [-9, -44, 28, 45] };
  },
  sch: () => { const s = D.schCircleSym('', { extra: line(13, -7, 27, 7) + line(13, 7, 27, -7) }); return s; },
  pcb: () => D.fpHeader(['1', '2']),
  sim: p => { const v = parseFloat(p.voltage) || 6; return [{ t: 'R', n: 'R', a: '1', b: '2', r: v * v / 1.2 }]; },
  simState: (p, r) => { const v = parseFloat(p.voltage) || 6; const pw = (r.i.R || 0) ** 2 * v * v / 1.2; return { brightness: Math.min(1, pw / 1.2), burnt: pw > 2.5 }; },
  overlay: (p, st, view) => !st ? '' : view === 'bb' ? (st.burnt ? smoke(5, -30) : glow(5, -30, 9, '#ffcc4d', st.brightness)) : view === 'sch' ? glow(20, 0, 7, '#ffcc4d', st.brightness) : '',
};

const FUSES = { '100mA': 0.1, '250mA': 0.25, '500mA': 0.5, '1A': 1, '2A': 2, '5A': 5 };
const fuse = {
  type: 'fuse', bendable: true, title: 'Fuse', category: 'Power', prefix: 'F',
  description: 'Protects the circuit: it blows (opens) if too much current flows.',
  keywords: 'fuse protection overcurrent',
  props: [{ key: 'rating', label: 'Rating', kind: 'select', default: '500mA', options: Object.keys(FUSES) }, { key: 'blown', label: 'Blown', kind: 'bool', default: false }],
  value: p => p.rating,
  pins: two,
  bb(p) {
    let s = leg(0, 0, 10, 0) + leg(30, 0, 40, 0) + rect(10, -4, 20, 8, { fill: '#e8eef4', stroke: '#9aa6b2', w: 0.6, rx: 1.5 }) + rect(10, -4, 3, 8, { fill: '#c0c4ca' }) + rect(27, -4, 3, 8, { fill: '#c0c4ca' });
    s += p.blown === true || p.blown === 'true' ? path('M 14 0 L 18 -1 M 22 1 L 26 0', { stroke: '#6b5d4a', w: 0.6 }) : line(13, 0, 27, 0, { stroke: '#6b5d4a', w: 0.5 });
    return { svg: s, pins: { '1': [0, 0], '2': [40, 0] }, box: [-1.5, -5, 43, 10] };
  },
  sch: () => D.schFuse(),
  pcb: () => D.fpAxial(40),
  sim: p => [{ t: 'R', n: 'R', a: '1', b: '2', r: p.blown === true || p.blown === 'true' ? 1e9 : 0.05 }],
  simWarn: (p, r) => Math.abs(r.i.R || 0) > (FUSES[p.rating] || 0.5) ? { level: 'error', msg: `${formatValue(Math.abs(r.i.R), 'A')} flows through a ${p.rating} fuse — it would blow. Check for a short or use a bigger fuse.` } : null,
};

function leadsSource(label, color, body) {
  return path('M -26 -14 C -14 -14 -12 0 -2 0', { stroke: '#d22', w: 2.2 }) + path('M -26 -4 C -14 -4 -12 10 -2 10', { stroke: '#222', w: 2.2 }) + rect(-2, -1.2, 3, 2.4, { fill: '#cfcfcf' }) + rect(-2, 8.8, 3, 2.4, { fill: '#cfcfcf' }) + body;
}
const coin = {
  type: 'battery-coin', title: 'Coin Cell (CR2032)', category: 'Power', prefix: 'BAT',
  description: '3V coin cell in a holder with leads. Can only supply small currents.',
  keywords: 'coin cell cr2032 battery 3v',
  props: [], value: () => '3V',
  pins: [{ id: '+', name: 'Positive (+)', kind: 'power' }, { id: '-', name: 'Negative (−)', kind: 'gnd' }],
  bb: () => ({ svg: leadsSource('', '', circle(-46, -6, 20, { fill: '#2a2a2a' }) + circle(-46, -6, 15, { fill: '#c9ccd1', stroke: '#8f959c' }) + text(-46, -6, 'CR2032', { size: 4.5, fill: '#333', weight: 700 })), pins: { '+': [0, 0], '-': [0, 10] }, box: [-66, -26, 68, 40] }),
  sch: () => D.schBattery(1),
  pcb: () => D.fpRadial(['+', '-'], 40, 10, true),
  sim: () => [{ t: 'V', n: 'V', p: '+', m: '-', v: 3, r: 15 }],
};

const jack = {
  type: 'dc-jack', title: 'DC Barrel Jack', category: 'Power', prefix: 'J',
  description: 'Socket for a wall adapter. Set the adapter voltage to simulate it.',
  keywords: 'barrel jack dc power adapter socket 5.5mm',
  props: [{ key: 'voltage', label: 'Adapter voltage', kind: 'combo', default: '9V', options: ['5V', '9V', '12V'] }],
  value: p => p.voltage,
  pins: [{ id: '+', name: 'Positive (centre pin)', kind: 'power' }, { id: '-', name: 'Negative (sleeve)', kind: 'gnd' }],
  bb: () => ({ svg: leg(0, -6, 0, 0, 2) + leg(10, -6, 10, 0, 2) + rect(-8, -34, 26, 28, { fill: '#1f1f1f', rx: 2 }) + circle(5, -24, 7, { fill: '#0d0d0d', stroke: '#444' }) + circle(5, -24, 2, { fill: '#c0c0c0' }), pins: { '+': [0, 0], '-': [10, 0] }, box: [-8, -34, 26, 35] }),
  sch: () => { const s = D.schCircleSym('', { extra: text(12, -7, '+', { size: 6 }) + line(16, -3, 24, -3) + line(16, 3, 24, 3) }); return { ...s, pins: { '+': [0, 0], '-': [40, 0] } }; },
  pcb: () => D.footprint({ '+': { x: 0, y: 0, shape: 'rect', w: 9, h: 9, drill: 5 }, '-': { x: 20, y: 0, w: 9, h: 9, drill: 5 } }, '<rect x="-8" y="-14" width="36" height="28"/>', [-9, -15, 38, 30]),
  sim: p => [{ t: 'V', n: 'V', p: '+', m: '-', v: parseValue(p.voltage) || 9, r: 0.2 }],
};

function simpleSwitch(type, title, description, keywords, propKey, propLabel, art) {
  return {
    type, title, category: 'Input', prefix: 'S', description, keywords,
    props: [{ key: propKey, label: propLabel, kind: 'bool', default: false, sim: true }],
    pins: two, interactive: 'toggle',
    bb: p => ({ svg: leg(0, -6, 0, 0) + leg(10, -6, 10, 0) + art(p[propKey] === true || p[propKey] === 'true'), pins: { '1': [0, 0], '2': [10, 0] }, box: [-6, -26, 22, 27] }),
    sch: () => D.schSwitch(),
    pcb: () => D.fpRadial(['1', '2'], 14),
    sim: p => [{ t: 'SW', n: 'S', a: '1', b: '2', closed: p[propKey] === true || p[propKey] === 'true' }],
  };
}
const tilt = simpleSwitch('tilt-switch', 'Tilt Switch', 'Closes when it is tilted upright (a ball inside makes contact).', 'tilt ball switch orientation sensor', 'tilted', 'Upright (closed)',
  on => rect(-3, -24, 16, 18, { fill: '#2b2b2b', rx: 3 }) + circle(5, on ? -10 : -20, 3, { fill: '#cfcfcf' }));
const reed = simpleSwitch('reed-switch', 'Reed Switch', 'Glass switch that closes when a magnet comes near — door sensors.', 'reed magnet switch door sensor', 'magnet', 'Magnet nearby (closed)',
  on => leg(0, -6, 0, -10) + leg(10, -6, 10, -10) + rect(-4, -20, 18, 8, { fill: '#e8f3ef', stroke: '#9fb8ad', w: 0.6, rx: 4, opacity: 0.9 }) + line(-1, -16, on ? 6 : 4.5, on ? -16 : -17.5, { stroke: '#8a8f96', w: 1 }) + line(11, -16, on ? 5 : 6.5, on ? -16 : -14.5, { stroke: '#8a8f96', w: 1 }));

const photoT = {
  type: 'phototransistor', bendable: true, title: 'Phototransistor', category: 'Input', prefix: 'Q',
  description: 'Light sensor: more light lets more current flow from Collector to Emitter.',
  keywords: 'phototransistor light sensor ir receiver',
  props: [{ key: 'light', label: 'Light level', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true }],
  pins: [{ id: 'C', name: 'Collector', kind: 'passive', desc: 'Shorter leg' }, { id: 'E', name: 'Emitter', kind: 'passive', desc: 'Longer leg' }],
  bb: () => ({ svg: leg(0, -9, 0, 0) + leg(10, -9, 10, 0) + path('M -2 -9 L -2 -24 A 7 7 0 0 1 12 -24 L 12 -9 Z', { fill: '#f1f1f1', stroke: '#bbb', w: 0.5, opacity: 0.9 }) + text(0, 4.5, 'C', { size: 3.2, fill: '#666' }) + text(10, 4.5, 'E', { size: 3.2, fill: '#666' }), pins: { C: [0, 0], E: [10, 0] }, box: [-3, -31, 16, 37] }),
  sch: () => { const s = D.schVarResistor('ldr'); return { ...s, pins: { C: [0, 0], E: [40, 0] } }; },
  pcb: () => D.fpRadial(['C', 'E'], 16),
  sim: p => [{ t: 'R', n: 'R', a: 'C', b: 'E', r: 2e3 + 1e6 * Math.pow(1 - Number(p.light ?? 50) / 100, 3) }],
};

const encoder = module({ type: 'rotary-encoder', title: 'Rotary Encoder', category: 'Input', ids: ['GND', '+', 'SW', 'DT', 'CLK'], names: { '+': '+' }, kinds: { '+': 'power' }, description: 'Endless knob: CLK and DT pulse as you turn; SW is a push button.', keywords: 'rotary encoder knob ky-040 quadrature', color: '#1f5fa8', width: 60, height: 54, art: (x0, y0, w) => rect(x0 + w / 2 - 12, y0 + 8, 24, 24, { fill: '#c9ccd1' }) + circle(x0 + w / 2, y0 + 20, 9, { fill: '#3a3a3a' }), sim: () => [{ t: 'R', n: 'PU1', a: '+', b: 'CLK', r: 10000 }, { t: 'R', n: 'PU2', a: '+', b: 'DT', r: 10000 }] });
const keypad = module({ type: 'keypad-4x4', title: 'Keypad 4×4', category: 'Input', ids: ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'], description: '16-key membrane keypad. Use the Keypad library: 4 row pins + 4 column pins.', keywords: 'keypad membrane 4x4 matrix buttons', color: '#202020', width: 120, height: 130,
  art: (x0, y0, w) => { let s = ''; const k = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D']; k.forEach((c, i) => { const x = x0 + 12 + (i % 4) * 25, y = y0 + 10 + Math.floor(i / 4) * 26; s += rect(x, y, 21, 21, { fill: /[A-D]/.test(c) ? '#d9363e' : /[*#]/.test(c) ? '#2d63c8' : '#f4f4f4', rx: 3 }) + text(x + 10.5, y + 10.5, c, { size: 9, fill: /[A-D*#]/.test(c) ? '#fff' : '#222', weight: 700 }); }); return s; } });
const hc05 = module({ type: 'hc-05', title: 'Bluetooth HC-05', category: 'Modules', ids: ['STATE', 'RXD', 'TXD', 'GND', 'VCC', 'EN'], description: 'Classic Bluetooth serial module. TXD→Arduino RX, RXD←Arduino TX (via a divider: RXD is 3.3V).', keywords: 'bluetooth hc-05 hc-06 serial wireless', color: '#1f5fa8', width: 70, height: 90, art: (x0, y0, w) => rect(x0 + 10, y0 + 6, w - 20, 50, { fill: '#2b7a3d', rx: 1 }) + text(x0 + w / 2, y0 + 30, 'HC-05', { size: 7, fill: '#fff', weight: 700 }), sim: () => [{ t: 'R', n: 'LOAD', a: 'VCC', b: 'GND', r: 100 }] });
const nrf = module({ type: 'nrf24l01', title: 'Radio nRF24L01', category: 'Modules', ids: ['GND', 'VCC', 'CE', 'CSN', 'SCK', 'MOSI', 'MISO', 'IRQ'], description: '2.4GHz radio over SPI. Power it from 3.3V only!', keywords: 'nrf24l01 radio 2.4ghz wireless spi', color: '#1e5b3a', width: 90, height: 60, art: (x0, y0, w) => path(`M ${x0 + w - 30} ${y0 + 8} h 22 v 8 h -18 v 8 h 18 v 8 h -18`, { stroke: '#d4a24c', w: 2 }) + rect(x0 + 10, y0 + 10, 26, 26, { fill: '#1d1d1d' }), sim: () => [{ t: 'R', n: 'LOAD', a: 'VCC', b: 'GND', r: 300 }] });
const rfid = module({ type: 'rfid-rc522', title: 'RFID Reader RC522', category: 'Modules', ids: ['SDA', 'SCK', 'MOSI', 'MISO', 'IRQ', 'GND', 'RST', '3.3V'], kinds: { '3.3V': 'power' }, description: 'Reads 13.56MHz RFID cards and tags over SPI (MFRC522 library). 3.3V only.', keywords: 'rfid rc522 nfc card reader mfrc522', color: '#1f5fa8', width: 100, height: 110, art: (x0, y0, w) => rect(x0 + 10, y0 + 10, w - 20, 70, { stroke: '#d4a24c', w: 2, rx: 4 }) + rect(x0 + 16, y0 + 16, w - 32, 58, { stroke: '#d4a24c', w: 2, rx: 3 }), sim: () => [{ t: 'R', n: 'LOAD', a: '3.3V', b: 'GND', r: 250 }] });
const bme = module({ type: 'bme280', title: 'BME280 Weather Sensor', category: 'Input', ids: ['VIN', 'GND', 'SCL', 'SDA'], description: 'Temperature, humidity and air pressure over I2C (address 0x76/0x77).', keywords: 'bme280 bmp280 pressure temperature humidity weather i2c', color: '#5b2a86', width: 44, height: 40, art: (x0, y0, w) => rect(x0 + w / 2 - 5, y0 + 10, 10, 10, { fill: '#c9ccd1' }), sim: () => [{ t: 'R', n: 'LOAD', a: 'VIN', b: 'GND', r: 5000 }] });
const sd = module({ type: 'microsd', title: 'microSD Card Module', category: 'Modules', ids: ['GND', 'VCC', 'MISO', 'MOSI', 'SCK', 'CS'], description: 'Store data on a microSD card over SPI (SD library).', keywords: 'sd card microsd storage logging spi', color: '#1f5fa8', width: 70, height: 80, art: (x0, y0, w) => rect(x0 + 12, y0 + 8, w - 24, 46, { fill: '#c9ccd1', rx: 2 }) + rect(x0 + 18, y0 + 14, w - 36, 34, { fill: '#2b2b2b', rx: 2 }), sim: () => [{ t: 'R', n: 'LOAD', a: 'VCC', b: 'GND', r: 200 }] });
const gps = module({ type: 'gps-neo6m', title: 'GPS NEO-6M', category: 'Modules', ids: ['VCC', 'RX', 'TX', 'GND'], description: 'GPS receiver that sends position over serial (TinyGPS++ library).', keywords: 'gps neo-6m location navigation serial', color: '#1f5fa8', width: 70, height: 60, art: (x0, y0, w) => rect(x0 + w / 2 - 16, y0 + 8, 32, 32, { fill: '#c9b458', rx: 2 }), sim: () => [{ t: 'R', n: 'LOAD', a: 'VCC', b: 'GND', r: 150 }] });

// Mystery part: any breakout you need, with your own name, pins and colour.
const custom = {
  type: 'custom-module', title: 'Custom Module', category: 'Modules', prefix: 'M',
  description: 'Make your own part: give it a name, a number of pins and their names. Perfect for any breakout board that isn\'t in the library.',
  keywords: 'custom mystery generic module breakout part editor',
  props: [
    { key: 'name', label: 'Name', kind: 'text', default: 'My Module' },
    { key: 'pinNames', label: 'Pin names', kind: 'textarea', default: 'VCC, GND, OUT', help: 'Comma-separated, left to right' },
    { key: 'color', label: 'Board colour', kind: 'select', default: 'Blue', options: ['Blue', 'Green', 'Red', 'Black', 'Purple'] },
  ],
  value: p => p.name,
  pins(p) { return names(p).map((n, i) => ({ id: String(i + 1), name: n, kind: /^gnd$/i.test(n) ? 'gnd' : /^(vcc|vin|5v|3v3|3\.3v|v\+)$/i.test(n) ? 'power' : 'io' })); },
  bb(p) {
    const ns = names(p), ids = ns.map((_, i) => String(i + 1));
    const col = { Blue: '#1f5fa8', Green: '#2b7a3d', Red: '#c62828', Black: '#222', Purple: '#5b2a86' }[p.color] || '#1f5fa8';
    return D.moduleBB({ ids, labels: Object.fromEntries(ids.map((id, i) => [id, ns[i]])), width: Math.max(40, ids.length * 10 + 14), height: 44, color: col, title: p.name });
  },
  sch(p) { const ns = names(p), ids = ns.map((_, i) => String(i + 1)); return D.schBox({ left: ids, names: Object.fromEntries(ids.map((id, i) => [id, ns[i]])), title: p.name }); },
  pcb(p) { const ids = names(p).map((_, i) => String(i + 1)); return D.fpHeader(ids); },
};
function names(p) { const n = String(p.pinNames || '').split(',').map(s => s.trim()).filter(Boolean); return n.length ? n.slice(0, 40) : ['1']; }

// Wemos D1 mini (ESP8266)
const D1_L = ['RST', 'A0', 'D0', 'D5', 'D6', 'D7', 'D8', '3V3'], D1_R = ['TX', 'RX', 'D1', 'D2', 'D3', 'D4', 'GND', '5V'];
const D1_PINS = {};
D1_L.forEach((id, i) => D1_PINS[id] = [i * 10, 80]);
D1_R.forEach((id, i) => D1_PINS[id] = [i * 10, 0]);
const D1_IO = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'A0'];
const d1mini = {
  type: 'wemos-d1-mini', title: 'Wemos D1 mini (ESP8266)', category: 'Microcontrollers', prefix: 'U',
  description: 'Tiny Wi-Fi board with an ESP8266 (3.3V logic).',
  keywords: 'wemos d1 mini esp8266 wifi microcontroller',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: D1_IO, sim: true }],
  pins: pinList(Object.keys(D1_PINS)),
  board: { fqbn: 'esp8266:esp8266:d1_mini', logic: 3.3 },
  bb() {
    let s = rect(-8, -8, 86, 96, { fill: '#1f5fa8', rx: 3 }) + rect(4, 18, 62, 44, { fill: '#c8ccd2', rx: 2 }) + text(35, 40, 'ESP-12F', { size: 6, fill: '#333', weight: 700 }) + D.headerStrip(Object.values(D1_PINS));
    D1_R.forEach((id, i) => s += text(i * 10, 9, id, { size: 3, fill: '#fff', rotate: -90, anchor: 'end' }));
    D1_L.forEach((id, i) => s += text(i * 10, 71, id, { size: 3, fill: '#fff', rotate: -90, anchor: 'start' }));
    return { svg: s, pins: { ...D1_PINS }, box: [-8, -8, 86, 96] };
  },
  sch: () => D.schBox({ title: 'Wemos D1 mini', left: ['5V', '3V3', 'RST', 'A0', 'GND'], right: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'TX', 'RX'], width: 50 }),
  pcb: () => D.fpAt(D1_PINS, [-8, -8, 86, 96], { square: ['TX'] }),
  sim: mcuSim({ supplies: [['3V3', 3.3], ['5V', 5]], gnd: ['GND'], io: D1_IO, logic: 3.3 }),
  simState: mcuState(D1_IO, 3.3, ['A0']),
};

const button2 = {
  type: 'pushbutton-2', title: 'Pushbutton (2 legs)', category: 'Input', prefix: 'S',
  description: 'Two-leg momentary button: connects its legs only while pressed.',
  keywords: 'button push switch momentary tactile 2 pin',
  props: [{ key: 'pressed', label: 'Pressed', kind: 'bool', default: false, sim: true, help: 'In simulation, click the button to press it' }],
  pins: two, interactive: 'momentary',
  bb(p) {
    const pr = p.pressed === true || p.pressed === 'true';
    const s = leg(0, -4, 0, 0, 2) + leg(30, -4, 30, 0, 2) + rect(2, -22, 26, 18, { fill: '#3b3f45', rx: 2 }) + circle(15, -13, pr ? 6 : 7, { fill: pr ? '#1a1a1a' : '#2a2a2a', stroke: '#000', w: 0.5 });
    return { svg: s, pins: { '1': [0, 0], '2': [30, 0] }, box: [-2, -23, 34, 24] };
  },
  sch: () => D.schSwitch(),
  pcb: () => D.footprint({ '1': { x: 0, y: 0, shape: 'rect' }, '2': { x: 30, y: 0 } }, '<rect x="2" y="-12" width="26" height="24"/>', [-5, -13, 40, 26]),
  sim: p => [{ t: 'SW', n: 'S', a: '1', b: '2', closed: p.pressed === true || p.pressed === 'true' }],
};

export default [button2, lamp, fuse, coin, jack, tilt, reed, photoT, encoder, keypad, hc05, nrf, rfid, bme, sd, gps, custom, d1mini];
