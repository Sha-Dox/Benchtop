// End-to-end UI self-test: open http://localhost:47820/?selftest — drives the real interface in a scratch project
// (synthetic mouse events on the canvas, toolbar commands, simulation, exports) and shows a pass/fail report.
const wait = ms => new Promise(r => setTimeout(r, ms));
export async function runSelfTest() {
  const B = window.benchtop, { S, bus, api } = B;
  const results = [];
  const check = async (name, fn) => { try { const v = await fn(); results.push([name, v !== false, v === false ? 'failed' : (v === true || v == null ? '' : String(v))]); } catch (e) { results.push([name, false, e.message]); } };
  const part = l => Object.values(S.doc.parts).find(p => p.label === l);
  const pinXY = k => { const b = document.querySelector(`[data-k="${CSS.escape(k)}"]`).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const svg = document.querySelector('#canvas');
  const ptr = (type, [x, y], target = document.elementFromPoint(x, y)) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 7, button: 0 }));
  const drag = async (a, b) => { ptr('pointerdown', a); for (let i = 1; i <= 6; i++) { ptr('pointermove', [a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6], svg); await wait(16); } ptr('pointerup', b, svg); await wait(300); };

  const r = await api('projects', { body: { name: 'Benchtop self-test', template: 'button' } });
  await B.load(r.id); await wait(500);
  await check('opens a starter project', () => S.id === r.id && Object.keys(S.doc.parts).length >= 5);
  B.setView('bb'); B.canvas.fit(); await wait(200);
  await check('breadboard view rendered', () => document.querySelectorAll('#Lparts .part').length >= 5);
  await check('hovering a hole lights its strip', async () => { const bb = part('BB1'); const k = bb.id + ':a3'; ptr('pointermove', pinXY(k)); await wait(100); return document.querySelectorAll('.pin.hl').length >= 5; });
  await check('add a part from the bin', async () => { const n = Object.keys(S.doc.parts).length; bus.emit('add-part', 'resistor'); await wait(400); return Object.keys(S.doc.parts).length === n + 1; });
  await check('rotate + delete + undo', async () => { const n = Object.keys(S.doc.parts).length; B.commands.rotate(); await wait(200); B.commands.delete(); await wait(300); const gone = Object.keys(S.doc.parts).length === n - 1; await api(`projects/${S.id}/undo`, { body: {} }); await wait(600); return gone && Object.keys(S.doc.parts).length === n; });
  await check('draw a breadboard jumper wire', async () => { const bb = part('BB1'); const n = Object.keys(S.doc.wires).length; await drag(pinXY(bb.id + ':a25'), pinXY(bb.id + ':a28')); return Object.keys(S.doc.wires).length === n + 1; });
  await check('simulate: button lights the LED', async () => {
    B.toggleSim(); await wait(400);
    const led = part('LED1'), s1 = part('S1');
    const off = S.sim.result.parts[led.id].state.brightness;
    const el = document.querySelector(`[data-part="${s1.id}"]`); const bx = el.getBoundingClientRect();
    ptr('pointerdown', [bx.x + bx.width / 2, bx.y + bx.height / 2], el); await wait(300);
    const on = S.sim.result.parts[led.id].state.brightness;
    ptr('pointerup', [bx.x + bx.width / 2, bx.y + bx.height / 2], svg); await wait(200); B.toggleSim();
    return off < 0.05 && on > 0.5 ? `off ${off.toFixed(2)} → on ${on.toFixed(2)}` : false;
  });
  await check('schematic: draw a wire by dragging', async () => {
    B.setView('sch'); await wait(200);
    for (const w of Object.values(S.doc.wires)) if (w.view === 'sch') S.sel.wires.add(w.id);
    B.commands.delete(); await wait(400);
    const R = part('R1'), L = part('LED1'); const n = Object.keys(S.doc.wires).length;
    await drag(pinXY(R.id + ':2'), pinXY(L.id + ':anode'));
    return Object.keys(S.doc.wires).length === n + 1;
  });
  for (const v of ['sch', 'pcb', 'bb']) await check(`autoroute ${v}`, async () => { B.setView(v); await wait(150); B.doAutoroute(); await wait(500); return S.rats[v].length === 0 ? true : `${S.rats[v].length} left`; });
  await check('check finds no errors', () => { B.runCheck(); return !document.querySelector('#inspector .issue.error'); });
  await check('notes + copy/paste', async () => { const n = Object.keys(S.doc.parts).length; S.sel.parts.clear(); S.sel.parts.add(part('R1').id); B.commands.copy(); B.commands.paste(); await wait(400); return Object.keys(S.doc.parts).length === n + 1; });
  await check('align parts (left edges)', async () => {
    B.setView('sch'); await wait(150);
    const ids = ['R1', 'LED1'].map(l => part(l).id); S.sel.parts.clear(); ids.forEach(id => S.sel.parts.add(id));
    B.commands.align('left'); await wait(300);
    const { partBox } = await import('/core/model.js');
    const xs = ids.map(id => Math.round(partBox(S.doc.parts[id], 'sch')[0]));
    return xs[0] === xs[1] ? `both at x=${xs[0]}` : false;
  });
  await check('print / PDF page builds', async () => { const { printableHTML } = await import('./dialogs.js'); const h = await printableHTML('sch'); return /<svg[\s\S]*<\/svg>/.test(h) && h.includes('@page'); });
  await check('exports download', async () => { for (const f of ['bb.svg', 'sch.svg', 'pcb.svg', 'gerber.zip', 'bom.csv', 'netlist.json', 'spice.cir', 'sketch.ino']) { const x = await fetch(`/api/projects/${S.id}/export/${f}`); if (!x.ok) throw new Error(f + ' ' + x.status); } return true; });
  await check('parts editor makes a part', async () => { const x = await api('custom-parts', { body: { spec: { title: 'Selftest module', pins: 'VCC, GND, OUT' }, project: S.id } }); await wait(300); bus.emit('add-part', x.type); await wait(400); return Object.values(S.doc.parts).some(p => p.type === x.type); });
  await check('Fritzing library search', async () => { const x = await (await fetch('/api/fritzing-parts?q=led')).json(); return x.available === false ? 'Fritzing not installed (skipped)' : x.parts.length > 0; });
  await check('sketch runs in the simulator (Blink)', async () => {
    const b = await api('projects', { body: { name: 'Benchtop self-test blink', template: 'blink' } }); await B.load(b.id); await wait(500);
    B.setView('bb'); B.toggleSim(); await wait(300);
    const led = part('LED1'); const seen = new Set();
    for (let i = 0; i < 14; i++) { await wait(100); seen.add(S.sim.result.parts[led.id].state.brightness > 0.3); }
    B.toggleSim();
    window.__blinkId = b.id;
    return seen.size === 2 ? 'LED toggled' : false;
  });
  for (const id of [r.id, window.__blinkId]) if (id) await api(`projects/${id}`, { method: 'DELETE' }).catch(() => {});
  const ok = results.filter(x => x[1]).length;
  const box = document.createElement('div');
  box.id = 'selftest';
  box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:99;background:#fff;border:1px solid #ccd;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.2);padding:14px 18px;font:13px/1.55 var(--font);color:var(--text);min-width:380px';
  box.innerHTML = `<b>Self-test: ${ok}/${results.length} passed</b><button class="btn small" style="float:right" onclick="this.parentNode.remove()">×</button>` + results.map(([n, p, d]) => `<div style="color:${p ? '#11673a' : '#b3261e'}">${p ? '✓' : '✗'} ${n}${d ? ` <span style="color:#889">— ${d}</span>` : ''}</div>`).join('');
  document.body.appendChild(box);
  window.selftestResult = { ok, total: results.length, results };
  console.log('[selftest]', JSON.stringify(window.selftestResult));
  return window.selftestResult;
}
