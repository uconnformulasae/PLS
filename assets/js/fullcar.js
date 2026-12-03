/* Full-car simulation, scored at Michigan (Phase 5): the run's four dynamic events plus efficiency, scored with the
   official FSAE Michigan 2026 best times, next to what the CT-17 actually did there, and where the total would have
   placed in the real 2026 field. The field comes from assets/data/competition/michigan2026.json (read from the
   official results PDFs; the source of each class is in that file). The EV card also searches the endurance power
   limit (lapsim_web.endurance_strategy). */
(() => {
  const EVS = ["acceleration", "skidpad", "autocross", "endurance", "efficiency"];
  const STATIC = ["cost", "presentation", "design"];
  // FSAE scoring (IC/fsae_vd/scoring.py): event -> [variable points, minimum points, Tmax/Tmin, exponent]
  const SC = { acceleration: [95.5, 4.5, 1.5, 1], skidpad: [71.5, 3.5, 1.25, 2], autocross: [118.5, 6.5, 1.45, 1], endurance: [250, 25, 1.45, 1] };
  const pts = (e, t, tmin) => { const [A, B, k, p] = SC[e], tmax = k * tmin; if (t >= tmax) return B; t = Math.max(t, tmin); return A * ((tmax / t) ** p - 1) / (k ** p - 1) + B; };
  let COMP = null, loading = null;
  const comp = () => (loading = loading || getJSON("assets/data/competition/michigan2026.json").then((d) => (COMP = d)));
  const ord = (n) => n + (["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4] || "th");
  const STRAT = {};

  V("overview", "michigan", "Michigan 2026 scorecard", "The run scored like the 2026 FSAE Michigan competition: the official best time of each event sets the points. Static events (cost, presentation, design) are what the CT-17 actually scored there, so the total shows where this car would have placed in the real field.", (b) => {
    if (!COMP) { b.append(el("div", { class: "muted" }, "Loading the Michigan 2026 results…")); comp().then(() => { const c = CARDS.get("michigan"); if (c) { c.body.replaceChildren(); c.v.draw(c.body, c.ctx); } }, (e) => b.replaceChildren(el("div", { class: "err" }, String(e.message || e)))); return; }
    const C = COMP[S.car], r = R(), uc = C.teams.find((t) => /Connecticut/.test(t.team)), ex = C.events;
    const sim = Object.fromEntries(EVS.map((e) => [e, (r.events[e] && r.events[e].points) || 0]));
    const simDyn = EVS.reduce((a, e) => a + sim[e], 0), actDyn = EVS.reduce((a, e) => a + (uc[e] || 0), 0);
    const stat = STATIC.reduce((a, e) => a + (uc[e] || 0), 0), total = stat + simDyn;
    const others = C.teams.filter((t) => t !== uc).map((t) => t.total || 0);
    const place = 1 + others.filter((x) => x > total).length, n = C.teams.length;
    const dnf = r.notes.some((x) => /does NOT finish|not finished/.test(x));

    // ---- headline
    const big = (k, v, s, cls = "") => el("div", { class: "kpi " + cls }, el("div", { class: "k" }, k), el("div", { class: "v" }, v), s ? el("div", { class: "d" }, s) : null);
    const dd = simDyn - actDyn;
    b.append(el("div", { class: "kpis mi-head" },
      big("Projected place", ord(place), `of ${n} ${S.car === "ev" ? "EV" : "IC"} cars (CT-17 was ${ord(uc.place)})`, "lead"),
      big("Overall points", total.toFixed(1), `${stat.toFixed(1)} static (actual) + ${simDyn.toFixed(1)} dynamic`),
      big("Dynamic points", simDyn.toFixed(1), el("span", { class: dd >= 0 ? "down" : "up" }, `${dd >= 0 ? "+" : ""}${dd.toFixed(1)} vs ${actDyn.toFixed(1)} scored in 2026`)),
      big("Winner", (C.teams[0].total || 0).toFixed(1), C.teams[0].team)));
    if (dnf) b.append(el("div", { class: "gmsg warn" }, "The car does not finish the endurance in this run, so it scores no endurance or efficiency points. ",
      S.car === "ev" ? "Use the endurance strategy below to find a power limit that finishes." : "Check the fuel and cooling cards."));

    // ---- event table
    const rows = EVS.map((e) => {
      const d = r.events[e] || {}, x = ex[e] || {}, max = COMP.max[e];
      const gap = d.time_s != null && x.tmin_s ? (d.time_s - x.tmin_s) : null;
      const model = d.time_s != null && x.uconn_s ? 100 * (d.time_s - x.uconn_s) / x.uconn_s : null;
      let tenth = null;
      if (SC[e] && d.time_s != null && x.tmin_s) { const step = e === "endurance" ? 1 : 0.1; tenth = pts(e, d.time_s - step, x.tmin_s) - pts(e, d.time_s, x.tmin_s); }
      return [EVENT_NAMES[e], d.time_s, x.tmin_s, gap, x.uconn_s, model, sim[e], x.uconn_pts, max, tenth];
    });
    const tf = (v, c) => {
      if (v == null || v === "") return "–";
      if (c === "gap to best [s]") return (v >= 0 ? "+" : "") + fmt(v, 3);
      if (c === "model vs 2026 car") return el("span", { class: Math.abs(v) < 3 ? "tag ok" : Math.abs(v) < 8 ? "tag ph" : "tag miss", title: "How far the simulated time is from what the CT-17 did at Michigan 2026" }, (v >= 0 ? "+" : "") + v.toFixed(1) + " %");
      if (c === "points" || c === "2026 points") return el("b", {}, fmt(v, 4));
      if (c === "worth of 0.1 s") return fmt(v, 2) + " pts";
      return typeof v === "number" ? (v > 600 ? mmss(v) : fmt(v, 5)) : v;
    };
    const cols = ["event", "simulated", "best at Michigan", "gap to best [s]", "CT-17 in 2026", "model vs 2026 car", "points", "2026 points", "max", "worth of 0.1 s"];
    b.append(table({ columns: cols, rows }, { fmtCell: tf }));
    b.append(el("div", { class: "sub" }, "Worth of 0.1 s: points gained if this run were a tenth faster (endurance: per second). Efficiency has no time of its own; it is scored from the endurance time and energy. ",
      ex.endurance && ex.endurance.note ? ex.endurance.note + "." : ""));

    // ---- points by event, and the field
    const p = plotDiv(), f = plotDiv("short");
    b.append(el("div", { class: "mi-grid" }, el("div", {}, el("h4", {}, "Points by event"), p), el("div", {}, el("h4", {}, `The ${n}-car field at Michigan 2026`), f)));
    const names = EVS.map((e) => EVENT_NAMES[e]);
    plot(p, [
      { type: "bar", x: names, y: EVS.map((e) => COMP.max[e]), name: "maximum", marker: { color: "rgba(11,33,82,.08)", line: { color: "rgba(11,33,82,.25)", width: 1 } }, hovertemplate: "max %{y}<extra></extra>" },
      { type: "bar", x: names, y: EVS.map((e) => uc[e] || 0), name: "CT-17 at Michigan 2026", marker: { color: "#8a9099" }, hovertemplate: "2026: %{y:.1f}<extra></extra>" },
      { type: "bar", x: names, y: EVS.map((e) => sim[e]), name: "this run", marker: { color: S.car === "ev" ? "#2dd4bf" : "#ee6921" }, hovertemplate: "this run: %{y:.1f}<extra></extra>" }],
      { barmode: "group", bargap: 0.25, hovermode: "x unified", yaxis: { title: "points" } });
    const sorted = C.teams.map((t) => t.total || 0).sort((a, b) => b - a);
    plot(f, [
      { type: "scatter", mode: "markers", x: sorted, y: sorted.map((_, i) => i + 1), name: "teams", marker: { size: 6, color: "#c5ccd9" }, text: C.teams.slice().sort((a, b) => (b.total || 0) - (a.total || 0)).map((t) => t.team), hovertemplate: "%{text}<br>%{x:.1f} pts, %{y}<extra></extra>" },
      { type: "scatter", mode: "markers", x: [uc.total], y: [uc.place], name: "CT-17 in 2026", marker: { size: 11, color: "#8a9099", symbol: "diamond" }, hovertemplate: "CT-17 in 2026: %{x:.1f} pts, " + ord(uc.place) + "<extra></extra>" },
      { type: "scatter", mode: "markers", x: [total], y: [place], name: "this run", marker: { size: 14, color: S.car === "ev" ? "#2dd4bf" : "#ee6921", line: { color: "#000e2f", width: 1.5 } }, hovertemplate: "this run: %{x:.1f} pts, " + ord(place) + "<extra></extra>" }],
      { hovermode: "closest", xaxis: { title: "overall points" }, yaxis: { title: "place", autorange: "reversed" } });

    // ---- EV endurance strategy
    if (S.car === "ev") {
      const box = el("div", { class: "mi-strat" }), out = el("div");
      const K = "ev:strategy.endurance_power_limit", inp = typeof inputOf === "function" ? inputOf(K) : null, cur = K in OV() ? OV()[K] : inp && inp.value;
      const draw = () => { const d = STRAT.ev; if (!d) return;
        const pl = plotDiv("short"), t = d.table, ix = Object.fromEntries(t.columns.map((c, i) => [c, i]));
        const xs = t.rows.map((rw) => rw[ix.power_limit_kW]);
        out.replaceChildren(
          d.best ? el("div", { class: "ctl" }, el("span", {}, `Best: ${fmt(d.best.power_limit_kW, 3)} kW finishes in ${mmss(d.best.time_s)} for ${fmt(d.best.points, 4)} endurance + ${fmt(d.best.efficiency_points, 3)} efficiency points, using ${fmt(d.best.energy_kWh, 3)} kWh.`),
            el("button", { class: "btn navy", onclick: () => { OV()[d.best.key] = d.best.value_W; render(); pending(); runSim(); } }, `Use ${fmt(d.best.power_limit_kW, 3)} kW and run`))
            : el("div", { class: "err" }, "No power limit in the sweep finishes above the SOC reserve."), pl,
          el("details", {}, el("summary", {}, "Every power limit tried"), table(t)));
        plot(pl, [line(xs, t.rows.map((rw) => rw[ix.points]), "endurance points"), line(xs, t.rows.map((rw) => rw[ix.efficiency_points]), "efficiency points", { line: { width: 2, color: PAL[2] } }),
          line(xs, t.rows.map((rw) => rw[ix.energy_kWh]), "energy [kWh]", { yaxis: "y2", line: { width: 2, dash: "dot", color: "#8a9099" } })],
          { xaxis: { title: "endurance power limit [kW]", autorange: "reversed" }, yaxis: { title: "points" }, yaxis2: { title: "energy [kWh]", overlaying: "y", side: "right" } }); };
      const go = el("button", { class: "btn navy" }, "Find the endurance power limit");
      go.onclick = async () => { go.disabled = true; out.replaceChildren(el("div", { class: "muted" }, "Driving the endurance at 13 power limits: about a minute in the browser…"));
        try { setStatus("Endurance strategy…", "busy"); STRAT.ev = await call("endurance_strategy", [OV()]); setStatus("Endurance strategy found.", "ok"); draw(); }
        catch (e) { out.replaceChildren(el("div", { class: "err" }, String(e.message || e))); setStatus("Endurance strategy failed: " + (e.message || e), "err"); }
        go.disabled = false; };
      box.append(el("h4", {}, "Endurance strategy"),
        el("div", { class: "sub" }, `Flat out at the 80 kW rules limit the model empties the accumulator before 22 laps. A lower endurance power limit trades lap time for energy. This drives the endurance at limits from 80 kW down to 20 kW and picks the one that scores the most endurance + efficiency points while finishing. Now set: ${cur ? fmt(cur / 1e3, 3) + " kW" + (K in OV() ? " (your change)" : " (the car's config)") : "none (the 80 kW rules limit)"}. The 2026 car finished in ${mmss(ex.endurance.uconn_s)} on ${ex.endurance.uconn_energy_kWh} kWh: the model's energy per lap is higher than the car's, so treat the limit as a starting point.`),
        el("div", { class: "ctl" }, go), out);
      b.append(box); draw();
    }
    b.append(el("div", { class: "sub mi-src" }, "Source: official Formula SAE Michigan 2026 results (", el("a", { href: C.source, target: "_blank", rel: "noopener" }, S.car === "ev" ? "Formula SAE Electric 2026" : "Formula SAE 2026"), "). Scoring constants: IC/fsae_vd/scoring.py; efficiency limits from the 2026 efficiency sheet."));
  }, { wide: true, first: true });
})();
