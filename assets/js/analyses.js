/* Analyses that run on demand from main's packages and are not part of a normal run:
   dynamic tires (fsae_vd.tire_dynamic), suspension link loads (fsae_susp) and which inputs move the lap
   (fsae_compare/lap_effect.csv). Each card calls one bridge function in assets/py/lapsim_web.py. */
(() => {
  const CACHE = {};                                         // bridge function -> {key, data}
  const key = () => S.car + "|" + JSON.stringify(Object.entries(OV()).sort());
  const WHEEL = { fo: "front outside", fi: "front inside", ro: "rear outside", ri: "rear inside" };
  const WCOL = { fo: PAL[0], fi: "#7fadea", ro: PAL[1], ri: "#f4a77f" };
  const stale = (fn) => CACHE[fn] && CACHE[fn].key !== key();

  /* A "Run" button that calls fn(args), keeps the answer for this car and these inputs, and draws it. */
  function runner(b, fn, args, label, draw, note) {
    const out = el("div"), go = el("button", { class: "btn navy" }, label);
    const show = () => {
      const c = CACHE[fn]; if (!c || c.car !== S.car) return out.replaceChildren(el("div", { class: "muted" }, note || "Not run yet for this car."));
      try { draw(out, c.data); } catch (e) { out.replaceChildren(el("div", { class: "err" }, "Could not draw: " + (e.message || e))); }
      if (stale(fn)) out.prepend(el("div", { class: "gmsg" }, "Inputs have changed since this was run. Run it again to update."));
    };
    go.onclick = async () => {
      go.disabled = true; out.replaceChildren(el("div", { class: "muted" }, "Running… progress shows in the status bar."));
      try { setStatus(label + "…", "busy"); CACHE[fn] = { car: S.car, key: key(), data: await call(fn, args()) }; setStatus(label + ": done.", "ok"); show(); }
      catch (e) { out.replaceChildren(el("div", { class: "err" }, String(e.message || e))); setStatus(label + " failed: " + (e.message || e), "err"); }
      go.disabled = false;
    };
    return { go, out, show };
  }
  const select = (opts, value, onchange) => { const s = el("select", { onchange: () => onchange(s.value) }, opts.map(([v, t]) => el("option", { value: v }, t))); s.value = value; return s; };
  const num = (label, v, attrs) => { const i = el("input", Object.assign({ type: "number", value: v, style: "width:78px" }, attrs)); return [el("label", {}, label, " ", i), i]; };
  const wheelTraces = (x, d, scale = 1) => Object.keys(WHEEL).filter((k) => d && d[k]).map((k) => line(x, d[k].map((v) => v == null ? null : v * scale), WHEEL[k], { line: { width: 1.7, color: WCOL[k] } }));

  // ------------------------------------------------------------------ tires: deformation, slip, temperature
  const TD_CH = [["T_surf", "tread surface temperature [°C]"], ["T_carc", "carcass temperature [°C]"], ["p_kPa", "hot inflation pressure [kPa]"],
    ["grip_T", "grip factor from temperature [-]"], ["dz_mm", "vertical deflection [mm]"], ["R_loaded_mm", "loaded radius [mm]"],
    ["patch_len_mm", "contact patch length [mm]"], ["contact_kPa", "mean contact pressure [kPa]"], ["carcass_x_mm", "carcass deflection, longitudinal [mm]"],
    ["carcass_y_mm", "carcass deflection, lateral [mm]"], ["tread_mm", "largest tread (bristle) deflection [mm]"], ["slide_pct", "sliding share of the patch [%]"],
    ["util", "tire use (1 = friction limit) [-]"], ["kappa", "slip ratio [-]"], ["alpha_deg", "slip angle [deg]"], ["Fz", "vertical load [N]"], ["Fx", "longitudinal force [N]"], ["Fy", "lateral force [N]"]];
  const TDS = { ch: ["T_surf", "dz_mm", "slide_pct"], bch: "kappa" };
  V("tires", "td_lap", "Dynamic tires around the lap", "Deflection, contact patch, carcass and tread deformation, sliding, temperature and hot pressure of each tire while it makes the lap's forces (fsae_vd.tire_dynamic). Then a straight-line stop with wheel spin and lock-up. Parameters marked ASSUMED in tire_dynamics are typical 10-inch FSAE values until measured.", (b) => {
    const evSel = el("select", {}, ["autocross", "endurance", "skidpad", "acceleration"].map((e) => el("option", { value: e }, EVENT_NAMES[e])));
    evSel.value = TDS.event || "autocross"; evSel.onchange = () => (TDS.event = evSel.value);
    const [lv, v0] = num("stop from [km/h]", TDS.v0 || 100, { min: 30, max: 140 }), abs = el("input", { type: "checkbox" });
    const r = runner(b, "tire_dynamics", () => [S.car, OV(), evSel.value, +v0.value, abs.checked], "Run dynamic tires", (out, d) => {
      const pick = el("div", { class: "chips" }, el("span", { class: "lbl" }, "Channels"));
      const p = plotDiv(), bp = plotDiv(), peaks = el("div");
      const draw = () => {
        pick.replaceChildren(el("span", { class: "lbl" }, "Channels"), ...TD_CH.map(([k, t]) => el("button", { class: "chip" + (TDS.ch.includes(k) ? " on" : ""), onclick: () => { TDS.ch = TDS.ch.includes(k) ? TDS.ch.filter((x) => x !== k) : [...TDS.ch, k]; draw(); } }, t.replace(/ \[.*\]$/, ""))));
        const ch = TD_CH.filter(([k]) => TDS.ch.includes(k) && d.lap[k] && Object.keys(d.lap[k]).length);
        if (!ch.length) { p.replaceChildren(el("div", { class: "muted" }, "Pick a channel.")); return; }
        const n = ch.length, gap = 0.06, h = (1 - gap * (n - 1)) / n, traces = [], L = { grid: { rows: n, columns: 1, pattern: "independent" }, hovermode: "x unified" };
        ch.forEach(([k, t], i) => { const ax = i ? String(i + 1) : "", top = 1 - i * (h + gap);
          wheelTraces(d.lap.s, d.lap[k]).forEach((tr) => traces.push(Object.assign(tr, { xaxis: "x" + ax, yaxis: "y" + ax, showlegend: i === 0, legendgroup: tr.name })));
          L["yaxis" + ax] = { domain: [Math.max(0, top - h), top], title: t };
          L["xaxis" + ax] = { anchor: "y" + ax, matches: i ? "x" : undefined, showticklabels: i === n - 1, title: i === n - 1 ? "distance [m]" : "" }; });
        p.style.height = Math.max(260, 70 + n * 160) + "px"; plot(p, traces, L);
      };
      const bdraw = () => {
        const t = d.braking.trace, k = TDS.bch, lab = (TD_CH.find((c) => c[0] === k) || [k, k])[1];
        plot(bp, [line(t.t, t.v, "car speed [km/h]", { line: { width: 2.2, color: "#0B2152" } }), ...wheelTraces(t.t, t.wheel_v).map((tr) => Object.assign(tr, { name: tr.name + " wheel speed", line: Object.assign(tr.line, { dash: "dot" }) })),
          ...wheelTraces(t.t, t[k]).map((tr) => Object.assign(tr, { yaxis: "y2", showlegend: false }))],
          { grid: { rows: 2, columns: 1, pattern: "independent" }, yaxis: { domain: [0.55, 1], title: "speed [km/h]" }, yaxis2: { domain: [0, 0.45], title: lab, anchor: "x2" }, xaxis: { showticklabels: false, anchor: "y" }, xaxis2: { title: "time [s]", matches: "x", anchor: "y2" } });
        bp.style.height = "460px";
      };
      const pk = TD_CH.filter(([k]) => d.peaks[k]).map(([k, t]) => [t, ...Object.keys(WHEEL).map((w) => d.peaks[k][w])]);
      peaks.replaceChildren(table({ columns: ["largest along the lap", ...Object.values(WHEEL)], rows: pk }));
      const s = d.braking.summary, bsel = select(TD_CH.filter(([k]) => d.braking.trace[k]).map(([k, t]) => [k, t.replace(/ \[.*\]$/, "")]), TDS.bch, (v) => { TDS.bch = v; bdraw(); });
      out.replaceChildren(el("div", { class: "sub" }, `${EVENT_NAMES[d.event]}: ${fmt(d.time_s, 5)} s on the quasi-steady lap. Solved in ${fmt(d.solve_s, 3)} s.`), pick, p,
        el("h4", { style: "margin:16px 0 4px" }, `Straight-line stop from ${fmt(s.v0_kph, 3)} km/h`),
        el("div", { class: "sub" }, `${fmt(s.stop_distance_m, 3)} m in ${fmt(s.stop_time_s, 3)} s, peak ${fmt(s.peak_decel_g, 3)} g (mean ${fmt(s.mean_decel_g, 3)} g). Wheels locked: front ${fmt(s.front_locked_s, 2)} s, rear ${fmt(s.rear_locked_s, 2)} s${s.ideal_abs ? " (slip-controlled brakes)" : ""}.`),
        el("div", { class: "ctl" }, el("label", {}, "Lower plot ", bsel)), bp,
        el("details", {}, el("summary", {}, "Peaks, stop summary, parameters and notes"), peaks, kvTable(s), kvTable(d.params), el("ul", { class: "muted" }, d.notes.map((n) => el("li", {}, n)))));
      draw(); bdraw();
    }, "Not run yet for this car. One event plus a braking simulation: about half a minute in the browser.");
    b.append(el("div", { class: "ctl" }, el("label", {}, "Event ", evSel), lv, el("label", {}, abs, " slip-controlled brakes (ideal ABS)"), r.go), r.out); r.show();
  }, { wide: true });

  // ------------------------------------------------------------------ suspension: link loads and tube checks
  const LS = { wheel: "fo", lf: 1.5 };
  V("suspension", "link_loads", "Link loads and tube safety factors", "Force in each of the six links of a corner (four A-arm legs, tie rod, pull/push rod) from statics along the events, and each tube's yield and Euler-buckling safety factor under the peak times a load factor (fsae_susp). Quasi-steady lap loads only: no kerbs or bumps. A-arm and tie-rod tube sizes are ASSUMED until the real ones are entered.", (b) => {
    const [ll, lf] = num("load factor", LS.lf, { min: 1, max: 4, step: 0.1 });
    lf.onchange = () => (LS.lf = +lf.value);
    const r = runner(b, "suspension_loads", () => [S.car, OV(), ["acceleration", "skidpad", "autocross"], +lf.value], "Run link loads", (out, d) => {
      const c = d.check, iSF = c.columns.indexOf("lowest_SF");
      const tbl = table(c, { fmtCell: (v, col) => col === "lowest_SF" || col === "yield_SF" || col === "buckling_SF"
        ? el("span", { class: "tag " + (v == null ? "ok" : v < 1.5 ? "miss" : v < 2.5 ? "ph" : "ok") }, v == null ? "∞" : fmt(v, 3)) : fmt(v) });
      const worst = c.rows.filter((r) => r[iSF] != null).sort((a, b) => a[iSF] - b[iSF])[0];
      const p = plotDiv(), sel = select(Object.entries(WHEEL), LS.wheel, (v) => { LS.wheel = v; drawTr(); });
      const drawTr = () => { const a = d.autocross; if (!a || !a.wheels) return p.replaceChildren(el("div", { class: "muted" }, "No autocross lap.")); const T = a.wheels[LS.wheel];
        plot(p, a.links.map((n, j) => line(a.s, T[j], n, { line: { width: 1.6, color: PAL[j % PAL.length] } })), { xaxis: { title: "distance [m]" }, yaxis: { title: "link force [N], + tension" } }); };
      out.replaceChildren(el("div", { class: "sub" }, `Events: ${d.events.map((e) => EVENT_NAMES[e]).join(", ")}. Loads times ${fmt(d.load_factor, 3)}.` + (worst ? ` Lowest safety factor: ${fmt(worst[iSF], 3)}, ${worst[0]} ${worst[1]}.` : "")), tbl,
        el("h4", { style: "margin:16px 0 4px" }, "Link forces around the autocross lap"), el("div", { class: "ctl" }, el("label", {}, "Wheel ", sel)), p,
        el("details", {}, el("summary", {}, "Peak tension and compression, and where they happen (before the load factor)"), table(d.peaks)));
      drawTr();
    }, "Not run yet for this car. Three events and the statics of both axles: a few seconds.");
    b.append(el("div", { class: "ctl" }, ll, r.go), r.out); r.show();
  }, { wide: true });

  // ------------------------------------------------------------------ which inputs move the lap
  const LE = { q: "", moves: "yes" };
  V("studies", "lap_effect", "Which inputs move the lap", "Every value of the IC car config nudged by 10 % (a switch flipped) with all four events and efficiency re-run (tools/audit_lap_effect.py on main). Inputs marked 'no' do not change the quasi-steady lap: their effect, if any, is in a subsystem analysis (damping, brake hardware, tire temperature…). Largest change is in seconds or points, whichever moved most. Click an input to find it under All inputs.", (b) => {
    const out = el("div", { class: "muted" }, "Loading…"), q = el("input", { type: "search", placeholder: "Filter, e.g. spring, aero, gear", value: LE.q, style: "min-width:220px" });
    const mv = select([["all", "all"], ["yes", "moves the lap"], ["no", "does not"], ["error", "errored"]], LE.moves, (v) => { LE.moves = v; draw(); });
    const draw = () => { const d = CACHE.lap_effect && CACHE.lap_effect.data; if (!d) return;
      const t = d.rows, ix = Object.fromEntries(t.columns.map((c, i) => [c, i])), s = LE.q.toLowerCase();
      const rows = t.rows.filter((r) => (LE.moves === "all" || r[ix.moves_lap] === LE.moves) && (!s || String(r[ix.key]).toLowerCase().includes(s)))
        .sort((a, b) => (b[ix.largest_change] > 1000 ? -1 : b[ix.largest_change] || 0) - (a[ix.largest_change] > 1000 ? -1 : a[ix.largest_change] || 0))
        .map((r) => { const inp = S.car === "ic" && typeof inputOf === "function" ? inputOf(r[ix.site_key]) : null;
          const name = el("span", {}, inp && inp.note ? inp.note : pretty(String(r[ix.key]).split(".").pop()), el("small", { class: "muted", style: "display:block;font-size:11px" }, r[ix.site_key]));
          const big = r[ix.largest_change] > 1000;            // the nudge made an event fail (e.g. a 0 -> 0.1 m tie-rod change)
          return [inp ? el("a", { href: "#", title: "Show this input under All inputs", onclick: (e) => { e.preventDefault(); S.inputsFilter = r[ix.site_key]; location.hash = `${S.car}/inputs`; } }, name) : name,
            r[ix.moves_lap], big ? el("span", { title: "The audit's nudge made an event fail, so this number is not a real time change" }, "nudge broke a run") : r[ix.largest_change], r[ix.status]]; });
      const yes = t.rows.filter((r) => r[ix.moves_lap] === "yes").length;
      out.className = ""; out.replaceChildren(el("div", { class: "sub" }, `${yes} of ${t.rows.length} inputs move the lap. Showing ${rows.length}.` + (S.car === "ev" ? " The audit was run on the IC car; most chassis inputs are shared with the EV." : "")),
        table({ columns: ["input", "moves the lap", "largest change", "status"], rows }, { fmtCell: (v, c) => v instanceof Node ? v : c === "moves the lap" ? el("span", { class: "tag " + (v === "yes" ? "ok" : v === "no" ? "ph" : "miss") }, v) : fmt(v) })); };
    q.oninput = () => { LE.q = q.value; draw(); };
    b.append(el("div", { class: "ctl" }, q, el("label", {}, "Show ", mv)), out);
    if (CACHE.lap_effect) draw();
    else call("lap_effect", []).then((d) => { CACHE.lap_effect = { car: "*", key: "*", data: d }; draw(); }, (e) => out.replaceChildren(el("div", { class: "err" }, String(e.message || e))));
  }, { wide: true });
})();
