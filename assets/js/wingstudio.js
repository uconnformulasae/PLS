/* Wing studio: design a wing step by step, in the look of the wing story (navy blueprint, mono tags, chapter bar),
   and see the story's information computed for YOUR wing instead of told:

     1 Sections   the airfoil of each element (CAD, a NACA code or pasted coordinates; thickness, camber, chord)
     2 Angles     each element's angle of attack, and its gap and overlap to the element ahead (the slot)
     3 Mesh       panels on each section, the grid the air is sampled on, speed and ground
     4 Results    downforce, pressure, slots, tip vortex and induced drag, endplates, ground effect (front),
                  and what the wing does to the lap once it is written into the car
     5 Flow       the air around the wing (particles and pressure from the solve), the drag breakdown, and the
                  whole car: both wings on its side view, their downforce, induced drag, centre of pressure and balance
                  (this replaced the old 2-D lattice-Boltzmann tunnel, whose loads were per metre of a slice)

   The design is the wing designer's (WD in wings.js): editing here edits there.
   Loads: lapsim_web.wing_stack / wing_flow (2-D panel method on the meshed sections, per stretch of span), then
   the finite-span and endplate correction of wdFinite, and a skin-friction estimate for profile drag. Every
   result is set beside the CAD wing solved on the same mesh, so the change is like for like.
   Uses the colours and helpers of wingstory.js (loaded before this file). */
"use strict";

const STU = { wing: "rear_wing", step: 0, el: null, sub: 0, view: "particles",
  mesh: { panels: 100, grid: "medium", pad: 0.8 }, speed: 15, ground: true, cache: {}, res: null, key: null, busy: false, err: null, lap: null };
const STU_GRIDS = { coarse: [90, 54], medium: [130, 78], fine: [180, 106] };
const STU_STEPS = [["sections", "Sections"], ["angles", "Angles"], ["mesh", "Mesh"], ["results", "Results"], ["flow", "Flow & drag"]];
const STU_SUBS = (wing) => [["push", "Downforce"], ["pressure", "Pressure"], ["slots", "Slots"], ["tip", "Tip vortex"], ["plates", "Endplates"]]
  .concat(wing === "front_wing" ? [["ground", "Ground effect"]] : []).concat([["lap", "On the lap"]]);
const STU_EL_COL = ["#ee6921", "#ffffff", "#2dd4bf", "#7c9cff", "#facc15"];

/* ------------------------------------------------------------------ geometry: sections, placing, meshing */
function stuSplit(u) {                                    // a unit section -> upper and lower surface, each from the LE to the TE
  const le = u.reduce((a, p, i) => (p[0] < u[a][0] ? i : a), 0);
  return { up: u.slice(0, le + 1).reverse(), lo: u.slice(le).concat([u[0]]) };
}
function stuResample(u, n) {                              // n points on each surface, cosine spaced (dense at the LE and TE)
  const { up, lo } = stuSplit(u), ux = up.map((p) => p[0]), uy = up.map((p) => p[1]), lx = lo.map((p) => p[0]), ly = lo.map((p) => p[1]), top = [], bot = [];
  for (let i = 0; i < n; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / (n - 1))); top.push([x, interp(x, ux, uy)]); bot.push([x, interp(x, lx, ly)]); }
  return top.reverse().concat(bot.slice(1));
}
function stuShape(u) {                                    // thickness and camber of a unit section, and where they peak
  const { up, lo } = stuSplit(u), ux = up.map((p) => p[0]), uy = up.map((p) => p[1]), lx = lo.map((p) => p[0]), ly = lo.map((p) => p[1]);
  let t = 0, xt = 0, c = 0, xc = 0; const camber = [];
  for (let i = 0; i <= 60; i++) { const x = 0.5 * (1 - Math.cos(Math.PI * i / 60)), a = interp(x, ux, uy), b = interp(x, lx, ly), m = (a + b) / 2;
    camber.push([x, m]); if (a - b > t) { t = a - b; xt = x; } if (Math.abs(m) > Math.abs(c)) { c = m; xc = x; } }
  return { t, xt, c, xc, camber };
}
const stuGeo = (name, design = true) => { if (design) { const e = wdEl(name); return { name, unit: e.unit, le: e.le, chord: e.chord, angle: e.angle, inv: e.inverted, span: e.span }; }
  const b = wdBase(name); return { name, unit: b.unit, le: b.le, chord: b.chord, angle: b.angle_deg, inv: b.inverted !== false, span: b.span }; };
function stuPlace(g, u = g.unit, dz = 0) {                // unit section -> on the car [m]
  const a = g.angle * Math.PI / 180, ex = [Math.cos(a), Math.sin(a)], ez = [-Math.sin(a), Math.cos(a)], s = g.inv ? -1 : 1;
  return u.map(([x, y]) => [g.le[0] + g.chord * (x * ex[0] + s * y * ez[0]), g.le[1] + dz + g.chord * (x * ex[1] + s * y * ez[1])]);
}
const stuMesh = (g, dz = 0) => stuPlace(g, stuResample(g.unit, Math.round(STU.mesh.panels / 2) + 1), dz);
const stuNames = (wing) => wdBaseEls().filter((e) => e.wing === wing).map((e) => e.name);
const stuMainZone = (wing) => wdZones(wing).reduce((a, z) => (z.elements.length > a.elements.length ? z : a));
const stuRear = (p) => p.reduce((a, q) => (q[0] > a[0] ? q : a));

/* ------------------------------------------------------------------ the solve (cached on the design and the mesh) */
const stuRho = () => (GEO().air_density || 1.12);
function stuKey() { return JSON.stringify([STU.mesh, STU.speed, STU.ground, WD.load()]); }
async function stuCall(fn, args) { const k = fn + JSON.stringify(args); if (!STU.cache[k]) STU.cache[k] = call(fn, args).catch((e) => { delete STU.cache[k]; throw e; }); return STU.cache[k]; }
async function stuStrips(wing, design) {                   // whole-span 2-D load: each stretch of span solved, times its width
  let tot = 0; const zones = [];
  for (const z of wdZones(wing)) { const gs = z.elements.map((n) => stuGeo(n, design));
    const r = await stuCall("wing_stack", [z.elements, STU.speed, stuRho(), null, 0, wing === "front_wing" ? STU.ground : true, gs.map((g) => stuMesh(g)), gs.map((g) => g.chord)]);
    tot += r.downforce_N_per_m * z.width; zones.push({ zone: z, r }); }
  return { total: tot, zones };
}
async function stuSolve(force) {
  const key = stuKey() + STU.wing;
  if (STU.res && STU.key === key && !force) return STU.res;
  if (STU.busy) return STU.busy;
  STU.err = null;
  STU.busy = (async () => {
    const wing = STU.wing, z = stuMainZone(wing), gs = z.elements.map((n) => stuGeo(n, true)), [nx, nz] = STU_GRIDS[STU.mesh.grid], ground = wing === "front_wing" ? STU.ground : true;
    setStatus("Solving the wing in your browser…", "busy");
    const flow = await stuCall("wing_flow", [z.elements, STU.speed, stuRho(), ground, nx, nz, STU.mesh.pad, gs.map((g) => stuMesh(g))]);
    const out = { wing, flow, zone: z };
    for (const w of ["front_wing", "rear_wing"]) out[w] = { design: await stuStrips(w, true), base: await stuStrips(w, false) };
    if (wing === "front_wing") {                          // ground effect: the main stretch raised and lowered
      const low = Math.min(...gs.flatMap((g) => stuMesh(g).map((p) => p[1]))), sweep = [];
      for (const h of [0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4]) {
        const r = await stuCall("wing_stack", [z.elements, STU.speed, stuRho(), null, 0, true, gs.map((g) => stuMesh(g, h - low)), gs.map((g) => g.chord)]);
        sweep.push({ h, n: r.downforce_N_per_m }); }
      const free = await stuCall("wing_stack", [z.elements, STU.speed, stuRho(), null, 0, false, gs.map((g) => stuMesh(g)), gs.map((g) => g.chord)]);
      out.ground = { sweep, low, at: flow.downforce_N_per_m, free: free.downforce_N_per_m };
    }
    STU.res = out; STU.key = key; setStatus("Wing solved.", "ok");
    return out;
  })().catch((e) => { STU.err = String(e.message || e); setStatus("The wing could not be solved: " + STU.err, "err"); throw e; }).finally(() => { STU.busy = false; });
  return STU.busy;
}
/* Both wings on the car: downforce (finite span and endplates), induced drag, centre of pressure and the wings' front
   balance, for the design and the CAD. x is rearward from the front axle. */
function stuCar(res) {
  const q = 0.5 * stuRho() * STU.speed ** 2, T = GEO().tunnel || {}, wb = T.wheels ? T.wheels.wheelbase : 1.53;
  const one = (w, design) => { const f = wdFinite(w, design), L = res[w][design ? "design" : "base"].total * f.keep, gs = stuNames(w).map((n) => stuGeo(n, design));
    const x = gs.reduce((s, g) => s + (g.le[0] + 0.25 * g.chord * Math.cos(g.angle * Math.PI / 180)) * g.chord, 0) / gs.reduce((s, g) => s + g.chord, 0);
    return { L, Di: L * L / (q * f.area * Math.PI * f.ARe), x }; };
  const mk = (design) => { const F = one("front_wing", design), R = one("rear_wing", design), L = F.L + R.L, xcp = (F.L * F.x + R.L * R.x) / (L || 1);
    return { F, R, L, Di: F.Di + R.Di, xcp, front: 1 - xcp / wb }; };
  return { now: mk(true), cad: mk(false), wb };
}
/* The numbers the story quotes, for the solved design. */
function stuFacts(res) {
  const w = res.wing, f1 = wdFinite(w, true), f0 = wdFinite(w, false), q = 0.5 * stuRho() * STU.speed ** 2, D = res[w].design, B = res[w].base;
  const est = D.total * f1.keep, base = B.total * f0.keep;
  const Di = (L, ARe) => L * L / (q * f1.area * Math.PI * ARe);
  const els = res.flow.elements.map((e) => { const g = stuGeo(e.name), sorted = e.cp.slice().sort((a, b) => a - b);
    return Object.assign({}, e, { span: g.span, profile: e.profile_drag_N_per_m * g.span, angle: g.angle, cpLow: sorted[Math.floor(0.03 * sorted.length)] }); });   // cpLow: ignores a one-panel spike at a sharp corner
  const profile = els.reduce((t, e) => t + e.profile, 0), induced = Di(est, f1.ARe), inducedBase = Di(base, f0.ARe);
  const keepH = (h) => { const ARe = f1.AR * (1 + 1.9 * h / f1.span); return { ARe, keep: ARe / (ARe + 2) }; };
  const slots = []; const gs = res.zone.elements.map((n) => stuMesh(stuGeo(n)));
  for (let i = 0; i + 1 < gs.length; i++) { const te = stuRear(gs[i]); let best = 1e9, p = te; gs[i + 1].forEach((q2) => { const d = Math.hypot(q2[0] - te[0], q2[1] - te[1]); if (d < best) { best = d; p = q2; } });
    slots.push({ a: res.zone.elements[i], b: res.zone.elements[i + 1], at: [(te[0] + p[0]) / 2, (te[1] + p[1]) / 2], gap: best }); }
  return { w, q, f1, f0, est, base, change: base ? est / base - 1 : 0, strip: D.total, els, profile, induced, inducedBase, drag: profile + induced, keepH, slots,
    minCp: els.reduce((a, e) => (e.min_cp < a.min_cp ? e : a)), Di };
}

/* ------------------------------------------------------------------ the card */
V("aero", "wingstudio", "Wing studio", "Design the wing step by step: the airfoils, their angles, the mesh, then the downforce, pressure, slots, tip vortex, endplates and drag of YOUR wing, solved in your browser, with the air around it and both wings on the whole car.", (b, ctx) => {
  if (!wdBaseEls().length || !wdBaseEls()[0].le) throw new Error("the wing sections are not in this build");
  if (!STU.el || wdBase(STU.el).wing !== STU.wing) STU.el = stuNames(STU.wing)[0];
  const lbl = STU.wing === "front_wing" ? "FRONT WING" : "REAR WING";
  const head = el("div", { class: "stu-head" }), steps = el("div", { class: "stu-steps" }), title = el("div", { class: "stu-title" });
  const cv = el("canvas", { class: "stu-canvas" }), stage = el("div", { class: "stu-stage" }, cv), side = el("div", { class: "stu-side" }), foot = el("div", { class: "stu-foot" });
  const root = el("section", { class: "panel bp stu" }, el("i", { class: "tick tl" }), el("i", { class: "tick tr" }), el("i", { class: "tick bl" }), el("i", { class: "tick br" }),
    head, steps, title, el("div", { class: "stu-body" }, stage, side), foot);
  b.append(root);
  const redraw = () => { drawHead(); drawSteps(); drawTitle(); drawSide(); drawFoot(); };
  const changed = () => { WD.cache = {}; STU.lap = null; const d = CARDS.get("wingdesign"); if (d && d.ctx.local) { try { d.ctx.local(); } catch (e) { /* not drawn */ } } redraw(); };

  function drawHead() {
    head.replaceChildren(el("span", { class: "stu-tag" }, `CT-17 ${lbl}`), el("span", { class: "stu-view" }, STU_STEPS[STU.step][1].toUpperCase() + (STU.step === 3 ? " · " + STU_SUBS(STU.wing)[STU.sub][1].toUpperCase() : "")),
      el("div", { class: "rc-seg small" }, [["rear_wing", "Rear wing"], ["front_wing", "Front wing"]].map(([w, t]) => el("button", { class: STU.wing === w ? "on" : "", onclick: () => { if (STU.wing === w) return; STU.wing = w; STU.el = stuNames(w)[0]; STU.sub = 0; STU.res = null; cam.ok = false; P = []; render(); } }, t))),
      el("img", { src: "assets/img/logo.png", alt: "UConn Formula SAE", class: "stu-logo" }));
  }
  function drawSteps() {
    steps.replaceChildren(...STU_STEPS.map(([id, t], i) => el("button", { class: (i === STU.step ? "on " : "") + (i < STU.step ? "done" : ""), onclick: () => go(i) }, el("i", {}), el("span", {}, `${i + 1} · ${t}`))));
  }
  function go(i) { STU.step = i; cam.ok = false; if (i >= 3) stuSolve().then(() => { if (cv.isConnected) redraw(); }, () => { if (cv.isConnected) redraw(); }); redraw(); }

  // ---------------------------------------------------------------- headline for each step: what it is, computed
  function headline() {
    const s = STU.step, g = stuGeo(STU.el), sh = stuShape(g.unit), names = stuNames(STU.wing);
    if (s === 0) { const d = WD.load().els[STU.el] || {}; return [`${STU.el}: ${fmtN(100 * sh.t, 1)} % thick, ${fmtN(100 * Math.abs(sh.c), 1)} % camber.`,
      `${fmtN(g.chord * 1e3)} mm chord, ${d.naca ? "NACA " + d.naca : d.coords ? "pasted coordinates" : "the CAD section"}${d.thick && d.thick !== 1 ? `, thickness × ${d.thick}` : ""}${d.camber && d.camber !== 1 ? `, camber × ${d.camber}` : ""}. Thickest at ${fmtN(100 * sh.xt)} % of the chord.`]; }
    if (s === 1) { const gs = names.map((n) => stuGeo(n)); const z = stuMainZone(STU.wing).elements.map((n) => stuMesh(stuGeo(n))), gaps = [];
      for (let i = 0; i + 1 < z.length; i++) { const te = stuRear(z[i]); gaps.push(Math.min(...z[i + 1].map((p) => Math.hypot(p[0] - te[0], p[1] - te[1])))); }
      return [gs.map((x) => `${x.name} ${fmtN(x.angle, 1)}°`).join(", ") + ".", gaps.length ? `Slots, narrowest gap: ${gaps.map((x, i) => `${names[i]}→${names[i + 1]} ${fmtN(x * 1e3, 1)} mm`).join(" · ")}.` : "One element: no slots."]; }
    if (s === 2) { const [nx, nz] = STU_GRIDS[STU.mesh.grid], n = stuMainZone(STU.wing).elements.length; return [`${n * STU.mesh.panels} panels, ${nx * nz} points of air.`,
      `${STU.mesh.panels} panels on each section, bunched at the leading and trailing edges where the pressure changes fastest. ${STU.speed} m/s${STU.wing === "front_wing" ? (STU.ground ? ", over the road" : ", in free air") : ""}.`]; }
    if (!STU.res || STU.res.wing !== STU.wing) return [STU.err ? "The wing could not be solved." : "Solving your wing…", STU.err || "The first solve starts the simulation engine in this page (about 15 s)."];
    const F = stuFacts(STU.res), v = `${fmtN(STU.speed * 3.6)} km/h`, chg = (x) => `${x >= 0 ? "+" : ""}${fmtN(100 * x, 1)} %`;
    if (s === 4) return [`${fmtN(F.est)} N down, ${fmtN(F.drag, 1)} N drag.`, `L/D ${fmtN(F.est / F.drag, 1)} at ${v}: ${fmtN(F.profile, 1)} N skin friction, ${fmtN(F.induced, 1)} N induced by the tip vortices.`];
    const sub = STU_SUBS(STU.wing)[STU.sub][0];
    if (sub === "push") return [`${fmtN(F.est)} N of downforce at ${v}.`, `${chg(F.change)} against the CAD wing on the same mesh. 2-D strips ${fmtN(F.strip)} N, of which a wing of this span with these endplates keeps ${fmtN(100 * F.f1.keep)} %.`];
    if (sub === "pressure") { const e = F.minCp, i = e.cp.indexOf(e.min_cp), xs = e.cp_x, f = (xs[i] - Math.min(...xs)) / ((Math.max(...xs) - Math.min(...xs)) || 1), where = f < 0.15 ? "leading edge" : f > 0.85 ? "trailing edge" : "middle";
      return ["Slow on top, fast below.", `Strongest suction: Cp ${fmtN(e.min_cp, 1)} at ${e.name}'s ${where}. That suction under the wing, against the pressure on top, is the downforce.` + (e.min_cp < -12 ? " Real air separates long before that: the model has no viscosity, so treat this element as overloaded." : "")]; }
    if (sub === "slots") return ["Each slot feeds the next element.", F.slots.length ? F.slots.map((x) => `${x.a}→${x.b} ${fmtN(x.gap * 1e3, 1)} mm`).join(" · ") + ". Shares of the load: " + F.els.map((e) => `${e.name} ${fmtN(100 * e.downforce_N_per_m / STU.res.flow.downforce_N_per_m)} %`).join(", ") + "." : "One element: no slots."];
    if (sub === "tip") return [`${fmtN(F.induced, 1)} N of induced drag.`, `Air spills round the tip and spins. Effective aspect ratio ${fmtN(F.f1.ARe, 2)} (the span alone gives ${fmtN(F.f1.AR, 2)}), with ${fmtN(F.f1.h * 1e3)} mm outer endplates.`];
    if (sub === "plates") { const n0 = F.keepH(0), L0 = F.strip * n0.keep, d0 = F.Di(L0, n0.ARe); return ["Endplates fence the air in.", `Against no plate: ${chg(F.est / L0 - 1)} downforce, ${chg(F.induced / d0 - 1)} induced drag.`]; }
    if (sub === "ground") { const G = STU.res.ground; return [`${fmtN(100 * (G.at / G.free - 1))} % more than in free air.`, `Lowest point ${fmtN(G.low * 1e3)} mm off the road. Downforce per metre of span against height, your section.`]; }
    if (sub === "lap") return STU.lap && STU.lap.after ? [`${STU.lap.dPts >= 0 ? "+" : ""}${fmtN(STU.lap.dPts, Math.abs(STU.lap.dPts) < 1 ? 2 : 1)} points at Michigan.`, "Your wing, written into the car's aero inputs and run on all four events."] :
      ["What is it worth on the lap?", "Write this wing into the car's aero inputs (downforce, drag and mass), and run the full-car simulation."];
    return ["", ""];
  }
  function drawTitle() { const [h, s] = headline(); title.replaceChildren(el("h2", {}, h), el("p", {}, s)); title.classList.remove("in"); void title.offsetWidth; title.classList.add("in"); }

  // ---------------------------------------------------------------- side panel: the controls of each step
  const row = (label, input, unit = "") => el("label", { class: "stu-row" }, el("span", {}, label), input, el("small", {}, unit));
  const num = (v, on, a = {}) => numIn(v, on, Object.assign({ class: "stu-num" }, a));
  function chips() { return el("div", { class: "stu-chips" }, stuNames(STU.wing).map((n, i) => el("button", { class: n === STU.el ? "on" : "", style: `--c:${STU_EL_COL[i % 5]}`, onclick: () => { STU.el = n; redraw(); } }, n))); }
  function drawSide() {
    const s = STU.step, kids = [];
    if (s === 0) {
      const e = wdEl(STU.el), d = WD.load().els[STU.el] || {};
      const sec = el("input", { type: "text", value: d.naca || "", placeholder: "CAD section", class: "stu-num", style: "text-align:left" });
      sec.addEventListener("change", () => { try { if (sec.value.trim()) nacaUnit(sec.value); wdPatch(STU.el, { naca: sec.value.trim(), coords: "" }); changed(); } catch (err) { alert(err.message); } });
      const paste = el("textarea", { rows: 4, placeholder: "x y per line, trailing edge → upper surface → leading edge → lower surface (Selig .dat)" }); paste.value = d.coords || "";
      kids.push(el("h4", {}, "The airfoil of each element"), chips(),
        row("NACA 4-digit", sec), row("Chord", num(+(e.chord * 1e3).toFixed(1), (v) => { if (v > 5) { wdPatch(STU.el, { chord: v / 1e3 }); changed(); } }, { min: 10 }), "mm"),
        row("Thickness", num(+(100 * e.thick).toFixed(0), (v) => { if (v > 5) { wdPatch(STU.el, { thick: v / 100 }); changed(); } }, { min: 20, max: 300, step: 5 }), "% of the section's"),
        row("Camber", num(+(100 * e.camber).toFixed(0), (v) => { wdPatch(STU.el, { camber: v / 100 }); changed(); }, { min: 0, max: 300, step: 5 }), "% of the section's"),
        el("details", {}, el("summary", {}, "Paste coordinates"), paste, el("button", { class: "btn small primary", onclick: () => { try { if (paste.value.trim()) pastedUnit(paste.value); wdPatch(STU.el, { coords: paste.value.trim(), naca: "" }); changed(); } catch (err) { alert(err.message); } } }, "Use these coordinates")),
        el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => { const dd = WD.load(); const keep = dd.els[STU.el] || {}; dd.els[STU.el] = { angle: keep.angle, dx: keep.dx, dz: keep.dz }; WD.save(); changed(); } }, "Section back to the CAD"),
          el("button", { class: "btn small primary", onclick: () => go(1) }, "Next: angles →")));
    } else if (s === 1) {
      const names = stuNames(STU.wing);
      kids.push(el("h4", {}, "Angle of attack, trailing edge up"), ...names.map((n, i) => { const e = wdEl(n), r = el("input", { type: "range", min: -10, max: 80, step: 0.5, value: e.angle, class: "stu-range", style: `--c:${STU_EL_COL[i % 5]}` }), o = el("output", {}, fmtN(e.angle, 1) + "°");
        r.oninput = () => { o.textContent = (+r.value).toFixed(1) + "°"; wdPatch(n, { angle: +r.value }); WD.cache = {}; drawTitle(); };
        r.onchange = () => changed();
        return el("div", { class: "stu-slide" }, el("b", { style: `color:${STU_EL_COL[i % 5]}` }, n), r, o); }),
        el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => { names.slice(1).forEach((n) => wdPatch(n, { angle: wdEl(n).angle - 2 })); changed(); } }, "Flaps −2°"),
          el("button", { class: "btn small ghost-light", onclick: () => { names.slice(1).forEach((n) => wdPatch(n, { angle: wdEl(n).angle + 2 })); changed(); } }, "Flaps +2°")),
        el("h4", {}, `Slot of ${STU.el} to the element ahead`), chips());
      const all = wdWingEls(STU.wing), k = all.findIndex((x) => x.name === STU.el), prev = k > 0 ? all[k - 1] : null, e = all[k], bs = e.base;
      if (prev) kids.push(row(`Overlap with ${prev.name}`, num(+((prev.te[0] - e.le[0]) * 1e3).toFixed(1), (v) => { wdPatch(e.name, { dx: prev.te[0] - v / 1e3 - bs.le[0] }); changed(); }), "mm"),
        row(`Height above ${prev.name}'s TE`, num(+((e.le[1] - prev.te[1]) * 1e3).toFixed(1), (v) => { wdPatch(e.name, { dz: prev.te[1] + v / 1e3 - bs.le[1] }); changed(); }), "mm"));
      else kids.push(row("Leading edge above the ground", num(+(e.le[1] * 1e3).toFixed(1), (v) => { wdPatch(e.name, { dz: v / 1e3 - bs.le[1] }); changed(); }, { min: 5 }), "mm"));
      kids.push(el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => go(0) }, "← Sections"), el("button", { class: "btn small primary", onclick: () => go(2) }, "Next: mesh →")));
    } else if (s === 2) {
      const pan = el("select", { class: "stu-num", onchange: () => { STU.mesh.panels = +pan.value; redraw(); } }, [40, 60, 80, 100, 140, 200].map((n) => el("option", { value: n }, n))); pan.value = STU.mesh.panels;
      const grid = el("select", { class: "stu-num", onchange: () => { STU.mesh.grid = grid.value; redraw(); } }, Object.entries(STU_GRIDS).map(([k, [a, c]]) => el("option", { value: k }, `${k} ${a} × ${c}`))); grid.value = STU.mesh.grid;
      const [nx, nz] = STU_GRIDS[STU.mesh.grid], n = stuMainZone(STU.wing).elements.length * STU.mesh.panels;
      kids.push(el("h4", {}, "Panels on the sections"), row("Panels per section", pan),
        el("h4", {}, "Where the air is sampled"), row("Field grid", grid), row("Room around the wing", num(STU.mesh.pad, (v) => { STU.mesh.pad = Math.max(0.3, Math.min(2, v)); redraw(); }, { min: 0.3, max: 2, step: 0.1 }), "× the wing's size"),
        el("h4", {}, "Conditions"), row("Air speed", num(STU.speed, (v) => { STU.speed = Math.max(3, Math.min(45, v)); redraw(); }, { min: 3, max: 45 }), "m/s"),
        STU.wing === "front_wing" ? el("label", { class: "stu-check" }, el("input", { type: "checkbox", checked: STU.ground, onchange: (ev) => { STU.ground = ev.target.checked; redraw(); } }), "Road under the wing (ground effect)") : null,
        el("div", { class: "stu-stats" }, el("span", {}, `${n} panels`), el("span", {}, `${n + stuMainZone(STU.wing).elements.length} unknowns`), el("span", {}, `${nx * nz} field points`)),
        el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => go(1) }, "← Angles"), el("button", { class: "btn small primary", onclick: () => go(3) }, "Solve →")));
    } else if (s === 3) {
      kids.push(el("h4", {}, "What your wing does"), el("div", { class: "stu-subs" }, STU_SUBS(STU.wing).map(([id, t], i) => el("button", { class: i === STU.sub ? "on" : "", onclick: () => { STU.sub = i; redraw(); } }, t))));
      if (STU.res && STU.res.wing === STU.wing) { const F = stuFacts(STU.res), sub = STU_SUBS(STU.wing)[STU.sub][0];
        const kv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));
        if (sub === "push" || sub === "pressure" || sub === "slots") kids.push(kv("Whole wing, your design", `${fmtN(F.est)} N`), kv("CAD wing, same mesh", `${fmtN(F.base)} N`), kv("Change", `${F.change >= 0 ? "+" : ""}${fmtN(100 * F.change, 1)} %`),
          ...F.els.map((e) => kv(`${e.name} · Cl ${fmtN(e.cl, 2)}`, `${fmtN(e.downforce_N_per_m)} N/m`)));
        if (sub === "tip" || sub === "plates") { const pl = wdPlates(STU.wing), o = pl[pl.length - 1];
          kids.push(kv("Span", `${fmtN(F.f1.span * 1e3)} mm`), kv("Aspect ratio · effective", `${fmtN(F.f1.AR, 2)} · ${fmtN(F.f1.ARe, 2)}`), kv("Section downforce kept", `${fmtN(100 * F.f1.keep)} %`), kv("Induced drag", `${fmtN(F.induced, 1)} N`),
            o ? row("Outer endplate height", num(+(o.height * 1e3).toFixed(0), (v) => { if (v > 5) { const d = WD.load(); d.plates[o.name] = Object.assign({}, d.plates[o.name] || {}, { height: v / 1e3 }); WD.save(); changed(); const c = CARDS.get("endplates"); if (c && c.ctx.local) c.ctx.local(); } }, { min: 10 }), "mm") : null); }
        if (sub === "ground") { const G = STU.res.ground; kids.push(kv("Lowest point", `${fmtN(G.low * 1e3)} mm`), kv("Over the road", `${fmtN(G.at)} N/m`), kv("Free air", `${fmtN(G.free)} N/m`)); }
        if (sub === "lap") kids.push(el("div", { class: "stu-btns" }, el("button", { class: "btn small primary", disabled: !!(STU.lap && STU.lap.running), onclick: lapRun }, STU.lap && STU.lap.running ? "Running…" : "Use this wing and run the car")), lapTable());
      }
      kids.push(el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => go(2) }, "← Mesh"), el("button", { class: "btn small primary", onclick: () => go(4) }, "Next: flow & drag →")));
    } else {
      kids.push(el("h4", {}, "Show"), el("div", { class: "stu-subs" }, [["particles", "Air (particles)"], ["pressure", "Pressure field"], ["car", "Whole car"]].map(([k, t]) => el("button", { class: STU.view === k ? "on" : "", onclick: () => { STU.view = k; cam.ok = false; redraw(); } }, t))));
      if (STU.view === "car" && STU.res) { const W = stuCar(STU.res), n = W.now, o = W.cad, kv = (k, v) => el("div", { class: "stu-kv" }, el("span", {}, k), el("b", {}, v));
        kids.push(el("h4", {}, `Both wings at ${fmtN(STU.speed * 3.6)} km/h · CAD in brackets`), kv("Front wing downforce", `${fmtN(n.F.L)} N (${fmtN(o.F.L)})`), kv("Rear wing downforce", `${fmtN(n.R.L)} N (${fmtN(o.R.L)})`),
          kv("Both wings", `${fmtN(n.L)} N (${fmtN(o.L)})`), kv("Induced drag, both", `${fmtN(n.Di, 1)} N (${fmtN(o.Di, 1)})`),
          kv("Centre of pressure", `${fmtN(n.xcp * 1e3)} mm behind the front axle`), kv("Wing balance, front", `${fmtN(100 * n.front, 1)} % (${fmtN(100 * o.front, 1)} %)`),
          el("p", { class: "stu-note" }, "The wings only: the body and undertray are in the 3-D flow replay below. Each wing is its 2-D panel solve over every stretch of span, cut by its finite span and endplates.")); }
      if (STU.res && STU.res.wing === STU.wing) { const F = stuFacts(STU.res), mx = Math.max(F.profile, F.induced, 1e-6);
        kids.push(el("h4", {}, `Drag of the whole wing at ${fmtN(STU.speed * 3.6)} km/h`), ...[["Skin friction (profile)", F.profile, "#7fadea"], ["Induced (tip vortices)", F.induced, "#ff8a8a"]].map(([k, v, c]) => el("div", { class: "stu-bar" }, el("span", {}, k), el("i", { style: `width:${100 * v / mx}%;background:${c}` }), el("b", {}, `${fmtN(v, 1)} N`))),
          el("div", { class: "stu-kv" }, el("span", {}, "Total · downforce · L/D"), el("b", {}, `${fmtN(F.drag, 1)} N · ${fmtN(F.est)} N · ${fmtN(F.est / F.drag, 1)}`)),
          el("div", { class: "stu-kv" }, el("span", {}, "Induced drag, CAD wing"), el("b", {}, `${fmtN(F.inducedBase, 1)} N`)),
          ...F.els.map((e) => el("div", { class: "stu-kv" }, el("span", {}, `${e.name} · ${fmtN(e.thickness_pct, 1)} % thick · Re ${fmtN(e.reynolds / 1e3)}k`), el("b", {}, `${fmtN(e.profile, 2)} N`)))); }
      kids.push(el("div", { class: "stu-btns" }, el("button", { class: "btn small ghost-light", onclick: () => go(3) }, "← Results"), el("button", { class: "btn small ghost-light", onclick: () => go(0) }, "Back to the start")));
    }
    side.replaceChildren(...kids.filter(Boolean));
  }
  function drawFoot() {
    const t = { 0: "SECTION: CAD UNLESS CHANGED HERE OR IN THE WING DESIGNER · DASHED: THE CAD SECTION", 1: "ANGLES ABOUT EACH ELEMENT'S LEADING EDGE · SLOT = NARROWEST GAP FROM THE TRAILING EDGE AHEAD",
      2: "HESS-SMITH PANEL METHOD: A SOURCE ON EVERY PANEL, A VORTEX PER SECTION, KUTTA AT EVERY TRAILING EDGE", 3: "2-D PANEL METHOD, INVISCID (NO STALL) · FINITE SPAN AND ENDPLATES: AR(1 + 1.9 h/b), LIFTING LINE · COMPARE DESIGNS, NOT ABSOLUTES",
      4: STU.view === "car" ? "BOTH WINGS FROM THE PANEL SOLVE, FINITE SPAN AND ENDPLATES · ARROWS: DOWNFORCE (DASHED: CAD) · ▲ CENTRE OF PRESSURE" : "AIR FROM THE PANEL SOLVE OF YOUR WING · PROFILE DRAG: TURBULENT SKIN FRICTION × FORM FACTOR (ESTIMATE)" }[STU.step];
    foot.textContent = t;
  }

  // ---------------------------------------------------------------- the lap: write the wing into the car and run
  async function lapRun() {
    try {
      const res = await stuSolve(), lines = [];
      STU.lap = { running: true, before: JSON.parse(JSON.stringify(R().events)) }; drawSide();
      for (const w of ["front_wing", "rear_wing"]) { const f1 = wdFinite(w, true), f0 = wdFinite(w, false), est = res[w].design.total * f1.keep, base = res[w].base.total * f0.keep, ratio = base ? est / base : 1, k = `vehicle:aero.components.${w}.`;
        const ind = (inputOf(k + "induced_drag") || {}).value ?? 0.5, ms = inputOf(k + "mass");
        // k_lift / k_drag scale the wing after the car is calibrated to the coast-down, so the total changes too
        // (a new cfd_downforce only moved the split: the calibration put the total back)
        if (Math.abs(ratio - 1) > 1e-6) { setOv(k + "k_lift", +ratio.toPrecision(6), { quiet: true }); setOv(k + "k_drag", +(1 - ind + ind * ratio * ratio * f0.ARe / f1.ARe).toPrecision(6), { quiet: true }); lines.push(`${w}: downforce × ${ratio.toFixed(3)}`); }
        const dm = wdWingEls(w).reduce((t, e) => t + e.mass - e.base.span * wdBaseOutlinePerimeter(e.base) * 1.0, 0) + wdPlates(w).reduce((t, p) => t + p.mass - p.baseMass, 0);
        if (ms && ms.value != null && Math.abs(dm) > 1e-3) setOv(k + "mass", +(ms.value + dm).toFixed(4), { quiet: true }); }
      pending(); STU.lap.lines = lines;
      await runSim();
      const after = R().events, pts = (E) => Object.values(E).reduce((t, e) => t + (e.points || 0), 0);
      STU.lap = { before: STU.lap.before, after: JSON.parse(JSON.stringify(after)), lines, dPts: pts(after) - pts(STU.lap.before) };
    } catch (e) { STU.lap = { error: String(e.message || e) }; }
    if (S.page === "aero") render();                     // the run re-drew the page before the result was in
  }
  function lapTable() {
    if (!STU.lap) return el("p", { class: "stu-note" }, "Scales each wing's downforce and drag in the car's aero inputs by the change computed here (both wings), adds the mass change, and runs the simulation.");
    if (STU.lap.error) return el("p", { class: "stu-note err" }, STU.lap.error);
    if (!STU.lap.after) return el("p", { class: "stu-note" }, "Running the full-car simulation…");
    const B = STU.lap.before, A = STU.lap.after;
    return el("table", { class: "stu-table" }, el("tr", {}, ["event", "before", "after", "points"].map((h) => el("th", {}, h))),
      Object.keys(A).filter((e) => A[e].time_s != null).map((e) => { const d = A[e].time_s - (B[e] && B[e].time_s); return el("tr", {}, el("td", {}, EVENT_NAMES[e] || e), el("td", {}, fmtN(B[e] && B[e].time_s, 3)), el("td", { class: d < -1e-4 ? "good" : d > 1e-4 ? "bad" : "" }, fmtN(A[e].time_s, 3)),
        el("td", {}, `${(A[e].points || 0) - ((B[e] && B[e].points) || 0) >= 0 ? "+" : ""}${fmtN((A[e].points || 0) - ((B[e] && B[e].points) || 0), 2)}`)); }));
  }

  // ---------------------------------------------------------------- canvas
  let c2 = cv.getContext("2d"), DW = 1280, DH = 720, raf = 0, last = 0, visible = true, P = [];
  cv.width = 1600; cv.height = 900;
  const cam = { ok: false, cx: 0, cz: 0, sc: 100 };
  const S2 = (x, z) => [DW / 2 + (x - cam.cx) * cam.sc, DH / 2 + 10 + (cam.dy || 0) - (z - cam.cz) * cam.sc];
  const txt = (s, x, y, o = {}) => { c2.globalAlpha = o.alpha ?? 1; c2.font = o.font || "500 13px 'JetBrains Mono', monospace"; c2.fillStyle = o.col || "#fff"; c2.textAlign = o.align || "left"; c2.textBaseline = o.base || "alphabetic"; c2.fillText(s, x, y); c2.globalAlpha = 1; };
  let hatch = null; const hatchPat = () => { if (hatch) return hatch; const o = document.createElement("canvas"); o.width = o.height = 10; const c = o.getContext("2d"); c.fillStyle = "#0d2152"; c.fillRect(0, 0, 10, 10); c.strokeStyle = "rgba(201,214,238,.2)"; c.beginPath(); c.moveTo(0, 10); c.lineTo(10, 0); c.stroke(); return (hatch = c2.createPattern(o, "repeat")); };
  function ground() { c2.fillStyle = WS_C.navy; c2.fillRect(0, 0, DW, DH); c2.strokeStyle = WS_C.grid; c2.lineWidth = 1; for (let x = 0; x <= DW; x += 40) { c2.beginPath(); c2.moveTo(x, 0); c2.lineTo(x, DH); c2.stroke(); } for (let y = 0; y <= DH; y += 40) { c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); } }
  function fit(polys, zoom = 1, withRoad = false) {
    const xs = polys.flat().map((p) => p[0]), zs = polys.flat().map((p) => p[1]);
    const bx = [Math.min(...xs), Math.max(...xs)], bz = [withRoad ? 0 : Math.min(...zs), Math.max(...zs)];
    const t = { cx: (bx[0] + bx[1]) / 2, cz: (bz[0] + bz[1]) / 2, sc: zoom * Math.min((DW - 160) / ((bx[1] - bx[0]) || 0.1), (DH - 140) / ((bz[1] - bz[0]) || 0.1)) };
    if (!cam.ok) Object.assign(cam, t, { ok: true }); else { cam.cx += (t.cx - cam.cx) * 0.15; cam.cz += (t.cz - cam.cz) * 0.15; cam.sc += (t.sc - cam.sc) * 0.15; }
  }
  function poly(p, { fill = true, col = "#fff", w = 1.6, dash = null, alpha = 1 } = {}) {
    c2.beginPath(); p.forEach((q, i) => { const [a, b] = S2(q[0], q[1]); i ? c2.lineTo(a, b) : c2.moveTo(a, b); }); c2.closePath();
    c2.globalAlpha = alpha; if (fill) { c2.fillStyle = hatchPat(); c2.fill(); } c2.setLineDash(dash || []); c2.strokeStyle = col; c2.lineWidth = w; c2.stroke(); c2.setLineDash([]); c2.globalAlpha = 1;
  }
  function road() { if (STU.wing !== "front_wing" || !STU.ground) return; const [, y] = S2(0, 0); if (y > DH) return; c2.fillStyle = "rgba(7,23,61,.9)"; c2.fillRect(0, y, DW, DH - y); c2.strokeStyle = "rgba(255,255,255,.5)"; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(0, y); c2.lineTo(DW, y); c2.stroke(); txt("ROAD", DW - 30, y + 22, { align: "right", col: WS_C.dim, font: "500 12px 'JetBrains Mono', monospace" }); }
  function ring(x, y, r, label) { c2.strokeStyle = WS_C.orange; c2.lineWidth = 2; c2.beginPath(); c2.arc(x, y, r, 0, 7); c2.stroke(); if (label) txt(label, x + r + 6, y + r + 12, { col: WS_C.dim, font: "500 12px 'JetBrains Mono', monospace" }); }
  function tag(s, x, y, col) { c2.font = "600 13px 'JetBrains Mono', monospace"; const w = c2.measureText(s).width + 16; c2.fillStyle = "rgba(0,14,47,.85)"; c2.fillRect(x, y - 14, w, 24); c2.strokeStyle = col; c2.lineWidth = 1.4; c2.strokeRect(x, y - 14, w, 24); txt(s, x + 8, y + 3, { col, font: "600 13px 'JetBrains Mono', monospace" }); }

  function drawSections() {                                // the chosen section big, CAD dashed behind; the wing small, top right
    const g = stuGeo(STU.el), b0 = stuGeo(STU.el, false), sh = stuShape(g.unit), X = (x) => 120 + x * (DW - 240), Y = (y) => 400 - y * (DW - 240) * (g.inv ? -1 : 1);   // drawn the way up it sits on the car
    const path = (u, o) => { c2.beginPath(); u.forEach(([x, y], i) => (i ? c2.lineTo(X(x), Y(y)) : c2.moveTo(X(x), Y(y)))); c2.closePath(); Object.assign(c2, o); };
    path(b0.unit, { strokeStyle: "rgba(255,255,255,.45)", lineWidth: 1.2 }); c2.setLineDash([6, 6]); c2.stroke(); c2.setLineDash([]);
    path(g.unit, {}); c2.fillStyle = hatchPat(); c2.fill(); c2.strokeStyle = "#fff"; c2.lineWidth = 2; c2.stroke();
    c2.setLineDash([3, 5]); c2.strokeStyle = WS_C.orange; c2.lineWidth = 1.5; c2.beginPath(); sh.camber.forEach(([x, y], i) => (i ? c2.lineTo(X(x), Y(y)) : c2.moveTo(X(x), Y(y)))); c2.stroke(); c2.setLineDash([]);
    const { up, lo } = stuSplit(g.unit), ty = interp(sh.xt, up.map((p) => p[0]), up.map((p) => p[1])), by = interp(sh.xt, lo.map((p) => p[0]), lo.map((p) => p[1]));
    c2.strokeStyle = "#7fadea"; c2.lineWidth = 1.5; c2.beginPath(); c2.moveTo(X(sh.xt), Y(ty)); c2.lineTo(X(sh.xt), Y(by)); c2.stroke();
    tag(`MAX THICKNESS ${fmtN(100 * sh.t, 1)} % · ${fmtN(100 * sh.xt)} % CHORD`, X(sh.xt) - 120, Math.min(Y(ty), Y(by)) - 30, "#7fadea");
    tag(`CAMBER LINE · MAX ${fmtN(100 * Math.abs(sh.c), 1)} % AT ${fmtN(100 * sh.xc)} %`, X(sh.xc) - 60, Math.max(Y(ty), Y(by)) + 60, WS_C.orange);
    txt("LE", X(0) - 26, Y(0) + 5, { col: WS_C.dim }); txt("TE", X(1) + 10, Y(g.unit[0][1]) + 5, { col: WS_C.dim });
    // the whole wing, inset
    const names = stuNames(STU.wing), polys = names.map((n) => stuPlace(stuGeo(n))), xs = polys.flat().map((p) => p[0]), zs = polys.flat().map((p) => p[1]), bx = [Math.min(...xs), Math.max(...xs)], bz = [Math.min(...zs), Math.max(...zs)];
    const W = 260, H = 130, ox = DW - W - 30, oy = 30, s = Math.min(W / (bx[1] - bx[0]), H / (bz[1] - bz[0])) * 0.9;
    c2.strokeStyle = "rgba(255,255,255,.18)"; c2.strokeRect(ox, oy, W, H); txt("THE WING", ox + 8, oy + 16, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" });
    polys.forEach((p, i) => { c2.beginPath(); p.forEach(([x, z], j) => { const a = ox + W / 2 + (x - (bx[0] + bx[1]) / 2) * s, b2 = oy + H / 2 + 8 - (z - (bz[0] + bz[1]) / 2) * s; j ? c2.lineTo(a, b2) : c2.moveTo(a, b2); }); c2.closePath(); c2.fillStyle = names[i] === STU.el ? WS_C.orange : "rgba(255,255,255,.55)"; c2.fill(); });
  }
  function drawAngles(t) {
    cam.dy = 0;
    const names = stuNames(STU.wing), polys = names.map((n) => stuPlace(stuGeo(n))), base = names.map((n) => stuPlace(stuGeo(n, false)));
    fit(polys.concat(base), 0.85, STU.wing === "front_wing"); road();
    base.forEach((p) => poly(p, { fill: false, col: "rgba(255,255,255,.35)", w: 1, dash: [5, 6] }));
    polys.forEach((p, i) => poly(p, { col: names[i] === STU.el ? WS_C.orange : "#fff", w: names[i] === STU.el ? 2.4 : 1.6 }));
    names.forEach((n, i) => { const g = stuGeo(n), [a, b] = S2(g.le[0], g.le[1]), r = 46, ang = g.angle * Math.PI / 180;
      c2.strokeStyle = "rgba(255,255,255,.35)"; c2.lineWidth = 1; c2.setLineDash([3, 4]); c2.beginPath(); c2.moveTo(a, b); c2.lineTo(a + 70, b); c2.stroke(); c2.setLineDash([]);
      c2.strokeStyle = STU_EL_COL[i % 5]; c2.lineWidth = 2; c2.beginPath(); c2.arc(a, b, r, 0, -ang, ang > 0); c2.stroke();
      txt(`${n} ${fmtN(g.angle, 1)}°`, a + r + 8, b - 8 - (ang > 0 ? 10 : -10), { col: STU_EL_COL[i % 5], font: "600 14px 'JetBrains Mono', monospace" }); });
    const z = stuMainZone(STU.wing).elements, mz = z.map((n) => stuPlace(stuGeo(n)));
    for (let i = 0; i + 1 < mz.length; i++) { const te = stuRear(mz[i]); let best = 1e9, p = te; mz[i + 1].forEach((q) => { const d = Math.hypot(q[0] - te[0], q[1] - te[1]); if (d < best) { best = d; p = q; } });
      const [a, b] = S2((te[0] + p[0]) / 2, (te[1] + p[1]) / 2); ring(a, b, 16, `${fmtN(best * 1e3, 1)} mm`); }
  }
  function drawMesh(t) {
    cam.dy = 0;
    const z = stuMainZone(STU.wing).elements, polys = z.map((n) => stuMesh(stuGeo(n))), [nx, nz] = STU_GRIDS[STU.mesh.grid];
    const xs = polys.flat().map((p) => p[0]), zs = polys.flat().map((p) => p[1]), c = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)), pad = STU.mesh.pad;
    const x0 = Math.min(...xs) - pad * c, x1 = Math.max(...xs) + pad * c, z0 = STU.wing === "front_wing" && STU.ground ? Math.max(0, Math.min(...zs) - 0.5 * pad * c) : Math.min(...zs) - 0.5 * pad * c, z1 = Math.max(...zs) + 0.5 * pad * c;
    fit([[[x0, z0], [x1, z1]]], 0.95, STU.wing === "front_wing" && STU.ground);       // the whole field in view
    road();
    const a0 = stuEase(t / 1200);
    c2.fillStyle = "rgba(127,173,234,.75)"; for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { if (((i * 7 + j * 3) % 11) / 11 > a0) continue; const [a, b] = S2(x0 + (x1 - x0) * i / (nx - 1), z0 + (z1 - z0) * j / (nz - 1)); c2.fillRect(a - 1.3, b - 1.3, 2.6, 2.6); }
    { const [a, b] = S2(x0, z1), [c3, d] = S2(x1, z0); c2.strokeStyle = "rgba(255,255,255,.3)"; c2.setLineDash([6, 6]); c2.strokeRect(a, b, c3 - a, d - b); c2.setLineDash([]); txt("FIELD GRID", a + 6, b + 16, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" }); }
    polys.forEach((p, k) => { const shown = Math.ceil(p.length * stuEase(t / 900)); for (let i = 0; i + 1 < shown; i++) { const [a, b] = S2(p[i][0], p[i][1]), [c3, d] = S2(p[i + 1][0], p[i + 1][1]); c2.strokeStyle = i % 2 ? WS_C.orange : "#fff"; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(a, b); c2.lineTo(c3, d); c2.stroke(); }
      for (let i = 0; i < shown; i++) { const [a, b] = S2(p[i][0], p[i][1]); c2.fillStyle = "#fff"; c2.fillRect(a - 1.5, b - 1.5, 3, 3); } });
    if (STU.wing === "front_wing" && STU.ground) { c2.globalAlpha = 0.25; polys.forEach((p) => poly(p.map(([x, zz]) => [x, -zz]), { fill: false, dash: [4, 5] })); c2.globalAlpha = 1; const [, y] = S2(0, -0.03); txt("MIRROR IMAGE: MAKES THE ROAD A STREAMLINE", 30, Math.min(DH - 20, y + 30), { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" }); }
  }
  // results views
  function wingSide(F, { glow = false, slots = false, shares = false } = {}) {
    const z = STU.res.zone.elements, polys = z.map((n) => stuMesh(stuGeo(n)));
    fit(polys, slots ? 1.15 : glow ? 0.5 : 0.8, STU.wing === "front_wing" && STU.ground); cam.dy = glow ? -170 : 0; road();      // pressure: the wing above the Cp plot
    if (glow) for (const [k, col] of [["hi", "238,105,33"], ["lo", "59,130,246"]]) { const p = flowGlow()[k]; if (!p) continue; const [a, b] = S2(p[0], p[1]), r = cam.sc * 0.3, gr = c2.createRadialGradient(a, b, 0, a, b, r); gr.addColorStop(0, `rgba(${col},.42)`); gr.addColorStop(1, `rgba(${col},0)`); c2.fillStyle = gr; c2.fillRect(a - r, b - r, 2 * r, 2 * r); }
    polys.forEach((p, i) => poly(p, { col: "#fff" }));
    if (slots) F.slots.forEach((s, i) => { const [a, b] = S2(s.at[0], s.at[1]); ring(a, b, 22, `${s.a}→${s.b} ${fmtN(s.gap * 1e3, 1)} mm`); });
    if (shares) { const tot = STU.res.flow.downforce_N_per_m; F.els.forEach((e, i) => { const p = stuRear(stuMesh(stuGeo(e.name))), [a, b] = S2(p[0], p[1]), h = 140 * Math.max(0, e.downforce_N_per_m) / tot;
      c2.fillStyle = STU_EL_COL[i % 5]; c2.fillRect(a + 10, b + 8, 10, h); txt(`${e.name} ${fmtN(100 * e.downforce_N_per_m / tot)} %`, a + 26, b + 20, { col: STU_EL_COL[i % 5], font: "600 13px 'JetBrains Mono', monospace" }); }); }
  }
  let glowMemo = null;
  function flowGlow() { const F = STU.res.flow; if (glowMemo && glowMemo.f === F) return glowMemo; const hi = [], lo = [];
    for (let j = 0; j < F.nz; j++) for (let i = 0; i < F.nx; i++) { const k = j * F.nx + i; if (F.inside[k]) continue; const c = F.cp[k], x = F.x0 + (F.x1 - F.x0) * i / (F.nx - 1), z = F.z0 + (F.z1 - F.z0) * j / (F.nz - 1); if (c > 0.25) hi.push([x, z, c]); if (c < -1.2) lo.push([x, z, -c]); }
    const cen = (a) => { const w = a.reduce((t, p) => t + p[2], 0) || 1; return a.length ? [a.reduce((t, p) => t + p[0] * p[2], 0) / w, a.reduce((t, p) => t + p[1] * p[2], 0) / w] : null; };
    return (glowMemo = { f: F, hi: cen(hi), lo: cen(lo) }); }
  function chart(x, y, w, h, series, { xl = "", yl = "", mark = null, xfmt = (v) => fmtN(v), yfmt = (v) => fmtN(v) } = {}) {
    const all = series.flatMap((s) => s.pts), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), xa = [Math.min(...xs), Math.max(...xs)], ya = [Math.min(0, ...ys), Math.max(...ys) * 1.08];
    const X = (v) => x + w * (v - xa[0]) / ((xa[1] - xa[0]) || 1), Y = (v) => y + h - h * (v - ya[0]) / ((ya[1] - ya[0]) || 1);
    c2.strokeStyle = "rgba(255,255,255,.3)"; c2.lineWidth = 1; c2.strokeRect(x, y, w, h);
    txt(yl, x, y - 10, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" }); txt(xl, x + w, y + h + 40, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace", align: "right" });
    [xa[0], (xa[0] + xa[1]) / 2, xa[1]].forEach((v, i) => txt(xfmt(v), X(v), y + h + 18, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace", align: ["left", "center", "right"][i] }));
    [ya[0], (ya[0] + ya[1]) / 2, ya[1]].forEach((v) => txt(yfmt(v), x - 6, Y(v) + 4, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace", align: "right" }));
    series.forEach((s) => { c2.strokeStyle = s.col; c2.lineWidth = s.w || 2.5; c2.setLineDash(s.dash || []); c2.beginPath(); s.pts.forEach((p, i) => (i ? c2.lineTo(X(p[0]), Y(p[1])) : c2.moveTo(X(p[0]), Y(p[1])))); c2.stroke(); c2.setLineDash([]); if (s.label) txt(s.label, X(s.pts[s.pts.length - 1][0]) - 4, Y(s.pts[s.pts.length - 1][1]) - 8, { col: s.col, align: "right", font: "600 12px 'JetBrains Mono', monospace" }); });
    if (mark) { c2.fillStyle = "#fff"; c2.beginPath(); c2.arc(X(mark[0]), Y(mark[1]), 6, 0, 7); c2.fill(); txt(mark[2], X(mark[0]) + 10, Y(mark[1]) - 10, { font: "600 12px 'JetBrains Mono', monospace" }); }
  }
  function behind(F, t) {
    const cx = DW / 2, half = 330, wy = 330, ch = 44, ph = Math.max(50, F.f1.h / F.f1.span * 2 * half);
    for (const [y, col] of [[wy - 90, "238,105,33"], [wy + ch + 90, "59,130,246"]]) { const gr = c2.createRadialGradient(cx, y, 0, cx, y, half); gr.addColorStop(0, `rgba(${col},.28)`); gr.addColorStop(1, `rgba(${col},0)`); c2.fillStyle = gr; c2.fillRect(cx - half, y - half, 2 * half, 2 * half); }
    tag("+ HIGH PRESSURE", cx - half + 10, wy - 100, WS_C.orange); tag("− LOW PRESSURE", cx - 80, wy + ch + 110, "#7fadea");
    c2.fillStyle = hatchPat(); c2.fillRect(cx - half, wy, 2 * half, ch); c2.strokeStyle = "#fff"; c2.lineWidth = 1.5; c2.strokeRect(cx - half, wy, 2 * half, ch);
    if (STU.wing === "front_wing") { const nw = 100; c2.fillStyle = WS_C.navy; c2.fillRect(cx - nw / 2, wy - 90, nw, 150); c2.fillStyle = hatchPat(); c2.fillRect(cx - nw / 2, wy - 90, nw, 150); c2.strokeRect(cx - nw / 2, wy - 90, nw, 150); txt("NOSE", cx, wy - 100, { align: "center", col: WS_C.dim }); }
    for (const s of [-1, 1]) { const x = cx + s * half; c2.fillStyle = "#0d2152"; c2.fillRect(x - 5, wy + ch / 2 - ph / 2, 10, ph); c2.strokeRect(x - 5, wy + ch / 2 - ph / 2, 10, ph); }
    const R0 = 70 * Math.sqrt(F.induced / Math.max(F.inducedBase, 1e-6));
    for (const s of [-1, 1]) vortex(cx + s * (half + R0 * 0.6), wy + ch / 2 - ph / 2 + 12, R0, t, s);
    txt(`${fmtN(F.f1.span * 1e3)} mm SPAN`, cx, wy + ch + 30, { align: "center", col: WS_C.dim });
  }
  function vortex(x, y, R, t, dir) { for (let k = 0; k < 130; k++) { const r = R * (0.12 + 0.88 * ((k * 0.618) % 1)), ang = k * 2.4 + dir * 2.4 / (0.25 + r / R) * t / 1000; c2.strokeStyle = wsSpeedCol(0.6 + 1.05 * (1 - r / R)); c2.lineWidth = 2; c2.globalAlpha = 0.9; c2.beginPath(); c2.arc(x, y, r, ang, ang + 0.35); c2.stroke(); } c2.globalAlpha = 1; }
  function drawResults(t) {
    const F = stuFacts(STU.res), sub = STU_SUBS(STU.wing)[STU.sub][0];
    if (sub === "push") { wingSide(F, { shares: true }); const tg = [DW - 160, 200]; c2.globalAlpha = stuEase(t / 600); c2.fillStyle = "#fff"; c2.fillRect(tg[0] - 5, tg[1], 10, 120); c2.beginPath(); c2.moveTo(tg[0] - 16, tg[1] + 118); c2.lineTo(tg[0] + 16, tg[1] + 118); c2.lineTo(tg[0], tg[1] + 140); c2.fill(); c2.globalAlpha = 1;
      txt(`${fmtN(F.est)} N`, tg[0] + 24, tg[1] + 130, { font: "700 22px 'JetBrains Mono', monospace" }); txt(`CAD ${fmtN(F.base)} N`, tg[0] + 24, tg[1] + 152, { col: WS_C.dim }); }
    if (sub === "pressure") { wingSide(F, { glow: true }); const els = STU.res.flow.elements;
      const x = 80, y = DH - 250, w = DW - 160, h = 200, all = els.flatMap((e) => e.cp_x), xa = [Math.min(...all), Math.max(...all)];
      c2.fillStyle = "rgba(0,14,47,.85)"; c2.fillRect(x - 10, y - 30, w + 20, h + 50); c2.strokeStyle = "rgba(255,255,255,.2)"; c2.strokeRect(x - 10, y - 30, w + 20, h + 50);
      txt("PRESSURE ALONG EACH ELEMENT · SUCTION UP (CUT AT −8)", x, y - 12, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" });
      const Y = (cp) => y + h * (Math.max(-8, cp) + 8) / 9.2;
      c2.strokeStyle = "rgba(255,255,255,.25)"; c2.beginPath(); c2.moveTo(x, Y(0)); c2.lineTo(x + w, Y(0)); c2.stroke(); txt("Cp 0", x + w, Y(0) - 4, { align: "right", col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" });
      els.forEach((e, i) => { c2.strokeStyle = STU_EL_COL[i % 5]; c2.lineWidth = 2; c2.beginPath(); e.cp_x.forEach((cx, j) => { const a = x + w * (cx - xa[0]) / (xa[1] - xa[0]), b = Y(e.cp[j]); j ? c2.lineTo(a, b) : c2.moveTo(a, b); }); c2.stroke();
        txt(e.name, x + w * (e.cp_x[0] - xa[0]) / (xa[1] - xa[0]), y + h + 14, { col: STU_EL_COL[i % 5], font: "600 12px 'JetBrains Mono', monospace" }); });
      const p = flowGlow(); if (p.hi) { const [a, b] = S2(p.hi[0], p.hi[1]); tag("+ HIGH PRESSURE", a - 70, Math.max(60, b - 40), WS_C.orange); } if (p.lo) { const [a, b] = S2(p.lo[0], p.lo[1]); tag("− LOW PRESSURE", a - 60, Math.min(y - 50, b + 40), "#7fadea"); } }
    if (sub === "slots") wingSide(F, { slots: true, shares: true });
    if (sub === "tip") behind(F, t);
    if (sub === "plates") { const hs = Array.from({ length: 31 }, (_, i) => i * Math.max(0.4, F.f1.h * 2.2) / 30);
      const Ls = hs.map((h) => { const k = F.keepH(h); return [h * 1e3, F.strip * k.keep]; }), Ds = hs.map((h) => { const k = F.keepH(h); return [h * 1e3, F.Di(F.strip * k.keep, k.ARe)]; });
      chart(110, 120, (DW - 300) / 2, 420, [{ pts: Ls, col: WS_C.orange, label: "DOWNFORCE" }], { xl: "OUTER ENDPLATE HEIGHT [mm] →", yl: "DOWNFORCE [N]", mark: [F.f1.h * 1e3, F.est, `YOURS · ${fmtN(F.f1.h * 1e3)} mm`] });
      chart(190 + (DW - 300) / 2, 120, (DW - 300) / 2, 420, [{ pts: Ds, col: "#ff8a8a", label: "INDUCED DRAG" }], { xl: "OUTER ENDPLATE HEIGHT [mm] →", yl: "INDUCED DRAG [N]", mark: [F.f1.h * 1e3, F.induced, `${fmtN(F.induced, 1)} N`], yfmt: (v) => fmtN(v, 1) }); }
    if (sub === "ground") { const G = STU.res.ground;
      chart(130, 110, DW - 260, 460, [{ pts: G.sweep.map((p) => [p.h * 1e3, p.n]), col: WS_C.orange, label: "OVER THE ROAD" }, { pts: [[G.sweep[0].h * 1e3, G.free], [G.sweep[G.sweep.length - 1].h * 1e3, G.free]], col: "#7fadea", dash: [6, 6], w: 1.5, label: "FREE AIR" }],
        { xl: "LOWEST POINT OFF THE ROAD [mm] →", yl: "DOWNFORCE PER METRE OF SPAN [N/m]", mark: [G.low * 1e3, G.at, `YOURS · ${fmtN(G.low * 1e3)} mm`] });
      txt("INVISCID: A REAL WING LOSES DOWNFORCE AGAIN VERY CLOSE TO THE ROAD", 130, DH - 40, { col: WS_C.dim, font: "500 11px 'JetBrains Mono', monospace" }); }
    if (sub === "lap") { wingSide(F, {}); if (STU.lap && STU.lap.after) { const A = STU.lap.after, B = STU.lap.before; let y = 120;
      Object.keys(A).filter((e) => A[e].time_s != null).forEach((e) => { const d = A[e].time_s - B[e].time_s; tag(`${(EVENT_NAMES[e] || e).toUpperCase()} ${d >= 0 ? "+" : ""}${d.toFixed(3)} s`, 40, y, d < 0 ? "#2dd4bf" : d > 0 ? "#ff8a8a" : WS_C.dim); y += 34; }); } }
  }
  // the whole car: both wings on its side view, downforce arrows and the centre of pressure
  function drawCar(t) {
    const T = GEO().tunnel || {}, W = stuCar(STU.res), wb = W.wb, r = T.wheels ? T.wheels.radius : 0.23;
    const fw = stuNames("front_wing").map((n) => stuMesh(stuGeo(n))), rw = stuNames("rear_wing").map((n) => stuMesh(stuGeo(n)));
    const zTop = Math.max(...[...fw, ...rw].flat().map((q) => q[1]));
    fit([...fw, ...rw, ...(T.body ? [T.body] : []), [[-r, 0], [wb + r, 2 * r], [wb / 2, zTop + 0.45]]], 0.9, true);     // headroom for the arrows
    const [, gy] = S2(0, 0); c2.fillStyle = "rgba(7,23,61,.9)"; c2.fillRect(0, gy, DW, DH - gy); c2.strokeStyle = "rgba(255,255,255,.5)"; c2.lineWidth = 2; c2.beginPath(); c2.moveTo(0, gy); c2.lineTo(DW, gy); c2.stroke();
    c2.strokeStyle = "rgba(255,255,255,.25)"; c2.setLineDash([24, 24]); c2.lineDashOffset = (t / 4) % 48; c2.beginPath(); c2.moveTo(0, gy + 14); c2.lineTo(DW, gy + 14); c2.stroke(); c2.setLineDash([]); c2.lineDashOffset = 0;
    if (T.body) poly(T.body, { col: "rgba(201,214,238,.55)", w: 1.4 });
    if (T.helmet) { const [hx, hz, hr] = T.helmet, [a, b] = S2(hx, hz); c2.fillStyle = "#12285a"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.beginPath(); c2.arc(a, b, hr * cam.sc, 0, 7); c2.fill(); c2.stroke(); }
    for (const x of [0, wb]) { const [a, b] = S2(x, r); c2.fillStyle = "#050b1c"; c2.strokeStyle = "rgba(201,214,238,.7)"; c2.lineWidth = 2; c2.beginPath(); c2.arc(a, b, r * cam.sc, 0, 7); c2.fill(); c2.stroke();
      c2.save(); c2.translate(a, b); c2.rotate(t / 160); c2.strokeStyle = "rgba(201,214,238,.4)"; for (let k = 0; k < 5; k++) { c2.rotate(Math.PI * 2 / 5); c2.beginPath(); c2.moveTo(0, 0); c2.lineTo(r * cam.sc * 0.6, 0); c2.stroke(); } c2.restore(); }
    fw.forEach((p, i) => poly(p, { col: STU_EL_COL[i % 5], w: 2 })); rw.forEach((p, i) => poly(p, { col: STU_EL_COL[i % 5], w: 2 }));
    const big = Math.max(W.now.F.L, W.now.R.L, W.cad.F.L, W.cad.R.L, 1), arrow = (x, z, L, col, dash, dx = 0) => { const [a, b] = S2(x, z), len = 140 * L / big;
      c2.strokeStyle = col; c2.fillStyle = col; c2.lineWidth = 4; c2.setLineDash(dash ? [8, 6] : []); c2.beginPath(); c2.moveTo(a + dx, b - len - 20); c2.lineTo(a + dx, b - 20); c2.stroke(); c2.setLineDash([]);
      c2.beginPath(); c2.moveTo(a + dx - 10, b - 34); c2.lineTo(a + dx + 10, b - 34); c2.lineTo(a + dx, b - 18); c2.closePath(); c2.fill(); return b - len - 20; };
    const top = (ps) => Math.max(...ps.flat().map((q) => q[1]));
    const yf = arrow(W.now.F.x, top(fw), W.now.F.L, WS_C.orange, false); arrow(W.cad.F.x, top(fw), W.cad.F.L, "rgba(255,255,255,.6)", true, 26);
    const yr = arrow(W.now.R.x, top(rw), W.now.R.L, WS_C.orange, false); arrow(W.cad.R.x, top(rw), W.cad.R.L, "rgba(255,255,255,.6)", true, 26);
    tag(`FRONT WING ${fmtN(W.now.F.L)} N`, S2(W.now.F.x, 0)[0] - 70, yf - 16, WS_C.orange); tag(`REAR WING ${fmtN(W.now.R.L)} N`, S2(W.now.R.x, 0)[0] - 70, yr - 16, WS_C.orange);
    const cp = (x, col, lab, dy) => { const [a] = S2(x, 0); c2.fillStyle = col; c2.beginPath(); c2.moveTo(a, gy - 2); c2.lineTo(a - 9, gy + 14); c2.lineTo(a + 9, gy + 14); c2.closePath(); c2.fill(); txt(lab, a, gy + 34 + dy, { align: "center", col, font: "600 12px 'JetBrains Mono', monospace" }); };
    cp(W.cad.xcp, "rgba(255,255,255,.6)", `CAD ${fmtN(100 * W.cad.front, 1)} % FRONT`, 20); cp(W.now.xcp, WS_C.orange, `CENTRE OF PRESSURE · ${fmtN(100 * W.now.front, 1)} % FRONT`, 0);
    tag(`BOTH WINGS ${fmtN(W.now.L)} N · INDUCED DRAG ${fmtN(W.now.Di, 1)} N · ${fmtN(STU.speed * 3.6)} KM/H`, 40, 40, "#fff");
  }
  // flow view: particles in the field of your wing, or the pressure field
  function stepAir(dt) { const F = STU.res.flow, U = 0.42;
    const vel = (x, z) => { const fi = (x - F.x0) / (F.x1 - F.x0) * (F.nx - 1), fj = (z - F.z0) / (F.z1 - F.z0) * (F.nz - 1); if (fi < 0 || fj < 0 || fi >= F.nx - 1 || fj >= F.nz - 1) return [1, 0];
      const i = fi | 0, j = fj | 0, u = fi - i, v = fj - j, k = j * F.nx + i, ks = [k, k + 1, k + F.nx, k + F.nx + 1]; if (ks.some((q) => F.inside[q])) return null; const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
      return [ks.reduce((t, q, m) => t + F.u[q] * w[m], 0), ks.reduce((t, q, m) => t + F.w[q] * w[m], 0)]; };
    const spawn = (any) => ({ x: any ? F.x0 + Math.random() * (F.x1 - F.x0) : F.x0 + Math.random() * 0.02, z: F.z0 + Math.random() * (F.z1 - F.z0), age: 0 });
    if (P.length !== 1000 || P.f !== F) { P = Array.from({ length: 1000 }, () => spawn(true)); P.f = F; }
    for (let n = 0; n < P.length; n++) { const p = P[n], a = vel(p.x, p.z); if (!a) { P[n] = spawn(false); continue; } p.vx = a[0]; p.vz = a[1]; p.s = Math.hypot(a[0], a[1]); p.x += a[0] * U * dt; p.z += a[1] * U * dt; p.age += dt; if (p.x > F.x1 || p.z < F.z0 || p.z > F.z1) P[n] = spawn(false); } P.f = F; }
  function drawFlow(t, dt) {
    cam.dy = 0;
    if (STU.view === "car") return drawCar(t);
    const F = STU.res.flow, z = STU.res.zone.elements, polys = z.map((n) => stuMesh(stuGeo(n)));
    fit([[[F.x0, F.z0], [F.x1, F.z1]]], 1, false); road();
    if (STU.view === "pressure") { const [a, b] = S2(F.x0, F.z1), [c3, d] = S2(F.x1, F.z0), cw = (c3 - a) / F.nx, chh = (d - b) / F.nz;
      for (let j = 0; j < F.nz; j++) for (let i = 0; i < F.nx; i++) { const k = j * F.nx + i; if (F.inside[k]) continue; const cp = F.cp[k]; c2.fillStyle = cp >= 0 ? wsMix([[0, "#0b1d48"], [1, "#ee6921"]], cp) : wsMix([[0, "#0b1d48"], [1, "#3b82f6"]], -cp / 3);
        c2.fillRect(a + i * cw, d - (j + 1) * chh, cw + 1, chh + 1); }
      const gx = 40, gy = DH - 60, gr = c2.createLinearGradient(gx, 0, gx + 200, 0); gr.addColorStop(0, "#3b82f6"); gr.addColorStop(0.75, "#0b1d48"); gr.addColorStop(1, "#ee6921"); c2.fillStyle = gr; c2.fillRect(gx, gy, 200, 8);
      txt("PRESSURE  Cp −3 (SUCTION) … 0 … +1", gx, gy - 8, { font: "600 11px 'JetBrains Mono', monospace" }); }
    else { stepAir(dt); c2.lineCap = "round"; const edge = (p) => Math.max(0, Math.min(1, Math.min(p.x - F.x0, F.x1 - p.x, p.z - F.z0, F.z1 - p.z) / (0.1 * (F.x1 - F.x0))));
      for (const p of P) { if (p.vx == null) continue; const [a, b] = S2(p.x, p.z), L = 4 + 12 * p.s, n = p.s || 1; c2.globalAlpha = Math.min(1, p.age * 2) * edge(p); c2.strokeStyle = wsSpeedCol(p.s); c2.lineWidth = 2; c2.beginPath(); c2.moveTo(a - p.vx / n * L, b + p.vz / n * L); c2.lineTo(a, b); c2.stroke(); } c2.globalAlpha = 1;
      const gx = 40, gy = DH - 60, gr = c2.createLinearGradient(gx, 0, gx + 200, 0); WS_SPEED.forEach(([f, col]) => gr.addColorStop(f, col)); c2.fillStyle = gr; c2.fillRect(gx, gy, 200, 8); txt("AIR SPEED  SLOW … CAR SPEED … FAST", gx, gy - 8, { font: "600 11px 'JetBrains Mono', monospace" }); }
    polys.forEach((p) => poly(p, {}));
  }


  const t0 = { step: -1, at: 0 };
  function frame(now) {
    if (!cv.isConnected) return;
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
    if (!visible) return;
    const key = STU.step + ":" + STU.sub + ":" + STU.el + ":" + STU.wing; if (t0.step !== key) { t0.step = key; t0.at = now; } const t = now - t0.at;
    c2.setTransform(cv.width / DW, 0, 0, cv.width / DW, 0, 0); ground();
    try {
      if (STU.step === 0) drawSections(); else if (STU.step === 1) drawAngles(t); else if (STU.step === 2) drawMesh(t);
      else if (!STU.res || STU.res.wing !== STU.wing) { txt(STU.err ? "The wing could not be solved." : "Solving your wing…", DW / 2, DH / 2, { align: "center", font: "600 20px 'JetBrains Mono', monospace", col: STU.err ? "#ff8a8a" : WS_C.dim }); }
      else if (STU.step === 3) drawResults(t); else drawFlow(t, dt);
    } catch (e) { txt(String(e.message || e), 30, DH - 30, { col: "#ff8a8a" }); }
  }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(stage);
  redraw();
  if (STU.step >= 3) go(STU.step);
  raf = requestAnimationFrame(frame);
}, { wide: true, first: true });
{ const i = VISUALS.findIndex((v) => v.id === "wingstudio"), m = VISUALS.splice(i, 1)[0], j = VISUALS.findIndex((v) => v.page === "aero"); VISUALS.splice(j < 0 ? VISUALS.length : j, 0, m); }   // first on the Aero page
const stuEase = (x) => { x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); };
