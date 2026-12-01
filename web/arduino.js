// Runs the project's Arduino sketch inside the simulator: a small C++→JavaScript translator plus an
// Arduino API (pinMode, digitalWrite, analogRead, delay, millis, Serial, Servo, LiquidCrystal, tone…).
// Time is the simulator's clock, so delay(500) waits half a second of circuit time.
import { getDef, pinsOf } from '/core/library.js';

const TYPES = 'unsigned\\s+long|unsigned\\s+int|unsigned\\s+char|unsigned|signed|long\\s+long|long|int|short|float|double|char|bool|boolean|byte|word|size_t|String|uint8_t|uint16_t|uint32_t|uint64_t|int8_t|int16_t|int32_t|int64_t|auto';
const CLASSES = ['Servo', 'LiquidCrystal', 'LiquidCrystal_I2C'];

export function translate(src) {
  let s = '\n' + src.replace(/\r/g, '');
  // strip comments (keep line structure)
  s = s.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, m => m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m);
  s = s.replace(/^\s*#include[^\n]*/gm, '');
  s = s.replace(/^\s*#define\s+(\w+)\s+([^\n]+)/gm, 'const $1 = $2;');
  s = s.replace(/^\s*#\w+[^\n]*/gm, '');
  s = s.replace(/\bPROGMEM\b|\bvolatile\b|\bstatic\b|\binline\b/g, '');
  // library objects:  Servo s;  LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
  s = s.replace(new RegExp(`\\b(${CLASSES.join('|')})\\s+(\\w+)\\s*(?:\\(([^)]*)\\))?\\s*;`, 'g'), (m, cls, name, args) => `let ${name} = new ${cls}(${args || ''});`);
  // function definitions → async functions
  const fnNames = [];
  s = s.replace(new RegExp(`(^|\\n)\\s*(?:${TYPES}|void)\\s*[*&]?\\s+(\\w+)\\s*\\(([^)]*)\\)\\s*\\{`, 'g'), (m, nl, name, params) => {
    fnNames.push(name);
    const ps = params.trim() && params.trim() !== 'void' ? params.split(',').map(p => (p.match(/(\w+)\s*(\[\s*\])?\s*(=.*)?$/) || [])[1]).filter(Boolean) : [];
    return `${nl}async function ${name}(${ps.join(', ')}) {`;
  });
  // prototypes
  s = s.replace(new RegExp(`(^|\\n)\\s*(?:${TYPES}|void)\\s+\\w+\\s*\\([^)]*\\)\\s*;`, 'g'), '$1');
  // numeric literal suffixes (1000L, 5UL, 1.5f)
  s = s.replace(/\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)(?:UL|ul|LL|ll|L|l|U|u|f|F)\b/g, '$1');
  // char arrays initialised from strings
  s = s.replace(new RegExp(`(?:const\\s+)?(?:${TYPES})\\s+(\\w+)\\s*\\[[^\\]]*\\]\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`, 'g'), 'let $1 = $2');
  // arrays with initialisers (also 2-D):  int a[2][3] = {{1,2,3},{4,5,6}};  →  let a = [[1,2,3],[4,5,6]];
  s = convertArrayInits(s);
  s = s.replace(new RegExp(`(?:const\\s+)?(?:${TYPES})\\s+(\\w+)\\s*\\[([^\\]]+)\\]\\s*;`, 'g'), 'let $1 = new Array($2).fill(0);');
  // sprintf(buf, fmt, …) → buf = __sprintf(fmt, …)
  s = s.replace(/\bsprintf\s*\(\s*(\w+)\s*,/g, '$1 = __sprintf(');
  // other library objects / static calls we don't simulate → harmless stand-ins
  s = s.replace(/\b(\w+)::(\w+)/g, "__stub('$1').$2");
  s = s.replace(new RegExp(`(^|[;{}\\n])\\s*(?!(?:${TYPES}|return|else|const|let|new|delete|case|goto)\\b)([A-Z]\\w*)\\s+(\\w+)\\s*(?:=\\s*\\2\\s*\\([^)]*\\)|\\([^)]*\\))?\\s*;`, 'g'), (m, pre, cls, name) => CLASSES.includes(cls) ? m : `${pre}let ${name} = __stub('${cls}');`);
  // declarations
  s = s.replace(new RegExp(`\\bconst\\s+(?:${TYPES})\\s+`, 'g'), 'const ');
  s = s.replace(new RegExp(`(^|[;{}(\\s])(?:${TYPES})\\s*[*&]?\\s+(?=[A-Za-z_])`, 'g'), '$1let ');
  // multiple declarators "let a = 1, b = 2;" are valid JS already. casts:
  s = s.replace(new RegExp(`\\((?:${TYPES})\\)`, 'g'), '');
  // awaits: delay-like calls and user functions
  const awaited = ['delay', 'delayMicroseconds', 'pulseIn', ...fnNames];
  s = s.replace(new RegExp(`(?<![\\w.])(${awaited.join('|')})\\s*\\(`, 'g'), (m, n, off, str) => /async function\s*$/.test(str.slice(Math.max(0, off - 16), off)) ? m : `(await ${n}(`);
  // close the extra "(" we opened for each await: balance by scanning
  s = closeAwaitParens(s);
  // yield inside loops so a busy loop can't freeze the page
  s = s.replace(/\b(for|while)\s*(\((?:[^()]|\([^()]*\))*\))\s*\{/g, '$1 $2 { await __y();');
  s = s.replace(/\bdo\s*\{/g, 'do { await __y();');
  return { js: s, functions: fnNames };
}

function convertArrayInits(s) {
  const re = new RegExp(`(?:const\\s+)?(?:${TYPES})\\s+(\\w+)\\s*((?:\\[[^\\]]*\\])+)\\s*=\\s*\\{`, 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    let i = m.index + m[0].length, depth = 1;
    for (; i < s.length && depth; i++) { if (s[i] === '{') depth++; else if (s[i] === '}') depth--; }
    const body = s.slice(m.index + m[0].length - 1, i).replace(/\{/g, '[').replace(/\}/g, ']');
    out += s.slice(last, m.index) + `let ${m[1]} = ${body}`;
    last = i; re.lastIndex = i;
  }
  return out + s.slice(last);
}

// "(await f(a, b)" → "(await f(a, b))"
function closeAwaitParens(s) {
  let out = '', i = 0;
  while (i < s.length) {
    const j = s.indexOf('(await ', i);
    if (j < 0) { out += s.slice(i); break; }
    out += s.slice(i, j);
    // find the call's opening paren after the name
    let k = s.indexOf('(', j + 7);
    let depth = 0, end = k;
    for (; end < s.length; end++) { if (s[end] === '(') depth++; else if (s[end] === ')') { depth--; if (depth === 0) break; } }
    const inner = closeAwaitParens(s.slice(j + 1, end + 1));
    out += '(' + inner + ')';
    i = end + 1;
  }
  return out;
}

export class SketchRunner {
  constructor({ S, getTransient, onSerial, onPartProps, onError }) {
    this.S = S; this.getTransient = getTransient;
    this.onSerial = onSerial; this.onPartProps = onPartProps; this.onError = onError;
    this.running = false; this.waiters = []; this.io = {}; this.mcu = null; this.gen = 0;
  }

  findBoard() {
    return Object.values(this.S.doc.parts).find(p => getDef(p.type).board) || null;
  }

  pinId(n) {
    const def = getDef(this.mcu.type);
    const ids = new Set(pinsOf(this.mcu.type, this.mcu.props).map(p => p.id));
    if (typeof n === 'string') return ids.has(n) ? n : null;
    if (n >= 14 && n <= 29 && ids.has('A' + (n - 14)) && def.type !== 'pi-pico') return 'A' + (n - 14);
    for (const c of ['D' + n, 'GP' + n]) if (ids.has(c)) return c;
    return null;
  }

  now() { return this.getTransient()?.t ?? 0; }

  // called by the simulation loop after each step
  tick() {
    const t = this.now();
    const ready = this.waiters.filter(w => w.until <= t);
    this.waiters = this.waiters.filter(w => w.until > t);
    for (const w of ready) w.resolve();
  }

  stop() { this.running = false; this.gen++; for (const w of this.waiters) w.reject?.(new Error('stopped')); this.waiters = []; this.io = {}; }

  async start() {
    this.stop();
    this.mcu = this.findBoard();
    if (!this.mcu) return false;
    const code = this.S.doc.code?.text || '';
    if (!/void\s+loop\s*\(/.test(code) && !/void\s+setup\s*\(/.test(code)) return false;
    const gen = ++this.gen;
    this.running = true;
    const logic = getDef(this.mcu.type).board?.logic || 5;
    const self = this;
    const mcuId = this.mcu.id;
    const io = this.io = {};
    const modes = {};
    const pin = (n) => { const p = self.pinId(n); if (!p) throw new Error(`Pin ${n} doesn't exist on ${self.mcu.label}`); return p; };
    const volts = (p) => self.S.sim.result?.pinV?.[mcuId + ':' + p] ?? 0;
    let yields = 0;
    const stubbed = new Set();
    const alive = () => { if (gen !== self.gen) throw new Error('__stopped'); };
    const sleep = (sec) => new Promise((resolve, reject) => { alive(); self.waiters.push({ until: self.now() + sec, resolve, reject }); });
    const servos = () => Object.values(self.S.doc.parts).filter(p => p.type === 'servo');
    const netOf = (k) => self.S.nc?.pinNet.get(k);
    const api = {
      HIGH: 1, LOW: 0, INPUT: 'INPUT', OUTPUT: 'OUTPUT', INPUT_PULLUP: 'INPUT_PULLUP', LED_BUILTIN: this.mcu.type === 'esp32-devkit' ? 2 : 13,
      A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, A6: 20, A7: 21,
      PI: Math.PI, DEC: 10, HEX: 16, BIN: 2, CHANGE: 1, RISING: 3, FALLING: 2,
      pinMode(n, m) { const p = pin(n); modes[p] = m; io[p] = m === 'OUTPUT' ? 'LOW' : m; },
      digitalWrite(n, v) { const p = pin(n); const on = v === 1 || v === true || v === 'HIGH'; if (modes[p] === 'OUTPUT' || !modes[p]) io[p] = on ? 'HIGH' : 'LOW'; else io[p] = on ? 'INPUT_PULLUP' : 'INPUT'; },
      digitalRead(n) { return volts(pin(n)) > logic * 0.5 ? 1 : 0; },
      analogRead(n) { return Math.round(Math.max(0, Math.min(1, volts(pin(n)) / logic)) * 1023); },
      analogWrite(n, v) { const p = pin(n); const d = Math.max(0, Math.min(255, Math.round(v))); io[p] = d === 0 ? 'LOW' : d === 255 ? 'HIGH' : 'PWM:' + d; },
      tone(n) { io[pin(n)] = 'PWM:128'; }, noTone(n) { io[pin(n)] = 'LOW'; },
      delay: (ms) => sleep(Math.max(0, Number(ms) || 0) / 1000),
      delayMicroseconds: (us) => sleep(Math.max(0, Number(us) || 0) / 1e6),
      millis: () => Math.floor(self.now() * 1000), micros: () => Math.floor(self.now() * 1e6),
      pulseIn: async () => 0,
      map: (x, a, b, c, d) => Math.trunc((x - a) * (d - c) / (b - a) + c),
      constrain: (x, a, b) => Math.min(b, Math.max(a, x)),
      min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow, sin: Math.sin, cos: Math.cos, round: Math.round, floor: Math.floor, ceil: Math.ceil,
      random: (a, b) => b === undefined ? Math.floor(Math.random() * a) : Math.floor(a + Math.random() * (b - a)),
      randomSeed() {}, bitRead: (x, b) => (x >> b) & 1, bitSet: (x, b) => x | (1 << b), bitClear: (x, b) => x & ~(1 << b), highByte: x => (x >> 8) & 255, lowByte: x => x & 255,
      F: (s) => s, String: (v, base) => base ? Number(v).toString(base).toUpperCase() : String(v),
      attachInterrupt() {}, digitalPinToInterrupt: (p) => p, interrupts() {}, noInterrupts() {},
      Serial: {
        begin() {}, available: () => 0, read: () => -1, flush() {},
        print(v, base) { self.onSerial(fmt(v, base), false); },
        println(v = '', base) { self.onSerial(fmt(v, base), true); },
        write(v) { self.onSerial(typeof v === 'number' ? String.fromCharCode(v) : String(v), false); },
      },
      Servo: class { attach(n) { this.p = pin(n); } detach() {} write(a) { const k = mcuId + ':' + this.p; const net = netOf(k); for (const sv of servos()) if (net && netOf(sv.id + ':SIG') === net) self.onPartProps(sv.id, { angle: Math.max(0, Math.min(180, a)) }); } writeMicroseconds(us) { this.write((us - 1000) / 1000 * 180); } read() { return 90; } attached() { return !!this.p; } },
      LiquidCrystal: makeLCD(self, 'lcd-16x2'),
      LiquidCrystal_I2C: makeLCD(self, 'lcd-i2c'),
      __sprintf: (f, ...a) => String(f).replace(/%[-0-9.]*[dsifcxu]/g, m => { const v = a.shift(); return m.endsWith('x') ? Number(v).toString(16) : m.endsWith('f') ? Number(v).toFixed(2) : String(v); }),
      strlen: (x) => String(x ?? '').length, strcpy: (a, b) => b, atoi: (x) => parseInt(x) || 0,
      __stub: (name) => { if (!stubbed.has(name)) { stubbed.add(name); self.onSerial(`[Benchtop] ${name} isn't simulated — its calls are ignored.`, true); } const f = () => proxy; const proxy = new Proxy(f, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : proxy, apply: () => 0 }); return proxy; },
      __y: async () => { alive(); if (++yields % 500 === 0) await new Promise(r => setTimeout(r, 0)); alive(); },
    };
    let fn;
    try {
      const { js } = translate(code);
      const names = Object.keys(api);
      // eslint-disable-next-line no-new-func
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      fn = new AsyncFunction(...names, js + '\nreturn { setup: typeof setup === "function" ? setup : null, loop: typeof loop === "function" ? loop : null };');
      const { setup, loop } = await fn(...names.map(n => api[n]));
      if (setup) await setup();
      while (gen === self.gen) {
        if (loop) await loop(); else await sleep(0.05);
        await sleep(0); // let circuit time pass even for an empty loop
      }
    } catch (e) {
      if (e.message !== '__stopped' && e.message !== 'stopped' && gen === self.gen) { this.running = false; this.onError(e); }
    }
    return true;
  }
}

function fmt(v, base) {
  if (typeof v === 'number' && base && base !== 10 && Number.isInteger(v)) return v.toString(base).toUpperCase();
  if (typeof v === 'number' && !Number.isInteger(v)) return v.toFixed(base ?? 2);
  return String(v);
}

function makeLCD(self, type) {
  return class {
    constructor() { this.buf = [' '.repeat(16), ' '.repeat(16)]; this.r = 0; this.c = 0; }
    begin() {} init() {} backlight() {} noBacklight() {} display() {} noDisplay() {} cursor() {} noCursor() {} blink() {} noBlink() {}
    clear() { this.buf = [' '.repeat(16), ' '.repeat(16)]; this.r = 0; this.c = 0; this.push(); }
    home() { this.r = 0; this.c = 0; }
    setCursor(c, r) { this.c = Math.max(0, Math.min(15, c)); this.r = r ? 1 : 0; }
    print(v) {
      const s = fmt(v);
      let line = this.buf[this.r];
      for (const ch of s) { if (this.c < 16) { line = line.slice(0, this.c) + ch + line.slice(this.c + 1); this.c++; } }
      this.buf[this.r] = line; this.push();
    }
    write(v) { this.print(typeof v === 'number' ? String.fromCharCode(v) : v); }
    push() { const text = (this.buf[0] + this.buf[1]).replace(/\s+$/, ''); for (const p of Object.values(self.S.doc.parts)) if (p.type === type) self.onPartProps(p.id, { text: this.buf[0] + this.buf[1].replace(/\s+$/, '') || text }); }
  };
}
