#!/usr/bin/env node
// Benchtop command line — handy for agents without MCP and for scripting.
import { get, post, call, proj, ensureServer, BASE } from '../mcp/client.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) { const [k, v] = a.slice(2).split('='); flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true); }
  else args.push(a);
}
const P = proj(flags.project || flags.p);
const require_abs = f => path.resolve(String(f || ''));
const out = o => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));
const parseProps = (list) => Object.fromEntries(list.filter(x => x.includes('=')).map(x => { const i = x.indexOf('='); let v = x.slice(i + 1); try { v = JSON.parse(v); } catch { /* string */ } return [x.slice(0, i), v]; }));

const HELP = `benchtop — control the Benchtop circuit editor

  benchtop start                       start the server (and open the app with --open)
  benchtop open                        open the app in the browser
  benchtop list                        list projects
  benchtop new "Name" [--template blink|button|dimmer|motor|empty]
  benchtop use <project>               open a project in the app
  benchtop import <file.fzz>           import a Fritzing sketch
  benchtop describe                    parts, nets, routing, breadboard holes
  benchtop parts [query]               search the part library
  benchtop info <type>                 pins and properties of a part type
  benchtop add <type> [key=value…] [--label R5] [--hole e12 --pin anode --rot 0]
  benchtop set <LABEL> key=value…      change properties (io='{"D13":"HIGH"}')
  benchtop place <LABEL> <hole> [--pin P] [--rot 90]
  benchtop bend <LABEL> <pin> <hole>          bend a leg to another hole
  benchtop move <LABEL> <view> <x> <y> [--rot 90]
  benchtop connect <A.pin> <B.pin> [--view sch|bb|pcb] [--color red]
  benchtop rm <LABEL | wire-id>
  benchtop route <sch|pcb>             autoroute a view
  benchtop arrange                     tidy schematic layout
  benchtop check | sim                 find problems / run DC simulation
  benchtop render <bb|sch|pcb> [out.png] [--sim]
  benchtop export <format> [file]      bb.png sch.svg gerber.zip bom.csv netlist.json spice.cir sketch.ino project.json
  benchtop code [file.ino]             print or replace the sketch
  benchtop ops '<json array>'          apply raw ops (or pipe JSON on stdin)
  benchtop undo | redo

Options: --project <id|name> (default: the project open in the app), env BENCHTOP_PORT.`;

async function main() {
  const cmd = args.shift();
  switch (cmd) {
    case undefined: case 'help': case '-h': out(HELP); return;
    case 'start': await ensureServer(); out(`Benchtop running at ${BASE.replace('127.0.0.1', 'localhost')}`); if (flags.open) spawn('open', [BASE.replace('127.0.0.1', 'localhost')]); return;
    case 'open': await ensureServer(); spawn('open', [BASE.replace('127.0.0.1', 'localhost')], { stdio: 'ignore', detached: true }).unref(); return;
    case 'list': out(await get('projects')); return;
    case 'new': out(await post('projects', { name: args[0] || 'Untitled circuit', template: flags.template })); return;
    case 'import': out(await post('import-fritzing', { path: require_abs(args[0]) })); return;
    case 'use': out(await post('focus', { id: args[0] })); return;
    case 'describe': out(await get(`projects/${P}/describe${flags.positions === 'false' ? '?positions=0' : ''}`)); return;
    case 'parts': out((await get(`library?q=${encodeURIComponent(args.join(' '))}`)).map(d => `${d.type.padEnd(20)} ${d.title}  [${d.category}]`).join('\n')); return;
    case 'info': { const r = await get(`library/${encodeURIComponent(args[0])}`); delete r.previews; out(r); return; }
    case 'add': {
      const op = { op: 'addPart', type: args.shift(), props: parseProps(args) };
      if (flags.label) op.label = flags.label;
      const r = await post(`projects/${P}/ops`, { ops: [op] });
      const label = r.results[0].label;
      if (flags.hole) { const pr = await post(`projects/${P}/place`, { part: label, hole: flags.hole, pin: flags.pin, rot: flags.rot }); out({ added: label, pins: pr.pins, ...(pr.warnings ? { warnings: pr.warnings } : {}) }); }
      else out({ added: label });
      return;
    }
    case 'set': { const label = args.shift(); out(await post(`projects/${P}/ops`, { ops: [{ op: 'updatePart', id: label, props: parseProps(args) }] })); return; }
    case 'place': out(await post(`projects/${P}/place`, { part: args[0], hole: args[1], pin: flags.pin, rot: flags.rot })); return;
    case 'bend': out(await post(`projects/${P}/bend`, { part: args[0], pin: args[1], to: args[2] })); return;
    case 'move': out(await post(`projects/${P}/ops`, { ops: [{ op: 'movePart', id: args[0], view: args[1], x: Number(args[2]), y: Number(args[3]), ...(flags.rot ? { rot: Number(flags.rot) } : {}) }] })); return;
    case 'connect': out(await post(`projects/${P}/connect`, { from: args[0], to: args[1], view: flags.view || 'sch', color: flags.color, layer: flags.layer })); return;
    case 'rm': {
      const id = args[0];
      const op = /^w_/.test(id) ? { op: 'removeWire', id } : /^n_/.test(id) ? { op: 'removeNote', id } : { op: 'removePart', id };
      out(await post(`projects/${P}/ops`, { ops: [op] })); return;
    }
    case 'route': out(await post(`projects/${P}/autoroute`, { view: args[0] || 'sch' })); return;
    case 'arrange': out(await post(`projects/${P}/arrange`, {})); return;
    case 'check': out(await get(`projects/${P}/check`)); return;
    case 'sim': case 'simulate': out(await get(`projects/${P}/simulate`)); return;
    case 'render': {
      const view = args[0] || 'bb';
      const file = path.resolve(args[1] || `benchtop-${view}.png`);
      fs.writeFileSync(file, await call('GET', `projects/${P}/render?view=${view}&sim=${flags.sim ? 1 : 0}`, undefined, { raw: true }));
      out(file); return;
    }
    case 'export': {
      const fmt = args[0];
      const file = path.resolve(args[1] || `benchtop-${fmt}`);
      fs.writeFileSync(file, await call('GET', `projects/${P}/export/${fmt}`, undefined, { raw: true }));
      out(file); return;
    }
    case 'code': {
      if (args[0]) { await post(`projects/${P}/ops`, { ops: [{ op: 'setCode', text: fs.readFileSync(args[0], 'utf8'), ...(flags.fqbn ? { fqbn: flags.fqbn } : {}) }] }); out('ok'); }
      else out((await get(`projects/${P}`)).doc.code.text);
      return;
    }
    case 'ops': {
      const text = args[0] || fs.readFileSync(0, 'utf8');
      out(await post(`projects/${P}/ops`, { ops: JSON.parse(text), label: flags.label }));
      return;
    }
    case 'undo': out(await post(`projects/${P}/undo`, {})); return;
    case 'redo': out(await post(`projects/${P}/redo`, {})); return;
    default: out(`Unknown command "${cmd}".\n\n${HELP}`); process.exitCode = 2;
  }
}
main().catch(e => { console.error('Error: ' + e.message); process.exit(1); });
