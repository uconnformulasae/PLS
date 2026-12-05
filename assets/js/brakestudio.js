/* Brake studio: the CT-17's brakes as the lap simulation, the multibody car and the rotor-temperature model use them
   (fsae_vd.brakes): line pressure to torque per wheel, the force split against the ideal one, the tire-limited stop and
   which axle locks first, the rotor heat of one stop, of repeated stops and of a lap, and the bias options.
   Model data: bridge brake_studio. Built on studiokit.js. */
"use strict";
{
  const pct = (v) => `${fmtN(100 * v, 1)} %`;
  studio({
    page: "brakes", id: "brakestudio", title: "Brake studio", short: "brakes",
    sub: "The CT-17's brakes, pedal to tire: line pressure and torque per bar at each corner, the front/rear split against the split that loads both axles' tires equally, the shortest stop and which axle locks first, rotor heat over one stop, repeated stops and a lap, and the bias options. Change them and put them into the car.",
    fn: "brake_studio",
    keys: { bias: "vehicle:brakes.front_bias", rpr: "vehicle:brakes.rear_pressure_ratio", rmf: "vehicle:brakes.rotor_mass_front" },
    labels: { bias: "brake bias (front share)" },
    back: "Back to the car's brakes", unchanged: "Nothing changed from the car's brakes.",
    tag: (X) => `CT-17 ${X.car().toUpperCase()} · BRAKES`,
    view: (X) => `BIAS ${pct(X.cur("bias"))} FRONT · REAR LINE ${fmtN(X.cur("rpr"), 3)} × FRONT`,
    events: ["autocross", "endurance"],
    fmt: (X, k, v) => (k === "bias" ? pct(v) : fmtN(v, 3)),
    sweep: { by: [["bias", "Brake bias"]], values: (X) => stuOpts(X.r.options.bias, X.cur("bias"), pct).map((x) => x[0]),
      note: "Bias sets how the lap model shares the braking force. Each option is a whole run of acceleration, skidpad and autocross." },
    controls(X) {
      const r = X.r;
      return [el("h4", {}, "Balance"),
        stuRow("Bias (front)", stuSel("Brake bias", stuOpts(r.options.bias, X.cur("bias"), pct), X.cur("bias"), (v) => X.set("bias", v)), "of the force"),
        stuSlide("rear", X.cur("rpr") ?? 0.575, 0.35, 1.0, 0.005, "", (v) => X.set("rpr", v), 3, "Rear line pressure / front"),
        el("p", { class: "stu-note" }, "Bias: the front share of the brake force the lap model and the multibody car use. Rear line / front: the balance bar and master cylinders (CT-16 log fit 0.575 + 0.84 bar), what the hydraulics actually give."),
        el("h4", {}, "Rotor"),
        stuSlide("kg", X.cur("rmf") ?? 0.641, 0.35, 1.0, 0.01, " kg", (v) => X.set("rmf", v), 3, "Front rotor mass"),
        el("p", { class: "stu-note" }, "Heavier rotors take more heat per degree. The rear rotor is taken equal to the front until its CAD is in."),
        el("h4", {}, "At this deceleration"), stuSlide("g", X.ui.g ?? 1.2, 0.2, 2.0, 0.05, " g", (v) => { X.ui.g = v; X.refresh(); }, 2, "Deceleration")];
    },
    outputs(X) {
      const r = X.r, b = r.balance, g = X.ui.g ?? 1.2, md = r.max_decel, bias = X.cur("bias");
      const at = (s) => stuLerp(g, b.decel_g, b[s]);
      return [el("h4", {}, `At ${fmtN(g, 2)} g`),
        stuKv("Front / rear line", b.p_front_bar ? `${fmtN(at("p_front_bar"), 1)} / ${fmtN(at("p_rear_bar"), 1)} bar` : "–"),
        stuKv("Hydraulic front share", b.hydraulic_share ? pct(at("hydraulic_share")) : "–"), stuKv("Ideal front share (15 m/s)", pct(at("ideal_15"))),
        stuKv("Lap model bias", pct(bias)),
        el("h4", {}, "Stopping"),
        stuKv("Best bias at 20 m/s", pct(r.best_bias["20"])), stuKv("Max decel at this bias, 20 m/s", `${fmtN(stuLerp(bias, md.bias, md.by_speed["20"].decel_g), 2)} g`),
        r.stop && !r.stop.error ? stuKv("100 → 0 km/h", `${fmtN(r.stop.time_s, 2)} s, ${fmtN(r.stop.distance_m, 1)} m`) : null,
        r.stop && !r.stop.error ? stuKv("Rotor after one stop F / R", `${fmtN(Math.max(...r.stop.T_front_C))} / ${fmtN(Math.max(...r.stop.T_rear_C))} °C`) : null,
        r.gains_Nm_per_bar ? stuKv("Torque per bar F / R", `${fmtN(r.gains_Nm_per_bar.front, 2)} / ${fmtN(r.gains_Nm_per_bar.rear, 2)} N·m`) : null].filter(Boolean);
    },
    steps: [
      { name: "Pedal to tire", foot: "LINE PRESSURE FOR THE DECELERATION AT 15 M/S · TORQUE = TORQUE PER BAR × PRESSURE · FORCE = TORQUE / TIRE RADIUS",
        head(X) { const r = X.r, b = r.balance, g = X.ui.g ?? 1.2, at = (s) => stuLerp(g, b.decel_g, b[s]);
          return b.p_front_bar ? [`${fmtN(g, 2)} g takes ${fmtN(at("p_front_bar"), 1)} bar front and ${fmtN(at("p_rear_bar"), 1)} bar rear.`, `The pedal pushes two master cylinders through the balance bar; the rear line runs at ${fmtN(X.cur("rpr"), 3)} × the front plus an offset. Each bar of line pressure is ${fmtN(r.gains_Nm_per_bar.front, 2)} N·m at a front wheel and ${fmtN(r.gains_Nm_per_bar.rear, 2)} N·m at a rear one, so the hydraulics put ${pct(at("hydraulic_share"))} of the force on the front.`] : ["The hydraulics are not in the config.", b.error || ""]; },
        draw(X, dt) {
          const r = X.r, b = r.balance, g = X.ui.g ?? 1.2, at = (s) => stuLerp(g, b.decel_g, b[s]), pf = at("p_front_bar"), pr = at("p_rear_bar"), gn = r.gains_Nm_per_bar || { front: 0, rear: 0 };
          const ph = (X.st.t += X.st.play ? dt : 0);
          X.box(60, 300, 120, 160, "#12285a"); X.txt("PEDAL", 120, 290, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
          X.line([120, 440], [120 + 40 * Math.sin(ph * 2) * 0.2, 330], "#c9d6ee", 8);
          X.box(240, 300, 90, 60, "#1a3672"); X.box(240, 400, 90, 60, "#1a3672"); X.txt("MC FRONT", 285, 292, { align: "center", font: STU_MONO(600, 11), col: WS_C.dim }); X.txt("MC REAR", 285, 392, { align: "center", font: STU_MONO(600, 11), col: WS_C.dim });
          X.line([180, 380], [240, 330], "#c9d6ee", 3); X.line([180, 380], [240, 430], "#c9d6ee", 3); X.txt("BALANCE BAR", 200, 480, { font: STU_MONO(500, 10.5), col: WS_C.dim });
          const hot = (p) => `rgba(238,105,33,${0.3 + 0.7 * Math.min(1, p / 70)})`;
          X.line([330, 330], [640, 200], hot(pf), 6); X.line([330, 430], [640, 560], hot(pr), 6);
          X.tag(`${fmtN(pf, 1)} BAR`, 470, 250, WS_C.orange); X.tag(`${fmtN(pr, 1)} BAR`, 470, 520, WS_C.orange);
          const rotor = (x, y, lab, T, F) => { X.c2.save(); X.c2.translate(x, y); X.c2.rotate(ph * 3); X.c2.strokeStyle = "rgba(201,214,238,.8)"; X.c2.lineWidth = 3; X.c2.beginPath(); X.c2.arc(0, 0, 80, 0, 7); X.c2.stroke(); X.c2.beginPath(); X.c2.arc(0, 0, 40, 0, 7); X.c2.stroke(); for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; X.line([48 * Math.cos(a), 48 * Math.sin(a)], [74 * Math.cos(a), 74 * Math.sin(a)], "rgba(201,214,238,.4)", 2); } X.c2.restore();
            X.box(x + 50, y - 40, 40, 80, "#ee6921", "rgba(255,255,255,.8)", 6); X.txt(lab, x, y - 100, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
            X.txt(`${fmtN(T)} N·M`, x + 130, y - 6, { font: STU_MONO(700, 14), col: "#fff" }); X.txt(`${fmtN(F)} N AT THE TIRE`, x + 130, y + 16, { font: STU_MONO(500, 11.5), col: WS_C.dim }); };
          const Tf = gn.front * pf, Tr = gn.rear * pr;
          rotor(720, 200, "FRONT CORNER (EACH)", Tf, Tf / r.tire_radius); rotor(720, 560, "REAR CORNER (EACH)", Tr, Tr / r.tire_radius);
          const sh = 2 * Tf / (2 * Tf + 2 * Tr || 1);
          X.tag(`HYDRAULIC SPLIT ${pct(sh)} FRONT · LAP MODEL ${pct(X.cur("bias"))}`, 1240, 390, Math.abs(sh - X.cur("bias")) > 0.02 ? "#facc15" : "#2dd4bf", "right");
        } },
      { name: "Balance", foot: "IDEAL: FRONT SHARE OF THE VERTICAL LOAD (TRANSFER + AERO) · RIGHT: TIRE-LIMITED DECELERATION FOR EACH BIAS (MF 6.1 BRAKING PEAK)",
        head(X) { const r = X.r, md = r.max_decel, bias = X.cur("bias"), i = md.bias.reduce((b, v, k) => (Math.abs(v - bias) < Math.abs(md.bias[b] - bias) ? k : b), 0), lim = md.by_speed["20"].limit[i];
          return [`At ${pct(bias)} front the ${lim} tires lock first; ${pct(r.best_bias["20"])} would stop hardest at 20 m/s.`, `Braking moves load to the front, ${fmtN(r.mass_kg * 9.81 * r.cg_height / r.wheelbase)} N per g. The ideal split loads both axles' tires equally; too far forward and the fronts lock (the car runs wide), too far back and the rears lock (it spins).`]; },
        draw(X) {
          const r = X.r, b = r.balance, md = r.max_decel, bias = X.cur("bias");
          const s1 = [{ pts: X.pts(b.decel_g, b.ideal_static), col: "#fff", w: 2, dash: [6, 5], label: "IDEAL, NO AERO" }, { pts: X.pts(b.decel_g, b.ideal_15), col: STU_COL.a, w: 2.6, label: "IDEAL 15 M/S" }, { pts: X.pts(b.decel_g, b.ideal_25), col: STU_COL.c, w: 2.6, label: "IDEAL 25 M/S", ldy: 16 }];
          if (b.hydraulic_share) s1.push({ pts: X.pts(b.decel_g, b.hydraulic_share), col: "#facc15", w: 2.6, label: "HYDRAULICS", lab: [0.3, b.hydraulic_share[6]], lalign: "left", ldx: 4 });
          s1.push({ pts: [[0, bias], [2, bias]], col: WS_C.orange, w: 3, label: "LAP BIAS", lab: [2, bias], ldy: 18 });
          X.chart(90, 70, 520, 520, s1, { xr: [0, 2], yr: [0.4, 0.9], xl: "DECELERATION [G]", yl: "FRONT SHARE OF THE BRAKE FORCE · ABOVE IDEAL: FRONTS LOCK FIRST", xfmt: (v) => fmtN(v, 1) });
          const C = X.chart(720, 70, 500, 520, ["10", "20", "30"].map((v, k) => ({ pts: X.pts(md.bias, md.by_speed[v].decel_g), col: STU_SERIES[k], w: 2.6, label: `${v} M/S` })), { xl: "BIAS (FRONT SHARE)", yl: "SHORTEST STOP: TIRE-LIMITED DECELERATION [G]", mark: bias, zero: false, xfmt: (v) => fmtN(100 * v) + " %" });
          X.dot(C, bias, stuLerp(bias, md.bias, md.by_speed["20"].decel_g), "#fff", "NOW");
          X.txt("LEFT OF EACH PEAK THE REARS LOCK FIRST; RIGHT OF IT THE FRONTS", 970, 668, { align: "center", font: STU_MONO(500, 11.5), col: WS_C.dim });
        } },
      { name: "A stop", foot: "100 → 0 KM/H AT THE TIRE LIMIT WITH THIS BIAS · LINE PRESSURES FROM THE TORQUE GAINS · ROTOR: LUMPED MASS, CONVECTION + RADIATION",
        head(X) { const s = X.r.stop; if (!s || s.error) return ["The stop could not be computed.", (s && s.error) || ""];
          return [`100 to 0 km/h in ${fmtN(s.time_s, 2)} s and ${fmtN(s.distance_m, 1)} m; the front rotors reach ${fmtN(Math.max(...s.T_front_C))} °C.`, `Aero load lets the car brake harder at speed; the deceleration falls as it slows. One stop puts ${fmtN(0.5 * X.r.mass_kg * 27.78 ** 2 / 1e3)} kJ into the brakes, most of it into the front rotors.`]; },
        draw(X, dt) {
          const s = X.r.stop; if (!s || s.error) { X.msg("No stop.", true); return; }
          const T = s.t[s.t.length - 1], tn = (X.st.t = X.st.play ? (X.st.t + dt * 0.5) % (T + 1) : X.st.t), t = Math.min(tn, T);
          const v = stuLerp(t, s.t, s.v), x = 40 + 560 * (1 - (v * v) / (s.v[0] ** 2));
          X.box(x, 280, 120, 44, "#12285a"); X.txt(`${fmtN(v * 3.6)} KM/H`, x + 60, 266, { align: "center", font: STU_MONO(700, 13), col: "#fff" });
          X.line([40, 340], [700, 340], "rgba(201,214,238,.5)", 2);
          const pf = stuLerp(t, s.t, s.p_front_bar), Tf = stuLerp(t, s.t, s.T_front_C);
          X.tag(`${fmtN(stuLerp(t, s.t, s.decel_g), 2)} G · ${fmtN(pf, 1)} BAR · ROTOR ${fmtN(Tf)} °C · ${(s.limit[Math.max(0, s.t.findIndex((x) => x >= t))] || "").toUpperCase()}${s.limit.length ? " LIMITS" : ""}`, 40, 220, WS_C.orange);
          X.chart(90, 420, 560, 200, [{ pts: X.pts(s.t, s.decel_g), col: WS_C.orange, w: 2.6, label: "DECEL [G]" }], { xl: "TIME [S]", yl: "DECELERATION [G]", mark: t, xfmt: (q) => fmtN(q, 1) });
          X.chart(760, 70, 460, 230, [{ pts: X.pts(s.t, s.p_front_bar), col: STU_COL.a, w: 2.6, label: "FRONT LINE" }, { pts: X.pts(s.t, s.p_rear_bar), col: STU_COL.c, w: 2.6, label: "REAR LINE", ldy: 16 }], { xl: "TIME [S]", yl: "LINE PRESSURE [BAR]", mark: t, xfmt: (q) => fmtN(q, 1) });
          X.chart(760, 390, 460, 230, [{ pts: X.pts(s.t, s.T_front_C), col: STU_COL.a, w: 2.6, label: "FRONT ROTOR" }, { pts: X.pts(s.t, s.T_rear_C), col: STU_COL.c, w: 2.6, label: s.rear_rotor_assumed ? "REAR (= FRONT ROTOR)" : "REAR ROTOR", ldy: 16 }], { xl: "TIME [S]", yl: "ROTOR TEMPERATURE [°C]", mark: t, zero: false, xfmt: (q) => fmtN(q, 1) });
        } },
      { name: "Repeated stops", foot: "100 → 30 KM/H AT 1.4 G, BACK UP AT 0.6 G, TWELVE TIMES · THE PEAKS LEVEL OFF WHERE COOLING PER CYCLE MATCHES THE HEAT",
        head(X) { const q = X.r.repeated; if (!q || q.error) return ["Repeated stops could not be computed.", (q && q.error) || ""];
          return [`Twelve hard stops take the front rotors to ${fmtN(q.peak_front_C[q.peak_front_C.length - 1])} °C.`, "A fade check: each stop adds heat faster than the air takes it away between stops. Pad compounds have a working window; past it the friction falls and the pedal goes long."]; },
        draw(X) {
          const q = X.r.repeated; if (!q || q.error) { X.msg("No data.", true); return; }
          X.chart(90, 70, 700, 520, [{ pts: X.pts(q.t, q.T_front_C), col: STU_COL.a, w: 2, label: "FRONT" }, { pts: X.pts(q.t, q.T_rear_C), col: STU_COL.c, w: 2, label: "REAR", ldy: 16 }], { xl: "TIME [S]", yl: "ROTOR TEMPERATURE [°C]", zero: false });
          X.chart(880, 70, 340, 520, [{ pts: q.peak_front_C.map((v, k) => [k + 1, v]), col: STU_COL.a, w: 2.6, label: "FRONT PEAK" }, { pts: q.peak_rear_C.map((v, k) => [k + 1, v]), col: STU_COL.c, w: 2.6, label: "REAR PEAK", ldy: 16 }], { xl: "STOP", yl: "PEAK PER STOP [°C]", zero: false });
        } },
      { name: "Around a lap", needs: "lap", foot: "ROTOR TEMPERATURE FROM THE LAP'S BRAKING FORCE · ENDURANCE: EVERY LAP, DRIVER CHANGE INCLUDED",
        head(X) { const R_ = X.lapRun(X.st.event), d = R_ && R_.subsystems && R_.subsystems["brake_temps_" + X.st.event]; if (!d) return [`Driving the ${X.st.event}…`, ""];
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)}: front rotors peak at ${fmtN(d.peak_front_C)} °C, rears at ${fmtN(d.peak_rear_C)} °C.`, `${fmtN(d.energy_front_kJ_per_lap)} kJ per lap into each front brake and ${fmtN(d.energy_rear_kJ_per_lap)} kJ into each rear, at up to ${fmtN(d.peak_power_front_kW)} kW per front corner.`]; },
        draw(X, dt) {
          const R_ = X.lapRun(X.st.event), d = R_.subsystems && R_.subsystems["brake_temps_" + X.st.event], L = X.lap(X.st.event);
          if (L && X.st.event !== "endurance") { const c = L.channels, P = X.playS(L, dt); X.trackMap(L, 50, 70, 380, 330, c.ax.map((a) => -a), P.s, { lo: 0, legend: "COLOUR: DECELERATION (RED: HARD BRAKING)" });
            X.chart(500, 70, 720, 200, [{ pts: X.pts(c.s, c.ax.map((a) => a / 9.81)), col: WS_C.orange, w: 1.8 }], { xr: [0, c.s[c.s.length - 1]], xl: "DISTANCE [M]", yl: "LONGITUDINAL ACCELERATION [G]", mark: P.s, zero: false }); }
          if (!d || d.error) { X.msg("No rotor temperatures for this run.", true); return; }
          X.chart(X.st.event === "endurance" ? 90 : 500, X.st.event === "endurance" ? 70 : 350, X.st.event === "endurance" ? 1130 : 720, X.st.event === "endurance" ? 540 : 270,
            [{ pts: X.pts(d.t, d.T_front_C), col: STU_COL.a, w: 1.8, label: "FRONT" }, { pts: X.pts(d.t, d.T_rear_C), col: STU_COL.c, w: 1.8, label: d.rear_rotor_assumed_equal_to_front ? "REAR (= FRONT ROTOR)" : "REAR", ldy: 16 }], { xl: "TIME [S]", yl: "ROTOR TEMPERATURE [°C]", zero: false });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH BIAS A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep; if (!W_) return ["Setup: step the brake bias.", "Acceleration, skidpad and autocross for each bias, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best bias: ${pct(b.value)} front, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${pct(x.value)}: ${fmtN(x.autocross, 3)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => pct(v)); } },
    ],
  });
}
