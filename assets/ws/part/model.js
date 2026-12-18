/* Part Design: the part document, its feature history and the regeneration into a solid. No DOM.

   A part (millimeters; Y up, as SolidWorks: Front plane = XY, Top = XZ, Right = YZ):
     {name, number, units: "mm"|"in", material (key of MATERIALS), vars: [{name, expr}] (equations),
      features: [...] (history, in order), rollback: index|null (features from it on are rolled back),
      links: {build?, drawing?} (where it was sent, so sending again updates the same part / drawing), color}
   Features (each {id, type, name, suppressed?}):
     plane    {ref, offset, flip}                                 a reference plane offset from another
     sketch   {plane: ref | {o,u,v,n}, sk (sketch.js), hidden?}   a 2-D sketch on a plane or a planar face
     extrude  {sketch, mode: add|cut, end: blind|mid|through|two, d1, d2, flip}
     revolve  {sketch, mode, axis: line id | "V" | "H", angle, flip}
     hole     {sketch, std: inch|metric, size, kind: simple|cbore|csk|tap, fit, end: through|blind, depth, flip, d?}
     lpattern {feats: [ids], dir: x|y|z, flip, n, step, dir2?, n2, step2}
     cpattern {feats, axis: x|y|z, at: [x,y,z], n, angle}
     mirror   {feats, plane: ref}
   A numeric parameter may be an expression: "=t*2", "0.25in", "car('vehicle:geometry.track_front')*1000". */
import * as S from "./sketch.js";

export const UNIT_MM = { mm: 1, in: 25.4 };
export const MATERIALS = {
  "al6061-t6": { name: "Aluminum 6061-T6", rho: 2700, E_GPa: 68.9, yield_MPa: 276, uts_MPa: 310, color: "#c9cfd8" },
  "al7075-t6": { name: "Aluminum 7075-T6", rho: 2810, E_GPa: 71.7, yield_MPa: 503, uts_MPa: 572, color: "#c3cad6" },
  "st4130-n": { name: "Steel 4130 (normalized)", rho: 7850, E_GPa: 205, yield_MPa: 435, uts_MPa: 670, color: "#9aa1ab" },
  "st1018": { name: "Steel 1018 (cold drawn)", rho: 7870, E_GPa: 205, yield_MPa: 370, uts_MPa: 440, color: "#8f969f" },
  "ti6al4v": { name: "Titanium Ti-6Al-4V", rho: 4430, E_GPa: 113.8, yield_MPa: 880, uts_MPa: 950, color: "#a7a49b" },
  "cf-twill-qi": { name: "Carbon fiber 2x2 twill, quasi-isotropic", rho: 1430, E_GPa: 39, yield_MPa: 280, uts_MPa: 280, color: "#3a3d44" },
  "pa12": { name: "Nylon PA12 (SLS)", rho: 1010, E_GPa: 1.7, yield_MPa: 48, uts_MPa: 48, color: "#e8e4da" },
  "pla": { name: "PLA (FDM print)", rho: 1240, E_GPa: 3.5, yield_MPa: 50, uts_MPa: 55, color: "#e0b25a" },
  "delrin": { name: "Acetal (Delrin)", rho: 1410, E_GPa: 3.1, yield_MPa: 70, uts_MPa: 75, color: "#f1efe9" },
};
/* Topology's material keys (topo/core.js DEFAULT_MATS) for the ones it knows. */
export const TOPO_MAT = { "al7075-t6": "al7075-t6", "cf-twill-qi": "cf-twill-qi" };

// ------------------------------------------------------------------ hole wizard tables (diameters in mm)
const IN = 25.4;
export const HOLES = {
  inch: {
    "#6": { close: 0.1405, normal: 0.1495, loose: 0.1610, tap: 0.1065, tapName: "#6-32: #36", cb: [0.219 + 0.0625, 0.138], cs: 0.270 },
    "#8": { close: 0.1660, normal: 0.1770, loose: 0.1910, tap: 0.1360, tapName: "#8-32: #29", cb: [0.270 + 0.0625, 0.164], cs: 0.332 },
    "#10": { close: 0.1960, normal: 0.2010, loose: 0.2130, tap: 0.1590, tapName: "#10-32: #21", cb: [0.375, 0.190], cs: 0.385 },
    "1/4": { close: 0.2570, normal: 0.2660, loose: 0.2810, tap: 0.2130, tapName: "1/4-28: #3", cb: [0.4375, 0.250], cs: 0.507 },
    "5/16": { close: 0.3230, normal: 0.3320, loose: 0.3440, tap: 0.2720, tapName: "5/16-24: I", cb: [0.531, 0.3125], cs: 0.635 },
    "3/8": { close: 0.3860, normal: 0.3970, loose: 0.4060, tap: 0.3320, tapName: "3/8-24: Q", cb: [0.625, 0.375], cs: 0.762 },
    "1/2": { close: 0.5156, normal: 0.5312, loose: 0.5625, tap: 0.4531, tapName: "1/2-20: 29/64", cb: [0.8125, 0.500], cs: 1.016 },
  },
  metric: {
    M3: { close: 3.2, normal: 3.4, loose: 3.6, tap: 2.5, tapName: "M3x0.5: 2.5", cb: [6.5, 3.4], cs: 6.7 },
    M4: { close: 4.3, normal: 4.5, loose: 4.8, tap: 3.3, tapName: "M4x0.7: 3.3", cb: [8, 4.4], cs: 9 },
    M5: { close: 5.3, normal: 5.5, loose: 5.8, tap: 4.2, tapName: "M5x0.8: 4.2", cb: [10, 5.4], cs: 11.4 },
    M6: { close: 6.4, normal: 6.6, loose: 7, tap: 5.0, tapName: "M6x1: 5.0", cb: [11, 6.5], cs: 13.4 },
    M8: { close: 8.4, normal: 9, loose: 10, tap: 6.8, tapName: "M8x1.25: 6.8", cb: [15, 8.6], cs: 17.6 },
    M10: { close: 10.5, normal: 11, loose: 12, tap: 8.5, tapName: "M10x1.5: 8.5", cb: [18, 10.8], cs: 21.6 },
    M12: { close: 13, normal: 13.5, loose: 14.5, tap: 10.2, tapName: "M12x1.75: 10.2", cb: [20, 13], cs: 25.4 },
  },
};
/* A hole feature's diameters (mm): {d, cb?: [D, depth], cs?: D, label}. */
export function holeSize(f, ev = (x) => +x) {
  if (f.size === "custom") { const d = ev(f.d); return { d, cb: f.kind === "cbore" ? [ev(f.cbD), ev(f.cbDepth)] : null, cs: f.kind === "csk" ? ev(f.csD) : null, label: `⌀${d.toFixed(2)} mm` }; }
  const T = HOLES[f.std]?.[f.size]; if (!T) return { d: 5, label: "?" };
  const k = f.std === "inch" ? IN : 1, d = (f.kind === "tap" ? T.tap : T[f.fit || "normal"]) * k;
  return { d, cb: f.kind === "cbore" ? T.cb.map((x) => x * k) : null, cs: f.kind === "csk" ? T.cs * k : null,
    label: f.kind === "tap" ? `${T.tapName} tap drill` : `${f.size} ${f.fit || "normal"} fit` + (f.kind === "cbore" ? " counterbored" : f.kind === "csk" ? " countersunk" : "") };
}

// ------------------------------------------------------------------ vectors and planes
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]), unit: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
export const BASE_PLANES = {
  front: { name: "Front Plane", o: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] },
  top: { name: "Top Plane", o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] },
  right: { name: "Right Plane", o: [0, 0, 0], u: [0, 0, -1], v: [0, 1, 0], n: [1, 0, 0] },
};
export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export const toWorld = (pl, x, y) => V.add(pl.o, V.add(V.mul(pl.u, x), V.mul(pl.v, y)));
export const toPlane = (pl, p) => { const d = V.sub(p, pl.o); return [V.dot(d, pl.u), V.dot(d, pl.v)]; };
/* A plane through a point with a normal (a picked face): u is the world axis that lies most in it. */
export function planeFrom(o, n) {
  n = V.unit(n);
  const cands = [[1, 0, 0], [0, 0, -1], [0, 1, 0]].map((a) => V.sub(a, V.mul(n, V.dot(a, n))));
  const u = V.unit(cands.reduce((b, a) => (V.len(a) > V.len(b) + 1e-6 ? a : b)));
  return { o, u, v: V.cross(n, u), n };
}
/* Column-major 4x4 taking plane-local (x, y, z) into the part. */
export const planeMat = (pl) => [...pl.u, 0, ...pl.v, 0, ...pl.n, 0, ...pl.o, 1];

// ------------------------------------------------------------------ documents
let seq = 0;
export const fid = () => "f" + Date.now().toString(36) + (seq++).toString(36);
export function newPart(name = "Part1") {
  return { kind: "lapsim-part", version: 1, name, number: "", units: "mm", material: "al6061-t6", vars: [], features: [], rollback: null, links: {}, color: null, created: new Date().toISOString() };
}
export const featureLabel = { plane: "Plane", sketch: "Sketch", extrude: "Boss-Extrude", cut: "Cut-Extrude", revolve: "Revolve", revcut: "Cut-Revolve", hole: "Hole", lpattern: "LPattern", cpattern: "CirPattern", mirror: "Mirror" };
export function nextName(doc, base) { let n = 1; const names = new Set(doc.features.map((f) => f.name)); while (names.has(base + n)) n++; return base + n; }
export const live = (doc) => doc.features.slice(0, doc.rollback ?? doc.features.length);
export const sketchUsers = (doc, sid) => doc.features.filter((f) => f.sketch === sid);

/* Expression evaluator: numbers in the document's units (or with a unit: 2in, 50mm), equations, car inputs. */
export function evaluator(doc, carValue = () => NaN) {
  const vals = {}, u = UNIT_MM[doc.units] || 1;
  const run = (expr, scale = u) => {
    if (typeof expr === "number") return expr;
    let s = String(expr ?? "").trim(); if (!s) return NaN;
    if (s.startsWith("=")) s = s.slice(1);
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return +s * scale;
    s = s.replace(/(\d+\.?\d*|\.\d+)\s*(mm|in|deg|°)\b/g, (m, n, un) => (un === "in" ? `(${n}*25.4/${scale})` : un === "mm" ? `(${n}/${scale})` : `(${n})`));
    const names = Object.keys(vals);
    try {
      const f = new Function("car", ...names, "const {sqrt,abs,sin,cos,tan,atan,atan2,asin,acos,min,max,PI,pow,round,floor,ceil}=Math;const rad=(d)=>d*PI/180,deg=(r)=>r*180/PI;return (" + s + ");");
      const v = f(carValue, ...names.map((k) => vals[k] / u));
      return typeof v === "number" ? v * scale : NaN;
    } catch { return NaN; }
  };
  for (const { name, expr } of doc.vars || []) if (/^[A-Za-z_]\w*$/.test(name)) vals[name] = run(expr);
  const ev = (x, kind = "len") => run(x, kind === "len" ? u : 1);
  ev.vars = vals;
  return ev;
}

/* Apply the expressions of a sketch's dimensions (in place), before it is solved. */
export function applyDimExprs(sk, ev) {
  for (const c of sk.cons) if (c.expr && S.DIMS.has(c.t)) { const v = ev(c.expr, c.t === "angle" ? "ang" : "len"); if (Number.isFinite(v)) c.v = v; }
}

// ------------------------------------------------------------------ regeneration
/* Rebuild the solid from the features up to the rollback bar. K: the kernel. opts.override: {fid: feature} to
   preview an edit; opts.upto: stop before this feature id. Returns
   {body: Manifold (caller deletes), mesh: {positions, index, normals}, planes: {id: plane}, sketches: {id: {plane,
    sk, loops, st}}, tools: {id: [Manifold]}, holes: [{c, a, d, len, name}], errors: {id: msg}, warn: {id: [..]}, ev} */
export function regen(doc, K, opts = {}) {
  const { Manifold, CrossSection } = K, ev = evaluator(doc, opts.carValue);
  const out = { planes: { ...BASE_PLANES }, sketches: {}, tools: {}, holes: [], errors: {}, warn: {}, ev, order: [] };
  const garbage = [], keep = (m) => { garbage.push(m); return m; };
  let body = null;
  const feats = live(doc).map((f) => opts.override?.[f.id] || f);
  if (opts.extra) feats.splice(opts.extraAt ?? feats.length, 0, opts.extra);
  const num = (x, kind) => { const v = ev(x, kind); if (!Number.isFinite(v)) throw new Error(`"${x}" is not a number or a known equation`); return v; };
  const planeOf = (ref) => {
    if (ref && typeof ref === "object") return ref;
    const p = out.planes[ref]; if (!p) throw new Error("its plane is missing"); return p;
  };
  const bbox = () => { if (!body || body.isEmpty()) return null; return body.boundingBox(); };
  const reach = (pl) => { const b = bbox(); if (!b) return 1000; const c = V.mul(V.add(b.min, b.max), 0.5); return 2 * (V.len(V.sub(b.max, b.min)) + V.len(V.sub(c, pl.o))) + 10; };
  const apply = (f, tool, mode) => {
    if (!tool || tool.isEmpty()) throw new Error("it makes no solid (is the sketch closed?)");
    (out.tools[f.id] ||= []).push({ m: tool, mode });
    if (mode === "cut") { if (!body) throw new Error("there is no body to cut"); body = keep(body.subtract(tool)); }
    else body = body ? keep(body.add(tool)) : tool;
  };
  const sectionOf = (sid) => {
    const s = out.sketches[sid]; if (!s) throw new Error("its sketch is missing or failed");
    if (!s.loops.length) throw new Error("its sketch has no closed region");
    return { s, cs: keep(CrossSection.evenOdd(s.loops)) };
  };
  for (const f of feats) {
    if (opts.upto && f.id === opts.upto) break;
    out.order.push(f.id);
    if (f.suppressed) continue;
    try {
      switch (f.type) {
        case "plane": {
          const b = planeOf(f.ref), d = num(f.offset ?? 0), s = f.flip ? -1 : 1;
          out.planes[f.id] = { name: f.name, o: V.add(b.o, V.mul(b.n, d * s)), u: b.u, v: s > 0 ? b.v : V.mul(b.v, -1), n: V.mul(b.n, s) };
          if (s < 0) out.planes[f.id].v = V.cross(out.planes[f.id].n, b.u);
          break;
        }
        case "sketch": {
          const pl = planeOf(f.plane), sk = JSON.parse(JSON.stringify(f.sk));
          applyDimExprs(sk, ev);
          const st = S.solve(sk, { force: true }), pr = S.profile(sk);
          out.sketches[f.id] = { plane: pl, sk, loops: pr.loops, st, warn: pr.warn };
          if (pr.warn.length) out.warn[f.id] = pr.warn;
          if (st.state === "over") out.warn[f.id] = [...(out.warn[f.id] || []), "over defined: a relation or dimension conflicts"];
          break;
        }
        case "extrude": {
          const { s, cs } = sectionOf(f.sketch), pl = s.plane;
          let lo, hi;
          if (f.end === "mid") { const d = num(f.d1); lo = -d / 2; hi = d / 2; }
          else if (f.end === "through") { const R = reach(pl); if (f.both) { lo = -R; hi = R; } else { lo = 0; hi = R; } }
          else if (f.end === "two") { lo = -num(f.d2); hi = num(f.d1); }
          else { lo = 0; hi = num(f.d1); }
          let flip = !!f.flip; if (f.mode === "cut" && f.end !== "mid" && f.end !== "two") flip = !flip;   // a cut goes into the material by default
          if (flip) [lo, hi] = [-hi, -lo];
          if (!(hi - lo > 1e-6)) throw new Error("its depth must be more than zero");
          const m = keep(cs.extrude(hi - lo)), t = keep(m.translate([0, 0, lo])).transform(planeMat(pl));
          apply(f, keep(t), f.mode);
          break;
        }
        case "revolve": {
          const s = out.sketches[f.sketch]; if (!s) throw new Error("its sketch is missing or failed");
          const g = S.geo(s.sk); let A, D;
          if (f.axis === "V" || !f.axis) { A = [0, 0]; D = [0, 1]; } else if (f.axis === "H") { A = [0, 0]; D = [1, 0]; }
          else { const e = s.sk.ents[f.axis]; if (!e || e.t !== "line") throw new Error("its axis line is missing"); A = g.P(e.a); const B = g.P(e.b), L = Math.hypot(B[0] - A[0], B[1] - A[1]); D = [(B[0] - A[0]) / L, (B[1] - A[1]) / L]; }
          let Pp = [D[1], -D[0]];
          const side = s.loops.flat().reduce((a, p) => a + ((p[0] - A[0]) * Pp[0] + (p[1] - A[1]) * Pp[1]), 0);
          if (side < 0) Pp = [-Pp[0], -Pp[1]];
          const loops = s.loops.map((l) => l.map((p) => { const d = [p[0] - A[0], p[1] - A[1]]; return [Math.max(0, d[0] * Pp[0] + d[1] * Pp[1]), d[0] * D[0] + d[1] * D[1]]; }));
          let ang = num(f.angle ?? 360, "ang"); if (!(Math.abs(ang) > 0.01)) throw new Error("its angle must be more than zero");
          ang = Math.min(360, Math.abs(ang)) * (f.flip ? -1 : 1);
          const cs = keep(CrossSection.evenOdd(loops)), m = keep(cs.revolve(Math.max(48, Math.round(96 * Math.abs(ang) / 360)), ang));
          const pl = s.plane, X = V.add(V.mul(pl.u, Pp[0]), V.mul(pl.v, Pp[1])), Z = V.add(V.mul(pl.u, D[0]), V.mul(pl.v, D[1])), Y = V.cross(Z, X), O = toWorld(pl, A[0], A[1]);
          apply(f, keep(m.transform([...X, 0, ...Y, 0, ...Z, 0, ...O, 1])), f.mode);
          break;
        }
        case "hole": {
          const s = out.sketches[f.sketch]; if (!s) throw new Error("its positions sketch is missing");
          const g = S.geo(s.sk), pts = Object.values(s.sk.ents).filter((e) => e.t === "point").map((e) => g.P(e.p));
          if (!pts.length) throw new Error("its sketch has no points (place a sketch point at each hole center)");
          const hs = holeSize(f, (x) => num(x)), pl = s.plane, dirn = f.flip ? pl.n : V.mul(pl.n, -1);
          const R = reach(pl), depth = f.end === "blind" ? num(f.depth) : R, back = f.end === "blind" ? 0.01 : R;
          const parts = [];
          const along = (m) => { const Z = dirn, X = V.unit(V.cross(Math.abs(Z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], Z)), Y = V.cross(Z, X); return (o) => m.transform([...X, 0, ...Y, 0, ...Z, 0, ...o, 1]); };
          for (const p of pts) {
            const o = toWorld(pl, p[0], p[1]);
            const bore = keep(Manifold.cylinder(depth + back, hs.d / 2, hs.d / 2, 64)), b2 = keep(bore.translate([0, 0, -back]));
            parts.push(keep(along(b2)(o)));
            if (hs.cb) { const c = keep(keep(Manifold.cylinder(hs.cb[1] + back, hs.cb[0] / 2, hs.cb[0] / 2, 64)).translate([0, 0, -back])); parts.push(keep(along(c)(o))); }
            if (hs.cs) { const h = (hs.cs - hs.d) / 2 / Math.tan(41 * Math.PI / 180), c = keep(keep(Manifold.cylinder(h + 0.01, hs.cs / 2, hs.d / 2 * 0.999, 64)).translate([0, 0, -0.01])); parts.push(keep(along(c)(o))); }
            // the bore for the drawing: where it runs through the body
            const b = bbox(); let lo = 0, hi = depth;
            if (b && f.end !== "blind") { const cs = [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => V.dot(V.sub([[b.min, b.max][i][0], [b.min, b.max][j][1], [b.min, b.max][k][2]], o), dirn)))); lo = Math.min(...cs); hi = Math.max(...cs); }
            out.holes.push({ c: V.add(o, V.mul(dirn, (lo + hi) / 2)), a: dirn, d: hs.d, len: Math.max(0.1, hi - lo), name: `${f.name}: ${hs.label}`, fid: f.id });
          }
          apply(f, keep(Manifold.union(parts)), "cut");
          break;
        }
        case "lpattern": case "cpattern": case "mirror": {
          const src = (f.feats || []).flatMap((id) => out.tools[id] || []);
          if (!src.length) throw new Error("pick the features to repeat");
          const mats = [];
          if (f.type === "lpattern") {
            const d1 = V.mul(AXES[f.dir || "x"], f.flip ? -1 : 1), n1 = Math.max(1, Math.round(num(f.n, "n"))), s1 = num(f.step);
            const d2 = f.dir2 ? V.mul(AXES[f.dir2], f.flip2 ? -1 : 1) : null, n2 = d2 ? Math.max(1, Math.round(num(f.n2 ?? 1, "n"))) : 1, s2 = d2 ? num(f.step2 ?? 0) : 0;
            for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) if (i || j) { const t = V.add(V.mul(d1, i * s1), d2 ? V.mul(d2, j * s2) : [0, 0, 0]); mats.push([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...t, 1]); }
          } else if (f.type === "cpattern") {
            const ax = AXES[f.axis || "z"], n = Math.max(1, Math.round(num(f.n, "n"))), tot = num(f.angle ?? 360, "ang"), at = (f.at || [0, 0, 0]).map((x) => num(x));
            const step = Math.abs(tot - 360) < 1e-6 ? 360 / n : tot / Math.max(1, n - 1);
            for (let i = 1; i < n; i++) {
              const a = (i * step * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), [x, y, z] = ax, t = 1 - c;
              const R = [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
              const o = V.sub(at, [R[0][0] * at[0] + R[0][1] * at[1] + R[0][2] * at[2], R[1][0] * at[0] + R[1][1] * at[1] + R[1][2] * at[2], R[2][0] * at[0] + R[2][1] * at[1] + R[2][2] * at[2]]);
              mats.push([R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, ...o, 1]);
            }
          } else {
            const pl = planeOf(f.plane || "right"), n = pl.n, d = V.dot(n, pl.o);
            const M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => (r === c ? 1 : 0) - 2 * n[r] * n[c]));
            mats.push([M[0][0], M[1][0], M[2][0], 0, M[0][1], M[1][1], M[2][1], 0, M[0][2], M[1][2], M[2][2], 0, ...V.mul(n, 2 * d), 1]);
          }
          const srcHoles = out.holes.filter((h) => f.feats.includes(h.fid));
          for (const M of mats) {
            for (const t of src) apply(f, keep(t.m.transform(M)), t.mode);
            const P = (p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
            const Dv = (p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2], M[1] * p[0] + M[5] * p[1] + M[9] * p[2], M[2] * p[0] + M[6] * p[1] + M[10] * p[2]];
            for (const h of srcHoles) out.holes.push({ ...h, c: P(h.c), a: Dv(h.a), fid: f.id });
          }
          break;
        }
      }
    } catch (e) { out.errors[f.id] = e.message || String(e); }
  }
  if (body && body.status && body.status() !== "NoError") out.errors._body = "the solid is not valid: " + body.status();
  out.body = body;
  // keep the holes that still have material around them
  out.mesh = body && !body.isEmpty() ? meshOf(body) : null;
  if (out.mesh) {
    out.volume = body.volume(); out.area = body.surfaceArea(); const b = body.boundingBox(); out.bbox = [b.min, b.max];
  }
  out.dispose = () => { for (const m of garbage) { try { if (m !== body) m.delete(); } catch { /* already gone */ } } try { body?.delete(); } catch { /* */ } };
  return out;
}

/* Mesh for display: welded (index) positions plus a flat-shaded copy with sharp normals; and the raw indexed mesh. */
export function meshOf(m) {
  const g = m.getMesh(), np = g.numProp, nv = g.vertProperties.length / np;
  const positions = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) { positions[3 * i] = g.vertProperties[i * np]; positions[3 * i + 1] = g.vertProperties[i * np + 1]; positions[3 * i + 2] = g.vertProperties[i * np + 2]; }
  return { positions, index: new Uint32Array(g.triVerts), faceID: g.faceID ? new Uint32Array(g.faceID) : null };
}

// ------------------------------------------------------------------ mass properties
/* Volume (mm³), area, center of mass (mm) and inertia about it (kg·mm²) of a closed mesh, density kg/m³. */
export function massProps(mesh, rho) {
  const P = mesh.positions, I = mesh.index;
  let Vt = 0; const c = [0, 0, 0]; const S2 = [0, 0, 0, 0, 0, 0];   // ∫x², y², z², xy, yz, zx
  for (let t = 0; t < I.length; t += 3) {
    const a = [P[I[t] * 3], P[I[t] * 3 + 1], P[I[t] * 3 + 2]], b = [P[I[t + 1] * 3], P[I[t + 1] * 3 + 1], P[I[t + 1] * 3 + 2]], d = [P[I[t + 2] * 3], P[I[t + 2] * 3 + 1], P[I[t + 2] * 3 + 2]];
    const v = V.dot(a, V.cross(b, d)) / 6; Vt += v;
    for (let k = 0; k < 3; k++) c[k] += v * (a[k] + b[k] + d[k]) / 4;
    const sq = (i, j) => v / 20 * (2 * (a[i] * a[j] + b[i] * b[j] + d[i] * d[j]) + a[i] * b[j] + a[j] * b[i] + a[i] * d[j] + a[j] * d[i] + b[i] * d[j] + b[j] * d[i]);
    S2[0] += sq(0, 0); S2[1] += sq(1, 1); S2[2] += sq(2, 2); S2[3] += sq(0, 1); S2[4] += sq(1, 2); S2[5] += sq(2, 0);
  }
  const vol = Math.abs(Vt), cg = Vt ? c.map((x) => x / Vt) : [0, 0, 0], m = vol * 1e-9 * rho, k = rho * 1e-9 * Math.sign(Vt || 1);
  const xx = S2[0] * k - m * cg[0] ** 2, yy = S2[1] * k - m * cg[1] ** 2, zz = S2[2] * k - m * cg[2] ** 2;
  const xy = S2[3] * k - m * cg[0] * cg[1], yz = S2[4] * k - m * cg[1] * cg[2], zx = S2[5] * k - m * cg[2] * cg[0];
  return { volume: vol, mass: m, cg, I: { Ixx: yy + zz, Iyy: xx + zz, Izz: xx + yy, Ixy: -xy, Iyz: -yz, Izx: -zx } };
}

// ------------------------------------------------------------------ exports
/* Binary STL (mm). tf: optional point transform. */
export function stlBinary(mesh, name = "part", tf = null) {
  const P = mesh.positions, I = mesh.index, n = I.length / 3, buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf);
  const hdr = ("FSAE Part Design: " + name).slice(0, 79); for (let i = 0; i < hdr.length; i++) dv.setUint8(i, hdr.charCodeAt(i) & 127);
  dv.setUint32(80, n, true);
  const pt = (i) => { const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; return tf ? tf(p) : p; };
  for (let t = 0; t < n; t++) {
    const a = pt(I[3 * t]), b = pt(I[3 * t + 1]), c = pt(I[3 * t + 2]), nr = V.unit(V.cross(V.sub(b, a), V.sub(c, a))), o = 84 + 50 * t;
    [...nr, ...a, ...b, ...c].forEach((x, k) => dv.setFloat32(o + 4 * k, x, true));
  }
  return buf;
}
export function objText(mesh, name = "part") {
  const P = mesh.positions, I = mesh.index, L = [`# FSAE Part Design: ${name} (mm)`, `o ${name.replace(/\s+/g, "_")}`];
  for (let i = 0; i < P.length; i += 3) L.push(`v ${+P[i].toFixed(5)} ${+P[i + 1].toFixed(5)} ${+P[i + 2].toFixed(5)}`);
  for (let t = 0; t < I.length; t += 3) L.push(`f ${I[t] + 1} ${I[t + 1] + 1} ${I[t + 2] + 1}`);
  return L.join("\n") + "\n";
}

/* STEP AP214 (mm): a solid B-rep whose faces are the part's planar faces (coplanar triangles merged into one face with
   its holes), so SolidWorks / Fusion / FreeCAD open it as a solid with true flat faces; curved faces come in faceted. */
export function stepText(mesh, name = "part") {
  const P = mesh.positions, I = mesh.index, nt = I.length / 3;
  const pt = (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  // weld coincident vertices (the kernel may split them at property seams)
  let ext = 1; for (let i = 0; i < P.length; i++) ext = Math.max(ext, Math.abs(P[i]));
  const q = ext * 1e-7, key = new Map(), W = new Int32Array(P.length / 3);
  for (let i = 0; i < W.length; i++) { const k = pt(i).map((x) => Math.round(x / q)).join(","); if (!key.has(k)) key.set(k, i); W[i] = key.get(k); }
  const T = []; for (let t = 0; t < nt; t++) { const a = W[I[3 * t]], b = W[I[3 * t + 1]], c = W[I[3 * t + 2]]; if (a !== b && b !== c && c !== a) T.push([a, b, c]); }
  const nrm = T.map(([a, b, c]) => V.unit(V.cross(V.sub(pt(b), pt(a)), V.sub(pt(c), pt(a)))));
  const ek = (a, b) => (a < b ? a + "_" + b : b + "_" + a), adj = new Map();
  T.forEach((tri, t) => { for (let k = 0; k < 3; k++) { const e = ek(tri[k], tri[(k + 1) % 3]); (adj.get(e) || adj.set(e, []).get(e)).push(t); } });
  // group coplanar neighbors
  const grp = new Int32Array(T.length).fill(-1), groups = [];
  for (let s = 0; s < T.length; s++) {
    if (grp[s] >= 0) continue;
    const g = groups.length, n = nrm[s], d = V.dot(n, pt(T[s][0])), list = [s]; grp[s] = g;
    for (let h = 0; h < list.length; h++) {
      const tri = T[list[h]];
      for (let k = 0; k < 3; k++) for (const o of adj.get(ek(tri[k], tri[(k + 1) % 3]))) {
        if (grp[o] >= 0) continue;
        if (V.dot(nrm[o], n) > 1 - 1e-7 && T[o].every((v) => Math.abs(V.dot(n, pt(v)) - d) < q * 50)) { grp[o] = g; list.push(o); }
      }
    }
    groups.push({ n, d, tris: list });
  }
  const L = [], id = (s) => { L.push(s); return "#" + L.length; };
  const f = (x) => { let s = String(+(Math.abs(x) < 1e-12 ? 0 : x).toPrecision(12)); if (!/[.e]/i.test(s)) s += "."; else if (/e/i.test(s) && !s.includes(".")) s = s.replace(/e/i, ".E"); return s.toUpperCase(); };
  const vp = new Map(), vtx = (i) => { if (!vp.has(i)) vp.set(i, id(`VERTEX_POINT('',${id(`CARTESIAN_POINT('',(${pt(i).map(f).join(",")}))`)})`)); return vp.get(i); };
  const ec = new Map(), edge = (a, b) => {
    const k = ek(a, b);
    if (!ec.has(k)) {
      const lo = Math.min(a, b), hi = Math.max(a, b), A = pt(lo), B = pt(hi), dv = V.sub(B, A), l = V.len(dv);
      const line = id(`LINE('',${id(`CARTESIAN_POINT('',(${A.map(f).join(",")}))`)},${id(`VECTOR('',${id(`DIRECTION('',(${V.unit(dv).map(f).join(",")}))`)},${f(l)})`)})`);
      ec.set(k, { id: id(`EDGE_CURVE('',${vtx(lo)},${vtx(hi)},${line},.T.)`), lo });
    }
    const e = ec.get(k); return id(`ORIENTED_EDGE('',*,*,${e.id},${a === e.lo ? ".T." : ".F."})`);
  };
  const faces = [];
  for (const g of groups) {
    const inG = new Set(g.tris), next = new Map();
    for (const t of g.tris) { const tri = T[t]; for (let k = 0; k < 3; k++) { const a = tri[k], b = tri[(k + 1) % 3]; if (!adj.get(ek(a, b)).every((o) => inG.has(o))) next.set(a + ">" + b, [a, b]); } }
    const out = new Map(); for (const [, [a, b]] of next) (out.get(a) || out.set(a, []).get(a)).push(b);
    const used = new Set(), loops = [];
    for (const [, [a0, b0]] of next) {
      if (used.has(a0 + ">" + b0)) continue;
      const loop = []; let a = a0, b = b0, guard = 0;
      while (!used.has(a + ">" + b) && guard++ < 1e6) { used.add(a + ">" + b); loop.push(a); const nb = (out.get(b) || []).find((c) => !used.has(b + ">" + c)); if (nb == null) break; a = b; b = nb; }
      if (loop.length >= 3) loops.push(loop);
    }
    if (!loops.length) continue;
    const u = planeFrom([0, 0, 0], g.n).u;
    const area = (lp) => { let A = 0; for (let i = 0; i < lp.length; i++) { const p = pt(lp[i]), r = pt(lp[(i + 1) % lp.length]); A += V.dot(V.cross(p, r), g.n); } return A / 2; };
    const outer = loops.reduce((b, l) => (area(l) > area(b) ? l : b));
    const bounds = loops.map((lp) => id(`${lp === outer ? "FACE_OUTER_BOUND" : "FACE_BOUND"}('',${id(`EDGE_LOOP('',(${lp.map((a, i) => edge(a, lp[(i + 1) % lp.length])).join(",")}))`)},.T.)`));
    const o = pt(outer[0]);
    const plane = id(`PLANE('',${id(`AXIS2_PLACEMENT_3D('',${id(`CARTESIAN_POINT('',(${o.map(f).join(",")}))`)},${id(`DIRECTION('',(${g.n.map(f).join(",")}))`)},${id(`DIRECTION('',(${u.map(f).join(",")}))`)})`)})`);
    faces.push(id(`ADVANCED_FACE('',(${bounds.join(",")}),${plane},.T.)`));
  }
  const shell = id(`CLOSED_SHELL('',(${faces.join(",")}))`), solid = id(`MANIFOLD_SOLID_BREP('${esc(name)}',${shell})`);
  const body = L.slice(), off = 30;
  const ren = (s) => s.replace(/#(\d+)/g, (m, n) => "#" + (+n + off));
  const head = [
    "#1=APPLICATION_CONTEXT('automotive design');",
    "#2=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1);",
    "#3=PRODUCT_CONTEXT('',#1,'mechanical');",
    `#4=PRODUCT('${esc(name)}','${esc(name)}','',(#3));`,
    "#5=PRODUCT_DEFINITION_FORMATION('','',#4);",
    "#6=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');",
    "#7=PRODUCT_DEFINITION('design','',#5,#6);",
    "#8=PRODUCT_DEFINITION_SHAPE('','',#7);",
    "#9=SHAPE_DEFINITION_REPRESENTATION(#8,#20);",
    "#10=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METER.));",
    "#11=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));",
    "#12=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());",
    "#13=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#10,'distance_accuracy_value','confusion accuracy');",
    "#14=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#13))GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11,#12))REPRESENTATION_CONTEXT('Context3D','3D Context'));",
    "#15=CARTESIAN_POINT('',(0.,0.,0.));", "#16=DIRECTION('',(0.,0.,1.));", "#17=DIRECTION('',(1.,0.,0.));", "#18=AXIS2_PLACEMENT_3D('',#15,#16,#17);",
    `#19=PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(#4));`,
    `#20=ADVANCED_BREP_SHAPE_REPRESENTATION('${esc(name)}',(#18,#${+solid.slice(1) + off}),#14);`,
  ];
  const now = new Date().toISOString().slice(0, 19);
  return ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('UConn FSAE Part Design'),'2;1');", `FILE_NAME('${esc(name)}.step','${now}',(''),('UConn Formula SAE'),'lap sim Part Design','lap sim Part Design','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", "ENDSEC;", "DATA;", ...head, ...body.map((s, i) => `#${i + 1 + off}=${ren(s)};`), "ENDSEC;", "END-ISO-10303-21;", ""].join("\n");
}
const esc = (s) => String(s).replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "_");

/* DXF (R12, mm) of a solved sketch's drawn geometry, in its plane's u / v: lines, arcs, circles (fillets as arcs). */
export function sketchDXF(sk) {
  const g = S.geo(sk), L = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const n = (x) => (+x.toFixed(6)).toString();
  for (const c of S.curves(sk)) for (let i = 0; i + 1 < c.pts.length + (c.closed ? 1 : 0); i++) { const a = c.pts[i], b = c.pts[(i + 1) % c.pts.length]; L.push("0", "LINE", "8", "PROFILE", "10", n(a[0]), "20", n(a[1]), "30", "0", "11", n(b[0]), "21", n(b[1]), "31", "0"); }
  for (const e of Object.values(sk.ents)) if (e.t === "point") { const p = g.P(e.p); L.push("0", "POINT", "8", "HOLES", "10", n(p[0]), "20", n(p[1]), "30", "0"); }
  L.push("0", "ENDSEC", "0", "EOF");
  return L.join("\n");
}

// ------------------------------------------------------------------ templates (FSAE parts to start from)
const sketchFeat = (doc, plane, sk, name) => { const f = { id: fid(), type: "sketch", name: name || nextName(doc, "Sketch"), plane, sk }; doc.features.push(f); return f; };
const feat = (doc, f) => { f.id = fid(); f.name = f.name || nextName(doc, featureLabel[f.type === "extrude" && f.mode === "cut" ? "cut" : f.type]); doc.features.push(f); return f; };
function holesSketch(doc, plane, centers, name) {
  const sk = S.newSketch();
  for (const [x, y] of centers) { const p = S.addPoint(sk, x, y); S.addSkPoint(sk, p); S.addCon(sk, { t: "hdistance", a: "O", b: p, v: Math.abs(x), s: Math.sign(x) || 1 }); S.addCon(sk, { t: "vdistance", a: "O", b: p, v: Math.abs(y), s: Math.sign(y) || 1 }); }
  return sketchFeat(doc, plane, sk, name);
}
export const TEMPLATES = {
  blank: { label: "Blank part", note: "An empty part: pick a plane and start a sketch.", make: () => newPart("Part1") },
  tab: {
    label: "Frame tab (single shear)", note: "A water-jet tab welded to a frame tube: 1/8 in plate, a 1/4 in bolt hole, rounded top.",
    make() {
      const doc = newPart("Frame tab"); doc.units = "in"; doc.material = "st4130-n";
      doc.vars = [{ name: "t", expr: "0.125" }, { name: "w", expr: "1.0" }, { name: "h", expr: "1.25" }];
      const sk = S.newSketch(), W = 25.4, H = 31.75;
      const p = [S.addPoint(sk, -W / 2, 0), S.addPoint(sk, W / 2, 0), S.addPoint(sk, W / 2, H - W / 2), S.addPoint(sk, -W / 2, H - W / 2)], c = S.addPoint(sk, 0, H - W / 2);
      const l0 = S.addLine(sk, p[0], p[1]), l1 = S.addLine(sk, p[1], p[2]), a = S.addArc(sk, c, p[2], p[3]), l3 = S.addLine(sk, p[3], p[0]);
      S.addCon(sk, { t: "horizontal", e: l0 }); S.addCon(sk, { t: "vertical", e: l1 }); S.addCon(sk, { t: "vertical", e: l3 });
      S.addCon(sk, { t: "tangent", e: l1, f: a }); S.addCon(sk, { t: "tangent", e: l3, f: a });
      S.addCon(sk, { t: "midpoint", p: "O", e: l0 }); 
      S.addCon(sk, { t: "length", e: l0, v: W, expr: "=w" }); S.addCon(sk, { t: "vdistance", a: "O", b: c, v: H - W / 2, s: 1, expr: "=h-w/2" });
      const s1 = sketchFeat(doc, "front", sk);
      feat(doc, { type: "extrude", sketch: s1.id, mode: "add", end: "mid", d1: "=t" });
      const h = holesSketch(doc, "front", [[0, H - W / 2]], "Hole positions"); h.sk.cons[1].expr = "=h-w/2";
      feat(doc, { type: "hole", sketch: h.id, std: "inch", size: "1/4", kind: "simple", fit: "close", end: "through", flip: false });
      return doc;
    },
  },
  rocker: {
    label: "Bell-crank rocker (plate)", note: "A pull/push-rod rocker cut from 1/4 in 7075: pivot, rod and damper bores joined by tangent edges.",
    make() {
      const doc = newPart("Rocker"); doc.units = "mm"; doc.material = "al7075-t6";
      doc.vars = [{ name: "t", expr: "6.35" }, { name: "R", expr: "11" }, { name: "rod", expr: "55" }, { name: "damper", expr: "60" }, { name: "ang", expr: "72.4" }];
      const C = [[0, 0], [55, 0], [18, 57]], R = 11, sk = S.newSketch(), cp = C.map(([x, y]) => S.addPoint(sk, x, y));
      S.addCon(sk, { t: "coincident", a: cp[0], b: "O" });
      const tp = [], lines = [], arcs = [];
      for (let i = 0; i < 3; i++) { const A = C[i], B = C[(i + 1) % 3], d = [B[0] - A[0], B[1] - A[1]], l = Math.hypot(...d), n = [d[1] / l, -d[0] / l]; tp.push([S.addPoint(sk, A[0] + R * n[0], A[1] + R * n[1]), S.addPoint(sk, B[0] + R * n[0], B[1] + R * n[1])]); }
      for (let i = 0; i < 3; i++) lines.push(S.addLine(sk, tp[i][0], tp[i][1]));
      for (let i = 0; i < 3; i++) arcs.push(S.addArc(sk, cp[(i + 1) % 3], tp[i][1], tp[(i + 1) % 3][0]));
      for (let i = 0; i < 3; i++) { S.addCon(sk, { t: "tangent", e: lines[i], f: arcs[i] }); S.addCon(sk, { t: "tangent", e: lines[(i + 1) % 3], f: arcs[i] }); }
      S.addCon(sk, { t: "radius", e: arcs[0], v: R, expr: "=R" }); S.addCon(sk, { t: "equal", e: arcs[0], f: arcs[1] }); S.addCon(sk, { t: "equal", e: arcs[0], f: arcs[2] });
      const cl1 = S.addLine(sk, cp[0], cp[1], true), cl2 = S.addLine(sk, cp[0], cp[2], true);
      S.addCon(sk, { t: "horizontal", e: cl1 }); S.addCon(sk, { t: "length", e: cl1, v: 55, expr: "=rod" }); S.addCon(sk, { t: "length", e: cl2, v: 60, expr: "=damper" });
      S.addCon(sk, { t: "angle", e: cl1, f: cl2, v: 72.4, s: 1, expr: "=ang" });
      const s1 = sketchFeat(doc, "front", sk);
      feat(doc, { type: "extrude", sketch: s1.id, mode: "add", end: "mid", d1: "=t" });
      const g = S.geo(sk); S.solve(sk);
      const P = cp.map((id) => g.P(id)), h1 = holesSketch(doc, "front", [P[0]], "Pivot");
      feat(doc, { type: "hole", sketch: h1.id, std: "metric", size: "custom", d: "15.875", kind: "simple", end: "through", name: "Bearing bore" });
      const h2 = holesSketch(doc, "front", [P[1], P[2]], "Rod ends");
      Object.assign(h2.sk.cons[0], { expr: "=rod" }); Object.assign(h2.sk.cons[2], { expr: "=damper*cos(rad(ang))" }); Object.assign(h2.sk.cons[3], { expr: "=damper*sin(rad(ang))" });
      feat(doc, { type: "hole", sketch: h2.id, std: "inch", size: "5/16", kind: "simple", fit: "close", end: "through" });
      return doc;
    },
  },
  spacer: {
    label: "Spacer / bushing (revolve)", note: "A turned spacer: a revolved section about the sketch's vertical axis.",
    make() {
      const doc = newPart("Spacer"); doc.units = "in"; doc.material = "al6061-t6";
      doc.vars = [{ name: "id", expr: "0.257" }, { name: "od", expr: "0.5" }, { name: "L", expr: "0.75" }];
      const sk = S.newSketch(), ri = 0.257 * 12.7, ro = 0.5 * 12.7, L = 0.75 * 25.4;
      const r = S.rectangle(sk, ri, 0, ro, L);
      const top = S.addPoint(sk, 0, L), ax = S.addLine(sk, "O", top, true); S.addCon(sk, { t: "vertical", e: ax }); S.addCon(sk, { t: "horizontal", a: top, b: r.pts[3] });
      S.addCon(sk, { t: "vdistance", a: "O", b: r.pts[0], v: 0, s: 1 });
      S.addCon(sk, { t: "hdistance", a: "O", b: r.pts[0], v: ri, s: 1, expr: "=id/2" }); S.addCon(sk, { t: "hdistance", a: "O", b: r.pts[1], v: ro, s: 1, expr: "=od/2" });
      S.addCon(sk, { t: "length", e: r.lines[1], v: L, expr: "=L" });
      const s1 = sketchFeat(doc, "front", sk);
      feat(doc, { type: "revolve", sketch: s1.id, mode: "add", axis: ax, angle: 360 });
      return doc;
    },
  },
  bracket: {
    label: "Angle bracket (L)", note: "A bent or machined L bracket: the L section extruded, two mounting holes in each leg.",
    make() {
      const doc = newPart("Angle bracket"); doc.units = "mm"; doc.material = "al6061-t6";
      doc.vars = [{ name: "t", expr: "4" }, { name: "a", expr: "40" }, { name: "b", expr: "30" }, { name: "w", expr: "30" }];
      const sk = S.newSketch(), t = 4, a = 40, b = 30;
      const q = S.polyline(sk, [[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]]);
      S.addCon(sk, { t: "coincident", a: q.pts[0], b: "O" });
      [0, 2, 4].forEach((i) => S.addCon(sk, { t: "horizontal", e: q.lines[i] })); [1, 3, 5].forEach((i) => S.addCon(sk, { t: "vertical", e: q.lines[i] }));
      S.addCon(sk, { t: "length", e: q.lines[0], v: a, expr: "=a" }); S.addCon(sk, { t: "length", e: q.lines[5], v: b, expr: "=b" });
      S.addCon(sk, { t: "length", e: q.lines[1], v: t, expr: "=t" }); S.addCon(sk, { t: "length", e: q.lines[4], v: t, expr: "=t" });
      sk.fillets[q.pts[3]] = 3;
      const s1 = sketchFeat(doc, "front", sk);
      feat(doc, { type: "extrude", sketch: s1.id, mode: "add", end: "mid", d1: "=w" });
      const h1 = holesSketch(doc, "top", [[25, -8], [25, 8]], "Base holes");
      feat(doc, { type: "hole", sketch: h1.id, std: "metric", size: "M5", kind: "simple", fit: "normal", end: "through", flip: false });
      const h2 = holesSketch(doc, "right", [[0, 20]], "Leg hole");
      feat(doc, { type: "hole", sketch: h2.id, std: "metric", size: "M6", kind: "cbore", end: "through", flip: true });
      return doc;
    },
  },
};
