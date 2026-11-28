// Tiny HTTP client for the Benchtop server, shared by the MCP server and the CLI.
// Starts the server in the background if it isn't running.
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = Number(process.env.BENCHTOP_PORT || 47820);
export const BASE = `http://127.0.0.1:${PORT}`;

async function healthy() {
  try { const r = await fetch(BASE + '/api/health', { signal: AbortSignal.timeout(1500) }); return r.ok && (await r.json()).app === 'benchtop'; }
  catch { return false; }
}

let started = false;
export async function ensureServer() {
  if (await healthy()) return;
  if (!started) {
    started = true;
    const logDir = path.join(process.env.HOME || '/tmp', 'Library', 'Logs');
    let out = 'ignore';
    try { fs.mkdirSync(logDir, { recursive: true }); out = fs.openSync(path.join(logDir, 'benchtop-server.log'), 'a'); } catch { /* ignore */ }
    const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { detached: true, stdio: ['ignore', out, out], env: process.env });
    child.unref();
  }
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 150)); if (await healthy()) return; }
  throw new Error(`Could not start the Benchtop server on port ${PORT}. Run: node ${path.join(ROOT, 'server/server.js')}`);
}

export async function call(method, p, body, { raw = false, source = 'agent' } = {}) {
  await ensureServer();
  const init = { method, headers: { 'x-benchtop-source': source } };
  if (body !== undefined) { init.body = JSON.stringify({ ...body, source }); init.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(BASE + '/api/' + p, init);
  if (raw) { if (!r.ok) throw new Error((await r.text()).slice(0, 300)); return Buffer.from(await r.arrayBuffer()); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data;
}

export const get = (p, o) => call('GET', p, undefined, o);
export const post = (p, b = {}, o) => call('POST', p, b, o);
export const proj = (p) => encodeURIComponent(p || 'current');
