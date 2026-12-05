/* Accumulator studio: the CT-17 EV's pack (fsae_ev_bms cells in series and parallel, open-circuit voltage against
   charge, sag resistance and its temperature dependence) as the endurance integrates it. Voltage and power against
   charge and current, the whole endurance's charge, pack voltage and cell temperature, where the energy goes, and the
   endurance power limit, start charge and regen options. Model data: bridge pack_studio. Built on studiokit.js. */
"use strict";
{
  const kW = (v) => `${fmtN(v / 1000)} kW`, pc = (v) => `${fmtN(100 * v)} %`;
  const endCol = (R_, n) => { const e = R_ && R_.endurance; if (!e) return null; const i = e.columns.indexOf(n); return i < 0 ? null : e.rows.map((r) => r[i]); };
  studio({
    page: "energy", id: "packstudio", title: "Accumulator studio", short: "accumulator", car: "ev",
    sub: "The CT-17 EV's accumulator: the cells in series and parallel, how the voltage falls as it empties and sags under current, how much power it can give at each charge, the charge, voltage and cell temperature over the whole endurance, where the energy goes, and the endurance power limit, start charge and regen options. Change them and put them into the car.",
    fn: "pack_studio",
    keys: { elim: "ev:strategy.endurance_power_limit", soc0: "ev:accumulator.start_soc", rP: "ev:regen.max_power", aux: "ev:lv.aux_power" },
    labels: { elim: "endurance power limit", soc0: "start charge", rP: "regen power", aux: "LV load" },
    back: "Back to the car's accumulator", unchanged: "Nothing changed from the car's accumulator.",
    tag: (X) => `CT-17 EV · ${X.r ? `${X.r.series}S${X.r.parallel}P · ${fmtN(X.r.energy_kWh, 2)} KWH` : "ACCUMULATOR"}`,
    view: (X) => `ENDURANCE ${kW(X.cur("elim"))} · START ${pc(X.cur("soc0"))} · REGEN ${kW(X.cur("rP"))}`,
    fmt: (X, k, v) => (k === "soc0" ? pc(v) : k === "aux" ? `${fmtN(v)} W` : kW(v)),
    sweep: { by: [["elim", "Endurance power limit"], ["soc0", "Start charge"], ["rP", "Regen power"]], events: ["endurance"], pad: 2,
      values: (X, k) => ({ elim: X.r.options.endurance_power_limit.filter((v) => v >= 25000 && v <= 60000), soc0: X.r.options.start_soc, rP: X.r.options.regen_power }[k]),
      title: (k) => `ENDURANCE POINTS (TIME + EFFICIENCY) · ${k.toUpperCase()}`,
      sub: (x) => { const e = x.endu || {}; return [`END ${fmtN(x.endurance, 1)} S`, `${fmtN(e.energy_kWh, 2)} KWH`, `SOC ${pc(e.soc_end)}`, `CELLS ${fmtN(e.cell_temp_max_C)} °C`]; },
      note: "Each option is a whole endurance (every lap and the driver change): a minute or more each in the browser. A pack that runs flat before the end scores no endurance points." },
    controls(X) {
      const o = X.r.options;
      return [el("h4", {}, "Endurance strategy"),
        stuRow("Power limit", stuSel("Endurance power limit", stuOpts(o.endurance_power_limit, X.cur("elim"), kW), X.cur("elim"), (v) => X.set("elim", v)), "at the accumulator"),
        el("p", { class: "stu-note" }, "The cap on accumulator power through the endurance. Lower: slower laps, but more charge left and cooler cells."),
        stuRow("Start charge", stuSel("Start charge", stuOpts(o.start_soc, X.cur("soc0"), pc), X.cur("soc0"), (v) => X.set("soc0", v))),
        el("h4", {}, "Regen and LV"),
        stuRow("Regen power", stuSel("Regen power", stuOpts(o.regen_power, X.cur("rP"), kW), X.cur("rP"), (v) => X.set("rP", v))),
        stuSlide("aux", X.cur("aux"), 100, 800, 10, " W", (v) => X.set("aux", v), 0, "LV load (pumps, fans, ECU, through the DC-DC)")];
    },
    outputs(X) {
      const r = X.r, cl = r.cell_limits, R_ = X.lapRun("endurance"), soc = endCol(R_, "soc_end"), ct = endCol(R_, "cell_temp_end_C"), en = endCol(R_, "energy_kWh");
      return [el("h4", {}, "Pack"), stuKv("Cells", `${r.series} S × ${r.parallel} P = ${r.cells} (${r.cell})`), stuKv("Capacity", `${fmtN(r.capacity_Ah, 1)} Ah · ${fmtN(r.energy_kWh, 2)} kWh`),
        stuKv("Voltage", `${fmtN(r.v_min_pack)} – ${fmtN(r.v_max_pack)} V`), stuKv("Sag resistance", `${fmtN(r.R_sag_ohm, 3)} Ω (+ ${fmtN(r.R_ic_ohm, 3)} Ω wiring)`),
        stuKv("Cell current limit", `${fmtN(cl.i_dis_peak)} A out / ${fmtN(cl.i_chg_peak)} A in`), stuKv("Cell temperature", `derate ${fmtN(cl.cell_t_derate)} °C · max ${fmtN(cl.cell_t_max)} °C`),
        el("h4", {}, "Endurance"), soc ? stuKv("Charge at the end", pc(soc[soc.length - 1])) : stuKv("Endurance", "open step 3 to run it"),
        en ? stuKv("Energy used", `${fmtN(en.reduce((a, b) => a + b, 0), 2)} kWh`) : null, ct ? stuKv("Hottest cells", `${fmtN(Math.max(...ct))} °C`) : null].filter(Boolean);
    },
    steps: [
      { name: "The pack", foot: "OPEN-CIRCUIT PACK VOLTAGE AGAINST STATE OF CHARGE (SERIES × CELL OCV) · MAX POWER THE PACK CAN GIVE BEFORE A CELL HITS ITS VOLTAGE OR CURRENT LIMIT",
        head(X) { const r = X.r, i = r.soc.findIndex((s) => s >= 0.5);
          return [`${r.series} cells in series, ${r.parallel} in parallel: ${fmtN(r.energy_kWh, 2)} kWh, ${fmtN(r.voc[r.voc.length - 1])} V full and ${fmtN(r.voc[i])} V at half charge.`, `At half charge the pack can give ${fmtN(r.p_max_kW[i])} kW before a cell sags to its limit; the rules allow ${fmtN(r.rules_power_kW)} kW, the endurance strategy uses ${fmtN(r.endurance_power_limit_kW)} kW.`]; },
        draw(X) {
          const r = X.r, s = r.soc.map((v) => 100 * v);
          X.chart(90, 70, 540, 540, [{ pts: X.pts(s, r.voc), col: WS_C.orange, w: 3, label: "OPEN CIRCUIT" }], { xl: "STATE OF CHARGE [%]", yl: "PACK VOLTAGE [V]", zero: false, hlines: [{ y: r.v_min_pack, col: "#ff8a8a", label: `MIN ${fmtN(r.v_min_pack)} V` }], bands: [{ x0: 0, x1: 100 * r.soc_min, col: "rgba(255,138,138,.12)" }] });
          X.chart(720, 70, 500, 540, [{ pts: X.pts(s, r.p_max_kW), col: STU_COL.a, w: 3, label: "PACK CAN GIVE" }], { xl: "STATE OF CHARGE [%]", yl: "POWER [KW]",
            hlines: [{ y: r.rules_power_kW, col: "#ff8a8a", label: `RULES ${fmtN(r.rules_power_kW)} KW` }, { y: r.endurance_power_limit_kW, col: STU_COL.d, label: `ENDURANCE ${fmtN(r.endurance_power_limit_kW)} KW` }] });
        } },
      { name: "Under load", foot: "PACK TERMINAL VOLTAGE AGAINST CURRENT AT THREE CHARGES (OCV − I × R) · SAG RESISTANCE AGAINST CELL TEMPERATURE: COLD CELLS SAG MORE",
        head(X) { const r = X.r, v9 = r.v_at_current["0.9"], i = r.current.findIndex((c) => c >= r.i_discharge_A);
          return [`At ${fmtN(r.i_discharge_A)} A the pack sags ${fmtN(v9[0] - v9[i])} V from ${fmtN(v9[0])} V at 90 % charge; the pack's resistance is ${fmtN(r.R_sag_ohm, 3)} Ω.`, `Every amp out loses I²R as heat in the cells: that is what warms them through the endurance. Cold cells have more resistance, so the first laps sag a little more.`]; },
        draw(X) {
          const r = X.r, ks = Object.keys(r.v_at_current).sort().reverse(), cols = [WS_C.orange, STU_COL.a, STU_COL.d];
          X.chart(90, 70, 640, 540, ks.map((k, i) => ({ pts: X.pts(r.current, r.v_at_current[k]), col: cols[i % 3], w: 3, label: `${fmtN(100 * +k)} %`, ldy: 14 * i })),
            { xl: "PACK CURRENT [A]", yl: "PACK VOLTAGE [V]", zero: false, hlines: [{ y: r.v_min_pack, col: "#ff8a8a", label: "MIN" }] });
          X.chart(820, 70, 400, 540, [{ pts: X.pts(r.temps_C, r.R_vs_temp), col: "#ff8a8a", w: 3 }], { xl: "CELL TEMPERATURE [°C]", yl: "SAG RESISTANCE [Ω]", zero: false });
        } },
      { name: "Endurance", needs: "endurance", foot: "THE WHOLE ENDURANCE: EVERY LAP AND THE DRIVER CHANGE · CHARGE, PACK VOLTAGE AND CELL TEMPERATURE FROM THE ACCUMULATOR MODEL",
        head(X) { const R_ = X.lapRun("endurance"), tr = R_ && R_.endurance_trace; if (!tr) return ["Running the endurance…", ""];
          const s1 = tr.soc[tr.soc.length - 1], cd = endCol(R_, "cell_derate_%");
          return [`From ${pc(tr.soc[0])} to ${pc(s1)} charge; the pack dips to ${fmtN(Math.min(...tr.V_pack))} V and the cells reach ${fmtN(Math.max(...tr.cell_temp_C))} °C.`, `${s1 < X.r.soc_min + 0.02 ? "It finishes nearly flat: lower the endurance power limit or start fuller." : "Charge to spare: a higher power limit would be faster."} ${cd && Math.max(...cd) > 0 ? `The cells derate on ${cd.filter((x) => x > 0).length} laps.` : "The cells never get hot enough to derate."}`]; },
        draw(X) {
          const tr = X.lapRun("endurance").endurance_trace, tm = tr.t_elapsed.map((t) => t / 60);
          X.chart(90, 70, 1130, 160, [{ pts: X.pts(tm, tr.soc.map((s) => 100 * s)), col: WS_C.orange, w: 2.4 }], { yl: "CHARGE [%]", yr: [0, 100] });
          X.chart(90, 280, 1130, 160, [{ pts: X.pts(tm, tr.V_pack), col: STU_COL.a, w: 1.4 }], { yl: "PACK [V]", zero: false, hlines: [{ y: X.r.v_min_pack, col: "#ff8a8a", label: "MIN" }] });
          X.chart(90, 490, 1130, 130, [{ pts: X.pts(tm, tr.cell_temp_C), col: "#ff8a8a", w: 2.2, label: "CELLS" }, { pts: X.pts(tm, tr.motor_temp_C), col: STU_COL.d, w: 1.6, label: "MOTOR", ldy: 16 }], { yl: "[°C]", xl: "TIME [MIN]", zero: false });
        } },
      { name: "Where it goes", needs: "endurance", foot: "ENERGY OUT OF THE ACCUMULATOR OVER THE ENDURANCE, BY WHERE IT ENDS UP · RIGHT: ENERGY PER LAP AND REGEN RECOVERED",
        head(X) { const R_ = X.lapRun("endurance"), e = R_ && R_.subsystems && R_.subsystems.energy_endurance; if (!e) return ["Running the endurance…", ""];
          const tot = Object.values(e).reduce((a, b) => a + b, 0), top = Object.entries(e).sort((a, b) => b[1] - a[1])[0], rg = endCol(R_, "regen_kWh");
          return [`Of the energy spent, ${fmtN(100 * top[1] / tot)} % ends up in the ${top[0]}.`, `Regen puts back ${fmtN((rg || []).reduce((a, b) => a + b, 0), 2)} kWh over the endurance. The friction brakes still take what regen can't: the front brakes and anything over the regen torque or power.`]; },
        draw(X) {
          const R_ = X.lapRun("endurance"), e = R_.subsystems.energy_endurance, ent = Object.entries(e).sort((a, b) => b[1] - a[1]), tot = ent.reduce((a, b) => a + b[1], 0);
          X.txt("SHARE OF THE ENERGY SPENT OVER THE ENDURANCE", 90, 80, { font: STU_MONO(500, 12), col: WS_C.dim });
          X.bars(90, 100, 560, ent.map(([k, v], i) => ({ label: k.toUpperCase(), parts: [{ v: 100 * v / tot, col: STU_SERIES[i % STU_SERIES.length] }], value: `${fmtN(100 * v / tot, 1)} %` })), { lw: 230, rh: 34, max: 100 * ent[0][1] / tot * 1.1 });
          const lap = endCol(R_, "lap"), en = endCol(R_, "energy_kWh"), rg = endCol(R_, "regen_kWh");
          X.chart(760, 70, 460, 540, [{ pts: X.pts(lap, en), col: WS_C.orange, w: 3, label: "OUT" }, { pts: X.pts(lap, rg), col: STU_COL.a, w: 3, label: "REGEN", ldy: 16 }], { xl: "LAP", yl: "ENERGY PER LAP [KWH]", xfmt: (v) => fmtN(v) });
        } },
      { name: "Strategy", needs: "sweep", foot: "EACH OPTION A FULL ENDURANCE · BAR: ENDURANCE + EFFICIENCY POINTS · BELOW: TIME, ENERGY, CHARGE LEFT, HOTTEST CELLS",
        head(X) { const W_ = X.st.sweep, k = X.st.sweepBy; if (!W_) return ["Strategy: step the endurance power limit, the start charge or the regen power.", "A whole endurance for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]);
          return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.endurance, 1)} s, ${pc((x.endu || {}).soc_end)} left`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
}
