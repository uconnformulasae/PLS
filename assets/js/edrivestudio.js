/* E-drive studio (drivetrain layout: one motor through the chain and differential, two rear hub motors, or four hub
   motors; the Layout chapter compares the three on this car and every other chapter shows the layout in use).
   The CT-17 EV's motor, inverter and single reduction (fsae_ev: motor torque envelope against the pack
   voltage, the motor + inverter efficiency map, the chain reduction). Torque and power against speed at three states of
   charge, the efficiency map with where a lap actually runs, the pull each ratio gives against the road load, the motor
   around a lap, and the ratio, torque-limit and regen options. Model data: bridge edrive_studio. Built on studiokit.js. */
"use strict";
{
  const nm = (v) => `${fmtN(v)} N·m`;
  const LAY = { single: "1 motor + diff", rear_hub: "2 rear hub motors", awd_hub: "4 hub motors" };
  const hubOf = (X) => !!(X.r && X.r.hub), rk = (X) => (hubOf(X) ? "hratio" : "ratio"), gk = (X) => (hubOf(X) ? "hrT" : "rT");
  studio({
    page: "powertrain", id: "edrivestudio", title: "E-drive studio", short: "e-drive", car: "ev",
    sub: "The CT-17 EV's motor, inverter and chain reduction, and the hub-motor layouts it could move to (two rear or four hub motors): what each layout changes, the torque and power a motor can make at each speed as the pack voltage falls, how efficient it is where the car actually drives it, the pull each reduction ratio gives, the motor through a lap, and the layout, ratio, torque limit and regen options. Change them and put them into the car.",
    fn: "edrive_studio",
    keys: { lay: "ev:drivetrain.layout", hratio: "ev:hub.ratio", hrT: "ev:hub.regen_max_torque", tv: "ev:hub.torque_vectoring", fs: "ev:hub.front_torque_share",
      ratio: "ev:drivetrain.ratio", tl: "ev:strategy.torque_limit", pl: "ev:strategy.power_limit", rT: "ev:regen.max_torque", ron: "ev:regen.enabled" },
    labels: { lay: "drivetrain layout", hratio: "hub reduction ratio", hrT: "regen torque per motor", tv: "torque vectoring", fs: "front torque share",
      ratio: "reduction ratio", tl: "torque limit", rT: "regen torque", pl: "power limit" },
    back: "Back to the car's e-drive", unchanged: "Nothing changed from the car's e-drive.",
    tag: (X) => (hubOf(X) ? `EV · ${X.r.motors} HUB MOTORS + INVERTERS + PLANETARIES` : "CT-17 EV · MOTOR + INVERTER + REDUCTION"),
    view: (X) => `${(LAY[X.r.layout] || "").toUpperCase()} · RATIO ${fmtN(X.r.ratio, 2)} · ${X.cur("tl") ? `LIMIT ${nm(X.cur("tl"))}` : "NO TORQUE LIMIT"} · REGEN ${X.cur("ron") === false ? "OFF" : nm(X.r.regen.max_torque)}`,
    events: ["autocross", "endurance"],
    /* the 3-D model is built for one layout: a new layout builds it again (studios.js) */
    afterSolve(X) { if (X.ui.lay3d !== X.r.layout) { const first = X.ui.lay3d == null; X.ui.lay3d = X.r.layout; if (!first || X.r.layout !== "single") document.dispatchEvent(new CustomEvent("studio:rebuild3d", { detail: "edrivestudio" })); } return false; },
    fmt: (X, k, v) => (k === "lay" ? LAY[v] || String(v) : k === "ratio" || k === "hratio" ? `${fmtN(v, 2)} : 1` : k === "pl" ? `${fmtN(v / 1000)} kW`
      : k === "tv" ? `${fmtN(100 * v)} %` : k === "fs" ? (v == null ? "by axle load" : `${fmtN(100 * v)} % front`) : v == null ? "none" : nm(v)),
    sweep: { by: [["lay", "Drivetrain layout"], ["ratio", "Reduction ratio (1 motor)"], ["hratio", "Hub reduction ratio"], ["tl", "Torque limit"], ["rT", "Regen torque (1 motor)"], ["hrT", "Regen torque (hub)"], ["tv", "Torque vectoring (hub)"], ["fs", "Front torque share (4 hub)"]],
      values: (X, k) => { const o = X.r.options; return { lay: o.layout, ratio: hubOf(X) ? [3.0, 3.25, 3.5, 3.75, 4.0, 4.25] : o.ratio, hratio: hubOf(X) ? o.ratio : [11, 12, 13, 14, 15, 16], tl: o.torque_limit,
        rT: hubOf(X) ? [0, 40, 60, 80, 100, 120] : o.regen_torque, hrT: hubOf(X) ? o.regen_torque : [0, 5, 10, 15, 21], tv: o.torque_vectoring, fs: o.front_torque_share }[k]; } },
    controls(X) {
      const o = X.r.options, hub = hubOf(X), ratio = X.r.ratio, lay = X.r.layout;
      const hubRows = hub ? [el("h4", {}, "Torque controller"),
        stuRow("Left / right", stuSel("Torque vectoring", stuOpts(o.torque_vectoring, X.cur("tv"), (v) => (v === 0 ? "equal torque" : v === 1 ? "by wheel load" : `${fmtN(100 * v)} % by load`)), X.cur("tv"), (v) => X.set("tv", v))),
        ...(X.r.front_motors ? [stuRow("Front share", stuSel("Front torque share", stuOpts(o.front_torque_share, X.cur("fs"), (v) => (v == null ? "by axle load" : `${fmtN(100 * v)} %`)), X.cur("fs"), (v) => X.set("fs", v)))] : []),
        el("p", { class: "stu-note" }, "Each wheel has its own motor, so the controller places the torque. By wheel load: the loaded outside wheel drives harder, which also turns the car in.")] : [];
      return [el("h4", {}, "Drivetrain layout"),
        stuRow("Layout", stuSel("Drivetrain layout", o.layout.map((v) => [v, LAY[v] || v]), lay, (v) => X.set("lay", v)), `${X.r.motors} motor${X.r.motors > 1 ? "s" : ""}`),
        el("p", { class: "stu-note" }, hub ? "Hub motors: a motor, inverter and planetary at each driven wheel; no chain, no differential. The hub motor's numbers are placeholders until a motor is chosen." : "One motor through the chain and the differential (the car as built). Pick a hub layout to study the change."),
        ...hubRows,
        el("h4", {}, "Reduction"),
        stuRow("Ratio", stuSel("Reduction ratio", stuOpts(o.ratio, ratio, (v) => `${fmtN(v, 2)} : 1`), ratio, (v) => X.set(rk(X), v)), `${fmtN(X.r.motor.max_rpm)} rpm = ${fmtN(X.r.motor.max_rpm * Math.PI / 30 / ratio * X.r.tire_radius * 3.6)} km/h`),
        el("p", { class: "stu-note" }, "A taller ratio (bigger number): more pull at the tires, a lower top speed at the motor's speed limit."),
        el("h4", {}, "Limits"),
        stuRow("Torque limit", stuSel("Torque limit", stuOpts(o.torque_limit, X.cur("tl"), (v) => (v == null ? "none (motor peak)" : nm(v))), X.cur("tl"), (v) => X.set("tl", v))),
        stuRow("Power limit", stuSel("Power limit", [[null, "rules (80 kW)"], [60000, "60 kW"], [70000, "70 kW"], [80000, "80 kW"]], X.cur("pl"), (v) => X.set("pl", v))),
        el("h4", {}, "Regen"),
        stuRow("Regen", stuSel("Regen", [[true, "on"], [false, "off"]], X.cur("ron"), (v) => X.set("ron", v))),
        stuRow(hub ? "Regen / motor" : "Regen torque", stuSel("Regen torque", stuOpts(o.regen_torque, X.r.regen.max_torque, nm), X.r.regen.max_torque, (v) => X.set(gk(X), v)))];
    },
    outputs(X) {
      const r = X.r, m = r.motor, inv = r.inverter, tr = r.traction.find((t) => Math.abs(t.ratio - r.ratio) < 1e-6) || r.traction[0];
      return [el("h4", {}, "Layout"), stuKv("Drivetrain", LAY[r.layout] || r.layout), stuKv("Car with driver", `${fmtN(r.mass_kg, 1)} kg`),
        el("h4", {}, r.hub ? `Motor (one of ${r.motors})` : "Motor"), stuKv("Model", m.name), stuKv("Peak / continuous torque", `${nm(m.peak_torque)} / ${nm(m.continuous_torque)}`),
        stuKv("Peak power", `${fmtN(m.peak_power / 1000)} kW`), stuKv("Speed limit", `${fmtN(m.max_rpm)} rpm`),
        stuKv("Derates", `${fmtN(m.derate_start_temp)} → ${fmtN(m.derate_end_temp)} °C`),
        el("h4", {}, r.hub ? "Inverter (one per motor)" : "Inverter"), stuKv("Model", inv.name), stuKv("Phase / DC current", `${fmtN(inv.max_phase_current)} / ${fmtN(inv.max_dc_current)} A`),
        el("h4", {}, "At the tires"), stuKv("Ratio", `${fmtN(r.ratio, 2)} : 1 · ${fmtN(100 * r.efficiency)} %`), stuKv("Top speed (motor limit)", `${fmtN(tr.v_top_kph)} km/h`),
        stuKv("Power limit", `${fmtN(r.power_limit_kW)} kW`),
        stuKv("Regen", r.regen.enabled ? `${nm(r.regen.max_torque)}, ${fmtN(r.regen.max_power_kW)} kW` : "off")];
    },
    steps: [
      { name: "Layout", foot: "FORCE AT THE TIRES FROM ALL MOTORS TOGETHER, INSIDE THE ACCUMULATOR'S LIMITS, FOR EACH LAYOUT ON THIS CAR · ORANGE: THE LAYOUT IN USE · HUB MOTOR VALUES ARE PLACEHOLDERS",
        head(X) { const r = X.r, L = r.layouts, c = L.find((q) => q.layout === r.layout) || L[0], b = L[0];
          const dm = c.mass_kg - b.mass_kg;
          return [`${LAY[c.layout]}: ${fmtN(c.peak_force_N)} N at the tires, ${fmtN(c["driven_weight_%"])} % of the weight on driven wheels, ${fmtN(c.mass_kg, 1)} kg with driver${c.layout === "single" ? "" : ` (${dm >= 0 ? "+" : ""}${fmtN(dm, 1)} kg against one motor)`}.`,
            c.layout === "single" ? "One motor, chain and differential: only the rear tires put the power down and only the rear axle regenerates. Choose a hub layout on the right to see what it changes; the Setup chapter runs the events for all three."
              : `No chain or differential: ${fmtN(c.unsprung_rear_kg, 1)} kg unsprung at each rear corner${c.front_motors ? `, ${fmtN(c.unsprung_front_kg, 1)} kg at each front` : ""}. ${c.front_motors ? "All four tires drive and regenerate, so the launch is no longer limited by the rear tires alone and the front axle's braking energy can be recovered." : "Two small motors give less pull than the single motor unless the ratio or the motor grows; the wheels are driven independently, so the torque can be vectored."}`]; },
        draw(X) {
          const r = X.r, L = r.layouts, kph = r.v.map((v) => v * 3.6), cols = [STU_COL.c, STU_COL.a, STU_COL.d];
          const s = L.map((q, k) => ({ pts: X.pts(kph, q.force), col: q.layout === r.layout ? WS_C.orange : cols[k % 3], w: q.layout === r.layout ? 3.6 : 2.2 }));
          s.push({ pts: X.pts(kph, r.resistance), col: "rgba(255,255,255,.6)", w: 2, dash: [6, 5], label: "DRAG + ROLLING" });
          X.chart(90, 70, 640, 330, s, { xl: "ROAD SPEED [KM/H]", yl: "TRACTIVE FORCE, ALL MOTORS [N]" });
          /* plan view of each layout: wheels, motors, what is driven */
          L.forEach((q, k) => {
            const x0 = 810 + k * 150, y0 = 80, w = 96, h = 190, on = q.layout === r.layout, col = on ? WS_C.orange : "rgba(201,214,238,.75)";
            X.txt((LAY[q.layout] || q.layout).toUpperCase(), x0 + w / 2, y0 - 12, { align: "center", font: STU_MONO(600, 10.5), col: on ? WS_C.orange : cols[k % 3] });
            X.line([x0 + w / 2, y0 + 14], [x0 + w / 2, y0 + h - 14], "rgba(201,214,238,.35)", 1);
            [[0, 0, q.front_motors], [1, 0, q.front_motors], [0, 1, q.rear_motors], [1, 1, q.rear_motors]].forEach(([sx, sy, n]) => {
              const wx = x0 + sx * w - 9, wy = y0 + sy * (h - 44);
              X.c2.fillStyle = n ? col : "rgba(201,214,238,.28)"; X.c2.fillRect(wx, wy, 18, 44);
              if (n === 2) { X.c2.fillStyle = "#fff"; X.c2.beginPath(); X.c2.arc(wx + 9 + (sx ? -17 : 17), wy + 22, 7, 0, 7); X.c2.fill(); }
            });
            X.line([x0 + 9, y0 + 22], [x0 + w - 9, y0 + 22], "rgba(201,214,238,.35)", 1);
            if (q.layout === "single") { X.line([x0 + 9, y0 + h - 22], [x0 + w - 9, y0 + h - 22], col, 2); X.c2.fillStyle = "#fff"; X.c2.fillRect(x0 + w / 2 - 12, y0 + h - 62, 24, 22); X.line([x0 + w / 2, y0 + h - 40], [x0 + w / 2, y0 + h - 22], col, 2); }
            else X.line([x0 + 9, y0 + h - 22], [x0 + w - 9, y0 + h - 22], "rgba(201,214,238,.35)", 1);
          });
          X.txt("WHITE: MOTORS · FILLED: DRIVEN WHEELS · NAME COLOR = ITS CURVE", 790, 300, { font: STU_MONO(500, 10.5), col: WS_C.dim });
          const rows = [["MASS WITH DRIVER", (q) => `${fmtN(q.mass_kg, 1)} kg`], ["FRONT WEIGHT", (q) => `${fmtN(q["front_weight_%"], 1)} %`], ["WEIGHT ON DRIVEN WHEELS", (q) => `${fmtN(q["driven_weight_%"])} %`],
            ["UNSPRUNG, FRONT / REAR CORNER", (q) => `${fmtN(q.unsprung_front_kg, 1)} / ${fmtN(q.unsprung_rear_kg, 1)} kg`], ["MOTOR PEAK TORQUE × RATIO", (q) => `${fmtN(q.motor_peak_torque)} N·m × ${fmtN(q.ratio, 2)}`],
            ["PEAK FORCE AT THE TIRES", (q) => `${fmtN(q.peak_force_N)} N`], ["PEAK ACCUMULATOR POWER", (q) => `${fmtN(q.peak_power_kW, 1)} kW`], ["TOP SPEED", (q) => `${fmtN(q.v_top_kph)} km/h`], ["MOST REGEN FORCE (60 % CHARGE)", (q) => `${fmtN(q.regen_force_N)} N`]];
          const ty = 478, cx = [430, 700, 900, 1100];
          L.forEach((q, k) => X.txt((LAY[q.layout] || q.layout).toUpperCase(), cx[k + 1], ty, { align: "center", font: STU_MONO(700, 11.5), col: q.layout === r.layout ? WS_C.orange : "#fff" }));
          rows.forEach(([n, f], j) => { X.txt(n, 90, ty + 22 + 17 * j, { font: STU_MONO(500, 11), col: WS_C.dim }); L.forEach((q, k) => X.txt(f(q), cx[k + 1], ty + 22 + 17 * j, { align: "center", font: STU_MONO(600, 11.5), col: q.layout === r.layout ? WS_C.orange : "#fff" })); });
        } },
      { name: "Envelope", foot: "MOTOR TORQUE LIMIT AGAINST SPEED AT THE PACK'S OPEN-CIRCUIT VOLTAGE · FIELD WEAKENING STARTS EARLIER AS THE VOLTAGE FALLS · DASHED: INVERTER CURRENT LIMIT",
        head(X) { const r = X.r, e = r.envelope, ks = Object.keys(e).sort().reverse(), full = e[ks[0]], low = e[ks[ks.length - 1]];
          const pk = (s) => Math.max(...s.power_kW);
          return [`${r.hub ? `One of ${r.motors} hub motors: ` : ""}${nm(r.motor.peak_torque)} up to the corner; ${fmtN(pk(full))} kW peak at full charge, ${fmtN(pk(low))} kW at ${fmtN(100 * low.soc)} % charge.`, `The pack sags from ${fmtN(full.vdc)} V to ${fmtN(low.vdc)} V as it empties, and a lower DC voltage means the motor runs out of voltage at a lower speed.${Math.abs(pk(full) - pk(low)) < 0.5 ? ` With this motor the ${fmtN(r.motor.peak_power / 1000)} kW power limit arrives first, so the three curves sit on top of each other.` : ""} The rules cap the accumulator at ${fmtN(r.power_limit_kW)} kW anyway.`]; },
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
      { name: "Gearing", foot: "FORCE AT THE TIRES FOR EACH REDUCTION RATIO AT FULL CHARGE (ALL MOTORS: TORQUE × RATIO × EFFICIENCY / TIRE RADIUS, CAPPED BY THE POWER LIMIT) · GRAY: DRAG + ROLLING",
        head(X) { const r = X.r, t = r.traction, cur = t.find((q) => Math.abs(q.ratio - r.ratio) < 1e-6) || t[0];
          return [`At ${fmtN(r.ratio, 2)} : 1 the motor reaches its ${fmtN(r.motor.max_rpm)} rpm limit at ${fmtN(cur.v_top_kph)} km/h; launch pull ${fmtN(cur.force[0])} N.`, r.front_motors ? "With all four tires driving, the launch can use far more force than a rear-drive car before the tires spin, so the ratio is a trade between that pull and the top speed at the motors' speed limit." : "Below about 2000 N the rear tires spin anyway on most surfaces, so past a point a taller ratio only buys a lower top speed. Autocross rarely sees more than 100 km/h."]; },
        draw(X) {
          const r = X.r, kph = r.v.map((v) => v * 3.6);
          const s = r.traction.map((t, k) => ({ pts: X.pts(kph, t.force), col: Math.abs(t.ratio - r.ratio) < 1e-6 ? WS_C.orange : STU_SERIES[(k + 1) % STU_SERIES.length], w: Math.abs(t.ratio - r.ratio) < 1e-6 ? 3.6 : 2, label: `${fmtN(t.ratio, 2)}`, ldy: 14 * (k % 3) }));
          s.push({ pts: X.pts(kph, r.resistance), col: "rgba(255,255,255,.6)", w: 2, dash: [6, 5], label: "DRAG + ROLLING" });
          X.chart(90, 70, 1130, 540, s, { xl: "ROAD SPEED [KM/H]", yl: "TRACTIVE FORCE AT THE TIRES [N]" });
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S MOTOR SPEED, TORQUE (NEGATIVE = REGEN; HUB MOTORS: THE MOTOR WORKING HARDEST) AND TEMPERATURE · DOT: WHERE THE CAR IS · MAP COLOR: MOTOR TORQUE",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event}…`, ""]; const sm = L.summary || {};
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)}: ${fmtN(sm.lap_time_s, 3)} s, ${fmtN(sm.energy_kWh, 3)} kWh out of the pack, ${fmtN(sm.regen_kWh, 3)} kWh back from regen.`, `Peak ${nm(sm.peak_motor_torque_Nm)}, ${fmtN(sm.max_motor_rpm)} rpm, ${fmtN(sm.peak_power_kW)} kW; the motor ends the lap at ${fmtN(sm.motor_temp_end_C)} °C. Limited by traction ${fmtN(sm["time_traction_%"])} %, torque ${fmtN(sm["time_torque_%"])} %, power ${fmtN(sm["time_power_%"])} % of the lap.`]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P = X.playS(L, dt), S_ = c.s[c.s.length - 1], tq = X.r.hub ? c.motor_torque : c.motor_torque.map((t, k) => t - (c.F_regen ? (c.F_regen[k] || 0) * X.r.tire_radius / X.r.ratio : 0));
          X.trackMap(L, 50, 70, 380, 330, tq, P.s, { lo: -X.r.regen.max_torque, hi: X.r.motor.peak_torque, legend: "COLOR: MOTOR TORQUE (BLUE REGEN → RED FULL)" });
          X.chart(500, 70, 720, 170, [{ pts: X.pts(c.s, c.motor_rpm), col: STU_COL.a, w: 1.8 }], { xr: [0, S_], yl: "MOTOR [RPM]", mark: P.s });
          X.chart(500, 290, 720, 170, [{ pts: X.pts(c.s, tq), col: WS_C.orange, w: 1.8 }], { xr: [0, S_], yl: "TORQUE [N·M]", mark: P.s, zero: true });
          X.chart(500, 510, 720, 110, [{ pts: X.pts(c.s, c.motor_temp_C), col: "#ff8a8a", w: 2 }], { xr: [0, S_], yl: "MOTOR [°C]", xl: "DISTANCE [M]", mark: P.s, zero: false });
          const sm = L.summary || {}, lim = [["TRACTION", "time_traction_%"], ["TORQUE", "time_torque_%"], ["POWER", "time_power_%"], ["VOLTAGE", "time_voltage_%"], ["BATTERY", "time_battery_%"], ["CORNERING", "time_cornering_%"], ["BRAKING", "time_braking_%"], ["COAST", "time_coast_%"]];
          X.bars(50, 450, 400, lim.map(([n, k], i) => ({ label: n, parts: [{ v: sm[k] || 0, col: STU_SERIES[i % STU_SERIES.length] }], value: `${fmtN(sm[k] || 0)} %` })), { lw: 110, rh: 20, max: 100 });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Setup: step the layout, the ratio, the torque limit, the regen torque or the torque controller.", "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.acceleration, 3)} / ${fmtN(x.autocross, 3)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
}
