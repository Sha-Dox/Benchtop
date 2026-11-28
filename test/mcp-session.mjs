import { spawn } from 'node:child_process';
const p = spawn('node', ['mcp/mcp.js'], { env: { ...process.env, BENCHTOP_PORT: process.env.BENCHTOP_PORT || '47821' } });
let buf = '', id = 0; const waiting = new Map();
p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
const rpc = (method, params) => new Promise(r => { const i = ++id; waiting.set(i, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
const tool = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); const c = r.result.content[0]; const t = c.type === 'text' ? c.text : `[image ${c.data.length} b64]`; console.log(`> ${name}${r.result.isError ? ' ERROR' : ''}: ${t.slice(0, 300).replace(/\n/g, ' ')}`); return r.result; };
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
console.log('server', init.result.serverInfo, 'tools', (await rpc('tools/list')).result.tools.length);
await tool('create_project', { name: 'Agent traffic light' });
await tool('add_part', { type: 'arduino-uno', label: 'U1' });
for (const [c, pin, n] of [['Red', 'D11', 1], ['Yellow', 'D10', 2], ['Green', 'D9', 3]]) {
  await tool('add_part', { type: 'led', label: 'LED' + n, props: { color: c } });
  await tool('add_part', { type: 'resistor', label: 'R' + n, props: { resistance: '220Ω' } });
  await tool('connect', { from: 'U1.' + pin, to: `R${n}.1` });
  await tool('connect', { from: `R${n}.2`, to: `LED${n}.anode` });
  await tool('add_part', { type: 'ground', label: 'GND' + n });
  await tool('connect', { from: `LED${n}.cathode`, to: `GND${n}.1` });
}
await tool('add_part', { type: 'ground', label: 'GND4' });
await tool('connect', { from: 'U1.GND1', to: 'GND4.1' });
await tool('arrange_schematic', {});
const d = await tool('get_project', { positions: false });
await tool('update_part', { part: 'U1', props: { io: { D11: 'HIGH', D9: 'HIGH' } } });
await tool('simulate', {});
await tool('check', {});
await tool('connect', { from: 'U1.D99', to: 'R1.1' });
const img = await tool('render', { view: 'sch', simulate: true });
const fs = await import('node:fs'); fs.writeFileSync(process.argv[2] || '/tmp/agent-sch.png', Buffer.from(img.content[0].data, 'base64'));
p.kill();
