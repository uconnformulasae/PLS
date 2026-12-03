/* Geometry editing for the four suspension corners: the corner model, which corners an edit applies to, rigid parts,
   and the catalogue of dimensions (lengths, angles, offsets) you can type for each subsystem.

   Corners. Each corner's points are kept "as on the left": axle-local (front points from the front axle, rear in car
   x), y positive outboard, z up, metres. The right corner (y negated) mirrors the left unless it has its own points:
     geom:hardpoints = { front: {point: [x, y, z]},        the left corner, where it differs from the CAD
                         rear: {...},
                         front_right: {point: [x, y, z]},  the right corner, where it differs from the left's mirror
                         rear_right: {...} }
   writeCorners() keeps that form canonical, so a symmetric car never carries a *_right entry. The lap sim's models
   read the left corner (one corner per axle); the right side reaches the exports (OptimumK file, xyz, SolidWorks).

   Apply to. An edit made on one corner can be repeated on any of the others (pref geom.targets, stored relative to
   the corner you edit: the other side of the axle, the same side of the other axle, the diagonal):
     a point moved       the same displacement (mirrored across the car), with its rigid part following by the same rule
     a dimension typed   the same change of that dimension (front → rear: "+5 mm", not "the same value")
   On the other side of the same axle, both are exact mirrors. */
import { setInput, prefs } from "./core/store.js";
import { el } from "./ui/dom.js";

// ------------------------------------------------------------------ vectors
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / (len(a) || 1));
const DEG = 180 / Math.PI, r6 = (v) => +v.toFixed(6);
export const rotAbout = (p, c, k, ang) => { const v = sub(p, c), cs = Math.cos(ang), sn = Math.sin(ang); return add(c, add(add(mul(v, cs), mul(cross(k, v), sn)), mul(k, dot(k, v) * (1 - cs)))); };
const perpTo = (v, k) => sub(v, mul(k, dot(v, k)));

// ------------------------------------------------------------------ corners
export const CORNERS = [
  { id: "FL", axle: "front", side: 1, name: "front left" }, { id: "FR", axle: "front", side: -1, name: "front right" },
  { id: "RL", axle: "rear", side: 1, name: "rear left" }, { id: "RR", axle: "rear", side: -1, name: "rear right" }];
export const cornerId = (axle, side) => (axle === "front" ? "F" : "R") + (side > 0 ? "L" : "R");
export const cornerOf = (id) => CORNERS.find((c) => c.id === id);
export const x0Of = (G, axle) => (axle === "front" ? G.hardpoints.front.wheel.x_offset : 0);
export const toLocal = (G, axle, side, p) => [p[0] - x0Of(G, axle), side * p[1], p[2]];
export const toCar = (G, axle, side, q) => [q[0] + x0Of(G, axle), side * q[1], q[2]];

/* A corner's points as on the left (axle-local, y outboard). */
export function cornerPts(G, ov, axle, side) {
  const H = G.hardpoints?.[axle]; if (!H) return null;
  const hv = ov["geom:hardpoints"] || {}, L = hv[axle] || {}, R = hv[axle + "_right"] || {}, out = {};
  for (const [nm, b] of Object.entries(H.points)) out[nm] = (side < 0 && R[nm] ? R[nm] : L[nm] || b).slice();
  return out;
}
export const allCorners = (G, ov) => Object.fromEntries(CORNERS.filter((c) => G.hardpoints?.[c.axle]).map((c) => [c.id, cornerPts(G, ov, c.axle, c.side)]));
/* The hard-point override with `changes` = {cornerId: {point: [x, y, z] as on the left}} applied, in canonical form. */
export function writeCorners(G, ov, changes) {
  const out = {}, same = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-7);
  for (const axle of ["front", "rear"]) {
    const H = G.hardpoints?.[axle]; if (!H) continue;
    const Lc = Object.assign(cornerPts(G, ov, axle, 1), changes[cornerId(axle, 1)] || {}), Rc = Object.assign(cornerPts(G, ov, axle, -1), changes[cornerId(axle, -1)] || {}), l = {}, r = {};
    for (const [nm, b] of Object.entries(H.points)) { if (!same(Lc[nm], b)) l[nm] = Lc[nm].map(r6); if (!same(Rc[nm], Lc[nm])) r[nm] = Rc[nm].map(r6); }
    if (Object.keys(l).length) out[axle] = l; if (Object.keys(r).length) out[axle + "_right"] = r;
  }
  return Object.keys(out).length ? out : undefined;
}
/* Corners whose two sides differ (the lap sim uses the left one). */
export const asymmetric = (ov) => ["front", "rear"].filter((a) => Object.keys(ov["geom:hardpoints"]?.[a + "_right"] || {}).length);

// ------------------------------------------------------------------ which corners an edit applies to
export const targetPrefs = () => Object.assign({ opp: true, axle: false, diag: false }, prefs.get("geom.targets", {}));
const relation = (src, d) => { const c = cornerOf(src); return d.axle === c.axle ? "opp" : d.side === c.side ? "axle" : "diag"; };
export function targetsOf(src) { const t = targetPrefs(); return [src, ...CORNERS.filter((d) => d.id !== src && t[relation(src, d)]).map((d) => d.id)]; }
export const targetsText = (src) => targetsOf(src).join(", ");
/* The "apply to" chips: the corner being edited (always on) and the other three. */
export function targetChips(src, onChange) {
  const t = targetPrefs(), put = (patch) => { prefs.put("geom.targets", Object.assign(targetPrefs(), patch)); onChange?.(); };
  const tip = { opp: "The other side of this axle (mirrored)", axle: "The same side of the other axle (the same change)", diag: "The diagonal corner (mirrored, the same change)" };
  return el("div", { class: "gx-tg" }, el("span", { class: "muted small" }, "Apply to"),
    ...CORNERS.map((d) => { const self = d.id === src, rel = self ? null : relation(src, d), on = self || t[rel];
      return el("button", { class: "chip" + (on ? " on" : "") + (self ? " self" : ""), title: self ? `${d.name}: the corner you are editing` : `${d.name}: ${tip[rel]}`, disabled: self, onclick: () => put({ [rel]: !t[rel] }) }, d.id); }),
    el("span", { class: "gx-pre" },
      el("button", { class: "mini", title: "Only the corner you edit", onclick: () => put({ opp: false, axle: false, diag: false }) }, "This"),
      el("button", { class: "mini", title: "Both sides of the axle (symmetric)", onclick: () => put({ opp: true, axle: false, diag: false }) }, "Axle"),
      el("button", { class: "mini", title: "All four corners", onclick: () => put({ opp: true, axle: true, diag: true }) }, "All")));
}

// ------------------------------------------------------------------ rigid parts
/* Moving one of their points moves the whole part (pref planes.rigid):
     "turn"  an upright ball joint (or the rod point) swings it about the other ball joint, the tie-rod point steers it
             about the kingpin axis; a rocker arm point turns the rocker about its pivot axis (a point within 5 mm of
             the axis moves it whole), the axis point swings it about the pivot, the pivot moves it whole
     "move"  the whole part moves with the point
     "off"   only the point moves */
export const BODIES = { upright: ["UPRI_UppPnt", "UPRI_LowPnt", "UPRI_TiePnt", "NSMA_PPAttPnt"], rocker: ["CHAS_RocPiv", "CHAS_RocAxi", "ROCK_RodPnt", "ROCK_CoiPnt", "NSMA_UBarAttPnt"] };
export const rigidMode = () => prefs.get("planes.rigid", "turn");
export const bodyOfName = (nm) => Object.keys(BODIES).find((b) => BODIES[b].includes(nm)) || null;
export const PIVOT_TXT = { UPRI_UppPnt: "about the lower ball joint", UPRI_LowPnt: "about the upper ball joint", UPRI_TiePnt: "about the kingpin axis", NSMA_PPAttPnt: "about the lower ball joint",
  CHAS_RocPiv: "moved whole", CHAS_RocAxi: "about the pivot", ROCK_RodPnt: "about its pivot axis", ROCK_CoiPnt: "about its pivot axis", NSMA_UBarAttPnt: "about its pivot axis" };
/* The part's points with point `nm` taken towards p ({point: position}), or null when it is not on a rigid part. */
export function rigidC(C, nm, p, mode = rigidMode()) {
  const b = bodyOfName(nm); if (!b || mode === "off") return null;
  const ids = BODIES[b].filter((n) => C[n]), q0 = C[nm], out = {};
  const shift = () => { const d = sub(p, q0); ids.forEach((n) => (out[n] = add(C[n], d))); return out; };
  const turn = (c, ax, ang) => { ids.forEach((n) => (out[n] = rotAbout(C[n], c, ax, ang))); return out; };
  const swing = (c) => { const a = sub(q0, c), r = sub(p, c); if (len(r) < 1e-9 || len(a) < 1e-9) return null; const x = cross(a, r), sx = len(x);
    if (sx < 1e-12) { ids.forEach((n) => (out[n] = C[n].slice())); return out; } return turn(c, mul(x, 1 / sx), Math.atan2(sx, dot(a, r))); };
  const spin = (A, B) => { const kk = unit(sub(B, A)), a = perpTo(sub(q0, A), kk), r = perpTo(sub(p, A), kk);
    if (len(a) < 0.005) return shift(); if (len(r) < 1e-9) return null; return turn(A, kk, Math.atan2(dot(kk, cross(a, r)), dot(a, r))); };
  if (mode === "move" || nm === "CHAS_RocPiv") return shift();
  if (b === "upright") { const U = C.UPRI_UppPnt, L = C.UPRI_LowPnt; return nm === "UPRI_UppPnt" || nm === "NSMA_PPAttPnt" ? swing(L) : nm === "UPRI_LowPnt" ? swing(U) : spin(L, U); }
  return nm === "CHAS_RocAxi" ? swing(C.CHAS_RocPiv) : spin(C.CHAS_RocPiv, C.CHAS_RocAxi);
}
/* Point `nm` of corner `src` moved to p (as on the left; already through rigidC for src): the changes on every target. */
export function pointEdit(Call, src, nm, p, targets = targetsOf(src), mode = rigidMode()) {
  const out = {}, d = sub(p, Call[src][nm]);
  for (const t of targets) { const C = Call[t]; if (!C?.[nm]) continue; const pt = t === src ? p : add(C[nm], d); out[t] = rigidC(C, nm, pt, mode) || { [nm]: pt }; }
  return out;
}
/* A group of points of one corner moved rigidly: translated by d, then turned by ang about axis k through c
   (all as on the left of `src`). On the other corners: the same move about the centroid of the same points. */
export function groupEdit(Call, src, names, d, k, ang, targets = targetsOf(src), cSrc = null) {
  const out = {}, cen = (C) => mul(names.reduce((a, n) => add(a, C[n]), [0, 0, 0]), 1 / names.length), off = cSrc ? sub(cSrc, cen(Call[src])) : [0, 0, 0];
  for (const t of targets) { const C = Call[t]; if (!C || names.some((n) => !C[n])) continue; const c = add(cen(C), off), o = {};
    for (const n of names) { let q = add(C[n], d); if (ang) q = rotAbout(q, add(c, d), k, ang); o[n] = q; } out[t] = o; }
  return out;
}

// ------------------------------------------------------------------ dimensions (typed values)
const merged = (C, ch) => Object.assign({}, C, ch);
const along = (C, fix, mov, L) => ({ [mov]: add(C[fix], mul(unit(sub(C[mov], C[fix])), L)) });
const shiftN = (C, names, d) => Object.fromEntries(names.filter((n) => C[n]).map((n) => [n, add(C[n], d)]));
const rotN = (C, names, c, k, ang) => Object.fromEntries(names.filter((n) => C[n]).map((n) => [n, rotAbout(C[n], c, k, ang)]));
const mid = (a, b) => mul(add(a, b), 0.5);
const lineDist = (p, a, k) => len(perpTo(sub(p, a), unit(k)));
const radial = (C, nm, a, k, L) => { const kk = unit(k), r = perpTo(sub(C[nm], a), kk), f = sub(C[nm], r); return { [nm]: add(f, mul(unit(r), L)) }; };
/* value(t) = target, by the secant method on a one-parameter move (t = 0: as now). */
function solve(C, x, get, apply, target, h = 1e-3) {
  let t0 = 0, g0 = get(C, x) - target; if (Math.abs(g0) < 1e-10) return {};
  let t1 = h, g1 = get(merged(C, apply(C, t1)), x) - target;
  for (let i = 0; i < 50 && Math.abs(g1) > 1e-10; i++) { const dg = g1 - g0; if (Math.abs(dg) < 1e-15) break; const t2 = t1 - g1 * (t1 - t0) / dg; t0 = t1; g0 = g1; t1 = t2; g1 = get(merged(C, apply(C, t1)), x) - target; }
  return Math.abs(g1) < 1e-7 * (1 + Math.abs(target)) ? apply(C, t1) : null;
}
const UPRIGHT = BODIES.upright, ROCKER = BODIES.rocker, ARMS = ["ROCK_RodPnt", "ROCK_CoiPnt", "NSMA_UBarAttPnt"];
const kpOf = (C, x) => { const lo = C.UPRI_LowPnt, up = C.UPRI_UppPnt, t = -lo[2] / (up[2] - lo[2]), gp = add(lo, mul(sub(up, lo), t)), tw = (x.R - lo[2]) / (up[2] - lo[2]), wp = add(lo, mul(sub(up, lo), tw));
  return { kpi: Math.atan2(lo[1] - up[1], up[2] - lo[2]) * DEG, caster: Math.atan2(lo[0] - up[0], up[2] - lo[2]) * DEG, scrub: x.cp[1] - gp[1], trail: gp[0] - x.cp[0], offset: x.cp[1] - wp[1] }; };
const rockAx = (C) => unit(sub(C.CHAS_RocAxi, C.CHAS_RocPiv));
const armAng = (C, nm) => { const k = rockAx(C), ref = unit(perpTo(Math.abs(k[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], k)), r = perpTo(sub(C[nm], C.CHAS_RocPiv), k); return Math.atan2(dot(k, cross(ref, r)), dot(ref, r)) * DEG; };
const between = (C, a, b) => { const k = rockAx(C), u = unit(perpTo(sub(C[a], C.CHAS_RocPiv), k)), v = unit(perpTo(sub(C[b], C.CHAS_RocPiv), k)); return Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) * DEG; };
const kAx = (C) => unit(sub(C.UPRI_UppPnt, C.UPRI_LowPnt));
const steerAng = (C) => { const r = perpTo(sub(C.UPRI_TiePnt, C.UPRI_LowPnt), kAx(C)); return Math.atan2(-r[1], -r[0]) * DEG; };
const coord = (sub_, id, label, nm, i, moves, extra = []) => ({ sub: sub_, id, label, unit: "mm", get: (C) => C[nm][i], set: (C, v) => { const d = [0, 0, 0]; d[i] = v - C[nm][i]; return shiftN(C, [nm, ...extra], d); }, moves });

/* The dimensions of one corner. ax: "front" | "rear". Each: sub (subsystem), id, label, unit ("mm" in metres, "°", ""),
   get(C, x) and set(C, value, x) -> {point: position} or null; ro: read only. x = {cp, wc, R} of the corner, as on the left. */
export function cornerParams(ax, C) {
  const P = [], push = (...a) => P.push(...a), link = ax === "front" ? "Tie rod" : "Toe link", arm = ax === "front" ? "Steering arm" : "Toe-link arm";
  const rod = C.NSMA_PPAttPnt && C.ROCK_RodPnt && C.NSMA_PPAttPnt[2] > C.ROCK_RodPnt[2] ? "Pull rod" : "Push rod";
  for (const [w, W] of [["Upp", "Upper wishbone"], ["Low", "Lower wishbone"]]) {
    const F = `CHAS_${w}For`, A = `CHAS_${w}Aft`, B = `UPRI_${w}Pnt`, m = (C) => mid(C[F], C[A]);
    push({ sub: W, id: `${w}.legF`, label: "Front leg length", unit: "mm", get: (C) => len(sub(C[B], C[F])), set: (C, v) => along(C, B, F, v), moves: "the front chassis pivot, along the leg" },
      { sub: W, id: `${w}.legA`, label: "Rear leg length", unit: "mm", get: (C) => len(sub(C[B], C[A])), set: (C, v) => along(C, B, A, v), moves: "the rear chassis pivot, along the leg" },
      { sub: W, id: `${w}.span`, label: "Chassis pivot span", unit: "mm", get: (C) => len(sub(C[F], C[A])), set: (C, v) => { const c = m(C), u = unit(sub(C[F], C[A])); return { [F]: add(c, mul(u, v / 2)), [A]: add(c, mul(u, -v / 2)) }; }, moves: "both chassis pivots, about their midpoint" },
      { sub: W, id: `${w}.midx`, label: "Chassis pivots, fore–aft (mid)", unit: "mm", get: (C) => m(C)[0], set: (C, v) => shiftN(C, [F, A], [v - m(C)[0], 0, 0]), moves: "both chassis pivots" },
      { sub: W, id: `${w}.midy`, label: "Chassis pivots, from the centreline (mid)", unit: "mm", get: (C) => m(C)[1], set: (C, v) => shiftN(C, [F, A], [0, v - m(C)[1], 0]), moves: "both chassis pivots" },
      { sub: W, id: `${w}.midz`, label: "Chassis pivots, height (mid)", unit: "mm", get: (C) => m(C)[2], set: (C, v) => shiftN(C, [F, A], [0, 0, v - m(C)[2]]), moves: "both chassis pivots" },
      { sub: W, id: `${w}.fv`, label: "Front-view angle (ball joint above the pivots)", unit: "°", get: (C) => Math.atan2(C[B][2] - m(C)[2], C[B][1] - m(C)[1]) * DEG,
        set: (C, v, x) => solve(C, x, (D) => Math.atan2(D[B][2] - mid(D[F], D[A])[2], D[B][1] - mid(D[F], D[A])[1]) * DEG, (D, t) => shiftN(D, [F, A], [0, 0, t]), v), moves: "both chassis pivots, up or down" },
      { sub: W, id: `${w}.sv`, label: "Pivot axis, side-view angle (anti)", unit: "°", get: (C) => Math.atan2(C[F][2] - C[A][2], C[F][0] - C[A][0]) * DEG,
        set: (C, v, x) => solve(C, x, (D) => Math.atan2(D[F][2] - D[A][2], D[F][0] - D[A][0]) * DEG, (D, t) => rotN(D, [F, A], m(D), [0, 1, 0], t), v), moves: "both chassis pivots, turned about their midpoint" },
      { sub: W, id: `${w}.tv`, label: "Pivot axis, top-view angle", unit: "°", get: (C) => Math.atan2(C[F][1] - C[A][1], C[F][0] - C[A][0]) * DEG,
        set: (C, v, x) => solve(C, x, (D) => Math.atan2(D[F][1] - D[A][1], D[F][0] - D[A][0]) * DEG, (D, t) => rotN(D, [F, A], m(D), [0, 0, 1], t), v), moves: "both chassis pivots, turned about their midpoint" },
      { sub: W, id: `${w}.reach`, label: "Pivot axis → ball joint", unit: "mm", get: (C) => lineDist(C[B], C[F], sub(C[A], C[F])), set: (C, v) => radial(C, B, C[F], sub(C[A], C[F]), v), moves: "the ball joint, out from the pivot axis (the upright stretches)" },
      coord(W, `${w}.bjz`, "Ball joint height", B, 2, "the ball joint only (the upright stretches)"));
  }
  push({ sub: "Upright and kingpin", id: "kpi", label: "Kingpin inclination", unit: "°", get: (C, x) => kpOf(C, x).kpi, set: (C, v) => { const lo = C.UPRI_LowPnt, up = C.UPRI_UppPnt; return { UPRI_UppPnt: [up[0], lo[1] - Math.tan(v / DEG) * (up[2] - lo[2]), up[2]] }; }, moves: "the upper ball joint, sideways" },
    { sub: "Upright and kingpin", id: "caster", label: "Caster", unit: "°", get: (C, x) => kpOf(C, x).caster, set: (C, v) => { const lo = C.UPRI_LowPnt, up = C.UPRI_UppPnt; return { UPRI_UppPnt: [lo[0] - Math.tan(v / DEG) * (up[2] - lo[2]), up[1], up[2]] }; }, moves: "the upper ball joint, fore–aft" },
    { sub: "Upright and kingpin", id: "bjspan", label: "Ball joint to ball joint", unit: "mm", get: (C) => len(sub(C.UPRI_UppPnt, C.UPRI_LowPnt)), set: (C, v) => along(C, "UPRI_LowPnt", "UPRI_UppPnt", v), moves: "the upper ball joint, along the kingpin axis" },
    { sub: "Upright and kingpin", id: "scrub", label: "Scrub radius (at the ground)", unit: "mm", get: (C, x) => kpOf(C, x).scrub, set: (C, v, x) => shiftN(C, UPRIGHT, [0, kpOf(C, x).scrub - v, 0]), moves: "the whole upright, sideways (the wheel stays)" },
    { sub: "Upright and kingpin", id: "kpoff", label: "Kingpin offset (at the wheel centre)", unit: "mm", get: (C, x) => kpOf(C, x).offset, set: (C, v, x) => shiftN(C, UPRIGHT, [0, kpOf(C, x).offset - v, 0]), moves: "the whole upright, sideways (the wheel stays)" },
    { sub: "Upright and kingpin", id: "trail", label: "Mechanical trail", unit: "mm", get: (C, x) => kpOf(C, x).trail, set: (C, v, x) => shiftN(C, UPRIGHT, [v - kpOf(C, x).trail, 0, 0]), moves: "the whole upright, fore–aft" },
    { sub: "Upright and kingpin", id: "uprz", label: "Lower ball joint height (the whole upright)", unit: "mm", get: (C) => C.UPRI_LowPnt[2], set: (C, v) => shiftN(C, UPRIGHT, [0, 0, v - C.UPRI_LowPnt[2]]), moves: "the whole upright, up or down" },
    { sub: "Upright and kingpin", id: "sarm", label: `${arm} length (to the kingpin axis)`, unit: "mm", get: (C) => lineDist(C.UPRI_TiePnt, C.UPRI_LowPnt, kAx(C)), set: (C, v) => radial(C, "UPRI_TiePnt", C.UPRI_LowPnt, kAx(C), v), moves: `the ${link.toLowerCase()}'s outer point, out from the kingpin axis` },
    { sub: "Upright and kingpin", id: "sang", label: `${arm} angle, top view (0 = straight back, + inboard)`, unit: "°", get: (C) => steerAng(C),
      set: (C, v, x) => solve(C, x, steerAng, (D, t) => rotN(D, ["UPRI_TiePnt"], D.UPRI_LowPnt, kAx(D), t), v), moves: `the ${link.toLowerCase()}'s outer point, about the kingpin axis (Ackermann)` },
    coord("Upright and kingpin", "tiez", `${link} point on the upright, height`, "UPRI_TiePnt", 2, "that point only"),
    coord("Upright and kingpin", "rodz", `${rod} point on the upright, height`, "NSMA_PPAttPnt", 2, "that point only"));
  push({ sub: link, id: "tlen", label: `${link} length`, unit: "mm", get: (C) => len(sub(C.UPRI_TiePnt, C.CHAS_TiePnt)), set: (C, v) => along(C, "UPRI_TiePnt", "CHAS_TiePnt", v), moves: "the inboard end, along the link" },
    coord(link, "tinx", "Inboard end, fore–aft", "CHAS_TiePnt", 0, "the inboard end"), coord(link, "tiny", ax === "front" ? "Inboard end, from the centreline (rack)" : "Inboard end, from the centreline", "CHAS_TiePnt", 1, "the inboard end"),
    coord(link, "tinz", "Inboard end, height (bump steer)", "CHAS_TiePnt", 2, "the inboard end"),
    { sub: link, id: "tang", label: "Angle from horizontal (front view)", unit: "°", ro: true, get: (C) => Math.atan2(C.UPRI_TiePnt[2] - C.CHAS_TiePnt[2], C.UPRI_TiePnt[1] - C.CHAS_TiePnt[1]) * DEG });
  const rocked = (D, t) => rotN(D, ARMS, D.CHAS_RocPiv, rockAx(D), t);
  push({ sub: rod, id: "rlen", label: `${rod} length`, unit: "mm", get: (C) => len(sub(C.NSMA_PPAttPnt, C.ROCK_RodPnt)), set: (C, v, x) => solve(C, x, (D) => len(sub(D.NSMA_PPAttPnt, D.ROCK_RodPnt)), rocked, v), moves: "turns the rocker about its pivot axis" },
    { sub: rod, id: "rlen2", label: `${rod} length (rocker end along the rod)`, unit: "mm", get: (C) => len(sub(C.NSMA_PPAttPnt, C.ROCK_RodPnt)), set: (C, v) => along(C, "NSMA_PPAttPnt", "ROCK_RodPnt", v), moves: "the rocker's rod point, along the rod (the rocker changes)" },
    { sub: rod, id: "rang", label: "Angle from horizontal", unit: "°", ro: true, get: (C) => Math.asin(Math.abs(C.NSMA_PPAttPnt[2] - C.ROCK_RodPnt[2]) / len(sub(C.NSMA_PPAttPnt, C.ROCK_RodPnt))) * DEG },
    { sub: rod, id: "rtorock", label: "Angle to the rocker plane", unit: "°", ro: true, warn: 2, get: (C) => Math.asin(Math.min(1, Math.abs(dot(unit(sub(C.ROCK_RodPnt, C.NSMA_PPAttPnt)), rockAx(C))))) * DEG });
  push({ sub: "Rocker", id: "arm.rod", label: "Rod arm (pivot axis → rod point)", unit: "mm", get: (C) => lineDist(C.ROCK_RodPnt, C.CHAS_RocPiv, rockAx(C)), set: (C, v) => radial(C, "ROCK_RodPnt", C.CHAS_RocPiv, rockAx(C), v), moves: "the rod point, out from the pivot axis" },
    { sub: "Rocker", id: "arm.dmp", label: "Damper arm (pivot axis → damper point)", unit: "mm", get: (C) => lineDist(C.ROCK_CoiPnt, C.CHAS_RocPiv, rockAx(C)), set: (C, v) => radial(C, "ROCK_CoiPnt", C.CHAS_RocPiv, rockAx(C), v), moves: "the damper point, out from the pivot axis" },
    { sub: "Rocker", id: "arm.dl", label: "Drop-link arm (pivot axis → drop-link point)", unit: "mm", get: (C) => lineDist(C.NSMA_UBarAttPnt, C.CHAS_RocPiv, rockAx(C)), set: (C, v) => radial(C, "NSMA_UBarAttPnt", C.CHAS_RocPiv, rockAx(C), v), moves: "the drop-link point, out from the pivot axis" },
    { sub: "Rocker", id: "ratio", label: "Lever ratio, damper arm ÷ rod arm", unit: "", get: (C) => lineDist(C.ROCK_CoiPnt, C.CHAS_RocPiv, rockAx(C)) / lineDist(C.ROCK_RodPnt, C.CHAS_RocPiv, rockAx(C)),
      set: (C, v) => radial(C, "ROCK_CoiPnt", C.CHAS_RocPiv, rockAx(C), v * lineDist(C.ROCK_RodPnt, C.CHAS_RocPiv, rockAx(C))), moves: "the damper point, out from the pivot axis" },
    { sub: "Rocker", id: "ang.rd", label: "Angle between the rod and damper arms", unit: "°", get: (C) => between(C, "ROCK_RodPnt", "ROCK_CoiPnt"),
      set: (C, v, x) => solve(C, x, (D) => between(D, "ROCK_RodPnt", "ROCK_CoiPnt"), (D, t) => rotN(D, ["ROCK_CoiPnt"], D.CHAS_RocPiv, rockAx(D), t), v), moves: "the damper point, about the pivot axis" },
    { sub: "Rocker", id: "ang.rl", label: "Angle between the rod and drop-link arms", unit: "°", get: (C) => between(C, "ROCK_RodPnt", "NSMA_UBarAttPnt"),
      set: (C, v, x) => solve(C, x, (D) => between(D, "ROCK_RodPnt", "NSMA_UBarAttPnt"), (D, t) => rotN(D, ["NSMA_UBarAttPnt"], D.CHAS_RocPiv, rockAx(D), t), v), moves: "the drop-link point, about the pivot axis" },
    { sub: "Rocker", id: "turn", label: "Rocker angle (rod arm, about the pivot axis)", unit: "°", get: (C) => armAng(C, "ROCK_RodPnt"), set: (C, v) => rocked(C, (v - armAng(C, "ROCK_RodPnt")) / DEG), moves: "the rocker's three arm points, turned as a body" },
    coord("Rocker", "pivx", "Pivot, fore–aft (the whole rocker)", "CHAS_RocPiv", 0, "the whole rocker", ROCKER.slice(1)),
    coord("Rocker", "pivy", "Pivot, from the centreline (the whole rocker)", "CHAS_RocPiv", 1, "the whole rocker", ROCKER.slice(1)),
    coord("Rocker", "pivz", "Pivot, height (the whole rocker)", "CHAS_RocPiv", 2, "the whole rocker", ROCKER.slice(1)),
    { sub: "Rocker", id: "axtilt", label: "Pivot axis, angle from vertical", unit: "°", get: (C) => Math.acos(Math.min(1, Math.abs(rockAx(C)[2]))) * DEG,
      set: (C, v, x) => { const k = rockAx(C), h = unit(perpTo(k, [0, 0, 1])), turnAx = len(cross([0, 0, 1], h)) > 1e-6 ? unit(cross([0, 0, 1], h)) : [0, 1, 0];
        return solve(C, x, (D) => Math.acos(Math.min(1, Math.abs(rockAx(D)[2]))) * DEG, (D, t) => rotN(D, ROCKER.slice(1), D.CHAS_RocPiv, turnAx, t), v); }, moves: "the whole rocker, turned about its pivot" });
  push({ sub: "Damper", id: "dlen", label: "Eye-to-eye length, static", unit: "mm", get: (C) => len(sub(C.ROCK_CoiPnt, C.CHAS_AttPnt)), set: (C, v) => along(C, "ROCK_CoiPnt", "CHAS_AttPnt", v), moves: "the chassis end, along the damper" },
    coord("Damper", "dx", "Chassis end, fore–aft", "CHAS_AttPnt", 0, "the chassis end"), coord("Damper", "dy", "Chassis end, from the centreline", "CHAS_AttPnt", 1, "the chassis end"), coord("Damper", "dz", "Chassis end, height", "CHAS_AttPnt", 2, "the chassis end"),
    { sub: "Damper", id: "dtorock", label: "Angle to the rocker plane", unit: "°", ro: true, warn: 2, get: (C) => Math.asin(Math.min(1, Math.abs(dot(unit(sub(C.CHAS_AttPnt, C.ROCK_CoiPnt)), rockAx(C))))) * DEG });
  if (C.CHAS_PivPnt && C.UBAR_AttPnt) {
    const bang = (D) => Math.atan2(D.UBAR_AttPnt[2] - D.CHAS_PivPnt[2], D.UBAR_AttPnt[0] - D.CHAS_PivPnt[0]) * DEG;
    push({ sub: "Anti-roll bar", id: "blade", label: "Blade length", unit: "mm", get: (C) => len(sub(C.UBAR_AttPnt, C.CHAS_PivPnt)), set: (C, v) => along(C, "CHAS_PivPnt", "UBAR_AttPnt", v), moves: "the blade tip, along the blade" },
      { sub: "Anti-roll bar", id: "bang", label: "Blade angle, side view", unit: "°", get: bang, set: (C, v, x) => solve(C, x, bang, (D, t) => rotN(D, ["UBAR_AttPnt"], D.CHAS_PivPnt, [0, 1, 0], t), v), moves: "the blade tip, about the bar" },
      { sub: "Anti-roll bar", id: "dllen", label: "Drop link length", unit: "mm", get: (C) => len(sub(C.NSMA_UBarAttPnt, C.UBAR_AttPnt)), set: (C, v) => along(C, "NSMA_UBarAttPnt", "UBAR_AttPnt", v), moves: "the blade tip, along the drop link" },
      coord("Anti-roll bar", "barx", "Bar, fore–aft (pivot and blade)", "CHAS_PivPnt", 0, "the bar's pivot and blade tip", ["UBAR_AttPnt"]),
      coord("Anti-roll bar", "barz", "Bar, height (pivot and blade)", "CHAS_PivPnt", 2, "the bar's pivot and blade tip", ["UBAR_AttPnt"]),
      coord("Anti-roll bar", "bary", "Blade, from the centreline", "CHAS_PivPnt", 1, "the bar's pivot and blade tip", ["UBAR_AttPnt"]),
      { sub: "Anti-roll bar", id: "dlblade", label: "Drop link to the blade", unit: "°", ro: true, get: (C) => Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(C.UBAR_AttPnt, C.CHAS_PivPnt)), unit(sub(C.NSMA_UBarAttPnt, C.UBAR_AttPnt)))))) * DEG });
  }
  return P.filter((p) => { try { return isFinite(p.get(C, { cp: [0, 0.6, 0], wc: [0, 0.6, 0.2], R: 0.2 })); } catch { return false; } });
}
/* Which subsystems belong to a plane of the Planes sketch. */
export const PLANE_SUBS = { rocker: ["Rocker", "Pull rod", "Push rod", "Damper"], upper: ["Upper wishbone"], lower: ["Lower wishbone"], rod: ["Pull rod", "Push rod", "Rocker"], damper: ["Damper", "Rocker"],
  steer: ["Tie rod", "Toe link", "Upright and kingpin"], upright: ["Upright and kingpin"], arb: ["Anti-roll bar"], wheel: ["Upright and kingpin"] };

/* A typed dimension on corner src, repeated (as the same change) on the target corners: {cornerId: changes} or null. */
export function paramEdit(Call, ctx, src, ax, id, value, targets = targetsOf(src)) {
  const p0 = cornerParams(ax, Call[src]).find((p) => p.id === id); if (!p0 || p0.ro) return null;
  const dv = value - p0.get(Call[src], ctx[src]), out = {};
  for (const t of targets) { const C = Call[t]; if (!C) continue; const p = t === src ? p0 : cornerParams(cornerOf(t).axle, C).find((q) => q.id === id); if (!p) continue;
    const ch = p.set(C, t === src ? value : p.get(C, ctx[t]) + dv, ctx[t]); if (!ch) return null; if (Object.keys(ch).length) out[t] = ch; }
  return out;
}
/* Type a dimension: one undoable step on every target corner. */
export function applyParam(app, Call, ctx, src, ax, id, value) {
  const p = cornerParams(ax, Call[src]).find((q) => q.id === id), ch = paramEdit(Call, ctx, src, ax, id, value);
  if (!ch) { app.status(`${p?.label || id}: that value cannot be reached by moving ${p?.moves || "these points"}`, "err"); return false; }
  if (!Object.keys(ch).length) return true;
  const f = p.unit === "mm" ? `${(value * 1000).toFixed(2)} mm` : p.unit === "°" ? `${value.toFixed(2)}°` : value.toFixed(3);
  app.store.exec(cornersCmd(app, ch, `${p.sub}: ${p.label.toLowerCase()} → ${f} · ${Object.keys(ch).join(", ")}`)); return true;
}
/* The undoable change. */
export function cornersCmd(app, changes, label) {
  const s = app.store.s, G = app.bundle().geometry, v = writeCorners(G, s.overrides[s.car], changes);
  return setInput(s.car, "geom:hardpoints", v, label);
}

/* The dimension table of one corner (optionally only some subsystems). onEdit(id, value) commits. */
export function paramTable(ax, C, x, subs, onEdit, base) {
  const ps = cornerParams(ax, C).filter((p) => !subs || subs.includes(p.sub)), groups = [...new Set(ps.map((p) => p.sub))];
  const fmtV = (p, v) => (p.unit === "mm" ? (v * 1000).toFixed(2) : p.unit === "°" ? v.toFixed(2) : v.toFixed(3));
  const parse = (p, s) => (p.unit === "mm" ? +s / 1000 : +s);
  return el("div", { class: "gx-params" }, ...groups.map((g) => el("details", { class: "gx-sub", open: prefs.get("geom.sub." + g, !!subs || g === groups[0]) || null, ontoggle: (e) => prefs.put("geom.sub." + g, e.target.open) }, el("summary", {}, g),
    el("table", { class: "gx-t" }, ...ps.filter((p) => p.sub === g).map((p) => { let v, b; try { v = p.get(C, x); b = base ? p.get(base, x) : null; } catch { v = NaN; }
      const dl = b != null && isFinite(b) && Math.abs(v - b) > (p.unit === "mm" ? 5e-6 : 5e-4) ? `${v - b > 0 ? "+" : ""}${fmtV(p, v - b)}` : "";
      const warn = p.warn != null && Math.abs(v) > p.warn;
      return el("tr", { class: (dl ? "ch" : "") + (warn ? " warn" : ""), title: p.ro ? "Measured (read only)" : `Typing a value moves ${p.moves}.${b != null && isFinite(b) ? ` CAD: ${fmtV(p, b)} ${p.unit}` : ""}` },
        el("td", {}, p.label), el("td", {}, p.ro ? el("span", { class: "gx-ro" }, fmtV(p, v)) : el("input", { type: "number", step: p.unit === "" ? "0.01" : "0.1", value: fmtV(p, v), onchange: (e) => { const nv = parse(p, e.target.value); if (isFinite(nv)) onEdit(p.id, nv); } })),
        el("td", { class: "u" }, p.unit), el("td", { class: "d" }, dl)); })))));
}
