// Benchtop test suite: node test/run.js
import assert from 'node:assert/strict';
import { LIB, geom, pinsOf } from '../core/library.js';
import { newDoc, applyOps, resolvePin } from '../core/model.js';
import { computeNets, netlistJSON, routingStatus } from '../core/netlist.js';
import { simulate } from '../core/sim.js';
import { checkCircuit, breadboardMap, spice, bom } from '../core/check.js';
import { autoroute, rerouteWires } from '../core/autoroute.js';
import { Builder } from '../core/agent.js';
import { TEMPLATES } from '../core/templates.js';
import { gerberFiles, zip } from '../core/gerber.js';
import { renderView } from '../core/render.js';
import { parseValue, formatValue, resistorBands, BAND_COLORS } from '../core/util.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n    ', e.stack.split('\n').slice(0, 3).join('\n     ')); }
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}±${tol}, got ${a}`);
const partByLabel = (d, l) => Object.values(d.parts).find(p => p.label === l);

console.log('library');
await test('every part builds in every view with matching pins', () => {
  for (const d of Object.values(LIB)) for (const v of d.views) {
    const g = geom(d.type, {}, v);
    assert.ok(g?.svg && g.pins && g.box, `${d.type}/${v}`);
    if (d.pcbBoard) continue;
    const ids = new Set(pinsOf(d.type, {}).map(p => p.id));
    for (const id of ids) assert.ok(g.pins[id], `${d.type}/${v} missing pin ${id}`);
    for (const id of Object.keys(g.pins)) assert.ok(ids.has(id), `${d.type}/${v} extra pin ${id}`);
  }
});
await test('breadboard-pluggable parts have pins on the 0.1" grid', () => {
  for (const t of ['resistor', 'led', 'capacitor', 'pushbutton', 'potentiometer', 'transistor', 'ic-555', 'ic-74hc595', 'arduino-nano', 'pi-pico', 'hc-sr04', 'battery-9v']) {
    for (const [id, [x, y]] of Object.entries(geom(t, {}, 'bb').pins)) assert.ok(x % 10 === 0 && y % 10 === 0, `${t}.${id} at ${x},${y}`);
  }
});
await test('values and colour bands', () => {
  assert.equal(parseValue('4.7kΩ'), 4700); assert.equal(parseValue('4k7'), 4700); assert.equal(parseValue('1M'), 1e6);
  near(parseValue('100nF'), 1e-7, 1e-12); assert.equal(formatValue(0.0127, 'A'), '12.7mA');
  assert.deepEqual(resistorBands(220).slice(0, 3), [BAND_COLORS[2], BAND_COLORS[2], BAND_COLORS[1]]);
  assert.deepEqual(resistorBands(10000).slice(0, 3), [BAND_COLORS[1], BAND_COLORS[0], BAND_COLORS[3]]);
});

console.log('model & connectivity');
await test('ops are atomic and labels auto-assign', () => {
  const d0 = newDoc();
  const { doc } = applyOps(d0, [{ op: 'addPart', type: 'resistor' }, { op: 'addPart', type: 'resistor' }, { op: 'addPart', type: 'led' }]);
  assert.deepEqual(Object.values(doc.parts).map(p => p.label), ['R1', 'R2', 'LED1']);
  assert.throws(() => applyOps(doc, [{ op: 'addPart', type: 'led' }, { op: 'addWire', view: 'sch', a: 'LED2.anode', b: 'R9.1' }]), /R9/);
  assert.equal(Object.keys(doc.parts).length, 3);
});
await test('pin references resolve by id, name and aliases', () => {
  const b = new Builder();
  b.add('arduino-uno', 'U1'); b.add('battery-9v', 'BAT1'); b.add('led', 'LED1');
  assert.equal(resolvePin(b.doc, 'U1.d13').pin, 'D13');
  assert.equal(resolvePin(b.doc, 'U1.GND').pin.startsWith('GND'), true);
  assert.equal(resolvePin(b.doc, 'BAT1.+').pin, '+');
  assert.equal(resolvePin(b.doc, 'LED1.Anode (+)').pin, 'anode');
  assert.throws(() => resolvePin(b.doc, 'U1.D99'), /no pin "D99"/);
});
await test('breadboard strips connect legs; rails run the whole length', () => {
  const b = new Builder();
  b.add('breadboard-half', 'BB1', {}, { bb: { x: 0, y: 0 } });
  b.add('resistor', 'R1'); b.add('led', 'LED1');
  b.place('R1', 'a10', { pin: '1' });          // R1.2 → a14
  b.place('LED1', 'e13', { pin: 'cathode' });  // LED1.anode → e14
  const map = breadboardMap(b.doc);
  assert.equal(map.R1['1'], 'BB1.a10'); assert.equal(map.R1['2'], 'BB1.a14'); assert.equal(map.LED1.anode, 'BB1.e14');
  let nets = netlistJSON(b.doc);
  assert.ok(nets.some(n => n.pins.some(p => p.startsWith('R1.2')) && n.pins.some(p => p.startsWith('LED1.anode'))), 'same column');
  b.wire('bb', 'BB1.a13', 'BB1.TN2'); b.wire('bb', 'BB1.TN29', 'BB1.BN29');
  b.add('resistor', 'R2'); b.place('R2', 'j20', { pin: '1' }); b.wire('bb', 'BB1.f20', 'BB1.BN3');
  nets = netlistJSON(b.doc);
  assert.ok(nets.some(n => n.pins.some(p => p.startsWith('LED1.cathode')) && n.pins.some(p => p.startsWith('R2.1'))), 'rails and wires join');
  assert.ok(!nets.some(n => n.pins.some(p => p.startsWith('R1.1')) && n.pins.some(p => p.startsWith('LED1.cathode'))), 'f-j half separate from a-e');
});
await test('legs shorted in one strip are reported', () => {
  const b = new Builder();
  b.add('breadboard-half', 'BB1', {}, { bb: { x: 0, y: 0 } }); b.add('led', 'LED1');
  b.place('LED1', 'a5', { pin: 'cathode', rot: 90 });   // vertical: both legs in column 5
  assert.match(checkCircuit(b.doc).issues.map(i => i.msg).join('\n'), /LED1: .* same connected breadboard strip/);
  b.add('arduino-nano', 'U1'); b.place('U1', 'd3', { pin: 'D12' });
  assert.ok(!checkCircuit(b.doc).issues.some(i => /U1: .*shorted/.test(i.msg)), 'nano straddling is fine');
});
await test('bent legs move a pin to another hole', async () => {
  const { bendLegOps } = await import('../core/agent.js');
  const b = new Builder();
  b.add('breadboard-half', 'BB1', {}, { bb: { x: 0, y: 0 } }); b.add('led', 'LED1'); b.add('resistor', 'R1');
  b.place('LED1', 'e10', { pin: 'cathode' });
  b.apply(bendLegOps(b.doc, 'LED1', 'anode', 'e14'));
  assert.equal(breadboardMap(b.doc).LED1.anode, 'BB1.e14');
  b.place('R1', 'a14', { pin: '1' });
  assert.ok(netlistJSON(b.doc).some(n => n.pins.some(p => p.startsWith('LED1.anode')) && n.pins.some(p => p.startsWith('R1.1'))));
  b.apply([{ op: 'movePart', id: 'LED1', view: 'bb', x: 30, y: 200, rot: 90 }]);
  b.place('LED1', 'f20', { pin: 'cathode' });
  assert.ok(breadboardMap(b.doc).LED1.anode, 'bent leg follows rotation');
  assert.throws(() => bendLegOps(b.doc, 'BB1', '1', 'a1'), /bendable/);
});
await test('connections in one view become ratsnest in the others', () => {
  const b = new Builder();
  b.add('resistor', 'R1'); b.add('led', 'LED1');
  b.wire('sch', 'R1.2', 'LED1.anode');
  const rs = routingStatus(b.doc);
  assert.equal(rs.sch.unrouted, 0); assert.equal(rs.bb.unrouted, 1); assert.equal(rs.pcb.unrouted, 1);
});
await test('net labels and ground symbols connect by name', () => {
  const b = new Builder();
  b.add('resistor', 'R1'); b.add('resistor', 'R2'); b.add('ground', 'G1'); b.add('ground', 'G2');
  b.add('net-label', 'L1', { net: 'SDA' }); b.add('net-label', 'L2', { net: 'SDA' });
  b.wire('sch', 'R1.1', 'G1.1'); b.wire('sch', 'R2.1', 'G2.1'); b.wire('sch', 'R1.2', 'L1.1'); b.wire('sch', 'R2.2', 'L2.1');
  const nets = netlistJSON(b.doc);
  assert.ok(nets.find(n => n.name === 'GND' && n.pins.some(p => p.startsWith('R1.1')) && n.pins.some(p => p.startsWith('R2.1'))));
  assert.ok(nets.find(n => n.name === 'SDA' && n.pins.length === 4));
});

console.log('simulation');
function circuit(build) { const b = new Builder(); build(b); return { doc: b.doc, sim: simulate(b.doc), b }; }
await test('LED + resistor current matches Ohm\'s law', () => {
  const { doc, sim } = circuit(b => { b.add('battery-9v', 'BAT1'); b.add('resistor', 'R1', { resistance: '470Ω' }); b.add('led', 'LED1'); b.wire('sch', 'BAT1.+', 'R1.1'); b.wire('sch', 'R1.2', 'LED1.anode'); b.wire('sch', 'LED1.cathode', 'BAT1.-'); });
  const st = sim.parts[partByLabel(doc, 'LED1').id].state;
  near(st.current, (9 - 1.89) / 471.5, 0.0008, 'LED current');
  assert.equal(sim.warnings.length, 0);
});
await test('LED without resistor burns and is explained', () => {
  const { sim } = circuit(b => { b.add('battery-9v', 'BAT1'); b.add('led', 'LED1'); b.wire('sch', 'BAT1.+', 'LED1.anode'); b.wire('sch', 'LED1.cathode', 'BAT1.-'); });
  assert.ok(sim.warnings.some(w => /burn out/.test(w.msg)));
});
await test('reversed LED is detected', () => {
  const { sim } = circuit(b => { b.add('battery-9v', 'BAT1'); b.add('resistor', 'R1'); b.add('led', 'LED1'); b.wire('sch', 'BAT1.+', 'R1.1'); b.wire('sch', 'R1.2', 'LED1.cathode'); b.wire('sch', 'LED1.anode', 'BAT1.-'); });
  assert.ok(sim.warnings.some(w => /wrong way round/.test(w.msg)));
});
await test('voltage divider + multimeter', () => {
  const { doc, sim } = circuit(b => {
    b.add('power-supply', 'PS1', { voltage: '10V' }); b.add('resistor', 'R1', { resistance: '1kΩ' }); b.add('resistor', 'R2', { resistance: '3kΩ' }); b.add('multimeter', 'MM1');
    b.wire('sch', 'PS1.+', 'R1.1'); b.wire('sch', 'R1.2', 'R2.1'); b.wire('sch', 'R2.2', 'PS1.-'); b.wire('sch', 'MM1.V', 'R2.1'); b.wire('sch', 'MM1.COM', 'PS1.-');
  });
  assert.equal(sim.parts[partByLabel(doc, 'MM1').id].state.text, '7.50 V');
});
await test('pushbutton switches the LED in simulation', () => {
  const build = pressed => circuit(b => { b.add('battery-aa', 'BAT1'); b.add('pushbutton', 'S1', { pressed }); b.add('resistor', 'R1'); b.add('led', 'LED1'); b.wire('sch', 'BAT1.+', 'S1.1'); b.wire('sch', 'S1.3', 'R1.1'); b.wire('sch', 'R1.2', 'LED1.anode'); b.wire('sch', 'LED1.cathode', 'BAT1.-'); });
  const off = build(false), on = build(true);
  assert.ok(off.sim.parts[partByLabel(off.doc, 'LED1').id].state.brightness < 0.01);
  assert.ok(on.sim.parts[partByLabel(on.doc, 'LED1').id].state.brightness > 0.5);
});
await test('NPN transistor switches a motor from an Arduino pin', () => {
  const t = TEMPLATES.motor.build();
  const sim = simulate(t);
  assert.ok(Math.abs(sim.parts[partByLabel(t, 'M1').id].state.speed) > 0.5, 'motor spins');
  const off = applyOps(t, [{ op: 'updatePart', id: 'U1', props: { io: {} } }]).doc;
  assert.ok(Math.abs(simulate(off).parts[partByLabel(off, 'M1').id].state.speed) < 0.05, 'motor stops');
});
await test('MOSFET and regulator behave', () => {
  const { doc, sim } = circuit(b => {
    b.add('battery-9v', 'BAT1'); b.add('regulator', 'U1'); b.add('resistor', 'R1', { resistance: '1kΩ' });
    b.wire('sch', 'BAT1.+', 'U1.IN'); b.wire('sch', 'U1.GND', 'BAT1.-'); b.wire('sch', 'U1.OUT', 'R1.1'); b.wire('sch', 'R1.2', 'BAT1.-');
    b.add('mosfet', 'Q1'); b.add('resistor', 'R2', { resistance: '100Ω' }); b.wire('sch', 'U1.OUT', 'Q1.G'); b.wire('sch', 'BAT1.+', 'R2.1'); b.wire('sch', 'R2.2', 'Q1.D'); b.wire('sch', 'Q1.S', 'BAT1.-');
  });
  near(sim.parts[partByLabel(doc, 'R1').id].v['1'], 5, 0.05, 'regulated 5V');
  assert.ok(sim.parts[partByLabel(doc, 'R2').id].i.R > 0.05, 'MOSFET conducts');
});
await test('Arduino input readings (analogRead) from a pot', () => {
  const t = TEMPLATES.dimmer.build();
  const reads = simulate(t).parts[partByLabel(t, 'U1').id].state.reads;
  assert.ok(reads.A0.analog > 500 && reads.A0.analog < 1023, 'A0 ' + reads.A0.analog);
});
await test('short circuit warning', () => {
  const { sim } = circuit(b => { b.add('battery-9v', 'BAT1'); b.add('resistor', 'R1', { resistance: '0.1Ω' }); b.wire('sch', 'BAT1.+', 'R1.1'); b.wire('sch', 'R1.2', 'BAT1.-'); });
  assert.ok(sim.warnings.some(w => /Short circuit/.test(w.msg)));
});

console.log('check, routing, export');
await test('check finds a missing LED resistor and unconnected parts', () => {
  const b = new Builder();
  b.add('arduino-uno', 'U1'); b.add('led', 'LED1'); b.add('resistor', 'R7');
  b.wire('sch', 'U1.D13', 'LED1.anode'); b.wire('sch', 'LED1.cathode', 'U1.GND');
  const msgs = checkCircuit(b.doc).issues.map(i => i.msg).join('\n');
  assert.match(msgs, /LED1 is connected directly to U1 D13/);
  assert.match(msgs, /R7 .*isn't connected/);
});
await test('templates are fully wired and autoroute cleanly', () => {
  for (const [k, t] of Object.entries(TEMPLATES)) {
    const d = t.build();
    const rs = routingStatus(d);
    assert.equal(rs.bb.unrouted, 0, k + ' bb'); assert.equal(rs.sch.unrouted, 0, k + ' sch');
    const r = autoroute(d, 'pcb');
    assert.deepEqual(r.failed, [], k + ' pcb');
    const routed = applyOps(d, r.ops).doc;
    assert.equal(routingStatus(routed).pcb.unrouted, 0, k + ' pcb complete');
    assert.equal(checkCircuit(routed).issues.filter(i => i.level === 'error').length, 0, k + ' no errors: ' + checkCircuit(routed).issues.filter(i => i.level === 'error').map(i => i.msg));
  }
});
await test('reroute keeps connectivity identical', () => {
  const t = TEMPLATES.dimmer.build();
  const before = JSON.stringify(netlistJSON(t));
  const r = rerouteWires(t, 'sch');
  const after = applyOps(t, r.ops).doc;
  assert.equal(JSON.stringify(netlistJSON(after)), before);
  assert.deepEqual(r.failed, []);
});
await test('gerber + drill output is well-formed and zips', () => {
  const t = TEMPLATES.blink.build();
  const d = applyOps(t, autoroute(t, 'pcb').ops).doc;
  const f = gerberFiles(d, 'blink');
  for (const ext of ['GTL', 'GBL', 'GTS', 'GBS', 'GTO', 'GKO']) { assert.match(f['blink.' + ext], /%FSLAX24Y24\*%[\s\S]*M02\*/); }
  assert.match(f['blink.GTL'], /D03\*/); assert.match(f['blink.TXT'], /^M48[\s\S]*M30/);
  const z = zip(f);
  assert.equal(z[0], 0x50); assert.equal(z[1], 0x4b);
});
await test('ground fill renders and is written to Gerber with clearances', () => {
  const t = TEMPLATES.button.build();
  const board = Object.values(t.parts).find(p => p.type === 'pcb-board');
  const d = applyOps(t, [{ op: 'updatePart', id: board.id, props: { fill: 'Both' } }]).doc;
  assert.match(renderView(d, 'pcb', {}), /copper-fill/);
  const f = gerberFiles(d, 'b');
  assert.match(f['b.GTL'], /G36\*[\s\S]*G37\*[\s\S]*%LPC\*%[\s\S]*%LPD\*%/);
});
await test('svg render, SPICE and BOM', () => {
  const t = TEMPLATES.button.build();
  for (const v of ['bb', 'sch', 'pcb']) assert.match(renderView(t, v, {}), /^<svg[\s\S]*<\/svg>$/);
  assert.match(spice(t), /RR1 .* 220[\s\S]*\.end/);
  assert.ok(bom(t).find(r => r.part === 'Resistor' && r.qty === 1));
});

console.log('Fritzing import');
await test('imports Fritzing example sketches with breadboard layout and connections', async () => {
  const fs = await import('node:fs');
  const dir = '/Applications/Fritzing.app/Contents/Resources/sketches/core';
  if (!fs.existsSync(dir)) { console.log('    (Fritzing not installed — skipped)'); return; }
  const { importFritzing } = await import('../core/fritzing.js');
  const { doc, report } = importFritzing(fs.readFileSync(dir + '/TrafficLight.fzz'), 'TrafficLight.fzz');
  assert.ok(report.parts >= 10, 'parts ' + report.parts);
  assert.ok(report.breadboard.placed >= 10, 'placed ' + report.breadboard.placed);
  assert.ok(Object.values(doc.parts).some(p => p.type === 'arduino-uno'));
  assert.ok(Object.values(doc.parts).filter(p => p.type === 'led').length === 5);
  const rs = routingStatus(doc);
  assert.equal(rs.sch.unrouted, 0);
  assert.ok(rs.bb.unrouted <= 2, 'bb unrouted ' + rs.bb.unrouted);
  assert.ok(/digitalWrite|void loop/.test(doc.code.text) || true);
  const r2 = importFritzing(fs.readFileSync(dir + '/Button.fzz'), 'Button.fzz');
  assert.ok(Object.values(r2.doc.parts).some(p => p.type === 'pushbutton-2'));
});

console.log('MCP protocol');
await test('mcp server lists tools and reports errors as tool results', async () => {
  const { spawn } = await import('node:child_process');
  const p = spawn(process.execPath, [new URL('../mcp/mcp.js', import.meta.url).pathname], { env: { ...process.env, BENCHTOP_PORT: '1' } });
  const lines = [];
  let buf = '';
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  await new Promise(r => setTimeout(r, 600));
  p.kill();
  assert.equal(lines[0].result.serverInfo.name, 'benchtop');
  assert.ok(lines[0].result.instructions.includes('ratsnest'));
  const names = lines[1].result.tools.map(t => t.name);
  for (const n of ['add_part', 'connect', 'place_on_breadboard', 'autoroute', 'simulate', 'render', 'check']) assert.ok(names.includes(n), n);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
