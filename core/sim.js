// DC circuit simulator (modified nodal analysis + Newton-Raphson). Lights LEDs, spins motors,
// reads multimeters and explains problems (burnt LEDs, shorts, overloaded pins) in plain words.
import { getDef, defaultProps, pinsOf } from './library.js';
import { computeNets, splitKey } from './netlist.js';
import { formatValue } from './util.js';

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

export function simulate(doc, nc = computeNets(doc)) {
  const { uf } = nc;
  const nodeOf = new Map();
  let nNodes = 0;
  const elements = [];
  const partEls = new Map();

  // pick ground: a net containing a source's negative / board GND
  let groundRoot = null;
  for (const part of Object.values(doc.parts)) {
    const def = getDef(part.type);
    if (!def.sim) continue;
    const isSource = def.board || /battery|supply/.test(part.type);
    if (!isSource) continue;
    const g = pinsOf(part.type, part.props).find(p => p.kind === 'gnd');
    if (g) { groundRoot = uf.find(part.id + ':' + g.id); break; }
  }

  const node = (partId, pin) => {
    if (pin.startsWith('#')) { const k = partId + pin; if (!nodeOf.has(k)) nodeOf.set(k, ++nNodes); return nodeOf.get(k); }
    const r = uf.find(partId + ':' + pin);
    if (r === groundRoot) return 0;
    if (!nodeOf.has(r)) nodeOf.set(r, ++nNodes);
    return nodeOf.get(r);
  };

  for (const part of Object.values(doc.parts)) {
    const def = getDef(part.type);
    if (!def.sim) continue;
    const props = { ...defaultProps(def), ...part.props };
    let els;
    try { els = def.sim(props) || []; } catch { els = []; }
    const mapped = els.map(e => {
      const m = { ...e, part: part.id };
      for (const k of ['a', 'b', 'k', 'p', 'm', 'c', 'e', 'd', 'g', 's', 'in', 'out', 'gnd', 'ctl', 'ref', 'com', 'no', 'nc']) if (typeof e[k] === 'string') m['_' + k] = node(part.id, e[k]);
      if (e.t === 'Q') m._b = node(part.id, e.b);
      return m;
    });
    partEls.set(part.id, mapped);
    elements.push(...mapped);
  }

  const N = nNodes;
  let x = new Array(N + 1).fill(0);
  const V = i => (i === 0 ? 0 : x[i]);
  const relayState = new Map();

  const evalDiode = (e, vd) => {
    const n = e.nf || (e.led ? 2 : 1.9), nvt = n * VT;
    const iref = e.led ? 0.02 : 0.01;
    const xs = e.vf / nvt;
    const Is = iref / Math.exp(xs);
    const xc = xs + 4;
    const [ex, dex] = lexp(vd / nvt, xc);
    return [Is * (ex - 1), Is * dex / nvt];
  };

  const evalBJT = (e, vb, vc, ve) => {
    const s = e.pnp ? -1 : 1;
    const vbe = s * (vb - ve), vbc = s * (vb - vc);
    const Is = 1e-14, bf = e.beta || 150, br = 1, xc = 40;
    const [ef, def_] = lexp(vbe / VT, xc), [er, der] = lexp(vbc / VT, xc);
    const If = Is * (ef - 1), Ir = Is * (er - 1), gf = Is * def_ / VT, gr = Is * der / VT;
    const ic = If - Ir * (1 + 1 / br), ib = If / bf + Ir / br;
    // jacobian wrt (vb, vc, ve) in the NPN frame; sign flips cancel for PNP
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
    // current into drain terminal (original orientation)
    const dir = swapped ? -1 : 1;
    return { id: s * dir * id, gm, gds, swapped };
  };

  let converged = false, iters = 0, alpha = 1;
  const newton = (maxIt) => {
    for (let it = 0; it < maxIt; it++) {
      iters++;
      const G = Array.from({ length: N + 1 }, () => new Float64Array(N + 1));
      const I = new Float64Array(N + 1);
      const cond = (a, b, g) => { G[a][a] += g; G[b][b] += g; G[a][b] -= g; G[b][a] -= g; };
      const inj = (a, i) => { I[a] += i; };
      for (let i = 1; i <= N; i++) G[i][i] += GMIN;
      for (const e of elements) {
        switch (e.t) {
          case 'R': cond(e._a, e._b, 1 / Math.max(1e-4, e.r)); break;
          case 'SW': cond(e._a, e._b, e.closed ? 100 : 1e-10); break;
          case 'V': { const r = Math.max(1e-3, e.r || 1e-3), g = 1 / r, vv = e.v * alpha; cond(e._p, e._m, g); inj(e._p, vv * g); inj(e._m, -vv * g); break; }
          case 'I': inj(e._p, e.i * alpha); inj(e._m, -e.i * alpha); break;
          case 'REG': {
            const vin = V(e._in) - V(e._gnd);
            const target = Math.max(0, Math.min(e.v * alpha, vin - (e.drop || 2)));
            const g = 10; cond(e._out, e._gnd, g); inj(e._out, target * g); inj(e._gnd, -target * g);
            cond(e._in, e._gnd, 1 / 2000);
            break;
          }
          case 'RELAY': {
            const on = relayState.get(e);
            cond(e._com, e._no, on ? 100 : 1e-10); cond(e._com, e._nc, on ? 1e-10 : 100);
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
            const rows = [[e._c, q.ic, q.Jc], [e._b, q.ib, q.Jb], [e._e, ie, Je]];
            const vs = [vb, vc, ve];
            for (const [t, it0, J] of rows) {
              let lin = it0;
              for (let j = 0; j < 3; j++) { G[t][nodes[j]] += J[j]; lin -= J[j] * vs[j]; }
              I[t] -= lin;
            }
            break;
          }
          case 'M': {
            const vg = V(e._g), vd = V(e._d), vs = V(e._s);
            const m = evalMOS(e, vg, vd, vs);
            // linearise current into drain: id(vg, vd, vs) using gm/gds in the conducting frame
            let dVg = m.gm, dVd = m.gds, dVs = -(m.gm + m.gds);
            if (m.swapped) { // roles of d and s exchanged: current into d = -id'(vg, vs, vd)
              dVg = -m.gm; dVd = m.gm + m.gds; dVs = -m.gds;
            }
            const J = [dVg, dVd, dVs], nodes = [e._g, e._d, e._s], vs3 = [vg, vd, vs];
            let lin = m.id;
            for (let j = 0; j < 3; j++) { G[e._d][nodes[j]] += J[j]; G[e._s][nodes[j]] -= J[j]; lin -= J[j] * vs3[j]; }
            I[e._d] -= lin; I[e._s] += lin;
            break;
          }
          default: break;
        }
      }
      // ground row/col removed
      const A = [], b = [];
      for (let i = 1; i <= N; i++) { A.push(Array.from(G[i]).slice(1)); b.push(I[i]); }
      const sol = N ? solveLinear(A, b) : [];
      let maxd = 0;
      const nx = [0];
      for (let i = 1; i <= N; i++) {
        let d = sol[i - 1] - x[i];
        if (!isFinite(d)) d = 0;
        if (Math.abs(d) > 2) d = Math.sign(d) * 2;
        maxd = Math.max(maxd, Math.abs(d));
        nx.push(x[i] + d);
      }
      x = nx;
      if (maxd < 1e-7 && it > 1) return true;
    }
    return false;
  };
  for (let outer = 0; outer < 6; outer++) {
    for (const e of elements) if (e.t === 'RELAY') relayState.set(e, (V(e._ctl) - V(e._ref)) > (e.thr || 2));
    alpha = 1;
    converged = newton(250);
    if (!converged) {
      // source stepping: ramp every supply up from almost zero, reusing each solution as the next guess
      x = new Array(N + 1).fill(0);
      converged = true;
      for (let k = 1; k <= 40; k++) {
        alpha = k / 40;
        if (!newton(200)) { converged = false; }
      }
      alpha = 1;
      converged = newton(300) && converged || newton(300);
    }
    let changed = false;
    for (const e of elements) if (e.t === 'RELAY' && relayState.get(e) !== ((V(e._ctl) - V(e._ref)) > (e.thr || 2))) changed = true;
    if (!changed) break;
  }

  // ── results ──
  const elCurrent = (e) => {
    switch (e.t) {
      case 'R': return (V(e._a) - V(e._b)) / Math.max(1e-4, e.r);
      case 'SW': return (V(e._a) - V(e._b)) * (e.closed ? 100 : 1e-10);
      case 'V': return (e.v - (V(e._p) - V(e._m))) / Math.max(1e-3, e.r || 1e-3);
      case 'I': return e.i;
      case 'D': return evalDiode(e, V(e._a) - V(e._k))[0];
      case 'Q': return evalBJT(e, V(e._b), V(e._c), V(e._e)).ic;
      case 'M': return evalMOS(e, V(e._g), V(e._d), V(e._s)).id;
      default: return 0;
    }
  };

  // nodes with a real path to ground/sources (others are floating)
  const adj = new Map();
  const link = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); if (!adj.has(b)) adj.set(b, new Set()); adj.get(a).add(b); adj.get(b).add(a); };
  for (const e of elements) {
    if (e.t === 'R' || (e.t === 'SW' && e.closed) || e.t === 'V' || e.t === 'D') link(e._a ?? e._p, e._b ?? e._k ?? e._m);
    if (e.t === 'Q') { link(e._b, e._e); link(e._c, e._e); }
    if (e.t === 'M') link(e._d, e._s);
    if (e.t === 'REG') { link(e._out, e._gnd); link(e._in, e._gnd); }
    if (e.t === 'RELAY') { link(e._com, relayState.get(e) ? e._no : e._nc); }
    if (e.t === 'I') link(e._p, e._m);
  }
  const grounded = new Set([0]);
  const stack = [0];
  while (stack.length) { const n = stack.pop(); for (const m of adj.get(n) || []) if (!grounded.has(m)) { grounded.add(m); stack.push(m); } }

  const parts = {};
  const warnings = [];
  const pinV = {};
  for (const part of Object.values(doc.parts)) {
    const def = getDef(part.type);
    const props = { ...defaultProps(def), ...part.props };
    const els = partEls.get(part.id) || [];
    const r = { v: {}, i: {} };
    for (const p of pinsOf(part.type, part.props)) {
      const k = part.id + ':' + p.id;
      const root = uf.find(k);
      const n = root === groundRoot ? 0 : nodeOf.get(root);
      if (n == null) continue;
      if (!grounded.has(n)) continue;
      r.v[p.id] = V(n);
      pinV[k] = V(n);
    }
    for (const e of els) r.i[e.n] = elCurrent(e);
    let st = null;
    if (def.simState) { try { st = def.simState(props, r); } catch { st = null; } }
    parts[part.id] = { state: st, v: r.v, i: r.i };
    explain(part, def, props, r, st, els, warnings, V);
    if (def.simWarn) { try { const m = def.simWarn(props, r, st); if (m) warnings.push({ part: part.id, label: part.label, level: m.level || 'warn', msg: `${part.label}: ${m.msg}` }); } catch { /* ignore */ } }
  }
  if (!groundRoot && elements.some(e => e.t === 'V')) warnings.push({ level: 'info', msg: 'No ground reference found — voltages are measured relative to an arbitrary point.' });

  const nets = {};
  for (const n of nc.nets) {
    const k = n.keys.find(kk => pinV[kk] != null);
    nets[n.name] = k ? pinV[k] : null;
  }
  return { ok: converged, iterations: iters, parts, pinV, nets, warnings };
}

function explain(part, def, props, r, st, els, warnings, V) {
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
    if (e.t === 'V') {
      const lim = def.board ? 0.5 : part.type === 'battery-9v' ? 0.5 : 2;
      if (e.n.startsWith('IO_')) {
        const pin = e.n.slice(3);
        if (Math.abs(i) > 0.04) add('error', `${L} pin ${pin} is ${i > 0 ? 'supplying' : 'sinking'} ${formatValue(Math.abs(i), 'A')} — an Arduino pin can only handle about 40 mA. Add a resistor or use a transistor.`);
      } else if (i > lim) add('error', `Short circuit! ${L} is delivering ${formatValue(i, 'A')}. Check for a wire going straight from + to −.`);
    }
    if (e.t === 'Q' && Math.abs(r.i[e.n] ?? 0) >= 0) {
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
