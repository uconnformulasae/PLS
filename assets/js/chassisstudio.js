/* Chassis studio: mass, centre of gravity and corner weights, the wheel loads through lateral and longitudinal
   acceleration (the lap model's own load transfer: roll, pitch, anti geometry, aero), the frame's torsional stiffness
   against the suspension's roll stiffness, the grip envelope the mass and CG give, the loads around a lap, and the
   weight-distribution, CG-height and mass options. Model data: bridge chassis_studio. Built on studiokit.js. */
"use strict";
{
  const IN = 0.0254, pct = (v) => `${fmtN(100 * v, 1)} %`, kg = (v) => `${fmtN(v, 1)} kg`, inch = (v) => `${fmtN(v / IN, 2)} in`;
  const corners = [["fo", "FRONT OUTSIDE"], ["fi", "FRONT INSIDE"], ["ro", "REAR OUTSIDE"], ["ri", "REAR INSIDE"]];
  studio({
    page: "chassis", id: "chassisstudio", title: "Chassis studio", short: "chassis",
    sub: "The CT-17 as a mass on four tires: weight, centre of gravity and corner weights, how the load moves between the tires through a corner and under braking and power, the frame's twist stiffness against the suspension's roll stiffness, the grip envelope that follows, and the ballast, CG and weight options. Change them and put them into the car.",
    fn: "chassis_studio",
    keys: { mass: "vehicle:mass.mass_no_driver", driver: "vehicle:mass.driver_mass", ff: "vehicle:mass.front_weight_fraction", lf: "vehicle:mass.left_weight_fraction", h: "vehicle:mass.cg_height" },
    labels: { ff: "front weight share", h: "CG height", mass: "car mass (no driver)" },
    back: "Back to the car as weighed", unchanged: "Nothing changed from the car as weighed.",
    tag: (X) => `CT-17 ${X.car().toUpperCase()} · CHASSIS`,
    view: (X) => `${kg(X.r.mass_kg)} · ${pct(X.cur("ff"))} FRONT · CG ${inch(X.cur("h"))}`,
    events: ["autocross", "skidpad", "acceleration"],
    fmt: (X, k, v) => (k === "ff" ? pct(v) : k === "h" ? inch(v) : kg(v)),
    sweep: { by: [["ff", "Front weight share"], ["h", "CG height"], ["mass", "Car mass"]], values: (X, k) => stuOpts(X.r.options[{ ff: "front_weight", h: "cg_height", mass: "mass_no_driver" }[k]], X.cur(k), (v) => v).map((x) => x[0]) },
    controls(X) {
      return [el("h4", {}, "Mass"),
        stuSlide("car", X.cur("mass"), 150, 260, 0.5, " kg", (v) => X.set("mass", v), 1, "Car mass without driver"),
        stuSlide("drv", X.cur("driver"), 50, 100, 1, " kg", (v) => X.set("driver", v), 0, "Driver mass"),
        el("h4", {}, "Where it sits"),
        stuSlide("F %", 100 * X.cur("ff"), 44, 60, 0.5, " %", (v) => X.set("ff", v / 100), 1, "Front weight share"),
        stuSlide("L %", 100 * X.cur("lf"), 46, 54, 0.5, " %", (v) => X.set("lf", v / 100), 1, "Left weight share"),
        stuSlide("CG", X.cur("h") / IN, 8, 14, 0.1, " in", (v) => X.set("h", v * IN), 1, "CG height"),
        el("p", { class: "stu-note" }, "Moving ballast, the battery or the driver's seat changes the shares; the CG height was measured at 11 in (B67).")];
    },
    outputs(X) {
      const r = X.r, c = r.corners_N, fr = r.frame || {}, su = r.suspension || {}, kroll = (su.roll_front || 0) + (su.roll_rear || 0);
      return [el("h4", {}, "The car"),
        stuKv("Total with driver", kg(r.mass_kg)), stuKv("Sprung / unsprung", `${kg(r.sprung_mass)} / ${kg(2 * (r.unsprung_front + r.unsprung_rear))}`),
        stuKv("Corner FL / FR", `${fmtN(c.fl / 9.81)} / ${fmtN(c.fr / 9.81)} kg`), stuKv("Corner RL / RR", `${fmtN(c.rl / 9.81)} / ${fmtN(c.rr / 9.81)} kg`),
        stuKv("CG behind the front axle", `${fmtN(r.cg_to_front_axle * 1000)} mm`), stuKv("Load transfer per g, lateral", `${fmtN(r.transfer_per_g.lateral_N)} N`),
        stuKv("Load transfer per g, braking", `${fmtN(r.transfer_per_g.longitudinal_N)} N`),
        fr.k_per_deg ? stuKv("Frame twist stiffness", `${fmtN(fr.k_per_deg)} N·m/°`) : null,
        kroll ? stuKv("Frame / roll stiffness", `${fmtN(fr.k_per_deg / kroll, 2)} ×`) : null].filter(Boolean);
    },
    steps: [
      { name: "Mass and CG", foot: "CORNER WEIGHTS = WEIGHT × FRONT SHARE × LEFT SHARE · CG HEIGHT AS USED, WITH THE AERO-FREE RIDE HEIGHT",
        head(X) { const r = X.r; return [`${kg(r.mass_kg)} with the driver: ${pct(r.front_weight)} on the front, CG ${inch(r.cg_height)} up.`, `Every g of cornering moves ${fmtN(r.transfer_per_g.lateral_N)} N from the inside tires to the outside ones; every g of braking moves ${fmtN(r.transfer_per_g.longitudinal_N)} N to the front. Mass and CG height set how much; the springs and bars only set which axle takes it.`]; },
        draw(X) {
          const r = X.r, L = r.wheelbase, h = r.cg_height, ox = 120, gy = 420, k = 520 / L, R_ = 0.2032 * k;
          // side view
          X.line([60, gy], [700, gy], "rgba(201,214,238,.5)", 2);
          X.c2.strokeStyle = "rgba(201,214,238,.7)"; X.c2.lineWidth = 2; X.c2.beginPath(); X.c2.moveTo(ox - 30, gy - R_ * 0.9); X.c2.lineTo(ox + 60, gy - R_ * 1.9); X.c2.lineTo(ox + L * k * 0.55, gy - R_ * 2.3); X.c2.lineTo(ox + L * k * 0.62, gy - R_ * 3.2); X.c2.lineTo(ox + L * k * 0.82, gy - R_ * 2.4); X.c2.lineTo(ox + L * k + 50, gy - R_ * 1.8); X.c2.lineTo(ox + L * k + 40, gy - R_ * 0.8); X.c2.closePath(); X.c2.stroke();
          for (const x of [ox, ox + L * k]) { X.c2.fillStyle = "#0b1633"; X.c2.beginPath(); X.c2.arc(x, gy - R_, R_, 0, 7); X.c2.fill(); X.c2.stroke(); }
          const cx = ox + r.cg_to_front_axle * k, cy = gy - h * k;
          X.c2.fillStyle = WS_C.orange; X.c2.beginPath(); X.c2.arc(cx, cy, 12, 0, 7); X.c2.fill(); X.c2.fillStyle = WS_C.navy; X.c2.beginPath(); X.c2.moveTo(cx, cy); X.c2.arc(cx, cy, 12, 0, Math.PI / 2); X.c2.lineTo(cx, cy); X.c2.arc(cx, cy, 12, Math.PI, 1.5 * Math.PI); X.c2.fill();
          X.line([cx, cy], [cx, gy], WS_C.orange, 1.4, [5, 4]); X.tag(`CG ${inch(h)} UP · ${fmtN(r.cg_to_front_axle * 1000)} MM BEHIND THE FRONT AXLE`, cx, cy - 30, WS_C.orange, "center");
          const Wf = (r.corners_N.fl + r.corners_N.fr), Wr = (r.corners_N.rl + r.corners_N.rr);
          X.arrow(ox, gy + 110, ox, gy + 10, STU_COL.a, 4); X.txt(`${fmtN(Wf)} N`, ox, gy + 132, { align: "center", font: STU_MONO(700, 14), col: STU_COL.a });
          X.arrow(ox + L * k, gy + 110, ox + L * k, gy + 10, STU_COL.c, 4); X.txt(`${fmtN(Wr)} N`, ox + L * k, gy + 132, { align: "center", font: STU_MONO(700, 14), col: STU_COL.c });
          X.txt(`WHEELBASE ${fmtN(L * 1000)} MM`, ox + L * k / 2, gy + 60, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
          // top view with corner weights
          const tx = 900, ty = 120, s2 = 380 / L, c = r.corners_N, mx = Math.max(c.fl, c.fr, c.rl, c.rr);
          const corner = (x, y, w, lab) => { const sz = 30 + 40 * w / mx; X.box(x - sz / 2, y - sz * 0.8, sz, sz * 1.6, "rgba(238,105,33,.35)"); X.txt(lab, x, y + sz + 12, { align: "center", font: STU_MONO(700, 13), col: "#fff" }); X.txt(`${fmtN(w / 9.81, 1)} KG`, x, y + sz + 30, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim }); };
          const xL = tx, xR = tx + r.track_front * s2, yF = ty + 40, yR = ty + 40 + L * s2;
          X.line([xL, yF], [xR, yF], "rgba(201,214,238,.4)", 2); X.line([tx + (r.track_front - r.track_rear) * s2 / 2, yR], [tx + (r.track_front + r.track_rear) * s2 / 2, yR], "rgba(201,214,238,.4)", 2); X.line([(xL + xR) / 2, yF], [(xL + xR) / 2, yR], "rgba(201,214,238,.4)", 2);
          corner(xL, yF, c.fl, "FL"); corner(xR, yF, c.fr, "FR"); corner(tx + (r.track_front - r.track_rear) * s2 / 2, yR, c.rl, "RL"); corner(tx + (r.track_front + r.track_rear) * s2 / 2, yR, c.rr, "RR");
          X.txt("FROM ABOVE · FRONT AT THE TOP", (xL + xR) / 2, ty - 10, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
        } },
      { name: "Load transfer", foot: "THE LAP MODEL'S STATE AT 15 M/S: ROLL ON THE SPRINGS, BARS AND TIRES, ANTI GEOMETRY, AERO · THE CAR TURNING LEFT",
        head(X) { const r = X.r, l = r.lateral, i = l.ay_g.findIndex((a) => a >= 1.2);
          return [`At 1.2 g the outside front carries ${fmtN(l.fo[i])} N and the inside rear ${fmtN(l.ri[i])} N; the body rolls ${fmtN(l.roll_deg ? l.roll_deg[i] : NaN, 2)}°.`, "The total transfer is set by mass, CG height and track; the split between the axles comes from where the roll stiffness is (the suspension studio's springs and bars). Under braking the front tires gain what the rears lose."]; },
        draw(X, dt) {
          const r = X.r, l = r.lateral, lo = r.longitudinal, ph = (X.st.t += X.st.play ? dt * 0.6 : 0), ay = 0.9 * (1 + Math.sin(ph)), roll = l.roll_deg ? stuLerp(ay, l.ay_g, l.roll_deg) : 0;
          const ox = 260, oy = 330;
          X.c2.save(); X.c2.translate(ox, oy); X.c2.rotate(roll * Math.PI / 180 * 4); X.box(-170, -80, 340, 120, "rgba(18,40,90,.9)", "rgba(201,214,238,.7)", 14); X.c2.restore();
          X.line([60, oy + 130], [460, oy + 130], "rgba(201,214,238,.5)", 2);
          const fo = stuLerp(ay, l.ay_g, l.fo), fi = stuLerp(ay, l.ay_g, l.fi);
          X.arrow(ox + 160, oy + 230, ox + 160, oy + 230 - fo / 12, STU_COL.b, 5); X.arrow(ox - 160, oy + 230, ox - 160, oy + 230 - fi / 12, STU_COL.a, 5);
          X.txt(`OUTSIDE ${fmtN(fo)} N`, ox + 160, oy + 256, { align: "center", font: STU_MONO(700, 13), col: STU_COL.b }); X.txt(`INSIDE ${fmtN(fi)} N`, ox - 160, oy + 256, { align: "center", font: STU_MONO(700, 13), col: STU_COL.a });
          X.tag(`${fmtN(ay, 2)} G · ROLL ${fmtN(roll, 2)}° (DRAWN ×4)`, ox, 110, WS_C.orange, "center"); X.txt("FRONT AXLE FROM BEHIND", ox, 150, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
          X.chart(560, 70, 660, 250, corners.map(([k, n], i) => ({ pts: X.pts(l.ay_g, l[k]), col: STU_SERIES[i], w: 2.4, label: n })), { xl: "LATERAL ACCELERATION [G]", yl: "WHEEL LOAD [N]", mark: ay, xfmt: (v) => fmtN(v, 1) });
          X.chart(560, 400, 660, 220, [{ pts: X.pts(lo.ax_g, lo.front), col: STU_COL.a, w: 2.6, label: "FRONT AXLE" }, { pts: X.pts(lo.ax_g, lo.rear), col: STU_COL.c, w: 2.6, label: "REAR AXLE", lab: [lo.ax_g[0], lo.rear[0]], lalign: "left", ldx: 6 }], { xl: "LONGITUDINAL ACCELERATION [G] · BRAKING ← → POWER", yl: "AXLE LOAD [N]", xfmt: (v) => fmtN(v, 1) });
        } },
      { name: "Frame", foot: "FRAME TWIST STIFFNESS FROM THE FRAME EDITOR'S BEAM MODEL (FSAE_FRAME) · ROLL STIFFNESS FROM THE SUSPENSION, TIRES IN SERIES",
        head(X) { const r = X.r, fr = r.frame || {}, su = r.suspension || {}, k = (su.roll_front || 0) + (su.roll_rear || 0);
          return fr.k_per_deg ? [`The frame twists 1° under ${fmtN(fr.k_per_deg)} N·m: ${fmtN(fr.k_per_deg / k, 2)} times the suspension's ${fmtN(k)} N·m/° of roll stiffness.`, `A frame that twists is a spring in series between the front and rear suspension: it blurs the load-transfer split the springs and bars set, and the car stops answering setup changes. The usual aim is a frame several times stiffer than the suspension in roll. ${fr.use_stiffness ? "The lap model uses this stiffness." : "The lap model treats the frame as rigid; the frame editor can switch its stiffness on."}`] : ["No frame model.", fr.error || ""]; },
        draw(X) {
          const r = X.r, fr = r.frame || {}, su = r.suspension || {};
          if (!fr.k_per_deg) { X.msg("No frame model.", true); return; }
          const rows = [{ label: "FRAME (TWIST)", parts: [{ v: fr.k_per_deg, col: WS_C.orange }] }, { label: "FRONT SUSPENSION", parts: [{ v: su.roll_front || 0, col: STU_COL.a }] }, { label: "REAR SUSPENSION", parts: [{ v: su.roll_rear || 0, col: STU_COL.c }] }, { label: "BOTH (ROLL)", parts: [{ v: su.roll_front || 0, col: STU_COL.a }, { v: su.roll_rear || 0, col: STU_COL.c }] }];
          X.txt("STIFFNESS [N·M PER DEGREE]", 90, 110, { font: STU_MONO(500, 12), col: WS_C.dim }); X.bars(90, 130, 1100, rows, { lw: 200, rh: 34 });
          const twist = 1000 / fr.k_per_deg;
          X.txt(`A 1000 N·M TWIST: THE FRAME ${fmtN(twist, 2)}° · FRAME ${fmtN(fr.mass, 1)} KG, CG ${fmtN(fr.cg ? fr.cg[2] * 1000 : NaN)} MM UP`, 90, 360, { font: STU_MONO(600, 14), col: "#fff" });
          // twisting box drawing
          const ox = 640, oy = 520, tw = Math.sin(performance.now() / 600) * Math.min(0.3, twist / 4);
          for (const [z, a] of [[-1, -tw], [1, tw]]) { X.c2.save(); X.c2.translate(ox + z * 220, oy); X.c2.rotate(a); X.box(-50, -40, 100, 80, "rgba(18,40,90,.9)"); X.c2.restore(); }
          X.line([ox - 170, oy - 40], [ox + 170, oy - 40], "rgba(201,214,238,.5)", 2); X.line([ox - 170, oy + 40], [ox + 170, oy + 40], "rgba(201,214,238,.5)", 2);
          X.txt("FRONT BULKHEAD", ox - 220, oy + 70, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim }); X.txt("REAR BULKHEAD", ox + 220, oy + 70, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
        } },
      { name: "Grip", foot: "THE LAP MODEL'S G-G-V ENVELOPE: MAXIMUM LATERAL G AT EACH SPEED, AND THE ACCELERATION / BRAKING LIMITS AT EACH LATERAL G",
        head(X) { const g = X.r.ggv; return [`${fmtN(g.ay_max_g[0], 2)} g at walking pace, ${fmtN(g.ay_max_g[g.ay_max_g.length - 1], 2)} g at ${fmtN(g.v[g.v.length - 1])} m/s.`, "Downforce lifts the limit with speed; load sensitivity takes part of it back, and more mass or a higher CG takes more. This is the envelope every lap of the simulation drives along."]; },
        draw(X) {
          const g = X.r.ggv;
          X.chart(90, 70, 520, 520, [{ pts: X.pts(g.v, g.ay_max_g), col: WS_C.orange, w: 3, label: "MAX LATERAL G" }], { xl: "SPEED [M/S]", yl: "MAXIMUM LATERAL ACCELERATION [G]", zero: false });
          const sp = g.speeds || [];
          X.chart(720, 70, 500, 520, sp.flatMap((q, k) => [{ pts: q.ay.map((a, j) => [a, q.ax_acc[j]]), col: STU_SERIES[k], w: 2.2, label: `${fmtN(q.v)} M/S`, lab: [0, q.ax_acc[0]], lalign: "left", ldx: 6 }, { pts: q.ay.map((a, j) => [a, -q.ax_brk[j]]), col: STU_SERIES[k], w: 2.2 }]), { xl: "LATERAL [G]", yl: "LONGITUDINAL [G] · POWER ↑ BRAKING ↓", xfmt: (v) => fmtN(v, 1) });
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S WHEEL LOADS AND ACCELERATIONS · DOT: WHERE THE CAR IS",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event}…`, ""]; const c = L.channels;
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)} in ${fmtN(L.time, 3)} s: up to ${fmtN(Math.max(...c.ay.map(Math.abs)) / 9.81, 2)} g cornering and ${fmtN(-Math.min(...c.ax) / 9.81, 2)} g braking.`, "The g-g trace shows how much of the envelope the lap uses; the loads show where every newton of the car's weight sits on the way round."]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P = X.playS(L, dt), s = P.s, S_ = c.s[c.s.length - 1], ay = stuLerp(s, c.s, c.ay) / 9.81, ax = stuLerp(s, c.s, c.ax) / 9.81;
          const A = X.chart(90, 70, 400, 400, [{ pts: c.ay.map((a, k) => [a / 9.81, c.ax[k] / 9.81]), col: "rgba(127,176,255,.6)", dots: 2 }], { xl: "LATERAL [G]", yl: "LONGITUDINAL [G]", xr: [-2, 2], yr: [-2, 1.5], xfmt: (v) => fmtN(v, 1) });
          X.dot(A, ay, ax, WS_C.orange, `${fmtN(Math.hypot(ax, ay), 2)} G`);
          X.trackMap(L, 90, 520, 400, 120, null, s);
          X.chart(600, 70, 620, 540, corners.map(([k, n], i) => ({ pts: X.pts(c.s, c["Fz_" + k]), col: STU_SERIES[i], w: 1.8, label: k.toUpperCase(), lab: [S_ * (0.15 + 0.22 * i), stuLerp(S_ * (0.15 + 0.22 * i), c.s, c["Fz_" + k])] })), { xr: [0, S_], xl: "DISTANCE [M]", yl: "WHEEL LOAD [N]", mark: s });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH OPTION A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep; if (!W_) return ["Setup: step the weight share, CG height or mass.", "Acceleration, skidpad and autocross for each option, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]), k = X.st.sweepBy; return [`Best ${X.spec.labels[k]}: ${X.fmt(k, b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${X.fmt(k, x.value)}: ${fmtN(x.points, 1)}`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => X.fmt(k, v)); } },
    ],
  });
}
