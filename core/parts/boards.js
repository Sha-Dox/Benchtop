// Microcontroller development boards.
import * as D from '../draw.js';
const { rect, circle, text, line, path } = D;

export const IO_OPTIONS = ['INPUT', 'HIGH', 'LOW', 'INPUT_PULLUP'];

// Simulation for a dev board: supply pins are sources, IO pins follow the per-pin mode table (props.io).
export function mcuSim({ supplies, gnd, io, logic }) {
  return (p) => {
    const el = [];
    const g = gnd[0];
    supplies.forEach(([pin, v], i) => el.push({ t: 'V', n: 'S' + i, p: pin, m: g, v, r: 0.05 }));
    const modes = p.io || {};
    for (const pin of io) {
      const m = modes[pin];
      if (m === 'HIGH') el.push({ t: 'V', n: 'IO_' + pin, p: pin, m: g, v: logic, r: 25 });
      else if (m === 'LOW') el.push({ t: 'V', n: 'IO_' + pin, p: pin, m: g, v: 0, r: 25 });
      else if (m === 'INPUT_PULLUP') el.push({ t: 'V', n: 'IO_' + pin, p: pin, m: g, v: logic, r: 35000 });
    }
    return el;
  };
}

export function mcuState(io, logic, analog = []) {
  return (p, r) => {
    const reads = {};
    for (const pin of io) {
      const v = r.v[pin];
      if (v == null) continue;
      const mode = (p.io || {})[pin] || 'INPUT';
      if (mode === 'INPUT' || mode === 'INPUT_PULLUP') {
        reads[pin] = { v, digital: v > logic * 0.6 ? 'HIGH' : v < logic * 0.3 ? 'LOW' : 'undefined', analog: analog.includes(pin) ? Math.round(Math.max(0, Math.min(1, v / logic)) * 1023) : null };
      } else {
        const i = r.i['IO_' + pin];
        reads[pin] = { v, out: mode, current: i == null ? 0 : i };
      }
    }
    return { reads };
  };
}

const pinKind = (name) => /^GND/.test(name) ? 'gnd' : /^(5V|3V3|3\.3V|VIN|VBUS|VSYS|IOREF|VCC)$/.test(name) ? 'power' : /^(NC)$/.test(name) ? 'nc' : 'io';

export function pinList(names, descs = {}) {
  return names.map(id => ({ id, name: id.replace(/(GND)\d+$/, '$1').replace(/(RST|RESET)\d$/, '$1'), kind: pinKind(id), desc: descs[id] || defaultDesc(id) }));
}
function defaultDesc(id) {
  if (/^GND/.test(id)) return 'Ground (0V)';
  if (id === '5V') return '5 volt output';
  if (id === '3V3') return '3.3 volt output';
  if (id === 'VIN') return 'Input for external power (7–12V)';
  if (/^A\d+$/.test(id)) return 'Analog input (also digital IO)';
  if (/^D\d+$/.test(id)) return 'Digital input/output';
  if (/^GP\d+$/.test(id)) return 'GPIO';
  return '';
}

// ───────── Arduino Uno ─────────
const UNO_TOP = [['SCL', 84], ['SDA', 94], ['AREF', 104], ['GND3', 114], ['D13', 124], ['D12', 134], ['D11', 144], ['D10', 154], ['D9', 164], ['D8', 174],
  ['D7', 190], ['D6', 200], ['D5', 210], ['D4', 220], ['D3', 230], ['D2', 240], ['D1', 250], ['D0', 260]];
const UNO_BOT = [['NC', 100], ['IOREF', 110], ['RESET', 120], ['3V3', 130], ['5V', 140], ['GND1', 150], ['GND2', 160], ['VIN', 170],
  ['A0', 190], ['A1', 200], ['A2', 210], ['A3', 220], ['A4', 230], ['A5', 240]];
const UNO_IO = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'];
const UNO_PINS = {};
UNO_TOP.forEach(([id, x]) => UNO_PINS[id] = [x, 10]);
UNO_BOT.forEach(([id, x]) => UNO_PINS[id] = [x, 200]);
const UNO_DESC = { D13: 'Digital 13 – also the built-in "L" LED', D3: 'Digital 3 (PWM ~)', D5: 'Digital 5 (PWM ~)', D6: 'Digital 6 (PWM ~)', D9: 'Digital 9 (PWM ~)', D10: 'Digital 10 (PWM ~)', D11: 'Digital 11 (PWM ~)', D0: 'Digital 0 / RX (used by USB serial)', D1: 'Digital 1 / TX (used by USB serial)', SDA: 'I2C data (same as A4)', SCL: 'I2C clock (same as A5)', AREF: 'Analog reference', RESET: 'Pull LOW to reset', IOREF: 'Logic voltage reference (5V)', NC: 'Not connected', A4: 'Analog 4 / I2C SDA', A5: 'Analog 5 / I2C SCL' };

function unoBB() {
  let s = path('M 4 0 H 262 L 270 8 V 196 L 262 210 H 4 Q 0 210 0 206 V 4 Q 0 0 4 0 Z', { fill: '#00878f', stroke: '#006b72', w: 1 });
  s += rect(-8, 26, 46, 42, { fill: '#c9cdd2', stroke: '#8f959c', w: 0.8 }) + rect(-8, 30, 40, 34, { fill: '#b2b7bd' });
  s += rect(-4, 148, 50, 40, { fill: '#202020', rx: 2 }) + circle(14, 168, 7, { fill: '#3a3a3a' });
  [[16, 6], [262, 6], [96, 200], [262, 106]].forEach(([x, y]) => s += circle(x, y, 4, { fill: '#e8e3cf', stroke: '#b6a36a', w: 0.8 }));
  s += D.headerStrip(UNO_TOP.map(([, x]) => [x, 10]), { female: true }) + D.headerStrip(UNO_BOT.map(([, x]) => [x, 200]), { female: true });
  UNO_TOP.forEach(([id, x]) => s += text(x, 22, id.replace(/^GND\d/, 'GND').replace(/^D/, ''), { size: 4, fill: '#fff', rotate: -90, anchor: 'end' }));
  UNO_BOT.forEach(([id, x]) => s += text(x, 188, id.replace(/^GND\d/, 'GND'), { size: 4, fill: '#fff', rotate: -90, anchor: 'start' }));
  s += text(217, 34, 'DIGITAL (PWM ~)', { size: 4.5, fill: '#fff', weight: 700 }) + text(215, 176, 'ANALOG IN', { size: 4.5, fill: '#fff', weight: 700 }) + text(136, 176, 'POWER', { size: 4.5, fill: '#fff', weight: 700 });
  s += rect(140, 120, 104, 26, { fill: '#202020', rx: 1.5 }) + text(192, 133, 'ATMEGA328P', { size: 6, fill: '#ccc', family: D.MONO });
  for (let i = 0; i < 14; i++) { s += rect(142 + i * 7.3, 116, 2.4, 4, { fill: '#bbb' }) + rect(142 + i * 7.3, 146, 2.4, 4, { fill: '#bbb' }); }
  s += text(112, 84, 'UNO', { size: 22, fill: '#fff', weight: 800, family: 'Helvetica, Arial' }) + text(112, 104, 'ARDUINO', { size: 8, fill: '#e6f6f7', weight: 700 });
  s += rect(56, 30, 12, 12, { fill: '#d8d8d8', rx: 1 }) + circle(62, 36, 3.5, { fill: '#c0392b' }) + text(62, 48, 'RESET', { size: 3.6, fill: '#fff' });
  [['L', 104, 42, '#ffb000'], ['TX', 104, 50, '#ffb000'], ['RX', 104, 58, '#ffb000'], ['ON', 250, 80, '#3cd070']].forEach(([l, x, y, c]) => s += rect(x, y - 2, 6, 4, { fill: c, opacity: 0.55 }) + text(x - 3, y, l, { size: 3.6, fill: '#fff', anchor: 'end' }));
  s += rect(230, 52, 22, 32, { fill: '#202020', rx: 1 }) + text(241, 90, 'ICSP', { size: 3.6, fill: '#fff' });
  return { svg: s, pins: { ...UNO_PINS }, box: [-8, 0, 278, 210], glow: { D13: [107, 42] } };
}

const unoSimIO = mcuSim({ supplies: [['5V', 5], ['3V3', 3.3], ['IOREF', 5]], gnd: ['GND1', 'GND2', 'GND3'], io: UNO_IO, logic: 5 });
const arduinoUno = {
  type: 'arduino-uno', title: 'Arduino Uno', category: 'Microcontrollers', prefix: 'U',
  description: 'The classic Arduino board. 14 digital pins (6 PWM ~), 6 analog inputs, 5V and 3.3V outputs. Connect it to the breadboard with jumper wires.',
  keywords: 'arduino uno r3 atmega328 microcontroller board',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: UNO_IO, sim: true, help: 'Set what each pin does while simulating – like digitalWrite()/pinMode() in your sketch' }],
  pins: pinList(Object.keys(UNO_PINS), UNO_DESC),
  buses: [['GND1', 'GND2', 'GND3'], ['A4', 'SDA'], ['A5', 'SCL']],
  board: { fqbn: 'arduino:avr:uno', logic: 5 },
  bb: unoBB,
  sch: () => D.schBox({
    title: 'Arduino Uno', left: ['VIN', '5V', '3V3', 'IOREF', 'AREF', 'RESET', 'NC', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'GND1', 'GND2', 'GND3'],
    right: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'SDA', 'SCL'],
    names: { GND1: 'GND', GND2: 'GND', GND3: 'GND', D0: 'D0/RX', D1: 'D1/TX', D3: 'D3 ~', D5: 'D5 ~', D6: 'D6 ~', D9: 'D9 ~', D10: 'D10 ~', D11: 'D11 ~' }, width: 60,
  }),
  pcb: () => D.fpAt(UNO_PINS, [0, 0, 270, 210], { square: ['D0', 'NC'], silk: `<text x="135" y="105" font-size="14" text-anchor="middle" fill="${D.SILK}" stroke="none">ARDUINO SHIELD</text>` }),
  sim: unoSimIO,
  simState: mcuState(UNO_IO, 5, ['A0', 'A1', 'A2', 'A3', 'A4', 'A5']),
  overlay(p, st, view) {
    if (view !== 'bb' || !st) return '';
    const on = (p.io || {}).D13 === 'HIGH';
    return `<rect x="251" y="78" width="6" height="4" fill="#3cff70" opacity=".95" pointer-events="none"/>` + (on ? `<rect x="104" y="40" width="6" height="4" fill="#ffc400" pointer-events="none"/><circle cx="107" cy="42" r="7" fill="#ffc400" opacity=".35" pointer-events="none"/>` : '');
  },
};

// ───────── Arduino Nano ─────────
const NANO_TOP = ['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND2', 'RST2', 'D0', 'D1'];
const NANO_BOT = ['D13', '3V3', 'AREF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RST1', 'GND1', 'VIN'];
const NANO_PINS = {};
NANO_TOP.forEach((id, i) => NANO_PINS[id] = [i * 10, 0]);
NANO_BOT.forEach((id, i) => NANO_PINS[id] = [i * 10, 60]);
const NANO_IO = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'];

const arduinoNano = {
  type: 'arduino-nano', title: 'Arduino Nano', category: 'Microcontrollers', prefix: 'U',
  description: 'Breadboard-friendly Arduino. Straddle it across the middle gap so each pin gets its own column.',
  keywords: 'arduino nano atmega328 microcontroller board breadboard',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: NANO_IO, sim: true }],
  pins: pinList(Object.keys(NANO_PINS), { D0: 'Digital 0 / RX', D1: 'Digital 1 / TX', A6: 'Analog input only', A7: 'Analog input only' }),
  buses: [['GND1', 'GND2'], ['RST1', 'RST2']],
  board: { fqbn: 'arduino:avr:nano', logic: 5 },
  bb() {
    let s = rect(-10, -6, 160, 72, { fill: '#1d5fa8', rx: 3, stroke: '#164a85', w: 0.8 });
    s += rect(-24, 18, 22, 24, { fill: '#c9cdd2', stroke: '#8f959c', w: 0.7 });
    s += D.headerStrip(Object.values(NANO_PINS));
    NANO_TOP.forEach((id, i) => s += text(i * 10, 9, id.replace(/\d$/, m => /GND|RST/.test(id) ? '' : m).replace(/^D/, 'D'), { size: 3.2, fill: '#fff', rotate: -90, anchor: 'end' }));
    NANO_BOT.forEach((id, i) => s += text(i * 10, 51, id.replace(/(GND|RST)\d$/, '$1'), { size: 3.2, fill: '#fff', rotate: -90, anchor: 'start' }));
    s += `<g transform="rotate(45 70 30)">${rect(58, 18, 24, 24, { fill: '#1e1e1e' })}</g>` + text(70, 30, 'NANO', { size: 4.5, fill: '#bbb', weight: 700 });
    s += rect(110, 24, 9, 12, { fill: '#e0e0e0', rx: 1 }) + circle(114.5, 30, 2.5, { fill: '#555' });
    return { svg: s, pins: { ...NANO_PINS }, box: [-24, -6, 174, 72] };
  },
  sch: () => D.schBox({
    title: 'Arduino Nano', left: ['VIN', '5V', '3V3', 'AREF', 'RST1', 'RST2', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'GND1', 'GND2'],
    right: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'],
    names: { GND1: 'GND', GND2: 'GND', RST1: 'RST', RST2: 'RST' }, width: 60,
  }),
  pcb: () => D.fpAt(NANO_PINS, [-10, -6, 160, 72], { square: ['D1'] }),
  sim: mcuSim({ supplies: [['5V', 5], ['3V3', 3.3]], gnd: ['GND1', 'GND2'], io: NANO_IO, logic: 5 }),
  simState: mcuState(NANO_IO, 5, ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']),
};

// ───────── ESP32 DevKit ─────────
const ESP_TOP = ['VIN', 'GND2', 'D13', 'D12', 'D14', 'D27', 'D26', 'D25', 'D33', 'D32', 'D35', 'D34', 'VN', 'VP', 'EN'];
const ESP_BOT = ['3V3', 'GND1', 'D15', 'D2', 'D4', 'RX2', 'TX2', 'D5', 'D18', 'D19', 'D21', 'RX0', 'TX0', 'D22', 'D23'];
const ESP_PINS = {};
ESP_TOP.forEach((id, i) => ESP_PINS[id] = [i * 10, 0]);
ESP_BOT.forEach((id, i) => ESP_PINS[id] = [i * 10, 90]);
const ESP_IO = ['D2', 'D4', 'D5', 'D12', 'D13', 'D14', 'D15', 'D18', 'D19', 'D21', 'D22', 'D23', 'D25', 'D26', 'D27', 'D32', 'D33', 'RX2', 'TX2'];
const esp32 = {
  type: 'esp32-devkit', title: 'ESP32 DevKit', category: 'Microcontrollers', prefix: 'U',
  description: 'Wi-Fi + Bluetooth microcontroller (3.3V logic!). Program it from the Code tab like an Arduino.',
  keywords: 'esp32 wifi bluetooth devkit microcontroller iot',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: ESP_IO, sim: true }],
  pins: pinList(Object.keys(ESP_PINS), { VIN: '5V input (from USB)', EN: 'Enable / reset', D2: 'GPIO2 – built-in blue LED', D34: 'Input only', D35: 'Input only', VN: 'GPIO39 – input only', VP: 'GPIO36 – input only' }),
  buses: [['GND1', 'GND2']],
  board: { fqbn: 'esp32:esp32:esp32', logic: 3.3 },
  bb() {
    let s = rect(-12, -6, 166, 102, { fill: '#1b1b1b', rx: 3 }) + rect(20, 12, 100, 66, { fill: '#c8ccd2', rx: 2, stroke: '#8f959c', w: 0.8 });
    s += text(70, 36, 'ESP32-WROOM-32', { size: 6, fill: '#333', weight: 700 }) + text(70, 48, 'Wi-Fi · BT', { size: 4.5, fill: '#555' });
    s += path('M 122 16 h 22 v 6 h -16 v 6 h 16 v 6 h -16 v 6 h 16', { stroke: '#d4a24c', w: 2 });
    s += rect(-26, 30, 22, 30, { fill: '#c9cdd2', stroke: '#8f959c', w: 0.7 });
    s += D.headerStrip(Object.values(ESP_PINS));
    ESP_TOP.forEach((id, i) => s += text(i * 10, 9, id.replace(/GND\d/, 'GND'), { size: 3.1, fill: '#fff', rotate: -90, anchor: 'end' }));
    ESP_BOT.forEach((id, i) => s += text(i * 10, 81, id.replace(/GND\d/, 'GND'), { size: 3.1, fill: '#fff', rotate: -90, anchor: 'start' }));
    return { svg: s, pins: { ...ESP_PINS }, box: [-26, -6, 180, 102] };
  },
  sch: () => D.schBox({ title: 'ESP32 DevKit', left: ['VIN', '3V3', 'EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND1', 'GND2'], right: ['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15'], names: { GND1: 'GND', GND2: 'GND' }, width: 60 }),
  pcb: () => D.fpAt(ESP_PINS, [-12, -6, 166, 102], { square: ['VIN'] }),
  sim: mcuSim({ supplies: [['3V3', 3.3], ['VIN', 5]], gnd: ['GND1', 'GND2'], io: ESP_IO, logic: 3.3 }),
  simState: mcuState(ESP_IO, 3.3, ['D32', 'D33', 'D34', 'D35', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'D15', 'D2', 'D4']),
};

// ───────── Raspberry Pi Pico ─────────
const PICO_TOP = ['GP0', 'GP1', 'GND1', 'GP2', 'GP3', 'GP4', 'GP5', 'GND2', 'GP6', 'GP7', 'GP8', 'GP9', 'GND3', 'GP10', 'GP11', 'GP12', 'GP13', 'GND4', 'GP14', 'GP15'];
const PICO_BOT = ['VBUS', 'VSYS', 'GND8', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'GND7', 'GP27', 'GP26', 'RUN', 'GP22', 'GND6', 'GP21', 'GP20', 'GP19', 'GP18', 'GND5', 'GP17', 'GP16'];
const PICO_PINS = {};
PICO_TOP.forEach((id, i) => PICO_PINS[id] = [i * 10, 0]);
PICO_BOT.forEach((id, i) => PICO_PINS[id] = [i * 10, 70]);
const PICO_IO = [...PICO_TOP, ...PICO_BOT].filter(id => /^GP/.test(id));
const pico = {
  type: 'pi-pico', title: 'Raspberry Pi Pico', category: 'Microcontrollers', prefix: 'U',
  description: 'RP2040 board with 26 GPIO (3.3V logic). Fits across the breadboard gap.',
  keywords: 'raspberry pi pico rp2040 microcontroller',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: PICO_IO, sim: true }],
  pins: pinList(Object.keys(PICO_PINS), { VBUS: 'USB 5V', VSYS: 'System power input 1.8–5.5V', '3V3': '3.3V output', GP25: 'LED' }),
  buses: [['GND1', 'GND2', 'GND3', 'GND4', 'GND5', 'GND6', 'GND7', 'GND8']],
  board: { fqbn: 'rp2040:rp2040:rpipico', logic: 3.3 },
  bb() {
    let s = rect(-10, -6, 214, 82, { fill: '#2e8b3a', rx: 3, stroke: '#1f6a2a', w: 0.8 });
    s += rect(-18, 22, 18, 26, { fill: '#c9cdd2', stroke: '#8f959c', w: 0.7 }) + rect(80, 20, 30, 30, { fill: '#1d1d1d' }) + text(95, 35, 'RP2040', { size: 4.6, fill: '#ccc', weight: 700 });
    s += text(150, 35, 'Raspberry Pi Pico', { size: 6, fill: '#e8f6ea', weight: 700 });
    s += D.headerStrip(Object.values(PICO_PINS));
    PICO_TOP.forEach((id, i) => s += text(i * 10, 9, id.replace(/GND\d/, 'GND'), { size: 3, fill: '#fff', rotate: -90, anchor: 'end' }));
    PICO_BOT.forEach((id, i) => s += text(i * 10, 61, id.replace(/GND\d/, 'GND'), { size: 3, fill: '#fff', rotate: -90, anchor: 'start' }));
    return { svg: s, pins: { ...PICO_PINS }, box: [-18, -6, 222, 82] };
  },
  sch: () => D.schBox({ title: 'Raspberry Pi Pico', left: ['VBUS', 'VSYS', '3V3', '3V3_EN', 'ADC_VREF', 'RUN', 'GP26', 'GP27', 'GP28', 'GND1', 'GND2', 'GND3', 'GND4', 'GND5', 'GND6', 'GND7', 'GND8'], right: PICO_IO.filter(x => !['GP26', 'GP27', 'GP28'].includes(x)).sort((a, b) => parseInt(a.slice(2)) - parseInt(b.slice(2))), names: Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['GND' + (i + 1), 'GND'])), width: 60 }),
  pcb: () => D.fpAt(PICO_PINS, [-10, -6, 214, 82], { square: ['GP0'] }),
  sim: mcuSim({ supplies: [['3V3', 3.3], ['VBUS', 5]], gnd: ['GND1'], io: PICO_IO, logic: 3.3 }),
  simState: mcuState(PICO_IO, 3.3, ['GP26', 'GP27', 'GP28']),
};

// ───────── Arduino Mega 2560 ─────────
const MEGA_PINS = {};
UNO_TOP.forEach(([id, x]) => MEGA_PINS[id] = [x, 10]);
[['D14', 280], ['D15', 290], ['D16', 300], ['D17', 310], ['D18', 320], ['D19', 330], ['D20', 340], ['D21', 350]].forEach(([id, x]) => MEGA_PINS[id] = [x, 10]);
UNO_BOT.forEach(([id, x]) => MEGA_PINS[id] = [x, 200]);
['A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15'].forEach((id, i) => MEGA_PINS[id] = [250 + i * 10 + (i >= 2 ? 10 : 0), 200]);
const megaDouble = ['5V_1', '5V_2'];
for (let i = 0; i < 16; i++) { MEGA_PINS['D' + (22 + i * 2)] = [380, 30 + i * 10]; MEGA_PINS['D' + (23 + i * 2)] = [390, 30 + i * 10]; }
MEGA_PINS['5V_1'] = [380, 20]; MEGA_PINS['5V_2'] = [390, 20]; MEGA_PINS['GND4'] = [380, 190]; MEGA_PINS['GND5'] = [390, 190];
const MEGA_IO = Object.keys(MEGA_PINS).filter(id => /^[DA]\d+$/.test(id));
const mega = {
  type: 'arduino-mega', title: 'Arduino Mega 2560', category: 'Microcontrollers', prefix: 'U',
  description: 'Big Arduino with 54 digital and 16 analog pins.',
  keywords: 'arduino mega 2560 microcontroller board',
  props: [{ key: 'io', label: 'Pin states (simulation)', kind: 'pinmodes', default: {}, options: IO_OPTIONS, pins: MEGA_IO, sim: true }],
  pins: pinList(Object.keys(MEGA_PINS), { '5V_1': '5 volt output', '5V_2': '5 volt output' }),
  buses: [['GND1', 'GND2', 'GND3', 'GND4', 'GND5'], ['5V', ...megaDouble], ['A4', 'SDA'], ['A5', 'SCL']].map(b => b.filter(x => MEGA_PINS[x])),
  board: { fqbn: 'arduino:avr:mega', logic: 5 },
  bb() {
    let s = path('M 4 0 H 396 Q 400 0 400 4 V 206 Q 400 210 396 210 H 4 Q 0 210 0 206 V 4 Q 0 0 4 0 Z', { fill: '#00878f', stroke: '#006b72', w: 1 });
    s += rect(-8, 26, 46, 42, { fill: '#c9cdd2', stroke: '#8f959c', w: 0.8 }) + rect(-4, 148, 50, 40, { fill: '#202020', rx: 2 });
    s += D.headerStrip(Object.values(MEGA_PINS), { female: true });
    for (const [id, [x, y]] of Object.entries(MEGA_PINS)) {
      const lab = id.replace(/^GND\d/, 'GND').replace(/^5V_\d/, '5V');
      if (y === 10) s += text(x, 22, lab, { size: 3.6, fill: '#fff', rotate: -90, anchor: 'end' });
      else if (y === 200) s += text(x, 188, lab, { size: 3.6, fill: '#fff', rotate: -90, anchor: 'start' });
      else s += text(x === 380 ? x - 7 : x + 7, y, lab, { size: 3.3, fill: '#fff', anchor: x === 380 ? 'end' : 'start' });
    }
    s += rect(180, 90, 60, 60, { fill: '#202020' }) + text(210, 120, 'ATMEGA2560', { size: 5, fill: '#ccc', family: D.MONO });
    s += text(110, 84, 'MEGA', { size: 22, fill: '#fff', weight: 800 }) + text(110, 104, 'ARDUINO 2560', { size: 7, fill: '#e6f6f7', weight: 700 });
    return { svg: s, pins: { ...MEGA_PINS }, box: [-8, 0, 408, 210] };
  },
  sch: () => D.schBox({ title: 'Arduino Mega 2560', left: ['VIN', '5V', '5V_1', '5V_2', '3V3', 'IOREF', 'AREF', 'RESET', 'NC', ...Array.from({ length: 16 }, (_, i) => 'A' + i), 'GND1', 'GND2', 'GND3', 'GND4', 'GND5'], right: [...Array.from({ length: 54 }, (_, i) => 'D' + i), 'SDA', 'SCL'], names: { GND1: 'GND', GND2: 'GND', GND3: 'GND', GND4: 'GND', GND5: 'GND', '5V_1': '5V', '5V_2': '5V' }, width: 70 }),
  pcb: () => D.fpAt(MEGA_PINS, [0, 0, 400, 210], {}),
  sim: mcuSim({ supplies: [['5V', 5], ['3V3', 3.3]], gnd: ['GND1'], io: MEGA_IO, logic: 5 }),
  simState: mcuState(MEGA_IO, 5, Array.from({ length: 16 }, (_, i) => 'A' + i)),
};

export default [arduinoUno, arduinoNano, mega, esp32, pico];
