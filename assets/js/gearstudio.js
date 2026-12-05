/* Gearbox studio: the CT-17 IC's driveline from the crank to the diff (fsae_pt.drivetrain): primary gears, the R6's six
   speeds, chain and sprockets. Overall ratios and speed in each gear, tractive force per gear against the road load with
   the shift points, the acceleration run, the loss in every stage, the chain's load and safety factor, the gears
   around a lap, and the sprocket and shift options. Model data: bridge gear_studio. Built on studiokit.js. */
"use strict";
{
  const kph = (v) => `${fmtN(v * 3.6)} km/h`;
  studio({
    page: "powertrain", id: "gearstudio", title: "Gearbox studio", short: "driveline", car: "ic",
    sub: "The CT-17 IC's driveline from the crank to the differential: the primary gears, the Yamaha R6's six speeds, the chain and sprockets. Road speed and pull in every gear, where to shift, the acceleration run, where the power is lost, how hard the chain is worked, and the sprocket and shift options. Change them and put them into the car.",
    fn: "gear_studio",
    keys: { fs: "pt:final_drive.front_sprocket", rs: "pt:final_drive.rear_sprocket", up: "pt:gearbox.upshift_time", low: "pt:gearbox.lowest_running_gear", shift: "pt:gearbox.shift_rpm" },
    labels: { rs: "rear sprocket", fs: "front sprocket", up: "upshift time", low: "lowest running gear" },
    back: "Back to the car's gearing", unchanged: "Nothing changed from the car's gearing.",
    tag: () => "CT-17 IC · YAMAHA R6 GEARBOX + 520 CHAIN",
    view: (X) => `${X.cur("fs")}/${X.cur("rs")} T · FINAL ${fmtN(X.cur("rs") / X.cur("fs"), 3)} · UPSHIFT ${fmtN(1000 * X.cur("up"))} MS`,
    events: ["autocross", "endurance"],
    fmt: (X, k, v) => (k === "up" ? `${fmtN(1000 * v)} ms` : k === "low" ? `gear ${v}` : `${v} T`),
    sweep: { by: [["rs", "Rear sprocket"], ["fs", "Front sprocket"], ["up", "Upshift time"], ["low", "Lowest running gear"]],
      values: (X, k) => ({ rs: X.r.options.rear_sprocket, fs: X.r.options.front_sprocket, up: X.r.options.upshift_time, low: X.r.options.lowest_running_gear }[k]) },
    controls(X) {
      const o = X.r.options, T = (v) => `${v} T`;
      return [el("h4", {}, "Sprockets"),
        stuRow("Front (countershaft)", stuSel("Front sprocket", stuOpts(o.front_sprocket, X.cur("fs"), T), X.cur("fs"), (v) => X.set("fs", v))),
        stuRow("Rear (diff)", stuSel("Rear sprocket", stuOpts(o.rear_sprocket, X.cur("rs"), T), X.cur("rs"), (v) => X.set("rs", v))),
        el("p", { class: "stu-note" }, "More rear teeth or fewer front teeth: more pull in every gear, less speed at the rev limit."),
        el("h4", {}, "Shifting"),
        stuRow("Upshift cut", stuSel("Upshift time", stuOpts(o.upshift_time, X.cur("up"), (v) => `${fmtN(1000 * v)} ms`), X.cur("up"), (v) => X.set("up", v))),
        stuRow("Lowest gear after launch", stuSel("Lowest gear", [[1, "1st"], [2, "2nd"]], X.cur("low"), (v) => X.set("low", v))),
        stuRow("Shift at", stuSel("Shift rpm", [[null, "best (curves cross)"], [11000, "11 000 rpm"], [12000, "12 000 rpm"], [12500, "12 500 rpm"], [13000, "13 000 rpm"]], X.cur("shift"), (v) => X.set("shift", v)))];
    },
    outputs(X) {
      const r = X.r, g = r.gears_table || [], ch = r.chain || [];
      return [el("h4", {}, "Ratios"), stuKv("Primary", fmtN(r.primary, 3)), stuKv("Final (chain)", fmtN(r.final, 3)),
        ...g.map((x) => stuKv(`Gear ${x.gear}: ${fmtN(x.ratio, 3)}`, `${fmtN(x.overall, 2)} · ${fmtN(x.v_at_rev_limit_kph)} km/h`)),
        el("h4", {}, "Chain at peak torque"), ...ch.slice(0, 2).map((x) => stuKv(`Gear ${x.gear} tension`, `${fmtN(x.tension_N)} N · ×${fmtN(x.safety_factor, 2)}`))];
    },
    steps: [
      { name: "Driveline", foot: "CRANK → PRIMARY (85/41) → GEARBOX → COUNTERSHAFT SPROCKET → 520 CHAIN → REAR SPROCKET → DREXLER DIFF → HALFSHAFTS",
        head(X) { const r = X.r, g = r.gears_table || []; return [`Overall ${fmtN(g[0] && g[0].overall, 2)} : 1 in first to ${fmtN(g[5] && g[5].overall, 2)} : 1 in sixth; ${fmtN(g[5] && g[5].v_at_rev_limit_kph)} km/h at the ${fmtN(r.rev_limit)} rpm limit.`, `The crank turns ${fmtN(r.primary, 3)} times for every turn of the clutch, the gear divides it again, and the ${r.front_sprocket}/${r.rear_sprocket} chain once more. In first the rotating parts add ${fmtN((g[0] || {})["rotating_mass_%"])} % to the car's mass as it accelerates.`]; },
        draw(X, dt) {
          const r = X.r, ph = (X.st.t += X.st.play ? dt : 0), gear = 1 + (Math.floor(ph / 2) % 6), rpm = 6000 + 7000 * ((ph % 2) / 2), om = rpm / 60;
          const spin = (x, y, rad, ang, teeth, col = "rgba(201,214,238,.8)") => { X.c2.strokeStyle = col; X.c2.lineWidth = 2; X.c2.beginPath(); X.c2.arc(x, y, rad, 0, 7); X.c2.stroke(); for (let k = 0; k < teeth; k++) { const a = ang + k * 2 * Math.PI / teeth; X.line([x + (rad - 6) * Math.cos(a), y + (rad - 6) * Math.sin(a)], [x + (rad + 5) * Math.cos(a), y + (rad + 5) * Math.sin(a)], col, 2.5); } };
          const t = ph * 0.15;
          spin(120, 360, 60, t * om, 18); X.txt("CRANK", 120, 270, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim }); X.txt(`${fmtN(rpm)} RPM`, 120, 450, { align: "center", font: STU_MONO(700, 13), col: "#fff" });
          spin(260, 360, 60 * r.primary / 2, -t * om / r.primary, 30); X.txt("CLUTCH", 260, 250, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
          // gear stack: six pairs, the engaged one lit
          for (let k = 0; k < 6; k++) { const ratio = r.gears[k], y = 150 + k * 70, on = k + 1 === gear; X.box(380, y, 60, 50, on ? "rgba(238,105,33,.7)" : "#12285a"); X.box(470, y + 5, 60 * Math.min(1.6, ratio / 1.6), 40, on ? "rgba(238,105,33,.7)" : "#12285a"); X.txt(`${k + 1} · ${fmtN(ratio, 3)}`, 560 + 30, y + 30, { font: STU_MONO(600, 12), col: on ? WS_C.orange : WS_C.dim }); }
          X.txt("GEARBOX", 455, 130, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
          const wcs = om / r.primary / r.gears[gear - 1], wr = wcs / r.final, rs = 40, rr = 40 * r.final;
          spin(760, 360, rs, t * wcs, r.front_sprocket); spin(1060, 360, rr, t * wr, r.rear_sprocket);
          X.line([760, 360 - rs], [1060, 360 - rr], "rgba(201,214,238,.6)", 3, [8, 6]); X.line([760, 360 + rs], [1060, 360 + rr], "rgba(201,214,238,.6)", 3, [8, 6]);
          X.txt(`${r.front_sprocket} T`, 760, 360 + rs + 30, { align: "center", font: STU_MONO(600, 12), col: "#fff" }); X.txt(`${r.rear_sprocket} T · DIFF`, 1060, 360 + rr + 30, { align: "center", font: STU_MONO(600, 12), col: "#fff" });
          const v = wr * 2 * Math.PI * r.tire_radius;
          X.tag(`GEAR ${gear} · ${fmtN(rpm)} RPM → ${fmtN(v * 3.6)} KM/H`, 760, 120, WS_C.orange);
        } },
      { name: "Pull and shifts", foot: "FORCE AT THE TIRES IN EACH GEAR (WOT TORQUE × RATIO × EFFICIENCY / TIRE RADIUS) · GREY: AERO DRAG + ROLLING RESISTANCE · DOTS: SHIFT POINTS",
        head(X) { const t = X.r.traction || {}; return [`Shift up at ${(t.v_shift || []).slice(0, 5).map((v) => fmtN(v * 3.6)).join(", ")} km/h; top speed ${fmtN((t.v_top || 0) * 3.6)} km/h where the pull meets the drag.`, "The best shift point is where the next gear's force curve crosses this one's; past the crossing the higher gear pulls harder. With the restrictor the R6 pulls almost to the limiter in every gear."]; },
        draw(X) {
          const t = X.r.traction; if (!t) { X.msg("No traction data.", true); return; }
          const s = t.force_by_gear.map((f, k) => ({ pts: X.pts(t.v.map((v) => v * 3.6), f), col: STU_SERIES[k % STU_SERIES.length], w: 2.6, label: `${k + 1}`, lab: [null, null] }));
          s.forEach((q, k) => { const pts = q.pts.filter((p) => p[1] != null && isFinite(p[1]) && p[1] > 0); q.lab = pts[Math.floor(pts.length * 0.15)] || pts[0]; });
          s.push({ pts: X.pts(t.v.map((v) => v * 3.6), t.resistance), col: "rgba(255,255,255,.6)", w: 2, dash: [6, 5], label: "DRAG + ROLLING" });
          const C = X.chart(90, 70, 1130, 540, s, { xl: "ROAD SPEED [KM/H]", yl: "TRACTIVE FORCE AT THE TIRES [N]" });
          if (C) (t.v_shift || []).forEach((v, k) => { const f = stuLerp(v, t.v, t.force_by_gear[k]); X.dot(C, v * 3.6, f, "#fff"); });
        } },
      { name: "Acceleration", needs: "lap", event: "acceleration", foot: "THE LAP SIMULATION'S 75 M ACCELERATION RUN · GEAR, ENGINE SPEED AND ROAD SPEED AGAINST TIME",
        head(X) { const L = X.lap("acceleration"); if (!L) return ["Running the acceleration event…", ""]; const c = L.channels, n = Math.max(...c.gear);
          const R_ = X.lapRun("acceleration"), tm = R_ && R_.events && R_.events.acceleration && R_.events.acceleration.time_s;
          return [`75 m in ${fmtN(tm ?? L.time, 3)} s timed${tm ? ` (${fmtN(L.time, 3)} s from standstill)` : ""}, through ${n} gears, ${fmtN(c.v[c.v.length - 1] * 3.6)} km/h at the line.`, `Each upshift cuts the drive for ${fmtN(1000 * X.cur("up"))} ms; the launch is limited by the rear tires, then by the engine.`]; },
        draw(X, dt) {
          const L = X.lap("acceleration"), c = L.channels, P = X.playS(L, dt, 0.5), T = c.t[c.t.length - 1];
          X.chart(90, 70, 1130, 160, [{ pts: X.pts(c.t, c.v.map((v) => v * 3.6)), col: WS_C.orange, w: 2.6 }], { xr: [0, T], yl: "SPEED [KM/H]", mark: P.t, xfmt: (v) => fmtN(v, 1) });
          X.chart(90, 280, 1130, 160, [{ pts: X.pts(c.t, c.rpm), col: STU_COL.a, w: 2.4 }], { xr: [0, T], yl: "ENGINE [RPM]", mark: P.t, zero: false, xfmt: (v) => fmtN(v, 1) });
          X.chart(90, 490, 1130, 130, [{ pts: X.pts(c.t, c.gear), col: STU_COL.d, w: 2.6 }], { xr: [0, T], yr: [0, 6.5], yl: "GEAR", xl: "TIME [S]", mark: P.t, xfmt: (v) => fmtN(v, 1), yfmt: (v) => fmtN(v) });
        } },
      { name: "Losses and chain", foot: "LOSSES AT THE ENGINE'S PEAK TORQUE IN EACH GEAR (FSAE_PT.DRIVETRAIN.TRANSMIT) · CHAIN TENSION = COUNTERSHAFT TORQUE / SPROCKET PITCH RADIUS",
        head(X) { const s = (X.r.stages || []).find((x) => x.gear === 1) || {}, c = (X.r.chain || [])[0] || {};
          return [`${fmtN(100 * (1 - (s.efficiency || 1)), 1)} % of the power is lost between the crank and the tires in first; the chain sees ${fmtN(c.tension_N)} N, a safety factor of ${fmtN(c.safety_factor, 2)}.`, "Every gear mesh, the chain's articulation, the diff, the CV joints and the hub bearings each take a share. The chain works hardest in first, where the countershaft torque is largest."]; },
        draw(X) {
          const st_ = X.r.stages || [], ch = X.r.chain || [], names = { primary: "PRIMARY", gearbox: "GEAR MESH", chain: "CHAIN", differential: "DIFF", cv_joints: "CV JOINTS", hubs: "HUBS" };
          const keys = Object.keys((st_[0] || {}).losses_W || {}), cols = Object.fromEntries(keys.map((k, i) => [k, STU_SERIES[i % STU_SERIES.length]]));
          X.txt("LOSS IN EACH STAGE [W] AT PEAK TORQUE", 90, 80, { font: STU_MONO(500, 12), col: WS_C.dim });
          X.bars(90, 100, 700, st_.filter((s) => s.losses_W).map((s) => ({ label: `GEAR ${s.gear} · ${fmtN(100 * s.efficiency, 1)} %`, parts: keys.map((k) => ({ v: s.losses_W[k], col: cols[k] })) })), { lw: 190, rh: 30 });
          keys.forEach((k, i) => { X.c2.fillStyle = cols[k]; X.c2.fillRect(90 + (i % 3) * 200, 380 + Math.floor(i / 3) * 24, 14, 14); X.txt(names[k] || k, 110 + (i % 3) * 200, 392 + Math.floor(i / 3) * 24, { font: STU_MONO(500, 11), col: "#fff" }); });
          const C = X.chart(880, 100, 340, 480, [{ pts: ch.map((c) => [c.gear, c.tension_N]), col: WS_C.orange, w: 3, label: "TENSION" }], { xl: "GEAR", yl: "CHAIN TENSION [N]", xr: [1, 6], hlines: X.r.chain_tensile_N ? [{ y: X.r.chain_tensile_N / 3, col: "#ff8a8a", label: "BREAKING / 3" }] : [], xfmt: (v) => fmtN(v) });
          ch.forEach((c) => X.dot(C, c.gear, c.tension_N, "#fff"));
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S GEAR AND ENGINE SPEED · DOT: WHERE THE CAR IS · COLOUR: GEAR",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event}…`, ""]; const sm = L.summary || {};
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)}: ${sm.n_upshifts ?? "–"} upshifts, ${fmtN(sm["time_gear2_%"])} % of the lap in 2nd and ${fmtN(sm["time_gear3_%"])} % in 3rd.`, `${fmtN(sm.driveline_loss_kJ)} kJ lost in the driveline per lap; the chain peaks at ${fmtN(sm.peak_chain_N)} N.`]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P = X.playS(L, dt), S_ = c.s[c.s.length - 1], sm = L.summary || {};
          X.trackMap(L, 50, 70, 380, 330, c.gear, P.s, { lo: 1, hi: 4, legend: "COLOUR: GEAR (BLUE 1ST → RED 4TH)" });
          X.chart(500, 70, 720, 220, [{ pts: X.pts(c.s, c.rpm), col: STU_COL.a, w: 1.8 }], { xr: [0, S_], yl: "ENGINE [RPM]", mark: P.s, zero: false });
          X.chart(500, 340, 720, 140, [{ pts: X.pts(c.s, c.gear), col: STU_COL.d, w: 2.2 }], { xr: [0, S_], yr: [0, 6.5], yl: "GEAR", xl: "DISTANCE [M]", mark: P.s, yfmt: (v) => fmtN(v) });
          X.bars(90, 540, 1130, [{ label: "TIME IN GEAR", parts: [1, 2, 3, 4, 5, 6].map((g) => ({ v: sm[`time_gear${g}_%`] || 0, col: STU_SERIES[g - 1] })), value: [1, 2, 3, 4, 5, 6].map((g) => `${g}: ${fmtN(sm[`time_gear${g}_%`])}%`).filter((s) => !s.endsWith(" 0%")).join(" ") }], { lw: 150, rh: 30, max: 100 });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Setup: step a sprocket, the upshift time or the lowest gear.", "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.acceleration, 3)} / ${fmtN(x.autocross, 3)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
}
