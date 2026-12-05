/* E-drive studio: the CT-17 EV's motor, inverter and single reduction (fsae_ev: motor torque envelope against the pack
   voltage, the motor + inverter efficiency map, the chain reduction). Torque and power against speed at three states of
   charge, the efficiency map with where a lap actually runs, the pull each ratio gives against the road load, the motor
   around a lap, and the ratio, torque-limit and regen options. Model data: bridge edrive_studio. Built on studiokit.js. */
"use strict";
{
  const nm = (v) => `${fmtN(v)} N·m`;
  studio({
    page: "powertrain", id: "edrivestudio", title: "E-drive studio", short: "e-drive", car: "ev",
    sub: "The CT-17 EV's motor, inverter and chain reduction: the torque and power the motor can make at each speed as the pack voltage falls, how efficient it is where the car actually drives it, the pull each reduction ratio gives, the motor through a lap, and the ratio, torque limit and regen options. Change them and put them into the car.",
    fn: "edrive_studio",
    keys: { ratio: "ev:drivetrain.ratio", tl: "ev:strategy.torque_limit", pl: "ev:strategy.power_limit", rT: "ev:regen.max_torque", ron: "ev:regen.enabled" },
    labels: { ratio: "reduction ratio", tl: "torque limit", rT: "regen torque", pl: "power limit" },
    back: "Back to the car's e-drive", unchanged: "Nothing changed from the car's e-drive.",
    tag: () => "CT-17 EV · MOTOR + INVERTER + REDUCTION",
    view: (X) => `RATIO ${fmtN(X.cur("ratio") ?? X.r.ratio, 2)} · ${X.cur("tl") ? `LIMIT ${nm(X.cur("tl"))}` : "NO TORQUE LIMIT"} · REGEN ${X.cur("ron") === false ? "OFF" : nm(X.cur("rT"))}`,
    events: ["autocross", "endurance"],
    fmt: (X, k, v) => (k === "ratio" ? `${fmtN(v, 2)} : 1` : k === "pl" ? `${fmtN(v / 1000)} kW` : v == null ? "none" : nm(v)),
    sweep: { by: [["ratio", "Reduction ratio"], ["tl", "Torque limit"], ["rT", "Regen torque"]],
      values: (X, k) => ({ ratio: X.r.options.ratio, tl: X.r.options.torque_limit, rT: X.r.options.regen_torque }[k]) },
    controls(X) {
      const o = X.r.options, ratio = X.cur("ratio") ?? X.r.ratio;
      return [el("h4", {}, "Reduction"),
        stuRow("Ratio", stuSel("Reduction ratio", stuOpts(o.ratio, ratio, (v) => `${fmtN(v, 2)} : 1`), ratio, (v) => X.set("ratio", v)), `${fmtN(X.r.motor.max_rpm)} rpm = ${fmtN(X.r.motor.max_rpm * Math.PI / 30 / ratio * X.r.tire_radius * 3.6)} km/h`),
        el("p", { class: "stu-note" }, "A taller ratio (bigger number): more pull at the tires, a lower top speed at the motor's speed limit."),
        el("h4", {}, "Limits"),
        stuRow("Torque limit", stuSel("Torque limit", stuOpts(o.torque_limit, X.cur("tl"), (v) => (v == null ? "none (motor peak)" : nm(v))), X.cur("tl"), (v) => X.set("tl", v))),
        stuRow("Power limit", stuSel("Power limit", [[null, "rules (80 kW)"], [60000, "60 kW"], [70000, "70 kW"], [80000, "80 kW"]], X.cur("pl"), (v) => X.set("pl", v))),
        el("h4", {}, "Regen"),
        stuRow("Regen", stuSel("Regen", [[true, "on"], [false, "off"]], X.cur("ron"), (v) => X.set("ron", v))),
        stuRow("Regen torque", stuSel("Regen torque", stuOpts(o.regen_torque, X.cur("rT"), nm), X.cur("rT"), (v) => X.set("rT", v)))];
    },
    outputs(X) {
      const r = X.r, m = r.motor, inv = r.inverter, tr = r.traction.find((t) => Math.abs(t.ratio - r.ratio) < 1e-6) || r.traction[0];
      return [el("h4", {}, "Motor"), stuKv("Model", m.name), stuKv("Peak / continuous torque", `${nm(m.peak_torque)} / ${nm(m.continuous_torque)}`),
        stuKv("Peak power", `${fmtN(m.peak_power / 1000)} kW`), stuKv("Speed limit", `${fmtN(m.max_rpm)} rpm`),
        stuKv("Derates", `${fmtN(m.derate_start_temp)} → ${fmtN(m.derate_end_temp)} °C`),
        el("h4", {}, "Inverter"), stuKv("Model", inv.name), stuKv("Phase / DC current", `${fmtN(inv.max_phase_current)} / ${fmtN(inv.max_dc_current)} A`),
        el("h4", {}, "At the tires"), stuKv("Ratio", `${fmtN(r.ratio, 2)} : 1 · ${fmtN(100 * r.efficiency)} %`), stuKv("Top speed (motor limit)", `${fmtN(tr.v_top_kph)} km/h`),
        stuKv("Power limit", `${fmtN(r.power_limit_kW)} kW`),
        stuKv("Regen", r.regen.enabled ? `${nm(r.regen.max_torque)}, ${fmtN(r.regen.max_power_kW)} kW` : "off")];
    },
    steps: [
      { name: "Envelope", foot: "MOTOR TORQUE LIMIT AGAINST SPEED AT THE PACK'S OPEN-CIRCUIT VOLTAGE · FIELD WEAKENING STARTS EARLIER AS THE VOLTAGE FALLS · DASHED: INVERTER CURRENT LIMIT",
        head(X) { const r = X.r, e = r.envelope, ks = Object.keys(e).sort().reverse(), full = e[ks[0]], low = e[ks[ks.length - 1]];
          const pk = (s) => Math.max(...s.power_kW);
          return [`${nm(r.motor.peak_torque)} up to the corner; ${fmtN(pk(full))} kW peak at full charge, ${fmtN(pk(low))} kW at ${fmtN(100 * low.soc)} % charge.`, `The pack sags from ${fmtN(full.vdc)} V to ${fmtN(low.vdc)} V as it empties, and a lower DC voltage means the motor runs out of voltage at a lower speed.${Math.abs(pk(full) - pk(low)) < 0.5 ? ` With this motor the ${fmtN(r.motor.peak_power / 1000)} kW power limit arrives first, so the three curves sit on top of each other.` : ""} The rules cap the accumulator at ${fmtN(r.power_limit_kW)} kW anyway.`]; },
        draw(X) {
          const r = X.r, e = r.envelope, ks = Object.keys(e).sort().reverse(), cols = [WS_C.orange, STU_COL.a, STU_COL.d];
          const ts = ks.map((k, i) => ({ pts: X.pts(r.rpm, e[k].torque), col: cols[i % 3], w: 3, label: `${fmtN(100 * e[k].soc)} % · ${fmtN(e[k].vdc)} V`, ldy: 16 * i }));
          ts.push({ pts: [[0, r.inverter_torque], [r.motor.max_rpm, r.inverter_torque]], col: "rgba(255,255,255,.55)", w: 1.6, dash: [6, 5], label: "INVERTER" });
          X.chart(90, 70, 540, 540, ts, { xl: "MOTOR [RPM]", yl: "TORQUE [N·M]", xr: [0, r.motor.max_rpm] });
          const ps = ks.map((k, i) => ({ pts: X.pts(r.rpm, e[k].power_kW), col: cols[i % 3], w: 3, label: `${fmtN(100 * e[k].soc)} %`, ldy: 16 * i }));
          X.chart(720, 70, 500, 540, ps, { xl: "MOTOR [RPM]", yl: "SHAFT POWER [KW]", xr: [0, r.motor.max_rpm], hlines: [{ y: r.power_limit_kW, col: "#ff8a8a", label: `RULES ${fmtN(r.power_limit_kW)} KW` }] });
        } },
      { name: "Efficiency", needs: "lap", foot: "MOTOR + INVERTER EFFICIENCY OVER SPEED AND TORQUE (BRIGHTER = BETTER) · DOTS: WHERE THE LAP RUNS THE MOTOR · WHITE LINE: TORQUE LIMIT AT FULL CHARGE",
        head(X) { const L = X.lap(X.st.event), em = X.r.efficiency_map, best = Math.max(...em.eta.flat());
          if (!L) return [`Best efficiency ${fmtN(best, 1)} %. Driving the ${X.st.event}…`, ""];
          const c = L.channels, d = c.motor_efficiency.filter((x, k) => c.motor_torque[k] > 5 && x != null), avg = d.reduce((a, b) => a + b, 0) / Math.max(1, d.length);
          const e1 = avg > 1.5 ? avg : 100 * avg;
          return [`Best ${fmtN(best, 1)} % on the map; under drive on the ${X.st.event} the motor averages ${fmtN(e1, 1)} %.`, "Low torque at low speed is the worst corner of the map: the fixed inverter losses are a big share of a small power. The ratio moves the cloud of dots left or right."]; },
        draw(X) {
          const em = X.r.efficiency_map, x0 = 110, y0 = 80, w = 760, h = 500, nR = em.rpm.length, nT = em.torque.length;
          const rmax = em.rpm[nR - 1], tmax = em.torque[nT - 1], all = em.eta.flat().filter((v) => v > 0), lo = Math.max(50, Math.min(...all)), hi = Math.max(...all);
          const px = (rpm) => x0 + (w * rpm) / rmax, py = (t) => y0 + h - (h * t) / tmax;
          for (let i = 0; i < nT; i++) for (let j = 0; j < nR; j++) {
            const v = em.eta[i][j]; if (!(v > 0)) continue; const f = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
            X.c2.fillStyle = `rgba(${Math.round(30 + 208 * f)},${Math.round(60 + 60 * f)},${Math.round(140 - 110 * f)},${0.35 + 0.6 * f})`;
            X.c2.fillRect(px(j ? (em.rpm[j - 1] + em.rpm[j]) / 2 : 0), py(i < nT - 1 ? (em.torque[i] + em.torque[i + 1]) / 2 : tmax), w / nR + 1, h / nT + 1);
          }
          const full = X.r.envelope[Object.keys(X.r.envelope).sort().reverse()[0]];
          X.c2.strokeStyle = "#fff"; X.c2.lineWidth = 2; X.c2.beginPath(); X.r.rpm.forEach((r_, k) => { const t = Math.min(full.torque[k], tmax); k ? X.c2.lineTo(px(r_), py(t)) : X.c2.moveTo(px(r_), py(t)); }); X.c2.stroke();
          X.line([x0, y0 + h], [x0 + w, y0 + h], "rgba(201,214,238,.5)", 1); X.line([x0, y0], [x0, y0 + h], "rgba(201,214,238,.5)", 1);
          for (let k = 0; k <= 4; k++) { X.txt(fmtN((rmax * k) / 4), px((rmax * k) / 4), y0 + h + 20, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim }); X.txt(fmtN((tmax * k) / 4), x0 - 10, py((tmax * k) / 4) + 4, { align: "right", font: STU_MONO(500, 11), col: WS_C.dim }); }
          X.txt("MOTOR [RPM]", x0 + w / 2, y0 + h + 42, { align: "center", font: STU_MONO(500, 12), col: WS_C.dim }); X.txt("TORQUE [N·M]", x0, y0 - 14, { font: STU_MONO(500, 12), col: WS_C.dim });
          const L = X.lap(X.st.event);
          if (L) { const c = L.channels; X.c2.fillStyle = "rgba(255,255,255,.75)"; for (let k = 0; k < c.motor_rpm.length; k += 2) { if (!(c.motor_torque[k] > 0)) continue; X.c2.beginPath(); X.c2.arc(px(c.motor_rpm[k]), py(Math.min(c.motor_torque[k], tmax)), 2.4, 0, 7); X.c2.fill(); } }
          const lx = 930; X.txt("EFFICIENCY", lx, 100, { font: STU_MONO(600, 12), col: WS_C.dim });
          for (let k = 0; k <= 10; k++) { const f = k / 10; X.c2.fillStyle = `rgba(${Math.round(30 + 208 * f)},${Math.round(60 + 60 * f)},${Math.round(140 - 110 * f)},${0.35 + 0.6 * f})`; X.c2.fillRect(lx, 480 - k * 34, 34, 34); }
          X.txt(`${fmtN(hi, 1)} %`, lx + 46, 140, { font: STU_MONO(600, 12), col: "#fff" }); X.txt(`${fmtN(lo, 1)} %`, lx + 46, 506, { font: STU_MONO(600, 12), col: "#fff" });
          X.txt("DOTS: THE LAP", lx, 560, { font: STU_MONO(600, 12), col: "#fff" });
        } },
      { name: "Gearing", foot: "FORCE AT THE TIRES FOR EACH REDUCTION RATIO AT FULL CHARGE (MOTOR TORQUE × RATIO × EFFICIENCY / TIRE RADIUS, CAPPED BY THE POWER LIMIT) · GREY: DRAG + ROLLING",
        head(X) { const r = X.r, t = r.traction, cur = t.find((q) => Math.abs(q.ratio - r.ratio) < 1e-6) || t[0];
          return [`At ${fmtN(r.ratio, 2)} : 1 the motor reaches its ${fmtN(r.motor.max_rpm)} rpm limit at ${fmtN(cur.v_top_kph)} km/h; launch pull ${fmtN(cur.force[0])} N.`, "Below about 2000 N the rear tires spin anyway on most surfaces, so past a point a taller ratio only buys a lower top speed. Autocross rarely sees more than 100 km/h."]; },
        draw(X) {
          const r = X.r, kph = r.v.map((v) => v * 3.6);
          const s = r.traction.map((t, k) => ({ pts: X.pts(kph, t.force), col: Math.abs(t.ratio - r.ratio) < 1e-6 ? WS_C.orange : STU_SERIES[(k + 1) % STU_SERIES.length], w: Math.abs(t.ratio - r.ratio) < 1e-6 ? 3.6 : 2, label: `${fmtN(t.ratio, 2)}`, ldy: 14 * (k % 3) }));
          s.push({ pts: X.pts(kph, r.resistance), col: "rgba(255,255,255,.6)", w: 2, dash: [6, 5], label: "DRAG + ROLLING" });
          X.chart(90, 70, 1130, 540, s, { xl: "ROAD SPEED [KM/H]", yl: "TRACTIVE FORCE AT THE TIRES [N]" });
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S MOTOR SPEED, TORQUE (NEGATIVE = REGEN) AND TEMPERATURE · DOT: WHERE THE CAR IS · MAP COLOUR: MOTOR TORQUE",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event}…`, ""]; const sm = L.summary || {};
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)}: ${fmtN(sm.lap_time_s, 3)} s, ${fmtN(sm.energy_kWh, 3)} kWh out of the pack, ${fmtN(sm.regen_kWh, 3)} kWh back from regen.`, `Peak ${nm(sm.peak_motor_torque_Nm)}, ${fmtN(sm.max_motor_rpm)} rpm, ${fmtN(sm.peak_power_kW)} kW; the motor ends the lap at ${fmtN(sm.motor_temp_end_C)} °C. Limited by traction ${fmtN(sm["time_traction_%"])} %, torque ${fmtN(sm["time_torque_%"])} %, power ${fmtN(sm["time_power_%"])} % of the lap.`]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P = X.playS(L, dt), S_ = c.s[c.s.length - 1], tq = c.motor_torque.map((t, k) => t - (c.F_regen ? (c.F_regen[k] || 0) * X.r.tire_radius / X.r.ratio : 0));
          X.trackMap(L, 50, 70, 380, 330, tq, P.s, { lo: -X.r.regen.max_torque, hi: X.r.motor.peak_torque, legend: "COLOUR: MOTOR TORQUE (BLUE REGEN → RED FULL)" });
          X.chart(500, 70, 720, 170, [{ pts: X.pts(c.s, c.motor_rpm), col: STU_COL.a, w: 1.8 }], { xr: [0, S_], yl: "MOTOR [RPM]", mark: P.s });
          X.chart(500, 290, 720, 170, [{ pts: X.pts(c.s, tq), col: WS_C.orange, w: 1.8 }], { xr: [0, S_], yl: "TORQUE [N·M]", mark: P.s, zero: true });
          X.chart(500, 510, 720, 110, [{ pts: X.pts(c.s, c.motor_temp_C), col: "#ff8a8a", w: 2 }], { xr: [0, S_], yl: "MOTOR [°C]", xl: "DISTANCE [M]", mark: P.s, zero: false });
          const sm = L.summary || {}, lim = [["TRACTION", "time_traction_%"], ["TORQUE", "time_torque_%"], ["POWER", "time_power_%"], ["VOLTAGE", "time_voltage_%"], ["BATTERY", "time_battery_%"], ["CORNERING", "time_cornering_%"], ["BRAKING", "time_braking_%"], ["COAST", "time_coast_%"]];
          X.bars(50, 450, 400, lim.map(([n, k], i) => ({ label: n, parts: [{ v: sm[k] || 0, col: STU_SERIES[i % STU_SERIES.length] }], value: `${fmtN(sm[k] || 0)} %` })), { lw: 110, rh: 20, max: 100 });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Setup: step the ratio, the torque limit or the regen torque.", "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.acceleration, 3)} / ${fmtN(x.autocross, 3)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
}
