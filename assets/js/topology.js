/* Topology Optimization page: the same 3-D optimizer as the workspace's Topology tab (assets/ws/topology3d.js), on
   the site. Both run assets/ws/topo/core.js: a part (rocker, upright, wishbones, or a custom bracket from your own
   pickups) in a design space (a box around its pickups, or your own CAD body), its load cases from the lap
   (assets/data/topology3d_<car>.json, or the bridge's topology_loads() with the inputs as they stand), 3-D SIMP on a
   voxel grid in Web Workers (stiffest for the material kept, or lightest that keeps a safety factor on yield), the
   surface, its stress, STL export, and the new part's mass put into the car.
   Loaded after app.js; uses its helpers (V, plot, plotDiv, line, el, fmt, table, call, setStatus, render, pending, runSim).
   The settings are shared with the workspace tab (localStorage ws.topo.opt / ws.topo.custom). */
"use strict";

PAGES.splice(PAGES.findIndex((p) => p.id === "chassis") + 1, 0,
  { id: "topology", label: "Topology Optimization", intro: "Topology optimization takes a 3-D design space (your CAD model of the part, or a box around its pickups), works out how the lap's forces act on it, and removes the material that is not needed: the stiffest part for the material kept, or the lightest part that keeps a safety factor. The new part's mass then goes back into the car." });

const TOPO = {
  core: null, loads: {}, loadsFrom: {}, cad: null, run: null, prob: null, res: null, live: null, msg: "", busy: false, err: "",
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
const topoPart = () => TOPO.core.partOf(TOPO.loads[S.car], TOPO.opt, TOPO.custom, S.car);
const topoProblem = () => TOPO.core.makeProblem(TOPO.loads[S.car], TOPO.opt, TOPO.custom, TOPO.cad, S.car);
const topoSet = (k, v) => { TOPO.opt[k] = v; TOPO.save(); render(); };
const topoMsg = () => document.querySelectorAll(".topo-msg").forEach((m) => { m.textContent = TOPO.msg; });

async function topoRun() {
  if (TOPO.run) return;
  const C = TOPO.core;
  let P;
  try { P = topoProblem(); } catch (e) { TOPO.msg = e.message; setStatus("Topology: " + e.message, "err"); render(); return; }
  TOPO.prob = P; TOPO.res = null; TOPO.live = { history: [] };
  TOPO.msg = `${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm, ${P.meta.cases.length} load case(s)…`;
  let last = 0;
  const run = (TOPO.run = new C.TopoRun(P.spec, { maxit: +TOPO.opt.maxit || 200, tol: 0.01, goal: C.goalOf(TOPO.opt, P.mat) }, (r) => {
    TOPO.live = { it: r.it, xPhys: Float32Array.from(r.xPhys), history: [...TOPO.live.history, { it: r.it, c: r.compliance, ch: r.change, v: r.volume }] };
    TOPO.msg = r.note ? `Iteration ${r.it}: ${r.note}` : `Iteration ${r.it}: compliance ${fmt(r.compliance, 4)} J, volume fraction ${(r.volfrac ?? r.volume).toFixed(3)}, density change ${r.change.toFixed(3)}${r.grey != null ? `, grey ${(100 * r.grey).toFixed(0)} %` : ""}, ${r.seconds.toFixed(1)} s`;
    topoMsg();
    if (performance.now() - last > 1500) { last = performance.now(); topoDrawShape(); topoDrawConv(); }
  }));
  setStatus(`Topology: optimizing the ${P.part.name} on ${run.nw} worker(s)…`, "busy");
  render();
  try {
    const out = await run.start();
    TOPO.res = C.summarise(P, out);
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
    const { tris, n, units } = C.trianglesOf(C.readSimpleMesh(f.name, await f.arrayBuffer()));
    TOPO.cad = { name: f.name, tris, n, units };
    TOPO.opt.space = "cad"; TOPO.save();
    const part = topoPart(); if (part) TOPO.opt.off = C.centreOffset(part, TOPO.cad, TOPO.opt);
    TOPO.save(); setStatus(`${f.name} is the design space (${n.toLocaleString()} triangles, read as ${units}, centred on the pickups)`, "ok");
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

// ------------------------------------------------------------------ setup
const topoRow = (label, ctl, note, title) => el("label", { class: "ctl", title: title || note || "", style: "display:inline-flex;gap:6px;align-items:center;margin:0 14px 8px 0" }, label, ctl);
const topoSel = (opts, v, on) => el("select", { onchange: (e) => on(e.target.value) }, Object.entries(opts).map(([k, l]) => el("option", { value: k, selected: String(k) === String(v) }, l)));
const topoTable = (...kids) => el("div", { class: "tablewrap" }, el("table", {}, ...kids));
const topoNum = (v, on, a = {}) => el("input", Object.assign({ type: "number", value: v, style: "width:80px", onchange: (e) => on(+e.target.value) }, a));

V("topology", "topo_run", "Optimize a part", "Pick the part and its design space, then optimize. The loads come from acceleration, skidpad and autocross; the design runs in your browser on several cores at once.", (b) => withTopo(b, () => {
  const C = TOPO.core, o = TOPO.opt, car = S.car, part = topoPart(), mats = TOPO.loads[car].materials || C.DEFAULT_MATS, busy = !!TOPO.run;
  const fileIn = el("input", { type: "file", accept: ".stl,.obj", hidden: true, onchange: () => { const f = fileIn.files[0]; fileIn.value = ""; if (f) topoImport(f); } });
  const space = (() => { try { const P = topoProblem(); return P.meta.elements * (P.meta.grid.h_mm / 1e3) ** 3 * P.mat.rho * 1e3; } catch (e) { return null; } })();
  b.append(el("div", {},
    topoRow("Part", topoSel(C.PARTS, o.part, (v) => topoSet("part", v))),
    o.part !== "custom" ? topoRow("Axle", topoSel({ front: "Front", rear: "Rear" }, o.axle, (v) => topoSet("axle", v))) : null,
    topoRow("Material", topoSel(Object.fromEntries(Object.entries(mats).map(([k, m]) => [k, `${m.name} (${m.yield_MPa} MPa)`])), o.material, (v) => topoSet("material", v))),
    topoRow("Goal", topoSel({ stiff: "Stiffest for the material kept", light: "Lightest that keeps a safety factor" }, o.goal, (v) => topoSet("goal", v))),
    o.goal === "light" ? topoRow("Safety factor", topoNum(o.sf, (v) => topoSet("sf", Math.max(1, v)), { min: 1, max: 10, step: 0.1 }), "On yield, 99th-percentile von Mises stress of the worst load case") : null,
    topoRow(o.goal === "light" ? "Start from" : "Material kept", topoNum(o.volfrac, (v) => topoSet("volfrac", Math.min(0.9, Math.max(0.02, v))), { min: 0.02, max: 0.9, step: 0.01 }),
      `Volume fraction: the share of the design space the part fills${space ? ` (the space is ${fmt(space, 3)} g, so ${fmt(o.volfrac * space, 3)} g)` : ""}`),
    topoRow("Mesh", topoSel(C.RES, o.res, (v) => topoSet("res", +v))),
    topoRow("Made by", topoSel(C.MAKE, o.extrude ? "plate" : "free", (v) => topoSet("extrude", v === "plate")), C.MAKE_NOTE),
    topoRow("Smallest member", topoNum(o.rmin, (v) => topoSet("rmin", Math.max(1.1, v)), { min: 1.1, max: 4, step: 0.1 }), "Density filter radius in elements: larger gives fewer, thicker members"),
    topoRow("Iterations at most", topoNum(o.maxit, (v) => topoSet("maxit", Math.max(5, Math.round(v))), { min: 5, max: 300, step: 5 }))));
  // design space
  b.append(el("div", { class: "ctl", style: "margin:2px 0 8px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center" },
    el("b", {}, "Design space:"),
    el("label", {}, el("input", { type: "radio", name: "topo-space", checked: o.space === "cad", onchange: () => topoSet("space", "cad") }), " my 3-D CAD model"),
    el("label", {}, el("input", { type: "radio", name: "topo-space", checked: o.space === "box", onchange: () => topoSet("space", "box") }), " a box around the pickups"),
    o.space === "box" ? topoRow("room around them [mm]", topoNum(o.pad, (v) => topoSet("pad", v), { min: 0, max: 80, step: 1 })) : null,
    o.space === "box" ? topoRow("plate thickness [mm]", topoNum(o.thick, (v) => topoSet("thick", Math.max(0, v)), { min: 0, max: 60, step: 0.1 }), "A flat part (a rocker) is designed in a plate this thick with the pins' bores through it; 0 for a box.") : null,
    o.space === "cad" ? el("span", {}, el("button", { class: "btn small", onclick: () => fileIn.click() }, TOPO.cad ? "Replace the CAD model…" : "Import the CAD model (STL, OBJ)…"), fileIn) : null,
    o.space === "cad" && TOPO.cad ? el("span", { class: "muted" }, `${TOPO.cad.name}, ${TOPO.cad.n.toLocaleString()} triangles`) : null,
    o.space === "cad" && TOPO.cad ? topoRow("units", topoSel({ mm: "mm", m: "m", in: "inch" }, TOPO.cad.units, (v) => { TOPO.cad.units = v; render(); })) : null,
    o.space === "cad" && TOPO.cad ? el("span", { style: "display:inline-flex;gap:4px;align-items:center" }, "move [mm]", ...[0, 1, 2].map((k) => topoNum(o.off[k], (v) => { o.off[k] = v; TOPO.save(); render(); }, { step: 1, style: "width:64px", "aria-label": "offset " + "xyz"[k] }))) : null,
    o.space === "cad" && TOPO.cad && part ? el("button", { class: "btn small", onclick: () => { o.off = C.centreOffset(part, TOPO.cad, o); TOPO.save(); render(); } }, "Centre on the pickups") : null,
    o.space === "cad" && TOPO.cad ? el("label", {}, el("input", { type: "checkbox", checked: !!o.mirror, onchange: (e) => topoSet("mirror", e.target.checked) }), " mirror (a right-side part)") : null));
  if (o.space === "cad" && !TOPO.cad) b.append(el("p", { class: "muted", style: "font-size:12.5px;margin:0 0 8px" }, "Export the part (or the room it may fill) from the assembly as STL or OBJ, so it sits in car axes: x forward, y left, z up, from the hard-point file's origin. STEP and IGES open in the Workspace's Topology tab. Pickups outside the model are kept as bosses."));
  // loads
  if (o.part !== "custom") b.append(el("div", { class: "ctl", style: "margin:0 0 8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
    el("span", { class: "muted" }, TOPO.loadsFrom[car] === "inputs" ? "Loads from the lap with your inputs." : "Loads from the baseline car's lap (pre-computed)."),
    el("button", { class: "btn small", disabled: busy, title: "Run the events with the inputs as they stand and take the part loads from that lap", onclick: (e) => topoLoadsFromInputs(e.target) }, "Loads from my inputs"),
    TOPO.loadsFrom[car] === "inputs" ? el("button", { class: "btn small", onclick: () => { delete TOPO.loads[car]; render(); } }, "Back to the baseline") : null));
  b.append(el("div", { class: "ctl", style: "margin-top:4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap" },
    busy ? el("button", { class: "btn", onclick: () => TOPO.run?.stop() }, "Stop") : el("button", { class: "btn navy", disabled: !part, onclick: topoRun }, "Optimize"),
    el("span", { class: "muted topo-msg" }, TOPO.msg),
    el("span", { style: "flex:1" }),
    el("a", { href: "workspace.html#topology", target: "_top", class: "muted", style: "font-size:12.5px" }, "Open in the Workspace (3-D view, STEP / IGES)")));
  const r = TOPO.res;
  if (!r) { if (!busy) b.append(el("p", { class: "muted" }, part ? `No design yet: press Optimize. ${part.name}, ${part.cases.length} load case(s); ${part.notes?.[0] || ""}` : "No loads for this part on this axle.")); return; }
  const kpi = (label, value, note) => el("div", { class: "kpi" }, el("div", { class: "k" }, label), el("div", { class: "v" }, value), note ? el("div", { class: "d" }, note) : null);
  b.append(el("div", { class: "kpis", style: "margin-top:8px" },
    kpi("Optimized part", `${fmt(r.mass_g, 4)} g`, `design space ${fmt(r.space_g, 4)} g` + (r.cad_g ? `, CAD body ${fmt(r.cad_g, 4)} g` : "")),
    kpi("Safety factor", fmt(r.sf, 3), `on yield (${r.mat.yield_MPa} MPa), 99th-percentile von Mises ${fmt(Math.max(...r.p99_MPa), 3)} MPa`),
    kpi("Mesh", `${r.meta.elements.toLocaleString()} elements`, `${fmt(r.meta.grid.h_mm, 3)} mm, ${r.out.history.length} iterations${r.out.converged ? "" : r.out.stopped ? " (stopped)" : " (limit)"}`),
    kpi("Material", r.mat.name, `${r.part.count || 2} on the car`)));
}), { wide: true, first: true });

// ------------------------------------------------------------------ the shape in 3-D
function topoTraces() {
  const C = TOPO.core, o = TOPO.opt, tr = [];
  let P = TOPO.res ? { meta: TOPO.res.meta, part: TOPO.res.part } : TOPO.run ? TOPO.prob : null;
  if (!P) { try { P = topoProblem(); } catch (e) { P = null; } }
  const part = P?.part || topoPart();
  const mesh3d = (m, extra) => { const p = m.positions, I = m.index, x = [], y = [], z = [], i = [], j = [], k = []; for (let a = 0; a < p.length; a += 3) { x.push(p[a]); y.push(p[a + 1]); z.push(p[a + 2]); } if (I) for (let a = 0; a < I.length; a += 3) { i.push(I[a]); j.push(I[a + 1]); k.push(I[a + 2]); } else for (let a = 0; a < x.length; a += 3) { i.push(a); j.push(a + 1); k.push(a + 2); } return Object.assign({ type: "mesh3d", x, y, z, i, j, k, hoverinfo: "skip", flatshading: false, lighting: { ambient: 0.55, diffuse: 0.8, specular: 0.15, roughness: 0.6 }, lightposition: { x: 1e4, y: 2e4, z: 3e4 } }, extra); };
  // design space: a ghost of the voxels (or the CAD body)
  if (P?.meta && o.view?.space !== false) {
    const val = new Float32Array(P.meta.grid.nx * P.meta.grid.ny * P.meta.grid.nz), m = (TOPO.res ? null : P.spec?.mask);
    if (m) for (let e = 0; e < val.length; e++) val[e] = m[e] ? 1 : 0; else TOPO.res?.out.act.forEach((e) => { val[e] = 1; });
    tr.push(mesh3d(C.isoSurface(P.meta.grid, P.meta.frame, val, 0.5), { color: "#2a78d6", opacity: 0.08, name: "design space" }));
  }
  // the design: live, or the result
  let val = null, scal = null;
  if (TOPO.res) { val = TOPO.res.val; if (o.colour === "stress") scal = TOPO.res.vm; }
  else if (TOPO.run && TOPO.live?.xPhys && TOPO.prob) val = C.gridValues(TOPO.prob, TOPO.live.xPhys);
  if (val) {
    const m = TOPO.res ? C.partMesh(TOPO.res, o, scal) : C.isoSurface(P.meta.grid, P.meta.frame, val, +o.iso || 0.5, scal);
    if (m.index.length) tr.push(mesh3d(m, scal ? { intensity: Array.from(m.scalar), colorscale: "Viridis", cmin: 0, cmax: TOPO.res.mat.yield_MPa / Math.max(1, +o.sf || 2), colorbar: { thickness: 10, len: 0.7, title: { text: "MPa", side: "right" } }, hovertemplate: "%{intensity:.3g} MPa<extra></extra>", hoverinfo: undefined } : { color: "#0B2152", opacity: 1, name: "part" }));
  }
  if (part) {
    const col = { support: "#c0392b", load: "#eb6834", boss: "#8a9099", off: "#cccccc" }, pk = part.pickups;
    tr.push({ type: "scatter3d", mode: "markers+text", x: pk.map((q) => q.p_mm[0]), y: pk.map((q) => q.p_mm[1]), z: pk.map((q) => q.p_mm[2]), text: pk.map((q) => q.name), textposition: "top center", textfont: { size: 10, color: "#47526a" },
      marker: { size: 5, color: pk.map((q) => col[q.role] || "#888"), line: { color: "#fff", width: 1 } }, hovertemplate: pk.map((q) => `${q.name}: ${C.ROLES[q.role]}, boss ${fmt(q.boss_mm, 3)} mm<extra></extra>`) });
    const c = part.cases[Math.min(o.showCase || 0, part.cases.length - 1)];
    if (c && o.view?.arrows !== false) {
      const xs = pk.map((q) => q.p_mm), span = Math.max(30, ...[0, 1, 2].map((k) => Math.max(...xs.map((p) => p[k])) - Math.min(...xs.map((p) => p[k]))));
      const fmax = Math.max(1, ...part.cases.flatMap((x) => Object.values(x.loads).map((l) => Math.hypot(...l.F))));
      const lx = [], ly = [], lz = [], cx = [], cy = [], cz = [], txt = [];
      for (const [n, l] of Object.entries(c.loads)) {
        const q = pk.find((z) => z.name === n), F = l.F, f = Math.hypot(...F); if (!q || !f) continue;
        const s = 0.45 * span / fmax, t = q.p_mm.map((v, k) => v + F[k] * s);
        lx.push(q.p_mm[0], t[0], null); ly.push(q.p_mm[1], t[1], null); lz.push(q.p_mm[2], t[2], null);
        cx.push(t[0]); cy.push(t[1]); cz.push(t[2]); txt.push(`${n}: ${fmt(f, 3)} N`);
      }
      if (lx.length) {
        tr.push({ type: "scatter3d", mode: "lines", x: lx, y: ly, z: lz, line: { color: "#2a78d6", width: 5 }, hoverinfo: "skip" });
        tr.push({ type: "scatter3d", mode: "markers", x: cx, y: cy, z: cz, marker: { size: 5, symbol: "diamond", color: "#2a78d6" }, text: txt, hovertemplate: "%{text}<extra></extra>" });
      }
    }
  }
  if (o.space === "cad" && TOPO.cad && !TOPO.res) tr.push(mesh3d({ positions: C.cadTris(TOPO.cad, o), index: null }, { color: "#9aa7bd", opacity: 0.18, name: "CAD" }));
  return tr;
}
function topoDrawShape() {
  const p = TOPO.shape; if (!p || !p.isConnected || typeof Plotly === "undefined") return;
  const cam = p._fullLayout?.scene?.camera;
  Plotly.react(p, topoTraces(), { margin: { l: 0, r: 0, t: 0, b: 0 }, showlegend: false, paper_bgcolor: "#fff", uirevision: "topo",
    scene: { aspectmode: "data", xaxis: { title: "x [mm]" }, yaxis: { title: "y [mm]" }, zaxis: { title: "z [mm]" }, camera: cam || { eye: { x: 1.4, y: 1.2, z: 0.9 } } } },
  { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["resetCameraLastSave3d"] });
}
V("topology", "topo_design", "The part in 3-D", "Drag to turn it, scroll to zoom. Faint blue: the design space. Red: held pickups, orange: loaded, grey: kept solid. Blue arrows: the forces of the shown load case.", (b) => withTopo(b, () => {
  const o = TOPO.opt, part = topoPart();
  b.append(el("div", { class: "ctl", style: "display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:6px" },
    part ? topoRow("Load case shown", topoSel(Object.fromEntries(part.cases.map((c, i) => [i, c.name])), o.showCase || 0, (v) => { o.showCase = +v; TOPO.save(); topoDrawShape(); })) : null,
    TOPO.res ? topoRow("Colour", topoSel({ density: "the part", stress: "von Mises stress" }, o.colour, (v) => { o.colour = v; TOPO.save(); topoDrawShape(); })) : null,
    TOPO.res ? topoRow("Surface at density", el("input", { type: "range", min: 0.2, max: 0.8, step: 0.05, value: o.iso || 0.5, oninput: (e) => { o.iso = +e.target.value; topoDrawShape(); }, onchange: () => TOPO.save() })) : null,
    TOPO.res ? el("label", {}, el("input", { type: "checkbox", checked: !!o.smooth, onchange: (e) => { o.smooth = e.target.checked; TOPO.save(); topoDrawShape(); } }), " smooth") : null,
    TOPO.res ? el("button", { class: "btn small", onclick: topoStl, title: "The smoothed surface as a binary STL, mm, car axes: import it into CAD as the start of the new part" }, "Export STL") : null));
  TOPO.shape = el("div", { class: "plot", style: "height:560px" });
  b.append(TOPO.shape);
  requestAnimationFrame(topoDrawShape);
}), { wide: true });

// ------------------------------------------------------------------ cases, convergence, into the lap
V("topology", "topo_cases", "Load cases from the lap", "The envelope of the corner's contact-patch forces over acceleration, skidpad and autocross (left wheel: x forward, y left, z up) plus a bump case, and the forces they put on the part's pickups. Compliance and stress are of the final shape.", (b) => withTopo(b, () => {
  const o = TOPO.opt, part = topoPart(); if (!part) throw new Error("no loads for this part");
  const ax = o.part !== "custom" ? TOPO.loads[S.car].axles[o.axle].cases : [], r = TOPO.res, key = part.key || "custom", on = (o.caseOn = o.caseOn || {})[key] || {};
  const rc = (n) => r && r.part.name === part.name ? r.cases.find((c) => c.name === n) : null;
  b.append(topoTable( el("thead", {}, el("tr", {}, ["use", "load case", "from", "contact patch Fx / Fy / Fz [N]", "forces on the part [N]", "compliance [J]", "von Mises p99 [MPa]"].map((h) => el("th", {}, h)))),
    el("tbody", {}, part.cases.map((c, i) => { const a = ax[i], x = rc(c.name); return el("tr", {},
      el("td", {}, el("input", { type: "checkbox", checked: on[i] !== false, onchange: (e) => { o.caseOn[key] = Object.assign({}, on, { [i]: e.target.checked }); TOPO.save(); render(); } })),
      el("td", {}, c.name), el("td", { class: "muted", title: a?.why || "" }, a ? (a.event === "design rule" || !a.event ? a.why || "" : `${EVENT_NAMES[a.event] || a.event}, ${fmt(a.s, 3)} m`) : ""),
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

function topoDrawConv() {
  const p = TOPO.conv; if (!p || !p.isConnected) return;
  const h = TOPO.res ? TOPO.res.out.history.map((x) => ({ it: x.it, c: x.compliance, ch: x.change })) : TOPO.live?.history || [];
  plot(p, [line(h.map((x) => x.it), h.map((x) => x.c), "compliance [J]"), line(h.map((x) => x.it), h.map((x) => x.ch), "largest density change", { yaxis: "y2", line: { width: 1.4, dash: "dot" } })],
    { xaxis: { title: "iteration" }, yaxis: { title: "compliance [J]", type: "log" }, yaxis2: { title: "change", overlaying: "y", side: "right", rangemode: "tozero" } });
}
V("topology", "topo_conv", "Convergence", "Summed compliance of the load cases (lower is stiffer) and the largest density change, at each iteration.", (b) => withTopo(b, () => {
  if (!TOPO.res && !TOPO.run) throw new Error("no design yet: press Optimize");
  TOPO.conv = plotDiv(); b.append(TOPO.conv); topoDrawConv();
}));

V("topology", "topo_lap", "Into the lap", "The car with the new part: type the current part's mass, put the change into the car, and run the simulation for what it does to the events.", (b) => withTopo(b, () => {
  const r = TOPO.res; if (!r) throw new Error("no design yet: press Optimize");
  if (r.part.name === "custom part") throw new Error("a custom part is not one of the car's parts: add its mass change under Chassis & Frame");
  const key = "vehicle:mass.mass_no_driver", inp = S.data[S.car].schema.inputs.find((i) => i.key === key), n = r.part.count || 2;
  const old = el("input", { type: "number", min: 0, step: 1, value: r.cad_g ? Math.round(r.cad_g) : "", placeholder: "g each", style: "width:90px" });
  const msg = el("span", { class: "muted" });
  b.append(el("div", { class: "ctl", style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" }, "Current part", old, "g each →", el("b", {}, `${fmt(r.mass_g, 4)} g`),
    el("button", { class: "btn navy", onclick: () => {
      const g0 = +old.value; if (!(g0 > 0)) { msg.textContent = "Type the current part's mass first."; return; }
      const dm = TOPO.core.massChange_kg(r, g0), ov = S.overrides[S.car], now = key in ov ? ov[key] : inp.value;
      ov[key] = +(now + dm).toFixed(4); render(); pending();
      setStatus(`Car mass ${dm >= 0 ? "+" : ""}${fmt(dm, 3)} kg (${n} × ${r.part.name}). Press Run simulation for the lap times.`, "ok");
    } }, "Put the new mass in the car"),
    el("button", { class: "btn", onclick: () => runSim() }, "Run simulation"), msg));
  b.append(el("p", { class: "muted", style: "font-size:12.5px" }, `Changes the car's mass without driver (now ${fmt(key in S.overrides[S.car] ? S.overrides[S.car][key] : inp.value, 4)} kg) by ${n} × (new − current).${r.cad_g ? " Filled in: the CAD body's mass in this material." : ""}`));
}));

V("topology", "topo_about", "What the model is", "", (b) => withTopo(b, () => {
  const part = topoPart();
  b.append(el("div", { class: "prose", html: `
<ul>
<li><b>Loads</b>: the lap solver gives every wheel's vertical load along every lap; lateral and longitudinal forces are split from m·a<sub>y</sub> and m·a<sub>x</sub> (yaw balance, brake bias, rear-wheel drive, wheel load within an axle). The load cases are the envelope (peak wheel load, hardest cornering, braking, combined) plus a bump case. Each is carried through the corner's six links at ride height to the part's pickups as 3-D forces and moments.</li>
<li><b>Design space</b>: your CAD body voxelised (the part as it is, or the room it may fill), or a box along the part's own axes around its pickups. Every pickup's boss is kept solid; held pickups are fixed.</li>
<li><b>Optimizer</b>: SIMP (penalty 3) on 8-node hexahedra, a density filter (the smallest member), optimality-criteria updates, conjugate-gradient solves in parallel Web Workers. "Stiffest" minimises the summed compliance for the material kept; "lightest" settles the shape, checks the 99th-percentile von Mises stress against the safety factor and removes material until the next step would fail it.</li>
<li><b>Limits</b>: linear, static, isotropic; no fatigue, buckling or machining constraints. Use the STL as the start for the CAD part and check that in FEA before machining. The same optimizer is the Workspace's Topology tab, with a 3-D view and STEP / IGES import.</li>
</ul>` }));
  if (part?.notes?.length) b.append(el("ul", { class: "prose muted", style: "font-size:12.5px" }, part.notes.map((n) => el("li", {}, n))));
}), { wide: true, off: true });
