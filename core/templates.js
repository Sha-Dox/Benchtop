// Starter projects shown on the welcome screen. Built with the same ops agents use.
import { Builder } from './agent.js';
import { newDoc, applyOps } from './model.js';
import { autoroute, arrangeSchematic } from './autoroute.js';

function finish(b, { pcb = true } = {}) {
  b.apply(arrangeSchematic(b.doc));
  for (let pass = 0; pass < 2; pass++) { try { b.apply(autoroute(b.doc, 'sch').ops); } catch { /* leave ratsnest */ } }
  if (pcb) layoutPCB(b);
  return b.doc;
}

// Put footprints on a board: Arduino projects become a shield, others get a snug rectangle.
export function layoutPCB(b) {
  const doc = b.doc;
  const parts = Object.values(doc.parts).filter(p => p.views.pcb && !getDef(p.type).pcbBoard && getDef(p.type).views.length > 1);
  const mcu = parts.find(p => getDef(p.type).board);
  let area, boardW, boardH;
  if (mcu) {
    b.apply([{ op: 'movePart', id: mcu.id, view: 'pcb', x: 0, y: 0 }]);
    const mb = partBox(b.doc.parts[mcu.id], 'pcb');
    b.apply([{ op: 'movePart', id: mcu.id, view: 'pcb', x: -mb[0], y: -mb[1], free: true }]);
    boardW = Math.ceil(mb[2] * 0.254 * 10) / 10; boardH = Math.ceil(mb[3] * 0.254 * 10) / 10;
    area = [30, 40, mb[2] - 60, mb[3] - 80];
  }
  const rest = parts.filter(p => p !== mcu);
  let x = area ? area[0] : 20, y = area ? area[1] : 20, rowH = 0, maxX = 0;
  const limitW = area ? area[0] + area[2] : 240;
  for (const p of rest) {
    b.apply([{ op: 'movePart', id: p.id, view: 'pcb', x: 0, y: 0 }]);
    const box = partBox(b.doc.parts[p.id], 'pcb');
    if (x + box[2] > limitW && x > (area ? area[0] : 20)) { x = area ? area[0] : 20; y += rowH + 15; rowH = 0; }
    b.apply([{ op: 'movePart', id: p.id, view: 'pcb', x: x - box[0], y: y - box[1] }]);
    x += box[2] + 15; rowH = Math.max(rowH, box[3]); maxX = Math.max(maxX, x);
  }
  if (!mcu) { boardW = Math.round((maxX + 10) * 0.254); boardH = Math.round((y + rowH + 20) * 0.254); }
  b.add('pcb-board', 'PCB1', { width: Math.max(20, boardW), height: Math.max(15, boardH) }, { pcb: { x: 0, y: 0 } });
}
import { partBox } from './model.js';
import { getDef } from './library.js';

export const TEMPLATES = {
  blink: {
    title: 'Blink an LED',
    description: 'Arduino Uno + LED + 220Ω resistor on a breadboard. The classic first circuit.',
    build() {
      const b = new Builder(newDoc('Blink an LED'));
      b.add('arduino-uno', 'U1', { io: { D13: 'HIGH' } }, { bb: { x: 0, y: 20 } });
      b.add('breadboard-half', 'BB1', {}, { bb: { x: 320, y: 0 } });
      b.add('led', 'LED1', { color: 'Red' });
      b.add('resistor', 'R1', { resistance: '220Ω' });
      b.place('LED1', 'e14', { pin: 'cathode' });
      b.place('R1', 'a15', { pin: '1' });
      b.wire('bb', 'U1.D13', 'BB1.c19', { color: 'orange' });
      b.wire('bb', 'BB1.a14', 'BB1.TN14', { color: 'black' });
      b.wire('bb', 'U1.GND3', 'BB1.TN3', { color: 'black' });
      b.apply([{ op: 'setCode', text: BLINK, fqbn: 'arduino:avr:uno' }, { op: 'addNote', view: 'bb', x: 320, y: 250, w: 200, h: 40, text: 'Press ▶ Simulate to see the LED light up.\nD13 is set HIGH in the Arduino\'s Inspector.' }]);
      return finish(b);
    },
  },
  button: {
    title: 'Button lights an LED',
    description: 'Battery pack, pushbutton, resistor and LED. Simulate, then click the button!',
    build() {
      const b = new Builder(newDoc('Button lights an LED'));
      b.add('breadboard-half', 'BB1', {}, { bb: { x: 0, y: 0 } });
      b.add('battery-aa', 'BAT1', { cells: '4' });
      b.add('pushbutton', 'S1');
      b.add('resistor', 'R1', { resistance: '220Ω' });
      b.add('led', 'LED1', { color: 'Green' });
      b.place('BAT1', 'TP1', { pin: '+' });
      b.place('S1', 'e10', { pin: '1' });
      b.place('R1', 'i12', { pin: '1' });
      b.place('LED1', 'h15', { pin: 'cathode' });
      b.wire('bb', 'BB1.TP9', 'BB1.a10', { color: 'red' });
      b.wire('bb', 'BB1.j15', 'BB1.BN15', { color: 'black' });
      b.wire('bb', 'BB1.TN29', 'BB1.BN29', { color: 'black' });
      b.apply([{ op: 'addNote', view: 'bb', x: 0, y: 250, w: 220, h: 40, text: 'Press ▶ Simulate, then hold the button down\nwith the mouse to light the LED.' }]);
      return finish(b);
    },
  },
  dimmer: {
    title: 'Potentiometer dimmer',
    description: 'A knob controls an LED and is read by the Arduino on A0. Turn it while simulating.',
    build() {
      const b = new Builder(newDoc('Potentiometer dimmer'));
      b.add('arduino-uno', 'U1', {}, { bb: { x: 0, y: 20 } });
      b.add('breadboard-half', 'BB1', {}, { bb: { x: 320, y: 0 } });
      b.add('potentiometer', 'R1', { resistance: '1kΩ', position: 80 });
      b.add('resistor', 'R2', { resistance: '220Ω' });
      b.add('led', 'LED1', { color: 'Yellow' });
      b.place('R1', 'e5', { pin: '1' });
      b.place('R2', 'b6', { pin: '1' });
      b.place('LED1', 'e9', { pin: 'cathode' });
      b.wire('bb', 'U1.5V', 'BB1.TP2', { color: 'red' });
      b.wire('bb', 'U1.GND1', 'BB1.TN1', { color: 'black' });
      b.wire('bb', 'BB1.a5', 'BB1.TP5', { color: 'red' });
      b.wire('bb', 'BB1.a7', 'BB1.TN7', { color: 'black' });
      b.wire('bb', 'BB1.a9', 'BB1.TN9', { color: 'black' });
      b.wire('bb', 'BB1.c6', 'U1.A0', { color: 'yellow' });
      b.apply([{ op: 'setCode', text: DIMMER, fqbn: 'arduino:avr:uno' }]);
      return finish(b);
    },
  },
  motor: {
    title: 'Transistor motor switch',
    description: 'An Arduino pin switches a DC motor through an NPN transistor, with a flyback diode.',
    build() {
      const b = new Builder(newDoc('Transistor motor switch'));
      b.add('arduino-uno', 'U1', { io: { D9: 'HIGH' } }, { bb: { x: 0, y: 20 } });
      b.add('breadboard-half', 'BB1', {}, { bb: { x: 320, y: 0 } });
      b.add('battery-aa', 'BAT1', { cells: '4' }, { bb: { x: 300, y: 300 } });
      b.add('transistor', 'Q1', { model: '2N2222 (NPN)' });
      b.add('resistor', 'R1', { resistance: '1kΩ' });
      b.add('diode', 'D1', { model: '1N4007' });
      b.add('dc-motor', 'M1');
      b.place('Q1', 'e15', { pin: 'E' });
      b.place('R1', 'a12', { pin: '1' });
      b.place('D1', 'h17', { pin: 'anode' });
      b.place('M1', 'j17', { pin: '1' });
      b.wire('bb', 'U1.D9', 'BB1.c12', { color: 'orange' });
      b.wire('bb', 'BB1.a15', 'BB1.TN15', { color: 'black' });
      b.wire('bb', 'U1.GND3', 'BB1.TN3', { color: 'black' });
      b.wire('bb', 'BB1.c17', 'BB1.f17', { color: 'green' });
      b.wire('bb', 'BB1.f21', 'BB1.BP21', { color: 'red' });
      b.wire('bb', 'BB1.g18', 'BB1.BP19', { color: 'red' });
      b.wire('bb', 'BAT1.+', 'BB1.BP3', { color: 'red' });
      b.wire('bb', 'BAT1.-', 'BB1.TN5', { color: 'black' });
      b.apply([{ op: 'setCode', text: MOTOR, fqbn: 'arduino:avr:uno' }]);
      return finish(b);
    },
  },
  blinker555: {
    title: '555 LED blinker',
    description: 'A 555 timer flashes an LED about once a second — no code. Simulate to watch it blink and see the capacitor charge on the oscilloscope.',
    build() {
      const b = new Builder(newDoc('555 LED blinker'));
      b.add('breadboard-half', 'BB1', {}, { bb: { x: 0, y: 0 } });
      b.add('battery-9v', 'BAT1');
      b.add('ic-555', 'U1'); b.add('resistor', 'R1', { resistance: '10kΩ' }); b.add('resistor', 'R2', { resistance: '47kΩ' });
      b.add('electrolytic', 'C1', { capacitance: '10µF' }); b.add('resistor', 'R3', { resistance: '470Ω' }); b.add('led', 'LED1', { color: 'Red' });
      b.add('oscilloscope', 'OSC1', {}, { bb: { x: 380, y: 300 } });
      b.place('BAT1', 'TP1', { pin: '+' });
      b.place('U1', 'e10', { pin: '8' });
      b.place('R1', 'TP11', { pin: '1', rot: 90 });
      b.place('R2', 'b11', { pin: '1' });
      b.place('C1', 'd15', { pin: '+' });
      b.place('R3', 'h12', { pin: '1' });
      b.place('LED1', 'i15', { pin: 'cathode' });
      b.wire('bb', 'BB1.a10', 'BB1.TP9', { color: 'red' });
      b.wire('bb', 'BB1.j13', 'BB1.BP13', { color: 'red' });
      b.wire('bb', 'BB1.TP29', 'BB1.BP29', { color: 'red' });
      b.wire('bb', 'BB1.TN28', 'BB1.BN28', { color: 'black' });
      b.wire('bb', 'BB1.j10', 'BB1.BN10', { color: 'black' });
      b.wire('bb', 'BB1.c15', 'BB1.c12', { color: 'green' });
      b.wire('bb', 'BB1.g11', 'BB1.d12', { color: 'green' });
      b.wire('bb', 'BB1.a16', 'BB1.TN16', { color: 'black' });
      b.wire('bb', 'BB1.j15', 'BB1.BN15', { color: 'black' });
      b.wire('bb', 'OSC1.CH1', 'BB1.e15', { color: 'yellow' });
      b.wire('bb', 'OSC1.CH2', 'BB1.j12', { color: 'blue' });
      b.wire('bb', 'OSC1.GND', 'BB1.BN25', { color: 'black' });
      b.apply([{ op: 'addNote', view: 'bb', x: 0, y: 250, w: 230, h: 40, text: 'Press ▶ Simulate: the LED blinks and the scope shows\nthe capacitor (yellow) and the 555 output (blue).' }]);
      return finish(b);
    },
  },
  empty: {
    title: 'Empty breadboard',
    description: 'Start from scratch with a full-size breadboard.',
    build() {
      const b = new Builder(newDoc('My circuit'));
      b.add('breadboard', 'BB1', {}, { bb: { x: 0, y: 0 } });
      return b.doc;
    },
  },
};

export function buildTemplate(name, title) {
  const t = TEMPLATES[name];
  if (!t) return newDoc(title || 'Untitled circuit');
  const d = t.build();
  if (title) return applyOps(d, [{ op: 'rename', name: title }]).doc;
  return d;
}

const BLINK = `// Blink: turns the LED on pin 13 on and off every half second.

const int LED_PIN = 13;

void setup() {
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_PIN, HIGH);
  delay(500);
  digitalWrite(LED_PIN, LOW);
  delay(500);
}
`;

const DIMMER = `// Reads the potentiometer on A0 and prints the value.

void setup() {
  Serial.begin(9600);
}

void loop() {
  int value = analogRead(A0);        // 0 … 1023
  float volts = value * 5.0 / 1023;
  Serial.print("Knob: ");
  Serial.print(value);
  Serial.print("  (");
  Serial.print(volts);
  Serial.println(" V)");
  delay(200);
}
`;

const MOTOR = `// Spins the motor for 2 s, stops for 1 s.

const int MOTOR_PIN = 9;

void setup() {
  pinMode(MOTOR_PIN, OUTPUT);
}

void loop() {
  analogWrite(MOTOR_PIN, 200);   // speed 0…255
  delay(2000);
  analogWrite(MOTOR_PIN, 0);
  delay(1000);
}
`;
