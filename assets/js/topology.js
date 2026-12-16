/* Topology Optimization page: the same 3-D optimizer as the workspace's Topology tab (assets/ws/topology3d.js), on
   the site. Both run assets/ws/topo/core.js: a part (rocker, upright, wishbones, or a custom bracket from your own
   pickups) in a design space (a box around its pickups, or your own CAD body), its load cases from the lap
   (assets/data/topology3d_<car>.json, or the bridge's topology_loads() with the inputs as they stand), 3-D SIMP on a
   voxel grid in Web Workers (stiffest for the material kept, or lightest that keeps a safety factor on yield), the
   surface, its stress, STL export, and the new part's mass put into the car. The page is one studio card (the look of
   studiokit.js) with a step per stage: fixtures & loads, design space, goal, constraints & controls, optimize, export & verify, into the car (the SolidWorks study order).
   Loaded after app.js; uses its helpers (V, plot, plotDiv, line, el, fmt, table, call, setStatus, render, pending, runSim).
   The settings are shared with the workspace tab (localStorage ws.topo.opt / ws.topo.custom). */
"use strict";

PAGES.splice(PAGES.findIndex((p) => p.id === "chassis") + 1, 0,
  { id: "topology", label: "Topology Optimization", intro: "Topology optimization takes a 3-D design space (your CAD model of the part, or a box around its pickups), works out how the lap's forces act on it, and removes the material that is not needed: the stiffest part for the material kept, or the lightest part that keeps a safety factor. The new part's mass then goes back into the car." });

const TOPO = {
  core: null, step: 0, cam: null, loads: {}, loadsFrom: {}, cad: null, run: null, prob: null, res: null, live: null, msg: "", busy: false, err: "",
  opt: null, custom: null, shape: null, conv: null,
  pref(k, d) { try { const v = localStorage.getItem("ws." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  save() { try { localStorage.setItem("ws.topo.opt", JSON.stringify(this.opt)); localStorage.setItem("ws.topo.custom", JSON.stringify(this.custom)); } catch (e) { /* private mode */ } },
};
/* The engine modules (ES modules shared with the workspace), loaded the first time the page is opened. */
function topoCore() {
  return (TOPO.coreP = TOPO.coreP || import(new URL("assets/ws/topo/core.js", document.baseURI).href).then((m) => {
    TOPO.core = m;
    TOPO.opt = m.withSaved(TOPO.pref("topo.opt", {}));
    TOPO.custom = TOPO.pref("topo.custom", m.defaultCustom());
    return m;
  }));
}
async function topoLoads(car) {
  await topoCore();
  if (!TOPO.loads[car]) { TOPO.loads[car] = await getJSON(`assets/data/topology3d_${car}.json`); TOPO.loadsFrom[car] = "baseline"; }
  return TOPO.loads[car];
}
function withTopo(b, draw) {
  const car = S.car;
  if (TOPO.core && TOPO.loads[car]) { draw(); return; }
  b.append(el("div", { class: "muted" }, "Loading the optimizer and the part loads…"));
  topoLoads(car).then(() => { if (S.car !== car || !b.isConnected) return; b.replaceChildren(); try { draw(); } catch (e) { b.replaceChildren(el("div", { class: "err" }, "Not available: " + (e.message || e))); } },
    (e) => { if (b.isConnected) b.replaceChildren(el("div", { class: "err" }, "The topology optimizer could not be loaded: " + (e.message || e))); });
}
/* The part, with a CAD body placed on it (fitted by its holes) the first time it is shown with that part. */
const topoPart = () => {
  const C = TOPO.core, at = () => C.partOf(TOPO.loads[S.car], TOPO.opt, TOPO.custom, S.car, TOPO.cad);
  let p = at(); if (p && C.autoPlace(p, TOPO.cad, TOPO.opt)) { TOPO.save(); p = at(); }
  return p;
};
const topoProblem = () => TOPO.core.makeProblem(TOPO.loads[S.car], TOPO.opt, TOPO.custom, TOPO.cad, S.car);
window.addEventListener("lapsim:resin", () => { if (TOPO.core && CARDS.get("topo_run")) render(); });
const topoSet = (k, v) => { TOPO.core.setOpt(TOPO.opt, k, v); TOPO.save(); render(); };
const topoMsg = () => document.querySelectorAll(".topo-msg").forEach((m) => { m.textContent = TOPO.msg; });

async function topoRun() {
  if (TOPO.run) return;
  const C = TOPO.core;
  let P;
  try { P = topoProblem(); } catch (e) { TOPO.msg = e.message; setStatus("Topology: " + e.message, "err"); render(); return; }
  TOPO.prob = P; TOPO.res = null; TOPO.live = { history: [] };
  TOPO.msg = `${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm, ${P.meta.cases.length} load case(s)…`;
  let last = 0;
  const run = (TOPO.run = new C.TopoRun(P.spec, C.runOpt(TOPO.opt, P.mat), (r) => {
    TOPO.live = { it: r.it, xPhys: Float32Array.from(r.xPhys), history: [...TOPO.live.history, { it: r.it, c: r.compliance, ch: r.change, v: r.volume }] };
    TOPO.msg = r.note ? `Iteration ${r.it}: ${r.note}` : `Iteration ${r.it}: compliance ${fmt(r.compliance, 4)} J, volume fraction ${(r.volfrac ?? r.volume).toFixed(3)}, density change ${r.change.toFixed(3)}${r.grey != null ? `, grey ${(100 * r.grey).toFixed(0)} %` : ""}, ${r.seconds.toFixed(1)} s`;
    topoMsg();
    if (performance.now() - last > 1500) { last = performance.now(); topoDrawShape(); topoDrawConv(); }
  }));
  setStatus(`Topology: optimizing the ${P.part.name} on ${run.nw} worker(s)…`, "busy");
  render();
  try {
    const out = await run.start();
    TOPO.res = C.summarise(P, out); TOPO.step = 5;      // straight to the machine-ready part
    TOPO.msg = `${out.stopped ? "Stopped" : out.converged ? "Converged" : "Iteration limit"} after ${out.history.length} iterations, ${out.seconds.toFixed(1)} s` + (out.note ? `: ${out.note}` : "");
    setStatus(`Topology: ${P.part.name} ${fmt(TOPO.res.mass_g, 4)} g · ${TOPO.msg}`, "ok");
  } catch (e) { TOPO.msg = "Failed: " + e.message; setStatus("Topology failed: " + e.message, "err"); }
  TOPO.run = null;
  if (S.page === "topology") render();
}
async function topoLoadsFromInputs(btn) {
  const car = S.car; btn.disabled = true; setStatus("Topology: running the events for the part loads…", "busy");
  try { TOPO.loads[car] = await call("topology_loads", [car, Object.assign({}, S.overrides[car])]); TOPO.loadsFrom[car] = "inputs"; setStatus(`Topology: part loads from the lap with ${Object.keys(S.overrides[car]).length} changed input(s)`, "ok"); }
  catch (e) { setStatus("Topology loads failed: " + (e.message || e), "err"); }
  btn.disabled = false; if (S.page === "topology") render();
}
async function topoImport(f) {
  const C = TOPO.core;
  try {
    const buf = await f.arrayBuffer();
    const meshes = /\.sld(prt|asm)$/i.test(f.name) ? (await import(new URL("assets/ws/sldprt.js", document.baseURI).href).then((m) => m.readSolidWorks(buf, f.name))).meshes : C.readSimpleMesh(f.name, buf);
    const { tris, n, units } = C.trianglesOf(meshes);
    TOPO.cad = { name: f.name, tris, n, units };
    TOPO.opt.space = "cad"; TOPO.opt.place = null; TOPO.opt.off = [0, 0, 0]; TOPO.opt.mirror = false; TOPO.save();
    const part = topoPart(); TOPO.save();
    setStatus(`${f.name} is the design space (${n.toLocaleString()} triangles, read as ${units}). ${C.placeNote(part, TOPO.cad, TOPO.opt)}`, "ok");
  } catch (e) { setStatus(`${f.name}: ${e.message}`, "err"); }
  render();
}
function topoStl() {
  const r = TOPO.res, C = TOPO.core; if (!r) return;
  const mesh = C.partMesh(r, TOPO.opt);
  const name = `${S.car}_${r.part.name.replace(/[^\w]+/g, "_")}_topology.stl`.replace(/_+/g, "_");
  const a = el("a", { href: URL.createObjectURL(new Blob([C.stl(mesh, r.part.name)], { type: "model/stl" })), download: name });
  document.body.append(a); a.click(); a.remove();
  setStatus(`${name} written (${(mesh.index.length / 3).toLocaleString()} triangles, mm, car axes)`, "ok");
}

/* The machined part as an engineering drawing, on the Drawings page (drawings.html; drawing.js saves it there and opens it). */
/* ---- Export & verify: the part rebuilt in CAD, checked under the same load cases with no optimization. */
async function topoVerifyImport(f) {
  const C = TOPO.core;
  try {
    const buf = await f.arrayBuffer();
    const meshes = /\.sld(prt|asm)$/i.test(f.name) ? (await import(new URL("assets/ws/sldprt.js", document.baseURI).href).then((m) => m.readSolidWorks(buf, f.name))).meshes : C.readSimpleMesh(f.name, buf);
    const { tris, n, units } = C.trianglesOf(meshes);
    Object.assign(TOPO, { vcad: { name: f.name, tris, n, units }, vo: { off: [0, 0, 0], mirror: false, place: null }, ver: null, showVer: false, vmsg: `${f.name}: ${n.toLocaleString()} triangles, read as ${units}.` });
  } catch (e) { TOPO.vmsg = `${f.name}: ${e.message}`; }
  render();
}
async function topoVerify() {
  const C = TOPO.core; if (!TOPO.vcad || TOPO.verifying || TOPO.run) return;
  let P; try { P = C.verifyProblem(TOPO.loads[S.car], TOPO.opt, TOPO.custom, TOPO.vcad, S.car, TOPO.vo); } catch (e) { TOPO.vmsg = e.message; render(); return; }
  TOPO.verifying = true; TOPO.vmsg = `Solving ${P.meta.cases.length} load case(s) on ${P.meta.elements.toLocaleString()} elements…`; render();
  try { const out = await new C.TopoRun(P.spec, { tol: 0.01, rho: P.mat.rho }).verify(); TOPO.ver = C.summariseVerify(P, out, TOPO.vcad, TOPO.vo, TOPO.opt); TOPO.showVer = true; TOPO.vmsg = `${TOPO.ver.loose ? "It moves as a mechanism: check the fixtures. " : ""}${out.seconds.toFixed(1)} s on the ${out.solver}.`; }
  catch (e) { TOPO.vmsg = "Verification failed: " + e.message; }
  TOPO.verifying = false; render();
}
async function topoVerifyDrawing() {
  const r = TOPO.ver; if (!r) return;
  try {
    const D = await (TOPO.drawP = TOPO.drawP || import(new URL("assets/ws/topo/drawing.js", document.baseURI).href));
    const tris = TOPO.core.cadTris(TOPO.vcad, TOPO.core.verifyOpt(TOPO.opt, TOPO.vo));
    D.openDrawing(D.fromMeshes([{ positions: tris, index: null }], 1, { mass_g: r.mass_g, sf: r.sf, p99: Math.max(...r.p99_MPa), cases: r.cases.map((c) => c.name), material: r.mat?.name, yield: r.mat?.yield_MPa, count: r.part?.count, dmax_mm: r.dmax_mm }),
      Object.assign(D.topologyMeta(r, S.car, TOPO.opt, TOPO.core.PARTS), { source: "verified CAD (" + TOPO.vcad.name + ")" }));
  } catch (e) { setStatus("Drawing failed: " + (e.message || e), "err"); }
}
function topoVerifyUI() {
  const r = TOPO.ver, fileIn = el("input", { type: "file", accept: ".stl,.obj,.sldprt,.sldasm", hidden: true, onchange: () => { const f = fileIn.files[0]; fileIn.value = ""; if (f) topoVerifyImport(f); } });
  const out = [el("h4", {}, "Verify the rebuilt part"), el("p", { class: "stu-note" }, "Rebuild it in CAD from the STL, export it in car axes (STL, OBJ or SolidWorks; STEP in the Workspace), and check it here under the same load cases."),
    el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => fileIn.click() }, TOPO.vcad ? "Another part…" : "Import the rebuilt part…"), fileIn,
      TOPO.vcad ? el("button", { class: "btn small primary", disabled: TOPO.verifying || TOPO.run || null, onclick: topoVerify }, TOPO.verifying ? "Verifying…" : r ? "Verify again" : "Verify") : null)];
  if (TOPO.vcad) out.push(stuRow("Units", tSel({ mm: "mm", m: "m", in: "inch" }, TOPO.vcad.units, (v) => { TOPO.vcad.units = v; TOPO.ver = null; render(); }, "Units")),
    el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => { const f = TOPO.core.fitVerify(TOPO.loads[S.car], TOPO.opt, TOPO.custom, TOPO.vcad, S.car, TOPO.vo); TOPO.vmsg = f ? `Fitted by ${f.matched} of ${f.of} holes (rms ${f.rms} mm).` : "No holes match the pickups: left in car axes."; TOPO.ver = null; render(); } }, "Fit by its holes")));
  if (TOPO.vmsg) out.push(el("p", { class: "stu-note" }, TOPO.vmsg));
  if (r) out.push(stuKv("Rebuilt part", `${fmt(r.mass_g, 4)} g`), stuKv("Safety factor", fmt(r.sf, 3)), stuKv("Von Mises p99", `${fmt(Math.max(...r.p99_MPa), 3)} MPa`), stuKv("Largest displacement", `${fmt(r.dmax_mm, 3)} mm`), r.f1_Hz ? stuKv("Lowest natural frequency", `${fmt(r.f1_Hz, 3)} Hz`) : null,
    el("div", { class: "stu-subs" }, el("button", { class: TOPO.showVer ? "" : "on", onclick: () => { TOPO.showVer = false; render(); } }, "Optimized"), el("button", { class: TOPO.showVer ? "on" : "", onclick: () => { TOPO.showVer = true; render(); } }, "Verified (stress)")),
    el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", onclick: topoVerifyDrawing }, "Drawing of the verified part ↗")));
  return out;
}
async function topoDrawing() {
  const r = TOPO.res; if (!r) return;
  try {
    const D = await (TOPO.drawP = TOPO.drawP || import(new URL("assets/ws/topo/drawing.js", document.baseURI).href));
    D.openDrawing(D.fromTopology(r, TOPO.core.partMesh(r, TOPO.opt)), D.topologyMeta(r, S.car, TOPO.opt, TOPO.core.PARTS));
  } catch (e) { setStatus("Drawing failed: " + (e.message || e), "err"); }
}

// ------------------------------------------------------------------ helpers of the cards below the studio
const topoRow = (label, ctl, note, title) => el("label", { class: "ctl", title: title || note || "", style: "display:inline-flex;gap:6px;align-items:center;margin:0 14px 8px 0" }, label, ctl);
const topoSel = (opts, v, on) => el("select", { onchange: (e) => on(e.target.value) }, Object.entries(opts).map(([k, l]) => el("option", { value: k, selected: String(k) === String(v) }, l)));
const topoTable = (...kids) => el("div", { class: "tablewrap" }, el("table", {}, ...kids));
const topoNum = (v, on, a = {}) => el("input", Object.assign({ type: "number", value: v, style: "width:80px", onchange: (e) => on(+e.target.value) }, a));

// ------------------------------------------------------------------ the studio: one card, a step per stage
/* In the look of the subsystem studios (studiokit.js: navy blueprint panel, chapter bar, headline, the 3-D stage on
   the left, the settings on the right): 1 the part and its loads, 2 the design space, 3 the optimization (live),
   4 the machine-ready part (the machined profile, its stress, the STL), 5 the new part into the car. */
const TOPO_STEPS = [
  { name: "Fixtures & loads", foot: "Forces from the lap: the envelope of acceleration, skidpad and autocross (plus a bump), carried through the corner's links to the part's pickups. Drag to turn, scroll to zoom." },
  { name: "Design space", foot: "The room the part may fill. Every pickup's boss is kept solid; held pickups (red) are fixed, loaded ones (orange) carry each case." },
  { name: "Goal", foot: "One objective: the stiffest part (minimum compliance) for the material kept, or the lightest part that keeps a safety factor on yield. The material sets the stiffness, the density and the yield." },
  { name: "Constraints & controls", foot: "How the solver may shape it: the mesh, how it is made (a plate profile, or any 3-D shape), the smallest member (the density filter) and the iteration limit. Every boss round a pickup is frozen solid." },
  { name: "Optimize", foot: "SIMP on 8-node hexahedra in parallel Web Workers: material is removed where the load cases do not need it." },
  { name: "Export & verify", foot: "The density field made into a part you can cut: one profile through the plate, smoothed, the bosses filleted on, the bores true circles. Drawing makes the machinist's drawing (views, hole callouts, section A-A, title block; PDF and a DXF profile); Export STL takes it into CAD. Check the rebuilt part in FEA under the same load cases." },
  { name: "Into the car", foot: "The new part's mass goes into the car's mass; run the simulation for what it does to the events." },
];
const TOPO_COL = { support: "#ff6b6b", load: "#ee6921", boss: "#93a4c6", off: "#4a5a80", space: "#7fb0ff", part: "#dfe6f3", arrow: "#2dd4bf" };
const tSel = (opts, v, on, label = "") => el("select", { class: "stu-num", "aria-label": label, onchange: (e) => on(e.target.value) }, Object.entries(opts).map(([k, l]) => el("option", { value: k, selected: String(k) === String(v) }, l)));
const tNum = (v, on, a = {}) => el("input", Object.assign({ type: "number", class: "stu-num", value: v, onchange: (e) => on(+e.target.value) }, a));
const tGo = (i) => { TOPO.step = Math.max(0, Math.min(TOPO_STEPS.length - 1, i)); render(); };

function topoTraces() {
  const C = TOPO.core, o = TOPO.opt, tr = [], step = TOPO.step || 0;
  let P = TOPO.res ? { meta: TOPO.res.meta, part: TOPO.res.part } : TOPO.run ? TOPO.prob : null;
  if (!P) { try { P = topoProblem(); } catch (e) { P = null; } }
  const part = P?.part || topoPart(), VF = C.viewFrame(part, !!o.view?.car), at = (q) => VF.p(q);
  const lit = { ambient: 0.45, diffuse: 0.85, specular: 0.45, roughness: 0.35, fresnel: 0.2 };
  const mesh3d = (m, extra) => { const p = m.positions, I = m.index, x = [], y = [], z = [], i = [], j = [], k = []; for (let a = 0; a < p.length; a += 3) { const q = at([p[a], p[a + 1], p[a + 2]]); x.push(q[0]); y.push(q[1]); z.push(q[2]); } if (I) for (let a = 0; a < I.length; a += 3) { i.push(I[a]); j.push(I[a + 1]); k.push(I[a + 2]); } else for (let a = 0; a < x.length; a += 3) { i.push(a); j.push(a + 1); k.push(a + 2); } return Object.assign({ type: "mesh3d", x, y, z, i, j, k, hoverinfo: "skip", flatshading: false, lighting: lit, lightposition: { x: 1e4, y: 2e4, z: 3e4 } }, extra); };
  // the design space: a ghost, plain in step 2, faint elsewhere up to Optimize
  if (P?.meta && step <= 4) {
    const val = new Float32Array(P.meta.grid.nx * P.meta.grid.ny * P.meta.grid.nz), m = (TOPO.res ? null : P.spec?.mask);
    if (m) for (let e = 0; e < val.length; e++) val[e] = m[e] ? 1 : 0; else TOPO.res?.out.act.forEach((e) => { val[e] = 1; });
    tr.push(mesh3d(C.isoSurface(P.meta.grid, P.meta.frame, val, 0.5), { color: TOPO_COL.space, opacity: step === 1 ? 0.22 : 0.07, name: "design space" }));
  }
  // the frozen regions placed by hand: green kept solid, red kept empty
  if (P?.meta && step <= 4) for (const z of C.regionsOf(o, P.part)) tr.push(mesh3d(C.regionMesh(z, P.meta.frame), { color: z.kind === "empty" ? "#e5484d" : "#22c55e", opacity: 0.35, name: z.kind === "empty" ? "kept empty" : "kept solid" }));
  if (o.space === "cad" && TOPO.cad && step <= 1) tr.push(mesh3d({ positions: C.cadTris(TOPO.cad, o), index: null }, { color: "#9aa7bd", opacity: 0.18, name: "CAD" }));
  // the design: live or the raw density in step 5, the machined part from step 6
  let m = null, scal = null;
  if (step === 4) {
    if (TOPO.res) m = C.isoSurface(TOPO.res.meta.grid, TOPO.res.meta.frame, TOPO.res.val, 0.5);
    else if (TOPO.run && TOPO.live?.xPhys && TOPO.prob) m = C.isoSurface(P.meta.grid, P.meta.frame, C.gridValues(TOPO.prob, TOPO.live.xPhys), 0.5);
    if (m) C.smooth(m, 4, 0.5, -0.53);
  } else if (step === 5 && TOPO.showVer && TOPO.ver) {   // the rebuilt part as verified, coloured by stress
    const V = TOPO.ver; scal = V.vm; m = C.isoSurface(V.meta.grid, V.meta.frame, V.val, 0.5, scal); C.smooth(m, 4, 0.5, -0.53);
  } else if (step >= 5 && TOPO.res) {
    if (o.colour === "stress" && step === 5) scal = TOPO.res.vm;
    m = C.partMesh(TOPO.res, o, scal);
  }
  if (m && m.index.length) tr.push(mesh3d(m, scal ? { intensity: Array.from(m.scalar), colorscale: [[0, "#1e3a8a"], [0.5, "#2dd4bf"], [0.8, "#facc15"], [1, "#ee6921"]], cmin: 0, cmax: (TOPO.showVer && TOPO.ver && step === 5 ? TOPO.ver : TOPO.res).mat.yield_MPa / Math.max(1, +o.sf || 2),
    colorbar: { thickness: 10, len: 0.6, x: 0.98, tickfont: { color: "#c9d6ee", family: S3_FONT }, title: { text: "MPa", side: "right", font: { color: "#c9d6ee" } } }, hovertemplate: "%{intensity:.3g} MPa<extra></extra>", hoverinfo: undefined }
    : { color: step >= 5 ? TOPO_COL.part : "#b8c6e0", name: "part" }));
  // the pickups, and the forces of the shown case (steps 1 and 2)
  if (part) {
    const pk = part.pickups, pv = pk.map((q) => at(q.p_mm));
    tr.push({ type: "scatter3d", mode: step <= 1 ? "markers+text" : "markers", x: pv.map((q) => q[0]), y: pv.map((q) => q[1]), z: pv.map((q) => q[2]), text: pk.map((q) => q.name), textposition: "top center", textfont: { size: 10, color: "#c9d6ee", family: S3_FONT },
      marker: { size: step >= 5 ? 3 : 5, color: pk.map((q) => TOPO_COL[q.role] || "#888"), line: { color: "#000e2f", width: 1 } }, hovertemplate: pk.map((q) => `${q.name}: ${C.ROLES[q.role]}, boss ${fmt(q.boss_mm, 3)} mm<extra></extra>`) });
    const c = part.cases[Math.min(o.showCase || 0, part.cases.length - 1)];
    if (c && step <= 1) {
      const xs = pk.map((q) => q.p_mm), span = Math.max(30, ...[0, 1, 2].map((k) => Math.max(...xs.map((p) => p[k])) - Math.min(...xs.map((p) => p[k]))));
      const fmax = Math.max(1, ...part.cases.flatMap((x) => Object.values(x.loads).map((l) => Math.hypot(...l.F))));
      const list = [], tips = { x: [], y: [], z: [], t: [] };
      for (const [n, l] of Object.entries(c.loads)) {
        const q = pk.find((z) => z.name === n), f = Math.hypot(...l.F); if (!q || !f) continue;
        const v = VF.v(l.F.map((F) => F * 0.7 * span / fmax)), p0 = at(q.p_mm); list.push({ p: p0, v, col: TOPO_COL.arrow });
        tips.x.push(p0[0] + v[0]); tips.y.push(p0[1] + v[1]); tips.z.push(p0[2] + v[2]); tips.t.push(`${n}: ${fmt(f, 3)} N`);
      }
      if (list.length) {
        tr.push(s3Arrows(list, { r: span * 0.022, rmin: 0.6, min: span * 0.01, name: "forces" }));
        tr.push({ type: "scatter3d", mode: "text", x: tips.x, y: tips.y, z: tips.z, text: tips.t, textfont: { size: 11, color: TOPO_COL.arrow, family: S3_FONT }, textposition: "top center", hoverinfo: "skip" });
      }
    }
  }
  // in car axes: the car's origin and its axes, to see where the part sits
  if (VF.car && part) {
    const L = Math.max(60, 0.25 * Math.max(...part.pickups.map((q) => Math.hypot(...q.p_mm))));
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((d, i) => tr.push({ type: "scatter3d", mode: "lines+text", x: [0, d[0] * L], y: [0, d[1] * L], z: [0, d[2] * L], text: ["", "xyz"[i]], textfont: { size: 11, color: "#c9d6ee", family: S3_FONT }, line: { color: ["#e05252", "#4caf50", "#4c8dff"][i], width: 4 }, hoverinfo: "skip" }));
    tr.push({ type: "scatter3d", mode: "markers+text", x: [0], y: [0], z: [0], text: ["car origin (0, 0, 0)"], textposition: "bottom center", textfont: { size: 10, color: "#c9d6ee", family: S3_FONT }, marker: { size: 4, color: "#fff" }, hoverinfo: "skip" });
  }
  return tr;
}
/* A click on the 3-D view while placing (Fixtures & loads: Click the view to add): the point clicked on a surface, back
   in car axes, becomes a fixture, a force (pushing toward the middle of the pickups) or a frozen region there. */
function topoPlace(e) {
  const k = TOPO.placing, pt = e?.points?.[0]; if (!k || !pt || !Number.isFinite(pt.x)) return;
  TOPO.placing = null;   // one point a click (a 3-D click can come twice, the second after the redraw)
  const C = TOPO.core, part = topoPart(); if (!part) return;
  const q = C.viewFrame(part, !!TOPO.opt.view?.car).inv([pt.x, pt.y, pt.z]);
  if (k === "keep" || k === "empty") TOPO.opt.frozen = [...(TOPO.opt.frozen || []), Object.assign(C.newRegion(part), { kind: k, c_mm: q.map((v) => +v.toFixed(2)), r_mm: 8 })];
  else C.placePoint(TOPO.opt, TOPO.custom, part, k, q);
  TOPO.save(); render();
}
function topoDrawShape() {
  const p = TOPO.shape; if (!p || !p.isConnected || typeof Plotly === "undefined") return;
  const ax = (t) => ({ title: { text: t, font: { color: "#93a4c6", size: 11 } }, color: "#93a4c6", gridcolor: "rgba(147,164,198,.16)", zerolinecolor: "rgba(147,164,198,.3)", showbackground: false, tickfont: { size: 10 } });
  // the camera stands back further in a tall, narrow plot (a phone, a shrunk window) so the whole part stays in it
  const box = p.getBoundingClientRect(), back = Math.max(1.15, Math.min(2.4, (box.height || 1) / Math.max(1, box.width || 1) * 1.15));
  const far = (c) => (c.eye ? Object.assign({}, c, { eye: { x: c.eye.x * back, y: c.eye.y * back, z: c.eye.z * back } }) : c);
  // the camera: kept while turning it within the setup steps; the finished part is first seen face on (along the plate's normal)
  const r = TOPO.res, onPart = (TOPO.step || 0) >= 5 && r, inCar = !!TOPO.opt.view?.car, want = (onPart ? `part ${r.part.name} ${r.out.seconds}` : "setup") + (inCar ? " car" : " part");
  if (TOPO.camKey !== want) {
    TOPO.camKey = want; TOPO.cam = null;
    const A = r?.meta?.frame?.axes;
    if (onPart && !inCar) TOPO.cam = far({ eye: { x: 0.45, y: -0.55, z: 1.9 }, up: { x: 0, y: 1, z: 0 } });   // face on: w (the plate's normal) toward you
    else if (onPart && A) { const e = [0, 1, 2].map((k) => 2.0 * A[2][k] + 0.55 * A[0][k] + 0.45 * A[1][k]), up = Math.abs(A[2][2]) > 0.8 ? A[1] : [0, 0, 1];
      TOPO.cam = far({ eye: { x: e[0], y: e[1], z: e[2] }, up: { x: up[0], y: up[1], z: up[2] } }); }
  }
  /* true proportions with the longest side 1: Plotly's "data" mode scales a flat part (a plate) so its volume is a
     unit cube, which blows its plan up past the edges of the plot */
  const traces = topoTraces(), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  if (TOPO.placing) for (const t of traces) if (t.type === "mesh3d") t.hoverinfo = "none";   // clickable while placing
  for (const t of traces) ["x", "y", "z"].forEach((a, k) => { for (const v of t[a] || []) if (Number.isFinite(v)) { if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; } });
  const ext = lo.map((v, k) => Math.max(1e-6, hi[k] - v)), big = Math.max(...ext), asp = ext.map((e) => Math.max(0.06, e / big));
  Plotly.react(p, traces, { margin: { l: 0, r: 0, t: 0, b: 0 }, showlegend: false, paper_bgcolor: WS_C.navy, plot_bgcolor: WS_C.navy, uirevision: want,
    font: { family: S3_FONT, color: "#c9d6ee", size: 11 }, hoverlabel: { bgcolor: "#000e2f", bordercolor: WS_C.orange, font: { family: S3_FONT, color: "#fff", size: 12 } },
    scene: { aspectmode: Number.isFinite(big) ? "manual" : "data", aspectratio: Number.isFinite(big) ? { x: asp[0], y: asp[1], z: asp[2] } : undefined, bgcolor: WS_C.navy, xaxis: ax(inCar ? "x [mm]" : "u [mm]"), yaxis: ax(inCar ? "y [mm]" : "v [mm]"), zaxis: ax(inCar ? "z [mm]" : "w [mm]"), camera: TOPO.cam || far({ eye: { x: 1.05, y: 0.9, z: 0.65 } }), dragmode: "orbit" } },
  { responsive: true, displaylogo: false, displayModeBar: false, scrollZoom: true }).then(() => {
    if (!p._topoCam) { p._topoCam = true; p.on("plotly_relayout", (e) => { if (e["scene.camera"]) TOPO.cam = e["scene.camera"]; }); p.on("plotly_click", topoPlace); }
  });
}
function topoDrawConv() {
  const p = TOPO.conv; if (!p || !p.isConnected || typeof Plotly === "undefined") return;
  const h = TOPO.res ? TOPO.res.out.history.map((x) => ({ it: x.it, c: x.compliance, ch: x.change })) : TOPO.live?.history || [];
  const ax = { color: "#93a4c6", gridcolor: "rgba(147,164,198,.14)", zeroline: false, tickfont: { size: 9 } };
  Plotly.react(p, [{ x: h.map((x) => x.it), y: h.map((x) => x.c), mode: "lines", line: { color: WS_C.orange, width: 2 }, name: "compliance" },
    { x: h.map((x) => x.it), y: h.map((x) => x.ch), mode: "lines", yaxis: "y2", line: { color: TOPO_COL.arrow, width: 1.3, dash: "dot" }, name: "change" }],
  { margin: { l: 36, r: 30, t: 6, b: 24 }, height: 150, showlegend: false, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { family: S3_FONT, color: "#c9d6ee", size: 10 },
    xaxis: Object.assign({ title: { text: "iteration", font: { size: 9 } } }, ax), yaxis: Object.assign({ type: "log" }, ax), yaxis2: Object.assign({ overlaying: "y", side: "right", rangemode: "tozero" }, ax, { gridcolor: "rgba(0,0,0,0)" }) },
  { displayModeBar: false, responsive: true });
}

/* the headline of each step: [title, line under it] */
function topoHead(part, o, P, space_g) {
  const r = TOPO.res, step = TOPO.step || 0;
  if (!part) return ["No loads for this part on this axle.", "Pick another part or the other axle."];
  if (step === 0) { const f = Math.max(0, ...part.cases.flatMap((c) => Object.values(c.loads).map((l) => Math.hypot(...l.F)))); return [`${part.name[0].toUpperCase() + part.name.slice(1)}: ${part.cases.length} load case${part.cases.length === 1 ? "" : "s"}, up to ${fmt(f, 3)} N on a pickup.`, part.notes?.[0] || "The forces the lap puts on the part."]; }
  if (step === 1) return P ? [P.meta.slab ? `A ${fmt(+o.thick, 3)} mm plate around the pickups: ${fmt(space_g, 3)} g of ${P.mat.name}.` : `${o.space === "cad" ? "Your CAD body" : "A box around the pickups"}: ${fmt(space_g, 3)} g of ${P.mat.name}.`,
    `${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm; the part keeps ${fmt(100 * o.volfrac, 3)} % of it (${fmt(o.volfrac * space_g, 3)} g), of which the bosses are ${fmt(P.meta.bossFrac * space_g, 3)} g.`] : ["The design space could not be built.", TOPO.msg || ""];
  if (step === 2) return [o.goal === "light" ? `The lightest ${part.name} at a safety factor of ${fmt(o.sf, 3)}.` : o.goal === "disp" ? `The ${part.name} that moves least in its worst case, ${fmt(100 - 100 * o.volfrac, 3)} % lighter than the space.` : `The stiffest ${part.name}, ${fmt(100 - 100 * o.volfrac, 3)} % lighter than the space.`, `In ${P?.mat?.name || "the material"}${space_g ? `; ${fmt(o.volfrac * space_g, 3)} g to ${o.goal === "light" ? "start from" : "keep"}` : ""}.`];
  if (step === 3) return [`${P?.meta?.elements?.toLocaleString?.() || "?"} elements, smallest member ${P?.meta?.member_mm ? fmt(P.meta.member_mm, 3) + " mm" : fmt(+o.rmin, 3) + " elements"}${+o.umax > 0 ? `, at most ${fmt(+o.umax, 3)} mm of displacement` : ""}${+o.fmin > 0 ? `, a lowest natural frequency over ${fmt(+o.fmin, 3)} Hz` : ""}.`, `${o.extrude ? "One profile through the plate (machined from plate)." : "Any 3-D shape."}${(() => { const t = TOPO.core.mfgNote(o, part); return t ? " " + t[0].toUpperCase() + t.slice(1) + "." : ""; })()}${P?.meta?.symOff?.length ? ` The pickups are not mirror images across ${P.meta.symOff.join(", ")}: mirrored members there carry nothing.` : ""} The bosses round the pickups are kept solid; at most ${o.maxit} iterations.`];
  if (step === 4) return TOPO.run ? [`Optimizing the ${part.name}…`, TOPO.msg] : r ? [`${r.out.converged ? "Converged" : "Done"} in ${r.out.history.length} iterations, ${fmt(r.out.seconds, 3)} s.`, "The raw density field: next, the part as it is machined."] : [`Ready to optimize the ${part.name}.`, TOPO.msg || "Press Optimize: it runs in your browser on several cores, a minute or two at the standard mesh."];
  if (!r) return ["No design yet.", "Optimize the part first (step 5)."];
  if (step === 5) return [`${fmt(r.mass_g, 3)} g of ${r.mat.name}, safety factor ${fmt(r.sf, 3)}.`, `${r.meta.slab && r.meta.extrude ? `A ${fmt(r.meta.slab.hi - r.meta.slab.lo, 3)} mm plate profile: mill or water-jet it.` : "A free 3-D shape: cast or print it, or machine it in 5 axes."} ${r.part.count || 2} on the car; the design space was ${fmt(r.space_g, 4)} g.`];
  return [`${r.part.count || 2} × ${fmt(r.mass_g, 3)} g into the car.`, "Type the mass of the part it replaces; the difference goes into the car's mass."];
}

V("topology", "topo_run", "Topology studio", "Pick the part, its design space and material, optimize it in your browser, and take the machine-ready part (STL) and its mass into the car.", (b) => withTopo(b, () => {
  const C = TOPO.core, car = S.car, part = topoPart(), mats = C.matsOf(TOPO.loads[car]), o = C.optFor(TOPO.opt, part, mats), busy = !!TOPO.run, r = TOPO.res, step = (TOPO.step = TOPO.step || 0);
  let P = null; try { P = topoProblem(); } catch (e) { /* shown in the headline */ }
  const space_g = P ? P.meta.elements * (P.meta.grid.h_mm / 1e3) ** 3 * P.mat.rho * 1e3 : null;
  const head = el("div", { class: "stu-head" }, el("span", { class: "stu-tag" }, `CT-17 ${car.toUpperCase()} · TOPOLOGY`),
    el("span", { class: "stu-view" }, TOPO_STEPS[step].name.toUpperCase() + (part ? " · " + part.name.toUpperCase() : "")),
    el("span"), el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
  const steps = el("div", { class: "stu-steps", style: `grid-template-columns:repeat(${TOPO_STEPS.length},1fr)` }, ...TOPO_STEPS.map((s, i) => el("button", { class: (i === step ? "on " : "") + (i < step ? "done" : ""), onclick: () => tGo(i) }, el("i", {}), el("span", {}, `${i + 1} · ${s.name}`))));
  const [h, sub] = topoHead(part, o, P, space_g);
  const title = el("div", { class: "stu-title" }, el("h2", {}, h), el("p", { class: step === 4 ? "topo-msg" : "" }, sub));
  TOPO.shape = el("div", { class: "stu-canvas stu-3d", style: "min-height:clamp(320px, 75vw, 520px)" });
  const side = el("div", { class: "stu-side" });
  b.append(el("section", { class: "panel bp stu eng s3 topo-studio" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
    head, steps, title, el("div", { class: "stu-body" }, el("div", { class: "stu-stage" }, TOPO.shape,
      el("div", { class: "topo-frame", role: "group", "aria-label": "Axes of the view" },
        el("button", { class: o.view?.car ? "" : "on", title: "The part square and centred in its own axes (u, v, w; w along the pin / through the plate), (0, 0, 0) at the middle of its pickups", onclick: () => { TOPO.opt.view = Object.assign({}, TOPO.opt.view, { car: false }); TOPO.save(); render(); } }, "Part axes"),
        el("button", { class: o.view?.car ? "on" : "", title: "Where the part sits on the car: car axes, with the car's origin (0, 0, 0)", onclick: () => { TOPO.opt.view = Object.assign({}, TOPO.opt.view, { car: true }); TOPO.save(); render(); } }, "Car axes (0, 0, 0)"))), side), el("div", { class: "stu-foot" }, TOPO_STEPS[step].foot)));
  const next = step < TOPO_STEPS.length - 1 ? el("button", { class: "btn small primary", disabled: (step >= 4 && !r) || null, onclick: () => tGo(step + 1) }, `Next: ${TOPO_STEPS[step + 1].name.toLowerCase()} →`) : null;
  const kids = [];
  if (step === 0) {
    kids.push(el("h4", {}, "The part"), stuRow("Part", tSel(C.PARTS, o.part, (v) => topoSet("part", v), "Part")),
      o.part !== "custom" ? stuRow("Axle", tSel({ front: "Front", rear: "Rear" }, o.axle, (v) => topoSet("axle", v), "Axle")) : null);
    if (part) kids.push(el("h4", {}, "Load case shown"), el("div", { class: "stu-subs" }, ...part.cases.map((c, i) => el("button", { class: i === Math.min(o.showCase || 0, part.cases.length - 1) ? "on" : "", title: c.why || "", onclick: () => { TOPO.opt.showCase = i; TOPO.save(); render(); } }, c.name))));
    if (o.part !== "custom") kids.push(el("h4", {}, "Loads"), el("p", { class: "stu-note" }, TOPO.loadsFrom[car] === "inputs" ? "From the lap with your inputs." : "From the baseline car's lap (pre-computed). Which cases are used, and the pickups' roles: the Load cases card below."),
      el("div", { class: "stu-btns", style: "margin-top:6px" }, el("button", { class: "btn small ghost-light", disabled: busy || null, onclick: (e) => topoLoadsFromInputs(e.target) }, "Loads from my inputs"),
        TOPO.loadsFrom[car] === "inputs" ? el("button", { class: "btn small ghost-light", onclick: () => { delete TOPO.loads[car]; render(); } }, "Back to the baseline") : null));
    else kids.push(el("p", { class: "stu-note" }, "A custom part: type its pickups, forces and moments in the Load cases card below."));
    if (part) {
      kids.push(el("h4", {}, "Click the view to add"), el("div", { class: "stu-subs" }, ...[["support", "Fixture"], ["load", "Force"], ["keep", "Keep solid"], ["empty", "Keep empty"]].map(([k, l]) =>
        el("button", { class: TOPO.placing === k ? "on" : "", title: `Then click the part or its design space in the view: a ${l.toLowerCase()} there`, onclick: () => { TOPO.placing = TOPO.placing === k ? null : k; render(); } }, l))),
        el("p", { class: "stu-note" }, TOPO.placing ? "Click a surface in the view (the nearest point of its mesh): one point a click, then pick the chip again for the next. A force pushes toward the middle of the pickups: type its components below." : "Fixtures and forces of your own, besides the lap's pickups; regions kept solid or empty (Constraints & controls lists them)."));
      const X = o.part === "custom" ? [] : C.extrasOf(TOPO.opt, part), put = () => { TOPO.save(); render(); };
      for (const x of X) kids.push(el("div", { class: "stu-region" },
        el("div", { class: "stu-subs" }, el("button", { class: "on", style: "pointer-events:none" }, x.name), el("button", { class: x.role === "support" ? "on" : "", onclick: () => { x.role = "support"; put(); } }, "Held"), el("button", { class: x.role === "load" ? "on" : "", onclick: () => { x.role = "load"; x.F = x.F || [0, 0, -1000]; x.M = x.M || [0, 0, 0]; put(); } }, "Loaded"),
          x.role === "load" ? el("button", { class: x.own ? "on" : "", title: "A load case of its own, or added to every lap case", onclick: () => { x.own = !x.own; put(); } }, x.own ? "Own case" : "Every case") : null,
          el("button", { title: "Remove", onclick: () => { TOPO.opt.extra.splice(TOPO.opt.extra.indexOf(x), 1); put(); } }, "✕")),
        ...[0, 1, 2].map((k) => stuRow(`At ${"xyz"[k]}`, tNum(x.p_mm[k], (v) => { x.p_mm[k] = v; put(); }, { step: 1 }), "mm")),
        ...(x.role === "load" ? [0, 1, 2].map((k) => stuRow(`F${"xyz"[k]}`, tNum(x.F[k], (v) => { x.F[k] = v; put(); }, { step: 10 }), "N")) : [])));
    }
  } else if (step === 1) {
    const fileIn = el("input", { type: "file", accept: ".stl,.obj,.sldprt,.sldasm", hidden: true, onchange: () => { const f = fileIn.files[0]; fileIn.value = ""; if (f) topoImport(f); } });
    kids.push(el("h4", {}, "Design space"), el("div", { class: "stu-subs" }, el("button", { class: o.space === "box" ? "on" : "", onclick: () => topoSet("space", "box") }, "Around the pickups"), el("button", { class: o.space === "cad" ? "on" : "", onclick: () => topoSet("space", "cad") }, "My CAD model")));
    if (o.space === "box") kids.push(stuRow("Room around them", tNum(o.pad, (v) => topoSet("pad", v), { min: 0, max: 80, step: 1 }), "mm"),
      stuRow("Plate thickness", tNum(o.thick, (v) => topoSet("thick", Math.max(0, v)), { min: 0, max: 60, step: 0.1 }), "mm"),
      el("p", { class: "stu-note" }, `Pickups in one plane make a plate this thick with the pins' bores through it; 0 for a box. ${part?.design?.plate_mm ? `This part starts at ${part.design.plate_mm} mm.` : ""}`));
    else {
      kids.push(el("div", { class: "stu-btns", style: "margin-top:4px" }, el("button", { class: "btn small primary", onclick: () => fileIn.click() }, TOPO.cad ? "Replace the CAD model…" : "Import STL, OBJ or SolidWorks…"), fileIn));
      if (TOPO.cad) kids.push(stuKv("Model", `${TOPO.cad.name}`), stuRow("Units", tSel({ mm: "mm", m: "m", in: "inch" }, TOPO.cad.units, (v) => { TOPO.cad.units = v; TOPO.opt.place = null; TOPO.save(); render(); }, "Units")),
        el("p", { class: "stu-note" }, C.placeNote(part, TOPO.cad, o)),
        el("div", { class: "stu-btns", style: "margin-top:4px" }, part?.key ? el("button", { class: "btn small ghost-light", title: "Find the body's round holes and turn and move it so they sit on the part's pickups", onclick: () => { Object.assign(TOPO.opt, { place: null, off: [0, 0, 0], mirror: false }); topoPart(); TOPO.save(); render(); } }, "Fit to the pickups by its holes") : null,
          o.part === "custom" ? el("button", { class: "btn small ghost-light", title: "A pickup on each round hole of the body, as it sits: the largest held, the others loaded (type their forces in the Load cases card)", onclick: () => { const P = C.pickupsFromHoles(TOPO.cad, TOPO.opt); if (!P.length) { setStatus("No round holes found in the body", "err"); return; } TOPO.custom.pickups = P; TOPO.save(); render(); } }, "Pickups from its holes") : null),
        ...[0, 1, 2].map((k) => stuRow(`Move ${"xyz"[k]}`, tNum(o.off[k], (v) => { TOPO.opt.off[k] = v; TOPO.save(); render(); }, { step: 1 }), "mm")),
        el("label", { class: "stu-check" }, el("input", { type: "checkbox", checked: !!o.mirror, onchange: (e) => topoSet("mirror", e.target.checked) }), "Mirror (a right-side part)"),
        part ? el("div", { class: "stu-btns", style: "margin-top:4px" }, el("button", { class: "btn small ghost-light", onclick: () => { Object.assign(TOPO.opt, { place: { for: part.key || "custom", none: true }, off: [0, 0, 0] }); TOPO.opt.off = C.centreOffset(part, TOPO.cad, TOPO.opt); TOPO.save(); render(); } }, "Centre on the pickups")) : null);
      else kids.push(el("p", { class: "stu-note" }, "Its round holes are fitted to the part's pickups, so it can be in any axes; with no matching holes, export it from the assembly in car axes (x forward, y left, z up). STEP and IGES open in the Workspace's Topology tab."));
    }
    if (P) kids.push(el("h4", {}, "The space"), stuKv("Elements", P.meta.elements.toLocaleString()), stuKv("Element size", `${fmt(P.meta.grid.h_mm, 3)} mm`), stuKv("Mass if solid", `${fmt(space_g, 4)} g`), stuKv("Bosses", `${fmt(P.meta.bossFrac * space_g, 3)} g`));
  } else if (step === 2) {
    kids.push(el("h4", {}, "Material"),
      stuRow("Material", tSel(Object.fromEntries(Object.entries(mats).map(([k, m]) => [k, `${m.name}`])), o.material, (v) => topoSet("material", v), "Material")),
      el("p", { class: "stu-note" }, `${mats[o.material]?.yield_MPa} MPa, ${mats[o.material]?.rho} kg/m³.` + (C.isComposite(o.material) ? ` A quasi-isotropic laminate (in-plane stiffness, a design allowable), ${mats[o.material]?.resin || ""}: cut it from carbon sheet with the loads in the plate. Use your supplier's values.` : "")),
      C.isComposite(o.material) && typeof resinCtl === "function" ? resinCtl() : null,
      el("h4", {}, "Objective"),
      stuRow("Goal", tSel(C.GOALS, o.goal, (v) => topoSet("goal", v), "Goal")),
      el("p", { class: "stu-note" }, C.GOAL_NOTE[o.goal]));
  } else if (step === 3) {
    const red = Math.round(100 * (1 - o.volfrac)), hm = P?.meta?.grid?.h_mm || 0, memb = +o.member_mm > 0 ? +o.member_mm : 2 * o.rmin * hm;
    kids.push(el("h4", {}, "Constraints"),
      stuRow(o.goal === "light" ? "Start at a reduction of" : "Target mass reduction", tNum(red, (v) => topoSet("volfrac", Math.min(0.9, Math.max(0.02, 1 - v / 100))), { min: 10, max: 98, step: 1 }), space_g ? `% · ${fmt(o.volfrac * space_g, 3)} g` : "%"),
      o.goal === "light" ? stuRow("Safety factor", tNum(o.sf, (v) => topoSet("sf", Math.max(1, v)), { min: 1, max: 10, step: 0.1 }), "on yield") : null,
      stuRow("Largest displacement", tNum(+o.umax || 0, (v) => topoSet("umax", Math.max(0, v)), { min: 0, step: 0.01 }), "mm"),
      stuRow("Lowest frequency", tNum(+o.fmin || 0, (v) => topoSet("fmin", Math.max(0, v)), { min: 0, step: 10 }), "Hz"),
      el("p", { class: "stu-note" }, `Of the design space's ${space_g ? fmt(space_g, 3) + " g" : "mass"}. Displacement 0: no limit; ${o.goal === "light" ? "otherwise the lightest part must keep it in every case." : "otherwise it is checked on the result (Minimize mass keeps it as a limit)."} Frequency 0: no limit; otherwise the part's first mode must stay above it${o.goal === "light" ? "" : " (material is added back if it is under, so the part comes out heavier)"}.`),
      el("h4", {}, "Manufacturing"),
      stuRow("Smallest member", tNum(+(+memb).toFixed(2), (v) => topoSet("member_mm", Math.max(0, v)), { min: 0, step: 0.5 }), "mm"),
      el("p", { class: "stu-note" }, `About the density filter's diameter${hm ? `; at least ${fmt(2.2 * hm, 3)} mm at this mesh` : ""}. Larger: fewer, thicker members.`),
      stuRow("Mesh", tSel(C.RES, o.res, (v) => topoSet("res", +v), "Mesh")),
      stuRow("Made by", tSel({ plate: "Machined from plate", free: "Any 3-D shape" }, o.extrude ? "plate" : "free", (v) => topoSet("extrude", v === "plate"), "Made by")),
      stuRow("Iterations at most", tNum(o.maxit, (v) => topoSet("maxit", Math.max(5, Math.round(v))), { min: 5, max: 300, step: 5 })),
      el("h4", {}, "Symmetry & pull"),
      el("div", { class: "stu-subs" }, ...[0, 1, 2].map((d) => el("button", { class: o.sym?.[d] ? "on" : "", disabled: (d === 2 && o.extrude) || null, title: `Mirror the design across the design space's mid-plane across ${C.AXN[d]}`, onclick: () => { const v = [...(TOPO.opt.sym || [false, false, false])]; v[d] = !v[d]; topoSet("sym", v); } }, `Sym ${C.AXN[d]}`))),
      stuRow("Pull direction", tSel(Object.fromEntries(Object.entries(C.PULLS).filter(([k]) => !(o.extrude && k.startsWith("2:")))), C.pullKey(o.pull), (v) => topoSet("pull", C.pullOf(v)), "Pull direction")),
      el("p", { class: "stu-note" }, o.pull ? `Cast or moulded: no undercuts along ${C.AXN[o.pull.axis]}${o.pull.dir ? `, the tool leaving toward ${o.pull.dir > 0 ? "+" : "−"}${C.AXN[o.pull.axis]}` : ", a parting plane between"}. Not on an axis with a symmetry plane.` : "u, v, w: the part's axes (w through a plate). None: machined or printed."),
      el("h4", {}, "Frozen regions"), el("p", { class: "stu-note" }, `${part ? `${part.pickups.length} boss${part.pickups.length === 1 ? "" : "es"} round the pickups, kept solid. ` : ""}Your own (car axes, mm): green kept solid, red kept empty.`),
      ...C.regionsOf(TOPO.opt, part).map((z) => { const put = () => { TOPO.save(); render(); };
        return el("div", { class: "stu-region" },
          el("div", { class: "stu-subs" }, el("button", { class: z.kind !== "empty" ? "on" : "", onclick: () => { z.kind = "keep"; put(); } }, "Solid"), el("button", { class: z.kind === "empty" ? "on" : "", onclick: () => { z.kind = "empty"; put(); } }, "Empty"),
            el("button", { class: z.shape !== "box" ? "on" : "", onclick: () => { z.shape = "ball"; put(); } }, "Ball"), el("button", { class: z.shape === "box" ? "on" : "", onclick: () => { z.shape = "box"; put(); } }, "Box"),
            el("button", { title: "Remove", onclick: () => { TOPO.opt.frozen.splice(TOPO.opt.frozen.indexOf(z), 1); put(); } }, "✕")),
          ...[0, 1, 2].map((k) => stuRow(`At ${"xyz"[k]}`, tNum(z.c_mm[k], (v) => { z.c_mm[k] = v; put(); }, { step: 1 }), "mm")),
          part ? stuRow("Centre on", tSel(Object.fromEntries([["", "a pickup…"], ...part.pickups.map((q) => [q.name, q.name])]), "", (v) => { const q = part.pickups.find((p) => p.name === v); if (q) { z.c_mm = q.p_mm.map((x) => +(+x).toFixed(2)); put(); } }, "Centre on")) : null,
          ...(z.shape === "box" ? [0, 1, 2].map((k) => stuRow(`Size ${C.AXN[k]}`, tNum(z.size_mm[k], (v) => { z.size_mm[k] = Math.max(0, v); put(); }, { min: 0, step: 1 }), "mm")) : [stuRow("Radius", tNum(z.r_mm, (v) => { z.r_mm = Math.max(0, v); put(); }, { min: 0, step: 1 }), "mm")])); }),
      el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", disabled: !part || null, onclick: () => { TOPO.opt.frozen = [...(TOPO.opt.frozen || []), C.newRegion(part)]; TOPO.save(); render(); } }, "Add a region")));
  } else if (step === 4) {
    kids.push(el("h4", {}, "Run"),
      el("div", { class: "stu-btns" }, busy ? el("button", { class: "btn small primary", onclick: () => TOPO.run?.stop() }, "Stop") : el("button", { class: "btn small primary", disabled: !P || null, onclick: topoRun }, r ? "Optimize again" : "Optimize")),
      el("p", { class: "stu-note topo-msg" }, TOPO.msg));
    if (busy || r) { TOPO.conv = el("div", { style: "margin-top:6px" }); kids.push(el("h4", {}, "Convergence"), TOPO.conv, el("p", { class: "stu-note" }, "Orange: summed compliance (lower is stiffer). Teal: the largest density change.")); }
  } else if (step === 5 && r) {
    kids.push(el("h4", {}, "The part"), stuKv("Mass", `${fmt(r.mass_g, 4)} g`), stuKv("Safety factor", fmt(r.sf, 3)), stuKv("Von Mises p99", `${fmt(Math.max(...r.p99_MPa), 3)} MPa`), r.dmax_mm > 0 ? stuKv("Largest displacement", `${fmt(r.dmax_mm, 3)} mm${r.loose ? " (a mechanism!)" : +o.umax > 0 ? (r.dmax_mm <= +o.umax ? " (within limit)" : " (over the limit)") : ""}`) : null,
      r.f1_Hz ? stuKv("Lowest natural frequency", `${fmt(r.f1_Hz, 3)} Hz${+o.fmin > 0 ? (r.f1_Hz >= +o.fmin ? " (over the limit)" : " (under the limit)") : ""}`) : null,
      r.loose ? el("p", { class: "stu-note", style: "color:#ffb4a8" }, "The part moves as a mechanism: a force its fixtures cannot hold. Hold it at another point (Fixtures & loads), or check your forces.") : null,
      stuKv("Material", r.mat.name), r.meta.slab ? stuKv("Plate", `${fmt(r.meta.slab.hi - r.meta.slab.lo, 3)} mm`) : null, stuKv("On the car", `${r.part.count || 2}`),
      el("h4", {}, "Show"), el("div", { class: "stu-subs" }, el("button", { class: o.colour !== "stress" ? "on" : "", onclick: () => { TOPO.opt.colour = "density"; TOPO.save(); topoDrawShape(); render(); } }, "The part"), el("button", { class: o.colour === "stress" ? "on" : "", onclick: () => { TOPO.opt.colour = "stress"; TOPO.save(); render(); } }, "Stress")),
      !(r.meta.slab && r.meta.extrude) ? el("label", { class: "stu-check" }, el("input", { type: "checkbox", checked: !!o.smooth, onchange: (e) => { TOPO.opt.smooth = e.target.checked; TOPO.save(); topoDrawShape(); } }), "Smooth the surface") : null,
      el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", onclick: topoDrawing, title: "Open the machined part on the Drawings page: every dimension, tolerance and note editable; PDF, DXF, SVG, PNG" }, "Drawing ↗"),
        el("button", { class: "btn small ghost-light", onclick: topoStl, title: "Binary STL, mm, car axes" }, "Export STL")),
      el("p", { class: "stu-note" }, "Linear, static, isotropic: no fatigue or buckling. Check the CAD part (below) before it is cut."), ...topoVerifyUI());
  } else if (step === 6 && r) {
    if (r.part.name === "custom part") kids.push(el("p", { class: "stu-note" }, "A custom part is not one of the car's parts: add its mass change under Chassis & Frame."));
    else {
      const key = "vehicle:mass.mass_no_driver", inp = S.data[S.car].schema.inputs.find((i) => i.key === key), n = r.part.count || 2;
      const old = tNum(r.cad_g ? Math.round(r.cad_g) : "", () => {}, { min: 0, step: 1, placeholder: "g each" }), note = el("p", { class: "stu-note" });
      kids.push(el("h4", {}, "The swap"), stuRow("Current part", old, "g each"), stuKv("New part", `${fmt(r.mass_g, 4)} g each`), stuKv("Car without driver", `${fmt(key in S.overrides[S.car] ? S.overrides[S.car][key] : inp.value, 4)} kg`),
        el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", onclick: () => {
          const g0 = +old.value; if (!(g0 > 0)) { note.textContent = "Type the current part's mass first."; return; }
          const dm = C.massChange_kg(r, g0), ov = S.overrides[S.car], now = key in ov ? ov[key] : inp.value;
          ov[key] = +(now + dm).toFixed(4); render(); pending();
          setStatus(`Car mass ${dm >= 0 ? "+" : ""}${fmt(dm, 3)} kg (${n} × ${r.part.name}). Press Run simulation for the lap times.`, "ok");
        } }, "Put into the car"), el("button", { class: "btn small ghost-light", onclick: () => runSim() }, "Run simulation")), note);
    }
  } else kids.push(el("p", { class: "stu-note" }, "Optimize the part first."), el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", onclick: () => tGo(2) }, "← Optimize")));
  kids.push(el("div", { class: "stu-btns" }, step > 0 ? el("button", { class: "btn small ghost-light", onclick: () => tGo(step - 1) }, "← Back") : null, next,
    step === 0 ? el("a", { href: "workspace.html#topology", target: "_top", class: "stu-note", style: "align-self:center" }, "Open in the Workspace") : null));
  side.append(...kids.filter(Boolean));
  requestAnimationFrame(() => { topoDrawShape(); topoDrawConv(); });
}), { wide: true, first: true });

// ------------------------------------------------------------------ cases, convergence, into the lap
V("topology", "topo_cases", "Load cases from the lap", "The envelope of the corner's contact-patch forces over acceleration, skidpad and autocross (left wheel: x forward, y left, z up) plus a bump case, and the forces they put on the part's pickups. Compliance and stress are of the final shape.", (b) => withTopo(b, () => {
  const o = TOPO.opt, part = topoPart(); if (!part) throw new Error("no loads for this part");
  const ax = o.part !== "custom" ? TOPO.loads[S.car].axles[part.axle || o.axle].cases : [], r = TOPO.res, key = part.key || "custom", on = (o.caseOn = o.caseOn || {})[key] || {};
  const rc = (n) => r && r.part.name === part.name ? r.cases.find((c) => c.name === n) : null;
  b.append(topoTable( el("thead", {}, el("tr", {}, ["use", "load case", "from", "contact patch Fx / Fy / Fz [N]", "forces on the part [N]", "compliance [J]", "von Mises p99 [MPa]"].map((h) => el("th", {}, h)))),
    el("tbody", {}, part.cases.map((c, i) => { const a = c.why ? null : ax.find((z) => z.name === c.name), x = rc(c.name); return el("tr", {},
      el("td", {}, el("input", { type: "checkbox", checked: on[i] !== false, onchange: (e) => { o.caseOn[key] = Object.assign({}, on, { [i]: e.target.checked }); TOPO.save(); render(); } })),
      el("td", {}, c.name), el("td", { class: "muted", title: a?.why || c.why || "" }, a ? (a.event === "design rule" || !a.event ? a.why || "" : `${EVENT_NAMES[a.event] || a.event}, ${fmt(a.s, 3)} m`) : (c.why || "")),
      el("td", { class: "num" }, a ? `${fmt(a.Fx, 3)} / ${fmt(a.Fy, 3)} / ${fmt(a.Fz, 3)}` : ""),
      el("td", {}, Object.entries(c.loads).map(([n, l]) => `${n} ${fmt(Math.hypot(...l.F), 3)}${Math.hypot(...l.M) ? ` (+${fmt(Math.hypot(...l.M), 3)} N·m)` : ""}`).join(", ")),
      el("td", { class: "num" }, x ? fmt(x.compliance, 4) : "–"), el("td", { class: "num" }, x ? fmt(x.p99, 3) : "–")); }))));
  if (o.part !== "custom") b.append(el("details", { style: "margin-top:8px" }, el("summary", {}, "Pickups"), topoTable(
    el("thead", {}, el("tr", {}, ["pickup", "at x / y / z [mm]", "role", "boss radius [mm]"].map((h) => el("th", {}, h)))),
    el("tbody", {}, part.pickups.map((q) => el("tr", {}, el("td", {}, q.name), el("td", { class: "num" }, q.p_mm.map((v) => fmt(v, 4)).join(" / ")),
      el("td", {}, topoSel(TOPO.core.ROLES, q.role, (v) => { o.roles[`${part.key}.${q.name}`] = v; TOPO.save(); render(); })),
      el("td", {}, topoNum(q.boss_mm, (v) => { o.boss[`${part.key}.${q.name}`] = Math.max(1, v); TOPO.save(); render(); }, { min: 1, max: 60, step: 0.5 })))))),
    el("p", { class: "muted", style: "font-size:12.5px" }, "Held pickups are fixed; loaded ones carry each case's force and moment; every boss is kept solid. Bolt holes are not cut: drill them in CAD.")));
  if (o.part === "custom") b.append(topoCustom());
}), { wide: true });
function topoCustom() {
  const P = TOPO.custom.pickups, put = () => { TOPO.save(); render(); };
  const n3 = (arr, step) => [0, 1, 2].map((k) => topoNum(arr[k], (v) => { arr[k] = v; put(); }, { step, style: "width:70px" }));
  return el("div", {}, el("h4", {}, "Custom part: its pickups (car axes, mm; forces N, moments N·m)"),
    topoTable( el("thead", {}, el("tr", {}, ["name", "role", "at x / y / z [mm]", "boss r [mm]", "F x / y / z [N]", "M x / y / z [N·m]", ""].map((h) => el("th", {}, h)))),
      el("tbody", {}, P.map((p, i) => el("tr", {},
        el("td", {}, el("input", { type: "text", value: p.name, style: "width:110px", onchange: (e) => { p.name = e.target.value || `pickup ${i + 1}`; put(); } })),
        el("td", {}, topoSel(TOPO.core.ROLES, p.role, (v) => { p.role = v; if (v === "load") { p.F = p.F || [0, 0, -1000]; p.M = p.M || [0, 0, 0]; } put(); })),
        el("td", {}, ...n3(p.p_mm, 1)), el("td", {}, topoNum(p.boss_mm, (v) => { p.boss_mm = Math.max(1, v); put(); }, { min: 1, step: 0.5, style: "width:60px" })),
        el("td", {}, p.role === "load" ? n3(p.F, 10) : ""), el("td", {}, p.role === "load" ? n3(p.M, 1) : ""),
        el("td", {}, el("button", { class: "btn small", onclick: () => { P.splice(i, 1); put(); } }, "Remove")))))),
    el("button", { class: "btn small", onclick: () => { P.push({ name: `pickup ${P.length + 1}`, p_mm: [0, 0, 0], boss_mm: 8, role: "support" }); put(); } }, "Add a pickup"));
}

V("topology", "topo_about", "What the model is", "", (b) => withTopo(b, () => {
  const part = topoPart();
  b.append(el("div", { class: "prose", html: `
<ul>
<li><b>Loads</b>: the lap solver gives every wheel's vertical load along every lap; lateral and longitudinal forces are split from m·a<sub>y</sub> and m·a<sub>x</sub> (yaw balance, brake bias, rear-wheel drive, wheel load within an axle). The load cases are the envelope (peak wheel load, hardest cornering, braking, combined) plus a bump case. Each is carried through the corner's six links at ride height to the part's pickups as 3-D forces and moments.</li>
<li><b>Design space</b>: your CAD body voxelised (the part as it is, or the room it may fill), or a box along the part's own axes around its pickups. A CAD body is fitted to the pickups by its own round holes (turned, moved, mirrored if need be), and each matched pickup's boss, support or load sits on that bore. Every pickup's boss is kept solid; held pickups are fixed.</li>
<li><b>Optimizer</b>: SIMP (penalty 3) on 8-node hexahedra with incompatible modes (they bend without the stiffening of a plain brick, so a member two or three elements thick is within a few per cent of beam theory), stresses taken at the element corners and averaged at the nodes, a density filter (the smallest member), optimality-criteria updates, conjugate-gradient solves in parallel Web Workers. "Stiffest" minimises the summed compliance for the material kept; "lightest" settles the shape, checks the 99th-percentile von Mises stress against the safety factor and removes material until the next step would fail it.</li>
<li><b>Limits</b>: linear, static, isotropic; no fatigue, buckling or machining constraints. Use the STL as the start for the CAD part and check that in FEA before machining. The same optimizer is the Workspace's Topology tab, with a 3-D view and STEP / IGES import.</li>
</ul>` }));
  if (part?.notes?.length) b.append(el("ul", { class: "prose muted", style: "font-size:12.5px" }, part.notes.map((n) => el("li", {}, n))));
}), { wide: true, off: true });
