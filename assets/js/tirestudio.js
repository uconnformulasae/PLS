/* Tire studio: the MF 6.1 tire the lap simulation and the multibody car drive on (fsae_vd.mf61.MF61Tire, fitted to the
   TTC rounds, scaled rig-to-track by lambda_mu): lateral force against slip angle, grip against load and camber, the
   combined-slip envelope, vertical and cornering stiffness, each tire around a lap, and the pressure options.
   Model data: bridge tire_studio. Built on studiokit.js. */
"use strict";
{
  const PSI = 6894.757, psi = (p) => `${fmtN(p / PSI, 1)} psi`;
  const LOADC = ["#7fb0ff", "#2dd4bf", "#a3e635", "#facc15", "#ee6921", "#f472b6"];
  const fyAt = (r, a, fz) => {                          // Fy at slip angle a [deg] and load fz, between the load curves
    const c = r.curves, L = c.map((x) => x.Fz), F = c.map((x) => stuLerp(a, r.alpha_deg, x.Fy));
    return stuLerp(fz, L, F);
  };
  const corners = [["fo", "FRONT OUTSIDE"], ["fi", "FRONT INSIDE"], ["ro", "REAR OUTSIDE"], ["ri", "REAR INSIDE"]];
  /* the wheel the tire sits on (fsae_vd.wheel): the rim, its spin inertia, where the hub face is, how the upright clears it */
  /* each wheel's spin inertia as the lap uses it: tire + rim + hub / rotor (+ the rear's driveline share) */
  const inertiaRows = (I) => {
    if (!I || !I.front) return [];
    const k = (x) => (x == null ? "–" : fmtN(x, 3)), f = I.front, r = I.rear;
    const how = f.calculated ? "calculated" : "given in the inputs";
    return [stuKv(`Wheel spin inertia F / R (${how})`, `${k(f.total)} / ${k(r.total)} kg·m²`),
      stuKv("  tire + rim + hub / rotor, front", `${k(f.tire)} + ${k(f.rim)} + ${k(f.hub_rotor)}`),
      stuKv("  tire + rim + hub / rotor + driveline, rear", `${k(r.tire)} + ${k(r.rim)} + ${k(r.hub_rotor)} + ${k(r.driveline)}`)];
  };
  const wheelRows = (w) => {
    if (!w) return [];
    const mm = (x) => `${fmtN(x * 1000)} mm`, f = w.fit || {}, fr = f.front, rr = f.rear;
    const clr = (q) => (q && q.least_clearance != null ? mm(q.least_clearance) : "–");
    return [el("h4", {}, "Wheel"),
      stuKv("Rim", `${w.name || "rim"} ${fmtN(w.diameter / 0.0254)} × ${fmtN(w.width / 0.0254, 1)} ET${fmtN(w.offset * 1000)}`),
      stuKv("Rim mass", `${fmtN(w.mass, 2)} kg (${fmtN(w.mass / 0.45359237, 1)} lb)`),
      ...inertiaRows(w.inertia),
      fr ? stuKv("Hub face from centre line F / R", `${fmtN(fr.hub_face_y * 1000)} / ${rr ? fmtN(rr.hub_face_y * 1000) : "–"} mm`) : null,
      fr ? stuKv("Upright to barrel F / R", `${clr(fr)} / ${clr(rr)}`) : null,
      el("p", { class: "stu-note" }, `ET is the hub face's distance from the rim's centre plane, + outboard: ET${fmtN(w.offset * 1000)} puts it ${fmtN(w.offset * 1000)} mm outboard of the tire's centre, so the lower ball joint sits inside the barrel ("upright to barrel" is the closest upright point's clearance to the barrel's inside). The tire model's TTC fit is the 8 in rim run, so it matches this wheel; the wheel spin inertia is the tire's (binder), the rim's (from its mass and size) and the hub and rotor's (assumed until weighed), plus each rear wheel's share of the driveline. Put measured numbers in the tire and tire-dynamics inputs and it recalculates.`)];
  };

  studio({
    page: "tires", id: "tirestudio", title: "Tire studio", short: "tire",
    sub: "The Hoosier the CT-17 drives on, as the lap simulation and the multibody car use it: the MF 6.1 fit to the TTC data, lateral force against slip angle and load, grip against camber, the combined-slip envelope, stiffness against pressure, every tire around a lap, and the rim and pressure options. Change them and put them into the car.",
    fn: "tire_studio",
    keys: { p_f: "vehicle:tires.pressure_front", p_r: "vehicle:tires.pressure_rear", tir: "vehicle:tires.tir_file", lam: "vehicle:tires.lambda_mu" },
    labels: { p_f: "front pressure", p_r: "rear pressure" },
    back: "Back to the car's tires", unchanged: "Nothing changed from the car's tires.",
    tag: (X) => `CT-17 ${X.car().toUpperCase()} · ${X.r && X.r.tir_file ? X.r.tir_file.replace(".tir", "").toUpperCase() : "TIRE"}`,
    view: (X) => `${psi(X.cur("p_f"))} F · ${psi(X.cur("p_r"))} R · λ ${fmtN(X.cur("lam"), 3)}`,
    events: ["autocross", "skidpad", "endurance"],
    fmt: (X, k, v) => psi(v),
    sweep: { by: [["p_f", "Front pressure"], ["p_r", "Rear pressure"]], values: (X, k) => stuOpts(X.r.options.pressures.filter((p) => p >= 8 * PSI && p <= 14 * PSI && Math.round(p / PSI * 2) % 2 === 0), X.cur(k), psi).map((x) => x[0]),
      note: "Each pressure is a whole run of acceleration, skidpad and autocross: the MF 6.1 fit carries the pressure terms of the TTC data, so grip, cornering stiffness and vertical stiffness all move." },
    controls(X) {
      const r = X.r, o = r.options, rims = o.rims || [], curTir = String(X.cur("tir") || "");
      const rimSel = rims.length ? stuSel("Rim", rims.map((x) => [x.file, x.label]), (rims.find((x) => curTir.endsWith(x.name)) || {}).file, (v) => { const m = rims.find((x) => x.file === v); X.st.set.tir = m.file; X.st.set.lam = m.lambda_mu; X.changed(); }) : null;
      return [el("h4", {}, "Pressures (hot)"),
        stuRow("Front", stuSel("Front pressure", stuOpts(o.pressures, X.cur("p_f"), psi), X.cur("p_f"), (v) => X.set("p_f", v))),
        stuRow("Rear", stuSel("Rear pressure", stuOpts(o.pressures, X.cur("p_r"), psi), X.cur("p_r"), (v) => X.set("p_r", v))),
        el("p", { class: "stu-note" }, r.pressure_moves_grip ? "This fit has the TTC pressure terms: pressure moves the grip, the cornering stiffness and the vertical stiffness." : "This fit has no pressure terms: pressure only moves the vertical stiffness."),
        rimSel ? el("h4", {}, "Wheel") : null, rimSel ? stuRow("Rim", rimSel) : null,
        rimSel ? el("p", { class: "stu-note" }, "Each rim has its own TTC fit and its own rig-to-track grip scale λ, both calibrated to the same 5.159 s skidpad.") : null].filter(Boolean);
    },
    outputs(X) {
      const r = X.r, s = r.static, cf = r.combined.front, cr = r.combined.rear;
      return [el("h4", {}, "At each axle's static load"),
        stuKv("Front load / rear load", `${fmtN(s.Fz_front)} / ${fmtN(s.Fz_rear)} N`),
        stuKv("Peak Fy front / rear", `${fmtN(cf.peak_fy)} / ${fmtN(cr.peak_fy)} N`),
        stuKv("μ front / rear", `${fmtN(cf.peak_fy / s.Fz_front, 2)} / ${fmtN(cr.peak_fy / s.Fz_rear, 2)}`),
        stuKv("Peak Fx drive / brake (rear)", `${fmtN(cr.peak_fx_drive)} / ${fmtN(cr.peak_fx_brake)} N`),
        stuKv("Static camber F / R", `${fmtN(s.camber_front, 2)}° / ${fmtN(s.camber_rear, 2)}°`),
        r.vertical ? stuKv("Vertical stiffness F / R", `${fmtN(r.vertical.front / 175.127)} / ${fmtN(r.vertical.rear / 175.127)} lbf/in`) : null,
        stuKv("Rig-to-track scale λ", fmtN(r.lambda_mu, 3)), stuKv("Radius × width", `${fmtN(r.radius / 0.0254, 1)} × ${fmtN(r.width / 0.0254, 1)} in`),
        ...wheelRows(r.wheel)].filter(Boolean);
    },
    steps: [
      { name: "Slip angle", foot: "MF 6.1 PURE LATERAL FORCE · λ APPLIED · TURN-RELATIVE CAMBER 0° · THE SAME TIRE THE LAP AND THE MULTIBODY CAR USE",
        head(X) { const r = X.r, s = r.static, i = r.curves.reduce((b, c, k) => (Math.abs(c.Fz - s.Fz_rear) < Math.abs(r.curves[b].Fz - s.Fz_rear) ? k : b), 0), c = r.curves[i];
          const pk = Math.max(...c.Fy), ak = r.alpha_deg[c.Fy.indexOf(pk)];
          return [`At ${fmtN(c.Fz)} N the tire peaks at ${fmtN(pk)} N, ${fmtN(ak, 1)}° of slip.`, `A tire makes cornering force by rolling at an angle to where it points: the tread in the contact patch is dragged sideways, first sticking (the linear part), then sliding from the back of the patch forward until the force tops out. Twice the load gives less than twice the force: that is load sensitivity, and why load transfer costs grip.`]; },
        draw(X, dt) {
          const r = X.r, s = r.static, a = 13 * Math.sin((X.st.t += X.st.play ? dt * 0.7 : 0)), fz = s.Fz_rear, fy = fyAt(r, a, fz);
          // the tire from above, slip angle between where it points and where it goes
          const ox = 250, oy = 360, th = a * Math.PI / 180;
          X.c2.save(); X.c2.translate(ox, oy); X.c2.rotate(-th);
          X.box(-55, -150, 110, 300, "#0b1633", "rgba(201,214,238,.7)", 22);
          for (let k = -6; k <= 6; k++) X.line([-55, k * 22], [55, k * 22], "rgba(201,214,238,.18)", 2);
          X.c2.restore();
          X.arrow(ox, oy + 210, ox, oy - 220, "rgba(255,255,255,.45)", 2); X.txt("POINTS", ox + 8, oy - 205, { font: STU_MONO(600, 11), col: WS_C.dim });
          const vx = ox + 200 * Math.sin(th), vy = oy - 200 * Math.cos(th); X.arrow(ox, oy, vx, vy, "#7fb0ff", 3); X.txt("GOES", vx + 8, vy, { font: STU_MONO(600, 11), col: "#7fb0ff" });
          // the contact patch: stuck front part, sliding rear part
          const sl = Math.min(1, Math.abs(a) / 10), pw = 60, pl = 140;
          X.c2.fillStyle = "rgba(45,212,191,.55)"; X.c2.fillRect(ox - pw / 2, oy - pl / 2, pw, pl * (1 - sl)); X.c2.fillStyle = "rgba(238,105,33,.6)"; X.c2.fillRect(ox - pw / 2, oy - pl / 2 + pl * (1 - sl), pw, pl * sl);
          X.arrow(ox, oy, ox - Math.sign(a) * Math.min(170, Math.abs(fy) / 9), oy, WS_C.orange, 5);
          X.tag(`SLIP ${fmtN(a, 1)}° · FY ${fmtN(Math.abs(fy))} N`, ox, 90, WS_C.orange, "center");
          X.txt("TEAL: TREAD STICKING · ORANGE: SLIDING", ox, 650, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
          const C = X.chart(520, 70, 700, 540, r.curves.map((c, k) => ({ pts: X.pts(r.alpha_deg, c.Fy), col: LOADC[k % LOADC.length], w: Math.abs(c.Fz - fz) < 130 ? 3.4 : 2, label: `${fmtN(c.Fz)} N`, lab: [r.alpha_deg[r.alpha_deg.length - 1], c.Fy[c.Fy.length - 1]], ldy: -6 })),
            { xl: "SLIP ANGLE [°]", yl: "LATERAL FORCE FY [N] · ONE TIRE, EACH LOAD", mark: a, zero: false });
          X.dot(C, a, fy, "#fff", `${fmtN(fy)} N`);
        } },
      { name: "Load and camber", foot: "PEAK FY / FZ FROM THE MF 6.1 TABLES THE LAP USES · CAMBER TURN-RELATIVE: − TOP LEANS INTO THE TURN",
        head(X) { const r = X.r, s = r.static, mu = (fz) => stuLerp(fz, r.load.Fz, r.load.mu), g = r.camber, best = g.gamma_deg[g.mu_rear.indexOf(Math.max(...g.mu_rear))];
          return [`μ falls from ${fmtN(mu(300), 2)} at 300 N to ${fmtN(mu(1500), 2)} at 1500 N; the rear grips best at ${best > 0 ? "+" : ""}${fmtN(best, 1)}° turn-relative${best > 0 ? " (top leaning out of the turn: the TTC fit's peak sits on that side, so treat it as a question for the fit, not a setting)" : ""}.`, `Load sensitivity is why a car with less load transfer corners faster: moving load from the inside tire to the outside one loses more on the inside than the outside gains. Camber leaning the top of the tire into the turn adds camber thrust; the suspension studio's shims set where it starts.`]; },
        draw(X) {
          const r = X.r, s = r.static, L = r.load, g = r.camber;
          const A = X.chart(90, 70, 520, 520, [{ pts: X.pts(L.Fz, L.mu), col: WS_C.orange, w: 3, label: "μ = PEAK FY / FZ" }], { xl: "VERTICAL LOAD [N]", yl: "FRICTION COEFFICIENT (PEAK)", zero: false });
          X.dot(A, s.Fz_front, stuLerp(s.Fz_front, L.Fz, L.mu), STU_COL.a, "FRONT STATIC"); X.dot(A, s.Fz_rear, stuLerp(s.Fz_rear, L.Fz, L.mu), STU_COL.c, "REAR STATIC", -10);
          const B = X.chart(720, 70, 500, 520, [{ pts: X.pts(g.gamma_deg, g.mu_front), col: STU_COL.a, w: 3, label: "FRONT", lab: [g.gamma_deg[0], g.mu_front[0]], lalign: "left", ldx: 6 }, { pts: X.pts(g.gamma_deg, g.mu_rear), col: STU_COL.c, w: 3, label: "REAR", lab: [g.gamma_deg[g.gamma_deg.length - 1], g.mu_rear[g.mu_rear.length - 1]], ldy: 16 }],
            { xl: "CAMBER [°] · − TOP INTO THE TURN", yl: "μ AT EACH AXLE'S STATIC LOAD", zero: false, xfmt: (v) => fmtN(v, 1) });
          X.dot(B, s.camber_front, stuLerp(s.camber_front, g.gamma_deg, g.mu_front), STU_COL.a, `STATIC ${fmtN(s.camber_front, 2)}°`);
          X.txt("STATIC CAMBER IS BODY-RELATIVE; IN A CORNER ROLL AND CAMBER GAIN MOVE THE OUTSIDE TIRE ALONG THIS CURVE", 640, 668, { align: "center", font: STU_MONO(500, 11.5), col: WS_C.dim });
        } },
      { name: "Combined slip", foot: "MF 6.1 COMBINED SLIP (OR A FRICTION ELLIPSE WHERE THE FIT HAS NO LONGITUDINAL DATA) · EACH AXLE'S STATIC LOAD",
        head(X) { const r = X.r, c = r.combined.rear; return [`Braking at the limit leaves the rear tire no lateral grip; at half its braking peak it keeps ${fmtN(100 * stuLerp(-c.peak_fx_brake / 2, c.Fx, c.Fy) / c.peak_fy)} %.`, "A tire has one budget of grip: the longitudinal force it gives for driving or braking comes out of what it has for cornering. Trail-braking and early throttle live on this curve."]; },
        draw(X, dt) {
          const r = X.r, F = r.combined.front, R_ = r.combined.rear, ph = (X.st.t += X.st.play ? dt * 0.5 : 0);
          const mx = Math.max(F.peak_fy, R_.peak_fy, R_.peak_fx_drive, R_.peak_fx_brake, F.peak_fx_brake) * 1.12;
          const env = (c) => [...X.pts(c.Fx, c.Fy), ...X.pts(c.Fx.slice().reverse(), c.Fy.slice().reverse().map((v) => -v))];
          const A = X.chart(140, 70, 560, 560, [{ pts: env(F), col: STU_COL.a, w: 3, label: "FRONT", lab: [0, F.peak_fy], ldx: 40 }, { pts: env(R_), col: STU_COL.c, w: 3, label: "REAR", lab: [0, -R_.peak_fy], ldx: 40, ldy: 18 }],
            { xr: [-mx, mx], yr: [-mx, mx], xl: "LONGITUDINAL FX [N] · BRAKE ← → DRIVE", yl: "LATERAL FY [N]" });
          const u = Math.sin(ph), fx = u > 0 ? u * R_.peak_fx_drive : u * R_.peak_fx_brake, fy = stuLerp(fx, R_.Fx, R_.Fy) * (Math.cos(ph * 0.5) > 0 ? 1 : -1);
          X.dot(A, fx, fy, "#fff", `${fmtN(fx)} / ${fmtN(fy)} N`);
          const bx = 800;
          X.bars(bx, 120, 440, [{ label: "FRONT FY PEAK", parts: [{ v: F.peak_fy, col: STU_COL.a }] }, { label: "FRONT BRAKE", parts: [{ v: F.peak_fx_brake, col: STU_COL.a }] }, { label: "REAR FY PEAK", parts: [{ v: R_.peak_fy, col: STU_COL.c }] },
            { label: "REAR DRIVE", parts: [{ v: R_.peak_fx_drive, col: STU_COL.c }] }, { label: "REAR BRAKE", parts: [{ v: R_.peak_fx_brake, col: STU_COL.c }] }], { lw: 150 });
          X.txt("ONE TIRE AT ITS AXLE'S STATIC LOAD [N]", bx, 100, { font: STU_MONO(500, 11), col: WS_C.dim });
        } },
      { name: "Stiffness", foot: "VERTICAL RATES: B13 TIRE TEST (PRESSURE × LOAD) · CORNERING STIFFNESS: MF 6.1 SLOPE AT ZERO SLIP",
        head(X) { const r = X.r, v = r.vertical; return v ? [`Vertical stiffness ${fmtN(v.front / 175.127)} lbf/in front, ${fmtN(v.rear / 175.127)} lbf/in rear at these pressures.`, "The tire is the first spring in the suspension: it sits in series with the springs, so a softer tire lowers the ride and roll rates the suspension studio shows. More pressure stiffens it; more load stiffens it too."] : ["No vertical-stiffness table in the config.", ""]; },
        draw(X) {
          const r = X.r, v = r.vertical;
          if (v) {
            const A = X.chart(90, 70, 520, 520, v.rates.map((row, k) => ({ pts: X.pts(v.loads, row.map((x) => x / 175.127)), col: LOADC[k + 1], w: 3, label: psi(v.pressures[k]) })), { xl: "LOAD [N]", yl: "TIRE VERTICAL RATE [LBF/IN] · B13", zero: false });
            const fzF = r.static.Fz_front, fzR = r.static.Fz_rear;
            X.dot(A, Math.max(fzF, v.loads[0]), v.front / 175.127, STU_COL.a, "FRONT NOW"); X.dot(A, Math.max(fzR, v.loads[0]), v.rear / 175.127, STU_COL.c, "REAR NOW", -10);
          }
          const L = r.load;
          X.chart(720, 70, 500, 520, [{ pts: X.pts(L.Fz, L.C_alpha_N_per_deg), col: WS_C.orange, w: 3, label: "CORNERING STIFFNESS" }], { xl: "LOAD [N]", yl: "N OF LATERAL FORCE PER DEGREE OF SLIP" });
          X.txt("OUTSIDE THE TABLE THE RATE IS HELD AT THE NEAREST MEASURED POINT", 360, 668, { align: "center", font: STU_MONO(500, 11), col: WS_C.dim });
        } },
      { name: "Around a lap", needs: "lap", foot: "THE LAP SIMULATION'S WHEEL LOADS AND CAMBER · DOT: WHERE THE CAR IS · BOXES SCALED BY LOAD",
        head(X) { const L = X.lap(X.st.event); if (!L) return [`Driving the ${X.st.event} lap…`, "Every tire's load and camber along the lap, from the same quasi-steady model."];
          const c = L.channels, mx = Math.max(...c.Fz_fo), mxr = Math.max(...c.Fz_ro);
          return [`${X.st.event[0].toUpperCase() + X.st.event.slice(1)} in ${fmtN(L.time, 3)} s: the outside front peaks at ${fmtN(mx)} N, the outside rear at ${fmtN(mxr)} N.`, "Outside and inside are relative to each corner. Load swings from tire to tire with every turn and every stop; the less a tire carries, the more of its grip each newton of load is worth."]; },
        draw(X, dt) {
          const L = X.lap(X.st.event), c = L.channels, P = X.playS(L, dt), s = P.s, S_ = c.s[c.s.length - 1];
          X.trackMap(L, 50, 70, 360, 300, c.Fz_fo, s, { legend: "COLOUR: OUTSIDE-FRONT LOAD (BLUE LOW, RED HIGH)" });
          const Fz = (k) => stuLerp(s, c.s, c["Fz_" + k]), st0 = X.r.static, ref = { fo: st0.Fz_front, fi: st0.Fz_front, ro: st0.Fz_rear, ri: st0.Fz_rear };
          corners.forEach(([k, n], i) => { const x = 80 + (i % 2) * 170, y = 450 + Math.floor(i / 2) * 120, f = Fz(k), sc = Math.sqrt(Math.max(f, 0) / ref[k]);
            X.box(x + 50 - 30 * sc, y + 40 - 45 * sc, 60 * sc, 90 * sc, f > ref[k] ? "rgba(238,105,33,.6)" : "rgba(127,176,255,.5)");
            X.txt(`${n}`, x + 50, y - 12, { align: "center", font: STU_MONO(600, 10.5), col: WS_C.dim }); X.txt(`${fmtN(f)} N · ${fmtN(stuLerp(s, c.s, c["camber_" + k]), 1)}°`, x + 50, y + 105, { align: "center", font: STU_MONO(700, 12), col: "#fff" }); });
          X.chart(500, 70, 720, 250, corners.map(([k, n], i) => ({ pts: X.pts(c.s, c["Fz_" + k]), col: STU_SERIES[i], w: 1.8, label: k.toUpperCase(), lab: [S_ * (0.2 + 0.2 * i), stuLerp(S_ * (0.2 + 0.2 * i), c.s, c["Fz_" + k])] })), { xr: [0, S_], xl: "DISTANCE [M]", yl: "WHEEL LOAD [N]", mark: s });
          X.chart(500, 390, 720, 230, corners.map(([k], i) => ({ pts: X.pts(c.s, c["camber_" + k]), col: STU_SERIES[i], w: 1.6 })), { xr: [0, S_], xl: "DISTANCE [M]", yl: "CAMBER TO THE ROAD [°] · − LEANS INTO THE TURN", mark: s, zero: false });
        } },
      { name: "Setup", needs: "sweep", foot: "ACCELERATION + SKIDPAD + AUTOCROSS · EACH PRESSURE A FULL RUN OF THE LAP SIMULATION",
        head(X) { const W_ = X.st.sweep; if (!W_) return ["Setup: step the front or rear pressure.", "Acceleration, skidpad and autocross for each pressure, everything else as set. Press Run the sweep."];
          const b = W_.rows.reduce((a, x) => (x.points > a.points ? x : a), W_.rows[0]); return [`Best ${W_.key.includes("front") ? "front" : "rear"} pressure: ${psi(b.value)}, ${fmtN(b.points, 1)} points.`, W_.rows.map((x) => `${psi(x.value)}: ${fmtN(x.points, 1)}`).join(" · ")]; },
        draw(X) { X.sweepBars((k, v) => psi(v)); } },
    ],
  });
}
