// Circuit simulator: modified nodal analysis + Newton-Raphson with source stepping.
// - simulate(doc): DC operating point (used by Check, the agent API and quick previews)
// - new Transient(doc): time-stepped simulation (capacitors charge, inductors, 555 timers blink, oscilloscope traces)
// Results explain problems (burnt LEDs, shorts, overloaded pins) in plain words.
import { getDef, defaultProps, pinsOf } from './library.js';
import { computeNets } from './netlist.js';
import { formatValue, parseValue } from './util.js';

const VT = 0.025852;
const GMIN = 1e-9;

function solveLinear(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let piv = c, best = Math.abs(A[c][c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r][c]); if (v > best) { best = v; piv = r; } }
    if (best < 1e-30) { A[c][c] = 1e-12; piv = c; }
    if (piv !== c) { [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]]; }
    const d = A[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (!f) continue;
      const Ar = A[r], Ac = A[c];
      for (let k = c; k < n; k++) Ar[k] -= f * Ac[k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

// exp with linear continuation above xc (keeps Newton stable)
function lexp(x, xc) {
  if (x <= xc) { const e = Math.exp(x); return [e, e]; }
  const e = Math.exp(xc);
  return [e * (1 + x - xc), e];
}

const evalDiode = (e, vd) => {
  const n = e.nf || (e.led ? 2 : 1.9), nvt = n * VT;
  const iref = e.led ? 0.02 : 0.01;
  const xs = e.vf / nvt;
  const Is = iref / Math.exp(xs);
  const [ex, dex] = lexp(vd / nvt, xs + 4);
  return [Is * (ex - 1), Is * dex / nvt];
};

const evalBJT = (e, vb, vc, ve) => {
  const s = e.pnp ? -1 : 1;
  const vbe = s * (vb - ve), vbc = s * (vb - vc);
  const Is = 1e-14, bf = e.beta || 150, br = 1, xc = 40;
  const [ef, def_] = lexp(vbe / VT, xc), [er, der] = lexp(vbc / VT, xc);
  const If = Is * (ef - 1), Ir = Is * (er - 1), gf = Is * def_ / VT, gr = Is * der / VT;
  const ic = If - Ir * (1 + 1 / br), ib = If / bf + Ir / br;
  const Jc = [gf - gr * (1 + 1 / br), gr * (1 + 1 / br), -gf];
  const Jb = [gf / bf + gr / br, -gr / br, -gf / bf];
  return { ic: s * ic, ib: s * ib, Jc, Jb };
};

const evalMOS = (e, vg, vd, vs) => {
  const s = e.p ? -1 : 1;
  let VG = s * vg, VD = s * vd, VS = s * vs, swapped = false;
  if (VD < VS) { [VD, VS] = [VS, VD]; swapped = true; }
  const vgs = VG - VS, vds = VD - VS, k = e.k || 5, sm = 0.05;
  const z = (vgs - e.vth) / sm;
  const vov = z > 30 ? vgs - e.vth : sm * Math.log1p(Math.exp(z));
  const dvov = z > 30 ? 1 : 1 / (1 + Math.exp(-z));
  let id, gm, gds;
  if (vds < vov) { id = k * (vov * vds - vds * vds / 2); gm = k * vds * dvov; gds = k * (vov - vds); }
  else { id = k / 2 * vov * vov * (1 + 0.01 * vds); gm = k * vov * dvov * (1 + 0.01 * vds); gds = k / 2 * vov * vov * 0.01; }
  return { id: s * (swapped ? -1 : 1) * id, gm, gds, swapped };
};

const NODE_KEYS = ['a', 'b', 'k', 'p', 'm', 'c', 'e', 'd', 'g', 's', 'in', 'out', 'gnd', 'ctl', 'ref', 'com', 'no', 'nc', 'vcc', 'trig', 'thres', 'ctrl', 'dis', 'reset'];

// Microcontroller pin drive. mode: INPUT | INPUT_PULLUP | HIGH | LOW | PWM:<0..255>
function ioDrive(mode, logic) {
  if (!mode || mode === 'INPUT' || mode === 'OUTPUT') return mode === 'OUTPUT' ? { v: 0, r: 25 } : null;
  if (mode === 'HIGH') return { v: logic, r: 25 };
  if (mode === 'LOW') return { v: 0, r: 25 };
  if (mode === 'INPUT_PULLUP') return { v: logic, r: 35000 };
  if (mode.startsWith('PWM:')) return { v: logic * Math.max(0, Math.min(255, Number(mode.slice(4)))) / 255, r: 25 };
  return null;
}

// Compile a document into a solvable circuit.
export class Circuit {
  constructor(doc, nc = computeNets(doc), opts = {}) {
    this.doc = doc; this.nc = nc;
    this.io = opts.io || null; // (partId) → {pin: mode} overrides (running sketch)
    const { uf } = nc;
    this.nodeOf = new Map();
    let nNodes = 0;
    this.elements = [];
    this.partEls = new Map();
    this.groundRoot = null;
    for (const part of Object.values(doc.parts)) {
      const def = getDef(part.type);
      if (!def.sim || !(def.board || /battery|supply|dc-jack/.test(part.type))) continue;
      const g = pinsOf(part.type, part.props).find(p => p.kind === 'gnd');
      if (g) { this.groundRoot = uf.find(part.id + ':' + g.id); break; }
    }
    const node = (partId, pin) => {
      if (pin.startsWith('#')) { const k = partId + pin; if (!this.nodeOf.has(k)) this.nodeOf.set(k, ++nNodes); return this.nodeOf.get(k); }
      const r = uf.find(partId + ':' + pin);
      if (r === this.groundRoot) return 0;
      if (!this.nodeOf.has(r)) this.nodeOf.set(r, ++nNodes);
      return this.nodeOf.get(r);
    };
    for (const part of Object.values(doc.parts)) {
      const def = getDef(part.type);
      if (!def.sim) continue;
      const props = { ...defaultProps(def), ...part.props };
      let els;
      try { els = def.sim(props) || []; } catch { els = []; }
      const mapped = els.map(e => {
        const m = { ...e, part: part.id, key: part.id + '/' + e.n };
        for (const k of NODE_KEYS) if (typeof e[k] === 'string') m['_' + k] = node(part.id, e[k]);
        return m;
      });
      this.partEls.set(part.id, mapped);
      this.elements.push(...mapped);
    }
    this.N = nNodes;
    this.x = new Array(nNodes + 1).fill(0);
    this.state = new Map(); // element key → {v (cap), i (inductor), q (555), on (relay)}
    for (const e of this.elements) {
      if (e.t === 'T555') this.state.set(e.key, { q: true });
      if (e.t === 'RELAY') this.state.set(e.key, { on: false });
      if (e.t === 'C') this.state.set(e.key, { v: 0 });
      if (e.t === 'L') this.state.set(e.key, { i: 0 });
    }
    this.t = 0;
    this.iters = 0;
  }

  V(i) { return i === 0 ? 0 : this.x[i]; }
  ioMode(e) {
    const o = this.io?.(e.part);
    if (o && e.pin in o) return o[e.pin];
    const part = this.doc.parts[e.part];
    return part?.props?.io?.[e.pin];
  }

  // One Newton solve. dt = null → DC (capacitors open, inductors short).
  newton(dt, alpha, maxIt) {
    const N = this.N, els = this.elements, st = this.state;
    const V = i => (i === 0 ? 0 : this.x[i]);
    for (let it = 0; it < maxIt; it++) {
      this.iters++;
      const G = Array.from({ length: N + 1 }, () => new Float64Array(N + 1));
      const I = new Float64Array(N + 1);
      const cond = (a, b, g) => { G[a][a] += g; G[b][b] += g; G[a][b] -= g; G[b][a] -= g; };
      const inj = (a, i) => { I[a] += i; };
      const vsrc = (p, m, v, r) => { const g = 1 / Math.max(1e-3, r); cond(p, m, g); inj(p, v * g); inj(m, -v * g); };
      for (let i = 1; i <= N; i++) G[i][i] += GMIN;
      for (const e of els) {
        switch (e.t) {
          case 'R': cond(e._a, e._b, 1 / Math.max(1e-4, e.r)); break;
          case 'SW': cond(e._a, e._b, e.closed ? 100 : 1e-10); break;
          case 'V': vsrc(e._p, e._m, e.v * alpha, e.r || 1e-3); break;
          case 'IO': { const d = ioDrive(this.ioMode(e), e.logic); if (d) vsrc(e._p, e._m, d.v * alpha, d.r); break; }
          case 'I': inj(e._p, e.i * alpha); inj(e._m, -e.i * alpha); break;
          case 'C': {
            if (dt) { const g = e.c / dt, vp = st.get(e.key).v; cond(e._a, e._b, g); inj(e._a, g * vp); inj(e._b, -g * vp); }
            break;
          }
          case 'L': {
            if (!dt) { cond(e._a, e._b, 100); break; }
            const g = dt / e.l, ip = st.get(e.key).i;
            cond(e._a, e._b, g); inj(e._a, -ip); inj(e._b, ip);
            break;
          }
          case 'REG': {
            const vin = V(e._in) - V(e._gnd);
            const target = Math.max(0, Math.min(e.v * alpha, vin - (e.drop || 2)));
            cond(e._out, e._gnd, 10); inj(e._out, target * 10); inj(e._gnd, -target * 10);
            cond(e._in, e._gnd, 1 / 2000);
            break;
          }
          case 'RELAY': {
            const on = st.get(e.key).on;
            cond(e._com, e._no, on ? 100 : 1e-10); cond(e._com, e._nc, on ? 1e-10 : 100);
            break;
          }
          case 'T555': {
            const q = st.get(e.key).q, vcc = V(e._vcc) - V(e._gnd);
            cond(e._vcc, e._ctrl, 1 / 5000); cond(e._ctrl, e._gnd, 1 / 10000); cond(e._vcc, e._gnd, 1 / 10000);
            vsrc(e._out, e._gnd, q ? Math.max(0, vcc - 1.5) : 0, 10);
            cond(e._dis, e._gnd, q ? 1e-10 : 1 / 15);
            break;
          }
          case 'D': {
            const vd = V(e._a) - V(e._k);
            const [id, gd] = evalDiode(e, vd);
            const g = gd + 1e-12;
            cond(e._a, e._k, g);
            const ieq = id - g * vd;
            inj(e._a, -ieq); inj(e._k, ieq);
            break;
          }
          case 'Q': {
            const vb = V(e._b), vc = V(e._c), ve = V(e._e);
            const q = evalBJT(e, vb, vc, ve);
            const nodes = [e._b, e._c, e._e];
            const ie = -(q.ic + q.ib);
            const Je = [0, 1, 2].map(j => -(q.Jc[j] + q.Jb[j]));
            const vs = [vb, vc, ve];
            for (const [t, it0, J] of [[e._c, q.ic, q.Jc], [e._b, q.ib, q.Jb], [e._e, ie, Je]]) {
              let lin = it0;
              for (let j = 0; j < 3; j++) { G[t][nodes[j]] += J[j]; lin -= J[j] * vs[j]; }
              I[t] -= lin;
            }
            break;
          }
          case 'M': {
            const vg = V(e._g), vd = V(e._d), vs = V(e._s);
            const m = evalMOS(e, vg, vd, vs);
            let J = [m.gm, m.gds, -(m.gm + m.gds)];
            if (m.swapped) J = [-m.gm, m.gm + m.gds, -m.gds];
            const nodes = [e._g, e._d, e._s], vs3 = [vg, vd, vs];
            let lin = m.id;
            for (let j = 0; j < 3; j++) { G[e._d][nodes[j]] += J[j]; G[e._s][nodes[j]] -= J[j]; lin -= J[j] * vs3[j]; }
            I[e._d] -= lin; I[e._s] += lin;
            break;
          }
          default: break;
        }
      }
      const A = [], b = [];
      for (let i = 1; i <= N; i++) { A.push(Array.from(G[i]).slice(1)); b.push(I[i]); }
      const sol = N ? solveLinear(A, b) : [];
      let maxd = 0;
      for (let i = 1; i <= N; i++) {
        let d = sol[i - 1] - this.x[i];
        if (!isFinite(d)) d = 0;
        if (Math.abs(d) > 2) d = Math.sign(d) * 2;
        maxd = Math.max(maxd, Math.abs(d));
        this.x[i] += d;
      }
      if (maxd < 1e-7 && it > 1) return true;
    }
    return false;
  }

  // Solve with discrete-state iteration (relays, 555) and source stepping as a fallback.
  solve(dt = null) {
    let ok = false;
    for (let outer = 0; outer < 6; outer++) {
      ok = this.newton(dt, 1, dt ? 60 : 250);
      if (!ok) {
        const save = this.x.slice();
        this.x.fill(0);
        let good = true;
        for (let k = 1; k <= 40; k++) if (!this.newton(dt, k / 40, 200)) good = false;
        ok = this.newton(dt, 1, 300) || good;
        if (!ok && dt) this.x = save;
      }
      if (!this.updateDiscrete()) break;
    }
    return ok;
  }

  updateDiscrete() {
    let changed = false;
    for (const e of this.elements) {
      if (e.t === 'RELAY') {
        const s = this.state.get(e.key), on = (this.V(e._ctl) - this.V(e._ref)) > (e.thr || 2);
        if (on !== s.on) { s.on = on; changed = true; }
      } else if (e.t === 'T555') {
        const s = this.state.get(e.key);
        const vg = this.V(e._gnd), vcc = this.V(e._vcc) - vg, vctl = this.V(e._ctrl) - vg;
        let q = s.q;
        if (vcc < 1.5 || (this.V(e._reset) - vg) < 0.7) q = false;
        else if (this.V(e._trig) - vg < vctl / 2) q = true;
        else if (this.V(e._thres) - vg > vctl) q = false;
        if (q !== s.q) { s.q = q; changed = true; }
      }
    }
    return changed;
  }

  // After a transient step: remember capacitor voltages / inductor currents.
  commitState(dt) {
    for (const e of this.elements) {
      if (e.t === 'C') this.state.get(e.key).v = this.V(e._a) - this.V(e._b);
      if (e.t === 'L') { const s = this.state.get(e.key); s.i = s.i + dt / e.l * (this.V(e._a) - this.V(e._b)); }
    }
    this.t += dt;
  }

  elCurrent(e) {
    const V = i => this.V(i);
    switch (e.t) {
      case 'R': return (V(e._a) - V(e._b)) / Math.max(1e-4, e.r);
      case 'SW': return (V(e._a) - V(e._b)) * (e.closed ? 100 : 1e-10);
      case 'V': return (e.v - (V(e._p) - V(e._m))) / Math.max(1e-3, e.r || 1e-3);
      case 'IO': { const d = ioDrive(this.ioMode(e), e.logic); return d ? (d.v - (V(e._p) - V(e._m))) / d.r : 0; }
      case 'I': return e.i;
      case 'D': return evalDiode(e, V(e._a) - V(e._k))[0];
      case 'Q': return evalBJT(e, V(e._b), V(e._c), V(e._e)).ic;
      case 'M': return evalMOS(e, V(e._g), V(e._d), V(e._s)).id;
      case 'L': return this.state.get(e.key)?.i ?? 0;
      case 'C': return 0;
      default: return 0;
    }
  }

  results(extra = {}) {
    const { doc, nc } = this;
    const adj = new Map();
    const link = (a, b) => { if (a == null || b == null) return; if (!adj.has(a)) adj.set(a, new Set()); if (!adj.has(b)) adj.set(b, new Set()); adj.get(a).add(b); adj.get(b).add(a); };
    for (const e of this.elements) {
      if (e.t === 'R' || (e.t === 'SW' && e.closed) || e.t === 'V' || e.t === 'D' || e.t === 'L' || e.t === 'C') link(e._a ?? e._p, e._b ?? e._k ?? e._m);
      if (e.t === 'IO' && ioDrive(this.ioMode(e), e.logic)) link(e._p, e._m);
      if (e.t === 'Q') { link(e._b, e._e); link(e._c, e._e); }
      if (e.t === 'M') link(e._d, e._s);
      if (e.t === 'REG') { link(e._out, e._gnd); link(e._in, e._gnd); }
      if (e.t === 'RELAY') link(e._com, this.state.get(e.key).on ? e._no : e._nc);
      if (e.t === 'T555') { link(e._vcc, e._gnd); link(e._ctrl, e._gnd); link(e._out, e._gnd); if (!this.state.get(e.key).q) link(e._dis, e._gnd); }
      if (e.t === 'I') link(e._p, e._m);
    }
    const grounded = new Set([0]);
    const stack = [0];
    while (stack.length) { const n = stack.pop(); for (const m of adj.get(n) || []) if (!grounded.has(m)) { grounded.add(m); stack.push(m); } }

    const parts = {}, warnings = [], pinV = {};
    const V = i => this.V(i);
    for (const part of Object.values(doc.parts)) {
      const def = getDef(part.type);
      const props = { ...defaultProps(def), ...part.props };
      const els = this.partEls.get(part.id) || [];
      const r = { v: {}, i: {}, t: this.t, hist: extra.hist?.get(part.id), io: this.io?.(part.id) };
      for (const p of pinsOf(part.type, part.props)) {
        const k = part.id + ':' + p.id;
        const root = nc.uf.find(k);
        const n = root === this.groundRoot ? 0 : this.nodeOf.get(root);
        if (n == null || !grounded.has(n)) continue;
        r.v[p.id] = V(n);
        pinV[k] = V(n);
      }
      for (const e of els) r.i[e.n] = this.elCurrent(e);
      let st = null;
      if (def.simState) { try { st = def.simState(props, r); } catch { st = null; } }
      parts[part.id] = { state: st, v: r.v, i: r.i };
      explain(part, def, props, r, els, warnings, V);
      if (def.simWarn) { try { const m = def.simWarn(props, r, st); if (m) warnings.push({ part: part.id, label: part.label, level: m.level || 'warn', msg: `${part.label}: ${m.msg}` }); } catch { /* ignore */ } }
    }
    if (!this.groundRoot && this.elements.some(e => e.t === 'V')) warnings.push({ level: 'info', msg: 'No ground reference found — voltages are measured relative to an arbitrary point.' });
    const nets = {};
    for (const n of nc.nets) { const k = n.keys.find(kk => pinV[kk] != null); nets[n.name] = k ? pinV[k] : null; }
    return { ok: extra.ok ?? true, iterations: this.iters, t: this.t, parts, pinV, nets, warnings };
  }

  // Does this circuit change over time (so it's worth animating)?
  get dynamic() { return this.elements.some(e => e.t === 'C' || e.t === 'L' || e.t === 'T555'); }
}

export function simulate(doc, nc = computeNets(doc), opts = {}) {
  const c = new Circuit(doc, nc, opts);
  const ok = c.solve(null);
  return c.results({ ok });
}

// Time-stepped simulation. step(seconds) advances the circuit; results() reports the latest state.
export class Transient {
  constructor(doc, nc = computeNets(doc), opts = {}) {
    this.c = new Circuit(doc, nc, opts);
    this.maxStep = opts.maxStep || 1e-3;
    this.hist = new Map(); // scope part id → {t:[], ch1:[], ch2:[]}
    this.scopes = Object.values(doc.parts).filter(p => p.type === 'oscilloscope');
    this.window = opts.window || 2;
    this.ok = true;
    if (opts.prev) this.adopt(opts.prev);
  }
  // keep capacitor charge / 555 state when the circuit is edited while running
  adopt(prev) {
    for (const [k, s] of prev.c.state) if (this.c.state.has(k)) Object.assign(this.c.state.get(k), s);
    this.c.t = prev.c.t;
    for (const [k, h] of prev.hist) this.hist.set(k, h);
  }
  get t() { return this.c.t; }
  step(seconds) {
    const n = Math.max(1, Math.ceil(seconds / this.maxStep));
    const dt = seconds / n;
    for (let i = 0; i < n; i++) {
      this.ok = this.c.solve(dt) && this.ok;
      this.c.commitState(dt);
      this.sample();
    }
  }
  sample() {
    for (const s of this.scopes) {
      const v = (pin) => { const k = s.id + ':' + pin; const root = this.c.nc.uf.find(k); const n = root === this.c.groundRoot ? 0 : this.c.nodeOf.get(root); return n == null ? 0 : this.c.V(n); };
      let h = this.hist.get(s.id);
      if (!h) { h = { t: [], ch1: [], ch2: [] }; this.hist.set(s.id, h); }
      h.t.push(this.c.t); h.ch1.push(v('CH1') - v('GND')); h.ch2.push(v('CH2') - v('GND'));
      const cut = this.c.t - this.window;
      let drop = 0;
      while (drop < h.t.length && h.t[drop] < cut) drop++;
      if (drop > 200) { h.t.splice(0, drop); h.ch1.splice(0, drop); h.ch2.splice(0, drop); }
    }
  }
  results() { return this.c.results({ ok: this.ok, hist: this.hist }); }
}

function explain(part, def, props, r, els, warnings, V) {
  const L = part.label;
  const add = (level, msg) => warnings.push({ part: part.id, label: L, level, msg });
  for (const e of els) {
    const i = r.i[e.n] ?? 0;
    if (e.t === 'D' && e.led) {
      if (i > 0.045) add('error', `${L} is getting ${formatValue(i, 'A')} — it would burn out! Add a resistor (≈220Ω) in series.`);
      else if (i > 0.025) add('warn', `${L} is getting ${formatValue(i, 'A')}, a bit more than the ~20 mA an LED likes. Use a bigger resistor.`);
      const vr = V(e._k) - V(e._a);
      if (vr > 1.2 && i < 1e-4) add('warn', `${L} is the wrong way round (reverse-biased by ${vr.toFixed(1)}V). Turn it so the long leg (+) points to the positive side.`);
    }
    if (e.t === 'R' && part.type === 'resistor') {
      const pw = i * i * e.r;
      if (pw > 0.25) add('error', `${L} has to burn ${formatValue(pw, 'W')} — more than a ¼W resistor can take. It would get very hot.`);
    }
    if (e.t === 'IO' && Math.abs(i) > 0.04) add('error', `${L} pin ${e.pin} is ${i > 0 ? 'supplying' : 'sinking'} ${formatValue(Math.abs(i), 'A')} — an Arduino pin can only handle about 40 mA. Add a resistor or use a transistor.`);
    if (e.t === 'V') {
      const lim = def.board ? 0.5 : part.type === 'battery-9v' ? 0.5 : part.type === 'battery-coin' ? 0.05 : 2;
      if (i > lim) add('error', `Short circuit! ${L} is delivering ${formatValue(i, 'A')}. Check for a wire going straight from + to −.`);
    }
    if (e.t === 'Q') {
      const vbe = (V(e._b) - V(e._e)) * (e.pnp ? -1 : 1);
      if (vbe > 1.0) add('warn', `${L}: the base has no current-limiting resistor (Vbe ${vbe.toFixed(2)}V). Add ~1kΩ in series with the base.`);
    }
    if (e.t === 'C' && e.polar) {
      const vr = (r.v['-'] ?? 0) - (r.v['+'] ?? 0);
      if (vr > 0.5) add('error', `${L} is connected backwards (${vr.toFixed(1)}V reversed). Electrolytic capacitors can pop — put the striped (−) leg towards GND.`);
      const rating = parseFloat(props.voltage);
      const vv = Math.abs((r.v['+'] ?? 0) - (r.v['-'] ?? 0));
      if (rating && vv > rating) add('error', `${L} sees ${vv.toFixed(1)}V but is only rated for ${props.voltage}.`);
    }
  }
}

export { parseValue };
