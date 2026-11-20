/* Topology page: the lightest stiff shape of a suspension part for the loads the lap puts on its corner.
   lapsim.studies.topology (main branch): the lap's per-corner contact-patch forces -> load-case envelope -> the part's
   pickups from the hard-point file -> SIMP topology optimisation (2-D plate, plane stress) -> the new part's mass back
   into the car and the events re-run. The baseline (front rocker) comes with the site (assets/data/topology_<car>.json,
   from .github/build.py); "Optimise" runs it in the browser (bridge topology()) with the inputs as they stand.
   Loaded after app.js; uses its helpers (V, plot, line, el, fmt, pretty, table, kvTable, call, setStatus). */
"use strict";

PAGES.splice(PAGES.findIndex((p) => p.id === "chassis") + 1, 0,
  { id: "topology", label: "Topology", intro: "Topology optimisation of suspension parts: the lap gives each corner's loads, the optimiser finds the lightest stiff shape of the rocker or upright for them, and the new part's mass goes back into the car." });

const TOPO = {
  res: {}, base: {}, ov: {}, running: false, caseIdx: 0,
  opt: { part: "rocker", axle: "front", volfrac: 0.3, thickness_mm: 6.35, material: "al7075-t6", resolution: 60, baseline_mass: "", bump_factor: 2.5, margin: 1.0 },
  loading: {},
  ensure(car) {          // one request per car, shared by every card waiting for it
    if (!this.loading[car]) this.loading[car] = getJSON(`assets/data/topology_${car}.json`).catch(() => null).then((d) => {
      this.base[car] = d; if (!this.res[car]) { this.res[car] = d; this.ov[car] = {}; }
    });
    return this.loading[car];
  },
};
const TOPO_PARTS = { rocker: "Rocker (bell crank)", upright_front: "Upright, front view", upright_side: "Upright, side view" };
const TOPO_MATS = { "al7075-t6": "Aluminium 7075-T6", "al6061-t6": "Aluminium 6061-T6", steel4130: "Steel 4130", ti6al4v: "Titanium Ti-6Al-4V" };
const DENS = [[0, "#ffffff"], [0.5, "#9fb6d6"], [1, "#000E2F"]];

function withTopo(b, draw) {
  const car = S.car;
  if (car in TOPO.base) return draw();
  b.append(el("div", { class: "muted" }, "Loading the topology result…"));
  TOPO.ensure(car).then(() => { if (S.car !== car || !b.isConnected) return; b.replaceChildren(); try { draw(); } catch (e) { b.replaceChildren(el("div", { class: "err" }, "Not available: " + (e.message || e))); } });
}
function needTopo() {
  const d = TOPO.res[S.car];
  if (!d) throw new Error("no design yet: press Optimise");
  return d;
}

async function runTopology(btn, msg) {
  if (TOPO.running) return;
  const car = S.car, ov = Object.assign({}, S.overrides[car]), o = TOPO.opt, t0 = performance.now();
  TOPO.running = true; btn.disabled = true; msg.textContent = "Starting the simulation engine…";
  setStatus("Topology optimisation: starting the simulation engine…", "busy");
  const tick = setInterval(() => { msg.textContent = `Optimising… ${Math.round((performance.now() - t0) / 1000)} s`; }, 1000);
  try {
    const r = await call("topology", [car, ov, o.part, o.axle, +o.volfrac, +o.thickness_mm, o.material, +o.resolution,
      o.baseline_mass === "" ? null : +o.baseline_mass, +o.bump_factor, +o.margin, true]);
    TOPO.res[car] = r; TOPO.ov[car] = ov; TOPO.caseIdx = 0;
    setStatus(`Topology optimisation done in your browser in ${((performance.now() - t0) / 1000).toFixed(1)} s` + (Object.keys(ov).length ? ` with ${Object.keys(ov).length} changed input(s)` : " (baseline inputs)"), "ok");
    if (S.car === car && S.page === "topology") render();
  } catch (e) { msg.textContent = "Failed: " + (e.message || e); setStatus("Topology optimisation failed: " + (e.message || e), "err"); }
  clearInterval(tick); TOPO.running = false; btn.disabled = false;
}

const topoField = (label, key, attrs, title) => {
  const o = TOPO.opt;
  const inp = attrs.options
    ? el("select", { onchange: (e) => { o[key] = e.target.value; } }, Object.entries(attrs.options).map(([k, v]) => el("option", { value: k, selected: o[key] === k }, v)))
    : el("input", Object.assign({ type: "number", value: o[key], style: "width:80px", onchange: (e) => { o[key] = e.target.value; } }, attrs));
  return el("label", { class: "ctl", title: title || "", style: "display:inline-flex;gap:6px;align-items:center;margin:0 14px 6px 0" }, label, inp);
};

V("topology", "topo_run", "Optimise a part", "Pick the part and the design limits, then optimise. The loads come from acceleration, skidpad and autocross with the inputs as they stand; the design runs in your browser.", (b) => withTopo(b, () => {
  const msg = el("span", { class: "muted" });
  const btn = el("button", { class: "btn navy", onclick: () => runTopology(btn, msg) }, "Optimise");
  b.append(el("div", {},
    topoField("Part", "part", { options: TOPO_PARTS }),
    topoField("Axle", "axle", { options: { front: "Front", rear: "Rear" } }),
    topoField("Material", "material", { options: TOPO_MATS }),
    topoField("Volume fraction", "volfrac", { min: 0.1, max: 0.7, step: 0.02 }, "Share of the design box (the rectangle around the pickups) that is material"),
    topoField("Thickness [mm]", "thickness_mm", { min: 1, max: 30, step: 0.25 }, "Plate thickness"),
    topoField("Resolution", "resolution", { min: 30, max: 120, step: 10 }, "Elements along the longer side of the design box; 60 takes a few seconds, 100 a minute"),
    topoField("Bump factor", "bump_factor", { min: 1, max: 5, step: 0.1 }, "Bump load case: static corner load times this"),
    topoField("Load margin", "margin", { min: 1, max: 3, step: 0.05 }, "Design factor on every load case from the lap"),
    topoField("Current part [kg]", "baseline_mass", { min: 0, step: 0.01, placeholder: "per part" }, "Mass of one current part. Empty: the lap effect is shown for both parts 1 kg lighter")));
  b.append(el("div", { class: "ctl", style: "margin-top:4px" }, btn, msg));
  const d = TOPO.res[S.car];
  if (!d) { b.append(el("div", { class: "muted" }, "No design yet: press Optimise.")); return; }
  const ov = TOPO.ov[S.car] || {}, nOv = Object.keys(ov).length, nNow = Object.keys(S.overrides[S.car]).length, s = d.summary;
  b.append(el("p", { class: "muted", style: "font-size:12.5px" }, (nOv ? `Showing your run with ${nOv} changed input(s).` : `Showing ${d === TOPO.base[S.car] ? "the pre-computed baseline" : "your run"}: ${d.name}.`)
    + (!same(ov, S.overrides[S.car]) && nNow ? " Inputs have changed since: optimise again to include them." : "")));
  const kpi = (label, value, note) => el("div", { class: "kpi" }, el("div", { class: "k" }, label), el("div", { class: "v" }, value), note ? el("div", { class: "d" }, note) : null);
  b.append(el("div", { class: "kpis" },
    kpi("Part mass", `${fmt(1e3 * s.mass_kg, 3)} g`, `${s.material}, ${fmt(s.thickness_mm, 3)} mm plate`),
    kpi("Safety factor", fmt(s.safety_factor_p99, 3), `on yield, 99th-percentile von Mises ${fmt(s.p99_von_mises_MPa, 3)} MPa`),
    kpi("Design", `${s.elements} elements`, `${fmt(s.element_mm, 2)} mm, ${s.iterations} iterations${s.converged ? "" : " (iteration limit)"}`),
    d.lap ? kpi("Autocross", `${fmt(d.lap.events.autocross.delta_ms, 3)} ms`, d.lap.per_kg ? "both parts 1 kg lighter" : `car ${fmt(d.lap.mass_change_kg, 3)} kg`) : null));
}), { wide: true, first: true });

V("topology", "topo_design", "Optimised shape", "Material density, white = void, navy = solid. Triangles: supports. Circles: loaded or carried pickups. Arrows: the forces of the selected load case on the part.", (b) => withTopo(b, () => {
  const d = needTopo(), cs = d.cases, k = Math.min(TOPO.caseIdx, cs.length - 1), c = cs[k];
  const sel = el("select", { onchange: (e) => { TOPO.caseIdx = +e.target.value; render(); } }, cs.map((x, i) => el("option", { value: i, selected: i === k }, x.name)));
  b.append(el("div", { class: "ctl" }, "Load case", sel));
  const p = plotDiv(); b.append(p);
  const pk = d.pickups;
  const traces = [{ type: "heatmap", x: d.x_mm, y: d.y_mm, z: d.density, colorscale: DENS, zmin: 0, zmax: 1, showscale: false, hovertemplate: "density %{z:.2f}<extra></extra>" },
    { x: pk.map((q) => q.x_mm), y: pk.map((q) => q.y_mm), text: pk.map((q) => q.name), mode: "markers+text", textposition: "top right", type: "scatter",
      marker: { size: 10, symbol: pk.map((q) => (q.fixed ? "triangle-up" : "circle")), color: pk.map((q) => (q.fixed ? "#c0392b" : "#eb6834")), line: { color: "#fff", width: 1 } },
      textfont: { size: 11, color: "#47526a" }, hovertemplate: "%{text}<extra></extra>", showlegend: false }];
  const span = Math.max(d.x_mm[d.x_mm.length - 1] - d.x_mm[0], d.y_mm[d.y_mm.length - 1] - d.y_mm[0]);
  const fmax = Math.max(1, ...cs.flatMap((x) => Object.values(x.part_forces).map((f) => Math.hypot(f[0], f[1]))));
  const ann = Object.entries(c.part_forces).flatMap(([n, f]) => {
    const q = pk.find((z) => z.name === n), s = 0.3 * span / fmax, hx = q.x_mm + f[0] * s, hy = q.y_mm + f[1] * s;
    return [{ x: hx, y: hy, ax: q.x_mm, ay: q.y_mm, xref: "x", yref: "y", axref: "x", ayref: "y", showarrow: true, arrowhead: 2, arrowsize: 1.2, arrowwidth: 2.2, arrowcolor: "#2a78d6", text: "" },
      { x: hx, y: hy, xref: "x", yref: "y", showarrow: false, text: `${fmt(Math.hypot(f[0], f[1]), 3)} N`, font: { size: 11, color: "#2a78d6" },
        xanchor: f[0] >= 0 ? "left" : "right", yanchor: f[1] >= 0 ? "bottom" : "top", bgcolor: "rgba(255,255,255,0.8)" }];
  });
  for (const [n, m] of Object.entries(c.part_moments || {})) {
    const q = pk.find((z) => z.name === n);
    if (m) ann.push({ x: q.x_mm, y: q.y_mm - q.boss_mm - 6, xref: "x", yref: "y", showarrow: false, text: `${m > 0 ? "↺" : "↻"} ${fmt(Math.abs(m), 3)} N·m`, font: { size: 11, color: "#2a78d6" } });
  }
  p.style.height = Math.min(620, Math.max(360, 360 * (d.y_mm.length / d.x_mm.length) + 80)) + "px";
  plot(p, traces, { xaxis: { title: d.axes[0], constrain: "domain" }, yaxis: { title: d.axes[1], scaleanchor: "x", scaleratio: 1 }, annotations: ann, hovermode: "closest" });
  b.append(el("p", { class: "muted", style: "font-size:12.5px" }, `${c.name}: ${c.why}${c.event && c.event !== "design rule" ? ` (${EVENT_NAMES[c.event] || c.event}, ${fmt(c.s, 3)} m)` : ""}.`));
}), { wide: true });

V("topology", "topo_cases", "Load cases from the lap", "The envelope of the corner's contact-patch forces over acceleration, skidpad and autocross (left wheel: x forward, y left, z up), plus the bump case. Compliance and stress are of the final shape.", (b) => withTopo(b, () => {
  const d = needTopo();
  b.append(table({ columns: ["load case", "Fx [N]", "Fy [N]", "Fz [N]", "from", "at [m]", "compliance [J]", "von Mises p99 [MPa]"],
    rows: d.cases.map((c) => [c.name, c.Fx, c.Fy, c.Fz, c.event === "design rule" ? c.why : (EVENT_NAMES[c.event] || c.event), c.s, c.compliance_J, c.max_von_mises_MPa]) }));
  const info = d.cases.filter((c) => c.info && c.info.coil_N != null);
  if (info.length) b.append(table({ columns: ["load case", "coil-over force [N]", "rod force [N] (+ tension)", "out of plane [N]"], rows: info.map((c) => [c.name, c.info.coil_N, c.info.rod_N, c.info.out_of_plane_N]) }));
}), { wide: true });

V("topology", "topo_stress", "Stress in the shape", "von Mises stress of the solid part (density above 0.5) in the governing load case, plane stress. A linear check, not fatigue.", (b) => withTopo(b, () => {
  const d = needTopo(), p = plotDiv(); b.append(p);
  p.style.height = Math.min(560, Math.max(320, 320 * (d.y_mm.length / d.x_mm.length) + 80)) + "px";
  plot(p, [{ type: "heatmap", x: d.x_mm, y: d.y_mm, z: d.stress_MPa, colorscale: "Viridis", hoverongaps: false, hovertemplate: "%{z:.3g} MPa<extra></extra>",
    colorbar: { thickness: 10, len: 0.8, title: { text: "MPa", side: "right", font: { size: 11 } } } }],
  { xaxis: { title: d.axes[0], constrain: "domain" }, yaxis: { title: d.axes[1], scaleanchor: "x", scaleratio: 1 }, hovermode: "closest" });
  b.append(el("p", { class: "muted", style: "font-size:12.5px" }, `Governing case: ${d.stress_case}. Yield safety factor ${fmt(d.summary.safety_factor_p99, 3)} on the 99th percentile; the elements touching a bolt hole are left out (the load is spread over a few nodes there).`));
}));

V("topology", "topo_conv", "Convergence", "Summed compliance of all load cases, and the volume, at each iteration.", (b) => withTopo(b, () => {
  const d = needTopo(), h = d.history, col = (n) => h.rows.map((r) => r[h.columns.indexOf(n)]), p = plotDiv(); b.append(p);
  plot(p, [line(col("it"), col("compliance"), "compliance [J]"), line(col("it"), col("change"), "largest density change", { yaxis: "y2", line: { width: 1.4, dash: "dot" } })],
    { xaxis: { title: "iteration" }, yaxis: { title: "compliance [J]" }, yaxis2: { title: "change", overlaying: "y", side: "right", rangemode: "tozero" } });
}));

V("topology", "topo_lap", "Into the lap", "The car with the new part: its mass moves the car's mass, CG and (uprights) unsprung mass, and the events are re-run.", (b) => withTopo(b, () => {
  const d = needTopo(), L = d.lap;
  if (!L) throw new Error("no lap effect in this run");
  b.append(el("p", { class: "muted", style: "font-size:12.5px" }, L.per_kg
    ? `No current part mass given: shown for both ${d.axle} parts together 1 kg lighter. Enter the current part's mass above for the real change.`
    : `${L.count} parts of ${fmt(L.baseline_mass_kg, 3)} kg replaced by ${fmt(L.new_mass_kg, 3)} kg: car ${fmt(L.mass_change_kg, 3)} kg.`));
  b.append(table({ columns: ["event", "baseline [s]", "with new part [s]", "change [ms]", "baseline points", "points"],
    rows: Object.entries(L.events).map(([e, x]) => [EVENT_NAMES[e] || e, x.baseline_s, x.time_s, x.delta_ms, x.baseline_points, x.points]) }));
}));

V("topology", "topo_about", "What the model is", "", (b) => withTopo(b, () => {
  const d = TOPO.res[S.car];
  b.append(el("div", { class: "prose", html: `
<ul>
<li><b>Loads</b>: the lap solver gives the vertical load of every wheel along every lap. Lateral and longitudinal forces are split from m·a<sub>y</sub> and m·a<sub>x</sub>: the yaw balance between the axles, the brake bias, rear-wheel drive, and by wheel load within an axle. The load cases are the envelope (peak wheel load, hardest cornering, braking, drive, combined) plus a bump case.</li>
<li><b>Parts</b>: pickups from the hard-point file projected into the part's plane. Rocker: the plane normal to the rocker axis, held at the pivot, the coil-over force = sprung wheel load / motion ratio and the rod force from moment balance. Upright: front view (lateral and vertical force, and the moment Fy·R) or side view (longitudinal and vertical force, and the brake / drive moment Fx·R) at the bearing bore, held at the ball joints.</li>
<li><b>Optimiser</b>: SIMP (solid isotropic material with penalisation, power 3) on bilinear plane-stress quads, a density filter (smallest member about 3 elements), optimality-criteria updates, minimum summed compliance at the volume fraction. Bolt holes are void; a ring around each is solid.</li>
<li><b>Limits</b>: a 2-D plate of constant thickness. Out-of-plane loads go to the bearings and are not designed for; the ARB link and toe link carry no load here. Use the shape as a start for CAD and check it in 3-D FEA before machining.</li>
</ul>` }));
  if (d && d.notes && d.notes.length) b.append(el("ul", { class: "prose muted", style: "font-size:12.5px" }, d.notes.map((n) => el("li", {}, n))));
}), { wide: true, off: true });
