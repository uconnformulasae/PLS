/* Engine studio: the CT-17 IC's restricted Yamaha R6, animated cycle by cycle, in the look of the wing studio
   (navy blueprint, mono tags, chapter bar):

     1 Engine        the four cylinders turning: pistons, rods, the flat-plane crank, valves, spark, the gas in each
                     cylinder, the 20 mm restrictor and plenum, and the titanium 4-2-1 exhaust
     2 Cycle         cylinder pressure against volume and crank angle, the burn, the valve lifts, knock
     3 Crank torque  each cylinder's gas torque, the reciprocating inertia, the shaft torque and the speed ripple
     4 Dyno          full-throttle torque and power with your settings, for the car as it stands, and the motor dyno
     5 Shift & launch a standing start through the six gears on the pneumatic paddle shifter, on the custom dash

   The model is fsae_pt.cycle (crank-angle R6, calibrated to the mean-value engine the lap uses) through the bridge's
   engine_cycle and engine_launch. Settings the powertrain config has (restrictor, fuel, lambda, runner, primary, rev
   limit) go into the car as inputs; spark, burn and compression ratio as the engine torque scale they cause.
   Uses the colours and helpers of wingstory.js (loaded before this file). */
"use strict";

const ENG = { step: 0, rpm: 9000, throttle: 1, set: {}, slow: 1 / 300, play: true, theta: 0, res: null, key: null, busy: null, err: null,
  launch: null, launchKey: null, launchBusy: null, launchErr: null, lt: 0, cache: {} };
const ENG_STEPS = [["engine", "Engine"], ["cycle", "Cycle"], ["torque", "Crank torque"], ["dyno", "Dyno"], ["launch", "Shift & launch"]];
const ENG_SPEC = { hp: 85, t060: 2.9, weight_lb: 477, cc: 599 };     // the CT-17 IC spec sheet
const ENG_CYL_COL = { 1: "#ee6921", 2: "#2dd4bf", 3: "#7c9cff", 4: "#facc15" };
const ENG_SLOW = [[1 / 1000, "1/1000"], [1 / 300, "1/300"], [1 / 100, "1/100"], [1 / 30, "1/30"]];
const ENG_KEYS = { restrictor_mm: ["pt:intake.restrictor_diameter", 1e-3], fuel: ["pt:fuel.type", null], lambda: ["pt:engine.lambda_wot", 1],
  runner_in: ["pt:engine.intake_runner_length", 0.0254], primary_m: ["pt:engine.exhaust_primary_length", 1], rev_limit: ["pt:engine.rev_limit", 1] };
const engStroke = (ph) => (ph < -180 ? "INTAKE" : ph < 0 ? "COMPRESSION" : ph < 180 ? "POWER" : "EXHAUST");
const engWrap = (a) => ((((a + 360) % 720) + 720) % 720) - 360;           // crank angle of a cylinder's own cycle, -360..360

/* ------------------------------------------------------------------ the solve (cached on the settings) */
function engArgs() { return [Object.assign({}, ENG.set), ENG.rpm, ENG.throttle, Object.assign({}, S.overrides.ic)]; }
function engSolve() {
  const args = engArgs(), key = JSON.stringify(args);
  if (ENG.res && ENG.key === key) return Promise.resolve(ENG.res);
  if (ENG.cache[key]) { ENG.res = ENG.cache[key]; ENG.key = key; return Promise.resolve(ENG.res); }
  if (ENG.busy) return ENG.busy.then(() => engSolve());
  setStatus("Running the R6 cycle in your browser…", "busy");
  ENG.busy = call("engine_cycle", args).then((r) => { ENG.cache[key] = r; ENG.res = r; ENG.key = key; ENG.err = null; setStatus("Engine cycle solved.", "ok"); return r; },
    (e) => { ENG.err = String(e.message || e); setStatus("The engine could not be solved: " + ENG.err, "err"); throw e; }).finally(() => { ENG.busy = null; });
  return ENG.busy;
}
function engLaunch() {
  const args = [Object.assign({}, ENG.set), Object.assign({}, S.overrides.ic)], key = JSON.stringify(args);
  if (ENG.launch && ENG.launchKey === key) return Promise.resolve(ENG.launch);
  if (ENG.launchBusy) return ENG.launchBusy;
  setStatus("Launching the car down a straight in your browser…", "busy");
  ENG.launchBusy = call("engine_launch", args).then((r) => { ENG.launch = r; ENG.launchKey = key; ENG.launchErr = null; ENG.lt = 0; setStatus("Launch solved.", "ok"); return r; },
    (e) => { ENG.launchErr = String(e.message || e); setStatus("The launch could not be solved: " + ENG.launchErr, "err"); throw e; }).finally(() => { ENG.launchBusy = null; });
  return ENG.launchBusy;
}
/* The studio's settings as the car's inputs (SI), and the torque scale for spark, burn and compression ratio. */
function engOverrides(r) {
  const out = {};
  for (const [k, [key, sc]] of Object.entries(ENG_KEYS)) if (ENG.set[k] != null && ENG.set[k] !== "") out[key] = sc == null ? ENG.set[k] : +(ENG.set[k] * sc).toPrecision(6);
  if (["spark_btdc", "burn_deg", "cr"].some((k) => ENG.set[k] != null) && r && r.torque_scale) out["pt:engine.torque_scale"] = +(r.torque_scale_now * r.torque_scale).toPrecision(5);
  return out;
}

V("powertrain", "enginestudio", "Engine studio", "The Yamaha R6 of the CT-17 IC, cycle by cycle: the cylinders turning, the pressure in each one, the torque on the crank, the dyno curves and a launch through the paddle shifter. Change the restrictor, fuel, mixture, spark, compression or the tuned lengths and watch it all follow, solved in your browser.", (b) => {
  const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps" }), title = el("div", { class: "stu-title" });
  const cv = el("canvas", { class: "stu-canvas" }), stage = el("div", { class: "stu-stage" }, cv), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
  const root = el("section", { class: "panel bp stu eng" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
    head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
  b.append(root);
  const ctl = el("div"), out = el("div");
  side.append(ctl, out);
  const redraw = () => { drawHead(); drawSteps(); drawTitle(); drawCtl(); drawOut(); drawFoot(); };
  const refresh = () => { drawHead(); drawTitle(); drawOut(); };
  let timer = 0;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => { engSolve().then(() => { if (cv.isConnected) refresh(); if (ENG.step === 4) runLaunch(); }, () => { if (cv.isConnected) refresh(); }); }, 260); };
  const runLaunch = () => engLaunch().then(() => { if (cv.isConnected) refresh(); }, () => { if (cv.isConnected) refresh(); });
  const R = () => ENG.res, Pt = () => ENG.res.point, C = () => ENG.res.config;

  function drawHead() {
    const r = R();
    head.replaceChildren(el("span", { class: "stu-tag" }, "CT-17 IC · YAMAHA R6"),
      el("span", { class: "stu-view" }, ENG_STEPS[ENG.step][1].toUpperCase() + (r ? ` · ${fmtN(ENG.rpm)} RPM · ${fmtN(100 * ENG.throttle)} % THROTTLE` : "")),
      el("div", { class: "rc-seg small" }, el("button", { class: ENG.play ? "on" : "", onclick: () => { ENG.play = !ENG.play; drawHead(); } }, ENG.play ? "Pause" : "Play")),
      el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
  }
  function drawSteps() {
    steps.replaceChildren(...ENG_STEPS.map(([id, t], i) => el("button", { class: (i === ENG.step ? "on " : "") + (i < ENG.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${t}`))));
  }
  function go(i) { ENG.step = i; t0.at = performance.now(); redraw(); if (i === 4) runLaunch(); }

  // ---------------------------------------------------------------- headline for each step: what it is, computed
  function headline() {
    const r = R();
    if (!r) return [ENG.err ? "The engine could not be solved." : "Starting the R6…", ENG.err || "The first run downloads the Python runtime; the cycle itself takes a fraction of a second."];
    const p = Pt(), c = C(), ms = 120000 / ENG.rpm;
    if (ENG.step === 0) return [`${fmtN(c.displacement_cc)} cc, four cylinders, ${fmtN(ENG.rpm)} rpm: ${fmtN(p.torque, 1)} N·m and ${fmtN(p.power_hp, 1)} hp at the crank.`,
      `Each cylinder fires once every two turns, in the order 1-2-4-3, so one fires every 180°. At this speed a whole cycle takes ${fmtN(ms, 1)} ms. The ${fmtN(ENG.set.restrictor_mm ?? c.restrictor_mm, 1)} mm restrictor ${p.choked ? "is choked: the air through it is at the speed of sound" : `holds the plenum at ${fmtN(p.map / 1e5, 2)} bar`}.`];
    if (ENG.step === 1) return [`${fmtN(p.p_max_bar)} bar peak, ${fmtN(p.p_max_atdc)}° after top dead centre; ${fmtN(p.imep_net_bar, 1)} bar of work per stroke.`,
      `Spark ${fmtN(p.spark_btdc)}° before top centre (best for this burn: ${fmtN(p.mbt_btdc)}°). The loop's area is the work: ${fmtN(p.imep_gross_bar, 1)} bar from compression and power, less ${fmtN(p.imep_gross_bar - p.imep_net_bar, 2)} bar to pump the air in and out. Knock: ${fmtN(100 * p.knock)} % of the way to the end gas lighting by itself.`];
    if (ENG.step === 2) { const ts = p.torque_shaft, lo = Math.min(...ts), hi = Math.max(...ts), rip = engRipple();
      return [`The crank sees ${fmtN(lo)} to ${fmtN(hi)} N·m every 180°; it averages ${fmtN(p.torque, 1)} N·m.`,
        `Gas pressure pushes on each crank pin through its rod; the pistons' own mass (${fmtN(215)} g each) speeding up and slowing down adds a torque that averages to zero. On the crank and clutch alone the speed ripples ±${fmtN(rip, 0)} rpm.`]; }
    if (ENG.step === 3) { const w = r.wot, i = w.power_hp.indexOf(Math.max(...w.power_hp)), j = w.torque.indexOf(Math.max(...w.torque)), d = r.dyno && !r.dyno.error ? Math.max(...r.dyno.power_hp) : null;
      return [`${fmtN(w.power_hp[i], 1)} hp at ${fmtN(w.rpm[i])} rpm, ${fmtN(w.torque[j], 1)} N·m at ${fmtN(w.rpm[j])} rpm.`,
        `Full throttle, ${(ENG.set.fuel || c.fuel) === "e85" ? "E85" : "93-octane gasoline"}, at the track's air (${fmtN(c.ambient_kPa, 1)} kPa).${d ? ` The motor dyno read ${fmtN(d, 1)} hp at sea-level air.` : ""} The spec sheet says ${ENG_SPEC.hp} hp.`]; }
    const L = ENG.launch;
    if (!L) return [ENG.launchErr ? "The launch could not be solved." : "Launching the car…", ENG.launchErr || "A standing start down a straight with this engine, shifting at the best points on the paddles."];
    return [`0–60 mph in ${fmtN(L.t_0_60mph, 2)} s; the spec sheet says ${ENG_SPEC.t060} s.`,
      `${fmtN(L.mass_kg)} kg with the driver. Six gears, ${fmtN(1000 * L.upshift_time)} ms per pneumatic upshift (the ignition is cut while the gear changes). 75 m acceleration event: ${fmtN(L.fsae_accel_s, 2)} s.`];
  }
  function drawTitle() { const [h, s] = headline(); title.replaceChildren(el("h2", {}, h), el("p", {}, s)); }
  function drawFoot() {
    foot.textContent = ["CRANK-ANGLE MODEL ON THE MEAN-VALUE R6 THE LAP USES · SLOW MOTION · SECTION THROUGH EACH CYLINDER'S VALVES",
      "SINGLE-ZONE CYCLE, WIEBE BURN, DOUAUD–EYZAT KNOCK · CALIBRATED TO THE MEAN-VALUE MODEL AT THE BASE SPARK, BURN AND COMPRESSION",
      "GAS TORQUE = (PRESSURE − CRANKCASE) × PISTON AREA × dx/dθ · FIRING ORDER 1-2-4-3, FLAT-PLANE CRANK",
      "FULL THROTTLE · TEAL: MOTOR DYNO (POWERTRAIN BINDER) AND THE MODEL AT THE DYNO'S AIR · DASHED: THE CAR AS IT STANDS",
      "STANDING START WITH THE CAR'S TIRES, MASS AND GEARING · BEST SHIFT POINTS · IGNITION-CUT UPSHIFT"][ENG.step];
  }

  // ---------------------------------------------------------------- the side: settings and results
  const row = (label, input, unit = "") => el("div", { class: "stu-row" }, el("span", {}, label), input, el("small", {}, unit));
  function slide(label, key, v, lo, hi, step, unit, on, d = 0) {
    const r = el("input", { type: "range", min: lo, max: hi, step, value: v, class: "stu-range", "aria-label": label }), o = el("output", {}, fmtN(+v, d) + unit);
    r.oninput = () => { o.textContent = fmtN(+r.value, d) + unit; on(+r.value); };
    return el("div", { class: "stu-slide eng-slide" }, el("b", {}, label), r, o);
  }
  const cfg = (k, dflt) => (ENG.set[k] != null ? ENG.set[k] : R() ? R().config[{ restrictor_mm: "restrictor_mm", fuel: "fuel", lambda: "lambda_wot", runner_in: "runner_in", primary_m: "primary_m", rev_limit: "rev_limit", cr: "compression_ratio" }[k]] ?? dflt : dflt);
  const setK = (k, v) => { ENG.set[k] = v; changed(); };
  function drawCtl() {
    const p = R() && Pt();
    const fuel = el("select", { class: "stu-num", "aria-label": "Fuel", onchange: () => { setK("fuel", fuel.value); if (fuel.value === "e85" && cfg("restrictor_mm", 20) === 20) setK("restrictor_mm", 19); drawCtl(); } },
      el("option", { value: "gasoline" }, "93 gasoline"), el("option", { value: "e85" }, "E85")); fuel.value = cfg("fuel", "gasoline");
    const rsel = el("select", { class: "stu-num", "aria-label": "Restrictor", onchange: () => setK("restrictor_mm", +rsel.value) }, [18, 19, 20, 21, 22].map((d) => el("option", { value: d }, `${d} mm${d === 20 ? " (gasoline rule)" : d === 19 ? " (E85 rule)" : ""}`)));
    rsel.value = String(cfg("restrictor_mm", 20));
    const sl = el("select", { class: "stu-num", "aria-label": "Slow motion", onchange: () => { ENG.slow = +sl.value; } }, ENG_SLOW.map(([v, t]) => el("option", { value: v }, t))); sl.value = String(ENG.slow);
    const kids = [el("h4", {}, "Operating point"),
      slide("rpm", "rpm", ENG.rpm, 3000, cfg("rev_limit", 13000), 250, "", (v) => { ENG.rpm = v; changed(); }),
      slide("thr", "throttle", 100 * ENG.throttle, 5, 100, 5, " %", (v) => { ENG.throttle = v / 100; changed(); }),
      el("h4", {}, "Intake and fuel"),
      row("Restrictor", rsel),
      row("Fuel", fuel),
      slide("λ", "lambda", cfg("lambda", 0.92), 0.75, 1.1, 0.01, "", (v) => setK("lambda", v), 2),
      slide("run", "runner_in", cfg("runner_in", 4.11), 2, 9, 0.1, " in", (v) => setK("runner_in", v), 1),
      el("h4", {}, "Combustion"),
      slide("adv", "spark_btdc", ENG.set.spark_btdc ?? (p ? p.mbt_btdc : 27), 0, 55, 1, "°", (v) => setK("spark_btdc", v)),
      slide("burn", "burn_deg", ENG.set.burn_deg ?? 52, 30, 80, 1, "°", (v) => setK("burn_deg", v)),
      slide("CR", "cr", cfg("cr", 13.1), 10, 16, 0.1, ":1", (v) => setK("cr", v), 1),
      el("div", { class: "stu-btns", style: "margin-top:6px" }, el("button", { class: "btn small ghost-light", onclick: () => { delete ENG.set.spark_btdc; changed(); setTimeout(drawCtl, 400); } }, "Best spark (MBT)")),
      el("h4", {}, "Titanium exhaust and limits"),
      slide("pri", "primary_m", cfg("primary_m", 0.38), 0.2, 0.8, 0.01, " m", (v) => setK("primary_m", v), 2),
      slide("lim", "rev_limit", cfg("rev_limit", 13000), 11000, 14500, 100, "", (v) => setK("rev_limit", v)),
      el("h4", {}, "Animation"), row("Slow motion", sl, "of real time"),
      el("div", { class: "stu-btns" },
        el("button", { class: "btn small ghost-light", onclick: () => { ENG.set = {}; changed(); setTimeout(drawCtl, 400); } }, "Back to the car's engine"),
        ENG.step < 4 ? el("button", { class: "btn small primary", onclick: () => go(ENG.step + 1) }, `Next: ${ENG_STEPS[ENG.step + 1][1].toLowerCase()} →`) : null)];
    ctl.replaceChildren(...kids.filter(Boolean));
  }
  function drawOut() {
    const r = R();
    if (!r) { out.replaceChildren(el("p", { class: "stu-note" + (ENG.err ? " err" : "") }, ENG.err || "Solving…")); return; }
    const p = Pt(), kv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));
    const kn = p.knock, knock = kn >= 1 ? "KNOCKS" : `${fmtN(100 * kn)} % of the limit`;
    const ov = engOverrides(r), n = Object.keys(ov).length, msg = el("p", { class: "stu-note" });
    const kids = [el("h4", {}, "At this point"),
      kv("Torque at the crank", `${fmtN(p.torque, 1)} N·m`), kv("Power", `${fmtN(p.power_hp, 1)} hp`), kv("Brake mean pressure", `${fmtN(p.bmep_bar, 2)} bar`),
      kv("Peak pressure", `${fmtN(p.p_max_bar)} bar at ${fmtN(p.p_max_atdc)}°`), kv("Knock", knock), kv("Exhaust gas", `${fmtN(p.egt_K - 273.15)} °C`),
      kv("Plenum", `${fmtN(p.map / 1e5, 3)} bar${p.choked ? " · choked" : ""}`), kv("Air per cylinder", `${fmtN(p.m_cyl_mg, 1)} mg`),
      kv("Fuel use (BSFC)", p.bsfc_g_kwh ? `${fmtN(p.bsfc_g_kwh)} g/kWh` : "–"), kv("Brake efficiency", p.eta_brake ? `${fmtN(100 * p.eta_brake, 1)} %` : "–"),
      el("h4", {}, "Into the car"),
      el("p", { class: "stu-note" }, n ? `${n} input${n === 1 ? "" : "s"}: ${Object.keys(ov).map((k) => k.replace("pt:", "")).join(", ")}.` : "Nothing changed from the car's engine."),
      el("div", { class: "stu-btns", style: "margin-top:6px" },
        el("button", { class: "btn small primary", disabled: !n, onclick: () => { Object.assign(S.overrides.ic, ov); ENG.set = {}; ENG.cache = {}; ENG.res = null; msg.textContent = `Put ${n} input${n === 1 ? "" : "s"} in the car. Run the simulation to see the lap.`; if (S.car === "ic") pending(); changed(); setTimeout(drawCtl, 400); } }, "Put into the car"),
        el("button", { class: "btn small ghost-light", onclick: () => { if (S.car !== "ic") return; runSim(); } }, "Run simulation")), msg];
    if (kn >= 1) kids.splice(1, 0, el("p", { class: "stu-note err" }, "The end gas lights by itself before the flame reaches it: back off the spark, enrich the mixture, lower the compression or use E85."));
    out.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- canvas
  const c2 = cv.getContext("2d"), DW = 1280, DH = 720; let raf = 0, last = 0, visible = true;
  cv.width = 1600; cv.height = 900;
  const MONO = (w, s) => `${w} ${s}px 'JetBrains Mono', monospace`;
  const txt = (s, x, y, o = {}) => { c2.globalAlpha = o.alpha ?? 1; c2.font = o.font || MONO(500, 13); c2.fillStyle = o.col || "#fff"; c2.textAlign = o.align || "left"; c2.textBaseline = o.base || "alphabetic"; c2.fillText(s, x, y); c2.globalAlpha = 1; };
  function ground() { c2.fillStyle = WS_C.navy; c2.fillRect(0, 0, DW, DH); c2.strokeStyle = WS_C.grid; c2.lineWidth = 1; for (let x = 0; x <= DW; x += 40) { c2.beginPath(); c2.moveTo(x, 0); c2.lineTo(x, DH); c2.stroke(); } for (let y = 0; y <= DH; y += 40) { c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); } }
  function tag(s, x, y, col = WS_C.orange, align = "left") { c2.font = MONO(600, 13); const w = c2.measureText(s).width + 16, x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x; c2.fillStyle = "rgba(0,14,47,.88)"; c2.fillRect(x0, y - 14, w, 24); c2.strokeStyle = col; c2.lineWidth = 1.4; c2.strokeRect(x0, y - 14, w, 24); txt(s, x0 + 8, y + 3, { font: MONO(600, 13), col }); }
  const lerp = (a, b, f) => a + (b - a) * f, mix = (c1, c2_, f) => `rgb(${[0, 1, 2].map((k) => Math.round(lerp(c1[k], c2_[k], Math.max(0, Math.min(1, f))))).join(",")})`;
  const idx = (ph) => { const n = Pt().theta.length; return ((Math.round(ph + 360) % n) + n) % n; };
  const at = (arr, ph) => arr[idx(ph)];
  const phase = (c) => engWrap(ENG.theta - Pt().fire_at[c]);

  /* chart: series [{pts:[[x,y]], col, w, dash, label, dots}], log axes, fixed ranges, a vertical marker */
  function chart(x, y, w, h, series, o = {}) {
    const all = series.flatMap((s) => s.pts).filter((p) => isFinite(p[0]) && isFinite(p[1]));
    if (!all.length) return null;
    const lx = o.logx, ly = o.logy, tx = (v) => (lx ? Math.log10(v) : v), ty = (v) => (ly ? Math.log10(v) : v);
    const xa = o.xr || [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
    const ys = all.map((p) => p[1]), ya = o.yr || [ly ? Math.min(...ys) : Math.min(0, ...ys), Math.max(...ys) * (ly ? 1.3 : 1.08)];
    const X = (v) => x + w * (tx(v) - tx(xa[0])) / ((tx(xa[1]) - tx(xa[0])) || 1), Y = (v) => y + h - h * (ty(v) - ty(ya[0])) / ((ty(ya[1]) - ty(ya[0])) || 1);
    c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(x, y, w, h);
    if (!ly && ya[0] < 0 && ya[1] > 0) { c2.strokeStyle = "rgba(255,255,255,.18)"; c2.beginPath(); c2.moveTo(x, Y(0)); c2.lineTo(x + w, Y(0)); c2.stroke(); }
    const f = MONO(500, 11), xf = o.xfmt || ((v) => fmtN(v)), yf = o.yfmt || ((v) => fmtN(v));
    txt(o.yl || "", x, y - 10, { col: WS_C.dim, font: f }); txt(o.xl || "", x + w, y + h + 34, { col: WS_C.dim, font: f, align: "right" });
    const xt = o.xticks || [xa[0], lx ? Math.sqrt(xa[0] * xa[1]) : (xa[0] + xa[1]) / 2, xa[1]], yt = o.yticks || [ya[0], ly ? Math.sqrt(ya[0] * ya[1]) : (ya[0] + ya[1]) / 2, ya[1]];
    xt.forEach((v, i) => txt(xf(v), X(v), y + h + 16, { col: WS_C.dim, font: f, align: o.xticks ? "center" : ["left", "center", "right"][i] }));
    yt.forEach((v) => txt(yf(v), x - 6, Y(v) + 4, { col: WS_C.dim, font: f, align: "right" }));
    if (o.band) { c2.fillStyle = o.band.col; c2.fillRect(X(o.band.x0), y, X(o.band.x1) - X(o.band.x0), h); }
    c2.save(); c2.beginPath(); c2.rect(x, y, w, h); c2.clip();
    for (const s of series) {
      c2.strokeStyle = s.col; c2.fillStyle = s.col; c2.lineWidth = s.w || 2.5; c2.setLineDash(s.dash || []); c2.globalAlpha = s.alpha ?? 1;
      if (s.dots) s.pts.forEach((p) => { c2.beginPath(); c2.arc(X(p[0]), Y(p[1]), s.dots, 0, 7); c2.fill(); });
      else { c2.beginPath(); let up = false; s.pts.forEach((p) => { if (!isFinite(p[1]) || !isFinite(p[0])) { up = false; return; } if (up) c2.lineTo(X(p[0]), Y(p[1])); else { c2.moveTo(X(p[0]), Y(p[1])); up = true; } }); c2.stroke(); }
      c2.setLineDash([]); c2.globalAlpha = 1;
    }
    c2.restore();
    for (const s of series) if (s.label) { const q = s.lab || s.pts[s.pts.length - 1]; txt(s.label, X(q[0]) + (s.ldx || -4), Y(q[1]) + (s.ldy || -8), { col: s.col, align: s.lalign || "right", font: MONO(600, 12) }); }
    if (o.mark != null) { c2.strokeStyle = "rgba(255,255,255,.7)"; c2.setLineDash([4, 4]); c2.beginPath(); c2.moveTo(X(o.mark), y); c2.lineTo(X(o.mark), y + h); c2.stroke(); c2.setLineDash([]); }
    if (o.hline) { const [v, col, lab] = o.hline; c2.strokeStyle = col; c2.setLineDash([7, 5]); c2.lineWidth = 1.5; c2.beginPath(); c2.moveTo(x, Y(v)); c2.lineTo(x + w, Y(v)); c2.stroke(); c2.setLineDash([]); txt(lab, x + 8, Y(v) - 7, { col, font: MONO(600, 11) }); }
    return { X, Y };
  }
  const dot = (C, px, py, col = "#fff", lab = "") => { if (!C) return; c2.fillStyle = col; c2.beginPath(); c2.arc(C.X(px), C.Y(py), 6, 0, 7); c2.fill(); if (lab) txt(lab, C.X(px) + 10, C.Y(py) - 10, { font: MONO(600, 12), col }); };

  // ---------------------------------------------------------------- step 1: the engine turning
  const CX = [330, 480, 630, 780], CRANK_Y = 578, K = 1.55;       // cylinder centres, crank line, px per mm
  const parts = [];                                                 // particles: {path, s, v, col, life}
  const EX_X = { 1: 912, 4: 932, 2: 958, 3: 978 }, LANE = { 1: 162, 2: 180, 3: 198, 4: 216 };
  const exPath = (c) => { const x = CX[c - 1] + 30, lx = EX_X[c], pair = c === 1 || c === 4 ? 922 : 968;
    return [[x, 300], [x, LANE[c]], [lx, LANE[c]], [lx, 400], [pair, 440], [pair, 470], [945, 510], [945, 600], [985, 615]]; };
  const inPath = (c) => { const x = CX[c - 1] - 30; return [[x, 132], [x, 300]]; };
  function along(path, s) {                                         // point at fraction s of a polyline
    let L = 0; const seg = []; for (let i = 1; i < path.length; i++) { const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); seg.push(d); L += d; }
    let d = s * L; for (let i = 0; i < seg.length; i++) { if (d <= seg[i]) { const f = d / (seg[i] || 1); return [lerp(path[i][0], path[i + 1][0], f), lerp(path[i][1], path[i + 1][1], f)]; } d -= seg[i]; }
    return path[path.length - 1];
  }
  function tube(path, wdt, grad) {
    c2.lineCap = "round"; c2.lineJoin = "round"; c2.strokeStyle = "rgba(0,0,0,.35)"; c2.lineWidth = wdt + 4; c2.beginPath(); path.forEach((p, i) => (i ? c2.lineTo(...p) : c2.moveTo(...p))); c2.stroke();
    c2.strokeStyle = grad; c2.lineWidth = wdt; c2.stroke();
  }
  function tiGrad(heat) {                                           // titanium heat tint: straw → gold → purple → blue, hotter = brighter
    const g = c2.createLinearGradient(0, 160, 0, 620), a = 0.55 + 0.45 * heat;
    g.addColorStop(0, `rgba(232,214,160,${a})`); g.addColorStop(0.3, `rgba(214,168,74,${a})`); g.addColorStop(0.55, `rgba(150,92,190,${a})`); g.addColorStop(0.8, `rgba(78,120,220,${a})`); g.addColorStop(1, `rgba(170,182,200,${a})`);
    return g;
  }
  function drawEngine(dt) {
    const p = Pt(), c = C(), r = p.stroke_mm / 2 * K, l = p.conrod_mm * K, bore = p.bore_mm * K, clear = (p.vc_cc / (Math.PI * (p.bore_mm / 20) ** 2)) * 10 * K;
    const pinTop = CRANK_Y - (r + l), crown = 22, deck = pinTop - crown - clear, egtHeat = Math.max(0, Math.min(1, (p.egt_K - 700) / 500));
    // intake: bellmouth, 20 mm venturi, plenum, runners
    const thr = ENG.throttle, rm = ENG.set.restrictor_mm ?? c.restrictor_mm;
    c2.fillStyle = "#12285a"; c2.strokeStyle = "rgba(201,214,238,.55)"; c2.lineWidth = 1.5;
    c2.beginPath(); c2.moveTo(50, 70); c2.quadraticCurveTo(80, 92, 140, 96 - rm * 0.2); c2.lineTo(250, 82); c2.lineTo(250, 118); c2.lineTo(140, 104 + rm * 0.2); c2.quadraticCurveTo(80, 108, 50, 130); c2.closePath(); c2.fill(); c2.stroke();
    c2.fillStyle = "#0d2152"; c2.fillRect(250, 66, 610, 66); c2.strokeRect(250, 66, 610, 66);
    txt("PLENUM", 840, 90, { col: WS_C.dim, font: MONO(500, 11), align: "right" }); txt(`${fmtN(p.map / 1e5, 2)} BAR`, 840, 108, { font: MONO(600, 12), align: "right" });
    tag(`${fmtN(rm, 0)} MM RESTRICTOR${p.choked ? " · CHOKED" : ""}`, 46, 46, p.choked ? WS_C.orange : "#93a4c6");
    // throttle plate
    c2.save(); c2.translate(200, 100); c2.rotate((1 - thr) * 1.3); c2.strokeStyle = "#fff"; c2.lineWidth = 3; c2.beginPath(); c2.moveTo(0, -15); c2.lineTo(0, 15); c2.stroke(); c2.restore();
    for (let i = 0; i < 4; i++) { const pa = inPath(i + 1), lift = at(p.lift_in_mm, phase(i + 1)) / 9.3;
      tube(pa, 20, mix([18, 40, 90], [59, 130, 246], lift)); }
    // titanium 4-2-1 exhaust: primaries, pairs, collector, silencer
    const g = tiGrad(egtHeat);
    for (const cy of [1, 2, 3, 4]) tube(exPath(cy), 13, g);
    tube([[922, 440], [922, 470], [945, 510]], 17, g); tube([[968, 440], [968, 470], [945, 510]], 17, g); tube([[945, 510], [945, 600], [985, 615]], 21, g);
    c2.fillStyle = tiGrad(egtHeat * 0.6); c2.beginPath(); c2.roundRect(985, 592, 230, 48, 22); c2.fill(); c2.strokeStyle = "rgba(255,255,255,.4)"; c2.stroke();
    txt("TITANIUM 4-2-1", 1100, 621, { align: "center", font: MONO(600, 12), col: "#000e2f" });
    tag(`EXHAUST ${fmtN(p.egt_K - 273.15)} °C`, 1215, 572, WS_C.orange, "right");
    // block, crankcase
    c2.fillStyle = "rgba(18,40,90,.55)"; c2.strokeStyle = "rgba(201,214,238,.35)"; c2.lineWidth = 1.2; c2.beginPath(); c2.roundRect(240, deck - 2, 620, CRANK_Y - deck + 80, 18); c2.fill(); c2.stroke();
    // crankshaft centre line
    c2.strokeStyle = "rgba(201,214,238,.5)"; c2.lineWidth = 10; c2.beginPath(); c2.moveTo(250, CRANK_Y); c2.lineTo(850, CRANK_Y); c2.stroke();
    for (const cy of [1, 2, 3, 4]) {
      const x = CX[cy - 1], ph = phase(cy), tdc = cy === 1 || cy === 4 ? 0 : 180, a = (ENG.theta - tdc) * Math.PI / 180;
      const pinX = x + r * Math.sin(a), pinY = CRANK_Y - r * Math.cos(a), pY = CRANK_Y - (r * Math.cos(a) + Math.sqrt(l * l - (r * Math.sin(a)) ** 2));
      const pr = at(p.p_bar, ph), xb = at(p.burned, ph), Tg = at(p.T_gas_K, ph), st = engStroke(ph), li = at(p.lift_in_mm, ph), le = at(p.lift_ex_mm, ph);
      // cylinder bore and gas
      c2.fillStyle = "#000e2f"; c2.fillRect(x - bore / 2, deck, bore, pY - crown - deck + 4);
      let gas;
      if (st === "INTAKE") gas = `rgba(59,130,246,${0.25 + 0.25 * li / 9.3})`;
      else if (st === "COMPRESSION" && xb < 0.01) gas = mix([30, 70, 170], [120, 170, 255], Math.min(1, pr / 30));
      else if (st === "EXHAUST" || (st === "POWER" && le > 0.2)) gas = `rgba(238,105,33,${0.18 + 0.4 * Math.min(1, (pr - 1) / 4)})`;
      else gas = mix([238, 105, 33], [255, 244, 214], Math.min(1, (Tg - 900) / 1600));
      c2.fillStyle = gas; c2.fillRect(x - bore / 2, deck, bore, pY - crown - deck);
      if (xb > 0.005 && xb < 0.995 && (st === "POWER" || st === "COMPRESSION")) {             // the flame front from the plug
        c2.save(); c2.beginPath(); c2.rect(x - bore / 2, deck, bore, pY - crown - deck); c2.clip(); c2.fillStyle = "rgba(255,240,200,.55)"; c2.beginPath(); c2.arc(x, deck, bore * 1.05 * Math.sqrt(xb), 0, 7); c2.fill(); c2.restore(); }
      c2.strokeStyle = "rgba(201,214,238,.8)"; c2.lineWidth = 2.5; c2.beginPath(); c2.moveTo(x - bore / 2, deck); c2.lineTo(x - bore / 2, CRANK_Y - (l - r) + 24); c2.moveTo(x + bore / 2, deck); c2.lineTo(x + bore / 2, CRANK_Y - (l - r) + 24); c2.stroke();
      // head, valves, plug
      c2.fillStyle = "#12285a"; c2.fillRect(x - bore / 2 - 12, 300, bore + 24, deck - 300); c2.strokeStyle = "rgba(201,214,238,.5)"; c2.lineWidth = 1.2; c2.strokeRect(x - bore / 2 - 12, 300, bore + 24, deck - 300);
      const valve = (vx, lift, col) => { const y = deck - 6 + lift * K * 1.6; c2.strokeStyle = col; c2.lineWidth = 3; c2.beginPath(); c2.moveTo(vx, 304); c2.lineTo(vx, y); c2.stroke(); c2.fillStyle = col; c2.beginPath(); c2.moveTo(vx - 16, y + 4); c2.lineTo(vx + 16, y + 4); c2.lineTo(vx + 6, y - 3); c2.lineTo(vx - 6, y - 3); c2.closePath(); c2.fill(); };
      valve(x - 26, li, li > 0.05 ? "#7fb0ff" : "#93a4c6"); valve(x + 26, le, le > 0.05 ? "#ffb37a" : "#93a4c6");
      const spark = ph > -p.spark_btdc - 1 && ph < -p.spark_btdc + 7;
      c2.fillStyle = "#c9d6ee"; c2.fillRect(x - 3, 306, 6, deck - 312); if (spark) { c2.fillStyle = "#fff"; c2.shadowColor = "#fff"; c2.shadowBlur = 25; c2.beginPath(); c2.arc(x, deck + 2, 9, 0, 7); c2.fill(); c2.shadowBlur = 0; }
      // piston, rod, crank web
      c2.fillStyle = "#93a4c6"; c2.fillRect(x - bore / 2 + 3, pY - crown, bore - 6, crown + 22); c2.fillStyle = "#c9d6ee"; c2.fillRect(x - bore / 2 + 3, pY - crown, bore - 6, 6);
      c2.strokeStyle = "#e8edf6"; c2.lineWidth = 11; c2.lineCap = "round"; c2.beginPath(); c2.moveTo(x, pY); c2.lineTo(pinX, pinY); c2.stroke();
      c2.fillStyle = "#5d6f94"; c2.beginPath(); c2.arc(x - (pinX - x) * 0.9, CRANK_Y - (pinY - CRANK_Y) * 0.9, r * 0.95, 0, 7); c2.fill();   // counterweight
      c2.strokeStyle = "#c9d6ee"; c2.lineWidth = 16; c2.beginPath(); c2.moveTo(x, CRANK_Y); c2.lineTo(pinX, pinY); c2.stroke();
      c2.fillStyle = "#fff"; c2.beginPath(); c2.arc(pinX, pinY, 7, 0, 7); c2.fill(); c2.beginPath(); c2.arc(x, pY, 5, 0, 7); c2.fill();
      // labels
      txt(`CYL ${cy}`, x, 662, { align: "center", font: MONO(600, 13), col: ENG_CYL_COL[cy] }); txt(st, x, 682, { align: "center", font: MONO(500, 11), col: WS_C.dim });
      txt(`${fmtN(pr, pr < 10 ? 1 : 0)} BAR`, x, 700, { align: "center", font: MONO(600, 12) });
      // exhaust pulses and intake pulls
      if (ENG.play && le > 1 && Math.random() < 0.9) parts.push({ path: exPath(cy), s: 0, v: 0.35 + 0.5 * Math.min(1, (pr - 1) / 3), col: egtHeat, life: 1, ex: true });
      if (ENG.play && li > 1 && Math.random() < 0.6) parts.push({ path: [[200, 100], [x - 30, 100], ...inPath(cy).slice(1)], s: 0, v: 0.5, life: 1, ex: false });
    }
    // particles
    const sp = Math.min(1, ENG.slow * 300);
    for (let i = parts.length - 1; i >= 0; i--) { const q = parts[i]; if (ENG.play) q.s += q.v * dt * (0.4 + 0.8 * sp); if (q.s >= 1) { parts.splice(i, 1); continue; }
      const [px, py] = along(q.path, q.s); c2.fillStyle = q.ex ? mix([255, 220, 150], [238, 105, 33], q.s) : "rgba(160,200,255,.85)"; c2.globalAlpha = q.ex ? 1 - 0.6 * q.s : 0.8; c2.beginPath(); c2.arc(px, py, q.ex ? 3.2 : 2.4, 0, 7); c2.fill(); c2.globalAlpha = 1; }
    if (parts.length > 900) parts.splice(0, parts.length - 900);
    if (ENG.play && Math.random() < 0.5 + 0.5 * thr) parts.push({ path: [[52, 100], [140, 100], [250, 100]], s: 0, v: 0.9 * thr + 0.1, life: 1, ex: false });
    // readouts, right
    const x0 = 1010; let y = 70;
    tag(`${fmtN(ENG.rpm)} RPM`, x0, y, "#fff"); y += 36;
    txt(`CRANK ${fmtN(((ENG.theta % 720) + 720) % 720)}°`, x0, y, { font: MONO(600, 14) }); y += 22;
    txt(`1 CYCLE = ${fmtN(120000 / ENG.rpm, 1)} MS`, x0, y, { col: WS_C.dim, font: MONO(500, 12) }); y += 18;
    txt(`SHOWN AT ${ENG_SLOW.find((s) => s[0] === ENG.slow)?.[1] || ""} SPEED`, x0, y, { col: WS_C.dim, font: MONO(500, 12) }); y += 30;
    txt("CYLINDER PRESSURE", x0, y, { col: WS_C.dim, font: MONO(500, 11) }); y += 12;
    const pmax = Math.max(...p.p_bar);
    for (const cy of [1, 2, 3, 4]) { const pr = at(p.p_bar, phase(cy)), w = 200 * Math.min(1, pr / pmax);
      c2.fillStyle = "rgba(255,255,255,.08)"; c2.fillRect(x0, y, 200, 14); c2.fillStyle = ENG_CYL_COL[cy]; c2.fillRect(x0, y, Math.max(2, w), 14); txt(`${cy}`, x0 - 12, y + 12, { font: MONO(600, 12), col: ENG_CYL_COL[cy] }); txt(fmtN(pr, 0), x0 + 206, y + 12, { font: MONO(500, 12) }); y += 22; }
    y += 10; txt("FIRING ORDER 1-2-4-3", x0, y, { col: WS_C.dim, font: MONO(500, 11) }); y += 18;
    txt(`BORE ${fmtN(p.bore_mm, 1)} · STROKE ${fmtN(p.stroke_mm, 1)}`, x0, y, { col: WS_C.dim, font: MONO(500, 11) }); y += 16;
    txt(`ROD ${fmtN(p.conrod_mm, 1)} MM · CR ${fmtN(p.compression_ratio, 1)}:1`, x0, y, { col: WS_C.dim, font: MONO(500, 11) });
  }

  // ---------------------------------------------------------------- step 2: the cycle
  function drawCycle() {
    const p = Pt(), th = p.theta, ph1 = phase(1);
    const pv = th.map((_, i) => [p.V_cc[i], p.p_bar[i]]);
    const A = chart(80, 70, 520, 540, [{ pts: pv, col: ENG_CYL_COL[1], w: 2.5 }], { logx: true, logy: true, xr: [Math.min(...p.V_cc) * 0.9, Math.max(...p.V_cc) * 1.1], yr: [0.4, Math.max(...p.p_bar) * 1.4],
      xl: "VOLUME [CC] (LOG)", yl: "PRESSURE [BAR] (LOG)", yticks: [0.5, 1, 2, 5, 10, 20, 50, 100].filter((v) => v < Math.max(...p.p_bar) * 1.4), xticks: [15, 30, 60, 120].filter((v) => v > Math.min(...p.V_cc) * 0.9 && v < Math.max(...p.V_cc) * 1.1) });
    dot(A, at(p.V_cc, ph1), at(p.p_bar, ph1), "#fff", engStroke(ph1));
    txt("CYLINDER 1: p–V LOOP", 80, 46, { font: MONO(600, 13), col: ENG_CYL_COL[1] });
    const deg = th.map((t) => t);
    const B = chart(690, 70, 540, 300, [1, 2, 3, 4].map((c) => ({ pts: deg.map((t, i) => [t, p.p_bar[idx(engWrap(t - p.fire_at[c]))]]), col: ENG_CYL_COL[c], w: c === 1 ? 2.8 : 1.4, alpha: c === 1 ? 1 : 0.6 })),
      { xr: [-360, 359], xl: "CRANK ANGLE [°] (0 = CYLINDER 1 FIRES)", yl: "PRESSURE [BAR], ALL FOUR", xticks: [-360, -180, 0, 180, 360], mark: engWrap(ENG.theta), band: { x0: -p.spark_btdc, x1: -p.spark_btdc + 52, col: "rgba(238,105,33,.08)" } });
    dot(B, ph1, at(p.p_bar, ph1), "#fff");
    const C2 = chart(690, 450, 540, 160, [{ pts: deg.map((t, i) => [t, p.lift_in_mm[i]]), col: "#7fb0ff", label: "INTAKE", lab: [-200, 9], lalign: "center" }, { pts: deg.map((t, i) => [t, p.lift_ex_mm[i]]), col: "#ffb37a", label: "EXHAUST", lab: [250, 8], lalign: "center" },
      { pts: deg.map((t, i) => [t, 10 * p.burned[i]]), col: "#fff", w: 1.6, dash: [5, 4], label: "BURNED ×10", lab: [60, 10], lalign: "left" }], { xr: [-360, 359], yr: [0, 11], xl: "CRANK ANGLE [°]", yl: "CYLINDER 1: VALVE LIFT [MM], BURNED FRACTION", xticks: [-360, -180, 0, 180, 360], mark: ph1 });
    if (C2) { c2.strokeStyle = "#fff"; c2.lineWidth = 2; const sx = C2.X(-p.spark_btdc); c2.beginPath(); c2.moveTo(sx, 455); c2.lineTo(sx, 470); c2.stroke(); txt("SPARK", sx, 448, { align: "center", font: MONO(600, 11) }); }
    // knock meter
    const k = Math.min(1.3, p.knock), kx = 80, ky = 660, kw = 520;
    c2.fillStyle = "rgba(255,255,255,.08)"; c2.fillRect(kx, ky, kw, 12); c2.fillStyle = p.knock >= 1 ? "#ff5a5a" : p.knock > 0.8 ? "#facc15" : "#2dd4bf"; c2.fillRect(kx, ky, kw * k / 1.3, 12);
    c2.strokeStyle = "#fff"; c2.beginPath(); c2.moveTo(kx + kw / 1.3, ky - 6); c2.lineTo(kx + kw / 1.3, ky + 18); c2.stroke();
    txt(`KNOCK ${fmtN(100 * p.knock)} %`, kx, ky - 8, { font: MONO(600, 12) }); txt("LIMIT", kx + kw / 1.3, ky + 32, { align: "center", col: WS_C.dim, font: MONO(500, 11) });
  }

  // ---------------------------------------------------------------- step 3: crank torque
  function engRipple() {                    // ± rpm of the crank and clutch over the cycle from the shaft torque
    const p = Pt(), I = (C().crank_inertia || 0.01) + (C().clutch_inertia || 0.012), w = ENG.rpm * Math.PI / 30, m = p.torque_shaft.reduce((a, b) => a + b, 0) / p.torque_shaft.length;
    let E = 0, lo = 0, hi = 0; p.torque_shaft.forEach((T) => { E += (T - m) * Math.PI / 180; lo = Math.min(lo, E); hi = Math.max(hi, E); });
    return (hi - lo) / (I * w) / 2 * 30 / Math.PI;
  }
  function drawTorque() {
    const p = Pt(), th = p.theta.map((t) => t + 360), cur = ((ENG.theta % 720) + 720) % 720, ix = (t) => idx(t - 360);
    const mean = p.torque;
    const A = chart(80, 70, 780, 520, [
      ...[1, 2, 3, 4].map((c) => ({ pts: th.map((t) => [t, p.torque_gas_cyl1[idx(engWrap(t - 360 - p.fire_at[c]))]]), col: ENG_CYL_COL[c], w: 1.2, alpha: 0.55 })),
      { pts: th.map((t, i) => [t, p.torque_inertia[ix(t)]]), col: "#93a4c6", w: 1.8, dash: [6, 4], label: "PISTON INERTIA", lab: [700, p.torque_inertia[ix(700)]], ldy: 18 },
      { pts: th.map((t) => [t, p.torque_shaft[ix(t)]]), col: "#fff", w: 3, label: "SHAFT", lab: [80, Math.max(...p.torque_shaft)], lalign: "left", ldx: 8, ldy: 6 },
      { pts: [[0, mean], [719, mean]], col: WS_C.orange, w: 2, label: `MEAN ${fmtN(mean, 1)} N·M`, lab: [380, mean], lalign: "left", ldx: 8, ldy: -8 }],
      { xr: [0, 719], xl: "CRANK ANGLE [°]", yl: "TORQUE ON THE CRANK [N·M] · THIN: EACH CYLINDER'S GAS", xticks: [0, 180, 360, 540, 720], mark: cur });
    dot(A, cur, p.torque_shaft[ix(cur)], "#fff");
    // the crank seen end-on, with the force down each rod
    const ox = 1060, oy = 300, R0 = 120;
    c2.strokeStyle = "rgba(201,214,238,.35)"; c2.lineWidth = 1; c2.beginPath(); c2.arc(ox, oy, R0, 0, 7); c2.stroke();
    txt("CRANK, END ON", ox, 120, { align: "center", font: MONO(600, 13), col: WS_C.dim });
    for (const c of [1, 2, 3, 4]) { const tdc = c === 1 || c === 4 ? 0 : 180, a = (ENG.theta - tdc) * Math.PI / 180, px = ox + R0 * Math.sin(a) + (c === 4 || c === 3 ? 6 : -6), py = oy - R0 * Math.cos(a);
      const T = p.torque_gas_cyl1[idx(phase(c))], f = Math.max(-1, Math.min(1, T / 150)), tx = Math.cos(a), ty = Math.sin(a);
      c2.strokeStyle = "#c9d6ee"; c2.lineWidth = 6; c2.beginPath(); c2.moveTo(ox, oy); c2.lineTo(px, py); c2.stroke();
      c2.strokeStyle = ENG_CYL_COL[c]; c2.lineWidth = 4; c2.beginPath(); c2.moveTo(px, py); c2.lineTo(px + 90 * f * tx, py + 90 * f * ty); c2.stroke();
      c2.fillStyle = ENG_CYL_COL[c]; c2.beginPath(); c2.arc(px, py, 8, 0, 7); c2.fill(); }
    c2.fillStyle = "#fff"; c2.beginPath(); c2.arc(ox, oy, 10, 0, 7); c2.fill();
    let y = 480; for (const c of [1, 2, 3, 4]) { txt(`CYL ${c}  ${engStroke(phase(c)).padEnd(12)} ${fmtN(p.torque_gas_cyl1[idx(phase(c))]).padStart(5)} N·M`, 930, y, { font: MONO(500, 12.5), col: ENG_CYL_COL[c] }); y += 22; }
    txt(`SPEED RIPPLE ±${fmtN(engRipple())} RPM`, 930, y + 14, { font: MONO(600, 13) });
  }

  // ---------------------------------------------------------------- step 4: the dyno
  function drawDyno() {
    const r = R(), w = r.wot, b0 = r.base, d = r.dyno && !r.dyno.error ? r.dyno : null, pts = (xs, ys) => xs.map((x, i) => [x, ys[i]]);
    const tq = [{ pts: pts(b0.rpm, b0.torque), col: "#fff", w: 1.6, dash: [6, 5], label: "CAR NOW", lab: [b0.rpm[2], b0.torque[2]], lalign: "left", ldy: 18 }];
    const pw = [{ pts: pts(b0.rpm, b0.power_hp), col: "#fff", w: 1.6, dash: [6, 5] }];
    if (d) { tq.push({ pts: pts(d.rpm, d.torque), col: "#2dd4bf", dots: 3.5 }, { pts: pts(d.model_rpm, d.model_torque), col: "#2dd4bf", w: 1.4, dash: [3, 4], alpha: 0.8 });
      pw.push({ pts: pts(d.rpm, d.power_hp), col: "#2dd4bf", dots: 3.5, label: "MOTOR DYNO", lab: [d.rpm[Math.floor(d.rpm.length * 0.5)], d.power_hp[Math.floor(d.rpm.length * 0.5)]], ldy: -12 }, { pts: pts(d.model_rpm, d.model_power_hp), col: "#2dd4bf", w: 1.4, dash: [3, 4], alpha: 0.8 }); }
    tq.push({ pts: pts(w.rpm, w.torque), col: WS_C.orange, w: 3, label: "YOUR ENGINE", lab: [w.rpm[w.rpm.length - 1], w.torque[w.torque.length - 1]], ldy: 20 });
    pw.push({ pts: pts(w.rpm, w.power_hp), col: WS_C.orange, w: 3 });
    const xr = [3000, Math.max(...w.rpm, ...b0.rpm)];
    const A = chart(80, 70, 520, 280, tq, { xr, yr: [0, Math.max(60, ...w.torque) * 1.12], xl: "RPM", yl: "TORQUE AT THE CRANK [N·M]", mark: ENG.rpm });
    const B = chart(700, 70, 520, 280, pw, { xr, yr: [0, Math.max(ENG_SPEC.hp, ...w.power_hp) * 1.12], xl: "RPM", yl: "POWER [HP]", mark: ENG.rpm, hline: [ENG_SPEC.hp, "#facc15", `SPEC SHEET ${ENG_SPEC.hp} HP`] });
    dot(A, ENG.rpm, interp(ENG.rpm, w.rpm, w.torque), "#fff"); dot(B, ENG.rpm, interp(ENG.rpm, w.rpm, w.power_hp), "#fff", `${fmtN(interp(ENG.rpm, w.rpm, w.power_hp), 1)} HP`);
    const s = r.spark, kn = s.spark.findIndex((_, i) => s.knock[i] >= 1);
    const C3 = chart(80, 440, 520, 190, [{ pts: pts(s.spark, s.torque), col: WS_C.orange, w: 3 }], { xr: [s.spark[0], s.spark[s.spark.length - 1]], xl: "SPARK ADVANCE [° BEFORE TOP CENTRE]", yl: `TORQUE AT ${fmtN(ENG.rpm)} RPM [N·M] · RED: KNOCKS`, mark: Pt().spark_btdc,
      band: kn >= 0 ? { x0: s.spark[kn], x1: s.spark[s.spark.length - 1], col: "rgba(255,90,90,.18)" } : null, yr: [Math.min(...s.torque) * 0.9, Math.max(...s.torque) * 1.05] });
    dot(C3, Pt().spark_btdc, Pt().torque, "#fff", `MBT ${fmtN(Pt().mbt_btdc)}°`);
    const D = chart(700, 440, 520, 190, [{ pts: pts(w.rpm, w.map.map((v) => v / 1e5)), col: "#7fb0ff", w: 3, label: "PLENUM", lab: [w.rpm[w.rpm.length - 1], w.map[w.map.length - 1] / 1e5], ldy: 18 }, { pts: pts(b0.rpm, b0.map.map((v) => v / 1e5)), col: "#fff", w: 1.4, dash: [6, 5] }],
      { xr, yr: [0.5, 1.0], xl: "RPM", yl: "PLENUM PRESSURE [BAR] · THE RESTRICTOR STARVES IT AT HIGH RPM", mark: ENG.rpm });
  }

  // ---------------------------------------------------------------- step 5: shift and launch on the dash
  function drawLaunch(dt) {
    const L = ENG.launch;
    if (!L) { txt(ENG.launchErr ? "The launch could not be solved." : "Launching the car…", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: ENG.launchErr ? "#ff8a8a" : WS_C.dim }); return; }
    const T = L.t[L.t.length - 1], tEnd = Math.min(T, (L.t_0_60mph || T) + 2.5);
    if (ENG.play) ENG.lt += dt; if (ENG.lt > tEnd + 1.2) ENG.lt = 0;
    const t = Math.min(ENG.lt, tEnd), rpm = interp(t, L.t, L.rpm), v = interp(t, L.t, L.v), i = Math.max(0, L.t.findIndex((x) => x >= t)), gear = L.gear[i], shifting = L.shifting[i];
    const lim = R() ? (ENG.set.rev_limit ?? C().rev_limit) : 13000;
    // the dash: tach arc, shift lights, gear, speed
    const ox = 330, oy = 360, Rr = 220, a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, ang = (n) => a0 + (a1 - a0) * Math.min(1, n / 14000);
    c2.fillStyle = "#050b1c"; c2.beginPath(); c2.roundRect(60, 70, 540, 560, 28); c2.fill(); c2.strokeStyle = "rgba(201,214,238,.4)"; c2.lineWidth = 2; c2.stroke();
    c2.lineWidth = 22; c2.strokeStyle = "rgba(255,255,255,.08)"; c2.beginPath(); c2.arc(ox, oy, Rr, a0, a1); c2.stroke();
    c2.strokeStyle = "rgba(255,90,90,.45)"; c2.beginPath(); c2.arc(ox, oy, Rr, ang(lim), a1); c2.stroke();
    c2.strokeStyle = rpm > lim * 0.95 ? "#ff5a5a" : WS_C.orange; c2.beginPath(); c2.arc(ox, oy, Rr, a0, ang(rpm)); c2.stroke();
    for (let n = 0; n <= 14; n++) { const a = ang(n * 1000); txt(String(n), ox + (Rr - 40) * Math.cos(a), oy + (Rr - 40) * Math.sin(a) + 5, { align: "center", font: MONO(600, 13), col: WS_C.dim }); }
    const shiftAt = (L.rpm.reduce((m, x) => Math.max(m, x), 0)) * 0.985;
    for (let k = 0; k < 10; k++) { const on = rpm > shiftAt - (10 - k) * 450; c2.fillStyle = on ? (k < 4 ? "#2dd4bf" : k < 8 ? "#facc15" : "#ff5a5a") : "rgba(255,255,255,.08)"; c2.beginPath(); c2.arc(190 + k * 31, 110, 10, 0, 7); c2.fill(); }
    txt(shifting ? "–" : String(gear), ox, oy + 40, { align: "center", font: "800 150px 'Archivo', system-ui", col: "#fff" });
    txt(`${fmtN(rpm)} RPM`, ox, oy + 100, { align: "center", font: MONO(600, 20) });
    txt(`${fmtN(v * 2.23694)} MPH`, ox - 120, 590, { align: "center", font: MONO(700, 24) }); txt(`${fmtN(t, 2)} S`, ox + 120, 590, { align: "center", font: MONO(700, 24), col: WS_C.orange });
    // paddles: the right one pulls on every upshift; the solenoid fires the air ram
    const paddle = (x, on, lab) => { c2.fillStyle = on ? WS_C.orange : "#12285a"; c2.strokeStyle = "rgba(201,214,238,.6)"; c2.lineWidth = 1.5; c2.beginPath(); c2.roundRect(x, 260, 26, 160, 10); c2.fill(); c2.stroke(); txt(lab, x + 13, 440, { align: "center", font: MONO(600, 11), col: on ? WS_C.orange : WS_C.dim }); };
    paddle(26, false, "DN"); paddle(608, shifting, "UP");
    if (shifting) { tag(`PNEUMATIC UPSHIFT · IGNITION CUT ${fmtN(1000 * L.upshift_time)} MS`, ox, 656, WS_C.orange, "center"); for (let k = 0; k < 8; k++) { c2.fillStyle = "rgba(200,225,255,.5)"; c2.beginPath(); c2.arc(621 + Math.random() * 30, 250 - Math.random() * 40, 2 + Math.random() * 3, 0, 7); c2.fill(); } }
    txt("CT-17 CUSTOM DASH", ox, 664 - (shifting ? 40 : 0), { align: "center", font: MONO(500, 11), col: WS_C.dim, alpha: shifting ? 0 : 1 });
    // traces against time
    const pts = (ys) => L.t.map((x, k) => [x, ys[k]]).filter((q) => q[0] <= tEnd);
    const A = chart(720, 70, 500, 230, [{ pts: pts(L.rpm), col: WS_C.orange, w: 2.4 }], { xr: [0, tEnd], yr: [0, 14500], xl: "TIME [S]", yl: "ENGINE RPM: THE SAWTOOTH OF THE SIX GEARS", mark: t });
    const mph = L.v.map((x) => x * 2.23694);
    const B = chart(720, 380, 500, 230, [{ pts: pts(mph), col: "#fff", w: 2.4 }], { xr: [0, tEnd], yr: [0, Math.max(70, ...mph.filter((_, k) => L.t[k] <= tEnd)) * 1.05], xl: "TIME [S]", yl: "SPEED [MPH]", mark: t, hline: [60, "#facc15", "60 MPH"] });
    if (B && L.t_0_60mph) { dot(B, L.t_0_60mph, 60, WS_C.orange, `MODEL ${fmtN(L.t_0_60mph, 2)} S`); c2.strokeStyle = "#facc15"; c2.setLineDash([4, 4]); c2.beginPath(); c2.moveTo(B.X(ENG_SPEC.t060), 380); c2.lineTo(B.X(ENG_SPEC.t060), 610); c2.stroke(); c2.setLineDash([]); txt(`SPEC ${ENG_SPEC.t060} S`, B.X(ENG_SPEC.t060) - 6, 400, { col: "#facc15", align: "right", font: MONO(600, 11) }); }
    if (A) { const gs = []; L.gear.forEach((g, k) => { if (L.t[k] <= tEnd && (k === 0 || g !== L.gear[k - 1])) gs.push([L.t[k], g]); }); gs.forEach(([x, g]) => txt(String(g), A.X(x) + 6, 92, { font: MONO(700, 14), col: "#fff" })); }
    txt(`TOP OF EACH GEAR [KM/H]: ${L.v_top_gear_kph.map((x) => fmtN(x)).join(" · ")}`, 720, 670, { font: MONO(500, 11.5), col: WS_C.dim });
  }

  // ---------------------------------------------------------------- the loop
  const t0 = { at: performance.now() };
  function frame(now) {
    if (!cv.isConnected) return;
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
    if (!visible) return;
    if (ENG.play) ENG.theta = (ENG.theta + ENG.rpm * 6 * ENG.slow * dt) % 720;
    c2.setTransform(cv.width / DW, 0, 0, cv.width / DW, 0, 0); ground();
    try {
      if (ENG.step === 4) drawLaunch(dt);
      else if (!R()) txt(ENG.err ? "The engine could not be solved." : "Solving the R6…", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: ENG.err ? "#ff8a8a" : WS_C.dim });
      else if (ENG.step === 0) drawEngine(dt); else if (ENG.step === 1) drawCycle(); else if (ENG.step === 2) drawTorque(); else drawDyno();
    } catch (e) { txt(String(e.message || e), 30, DH - 30, { col: "#ff8a8a" }); }
  }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
  redraw();
  engSolve().then(() => { if (cv.isConnected) redraw(); }, () => { if (cv.isConnected) redraw(); });
  if (ENG.step === 4) runLaunch();
  raf = requestAnimationFrame(frame);
}, { wide: true, first: true, car: "ic" });
{ const i = VISUALS.findIndex((v) => v.id === "enginestudio"), m = VISUALS.splice(i, 1)[0], j = VISUALS.findIndex((v) => v.page === "powertrain"); VISUALS.splice(j < 0 ? VISUALS.length : j, 0, m); }   // first on the Powertrain page
