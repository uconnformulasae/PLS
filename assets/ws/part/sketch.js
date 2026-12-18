/* Part Design: 2-D sketches (the Sketcher of FreeCAD / a SolidWorks sketch). Pure data and maths, no DOM.

   A sketch (millimeters, in its plane's u / v axes):
     pts   {id: {x, y, fixed?}}                 "O" is the sketch origin (always there, fixed)
     ents  {id: {t: "line", a, b, cons?}        a line between two points (cons: construction / centerline)
                | {t: "circle", c, r, cons?}    a circle (its radius is a variable)
                | {t: "arc", c, a, b, cons?}    an arc about c from a to b, counter-clockwise
                | {t: "point", p}}              a sketch point (hole centers for the Hole Wizard)
     cons  [{id, t, ...}]                       relations and dimensions (see RES below); a dimension has v (mm or
                                                degrees), expr? (an equation, e.g. "=t*2"), driven? (reference only)
     fillets {pointId: r}                       sketch fillets: the corner at a point where two lines meet, rounded
     seq                                        next id number

   solve(sk) moves the geometry so every relation and driving dimension holds (Newton steps of least norm, so
   what is not pinned down moves as little as it can) and returns the degrees of freedom and which points are
   fully defined, as SolidWorks colors them (blue under defined, black fully defined, red over defined).
   profile(sk) returns the closed regions of the sketch as polygons for extrude / revolve: every bounded face of
   the drawn lines and arcs, filled even-odd, so a circle inside a rectangle is a hole. */

export const EPS = 1e-9;
const hyp = Math.hypot;

export function newSketch() { return { pts: { O: { x: 0, y: 0, fixed: true } }, ents: {}, cons: [], fillets: {}, seq: 1 }; }
export const nid = (sk, p = "") => p + (sk.seq++);

// ------------------------------------------------------------------ building geometry (used by the tools and templates)
export function addPoint(sk, x, y) { const id = nid(sk, "p"); sk.pts[id] = { x, y }; return id; }
export function addLine(sk, a, b, cons = false) { const id = nid(sk, "e"); sk.ents[id] = { t: "line", a, b, ...(cons ? { cons: true } : {}) }; return id; }
export function addCircle(sk, c, r, cons = false) { const id = nid(sk, "e"); sk.ents[id] = { t: "circle", c, r, ...(cons ? { cons: true } : {}) }; return id; }
export function addArc(sk, c, a, b, cons = false) { const id = nid(sk, "e"); sk.ents[id] = { t: "arc", c, a, b, ...(cons ? { cons: true } : {}) }; return id; }
export function addSkPoint(sk, p) { const id = nid(sk, "e"); sk.ents[id] = { t: "point", p }; return id; }
export function addCon(sk, c) { const id = nid(sk, "c"); sk.cons.push({ id, ...c }); return id; }
/* A closed polyline through the given coordinates: points, lines, coincident by shared points. Returns {pts, lines}. */
export function polyline(sk, xy, closed = true) {
  const pts = xy.map(([x, y]) => addPoint(sk, x, y)), lines = [];
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) lines.push(addLine(sk, pts[i], pts[(i + 1) % pts.length]));
  return { pts, lines };
}
/* An axis-aligned rectangle (corner to corner) with its horizontal and vertical relations. */
export function rectangle(sk, x0, y0, x1, y1) {
  const { pts, lines } = polyline(sk, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  addCon(sk, { t: "horizontal", e: lines[0] }); addCon(sk, { t: "vertical", e: lines[1] });
  addCon(sk, { t: "horizontal", e: lines[2] }); addCon(sk, { t: "vertical", e: lines[3] });
  return { pts, lines };
}

// ------------------------------------------------------------------ what a relation needs of its selection
/* For the Add Relations list: kinds of the selection -> relations that apply (SolidWorks shows only these). */
export function relationsFor(sel, sk) {
  const k = sel.map((s) => (s.kind === "pt" ? "pt" : sk.ents[s.id]?.t)).filter(Boolean);
  const n = (t) => k.filter((x) => x === t).length, L = n("line"), P = n("pt") + n("point"), C = n("circle") + n("arc"), N = k.length;
  const out = [];
  if (N === 1 && L === 1) out.push("horizontal", "vertical", "fix");
  if (N === 2 && P === 2) out.push("coincident", "horizontal", "vertical");
  if (N === 1 && P === 1) out.push("fix");
  if (N === 2 && L === 2) out.push("parallel", "perpendicular", "equal", "collinear");
  if (N === 2 && L === 1 && P === 1) out.push("ptonline", "midpoint");
  if (N === 2 && C === 1 && P === 1) out.push("ptoncircle");
  if (N === 2 && L === 1 && C === 1) out.push("tangent");
  if (N === 2 && C === 2) out.push("equal", "concentric", "tangent");
  if (N === 3 && P === 2 && L === 1) out.push("symmetric");
  if (N >= 2 && L === N) { if (!out.includes("equal")) out.push("equal"); if (!out.includes("parallel")) out.push("parallel"); }
  if (N >= 2 && C === N && !out.includes("equal")) out.push("equal");
  return out;
}
export const REL_LABEL = { horizontal: "Horizontal", vertical: "Vertical", coincident: "Coincident", parallel: "Parallel", perpendicular: "Perpendicular",
  equal: "Equal", collinear: "Collinear", ptonline: "On line", midpoint: "Midpoint", ptoncircle: "On circle", tangent: "Tangent", concentric: "Concentric", symmetric: "Symmetric", fix: "Fix" };
export const REL_GLYPH = { horizontal: "—", vertical: "|", parallel: "∥", perpendicular: "⊥", equal: "=", collinear: "⋯", ptonline: "∈", midpoint: "M", ptoncircle: "◦", tangent: "T", concentric: "◎", symmetric: "⇹", fix: "⚓", coincident: "•" };
export const DIMS = new Set(["distance", "hdistance", "vdistance", "length", "radius", "diameter", "angle", "pldist"]);

/* Make relation(s) of a kind from a selection [{kind: "pt"|"ent", id}]. */
export function makeRelation(sk, kind, sel) {
  const ents = sel.filter((s) => s.kind === "ent").map((s) => s.id), pts = sel.filter((s) => s.kind === "pt").map((s) => s.id);
  for (const id of ents) if (sk.ents[id]?.t === "point") pts.push(sk.ents[id].p);
  const ptEnts = ents.filter((id) => sk.ents[id]?.t !== "point");
  const lines = ptEnts.filter((id) => sk.ents[id].t === "line"), round = ptEnts.filter((id) => /circle|arc/.test(sk.ents[id].t));
  const out = [];
  switch (kind) {
    case "horizontal": case "vertical":
      if (lines.length) lines.forEach((e) => out.push({ t: kind, e })); else if (pts.length === 2) out.push({ t: kind, a: pts[0], b: pts[1] }); break;
    case "coincident": out.push({ t: "coincident", a: pts[0], b: pts[1] }); break;
    case "fix": for (const p of pts) out.push({ t: "fix", p, x: sk.pts[p].x, y: sk.pts[p].y }); for (const e of lines) for (const p of [sk.ents[e].a, sk.ents[e].b]) out.push({ t: "fix", p, x: sk.pts[p].x, y: sk.pts[p].y }); break;
    case "parallel": case "perpendicular": case "collinear": for (let i = 1; i < lines.length; i++) out.push({ t: kind, e: lines[0], f: lines[i] }); break;
    case "equal": { const g = lines.length >= 2 ? lines : round; for (let i = 1; i < g.length; i++) out.push({ t: "equal", e: g[0], f: g[i] }); break; }
    case "ptonline": out.push({ t: "ptonline", p: pts[0], e: lines[0] }); break;
    case "midpoint": out.push({ t: "midpoint", p: pts[0], e: lines[0] }); break;
    case "ptoncircle": out.push({ t: "ptoncircle", p: pts[0], e: round[0] }); break;
    case "concentric": out.push({ t: "concentric", e: round[0], f: round[1] }); break;
    case "symmetric": out.push({ t: "symmetric", a: pts[0], b: pts[1], e: lines[0] }); break;
    case "tangent": {
      if (lines.length && round.length) out.push({ t: "tangent", e: lines[0], f: round[0] });
      else if (round.length === 2) { const g = geo(sk), c1 = g.center(round[0]), c2 = g.center(round[1]), d = hyp(c1[0] - c2[0], c1[1] - c2[1]), r1 = g.radius(round[0]), r2 = g.radius(round[1]);
        out.push({ t: "tangentcc", e: round[0], f: round[1], inside: Math.abs(d - Math.abs(r1 - r2)) < Math.abs(d - (r1 + r2)) }); }
      break;
    }
  }
  return out;
}

// ------------------------------------------------------------------ geometry access
export function geo(sk, X = null, idx = null) {
  const P = (id) => { const p = sk.pts[id]; if (!p) return [0, 0]; if (X && idx.has(id + ".x")) return [X[idx.get(id + ".x")], X[idx.get(id + ".y")]]; return [p.x, p.y]; };
  const R = (eid) => { const e = sk.ents[eid]; if (X && idx.has(eid + ".r")) return X[idx.get(eid + ".r")]; return e.r; };
  const center = (eid) => P(sk.ents[eid].c);
  const radius = (eid) => { const e = sk.ents[eid]; if (e.t === "circle") return R(eid); const c = P(e.c), a = P(e.a); return hyp(a[0] - c[0], a[1] - c[1]); };
  return { P, R, center, radius };
}

/* Residuals of one relation / dimension. g: geometry accessor. */
function residual(c, g, sk) {
  const P = g.P, E = (id) => sk.ents[id];
  const dir = (eid) => { const e = E(eid), a = P(e.a), b = P(e.b); return [b[0] - a[0], b[1] - a[1]]; };
  const len = (eid) => { const d = dir(eid); return hyp(d[0], d[1]); };
  const sizeOf = (eid) => (E(eid).t === "line" ? len(eid) : g.radius(eid));
  const cr = (u, v) => u[0] * v[1] - u[1] * v[0], dt = (u, v) => u[0] * v[0] + u[1] * v[1];
  const nrm = (u) => Math.max(EPS, hyp(u[0], u[1]));
  const lineDist = (p, eid) => { const e = E(eid), a = P(e.a), d = dir(eid); return cr(d, [p[0] - a[0], p[1] - a[1]]) / nrm(d); };
  const pair = (c) => (c.e ? [P(E(c.e).a), P(E(c.e).b)] : [P(c.a), P(c.b)]);
  switch (c.t) {
    case "coincident": { const a = P(c.a), b = P(c.b); return [a[0] - b[0], a[1] - b[1]]; }
    case "horizontal": { const [a, b] = pair(c); return [a[1] - b[1]]; }
    case "vertical": { const [a, b] = pair(c); return [a[0] - b[0]]; }
    case "fix": { const p = P(c.p); return [p[0] - c.x, p[1] - c.y]; }
    case "parallel": { const u = dir(c.e), v = dir(c.f); return [cr(u, v) / (nrm(u) * nrm(v))]; }
    case "perpendicular": { const u = dir(c.e), v = dir(c.f); return [dt(u, v) / (nrm(u) * nrm(v))]; }
    case "collinear": { const f = E(c.f); return [lineDist(P(f.a), c.e), lineDist(P(f.b), c.e)]; }
    case "equal": return [sizeOf(c.e) - sizeOf(c.f)];
    case "ptonline": return [lineDist(P(c.p), c.e)];
    case "midpoint": { const e = E(c.e), a = P(e.a), b = P(e.b), p = P(c.p); return [p[0] - (a[0] + b[0]) / 2, p[1] - (a[1] + b[1]) / 2]; }
    case "ptoncircle": { const p = P(c.p), o = g.center(c.e); return [hyp(p[0] - o[0], p[1] - o[1]) - g.radius(c.e)]; }
    case "concentric": { const a = g.center(c.e), b = g.center(c.f); return [a[0] - b[0], a[1] - b[1]]; }
    case "tangent": {
      const L = E(c.e), A = E(c.f), o = g.center(c.f);
      const at = A.t === "arc" ? [L.a, L.b].find((p) => p === A.a || p === A.b) : null;
      if (at) { const p = P(at), u = dir(c.e); return [dt([p[0] - o[0], p[1] - o[1]], u) / nrm(u)]; }   // joined at the arc's end: radius square to the line (well conditioned)
      return [Math.abs(lineDist(o, c.e)) - g.radius(c.f)];
    }
    case "tangentcc": { const a = g.center(c.e), b = g.center(c.f), d = hyp(a[0] - b[0], a[1] - b[1]); return [c.inside ? d - Math.abs(g.radius(c.e) - g.radius(c.f)) : d - g.radius(c.e) - g.radius(c.f)]; }
    case "symmetric": { const a = P(c.a), b = P(c.b), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], u = dir(c.e); return [lineDist(m, c.e), dt(u, [b[0] - a[0], b[1] - a[1]]) / nrm(u)]; }
    case "arc": { const e = E(c.e), o = P(e.c), a = P(e.a), b = P(e.b); return [hyp(a[0] - o[0], a[1] - o[1]) - hyp(b[0] - o[0], b[1] - o[1])]; }
    // ---- dimensions
    case "distance": { const a = P(c.a), b = P(c.b); return [hyp(a[0] - b[0], a[1] - b[1]) - c.v]; }
    case "hdistance": { const a = P(c.a), b = P(c.b); return [(b[0] - a[0]) * (c.s || 1) - c.v]; }
    case "vdistance": { const a = P(c.a), b = P(c.b); return [(b[1] - a[1]) * (c.s || 1) - c.v]; }
    case "length": return [len(c.e) - c.v];
    case "radius": return [g.radius(c.e) - c.v];
    case "diameter": return [2 * g.radius(c.e) - c.v];
    case "pldist": return [Math.abs(lineDist(P(c.p), c.e)) - c.v];
    case "angle": { const u = dir(c.e), v = dir(c.f); let a = Math.atan2(cr(u, v), dt(u, v)) * (c.s || 1) - c.v * Math.PI / 180; a = Math.atan2(Math.sin(a), Math.cos(a)); return [a]; }
  }
  return [];
}

/* The current value of a dimension (to show it, or to make a driven one). */
export function measure(sk, c) {
  const g = geo(sk), tmp = { ...c, v: 0 };
  const r = residual(tmp, g, sk)[0];
  return c.t === "angle" ? r * 180 / Math.PI : r;
}

// ------------------------------------------------------------------ the solver
function lin(A, b) {   // solve A x = b (small dense, partial pivoting); A n x n
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c]; if (Math.abs(d) < 1e-300) continue;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-300 ? 0 : r[n] / r[i]));
}

/* The variables: every point that is not fixed (x, y) and every circle's radius. hold: point ids held where they are. */
function variables(sk, hold = new Set()) {
  const keys = [], X = [], idx = new Map();
  const add = (k, v) => { idx.set(k, keys.length); keys.push(k); X.push(v); };
  for (const [id, p] of Object.entries(sk.pts)) if (!p.fixed && !hold.has(id)) { add(id + ".x", p.x); add(id + ".y", p.y); }
  for (const [id, e] of Object.entries(sk.ents)) if (e.t === "circle") add(id + ".r", e.r);
  return { keys, X, idx };
}
function activeCons(sk) {
  const out = sk.cons.filter((c) => !c.driven && !c.off);
  for (const [id, e] of Object.entries(sk.ents)) if (e.t === "arc") out.push({ id: "arc:" + id, t: "arc", e: id });
  return out;
}
/* Which variables a constraint reads (by running it with a recording accessor). */
function depsOf(c, sk, idx) {
  const used = new Set(), X0 = new Proxy([], { get: (t, k) => { if (typeof k === "string" && /^\d+$/.test(k)) used.add(+k); return 0.5; } });
  try { residual(c, geo(sk, X0, idx), sk); } catch { /* ignore */ }
  return [...used];
}
function system(sk, cons, vars) {
  const rows = [];
  for (const c of cons) { const deps = depsOf(c, sk, vars.idx); const r0 = residual(c, geo(sk, vars.X, vars.idx), sk); for (let k = 0; k < r0.length; k++) rows.push({ c, k, deps }); }
  return rows;
}
function evalSys(sk, rows, X, idx) {
  const g = geo(sk, X, idx), F = new Array(rows.length), J = rows.map(() => new Map());
  let last = null, lastR = null;
  for (let i = 0; i < rows.length; i++) {
    const { c, k, deps } = rows[i];
    if (c !== last) { last = c; lastR = residual(c, g, sk); }
    F[i] = lastR[k];
  }
  // Jacobian by central differences, constraint by constraint over its own variables
  const byCon = new Map(); rows.forEach((r, i) => { (byCon.get(r.c) || byCon.set(r.c, []).get(r.c)).push(i); });
  for (const [c, ri] of byCon) {
    for (const j of rows[ri[0]].deps) {
      const h = 1e-7 * Math.max(1, Math.abs(X[j])), x0 = X[j];
      X[j] = x0 + h; const rp = residual(c, geo(sk, X, idx), sk);
      X[j] = x0 - h; const rm = residual(c, geo(sk, X, idx), sk);
      X[j] = x0;
      ri.forEach((i, k) => { const d = (rp[rows[i].k] - rm[rows[i].k]) / (2 * h); if (d) J[i].set(j, d); });
    }
  }
  return { F, J };
}
function newton(sk, cons, vars, iters = 60) {
  const rows = system(sk, cons, vars), X = vars.X.slice(), n = X.length, m = rows.length;
  if (!m) return { ok: true, X, err: 0, rows };
  let err = Infinity;
  for (let it = 0; it < iters; it++) {
    const { F, J } = evalSys(sk, rows, X, vars.idx);
    err = Math.max(...F.map(Math.abs));
    if (err < 1e-9) return { ok: true, X, err, rows };
    if (!n) break;
    // least-norm step: dx = -J^T (J J^T + λ I)^-1 F
    const lam = 1e-10;
    const JJ = Array.from({ length: m }, (_, i) => { const row = new Array(m).fill(0); for (let k = 0; k < m; k++) { let s = 0; for (const [j, v] of J[i]) { const w = J[k].get(j); if (w) s += v * w; } row[k] = s; } row[i] += lam; return row; });
    const y = lin(JJ, F.map((f) => -f));
    const dx = new Array(n).fill(0); for (let i = 0; i < m; i++) for (const [j, v] of J[i]) dx[j] += v * y[i];
    // damped: do not jump more than the sketch's size
    let scale = 1, big = 0; for (const d of dx) big = Math.max(big, Math.abs(d));
    const lim = 10 * Math.max(10, ...X.map(Math.abs)); if (big > lim) scale = lim / big;
    for (let j = 0; j < n; j++) X[j] += scale * dx[j];
  }
  const { F } = evalSys(sk, rows, X, vars.idx); err = Math.max(...F.map(Math.abs));
  return { ok: err < 1e-7, X, err, rows };
}
function writeBack(sk, vars, X) {
  vars.keys.forEach((k, i) => { const [id, f] = [k.slice(0, k.lastIndexOf(".")), k.slice(k.lastIndexOf(".") + 1)]; if (f === "r") sk.ents[id].r = X[i]; else sk.pts[id][f] = X[i]; });
}

/* Rank and the determined variables of J (rows: equations), by row reduction. */
function analyze(J, n) {
  const R = J.map((row) => { const a = new Array(n).fill(0); for (const [j, v] of row) a[j] = v; return a; });
  const piv = []; let r = 0;
  for (let c = 0; c < n && r < R.length; c++) {
    let p = r, best = 0; for (let i = r; i < R.length; i++) if (Math.abs(R[i][c]) > best) { best = Math.abs(R[i][c]); p = i; }
    if (best < 1e-8) continue;
    [R[r], R[p]] = [R[p], R[r]];
    const d = R[r][c]; for (let k = c; k < n; k++) R[r][k] /= d;
    for (let i = 0; i < R.length; i++) if (i !== r && Math.abs(R[i][c]) > 0) { const f = R[i][c]; for (let k = c; k < n; k++) R[i][k] -= f * R[r][k]; }
    piv.push(c); r++;
  }
  const isPiv = new Set(piv), free = [...Array(n).keys()].filter((c) => !isPiv.has(c));
  const det = new Array(n).fill(false);
  piv.forEach((c, i) => { det[c] = free.every((f) => Math.abs(R[i][f]) < 1e-7); });
  return { rank: piv.length, det };
}

/* Solve the sketch in place. opts.hold: point ids to keep where they are (dragging). Returns the status. */
export function solve(sk, opts = {}) {
  const cons = activeCons(sk);
  let vars = variables(sk, opts.hold || new Set()), res = newton(sk, cons, vars);
  if (!res.ok && opts.hold?.size) { vars = variables(sk); res = newton(sk, cons, vars); }
  if (res.ok || opts.force) writeBack(sk, vars, res.X);
  return Object.assign(status(sk), { ok: res.ok, err: res.err });
}
/* Degrees of freedom, redundancy and the fully defined points / entities, at the current geometry. */
export function status(sk) {
  const cons = activeCons(sk), vars = variables(sk), rows = system(sk, cons, vars);
  const { J, F } = evalSys(sk, rows, vars.X.slice(), vars.idx);
  const { rank, det } = analyze(J, vars.X.length);
  const dof = vars.X.length - rank, redundant = rows.length - rank, err = F.length ? Math.max(...F.map(Math.abs)) : 0;
  const ptDef = {}; for (const [id, p] of Object.entries(sk.pts)) ptDef[id] = p.fixed || (det[vars.idx.get(id + ".x")] && det[vars.idx.get(id + ".y")]);
  const entDef = {};
  for (const [id, e] of Object.entries(sk.ents)) {
    const ps = e.t === "line" ? [e.a, e.b] : e.t === "circle" ? [e.c] : e.t === "arc" ? [e.c, e.a, e.b] : [e.p];
    entDef[id] = ps.every((p) => ptDef[p]) && (e.t !== "circle" || det[vars.idx.get(id + ".r")]);
  }
  const state = err > 1e-6 ? "over" : dof === 0 ? (redundant > 0 ? "redundant" : "full") : "under";
  return { dof, redundant, state, ptDef, entDef };
}
export const STATE_LABEL = { under: "Under defined", full: "Fully defined", over: "Over defined (conflicting relations)", redundant: "Fully defined, redundant relations" };

/* Would adding these constraints still solve? Adds them and solves; on failure takes them back. */
export function tryAdd(sk, list) {
  const before = JSON.stringify(sk);
  for (const c of list) addCon(sk, c);
  const st = solve(sk);
  if (st.ok) return { ok: true, st };
  const old = JSON.parse(before); for (const k of Object.keys(sk)) delete sk[k]; Object.assign(sk, old);
  return { ok: false };
}

// ------------------------------------------------------------------ profiles: closed regions for extrude / revolve
const segsFor = (r, sweep, tol = 0.01) => Math.max(4, Math.min(256, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(-1, 1 - tol / Math.max(r, 1e-6)))))));
export function arcPoints(c, r, a0, sweep, tol) {
  const n = segsFor(r, sweep, tol), out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + sweep * i / n; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  return out;
}
export function arcSweep(c, a, b) { const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]); let a1 = Math.atan2(b[1] - c[1], b[0] - c[0]); while (a1 <= a0 + 1e-12) a1 += 2 * Math.PI; return [a0, a1 - a0]; }

/* The sketch's drawn (non-construction) curves as polylines, with the sketch fillets applied: [{pts: [[x,y]...], closed}] */
export function curves(sk, tol = 0.01) {
  const g = geo(sk), out = [];
  const lines = Object.entries(sk.ents).filter(([, e]) => e.t === "line" && !e.cons).map(([id, e]) => ({ id, a: e.a, b: e.b, A: g.P(e.a), B: g.P(e.b) }));
  // sketch fillets: trim the two lines meeting at the point, add the arc
  const extra = [];
  for (const [pid, r] of Object.entries(sk.fillets || {})) {
    const at = lines.filter((l) => l.a === pid || l.b === pid); if (at.length !== 2 || !(r > 0)) continue;
    const V = g.P(pid), dirs = at.map((l) => { const o = l.a === pid ? l.B : l.A, d = [o[0] - V[0], o[1] - V[1]], L = hyp(...d); return { l, d: [d[0] / L, d[1] / L], L }; });
    const cosT = dirs[0].d[0] * dirs[1].d[0] + dirs[0].d[1] * dirs[1].d[1], th = Math.acos(Math.max(-1, Math.min(1, cosT)));
    if (th < 1e-3 || th > Math.PI - 1e-3) continue;
    const t = r / Math.tan(th / 2); if (t >= Math.min(dirs[0].L, dirs[1].L) - 1e-6) continue;
    const T = dirs.map(({ d }) => [V[0] + d[0] * t, V[1] + d[1] * t]);
    const bis = [dirs[0].d[0] + dirs[1].d[0], dirs[0].d[1] + dirs[1].d[1]], bl = hyp(...bis), h = r / Math.sin(th / 2);
    const C = [V[0] + bis[0] / bl * h, V[1] + bis[1] / bl * h];
    dirs.forEach(({ l }, i) => { if (l.a === pid) l.A = T[i]; else l.B = T[i]; });
    let [a0, sw] = arcSweep(C, T[0], T[1]); if (sw > Math.PI) [a0, sw] = arcSweep(C, T[1], T[0]);
    extra.push(arcPoints(C, r, a0, sw, tol));
  }
  for (const l of lines) out.push({ pts: [l.A, l.B], closed: false, id: l.id });
  for (const p of extra) out.push({ pts: p, closed: false, fillet: true });
  for (const [id, e] of Object.entries(sk.ents)) {
    if (e.cons) continue;
    if (e.t === "circle") { const c = g.P(e.c), pts = arcPoints(c, e.r, 0, 2 * Math.PI, tol); pts.pop(); out.push({ pts, closed: true, id }); }
    if (e.t === "arc") { const c = g.P(e.c), a = g.P(e.a), b = g.P(e.b), [a0, sw] = arcSweep(c, a, b); const pts = arcPoints(c, hyp(a[0] - c[0], a[1] - c[1]), a0, sw, tol); pts[0] = a; pts[pts.length - 1] = b; out.push({ pts, closed: false, id }); }
  }
  return out;
}

/* Closed regions: [[x,y]...] loops, every bounded face of the curves' arrangement (even-odd fill of them gives the
   region). Open chains and dangling lines are dropped; warnings say so. */
export function profile(sk, tol = 0.01) {
  const cs = curves(sk, tol), loops = [], warn = [];
  let ext = 1; for (const c of cs) for (const p of c.pts) ext = Math.max(ext, Math.abs(p[0]), Math.abs(p[1]));
  const q = ext * 1e-7, keyOf = (p) => Math.round(p[0] / q) + "," + Math.round(p[1] / q);
  const nodes = new Map(), node = (p) => { const k = keyOf(p); if (!nodes.has(k)) nodes.set(k, { p, out: [] }); return k; };
  const edges = [];
  for (const c of cs) {
    if (c.closed) { loops.push(c.pts); continue; }
    for (let i = 0; i + 1 < c.pts.length; i++) {
      const a = node(c.pts[i]), b = node(c.pts[i + 1]); if (a === b) continue;
      edges.push([a, b]);
    }
  }
  // prune dangling edges
  let alive = edges.map(() => true), changed = true;
  const deg = () => { const d = new Map(); edges.forEach(([a, b], i) => { if (!alive[i]) return; d.set(a, (d.get(a) || 0) + 1); d.set(b, (d.get(b) || 0) + 1); }); return d; };
  let pruned = 0;
  while (changed) { changed = false; const d = deg(); edges.forEach(([a, b], i) => { if (alive[i] && (d.get(a) < 2 || d.get(b) < 2)) { alive[i] = false; changed = true; pruned++; } }); }
  if (pruned) warn.push("open contour: some lines do not close a region (their ends are not joined)");
  // half-edges, sorted by angle around each node; trace faces (next = the edge turning most clockwise)
  const H = [];
  edges.forEach(([a, b], i) => { if (!alive[i]) return; H.push({ from: a, to: b }, { from: b, to: a }); });
  H.forEach((h, i) => { h.twin = i % 2 ? i - 1 : i + 1; const A = nodes.get(h.from).p, B = nodes.get(h.to).p; h.ang = Math.atan2(B[1] - A[1], B[0] - A[0]); nodes.get(h.from).out.push(i); });
  for (const n of nodes.values()) n.out.sort((i, j) => H[i].ang - H[j].ang);
  const used = new Array(H.length).fill(false);
  for (let s = 0; s < H.length; s++) {
    if (used[s]) continue;
    const loop = []; let h = s, guard = 0;
    while (!used[h] && guard++ < 100000) {
      used[h] = true; loop.push(nodes.get(H[h].from).p);
      const out = nodes.get(H[h].to).out, k = out.indexOf(H[h].twin);
      h = out[(k - 1 + out.length) % out.length];   // previous in CCW order = next clockwise from the twin
    }
    let A = 0; for (let i = 0; i < loop.length; i++) { const p = loop[i], r = loop[(i + 1) % loop.length]; A += p[0] * r[1] - r[0] * p[1]; }
    if (A > 1e-12) loops.push(loop);   // bounded faces wind counter-clockwise; the outer face of each part winds clockwise
  }
  return { loops, warn };
}

/* Axis-aligned bounds of the sketch's geometry (to fit the view). */
export function bounds(sk) {
  const g = geo(sk); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const p of Object.values(sk.pts)) add(p.x, p.y);
  for (const e of Object.values(sk.ents)) if (e.t === "circle") { const c = g.P(e.c); add(c[0] - e.r, c[1] - e.r); add(c[0] + e.r, c[1] + e.r); }
  return [x0, y0, x1, y1];
}

/* Remove an entity (its points too when nothing else uses them) and every relation that refers to what was removed. */
export function removeEnt(sk, id) {
  const e = sk.ents[id]; if (!e) return;
  delete sk.ents[id];
  const pts = e.t === "line" ? [e.a, e.b] : e.t === "circle" ? [e.c] : e.t === "arc" ? [e.c, e.a, e.b] : [e.p];
  for (const p of pts) if (p !== "O" && !Object.values(sk.ents).some((f) => [f.a, f.b, f.c, f.p].includes(p))) { delete sk.pts[p]; delete sk.fillets?.[p]; }
  prune(sk);
}
export function removePoint(sk, pid) {
  if (pid === "O") return;
  for (const [id, e] of Object.entries(sk.ents)) if ([e.a, e.b, e.c, e.p].includes(pid)) removeEnt(sk, id);
  delete sk.pts[pid]; delete sk.fillets?.[pid]; prune(sk);
}
function prune(sk) {
  const has = (k, v) => (k === "e" || k === "f" ? !!sk.ents[v] : k === "a" || k === "b" || k === "p" ? !!sk.pts[v] : true);
  sk.cons = sk.cons.filter((c) => ["e", "f", "a", "b", "p"].every((k) => c[k] == null || has(k, c[k])));
}
/* Ids of the points an entity uses. */
export const entPoints = (e) => (e.t === "line" ? [e.a, e.b] : e.t === "circle" ? [e.c] : e.t === "arc" ? [e.c, e.a, e.b] : [e.p]);
