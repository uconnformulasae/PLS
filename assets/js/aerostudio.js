/* Aero studio: the aero map and the load on every part. The lap's component model (fsae_vd.aero: front wing, rear
   wing and body, calibrated to the coast-down, with ride height, pitch, roll and yaw sensitivity) on a grid of front
   and rear ride height, compared with the four saved 3-D CFD runs; each of the CFD's 65 parts with the solver's own
   force and centre of pressure; the wing sections from the panel method at the angles set here; the map around a
   lap; and the ride height, wing angle, balance, downforce, front wing clearance and DRS settings. Model data:
   bridge aero_studio; CFD data: assets/data/cfd (export_cfd.py, export_cfd_loads.py). Built on studiokit.js. */
"use strict";
const AERO = { idx: null, faces: null, parts: {}, mesh: null, busy: {} };
const AERO_CP = [[0, [31, 95, 191]], [0.5, [127, 173, 234]], [0.7143, [232, 235, 240]], [1, [235, 104, 52]]];   // Cp -2.5 .. +1, as the 3-D replay
const AERO_SEQ = [[0, [13, 42, 110]], [0.35, [46, 110, 190]], [0.65, [45, 212, 191]], [1, [250, 204, 21]]];
const AERO_GROUP_COL = { front_wing: "#2dd4bf", rear_wing: "#ee6921", body: "#7fb0ff", wheels: "#c9d6ee", suspension: "#a78bfa", driver: "#f472b6", roll_hoop: "#facc15", sidepods: "#93a4c6", cooling: "#60a5fa", frame: "#facc15" };
const AERO_STATES = [["base", "Straight line"], ["heave", "15 mm lower"], ["pitch", "Nose 10 mm down"], ["yaw", "5° sideslip"]];
function aeroRamp(stops, f) {
  f = Math.max(0, Math.min(1, f)); let k = 1; while (k < stops.length - 1 && stops[k][0] < f) k++;
  const [f0, a] = stops[k - 1], [f1, b] = stops[k], t = (f - f0) / ((f1 - f0) || 1);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}
const aeroCpCol = (cp) => aeroRamp(AERO_CP, (cp + 2.5) / 3.5);
/* the saved CFD runs: per-part loads (small, every state) and the surface mesh (base only, for drawing) */
async function aeroParts() {
  if (!AERO.idx) AERO.idx = await getJSON("assets/data/cfd/index.json");
  await Promise.all(AERO.idx.cases.map(async (c) => { if (!AERO.parts[c.state]) { try { AERO.parts[c.state] = await getJSON(`assets/data/cfd/${c.state}_parts.json`); } catch (e) { AERO.parts[c.state] = null; } } }));
  return AERO.parts;
}
async function aeroMesh() {
  if (AERO.mesh) return AERO.mesh;
  if (!AERO.faces) AERO.faces = (await getJSON("assets/data/cfd/faces.json")).faces;
  const d = await getJSON("assets/data/cfd/base.json"), f = d.faces || AERO.faces, nV = d.vertices.length / 3, nF = f.length / 3;
  const V = new Float32Array(d.vertices.length); for (let k = 0; k < V.length; k++) V[k] = d.vertices[k] / 1e3;
  const cpF = new Float32Array(nF), nx = new Float32Array(nF), ny = new Float32Array(nF), nz = new Float32Array(nF), area = new Float32Array(nF), cx = new Float32Array(nF), cy = new Float32Array(nF), cz = new Float32Array(nF);
  for (let q = 0; q < nF; q++) {
    const a = 3 * f[3 * q], b = 3 * f[3 * q + 1], c = 3 * f[3 * q + 2];
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const X = 0.5 * (uy * vz - uz * vy), Y = 0.5 * (uz * vx - ux * vz), Z = 0.5 * (ux * vy - uy * vx), A = Math.hypot(X, Y, Z) || 1e-12;
    nx[q] = X / A; ny[q] = Y / A; nz[q] = Z / A; area[q] = A;
    cx[q] = (V[a] + V[b] + V[c]) / 3; cy[q] = (V[a + 1] + V[b + 1] + V[c + 1]) / 3; cz[q] = (V[a + 2] + V[b + 2] + V[c + 2]) / 3;
    cpF[q] = (d.cp[f[3 * q]] + d.cp[f[3 * q + 1]] + d.cp[f[3 * q + 2]]) / 300;
  }
  const groupOf = new Array(nF), garea = {};
  for (const [g, [f0, n]] of Object.entries(d.groups)) { let s = 0; for (let q = f0; q < f0 + n; q++) { groupOf[q] = g; s += area[q]; } garea[g] = s; }
  // what the sampled surface pressure adds up to on each group (it is taken one 32 mm cell off the surface, so thin
  // wing elements lose most of their suction peak: the solver's own part forces are the loads to trust)
  const q0 = 0.5 * d.rho * d.speed * d.speed, gsum = {};
  for (let q = 0; q < nF; q++) { const g = groupOf[q], s = (gsum[g] = gsum[g] || [0, 0, 0]), p = -cpF[q] * q0 * area[q]; s[0] += p * nx[q]; s[1] += p * ny[q]; s[2] += p * nz[q]; }
  AERO.mesh = { V, f, nF, nV, cpF, nx, ny, nz, area, cx, cy, cz, groupOf, groups: d.groups, garea, gsum, q: q0, speed: d.speed, rho: d.rho, views: {} };
  return AERO.mesh;
}
/* one run's totals from its parts: ClA, CdA, front share of the axle loads (as the solver's summary) */
function aeroRunTotals(P) {
  if (!P) return null;
  const q = 0.5 * P.rho * P.speed * P.speed; let fx = 0, fy = 0, fz = 0, fa = 0, ra = 0;
  for (const p of P.parts) { fx += p.F[0]; fy += p.F[1]; fz += p.F[2]; fa += p.front_axle_N; ra += p.rear_axle_N; }
  return { ClA: -fz / q, CdA: fx / q, CyA: fy / q, front_share: fa / ((fa + ra) || 1), down: -fz, drag: fx, side: fy, q };
}
/* the model's three parts against the CFD's groups */
const AERO_MODEL_OF = (g) => (g === "front_wing" ? "front_wing" : g === "rear_wing" ? "rear_wing" : "body");
/* iso-lines of a grid Z[j][i] over xs (i) and ys (j) by marching squares; segments in data units */
function aeroIso(xs, ys, Z, level) {
  const seg = [], lerp = (a, b, va, vb) => a + (b - a) * (level - va) / ((vb - va) || 1e-12);
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    const v = [Z[j][i], Z[j][i + 1], Z[j + 1][i + 1], Z[j + 1][i]]; if (v.some((x) => x == null || !isFinite(x))) continue;
    const x0 = xs[i], x1 = xs[i + 1], y0 = ys[j], y1 = ys[j + 1], pts = [];
    const E = [[x0, y0, x1, y0, v[0], v[1]], [x1, y0, x1, y1, v[1], v[2]], [x1, y1, x0, y1, v[2], v[3]], [x0, y1, x0, y0, v[3], v[0]]];
    for (const [ax, ay, bx, by, va, vb] of E) if ((va - level) * (vb - level) < 0) pts.push([lerp(ax, bx, va, vb), lerp(ay, by, va, vb)]);
    if (pts.length >= 2) seg.push([pts[0], pts[1]]); if (pts.length === 4) seg.push([pts[2], pts[3]]);
  }
  return seg;
}
{
  const mm = (v) => `${fmtN(1000 * v, 1)} mm`, pct = (v) => `${fmtN(100 * v, 1)} %`;
  const METRICS = { ClA: ["ClA", "DOWNFORCE COEFFICIENT × AREA [M²]", (v) => fmtN(v, 3)], CdA: ["CdA", "DRAG COEFFICIENT × AREA [M²]", (v) => fmtN(v, 3)],
    front_share: ["front_share", "FRONT AXLE SHARE OF THE AERO LOAD [%]", (v) => fmtN(100 * v, 1)], LD: ["LD", "LIFT / DRAG", (v) => fmtN(v, 2)] };
  const ang = (st) => (st.ui.ang = st.ui.ang || { front_wing: { main: 0, flap: 0 }, rear_wing: { main: 0, flap: 0 } });
  const wingKey = { front_wing: ["fwk", "fwd"], rear_wing: ["rwk", "rwd"] };
  /* the map: cells coloured by the chosen quantity, iso-lines, axes in mm of drop from the aero reference ride height */
  function drawMap(X, x0, y0, w, h, metric, o = {}) {
    const g = X.r.grid, xs = g.front_mm, ys = g.rear_mm, Z = g[metric], all = Z.flat().filter((v) => v != null && isFinite(v)), lo = Math.min(...all), hi = Math.max(...all);
    const PX = (v) => x0 + (w * (v - xs[0])) / (xs[xs.length - 1] - xs[0]), PY = (v) => y0 + h - (h * (v - ys[0])) / (ys[ys.length - 1] - ys[0]);
    const dx = w / (xs.length - 1), dy = h / (ys.length - 1), c2 = X.c2;
    for (let j = 0; j < ys.length; j++) for (let i = 0; i < xs.length; i++) { const v = Z[j][i]; if (v == null) continue; c2.fillStyle = aeroRamp(AERO_SEQ, (v - lo) / ((hi - lo) || 1)); c2.fillRect(PX(xs[i]) - dx / 2, PY(ys[j]) - dy / 2, dx + 1, dy + 1); }
    c2.save(); c2.beginPath(); c2.rect(x0, y0, w, h); c2.clip();
    const n = 7, f = METRICS[metric][2];
    for (let k = 1; k < n; k++) { const L = lo + ((hi - lo) * k) / n, segs = aeroIso(xs, ys, Z, L); c2.strokeStyle = "rgba(255,255,255,.55)"; c2.lineWidth = 1.2; c2.beginPath(); for (const [a, b] of segs) { c2.moveTo(PX(a[0]), PY(a[1])); c2.lineTo(PX(b[0]), PY(b[1])); } c2.stroke();
      const mid = segs[Math.floor(segs.length / 2)]; if (mid) X.txt(f(L), PX(mid[0][0]) + 4, PY(mid[0][1]) - 4, { font: STU_MONO(600, 10.5), col: "#fff" }); }
    c2.restore();
    c2.strokeStyle = "rgba(255,255,255,.4)"; c2.strokeRect(x0, y0, w, h);
    const F_ = STU_MONO(500, 11);
    [xs[0], 0, xs[xs.length - 1]].forEach((v) => X.txt(fmtN(v), PX(v), y0 + h + 16, { align: "center", font: F_, col: WS_C.dim }));
    [ys[0], 0, ys[ys.length - 1]].forEach((v) => X.txt(fmtN(v), x0 - 6, PY(v) + 4, { align: "right", font: F_, col: WS_C.dim }));
    X.txt("FRONT DROP FROM THE AERO REFERENCE RIDE HEIGHT [MM] (+ = LOWER)", x0 + w, y0 + h + 34, { align: "right", font: F_, col: WS_C.dim });
    X.txt("REAR DROP [MM]", x0, y0 - 10, { font: F_, col: WS_C.dim });
    X.line([PX(0), y0], [PX(0), y0 + h], "rgba(255,255,255,.25)", 1, [4, 4]); X.line([x0, PY(0)], [x0 + w, PY(0)], "rgba(255,255,255,.25)", 1, [4, 4]);
    // colour bar
    if (!o.noBar) { const bx = x0 + w + 18; for (let k = 0; k < 40; k++) { c2.fillStyle = aeroRamp(AERO_SEQ, k / 39); c2.fillRect(bx, y0 + h - ((k + 1) * h) / 40, 14, h / 40 + 1); }
      X.txt(f(hi), bx + 20, y0 + 10, { font: F_, col: "#fff" }); X.txt(f(lo), bx + 20, y0 + h, { font: F_, col: "#fff" }); }
    return { PX, PY, lo, hi };
  }
  /* the car's surface, side or top, coloured by surface pressure: drawn once into its own canvas */
  function meshView(M, view, W_, H_) {
    const key = `${view}:${W_}x${H_}`; if (M.views[key]) return M.views[key];
    const cv = document.createElement("canvas"); cv.width = W_ * 2; cv.height = H_ * 2; const c = cv.getContext("2d"); c.scale(2, 2);
    const V = M.V, f = M.f, xr = [-1.05, 2.05], k = Math.min(W_ / (xr[1] - xr[0]), view === "side" ? (H_ - 30) / 1.22 : (H_ - 10) / 1.45);
    const ox = (W_ - k * (xr[1] - xr[0])) / 2;                // centred across the panel, one scale for x and z / y
    const toP = view === "side" ? (x, y, z) => [ox + (x - xr[0]) * k, H_ - z * k - 8] : (x, y, z) => [ox + (x - xr[0]) * k, H_ / 2 + y * k];
    const P = (i) => toP(V[i], V[i + 1], V[i + 2]);
    const order = Array.from({ length: M.nF }, (_, q) => q).sort((a, b) => (view === "side" ? M.cy[b] - M.cy[a] : M.cz[a] - M.cz[b]));
    for (const q of order) { const a = 3 * f[3 * q], b = 3 * f[3 * q + 1], d = 3 * f[3 * q + 2], pa = P(a), pb = P(b), pd = P(d);
      c.fillStyle = aeroCpCol(M.cpF[q]); c.strokeStyle = c.fillStyle; c.lineWidth = 0.4; c.beginPath(); c.moveTo(pa[0], pa[1]); c.lineTo(pb[0], pb[1]); c.lineTo(pd[0], pd[1]); c.closePath(); c.fill(); c.stroke(); }
    if (view === "side") { c.strokeStyle = "rgba(255,255,255,.35)"; c.beginPath(); c.moveTo(0, H_ - 8); c.lineTo(W_, H_ - 8); c.stroke(); }
    return (M.views[key] = { cv, k, xr, P: toP });
  }
  const parts = (st) => AERO.parts[st.ui.state || "base"];
  studio({
    page: "aero", id: "aerostudio", title: "Aero studio", short: "aero map", car: null,
    sub: "The aero map and the load on every part. The lap's aero model (front wing, rear wing and body, calibrated to the coast-down) on a grid of front and rear ride height, set against the four saved 3-D CFD runs; the force on each of the CFD's 65 parts and where it acts; the wing sections at the angles you set; where the car sits on the map around a lap; and the ride height, wing angles, balance, downforce, front wing clearance and DRS. Change them and put them into the car.",
    fn: "aero_studio",
    keys: { rhf: "vehicle:front.ride_height", rhr: "vehicle:rear.ride_height", fwc: "vehicle:aero.components.front_wing.ground_clearance", bal: "vehicle:aero.calib_front_axle_share",
      cla: "vehicle:aero.calib_ClA", cda: "vehicle:aero.calib_CdA", fwk: "vehicle:aero.components.front_wing.k_lift", fwd: "vehicle:aero.components.front_wing.k_drag",
      rwk: "vehicle:aero.components.rear_wing.k_lift", rwd: "vehicle:aero.components.rear_wing.k_drag", drs: "vehicle:aero.drs.enabled" },
    labels: { rhf: "front ride height", rhr: "rear ride height", fwc: "front wing clearance", bal: "front axle share", cla: "whole-car ClA", cda: "whole-car CdA", fwk: "front wing downforce", rwk: "rear wing downforce" },
    back: "Back to the car's aero", unchanged: "Nothing changed from the car's aero.",
    extraArgs: (st) => [ang(st)],
    /* the wing angles become each wing's downforce and drag change (the panel method's ratio): once the solve is in */
    afterSolve(X) {
      const W_ = X.r && X.r.wings; if (!W_ || W_.error) return false; let ch = false;
      for (const [w, [kk, kd]] of Object.entries(wingKey)) { const a = ang(X.st)[w], on = a.main || a.flap, d = W_[w];
        if (on) { if (Math.abs((X.st.set[kk] ?? 1) - d.k_lift) > 1e-4) { X.st.set[kk] = d.k_lift; X.st.set[kd] = d.k_drag; ch = true; } }
        else if (X.st.set[kk] != null && X.st.ui.fromAngles && X.st.ui.fromAngles[w]) { delete X.st.set[kk]; delete X.st.set[kd]; ch = true; }
        (X.st.ui.fromAngles = X.st.ui.fromAngles || {})[w] = !!on; }
      return ch;
    },
    tag: (X) => `CT-17 ${X.car().toUpperCase()} · AERO`,
    view: (X) => `CLA ${fmtN(X.r.static.ClA, 3)} · CDA ${fmtN(X.r.static.CdA, 3)} · FRONT ${pct(X.r.static.front_share)} · RIDE ${fmtN(1000 * X.cur("rhf"))}/${fmtN(1000 * X.cur("rhr"))} MM`,
    events: ["autocross", "endurance"],
    fmt: (X, k, v) => (k === "rhf" || k === "rhr" || k === "fwc" ? mm(v) : k === "bal" ? pct(v) : k === "drs" ? (v ? "on" : "off") : k === "fwk" || k === "rwk" ? `× ${fmtN(v, 3)}` : `${fmtN(v, 3)} m²`),
    sweep: { by: [["rhf", "Front ride height"], ["rhr", "Rear ride height"], ["fwc", "Front wing clearance"], ["bal", "Front axle share"], ["cla", "Whole-car ClA"]],
      values: (X, k) => { const o = X.r.options; return { rhf: o.ride_front_mm.map((v) => v / 1000), rhr: o.ride_rear_mm.map((v) => v / 1000), fwc: o.fw_clearance_mm.map((v) => v / 1000), bal: o.front_axle_share, cla: o.ClA }[k]; } },
    controls(X) {
      const r = X.r, A = ang(X.st), kids = [];
      const angSlide = (w, which, label) => stuSlide(`${w === "front_wing" ? "F" : "R"} ${which === "main" ? "main" : "flaps"}`, A[w][which], -6, 6, 0.5, "°", (v) => { A[w][which] = v; X.changed(); }, 1, label);
      if ([0, 2, 6].includes(X.st.step)) kids.push(el("h4", {}, "Map"), stuRow("Show", stuSel("Map quantity", Object.entries(METRICS).map(([k, m]) => [k, k === "front_share" ? "Front share" : k === "LD" ? "Lift / drag" : k]), X.st.ui.metric || "ClA", (v) => { X.st.ui.metric = v; X.redraw(); })));
      if ([2, 3].includes(X.st.step)) kids.push(el("h4", {}, "CFD run"), stuRow("State", stuSel("CFD state", AERO_STATES, X.st.ui.state || "base", (v) => { X.st.ui.state = v; X.redraw(); })),
        stuRow("Surface field", stuSel("Pressure arrows", [["off", "off"], ["on", "pressure arrows"]], X.st.ui.field || "off", (v) => { X.st.ui.field = v; X.redraw(); })));
      if (X.st.step === 4) kids.push(el("h4", {}, "Section"), stuRow("Wing", stuSel("Wing", [["front_wing", "Front"], ["rear_wing", "Rear"]], X.st.ui.wing || "rear_wing", (v) => { X.st.ui.wing = v; X.st.ui.zone = 0; X.redraw(); X.refresh(); })),
        stuRow("Span zone", stuSel("Zone", ((r.wings || {})[X.st.ui.wing || "rear_wing"] || { zones: [] }).zones.map((z, i) => [i, `${fmtN(1000 * z.y[0])}–${fmtN(1000 * z.y[1])} mm · ${z.elements.join(" ")}`]), X.st.ui.zone || 0, (v) => { X.st.ui.zone = v; X.redraw(); })));
      kids.push(el("h4", {}, "Ride height"),
        stuSlide("front", 1000 * X.cur("rhf"), 40, 110, 1, " mm", (v) => X.set("rhf", v / 1000), 0, "Front static ride height"),
        stuSlide("rear", 1000 * X.cur("rhr"), 60, 140, 1, " mm", (v) => X.set("rhr", v / 1000), 0, "Rear static ride height"),
        el("p", { class: "stu-note" }, `The aero data was taken at ${fmtN(1000 * r.reference_ride_height.front, 1)} / ${fmtN(1000 * r.reference_ride_height.rear, 1)} mm: lower than that moves the car up the map.`),
        el("h4", {}, "Wing angles (from the CAD)"), angSlide("front_wing", "main", "Front main plane"), angSlide("front_wing", "flap", "Front flaps"),
        angSlide("rear_wing", "main", "Rear main plane"), angSlide("rear_wing", "flap", "Rear flaps"),
        el("p", { class: "stu-note" }, `Trailing edge up = more wing. The panel method turns them into front × ${fmtN(X.cur("fwk") ?? 1, 3)} and rear × ${fmtN(X.cur("rwk") ?? 1, 3)} downforce, drag with them.`),
        el("h4", {}, "Balance and level"),
        stuSlide("share", 100 * X.cur("bal"), 44, 64, 0.2, " %", (v) => X.set("bal", v / 100), 1, "Front axle share of the aero load"),
        stuSlide("ClA", X.cur("cla"), 1.4, 2.6, 0.01, " m²", (v) => X.set("cla", v), 3, "Whole-car ClA (measured 1.987)"),
        stuSlide("CdA", X.cur("cda"), 0.9, 1.6, 0.01, " m²", (v) => X.set("cda", v), 3, "Whole-car CdA (measured 1.208)"),
        el("h4", {}, "Front wing and DRS"),
        stuSlide("clear", 1000 * X.cur("fwc"), 70, 160, 1, " mm", (v) => X.set("fwc", v / 1000), 0, "Front wing ground clearance"),
        stuRow("DRS", stuSel("DRS", [[false, "off (not fitted)"], [true, "on (what-if)"]], X.cur("drs"), (v) => X.set("drs", v))));
      return kids;
    },
    outputs(X) {
      const r = X.r, s = r.static, base = aeroRunTotals(AERO.parts.base);
      return [el("h4", {}, "At 20.1 m/s, static ride height"), stuKv("Downforce", `${fmtN(s.downforce_N)} N`), stuKv("Drag", `${fmtN(s.drag_N)} N`),
        stuKv("ClA / CdA", `${fmtN(s.ClA, 3)} / ${fmtN(s.CdA, 3)} m²`), stuKv("Lift / drag", fmtN(s.ClA / s.CdA, 2)), stuKv("Front axle share", pct(s.front_share)),
        stuKv("Downforce centre of pressure", `${pct(s.balance_cop)} front`),
        el("h4", {}, "Model parts"), ...r.parts.map((p) => stuKv(p.name.replace("_", " "), `${fmtN(p.down_N)} N down · ${fmtN(p.drag_N)} N drag`)),
        base ? el("h4", {}, "CFD, straight line") : null, base ? stuKv("ClA / CdA", `${fmtN(base.ClA, 3)} / ${fmtN(base.CdA, 3)} m²`) : null,
        base ? stuKv("Front axle share", pct(base.front_share)) : null].filter(Boolean);
    },
    steps: [
      { name: "The map", foot: "THE LAP'S AERO MODEL AT 20.1 M/S ON A GRID OF FRONT AND REAR DROP · DOTS: THE FOUR CFD RUNS (MODEL VALUE) · WHITE: THE CAR AT REST · LINE: WHERE IT RIDES WITH SPEED",
        head(X) { const r = X.r, s = r.static, g = r.grid, i = g.front_mm.indexOf(0), j = g.rear_mm.indexOf(0), up = g.ClA[j + 4] && g.ClA[j + 4][i + 4];
          return [`At rest the car makes ClA ${fmtN(s.ClA, 3)} m² with ${pct(s.front_share)} on the front axle; 10 mm lower all round gives ${fmtN(up, 3)} m².`, "The front wing is in ground effect, so dropping the nose adds front downforce faster than the rear; raking the car (nose down) also pitches both wings to more angle. Every dot on the map is the same model the lap drives on."]; },
        draw(X) {
          const r = X.r, met = X.st.ui.metric || "ClA", m = drawMap(X, 90, 80, 640, 520, met);
          const rd = r.ride; if (rd && rd.front_mm) { const c2 = X.c2; c2.strokeStyle = "#fff"; c2.lineWidth = 2.5; c2.beginPath(); rd.front_mm.forEach((f, k) => { const px = m.PX(f), py = m.PY(rd.rear_mm[k]); k ? c2.lineTo(px, py) : c2.moveTo(px, py); }); c2.stroke();
            [0, Math.floor(rd.v.length / 2), rd.v.length - 1].forEach((k) => X.txt(`${fmtN(rd.v[k] * 3.6)} km/h`, m.PX(rd.front_mm[k]) + 8, m.PY(rd.rear_mm[k]) + 14, { font: STU_MONO(600, 11), col: "#fff" })); }
          const st0 = r.static_drop_mm; X.c2.fillStyle = "#fff"; X.c2.beginPath(); X.c2.arc(m.PX(st0.front), m.PY(st0.rear), 8, 0, 7); X.c2.fill(); X.txt("AT REST", m.PX(st0.front) + 12, m.PY(st0.rear) - 10, { font: STU_MONO(700, 12), col: "#fff" });
          const P = { base: [0, 0], heave: [15, 15], pitch: [10, -10] };
          for (const [k, [f, rr]] of Object.entries(P)) { X.c2.strokeStyle = WS_C.orange; X.c2.lineWidth = 3; X.c2.beginPath(); X.c2.arc(m.PX(f), m.PY(rr), 9, 0, 7); X.c2.stroke(); X.txt(`CFD ${k.toUpperCase()}`, m.PX(f) + 12, m.PY(rr) + 20, { font: STU_MONO(600, 11), col: WS_C.orange }); }
          X.txt(METRICS[met][1], 90, 50, { font: STU_MONO(600, 13), col: "#fff" });
          // right: the ride against speed
          if (rd && rd.v) X.chart(850, 80, 380, 230, [{ pts: X.pts(rd.v.map((v) => v * 3.6), rd.front_mm), col: STU_COL.a, w: 2.6, label: "FRONT" }, { pts: X.pts(rd.v.map((v) => v * 3.6), rd.rear_mm), col: WS_C.orange, w: 2.6, label: "REAR", ldy: 16 }], { xl: "SPEED [KM/H]", yl: "DROP UNDER AERO LOAD [MM]" });
          if (rd && rd.v) X.chart(850, 380, 380, 230, [{ pts: X.pts(rd.v.map((v) => v * 3.6), rd.downforce_N), col: STU_COL.c, w: 2.6, label: "DOWNFORCE" }, { pts: X.pts(rd.v.map((v) => v * 3.6), rd.drag_N), col: "#ff8a8a", w: 2.6, label: "DRAG", ldy: 16 }], { xl: "SPEED [KM/H]", yl: "STRAIGHT LINE [N]" });
        } },
      { name: "Model vs CFD", foot: "BARS: THE LAP'S MODEL (SOLID) AND THE 3-D CFD RUN (OUTLINE) AT THE SAME STATES · THE MODEL IS SCALED TO THE COAST-DOWN, THE CFD IS NOT: COMPARE THE CHANGES FROM THE STRAIGHT LINE",
        head(X) { const P = AERO.parts, b = aeroRunTotals(P.base); if (!b) return ["Loading the CFD runs…", ""]; const m = X.r.cfd_states;
          const d = (k, q) => (aeroRunTotals(P[k])[q] - b[q]), dm = (k, q) => m[k][q] - m.base[q];
          return [`Straight line: model ClA ${fmtN(m.base.ClA, 3)}, CFD ${fmtN(b.ClA, 3)} m² (the coast-down measured 1.987). 15 mm lower: model ${dm("heave", "ClA") >= 0 ? "+" : ""}${fmtN(dm("heave", "ClA"), 3)}, CFD ${d("heave", "ClA") >= 0 ? "+" : ""}${fmtN(d("heave", "ClA"), 3)} m².`,
            `Nose down 10 mm: the model moves the front share ${fmtN(100 * dm("pitch", "front_share"), 1)} points, the CFD ${fmtN(100 * d("pitch", "front_share"), 1)}. Where they disagree, the model's sensitivities (ASSUMED in the config) are the thing to fix.`]; },
        draw(X) {
          const P = AERO.parts, m = X.r.cfd_states; if (!P.base) { X.msg("Loading the CFD runs…"); return; }
          const panels = [["ClA", "CLA [M²]", (v) => fmtN(v, 3)], ["CdA", "CDA [M²]", (v) => fmtN(v, 3)], ["front_share", "FRONT AXLE SHARE [%]", (v) => fmtN(100 * v, 1)]];
          panels.forEach(([q, lab, f], pi) => {
            const x0 = 90 + pi * 395, y0 = 90, w = 340, h = 330, rows = AERO_STATES.map(([k, n]) => [n, m[k][q], (aeroRunTotals(P[k]) || {})[q]]);
            const vals = rows.flatMap((r) => [r[1], r[2]]).filter((v) => v != null), lo = q === "front_share" ? Math.min(...vals) - 0.03 : 0, hi = Math.max(...vals) * 1.08;
            X.txt(lab, x0, y0 - 14, { font: STU_MONO(600, 12), col: "#fff" }); X.c2.strokeStyle = "rgba(255,255,255,.3)"; X.c2.strokeRect(x0, y0, w, h);
            rows.forEach(([n, a, b], i) => { const bw = w / 4, cx = x0 + bw * i + bw / 2, Y = (v) => y0 + h - (h * (v - lo)) / ((hi - lo) || 1);
              X.c2.fillStyle = STU_COL.a; X.c2.fillRect(cx - 26, Y(a), 24, y0 + h - Y(a)); if (b != null) { X.c2.strokeStyle = WS_C.orange; X.c2.lineWidth = 2.5; X.c2.strokeRect(cx + 2, Y(b), 24, y0 + h - Y(b)); }
              X.txt(f(a), cx - 14, Y(a) - 6, { align: "center", font: STU_MONO(600, 10.5), col: STU_COL.a }); if (b != null) X.txt(f(b), cx + 14, Y(b) - 20, { align: "center", font: STU_MONO(600, 10.5), col: WS_C.orange });
              X.txt(n.toUpperCase(), cx, y0 + h + 18, { align: "center", font: STU_MONO(500, 10), col: WS_C.dim }); }); });
          // changes from the straight line, model against CFD, per model part
          const b = aeroRunTotals(P.base); X.txt("CHANGE FROM THE STRAIGHT LINE: DOWNFORCE ON EACH MODEL PART [N] · MODEL (SOLID) / CFD (OUTLINE)", 90, 490, { font: STU_MONO(600, 12), col: "#fff" });
          const grp = (k) => { const o = { front_wing: 0, rear_wing: 0, body: 0 }; for (const p of (P[k] || { parts: [] }).parts) o[AERO_MODEL_OF(p.group)] += -p.F[2]; return o; }, g0 = grp("base");
          const qs = X.r.q / b.q;            // the model runs at the CFD's speed; scale the CFD by the air density difference
          ["heave", "pitch", "yaw"].forEach((k, i) => { const gk = grp(k), x0 = 90 + i * 395, y0 = 520, h = 150, ys = (v) => y0 + h / 2 - v * 1.6;
            X.line([x0, y0 + h / 2], [x0 + 340, y0 + h / 2], "rgba(255,255,255,.3)", 1);
            ["front_wing", "rear_wing", "body"].forEach((pn, j) => { const dmv = m[k].parts[pn].down - m.base.parts[pn].down, dc = (gk[pn] - g0[pn]) * qs, cx = x0 + 60 + j * 110;
              X.c2.fillStyle = AERO_GROUP_COL[pn]; X.c2.fillRect(cx - 24, Math.min(ys(0), ys(dmv)), 22, Math.abs(ys(dmv) - ys(0))); X.c2.strokeStyle = WS_C.orange; X.c2.lineWidth = 2; X.c2.strokeRect(cx + 2, Math.min(ys(0), ys(dc)), 22, Math.abs(ys(dc) - ys(0)));
              X.txt(`${fmtN(dmv)} / ${fmtN(dc)}`, cx, y0 + h + 14, { align: "center", font: STU_MONO(600, 10.5), col: "#fff" }); X.txt(pn.replace("_", " ").toUpperCase(), cx, y0 - 4, { align: "center", font: STU_MONO(500, 10), col: WS_C.dim }); });
            X.txt(AERO_STATES.find((s) => s[0] === k)[1].toUpperCase(), x0, y0 + h + 34, { font: STU_MONO(600, 11), col: WS_C.dim }); });
        } },
      { name: "Forces on every part", foot: "THE CAR COLOURED BY SURFACE PRESSURE (BLUE SUCTION → ORANGE PRESSURE) · ARROWS: EACH OF THE 65 PARTS' FORCE FROM THE SOLVER AT ITS CENTRE OF PRESSURE · SIDE: DOWNFORCE + DRAG · TOP: SIDE FORCE + DRAG",
        head(X) { const P = parts(X.st); if (!P) return ["Loading the CFD runs…", ""]; const big = [...P.parts].sort((a, b) => b.F[2] * -1 - a.F[2] * -1);
          const t = aeroRunTotals(P);
          return [`${AERO_STATES.find((s) => s[0] === (X.st.ui.state || "base"))[1]}: ${fmtN(t.down)} N of downforce and ${fmtN(t.drag)} N of drag at ${fmtN(P.speed, 1)} m/s; the biggest single load is ${big[0].name.replace(/_/g, " ")} at ${fmtN(-big[0].F[2])} N.`,
            "Each arrow is the time-averaged pressure and friction force on one part, from the CFD solver itself, drawn where its line of action crosses the part. Wheels, links and the driver mostly drag; the wings carry the downforce."]; },
        draw(X) {
          const P = parts(X.st), M = AERO.mesh; if (!P || !M) { X.msg("Loading the CFD surface (2 MB)…"); if (!AERO.busy.mesh) AERO.busy.mesh = aeroMesh().then(() => X.redraw(), (e) => { AERO.busy.mesh = null; X.st.ui.meshErr = String(e); }); return; }
          const panels = [["side", 60, 50, 1160, 380], ["top", 60, 440, 1160, 270]];
          let fmax = 1; for (const p of P.parts) fmax = Math.max(fmax, Math.hypot(p.F[0], p.F[2]), Math.hypot(p.F[0], p.F[1]));
          for (const [view, x0, y0, w, h] of panels) {
            const mv = meshView(M, view, w, h); X.c2.drawImage(mv.cv, x0, y0, w, h);
            X.txt(view === "side" ? "SIDE (LEFT): DOWNFORCE AND DRAG" : "TOP: SIDE FORCE AND DRAG", x0, y0 + 14, { font: STU_MONO(600, 12), col: "#fff" });
            if (X.st.ui.field === "on") { const sc = 26; for (let q = 0; q < M.nF; q += 7) { const g = M.groupOf[q]; const pa = mv.P(M.cx[q], M.cy[q], M.cz[q]), cp = M.cpF[q];
                if (view === "side" && M.ny[q] > 0.6) continue; if (view === "top" && M.nz[q] < -0.6) continue;
                const fx = -cp * M.nx[q], fy = -cp * M.ny[q], fz = -cp * M.nz[q], pb = view === "side" ? [pa[0] + sc * fx, pa[1] - sc * fz] : [pa[0] + sc * fx, pa[1] + sc * fy];
                X.line([x0 + pa[0], y0 + pa[1]], [x0 + pb[0], y0 + pb[1]], cp < 0 ? "rgba(127,176,255,.55)" : "rgba(238,105,33,.6)", 1); } }
            const k = (view === "side" ? h * 0.42 : h * 0.4) / fmax;
            for (const p of P.parts) { if (!p.cop) continue; const pa = mv.P(...p.cop), F = p.F, col = AERO_GROUP_COL[p.group] || "#fff";
              const pb = view === "side" ? [pa[0] + k * F[0], pa[1] - k * F[2]] : [pa[0] + k * F[0], pa[1] + k * F[1]];
              if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 3) continue; X.arrow(x0 + pa[0], y0 + pa[1], x0 + pb[0], y0 + pb[1], col, 2.2); }
          }
          let lx = 760; for (const [g, c] of Object.entries(AERO_GROUP_COL)) { if (g === "frame") continue; X.c2.fillStyle = c; X.c2.fillRect(lx, 30, 10, 10); X.txt(g.replace("_", " ").toUpperCase(), lx + 14, 40, { font: STU_MONO(500, 10), col: "#fff" }); lx += 14 + X.c2.measureText(g).width * 0.9 + 18; if (lx > 1220) break; }
          X.txt(`ARROW LENGTH: ${fmtN(fmax)} N = ${fmtN(360 * 0.42)} PX`, 1220, 714, { align: "right", font: STU_MONO(500, 10.5), col: WS_C.dim });
        } },
      { name: "Part loads", foot: "EVERY PART FROM THE SOLVER (TIME-AVERAGED PRESSURE + FRICTION) · LEFT: BY GROUP, WITH THE AXLE LOADS AND LOAD PER M² OF SURFACE · RIGHT: THE 24 BIGGEST PARTS",
        head(X) { const P = parts(X.st); if (!P) return ["Loading the CFD runs…", ""]; const t = aeroRunTotals(P), M = AERO.mesh;
          const wing = P.parts.filter((p) => p.group.endsWith("wing")).reduce((a, p) => a - p.F[2], 0);
          return [`The two wings carry ${fmtN(wing)} N of the ${fmtN(t.down)} N; ${fmtN(100 * P.parts.filter((p) => p.group === "wheels" || p.group === "suspension").reduce((a, p) => a + p.F[0], 0) / t.drag)} % of the drag is the wheels and the suspension links.`,
            M ? "Load per square metre: a part's force over its wetted surface. The surface-pressure field the arrows draw adds up to less on the thin wing elements (it is sampled one 32 mm cell off the surface); the solver's forces here are exact." : "Open step 3 to load the surface for the load per square metre."]; },
        draw(X) {
          const P = parts(X.st); if (!P) { X.msg("Loading the CFD runs…"); return; } const M = AERO.mesh;
          const G = {}; for (const p of P.parts) { const g = (G[p.group] = G[p.group] || { down: 0, drag: 0, side: 0, fa: 0, ra: 0, n: 0 }); g.down -= p.F[2]; g.drag += p.F[0]; g.side += p.F[1]; g.fa += p.front_axle_N; g.ra += p.rear_axle_N; g.n++; }
          const rows = Object.entries(G).sort((a, b) => b[1].down - a[1].down), mx = Math.max(...rows.map(([, g]) => Math.max(Math.abs(g.down), Math.abs(g.drag))));
          X.txt("GROUP                DOWNFORCE (BAR) · DRAG (THIN)            FRONT / REAR AXLE      N/M²", 60, 70, { font: STU_MONO(600, 11), col: WS_C.dim });
          rows.forEach(([g, d], i) => { const y = 92 + i * 56, x0 = 230, sc = 260 / mx, col = AERO_GROUP_COL[g] || "#fff";
            X.txt(`${g.replace("_", " ").toUpperCase()} (${d.n})`, 60, y + 16, { font: STU_MONO(600, 11.5), col });
            X.line([x0, y - 4], [x0, y + 36], "rgba(255,255,255,.3)", 1);
            X.c2.fillStyle = col; X.c2.fillRect(d.down >= 0 ? x0 : x0 + sc * d.down, y, Math.abs(sc * d.down), 16); X.c2.fillStyle = "#ff8a8a"; X.c2.fillRect(x0, y + 22, sc * d.drag, 6);
            X.txt(`${fmtN(d.down)} N · ${fmtN(d.drag)} N`, x0 + Math.max(sc * d.down, sc * d.drag, 0) + 8, y + 16, { font: STU_MONO(600, 11), col: "#fff" });
            X.txt(`${fmtN(d.fa)} / ${fmtN(d.ra)}`, 640, y + 16, { align: "right", font: STU_MONO(600, 11), col: "#fff" });
            const ar = M && M.garea[g === "roll_hoop" ? "frame" : g === "cooling" ? "sidepods" : g]; X.txt(ar ? fmtN(d.down / ar) : "–", 700, y + 16, { align: "right", font: STU_MONO(600, 11), col: WS_C.dim }); });
          const top = [...P.parts].sort((a, b) => Math.hypot(...b.F) - Math.hypot(...a.F)).slice(0, 24), m2 = Math.max(...top.map((p) => Math.max(Math.abs(p.F[2]), Math.abs(p.F[0]))));
          X.txt("PART                 DOWN (BAR) · DRAG (THIN) · SIDE", 760, 70, { font: STU_MONO(600, 11), col: WS_C.dim });
          top.forEach((p, i) => { const y = 84 + i * 26, x0 = 930, sc = 200 / m2, col = AERO_GROUP_COL[p.group] || "#fff";
            X.txt(p.name.replace(/_/g, " "), 760, y + 12, { font: STU_MONO(500, 10.5), col });
            X.c2.fillStyle = col; X.c2.fillRect(-p.F[2] >= 0 ? x0 : x0 + sc * -p.F[2], y, Math.abs(sc * p.F[2]), 10); X.c2.fillStyle = "#ff8a8a"; X.c2.fillRect(x0, y + 12, Math.max(0, sc * p.F[0]), 4);
            X.txt(`${fmtN(-p.F[2])} · ${fmtN(p.F[0])} · ${fmtN(p.F[1])}`, 1230, y + 12, { align: "right", font: STU_MONO(600, 10), col: "#fff" }); });
        } },
      { name: "Wing sections", foot: "2-D PANEL METHOD, EACH SPAN ZONE AS IT SITS ON THE CAR IN GROUND EFFECT · −CP UP (SUCTION UP) · SOLID: THE ANGLES SET HERE · DASHED: THE CAD · INVISCID: NO STALL",
        head(X) { const W_ = X.r.wings; if (!W_ || W_.error) return ["The wing sections are not in this build.", (W_ && W_.error) || ""]; const w = X.st.ui.wing || "rear_wing", d = W_[w];
          return [`${w === "front_wing" ? "Front" : "Rear"} wing: ${fmtN(d.downforce_2d_N)} N over the span in 2-D (CAD ${fmtN(d.downforce_2d_base_N)} N), a ratio of ${fmtN(d.ratio, 3)}: the lap uses × ${fmtN(d.k_lift, 3)} downforce and × ${fmtN(d.k_drag, 3)} drag on this wing.`,
            "The suction peak on the underside of each element's nose is where most of the load comes from; the slot gaps let each flap start a fresh boundary layer. The 2-D method has no viscosity, so the real wing stalls before these numbers say it would: use the change, not the level."]; },
        draw(X) {
          const W_ = X.r.wings; if (!W_ || W_.error) { X.msg("No wing sections.", true); return; }
          const w = X.st.ui.wing || "rear_wing", zs = W_[w].zones, z = zs[Math.min(X.st.ui.zone || 0, zs.length - 1)], cols = [WS_C.orange, STU_COL.a, STU_COL.d, STU_COL.c];
          // the sections to scale
          const allx = z.design.elements.flatMap((e) => e.x), allz = z.design.elements.flatMap((e) => e.z), xa = [Math.min(...allx), Math.max(...allx)], za = [Math.min(...allz, 0), Math.max(...allz)];
          const k = Math.min(520 / (xa[1] - xa[0]), 230 / ((za[1] - za[0]) || 1)), PX = (x) => 90 + (x - xa[0]) * k, PY = (y) => 300 - (y - za[0]) * k;
          z.base.elements.forEach((e) => { X.c2.strokeStyle = "rgba(255,255,255,.4)"; X.c2.setLineDash([5, 4]); X.c2.lineWidth = 1.4; X.c2.beginPath(); e.x.forEach((x, i) => (i ? X.c2.lineTo(PX(x), PY(e.z[i])) : X.c2.moveTo(PX(x), PY(e.z[i])))); X.c2.closePath(); X.c2.stroke(); X.c2.setLineDash([]); });
          z.design.elements.forEach((e, j) => { X.c2.fillStyle = cols[j % 4] + "55"; X.c2.strokeStyle = cols[j % 4]; X.c2.lineWidth = 2; X.c2.beginPath(); e.x.forEach((x, i) => (i ? X.c2.lineTo(PX(x), PY(e.z[i])) : X.c2.moveTo(PX(x), PY(e.z[i])))); X.c2.closePath(); X.c2.fill(); X.c2.stroke();
            X.txt(`${e.name} ${fmtN(e.angle_deg, 1)}°`, PX(e.x[0]) + 4, PY(Math.max(...e.z)) - 8, { font: STU_MONO(600, 11), col: cols[j % 4] }); });
          if (w === "front_wing") X.line([60, PY(0)], [660, PY(0)], "rgba(255,255,255,.5)", 2);
          X.txt(`SECTION ${fmtN(1000 * z.y[0])}–${fmtN(1000 * z.y[1])} MM FROM THE CENTRELINE`, 90, 56, { font: STU_MONO(600, 12), col: "#fff" });
          // Cp along the chord
          const ser = []; z.design.elements.forEach((e, j) => { ser.push({ pts: X.pts(e.cp_x.map((x) => (x - Math.min(...e.cp_x)) / ((Math.max(...e.cp_x) - Math.min(...e.cp_x)) || 1)), e.cp.map((c) => -c)), col: cols[j % 4], w: 2.2, label: e.name, lab: [0.02, -Math.min(...e.cp)] }); });
          z.base.elements.forEach((e, j) => { ser.push({ pts: X.pts(e.cp_x.map((x) => (x - Math.min(...e.cp_x)) / ((Math.max(...e.cp_x) - Math.min(...e.cp_x)) || 1)), e.cp.map((c) => -c)), col: cols[j % 4], w: 1.2, dash: [5, 4], alpha: 0.6 }); });
          X.chart(90, 380, 560, 240, ser, { xl: "ALONG EACH ELEMENT'S CHORD (0 = NOSE)", yl: "−CP", xr: [0, 1] });
          // across the span: N/m in each zone, design and CAD, and the CFD's own element loads
          const sp = zs.map((q) => ({ y0: q.y[0], y1: q.y[1], d: q.design.downforce_N_per_m, b: q.base.downforce_N_per_m })), mxl = Math.max(...sp.map((s) => Math.max(s.d, s.b))), ymax = Math.max(...sp.map((s) => s.y1));
          const SX = (y) => 760 + (y / ymax) * 460, SY = (v) => 330 - (v / mxl) * 240;
          X.txt("ACROSS THE SPAN: DOWNFORCE PER METRE (2-D) [N/M]", 760, 56, { font: STU_MONO(600, 12), col: "#fff" });
          sp.forEach((s) => { X.c2.fillStyle = "rgba(238,105,33,.75)"; X.c2.fillRect(SX(s.y0), SY(s.d), SX(s.y1) - SX(s.y0) - 2, 330 - SY(s.d)); X.c2.strokeStyle = "#fff"; X.c2.setLineDash([5, 4]); X.c2.strokeRect(SX(s.y0), SY(s.b), SX(s.y1) - SX(s.y0) - 2, 330 - SY(s.b)); X.c2.setLineDash([]);
            X.txt(fmtN(s.d), (SX(s.y0) + SX(s.y1)) / 2, SY(s.d) - 6, { align: "center", font: STU_MONO(600, 11), col: "#fff" }); });
          X.line([760, 330], [1220, 330], "rgba(255,255,255,.4)", 1); X.txt("0", 760, 346, { font: STU_MONO(500, 11), col: WS_C.dim }); X.txt(`${fmtN(1000 * ymax)} MM (ENDPLATE)`, 1220, 346, { align: "right", font: STU_MONO(500, 11), col: WS_C.dim });
          const P = AERO.parts.base; if (P) { const el_ = P.parts.filter((p) => p.group === w && /el\d/.test(p.name)), tot = el_.reduce((a, p) => a - p.F[2], 0);
            X.txt(`CFD (3-D, WHOLE WING): ${fmtN(tot)} N ON THE ELEMENTS`, 760, 390, { font: STU_MONO(600, 12), col: "#fff" });
            el_.forEach((p, i) => X.txt(`${p.name.replace(/_/g, " ")}: ${fmtN(-p.F[2])} N down, ${fmtN(p.F[0])} N drag`, 760, 414 + i * 20, { font: STU_MONO(500, 11), col: AERO_GROUP_COL[w] })); }
        } },
      { name: "Yaw and roll", foot: "THE LAP'S MODEL AT THE STATIC RIDE HEIGHT AGAINST SIDESLIP AND ROLL · ORANGE: THE CFD'S 5° SIDESLIP RUN",
        head(X) { const y = X.r.yaw, i0 = y.beta_deg.indexOf(0), i5 = y.beta_deg.findIndex((b) => b >= 5), cy = aeroRunTotals(AERO.parts.yaw), cb = aeroRunTotals(AERO.parts.base);
          return [`At 5° of sideslip the model loses ${fmtN(100 * (1 - y.ClA[i5] / y.ClA[i0]), 1)} % of its downforce${cy && cb ? `; the CFD ${cy.ClA >= cb.ClA ? "gains" : "loses"} ${fmtN(100 * Math.abs(1 - cy.ClA / cb.ClA), 1)} %` : ""}.`, "In a corner the car slides a few degrees, so the wings see the air at an angle: the endplates make side force and the rear of the car is pushed toward the outside of the turn."]; },
        draw(X) {
          const y = X.r.yaw, ro = X.r.roll, cy = aeroRunTotals(AERO.parts.yaw);
          const C1 = X.chart(90, 80, 520, 250, [{ pts: X.pts(y.beta_deg, y.ClA), col: STU_COL.c, w: 2.6, label: "CLA" }, { pts: X.pts(y.beta_deg, y.CdA), col: "#ff8a8a", w: 2.6, label: "CDA", ldy: 16 }], { xl: "SIDESLIP [°]", yl: "[M²]" });
          if (C1 && cy) { X.dot(C1, 5, cy.ClA, WS_C.orange, "CFD"); X.dot(C1, 5, cy.CdA, WS_C.orange); }
          X.chart(720, 80, 500, 250, [{ pts: X.pts(y.beta_deg, y.CyA), col: STU_COL.a, w: 2.6, label: "SIDE CYA [M²]" }], { xl: "SIDESLIP [°]", yl: "SIDE FORCE COEFFICIENT × AREA" });
          X.chart(90, 410, 520, 220, [{ pts: X.pts(y.beta_deg, y.yaw_moment_Nm), col: STU_COL.d, w: 2.6 }], { xl: "SIDESLIP [°]", yl: "AERO YAW MOMENT AT 20 M/S [N·M]" });
          X.chart(720, 410, 500, 220, [{ pts: X.pts(ro.roll_deg, ro.ClA), col: STU_COL.c, w: 2.6, label: "CLA" }], { xl: "ROLL [°]", yl: "CLA [M²] (FRONT WING GROUND EFFECT)", zero: false });
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S RIDE HEIGHTS ON THE MAP (COLOUR: SPEED) · RIGHT: AERO AXLE LOADS, BALANCE SHIFT AND STABILITY MARGIN, RIDE HEIGHT ALONG THE LAP · DOT: WHERE THE CAR IS",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event}…`, ""]; const c = L.channels; if (!c.heave_front_mm) return ["This lap has no ride-height channels.", ""];
          const mx = Math.max(...c.aero_front_N.map((v, k) => v + c.aero_rear_N[k]));
          const sh = c.aero_balance_shift_pts ? Math.max(...c.aero_balance_shift_pts) : null, sm = c.stability_margin_pct ? Math.min(...c.stability_margin_pct) : null;
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)}: the front drops up to ${fmtN(Math.max(...c.heave_front_mm))} mm and the rear ${fmtN(Math.max(...c.heave_rear_mm))} mm; peak downforce ${fmtN(mx)} N.`,
            "Braking pitches the car nose down (right on the map), acceleration squats it (up), and speed pushes it down along the white line of step 1." +
            (sh != null ? ` The aero balance moves up to ${fmtN(sh, 1)} points forward (the CFD's ride-height and pitch response); the least stability margin on the lap is ${fmtN(sm, 1)} % of the wheelbase, the line the optimizer may not cross by more than its limit.` : "")]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P_ = X.playS(L, dt), S_ = c.s[c.s.length - 1], st0 = X.r.static_drop_mm;
          if (!c.heave_front_mm) { X.msg("No ride-height channels in this lap.", true); return; }
          const m = drawMap(X, 90, 80, 520, 520, X.st.ui.metric || "ClA", { noBar: true }), vmax = Math.max(...c.v);
          for (let k = 0; k < c.s.length; k += 2) { X.c2.fillStyle = aeroRamp([[0, [127, 176, 255]], [1, [238, 105, 33]]], c.v[k] / vmax); X.c2.beginPath(); X.c2.arc(m.PX(c.heave_front_mm[k] + st0.front), m.PY(c.heave_rear_mm[k] + st0.rear), 2.6, 0, 7); X.c2.fill(); }
          const kk = c.s.findIndex((s) => s >= P_.s); if (kk >= 0) { X.c2.fillStyle = "#fff"; X.c2.beginPath(); X.c2.arc(m.PX(c.heave_front_mm[kk] + st0.front), m.PY(c.heave_rear_mm[kk] + st0.rear), 8, 0, 7); X.c2.fill(); }
          X.chart(720, 80, 500, 150, [{ pts: X.pts(c.s, c.aero_front_N), col: STU_COL.a, w: 1.6, label: "FRONT" }, { pts: X.pts(c.s, c.aero_rear_N), col: WS_C.orange, w: 1.6, label: "REAR", ldy: 14 }], { xr: [0, S_], yl: "AERO AXLE LOAD [N]", mark: P_.s });
          if (c.aero_balance_shift_pts) X.chart(720, 280, 500, 130, [{ pts: X.pts(c.s, c.aero_balance_shift_pts), col: WS_C.orange, w: 1.6, label: "BALANCE SHIFT" },
            ...(c.stability_margin_pct ? [{ pts: X.pts(c.s, c.stability_margin_pct), col: STU_COL.a, w: 1.4, label: "STABILITY MARGIN", ldy: 14 }] : [])], { xr: [0, S_], yl: "AERO BALANCE SHIFT [PTS] · STABILITY MARGIN [% OF WHEELBASE]", mark: P_.s, zero: false });
          else X.chart(720, 280, 500, 130, [{ pts: X.pts(c.s, c.drag_N), col: "#ff8a8a", w: 1.6 }], { xr: [0, S_], yl: "DRAG [N]", mark: P_.s });
          X.chart(720, 460, 500, 150, [{ pts: X.pts(c.s, c.heave_front_mm), col: STU_COL.a, w: 1.4, label: "FRONT" }, { pts: X.pts(c.s, c.heave_rear_mm), col: WS_C.orange, w: 1.4, label: "REAR", ldy: 14 }], { xr: [0, S_], yl: "DROP FROM STATIC [MM]", xl: "DISTANCE [M]", mark: P_.s, zero: false });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Setup: step a ride height, the front wing clearance, the balance or the downforce level.", "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.skidpad, 3)} / ${fmtN(x.autocross, 3)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
  aeroParts().catch(() => {});
}

/* ---------------------------------------------------------------- 3-D: the force on every part, as arrows
   A studio3d (studiokit.js): the CFD surface, and on it an arrow per part from the solver's own time-averaged force,
   drawn at the part's centre of pressure (export_cfd_loads.py). Chapters: the whole force, its downforce and its
   drag, the surface pressure field as arrows, and the change from the straight-line run. */
const AV_GROUPS = ["front_wing", "rear_wing", "body", "wheels", "suspension", "driver", "sidepods", "frame"];
const avMeshGroup = (g) => (g === "roll_hoop" ? "frame" : g === "cooling" ? "sidepods" : g);
/* the surface, translucent, coloured by pressure; shared vertex arrays across the groups */
function avSurface(M, shown, opacity) {
  if (!M.px) { M.px = Array.from({ length: M.nV }, (_, v) => M.V[3 * v]); M.py = Array.from({ length: M.nV }, (_, v) => M.V[3 * v + 1]); M.pz = Array.from({ length: M.nV }, (_, v) => M.V[3 * v + 2]); M.tri = {};
    for (const [g, [f0, n]] of Object.entries(M.groups)) { const i = new Int32Array(n), j = new Int32Array(n), k = new Int32Array(n), c = new Float32Array(n);
      for (let q = 0; q < n; q++) { i[q] = M.f[3 * (f0 + q)]; j[q] = M.f[3 * (f0 + q) + 1]; k[q] = M.f[3 * (f0 + q) + 2]; c[q] = M.cpF[f0 + q]; } M.tri[g] = { i, j, k, c }; } }
  const tr = []; let first = true;
  for (const g of Object.keys(M.groups)) { if (!shown.has(g)) continue; const t = M.tri[g];
    tr.push({ type: "mesh3d", x: M.px, y: M.py, z: M.pz, i: t.i, j: t.j, k: t.k, intensity: t.c, intensitymode: "cell", cmin: -2.5, cmax: 1, colorscale: CF_CP, opacity, showscale: first && opacity > 0.6, name: g,
      hovertemplate: pretty(g) + "<br>Cp %{intensity:.2f}<extra></extra>", lighting: { ambient: 0.75, diffuse: 0.55, specular: 0.05 },
      colorbar: { title: { text: "PRESSURE COEFFICIENT", side: "right", font: { size: 10, color: "#93a4c6" } }, tickfont: { color: "#c9d6ee", size: 10 }, outlinewidth: 0, thickness: 9, len: 0.55, x: 0.98 } });
    first = false; }
  return tr;
}
/* the force each chapter draws, per part: [fx, fy, fz] */
const AV_PART = [(p) => p.F, (p) => [0, 0, p.F[2]], (p) => [p.F[0], 0, 0], null, (p, b) => (b ? p.F.map((v, i) => v - b.F[i]) : [0, 0, 0])];
const avShown = (X) => X.ui.groups || (X.ui.groups = new Set(AV_GROUPS.filter((g) => g !== "frame")));
const avRun = (X) => AERO.parts[X.ui.state || "base"];
/* the parts drawn in this chapter, with their vector and its size; biggest first */
function avList(X) {
  const P = avRun(X), B = AERO.parts.base, shown = avShown(X), f = AV_PART[X.st.step]; if (!P || !f) return [];
  const bOf = {}; for (const p of (B ? B.parts : [])) bOf[p.name] = p;
  return P.parts.filter((p) => p.cop && shown.has(avMeshGroup(p.group))).map((p) => { const v = f(p, bOf[p.name]); return { p, v, n: Math.hypot(...v) }; }).sort((a, b) => b.n - a.n);
}
studio3d({
  page: "aero", id: "aero_vectors", title: "Force vectors on every part (3-D)", short: "force vectors",
  sub: "The saved CFD runs in 3-D: an arrow on every part of the car for the force the solver puts on it, at its centre of pressure, and the pressure on the surface as arrows. Drag to rotate, scroll to zoom.",
  tag: (X) => `CT-17 · CFD · ${(X.ui.state || "base").toUpperCase()} · ${(avRun(X) || { parts: [] }).parts.length} PARTS`,
  view: "front34",
  load: async () => { await Promise.all([aeroMesh(), aeroParts()]); if (!AERO.parts.base) throw new Error("No part loads in this build: run  python web/export_cfd_loads.py"); return AERO; },
  note: "Arrows: each part's time-averaged force from the CFD solver (pressure and friction), at its centre of pressure on its line of action. The surface pressure field is sampled one 32 mm cell off the surface: it under-reads the thin wing elements, so the part arrows are the loads to trust.",
  traces: async (X) => {
    const M = AERO.mesh, s = X.st.step, shown = avShown(X), tr = [];
    tr.push(...avSurface(M, shown, s === 3 ? 0.95 : 0.32));
    if (s === 3) {                                               // the surface pressure field as arrows on the faces
      const every = X.ui.density || 7, list = [], pmax = 2.5 * M.q;
      for (let q = 0; q < M.nF; q += every) { if (!shown.has(M.groupOf[q]) || M.area[q] < 2e-5) continue; const pr = -M.cpF[q] * M.q;      // gauge pressure [Pa]: + pushes on the surface
        const L = 0.09 * Math.min(1, Math.abs(pr) / pmax) ** 0.7, sg = pr >= 0 ? -1 : 1;                        // pressure into the surface, suction out of it
        const n = [M.nx[q], M.ny[q], M.nz[q]];        // outward normal: pressure arrows end on the surface, suction arrows start on it
        list.push({ p: [M.cx[q], M.cy[q], M.cz[q]].map((c, i) => c + (pr >= 0 ? n[i] * L : 0)), v: n.map((c) => c * L * sg), col: aeroCpCol(M.cpF[q]) }); }
      tr.push(s3Arrows(list, { r: 0.0045, seg: 6, min: 0.006, name: "surface pressure" }));
      return tr;
    }
    const list = avList(X), nmax = Math.max(1e-6, ...list.map((a) => a.n)), Lm = X.ui.len || 0.7, colOf = (a) => (s === 1 ? (a.v[2] < 0 ? WS_C.orange : "#7fb0ff") : s === 2 ? (a.v[0] > 0 ? "#ff8a8a" : STU_COL.a) : s === 4 ? (a.v[2] < 0 ? STU_COL.a : "#ff8a8a") : AERO_GROUP_COL[a.p.group] || "#fff");
    const arrows = list.filter((a) => a.n > nmax * 0.004).map((a) => ({ p: a.p.cop, v: a.v.map((c) => (c / nmax) * Lm), col: colOf(a) }));
    tr.push(s3Arrows(arrows, { r: 0.017, seg: 14, name: "part forces" }));
    tr.push({ type: "scatter3d", mode: "markers", x: list.map((a) => a.p.cop[0]), y: list.map((a) => a.p.cop[1]), z: list.map((a) => a.p.cop[2]), marker: { size: 2.6, color: "#ffffff", opacity: 0.9 },
      text: list.map(({ p, v }) => `<b>${p.name}</b> · ${pretty(p.group)}<br>${s === 4 ? "change: " : ""}down ${fmtN(-v[2], 1)} N · drag ${fmtN(v[0], 1)} N · side ${fmtN(v[1], 1)} N` + (s === 0 ? `<br>front axle ${fmtN(p.front_axle_N, 1)} N · rear axle ${fmtN(p.rear_axle_N, 1)} N` : "")),
      hoverinfo: "text", name: "centres of pressure" });
    return tr;
  },
  steps: [
    { name: "Every part", foot: "ARROW: THE PART'S WHOLE AERO FORCE (PRESSURE + FRICTION) AT ITS CENTRE OF PRESSURE · LENGTH TO SCALE · COLOUR: GROUP · HOVER A DOT FOR THE NUMBERS",
      head(X) { const t = aeroRunTotals(avRun(X)), l = avList(X); return [`${fmtN(t.down)} N of downforce and ${fmtN(t.drag)} N of drag on ${avRun(X).parts.length} parts at ${fmtN(avRun(X).speed, 1)} m/s.`,
        `The biggest single load is ${l[0] ? `${l[0].p.name} (${fmtN(l[0].n)} N)` : "–"}. Every arrow is drawn where its part's force acts, so the long arrows far forward or aft are what set the balance (${(100 * t.front_share).toFixed(1)} % front).`]; } },
    { name: "Downforce", foot: "VERTICAL PART OF EACH FORCE · ORANGE: DOWNFORCE · BLUE: LIFT · LENGTH TO SCALE",
      head(X) { const l = avList(X), dn = l.filter((a) => a.v[2] < 0).reduce((s, a) => s - a.v[2], 0), up = l.filter((a) => a.v[2] > 0).reduce((s, a) => s + a.v[2], 0), w = l.filter((a) => a.v[2] > 0).slice(0, 2).map((a) => a.p.name);
        return [`${fmtN(dn)} N pushing the car down, ${fmtN(up)} N lifting it.`, `The wings and the floor make the downforce; the lift comes from ${w.join(" and ") || "nothing much"}: the air speeding over a curved top surface.`]; } },
    { name: "Drag", foot: "STREAMWISE PART OF EACH FORCE · RED: DRAG · TEAL: THRUST (SUCTION ON A FORWARD-FACING SURFACE) · LENGTH TO SCALE",
      head(X) { const l = avList(X).filter((a) => a.v[0] > 0), tot = l.reduce((s, a) => s + a.v[0], 0), top = l.slice(0, 3);
        return [`${fmtN(tot)} N of drag; the three biggest are ${top.map((a) => `${a.p.name} ${fmtN(a.v[0])} N`).join(", ")}.`, "Wings pay for their downforce in induced drag; the wheels, the suspension and the driver are bluff bodies whose drag buys nothing."]; } },
    { name: "Surface pressure", foot: "AN ARROW ON EVERY FEW FACES · INTO THE SURFACE: PRESSURE (ORANGE) · OUT OF IT: SUCTION (BLUE) · LENGTH: |CP|",
      head(X) { const M = AERO.mesh, g = M.gsum, dn = Object.values(g).reduce((s, v) => s - v[2], 0);
        return [`${(X.ui.state || "base") === "base" ? "" : "Straight-line run (the only one exported with its surface): "}the pressure on every face adds up to ${fmtN(dn)} N of downforce.`.replace(/^t/, "T"), "Suction (blue, pulling outward) under the wing elements and the floor; pressure (orange, pushing inward) on the noses and the tyre fronts. The field is sampled a cell off the surface, so it reads low on the thin wings (step 1 has the solver's exact loads)."]; } },
    { name: "Change vs straight", foot: "EACH PART'S FORCE IN THIS RUN MINUS THE STRAIGHT-LINE RUN · TEAL: MORE DOWNFORCE · RED: LESS · LENGTH TO SCALE",
      head(X) { if ((X.ui.state || "base") === "base") return ["Pick a run to compare: lower, nose down or sideslip.", "The arrows show how each part's force changes from the straight-line run."];
        const a = aeroRunTotals(avRun(X)), b = aeroRunTotals(AERO.parts.base), l = avList(X).slice(0, 3);
        return [`${AERO_STATES.find((s) => s[0] === X.ui.state)[1]}: downforce ${a.down - b.down >= 0 ? "+" : ""}${fmtN(a.down - b.down)} N, drag ${a.drag - b.drag >= 0 ? "+" : ""}${fmtN(a.drag - b.drag)} N, front share ${a.front_share >= b.front_share ? "+" : ""}${(100 * (a.front_share - b.front_share)).toFixed(1)} points.`,
          `The biggest changes: ${l.map((x) => `${x.p.name} ${fmtN(x.n)} N`).join(", ")}.`]; } },
  ],
  controls(X) {
    const shown = avShown(X), kids = [el("h4", {}, "CFD run"), stuRow("Run", stuSel("CFD run", AERO_STATES.filter(([k]) => AERO.parts[k]), X.ui.state || "base", (v) => X.set("state", v)))];
    if (X.st.step === 3) kids.push(stuRow("Arrows", stuSel("Arrow density", [[4, "Dense"], [7, "Medium"], [14, "Sparse"]], X.ui.density || 7, (v) => X.set("density", v))));
    else kids.push(stuSlide("LEN", X.ui.len || 0.7, 0.2, 1.2, 0.05, " m", (v) => X.set("len", v), 2, "Length of the longest arrow"));
    kids.push(el("h4", {}, "Show"), el("div", { class: "stu-chips" }, ...AV_GROUPS.map((g) => el("button", { class: shown.has(g) ? "on" : "", style: `--c:${AERO_GROUP_COL[g]}`, onclick: () => { shown.has(g) ? shown.delete(g) : shown.add(g); X.redraw(); } }, pretty(g)))));
    return kids;
  },
  outputs(X) {
    const t = aeroRunTotals(avRun(X)), s = X.st.step, kids = [el("h4", {}, "This run"), stuKv("Downforce", `${fmtN(t.down)} N`), stuKv("Drag", `${fmtN(t.drag)} N`), stuKv("Side force", `${fmtN(t.side, 1)} N`),
      stuKv("ClA / CdA", `${t.ClA.toFixed(3)} / ${t.CdA.toFixed(3)} m²`), stuKv("Front share", `${(100 * t.front_share).toFixed(1)} %`)];
    if (s !== 3) { const l = avList(X), nmax = l.length ? l[0].n : 0;
      kids.push(el("h4", {}, "Arrow scale"), stuKv("Longest arrow", `${fmtN(nmax, 1)} N = ${fmtN(100 * (X.ui.len || 0.7))} cm`),
        el("h4", {}, s === 4 ? "Biggest changes" : "Biggest loads"), el("table", { class: "stu-table" }, el("tr", {}, ...["part", "down", "drag", "side"].map((h) => el("th", {}, h))),
          ...l.slice(0, 10).map(({ p, v }) => el("tr", {}, el("td", { style: `border-left:3px solid ${AERO_GROUP_COL[p.group] || "#fff"};padding-left:6px` }, p.name), ...[-v[2], v[0], v[1]].map((x) => el("td", {}, fmtN(x, 1)))))));
    } else { const M = AERO.mesh; kids.push(el("h4", {}, "Surface field by group"), el("table", { class: "stu-table" }, el("tr", {}, ...["group", "down", "drag"].map((h) => el("th", {}, h))),
      ...Object.entries(M.gsum).map(([g, v]) => el("tr", {}, el("td", {}, pretty(g)), el("td", {}, fmtN(-v[2], 1)), el("td", {}, fmtN(v[0], 1)))))); }
    return kids;
  },
});
