import { TEMPLATES } from '../core/templates.js';
import { computeNets, netlistJSON, routingStatus } from '../core/netlist.js';
import { simulate } from '../core/sim.js';
import { checkCircuit, breadboardMap } from '../core/check.js';
import { autoroute } from '../core/autoroute.js';
for (const [k, t] of Object.entries(TEMPLATES)) {
  const t0 = Date.now();
  const d = t.build();
  const nc = computeNets(d);
  const rs = routingStatus(d, nc);
  const s = simulate(d, nc);
  console.log('==', k, Date.now()-t0, 'ms', 'unrouted bb/sch/pcb', rs.bb.unrouted, rs.sch.unrouted, rs.pcb.unrouted, 'sim ok', s.ok);
  console.log(JSON.stringify(netlistJSON(d, nc)));
  for (const p of Object.values(d.parts)) { const st = s.parts[p.id]?.state; if (st && p.type !== 'arduino-uno') console.log(' ', p.label, JSON.stringify(st).slice(0,150)); }
  console.log(' warnings', s.warnings.map(w=>w.msg));
  const c = checkCircuit(d); console.log(' check', c.issues.map(i=>i.level+': '+i.msg));
  const ar = autoroute(d, "pcb"); console.log(" pcb autoroute", ar.routed, "failed", ar.failed); const as = autoroute(d,"sch"); console.log(" sch left", as.failed);
}
