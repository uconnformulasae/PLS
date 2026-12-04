/* Differential studio: the CT-17 IC's Drexler FSAE V3 adjustable limited-slip differential, in the look of the
   wing studio (navy blueprint, mono tags, chapter bar):

     1 Inside        a section through the diff turning: sprocket and housing, the ramp plates and cross pins, the
                     pressure rings, the plate packs, side gears and halfshafts, with the torque each wheel gets and
                     whether the plates slip; the ramp detail and the car from above with the yaw moment
     2 Locking       locking torque and torque bias ratio against the axle torque, drive and coast ramps
     3 In a corner   one corner swept from full lift to full throttle: each rear tire's force against its grip, the
                     yaw moment, and the same corner with an open diff and a spool
     4 Around a lap  the quasi-steady lap's diff channels against the multibody car driving the same lap, both
                     through the same Drexler model
     5 Setup         event times and points through the Drexler's preload and ramp options

   The model is fsae_pt.drivetrain.Differential (lock = preload + L·|T|, L = 0.51 / tan(ramp)), the same one the
   lap simulation and the multibody car (fsae_vd.multibody, fsae_mbd) use, through the bridge's diff_curves,
   diff_lap and diff_sweep. The settings go into the car as pt:differential.* inputs.
   Uses the colours and helpers of wingstory.js (loaded before this file). */
"use strict";

const DIF = { step: 0, set: {}, pick: 0.6, play: true, slow: 1 / 25, res: null, key: null, busy: null, err: null,
  lap: null, lapKey: null, lapBusy: null, lapErr: null, event: "skidpad", lt: 0,
  sweep: null, sweepKey: null, sweepBusy: null, sweepErr: null, sweepBy: "preload", th: { h: 0, l: 0, r: 0 } };
const DIF_STEPS = [["inside", "Inside"], ["lock", "Locking"], ["corner", "In a corner"], ["lap", "Around a lap"], ["setup", "Setup"]];
const DIF_KEYS = { type: "pt:differential.type", preload: "pt:differential.preload", drive_ramp_deg: "pt:differential.drive_ramp_deg", coast_ramp_deg: "pt:differential.coast_ramp_deg" };
const DIF_TYPES = [["drexler", "Drexler LSD"], ["open", "Open"], ["spool", "Spool (locked)"]];
const DIF_COL = { now: "#ee6921", open: "#7fb0ff", spool: "#facc15", inside: "#2dd4bf", outside: "#ee6921", mb: "#2dd4bf", qss: "#fff" };

/* ------------------------------------------------------------------ the solves (cached on the settings) */
/* linear interpolation on an increasing xs (its own copy, so the studio does not lean on wings.js) */
const difLerp = (x, xs, ys) => { if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[ys.length - 1]; };
function difArgs() { return [Object.assign({}, DIF.set), Object.assign({}, S.overrides.ic)]; }
function difSolve() {
  const args = difArgs(), key = JSON.stringify(args);
  if (DIF.res && DIF.key === key) return Promise.resolve(DIF.res);
  if (DIF.busy) return DIF.busy.then(() => difSolve());
  setStatus("Solving the differential in your browser…", "busy");
  DIF.busy = call("diff_curves", args).then((r) => { DIF.res = r; DIF.key = key; DIF.err = null; setStatus("Differential solved.", "ok"); return r; },
    (e) => { DIF.err = String(e.message || e); setStatus("The differential could not be solved: " + DIF.err, "err"); throw e; }).finally(() => { DIF.busy = null; });
  return DIF.busy;
}
function difLap() {
  const args = [...difArgs(), DIF.event, true], key = JSON.stringify(args);
  if (DIF.lap && DIF.lapKey === key) return Promise.resolve(DIF.lap);
  if (DIF.lapBusy) return DIF.lapBusy.then(() => difLap());
  setStatus(`Driving the ${DIF.event} lap, quasi-steady and multibody, in your browser…`, "busy");
  DIF.lapBusy = call("diff_lap", args).then((r) => { DIF.lap = r; DIF.lapKey = key; DIF.lapErr = null; DIF.lt = 0; setStatus("Lap solved.", "ok"); return r; },
    (e) => { DIF.lapErr = String(e.message || e); setStatus("The lap could not be solved: " + DIF.lapErr, "err"); throw e; }).finally(() => { DIF.lapBusy = null; });
  return DIF.lapBusy;
}
function difSweep() {
  const args = [...difArgs(), DIF.sweepBy], key = JSON.stringify(args);
  if (DIF.sweep && DIF.sweepKey === key) return Promise.resolve(DIF.sweep);
  if (DIF.sweepBusy) return DIF.sweepBusy;
  setStatus("Running the events through the setup options in your browser…", "busy");
  DIF.sweepBusy = call("diff_sweep", args).then((r) => { DIF.sweep = r; DIF.sweepKey = key; DIF.sweepErr = null; setStatus("Setup sweep done.", "ok"); return r; },
    (e) => { DIF.sweepErr = String(e.message || e); setStatus("The sweep could not be run: " + DIF.sweepErr, "err"); throw e; }).finally(() => { DIF.sweepBusy = null; });
  return DIF.sweepBusy;
}
function difOverrides() {
  const out = {};
  for (const [k, key] of Object.entries(DIF_KEYS)) if (DIF.set[k] != null && DIF.set[k] !== "") out[key] = DIF.set[k];
  return out;
}

V("powertrain", "diffstudio", "Differential studio", "The Drexler FSAE limited-slip differential of the CT-17 IC: the ramps, the plate packs and how much torque each rear wheel gets, in a corner from full lift to full throttle, around a lap with the quasi-steady and the multibody car, and through the preload and ramp options. Change the setup and put it into the car.", (b) => {
  const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps" }), title = el("div", { class: "stu-title" });
  const cv = el("canvas", { class: "stu-canvas" }), stage = el("div", { class: "stu-stage" }, cv), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
  const root = el("section", { class: "panel bp stu eng dif" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
    head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
  b.append(root);
  const ctl = el("div"), out = el("div");
  side.append(ctl, out);
  const redraw = () => { drawHead(); drawSteps(); drawTitle(); drawCtl(); drawOut(); drawFoot(); };
  const refresh = () => { drawHead(); drawTitle(); drawOut(); };
  const alive = () => cv.isConnected;
  let timer = 0;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => { DIF.sweep = null; difSolve().then(() => { if (alive()) { refresh(); drawCtl(); } if (DIF.step === 3) runLap(); }, () => { if (alive()) refresh(); }); }, 260); };
  const runLap = () => difLap().then(() => { if (alive()) refresh(); }, () => { if (alive()) refresh(); });
  const runSweep = () => difSweep().then(() => { if (alive()) refresh(); }, () => { if (alive()) refresh(); });
  const R = () => DIF.res, Cn = (k = "now") => DIF.res && DIF.res.corner[k];

  /* the operating point in the corner sweep: DIF.pick is a fraction of full throttle (negative: lift / brake) */
  function pickIdx(k = "now") {
    const c = Cn(k); if (!c || !c.ax_g) return 0;
    const ax = c.ax_g, top = ax[ax.length - 1], want = DIF.pick >= 0 ? DIF.pick * top : DIF.pick * -ax[0];
    let i = 0; for (let j = 1; j < ax.length; j++) if (Math.abs(ax[j] - want) < Math.abs(ax[i] - want)) i = j;
    return i;
  }
  const at = (k, ch) => { const c = Cn(k); return c && c[ch] ? c[ch][pickIdx(k)] : NaN; };
  const typ = () => DIF.set.type || (R() ? R().settings.type : "drexler");

  function drawHead() {
    head.replaceChildren(el("span", { class: "stu-tag" }, "CT-17 IC · DREXLER FSAE V3"),
      el("span", { class: "stu-view" }, DIF_STEPS[DIF.step][1].toUpperCase() + (R() ? ` · ${typ().toUpperCase()} · PRELOAD ${fmtN(R().settings.preload)} N·M · RAMPS ${fmtN(R().settings.drive_ramp_deg)}°/${fmtN(R().settings.coast_ramp_deg)}°` : "")),
      el("div", { class: "rc-seg small" }, el("button", { class: DIF.play ? "on" : "", onclick: () => { DIF.play = !DIF.play; drawHead(); } }, DIF.play ? "Pause" : "Play")),
      el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
  }
  function drawSteps() {
    steps.replaceChildren(...DIF_STEPS.map(([id, t], i) => el("button", { class: (i === DIF.step ? "on " : "") + (i < DIF.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${t}`))));
  }
  function go(i) { DIF.step = i; redraw(); if (i === 3) runLap(); }

  // ---------------------------------------------------------------- headline for each step: what it is, computed
  function headline() {
    const r = R();
    if (!r) return [DIF.err ? "The differential could not be solved." : "Opening the differential…", DIF.err || "The first run downloads the Python runtime; the diff itself takes a moment."];
    const s = r.settings, c = r.corner, t = typ(), Fi = at("now", "F_inside"), Fo = at("now", "F_outside"), slip = at("now", "slipping"), ax = at("now", "ax_g");
    if (DIF.step === 0) {
      const what = t === "open" ? "An open diff splits the torque evenly: the inside wheel sets the limit." : t === "spool" ? "A spool locks both wheels together: the tires scrub to make up the speed difference." :
        `The ramps clamp the plates with ${fmtN(100 * r.L_drive)} % of the axle torque on the drive side and ${fmtN(100 * r.L_coast)} % on the coast side, on top of ${fmtN(s.preload)} N·m of preload.`;
      return [`At ${fmtN(ax, 2)} g ${ax >= 0 ? "on power" : "off power"} in the ${fmtN(c.radius, 1)} m corner: inside ${fmtN(Fi)} N, outside ${fmtN(Fo)} N.`,
        `${what} ${slip ? "The plates are slipping: the diff moves as much torque as it can." : "The plates hold: the wheels turn together and the tires take up the speed difference."}`];
    }
    if (DIF.step === 1) return [t === "drexler" ? `Torque bias ${fmtN(r.tbr_drive, 2)} : 1 on power, ${fmtN(r.tbr_coast, 2)} : 1 off power.` : t === "open" ? "An open diff has no lock: bias 1 : 1." : "A spool never lets the wheels turn apart.",
      `Lock torque = preload + L × axle torque, with L = ${fmtN(s.lockup_at_45deg, 2)} / tan(ramp). The ${fmtN(s.drive_ramp_deg)}° drive ramp gives L = ${fmtN(r.L_drive, 3)}, the ${fmtN(s.coast_ramp_deg)}° coast ramp L = ${fmtN(r.L_coast, 3)}. Steeper ramps lock less.`];
    if (DIF.step === 2) {
      const mz = (k) => fmtN(at(k, "Mz")), feas = (k) => (at(k, "feasible") ? "" : " (cannot hold it)");
      return [`Yaw moment from the diff at ${fmtN(ax, 2)} g: ${mz("now")} N·m with this diff${feas("now")}, ${mz("open")} open${feas("open")}, ${mz("spool")} spool${feas("spool")}.`,
        `${fmtN(c.speed, 1)} m/s on the ${fmtN(c.radius, 2)} m skidpad radius (${fmtN(c.ay_g, 2)} g). Positive turns the car into the corner. The inside wheel turns at ${fmtN(c.w_inside, 1)} rad/s, the outside at ${fmtN(c.w_outside, 1)}.`];
    }
    if (DIF.step === 3) {
      const L = DIF.lap;
      if (!L) return [DIF.lapErr ? "The lap could not be solved." : `Driving the ${DIF.event} lap…`, DIF.lapErr || "The quasi-steady lap first, then the multibody car driving the same lap with the same diff."];
      const mb = L.multibody || {};
      return [`${DIF.event[0].toUpperCase() + DIF.event.slice(1)}: ${fmtN(L.time_s, 3)} s quasi-steady${mb.time_s ? `, ${fmtN(mb.time_s, 3)} s multibody` : ""}.`,
        mb.error ? `The multibody car could not drive it: ${mb.error}` : `Both drive the rear axle through the same ${(DIF_TYPES.find((x) => x[0] === t) || [0, t])[1]} model. The multibody car moves in the time domain with pitch, roll, heave, tire lag and each wheel spinning on its own, so the diff sees the wheels' real speed difference.`];
    }
    const W = DIF.sweep;
    if (!W) return [DIF.sweepErr ? "The sweep could not be run." : `Setup: step the ${DIF.sweepBy.replace(/_/g, " ")} through the Drexler's options.`, DIF.sweepErr || "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
    const best = W.rows.reduce((a, x) => (x.points > a.points ? x : a), W.rows[0]);
    return [`Best ${W.key.replace(/_/g, " ")}: ${fmtN(best.value)}${W.key === "preload" ? " N·m" : "°"}, ${fmtN(best.points, 1)} points over the three events.`,
      `Each option is a whole set of laps with the rest of the car as it stands. ${W.rows.map((x) => `${fmtN(x.value)}: ${fmtN(x.points, 1)}`).join(" · ")}.`];
  }
  function drawTitle() { const [h, s] = headline(); title.replaceChildren(el("h2", {}, h), el("p", {}, s)); }
  function drawFoot() {
    foot.textContent = ["SECTION THROUGH THE AXLE · SLOW MOTION · THE SAME DIFF MODEL DRIVES THE LAP AND THE MULTIBODY CAR",
      "LOCK = PRELOAD + L·|T| · L = LOCK-UP AT 45° / TAN(RAMP) · BIAS = (T + LOCK) / (T − LOCK)",
      "QUASI-STEADY CORNER AT THE SKIDPAD'S SPEED · DASHED: EACH TIRE'S GRIP · SHADED: THE CAR CANNOT HOLD IT",
      "WHITE: QUASI-STEADY LAP · TEAL: MULTIBODY CAR (FSAE_VD.MULTIBODY) ON THE SAME LAP · Δ TORQUE = (INSIDE − OUTSIDE) × TIRE RADIUS",
      "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION"][DIF.step];
  }

  // ---------------------------------------------------------------- the side: settings and results
  const row = (label, input, unit = "") => el("div", { class: "stu-row" }, el("span", {}, label), input, el("small", {}, unit));
  const setK = (k, v) => { DIF.set[k] = v; changed(); };
  function sel(label, k, opts, cur, onch) {
    const s = el("select", { class: "stu-num", "aria-label": label, onchange: () => onch(s.value) }, opts.map(([v, t]) => el("option", { value: v }, t)));
    s.value = String(cur); return s;
  }
  function drawCtl() {
    const r = R(), st = r ? r.settings : { preload: 43, drive_ramp_deg: 60, coast_ramp_deg: 45, preload_options: [5, 10, 20, 30, 43, 60], ramp_options: [30, 40, 45, 50, 60] };
    const cur = (k) => (DIF.set[k] != null ? DIF.set[k] : st[k]);
    const opt = (xs, u, cur_) => [...new Set([...xs, +cur_])].sort((a, b) => a - b).map((v) => [v, `${fmtN(v)}${u}`]);
    const pk = el("input", { type: "range", min: -1, max: 1, step: 0.05, value: DIF.pick, class: "stu-range", "aria-label": "Throttle in the corner" }), po = el("output", {}, `${fmtN(100 * DIF.pick)} %`);
    pk.oninput = () => { DIF.pick = +pk.value; po.textContent = `${fmtN(100 * DIF.pick)} %`; refresh(); };
    const sl = el("select", { class: "stu-num", "aria-label": "Slow motion", onchange: () => { DIF.slow = +sl.value; } }, [[1 / 100, "1/100"], [1 / 25, "1/25"], [1 / 8, "1/8"]].map(([v, t]) => el("option", { value: v }, t))); sl.value = String(DIF.slow);
    const kids = [el("h4", {}, "The differential"),
      row("Type", sel("Type", "type", DIF_TYPES, typ(), (v) => setK("type", v))),
      row("Preload", sel("Preload", "preload", opt(st.preload_options, " N·m", cur("preload")), cur("preload"), (v) => setK("preload", +v)), "Belleville"),
      row("Drive ramp", sel("Drive ramp", "drive_ramp_deg", opt(st.ramp_options, "°", cur("drive_ramp_deg")), cur("drive_ramp_deg"), (v) => setK("drive_ramp_deg", +v)), "on power"),
      row("Coast ramp", sel("Coast ramp", "coast_ramp_deg", opt(st.ramp_options, "°", cur("coast_ramp_deg")), cur("coast_ramp_deg"), (v) => setK("coast_ramp_deg", +v)), "off power"),
      el("h4", {}, "In the corner"),
      el("div", { class: "stu-slide eng-slide" }, el("b", {}, "thr"), pk, po),
      el("p", { class: "stu-note" }, "−100 %: full lift and braking. 100 %: full throttle."),
      DIF.step === 3 ? el("h4", {}, "The lap") : null,
      DIF.step === 3 ? row("Event", sel("Event", "event", [["skidpad", "Skidpad"], ["acceleration", "Acceleration"], ["autocross", "Autocross"]], DIF.event, (v) => { DIF.event = v; DIF.lap = null; redraw(); runLap(); })) : null,
      DIF.step === 4 ? el("h4", {}, "Setup sweep") : null,
      DIF.step === 4 ? row("Step", sel("Step", "by", [["preload", "Preload"], ["drive_ramp_deg", "Drive ramp"], ["coast_ramp_deg", "Coast ramp"]], DIF.sweepBy, (v) => { DIF.sweepBy = v; DIF.sweep = null; redraw(); })) : null,
      DIF.step === 4 ? el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", disabled: !!DIF.sweepBusy, onclick: () => { runSweep(); setTimeout(drawCtl, 50); } }, DIF.sweepBusy ? "Running…" : "Run the sweep")) : null,
      el("h4", {}, "Animation"), row("Slow motion", sl, "of real time"),
      el("div", { class: "stu-btns" },
        el("button", { class: "btn small ghost-light", onclick: () => { DIF.set = {}; changed(); } }, "Back to the car's diff"),
        DIF.step < 4 ? el("button", { class: "btn small primary", onclick: () => go(DIF.step + 1) }, `Next: ${DIF_STEPS[DIF.step + 1][1].toLowerCase()} →`) : null)];
    ctl.replaceChildren(...kids.filter(Boolean));
  }
  function drawOut() {
    const r = R();
    if (!r) { out.replaceChildren(el("p", { class: "stu-note" + (DIF.err ? " err" : "") }, DIF.err || "Solving…")); return; }
    const kv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));
    const ov = difOverrides(), n = Object.keys(ov).length, msg = el("p", { class: "stu-note" });
    const lock = at("now", "lock"), kids = [el("h4", {}, "At this point"),
      kv("Inside rear", `${fmtN(at("now", "F_inside"))} N of ${fmtN(at("now", "cap_inside"))}`), kv("Outside rear", `${fmtN(at("now", "F_outside"))} N of ${fmtN(at("now", "cap_outside"))}`),
      kv("Torque moved across", `${fmtN(Math.abs(at("now", "dT")))} N·m`), kv("Lock torque", typ() === "spool" ? "locked" : `${fmtN(lock)} N·m`),
      kv("Plates", typ() === "spool" ? "–" : at("now", "slipping") ? "slipping" : "holding"), kv("Yaw moment", `${fmtN(at("now", "Mz"))} N·m`),
      kv("Bias on / off power", typ() === "drexler" ? `${fmtN(r.tbr_drive, 2)} / ${fmtN(r.tbr_coast, 2)}` : typ() === "open" ? "1 / 1" : "∞"),
      el("h4", {}, "Into the car"),
      el("p", { class: "stu-note" }, n ? `${n} input${n === 1 ? "" : "s"}: ${Object.entries(ov).map(([k, v]) => `${k.replace("pt:differential.", "")} ${v}`).join(", ")}. The lap, the multibody car and the optimal-control lap all read them.` : "Nothing changed from the car's diff."),
      el("div", { class: "stu-btns", style: "margin-top:6px" },
        el("button", { class: "btn small primary", disabled: !n, onclick: () => { Object.assign(S.overrides.ic, ov); DIF.set = {}; DIF.res = null; DIF.lap = null; DIF.sweep = null; msg.textContent = `Put ${n} input${n === 1 ? "" : "s"} in the car. Run the simulation to see the lap.`; if (S.car === "ic") pending(); changed(); } }, "Put into the car"),
        el("button", { class: "btn small ghost-light", onclick: () => { if (S.car !== "ic") return; runSim(); } }, "Run simulation")), msg];
    if (!at("now", "feasible")) kids.splice(1, 0, el("p", { class: "stu-note err" }, "The inside tire cannot take its share: the car cannot hold this much throttle in this corner with this diff."));
    out.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- canvas helpers
  const c2 = cv.getContext("2d"), DW = 1280, DH = 720; let raf = 0, last = 0, visible = true;
  cv.width = 1600; cv.height = 900;
  const MONO = (w, s) => `${w} ${s}px 'JetBrains Mono', monospace`;
  const txt = (s, x, y, o = {}) => { c2.globalAlpha = o.alpha ?? 1; c2.font = o.font || MONO(500, 13); c2.fillStyle = o.col || "#fff"; c2.textAlign = o.align || "left"; c2.textBaseline = o.base || "alphabetic"; c2.fillText(s, x, y); c2.globalAlpha = 1; };
  function ground() { c2.fillStyle = WS_C.navy; c2.fillRect(0, 0, DW, DH); c2.strokeStyle = WS_C.grid; c2.lineWidth = 1; for (let x = 0; x <= DW; x += 40) { c2.beginPath(); c2.moveTo(x, 0); c2.lineTo(x, DH); c2.stroke(); } for (let y = 0; y <= DH; y += 40) { c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); } }
  function tag(s, x, y, col = WS_C.orange, align = "left") { c2.font = MONO(600, 12); const w = c2.measureText(s).width + 14, x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x; c2.fillStyle = "rgba(0,14,47,.88)"; c2.fillRect(x0, y - 13, w, 22); c2.strokeStyle = col; c2.lineWidth = 1.3; c2.strokeRect(x0, y - 13, w, 22); txt(s, x0 + 7, y + 3, { font: MONO(600, 12), col }); }
  function arrow(x0, y0, x1, y1, col, w = 3) {
    const a = Math.atan2(y1 - y0, x1 - x0), L = Math.hypot(x1 - x0, y1 - y0); if (L < 2) return;
    c2.strokeStyle = col; c2.fillStyle = col; c2.lineWidth = w; c2.beginPath(); c2.moveTo(x0, y0); c2.lineTo(x1 - 8 * Math.cos(a), y1 - 8 * Math.sin(a)); c2.stroke();
    c2.beginPath(); c2.moveTo(x1, y1); c2.lineTo(x1 - 13 * Math.cos(a - 0.4), y1 - 13 * Math.sin(a - 0.4)); c2.lineTo(x1 - 13 * Math.cos(a + 0.4), y1 - 13 * Math.sin(a + 0.4)); c2.closePath(); c2.fill();
  }
  const pts = (xs, ys) => xs.map((x, k) => [x, ys[k]]);
  /* chart: series [{pts, col, w, dash, label, lab, alpha}], fixed ranges, a vertical marker, shaded x-bands */
  function chart(x, y, w, h, series, o = {}) {
    const all = series.flatMap((s) => s.pts).filter((p) => p[0] != null && p[1] != null && isFinite(p[0]) && isFinite(p[1]));
    if (!all.length) return null;
    const xa = o.xr || [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
    const ys = all.map((p) => p[1]), ya = o.yr || [Math.min(0, ...ys) * 1.08, Math.max(0, ...ys) * 1.08 || 1];
    const X = (v) => x + w * (v - xa[0]) / ((xa[1] - xa[0]) || 1), Y = (v) => y + h - h * (v - ya[0]) / ((ya[1] - ya[0]) || 1);
    for (const bd of o.bands || []) { c2.fillStyle = bd.col; c2.fillRect(Math.max(x, X(bd.x0)), y, Math.min(x + w, X(bd.x1)) - Math.max(x, X(bd.x0)), h); }
    c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(x, y, w, h);
    if (ya[0] < 0 && ya[1] > 0) { c2.strokeStyle = "rgba(255,255,255,.18)"; c2.beginPath(); c2.moveTo(x, Y(0)); c2.lineTo(x + w, Y(0)); c2.stroke(); }
    const f = MONO(500, 11), xf = o.xfmt || ((v) => fmtN(v, Math.abs(xa[1] - xa[0]) < 5 ? 1 : 0)), yf = o.yfmt || ((v) => fmtN(v));
    txt(o.yl || "", x, y - 10, { col: WS_C.dim, font: f }); txt(o.xl || "", x + w, y + h + 34, { col: WS_C.dim, font: f, align: "right" });
    [xa[0], (xa[0] + xa[1]) / 2, xa[1]].forEach((v, i) => txt(xf(v), X(v), y + h + 16, { col: WS_C.dim, font: f, align: ["left", "center", "right"][i] }));
    [ya[0], (ya[0] + ya[1]) / 2, ya[1]].forEach((v) => txt(yf(v), x - 6, Y(v) + 4, { col: WS_C.dim, font: f, align: "right" }));
    c2.save(); c2.beginPath(); c2.rect(x, y, w, h); c2.clip();
    for (const s of series) {
      c2.strokeStyle = s.col; c2.lineWidth = s.w || 2.5; c2.setLineDash(s.dash || []); c2.globalAlpha = s.alpha ?? 1;
      c2.beginPath(); let up = false; s.pts.forEach((p) => { if (p[1] == null || !isFinite(p[1]) || !isFinite(p[0])) { up = false; return; } if (up) c2.lineTo(X(p[0]), Y(p[1])); else { c2.moveTo(X(p[0]), Y(p[1])); up = true; } }); c2.stroke();
      c2.setLineDash([]); c2.globalAlpha = 1;
    }
    c2.restore();
    for (const s of series) if (s.label) { const q = s.lab || s.pts.filter((p) => p[1] != null && isFinite(p[1])).pop(); if (q) txt(s.label, X(q[0]) + (s.ldx ?? -4), Y(q[1]) + (s.ldy ?? -8), { col: s.col, align: s.lalign || "right", font: MONO(600, 12) }); }
    if (o.mark != null) { c2.strokeStyle = "rgba(255,255,255,.7)"; c2.setLineDash([4, 4]); c2.beginPath(); c2.moveTo(X(o.mark), y); c2.lineTo(X(o.mark), y + h); c2.stroke(); c2.setLineDash([]); }
    return { X, Y };
  }
  const dot = (C, px, py, col = "#fff", lab = "", dx = 10) => { if (!C || !isFinite(py)) return; c2.fillStyle = col; c2.beginPath(); c2.arc(C.X(px), C.Y(py), 6, 0, 7); c2.fill(); if (lab) txt(lab, C.X(px) + dx, C.Y(py) - 10, { font: MONO(600, 12), col, align: dx < 0 ? "right" : "left" }); };

  // ---------------------------------------------------------------- step 1: the diff turning
  const AY = 330, HX0 = 300, HX1 = 620, HR = 96;              // axle line, housing ends, housing radius
  /* marks on a rotating cylinder of radius rad seen side-on: y = AY + rad·sin, drawn only on the near side */
  function spin(x0, x1, rad, ang, n, col, w = 2) {
    for (let k = 0; k < n; k++) { const a = ang + (k * 2 * Math.PI) / n, cz = Math.cos(a); if (cz < 0) continue; c2.globalAlpha = 0.35 + 0.65 * cz; c2.strokeStyle = col; c2.lineWidth = w; c2.beginPath(); c2.moveTo(x0, AY + rad * Math.sin(a)); c2.lineTo(x1, AY + rad * Math.sin(a)); c2.stroke(); }
    c2.globalAlpha = 1;
  }
  function drawInside(dt) {
    const r = R(), c = r.corner, t = typ(), s = r.settings, i = pickIdx();
    const Fi = at("now", "F_inside"), Fo = at("now", "F_outside"), slip = t === "open" || (t === "drexler" && at("now", "slipping")), drive = at("now", "drive"), lock = at("now", "lock");
    const wm = (c.w_inside + c.w_outside) / 2, wl = slip ? c.w_inside : wm, wr = slip ? c.w_outside : wm;
    if (DIF.play) { DIF.th.h += wm * DIF.slow * dt; DIF.th.l += wl * DIF.slow * dt; DIF.th.r += wr * DIF.slow * dt; }
    const th = DIF.th, Tin = Math.abs(drive) * r.r_tire, on = drive >= 0;
    // clamp: lock above the preload, as a ring separation (px) and arrows on the plates
    const L = on ? r.L_drive : r.L_coast, clampF = t === "drexler" ? Math.min(1, (L * Tin) / 400) : 0;
    const sep = 3 + 9 * clampF;
    // halfshafts and tires (left = inside of a left-hand corner)
    const shaft = (x0, x1, a, w) => { const g = c2.createLinearGradient(0, AY - 16, 0, AY + 16); g.addColorStop(0, "#5d6f93"); g.addColorStop(0.5, "#c9d6ee"); g.addColorStop(1, "#4a5b7d"); c2.fillStyle = g; c2.fillRect(x0, AY - 14, x1 - x0, 28); spin(x0 + 4, x1 - 4, 14, a, 6, "rgba(0,14,47,.7)", 2); };
    shaft(110, HX0 - 50, th.l, wl); shaft(HX1 + 50, 810, th.r, wr);
    const tire = (x, a, lab, F, cap, col) => {
      c2.fillStyle = "#0b1633"; c2.strokeStyle = "rgba(201,214,238,.6)"; c2.lineWidth = 2; c2.beginPath(); c2.roundRect(x - 40, AY - 120, 80, 240, 16); c2.fill(); c2.stroke();
      c2.save(); c2.beginPath(); c2.roundRect(x - 40, AY - 120, 80, 240, 16); c2.clip();
      for (let k = 0; k < 18; k++) { const q = a + (k * 2 * Math.PI) / 18, cz = Math.cos(q); if (cz < 0) continue; c2.strokeStyle = `rgba(201,214,238,${0.15 + 0.35 * cz})`; c2.lineWidth = 3; c2.beginPath(); c2.moveTo(x - 40, AY + 118 * Math.sin(q)); c2.lineTo(x + 40, AY + 118 * Math.sin(q)); c2.stroke(); }
      c2.restore();
      txt(lab, x, AY - 134, { align: "center", font: MONO(600, 12), col: WS_C.dim });
      const len = Math.max(-150, Math.min(150, F / 12));
      arrow(x, AY + 150, x, AY + 150 - (len >= 0 ? 1 : -1) * Math.max(4, Math.abs(len)), col, 4);
      txt(`${fmtN(F)} N`, x, AY + 176, { align: "center", font: MONO(700, 15), col });
      txt(`GRIP ${fmtN(cap)} N`, x, AY + 198, { align: "center", font: MONO(500, 11), col: WS_C.dim });
    };
    tire(70, th.l, "INSIDE REAR", Fi, at("now", "cap_inside"), DIF_COL.inside);
    tire(850, th.r, "OUTSIDE REAR", Fo, at("now", "cap_outside"), DIF_COL.outside);
    // housing with the sprocket flange
    c2.fillStyle = "#12285a"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2;
    c2.beginPath(); c2.roundRect(HX0, AY - HR, HX1 - HX0, 2 * HR, 14); c2.fill(); c2.stroke();
    c2.beginPath(); c2.roundRect(HX0 - 50, AY - 34, 50, 68, 6); c2.fill(); c2.stroke(); c2.beginPath(); c2.roundRect(HX1, AY - 34, 50, 68, 6); c2.fill(); c2.stroke();
    const SX = 540; c2.fillStyle = "#1a3672"; c2.fillRect(SX, AY - 168, 22, 336); c2.strokeRect(SX, AY - 168, 22, 336);
    for (let k = 0; k < 36; k++) { const a = th.h + (k * 2 * Math.PI) / 36, cz = Math.cos(a); if (cz < 0) continue; const y = AY + 168 * Math.sin(a); c2.fillStyle = `rgba(201,214,238,${0.3 + 0.6 * cz})`; c2.fillRect(SX - 2, y - 2, 26, 4); }
    txt("SPROCKET", SX + 11, AY - 182, { align: "center", font: MONO(600, 11), col: WS_C.dim });
    arrow(SX + 11, 70, SX + 11, AY - 176, WS_C.orange, 3); txt(`${fmtN(Tin)} N·m ${on ? "IN" : "BACK"}`, SX + 24, 86, { font: MONO(600, 12), col: WS_C.orange });
    spin(HX0 + 4, HX1 - 4, HR - 4, th.h, 8, "rgba(201,214,238,.35)", 1.5);
    // inside the housing: pressure rings either side of the cross pins, plate packs, side gears
    const cx = 430;
    c2.fillStyle = "#0a1a40"; c2.fillRect(HX0 + 14, AY - HR + 14, HX1 - HX0 - 28, 2 * HR - 28);
    const ring = (x0, x1) => { c2.fillStyle = "#3c5793"; c2.fillRect(x0, AY - 70, x1 - x0, 140); c2.strokeStyle = "rgba(201,214,238,.8)"; c2.lineWidth = 1.5; c2.strokeRect(x0, AY - 70, x1 - x0, 140); };
    ring(cx - 26 - sep, cx - 6 - sep); ring(cx + 6 + sep, cx + 26 + sep);
    // the V notches the pin sits in
    c2.fillStyle = "#0a1a40"; for (const sg of [-1, 1]) { c2.beginPath(); c2.moveTo(cx + sg * (6 + sep), AY - 16); c2.lineTo(cx + sg * (16 + sep), AY); c2.lineTo(cx + sg * (6 + sep), AY + 16); c2.fill(); }
    c2.fillStyle = WS_C.orange; c2.beginPath(); c2.arc(cx, AY, 10, 0, 7); c2.fill(); txt("CROSS PIN", cx, AY - 82, { align: "center", font: MONO(600, 11), col: WS_C.orange });
    // plate packs: outer plates (housing, tall) and inner plates (side gear, short)
    const nf = Math.max(2, Math.round((s.friction_faces || 6) / 2) + 1), pack = (dir) => {
      const xs = []; for (let k = 0; k < nf * 2; k++) xs.push(cx + dir * (34 + sep + k * 7));
      xs.forEach((x, k) => { const outer = k % 2 === 0; c2.fillStyle = outer ? "#9fb3d9" : (slip && t !== "spool" ? `rgba(238,105,33,${0.6 + 0.4 * Math.sin(performance.now() / 90 + k)})` : "#d6dde9"); c2.fillRect(x - 2, outer ? AY - 72 : AY - 50, 4, outer ? 144 : 100); });
      if (clampF > 0.02) { const xe = xs[xs.length - 1] + dir * 12; arrow(xe + dir * 26 * clampF + dir * 8, AY - 58, xe, AY - 58, "#facc15", 2.5); arrow(xe + dir * 26 * clampF + dir * 8, AY + 58, xe, AY + 58, "#facc15", 2.5); }
      return xs[xs.length - 1];
    };
    const pl = pack(-1), pr = pack(1);
    // side gears
    c2.fillStyle = "#6f86b8"; c2.fillRect(pl - 30, AY - 40, 22, 80); c2.fillRect(pr + 8, AY - 40, 22, 80);
    txt("PLATE PACK", (pl + cx) / 2 - 10, AY + 100, { align: "center", font: MONO(600, 11), col: WS_C.dim }); txt("PLATE PACK", (pr + cx) / 2 + 10, AY + 100, { align: "center", font: MONO(600, 11), col: WS_C.dim });
    txt("SIDE GEAR", pl - 19, AY - 108, { align: "center", font: MONO(500, 10.5), col: WS_C.dim });
    if (t === "open") tag("OPEN: NO PLATES CLAMPED", cx, AY + 132, DIF_COL.open, "center");
    else if (t === "spool") tag("SPOOL: BOTH SHAFTS LOCKED TO THE HOUSING", cx, AY + 132, DIF_COL.spool, "center");
    else tag(slip ? `PLATES SLIPPING · LOCK ${fmtN(lock)} N·M` : `PLATES HOLDING · ${fmtN(Math.abs(at("now", "dT")))} OF ${fmtN(lock)} N·M`, cx, AY + 132, slip ? WS_C.orange : "#2dd4bf", "center");
    txt(`${fmtN(wl, 1)} RAD/S`, 180, AY - 26, { align: "center", font: MONO(600, 12), col: DIF_COL.inside }); txt(`${fmtN(wr, 1)} RAD/S`, 740, AY - 26, { align: "center", font: MONO(600, 12), col: DIF_COL.outside });

    // the ramp in detail: the pin between the two rings' V notches, unrolled around the ring
    const ix = 930, iy = 90, iw = 310, ih = 230;
    c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(ix, iy, iw, ih); txt("THE RAMP, UNROLLED · ↔ ROUND THE RING, ↕ ALONG THE AXLE", ix, iy - 10, { font: MONO(500, 10.5), col: WS_C.dim });
    if (t === "drexler") {
      const ad = (s.drive_ramp_deg * Math.PI) / 180, ac = (s.coast_ramp_deg * Math.PI) / 180, mx = ix + iw / 2, my = iy + ih / 2, d = 70;
      const gap = 14 + 22 * clampF, shift = (on ? 1 : -1) * Math.min(d * 0.6, (gap - 14) / Math.tan(on ? ad : ac) + 4);
      for (const sg of [-1, 1]) {
        const y0 = my + sg * gap, vx = (a) => d * Math.cos(a), vy = (a) => d * Math.sin(a);
        c2.fillStyle = "#3c5793"; c2.strokeStyle = "rgba(201,214,238,.8)"; c2.lineWidth = 1.5; c2.beginPath();
        c2.moveTo(ix + 6, y0 + sg * 4); c2.lineTo(mx - vx(ac), y0 + sg * 4); c2.lineTo(mx, y0 + sg * (4 - vy(ac) * 0.4)); c2.lineTo(mx + vx(ad), y0 + sg * 4); c2.lineTo(ix + iw - 6, y0 + sg * 4);
        c2.lineTo(ix + iw - 6, y0 + sg * 60); c2.lineTo(ix + 6, y0 + sg * 60); c2.closePath(); c2.fill(); c2.stroke();
      }
      c2.fillStyle = WS_C.orange; c2.beginPath(); c2.arc(mx + shift, my, 12, 0, 7); c2.fill();
      txt(`COAST ${fmtN(s.coast_ramp_deg)}°`, ix + 10, iy + 20, { font: MONO(600, 12), col: on ? WS_C.dim : "#2dd4bf" }); txt(`DRIVE ${fmtN(s.drive_ramp_deg)}°`, ix + iw - 10, iy + 20, { font: MONO(600, 12), col: on ? WS_C.orange : WS_C.dim, align: "right" });
      txt(`PRELOAD ${fmtN(s.preload)} N·M + ${fmtN(100 * L)} % × ${fmtN(Tin)} = ${fmtN(lock)} N·M`, ix + iw / 2, iy + ih - 10, { align: "center", font: MONO(600, 11.5), col: "#facc15" });
    } else txt(t === "open" ? "NO RAMPS: AN OPEN DIFF" : "NO RAMPS: A SPOOL", ix + iw / 2, iy + ih / 2, { align: "center", font: MONO(600, 14), col: WS_C.dim });

    // the car from above, turning left: rear forces and the diff's yaw moment
    const ox = 1085, oy = 545, Mz = at("now", "Mz");
    c2.save(); c2.translate(ox, oy);
    c2.strokeStyle = "rgba(201,214,238,.6)"; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(-26, -110); c2.lineTo(26, -110); c2.lineTo(40, 60); c2.lineTo(-40, 60); c2.closePath(); c2.stroke();
    for (const [x, y] of [[-60, -80], [60, -80], [-60, 50], [60, 50]]) { c2.fillStyle = "#0b1633"; c2.fillRect(x - 10, y - 22, 20, 44); c2.strokeRect(x - 10, y - 22, 20, 44); }
    const sc = (F) => Math.max(-80, Math.min(80, F / 18));
    arrow(-60, 50, -60, 50 - sc(Fi), DIF_COL.inside, 4); arrow(60, 50, 60, 50 - sc(Fo), DIF_COL.outside, 4);
    if (Math.abs(Mz) > 5) { const k = Math.min(1, Math.abs(Mz) / 900), a0 = -Math.PI / 2 - 0.9 * k, a1 = -Math.PI / 2 + 0.9 * k; c2.strokeStyle = Mz > 0 ? "#facc15" : "#7fb0ff"; c2.lineWidth = 3; c2.beginPath(); c2.arc(0, -10, 92, a0, a1); c2.stroke(); const ae = Mz > 0 ? a0 : a1, dir = Mz > 0 ? -1 : 1; c2.fillStyle = c2.strokeStyle; c2.beginPath(); c2.moveTo(92 * Math.cos(ae), -10 + 92 * Math.sin(ae)); c2.lineTo(92 * Math.cos(ae) - dir * 12 * Math.sin(ae) + 6 * Math.cos(ae), -10 + 92 * Math.sin(ae) + dir * 12 * Math.cos(ae)); c2.lineTo(92 * Math.cos(ae) - dir * 12 * Math.sin(ae) - 6 * Math.cos(ae), -10 + 92 * Math.sin(ae) + dir * 12 * Math.cos(ae)); c2.fill(); }
    c2.restore();
    txt("FROM ABOVE · TURNING LEFT", ox, 385, { align: "center", font: MONO(500, 10.5), col: WS_C.dim });
    txt(`YAW MOMENT ${fmtN(Mz)} N·M ${Mz > 5 ? "· TURNS IT IN" : Mz < -5 ? "· HOLDS IT STRAIGHT" : ""}`, ox, 690, { align: "center", font: MONO(600, 12), col: Mz > 0 ? "#facc15" : "#7fb0ff" });
    txt(`${fmtN(at("now", "ax_g"), 2)} G · ${fmtN(c.ay_g, 2)} G LATERAL`, 460, 690, { align: "center", font: MONO(600, 12), col: WS_C.dim });
  }

  // ---------------------------------------------------------------- step 2: locking curves
  function drawLock() {
    const r = R(), T = r.lock.T, t = typ(), pos = T.map((x, k) => [x, k]).filter(([x]) => x >= 0);
    const Tp = pos.map(([x]) => x), drv = pos.map(([, k]) => r.lock.drive[k]);
    const neg = T.map((x, k) => [x, k]).filter(([x]) => x < 0), Tc = neg.map(([x]) => -x), cst = neg.map(([, k]) => r.lock.coast[k]);
    const Tin = Math.abs(at("now", "drive")) * r.r_tire, on = at("now", "drive") >= 0;
    const ser = t === "drexler" ? [{ pts: pts(Tp, drv), col: WS_C.orange, w: 3, label: "DRIVE" }, { pts: pts(Tc, cst), col: "#2dd4bf", w: 3, label: "COAST", lab: [Tc[0], cst[0]], lalign: "left", ldx: 8, ldy: 4 }] : [];
    ser.push({ pts: [[0, 0], [1500, 0]], col: DIF_COL.open, w: 1.6, dash: [6, 5], label: "OPEN", lab: [1500, 0], ldy: -8 });
    const A = chart(90, 70, 520, 520, ser, { xr: [0, 1500], yr: [0, 700], xl: "AXLE TORQUE [N·M]", yl: "LOCK TORQUE: THE MOST THE DIFF MOVES ACROSS [N·M]", mark: Tin });
    if (A && t === "drexler") { dot(A, Tin, on ? difLerp(Tin, Tp, drv) : difLerp(Tin, Tc.slice().reverse(), cst.slice().reverse()), "#fff", "NOW"); txt(`PRELOAD ${fmtN(r.settings.preload)} N·M`, A.X(20), A.Y(r.settings.preload) - 8, { font: MONO(600, 11), col: "#facc15" }); }
    // bias ratio: the torque the better wheel can get over the worse one
    const tbr = (Tv, lk) => (Tv > lk ? (Tv + lk) / (Tv - lk) : NaN);
    const s2 = t === "drexler" ? [{ pts: Tp.map((x, k) => [x, tbr(x, drv[k])]), col: WS_C.orange, w: 3, label: `DRIVE → ${fmtN(r.tbr_drive, 2)}` }, { pts: Tc.map((x, k) => [x, tbr(x, cst[k])]), col: "#2dd4bf", w: 3, label: `COAST → ${fmtN(r.tbr_coast, 2)}`, lab: [Tc[0], tbr(Tc[0], cst[0])], lalign: "left", ldx: 8, ldy: 4 }] : [];
    s2.push({ pts: [[0, 1], [1500, 1]], col: DIF_COL.open, w: 1.6, dash: [6, 5], label: "OPEN 1:1", lab: [1500, 1], ldy: -8 });
    chart(720, 70, 500, 520, s2, { xr: [0, 1500], yr: [1, 8], xl: "AXLE TORQUE [N·M]", yl: "TORQUE BIAS RATIO: BETTER WHEEL / WORSE WHEEL", mark: Tin, yfmt: (v) => fmtN(v, 1) });
    if (t === "spool") txt("A SPOOL LOCKS AT ANY TORQUE: BIAS UNLIMITED", 640, 660, { align: "center", font: MONO(600, 14), col: DIF_COL.spool });
    else txt("BELOW THE PRELOAD THE DIFF HOLDS ANY SPLIT: THE CURVES START WHERE THE AXLE TORQUE PASSES IT", 640, 668, { align: "center", font: MONO(500, 11.5), col: WS_C.dim });
  }

  // ---------------------------------------------------------------- step 3: one corner, lift to full throttle
  function bandsOf(k) {
    const c = Cn(k); if (!c || !c.feasible) return [];
    const out = []; let s0 = null; c.ax_g.forEach((x, j) => { if (!c.feasible[j] && s0 == null) s0 = j ? (x + c.ax_g[j - 1]) / 2 : x; if ((c.feasible[j] || j === c.ax_g.length - 1) && s0 != null) { out.push({ x0: s0, x1: c.feasible[j] ? (x + c.ax_g[j - 1]) / 2 : x, col: "rgba(255,90,90,.14)" }); s0 = null; } });
    return out;
  }
  function drawCorner() {
    const c = Cn(), ax = c.ax_g, xr = [ax[0], ax[ax.length - 1]], m = at("now", "ax_g");
    const A = chart(90, 70, 520, 520, [
      { pts: pts(ax, c.cap_inside), col: DIF_COL.inside, w: 1.5, dash: [6, 5] }, { pts: pts(ax, c.cap_outside), col: DIF_COL.outside, w: 1.5, dash: [6, 5] },
      { pts: pts(ax, c.F_inside), col: DIF_COL.inside, w: 3, label: "INSIDE", lalign: "right" }, { pts: pts(ax, c.F_outside), col: DIF_COL.outside, w: 3, label: "OUTSIDE" }],
      { xr, xl: "LONGITUDINAL ACCELERATION [G] · LIFT ← → THROTTLE", yl: "REAR TIRE FORCE [N] · DASHED: GRIP", mark: m, bands: bandsOf("now"), xfmt: (v) => fmtN(v, 2) });
    dot(A, m, at("now", "F_inside"), DIF_COL.inside); dot(A, m, at("now", "F_outside"), DIF_COL.outside);
    const ser = [["open", "OPEN"], ["spool", "SPOOL"], ["now", typ() === "drexler" ? "THIS DREXLER" : typ().toUpperCase()]].filter(([k]) => Cn(k) && Cn(k).Mz)
      .map(([k, lab]) => ({ pts: pts(Cn(k).ax_g, Cn(k).Mz.map((v, j) => (Cn(k).feasible[j] ? v : NaN))), col: DIF_COL[k], w: k === "now" ? 3.5 : 2, label: lab, lab: [Cn(k).ax_g[0], Cn(k).Mz[0]], lalign: "left", ldx: 6, ldy: k === "spool" ? 18 : -8 }));
    const B = chart(720, 70, 500, 520, ser, { xr, xl: "LONGITUDINAL ACCELERATION [G]", yl: "YAW MOMENT FROM THE DIFF [N·M] · + TURNS IN · GAPS: CANNOT HOLD", mark: m, xfmt: (v) => fmtN(v, 2) });
    dot(B, m, at("now", "Mz"), DIF_COL.now, `${fmtN(at("now", "Mz"))} N·M`);
    txt("OFF POWER THE COAST RAMP HOLDS THE CAR STRAIGHT (NEGATIVE); ON POWER THE LOADED OUTSIDE WHEEL PUSHES IT IN", 640, 668, { align: "center", font: MONO(500, 11.5), col: WS_C.dim });
  }

  // ---------------------------------------------------------------- step 4: around a lap
  function drawLap(dt) {
    const L = DIF.lap;
    if (!L) { txt(DIF.lapErr ? "The lap could not be solved." : `Driving the ${DIF.event} lap, then the multibody car…`, DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: DIF.lapErr ? "#ff8a8a" : WS_C.dim }); return; }
    const q = L.qss, mb = L.multibody && !L.multibody.error ? L.multibody : null, S_ = q.s[q.s.length - 1];
    if (DIF.play) DIF.lt += dt * 0.6; const tq = (DIF.lt * 1 + 0) % (L.time_s + 1.5);
    // where the car is: invert t(s) of the quasi-steady lap
    const tq_s = [0]; for (let k = 1; k < q.s.length; k++) tq_s.push(tq_s[k - 1] + (q.s[k] - q.s[k - 1]) / Math.max(1, (q.v[k] + q.v[k - 1]) / 2));
    const sNow = difLerp(Math.min(tq, tq_s[tq_s.length - 1]), tq_s, q.s);
    // track map coloured by the quasi-steady yaw moment
    if (L.xy && L.xy.x.length > 1) {
      const xs = L.xy.x, ys = L.xy.y, x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min(420 / ((x1 - x0) || 1), 520 / ((y1 - y0) || 1));
      const X = (x) => 70 + 210 - (k * (x1 - x0)) / 2 + k * (x - x0) + 0, Y = (y) => 90 + 260 + (k * (y1 - y0)) / 2 - k * (y - y0);
      const mz = q.diff_Mz || q.s.map(() => 0), mm = Math.max(1, ...mz.map(Math.abs));
      for (let j = 1; j < xs.length; j++) { const v = mz[j] / mm; c2.strokeStyle = v > 0 ? `rgba(250,204,21,${0.25 + 0.75 * v})` : `rgba(127,176,255,${0.25 - 0.75 * v})`; c2.lineWidth = 6; c2.beginPath(); c2.moveTo(X(xs[j - 1]), Y(ys[j - 1])); c2.lineTo(X(xs[j]), Y(ys[j])); c2.stroke(); }
      c2.fillStyle = "#fff"; c2.beginPath(); c2.arc(X(difLerp(sNow, q.s, xs)), Y(difLerp(sNow, q.s, ys)), 8, 0, 7); c2.fill();
      txt("YELLOW: THE DIFF TURNS THE CAR IN · BLUE: HOLDS IT STRAIGHT", 70, 660, { font: MONO(500, 11), col: WS_C.dim });
    }
    const xr = [0, S_];
    // the quasi-steady lap's diff_dT is the size of the transfer; signed from the two rear forces, as the multibody's
    const rt = R() ? R().r_tire : 0.198, qdT = q.F_rear_inner && q.F_rear_outer ? q.F_rear_inner.map((v, k) => (v - q.F_rear_outer[k]) * rt) : [];
    const s1 = [{ pts: pts(q.s, qdT), col: DIF_COL.qss, w: 2, label: "QUASI-STEADY", lab: [S_ * 0.02, qdT.length ? qdT[0] : 0], lalign: "left", ldx: 0 }];
    if (mb && mb.diff_dT) s1.push({ pts: pts(mb.s, mb.diff_dT), col: DIF_COL.mb, w: 2, alpha: 0.9, label: "MULTIBODY", lab: [S_ * 0.98, mb.diff_dT[mb.diff_dT.length - 1]], ldy: 18 });
    const A = chart(600, 70, 620, 240, s1, { xr, xl: "DISTANCE [M]", yl: "TORQUE TO THE INSIDE WHEEL OVER THE OUTSIDE [N·M] · − : TO THE OUTSIDE", mark: sNow });
    const s2 = [{ pts: pts(q.s, q.diff_Mz || []), col: DIF_COL.qss, w: 2 }];
    if (mb && mb.diff_Mz) s2.push({ pts: pts(mb.s, mb.diff_Mz), col: DIF_COL.mb, w: 2, alpha: 0.9 });
    chart(600, 380, 620, 240, s2, { xr, xl: "DISTANCE [M]", yl: "YAW MOMENT FROM THE DIFF [N·M]", mark: sNow });
    tag(`QUASI-STEADY ${fmtN(L.time_s, 3)} S`, 600, 668, "#fff"); if (mb) tag(`MULTIBODY ${fmtN(mb.time_s, 3)} S${mb.completed ? "" : " · DID NOT FINISH"}`, 820, 668, DIF_COL.mb);
    else if (L.multibody && L.multibody.error) txt("MULTIBODY: " + L.multibody.error, 820, 672, { font: MONO(500, 11), col: "#ff8a8a" });
  }

  // ---------------------------------------------------------------- step 5: setup sweep
  function drawSetup() {
    const W = DIF.sweep;
    if (!W) { txt(DIF.sweepBusy ? "Running the events for each option…" : DIF.sweepErr ? "The sweep could not be run." : "Press Run the sweep.", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: DIF.sweepErr ? "#ff8a8a" : WS_C.dim }); return; }
    const rows = W.rows, pmax = Math.max(...rows.map((x) => x.points)), pmin = Math.min(...rows.map((x) => x.points)), cur = R() ? (DIF.set[W.key] ?? R().settings[W.key]) : null;
    const x0 = 100, y0 = 150, w = 1080, h = 330, bw = w / rows.length;
    txt(`POINTS OVER ACCELERATION, SKIDPAD AND AUTOCROSS · ${W.key.replace(/_/g, " ").toUpperCase()}`, x0, 70, { font: MONO(500, 12), col: WS_C.dim });
    const lo = pmin - Math.max(0.5, (pmax - pmin) * 0.6);
    rows.forEach((x, k) => {
      const hh = (h * (x.points - lo)) / ((pmax - lo) || 1), bx = x0 + k * bw + bw * 0.18, best = x.points === pmax;
      c2.fillStyle = best ? WS_C.orange : +x.value === +cur ? "#9fb3d9" : "rgba(159,179,217,.45)"; c2.fillRect(bx, y0 + h - hh, bw * 0.64, hh);
      txt(fmtN(x.points, 1), bx + bw * 0.32, y0 + h - hh - 8, { align: "center", font: MONO(700, 14), col: best ? WS_C.orange : "#fff" });
      txt(`${fmtN(x.value)}${W.key === "preload" ? " N·M" : "°"}${+x.value === +cur ? " · NOW" : ""}`, bx + bw * 0.32, y0 + h + 22, { align: "center", font: MONO(600, 13), col: "#fff" });
      W.events.forEach((e, j) => txt(`${e.slice(0, 5).toUpperCase()} ${fmtN(x[e], 3)} S`, bx + bw * 0.32, y0 + h + 50 + 22 * j, { align: "center", font: MONO(500, 12), col: WS_C.dim }));
    });
  }

  // ---------------------------------------------------------------- the loop
  function frame(now) {
    if (!alive()) return;
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
    if (!visible) return;
    c2.setTransform(cv.width / DW, 0, 0, cv.width / DW, 0, 0); ground();
    try {
      if (DIF.step === 4) drawSetup();
      else if (!R()) txt(DIF.err ? "The differential could not be solved." : "Opening the differential…", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: DIF.err ? "#ff8a8a" : WS_C.dim });
      else if (DIF.step === 0) drawInside(dt); else if (DIF.step === 1) drawLock(); else if (DIF.step === 2) drawCorner(); else drawLap(dt);
    } catch (e) { txt(String(e.message || e), 30, DH - 30, { col: "#ff8a8a" }); }
  }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
  redraw();
  difSolve().then(() => { if (alive()) redraw(); }, () => { if (alive()) redraw(); });
  if (DIF.step === 3) runLap();
  raf = requestAnimationFrame(frame);
}, { wide: true, first: true, car: "ic" });
{ const i = VISUALS.findIndex((v) => v.id === "diffstudio"), m = VISUALS.splice(i, 1)[0], j = VISUALS.findIndex((v) => v.id === "enginestudio"); VISUALS.splice(j < 0 ? VISUALS.length : j + 1, 0, m); }   // right after the engine studio
