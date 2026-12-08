/* Whole-car optimization (Phase 6). Pick cars (the inputs on screen and any Garage car: older cars once they are in the
   catalog), the goal and track, and the design choices to vary (every one by default). Each car is then:
     1. screened: every chosen input at the bottom and top of its range, alone (lapsim_web.optimise_screen);
     2. searched: differential evolution over the inputs that moved the goal most (lapsim_web.optimise_search);
     3. checked: the best set run on all four events and scored at Michigan 2026 (lapsim_web.run).
   Design choices and their ranges come from lapsim_web.DESIGN_SPACE: set-up, layout, aero placement and powertrain.
   Measured properties (tire grip, engine VE, drag coefficients, mass) are not in it on purpose. */
(() => {
  const O = { cars: null, pick: new Set(["@here"]), goal: "short", effort: "standard", space: {}, sel: null, tracks: {}, runs: [], busy: false, stop: false };
  const GOALS = {
    short: { label: "Michigan points: acceleration, skidpad, autocross", objective: "points", events: ["acceleration", "skidpad", "autocross"], cost: 1 },
    all: { label: "Michigan points: all four events and efficiency (slow)", objective: "points", events: ["acceleration", "skidpad", "autocross", "endurance"], cost: 4.5 },
    autocross: { label: "Fastest autocross lap on the chosen track", objective: "time", events: ["autocross"], cost: 0.5 },
    endurance: { label: "Fastest endurance on the chosen track (slow)", objective: "time", events: ["endurance"], cost: 3.5 },
  };
  const EFFORT = { quick: { label: "Quick", top: 4, maxiter: 3, popsize: 3 }, standard: { label: "Standard", top: 6, maxiter: 4, popsize: 3 }, thorough: { label: "Thorough", top: 10, maxiter: 6, popsize: 4 } };
  const SEC_PER_SIM = 1.6;                                   // browser, three short events; scaled by the goal's cost

  // ---- units for showing values (inputs are SI)
  const unitOf = (base, key) => {                          // the other class may not be loaded yet: vehicle inputs share units
    for (const c of [base, "ic", "ev"]) { const i = S.data[c] && S.data[c].schema.inputs.find((x) => x.key === key); if (i && i.unit) return i.unit; }
    return { "ev:strategy.endurance_power_limit": "W", "ev:regen.max_power": "W", "ev:regen.max_torque": "N m", "ev:differential.preload": "N m", "ev:differential.drive_ramp_deg": "deg" }[key] || ""; };
  function disp(v, u) {
    if (v == null || !isFinite(v)) return "–";
    if (u === "N/m") return fmt(v / 175.1268, 4) + " lbf/in";
    if (u === "Pa") return fmt(v / 6894.757, 3) + " psi";
    if (u === "m") return fmt(v * 1000, 4) + " mm";
    if (u === "W") return fmt(v / 1000, 3) + " kW";
    return fmt(v, 4) + (u && u !== "-" ? " " + u : "");
  }

  // ---- cars
  async function cars() {
    const list = [{ k: "@here", name: "This car (inputs on screen)", base: S.car, overrides: () => Object.assign({}, OV()), team: null }];
    try {
      const packs = typeof CATALOG !== "undefined" ? await CATALOG.load() : {};
      for (const p of Object.values(packs)) for (const c of p.cars) if (c.sim !== false) list.push({ k: `${p.team.id}/${c.id}`, name: `${p.team.name} · ${c.name}${c.year ? " (" + c.year + ")" : ""}`, base: c.base, overrides: () => Object.assign({}, c.overrides || {}), team: p.team, car: c });
    } catch (e) { /* the Garage is optional */ }
    return list;
  }
  const space = async (base) => (O.space[base] = O.space[base] || (await call("design_space", [base, {}])).inputs);

  function estimate(nIn) {
    const g = GOALS[O.goal], e = EFFORT[O.effort], k = Math.min(e.top, nIn);
    const sims = (1 + 2 * nIn) + (e.popsize * k * (e.maxiter + 1) + 2) + 2, n = Math.max(1, O.pick.size);
    return { sims: sims * n, min: Math.max(1, Math.round(sims * n * SEC_PER_SIM * g.cost / 60)) };
  }

  V("optimise", "opt_car", "Optimize the whole car for its track", "Every design choice at once: set-up, layout, aero placement and powertrain. Each car is screened input by input, the inputs that matter are searched together (differential evolution), and the result is checked on all four events and scored at Michigan 2026. Pick older cars from the Garage to see what the same search finds for them.", (b) => {
    const box = el("div", { class: "optc" }); b.append(box);
    const draw = async () => {
      if (!O.cars) { box.replaceChildren(el("div", { class: "muted" }, "Loading the Garage…")); O.cars = await cars(); }
      const here = O.cars[0]; here.base = S.car;
      if (!O.sel || O.sel.base !== S.car) {
        box.replaceChildren(el("div", { class: "muted" }, "Reading this car's design choices…"));
        try { const sp = await space(S.car); O.sel = { base: S.car, keys: new Set(sp.map((i) => i.key)), bounds: {} }; }
        catch (e) { return box.replaceChildren(el("div", { class: "err" }, String(e.message || e))); }
      }
      const sp = O.space[S.car];

      // 1. cars
      const carList = el("div", { class: "optcars" }, O.cars.map((c) => {
        const cb = el("input", { type: "checkbox", checked: O.pick.has(c.k), onchange: () => { cb.checked ? O.pick.add(c.k) : O.pick.delete(c.k); est(); } });
        return el("label", { class: "optcar" }, cb, el("span", {}, c.name), el("em", { class: "tag " + (c.base === "ev" ? "ev" : "ic") }, c.base.toUpperCase()));
      }));
      // 2. goal and track
      const goal = el("select", { onchange: () => { O.goal = goal.value; est(); } }, Object.entries(GOALS).map(([k, g]) => el("option", { value: k }, g.label))); goal.value = O.goal;
      const geo = S.data[S.car].geometry, files = (geo && geo.tracks) || [], choice = Object.assign({}, geo && geo.track_choice, OV()["geom:tracks"] || {}, O.tracks);
      const trackSel = (e) => { const s = el("select", { onchange: () => { O.tracks[e] = s.value; } }, files.filter((f) => f.startsWith(e)).map((f) => el("option", { value: f }, f.replace(/\.csv$/, "").replace(/_/g, " ")))); s.value = choice[e]; return el("label", {}, EVENT_NAMES[e] + " track ", s); };
      // 3. inputs
      const groups = [...new Set(sp.map((i) => i.group))];
      const grpBox = el("div", { class: "optgroups" }, groups.map((g) => {
        const items = sp.filter((i) => i.group === g), all = items.every((i) => O.sel.keys.has(i.key));
        const gcb = el("input", { type: "checkbox", checked: all, onchange: () => { items.forEach((i) => gcb.checked ? O.sel.keys.add(i.key) : O.sel.keys.delete(i.key)); draw(); } });
        return el("details", { class: "optgroup", open: g === "Set-up" }, el("summary", {}, gcb, ` ${g} `, el("small", {}, `${items.filter((i) => O.sel.keys.has(i.key)).length} of ${items.length}`)),
          el("table", { class: "opttab" }, el("tbody", {}, items.map((i) => {
            const u = unitOf(S.car, i.key), bd = O.sel.bounds[i.key] || {};
            const cb = el("input", { type: "checkbox", checked: O.sel.keys.has(i.key), onchange: () => { cb.checked ? O.sel.keys.add(i.key) : O.sel.keys.delete(i.key); est(); } });
            return el("tr", {}, el("td", {}, cb), el("td", {}, i.label), el("td", { class: "muted" }, "now " + disp(i.value, u)),
              el("td", { class: "muted" }, i.options ? `${i.options.length} settings: ${i.options.map((o) => disp(o, u)).join(", ")}` : `range ${disp(bd.lo != null ? bd.lo : i.lo, u)} to ${disp(bd.hi != null ? bd.hi : i.hi, u)}${i.int ? " (whole teeth)" : ""}`));
          }))));
      }));
      const selAll = el("button", { class: "btn ghost small", onclick: () => { sp.forEach((i) => O.sel.keys.add(i.key)); draw(); } }, "Select all");
      const selNone = el("button", { class: "btn ghost small", onclick: () => { O.sel.keys.clear(); draw(); } }, "Clear");
      // 4. effort and go
      const eff = el("div", { class: "seg2" }, Object.entries(EFFORT).map(([k, e]) => el("button", { class: k === O.effort ? "on" : "", onclick: () => { O.effort = k; draw(); } }, e.label)));
      const estBox = el("span", { class: "muted" });
      const est = () => { const n = O.sel.keys.size, e = estimate(n); estBox.textContent = `${n} inputs · ${O.pick.size} car(s) · about ${e.sims} simulations, roughly ${e.min} min in the browser`; };
      const go = el("button", { class: "btn primary", disabled: O.busy, onclick: () => start() }, O.busy ? "Running…" : "Optimize");
      const stop = el("button", { class: "btn ghost small", hidden: !O.busy, onclick: () => { O.stop = true; stop.textContent = "Stopping after this step…"; } }, "Stop");
      est();
      box.replaceChildren(
        el("div", { class: "optstep" }, el("h4", {}, "1 · Cars"), carList, el("div", { class: "sub" }, "Older cars (CT-14, CT-15, CT-16…) appear here once they are added in the Garage with the numbers that differ from the CT-17 model.")),
        el("div", { class: "optstep" }, el("h4", {}, "2 · Goal and track"), el("div", { class: "ctl" }, goal), el("div", { class: "ctl" }, trackSel("autocross"), trackSel("endurance"))),
        el("div", { class: "optstep" }, el("h4", {}, "3 · Design choices to vary"), el("div", { class: "ctl" }, selAll, selNone, el("span", { class: "muted" }, "Measured properties (tire grip, engine VE, drag coefficients, mass) are not varied: an optimizer only learns that more is better.")), grpBox,
          O.cars.some((c) => O.pick.has(c.k) && c.base !== S.car) ? el("div", { class: "sub" }, `Cars of the other class use the same kinds of choices from their own model.`) : null),
        el("div", { class: "optstep" }, el("h4", {}, "4 · Run"), el("div", { class: "ctl" }, eff, go, stop, estBox)),
        results());
    };
    O.redraw = draw; draw();
  }, { wide: true, first: true });

  // ---- running
  async function start() {
    const picks = O.cars.filter((c) => O.pick.has(c.k));
    if (!picks.length) return alert("Pick at least one car.");
    if (!O.sel.keys.size) return alert("Pick at least one design choice.");
    const e = estimate(O.sel.keys.size);
    if (e.min > 6 && !confirm(`About ${e.sims} simulations, roughly ${e.min} minutes in this browser tab. Keep the tab open. Start?`)) return;
    O.busy = true; O.stop = false; O.runs = []; O.redraw();
    const g = GOALS[O.goal], ef = EFFORT[O.effort];
    for (const c of picks) {
      if (O.stop) break;
      const run = { car: c, status: "screening", started: Date.now() }; O.runs.push(run); O.redraw();
      try {
        const sp = await space(c.base);
        const want = sp.filter((i) => O.sel.base === c.base ? O.sel.keys.has(i.key) : true);   // the other class: all its choices
        const ov = c.overrides(); if (Object.keys(O.tracks).length) ov["geom:tracks"] = Object.assign({}, ov["geom:tracks"] || {}, O.tracks);
        setStatus(`Optimizing ${c.name}: screening ${want.length} inputs…`, "busy");
        run.screen = await call("optimise_screen", [c.base, want, ov, g.events, g.objective]); O.redraw();
        if (O.stop) { run.status = "stopped"; break; }
        const ranked = run.screen.rows.filter((r) => r.best_gain != null && r.best_gain > 1e-6).sort((a, b) => b.best_gain - a.best_gain).slice(0, ef.top);
        const items = ranked.map((r) => want.find((i) => i.key === r.key));
        if (!items.length) { run.status = "done"; run.note = "No single input improved the goal inside its range: this car is at a local best for these choices."; O.redraw(); continue; }
        run.status = "searching"; O.redraw();
        setStatus(`Optimizing ${c.name}: searching ${items.length} inputs together…`, "busy");
        run.search = await call("optimise_search", [c.base, items, ov, g.events, g.objective, ef.maxiter, ef.popsize, 1]); O.redraw();
        run.status = "checking"; O.redraw();
        setStatus(`Optimizing ${c.name}: checking at Michigan…`, "busy");
        run.before = await call("run", [c.base, ov, null, false]);
        run.after = await call("run", [c.base, Object.assign({}, ov, run.search.best_overrides), null, false]);
        run.overrides = Object.assign({}, ov, run.search.best_overrides);
        run.status = "done";
      } catch (err) { run.status = "failed"; run.error = String(err.message || err); }
      run.s = (Date.now() - run.started) / 1000; O.redraw();
    }
    O.busy = false; setStatus(O.stop ? "Optimization stopped." : "Optimization finished.", "ok"); O.redraw();
  }

  // ---- results
  const total = (r) => r ? Object.values(r.events).reduce((a, e) => a + (e.points || 0), 0) : null;
  function results() {
    if (!O.runs.length) return null;
    const out = el("div", { class: "optstep" }, el("h4", {}, "Results"));
    const done = O.runs.filter((r) => r.after);
    if (done.length > 1 || (done.length && O.runs.length > 1)) {
      out.append(table({ columns: ["car", "Michigan points before", "after", "gain", "projected place before", "after"],
        rows: done.map((r) => { const pb = place(r.car.base, total(r.before)), pa = place(r.car.base, total(r.after)); return [r.car.name, total(r.before), total(r.after), total(r.after) - total(r.before), pb, pa]; }) }));
    }
    for (const r of O.runs) out.append(runCard(r));
    return out;
  }
  function place(base, pts) {
    if (typeof COMP_MI === "undefined" || !COMP_MI || pts == null) return "–";
    const C = COMP_MI[base], uc = C.teams.find((t) => /Connecticut/.test(t.team)), stat = ["cost", "presentation", "design"].reduce((a, k) => a + (uc[k] || 0), 0);
    return 1 + C.teams.filter((t) => t !== uc && (t.total || 0) > stat + pts).length;
  }
  function runCard(r) {
    const c = r.car, head = el("div", { class: "optrun-h" }, el("b", {}, c.name), el("span", { class: "tag " + (r.status === "done" ? "ok" : r.status === "failed" ? "miss" : "ph") }, r.status), r.s ? el("span", { class: "muted" }, `${Math.round(r.s)} s`) : null);
    const body = el("div", { class: "optrun" }, head);
    if (r.error) body.append(el("div", { class: "err" }, r.error));
    if (r.note) body.append(el("div", { class: "sub" }, r.note));
    if (r.screen) {
      const rows = r.screen.rows.filter((x) => x.swing != null).sort((a, b) => (b.best_gain || 0) - (a.best_gain || 0)), p = plotDiv("short"), u = r.screen.objective === "points" ? "points" : "s";
      const sc = u === "s" ? -1 : 1;
      body.append(el("div", { class: "sub" }, `Screening: each input alone at the bottom and the top of its range. Base: ${fmt(sc * r.screen.base, 5)} ${u}.`), p);
      p.style.height = Math.max(220, 40 + rows.length * 18) + "px";
      plot(p, [{ type: "bar", orientation: "h", y: rows.map((x) => x.label), x: rows.map((x) => sc * x.d_lo), name: "bottom of range", marker: { color: "#7fadea" }, hovertemplate: "%{y}, bottom: %{x:.3g}<extra></extra>" },
        { type: "bar", orientation: "h", y: rows.map((x) => x.label), x: rows.map((x) => sc * x.d_hi), name: "top of range", marker: { color: "#ee6921" }, hovertemplate: "%{y}, top: %{x:.3g}<extra></extra>" }],
        { barmode: "group", hovermode: "closest", yaxis: { autorange: "reversed", automargin: true }, xaxis: { title: `change in ${u === "s" ? "time [s] (negative is faster)" : "points"}` }, margin: { l: 10, r: 10, t: 28, b: 40 } });
    }
    if (r.search) {
      const s = r.search, u = s.objective === "points" ? "points" : "s", sc = u === "s" ? -1 : 1, h = plotDiv("short");
      const moved = s.changes.filter((x) => Math.abs((x.to || 0) - (x.from || 0)) > 1e-9);
      const stb = s.stability && s.stability.limit != null ? ` Stability limit: the least stability margin on a lap may not drop below ${fmt(100 * s.stability.limit, 3)} % (the car as built: ${fmt(100 * s.stability.base_min, 3)} %${s.stability.best_min != null ? `, this setup: ${fmt(100 * s.stability.best_min, 3)} %` : ""}); ${s.stability.rejected} candidate${s.stability.rejected === 1 ? " was" : "s were"} rejected for it.` : "";
      body.append(el("div", { class: "sub" }, `Search: ${s.simulations} simulations. Goal ${fmt(sc * s.base, 5)} → ${fmt(sc * s.best, 5)} ${u}.${stb}`),
        table({ columns: ["input", "now", "optimized", "range", ""], rows: s.changes.map((x) => { const un = unitOf(c.base, x.key); return [x.label, disp(x.from, un), el("b", {}, disp(x.to, un)), `${disp(x.lo, un)} to ${disp(x.hi, un)}`, x.at_bound ? el("span", { class: "tag ph", title: "The best value is at the end of the range: a wider range may find more" }, "at the limit") :el("span")]; }) }, { fmtCell: (v) => v instanceof Node ? v : fmt(v) }), h);
      plot(h, [line(s.history.map((_, i) => i + 1), s.history.map((v) => sc * v), "best so far")], { xaxis: { title: "simulation" }, yaxis: { title: u === "s" ? "time [s]" : "points" } });
      if (!moved.length) body.append(el("div", { class: "sub" }, "The search found nothing better than the car as it is."));
    }
    if (r.before && r.after) {
      body.append(el("div", { class: "sub" }, "Checked on all four events, scored at Michigan 2026:"),
        table({ columns: ["event", "time before", "after", "points before", "after"], rows: Object.keys(r.after.events).map((e) => { const a = r.before.events[e] || {}, z = r.after.events[e] || {}; return [EVENT_NAMES[e] || e, a.time_s, z.time_s, a.points, z.points]; })
          .concat([["Total", null, null, total(r.before), total(r.after)]]) }));
      const acts = el("div", { class: "ctl" });
      acts.append(el("button", { class: "btn navy", onclick: () => { S.overrides[c.base] = Object.assign({}, r.overrides); location.hash = `${c.base}/overview`; if (c.base === S.car) render(); pending(); setStatus(`The optimized ${c.name} is in the car. Press Run simulation for its full results.`, "ok"); } }, "Open the optimized car"));
      if (typeof CATALOG !== "undefined" && CATALOG.addCar) acts.append(el("button", { class: "btn ghost", onclick: async () => {
        const team = c.team ? c.team.id : "uconn", base = c.car || { id: `ct17-${c.base}`, name: c.base === "ev" ? "CT-17 EV" : "CT-17 IC", year: 2026, base: c.base };
        const id = `${base.id}-opt-${Date.now().toString(36)}`;
        await CATALOG.addCar(team, { id, name: `${base.name} optimized`, year: base.year || 2026, base: c.base, status: "concept", notes: `Whole-car optimization for ${GOALS[O.goal].label.toLowerCase()} (${EFFORT[O.effort].label.toLowerCase()} effort). ${total(r.before).toFixed(1)} → ${total(r.after).toFixed(1)} Michigan points.`, overrides: r.overrides, events: Object.fromEntries(Object.entries(r.after.events).map(([e, d]) => [e, { time_s: d.time_s, points: d.points }])) });
        setStatus(`Saved to the Garage as ${base.name} optimized.`, "ok"); } }, "Save to the Garage"));
      body.append(acts);
    }
    return body;
  }
  // the Michigan field for "projected place" (fullcar.js loads it too; a second fetch is cached by the browser)
  let COMP_MI = null; window.addEventListener("DOMContentLoaded", () => { getJSON("assets/data/competition/michigan2026.json").then((d) => { COMP_MI = d; }, () => {}); });
})();
