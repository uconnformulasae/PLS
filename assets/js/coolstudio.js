/* Cooling and fuel studio: the CT-17 IC's cooling circuit and fuel as the endurance run integrates them
   (fsae_pt.thermal.Thermal: crossflow radiator e-NTU, electric pump, thermostat, fan, oil-to-coolant cooler; fuel from
   the engine model's BSFC). Heat rejection against speed, the whole endurance's coolant and oil temperatures and fan,
   fuel lap by lap, and the radiator, duct, fan and fill options. Model data: bridge cool_studio. Built on studiokit.js. */
"use strict";
{
  const C_ = (v) => `${fmtN(v)} °C`, L_ = (v) => `${fmtN(v * 1000, 1)} L`;
  const endCol = (R_, n) => { const e = R_ && R_.endurance; if (!e) return null; const i = e.columns.indexOf(n); return i < 0 ? null : e.rows.map((r) => r[i]); };
  studio({
    page: "energy", id: "coolstudio", title: "Cooling and fuel studio", short: "cooling and fuel", car: "ic",
    sub: "The CT-17 IC's radiator, fan, pump, thermostat and oil cooler, and its fuel, as the endurance simulation runs them: how much heat the radiator throws away at each speed, the coolant and oil temperatures over the whole endurance, when the fan runs, the fuel used lap by lap, and the radiator, duct, fan and fill options. Change them and put them into the car.",
    fn: "cool_studio",
    keys: { duct: "pt:cooling.duct_ratio", core_w: "pt:cooling.core_width", core_h: "pt:cooling.core_height", fan_on: "pt:cooling.fan_on_temp", fan_off: "pt:cooling.fan_off_temp", pump: "pt:cooling.pump_flow", fill: "pt:fuel.start_fill" },
    labels: { duct: "duct ratio", core_w: "radiator core width", fan_on: "fan switch-on temperature", fill: "fuel at the start" },
    back: "Back to the car's cooling and fuel", unchanged: "Nothing changed from the car's cooling and fuel.",
    tag: () => "CT-17 IC · COOLING + FUEL",
    view: (X) => `CORE ${fmtN(X.cur("core_w") * 1000)}×${fmtN(X.cur("core_h") * 1000)} MM · DUCT ${fmtN(X.cur("duct"), 2)} · FAN ${C_(X.cur("fan_on"))}`,
    fmt: (X, k, v) => (k === "fill" ? L_(v) : k === "fan_on" ? C_(v) : k === "core_w" ? `${fmtN(v * 1000)} mm` : fmtN(v, 2)),
    sweep: { by: [["duct", "Duct ratio"], ["core_w", "Radiator core width"], ["fan_on", "Fan switch-on"], ["fill", "Fuel at the start"]], events: ["endurance"], lowerBetter: true, pad: 2,
      values: (X, k) => ({ duct: X.r.options.duct_ratio, core_w: X.r.options.core_width, fan_on: X.r.options.fan_on_temp, fill: X.r.options.start_fill.filter((_, i, a) => i % 2 === 0 || i === a.length - 1) }[k]),
      title: (k) => `HOTTEST COOLANT OVER THE ENDURANCE · ${k.toUpperCase()}`, vfmt: (v) => `${fmtN(v)} °C`,
      sub: (x) => [`END ${fmtN(x.endurance, 1)} S`, `FAN ${fmtN((x.endu || {})["fan_on_%"])} %`, `DERATE ${fmtN((x.endu || {})["derate_%"], 1)} %`, `FUEL ${fmtN((x.endu || {}).fuel_L, 2)} L`],
      note: "Each option is a whole endurance (every lap and the driver change): a minute or more each in the browser. Shorter bars are cooler." },
    controls(X) {
      const o = X.r.options;
      return [el("h4", {}, "Radiator"),
        stuSlide("W", X.cur("core_w") * 1000, 200, 400, 10, " mm", (v) => X.set("core_w", v / 1000), 0, "Core width"),
        stuSlide("H", X.cur("core_h") * 1000, 150, 350, 10, " mm", (v) => X.set("core_h", v / 1000), 0, "Core height"),
        stuSlide("duct", X.cur("duct"), 0.1, 0.6, 0.01, "", (v) => X.set("duct", v), 2, "Duct ratio: core face velocity / car speed"),
        el("p", { class: "stu-note" }, "Duct ratio: how much of the car's speed reaches the core face. A better inlet and exit raise it."),
        el("h4", {}, "Fan and pump"),
        stuSlide("on", X.cur("fan_on"), 85, 110, 1, " °C", (v) => X.set("fan_on", v), 0, "Fan on above"),
        stuSlide("off", X.cur("fan_off"), 80, 105, 1, " °C", (v) => X.set("fan_off", v), 0, "Fan off below"),
        stuSlide("pump", X.cur("pump"), 20, 80, 1, " L/min", (v) => X.set("pump", v), 0, "Electric pump flow"),
        el("h4", {}, "Fuel"),
        stuRow("At the start", stuSel("Fuel at the start", stuOpts(o.start_fill, X.cur("fill"), L_), X.cur("fill"), (v) => X.set("fill", v)), `tank ${fmtN(X.r.fuel.tank_L, 1)} L`)];
    },
    outputs(X) {
      const r = X.r, s = r.settings, R_ = X.lapRun("endurance"), co = endCol(R_, "coolant_end_C"), fl = endCol(R_, "fuel_left_L"), fu = endCol(R_, "fuel_L");
      return [el("h4", {}, "The circuit"), stuKv("Core face", `${fmtN(r.core_m2 * 1e4)} cm²`), stuKv("Rejects at 15 m/s, fan off", `${fmtN(stuLerp(15, r.v, r.Q_rad_fan_off_kW), 1)} kW`),
        stuKv("Rejects standing, fan on", `${fmtN(r.Q_rad_fan_on_kW[0], 1)} kW`), stuKv("Thermostat open", `${C_(s.thermostat_open)} → ${C_(s.thermostat_full)}`),
        stuKv("Heat to coolant / oil", `${fmtN(100 * s.heat_to_coolant)} / ${fmtN(100 * s.heat_to_oil)} % of fuel`),
        el("h4", {}, "Endurance"), co ? stuKv("Hottest coolant (lap end)", C_(Math.max(...co))) : stuKv("Endurance", "open step 3 to run it"),
        fu ? stuKv("Fuel used", `${fmtN(fu.reduce((a, b) => a + b, 0), 2)} L`) : null, fl ? stuKv("Fuel left at the end", `${fmtN(fl[fl.length - 1], 2)} L`) : null,
        stuKv("Binder estimate (normal / endurance tune)", `${fmtN(r.fuel.binder_endurance_L, 2)} / ${fmtN(r.fuel.binder_endurance_tune_L, 2)} L`)].filter(Boolean);
    },
    steps: [
      { name: "The circuit", foot: "HEAT INTO THE COOLANT = SHARE × FUEL POWER · OUT: RADIATOR (E-NTU, AIR = DUCT × SPEED × CORE + FAN) + BLOCK TO AIR · OIL ↔ COOLANT THROUGH THE R6 OIL COOLER",
        head(X) { const r = X.r, s = r.settings; return [`${fmtN(100 * s.heat_to_coolant)} % of the fuel's energy goes into the coolant and ${fmtN(100 * s.heat_to_oil)} % into the oil; the radiator has to throw it away.`, `The ${s.radiator} core (${fmtN(s.core_width * 1000)} × ${fmtN(s.core_height * 1000)} mm) sees ${fmtN(100 * s.duct_ratio)} % of the car's speed through its face. The Davies Craig pump moves ${fmtN(s.pump_flow)} L/min while the thermostat is open; the fan switches on at ${C_(s.fan_on_temp)}.`]; },
        draw(X, dt) {
          const r = X.r, s = r.settings, ph = (X.st.t += X.st.play ? dt : 0);
          X.box(80, 250, 240, 200, "#1a3672"); X.txt("ENGINE", 200, 240, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim }); X.txt("R6 · 599 CC", 200, 360, { align: "center", font: STU_MONO(700, 14), col: "#fff" });
          X.box(840, 160, 260, 300, "rgba(18,40,90,.9)"); for (let k = 0; k < 22; k++) X.line([850 + k * 11.5, 170], [850 + k * 11.5, 450], "rgba(201,214,238,.35)", 2);
          X.txt("RADIATOR", 970, 150, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
          const fanA = ph * 12; X.c2.save(); X.c2.translate(1170, 310); X.c2.rotate(fanA); for (let k = 0; k < 5; k++) { X.c2.rotate(2 * Math.PI / 5); X.c2.fillStyle = "rgba(201,214,238,.5)"; X.c2.beginPath(); X.c2.ellipse(40, 0, 40, 12, 0, 0, 7); X.c2.fill(); } X.c2.restore(); X.txt("FAN", 1170, 400, { align: "center", font: STU_MONO(600, 12), col: WS_C.dim });
          const flow = (a, b_, hot, k) => { X.line(a, b_, hot ? "rgba(238,105,33,.8)" : "rgba(127,176,255,.8)", 8); const f = (ph * 0.6 + k) % 1; X.c2.fillStyle = "#fff"; X.c2.beginPath(); X.c2.arc(a[0] + (b_[0] - a[0]) * f, a[1] + (b_[1] - a[1]) * f, 5, 0, 7); X.c2.fill(); };
          flow([320, 280], [840, 200], true, 0); flow([840, 420], [600, 520], false, 0.3); flow([600, 520], [320, 420], false, 0.6);
          X.box(560, 495, 80, 50, "#12285a"); X.txt("PUMP", 600, 570, { align: "center", font: STU_MONO(600, 11), col: WS_C.dim });
          X.box(430, 255, 70, 40, "#12285a"); X.txt("THERMOSTAT", 465, 245, { align: "center", font: STU_MONO(600, 10.5), col: WS_C.dim });
          X.box(130, 520, 140, 60, "#12285a"); X.txt("OIL COOLER", 200, 600, { align: "center", font: STU_MONO(600, 11), col: WS_C.dim });
          for (let k = 0; k < 6; k++) { const y = 190 + k * 48, x = 700 + ((ph * 140 + k * 37) % 120); X.arrow(x, y, x + 40, y, "rgba(147,164,198,.6)", 2); }
          X.txt("AIR", 720, 170, { font: STU_MONO(600, 11), col: WS_C.dim });
          X.tag(`HEAT IN AT PEAK POWER ${fmtN(Math.max(...r.engine.to_coolant_kW), 1)} KW · RADIATOR AT 15 M/S ${fmtN(stuLerp(15, r.v, r.Q_rad_fan_off_kW), 1)} KW`, 640, 660, WS_C.orange, "center");
        } },
      { name: "Radiator", foot: "RADIATOR HEAT REJECTION WITH THE COOLANT AT THE FAN SWITCH-ON TEMPERATURE · AMBIENT FROM THE POWERTRAIN CONFIG · DASHED: HEAT INTO THE COOLANT",
        head(X) { const r = X.r, i = r.v.findIndex((v) => v >= 15), mid = r.engine.to_coolant_kW[Math.floor(r.engine.to_coolant_kW.length * 0.6)];
          return [`At 15 m/s the radiator throws away ${fmtN(r.Q_rad_fan_off_kW[i], 1)} kW at ${C_(r.at_coolant_C)}; standing still with the fan, ${fmtN(r.Q_rad_fan_on_kW[0], 1)} kW.`, `At full throttle and 60 % of the rev range the engine puts ${fmtN(mid, 1)} kW into the coolant. Endurance averages well under full power, so the coolant settles where the radiator's line meets the heat going in; slow corners and the driver change are where the fan earns its keep.`]; },
        draw(X) {
          const r = X.r, e = r.engine;
          const s = [{ pts: X.pts(r.v.map((v) => v * 3.6), r.Q_rad_fan_off_kW), col: STU_COL.c, w: 3, label: "FAN OFF" }, { pts: X.pts(r.v.map((v) => v * 3.6), r.Q_rad_fan_on_kW), col: STU_COL.a, w: 3, label: "FAN ON", ldy: -14 }];
          const qmax = Math.max(...e.to_coolant_kW), hl = [{ y: qmax, col: WS_C.orange, label: `PEAK POWER ${fmtN(qmax, 1)} KW IN` }, { y: qmax * 0.45, col: "#facc15", label: `~45 % POWER ${fmtN(qmax * 0.45, 1)} KW IN` }];
          X.chart(90, 70, 700, 540, s, { xl: "CAR SPEED [KM/H]", yl: "HEAT THE RADIATOR REJECTS [KW]", hlines: hl });
          const t = r.thermostat;
          X.chart(900, 70, 320, 240, [{ pts: X.pts(t.T_C, t.open.map((v) => 100 * v)), col: WS_C.orange, w: 3 }], { xl: "COOLANT [°C]", yl: "THERMOSTAT OPEN [%]", yr: [0, 105] });
          X.chart(900, 380, 320, 230, [{ pts: X.pts(e.rpm, e.to_coolant_kW), col: WS_C.orange, w: 2.6, label: "COOLANT" }, { pts: X.pts(e.rpm, e.to_oil_kW), col: STU_COL.d, w: 2.6, label: "OIL", ldy: 16 }], { xl: "RPM (FULL THROTTLE)", yl: "HEAT IN [KW]" });
        } },
      { name: "Endurance", needs: "endurance", foot: "THE WHOLE ENDURANCE: EVERY LAP AND THE DRIVER CHANGE (ENGINE OFF, NO AIR) · COOLANT AND OIL FROM THE LUMPED THERMAL MODEL · SHADED: FAN ON",
        head(X) { const R_ = X.lapRun("endurance"), tr = R_ && R_.endurance_trace; if (!tr) return ["Running the endurance…", ""];
          const mx = Math.max(...tr.coolant_C), fan = tr.fan ? 100 * tr.fan.filter((x) => x).length / tr.fan.length : NaN, der = endCol(R_, "derate_%");
          return [`The coolant peaks at ${C_(mx)}, the oil at ${C_(Math.max(...tr.oil_C))}; the fan runs ${fmtN(fan)} % of the time.`, `${der && Math.max(...der) > 0 ? `The engine derates on ${der.filter((x) => x > 0).length} laps.` : "No laps hot enough for the ECU to pull power."} The driver change heat-soaks the engine with no air through the core: that is usually the hottest point.`]; },
        draw(X) {
          const R_ = X.lapRun("endurance"), tr = R_.endurance_trace, tm = tr.t_elapsed.map((t) => t / 60);
          const bands = []; let s0 = null; (tr.fan || []).forEach((f, k) => { if (f && s0 == null) s0 = tm[k]; if ((!f || k === tm.length - 1) && s0 != null) { bands.push({ x0: s0, x1: tm[k], col: "rgba(45,212,191,.12)" }); s0 = null; } });
          X.chart(90, 70, 1130, 330, [{ pts: X.pts(tm, tr.coolant_C), col: WS_C.orange, w: 2, label: "COOLANT" }, { pts: X.pts(tm, tr.oil_C), col: STU_COL.d, w: 2, label: "OIL", ldy: 18 }], { xl: "TIME [MIN]", yl: "TEMPERATURE [°C]", zero: false, bands, hlines: [{ y: X.cur("fan_on"), col: "rgba(45,212,191,.8)", label: "FAN ON" }] });
          X.chart(90, 470, 1130, 150, [{ pts: X.pts(tm, tr.v.map((v) => v * 3.6)), col: STU_COL.c, w: 1.2 }], { xl: "TIME [MIN]", yl: "SPEED [KM/H]" });
        } },
      { name: "Fuel", needs: "endurance", foot: "FUEL FROM THE ENGINE MODEL'S BSFC AT EVERY POINT OF EVERY LAP · TANK AND FILL FROM THE CONFIG (PT41) · BINDER ESTIMATE PT64",
        head(X) { const R_ = X.lapRun("endurance"), fu = endCol(R_, "fuel_L"), fl = endCol(R_, "fuel_left_L"); if (!fu) return ["Running the endurance…", ""];
          const tot = fu.reduce((a, b) => a + b, 0);
          return [`${fmtN(tot, 2)} L over the endurance, ${fmtN(tot / fu.length, 3)} L a lap; ${fmtN(fl[fl.length - 1], 2)} L left in the tank.`, `The binder estimate is ${fmtN(X.r.fuel.binder_endurance_L, 2)} L on the normal tune and ${fmtN(X.r.fuel.binder_endurance_tune_L, 2)} L on the endurance tune. Every litre carried weighs about 0.74 kg, so a lighter fill is a little faster if it still finishes.`]; },
        draw(X) {
          const R_ = X.lapRun("endurance"), lap = endCol(R_, "lap"), fu = endCol(R_, "fuel_L"), fl = endCol(R_, "fuel_left_L"), tank = X.r.fuel.tank_L;
          X.chart(90, 70, 540, 540, [{ pts: X.pts(lap, fl), col: WS_C.orange, w: 3, label: "FUEL LEFT" }], { xl: "LAP", yl: "FUEL IN THE TANK AT THE END OF THE LAP [L]", yr: [0, tank * 1.05], hlines: [{ y: tank, col: "#fff", label: `TANK ${fmtN(tank, 1)} L` }], xfmt: (v) => fmtN(v) });
          X.chart(720, 70, 500, 540, [{ pts: X.pts(lap, fu), col: STU_COL.a, w: 3, label: "PER LAP" }], { xl: "LAP", yl: "FUEL PER LAP [L]", zero: false, xfmt: (v) => fmtN(v) });
        } },
      { name: "Setup", needs: "sweep", foot: "EACH OPTION A FULL ENDURANCE · BAR: HOTTEST COOLANT AT A LAP END · BELOW: ENDURANCE TIME, FAN DUTY, DERATING, FUEL",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Setup: step the duct, the core, the fan or the fill.", "A whole endurance for each option, everything else as set. Press Run the sweep."];
          const m = (x) => (x.endu || {}).coolant_max_C, b = W_.rows.reduce((a, x) => (m(x) < m(a) ? x : a), W_.rows[0]);
          return [`Coolest: ${X.fmt(k, b.value)} at ${C_(m(b))}.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${C_(m(x))}, ${fmtN(x.endurance, 1)} s`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v), (x) => (x.endu || {}).coolant_max_C); } },
    ],
  });
}
