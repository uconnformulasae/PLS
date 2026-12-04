/* Suspension studio: everything the CT-17's suspension decides, in the look of the wing studio (navy blueprint,
   mono tags, chapter bar):

     1 Kinematics     the double wishbones solved from the hardpoints through bump, droop and roll: arms, upright,
                      tie rod, pull rod, rocker and damper; the instant centres and the roll centre they make;
                      camber, toe (bump steer), roll centre, track and motion ratio against wheel travel
     2 Steering       side view: caster, mechanical trail and the side-view instant centre (anti-dive, anti-squat,
                      anti-lift); front view: kingpin inclination and scrub radius; Ackermann from above; the camber
                      steering puts on the front wheels
     3 Springs & roll the body rolling on its springs, bars and tires: wheel, ride and roll rates, ride frequencies,
                      roll gradient, the roll-stiffness split, and the body pitching on the anti geometry
     4 Dampers        a quarter car over a bump: body and wheel, the tire load (does it leave the road?), the damper
                      curve and how much road reaches the body and the wheel at each frequency
     5 In a corner    each tire's load, camber and grip through the lateral acceleration, the load transfer split
                      (geometric, elastic, unsprung), the front share of it, and which axle reaches the limit first
     6 Around a lap   the multibody car (fsae_vd.multibody) driven through an event with this suspension: roll,
                      pitch and wheel loads, time domain against quasi-steady
     7 Setup          event times and points through the car's spring, bar and camber options

   The model is fsae_vd (hardpoints.Corner, axlemodel, suspension, vehicle.state) through the bridge's susp_studio and
   susp_sweep, and the transient check (bridge transient). Settings go into the car as vehicle inputs (springs, ARB
   blades, static camber, dampers) and trackside adjustments (camber shims, tie and pull rods).
   Uses the colours and helpers of wingstory.js (loaded before this file). */
"use strict";

const SUS = { step: 0, axle: "front", motion: "heave", set: {}, play: true, travel: 0, ph: 0, ay: 1.0, ayAnim: 0, qt: 0,
  res: null, key: null, busy: null, err: null, lap: null, lapKey: null, lapBusy: null, lapErr: null, event: "skidpad", lt: 0,
  sweep: null, sweepKey: null, sweepBusy: null, sweepErr: null, sweepBy: "spring_f" };
const SUS_STEPS = [["kin", "Kinematics"], ["steer", "Steering"], ["roll", "Springs & roll"], ["damp", "Dampers"], ["corner", "In a corner"], ["lap", "Around a lap"], ["setup", "Setup"]];
const SUS_KEYS = { spring_f: "vehicle:front.spring_rate", spring_r: "vehicle:rear.spring_rate", blade_f: "vehicle:front.arb_blade_length", blade_r: "vehicle:rear.arb_blade_length",
  shim_f: "vehicle:adjust.camber_shim_front", shim_r: "vehicle:adjust.camber_shim_rear", tie_f: "vehicle:adjust.tie_rod_front", tie_r: "vehicle:adjust.tie_rod_rear",
  rod_f: "vehicle:adjust.pull_rod_front", rod_r: "vehicle:adjust.pull_rod_rear", camber_f: "vehicle:front.static_camber_deg", camber_r: "vehicle:rear.static_camber_deg",
  zb_f: "vehicle:front.damping_ratio_bump", zr_f: "vehicle:front.damping_ratio_rebound", zb_r: "vehicle:rear.damping_ratio_bump", zr_r: "vehicle:rear.damping_ratio_rebound" };
const SUS_COL = { fo: "#ee6921", fi: "#2dd4bf", ro: "#facc15", ri: "#7fb0ff", geo: "#2dd4bf", el: "#ee6921", uns: "#7fb0ff", qss: "#fff", mb: "#2dd4bf" };
const LBF_IN = 175.126835, IN = 0.0254;
const susLerp = (x, xs, ys) => { if (x <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[ys.length - 1]; };

/* ------------------------------------------------------------------ the solves (cached on the settings) */
const susCar = () => (S.car === "ev" ? "ev" : "ic");
function susOv() { const o = {}; for (const [k, key] of Object.entries(SUS_KEYS)) if (SUS.set[k] != null && SUS.set[k] !== "") o[key] = SUS.set[k]; return o; }
function susSolve() {
  const args = [susCar(), Object.assign({}, SUS.set), Object.assign({}, S.overrides[susCar()])], key = JSON.stringify(args);
  if (SUS.res && SUS.key === key) return Promise.resolve(SUS.res);
  if (SUS.busy) return SUS.busy.then(() => susSolve());
  setStatus("Solving the suspension in your browser…", "busy");
  SUS.busy = call("susp_studio", args).then((r) => { SUS.res = r; SUS.key = key; SUS.err = null; setStatus("Suspension solved.", "ok"); return r; },
    (e) => { SUS.err = String(e.message || e); setStatus("The suspension could not be solved: " + SUS.err, "err"); throw e; }).finally(() => { SUS.busy = null; });
  return SUS.busy;
}
function susLap() {
  const ov = Object.assign({}, S.overrides[susCar()], susOv()), args = [susCar(), ov, [SUS.event], 0.98], key = JSON.stringify(args);
  if (SUS.lap && SUS.lapKey === key) return Promise.resolve(SUS.lap);
  if (SUS.lapBusy) return SUS.lapBusy.then(() => susLap());
  setStatus(`Driving the multibody car through ${SUS.event} with this suspension, in your browser…`, "busy");
  SUS.lapBusy = call("transient", args).then((r) => { SUS.lap = r; SUS.lapKey = key; SUS.lapErr = null; SUS.lt = 0; setStatus("Multibody run done.", "ok"); return r; },
    (e) => { SUS.lapErr = String(e.message || e); setStatus("The multibody run failed: " + SUS.lapErr, "err"); throw e; }).finally(() => { SUS.lapBusy = null; });
  return SUS.lapBusy;
}
/* camber shim packs: the shims fitted at the static camber, and every pack the upper bracket takes (shims_max in all).
   The car reads only the change in stack thickness (vehicle:adjust.camber_shim_*): + shims added = more positive camber. */
function susPacks(o) {
  const t = (o && o.shims) || [], base = (o && o.shims_installed) || [], mx = o && o.shims_max;
  if (!mx || !t.length || t.length !== base.length) return null;
  const b0 = base.reduce((a, n, i) => a + n * t[i], 0), packs = [];
  const rec = (i, cs, left) => { if (i === t.length) { packs.push({ counts: cs, change: +(cs.reduce((a, n, j) => a + n * t[j], 0) - b0).toFixed(9) }); return; } for (let n = 0; n <= left; n++) rec(i + 1, [...cs, n], left - n); };
  rec(0, [], mx);
  return { packs, base, t, mx, b0 };
}
function susPackFor(P, change) {
  let best = null, key = null;
  for (const p of P.packs) { const k = [Math.round(Math.abs(p.change - change) * 1e7), p.counts.reduce((a, n, i) => a + Math.abs(n - P.base[i]), 0)]; if (!best || k[0] < key[0] || (k[0] === key[0] && k[1] < key[1])) { best = p; key = k; } }
  return best;
}
function susSweepVals(k) {
  const r = SUS.res; if (!r) return [];
  const o = r.options, cur = SUS.set[k] ?? r.settings[k], uniq = (xs) => [...new Set(xs.map((v) => +(+v).toPrecision(6)))].sort((a, b) => a - b);
  if (k.startsWith("spring")) return uniq([...(o.spring_rates || []), cur]);
  if (k.startsWith("blade")) return uniq([...(o.arb_blades || []), cur]);
  if (k.startsWith("camber")) return uniq([-3, -2.5, -2, -1.5, -1, -0.5, cur]);
  if (k.startsWith("shim")) {           // every 0.05 in from all shims out to the bracket full
    const P = susPacks(o); if (!P) return uniq([0, ...(o.shims || []), cur]);
    const ch = [...new Set(P.packs.map((p) => p.change))].sort((a, b) => a - b), step = 0.05 * IN;
    return uniq([ch[0], ch[ch.length - 1], cur, ...ch.filter((c) => Math.abs(c / step - Math.round(c / step)) < 1e-6)]);
  }
  return [cur];
}
function susSweep() {
  const args = [susCar(), Object.assign({}, SUS.set), Object.assign({}, S.overrides[susCar()]), SUS.sweepBy, susSweepVals(SUS.sweepBy)], key = JSON.stringify(args);
  if (SUS.sweep && SUS.sweepKey === key) return Promise.resolve(SUS.sweep);
  if (SUS.sweepBusy) return SUS.sweepBusy;
  setStatus("Running the events through the setup options in your browser…", "busy");
  SUS.sweepBusy = call("susp_sweep", args).then((r) => { SUS.sweep = r; SUS.sweepKey = key; SUS.sweepErr = null; setStatus("Setup sweep done.", "ok"); return r; },
    (e) => { SUS.sweepErr = String(e.message || e); setStatus("The sweep could not be run: " + SUS.sweepErr, "err"); throw e; }).finally(() => { SUS.sweepBusy = null; });
  return SUS.sweepBusy;
}

V("suspension", "suspstudio", "Suspension studio", "The CT-17's double wishbones, pull rods, rockers, springs, anti-roll bars and dampers: the kinematics solved from the hardpoints, steering geometry, roll and pitch, a quarter car over a bump, each tire in a corner, the multibody car around an event and the setup options. Change springs, bars, camber shims, toe, ride height or damping and put them into the car.", (b) => {
  const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps" }), title = el("div", { class: "stu-title" });
  const cv = el("canvas", { class: "stu-canvas" }), stage = el("div", { class: "stu-stage" }, cv), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
  const root = el("section", { class: "panel bp stu eng sus" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
    head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
  b.append(root);
  const ctl = el("div"), out = el("div");
  side.append(ctl, out);
  const alive = () => cv.isConnected;
  const redraw = () => { drawHead(); drawSteps(); drawTitle(); drawCtl(); drawOut(); drawFoot(); };
  const refresh = () => { drawHead(); drawTitle(); drawOut(); };
  let timer = 0;
  const changed = () => { clearTimeout(timer); timer = setTimeout(() => { susSolve().then(() => { if (alive()) { refresh(); drawCtl(); } if (SUS.step === 5) runLap(); }, () => { if (alive()) refresh(); }); }, 300); };
  const runLap = () => susLap().then(() => { if (alive()) refresh(); }, () => { if (alive()) refresh(); });
  const runSweep = () => susSweep().then(() => { if (alive()) { refresh(); drawCtl(); } }, () => { if (alive()) { refresh(); drawCtl(); } });
  const R = () => SUS.res, AX = (w = SUS.axle) => R() && R().axles[w], sfx = () => (SUS.axle === "front" ? "_f" : "_r");
  const cur = (k) => (SUS.set[k] != null ? SUS.set[k] : R() ? R().settings[k] : null);

  /* pose of one corner at wheel travel z [mm], interpolated between the solved poses */
  function poseAt(w, z) {
    const P = AX(w).poses, zs = P.map((p) => p.travel_mm), zc = Math.max(zs[0], Math.min(zs[zs.length - 1], z));
    let i = 1; while (i < zs.length - 1 && zs[i] < zc) i++;
    const f = (zc - zs[i - 1]) / ((zs[i] - zs[i - 1]) || 1), a = P[i - 1], c = P[i], o = {};
    for (const k of Object.keys(a)) o[k] = Array.isArray(a[k]) ? a[k].map((v, j) => v + (c[k][j] - v) * f) : typeof a[k] === "number" ? a[k] + (c[k] - a[k]) * f : a[k];
    return o;
  }
  const corner = (ch) => { const c = R().corner; return c.ay_g.map((_, i) => c[ch][i]); };
  const atAy = (ch, ay = SUS.ayAnim) => susLerp(ay, R().corner.ay_g, R().corner[ch]);
  const ayLimit = () => { const l = (R().limit || []).find((x) => x.v === 15); return l && l.ay_g ? l.ay_g : 1.4; };

  function drawHead() {
    head.replaceChildren(el("span", { class: "stu-tag" }, `CT-17 ${susCar().toUpperCase()} · SUSPENSION`),
      el("span", { class: "stu-view" }, SUS_STEPS[SUS.step][1].toUpperCase() + ` · ${SUS.axle.toUpperCase()} AXLE` + (R() ? ` · ${fmtN(cur("spring" + sfx()) / LBF_IN)} LBF/IN · BLADE ${fmtN(cur("blade" + sfx()) / IN, 2)} IN` : "")),
      el("div", { class: "rc-seg small" }, el("button", { class: SUS.play ? "on" : "", onclick: () => { SUS.play = !SUS.play; drawHead(); } }, SUS.play ? "Pause" : "Play")),
      el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
  }
  function drawSteps() {
    steps.replaceChildren(...SUS_STEPS.map(([id, t], i) => el("button", { class: (i === SUS.step ? "on " : "") + (i < SUS.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${t}`))));
  }
  function go(i) { SUS.step = i; redraw(); if (i === 5) runLap(); }

  // ---------------------------------------------------------------- headline for each step, computed
  function headline() {
    const r = R();
    if (!r) return [SUS.err ? "The suspension could not be solved." : "Solving the suspension…", SUS.err || "The first run downloads the Python runtime; the linkage solve takes a few seconds."];
    const A = AX(), g = A.geometry || {}, rt = A.rates, cd = r.car_data, nm = SUS.axle;
    if (SUS.step === 0) {
      if (!A.poses) return ["No hardpoints for this axle.", "The kinematics come from the OptimumK hardpoint export; this axle uses the summary values."];
      const p = poseAt(nm, SUS.travel);
      return [`${nm[0].toUpperCase() + nm.slice(1)} corner at ${fmtN(SUS.travel, 1)} mm ${SUS.travel >= 0 ? "bump" : "droop"}: camber ${fmtN(p.camber_deg, 2)}°, toe ${fmtN(p.toe_deg, 3)}°, roll centre ${fmtN(p.rc_mm)} mm.`,
        `The two arms swing about their chassis pivots; their lines meet at the instant centre, ${fmtN(g.fvsa, 2)} m from the tire. The line from the contact patch through it crosses the centreline at the roll centre. Camber gain ${fmtN(g.camber_gain_deg_per_mm * 25.4, 2)}° per inch of bump, bump steer ${fmtN(g.bump_steer_deg_per_mm * 25.4, 3)}°/in, motion ratio ${fmtN(g.motion_ratio_wheel_per_damper, 3)} (wheel per damper).`];
    }
    if (SUS.step === 1) {
      const F = AX("front").geometry || {}, Rg = AX("rear").geometry || {}, an = cd.anti;
      return [`Caster ${fmtN(F.caster_deg, 1)}°, KPI ${fmtN(F.kpi_deg, 1)}°, scrub ${fmtN(1000 * F.scrub_radius, 1)} mm, trail ${fmtN(1000 * F.mech_trail, 1)} mm.`,
        `Anti-dive ${fmtN(100 * an.anti_dive)} %, anti-lift ${fmtN(100 * an.anti_lift)} %, anti-squat ${fmtN(100 * an.anti_squat)} %: the share of the pitch load transfer the links carry instead of the springs. Ackermann ${fmtN(100 * r.steering.ackermann)} %.`];
    }
    if (SUS.step === 2) {
      const rg = susLerp(1, r.corner.ay_g, r.corner.roll_deg), F = AX("front").rates, Rr = AX("rear").rates;
      return [`${fmtN(rg, 2)}° of roll per g; ride ${fmtN(F.ride_frequency, 2)} Hz front, ${fmtN(Rr.ride_frequency, 2)} Hz rear.`,
        `Roll stiffness ${fmtN(cd.K_front)} N·m/° front (springs ${fmtN(F.roll_springs)}, bar ${fmtN(F.roll_arb)}, in series with the tires) and ${fmtN(cd.K_rear)} rear: ${fmtN(100 * cd.K_front / (cd.K_front + cd.K_rear), 1)} % at the front. More front share pushes the car toward understeer.`];
    }
    if (SUS.step === 3) {
      const q = A.quarter || {};
      if (q.error) return ["The quarter car could not be solved.", q.error];
      return [`${nm[0].toUpperCase() + nm.slice(1)} corner over a ${fmtN(q.bump_mm)} mm bump at ${fmtN(q.speed)} m/s: the tire load drops to ${fmtN(100 * q.min_tire_load_ratio)} % of static.`,
        `Body mode ${fmtN(q.f_body, 2)} Hz, wheel hop ${fmtN(q.f_wheel, 1)} Hz. Damping ${fmtN(rt.zeta_bump, 2)} of critical in bump, ${fmtN(rt.zeta_rebound, 2)} in rebound (${fmtN(rt.damping_bump)} and ${fmtN(rt.damping_rebound)} N·s/m at the damper). ${q.min_tire_load_ratio <= 0.001 ? "The wheel leaves the road." : ""}`];
    }
    if (SUS.step === 4) {
      const ay = SUS.ayAnim, lim = ayLimit(), lt = atAy("lltd_front", Math.max(ay, 0.1));
      const L = (r.limit || []).map((x) => (x.ay_g ? `${fmtN(x.v)} m/s ${fmtN(x.ay_g, 2)} g ${x.front_margin < x.rear_margin ? "front-limited" : "rear-limited"}` : "")).filter(Boolean).join(" · ");
      return [`At ${fmtN(ay, 2)} g: outside front ${fmtN(atAy("Fz_fo"))} N, inside front ${fmtN(atAy("Fz_fi"))} N; ${fmtN(lt, 1)} % of the load transfer at the front.`,
        `Limit at 15 m/s ${fmtN(lim, 2)} g. ${L}.`];
    }
    if (SUS.step === 5) {
      const L = SUS.lap, e = L && L.events && L.events[SUS.event];
      if (!e) return [SUS.lapErr ? "The multibody run failed." : `Driving the multibody car through ${SUS.event}…`, SUS.lapErr || "The time-domain car (pitch, roll, heave, tire lag, 2 ms steps) on the quasi-steady speed profile, with this suspension."];
      if (e.error) return ["The multibody run failed.", e.error];
      const sm = e.summary;
      return [`${SUS.event[0].toUpperCase() + SUS.event.slice(1)}: ${fmtN(sm.time_s, 3)} s multibody, ${fmtN(sm.qss_time_s, 3)} s quasi-steady; peak roll ${fmtN(sm.max_roll_deg, 2)}°, pitch ${fmtN(sm.max_pitch_deg, 2)}°.`,
        "The quasi-steady car jumps to its steady roll; the multibody car gets there through its springs, bars and dampers, and overshoots."];
    }
    const W = SUS.sweep;
    if (!W) return [SUS.sweepErr ? "The sweep could not be run." : "Setup: step one setting through the car's options.", SUS.sweepErr || "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
    const best = W.rows.reduce((a, x) => (x.points > a.points ? x : a), W.rows[0]);
    return [`Best ${susLabel(W.key)}: ${susFmt(W.key, best.value)}, ${fmtN(best.points, 1)} points.`, W.rows.map((x) => `${susFmt(W.key, x.value)}: ${fmtN(x.points, 1)}`).join(" · ")];
  }
  function drawTitle() { const [h, s] = headline(); title.replaceChildren(el("h2", {}, h), el("p", {}, s)); }
  function drawFoot() {
    foot.textContent = ["FROM BEHIND · BODY FIXED, THE WHEELS MOVE · SOLVED IN 3-D FROM THE OPTIMUMK HARDPOINTS (LEFT CORNER, MIRRORED)",
      "SIDE VIEW OF THE CORNER · FRONT VIEW OF THE STEERING AXIS · ACKERMANN FROM ABOVE",
      "QUASI-STATIC ROLL AT 15 M/S · SPRINGS AND BAR IN PARALLEL, IN SERIES WITH THE TIRE",
      "QUARTER CAR, COSINE BUMP · SPLIT BUMP / REBOUND DAMPING · THE TIRE CANNOT PULL THE WHEEL DOWN",
      "STEADY CORNER AT 15 M/S · LEFT-HAND TURN · GRIP = TIRE μ × LOAD",
      "WHITE: QUASI-STEADY · TEAL: MULTIBODY CAR (FSAE_VD.MULTIBODY) WITH THIS SUSPENSION",
      "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION"][SUS.step];
  }

  // ---------------------------------------------------------------- the side: settings and results
  const row = (label, input, unit = "") => el("div", { class: "stu-row" }, el("span", {}, label), input, el("small", {}, unit));
  function slide(label, v, lo, hi, step, unit, on, d = 0, k = null) {
    const r = el("input", { type: "range", min: lo, max: hi, step, value: v, class: "stu-range", "aria-label": k || label }), o = el("output", {}, fmtN(+v, d) + unit);
    r.oninput = () => { o.textContent = fmtN(+r.value, d) + unit; on(+r.value); };
    return el("div", { class: "stu-slide eng-slide" }, el("b", {}, label), r, o);
  }
  const setK = (k, v) => { SUS.set[k] = v; SUS.lap = null; SUS.sweep = null; changed(); };
  function sel(label, opts, curV, onch) { const s = el("select", { class: "stu-num", "aria-label": label, onchange: () => onch(+s.value) }, opts.map(([v, t]) => el("option", { value: v }, t))); s.value = String(curV); return s; }
  function drawCtl() {
    const r = R(), s = sfx();
    const seg = (cur_, opts, on) => el("div", { class: "rc-seg small" }, ...opts.map(([v, t]) => el("button", { class: cur_ === v ? "on" : "", onclick: () => on(v) }, t)));
    const kids = [el("h4", {}, "Axle"), seg(SUS.axle, [["front", "Front"], ["rear", "Rear"]], (v) => { SUS.axle = v; redraw(); })];
    if (SUS.step === 0) kids.push(el("h4", {}, "Motion"), seg(SUS.motion, [["heave", "Bump"], ["roll", "Roll"]], (v) => { SUS.motion = v; drawCtl(); }),
      slide("z", SUS.travel, -30, 30, 1, " mm", (v) => { SUS.play = false; SUS.travel = v; drawHead(); refresh(); }, 0, "Wheel travel"));
    if (SUS.step === 2 || SUS.step === 4) kids.push(el("h4", {}, "Lateral acceleration"), slide("ay", SUS.ay, 0, 1.8, 0.05, " g", (v) => { SUS.play = false; SUS.ay = v; SUS.ayAnim = v; drawHead(); refresh(); }, 2, "Lateral acceleration"));
    if (r) {
      const o = r.options, uniq = (xs) => [...new Set(xs.map((v) => +(+v).toPrecision(6)))].sort((a, b) => a - b);
      const springs = uniq([...(o.spring_rates || []), cur("spring" + s)]).map((v) => [v, `${fmtN(v / LBF_IN)} lbf/in`]);
      const blades = uniq([...(o.arb_blades || []), cur("blade" + s)]).map((v) => [v, `${fmtN(v / IN, 2)} in`]);
      const P = susPacks(o), shimCtl = [];
      if (P) {
        const pk = susPackFor(P, +cur("shim" + s) || 0), cnt = pk.counts.slice(), A_ = AX(), sh = A_.shims || {};
        const n = cnt.reduce((a, b) => a + b, 0), stack = cnt.reduce((a, c, i) => a + c * P.t[i], 0), ch = stack - P.b0;
        const dpi = sh.deg_per_in ?? 6.87, fit = cur("camber" + s) ?? sh.camber_fitted_deg ?? 0;
        const setPack = (i, v) => { const c = cnt.slice(); c[i] = v; setK("shim" + s, +(c.reduce((a, x, j) => a + x * P.t[j], 0) - P.b0).toFixed(9)); };
        P.t.forEach((t, i) => { const others = n - cnt[i];
          shimCtl.push(row(`${fmtN(t / IN, 3)} in shims`, sel(`${fmtN(t / IN, 3)} in shims`, Array.from({ length: P.mx - others + 1 }, (_, k) => [k, String(k)]), cnt[i], (v) => setPack(i, v)), `fitted ${P.base[i]}`)); });
        shimCtl.push(el("p", { class: "stu-note" }, `Pack: ${n} of ${P.mx} shims, ${fmtN(stack / IN, 3)} in (the static camber has ${P.base.reduce((a, b) => a + b, 0)} fitted, ${fmtN(P.b0 / IN, 3)} in). `
          + `Change ${ch >= 0 ? "+" : "−"}${fmtN(Math.abs(ch) / IN, 3)} in → camber ${fmtN(fit, 2)}° ${ch >= 0 ? "+" : "−"} ${fmtN(Math.abs(ch / IN * dpi), 2)}° = ${fmtN(fit + ch / IN * dpi, 2)}°. `
          + `Adding shims leans the top of the tire out (more positive camber); each 0.010 in is ${fmtN(dpi / 100, 3)}°.`),
          el("div", { class: "stu-btns" }, ...[["All out", P.packs.find((p) => p.counts.every((c) => c === 0))], ["Fitted pack", { counts: P.base, change: 0 }]].map(([t, p]) =>
            el("button", { class: "btn small ghost-light", onclick: () => setK("shim" + s, p.change) }, t))));
      } else {
        const shims = uniq([0, ...(o.shims || []), cur("shim" + s)]).map((v) => [v, `${fmtN(v / IN, 3)} in`]);
        shimCtl.push(row("Camber shim", sel("Camber shim", shims, cur("shim" + s), (v) => setK("shim" + s, v)), "+ camber"));
      }
      kids.push(el("h4", {}, "Springs and anti-roll bar"),
        row("Spring", sel("Spring", springs, cur("spring" + s), (v) => setK("spring" + s, v))),
        row("ARB blade", sel("ARB blade", blades, cur("blade" + s), (v) => setK("blade" + s, v)), "shorter = stiffer"),
        el("h4", {}, "Camber shims (upper bracket)"), ...shimCtl,
        slide("cam", cur("camber" + s), -3.5, 0.5, 0.05, "°", (v) => setK("camber" + s, v), 2, "Camber measured with the fitted pack"),
        el("h4", {}, "Toe and ride height"),
        slide("toe", 1000 * cur("tie" + s), -1.5, 1.5, 0.1, " mm", (v) => setK("tie" + s, v / 1000), 1, "Tie-rod length"),
        slide("rod", 1000 * cur("rod" + s), -8, 8, 0.5, " mm", (v) => setK("rod" + s, v / 1000), 1, "Pull-rod length"),
        el("p", { class: "stu-note" }, `Tie rod: ${fmtN(AX().geometry ? AX().geometry.toe_per_tie_deg_per_mm : NaN, 2)}° toe per mm. Pull rod: ${fmtN(AX().geometry ? -AX().geometry.ride_height_per_rod : NaN, 1)} mm lower per mm longer.`),
        el("h4", {}, "Dampers (share of critical)"),
        slide("bump", cur("zb" + s), 0.2, 1.5, 0.05, "", (v) => setK("zb" + s, v), 2, "Bump damping ratio"),
        slide("reb", cur("zr" + s), 0.2, 1.5, 0.05, "", (v) => setK("zr" + s, v), 2, "Rebound damping ratio"));
    }
    if (SUS.step === 5) kids.push(el("h4", {}, "Event"), row("Event", (() => { const x = el("select", { class: "stu-num", "aria-label": "Event", onchange: () => { SUS.event = x.value; SUS.lap = null; redraw(); runLap(); } },
      ["skidpad", "acceleration", "autocross"].map((v) => el("option", { value: v }, v[0].toUpperCase() + v.slice(1)))); x.value = SUS.event; return x; })()));
    if (SUS.step === 6) kids.push(el("h4", {}, "Setup sweep"), row("Step", (() => { const x = el("select", { class: "stu-num", "aria-label": "Step", onchange: () => { SUS.sweepBy = x.value; SUS.sweep = null; redraw(); } },
      [["spring_f", "Front spring"], ["spring_r", "Rear spring"], ["blade_f", "Front ARB blade"], ["blade_r", "Rear ARB blade"], ["shim_f", "Front camber shims"], ["shim_r", "Rear camber shims"], ["camber_f", "Front camber"], ["camber_r", "Rear camber"]].map(([v, t]) => el("option", { value: v }, t))); x.value = SUS.sweepBy; return x; })()),
      el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", disabled: !!SUS.sweepBusy || !R(), onclick: () => { runSweep(); setTimeout(drawCtl, 50); } }, SUS.sweepBusy ? "Running…" : "Run the sweep")));
    kids.push(el("div", { class: "stu-btns" },
      el("button", { class: "btn small ghost-light", onclick: () => { SUS.set = {}; SUS.lap = null; SUS.sweep = null; changed(); } }, "Back to the car's suspension"),
      SUS.step < 6 ? el("button", { class: "btn small primary", onclick: () => go(SUS.step + 1) }, `Next: ${SUS_STEPS[SUS.step + 1][1].toLowerCase()} →`) : null));
    ctl.replaceChildren(...kids.filter(Boolean));
  }
  function drawOut() {
    const r = R();
    if (!r) { out.replaceChildren(el("p", { class: "stu-note" + (SUS.err ? " err" : "") }, SUS.err || "Solving…")); return; }
    const A = AX(), rt = A.rates, g = A.geometry || {}, kv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));
    const ov = susOv(), n = Object.keys(ov).length, msg = el("p", { class: "stu-note" });
    const kids = [el("h4", {}, `${SUS.axle[0].toUpperCase() + SUS.axle.slice(1)} axle`),
      kv("Wheel rate", `${fmtN(rt.wheel_rate / LBF_IN)} lbf/in`), kv("Ride rate (with tire)", `${fmtN(rt.ride_rate / LBF_IN)} lbf/in`), kv("Ride frequency", `${fmtN(rt.ride_frequency, 2)} Hz`),
      kv("Roll stiffness", `${fmtN(rt.roll_total)} N·m/°`), kv("Motion ratio (wheel/damper)", fmtN(1 / rt.motion_ratio_damper_per_wheel, 3)),
      kv("Static camber", `${fmtN(g.static_camber_deg ?? cur("camber" + sfx()), 2)}°`), kv("Static toe", `${fmtN(A.static.static_toe_deg, 3)}°`),
      kv("Roll centre", `${fmtN(1000 * (g.rc_height ?? NaN))} mm`), kv("Ride height change", `${fmtN(g.body_rise_mm ?? 0, 1)} mm`),
      el("h4", {}, "Into the car"),
      el("p", { class: "stu-note" }, n ? `${n} input${n === 1 ? "" : "s"}: ${Object.keys(ov).map((k) => k.replace("vehicle:", "")).join(", ")}. The lap and the multibody car read them.` : "Nothing changed from the car's suspension."),
      el("div", { class: "stu-btns", style: "margin-top:6px" },
        el("button", { class: "btn small primary", disabled: !n, onclick: () => { Object.assign(S.overrides[susCar()], ov); SUS.set = {}; SUS.res = null; SUS.lap = null; SUS.sweep = null; msg.textContent = `Put ${n} input${n === 1 ? "" : "s"} in the car. Run the simulation to see the lap.`; pending(); changed(); } }, "Put into the car"),
        el("button", { class: "btn small ghost-light", onclick: () => runSim() }, "Run simulation")), msg];
    const notes = [...(A.notes || [])];
    if (notes.length) kids.push(el("p", { class: "stu-note" }, notes.join(" ")));
    out.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- canvas helpers
  const c2 = cv.getContext("2d"), DW = 1280, DH = 720; let raf = 0, last = 0, visible = true;
  cv.width = 1600; cv.height = 900;
  const MONO = (w, s) => `${w} ${s}px 'JetBrains Mono', monospace`;
  const txt = (s, x, y, o = {}) => { c2.globalAlpha = o.alpha ?? 1; c2.font = o.font || MONO(500, 13); c2.fillStyle = o.col || "#fff"; c2.textAlign = o.align || "left"; c2.textBaseline = o.base || "alphabetic"; c2.fillText(s, x, y); c2.globalAlpha = 1; };
  function ground() { c2.fillStyle = WS_C.navy; c2.fillRect(0, 0, DW, DH); c2.strokeStyle = WS_C.grid; c2.lineWidth = 1; for (let x = 0; x <= DW; x += 40) { c2.beginPath(); c2.moveTo(x, 0); c2.lineTo(x, DH); c2.stroke(); } for (let y = 0; y <= DH; y += 40) { c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); } }
  function tag(s, x, y, col = WS_C.orange, align = "left") { c2.font = MONO(600, 12); const w = c2.measureText(s).width + 14, x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x; c2.fillStyle = "rgba(0,14,47,.88)"; c2.fillRect(x0, y - 13, w, 22); c2.strokeStyle = col; c2.lineWidth = 1.3; c2.strokeRect(x0, y - 13, w, 22); txt(s, x0 + 7, y + 3, { font: MONO(600, 12), col }); }
  const line = (a, b, col, w = 2, dash) => { c2.strokeStyle = col; c2.lineWidth = w; c2.setLineDash(dash || []); c2.beginPath(); c2.moveTo(a[0], a[1]); c2.lineTo(b[0], b[1]); c2.stroke(); c2.setLineDash([]); };
  const disc = (p, r, col) => { c2.fillStyle = col; c2.beginPath(); c2.arc(p[0], p[1], r, 0, 7); c2.fill(); };
  function arrow(x0, y0, x1, y1, col, w = 3) {
    const a = Math.atan2(y1 - y0, x1 - x0), L = Math.hypot(x1 - x0, y1 - y0); if (L < 2) return;
    c2.strokeStyle = col; c2.fillStyle = col; c2.lineWidth = w; c2.beginPath(); c2.moveTo(x0, y0); c2.lineTo(x1 - 8 * Math.cos(a), y1 - 8 * Math.sin(a)); c2.stroke();
    c2.beginPath(); c2.moveTo(x1, y1); c2.lineTo(x1 - 12 * Math.cos(a - 0.4), y1 - 12 * Math.sin(a - 0.4)); c2.lineTo(x1 - 12 * Math.cos(a + 0.4), y1 - 12 * Math.sin(a + 0.4)); c2.closePath(); c2.fill();
  }
  function spring(a, b, col, n = 7, wd = 9) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    c2.strokeStyle = col; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(a[0], a[1]);
    for (let i = 1; i < 2 * n; i++) { const f = 0.12 + 0.76 * i / (2 * n), s = i % 2 ? wd : -wd; c2.lineTo(a[0] + dx * f + nx * s, a[1] + dy * f + ny * s); }
    c2.lineTo(b[0], b[1]); c2.stroke();
  }
  function damperSym(a, b, col) {
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * 9, ny = dx / L * 9;
    line(a, [a[0] + dx * 0.55, a[1] + dy * 0.55], col, 2); line(b, [a[0] + dx * 0.4, a[1] + dy * 0.4], col, 2);
    c2.strokeStyle = col; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(a[0] + dx * 0.3 + nx, a[1] + dy * 0.3 + ny); c2.lineTo(a[0] + dx * 0.55 + nx, a[1] + dy * 0.55 + ny);
    c2.moveTo(a[0] + dx * 0.3 - nx, a[1] + dy * 0.3 - ny); c2.lineTo(a[0] + dx * 0.55 - nx, a[1] + dy * 0.55 - ny); c2.moveTo(a[0] + dx * 0.3 + nx, a[1] + dy * 0.3 + ny); c2.lineTo(a[0] + dx * 0.3 - nx, a[1] + dy * 0.3 - ny); c2.stroke();
    line([m[0] + nx * 0.8 - dx * 0.05, m[1] + ny * 0.8 - dy * 0.05], [m[0] - nx * 0.8 - dx * 0.05, m[1] - ny * 0.8 - dy * 0.05], col, 3);
  }
  const pts = (xs, ys) => xs.map((x, k) => [x, ys[k]]);
  function chart(x, y, w, h, series, o = {}) {
    const all = series.flatMap((s) => s.pts).filter((p) => p[0] != null && p[1] != null && isFinite(p[0]) && isFinite(p[1]));
    if (!all.length) return null;
    const lx = o.logx, tx = (v) => (lx ? Math.log10(v) : v);
    const xa = o.xr || [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
    const ys = all.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1, ya = o.yr || [lo - pad, hi + pad];
    const X = (v) => x + w * (tx(v) - tx(xa[0])) / ((tx(xa[1]) - tx(xa[0])) || 1), Y = (v) => y + h - h * (v - ya[0]) / ((ya[1] - ya[0]) || 1);
    for (const bd of o.bands || []) { c2.fillStyle = bd.col; c2.fillRect(Math.max(x, X(bd.x0)), y, Math.min(x + w, X(bd.x1)) - Math.max(x, X(bd.x0)), h); }
    c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(x, y, w, h);
    if (ya[0] < 0 && ya[1] > 0) { c2.strokeStyle = "rgba(255,255,255,.18)"; c2.beginPath(); c2.moveTo(x, Y(0)); c2.lineTo(x + w, Y(0)); c2.stroke(); }
    const f = MONO(500, 10.5), xf = o.xfmt || ((v) => fmtN(v, Math.abs(xa[1] - xa[0]) < 5 ? 1 : 0)), yf = o.yfmt || ((v) => fmtN(v, Math.abs(ya[1] - ya[0]) < 2 ? 2 : Math.abs(ya[1] - ya[0]) < 20 ? 1 : 0));
    txt(o.yl || "", x, y - 8, { col: WS_C.dim, font: f }); if (o.xl) txt(o.xl, x + w, y + h + 30, { col: WS_C.dim, font: f, align: "right" });
    const xt = lx ? [xa[0], Math.sqrt(xa[0] * xa[1]), xa[1]] : [xa[0], (xa[0] + xa[1]) / 2, xa[1]];
    xt.forEach((v, i) => txt(xf(v), X(v), y + h + 14, { col: WS_C.dim, font: f, align: ["left", "center", "right"][i] }));
    [ya[0], ya[1]].forEach((v) => txt(yf(v), x - 5, Y(v) + 4, { col: WS_C.dim, font: f, align: "right" }));
    c2.save(); c2.beginPath(); c2.rect(x, y, w, h); c2.clip();
    for (const s of series) {
      c2.strokeStyle = s.col; c2.lineWidth = s.w || 2.2; c2.setLineDash(s.dash || []); c2.globalAlpha = s.alpha ?? 1;
      c2.beginPath(); let up = false; s.pts.forEach((p) => { if (p[1] == null || !isFinite(p[1]) || !isFinite(p[0])) { up = false; return; } if (up) c2.lineTo(X(p[0]), Y(p[1])); else { c2.moveTo(X(p[0]), Y(p[1])); up = true; } }); c2.stroke();
      c2.setLineDash([]); c2.globalAlpha = 1;
    }
    c2.restore();
    for (const s of series) if (s.label) { const q = s.lab || s.pts.filter((p) => p[1] != null && isFinite(p[1])).pop(); if (q) txt(s.label, X(q[0]) + (s.ldx ?? -4), Y(q[1]) + (s.ldy ?? -7), { col: s.col, align: s.lalign || "right", font: MONO(600, 11) }); }
    if (o.mark != null) { c2.strokeStyle = "rgba(255,255,255,.7)"; c2.setLineDash([4, 4]); c2.beginPath(); c2.moveTo(X(o.mark), y); c2.lineTo(X(o.mark), y + h); c2.stroke(); c2.setLineDash([]); }
    if (o.hline) { const [v, col, lab] = o.hline; c2.strokeStyle = col; c2.setLineDash([6, 4]); c2.lineWidth = 1.4; c2.beginPath(); c2.moveTo(x, Y(v)); c2.lineTo(x + w, Y(v)); c2.stroke(); c2.setLineDash([]); txt(lab, x + 6, Y(v) - 5, { col, font: MONO(600, 10.5) }); }
    return { X, Y };
  }
  const dot = (C, px, py, col = "#fff", lab = "", dx = 8) => { if (!C || !isFinite(py)) return; c2.fillStyle = col; c2.beginPath(); c2.arc(C.X(px), C.Y(py), 5, 0, 7); c2.fill(); if (lab) txt(lab, C.X(px) + dx, C.Y(py) - 8, { font: MONO(600, 11), col, align: dx < 0 ? "right" : "left" }); };
  /* intersection of the lines a1-a2 and b1-b2 (screen coordinates) */
  const meet = (a1, a2, b1, b2) => { const d1 = [a2[0] - a1[0], a2[1] - a1[1]], d2 = [b2[0] - b1[0], b2[1] - b1[1]], den = d1[0] * d2[1] - d1[1] * d2[0]; if (Math.abs(den) < 1e-9) return null; const t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den; return [a1[0] + t * d1[0], a1[1] + t * d1[1]]; };
  const clipTo = (a, b, x0, x1) => { const t = b[0] > x1 ? (x1 - a[0]) / (b[0] - a[0]) : b[0] < x0 ? (x0 - a[0]) / (b[0] - a[0]) : 1; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, t < 1]; };

  // ---------------------------------------------------------------- step 1: kinematics from behind
  function drawKin(dt) {
    const A = AX(), nm = SUS.axle;
    if (!A.poses) { txt("This axle has no hardpoint file: its kinematics come from the summary values.", DW / 2, DH / 2, { align: "center", font: MONO(600, 16), col: WS_C.dim }); return; }
    if (SUS.play) { SUS.ph += dt * 2 * Math.PI / 3.2; SUS.travel = 25 * Math.sin(SUS.ph); }
    const zl = SUS.travel, zr = SUS.motion === "roll" ? -SUS.travel : SUS.travel;
    const pl = poseAt(nm, zl), pr = poseAt(nm, zr), ch = A.chassis, R0 = A.wheel.radius_mm, Wt = A.wheel.width_mm || 180;
    const cx = 445, gy = 575, k = 0.54;                          // screen: from behind, the car's left on the left
    const P = (p, side) => [cx + (side < 0 ? -1 : 1) * p[1] * k, gy - p[2] * k];
    const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
    // ground through the two contact patches, body (chassis) fixed
    const gl = P(pl.cp, -1), gr = P(pr.cp, 1);
    const sl = (gr[1] - gl[1]) / (gr[0] - gl[0]);
    line([20, gl[1] + sl * (20 - gl[0])], [870, gl[1] + sl * (870 - gl[0])], "rgba(201,214,238,.5)", 2);
    // chassis outline between the inner pivots
    const inL = (side) => [P(mid(ch.CHAS_LowFor, ch.CHAS_LowAft), side), P(mid(ch.CHAS_UppFor, ch.CHAS_UppAft), side)];
    const [lo1, up1] = inL(-1), [lo2, up2] = inL(1);
    c2.fillStyle = "rgba(18,40,90,.75)"; c2.strokeStyle = "rgba(201,214,238,.55)"; c2.lineWidth = 1.5;
    c2.beginPath(); c2.moveTo(lo1[0] - 8, lo1[1] + 10); c2.lineTo(up1[0] - 8, up1[1] - 30); c2.lineTo(up2[0] + 8, up2[1] - 30); c2.lineTo(lo2[0] + 8, lo2[1] + 10); c2.closePath(); c2.fill(); c2.stroke();
    txt("CHASSIS", cx, (lo1[1] + up1[1]) / 2 - 20, { align: "center", font: MONO(600, 11), col: WS_C.dim });
    const drawCorner = (p, side, col) => {
      const lo = P(mid(ch.CHAS_LowFor, ch.CHAS_LowAft), side), up = P(mid(ch.CHAS_UppFor, ch.CHAS_UppAft), side);
      const LBJ = P(p.LBJ, side), UBJ = P(p.UBJ, side), wc = P(p.wc, side), cp = P(p.cp, side);
      // tire: a rectangle along the wheel's up and spin axes
      const u = [(side < 0 ? -1 : 1) * p.up[1] * k, -p.up[2] * k], s = [(side < 0 ? -1 : 1) * p.spin[1] * k, -p.spin[2] * k];
      const cr = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, bb]) => [wc[0] + u[0] * R0 * a + s[0] * Wt / 2 * bb, wc[1] + u[1] * R0 * a + s[1] * Wt / 2 * bb]);
      c2.fillStyle = "#0b1633"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.beginPath(); cr.forEach((q, i) => (i ? c2.lineTo(...q) : c2.moveTo(...q))); c2.closePath(); c2.fill(); c2.stroke();
      line([wc[0] - u[0] * R0 * 0.55, wc[1] - u[1] * R0 * 0.55], [wc[0] + u[0] * R0 * 0.55, wc[1] + u[1] * R0 * 0.55], "rgba(201,214,238,.35)", 6);
      // arms, upright, tie rod, pull rod, rocker, damper
      line(lo, LBJ, "#c9d6ee", 4); line(up, UBJ, "#c9d6ee", 4); line(LBJ, UBJ, col, 7);
      line(P(ch.CHAS_TiePnt, side), P(p.tie_upr, side), "#9fb3d9", 2, [5, 4]);
      const rod = P(p.rod_pnt, side), piv = P(ch.CHAS_RocPiv, side), coil = P(p.coil, side), att = P(ch.CHAS_AttPnt, side);
      line(P(p.pp_upr, side), rod, "#facc15", 2.5);
      c2.fillStyle = "#3c5793"; c2.beginPath(); c2.moveTo(...piv); c2.lineTo(...rod); c2.lineTo(...coil); c2.closePath(); c2.fill();
      damperSym(coil, att, "#2dd4bf");
      [lo, up, LBJ, UBJ, piv].forEach((q) => disc(q, 4.5, "#fff"));
      return { cp, ic: P(p.ic, side), wc };
    };
    const L = drawCorner(pl, -1, WS_C.orange), Rr = drawCorner(pr, 1, WS_C.orange);
    // instant centres and the roll centre
    const x0 = 10, x1 = 880;
    for (const [c, col] of [[L, "rgba(238,105,33,.85)"], [Rr, "rgba(45,212,191,.85)"]]) {
      const e = clipTo(c.cp, c.ic, x0, x1); line(c.cp, e, col, 1.6, [7, 5]);
      if (!e[2]) { disc(c.ic, 6, col); } else tag(`IC ${fmtN(Math.hypot(c.ic[0] - c.cp[0], c.ic[1] - c.cp[1]) / k / 1000, 2)} M ${e[0] < cx ? "←" : "→"}`, e[0] < cx ? x0 + 4 : x1 - 4, e[1] - 14, col, e[0] < cx ? "left" : "right");
    }
    const rc = meet(L.cp, L.ic, Rr.cp, Rr.ic);
    if (rc && rc[1] > 200 && rc[1] < gy + 80) { disc(rc, 8, "#fff"); tag(`ROLL CENTRE ${fmtN((gy - rc[1]) / k)} MM`, rc[0] + 14, rc[1] - 14, "#fff"); }
    tag(`CAMBER ${fmtN(pl.camber_deg, 2)}°`, Math.max(12, L.wc[0] - 50), 150, WS_C.orange); tag(`CAMBER ${fmtN(pr.camber_deg, 2)}°`, Math.min(870, Rr.wc[0] + 50), 150, "#2dd4bf", "right");
    tag(`${SUS.motion === "roll" ? "ROLL" : "BUMP"} ${fmtN(zl, 1)} MM`, 30, 60, "#facc15");
    txt(`TOE ${fmtN(pl.toe_deg, 3)}° · TRACK ${fmtN(2 * pl.track_half_mm)} MM · DAMPER ${fmtN(pl.damper_mm, 1)} MM`, 30, 96, { font: MONO(600, 12), col: WS_C.dim });
    // curves against travel
    const ps = A.poses, z = ps.map((q) => q.travel_mm), cx2 = 960, w2 = 280, h2 = 92;
    const plots = [["CAMBER [°]", ps.map((q) => q.camber_deg), WS_C.orange, pl.camber_deg], ["TOE: BUMP STEER [°]", ps.map((q) => q.toe_deg), "#facc15", pl.toe_deg],
      ["ROLL CENTRE [MM]", ps.map((q) => q.rc_mm), "#fff", pl.rc_mm], ["HALF TRACK [MM]", ps.map((q) => q.track_half_mm), "#7fb0ff", pl.track_half_mm],
      ["MOTION RATIO DAMPER/WHEEL", ps.map((q) => q.mr_damper_per_wheel), "#2dd4bf", pl.mr_damper_per_wheel]];
    plots.forEach(([t, ys, col, now], i) => { const C = chart(cx2, 46 + i * 132, w2, h2, [{ pts: pts(z, ys), col, w: 2.4 }], { xr: [-30, 30], yl: t, mark: zl, xl: i === plots.length - 1 ? "WHEEL TRAVEL [MM] · + BUMP" : "" }); dot(C, zl, now, col); });
  }

  // ---------------------------------------------------------------- step 2: steering and side view
  function drawSteer(dt) {
    const F = AX("front"), Rx = AX("rear"), g = F.geometry, cd = R().car_data;
    if (!F.poses) { txt("No front hardpoints.", DW / 2, DH / 2, { align: "center", font: MONO(600, 16), col: WS_C.dim }); return; }
    const p = F.poses.find((q) => q.travel_mm === 0) || F.poses[6], R0 = F.wheel.radius_mm;
    // side view of the front corner: forward to the left
    const k = 0.56, ox = 280, gy = 340, cpx = p.cp[0];
    const S2 = (q) => [ox - (q[0] - cpx) * k, gy - q[2] * k];
    const wc = S2(p.wc); c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.fillStyle = "#0b1633"; c2.beginPath(); c2.arc(wc[0], wc[1], R0 * k, 0, 7); c2.fill(); c2.stroke();
    line([40, gy], [560, gy], "rgba(201,214,238,.5)", 2);
    const LBJ = S2(p.LBJ), UBJ = S2(p.UBJ), gnd = S2(g.steer_ground), cp = S2(p.cp);
    const dir = [UBJ[0] - LBJ[0], UBJ[1] - LBJ[1]], ext = (t) => [LBJ[0] + dir[0] * t, LBJ[1] + dir[1] * t];
    line(gnd, ext(1.6), WS_C.orange, 2.5, [8, 5]); line(LBJ, UBJ, WS_C.orange, 6); disc(LBJ, 5, "#fff"); disc(UBJ, 5, "#fff");
    line([gnd[0], gy + 18], [cp[0], gy + 18], "#facc15", 3); txt(`TRAIL ${fmtN(1000 * g.mech_trail, 1)} MM`, (gnd[0] + cp[0]) / 2, gy + 38, { align: "center", font: MONO(600, 12), col: "#facc15" });
    tag(`CASTER ${fmtN(g.caster_deg, 2)}°`, ext(1.6)[0] + 10, ext(1.6)[1], WS_C.orange);
    // side-view instant centre and the anti-dive line
    const sv = S2(g.sv_ic), e = clipTo(cp, sv, 30, 610);
    line(cp, e, "#2dd4bf", 1.8, [6, 5]); tag(`SVIC ${fmtN(Math.abs(g.sv_ic[0] - cpx) / 1000, 2)} M BEHIND · ANTI-DIVE ${fmtN(100 * cd.anti.anti_dive)} %`, 40, 64, "#2dd4bf");
    txt("FRONT CORNER FROM THE SIDE · FORWARD ←", 40, 400, { font: MONO(500, 11), col: WS_C.dim });
    if (Rx.geometry) { const rg = Rx.geometry; txt(`REAR: ANTI-SQUAT ${fmtN(100 * cd.anti.anti_squat)} % (FROM THE WHEEL CENTRE, INBOARD DRIVE) · ANTI-LIFT ${fmtN(100 * cd.anti.anti_lift)} % · SVIC ${fmtN(rg.sv_ic[2])} MM HIGH`, 40, 422, { font: MONO(500, 11), col: WS_C.dim }); }
    // front view of the steering axis: KPI and scrub radius
    const fx = 740, fk = 0.56, F2 = (q) => [fx - (q[1] - p.cp[1]) * fk, gy - q[2] * fk];
    const up = [-p.up[1] * fk, -p.up[2] * fk], sp = [-p.spin[1] * fk, -p.spin[2] * fk], wf = F2(p.wc), W = 90;
    const cr = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, bb]) => [wf[0] + up[0] * R0 * a + sp[0] * W * bb, wf[1] + up[1] * R0 * a + sp[1] * W * bb]);
    c2.fillStyle = "#0b1633"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.beginPath(); cr.forEach((q, i) => (i ? c2.lineTo(...q) : c2.moveTo(...q))); c2.closePath(); c2.fill(); c2.stroke();
    line([600, gy], [900, gy], "rgba(201,214,238,.5)", 2);
    const fl = F2(p.LBJ), fu = F2(p.UBJ), fg = F2(g.steer_ground), fd = [fu[0] - fl[0], fu[1] - fl[1]];
    line(fg, [fl[0] + fd[0] * 1.6, fl[1] + fd[1] * 1.6], WS_C.orange, 2.5, [8, 5]); line(fl, fu, WS_C.orange, 6);
    const fcp = F2(p.cp); line([fg[0], gy + 18], [fcp[0], gy + 18], "#facc15", 3);
    txt(`SCRUB ${fmtN(1000 * g.scrub_radius, 1)} MM`, (fg[0] + fcp[0]) / 2, gy + 38, { align: "center", font: MONO(600, 12), col: "#facc15" });
    tag(`KPI ${fmtN(g.kpi_deg, 1)}°`, fl[0] + fd[0] * 1.6 + 8, fl[1] + fd[1] * 1.6, WS_C.orange);
    txt("FRONT VIEW · OUTBOARD ←", 610, 400, { font: MONO(500, 11), col: WS_C.dim });
    // Ackermann from above, steering animated (left turn; the turn centre is off to the left)
    const st = R().steering;
    if (SUS.play) SUS.ph += dt * 2 * Math.PI / 5;
    const Rt = 4 + 18 * (0.5 + 0.5 * Math.cos(SUS.ph)), di = susLerp(Rt, st.R, st.inner_deg), dout = susLerp(Rt, st.R, st.outer_deg);
    const ak = 120, ax0 = 1090, frontY = 110, Lb = cd.wheelbase * ak, rearY = frontY + Lb, tf = cd.track_front * ak, trr = cd.track_rear * ak;
    const wheel = (x, y, a, col) => { c2.save(); c2.translate(x, y); c2.rotate(-a * Math.PI / 180); c2.fillStyle = col; c2.fillRect(-7, -20, 14, 40); c2.restore(); };
    c2.save(); c2.beginPath(); c2.rect(930, 40, 330, 370); c2.clip();
    c2.strokeStyle = "rgba(201,214,238,.5)"; c2.lineWidth = 1.5; c2.strokeRect(ax0 - tf / 2 + 18, frontY - 10, tf - 36, Lb + 20);
    line([930, rearY], [ax0 + trr / 2 + 30, rearY], "rgba(201,214,238,.35)", 1, [4, 4]);
    for (const [x, a, col] of [[ax0 - tf / 2, di, WS_C.orange], [ax0 + tf / 2, dout, "#2dd4bf"]]) { const r_ = a * Math.PI / 180; line([x, frontY], [x - Math.cos(r_) * 900, frontY + Math.sin(r_) * 900], col, 1.2, [4, 4]); }
    wheel(ax0 - trr / 2, rearY, 0, "#5d6f93"); wheel(ax0 + trr / 2, rearY, 0, "#5d6f93"); wheel(ax0 - tf / 2, frontY, di, WS_C.orange); wheel(ax0 + tf / 2, frontY, dout, "#2dd4bf");
    c2.restore();
    tag(`TURN CENTRE ${fmtN(Rt, 1)} M ←`, 940, rearY + 30, "#fff");
    txt(`ACKERMANN ${fmtN(100 * st.ackermann)} % · INSIDE ${fmtN(di, 1)}° · OUTSIDE ${fmtN(dout, 1)}°`, 940, 410, { font: MONO(600, 11.5), col: "#fff" });
    txt("FROM ABOVE · TURNING LEFT", 940, 56, { font: MONO(500, 10.5), col: WS_C.dim });
    // camber from steering, and the steer angles against the turn radius
    chart(80, 470, 500, 180, [{ pts: pts(st.steer_deg, st.camber_outer_deg), col: "#2dd4bf", w: 2.4, label: "OUTSIDE WHEEL" }, { pts: pts(st.steer_deg, st.camber_inner_deg), col: WS_C.orange, w: 2.4, label: "INSIDE WHEEL", ldy: 14 }],
      { xr: [0, 30], xl: "ROAD-WHEEL STEER [°]", yl: "CAMBER FROM STEERING (CASTER + KPI) [°] · − LEANS INTO THE TURN", mark: (di + dout) / 2 });
    chart(700, 470, 520, 180, [{ pts: pts(st.R, st.inner_deg), col: WS_C.orange, w: 2.4, label: "INSIDE", lab: [st.R[1], st.inner_deg[1]], lalign: "left", ldx: 8 }, { pts: pts(st.R, st.outer_deg), col: "#2dd4bf", w: 2.4, label: "OUTSIDE", lab: [st.R[3], st.outer_deg[3]], lalign: "left", ldx: 8, ldy: 14 }],
      { xl: "TURN RADIUS [M]", yl: "ROAD-WHEEL STEER [°]", mark: Rt });
  }

  // ---------------------------------------------------------------- step 3: springs, bars and roll
  function animAy(dt) { if (SUS.play) { SUS.ph += dt * 2 * Math.PI / 4; SUS.ayAnim = SUS.ay * (0.5 - 0.5 * Math.cos(SUS.ph)); } else SUS.ayAnim = SUS.ay; }
  function drawRoll(dt) {
    animAy(dt);
    const r = R(), cd = r.car_data, ay = SUS.ayAnim, roll = atAy("roll_deg"), front = SUS.axle === "front";
    const tr = (front ? cd.track_front : cd.track_rear) * 1000, k = 0.36, cx = 330, gy = 560, rc = atAy(front ? "rc_front_mm" : "rc_rear_mm");
    const Fo = atAy(front ? "Fz_fo" : "Fz_ro"), Fi = atAy(front ? "Fz_fi" : "Fz_ri"), zo = atAy(front ? "travel_fo" : "travel_ro"), zi = atAy(front ? "travel_fi" : "travel_ri");
    line([40, gy], [620, gy], "rgba(201,214,238,.5)", 2);
    txt(`FROM BEHIND · ${front ? "FRONT" : "REAR"} AXLE · TURNING LEFT AT ${fmtN(ay, 2)} G`, 40, 52, { font: MONO(600, 12), col: WS_C.dim });
    const wy = gy - 203 * k * 1.0;
    // wheels (left = inside of a left turn)
    for (const [side, F, col] of [[-1, Fi, SUS_COL.fi], [1, Fo, SUS_COL.fo]]) {
      const x = cx + side * tr / 2 * k; c2.fillStyle = "#0b1633"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.fillRect(x - 32, gy - 146, 64, 146); c2.strokeRect(x - 32, gy - 146, 64, 146);
      arrow(x, gy + 110, x, gy + 110 - Math.max(6, F / 14), col, 4); txt(`${fmtN(F)} N`, x, gy + 136, { align: "center", font: MONO(700, 14), col });
    }
    // body rolled about the roll centre
    const rcy = gy - rc * k, phi = 4 * roll * Math.PI / 180;            // drawn four times larger
    c2.save(); c2.translate(cx, rcy); c2.rotate(phi);
    c2.fillStyle = "rgba(18,40,90,.9)"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.beginPath(); c2.roundRect(-tr / 2 * k + 60, -250, tr * k - 120, 200, 14); c2.fill(); c2.stroke();
    const hs = cd.sprung_cg_height * 1000 * k; disc([0, -(hs - rc * k)], 8, "#facc15"); txt("CG", 12, -(hs - rc * k) + 4, { font: MONO(600, 11), col: "#facc15" });
    c2.restore();
    // springs and the bar from body to wheels
    for (const [side, z] of [[-1, zi], [1, zo]]) {
      const x = cx + side * tr / 2 * k, bx = cx + side * (tr / 2 * k - 70), by = rcy + Math.sin(phi) * side * (tr / 2 * k - 70) - 40;
      spring([bx, by], [x - side * 34, gy - 90], "#2dd4bf"); txt(`${fmtN(z, 1)} MM`, x + side * 70, gy - 160, { align: "center", font: MONO(600, 12), col: z >= 0 ? WS_C.orange : "#7fb0ff" });
    }
    line([cx - tr / 2 * k + 90, rcy - 30], [cx + tr / 2 * k - 90, rcy - 30], "#facc15", 3); txt("ANTI-ROLL BAR", cx, rcy - 40, { align: "center", font: MONO(600, 10.5), col: "#facc15" });
    disc([cx, rcy], 6, "#fff"); tag(`ROLL CENTRE ${fmtN(rc)} MM`, cx + 16, rcy + 22, "#fff");
    tag(`ROLL ${fmtN(roll, 2)}° (DRAWN ×4)`, 40, 90, WS_C.orange);
    // roll stiffness split: springs and bar (in series with the tires)
    const F = r.axles.front.rates, Rr = r.axles.rear.rates, bx0 = 700, bw = 520, mx = Math.max(F.roll_springs + F.roll_arb, Rr.roll_springs + Rr.roll_arb) * 1.1;
    txt("ROLL STIFFNESS [N·M/°] · SPRINGS + BAR, AND WITH THE TIRES IN SERIES", bx0, 60, { font: MONO(500, 11), col: WS_C.dim });
    [["FRONT", F, cd.K_front], ["REAR", Rr, cd.K_rear]].forEach(([n, x, tot], i) => {
      const y = 80 + i * 70, ws = bw * x.roll_springs / mx, wa = bw * x.roll_arb / mx;
      c2.fillStyle = "#2dd4bf"; c2.fillRect(bx0, y, ws, 26); c2.fillStyle = "#facc15"; c2.fillRect(bx0 + ws, y, wa, 26);
      c2.strokeStyle = "#fff"; c2.setLineDash([4, 3]); c2.strokeRect(bx0, y + 32, bw * tot / mx, 10); c2.setLineDash([]);
      txt(`${n} ${fmtN(x.roll_springs)} + ${fmtN(x.roll_arb)} → ${fmtN(tot)}`, bx0, y - 4, { font: MONO(600, 11.5), col: "#fff" });
    });
    txt("TEAL SPRINGS · YELLOW BAR · DASHED: WITH THE TIRES", bx0, 238, { font: MONO(500, 10.5), col: WS_C.dim });
    txt(`FRONT SHARE ${fmtN(100 * cd.K_front / (cd.K_front + cd.K_rear), 1)} % · RIDE ${fmtN(F.ride_frequency, 2)} / ${fmtN(Rr.ride_frequency, 2)} HZ · WHEEL RATE ${fmtN(F.wheel_rate / LBF_IN)} / ${fmtN(Rr.wheel_rate / LBF_IN)} LBF/IN`, bx0, 262, { font: MONO(600, 11.5), col: "#fff" });
    const C = chart(bx0, 300, bw, 120, [{ pts: pts(r.corner.ay_g, r.corner.roll_deg), col: WS_C.orange, w: 2.4 }], { xr: [0, r.corner.ay_g[r.corner.ay_g.length - 1]], yl: "ROLL [°] AGAINST LATERAL G", mark: ay });
    dot(C, ay, roll, WS_C.orange);
    const pc = r.pitch, D = chart(bx0, 480, bw, 150, [{ pts: pts(pc.ax_g, pc.pitch_deg), col: "#7fb0ff", w: 2.4, label: "PITCH" }, { pts: pts(pc.ax_g, pc.heave_front_mm.map((v) => v / 10)), col: WS_C.orange, w: 1.6, dash: [5, 4], label: "FRONT HEAVE ÷ 10 MM", lab: [pc.ax_g[0], pc.heave_front_mm[0] / 10], lalign: "left", ldx: 4 }],
      { xl: "LONGITUDINAL G · BRAKING ← → ACCELERATING", yl: `PITCH [°] (+ NOSE DOWN) · ANTI-DIVE ${fmtN(100 * cd.anti.anti_dive)} % · ANTI-SQUAT ${fmtN(100 * cd.anti.anti_squat)} %` });
  }

  // ---------------------------------------------------------------- step 4: dampers, the quarter car
  function drawDamp(dt) {
    const A = AX(), q = A.quarter, rt = A.rates;
    if (!q || q.error) { txt(q ? q.error : "No quarter car.", DW / 2, DH / 2, { align: "center", font: MONO(600, 16), col: "#ff8a8a" }); return; }
    const T = q.t[q.t.length - 1];
    if (SUS.play) SUS.qt = (SUS.qt + dt * 0.25) % T;
    const t = SUS.qt, zb = susLerp(t, q.t, q.body_mm), zw = susLerp(t, q.t, q.wheel_mm), lr = susLerp(t, q.t, q.tire_load_ratio);
    // road moving under the wheel: the cosine bump passes at the car's speed
    const cx = 230, gy = 560, k = 3.2, xpix = 520;                      // vertical mm -> px exaggerated
    const roadAt = (dx) => { const x = q.speed * (t - 0.1) - dx; return x > 0 && x < q.bump_len ? 0.5 * q.bump_mm * (1 - Math.cos(2 * Math.PI * x / q.bump_len)) : 0; };
    c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2.5; c2.beginPath();
    for (let px = 0; px <= xpix; px += 4) { const dx = (px - cx) / 240; const y = gy - roadAt(dx) * k; px ? c2.lineTo(30 + px, y) : c2.moveTo(30 + px, y); } c2.stroke();
    const wx = 30 + cx, wy = gy - 70 - zw * k, by = gy - 320 - zb * k;
    // tire as a spring, wheel, suspension spring + damper, body
    spring([wx - 30, gy - roadAt(0) * k], [wx - 30, wy + 22], "#9fb3d9", 4, 7); txt("TIRE", wx - 74, gy - 30, { font: MONO(500, 10.5), col: WS_C.dim });
    c2.fillStyle = "#3c5793"; c2.fillRect(wx - 60, wy - 22, 120, 44); txt(`WHEEL ${fmtN(rt.unsprung_mass, 1)} KG`, wx, wy + 5, { align: "center", font: MONO(600, 11), col: "#fff" });
    spring([wx - 28, wy - 22], [wx - 28, by + 40], "#2dd4bf", 7, 10); damperSym([wx + 28, wy - 22], [wx + 28, by + 40], "#facc15");
    c2.fillStyle = "#12285a"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.fillRect(wx - 110, by - 40, 220, 80); c2.strokeRect(wx - 110, by - 40, 220, 80);
    txt(`BODY ${fmtN(rt.sprung_corner_mass, 1)} KG`, wx, by + 5, { align: "center", font: MONO(600, 12), col: "#fff" });
    const lc = lr <= 0.001 ? "#ff5a5a" : lr < 0.5 ? "#facc15" : "#2dd4bf";
    tag(`TIRE LOAD ${fmtN(100 * lr)} %`, wx + 90, gy - 60, lc); if (lr <= 0.001) tag("AIRBORNE", wx + 90, gy - 26, "#ff5a5a");
    txt(`${fmtN(q.bump_mm)} MM BUMP, ${fmtN(q.bump_len, 1)} M LONG, AT ${fmtN(q.speed)} M/S · VERTICAL ×${fmtN(k / 0.62, 1)}`, 40, 52, { font: MONO(600, 11.5), col: WS_C.dim });
    // traces
    const x2 = 640, w2 = 590;
    const A1 = chart(x2, 60, w2, 150, [{ pts: pts(q.t, q.road_mm), col: "rgba(201,214,238,.6)", w: 1.5, label: "ROAD" }, { pts: pts(q.t, q.wheel_mm), col: "#7fb0ff", w: 2.2, label: "WHEEL", lab: [q.t[Math.floor(q.t.length * 0.3)], Math.max(...q.wheel_mm)], lalign: "left", ldx: 4 },
      { pts: pts(q.t, q.body_mm), col: WS_C.orange, w: 2.4, label: "BODY" }], { xr: [0, T], yl: "DISPLACEMENT [MM]", mark: t });
    const A2 = chart(x2, 250, w2, 110, [{ pts: pts(q.t, q.tire_load_ratio.map((v) => 100 * v)), col: "#2dd4bf", w: 2.2 }], { xr: [0, T], yl: "TIRE LOAD [% OF STATIC] · 0 = OFF THE ROAD", mark: t, xl: "TIME [S]", hline: [100, "rgba(255,255,255,.5)", "STATIC"] });
    const fv = A.damper_fv;
    chart(x2, 420, 260, 210, [{ pts: pts(fv.v, fv.F), col: "#facc15", w: 2.6 }], { xr: [-0.3, 0.3], yl: "DAMPER FORCE [N]", xl: "SHAFT SPEED [M/S] · + BUMP", xfmt: (v) => fmtN(v, 1) });
    const C = chart(x2 + 330, 420, 260, 210, [{ pts: pts(q.freq, q.T_body), col: WS_C.orange, w: 2.4, label: "BODY" }, { pts: pts(q.freq, q.T_wheel), col: "#7fb0ff", w: 2.4, label: "WHEEL", lab: [q.freq[q.freq.length - 1], q.T_wheel[q.T_wheel.length - 1]], ldy: -10 }],
      { logx: true, xr: [0.5, 30], yl: "ROAD → BODY / WHEEL (GAIN)", xl: "FREQUENCY [HZ]", xfmt: (v) => fmtN(v, 1) });
  }

  // ---------------------------------------------------------------- step 5: each tire in a corner
  function drawCorner(dt) {
    animAy(dt);
    const r = R(), c = r.corner, ay = SUS.ayAnim, cd = r.car_data, lim = ayLimit();
    // the car from above with each tire's load, camber and grip used
    const ox = 230, oy = 360, k = 190, W = { fi: [-cd.track_front / 2, -cd.a], fo: [cd.track_front / 2, -cd.a], ri: [-cd.track_rear / 2, cd.b], ro: [cd.track_rear / 2, cd.b] };
    c2.strokeStyle = "rgba(201,214,238,.55)"; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(ox - 30, oy - cd.a * k - 70); c2.lineTo(ox + 30, oy - cd.a * k - 70); c2.lineTo(ox + 60, oy + cd.b * k + 30); c2.lineTo(ox - 60, oy + cd.b * k + 30); c2.closePath(); c2.stroke();
    disc([ox, oy], 7, "#facc15"); arrow(ox, oy, ox + 60 + 40 * ay, oy, "#facc15", 2); txt("CG", ox + 10, oy - 10, { font: MONO(600, 11), col: "#facc15" });
    const Fst = cd.mass * 9.80665 / 4;
    for (const [w, [x, y]] of Object.entries(W)) {
      const Fz = atAy("Fz_" + w), cam = atAy("camber_" + w), mu = atAy("mu_" + w), X = ox + x * k, Y = oy + y * k, s = Math.sqrt(Math.max(Fz, 0) / Fst);
      c2.fillStyle = SUS_COL[w]; c2.globalAlpha = 0.85; c2.fillRect(X - 13 * s, Y - 26, 26 * s, 52); c2.globalAlpha = 1;
      txt(`${fmtN(Fz)} N`, X + (x < 0 ? -40 : 40), Y - 8, { align: x < 0 ? "right" : "left", font: MONO(700, 13), col: SUS_COL[w] });
      txt(`γ ${fmtN(cam, 2)}° · μ ${fmtN(mu, 2)}`, X + (x < 0 ? -40 : 40), Y + 12, { align: x < 0 ? "right" : "left", font: MONO(500, 11), col: WS_C.dim });
    }
    txt("LEFT TURN · INSIDE ← → OUTSIDE · BAR WIDTH ∝ √LOAD", ox, 660, { align: "center", font: MONO(500, 11), col: WS_C.dim });
    if (ay > lim) tag(`PAST THE LIMIT AT 15 M/S (${fmtN(lim, 2)} G)`, ox, 60, "#ff5a5a", "center");
    const xr = [0, c.ay_g[c.ay_g.length - 1]], bands = [{ x0: lim, x1: xr[1], col: "rgba(255,90,90,.12)" }];
    const A1 = chart(560, 60, 320, 230, ["fo", "fi", "ro", "ri"].map((w) => ({ pts: pts(c.ay_g, c["Fz_" + w]), col: SUS_COL[w], w: 2.2, label: { fo: "FO", fi: "FI", ro: "RO", ri: "RI" }[w] })), { xr, yl: "TIRE LOAD [N]", mark: ay, bands });
    const A2 = chart(930, 60, 300, 230, ["fo", "fi", "ro", "ri"].map((w) => ({ pts: pts(c.ay_g, c["camber_" + w]), col: SUS_COL[w], w: 2.2 })), { xr, yl: "CAMBER TO THE ROAD [°] · − LEANS IN", mark: ay, bands });
    // load transfer split at this g, front and rear
    const bx = 560, by = 360, bw = 300, mx = Math.max(atAy("lt_front", xr[1]), atAy("lt_rear", xr[1])) * 1.05 || 1;
    txt(`LATERAL LOAD TRANSFER AT ${fmtN(ay, 2)} G [N]`, bx, by - 14, { font: MONO(500, 11), col: WS_C.dim });
    [["FRONT", "front"], ["REAR", "rear"]].forEach(([n, a], i) => {
      const y = by + i * 64, g_ = atAy("geo_" + a), e_ = atAy("el_" + a), u_ = atAy("uns_" + a); let x = bx;
      for (const [v, col] of [[g_, SUS_COL.geo], [e_, SUS_COL.el], [u_, SUS_COL.uns]]) { const w = Math.max(0, bw * v / mx); c2.fillStyle = col; c2.fillRect(x, y, w, 26); x += w; }
      txt(`${n} ${fmtN(g_ + e_ + u_)} = ${fmtN(g_)} GEO + ${fmtN(e_)} ELASTIC + ${fmtN(u_)} UNSPRUNG`, bx, y + 44, { font: MONO(600, 11), col: "#fff" });
    });
    txt("GEOMETRIC: THROUGH THE ROLL CENTRE, NOW · ELASTIC: THROUGH THE SPRINGS AND BAR, AS THE BODY ROLLS", bx, by + 144, { font: MONO(500, 10.5), col: WS_C.dim });
    const C = chart(930, 360, 300, 200, [{ pts: pts(c.ay_g.slice(1), c.lltd_front.slice(1)), col: WS_C.orange, w: 2.4 }], { xr, yr: [35, 75], yl: "FRONT SHARE OF THE LOAD TRANSFER [%]", mark: ay, xl: "LATERAL G", hline: [100 * cd.front_fraction, "rgba(255,255,255,.5)", `WEIGHT ON FRONT ${fmtN(100 * cd.front_fraction)} %`] });
    dot(C, Math.max(ay, c.ay_g[1]), atAy("lltd_front", Math.max(ay, c.ay_g[1])), WS_C.orange);
    const L = (r.limit || []).filter((x) => x.ay_g);
    L.forEach((x, i) => txt(`${fmtN(x.v)} M/S: ${fmtN(x.ay_g, 2)} G · ${x.front_margin < x.rear_margin ? "FRONT TIRES FIRST (UNDERSTEER)" : "REAR TIRES FIRST (OVERSTEER)"}`, 560, 600 + i * 22, { font: MONO(600, 11.5), col: x.front_margin < x.rear_margin ? "#7fb0ff" : WS_C.orange }));
  }

  // ---------------------------------------------------------------- step 6: the multibody car around an event
  function drawLap(dt) {
    const L = SUS.lap, e = L && L.events && L.events[SUS.event];
    if (!e || e.error) { txt(SUS.lapErr || (e && e.error) || `Driving the multibody car through ${SUS.event}… (about a minute in the browser)`, DW / 2, DH / 2, { align: "center", font: MONO(600, 16), col: SUS.lapErr || (e && e.error) ? "#ff8a8a" : WS_C.dim }); return; }
    const c = e.channels, q = e.qss || {}, s = c.s, S_ = s[s.length - 1];
    if (SUS.play) SUS.lt = (SUS.lt + dt * 0.5) % (c.t[c.t.length - 1] + 1);
    const tNow = Math.min(SUS.lt, c.t[c.t.length - 1]), sNow = susLerp(tNow, c.t, s), xr = [0, S_];
    // the body from behind, rolled and pitched as the multibody car is
    const roll = susLerp(sNow, s, c.roll_deg), pitch = susLerp(sNow, s, c.pitch_deg), ox = 210, oy = 330;
    c2.save(); c2.translate(ox, oy); c2.rotate(roll * Math.PI / 180 * 4); c2.fillStyle = "rgba(18,40,90,.9)"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.beginPath(); c2.roundRect(-150, -70, 300, 110, 14); c2.fill(); c2.stroke(); c2.restore();
    line([40, oy + 120], [380, oy + 120], "rgba(201,214,238,.5)", 2);
    for (const [w, x] of [["fl", -150], ["fr", 150]]) { const F = susLerp(sNow, s, c["Fz_" + w] || []); txt(`${fmtN(F)} N`, ox + x, oy + 150, { align: "center", font: MONO(700, 13), col: x < 0 ? SUS_COL.fi : SUS_COL.fo }); }
    tag(`ROLL ${fmtN(roll, 2)}° (DRAWN ×4) · PITCH ${fmtN(pitch, 2)}°`, ox, 90, WS_C.orange, "center");
    txt(`${fmtN(susLerp(sNow, s, c.v) * 3.6)} KM/H · ${fmtN(susLerp(sNow, s, c.ay) / 9.80665, 2)} G LATERAL`, ox, 130, { align: "center", font: MONO(600, 12), col: WS_C.dim });
    tag(`MULTIBODY ${fmtN(e.summary.time_s, 3)} S`, 40, 640, SUS_COL.mb); tag(`QUASI-STEADY ${fmtN(e.summary.qss_time_s, 3)} S`, 40, 676, "#fff");
    const A1 = chart(470, 60, 760, 160, [{ pts: pts(s, q.roll_deg || []), col: SUS_COL.qss, w: 1.6 }, { pts: pts(s, c.roll_deg), col: SUS_COL.mb, w: 2.2 }], { xr, yl: "ROLL [°] · WHITE QUASI-STEADY · TEAL MULTIBODY", mark: sNow });
    const A2 = chart(470, 270, 760, 140, [{ pts: pts(s, q.pitch_deg || []), col: SUS_COL.qss, w: 1.6 }, { pts: pts(s, c.pitch_deg), col: SUS_COL.mb, w: 2.2 }], { xr, yl: "PITCH [°]", mark: sNow });
    const A3 = chart(470, 460, 760, 170, ["fl", "fr", "rl", "rr"].filter((w) => c["Fz_" + w]).map((w, i) => ({ pts: pts(s, c["Fz_" + w]), col: ["#2dd4bf", "#ee6921", "#7fb0ff", "#facc15"][i], w: 1.5, label: w.toUpperCase() })), { xr, yl: "WHEEL LOADS, MULTIBODY [N]", mark: sNow, xl: "DISTANCE [M]" });
  }

  // ---------------------------------------------------------------- step 7: setup sweep
  function susLabel(k) { return { spring_f: "front spring", spring_r: "rear spring", blade_f: "front ARB blade", blade_r: "rear ARB blade", camber_f: "front camber", camber_r: "rear camber", shim_f: "front camber shims", shim_r: "rear camber shims" }[k] || k; }
  function susFmt(k, v) { return k.startsWith("spring") ? `${fmtN(v / LBF_IN)} lbf/in` : k.startsWith("blade") ? `${fmtN(v / IN, 2)} in` : k.startsWith("camber") ? `${fmtN(v, 2)}°` : k.startsWith("shim") ? susShimFmt(v) : fmtN(v); }
  function susShimFmt(v) { const P = R() && susPacks(R().options), p = P && susPackFor(P, v); return `${v >= 0 ? "+" : "−"}${fmtN(Math.abs(v) / IN, 3)} in` + (p ? ` (${p.counts.reduce((a, b) => a + b, 0)} shims)` : ""); }
  function drawSetup() {
    const W = SUS.sweep;
    if (!W) { txt(SUS.sweepBusy ? "Running the events for each option…" : SUS.sweepErr ? "The sweep could not be run." : "Press Run the sweep.", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: SUS.sweepErr ? "#ff8a8a" : WS_C.dim }); return; }
    const rows = W.rows, pmax = Math.max(...rows.map((x) => x.points)), pmin = Math.min(...rows.map((x) => x.points)), curV = R() ? +(cur(W.key)).toPrecision(6) : null;
    const x0 = 100, y0 = 150, w = 1080, h = 330, bw = w / rows.length, lo = pmin - Math.max(0.5, (pmax - pmin) * 0.6);
    txt(`POINTS OVER ACCELERATION, SKIDPAD AND AUTOCROSS · ${susLabel(W.key).toUpperCase()}`, x0, 70, { font: MONO(500, 12), col: WS_C.dim });
    rows.forEach((x, k) => {
      const hh = (h * (x.points - lo)) / ((pmax - lo) || 1), bx = x0 + k * bw + bw * 0.18, best = x.points === pmax, now = +(+x.value).toPrecision(6) === curV;
      c2.fillStyle = best ? WS_C.orange : now ? "#9fb3d9" : "rgba(159,179,217,.45)"; c2.fillRect(bx, y0 + h - hh, bw * 0.64, hh);
      txt(fmtN(x.points, 1), bx + bw * 0.32, y0 + h - hh - 8, { align: "center", font: MONO(700, 14), col: best ? WS_C.orange : "#fff" });
      txt(susFmt(W.key, x.value).toUpperCase() + (now ? " · NOW" : ""), bx + bw * 0.32, y0 + h + 22, { align: "center", font: MONO(600, 12), col: "#fff" });
      W.events.forEach((e, j) => txt(`${e.slice(0, 5).toUpperCase()} ${fmtN(x[e], 3)} S`, bx + bw * 0.32, y0 + h + 48 + 20 * j, { align: "center", font: MONO(500, 11), col: WS_C.dim }));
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
      if (SUS.step === 6) drawSetup();
      else if (!R()) txt(SUS.err ? "The suspension could not be solved." : "Solving the suspension…", DW / 2, DH / 2, { align: "center", font: MONO(600, 20), col: SUS.err ? "#ff8a8a" : WS_C.dim });
      else [drawKin, drawSteer, drawRoll, drawDamp, drawCorner, drawLap][SUS.step](dt);
    } catch (e) { txt(String(e.message || e), 30, DH - 30, { col: "#ff8a8a" }); }
    if (SUS.play && (SUS.step === 0 || SUS.step === 2 || SUS.step === 4) && Math.random() < 0.06) drawTitle();
  }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
  // the side panel scrolls beside the picture instead of stretching it (many settings)
  new ResizeObserver(() => { if (getComputedStyle(root.querySelector(".stu-body")).gridTemplateColumns.split(" ").length > 1) side.style.maxHeight = Math.max(360, cv.getBoundingClientRect().height) + "px"; else side.style.maxHeight = ""; }).observe(cv);
  redraw();
  susSolve().then(() => { if (alive()) redraw(); }, () => { if (alive()) redraw(); });
  if (SUS.step === 5) runLap();
  raf = requestAnimationFrame(frame);
}, { wide: true, first: true });
{ const i = VISUALS.findIndex((v) => v.id === "suspstudio"), m = VISUALS.splice(i, 1)[0], j = VISUALS.findIndex((v) => v.page === "suspension"); VISUALS.splice(j < 0 ? VISUALS.length : j, 0, m); }   // first on the Suspension page
