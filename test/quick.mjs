import { newDoc, applyOps } from '../core/model.js';
import { computeNets, netlistJSON, routingStatus } from '../core/netlist.js';
import { simulate } from '../core/sim.js';
let d = newDoc('t');
({ doc: d } = applyOps(d, [
  { op: 'addPart', type: 'battery-9v', label: 'BAT1' },
  { op: 'addPart', type: 'resistor', label: 'R1', props: { resistance: '470Ω' } },
  { op: 'addPart', type: 'led', label: 'LED1' },
  { op: 'addWire', view: 'sch', a: 'BAT1.+', b: 'R1.1' },
  { op: 'addWire', view: 'sch', a: 'R1.2', b: 'LED1.anode' },
  { op: 'addWire', view: 'sch', a: 'LED1.cathode', b: 'BAT1.-' },
]));
const nc = computeNets(d);
console.log(JSON.stringify(netlistJSON(d, nc)));
const rs = routingStatus(d, nc);
console.log('unrouted', rs.bb.unrouted, rs.sch.unrouted, rs.pcb.unrouted);
const s = simulate(d, nc);
console.log('ok', s.ok, s.iterations, JSON.stringify(s.parts[Object.values(d.parts).find(p=>p.label==='LED1').id]), s.warnings);
