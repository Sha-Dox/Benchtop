#!/usr/bin/env node
// Benchtop MCP server (stdio). Lets Claude Code and other agents build and edit circuits.
// Every change goes through the running Benchtop app, so the user sees it appear live.
import { get, post, call, proj } from './client.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const INSTRUCTIONS = `Benchtop is a visual breadboard / schematic / PCB circuit editor (like Fritzing). The user watches your edits live in the app.

Model: a project has parts (each with a label like R1, LED1, U1) that appear in up to three views — breadboard (bb), schematic (sch) and PCB (pcb). Wires belong to one view. A connection made in any view counts for the whole circuit; views where it isn't drawn yet show it as a dashed "ratsnest" line.

Typical workflow:
1. get_project (or create_project) to see what exists. search_parts / part_info to find part types and pin names.
2. add_part for each component (props like {"resistance":"220Ω"}, {"color":"Green"}).
3. connect pins, e.g. connect("R1.2","LED1.anode"). Pins are LABEL.PIN using the pin id or name (U1.D13, U1.GND, BAT1.+, LED1.cathode).
   Default view is the schematic. Then call autoroute("sch") for tidy right-angle wiring, and autoroute("pcb") once a PCB outline exists.
4. For a realistic breadboard build: add a breadboard ("breadboard-half"), place_on_breadboard each part (e.g. LED1 cathode in e14), then add bb jumper wires between holes/pins: connect("BB1.a14","BB1.TN14", view="bb"). Holes are a1..j63; power rails are TP#/TN# (top +/−) and BP#/BN# (bottom +/−), # = column. Holes in the same column a–e (or f–j) are connected; rails run the full length.
5. check() finds mistakes (missing resistor, shorts, floating pins). simulate() runs a DC simulation (LED brightness/current, voltages, meter readings). Set microcontroller pin states with update_part(U1, props={"io":{"D13":"HIGH"}}).
6. render(view) returns a PNG so you can look at the result.
Keep labels stable, prefer schematic symbols for power (ground, power-label) in schematic-only designs. Everything is undoable by the user.`;

const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const str = (d) => ({ type: 'string', description: d });
const projectArg = { project: str('Project id or name. Defaults to the project open in the app.') };
const viewEnum = (d) => ({ type: 'string', enum: ['bb', 'sch', 'pcb'], description: d });

const TOOLS = [
  { name: 'list_projects', description: 'List Benchtop projects (id, name, part count) and which one is open in the app.', inputSchema: S({}) },
  { name: 'create_project', description: 'Create a new project and open it in the app. Optional starter template: blink, button, dimmer, motor, empty.', inputSchema: S({ name: str('Project name'), template: { type: 'string', enum: ['blink', 'button', 'dimmer', 'motor', 'empty'] } }, ['name']) },
  { name: 'import_fritzing', description: 'Import a Fritzing sketch (.fzz or .fz) as a new project: parts, breadboard layout, wires, connections, schematic and Arduino code. Unknown Fritzing parts become custom parts. Returns a report of what was mapped.', inputSchema: S({ path: str('Path to the .fzz file') }, ['path']) },
  { name: 'open_project', description: 'Open an existing project in the app (by id or name).', inputSchema: S({ project: str('Project id or name') }, ['project']) },
  { name: 'get_project', description: 'Describe the project: parts (label, type, value, non-default props, positions), nets (what is connected to what), wires, routing status per view and which breadboard hole each pin is plugged into.', inputSchema: S({ ...projectArg, positions: { type: 'boolean', description: 'Include x/y placements (default true)' } }) },
  { name: 'search_parts', description: 'Search the part library by keyword (e.g. "led", "temperature sensor", "arduino"). Returns part types, titles, props and pins.', inputSchema: S({ query: str('Search words; empty lists everything'), pins: { type: 'boolean', description: 'Include pin lists (default false)' } }) },
  { name: 'part_info', description: 'Full details for one part type: description, properties with options, and every pin id/name.', inputSchema: S({ type: str('Part type, e.g. "resistor", "arduino-uno"') }, ['type']) },
  { name: 'add_part', description: 'Add a part. It is placed automatically in every view it supports unless you pass positions. Optionally plug it straight into a breadboard hole.', inputSchema: S({ ...projectArg, type: str('Part type from search_parts'), label: str('Optional label, e.g. R3'), props: { type: 'object', description: 'Property values, e.g. {"resistance":"10kΩ"}' }, breadboard_hole: str('Optional hole to plug into, e.g. "e12" or "BB1.e12"'), pin: str('Which pin goes into breadboard_hole (default: first pin)'), rotation: { type: 'number', description: 'Breadboard rotation in degrees (0/90/180/270) when using breadboard_hole' }, positions: { type: 'object', description: 'Explicit placements: {"sch":{"x":100,"y":50,"rot":0},"bb":{...},"pcb":{...}} (units: 0.01 inch)' } }, ['type']) },
  { name: 'update_part', description: 'Change a part\'s properties or label (e.g. resistance, LED colour, Arduino pin states for simulation: {"io":{"D13":"HIGH"}}).', inputSchema: S({ ...projectArg, part: str('Part label, e.g. R1'), props: { type: 'object' }, label: str('New label') }, ['part']) },
  { name: 'move_part', description: 'Move/rotate a part in one view (units: 0.01 inch; the breadboard/schematic grid is 10).', inputSchema: S({ ...projectArg, part: str('Part label'), view: viewEnum('View'), x: { type: 'number' }, y: { type: 'number' }, rotation: { type: 'number' }, flip: { type: 'boolean' } }, ['part', 'view']) },
  { name: 'place_on_breadboard', description: 'Plug a part into a breadboard so the given pin sits in the given hole. Returns the hole every pin landed in.', inputSchema: S({ ...projectArg, part: str('Part label'), hole: str('Hole id like "e10", or "BB1.e10" when there are several breadboards'), pin: str('Part pin that goes into that hole (default: first pin)'), rotation: { type: 'number', description: '0, 90, 180 or 270' } }, ['part', 'hole']) },
  { name: 'bend_leg', description: 'Bend one leg of a resistor, LED, capacitor, diode, transistor… (breadboard view) so that pin reaches another hole, like stretching a real component lead. Returns the hole of every pin.', inputSchema: S({ ...projectArg, part: str('Part label'), pin: str('Pin to bend, e.g. "anode" or "2"'), to: str('Target hole like "e20" (or "BB1.e20")') }, ['part', 'pin', 'to']) },
  { name: 'create_part_type', description: 'Parts editor: define a new reusable part type when the library has nothing suitable (a breakout board, a chip, a connector…). It is saved to the user\'s "My Parts" and added to the project; then add_part with the returned type. Pins get ids "1".."n" in the order given.', inputSchema: S({ ...projectArg, title: str('Part name, e.g. "MAX7219 module"'), package: { type: 'string', enum: ['module', 'dip', 'two-lead', 'header'], description: 'module = breakout board with a pin row; dip = chip; two-lead = axial component; header = bare pin row' }, pins: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['power', 'gnd', 'io', 'passive', 'nc'] }, desc: { type: 'string' } }, required: ['name'] }, description: 'Pins in order' }, description: str('What it does'), color: { type: 'string', enum: ['Blue', 'Green', 'Red', 'Black', 'Purple', 'Yellow', 'White'] }, label: str('Short text printed on the part'), prefix: str('Label prefix, e.g. U or M') }, ['title', 'pins']) },
  { name: 'search_fritzing_parts', description: 'Search the full Fritzing parts library installed on this Mac (~1800 parts: sensors, chips, connectors, boards…). Use when search_parts has nothing suitable.', inputSchema: S({ query: str('Search words, e.g. "MAX7219" or "stepper driver"') }, ['query']) },
  { name: 'use_fritzing_part', description: 'Make a Fritzing library part available in the project (with Fritzing\'s own breadboard/schematic/PCB artwork). Then add_part with the returned type. Pin ids are Fritzing connector ids (connector0…); pins can also be referenced by name.', inputSchema: S({ ...projectArg, moduleId: str('moduleId from search_fritzing_parts') }, ['moduleId']) },
  { name: 'remove', description: 'Delete a part (with its wires), a wire (by id) or a note (by id).', inputSchema: S({ ...projectArg, part: str('Part label'), wire: str('Wire id'), note: str('Note id') }) },
  { name: 'connect', description: 'Draw a wire between two pins, e.g. from "U1.D13" to "R1.1". In the breadboard view pins can be holes like "BB1.a12". The connection then shows as ratsnest in the other views.', inputSchema: S({ ...projectArg, from: str('Pin reference LABEL.PIN'), to: str('Pin reference LABEL.PIN'), view: viewEnum('View to draw in (default sch)'), color: str('Breadboard wire colour: red, black, blue, green, yellow, orange, white, grey, purple, brown'), layer: { type: 'string', enum: ['top', 'bottom'], description: 'PCB layer' } }, ['from', 'to']) },
  { name: 'disconnect', description: 'Remove the wire(s) drawn directly between two pins (in one view or all views).', inputSchema: S({ ...projectArg, from: str('Pin reference'), to: str('Pin reference'), view: viewEnum('Only this view (default: all views)') }, ['from', 'to']) },
  { name: 'autoroute', description: 'Automatically wire every connection still shown as ratsnest: schematic wires (sch), copper traces (pcb) or jumper wires (bb).', inputSchema: S({ ...projectArg, view: { type: 'string', enum: ['bb', 'sch', 'pcb'] } }, ['view']) },
  { name: 'arrange_schematic', description: 'Lay out schematic symbols in tidy columns (sources → controllers → inputs → outputs) and re-route all schematic wires around them.', inputSchema: S({ ...projectArg }) },
  { name: 'tidy_wires', description: 'Re-route every existing pin-to-pin wire in a view neatly (after moving parts around).', inputSchema: S({ ...projectArg, view: { type: 'string', enum: ['sch', 'pcb'] } }) },
  { name: 'add_note', description: 'Add a text note to a view.', inputSchema: S({ ...projectArg, view: viewEnum('View'), text: str('Note text'), x: { type: 'number' }, y: { type: 'number' } }, ['text']) },
  { name: 'get_code', description: 'Read the project\'s Arduino sketch and board.', inputSchema: S({ ...projectArg }) },
  { name: 'set_code', description: 'Replace the project\'s Arduino sketch (shown in the Code tab) and optionally the board FQBN.', inputSchema: S({ ...projectArg, code: str('Full sketch source'), fqbn: str('e.g. arduino:avr:uno') }, ['code']) },
  { name: 'compile_code', description: 'Compile the sketch with arduino-cli and return the output.', inputSchema: S({ ...projectArg, fqbn: str('Board FQBN override') }) },
  { name: 'check', description: 'Check the circuit: unconnected parts, shorts, LEDs without resistors, unrouted connections, PCB clearance, plus simulation warnings.', inputSchema: S({ ...projectArg }) },
  { name: 'simulate', description: 'Run a DC simulation: net voltages, LED brightness/current, motor/buzzer state, meter readings and plain-English warnings.', inputSchema: S({ ...projectArg }) },
  { name: 'render', description: 'Render a view as a PNG image so you can see it.', inputSchema: S({ ...projectArg, view: viewEnum('View (default bb)'), simulate: { type: 'boolean', description: 'Show simulation state (lit LEDs etc.)' }, size: { type: 'number', description: 'Max pixel size (default 1400)' } }) },
  { name: 'export', description: 'Export to a file: bb.png, sch.png, pcb.png, bb.svg, sch.svg, pcb.svg, gerber.zip, bom.csv, netlist.json, spice.cir, sketch.ino, project.json.', inputSchema: S({ ...projectArg, format: str('One of the formats listed'), path: str('Where to save (default ~/Downloads/<project>-<format>)') }, ['format']) },
  { name: 'undo', description: 'Undo the last change in the project.', inputSchema: S({ ...projectArg }) },
  { name: 'redo', description: 'Redo the last undone change.', inputSchema: S({ ...projectArg }) },
  { name: 'apply_ops', description: 'Advanced: apply a batch of raw edit operations atomically. Ops: addPart{type,label?,props?,at?}, updatePart{id,props?,label?}, movePart{id,view,x,y,rot?}, removePart{id}, addWire{view,a,b,points?,color?,layer?}, updateWire{id,...}, removeWire{id}, addNote{view,x,y,text}, setCode{text,fqbn?}, rename{name}. Part ids may be labels; wire ends may be "LABEL.PIN".', inputSchema: S({ ...projectArg, ops: { type: 'array', items: { type: 'object' } }, label: str('Short description for the undo history') }, ['ops']) },
];

const j = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o, null, 1) }] });

async function doc(project) { return (await get(`projects/${proj(project)}`)).doc; }
function findLabel(d, label) { return Object.values(d.parts).find(p => p.label.toLowerCase() === String(label).toLowerCase()); }

async function routingSummary(project) {
  try { const d = await get(`projects/${proj(project)}/describe?positions=0`); return d.routing; } catch { return undefined; }
}

const handlers = {
  async list_projects() { return j(await get('projects')); },
  async create_project(a) { const r = await post('projects', { name: a.name, template: a.template }); return j({ ...r, note: 'Opened in the app.' }); },
  async import_fritzing(a) { return j(await post('import-fritzing', { path: a.path })); },
  async open_project(a) { const r = await post('focus', { id: a.project }); return j({ opened: r.id }); },
  async get_project(a) { return j(await get(`projects/${proj(a.project)}/describe${a.positions === false ? '?positions=0' : ''}`)); },
  async search_parts(a) { return j(await get(`library?q=${encodeURIComponent(a.query || '')}${a.pins ? '&pins=1' : ''}`)); },
  async part_info(a) { const r = await get(`library/${encodeURIComponent(a.type)}`); delete r.previews; return j(r); },
  async add_part(a) {
    const op = { op: 'addPart', type: a.type };
    if (a.label) op.label = a.label;
    if (a.props) op.props = a.props;
    if (a.positions) op.at = a.positions;
    const r = await post(`projects/${proj(a.project)}/ops`, { ops: [op], label: `Add ${a.label || a.type}` });
    const label = r.results[0].label;
    const out = { added: label, id: r.results[0].id };
    if (a.breadboard_hole) {
      const pr = await post(`projects/${proj(a.project)}/place`, { part: label, hole: a.breadboard_hole, pin: a.pin, rot: a.rotation });
      out.breadboard_pins = pr.pins;
      if (pr.warnings) out.warnings = pr.warnings;
    }
    const info = await get(`library/${encodeURIComponent(a.type)}`);
    out.pins = Array.isArray(info.pins) ? info.pins.map(p => p.id + (p.name && p.name !== p.id ? ` (${p.name})` : '')) : info.pins;
    return j(out);
  },
  async update_part(a) { const r = await post(`projects/${proj(a.project)}/ops`, { ops: [{ op: 'updatePart', id: a.part, props: a.props, label: a.label }], label: `Edit ${a.part}` }); return j({ ok: true, rev: r.rev }); },
  async move_part(a) { await post(`projects/${proj(a.project)}/ops`, { ops: [{ op: 'movePart', id: a.part, view: a.view, x: a.x, y: a.y, rot: a.rotation, flip: a.flip }], label: `Move ${a.part}` }); return j({ ok: true }); },
  async place_on_breadboard(a) { const r = await post(`projects/${proj(a.project)}/place`, { part: a.part, hole: a.hole, pin: a.pin, rot: a.rotation }); return j({ ok: !r.warnings, pins: r.pins, ...(r.warnings ? { warnings: r.warnings } : {}) }); },
  async bend_leg(a) { const r = await post(`projects/${proj(a.project)}/bend`, { part: a.part, pin: a.pin, to: a.to }); return j({ pins: r.pins, ...(r.warnings?.length ? { warnings: r.warnings } : {}) }); },
  async create_part_type(a) { const { project, ...spec } = a; return j(await post('custom-parts', { spec, project: project || 'current' })); },
  async search_fritzing_parts(a) { return j(await get(`fritzing-parts?q=${encodeURIComponent(a.query)}&limit=25`)); },
  async use_fritzing_part(a) { return j(await post('fritzing-parts/define', { moduleId: a.moduleId, project: a.project || 'current' })); },
  async remove(a) {
    const ops = [];
    if (a.part) ops.push({ op: 'removePart', id: a.part });
    if (a.wire) ops.push({ op: 'removeWire', id: a.wire });
    if (a.note) ops.push({ op: 'removeNote', id: a.note });
    if (!ops.length) throw new Error('Give part, wire or note');
    await post(`projects/${proj(a.project)}/ops`, { ops, label: `Delete ${a.part || a.wire || a.note}` });
    return j({ ok: true });
  },
  async connect(a) {
    const r = await post(`projects/${proj(a.project)}/connect`, { from: a.from, to: a.to, view: a.view || 'sch', color: a.color, layer: a.layer });
    return j({ wire: r.results[0].id, view: a.view || 'sch', routing: await routingSummary(a.project) });
  },
  async disconnect(a) {
    const d = await doc(a.project);
    const ref = s => { const i = s.indexOf('.'); const p = findLabel(d, s.slice(0, i)); if (!p) throw new Error(`No part ${s.slice(0, i)}`); return [p.id, s.slice(i + 1).toLowerCase()]; };
    const [pa, na] = ref(a.from), [pb, nb] = ref(a.to);
    const m = (e, p, n) => e.part === p && e.pin.toLowerCase() === n;
    const ids = Object.values(d.wires).filter(w => (!a.view || w.view === a.view) && ((m(w.a, pa, na) && m(w.b, pb, nb)) || (m(w.a, pb, nb) && m(w.b, pa, na)))).map(w => w.id);
    if (!ids.length) return j({ removed: 0, note: 'No wire runs directly between those pins (they may be connected through other wires or breadboard strips — see get_project nets).' });
    await post(`projects/${proj(a.project)}/ops`, { ops: ids.map(id => ({ op: 'removeWire', id })), label: `Disconnect ${a.from} – ${a.to}` });
    return j({ removed: ids.length });
  },
  async autoroute(a) { return j(await post(`projects/${proj(a.project)}/autoroute`, { view: a.view })); },
  async arrange_schematic(a) { await post(`projects/${proj(a.project)}/arrange`, {}); return j({ ok: true }); },
  async tidy_wires(a) { return j(await post(`projects/${proj(a.project)}/tidy`, { view: a.view || 'sch' })); },
  async add_note(a) { const r = await post(`projects/${proj(a.project)}/ops`, { ops: [{ op: 'addNote', view: a.view || 'bb', x: a.x ?? 0, y: a.y ?? -60, w: 160, h: 50, text: a.text }], label: 'Add note' }); return j({ note: r.results[0].id }); },
  async get_code(a) { const d = await doc(a.project); return j({ fqbn: d.code.fqbn, code: d.code.text }); },
  async set_code(a) { await post(`projects/${proj(a.project)}/ops`, { ops: [{ op: 'setCode', text: a.code, ...(a.fqbn ? { fqbn: a.fqbn } : {}) }], label: 'Update sketch' }); return j({ ok: true }); },
  async compile_code(a) { return j(await post(`projects/${proj(a.project)}/compile`, { fqbn: a.fqbn })); },
  async check(a) { return j(await get(`projects/${proj(a.project)}/check`)); },
  async simulate(a) { return j(await get(`projects/${proj(a.project)}/simulate`)); },
  async render(a) {
    const png = await call('GET', `projects/${proj(a.project)}/render?view=${a.view || 'bb'}&sim=${a.simulate ? 1 : 0}&size=${a.size || 1400}`, undefined, { raw: true });
    return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] };
  },
  async export(a) {
    const fmt = a.format;
    const data = await call('GET', `projects/${proj(a.project)}/export/${encodeURIComponent(fmt)}`, undefined, { raw: true });
    const d = await doc(a.project);
    const file = a.path ? path.resolve(a.path.replace(/^~/, os.homedir())) : path.join(os.homedir(), 'Downloads', `${(d.name || 'circuit').replace(/[^\w-]+/g, '-')}-${fmt}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    return j({ saved: file, bytes: data.length });
  },
  async undo(a) { return j(await post(`projects/${proj(a.project)}/undo`, {})); },
  async redo(a) { return j(await post(`projects/${proj(a.project)}/redo`, {})); },
  async apply_ops(a) { return j(await post(`projects/${proj(a.project)}/ops`, { ops: a.ops, label: a.label })); },
};

// ───────── JSON-RPC over stdio ─────────
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(line);
  }
});
process.stdin.on('end', () => process.exit(0));

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  try {
    if (method === 'initialize') {
      return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'benchtop', version: '1.0.0' }, instructions: INSTRUCTIONS } });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      const h = handlers[params?.name];
      if (!h) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool ${params?.name}` } });
      try { return send({ jsonrpc: '2.0', id, result: await h(params.arguments || {}) }); }
      catch (e) { return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true } }); }
    }
    if (method === 'resources/list') return send({ jsonrpc: '2.0', id, result: { resources: [] } });
    if (method === 'prompts/list') return send({ jsonrpc: '2.0', id, result: { prompts: [] } });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
}
