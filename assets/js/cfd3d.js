/* 3-D flow replay on the Aero page: the saved fsae_cfd runs of the whole car, in the studio frame (studio3d in
   studiokit.js). (This file was tunnel.js; the 2-D lattice-Boltzmann tunnel it also held was removed: the wing
   studio's whole-car view gives the wing loads.) */
"use strict";

/* Replays the 3-D CFD runs exported by web/export_cfd.py (data/cfd/*.json): the car's surface coloured by pressure,
   streamlines of the time-averaged flow, and smoke carried along them. Nothing is solved in the page. */
const CF = { cache: {}, index: null, faces: null };
const CF_CP = [[0, "#1f5fbf"], [0.5, "#7fadea"], [0.7143, "#e8ebf0"], [1, "#eb6834"]];      // Cp from -2.5 (suction, blue) through 0 (grey) to +1 (orange)
const CF_LINE = [[0, "#2f5fd0"], [0.45, "#7fb0ff"], [0.7, "#e8edf6"], [1, "#ee6921"]];       // flow speed / free stream: slow blue, fast orange
async function cfLoad(state) {
  if (!CF.index) CF.index = await getJSON("assets/data/cfd/index.json");
  if (!CF.faces) CF.faces = (await getJSON("assets/data/cfd/faces.json")).faces;
  if (!CF.cache[state]) {
    const d = await getJSON(`assets/data/cfd/${CF.index.cases.find((c) => c.state === state).file}`), n = d.vertices.length / 3, f = d.faces || CF.faces;
    d.x = new Float32Array(n); d.y = new Float32Array(n); d.z = new Float32Array(n); d.c = new Float32Array(n);
    for (let k = 0; k < n; k++) { d.x[k] = d.vertices[3 * k] / 1e3; d.y[k] = d.vertices[3 * k + 1] / 1e3; d.z[k] = d.vertices[3 * k + 2] / 1e3; d.c[k] = d.cp[k] / 100; }
    d.tri = {};
    for (const [g, [f0, nf]] of Object.entries(d.groups)) { const i = new Int32Array(nf), j = new Int32Array(nf), k = new Int32Array(nf);
      for (let q = 0; q < nf; q++) { i[q] = f[3 * (f0 + q)]; j[q] = f[3 * (f0 + q) + 1]; k[q] = f[3 * (f0 + q) + 2]; } d.tri[g] = { i, j, k }; }
    const lx = [], ly = [], lz = [], lc = [];
    for (const L of d.lines) { for (let q = 0; q < L.s.length; q++) { lx.push(L.p[3 * q] / 1e3); ly.push(L.p[3 * q + 1] / 1e3); lz.push(L.p[3 * q + 2] / 1e3); lc.push(L.s[q] / 100); } lx.push(null); ly.push(null); lz.push(null); lc.push(0); }
    d.lx = lx; d.ly = ly; d.lz = lz; d.lc = lc; delete d.vertices; delete d.cp;
    CF.cache[state] = d;
  }
  return CF.cache[state];
}
/* the car's surface, one mesh per group, coloured by pressure */
function cfSurface(d, hide, o = {}) {
  const tr = []; let first = true;
  for (const g of Object.keys(d.groups)) { if (hide.has(g)) continue;
    tr.push({ type: "mesh3d", x: d.x, y: d.y, z: d.z, i: d.tri[g].i, j: d.tri[g].j, k: d.tri[g].k, intensity: d.c, cmin: -2.5, cmax: 1, colorscale: CF_CP, name: pretty(g), showscale: first && o.scale !== false,
      opacity: o.opacity ?? 1, flatshading: false, lighting: { ambient: 0.7, diffuse: 0.65, specular: 0.1, roughness: 0.85 }, hovertemplate: pretty(g) + "<br>Cp %{intensity:.2f}<extra></extra>",
      colorbar: { title: { text: "PRESSURE COEFFICIENT", side: "right", font: { size: 10, color: "#93a4c6" } }, tickfont: { color: "#c9d6ee", size: 10 }, outlinewidth: 0, thickness: 9, len: 0.55, x: 0.98 } });
    first = false; }
  return tr;
}
/* Smoke positions at replay time tau [ms of flow time]: a few puffs per streamline, a fixed time apart. */
function cfSmoke(d, tau) {
  const xs = [], ys = [], zs = [], cs = [], gap = 120;
  for (const L of d.lines) { const T = L.t[L.t.length - 1]; if (T < gap) continue;
    for (let t = tau % gap; t < T; t += gap) { let q = 1; while (q < L.t.length - 1 && L.t[q] < t) q++;
      const f = (t - L.t[q - 1]) / Math.max(1, L.t[q] - L.t[q - 1]), a = 3 * (q - 1), c = 3 * q;
      xs.push((L.p[a] + f * (L.p[c] - L.p[a])) / 1e3); ys.push((L.p[a + 1] + f * (L.p[c + 1] - L.p[a + 1])) / 1e3); zs.push((L.p[a + 2] + f * (L.p[c + 2] - L.p[a + 2])) / 1e3); cs.push(L.s[q] / 100); } }
  return [xs, ys, zs, cs];
}
const CF_HIDE0 = ["frame", "suspension"];
studio3d({
  page: "aero", id: "cfd3d", title: "3-D flow replay", short: "flow replay",
  sub: "The saved 3-D CFD runs of the whole car: surface pressure, streamlines and smoke. Drag to rotate, scroll or pinch to zoom.",
  tag: (X) => `CT-17 · CFD · ${(X.ui.state || "base").toUpperCase()}`, play: true,
  load: async () => { await cfLoad("base"); return CF; },
  note: "These runs were solved with the wing CAD as it is, which includes a fourth front flap (F4) that is not on the car: re-solve them without it for the car as built. Nothing is solved here: each run is one speed and attitude on a laptop-size grid, so use the differences between runs before the absolute numbers. To add a run, solve it in the notebook and run web/export_cfd.py.",
  traces: async (X) => {
    const d = await cfLoad(X.ui.state || "base"), hide = X.ui.hide || (X.ui.hide = new Set(CF_HIDE0)), s = X.st.step, tr = [];
    tr.push(...cfSurface(d, hide, { opacity: s === 0 ? 1 : 0.92 }));
    if (s >= 1) tr.push({ type: "scatter3d", mode: "lines", x: d.lx, y: d.ly, z: d.lz, line: { width: s === 1 ? 3 : 1.6, color: d.lc, colorscale: CF_LINE, cmin: 0.2, cmax: 1.5, showscale: s === 1,
      colorbar: { title: { text: "FLOW SPEED / FREE STREAM", side: "right", font: { size: 10, color: "#93a4c6" } }, tickfont: { color: "#c9d6ee", size: 10 }, outlinewidth: 0, thickness: 9, len: 0.55, x: 0.9 } },
      opacity: s === 1 ? 0.85 : 0.3, hoverinfo: "skip", name: "streamlines" });
    if (s === 2) { const [x, y, z, c] = cfSmoke(d, X.ui.tau || 0); X.ui.smokeAt = tr.length + 2;          // + the two floor traces drawn first
      tr.push({ type: "scatter3d", mode: "markers", x, y, z, marker: { size: 2.6, color: c, colorscale: CF_LINE, cmin: 0.2, cmax: 1.5, opacity: 0.95 }, hoverinfo: "skip", name: "smoke" }); }
    else X.ui.smokeAt = -1;
    return tr;
  },
  tick: (X, dt) => {
    if (X.st.step !== 2 || X.ui.smokeAt == null || X.ui.smokeAt < 0) return;
    const d = CF.cache[X.ui.state || "base"]; if (!d) return;
    X.ui.tau = (X.ui.tau || 0) + 60 * dt;                 // 60 ms of flow per second: about a fifteenth of real speed
    const [x, y, z, c] = cfSmoke(d, X.ui.tau); Plotly.restyle(X.plot, { x: [x], y: [y], z: [z], "marker.color": [c] }, [X.ui.smokeAt]);
  },
  steps: [
    { name: "Surface pressure", foot: "SURFACE COLOURED BY PRESSURE COEFFICIENT · BLUE: SUCTION · ORANGE: STAGNATION · TIME-AVERAGED · DRAG TO ROTATE",
      head(X) { const d = CF.cache[X.ui.state || "base"], s = d.summary; return [`${d.label}: ${fmtN(s.downforce_N[0])} N of downforce, ${fmtN(s.drag_N[0])} N of drag at ${fmtN(d.speed, 1)} m/s.`,
        `The suction (blue) under the wings and the undertray makes the downforce; the orange where the air stops on the nose, the wheels and the driver is most of the pressure drag. ${(100 * s.front_balance[0]).toFixed(1)} % of the downforce is on the front axle.`]; } },
    { name: "Streamlines", foot: "STREAMLINES OF THE TIME-AVERAGED FLOW · COLOUR: LOCAL SPEED OVER THE FREE STREAM · BLUE SLOW, ORANGE FAST",
      head(X) { const d = CF.cache[X.ui.state || "base"]; return [`${d.lines.length} streamlines through the ${d.label.toLowerCase().split(",")[0]} run.`,
        "The air speeds up (orange) under the wing elements and the floor, where the pressure is low, and slows (blue) in the wakes of the wheels and behind the driver: the wake is the drag."]; } },
    { name: "Smoke", foot: "SMOKE CARRIED ALONG THE STREAMLINES · ABOUT A FIFTEENTH OF REAL SPEED · PLAY / PAUSE AT THE TOP",
      head(X) { const d = CF.cache[X.ui.state || "base"]; return ["Smoke through the time-averaged flow.", `Puffs released every 120 ms of flow time ride each streamline at the local speed (${fmtN(d.speed, 1)} m/s free stream); where they bunch up the flow is slow.`]; } },
  ],
  controls(X) {
    const d = CF.cache[X.ui.state || "base"], hide = X.ui.hide || (X.ui.hide = new Set(CF_HIDE0));
    return [el("h4", {}, "CFD run"), stuRow("Run", stuSel("CFD run", CF.index.cases.map((c) => [c.state, c.label]), X.ui.state || "base", async (v) => { setStatus("Loading the CFD run…", "busy"); await cfLoad(v); setStatus("CFD run loaded.", "ok"); X.set("state", v); })),
      el("h4", {}, "Show"), el("div", { class: "stu-chips" }, ...Object.keys(d.groups).map((g) => el("button", { class: hide.has(g) ? "" : "on", style: `--c:${(typeof AERO_GROUP_COL !== "undefined" && AERO_GROUP_COL[g]) || "#fff"}`,
        onclick: () => { hide.has(g) ? hide.delete(g) : hide.add(g); X.redraw(); } }, pretty(g))))];
  },
  outputs(X) {
    const d = CF.cache[X.ui.state || "base"], s = d.summary, b = (CF.cache.base || {}).summary, kids = [el("h4", {}, "This run")];
    const kv = (name, key, unit, k = 1, dg = 0) => { const v = s[key]; if (!v || v[0] == null) return null; const dl = b && X.ui.state && X.ui.state !== "base" && b[key] ? ` (${v[0] * k - b[key][0] * k >= 0 ? "+" : ""}${(v[0] * k - b[key][0] * k).toFixed(dg)})` : "";
      return stuKv(name, `${(v[0] * k).toFixed(dg)} ${unit}${dl}`); };
    kids.push(...[kv("Downforce", "downforce_N", "N"), kv("Drag", "drag_N", "N"), kv("Front share", "front_balance", "%", 100, 1), kv("ClA", "ClA_m2", "m²", 1, 3), kv("CdA", "CdA_m2", "m²", 1, 3), kv("Side force", "side_N", "N", 1, 1)].filter(Boolean),
      el("p", { class: "stu-note" }, `Air speed ${d.speed.toFixed(1)} m/s, ${d.resolution} grid (${d.cell_mm} mm cells near the car, ${(d.cells / 1e6).toFixed(1)} million cells).${X.ui.state && X.ui.state !== "base" ? " In brackets: the change from the straight-line run." : ""}`));
    const t = d.group_table, ci = (n) => t.columns.indexOf(n);
    kids.push(el("details", {}, el("summary", {}, "Loads by part of the car"), el("table", { class: "stu-table" }, el("tr", {}, ...["", "down", "drag", "front", "rear"].map((h) => el("th", {}, h))),
      ...t.rows.map((r) => el("tr", {}, el("td", {}, pretty(r[0])), ...[ci("downforce [N]"), ci("drag [N]"), ci("front axle [N]"), ci("rear axle [N]")].map((i) => el("td", {}, fmtN(r[i], 1))))))));
    return kids;
  },
});
{ const i = VISUALS.findIndex((v) => v.id === "cfd3d"), m = VISUALS.splice(i, 1)[0]; VISUALS.splice(VISUALS.findIndex((v) => v.id === "aero_layout") + 1, 0, m); }
