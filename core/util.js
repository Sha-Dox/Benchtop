// Shared helpers used by the browser UI, the server, the MCP bridge and tests.
// Units: 1 unit = 0.01 inch (10 mil). The 0.1" breadboard pitch is 10 units.

export const PITCH = 10;

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const r2 = n => Math.round(n * 100) / 100;

export function uid(prefix = 'id') {
  return prefix + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

export function clone(o) {
  return o === undefined ? undefined : JSON.parse(JSON.stringify(o));
}

const SI = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

// "4.7kΩ" → 4700, "4k7" → 4700, "100nF" → 1e-7, "1M" → 1e6
export function parseValue(v) {
  if (typeof v === 'number') return v;
  if (v == null) return NaN;
  let s = String(v).trim().replace(/Ω|ohms?|F|H|V|A|Hz/gi, (m) => (m.toLowerCase() === 'm' ? m : '')).trim();
  s = s.replace(/\s+/g, '');
  // 4k7 style
  let m = s.match(/^(\d+)([pnuµμmkKMG])(\d+)$/);
  if (m) return parseFloat(m[1] + '.' + m[3]) * SI[m[2]];
  m = s.match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)([pnuµμmkKMG]?)$/i);
  if (!m) return NaN;
  return parseFloat(m[1]) * (m[2] ? SI[m[2]] : 1);
}

export function formatValue(n, unit = '') {
  if (!isFinite(n)) return '—';
  const a = Math.abs(n);
  const table = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
  if (a === 0) return '0' + unit;
  for (const [f, p] of table) {
    if (a >= f * 0.9995) {
      let x = n / f;
      const s = Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2);
      return s.replace(/\.?0+$/, '') + p + unit;
    }
  }
  return n.toExponential(2) + unit;
}

export const BAND_COLORS = ['#1b1b1b', '#7a4a21', '#d22f27', '#f07f1d', '#f3d21a', '#2f9e44', '#1f63c6', '#7b3fb6', '#8a8a8a', '#f4f4f4'];
export const BAND_NAMES = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];
export const GOLD = '#c9a43a', SILVER = '#bfc3c7';

// Four-band resistor colour code for a resistance in ohms.
export function resistorBands(ohms) {
  if (!isFinite(ohms) || ohms <= 0) return [BAND_COLORS[0], BAND_COLORS[0], BAND_COLORS[0], GOLD];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let sig = Math.round(ohms / Math.pow(10, exp));
  if (sig >= 100) { sig = Math.round(sig / 10); exp += 1; }
  const d1 = Math.floor(sig / 10), d2 = sig % 10;
  const mult = exp < 0 ? (exp === -1 ? GOLD : SILVER) : BAND_COLORS[Math.min(exp, 9)];
  return [BAND_COLORS[d1], BAND_COLORS[d2], mult, GOLD];
}

export function bandNames(ohms) {
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let sig = Math.round(ohms / Math.pow(10, exp));
  if (sig >= 100) { sig = Math.round(sig / 10); exp += 1; }
  const n = [BAND_NAMES[Math.floor(sig / 10)], BAND_NAMES[sig % 10], exp < 0 ? (exp === -1 ? 'gold' : 'silver') : BAND_NAMES[exp], 'gold'];
  return n;
}

// Transform a local point by an instance placement {x, y, rot, flip}.
export function xform(p, pl) {
  let x = p[0], y = p[1];
  if (pl.flip) x = -x;
  const r = ((pl.rot || 0) % 360 + 360) % 360;
  let X = x, Y = y;
  if (r === 90) { X = -y; Y = x; }
  else if (r === 180) { X = -x; Y = -y; }
  else if (r === 270) { X = y; Y = -x; }
  else if (r !== 0) {
    const a = r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    X = x * c - y * s; Y = x * s + y * c;
  }
  return [r2(X + (pl.x || 0)), r2(Y + (pl.y || 0))];
}

export function xformBox(b, pl) {
  const pts = [[b[0], b[1]], [b[0] + b[2], b[1]], [b[0], b[1] + b[3]], [b[0] + b[2], b[1] + b[3]]].map(p => xform(p, pl));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}

export function transformAttr(pl) {
  let t = `translate(${r2(pl.x || 0)} ${r2(pl.y || 0)})`;
  if (pl.rot) t += ` rotate(${pl.rot})`;
  if (pl.flip) t += ' scale(-1 1)';
  return t;
}

export function snap(v, g = PITCH) { return Math.round(v / g) * g; }

export function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

export function distToSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function segSegDist(a, b, c, d) {
  if (segIntersect(a, b, c, d)) return 0;
  return Math.min(distToSeg(a, c, d), distToSeg(b, c, d), distToSeg(c, a, b), distToSeg(d, a, b));
}

function segIntersect(p1, p2, p3, p4) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function slug(s) {
  return String(s || 'untitled').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'untitled';
}

export const VIEWS = ['bb', 'sch', 'pcb'];
export const VIEW_NAMES = { bb: 'Breadboard', sch: 'Schematic', pcb: 'PCB', code: 'Code' };
