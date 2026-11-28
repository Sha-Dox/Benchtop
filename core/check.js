// Circuit check (ERC/DRC), bill of materials, SPICE export and a plain-English description.
import { getDef, pinsOf, valueOf, defaultProps, geom, busesOf } from './library.js';
import { computeNets, routingStatus, splitKey, netlistJSON } from './netlist.js';
import { partInView, placement, partBox, wirePoints } from './model.js';
import { simulate } from './sim.js';
import { parseValue, VIEW_NAMES, xform, distToSeg, dist, segSegDist } from './util.js';

const isSource = (part) => { const d = getDef(part.type); return !!(d.board || /battery|supply/.test(part.type)); };

export function checkCircuit(doc, opts = {}) {
  const nc = opts.nc || computeNets(doc);
  const issues = [];
  const add = (level, msg, part, view) => issues.push({ level, msg, ...(part ? { part: part.id, label: part.label } : {}), ...(view ? { view } : {}) });
  const realParts = Object.values(doc.parts).filter(p => { const d = getDef(p.type); return !d.breadboard && !d.pcbBoard && d.views.length > 1; });

  if (!realParts.length) { add('info', 'The circuit is empty. Drag parts from the Parts bin onto the canvas to start.'); return { issues, nc }; }
  if (!realParts.some(isSource)) add('info', 'There is no power source yet (battery, power supply or a microcontroller board).');

  // pin connection state
  for (const part of realParts) {
    const pins = pinsOf(part.type, part.props).filter(p => p.kind !== 'nc');
    const conn = pins.filter(p => nc.pinNet.has(part.id + ':' + p.id));
    const def = getDef(part.type);
    if (def.board || def.type === 'multimeter') continue;
    if (!conn.length) add('warn', `${part.label} (${def.title}) isn't connected to anything yet.`, part);
    else if (pins.length <= 4 && conn.length < pins.length) {
      const missing = pins.filter(p => !conn.includes(p) && !(def.buses && (typeof def.buses === 'function' ? def.buses(part.props) : def.buses).some(b => b.includes(p.id) && b.some(x => conn.find(c => c.id === x)))));
      if (missing.length) add('warn', `${part.label}: ${missing.map(p => p.name).join(', ')} ${missing.length > 1 ? 'are' : 'is'} not connected.`, part);
    }
  }

  for (const w of breadboardShorts(doc)) add('error', w.msg, doc.parts[w.part], 'bb');

  // shorts across sources, LEDs without resistors, mixed supply voltages
  for (const net of nc.nets) {
    const metas = net.pins.map(k => { const [pid, pin] = splitKey(k); return { part: doc.parts[pid], pin, m: nc.pinMeta.get(k) }; });
    const srcPower = metas.filter(x => isSource(x.part) && x.m?.kind === 'power');
    const srcGnd = metas.filter(x => isSource(x.part) && x.m?.kind === 'gnd');
    if (srcPower.length && srcGnd.length) add('error', `Short circuit: ${srcPower[0].part.label} ${srcPower[0].m.name} is wired straight to ${srcGnd[0].part.label} ${srcGnd[0].m.name}.`, srcPower[0].part);
    const volts = new Set(srcPower.map(x => /3V3|3\.3/.test(x.m.name) ? '3.3V' : /5V|VBUS|IOREF/.test(x.m.name) ? '5V' : x.part.type === 'battery-9v' ? '9V' : x.m.name));
    if (volts.size > 1 && [...volts].every(v => /V$/.test(v))) add('error', `Different supply voltages are joined on one net: ${[...volts].join(' and ')}.`, srcPower[0].part);
  }
  for (const part of realParts.filter(p => p.type === 'led' || p.type === 'rgb-led')) {
    for (const pin of pinsOf(part.type, part.props)) {
      const net = nc.pinNet.get(part.id + ':' + pin.id);
      if (!net || pin.id === 'cathode') continue;
      const drivers = net.pins.filter(k => { const [pid] = splitKey(k); const p = doc.parts[pid]; return isSource(p) && ['power', 'io'].includes(nc.pinMeta.get(k)?.kind); });
      if (drivers.length) {
        const [pid, pn] = splitKey(drivers[0]);
        add('error', `${part.label} is connected directly to ${doc.parts[pid].label} ${pn} with no resistor — it will burn out. Put a 220Ω resistor in series.`, part);
      }
    }
  }

  // unrouted connections
  const rs = routingStatus(doc, nc);
  for (const [v, r] of Object.entries(rs)) {
    if (r.unrouted) add('info', `${r.unrouted} connection${r.unrouted > 1 ? 's' : ''} in ${VIEW_NAMES[v]} view ${r.unrouted > 1 ? 'are' : 'is'} not wired yet (dashed ratsnest lines).`, null, v);
  }

  // PCB design rules
  if (opts.drc !== false) for (const d of drc(doc, nc)) issues.push(d);

  // simulation-based warnings
  if (opts.sim !== false) {
    try {
      const s = simulate(doc, nc);
      for (const w of s.warnings) if (!issues.some(i => i.msg === w.msg)) issues.push({ level: w.level, msg: w.msg, part: w.part, label: w.label, sim: true });
    } catch (e) { issues.push({ level: 'info', msg: 'Simulation failed: ' + e.message }); }
  }
  const order = { error: 0, warn: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return { issues, routing: Object.fromEntries(Object.entries(rs).map(([k, v]) => [k, v.unrouted])), nc };
}

// Very small DRC: traces too close to other-net pads/traces, parts off the board.
export function drc(doc, nc = computeNets(doc), clearance = 0.8) {
  const out = [];
  const board = Object.values(doc.parts).find(p => getDef(p.type).pcbBoard);
  const pads = [];
  for (const part of Object.values(doc.parts)) {
    if (!partInView(part, 'pcb')) continue;
    const g = geom(part.type, part.props, 'pcb');
    if (!g?.pads) continue;
    for (const [id, pad] of Object.entries(g.pads)) {
      const k = part.id + ':' + id;
      pads.push({ k, part, pos: xform([pad.x, pad.y], placement(part, 'pcb')), r: Math.max(pad.w, pad.h) / 2, net: nc.pinNet.get(k) });
    }
    if (board && part !== board && !getDef(part.type).pcbBoard) {
      const b = partBox(part, 'pcb'), bb = partBox(board, 'pcb');
      if (b[0] < bb[0] - 1.5 || b[1] < bb[1] - 1.5 || b[0] + b[2] > bb[0] + bb[2] + 1.5 || b[1] + b[3] > bb[1] + bb[3] + 1.5) out.push({ level: 'warn', msg: `${part.label} sticks out of the PCB outline.`, part: part.id, label: part.label, view: 'pcb' });
    }
  }
  const traces = Object.values(doc.wires).filter(w => w.view === 'pcb').map(w => ({ w, pts: wirePoints(doc, w) })).filter(t => t.pts);
  const vc = nc.perView.pcb;
  const netOfTrace = t => vc.uf.find('w:' + t.w.id);
  const reported = new Set();
  for (const t of traces) {
    const tn = netOfTrace(t);
    for (const pad of pads) {
      if (vc.uf.find(pad.k) === tn) continue;
      for (let i = 0; i < t.pts.length - 1; i++) {
        const d = distToSeg(pad.pos, t.pts[i], t.pts[i + 1]) - pad.r - (t.w.width || 2.4) / 2;
        if (d < clearance) {
          const key = t.w.id + pad.k;
          if (!reported.has(key)) { reported.add(key); out.push({ level: 'error', msg: `A trace passes too close to ${pad.part.label} pin ${splitKey(pad.k)[1]} (overlap or < ${(clearance * 10).toFixed(0)} mil gap).`, part: pad.part.id, label: pad.part.label, view: 'pcb', at: pad.pos }); }
          break;
        }
      }
    }
  }
  for (let i = 0; i < traces.length; i++) for (let j = i + 1; j < traces.length; j++) {
    const A = traces[i], B = traces[j];
    if ((A.w.layer || 'top') !== (B.w.layer || 'top')) continue;
    if (netOfTrace(A) === netOfTrace(B)) continue;
    let bad = false;
    for (let a = 0; a < A.pts.length - 1 && !bad; a++) for (let b = 0; b < B.pts.length - 1 && !bad; b++) {
      if (segSegDist(A.pts[a], A.pts[a + 1], B.pts[b], B.pts[b + 1]) - ((A.w.width || 2.4) + (B.w.width || 2.4)) / 2 < clearance) bad = true;
    }
    if (bad) out.push({ level: 'error', msg: `Two traces from different nets touch or are too close on the ${A.w.layer || 'top'} layer.`, view: 'pcb', wires: [A.w.id, B.w.id] });
  }
  if (!board && Object.values(doc.parts).some(p => partInView(p, 'pcb') && !getDef(p.type).pcbBoard)) out.push({ level: 'info', msg: 'There is no PCB outline yet — add "PCB (rectangle)" in PCB view before exporting Gerbers.', view: 'pcb' });
  return out;
}

export function bom(doc) {
  const rows = new Map();
  for (const p of Object.values(doc.parts)) {
    const def = getDef(p.type);
    if (def.views.length === 1 && (def.category === 'Schematic' || p.type === 'via' || p.type === 'logo-text')) continue;
    const value = valueOf(p);
    const k = p.type + '|' + value;
    if (!rows.has(k)) rows.set(k, { qty: 0, part: def.title, value, labels: [], type: p.type, category: def.category });
    const r = rows.get(k);
    r.qty++; r.labels.push(p.label);
  }
  return [...rows.values()].sort((a, b) => a.category.localeCompare(b.category) || a.part.localeCompare(b.part));
}

export function bomCSV(doc) {
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  return ['Qty,Part,Value,Labels', ...bom(doc).map(r => [r.qty, q(r.part), q(r.value), q(r.labels.join(' '))].join(','))].join('\n') + '\n';
}

export function spice(doc, nc = computeNets(doc)) {
  const nodeName = (pid, pin) => {
    const net = nc.pinNet.get(pid + ':' + pin);
    if (!net) return `NC_${doc.parts[pid].label}_${pin}`.replace(/[^\w]/g, '_');
    return net.name === 'GND' ? '0' : net.name.replace(/[^\w]/g, '_');
  };
  const lines = [`* ${doc.name} — exported from Benchtop`, ''];
  const models = new Set();
  for (const p of Object.values(doc.parts)) {
    const props = { ...defaultProps(getDef(p.type)), ...p.props };
    const L = p.label.replace(/[^\w]/g, '');
    switch (p.type) {
      case 'resistor': lines.push(`R${L} ${nodeName(p.id, '1')} ${nodeName(p.id, '2')} ${parseValue(props.resistance)}`); break;
      case 'potentiometer': { const R = parseValue(props.resistance), k = props.position / 100; lines.push(`R${L}a ${nodeName(p.id, '1')} ${nodeName(p.id, '2')} ${Math.max(1, R * (1 - k))}`, `R${L}b ${nodeName(p.id, '2')} ${nodeName(p.id, '3')} ${Math.max(1, R * k)}`); break; }
      case 'capacitor': lines.push(`C${L} ${nodeName(p.id, '1')} ${nodeName(p.id, '2')} ${parseValue(props.capacitance)}`); break;
      case 'electrolytic': lines.push(`C${L} ${nodeName(p.id, '+')} ${nodeName(p.id, '-')} ${parseValue(props.capacitance)}`); break;
      case 'inductor': lines.push(`L${L} ${nodeName(p.id, '1')} ${nodeName(p.id, '2')} ${parseValue(props.inductance)}`); break;
      case 'led': lines.push(`D${L} ${nodeName(p.id, 'anode')} ${nodeName(p.id, 'cathode')} LED_${props.color}`); models.add(`.model LED_${props.color} D(IS=1e-19 N=2 RS=5)`); break;
      case 'diode': lines.push(`D${L} ${nodeName(p.id, 'anode')} ${nodeName(p.id, 'cathode')} D1N4007`); models.add('.model D1N4007 D(IS=7e-9 N=1.9 RS=0.04)'); break;
      case 'transistor': { const pnp = /PNP/.test(props.model); lines.push(`Q${L} ${nodeName(p.id, 'C')} ${nodeName(p.id, 'B')} ${nodeName(p.id, 'E')} ${pnp ? 'QPNP' : 'QNPN'}`); models.add(pnp ? '.model QPNP PNP(BF=180)' : '.model QNPN NPN(BF=150)'); break; }
      case 'battery-9v': lines.push(`V${L} ${nodeName(p.id, '+')} ${nodeName(p.id, '-')} DC 9`); break;
      case 'battery-aa': lines.push(`V${L} ${nodeName(p.id, '+')} ${nodeName(p.id, '-')} DC ${1.5 * Number(props.cells)}`); break;
      case 'power-supply': lines.push(`V${L} ${nodeName(p.id, '+')} ${nodeName(p.id, '-')} DC ${parseValue(props.voltage)}`); break;
      default: {
        const def = getDef(p.type);
        if (def.views.length > 1 && !def.breadboard) lines.push(`* ${p.label}: ${def.title} (${pinsOf(p.type, p.props).map(pn => pn.id + '=' + nodeName(p.id, pn.id)).join(' ')})`);
      }
    }
  }
  lines.push('', ...models, '.op', '.end');
  return lines.join('\n') + '\n';
}

// Plain-language overview — what agents read to understand a project.
export function describe(doc, opts = {}) {
  const nc = computeNets(doc);
  const rs = routingStatus(doc, nc);
  const parts = Object.values(doc.parts).map(p => {
    const def = getDef(p.type);
    const props = {};
    for (const [k, v] of Object.entries(p.props || {})) {
      const pd = def.props?.find(x => x.key === k);
      if (pd && JSON.stringify(pd.default) !== JSON.stringify(v)) props[k] = v;
    }
    const o = { label: p.label, id: p.id, type: p.type, title: def.title };
    const val = valueOf(p); if (val) o.value = val;
    if (Object.keys(props).length) o.props = props;
    if (opts.positions !== false) o.at = Object.fromEntries(def.views.map(v => [v, p.views[v]]));
    return o;
  });
  const wires = Object.values(doc.wires).map(w => {
    const end = e => e.part ? `${doc.parts[e.part]?.label}.${e.pin}` : `(${e.x},${e.y})`;
    return { id: w.id, view: w.view, from: end(w.a), to: end(w.b), ...(w.points?.length ? { bends: w.points.length } : {}), ...(w.layer ? { layer: w.layer } : {}) };
  });
  return {
    name: doc.name,
    parts,
    nets: netlistJSON(doc, nc),
    wires,
    routing: Object.fromEntries(Object.entries(rs).map(([k, v]) => [k, v.unrouted ? `${v.unrouted} unrouted` : 'complete'])),
    breadboard: breadboardMap(doc),
    notes: Object.values(doc.notes).map(n => ({ id: n.id, view: n.view, text: n.text })),
  };
}

// For every part plugged into a breadboard: which hole each pin sits in.
export function breadboardMap(doc) {
  const holes = new Map();
  const boards = Object.values(doc.parts).filter(p => getDef(p.type).breadboard);
  for (const b of boards) {
    const g = geom(b.type, b.props, 'bb');
    for (const [id, lp] of Object.entries(g.pins)) { const w = xform(lp, placement(b, 'bb')); holes.set(Math.round(w[0]) + ',' + Math.round(w[1]), `${b.label}.${id}`); }
  }
  if (!holes.size) return undefined;
  const out = {};
  for (const p of Object.values(doc.parts)) {
    const def = getDef(p.type);
    if (def.breadboard || !partInView(p, 'bb')) continue;
    const g = geom(p.type, p.props, 'bb');
    const m = {};
    let any = false;
    for (const [id, lp] of Object.entries(g.pins)) {
      const w = xform(lp, placement(p, 'bb'));
      const h = holes.get(Math.round(w[0]) + ',' + Math.round(w[1]));
      if (h) { m[id] = h; any = true; }
    }
    if (any) out[p.label] = m;
  }
  return out;
}

// Two legs of the same part plugged into one connected breadboard strip are shorted — the #1 beginner mistake.
export function breadboardShorts(doc, onlyLabel) {
  const map = breadboardMap(doc) || {};
  const busOf = new Map();
  for (const b of Object.values(doc.parts)) {
    if (!getDef(b.type).breadboard) continue;
    busesOf(b.type, b.props).forEach((bus, i) => { for (const h of bus) busOf.set(`${b.label}.${h}`, `${b.label}#${i}`); });
  }
  const out = [];
  for (const [label, pins] of Object.entries(map)) {
    if (onlyLabel && label !== onlyLabel) continue;
    const part = Object.values(doc.parts).find(p => p.label === label);
    const own = busesOf(part.type, part.props);
    const sameInside = (a, b) => own.some(bus => bus.includes(a) && bus.includes(b));
    const groups = new Map();
    for (const [pin, hole] of Object.entries(pins)) { const k = busOf.get(hole) || hole; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(pin); }
    for (const [, ps] of groups) {
      const clash = ps.filter(a => ps.some(b => b !== a && !sameInside(a, b)));
      if (clash.length < 2) continue;
      const meta = pinsOf(part.type, part.props);
      const nm = id => meta.find(m => m.id === id)?.name || id;
      const holes = clash.map(pn => pins[pn].split('.').pop());
      const rail = /^(TP|TN|BP|BN)/.test(holes[0]);
      out.push({ part: part.id, label, pins: clash, msg: `${label}: ${clash.length > 3 ? `${clash.length} pins (${clash.slice(0, 3).map(nm).join(', ')}…)` : clash.map(nm).join(' and ')} are plugged into the same connected ${rail ? 'power rail' : 'breadboard strip'} (${holes.slice(0, 4).join(', ')}), so they are shorted together. ${rail ? 'Move the part off the rail.' : 'Turn or move it so each leg sits in its own column (or straddle the middle gap).'}` });
    }
  }
  return out;
}
