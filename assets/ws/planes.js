/* Planes (Build workspace): isolate one plane of the car and edit everything that lies in it.

   A plane is a point and a normal, worked out from the car as it is now:
     main planes      front (YZ), side (XZ) and top (XY), at an offset you type or snap to (axles, CG, wheels, ...)
     each corner      rocker (normal = the rocker's pivot axis), upper and lower wishbone, pull / push rod, damper,
                      steering (toe) arm (normal = the kingpin axis), upright, anti-roll-bar blade, wheel
     frame stations   planes fitted to groups of frame joints (bulkhead, hoops, ...)
     wings            the section plane of each wing
     your own         a plane through any three points you pick
   The sketch draws the car projected on the plane: what lies in it (within the tolerance) in color, where a tube
   or a section crosses it as a cross, the rest ghosted or hidden. Drag a point and it moves in the plane (its distance
   from the plane is kept); type along / up / off the plane, or x / y / z, for exact values. The 3-D view shows the
   plane and can isolate it too.

   Every edit is one undoable step on the same inputs as the rest of the site: hard points (geom:hardpoints, mirrored
   to the right side), frame joints (geom:frame, mirrored if you want), wheel track and wheelbase, CG (mass inputs),
   wing elements (the Aero page's wing design, kept in this browser; "Apply the wings to the car" puts the change
   into the aero inputs, as the Wing designer does). Coordinates: x forward, y left, z up, meters, origin on the
   ground under the front axle. */
import * as THREE from "three";
import { panels } from "./core/layout.js";
import { commands } from "./core/commands.js";
import { setInput, prefs } from "./core/store.js";
import { el } from "./ui/dom.js";
import { skinKg, plateMats, plateDensity } from "./core/composite.js";
import { CORNERS, cornerId, cornerOf, toLocal, toCar, allCorners, writeCorners, targetsOf, targetsText, targetChips, BODIES, rigidMode, bodyOfName, PIVOT_TXT, rigidC, pointEdit, groupEdit,
  cornersCmd, paramTable, PLANE_SUBS, rotAbout, applyParam } from "./geomedit.js";

// ------------------------------------------------------------------ vectors
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / (len(a) || 1));
const DEG = 180 / Math.PI, mm = (v, d = 1) => (v * 1000).toFixed(d), cap = (s) => s[0].toUpperCase() + s.slice(1);
const thru3 = (a, b, c) => unit(cross(sub(b, a), sub(c, a)));
const lineDist = (p, a, dir) => { const d = unit(dir), r = sub(p, a); return len(sub(r, mul(d, dot(r, d)))); };
const angPlane = (a, b, n) => Math.asin(Math.min(1, Math.abs(dot(unit(sub(b, a)), n)))) * DEG;
const multi = (label, cmds) => ({ label, keys: [...new Set(cmds.flatMap((c) => c.keys || ["overrides"]))], do(s) { cmds.forEach((c) => c.do(s)); }, undo(s) { [...cmds].reverse().forEach((c) => c.undo(s)); } });

// ------------------------------------------------------------------ the wing design (shared with the site's Aero page)
const WKEY = (car) => "lapsim.wings." + car;
export const wingDesign = (car) => { try { const d = JSON.parse(localStorage.getItem(WKEY(car)) || "null"); return d && d.els ? Object.assign({ plates: {} }, d) : { els: {}, plates: {} }; } catch { return { els: {}, plates: {} }; } };
const interp = (x, xs, ys) => { if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[ys.length - 1]; };
function nacaUnit(code, n = 46) {
  code = String(code).toLowerCase().replace("naca", "").trim().padStart(4, "0");
  if (!/^\d{4}$/.test(code)) throw new Error("not a NACA 4-digit code");
  const m = +code[0] / 100, p = +code[1] / 10, t = +code.slice(2) / 100, up = [], lo = [];
  for (let i = 0; i < n; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / (n - 1))), yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = m && p ? (x < p ? m / p ** 2 * (2 * p * x - x * x) : m / (1 - p) ** 2 * (1 - 2 * p + 2 * p * x - x * x)) : 0, dy = m && p ? (x < p ? 2 * m / p ** 2 * (p - x) : 2 * m / (1 - p) ** 2 * (p - x)) : 0, th = Math.atan(dy);
    up.push([x - yt * Math.sin(th), yc + yt * Math.cos(th)]); lo.push([x + yt * Math.sin(th), yc - yt * Math.cos(th)]); }
  return up.reverse().concat(lo.slice(1));
}
function pastedUnit(text) {
  const pts = String(text).split(/\n/).map((l) => l.replace(/,/g, " ").trim().split(/\s+/).map(Number)).filter((c) => c.length >= 2 && isFinite(c[0]) && isFinite(c[1]) && Math.abs(c[0]) <= 1.5);
  if (pts.length < 12) throw new Error("too few coordinates");
  const x0 = Math.min(...pts.map((p) => p[0])), c = Math.max(...pts.map((p) => p[0])) - x0, le = pts.reduce((a, p, i) => (p[0] < pts[a][0] ? i : a), 0), y0 = pts[le][1];
  return pts.map((p) => [(p[0] - x0) / c, (p[1] - y0) / c]);
}
function scaleUnit(u, kt, kc) {
  if (Math.abs(kt - 1) < 1e-9 && Math.abs(kc - 1) < 1e-9) return u;
  const le = u.reduce((a, p, i) => (p[0] < u[a][0] ? i : a), 0), up = u.slice(0, le + 1).reverse(), lo = u.slice(le).concat([u[0]]);
  const ux = up.map((p) => p[0]), uy = up.map((p) => p[1]), lx = lo.map((p) => p[0]), ly = lo.map((p) => p[1]), n = 46, top = [], bot = [];
  for (let i = 0; i < n; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / (n - 1))), a = interp(x, ux, uy), b = interp(x, lx, ly), c = kc * 0.5 * (a + b), t = kt * (a - b); top.push([x, c + t / 2]); bot.push([x, c - t / 2]); }
  return top.reverse().concat(bot.slice(1));
}
const perim = (poly) => poly.reduce((t, p, i) => t + Math.hypot(p[0] - poly[(i + 1) % poly.length][0], p[1] - poly[(i + 1) % poly.length][1]), 0);
/* One wing element as designed (same rules as the site's Wing designer): outline in the aero data's axes (x rearward from the front axle, z up). */
export function wingEl(G, d, name) {
  const b = (G.wing_elements || []).find((e) => e.name === name); if (!b || !b.le) return null;
  const x = (d.els || {})[name] || {};
  const e = { name, wing: b.wing, chord: x.chord ?? b.chord, angle: x.angle ?? b.angle_deg, le: [b.le[0] + (x.dx || 0), b.le[1] + (x.dz || 0)], thick: x.thick ?? 1, camber: x.camber ?? 1, skin: skinKg(x), span: b.span, y: b.y, base: b, edited: Object.keys(x).length > 0 };
  let u; try { u = x.coords ? pastedUnit(x.coords) : x.naca ? nacaUnit(x.naca) : b.unit; } catch { u = b.unit; }
  u = scaleUnit(u, e.thick, e.camber);
  const a = e.angle / DEG, ex = [Math.cos(a), Math.sin(a)], ez = [-Math.sin(a), Math.cos(a)], s = b.inverted !== false ? -1 : 1;
  e.poly = u.map(([px, py]) => [e.le[0] + e.chord * (px * ex[0] + s * py * ez[0]), e.le[1] + e.chord * (px * ex[1] + s * py * ez[1])]);
  e.te = [e.le[0] + e.chord * ex[0], e.le[1] + e.chord * ex[1]];
  e.mass = perim(e.poly) * e.span * e.skin;
  const a0 = b.angle_deg / DEG, bx = [Math.cos(a0), Math.sin(a0)], bz = [-Math.sin(a0), Math.cos(a0)];
  e.baseMass = perim(b.unit.map(([px, py]) => [b.le[0] + b.chord * (px * bx[0] + s * py * bz[0]), b.le[1] + b.chord * (px * bx[1] + s * py * bz[1])])) * b.span;
  return e;
}
// plate materials and wing skins: ./core/composite.js, as wings.js
function wingPlates(G, d, wing) {
  return (((G.wing_stacks || {}).endplates || {})[wing] || []).map((p) => { const e = (d.plates || {})[p.name] || {};
    const o = { base: p, edited: Object.keys(e).length > 0, height: e.height ?? p.height, length: e.length ?? p.length, thickness: e.thickness ?? p.thickness, density: plateDensity(e) };
    o.area = p.area * (o.height / p.height) * (o.length / p.length); o.mass = 2 * o.area * o.thickness * o.density; o.baseMass = 2 * p.area * p.thickness * plateMats()["Carbon plate"]; return o; });
}
function wingFinite(G, d, wing, design) {
  const els = (G.wing_elements || []).filter((e) => e.wing === wing).map((b) => (design ? wingEl(G, d, b.name) : { chord: b.chord, y: b.y, span: b.span }));
  const b = 2 * Math.max(...els.map((e) => e.y[1])), S = els.reduce((t, e) => t + e.chord * e.span, 0), AR = b * b / S;
  const pl = wingPlates(G, d, wing), outer = pl[pl.length - 1], h = outer ? (design ? outer.height : outer.base.height) : 0, ARe = AR * (1 + 1.9 * h / b);
  return { ARe, keep: ARe / (ARe + 2) };
}
const wingEdited = (G, d, wing) => (G.wing_elements || []).some((e) => e.wing === wing && Object.keys(d.els[e.name] || {}).length) || wingPlates(G, d, wing).some((p) => p.edited);
/* An undoable change to one element of the wing design. */
function wingCmd(app, name, patch, label) {
  const car = app.store.s.car, G = app.bundle().geometry, b = G.wing_elements.find((e) => e.name === name);
  return { label, keys: ["wings"],
    do() { const d = wingDesign(car); this.prev = localStorage.getItem(WKEY(car));
      const cur = Object.assign({}, d.els[name] || {}, patch), same = { chord: b.chord, angle: b.angle_deg, dx: 0, dz: 0 };
      for (const k of Object.keys(cur)) if (cur[k] == null || (k in same && Math.abs(cur[k] - same[k]) < 1e-9)) delete cur[k];
      if (Object.keys(cur).length) d.els[name] = cur; else delete d.els[name];
      try { localStorage.setItem(WKEY(car), JSON.stringify(d)); } catch { /* private mode */ } },
    undo() { try { if (this.prev == null) localStorage.removeItem(WKEY(car)); else localStorage.setItem(WKEY(car), this.prev); } catch { /* private mode */ } } };
}
/* The wing design into the car's aero inputs: each wing's downforce and induced drag scaled by the change the 2-D panel
   method (per stretch of span, at 15 m/s, in ground effect) and the span / endplate correction give, plus the mass change. */
async function applyWings(app) {
  const s = app.store.s, car = s.car, B = app.bundle(), G = B.geometry, d = wingDesign(car), rho = G.air_density || 1.12, cmds = [], lines = [];
  const base = (k) => B.schema.inputs.find((i) => i.key === k)?.value;
  app.status("Solving the wings (2-D panel method; the first call starts the engine)…", "busy");
  try {
    for (const wing of ["front_wing", "rear_wing"]) {
      const zs = (G.wing_stacks?.zones || []).filter((z) => z.wing === wing), k = `vehicle:aero.components.${wing}.`, nm = wing === "front_wing" ? "Front wing" : "Rear wing";
      if (!zs.length) continue;
      if (!wingEdited(G, d, wing)) { for (const f of ["cfd_downforce", "cfd_drag", "mass"]) if ((k + f) in s.overrides[car]) cmds.push(setInput(car, k + f, undefined)); continue; }
      let now = 0, was = 0;
      for (const z of zs) { const els = z.elements.map((n) => wingEl(G, d, n));
        const r = await app.engine.call("wing_stack", [z.elements, 15, rho, null, 0, true, els.map((e) => e.poly), els.map((e) => e.chord)]);
        now += r.downforce_N_per_m * z.width; was += z.result.downforce_N_per_m * z.width; }
      const f1 = wingFinite(G, d, wing, true), f0 = wingFinite(G, d, wing, false), ratio = (now * f1.keep) / (was * f0.keep), ind = base(k + "induced_drag") ?? 0.5;
      const df = base(k + "cfd_downforce"), dr = base(k + "cfd_drag"), ms = base(k + "mass");
      if (df != null) { cmds.push(setInput(car, k + "cfd_downforce", +(df * ratio).toPrecision(6))); lines.push(`${nm}: downforce × ${ratio.toFixed(3)}`); }
      if (dr != null) cmds.push(setInput(car, k + "cfd_drag", +(dr * (1 - ind + ind * ratio * ratio * f0.ARe / f1.ARe)).toPrecision(6)));
      const dm = (G.wing_elements || []).filter((e) => e.wing === wing).reduce((t, b) => { const e = wingEl(G, d, b.name); return t + e.mass - e.baseMass; }, 0) + wingPlates(G, d, wing).reduce((t, p) => t + p.mass - p.baseMass, 0);
      if (ms != null) { if (Math.abs(dm) > 1e-3) { cmds.push(setInput(car, k + "mass", +(ms + dm).toFixed(4))); lines.push(`${nm}: mass ${dm > 0 ? "+" : ""}${dm.toFixed(2)} kg`); } else if ((k + "mass") in s.overrides[car]) cmds.push(setInput(car, k + "mass", undefined)); }
    }
    if (cmds.length) app.store.exec(multi("Apply the wing design to the car", cmds));
    app.log(lines.length ? "Wings into the aero inputs: " + lines.join("; ") + ". Press Run simulation." : "The wings are as in the CAD: the aero inputs are back to the config.", "ok");
    app.status(lines.length ? "Wing design applied to the car" : "Wings as in the CAD", "ok");
  } catch (e) { app.log("Wings: " + (e.message || e), "err"); app.status("The wings could not be solved: " + (e.message || e), "err"); }
}

// ------------------------------------------------------------------ the car, as points you can move
const SHORT = { CHAS_LowFor: "Lower fwd", CHAS_LowAft: "Lower aft", CHAS_UppFor: "Upper fwd", CHAS_UppAft: "Upper aft", UPRI_LowPnt: "Lower BJ", UPRI_UppPnt: "Upper BJ",
  CHAS_TiePnt: "Tie rod in", UPRI_TiePnt: "Tie rod out", NSMA_PPAttPnt: "Rod out", CHAS_AttPnt: "Damper in", CHAS_RocAxi: "Rocker axis", CHAS_RocPiv: "Rocker pivot",
  ROCK_RodPnt: "Rocker · rod", ROCK_CoiPnt: "Rocker · damper", NSMA_UBarAttPnt: "Drop link", UBAR_AttPnt: "ARB tip", CHAS_PivPnt: "ARB pivot" };
const KIND_COL = { arm: "#2a78d6", upright: "#8a93a3", tie: "#1baf7a", rod: "#eb6834", rocker: "#eda100", damper: "#e34948", arb: "#6250d6", axis: "#eda100", frame: "#7d8796", wheel: "var(--psk-wheel)", wing: "#3f63b5", body: "#9aa6b8" };
const sideName = (s) => (s > 0 ? "left" : "right");

function inputVal(app, k) { const s = app.store.s, ov = s.overrides[s.car]; return k in ov ? ov[k] : app.bundle()?.schema.inputs.find((i) => i.key === k)?.value; }
const wingSecY = (G, wing) => { const zs = (G.wing_stacks?.zones || []).filter((z) => z.wing === wing); if (!zs.length) return wing === "rear_wing" ? 0.2 : 0.35; const z = zs.reduce((a, b) => (b.elements.length > a.elements.length ? b : a)); return +((z.y[0] + z.y[1]) / 2).toFixed(4); };

export function carModel(app) {
  const s = app.store.s, car = s.car, B = app.bundle(), G = B?.geometry; if (!G?.hardpoints?.front) return null;
  const ov = s.overrides[car], iv = (k, d) => inputVal(app, k) ?? d, HP = G.hardpoints;
  const wb = iv("vehicle:geometry.wheelbase", -HP.rear?.wheel?.x_offset || 1.55), R = (HP.front.wheel.tire_diameter || 0.4064) / 2;
  const pts = new Map(), put = (id, p, o) => pts.set(id, Object.assign({ id, p, edit: true }, o));
  const Call = allCorners(G, ov), same = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-7);
  for (const c of CORNERS) { const H = HP[c.axle], C = Call[c.id]; if (!H || !C) continue;
    for (const [nm, b] of Object.entries(H.points)) put(`hp:${c.axle}:${nm}:${c.side}`, toCar(G, c.axle, c.side, C[nm]), { kind: "hp", axle: c.axle, name: nm, side: c.side, corner: c.id, label: `${HP.names[nm] || nm} (${c.name})`, short: SHORT[nm] || nm, moved: !same(C[nm], b) }); }
  const axX = { front: 0, rear: -wb };
  for (const a of ["front", "rear"]) {
    const W = HP[a]?.wheel; if (!W) continue;
    const ht = iv(`vehicle:geometry.track_${a}`, 2 * W.half_track) / 2, cam = iv(`vehicle:${a}.static_camber_deg`, W.camber_deg || 0), toe = iv(`vehicle:${a}.static_toe_deg`, W.toe_deg || 0);
    for (const side of [1, -1]) {
      put(`wc:${a}:${side}`, [axX[a], side * ht, R], { kind: "wc", axle: a, side, cam, toe, width: W.tire_width || 0.19, label: `${cap(a)} wheel center (${sideName(side)})`, short: "Wheel center",
        moved: (`vehicle:geometry.track_${a}` in ov) || (a === "rear" && "vehicle:geometry.wheelbase" in ov) });
      put(`cp:${a}:${side}`, [axX[a], side * ht, 0], { kind: "cp", edit: false, axle: a, side, label: `${cap(a)} contact patch (${sideName(side)})`, short: "CP" });
    }
  }
  const fwf = iv("vehicle:mass.front_weight_fraction", 0.5), cgh = iv("vehicle:mass.cg_height", 0.28);
  put("cg", [-(1 - fwf) * wb, 0, cgh], { kind: "cg", label: "Center of gravity (the mass inputs)", short: "CG", moved: "vehicle:mass.front_weight_fraction" in ov || "vehicle:mass.cg_height" in ov });
  const F = ov["geom:frame"] || G.frame;
  (F?.nodes || []).forEach((n, i) => { const b = G.frame?.nodes?.[i]; put(`fn:${i}`, [-n[0], -n[1], n[2]], { kind: "fn", i, label: `Frame joint ${i + 1}`, short: `J${i + 1}`, moved: !b || Math.hypot(...sub(n, b)) > 1e-7 }); });
  const d = wingDesign(car), wloc = {};
  for (const b of G.wing_elements || []) {
    const e = wingEl(G, d, b.name); if (!e) continue;
    const y = wingSecY(G, b.wing), L = [-e.le[0], e.le[1]], T = [-e.te[0], e.te[1]], c = [T[0] - L[0], T[1] - L[1]], pp = [-c[1], c[0]], c2 = c[0] * c[0] + c[1] * c[1];
    wloc[b.name] = { y: e.y, chord: e.chord, angle: e.angle, st: e.poly.map((q) => { const r = [-q[0] - L[0], q[1] - L[1]]; return [(r[0] * c[0] + r[1] * c[1]) / c2, (r[0] * pp[0] + r[1] * pp[1]) / c2]; }) };
    put(`wl:${b.name}`, [L[0], y, L[1]], { kind: "wl", name: b.name, wing: b.wing, label: `${b.name} leading edge (moves the element)`, short: b.name, moved: e.edited });
    put(`wt:${b.name}`, [T[0], y, T[1]], { kind: "wt", name: b.name, wing: b.wing, label: `${b.name} trailing edge (turns the element about its leading edge)`, short: b.name + " TE", moved: e.edited, chord: e.chord });
  }
  const ctx = {}; for (const c of CORNERS) { const cp = pts.get(`cp:${c.axle}:${c.side}`), wc = pts.get(`wc:${c.axle}:${c.side}`); if (cp && wc) ctx[c.id] = { cp: toLocal(G, c.axle, c.side, cp.p), wc: toLocal(G, c.axle, c.side, wc.p), R }; }
  return { app, car, G, pts, wb, R, frame: F, wloc, design: d, body: G.tunnel?.body || null, C: Call, ctx };
}

/* Everything drawn, as polylines in car coordinates, from the points as they are (or as they are being dragged). */
function segments(M, P) {
  const out = [], g = (id) => P.get(id)?.p, HP = M.G.hardpoints;
  for (const a of ["front", "rear"]) if (HP[a]) for (const side of [1, -1]) {
    for (const [na, nb, kind] of HP.links) { const A = g(`hp:${a}:${na}:${side}`), Bp = g(`hp:${a}:${nb}:${side}`); if (A && Bp) out.push({ pts: [A, Bp], kind }); }
    const pv = g(`hp:${a}:CHAS_RocPiv:${side}`), ax = g(`hp:${a}:CHAS_RocAxi:${side}`); if (pv && ax) out.push({ pts: [pv, ax], kind: "axis", dash: true });
  }
  const F = M.frame;
  if (F?.tubes) {
    const T = F.tubes, memo = new Map(), C = (v) => [-v[0], -v[1], v[2]];
    const end = (ti, k) => { const key = ti * 2 + k; if (memo.has(key)) return memo.get(key); memo.set(key, null);
      const t = T[ti], n = t.n[k]; let p = null;
      if (n >= 0) p = g(`fn:${n}`);
      else if (t.host?.[k]) { const [hi, f] = t.host[k]; const a = end(hi, 0), b = end(hi, 1); p = a && b ? a.map((v, i) => v + f * (b[i] - v)) : null; }
      if (p && t.off?.[k]) p = add(p, C(t.off[k]));
      memo.set(key, p); return p; };
    T.forEach((t, i) => { const a = end(i, 0), b = end(i, 1); if (a && b) out.push({ pts: [a, b], kind: "frame" }); });
  }
  for (const [id, q] of P) if (q.kind === "wc") {
    const c = q.p, sd = q.side, gm = q.cam / DEG, tau = q.toe / DEG, up = [0, sd * Math.sin(gm), Math.cos(gm)];
    let f = [Math.cos(tau), -sd * Math.sin(tau), 0]; f = unit(sub(f, mul(up, dot(f, up)))); const ax = cross(f, up), R = M.R;
    const ring = (o) => Array.from({ length: 28 }, (_, i) => { const t = (i / 28) * 2 * Math.PI; return add(add(c, mul(ax, o)), add(mul(f, R * Math.cos(t)), mul(up, R * Math.sin(t)))); });
    const r1 = ring(q.width / 2), r2 = ring(-q.width / 2);
    out.push({ pts: r1, kind: "wheel", closed: true }, { pts: r2, kind: "wheel", closed: true });
    for (const i of [0, 7, 14, 21]) out.push({ pts: [r1[i], r2[i]], kind: "wheel" });
    void id;
  }
  for (const [nm, w] of Object.entries(M.wloc)) {
    const L = g(`wl:${nm}`), T = g(`wt:${nm}`); if (!L || !T) continue;
    const c = [T[0] - L[0], T[2] - L[2]], pp = [-c[1], c[0]], xz = w.st.map(([s, t]) => [L[0] + s * c[0] + t * pp[0], L[2] + s * c[1] + t * pp[1]]);
    const at = (y) => xz.map(([x, z]) => [x, y, z]);
    out.push({ pts: at(L[1]), kind: "wing", closed: true, sec: true });
    for (const sd of [1, -1]) { for (const y of w.y) out.push({ pts: at(sd * y), kind: "wing", closed: true, faint: true });
      out.push({ pts: [[L[0], sd * w.y[0], L[2]], [L[0], sd * w.y[1], L[2]]], kind: "wing", faint: true }, { pts: [[T[0], sd * w.y[0], T[2]], [T[0], sd * w.y[1], T[2]]], kind: "wing", faint: true }); }
  }
  if (M.body) out.push({ pts: M.body.map(([xt, z]) => [-xt, 0, z]), kind: "body", ref: true });
  return out;
}

// ------------------------------------------------------------------ planes
/* Axes of a plane's sketch: v as close to "up" as the plane allows, u = v × n, so the sketch is seen from the side n points to.
   n is turned so its largest component is positive (front planes are seen from the front, side planes from the left,
   top planes from above); "Flip" sees it from the other side. */
function axesOf(n0, flip) {
  let n = unit(n0); const big = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) ? i : m), 0); if (n[big] < 0) n = mul(n, -1); if (flip) n = mul(n, -1);
  let v; if (Math.abs(n[2]) < 0.9) v = unit(sub([0, 0, 1], mul(n, n[2]))); else { const u0 = unit(sub([1, 0, 0], mul(n, n[0]))); v = cross(n, u0); }
  return { n, u: cross(v, n), v };
}
const AXN = [["x", "forward", "rearward"], ["y", "left", "right"], ["z", "up", "down"]];
const dirName = (a) => { const i = [0, 1, 2].reduce((m, k) => (Math.abs(a[k]) > Math.abs(a[m]) ? k : m), 0); return Math.abs(a[i]) > 0.985 ? `${a[i] > 0 ? "+" : "−"}${AXN[i][0]} (${AXN[i][a[i] > 0 ? 1 : 2]})` : "along the plane"; };
export const cornerSide = () => (prefs.get("planes.side", 1) < 0 ? -1 : 1);
const planePrefs = (car) => prefs.get("planes.opts." + car, {});
const putPlanePrefs = (app, patch) => { const car = app.store.s.car; prefs.put("planes.opts." + car, Object.assign(planePrefs(car), patch)); app.store.set({ planeOpts: Date.now() }); };
export const activePlaneId = (app) => (app.store.s.plane !== undefined ? app.store.s.plane : prefs.get("planes.active." + app.store.s.car, null));
const setActive = (app, id) => { prefs.put("planes.active." + app.store.s.car, id); if (id && prefs.get("planes.layout", "split") === "3d") prefs.put("planes.layout", "split"); app.store.set({ plane: id, selection: null }); };

/* Frame stations: frame joints grouped along x (≥ 4 joints, gaps under 25 mm), each with a plane fitted through them. */
function frameStations(M) {
  const N = (M.frame || M.G.frame)?.nodes; if (!N) return [];   // the frame in the car: an imported frame has its own joints
  const xs = N.map((n, i) => [-n[0], i]).sort((a, b) => a[0] - b[0]), groups = []; let cur = [];
  for (const q of xs) { if (cur.length && q[0] - cur[cur.length - 1][0] > 0.025) { groups.push(cur); cur = []; } cur.push(q); }
  if (cur.length) groups.push(cur);
  return groups.filter((g) => g.length >= 4).map((g) => g.map((q) => q[1]));
}
/* Best plane through points (smallest direction of their spread, by Jacobi rotations on the 3 × 3 covariance). */
function fitPlane(P) {
  const c = mul(P.reduce((a, p) => add(a, p), [0, 0, 0]), 1 / P.length), A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) { const r = sub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; }
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 30; it++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(A[p][q]) < 1e-15) continue; const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]), cs = Math.cos(th), sn = Math.sin(th);
    for (let k = 0; k < 3; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = cs * a - sn * b; A[k][q] = sn * a + cs * b; }
    for (let k = 0; k < 3; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = cs * a - sn * b; A[q][k] = sn * a + cs * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = cs * a - sn * b; V[k][q] = sn * a + cs * b; }
  }
  const i = [0, 1, 2].reduce((m, k) => (A[k][k] < A[m][m] ? k : m), 0), n = [V[0][i], V[1][i], V[2][i]];
  return { o: c, n, rms: Math.sqrt(Math.max(0, A[i][i]) / P.length) };
}
/* Where two planes (n1·p = c1, n2·p = c2) cut a third (x = x0 or y = y0): the instant center of a pair of wishbones in that view. */
function viewIC(pl1, pl2, axis, at) {
  const [i, j] = axis === 0 ? [1, 2] : [0, 2];
  const r = (pl) => { const c = dot(pl.n, pl.o) - pl.n[axis] * at; return [pl.n[i], pl.n[j], c]; };
  const [a1, b1, c1] = r(pl1), [a2, b2, c2] = r(pl2), det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-9) return null;
  const s = (c1 * b2 - c2 * b1) / det, t = (a1 * c2 - a2 * c1) / det, p = [0, 0, 0]; p[axis] = at; p[i] = s; p[j] = t; return p;
}

export function planeList(M, P = M.pts) {
  const g = (id) => P.get(id)?.p, L = [], opts = planePrefs(M.car), off = (id, d) => (opts.off?.[id] ?? d), wb = M.wb, R = M.R;
  const add3_ = (pl) => { const f = axesOf(pl.n, opts.flip?.[pl.id]); L.push(Object.assign(pl, { n: f.n, u: f.u, v: f.v })); }, add3 = add3_;
  const yW = (a) => Math.abs(g(`wc:${a}:1`)?.[1] ?? 0.6), cg = g("cg");
  const stations = frameStations(M).map((ids) => ids.map((i) => `fn:${i}`));
  // ---- main planes
  const ax = (id, label, axis, def, snaps, desc) => { const o = [0, 0, 0]; o[axis] = off(id, def); const n = [0, 0, 0]; n[axis] = 1;
    add3({ id, group: "Main planes", label, axis, o, n, snaps, members: [], main: true, desc }); };
  ax("front", "Front plane (YZ)", 0, 0, [["Front axle", 0], ["Rear axle", -wb], ["CG", cg[0]], ...stations.map((s, k) => [`Frame station ${k + 1}`, s.reduce((t, id) => t + g(id)[0], 0) / s.length])],
    "Looking from the front. At an axle it draws the front-view instant center and the roll center from the wishbones as they are.");
  ax("side", "Side plane (XZ)", 1, 0, [["Centerline", 0], ["Front wheel center", yW("front")], ["Rear wheel center", yW("rear")], ["Front wing section", wingSecY(M.G, "front_wing")], ["Rear wing section", wingSecY(M.G, "rear_wing")],
    ["Front rocker pivot", g("hp:front:CHAS_RocPiv:1")?.[1] ?? 0.27], ["Rear rocker pivot", g("hp:rear:CHAS_RocPiv:1")?.[1] ?? 0.24]],
    "Looking from the left. Through a wheel center it draws the side-view instant center of that axle's wishbones (anti-dive / anti-lift geometry).");
  ax("top", "Top plane (XY)", 2, R, [["Ground", 0], ["Wheel centers", R], ["CG height", cg[2]], ["Lower ball joints", g("hp:front:UPRI_LowPnt:1")?.[2] ?? 0.1], ["Upper ball joints", g("hp:front:UPRI_UppPnt:1")?.[2] ?? 0.3]],
    "Looking from above.");
  // ---- each corner (the side picked in the plane list: pref planes.side)
  const S = cornerSide();
  for (const A of ["front", "rear"]) {
    if (!M.G.hardpoints[A]) continue;
    const id = (nm) => `hp:${A}:${nm}:${S}`, h = (nm) => g(id(nm)), grp = `${cap(A)} ${S > 0 ? "left" : "right"} corner (${cornerId(A, S)})`;
    const add3 = (pl) => add3_(Object.assign(pl, { corner: cornerId(A, S), ax: A, part: pl.id.split(".")[1] }));
    const piv = h("CHAS_RocPiv"), rax = h("CHAS_RocAxi"), rod = h("NSMA_PPAttPnt"), rr = h("ROCK_RodPnt"), rc = h("ROCK_CoiPnt"), dmp = h("CHAS_AttPnt");
    const pull = rod && rr && rod[2] > rr[2], rodN = pull ? "Pull rod" : "Push rod", rockN = unit(sub(rax, piv));
    const kpAxis = unit(sub(h("UPRI_UppPnt"), h("UPRI_LowPnt"))), wc = g(`wc:${A}:${S}`), cpp = g(`cp:${A}:${S}`);
    const kp = () => { const lo = h("UPRI_LowPnt"), up = h("UPRI_UppPnt"), t = -lo[2] / (up[2] - lo[2]), gp = add(lo, mul(sub(up, lo), t));
      return { kpi: Math.atan2(S * (lo[1] - up[1]), up[2] - lo[2]) * DEG, caster: Math.atan2(lo[0] - up[0], up[2] - lo[2]) * DEG, scrub: S * (cpp[1] - gp[1]), trail: gp[0] - cpp[0], len: len(sub(up, lo)) }; };
    add3({ id: `${A}.rocker`, group: grp, label: "Rocker plane", o: piv, n: rockN, members: ["CHAS_RocPiv", "CHAS_RocAxi", "ROCK_RodPnt", "ROCK_CoiPnt", "NSMA_UBarAttPnt"].map(id),
      desc: `Normal to the rocker's pivot axis (pivot → axis point). The ${rodN.toLowerCase()}, damper and drop link should act in it: their angle to it is load that bends the rocker and wastes motion ratio.`,
      metrics: (G) => { const p = G(id("CHAS_RocPiv")), a = unit(sub(G(id("CHAS_RocAxi")), p)), r1 = G(id("ROCK_RodPnt")), r2 = G(id("ROCK_CoiPnt")), lr = lineDist(r1, p, a), ld = lineDist(r2, p, a);
        const v1 = sub(r1, p), v2 = sub(r2, p), w1 = sub(v1, mul(a, dot(v1, a))), w2 = sub(v2, mul(a, dot(v2, a)));
        return [[`${rodN} to the plane`, angPlane(G(id("NSMA_PPAttPnt")), r1, a).toFixed(2), "°", 2], ["Damper to the plane", angPlane(r2, G(id("CHAS_AttPnt")), a).toFixed(2), "°", 2],
          ["Drop link to the plane", angPlane(G(id("UBAR_AttPnt")), G(id("NSMA_UBarAttPnt")), a).toFixed(2), "°", 5],
          ["Rod end off the plane", mm(dot(sub(r1, p), a)), "mm", 1], ["Damper end off the plane", mm(dot(sub(r2, p), a)), "mm", 1],
          ["Pivot axis → rod end", mm(lr), "mm"], ["Pivot axis → damper end", mm(ld), "mm"], ["Lever ratio, damper ÷ rod", (ld / lr).toFixed(3), ""],
          ["Angle between the rocker arms", (Math.acos(Math.max(-1, Math.min(1, dot(unit(w1), unit(w2))))) * DEG).toFixed(1), "°"]]; } });
    for (const [w, For, Aft, BJ] of [["Upper", "CHAS_UppFor", "CHAS_UppAft", "UPRI_UppPnt"], ["Lower", "CHAS_LowFor", "CHAS_LowAft", "UPRI_LowPnt"]])
      add3({ id: `${A}.${w.toLowerCase()}`, group: grp, label: `${w} wishbone plane`, o: h(For), n: thru3(h(For), h(Aft), h(BJ)), members: [For, Aft, BJ].map(id),
        desc: `Through the ${w.toLowerCase()} wishbone's two chassis pivots and its ball joint. Its line in the front view sets the instant center and roll center; the pivot axis's tilt in the side view sets the anti geometry.`,
        metrics: (G) => { const f = G(id(For)), a = G(id(Aft)), b = G(id(BJ)), m = mul(add(f, a), 0.5);
          return [["Chassis pivot span (fore–aft)", mm(len(sub(f, a))), "mm"], ["Pivot axis → ball joint", mm(lineDist(b, f, sub(a, f))), "mm"],
            ["Front-view angle (ball joint vs pivots)", (Math.atan2(b[2] - m[2], S * (b[1] - m[1])) * DEG).toFixed(2), "°"], ["Side-view tilt of the pivot axis", (Math.atan2(f[2] - a[2], f[0] - a[0]) * DEG).toFixed(2), "°"]]; } });
    add3({ id: `${A}.rod`, group: grp, label: `${rodN} plane`, o: rr, n: thru3(rod, rr, piv), members: ["NSMA_PPAttPnt", "ROCK_RodPnt", "CHAS_RocPiv"].map(id),
      desc: `Through the ${rodN.toLowerCase()} and the rocker pivot. Moving the rod's ends here changes its length and angle without moving it out of this plane.`,
      metrics: (G) => { const a = G(id("NSMA_PPAttPnt")), b = G(id("ROCK_RodPnt")), ra = unit(sub(G(id("CHAS_RocAxi")), G(id("CHAS_RocPiv"))));
        return [["Rod length", mm(len(sub(a, b))), "mm"], ["Angle from horizontal", (Math.asin(Math.abs(a[2] - b[2]) / len(sub(a, b))) * DEG).toFixed(2), "°"], ["Angle to the rocker plane", angPlane(a, b, ra).toFixed(2), "°", 2]]; } });
    add3({ id: `${A}.damper`, group: grp, label: "Damper plane", o: rc, n: thru3(rc, dmp, piv), members: ["ROCK_CoiPnt", "CHAS_AttPnt", "CHAS_RocPiv"].map(id),
      desc: "Through the damper (rocker end to chassis end) and the rocker pivot.",
      metrics: (G) => { const a = G(id("ROCK_CoiPnt")), b = G(id("CHAS_AttPnt")), ra = unit(sub(G(id("CHAS_RocAxi")), G(id("CHAS_RocPiv"))));
        return [["Eye-to-eye length, static", mm(len(sub(a, b))), "mm"], ["Angle from horizontal", (Math.asin(Math.abs(a[2] - b[2]) / len(sub(a, b))) * DEG).toFixed(2), "°"], ["Angle to the rocker plane", angPlane(a, b, ra).toFixed(2), "°", 2]]; } });
    const arm = A === "front" ? "Steering arm" : "Toe-link arm", link = A === "front" ? "Tie rod" : "Toe link";
    add3({ id: `${A}.steer`, group: grp, label: `${arm} plane`, o: h("UPRI_TiePnt"), n: kpAxis, members: ["UPRI_TiePnt", "CHAS_TiePnt"].map(id),
      desc: `Normal to the kingpin axis (lower to upper ball joint), through the ${link.toLowerCase()}'s outer end: the plane the ${arm.toLowerCase()} turns in. The ${link.toLowerCase()} pushes best when it lies in it.`,
      metrics: (G) => { const o = G(id("UPRI_TiePnt")), i = G(id("CHAS_TiePnt")), lo = G(id("UPRI_LowPnt")), k = unit(sub(G(id("UPRI_UppPnt")), lo));
        return [[`${arm} (to the kingpin axis)`, mm(lineDist(o, lo, k)), "mm"], [`${link} to the plane`, angPlane(i, o, k).toFixed(2), "°", 5], [`${link} length`, mm(len(sub(o, i))), "mm"]]; } });
    add3({ id: `${A}.upright`, group: grp, label: "Upright plane", o: h("UPRI_LowPnt"), n: thru3(h("UPRI_UppPnt"), h("UPRI_LowPnt"), h("UPRI_TiePnt")), members: ["UPRI_UppPnt", "UPRI_LowPnt", "UPRI_TiePnt"].map(id),
      desc: "Through the upright's two ball joints and its tie-rod point: the kingpin axis and the steering arm.",
      metrics: (G) => { const lo = G(id("UPRI_LowPnt")), up = G(id("UPRI_UppPnt")), t = -lo[2] / (up[2] - lo[2]), gp = add(lo, mul(sub(up, lo), t)), c = G(`cp:${A}:${S}`);
        return [["Kingpin inclination", (Math.atan2(S * (lo[1] - up[1]), up[2] - lo[2]) * DEG).toFixed(2), "°"], ["Caster", (Math.atan2(lo[0] - up[0], up[2] - lo[2]) * DEG).toFixed(2), "°"],
          ["Scrub radius (ground)", mm(S * (c[1] - gp[1])), "mm"], ["Mechanical trail", mm(gp[0] - c[0]), "mm"], ["Ball joint to ball joint", mm(len(sub(up, lo))), "mm"]]; } });
    const bp = h("CHAS_PivPnt");
    if (bp) add3({ id: `${A}.arb`, group: grp, label: "Anti-roll-bar blade plane", o: bp, n: [0, S, 0], members: ["CHAS_PivPnt", "UBAR_AttPnt", "NSMA_UBarAttPnt"].map(id),
      desc: "Normal to the bar (across the car), through its pivot: the plane the blade swings in. The drop link works best square to the blade and in this plane.",
      metrics: (G) => { const pv = G(id("CHAS_PivPnt")), tip = G(id("UBAR_AttPnt")), dl = G(id("NSMA_UBarAttPnt")), bl = unit(sub(tip, pv)), lk = unit(sub(dl, tip));
        return [["Blade length", mm(len(sub(tip, pv))), "mm"], ["Drop link length", mm(len(sub(dl, tip))), "mm"], ["Drop link to the plane", angPlane(tip, dl, [0, 1, 0]).toFixed(2), "°", 5],
          ["Drop link to blade", (Math.acos(Math.max(-1, Math.min(1, dot(bl, lk)))) * DEG).toFixed(1), "°"]]; } });
    if (wc) { const q = M.pts.get(`wc:${A}:${S}`), gm = q.cam / DEG, tau = q.toe / DEG, up = [0, S * Math.sin(gm), Math.cos(gm)]; let f = [Math.cos(tau), -S * Math.sin(tau), 0]; f = unit(sub(f, mul(up, dot(f, up))));
      add3({ id: `${A}.wheel`, group: grp, label: "Wheel plane", o: wc, n: cross(f, up), members: [`wc:${A}:${S}`, `cp:${A}:${S}`], keep3D: ["wheels"],
        desc: "The wheel's center plane, with the static camber and toe. Drag the wheel center across to change the track.",
        metrics: () => { const k = kp(); return [["Static camber", (+q.cam).toFixed(2), "°"], ["Static toe", (+q.toe).toFixed(2), "°"], ["Track", mm(2 * Math.abs(g(`wc:${A}:${S}`)[1]), 1), "mm"], ["Kingpin inclination", k.kpi.toFixed(2), "°"], ["Caster", k.caster.toFixed(2), "°"], ["Scrub radius", mm(k.scrub), "mm"], ["Mechanical trail", mm(k.trail), "mm"]]; } }); }
    void kpAxis;
  }
  // ---- frame stations
  stations.forEach((ids, k) => { const f = fitPlane(ids.map(g)), xs = ids.map((i) => g(i)[0]), xm = xs.reduce((a, b) => a + b, 0) / xs.length;
    const name = k === stations.length - 1 && xm > 0.3 ? "Front bulkhead" : k === 0 && xm < -1.4 ? "Rear of the frame" : `Frame station at x ${mm(xm, 0)} mm`;
    add3({ id: `frame.${k}`, group: "Frame", label: name, o: f.o, n: f.n, members: ids, tol: Math.max(0.003, 2.5 * f.rms),
      desc: `A plane fitted through ${ids.length} frame joints (rms ${mm(f.rms, 1)} mm off it). Drag a joint to move it; "Mirror" moves its partner on the other side too.`,
      metrics: (G) => { const ff = fitPlane(ids.map(G)); return [["Joints", String(ids.length), ""], ["Spread off the fitted plane (rms)", mm(ff.rms), "mm"], ["Tilt from vertical", (Math.asin(Math.min(1, Math.abs(ff.n[2]))) * DEG).toFixed(1), "°"]]; } }); });
  // ---- wings
  for (const wing of ["front_wing", "rear_wing"]) {
    const els = (M.G.wing_elements || []).filter((e) => e.wing === wing && M.wloc[e.name]); if (!els.length) continue;
    const y = wingSecY(M.G, wing), nm = wing === "front_wing" ? "Front wing" : "Rear wing";
    add3({ id: `wing.${wing}`, group: "Wings", label: `${nm} section`, o: [0, y, 0], n: [0, 1, 0], members: els.flatMap((e) => [`wl:${e.name}`, `wt:${e.name}`]), keep3D: ["aero"], wing,
      desc: `The ${nm.toLowerCase()}'s elements cut at y = ${mm(y, 0)} mm (where most of them overlap). Drag a leading edge to move an element, a trailing edge to turn it. The design is the Aero page's (Wing designer, Wing studio).`,
      metrics: (G) => els.flatMap((e, i) => { const L = G(`wl:${e.name}`), T = G(`wt:${e.name}`), ang = Math.atan2(T[2] - L[2], -(T[0] - L[0])) * DEG, rows = [[`${e.name} angle · chord`, `${ang.toFixed(2)}° · ${mm(len(sub(T, L)), 0)}`, "mm"]];
        if (i) { const pT = G(`wt:${els[i - 1].name}`); rows.push([`Gap ${els[i - 1].name} trailing edge → ${e.name} leading edge`, mm(len(sub(L, pT))), "mm"]); }
        return rows; }) });
  }
  // ---- your own: through three points
  for (const c of opts.custom || []) { const p = c.ids.map(g); if (p.some((q) => !q)) continue; const n = thru3(...p); if (!isFinite(n[0]) || len(cross(sub(p[1], p[0]), sub(p[2], p[0]))) < 1e-9) continue;
    add3({ id: c.id, group: "Your planes", label: c.label, o: p[0], n, members: c.ids, custom: true, desc: "A plane through three points you picked. It follows them when they move." }); }
  // constructions: roll center in a front plane at an axle; side-view instant center in a side plane through a wheel center
  const fr = L.find((p) => p.id === "front"), sd = L.find((p) => p.id === "side");
  fr.construct = (G) => { const out = { lines: [], marks: [], rows: [] };
    for (const [A, xa] of [["front", 0], ["rear", -wb]]) { if (Math.abs(fr.o[0] - xa) > 0.06 || !M.G.hardpoints[A]) continue;
      for (const s of [1, -1]) { const q = (nm) => G(`hp:${A}:${nm}:${s}`), up = { o: q("CHAS_UppFor"), n: thru3(q("CHAS_UppFor"), q("CHAS_UppAft"), q("UPRI_UppPnt")) }, lo = { o: q("CHAS_LowFor"), n: thru3(q("CHAS_LowFor"), q("CHAS_LowAft"), q("UPRI_LowPnt")) };
        const ic = viewIC(up, lo, 0, fr.o[0]), cp = [fr.o[0], G(`cp:${A}:${s}`)[1], 0]; if (!ic) continue;
        const t = -cp[1] / (ic[1] - cp[1]), rc = [fr.o[0], 0, t * ic[2]];
        out.lines.push([[fr.o[0], q("UPRI_UppPnt")[1], q("UPRI_UppPnt")[2]], ic], [[fr.o[0], q("UPRI_LowPnt")[1], q("UPRI_LowPnt")[2]], ic], [cp, ic], [cp, rc]);
        out.marks.push([ic, `IC ${sideName(s)}`]);
        if (s === 1) { out.marks.push([rc, `RC ${A}`]); out.rows.push([`Roll center height, ${A} axle`, mm(rc[2]), "mm"], [`Front-view swing arm, ${A} axle`, mm(Math.hypot(ic[1] - cp[1], ic[2])), "mm"]); } } }
    return out; };
  sd.construct = (G) => { const out = { lines: [], marks: [], rows: [] }, h = G("cg")[2];
    for (const [A, xa] of [["front", 0], ["rear", -wb]]) { const yw = Math.abs(G(`wc:${A}:1`)[1]); if (Math.abs(Math.abs(sd.o[1]) - yw) > 0.06 || !M.G.hardpoints[A]) continue;
      const s = sd.o[1] >= 0 ? 1 : -1, q = (nm) => G(`hp:${A}:${nm}:${s}`), up = { o: q("CHAS_UppFor"), n: thru3(q("CHAS_UppFor"), q("CHAS_UppAft"), q("UPRI_UppPnt")) }, lo = { o: q("CHAS_LowFor"), n: thru3(q("CHAS_LowFor"), q("CHAS_LowAft"), q("UPRI_LowPnt")) };
      const ic = viewIC(up, lo, 1, sd.o[1]); if (!ic) continue; const cp = [xa, sd.o[1], 0], dir = A === "front" ? -1 : 1, th = Math.atan(ic[2] / (dir * (ic[0] - cp[0]) || 1e-9));   // the swing-arm line's inclination (IC may be on either side)
      out.lines.push([[q("UPRI_UppPnt")[0], sd.o[1], q("UPRI_UppPnt")[2]], ic], [[q("UPRI_LowPnt")[0], sd.o[1], q("UPRI_LowPnt")[2]], ic], [cp, ic]); out.marks.push([ic, `IC ${A}`]);
      out.rows.push([`Side-view swing-arm angle θ, ${A} axle`, (th * DEG).toFixed(2), "°"], [`${A === "front" ? "Anti-dive" : "Anti-lift"}, ${A} axle: tan θ · L / h, if this axle did all the braking (outboard brakes)`, (100 * Math.tan(th) * wb / h).toFixed(1), "%"]); }
    return out; };
  return L;
}

// ------------------------------------------------------------------ editing: one point to a new position
const bodyOf = (q) => (q?.kind === "hp" ? bodyOfName(q.name) : null);
const partMoved = (M, q) => { const b = rigidMode() !== "off" && bodyOf(q); return !!b && BODIES[b].some((n) => M.pts.get(`hp:${q.axle}:${n}:${q.side}`)?.moved); };
/* The hard-point changes, as {cornerId: {point: position as on the left}}, for point `id` (a hard point) moved to p. */
const hpChanges = (M, id, p) => { const q = M.pts.get(id); return pointEdit(M.C, q.corner, q.name, toLocal(M.G, q.axle, q.side, p)); };
const setCorners = (M, N, ch) => { for (const [cid, pts] of Object.entries(ch)) { const c = cornerOf(cid); for (const [nm, v] of Object.entries(pts)) { const k = `hp:${c.axle}:${nm}:${c.side}`, o = N.get(k); if (o) N.set(k, Object.assign({}, o, { p: toCar(M.G, c.axle, c.side, v) })); } } };
function constrain(M, P, id, p) {
  const q = M.pts.get(id); p = p.slice();
  if (q.kind === "hp") { const r = rigidC(M.C[q.corner], q.name, toLocal(M.G, q.axle, q.side, p)); return r ? (r[q.name] ? toCar(M.G, q.axle, q.side, r[q.name]) : q.p) : p; }
  if (q.kind === "wc") { p[2] = M.R; if (q.axle === "front") p[0] = 0; }
  else if (q.kind === "cg") p[1] = 0;
  else if (q.kind === "wl") p[1] = q.p[1];
  else if (q.kind === "wt") { const L = P.get(`wl:${q.name}`).p, c = M.wloc[q.name].chord, dx = p[0] - L[0], dz = p[2] - L[2], r = Math.hypot(dx, dz) || 1; p = [L[0] + c * dx / r, q.p[1], L[2] + c * dz / r]; }
  return p;
}
/* The points as they would be with `id` at `p` (partners included: the mirrored hard point, the mirrored frame joint,
   the trailing edge with its leading edge, the rear suspension with the rear axle, the contact patch with its wheel). */
function moved(M, P, id, p) {
  const N = new Map(P), q = M.pts.get(id), set = (k, v) => { const o = N.get(k); if (o) N.set(k, Object.assign({}, o, { p: v })); };
  if (q.kind === "hp") setCorners(M, N, hpChanges(M, id, p)); else set(id, p);
  if (q.kind === "fn" && mirrorOn(M.app)) { const j = partnerNode(M, q.i); if (j != null) set(`fn:${j}`, [p[0], -p[1], p[2]]); }
  if (q.kind === "wl") { const d = sub(p, P.get(id).p); set(`wt:${q.name}`, add(P.get(`wt:${q.name}`).p, d)); }
  if (q.kind === "wc") { const d = sub(p, P.get(id).p);
    for (const s of [1, -1]) { const w = P.get(`wc:${q.axle}:${s}`).p, y = s * Math.abs(p[1]); set(`wc:${q.axle}:${s}`, [p[0], y, w[2]]); set(`cp:${q.axle}:${s}`, [p[0], y, 0]); }
    if (q.axle === "rear" && Math.abs(d[0]) > 1e-9 && moveRearOn(M.app)) for (const [k, o] of P) if (o.kind === "hp" && o.axle === "rear") set(k, add(o.p, [d[0], 0, 0])); }
  void set;
  return N;
}
const mirrorOn = (app) => prefs.get("planes.mirror", true), moveRearOn = (app) => prefs.get("planes.moveRear", true);
function partnerNode(M, i) {
  const N = M.frame.nodes, n = N[i]; if (Math.abs(n[1]) < 0.003) return null;
  let best = null, bd = 0.004; N.forEach((m, j) => { if (j === i) return; const dd = Math.hypot(m[0] - n[0], m[1] + n[1], m[2] - n[2]); if (dd < bd) { bd = dd; best = j; } }); return best;
}
const r6 = (v) => +v.toFixed(6);
/* Frame joints moved: {node index: position (car axes)} -> the undoable change of geom:frame. */
function frameCmd(app, M, moves, label) {
  const s = app.store.s, ov = s.overrides[s.car], G = M.G, F = JSON.parse(JSON.stringify(ov["geom:frame"] || G.frame));
  for (const [i, p] of Object.entries(moves)) F.nodes[+i] = [r6(-p[0]), r6(-p[1]), r6(p[2])];
  const back = F.nodes.length === G.frame.nodes.length && F.nodes.every((n, k) => n.every((v, c) => Math.abs(v - G.frame.nodes[k][c]) < 1e-7)) && JSON.stringify(F.tubes) === JSON.stringify(G.frame.tubes);
  return setInput(s.car, "geom:frame", back ? undefined : F, label || "Move frame joints");
}
/* The tubes at a frame joint: length (type it: the joint moves along the tube) and angle from horizontal. */
function jointTubes(app, M, q) {
  const T = M.frame?.tubes || [], rows = [];
  T.forEach((t) => { const k = t.n[0] === q.i ? 0 : t.n[1] === q.i ? 1 : -1; if (k < 0 || t.n[1 - k] < 0) return; const o = M.pts.get(`fn:${t.n[1 - k]}`)?.p; if (!o) return;
    const L = len(sub(q.p, o)), ang = Math.asin(Math.min(1, Math.abs(q.p[2] - o[2]) / (L || 1))) * DEG;
    rows.push(el("tr", { title: "Type a length: this joint moves along the tube, the other end stays" }, el("td", {}, `→ J${t.n[1 - k] + 1}`),
      el("td", {}, el("input", { type: "number", step: "0.5", value: mm(L, 1), onchange: (e) => { const v = +e.target.value / 1000; if (v > 0.001) commit(app, M, `fn:${q.i}`, add(o, mul(unit(sub(q.p, o)), v)), ""); } })),
      el("td", { class: "u" }, "mm"), el("td", { class: "d" }, `${ang.toFixed(1)}°`))); });
  return rows.length ? el("div", {}, el("div", { class: "muted small" }, "Tubes at this joint (length · angle from horizontal)"), el("table", { class: "gx-t" }, ...rows)) : null;
}
/* The undoable change for a point moved to p (p already constrained). */
function commit(app, M, id, p, where, label) {
  const s = app.store.s, car = s.car, B = app.bundle(), G = B.geometry, q = M.pts.get(id), ov = s.overrides[car], cmds = [], lab = `${q.short || q.label}${where ? " in the " + where : ""}`;
  const baseIn = (k) => B.schema.inputs.find((i) => i.key === k)?.value, setNum = (k, v) => cmds.push(setInput(car, k, Math.abs(v - baseIn(k)) < 1e-9 ? undefined : v));
  const rearShift = (dx) => { const ch = {}; for (const cid of ["RL", "RR"]) { const C = M.C[cid]; if (C) ch[cid] = Object.fromEntries(Object.entries(C).map(([n, v]) => [n, [v[0] + dx, v[1], v[2]]])); } return cornersCmd(app, ch, ""); };
  if (q.kind === "hp") { const ch = hpChanges(M, id, p), b = Object.values(ch)[0] && Object.keys(ch[q.corner] || {}).length > 1 && bodyOf(q);
    app.store.exec(cornersCmd(app, ch, `${b ? `${cap(b)} ${rigidMode() === "move" ? "moved" : PIVOT_TXT[q.name].replace(/^about/, "turned about")} (${q.short})` : `Move ${q.short}`}${where ? " in the " + where : ""} · ${Object.keys(ch).join(", ")}`)); return; }
  else if (q.kind === "fn") {
    const F = JSON.parse(JSON.stringify(ov["geom:frame"] || G.frame)), j = mirrorOn(app) ? partnerNode(M, q.i) : null;
    F.nodes[q.i] = [r6(-p[0]), r6(-p[1]), r6(p[2])]; if (j != null) F.nodes[j] = [r6(-p[0]), r6(p[1]), r6(p[2])];
    const same = !ov["geom:frame"] || (ov["geom:frame"].tubes?.length === G.frame.tubes.length && F.nodes.length === G.frame.nodes.length);
    const back = same && F.nodes.every((n, k) => n.every((v, c) => Math.abs(v - G.frame.nodes[k][c]) < 1e-7)) && JSON.stringify(F.tubes) === JSON.stringify(G.frame.tubes);
    cmds.push(setInput(car, "geom:frame", back ? undefined : F));
  } else if (q.kind === "wc") {
    setNum(`vehicle:geometry.track_${q.axle}`, +(2 * Math.abs(p[1])).toFixed(5));
    if (q.axle === "rear") { const wb = +(-p[0]).toFixed(5), dx = p[0] - q.p[0]; setNum("vehicle:geometry.wheelbase", wb);
      if (Math.abs(dx) > 1e-9 && moveRearOn(app)) cmds.push(rearShift(dx)); }
  } else if (q.kind === "cg") { setNum("vehicle:mass.front_weight_fraction", +Math.min(0.75, Math.max(0.25, 1 + p[0] / M.wb)).toFixed(4)); setNum("vehicle:mass.cg_height", +Math.max(0.05, p[2]).toFixed(5)); }
  else if (q.kind === "wl") { const b = G.wing_elements.find((e) => e.name === q.name); app.store.exec(wingCmd(app, q.name, { dx: +(-p[0] - b.le[0]).toFixed(5), dz: +(p[2] - b.le[1]).toFixed(5) }, `Move ${q.name}${where ? " in the " + where : ""}`)); return; }
  else if (q.kind === "wt") { const L = M.pts.get(`wl:${q.name}`).p; app.store.exec(wingCmd(app, q.name, { angle: +(Math.atan2(p[2] - L[2], -(p[0] - L[0])) * DEG).toFixed(3) }, `Turn ${q.name}${where ? " in the " + where : ""}`)); return; }
  if (cmds.length) app.store.exec(multi(label || `Move ${lab}`, cmds));
}
function resetPoint(app, M, id) {
  const s = app.store.s, car = s.car, G = app.bundle().geometry, q = M.pts.get(id), ov = s.overrides[car];
  if (q.kind === "hp") { const b = rigidMode() !== "off" && bodyOf(q), names = (b ? BODIES[b] : [q.name]), H = G.hardpoints, ch = {};
    for (const t of targetsOf(q.corner)) { const c = cornerOf(t); if (!H[c.axle]) continue; ch[t] = Object.fromEntries(names.filter((n) => H[c.axle].points[n]).map((n) => [n, H[c.axle].points[n].slice()])); }
    app.store.exec(cornersCmd(app, ch, `${b ? cap(b) : q.short} back to the CAD · ${Object.keys(ch).join(", ")}`)); void ov; }
  else if (q.kind === "fn") { const F = ov["geom:frame"], b = (!F || F.nodes.length === G.frame.nodes.length) ? G.frame.nodes[q.i] : null;   // an imported frame has no baseline joint to go back to
    if (b) commit(app, M, id, [-b[0], -b[1], b[2]], ""); else app.log("This frame was imported: its joints have no baseline position to go back to (undo the import instead).", "warn"); }
  else if (q.kind === "wc") app.store.exec(multi(`${q.label} back to the config`, [`vehicle:geometry.track_${q.axle}`, ...(q.axle === "rear" ? ["vehicle:geometry.wheelbase"] : [])].map((k) => setInput(car, k, undefined))));
  else if (q.kind === "cg") app.store.exec(multi("CG back to the config", ["vehicle:mass.front_weight_fraction", "vehicle:mass.cg_height"].map((k) => setInput(car, k, undefined))));
  else if (q.kind === "wl" || q.kind === "wt") app.store.exec(wingCmd(app, q.name, { dx: null, dz: null, angle: null, chord: null }, `${q.name} back to the CAD`));
}

// ------------------------------------------------------------------ the sketch (2-D view of the active plane)
const selId = (sel) => (sel?.kind === "hardpoint" ? `hp:${sel.axle}:${sel.name}:${sel.side || 1}` : sel?.kind === "ppoint" ? sel.id : null);
const selectPt = (app, M, id) => { const q = id && M.pts.get(id); app.store.set({ selection: !q ? null : q.kind === "hp" ? { kind: "hardpoint", axle: q.axle, name: q.name, side: q.side } : { kind: "ppoint", id } }); };
const STEPS_MM = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

export class PlaneSketch {
  constructor(host, app) {
    this.app = app; this.host = host;
    this.bar = el("div", { class: "psk-bar" }); this.draw_ = el("div", { class: "psk-draw" }); this.side = el("div", { class: "psk-side" });
    this.read = el("span", { class: "psk-read" });
    host.append(this.bar, el("div", { class: "psk-main" }, this.draw_, this.side));
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); this.draw_.append(this.svg);
    this.vw = null; this.preview = null; this.drag = null; this.pan = null;
    this.svg.addEventListener("pointerdown", (e) => this.down(e));
    this.svg.addEventListener("pointermove", (e) => this.move(e));
    this.svg.addEventListener("pointerup", (e) => this.up(e));
    this.svg.addEventListener("dblclick", () => this.fit());
    this.group = new Set();
    this.svg.addEventListener("wheel", (e) => { if (!this.vw) return; e.preventDefault(); const r = this.svg.getBoundingClientRect(), [U, V] = this.toUV(e.clientX - r.left, e.clientY - r.top), f = Math.exp(-e.deltaY * 0.0015);
      this.vw.k *= f; this.vw.cu = U - (U - this.vw.cu) / f; this.vw.cv = V - (V - this.vw.cv) / f; this.userView = true; this.paint(); }, { passive: false });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.draw_);
    this.refresh(true);
  }
  dispose() { this.ro.disconnect(); }
  resize() { this.W = this.draw_.clientWidth; this.H = this.draw_.clientHeight; if (this.pl && (!this.vw || !this.userView)) this.fit(); else this.paint(); }
  update(keys) {
    if (this.drag) return;
    if (keys.some((k) => ["overrides", "car", "bundle", "wings", "plane", "planeOpts"].includes(k))) this.refresh(keys.includes("plane") || keys.includes("car") || keys.includes("bundle"));
    else if (keys.includes("selection")) { this.paint(); this.drawSide(); }
  }
  tol() { return this.pl?.tol || planePrefs(this.app.store.s.car).tol || 0.002; }
  iso() { const o = planePrefs(this.app.store.s.car).isolate; return (o && typeof o === "object" ? o[this.pl?.id] : undefined) ?? !this.pl?.main; }   // main planes are views: the rest ghosted
  labels() { return planePrefs(this.app.store.s.car).labels !== false; }
  refresh(fit) {
    this.M = carModel(this.app); this.PL = this.M ? planeList(this.M) : [];
    const id = activePlaneId(this.app); this.pl = this.PL.find((p) => p.id === id) || null;
    this.drawBar(); this.drawSide();
    if (fit || !this.vw) this.fit(); else this.paint();
  }
  prj(p) { const r = sub(p, this.pl.o); return [dot(r, this.pl.u), dot(r, this.pl.v), dot(r, this.pl.n)]; }
  toUV(sx, sy) { const { k, cu, cv } = this.vw; return [cu + (sx - this.W / 2) / k, cv - (sy - this.H / 2) / k]; }
  /* Fit the view. "frame" (the default): the chassis frame as seen in this plane, with the plane's own parts;
     "part": the plane's parts only; "all": everything drawn. */
  fit(mode = prefs.get("planes.fit", "frame")) {
    if (!this.pl || !(this.W > 20) || !(this.H > 20)) { this.paint(); return; }
    const tol = this.tol(), P = this.M.pts, uv = [];
    for (const id of this.pl.members) { const q = P.get(id); if (q) uv.push(this.prj(q.p)); }
    if (mode === "frame") for (const it of segments(this.M, P)) if (it.kind === "frame") it.pts.forEach((p) => uv.push(this.prj(p)));
    if (mode === "all") for (const it of segments(this.M, P)) if (!it.faint) it.pts.forEach((p) => uv.push(this.prj(p)));
    if (this.pl.wing) for (const it of segments(this.M, P)) if (it.sec && it.pts.every((p) => Math.abs(this.prj(p)[2]) <= tol)) it.pts.forEach((p) => uv.push(this.prj(p)));
    if (uv.length < 2) for (const it of segments(this.M, P)) { const q = it.pts.map((p) => this.prj(p)); if (q.every((a) => Math.abs(a[2]) <= tol) && !it.ref) q.forEach((a) => uv.push(a)); }
    if (uv.length < 2) for (const it of segments(this.M, P)) for (const p of it.pts) uv.push(this.prj(p));
    const us = uv.map((a) => a[0]), vs = uv.map((a) => a[1]), u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const du = Math.max(u1 - u0, 0.08), dv = Math.max(v1 - v0, 0.08);
    this.vw = { k: Math.min(this.W / (du * 1.3), this.H / (dv * 1.3)), cu: (u0 + u1) / 2, cv: (v0 + v1) / 2 }; this.userView = false;
    this.paint();
  }
  drawBar() {
    const app = this.app, lay = prefs.get("planes.layout", "split"), id = this.pl?.id || "";
    const groups = [...new Set(this.PL.map((p) => p.group))];
    const pick = el("select", { class: "psk-pick", "aria-label": "Plane", onchange: (e) => setActive(app, e.target.value || null) }, el("option", { value: "" }, "No plane (3-D only)"),
      ...groups.map((g) => el("optgroup", { label: g }, ...this.PL.filter((p) => p.group === g).map((p) => el("option", { value: p.id, selected: p.id === id }, p.label)))));
    const lb = (v, t, tip) => el("button", { class: "mini wide" + (lay === v ? " on" : ""), title: tip, onclick: () => { prefs.put("planes.layout", v); app.store.set({ planeOpts: Date.now() }); } }, t);
    this.bar.replaceChildren(pick, el("span", { class: "spacer" }), this.read,
      ...[["frame", "Frame", "Fit the frame as seen in this plane (the default; double-click the sketch)"], ["part", "Part", "Fit the parts of this plane"], ["all", "All", "Fit the whole car"]].map(([m, t, tip]) =>
        el("button", { class: "mini wide" + (prefs.get("planes.fit", "frame") === m ? " on" : ""), title: tip, onclick: () => { prefs.put("planes.fit", m); this.fit(m); this.drawBar(); } }, t)),
      lb("3d", "3-D", "The 3-D view only"), lb("split", "Both", "3-D and the plane sketch side by side"), lb("sketch", "Sketch", "The plane sketch only"));
  }
  /* The drawing: SVG built as a string (a few hundred elements, redrawn while you drag). */
  paint() {
    const svg = this.svg; if (!this.pl || !this.vw || !(this.W > 20) || !(this.H > 20) || !(this.vw.k > 0) || !isFinite(this.vw.k)) { svg.innerHTML = this.pl ? "" : `<text x="20" y="34" class="psk-empty">Pick a plane in the list on the left, or in the box above.</text>`; return; }
    svg.setAttribute("width", this.W); svg.setAttribute("height", this.H);
    const pl = this.pl, M = this.M, P = this.preview || M.pts, tol = this.tol(), iso = this.iso(), { k } = this.vw, W = this.W, H = this.H;
    const [cu, cv] = [this.vw.cu, this.vw.cv], X = (U) => (W / 2 + k * (U - cu)).toFixed(1), Y = (V) => (H / 2 - k * (V - cv)).toFixed(1), o = [];
    // grid in millimeters
    const step = STEPS_MM.find((s) => s / 1000 * k >= 22) || 1000, st = step / 1000, [ua] = this.toUV(0, 0), [ub] = this.toUV(W, 0), [, va] = this.toUV(0, H), [, vb] = this.toUV(0, 0);
    for (let u = Math.ceil(ua / st) * st, n = 0; u <= ub && n < 400; u += st, n++) { const maj = Math.round(u / st) % 5 === 0; o.push(`<line x1="${X(u)}" x2="${X(u)}" y1="0" y2="${H}" class="g${maj ? " gm" : ""}"/>`); }
    for (let v = Math.ceil(va / st) * st, n = 0; v <= vb && n < 400; v += st, n++) { const maj = Math.round(v / st) % 5 === 0; o.push(`<line y1="${Y(v)}" y2="${Y(v)}" x1="0" x2="${W}" class="g${maj ? " gm" : ""}"/>`); }
    o.push(`<line x1="${X(0)}" x2="${X(0)}" y1="0" y2="${H}" class="ax"/><line y1="${Y(0)}" y2="${Y(0)}" x1="0" x2="${W}" class="ax"/>`);
    // ground, when the plane is not horizontal
    if (Math.abs(pl.n[2]) < 0.95) { const g0 = -pl.o[2] / (pl.v[2] || 1); if (Math.abs(pl.v[2]) > 0.2) o.push(`<line x1="0" x2="${W}" y1="${Y(g0)}" y2="${Y(g0)}" class="gnd"/><text x="6" y="${+Y(g0) + 13}" class="gl">ground</text>`); }
    const items = segments(M, P), ghost = [], half = [], inl = [], pierce = [];
    for (const it of items) {
      const q = it.pts.map((p) => this.prj(p)), ins = q.map((a) => Math.abs(a[2]) <= tol);
      if (ins.every(Boolean)) { inl.push([it, q]); continue; }
      if (q.length === 2 && (ins[0] || ins[1])) { half.push([it, q]); continue; }
      const n = it.closed ? q.length : q.length - 1;
      for (let i = 0; i < n; i++) { const a = q[i], b = q[(i + 1) % q.length]; if (a[2] * b[2] < 0) { const t = a[2] / (a[2] - b[2]); pierce.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), it.kind]); } }
      if ((!iso || it.kind === "frame") && !it.faint) ghost.push([it, q]);   // the frame stays as faint context, so you can see where the part sits
    }
    const d = (q, closed) => "M" + q.map((a) => `${X(a[0])},${Y(a[1])}`).join("L") + (closed ? "Z" : "");
    for (const [it, q] of ghost) o.push(`<path d="${d(q, it.closed)}" class="gh"/>`);
    for (const [it, q] of half) o.push(`<path d="${d(q)}" class="hf" stroke="${KIND_COL[it.kind] || "#888"}"/>`);
    for (const [it, q] of inl) o.push(`<path d="${d(q, it.closed)}" class="in${it.dash ? " ds" : ""}${it.ref ? " rf" : ""}${it.faint ? " ft" : ""}" stroke="${KIND_COL[it.kind] || "#888"}"/>`);
    for (const [u, v, kind] of pierce.slice(0, 600)) o.push(`<path d="M${+X(u) - 4},${+Y(v) - 4}l8,8m0,-8l-8,8" class="pc" stroke="${KIND_COL[kind] || "#888"}"/>`);
    // constructions (instant centers, roll center)
    const con = pl.construct?.((id) => P.get(id)?.p);
    if (con) { for (const [a, b] of con.lines) { const qa = this.prj(a), qb = this.prj(b); o.push(`<line x1="${X(qa[0])}" y1="${Y(qa[1])}" x2="${X(qb[0])}" y2="${Y(qb[1])}" class="cn"/>`); }
      for (const [p, t] of con.marks) { const q = this.prj(p); o.push(`<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="5" class="cm"/><text x="${+X(q[0]) + 8}" y="${+Y(q[1]) - 6}" class="cl">${t}</text>`); } }
    // points
    const sel = selId(this.app.store.s.selection), lab = this.labels(), pk = this.app.planePick;
    for (const [id, q] of P) {
      const a = this.prj(q.p), inP = Math.abs(a[2]) <= tol, mem = pl.members.includes(id);
      if (!inP && !mem && iso) continue; if (q.kind === "cp" && !inP) continue;
      const cls = `pt k-${q.kind}${q.moved ? " mv" : ""}${inP ? "" : mem ? " off" : " far"}${q.edit ? " ed" : ""}${id === sel ? " sel" : ""}${pk?.includes(id) ? " pk" : ""}${this.group.has(id) ? " grp" : ""}`;
      const r = inP ? (q.kind === "fn" ? 4.5 : 5.5) : mem ? 5 : 3;
      o.push(`<g class="${cls}" data-id="${id}"><title>${q.label} · ${inP ? "in the plane" : (a[2] > 0 ? "+" : "") + mm(a[2]) + " mm off the plane"}${q.edit ? " · drag to move it in the plane" : ""}</title>`
        + (id === sel ? `<circle cx="${X(a[0])}" cy="${Y(a[1])}" r="${r + 5}" class="ring"/>` : "") + (this.group.has(id) ? `<rect x="${+X(a[0]) - r - 4}" y="${+Y(a[1]) - r - 4}" width="${2 * r + 8}" height="${2 * r + 8}" class="gbox"/>` : "")
        + (q.kind === "cg" ? `<circle cx="${X(a[0])}" cy="${Y(a[1])}" r="7" class="cgc"/><path d="M${X(a[0])},${Y(a[1])}m-7,0a7,7 0 0,1 7,-7v7zm7,0v7a7,7 0 0,1 -7,-7z" class="cgq"/>`
          : `<circle cx="${X(a[0])}" cy="${Y(a[1])}" r="${r}"/>`)
        + (lab && (inP || mem) && q.kind !== "cp" ? `<text x="${+X(a[0]) + 8}" y="${+Y(a[1]) - 7}">${q.short}${inP ? "" : ` ${a[2] > 0 ? "+" : ""}${mm(a[2])}`}</text>` : "") + "</g>");
    }
    o.push(`<text x="${W - 8}" y="${H - 10}" class="axl" text-anchor="end">→ ${dirName(pl.u)}</text><text x="10" y="16" class="axl">↑ ${dirName(pl.v)} · grid ${step} mm</text>`);
    svg.innerHTML = o.join("");
  }
  // ---- pointer: drag a point (in the plane), pan the sketch, click to select
  down(e) {
    if (!this.pl) return; const g = e.target.closest?.("g[data-id]"), r = this.svg.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    if (g) { const id = g.dataset.id, q = this.M.pts.get(id); if (this.app.planePick) { this.app.pickPoint?.(id); return; }
      if ((e.metaKey || e.ctrlKey) && ["hp", "fn"].includes(q.kind)) { if (this.group.has(id)) this.group.delete(id); else this.group.add(id); this.paint(); this.drawSide(); return; }
      selectPt(this.app, this.M, id); if (!q.edit) return; const a = this.prj(q.p); this.drag = { id, a, sx, sy, moved: false, lock: null, group: this.group.has(id) && this.group.size > 1 }; return; }
    this.pan = { sx, sy, cu: this.vw.cu, cv: this.vw.cv, moved: false };
  }
  move(e) {
    const r = this.svg.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (this.pan) { const dx = sx - this.pan.sx, dy = sy - this.pan.sy; if (Math.abs(dx) + Math.abs(dy) > 3) this.pan.moved = true; this.vw.cu = this.pan.cu - dx / this.vw.k; this.vw.cv = this.pan.cv + dy / this.vw.k; this.userView = true; this.paint(); return; }
    if (!this.drag) { if (this.vw && this.pl) { const [U, V] = this.toUV(sx, sy); this.read.textContent = `${mm(U)}, ${mm(V)} mm`; } return; }
    const D = this.drag; if (!D.moved && Math.hypot(sx - D.sx, sy - D.sy) < 3) return; D.moved = true;
    let [U, V] = this.toUV(sx, sy); const sn = e.altKey ? 0 : 0.0005; if (sn) { U = Math.round(U / sn) * sn; V = Math.round(V / sn) * sn; }
    if (e.shiftKey) { D.lock ||= Math.abs(U - D.a[0]) >= Math.abs(V - D.a[1]) ? "u" : "v"; if (D.lock === "u") V = D.a[1]; else U = D.a[0]; } else D.lock = null;
    const pl = this.pl, raw = add(pl.o, add(add(mul(pl.u, U), mul(pl.v, V)), mul(pl.n, D.a[2])));
    if (D.group) { D.d = sub(raw, this.M.pts.get(D.id).p); this.preview = this.groupPreview(D.d, 0); D.p = raw; }
    else { const p = constrain(this.M, this.M.pts, D.id, raw); this.preview = moved(this.M, this.M.pts, D.id, p); D.p = p; }
    const p = D.p;
    const b = this.prj(p); this.read.textContent = `Δ ${mm(b[0] - D.a[0])}, ${mm(b[1] - D.a[1])} mm`;
    this.paint(); this.drawMetrics(this.preview);
  }
  up() {
    if (this.pan) { this.pan = null; return; }
    const D = this.drag; this.drag = null; if (!D) return;
    if (D.moved && D.p && len(sub(D.p, this.M.pts.get(D.id).p)) > 2e-5) { this.preview = null;
      if (D.group) this.groupCommit(D.d, 0); else commit(this.app, this.M, D.id, D.p, this.pl.label.replace(/ \(.*\)$/, "").toLowerCase()); }
    else { this.preview = null; this.paint(); }
  }
  // ---- a group of points (Ctrl/⌘-click), moved or turned together
  groupChanges(d, ang) {
    const M = this.M, pl = this.pl, ids = [...this.group].filter((i) => M.pts.get(i)); if (!ids.length) return null;
    const c = mul(ids.reduce((a, i) => add(a, M.pts.get(i).p), [0, 0, 0]), 1 / ids.length), byC = {}, fns = [], ch = {}, fmove = {};
    for (const i of ids) { const q = M.pts.get(i); if (q.kind === "hp") (byC[q.corner] ||= []).push(q.name); else if (q.kind === "fn") fns.push(q.i); }
    for (const [cid, names] of Object.entries(byC)) { const cc = cornerOf(cid), s = cc.side;
      const e = groupEdit(M.C, cid, names, [d[0], s * d[1], d[2]], [pl.n[0], s * pl.n[1], pl.n[2]], s > 0 ? ang : -ang, targetsOf(cid).filter((t) => t === cid || !byC[t]), toLocal(M.G, cc.axle, s, c));
      for (const [t, o] of Object.entries(e)) ch[t] = Object.assign(ch[t] || {}, o); }
    for (const i of fns) { let p = add(M.pts.get(`fn:${i}`).p, d); if (ang) p = rotAbout(p, add(c, d), pl.n, ang); fmove[i] = p;
      if (mirrorOn(this.app)) { const j = partnerNode(M, i); if (j != null && !fns.includes(j)) fmove[j] = [p[0], -p[1], p[2]]; } }
    return { ch, fmove };
  }
  groupPreview(d, ang) { const r = this.groupChanges(d, ang), N = new Map(this.M.pts); if (!r) return N; setCorners(this.M, N, r.ch);
    for (const [i, p] of Object.entries(r.fmove)) { const k = `fn:${i}`, o = N.get(k); if (o) N.set(k, Object.assign({}, o, { p })); } return N; }
  groupCommit(d, ang) {
    const r = this.groupChanges(d, ang); if (!r) return; const cmds = [], app = this.app;
    if (Object.keys(r.ch).length) cmds.push(cornersCmd(app, r.ch, ""));
    if (Object.keys(r.fmove).length) cmds.push(frameCmd(app, this.M, r.fmove));
    if (cmds.length) app.store.exec(multi(`${ang ? "Turn" : "Move"} ${this.group.size} points${Object.keys(r.ch).length ? " · " + Object.keys(r.ch).join(", ") : ""}`, cmds));
  }
  drawGroup() {
    if (!this.group.size) return null; const M = this.M, ids = [...this.group].filter((i) => M.pts.get(i)), f = {};
    const num = (k, lab, unit) => el("div", { class: "prop" }, el("label", {}, lab), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "0.5", value: "0", oninput: (e) => (f[k] = +e.target.value) }), el("span", { class: "unit" }, unit)));
    const go = () => { const pl = this.pl, d = add(add(mul(pl.u, (f.u || 0) / 1000), mul(pl.v, (f.v || 0) / 1000)), mul(pl.n, (f.n || 0) / 1000)); if (len(d) < 1e-9 && !f.a) return; this.groupCommit(d, (f.a || 0) / DEG); };
    const hpC = [...new Set(ids.map((i) => M.pts.get(i)).filter((q) => q.kind === "hp").map((q) => q.corner))];
    return el("div", { class: "psk-card gx-grp" }, el("b", {}, `Group · ${ids.length} point${ids.length > 1 ? "s" : ""}`),
      el("div", { class: "muted small" }, ids.map((i) => { const q = M.pts.get(i); return q.kind === "hp" ? `${q.short} ${q.corner}` : q.short; }).join(", ")),
      el("div", { class: "muted small" }, "Ctrl / ⌘-click points to add or remove them. Dragging one moves them all (no rigid-part rule). Turning is about their center, in this plane."),
      hpC.length === 1 ? targetChips(hpC[0], () => this.drawSide()) : null,
      el("div", { class: "psk-two" }, num("u", "Δ → along", "mm"), num("v", "Δ ↑ up", "mm"), num("n", "Δ ⊥ off", "mm"), num("a", "Turn", "°")),
      el("div", { class: "psk-acts" }, el("button", { class: "btn small primary", onclick: go }, "Move the group"),
        el("button", { class: "btn small", onclick: () => { this.group.clear(); this.paint(); this.drawSide(); } }, "Clear")));
  }
  // ---- the side box: plane, measurements, selected point
  drawSide() {
    const app = this.app, pl = this.pl, M = this.M; if (!pl || !M) { this.side.replaceChildren(); return; }
    const opts = planePrefs(M.car), chk = (k, on, text, tip) => el("label", { class: "check", title: tip || "" }, el("input", { type: "checkbox", checked: on, onchange: (e) => putPlanePrefs(app, { [k]: e.target.checked }) }), " " + text);
    const head = el("div", { class: "psk-card" }, el("div", { class: "psk-grp" }, pl.group), el("h3", {}, pl.label), el("p", { class: "muted small" }, pl.desc || ""),
      el("div", { class: "psk-acts" },
        el("button", { class: "btn small", title: "Turn the 3-D view to look straight at this plane", onclick: () => app.viewport && normalTo(app.viewport, app) }, "Normal to"),
        el("button", { class: "btn small", title: "See the plane from the other side", onclick: () => { const f = Object.assign({}, opts.flip); f[pl.id] = !f[pl.id]; putPlanePrefs(app, { flip: f }); } }, "Flip"),
        pl.custom ? el("button", { class: "btn small", onclick: () => { putPlanePrefs(app, { custom: (opts.custom || []).filter((c) => c.id !== pl.id) }); setActive(app, null); } }, "Delete plane") : null),
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: this.iso(), onchange: (e) => putPlanePrefs(app, { isolate: Object.assign({}, typeof opts.isolate === "object" ? opts.isolate : {}, { [pl.id]: e.target.checked }) }) }), " Hide the rest of the car in the sketch"), chk("iso3d", opts.iso3d !== false, "Isolate it in the 3-D view"), chk("labels", opts.labels !== false, "Labels"),
      el("div", { class: "prop" }, el("label", {}, "In the plane when closer than"), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "0.5", min: "0.1", value: mm(this.tol()), onchange: (e) => putPlanePrefs(app, { tol: Math.max(0.0001, +e.target.value / 1000) }) }), el("span", { class: "unit" }, "mm"))));
    if (pl.main) {
      const cur = pl.o[pl.axis];
      head.append(el("div", { class: "prop" }, el("label", {}, `Offset along ${"xyz"[pl.axis]}`), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "1", value: mm(cur), onchange: (e) => putPlanePrefs(app, { off: Object.assign({}, opts.off, { [pl.id]: +e.target.value / 1000 }) }) }), el("span", { class: "unit" }, "mm"))),
        el("div", { class: "psk-snaps" }, ...pl.snaps.map(([t, v]) => el("button", { class: "chip" + (Math.abs(v - cur) < 5e-4 ? " on" : ""), title: `${mm(v)} mm`, onclick: () => putPlanePrefs(app, { off: Object.assign({}, opts.off, { [pl.id]: +v.toFixed(5) }) }) }, t))));
    }
    if (pl.wing) { const ed = wingEdited(M.G, M.design, pl.wing) || wingEdited(M.G, M.design, pl.wing === "front_wing" ? "rear_wing" : "front_wing");
      head.append(el("div", { class: "psk-acts" }, el("button", { class: "btn small primary", disabled: !ed && !Object.keys(app.store.s.overrides[M.car]).some((k) => /aero\.components\.(front|rear)_wing\.(cfd_|mass)/.test(k)), onclick: () => applyWings(app), title: "Solve both wings (2-D panel method, span and endplate correction) and scale their downforce, drag and mass in the car's aero inputs" }, "Apply the wings to the car"),
        el("span", { class: "muted small" }, ed ? "The wing design differs from the CAD." : "The wings are as in the CAD."))); }
    this.metricsBox = el("div", { class: "psk-card" });
    this.ptBox = el("div", { class: "psk-card" });
    let dims = null;
    if (pl.corner && M.C[pl.corner]) { const cid = pl.corner, base = M.G.hardpoints[pl.ax].points;
      dims = el("div", { class: "psk-card" }, el("b", {}, `Dimensions · ${cornerOf(cid).name}`), el("div", { class: "muted small" }, "Type a value: the points it names move (hover a row). Δ is the change from the CAD."),
        targetChips(cid, () => this.drawSide()),
        paramTable(pl.ax, M.C[cid], M.ctx[cid], PLANE_SUBS[pl.part], (pid, v) => applyParam(app, M.C, M.ctx, cid, pl.ax, pid, v), base)); }
    this.side.replaceChildren(...[head, this.metricsBox, this.drawGroup(), dims, this.ptBox].filter(Boolean));
    this.drawMetrics(); this.drawPoint();
  }
  drawMetrics(P = this.M?.pts) {
    if (!this.metricsBox || !this.pl) return; const G = (id) => P.get(id)?.p;
    let rows = []; try { rows = (this.pl.metrics?.(G) || []).concat(this.pl.construct?.(G).rows || []); } catch { rows = []; }
    this.metricsBox.replaceChildren(el("b", {}, "Measured in this plane"), rows.length ? el("table", { class: "psk-m" }, ...rows.map(([l, v, u, warn]) => el("tr", { class: warn != null && Math.abs(parseFloat(v)) > warn ? "warn" : "" }, el("td", {}, l), el("td", {}, v), el("td", {}, u))))
      : el("p", { class: "muted small" }, this.pl.main ? "Put the front plane at an axle for the roll center, or the side plane through a wheel center for the side-view instant center." : "Nothing to measure here."));
  }
  drawPoint() {
    const app = this.app, M = this.M, id = selId(app.store.s.selection), q = id && M.pts.get(id), box = this.ptBox; if (!box) return;
    if (!q) { box.replaceChildren(el("p", { class: "muted small" }, "Click a point to edit it. Drag it to move it in the plane (Shift: one direction only, Alt: no 0.5 mm snap). Drag the background to pan, scroll to zoom, double-click to fit.")); return; }
    const a = this.prj(q.p), pl = this.pl, put = (fn) => (e) => { const v = +e.target.value / 1000; if (!isFinite(v)) return; const p = constrain(M, M.pts, id, fn(v)); commit(app, M, id, p, ""); };
    const fromUVN = (U, V, N) => add(pl.o, add(add(mul(pl.u, U), mul(pl.v, V)), mul(pl.n, N)));
    const row = (label, val, on, dis) => el("div", { class: "prop" }, el("label", {}, label), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "0.1", value: mm(val, 2), disabled: !q.edit || dis, onchange: on }), el("span", { class: "unit" }, "mm")));
    const where = { hp: `geom:hardpoints · ${q.corner ? targetsText(q.corner) : ""}`, fn: "geom:frame", wc: q.axle === "rear" ? "track_rear and wheelbase" : "track_front (the front axle is the datum)", cg: "front_weight_fraction and cg_height", wl: "the wing design (dx, dz)", wt: "the wing design (angle)", cp: "nothing: it follows the wheel" }[q.kind];
    box.replaceChildren(...[el("b", {}, q.label), el("div", { class: "muted small" }, Math.abs(a[2]) <= this.tol() ? "In the plane" : `${mm(a[2])} mm off the plane`, " · changes ", where),
      el("div", { class: "psk-two" },
        row("→ along", a[0], put((v) => fromUVN(v, a[1], a[2]))), row("↑ up", a[1], put((v) => fromUVN(a[0], v, a[2]))), row("⊥ off the plane", a[2], put((v) => fromUVN(a[0], a[1], v))),
        ...["x", "y", "z"].map((ax, i) => row(ax, q.p[i], put((v) => { const p = q.p.slice(); p[i] = v; return p; })))),
      q.kind === "hp" ? targetChips(q.corner, () => this.drawPoint()) : null,
      q.kind === "fn" ? el("label", { class: "check" }, el("input", { type: "checkbox", checked: mirrorOn(app), onchange: (e) => { prefs.put("planes.mirror", e.target.checked); this.drawPoint(); } }), " Mirror to the joint on the other side") : null,
      q.kind === "fn" ? jointTubes(app, M, q) : null,
      bodyOf(q) ? (() => { const b = bodyOf(q), m = rigidMode(); return el("div", { class: "prop" }, el("label", { title: `How the ${b} follows when one of its points moves` }, cap(b)),
        el("div", { class: "prop-ctl" }, el("select", { onchange: (e) => { prefs.put("planes.rigid", e.target.value); this.drawPoint(); } },
          ...[["turn", `Rigid: turns ${PIVOT_TXT[q.name].replace(/^moved whole/, "(the pivot moves it whole)")}`], ["move", "Rigid: moves whole"], ["off", "Free: this point only"]].map(([v, t]) => el("option", { value: v, selected: v === m }, t))))); })() : null,
      q.kind === "wc" && q.axle === "rear" ? el("label", { class: "check" }, el("input", { type: "checkbox", checked: moveRearOn(app), onchange: (e) => { prefs.put("planes.moveRear", e.target.checked); this.drawPoint(); } }), " Move the rear suspension with the axle") : null,
      q.kind === "wt" || q.kind === "wl" ? (() => { const w = M.wloc[q.name]; return el("div", { class: "psk-two" },
        el("div", { class: "prop" }, el("label", {}, "Angle"), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "0.1", value: w.angle.toFixed(2), onchange: (e) => app.store.exec(wingCmd(app, q.name, { angle: +e.target.value }, `${q.name} angle`)) }), el("span", { class: "unit" }, "°"))),
        el("div", { class: "prop" }, el("label", {}, "Chord"), el("div", { class: "prop-ctl" }, el("input", { type: "number", step: "1", value: mm(w.chord, 1), onchange: (e) => app.store.exec(wingCmd(app, q.name, { chord: +e.target.value / 1000 }, `${q.name} chord`)) }), el("span", { class: "unit" }, "mm")))); })() : null,
      el("div", { class: "psk-acts" },
        q.edit && Math.abs(a[2]) > 1e-5 && !["wc", "cg", "wl", "wt"].includes(q.kind) ? el("button", { class: "btn small", title: "Move it straight onto the plane (along the normal)", onclick: () => commit(app, M, id, constrain(M, M.pts, id, fromUVN(a[0], a[1], 0)), pl.label.toLowerCase()) }, "Into the plane") : null,
        q.edit && (q.moved || partMoved(M, q)) ? el("button", { class: "btn small", onclick: () => resetPoint(app, M, id) }, partMoved(M, q) ? `${cap(bodyOf(q))} back to the CAD` : "Back to the CAD") : null)].filter(Boolean));
  }
}

// ------------------------------------------------------------------ the plane in the 3-D view
export function plane3D(vp, app) {
  if (!vp.scene) return;
  if (!vp.groups.plane) { vp.groups.plane = new THREE.Group(); vp.scene.add(vp.groups.plane); }
  const g = vp.groups.plane; g.clear();
  const M = carModel(app), id = activePlaneId(app), pl = M && id ? planeList(M).find((p) => p.id === id) : null, opts = M ? planePrefs(M.car) : {};
  const ghosted = vp._planeIso;
  if (!pl) { if (ghosted) { vp._planeIso = false; vp.refocus?.(); } return; }
  const prj = (p) => [dot(sub(p, pl.o), pl.u), dot(sub(p, pl.o), pl.v)];
  let uv = pl.members.map((m) => M.pts.get(m)?.p).filter(Boolean).map(prj), pad = 0.06;
  if (pl.main || uv.length < 2) { const b = vp.bounds(), c = [b.min, b.max]; uv = []; for (const x of c) for (const y of c) for (const z of c) uv.push(prj([x.x, y.y, z.z])); pad = 0.08; }
  const us = uv.map((a) => a[0]), vs = uv.map((a) => a[1]), u0 = Math.min(...us) - pad, u1 = Math.max(...us) + pad, v0 = Math.min(...vs) - pad, v1 = Math.max(...vs) + pad;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, c = add(pl.o, add(mul(pl.u, cu), mul(pl.v, cv))), basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(...pl.u), new THREE.Vector3(...pl.v), new THREE.Vector3(...pl.n));
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(u1 - u0, v1 - v0), new THREE.MeshBasicMaterial({ color: 0xee6921, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
  quad.quaternion.setFromRotationMatrix(basis); quad.position.set(...c); quad.renderOrder = 5; g.add(quad);
  const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => new THREE.Vector3(...add(pl.o, add(mul(pl.u, u), mul(pl.v, v)))));
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial({ color: 0xee6921 })));
  g.add(new THREE.ArrowHelper(new THREE.Vector3(...pl.n), new THREE.Vector3(...pl.o), Math.min(0.12, 0.35 * Math.max(u1 - u0, v1 - v0)), 0xee6921, 0.025, 0.015));
  vp._plane = { pl, c, size: Math.max(u1 - u0, v1 - v0) };
  if (opts.iso3d === false) { if (ghosted) { vp._planeIso = false; vp.refocus?.(); } return; }
  // isolate: what lies in the plane at full strength, the rest ghosted
  const tol = Math.max(pl.tol || opts.tol || 0.002, 0.002), dist = (v) => Math.abs(dot(sub(v, pl.o), pl.n));
  if (ghosted) vp.refocus?.(true);
  for (const [k, grp] of Object.entries(vp.groups)) {
    if (["ground", "measure", "plane"].includes(k)) continue;
    grp.traverse((o) => { if (!o.isMesh || !o.material) return; const ud = o.userData;
      let on;
      if (ud.kind === "hardpoint") { const w = new THREE.Vector3(); o.getWorldPosition(w); on = dist([w.x, w.y, w.z]) <= tol; }
      else if (ud.ends) on = ud.ends.every((e) => dist(e) <= tol);
      else on = (pl.keep3D || []).includes(k);
      if (!o.userData.ownMat) { o.material = o.material.clone(); o.userData.ownMat = true; }
      const m = o.material, base = m.userData.baseOpacity ?? (m.transparent ? m.opacity : 1);
      m.userData.baseOpacity = base; m.transparent = true; m.opacity = on ? Math.max(base, 0.85) : 0.06; m.depthWrite = on; });
  }
  vp._planeIso = true;
}
export function normalTo(vp, app) {
  plane3D(vp, app); const P = vp._plane; if (!P) return;
  const { pl, c, size } = P, d = (size * 0.75) / Math.tan(THREE.MathUtils.degToRad(vp.camera.fov / 2));
  vp.controls.target.set(...c); vp.camera.up.set(...pl.v); vp.camera.position.set(...add(c, mul(pl.n, Math.max(0.25, d)))); vp.camera.updateProjectionMatrix(); vp.controls.update();
}

// ------------------------------------------------------------------ the plane list (left dock)
panels.register({
  id: "planes", title: "Planes",
  mount(host, app) {
    const wrap = el("div", { class: "plist" }); host.append(wrap);
    const draw = () => {
      const M = carModel(app); if (!M) return; const PL = planeList(M), act = activePlaneId(app), G = (id) => M.pts.get(id)?.p, pk = app.planePick;
      const groups = [...new Set(PL.map((p) => p.group))];
      wrap.replaceChildren(
        el("p", { class: "muted small" }, "Isolate a plane: the sketch shows what lies in it and lets you move it there. Element planes follow the parts as you edit them. Ctrl / ⌘-click points in the sketch to move a group."),
        el("div", { class: "gx-corners" }, el("span", { class: "muted small" }, "Corner planes:"), ...[[1, "Left"], [-1, "Right"]].map(([sd, t]) => el("button", { class: "chip" + (cornerSide() === sd ? " on" : ""), onclick: () => { prefs.put("planes.side", sd); const c = prefs.get("geom.corner", "FL"); prefs.put("geom.corner", c[0] + (sd > 0 ? "L" : "R")); app.store.set({ planeOpts: Date.now() }); } }, t))),
        el("div", { class: "psk-acts" }, el("button", { class: "btn small" + (pk ? " primary" : ""), onclick: () => { if (pk) { app.planePick = null; app.status("Plane through three points: canceled", ""); } else { app.planePick = []; app.status("Plane through three points: click the first point (in the sketch or the 3-D view)", "busy"); } draw(); app.store.set({ planeOpts: Date.now() }); } }, pk ? `Picking… ${pk.length} of 3 (cancel)` : "＋ Plane through 3 points"),
          act ? el("button", { class: "btn small", onclick: () => setActive(app, null) }, "Close plane") : null),
        ...groups.map((g) => el("div", { class: "pgrp" }, el("div", { class: "pgh" }, g), ...PL.filter((p) => p.group === g).map((p) => {
          let chip = null; try { const r = p.metrics?.(G)?.find((x) => x[3] != null); if (r) chip = el("span", { class: "pchip" + (Math.abs(parseFloat(r[1])) > r[3] ? " warn" : ""), title: r[0] }, `${r[1]}${r[2] === "°" ? "°" : " " + r[2]}`); } catch { chip = null; }
          return el("div", { class: "tn" + (p.id === act ? " on" : ""), onclick: () => setActive(app, p.id === act ? null : p.id) }, el("span", { class: "tw" }, "⬚"), el("span", { class: "tl" }, p.label), chip); }))));
    };
    app.pickPoint = (id) => { const pk = app.planePick; if (!pk || pk.includes(id)) return; pk.push(id); const M = carModel(app);
      if (pk.length < 3) { app.status(`Plane through three points: ${pk.length} picked, click the ${pk.length === 1 ? "second" : "third"}`, "busy"); app.store.set({ planeOpts: Date.now() }); return; }
      app.planePick = null; const opts = planePrefs(M.car), nid = "c." + Date.now().toString(36), label = "Through " + pk.map((i) => { const q = M.pts.get(i); return !q ? i : q.kind === "hp" ? `${q.short} (${q.axle}${q.side < 0 ? ", right" : ""})` : q.short; }).join(", ");
      putPlanePrefs(app, { custom: (opts.custom || []).concat([{ id: nid, ids: pk.slice(), label }]) }); app.status("Plane made: " + label, "ok"); setActive(app, nid); };
    draw();
    return { update: (k) => {
      if (app.planePick && k.includes("selection")) { const id = selId(app.store.s.selection); if (id) app.pickPoint(id); }
      if (k.some((x) => ["overrides", "car", "bundle", "wings", "plane", "planeOpts", "selection"].includes(x))) draw(); } };
  },
});

// ------------------------------------------------------------------ commands
export function registerPlanes(app) {
  const vp = () => app.viewport, inB = () => app.store.s.workspace === "build";
  const ico = (d) => `<svg viewBox="0 0 20 20"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  const main = (id, label, short, d) => ({ id: "plane." + id, label, short, group: "Planes", icon: ico(d), run: () => setActive(app, activePlaneId(app) === id ? null : id), active: () => activePlaneId(app) === id, enabled: inB });
  commands.register(
    main("front", "Isolate the front plane (YZ)", "Front", "M6 3v14M6 3l8 3v14l-8-3"), main("side", "Isolate the side plane (XZ)", "Side", "M2 7h12l4 6H6zM2 7l4 6"), main("top", "Isolate the top plane (XY)", "Top", "M3 8l7-4 7 4-7 4zM3 8v1l7 4 7-4V8"),
    { id: "plane.normal", label: "Look normal to the plane (3-D)", short: "Normal to", group: "Planes", icon: ico("M10 3v14M3 10h14M6 6l8 8"), key: "N", run: () => vp() && normalTo(vp(), app), enabled: () => inB() && !!activePlaneId(app) },
    { id: "plane.flip", label: "See the plane from the other side", short: "Flip", group: "Planes", icon: ico("M4 7h10l-3-3M16 13H6l3 3"), run: () => { const id = activePlaneId(app), o = planePrefs(app.store.s.car), f = Object.assign({}, o.flip); f[id] = !f[id]; putPlanePrefs(app, { flip: f }); }, enabled: () => inB() && !!activePlaneId(app) },
    { id: "plane.iso3d", label: "Isolate the plane in the 3-D view", short: "Isolate", group: "Planes", icon: ico("M3 6l7-3 7 3v8l-7 3-7-3zM10 3v14"), run: () => putPlanePrefs(app, { iso3d: planePrefs(app.store.s.car).iso3d === false }), active: () => !!activePlaneId(app) && planePrefs(app.store.s.car).iso3d !== false, enabled: () => inB() && !!activePlaneId(app) },
    { id: "plane.pick", label: "New plane through three points", short: "3 points", group: "Planes", icon: ico("M4 15l6-10 6 10zM4 15h.01M10 5h.01M16 15h.01"), run: () => { app.planePick = []; app.status("Plane through three points: click the first point (in the sketch or the 3-D view)", "busy"); app.store.set({ planeOpts: Date.now() }); }, enabled: inB },
    ...[["3d", "3-D only", "M3 6l7-3 7 3v8l-7 3-7-3z"], ["split", "3-D and sketch", "M2 4h16v12H2zM10 4v12"], ["sketch", "Sketch only", "M3 15l4-8 4 5 3-4 3 7z"]].map(([k, l, d]) => ({
      id: "plane.layout." + k, label: "Plane layout: " + l, short: l.replace("3-D and sketch", "Both"), group: "Planes", icon: ico(d), run: () => { prefs.put("planes.layout", k); app.store.set({ planeOpts: Date.now() }); }, active: () => prefs.get("planes.layout", "split") === k, enabled: inB })),
    { id: "plane.wings", label: "Apply the wing design to the car's aero inputs", short: "Apply wings", group: "Planes", icon: ico("M2 12c5-5 11-5 16-2M4 15l12-3"), run: () => applyWings(app), enabled: inB },
  );
}
/* The Graphics panel of the Build workspace: the 3-D view and, beside it, the active plane's sketch. */
export function mountGraphics(host, app, View) {
  host.classList.add("sw-bg");
  const g3 = el("div", { class: "pl-3d" }), gs = el("div", { class: "pl-sk" }), split = el("div", { class: "pl-split" }, g3, gs); host.append(split);
  const v = new View(g3, app); app.viewport = v; const sk = new PlaneSketch(gs, app);
  const lay = () => { const on = !!activePlaneId(app), L = prefs.get("planes.layout", "split"); split.dataset.lay = on ? L : "3d"; };
  lay();
  return { update(k) { if (k.some((x) => ["plane", "planeOpts", "car"].includes(x))) lay(); v.update(k); sk.update(k); }, resize() { v.resize(); sk.resize(); }, dispose() { v.dispose(); sk.dispose(); } };
}
export { wingCmd, frameStations, frameCmd, multi, applyWings, commit as commitPoint, inputVal, moveRearOn, wingEdited };
