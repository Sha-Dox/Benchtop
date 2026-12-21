// Sensor / display / breakout modules. Built from one factory so new modules are quick to add.
import * as D from '../draw.js';
import { glow } from './basic.js';
const { rect, circle, text, line, path } = D;

function kindFor(name) {
  if (/^(GND|G|-)$/i.test(name)) return 'gnd';
  if (/^(VCC|VIN|5V|3V3|\+|V\+|\+5V|VDD)$/i.test(name)) return 'power';
  return 'io';
}

// spec: {type,title,ids,names,descs,color,width,height,art(x0,y0,w,h),sim,simState,overlay,...}
export function module(spec) {
  const ids = spec.ids, names = spec.names || {};
  const pitch = spec.pitch || 10;
  return {
    category: spec.category || 'Modules', prefix: spec.prefix || 'U', props: spec.props || [],
    ...spec,
    pins: ids.map(id => ({ id, name: names[id] || id, kind: spec.kinds?.[id] || kindFor(names[id] || id), desc: spec.descs?.[id] || '' })),
    bb(p) {
      const n = ids.length, w = spec.width || Math.max(n * pitch + 10, 40), h = spec.height || 40;
      const x0 = ((n - 1) * pitch) / 2 - w / 2, y0 = -h - 2;
      const art = spec.art ? spec.art(x0, y0, w, h, p) : '';
      return D.moduleBB({ ids, labels: Object.fromEntries(ids.map(id => [id, names[id] || id])), width: w, height: h, color: spec.color, art, title: spec.boardTitle ?? '', pitch, labelColor: spec.labelColor });
    },
    sch: () => D.schBox({ left: ids, names, title: spec.symTitle || spec.title, width: spec.symWidth }),
    pcb: () => D.fpHeader(ids, 1, { silk: `<rect x="${((ids.length - 1) * pitch) / 2 - (spec.width || ids.length * pitch + 10) / 2}" y="${-(spec.height || 40) - 2}" width="${spec.width || ids.length * pitch + 10}" height="${(spec.height || 40) - 3}" stroke-dasharray="2 2"/>`, box: [((ids.length - 1) * pitch) / 2 - (spec.width || ids.length * pitch + 10) / 2 - 1, -(spec.height || 40) - 3, (spec.width || ids.length * pitch + 10) + 2, (spec.height || 40) + 9] }),
  };
}

const load = (vcc, gnd, r = 1000) => ({ t: 'R', n: 'LOAD', a: vcc, b: gnd, r });

const hcsr04 = module({
  type: 'hc-sr04', title: 'Ultrasonic Sensor HC-SR04', category: 'Input', ids: ['VCC', 'TRIG', 'ECHO', 'GND'],
  description: 'Measures distance with sound pulses (2cm–4m). TRIG starts a ping, ECHO returns a pulse whose length is the distance.',
  keywords: 'ultrasonic distance sonar hc-sr04 range sensor',
  descs: { TRIG: 'Trigger input – send a 10µs HIGH pulse', ECHO: 'Echo output – pulse width ∝ distance', VCC: '5V' },
  color: '#1f5fa8', width: 90, height: 40,
  art: (x0, y0, w) => [x0 + 20, x0 + w - 20].map(cx => circle(cx, y0 + 18, 14, { fill: '#c9ccd1', stroke: '#8b9096', w: 1 }) + circle(cx, y0 + 18, 10, { fill: '#3a3a3a' }) + circle(cx, y0 + 18, 4, { fill: '#555' })).join('') + rect(x0 + w / 2 - 6, y0 + 8, 12, 8, { fill: '#c9ccd1' }),
  sim: () => [load('VCC', 'GND', 330)],
});

const dht = module({
  type: 'dht11', title: 'Temperature & Humidity DHT11', category: 'Input', ids: ['VCC', 'DATA', 'GND'],
  names: { VCC: '+', DATA: 'OUT', GND: '−' }, kinds: { VCC: 'power', GND: 'gnd', DATA: 'io' },
  description: 'Digital temperature + humidity sensor on a small breakout (needs the DHT library).',
  keywords: 'dht11 dht22 temperature humidity sensor weather',
  props: [{ key: 'model', label: 'Model', kind: 'select', default: 'DHT11', options: ['DHT11', 'DHT22'] }],
  value: p => p.model,
  color: '#2a2a2a', width: 40, height: 46,
  art: (x0, y0, w, h, p) => {
    const c = p.model === 'DHT22' ? '#f2f2f2' : '#2f78c8';
    let s = rect(x0 + 6, y0 + 4, w - 12, 30, { fill: c, rx: 2 });
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) s += rect(x0 + 10 + k * 6, y0 + 8 + r * 6, 3.5, 3.5, { fill: p.model === 'DHT22' ? '#cfd3d8' : '#1d4f8a' });
    return s;
  },
  sim: () => [load('VCC', 'GND', 5000)],
});

const pir = module({
  type: 'pir', title: 'Motion Sensor (PIR)', category: 'Input', ids: ['VCC', 'OUT', 'GND'],
  description: 'Detects people moving. OUT goes HIGH when motion is detected.',
  keywords: 'pir motion sensor hc-sr501 presence',
  props: [{ key: 'motion', label: 'Motion detected', kind: 'bool', default: false, sim: true }],
  color: '#2b7a3d', width: 60, height: 54,
  art: (x0, y0, w) => circle(x0 + w / 2, y0 + 26, 22, { fill: '#f3f3f0', stroke: '#cfcfc8' }) + path(`M ${x0 + w / 2 - 22} ${y0 + 26} q 22 -14 44 0 M ${x0 + w / 2 - 20} ${y0 + 34} q 20 -12 40 0`, { stroke: '#ddd', w: 1 }),
  sim: p => [load('VCC', 'GND', 10000), ...(p.motion === true || p.motion === 'true' ? [{ t: 'V', n: 'OUT', p: 'OUT', m: 'GND', v: 3.3, r: 100 }] : [{ t: 'R', n: 'OUT', a: 'OUT', b: 'GND', r: 100000 }])],
});

const relay = {
  ...module({
    type: 'relay-module', title: 'Relay Module', category: 'Output', ids: ['GND', 'VCC', 'IN'],
    description: 'Lets the Arduino switch big loads (lamps, pumps) safely. IN HIGH → COM connects to NO.',
    keywords: 'relay module switch mains load 5v',
    color: '#1f5fa8', width: 70, height: 56,
    art: (x0, y0) => rect(x0 + 8, y0 + 6, 32, 26, { fill: '#2a62c9', rx: 1, stroke: '#16418c', w: 0.6 }) + text(x0 + 24, y0 + 19, 'SRD-05VDC', { size: 3.4, fill: '#fff' }) + circle(x0 + 50, y0 + 12, 2.5, { fill: '#c33' }),
  }),
};
relay.pins = [...relay.pins, { id: 'NC', name: 'NC (normally closed)', kind: 'passive' }, { id: 'COM', name: 'COM (common)', kind: 'passive' }, { id: 'NO', name: 'NO (normally open)', kind: 'passive' }];
relay.bb = (p) => {
  const base = D.moduleBB({ ids: ['GND', 'VCC', 'IN'], width: 70, height: 56, color: '#1f5fa8', art: rect(-23, -52, 32, 26, { fill: '#2a62c9', rx: 1 }) + text(-7, -39, 'SRD-05VDC', { size: 3.4, fill: '#fff' }) });
  const pts = [[-10, -66], [10, -66], [30, -66]];
  let s = base.svg + rect(-20, -74, 60, 16, { fill: '#2f7fd6', rx: 1 }) + D.screwTerminal(pts.map(([x, y]) => [x, y + 2]));
  ['NC', 'COM', 'NO'].forEach((id, i) => s += text(pts[i][0], -52, id, { size: 3.4, fill: '#fff', weight: 700 }));
  return { svg: s, pins: { ...base.pins, NC: [-10, -66], COM: [10, -66], NO: [30, -66] }, box: [-25, -74, 70, 75] };
};
relay.sch = () => D.schBox({ left: ['VCC', 'IN', 'GND'], right: ['NO', 'COM', 'NC'], title: 'RELAY' });
relay.pcb = () => D.fpAt({ GND: [0, 0], VCC: [10, 0], IN: [20, 0], NC: [-10, -66], COM: [10, -66], NO: [30, -66] }, [-25, -74, 70, 76], { square: ['GND'] });
relay.sim = () => [{ t: 'R', n: 'COIL', a: 'IN', b: 'GND', r: 2000 }, load('VCC', 'GND', 500), { t: 'RELAY', n: 'K', ctl: 'IN', ref: 'GND', com: 'COM', no: 'NO', nc: 'NC', thr: 2 }];
relay.simState = (p, r) => ({ on: (r.v.IN ?? 0) - (r.v.GND ?? 0) > 2 });
relay.overlay = (p, st, view) => view === 'bb' && st?.on ? `<circle cx="-2" cy="-46" r="3" fill="#ff3b2f" pointer-events="none"/><circle cx="-2" cy="-46" r="7" fill="#ff3b2f" opacity=".35" pointer-events="none"/>` : '';

const oled = module({
  type: 'oled-ssd1306', title: 'OLED Display 128×64 (I2C)', category: 'Displays', ids: ['GND', 'VCC', 'SCL', 'SDA'],
  description: 'Small graphics display. Connect SDA→A4, SCL→A5 on an Uno (Adafruit SSD1306 library).',
  keywords: 'oled display screen ssd1306 i2c 0.96',
  color: '#1c3e7a', width: 64, height: 56,
  art: (x0, y0, w) => rect(x0 + 4, y0 + 8, w - 8, 34, { fill: '#0b0b0b', rx: 1 }) + text(x0 + w / 2, y0 + 25, 'Hello!', { size: 6, fill: '#58c7ff', family: D.MONO }),
  sim: () => [load('VCC', 'GND', 250)],
});

const LCD_IDS = ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'];
const lcd = module({
  type: 'lcd-16x2', title: 'LCD 16×2', category: 'Displays', ids: LCD_IDS,
  names: {}, kinds: { VSS: 'gnd', VDD: 'power', K: 'passive', A: 'passive' },
  descs: { VSS: 'GND', VDD: '5V', V0: 'Contrast – to a potentiometer wiper', RS: 'Register select', RW: 'Read/Write → GND', E: 'Enable', A: 'Backlight + (via 220Ω)', K: 'Backlight − (GND)' },
  description: 'Character display, 2 lines × 16 characters. Use the LiquidCrystal library (4-bit mode: RS, E, D4–D7).',
  keywords: 'lcd 1602 16x2 display hd44780 character',
  props: [{ key: 'text', label: 'Text (preview)', kind: 'text', default: 'Hello, world!' }],
  color: '#2b7a3d', width: 200, height: 80,
  art: (x0, y0, w, h, p) => rect(x0 + 10, y0 + 10, w - 20, h - 26, { fill: '#2a2a2a', rx: 2 }) + rect(x0 + 18, y0 + 16, w - 36, h - 40, { fill: '#9ccf3b' }) +
    text(x0 + 24, y0 + 25, String(p.text || '').slice(0, 16), { size: 8, fill: '#1d3b00', family: D.MONO, anchor: 'start' }) + text(x0 + 24, y0 + 37, String(p.text || '').slice(16, 32), { size: 8, fill: '#1d3b00', family: D.MONO, anchor: 'start' }),
  sim: () => [load('VDD', 'VSS', 5000), { t: 'D', n: 'BL', a: 'A', k: 'K', vf: 3.0, led: true }],
});

const lcdi2c = module({
  type: 'lcd-i2c', title: 'LCD 16×2 with I2C', category: 'Displays', ids: ['GND', 'VCC', 'SDA', 'SCL'],
  description: 'The same 16×2 LCD with an I2C backpack — only 4 wires (LiquidCrystal_I2C library, address 0x27).',
  keywords: 'lcd i2c 1602 display backpack pcf8574',
  props: [{ key: 'text', label: 'Text (preview)', kind: 'text', default: 'Hello, world!' }],
  color: '#2b7a3d', width: 200, height: 80,
  art: (x0, y0, w, h, p) => rect(x0 + 10, y0 + 10, w - 20, h - 26, { fill: '#2a2a2a', rx: 2 }) + rect(x0 + 18, y0 + 16, w - 36, h - 40, { fill: '#58a6ff' }) +
    text(x0 + 24, y0 + 25, String(p.text || '').slice(0, 16), { size: 8, fill: '#fff', family: D.MONO, anchor: 'start' }) + text(x0 + 24, y0 + 37, String(p.text || '').slice(16, 32), { size: 8, fill: '#fff', family: D.MONO, anchor: 'start' }),
  sim: () => [load('VCC', 'GND', 250)],
});

// 7-segment display (common cathode), pins like a 0.56" display: top row 10..6, bottom row 1..5
const SEG_TOP = ['G', 'F', 'COM2', 'A', 'B'], SEG_BOT = ['E', 'D', 'COM1', 'C', 'DP'];
const segPins = {};
SEG_TOP.forEach((id, i) => segPins[id] = [i * 10, 0]);
SEG_BOT.forEach((id, i) => segPins[id] = [i * 10, 60]);
const SEGS = { A: 'M 9 10 L 31 10', B: 'M 33 12 L 31 28', C: 'M 31 32 L 29 48', D: 'M 7 50 L 29 50', E: 'M 7 48 L 9 32', F: 'M 9 28 L 11 12', G: 'M 9 30 L 31 30' };
const sevenseg = {
  type: 'seven-segment', title: '7-Segment Display', category: 'Displays', prefix: 'DS',
  description: 'Shows a digit with 7 LED segments (a–g) + dot. Common cathode: COM pins → GND, each segment through its own resistor.',
  keywords: '7 segment seven digit display led numeric',
  props: [],
  pins: [...SEG_TOP, ...SEG_BOT].map(id => ({ id, name: /COM/.test(id) ? 'Common cathode' : `Segment ${id}`, kind: 'passive' })),
  buses: [['COM1', 'COM2']],
  bb() {
    let s = rect(-6, 4, 52, 52, { fill: '#1e1e1e', rx: 1.5 });
    for (const d of Object.values(SEGS)) s += path(d, { stroke: '#3a2222', w: 3.6 });
    s += circle(36, 50, 1.8, { fill: '#3a2222' });
    for (const [x, y] of Object.values(segPins)) s += rect(x - 1.5, y === 0 ? 0 : 56, 3, 4, { fill: '#b9bec5' });
    return { svg: s, pins: { ...segPins }, box: [-6, -1, 52, 62] };
  },
  sch: () => D.schBox({ left: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'], right: ['COM1', 'COM2'], title: '7-SEG' }),
  pcb: () => D.fpAt(segPins, [-6, 4, 52, 52], { square: ['E'] }),
  sim: () => [...'ABCDEFG'.split(''), 'DP'].map(sg => ({ t: 'D', n: sg, a: sg, k: 'COM1', vf: 1.9, led: true })),
  simState: (p, r) => Object.fromEntries([...'ABCDEFG'.split(''), 'DP'].map(sg => [sg, Math.max(0, Math.min(1, (r.i[sg] || 0) / 0.01))])),
  overlay(p, st, view) {
    if (!st || view !== 'bb') return '';
    let s = '<g pointer-events="none">';
    for (const [k, d] of Object.entries(SEGS)) if (st[k] > 0.05) s += `<path d="${d}" stroke="#ff3b2f" stroke-width="3.6" stroke-linecap="round" opacity="${(0.3 + st[k] * 0.7).toFixed(2)}" filter="url(#bt-glow)"/><path d="${d}" stroke="#ff6a5f" stroke-width="3" stroke-linecap="round"/>`;
    if (st.DP > 0.05) s += '<circle cx="36" cy="50" r="2" fill="#ff3b2f"/>';
    return s + '</g>';
  },
};

const joystick = module({
  type: 'joystick', title: 'Joystick Module', category: 'Input', ids: ['GND', '+5V', 'VRX', 'VRY', 'SW'],
  description: 'Two potentiometers (X/Y) and a push switch. Read VRX/VRY with analogRead().',
  keywords: 'joystick thumbstick analog xy controller',
  props: [{ key: 'x', label: 'X position', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true }, { key: 'y', label: 'Y position', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true }],
  color: '#1c1c1c', width: 64, height: 60,
  art: (x0, y0, w, h, p) => circle(x0 + w / 2, y0 + 26, 22, { fill: '#2f2f2f' }) + circle(x0 + w / 2 + (Number(p.x ?? 50) - 50) / 5, y0 + 26 + (Number(p.y ?? 50) - 50) / 5, 13, { fill: '#3c3c3c', stroke: '#111' }),
  sim: p => {
    const x = Math.max(0.01, Math.min(0.99, Number(p.x ?? 50) / 100)), y = Math.max(0.01, Math.min(0.99, Number(p.y ?? 50) / 100));
    return [{ t: 'R', n: 'X1', a: '+5V', b: 'VRX', r: 10000 * (1 - x) }, { t: 'R', n: 'X2', a: 'VRX', b: 'GND', r: 10000 * x }, { t: 'R', n: 'Y1', a: '+5V', b: 'VRY', r: 10000 * (1 - y) }, { t: 'R', n: 'Y2', a: 'VRY', b: 'GND', r: 10000 * y }];
  },
});

const mpu = module({
  type: 'mpu6050', title: 'Accelerometer/Gyro MPU-6050', category: 'Input', ids: ['VCC', 'GND', 'SCL', 'SDA', 'XDA', 'XCL', 'AD0', 'INT'],
  description: '6-axis motion sensor over I2C (address 0x68).',
  keywords: 'mpu6050 accelerometer gyroscope imu motion i2c gy-521',
  color: '#1f5fa8', width: 84, height: 50,
  art: (x0, y0, w) => rect(x0 + w / 2 - 9, y0 + 12, 18, 18, { fill: '#222' }) + text(x0 + w / 2, y0 + 38, 'GY-521', { size: 4.6, fill: '#fff', weight: 700 }),
  sim: () => [load('VCC', 'GND', 1200)],
});

const ws2812 = module({
  type: 'ws2812', title: 'NeoPixel (WS2812B)', category: 'Output', ids: ['5V', 'DIN', 'GND'],
  descs: { DIN: 'Data in – from an Arduino pin through ~330Ω' },
  description: 'Addressable RGB LED (Adafruit_NeoPixel / FastLED).',
  keywords: 'neopixel ws2812 ws2812b addressable rgb led strip',
  color: '#f4f4f4', labelColor: '#333', width: 40, height: 36,
  art: (x0, y0, w) => rect(x0 + w / 2 - 9, y0 + 6, 18, 18, { fill: '#fff', stroke: '#bbb' }) + circle(x0 + w / 2, y0 + 15, 6, { fill: '#eee', stroke: '#ccc' }),
  sim: () => [load('5V', 'GND', 5000)],
});

const irrecv = module({
  type: 'ir-receiver', title: 'IR Receiver', category: 'Input', ids: ['OUT', 'GND', 'VCC'],
  description: 'Receives TV remote signals (38kHz). Use the IRremote library.',
  keywords: 'ir infrared receiver remote vs1838 tsop',
  color: '#1c1c1c', width: 34, height: 30,
  art: (x0, y0, w) => path(`M ${x0 + 8} ${y0 + 26} V ${y0 + 12} Q ${x0 + w / 2} ${y0} ${x0 + w - 8} ${y0 + 12} V ${y0 + 26} Z`, { fill: '#2b2b2b', stroke: '#000' }) + circle(x0 + w / 2, y0 + 14, 5, { fill: '#3d3d3d' }),
  sim: () => [load('VCC', 'GND', 10000), { t: 'R', n: 'PU', a: 'VCC', b: 'OUT', r: 20000 }],
});

const sound = module({
  type: 'sound-sensor', title: 'Sound Sensor', category: 'Input', ids: ['AO', 'GND', 'VCC', 'DO'],
  description: 'Microphone with an amplifier: AO gives the loudness, DO switches at a threshold.',
  keywords: 'sound microphone mic noise sensor ky-038',
  color: '#c62828', width: 60, height: 40,
  art: (x0, y0) => circle(x0 + 14, y0 + 18, 10, { fill: '#c9ccd1', stroke: '#8b9096' }) + circle(x0 + 14, y0 + 18, 6, { fill: '#2a2a2a' }) + rect(x0 + 32, y0 + 8, 10, 10, { fill: '#2f6fe0' }),
  sim: () => [load('VCC', 'GND', 5000)],
});

const soil = module({
  type: 'soil-moisture', title: 'Soil Moisture Sensor', category: 'Input', ids: ['VCC', 'GND', 'AO'],
  description: 'Analog output rises as the soil gets drier.',
  keywords: 'soil moisture water humidity plant sensor',
  props: [{ key: 'moisture', label: 'Moisture', kind: 'range', default: 50, min: 0, max: 100, unit: '%', sim: true }],
  color: '#2f2f2f', width: 40, height: 40,
  art: (x0, y0, w) => rect(x0 + 8, y0 + 6, w - 16, 20, { fill: '#1f5fa8', rx: 1 }),
  sim: p => { const m = Math.max(0.02, Math.min(0.98, Number(p.moisture ?? 50) / 100)); return [{ t: 'R', n: 'A', a: 'VCC', b: 'AO', r: 10000 * m }, { t: 'R', n: 'B', a: 'AO', b: 'GND', r: 10000 * (1 - m) }]; },
});

const stepper = module({
  type: 'stepper-28byj', title: 'Stepper Motor 28BYJ-48 + driver', category: 'Output', ids: ['IN1', 'IN2', 'IN3', 'IN4', 'GND', 'VCC'],
  names: { GND: '−', VCC: '+' }, kinds: { GND: 'gnd', VCC: 'power' },
  description: 'Small geared stepper with its ULN2003 driver board. Use the Stepper library.',
  keywords: 'stepper motor 28byj-48 uln2003 driver',
  color: '#1e7a3a', width: 80, height: 60,
  art: (x0, y0) => rect(x0 + 6, y0 + 6, 30, 18, { fill: '#202020' }) + text(x0 + 21, y0 + 15, 'ULN2003', { size: 3.8, fill: '#ccc' }) + [0, 1, 2, 3].map(i => circle(x0 + 46 + (i % 2) * 12, y0 + 12 + Math.floor(i / 2) * 12, 3, { fill: '#e33', opacity: 0.8 })).join(''),
  sim: () => [load('VCC', 'GND', 60)],
});


// 4-digit display on a TM1637 driver board (2-wire: CLK + DIO). The "Display (preview)" text is drawn
// lit on the digits: up to 4 characters, ':' lights the colon, e.g. "0:23", "F1", "JS", "8888".
const TM_GLYPH = {
  '0': 0x3F, O: 0x3F, '1': 0x06, I: 0x06, '2': 0x5B, '3': 0x4F, '4': 0x66, '5': 0x6D, S: 0x6D, s: 0x6D, '6': 0x7D,
  '7': 0x07, '8': 0x7F, '9': 0x6F, '-': 0x40, _: 0x08, A: 0x77, a: 0x77, b: 0x7C, B: 0x7C, C: 0x39, c: 0x58,
  d: 0x5E, D: 0x5E, E: 0x79, e: 0x79, F: 0x71, f: 0x71, G: 0x3D, g: 0x3D, H: 0x76, h: 0x74, J: 0x1E, j: 0x1E,
  L: 0x38, l: 0x38, n: 0x54, N: 0x54, o: 0x5C, P: 0x73, p: 0x73, r: 0x50, R: 0x50, t: 0x78, T: 0x78,
  U: 0x3E, u: 0x1C, y: 0x6E, Y: 0x6E,
};
const TM_SEGS = ['M 3 1.5 L 12 1.5', 'M 13.2 2.6 L 12.4 11.6', 'M 12.2 14.4 L 11.4 23.4', 'M 1.6 24.6 L 10.6 24.6',
  'M 0.6 23.4 L 1.4 14.4', 'M 1.6 11.6 L 2.4 2.6', 'M 2.2 13 L 11.8 13'];
export function tmDigits(textIn) {
  // "0:23" → digits [ ,0,2,3] with the colon on (the colon sits between digit 2 and 3);
  // without a colon the text is right-aligned like a number ("17" → "  17").
  const clean = t => [...String(t)].filter(ch => ch !== '.');
  const raw = String(textIn ?? '');
  let chars, colon = raw.includes(':');
  if (colon) {
    const [l, r] = raw.split(':');
    const L = clean(l).slice(-2), R = clean(r || '').slice(0, 2);
    chars = [...Array(2 - L.length).fill(' '), ...L, ...R, ...Array(2 - R.length).fill(' ')];
  } else {
    const c = clean(raw);
    chars = c.length >= 4 ? c.slice(0, 4) : [...Array(4 - c.length).fill(' '), ...c];
  }
  return { masks: chars.map(c => TM_GLYPH[c] || 0), colon };
}
const tm1637 = module({
  type: 'tm1637', title: '4-Digit Display (TM1637)', category: 'Displays', ids: ['CLK', 'DIO', 'VCC', 'GND'],
  kinds: { CLK: 'io', DIO: 'io', VCC: 'power', GND: 'gnd' },
  descs: { CLK: 'Clock – any digital pin', DIO: 'Data – any digital pin', VCC: '5V', GND: 'GND' },
  description: '4-digit 7-segment display with a TM1637 driver: only 2 data pins (CLK, DIO). Use the TM1637Display library or a few lines of bit-banging.',
  keywords: 'tm1637 4 digit four digit 7 segment seven segment clock display numeric module',
  props: [{ key: 'text', label: 'Display (preview)', kind: 'text', default: '0:23' }],
  value: p => p.text || '',
  color: '#1f5fa8', width: 112, height: 50,
  art: (x0, y0, w, h, p) => {
    const { masks, colon } = tmDigits(p.text);
    let s = rect(x0 + 6, y0 + 5, w - 12, h - 15, { fill: '#151515', rx: 1.5 });
    const dx = 22, sx = x0 + 15, sy = y0 + 9;
    for (let i = 0; i < 4; i++) {
      const ox = sx + i * dx + (i >= 2 ? 6 : 0);
      TM_SEGS.forEach((d, k) => {
        const on = (masks[i] >> k) & 1;
        const at = `d="${d}" transform="translate(${ox} ${sy})" stroke-linecap="round" fill="none"`;
        s += on ? `<path ${at} stroke="#ff3b2f" stroke-opacity="0.35" stroke-width="4.4"/><path ${at} stroke="#ff4a3d" stroke-width="2.6"/>`
          : `<path ${at} stroke="#3a2020" stroke-width="2.6"/>`;
      });
    }
    const cx = sx + 2 * dx - 1;
    for (const cy of [sy + 8, sy + 18]) s += circle(cx, cy, 1.5, { fill: colon ? '#ff3b2f' : '#3a2020' });
    return s;
  },
  sim: () => [load('VCC', 'GND', 250)],
});

export default [hcsr04, dht, pir, irrecv, sound, soil, joystick, mpu, relay, ws2812, stepper, oled, lcd, lcdi2c, sevenseg, tm1637];
