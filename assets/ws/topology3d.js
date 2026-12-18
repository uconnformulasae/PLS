/* Topology workspace: 3-D topology optimization of any part of the car.

   Start from a design space - a CAD body (STEP, IGES, SolidWorks, STL, OBJ, GLB: the part as it is, or a block of the room it may
   fill) or a box around the pickups - load it with the forces the lap puts on the part, and let SIMP take away the
   material that carries little, down to a volume fraction: the lightest stiff shape for those loads.

   Parts with loads from the lap (assets/data/topology3d_<car>.json, fsae_vd.topology.parts3d; "Loads from my inputs"
   re-runs it with the workspace's inputs through the engine's topology_loads): rocker, upright, lower and upper
   A-arm, caliper bracket and the frame tabs at the chassis pickups on each axle, the wings' swan necks and the brake
   pedal. Any other part (a hub, an engine mount) is a custom part: put its pickups where they are, hold some, load others.

   Solver: topo/simp3d.js (hex elements, conjugate gradients, density filter, optimality criteria) on a pool of
   workers, one per load case (topo/run.js). The result: a closed surface (topo/mesh.js) shown over the design
   space, its mass, stiffness and stress, an STL for CAD, and its mass into the car. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { panels, workspaces } from "./core/layout.js";
import { commands } from "./core/commands.js";
import { prefs, setInput } from "./core/store.js";
import { el, $, fmt } from "./ui/dom.js";
import { getJSON } from "./core/data.js";
import { readMeshes } from "./build.js";
import { openDrawing, fromTopology, fromMeshes, topologyMeta } from "./topo/drawing.js";
import { PARTS, RES, ROLES, MAKE, MAKE_NOTE, runOpt, verifyProblem, fitVerify, summarizeVerify, verifyOpt, extrasOf, placePoint, GOALS, GOAL_NOTE, PULLS, pullKey, pullOf, AXN, regionsOf, newRegion, regionMesh, mfgNote, isComposite, matsOf, optFor, setOpt, withSaved, partMesh, defaultCustom, partOf, caseList as casesOn, cadTris as cadOf, centerOffset, autoPlace, placeNote, pickupsFromHoles, viewFrame, makeProblem, goalOf, summarize, trianglesOf, TopoRun, isoSurface, smooth, stl, local } from "./topo/core.js";

const ROLE_COL = { support: 0xc0392b, load: 0xeb6834, boss: 0x8a9099, off: 0xcccccc };

/* Workspace state (not part of the car document: nothing here is undoable except putting the mass in the car). */
const T = {
  loads: {},                 // car -> topology3d json (baseline, or from the user's inputs)
  loadsFrom: {},             // car -> "baseline" | "inputs"
  cad: null,                 // {name, tris (Float32Array, mm car axes, as imported), units, n}
  opt: withSaved(prefs.get("topo.opt", {})),
  custom: prefs.get("topo.custom", defaultCustom()),
  run: null, prob: null, res: null, live: null, msg: "", busy: false,
  vcad: null, vo: { off: [0, 0, 0], mirror: false, place: null }, ver: null, vmsg: "", verifying: false, showVer: false,   // Export & verify
};
const save = () => { const o = Object.assign({}, T.opt); prefs.put("topo.opt", o); prefs.put("topo.custom", T.custom); };
const bus = new EventTarget();
const changed = (what = "setup") => bus.dispatchEvent(new CustomEvent("c", { detail: what }));

async function loadsFor(app, car) {
  if (!T.loads[car]) { T.loads[car] = await getJSON(`assets/data/topology3d_${car}.json`, app.meta); T.loadsFrom[car] = "baseline"; }
  return T.loads[car];
}
const MATS = (app) => matsOf(T.loads[app.store.s.car]);   // carbon laminates follow the resin chosen on the site's Wings / Topology pages

/* The part, with a CAD body placed on it (fitted by its holes) the first time it is shown with that part. */
const currentPart = (app) => {
  const at = () => partOf(T.loads[app.store.s.car], T.opt, T.custom, app.store.s.car, T.cad);
  let p = at(); if (p && autoPlace(p, T.cad, T.opt)) { save(); p = at(); }
  return p;
};
const caseList = (part) => casesOn(part, T.opt);
const cadTris = () => cadOf(T.cad, T.opt);
const problem = (app) => makeProblem(T.loads[app.store.s.car], T.opt, T.custom, T.cad, app.store.s.car);

// ------------------------------------------------------------------ running
async function optimize(app) {
  if (T.run) return;
  let P;
  try { P = problem(app); } catch (e) { T.msg = e.message; app.log("Topology: " + e.message, "err"); changed("status"); return; }
  T.prob = P; T.res = null; T.live = { history: [] }; T.msg = `${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm, ${P.meta.cases.length} load case(s)…`;
  const goal = goalOf(T.opt, P.mat);
  const run = (T.run = new TopoRun(P.spec, Object.assign(runOpt(T.opt, P.mat), { goal }), (r) => {
    T.live = { it: r.it, xPhys: Float32Array.from(r.xPhys), compliance: r.compliance, volume: r.volume, change: r.change, seconds: r.seconds, history: [...T.live.history, { it: r.it, c: r.compliance, ch: r.change, v: r.volume }] };
    T.msg = r.note ? `Iteration ${r.it}: ${r.note}` : `Iteration ${r.it}: compliance ${fmt(r.compliance, 4)} J, volume fraction ${(r.volfrac ?? r.volume).toFixed(3)}, density change ${r.change.toFixed(3)}${r.gray != null ? `, gray ${(100 * r.gray).toFixed(0)} %` : ""}, ${r.seconds.toFixed(1)} s`;
    changed("live");
  }));
  app.status(`Topology: optimizing the ${P.part.name} on ${run.nw} worker(s)…`, "busy");
  app.log(`Topology: ${P.part.name}, ${P.meta.elements} elements (${fmt(P.meta.grid.h_mm, 3)} mm), ${P.meta.cases.length} load cases on ${run.nw} parallel worker(s)`);
  changed("status");
  try {
    const out = await run.start();
    T.res = summarize(P, out);
    const r = T.res;
    T.msg = `${out.stopped ? "Stopped" : out.converged ? "Converged" : "Iteration limit"} after ${out.history.length} iterations, ${out.seconds.toFixed(1)} s` + (out.note ? `: ${out.note}` : "");
    app.log(`Topology: ${P.part.name} ${fmt(r.mass_g, 4)} g (design space ${fmt(r.space_g, 4)} g), safety factor ${fmt(r.sf, 3)}, ${T.msg}`, "ok");
    app.status(`Topology: ${P.part.name} ${fmt(r.mass_g, 4)} g · ${T.msg}`, "ok");
  } catch (e) {
    T.msg = "Failed: " + e.message; app.log("Topology failed: " + e.message, "err"); app.status("Topology failed: " + e.message, "err");
  }
  T.run = null; changed("result"); app.commandsChanged();
}
// ------------------------------------------------------------------ setup panel
function mountSetup(host, app) {
  const root = el("div", { class: "gx-panel tp-setup" }); host.append(root);
  const num = (v, on, a = {}) => el("input", Object.assign({ type: "number", value: v, onchange: (e) => on(+e.target.value) }, a));
  const sel = (opts, v, on) => el("select", { onchange: (e) => on(e.target.value) }, Object.entries(opts).map(([k, l]) => el("option", { value: k, selected: String(k) === String(v) }, l)));
  const row = (label, ctl, unit, note) => el("div", { class: "prop" }, el("label", {}, label), el("div", { class: "prop-ctl" }, ctl, unit ? el("span", { class: "unit" }, unit) : null), note ? el("div", { class: "prop-note" }, note) : null);
  const set = (k, v, what) => { setOpt(T.opt, k, v); save(); changed(what || "setup"); };
  const draw = async () => {
    const car = app.store.s.car, o = T.opt;
    try { await loadsFor(app, car); } catch (e) { root.replaceChildren(el("div", { class: "empty" }, "The load cases could not be loaded: " + e.message)); return; }
    const part = currentPart(app), data = T.loads[car], mats = MATS(app), oe = optFor(o, part, mats);
    const busy = !!T.run;
    const sec = (title, open, ...kids) => el("details", { class: "gx-sec", "data-sec": title, open: prefs.get("topo.sec." + title, open) || null, ontoggle: (e) => prefs.put("topo.sec." + title, e.target.open) }, el("summary", {}, title), ...kids);
    // the study tree (the SolidWorks order): a numbered step per section, with what each has
    const study = (n, title, ok, what, open, ...kids) => { const d = sec(title, open, ...kids); d.querySelector("summary").replaceChildren(el("span", { class: "tp-n" + (ok ? " ok" : "") }, ok ? "✓" : String(n)), " " + title, el("span", { class: "tp-sum" }, what)); return d; };
    // ---- part and loads
    const nCases = part ? part.cases.filter((c, i) => ((o.caseOn || {})[part.key || "custom"] || {})[i] !== false).length : 0;
    const nHeld = part ? part.pickups.filter((q) => q.role === "support").length : 0;
    const partSec = study(1, "Fixtures & loads", !!part && nCases > 0 && nHeld > 0, part ? `${nHeld} held · ${part.pickups.length - nHeld} loaded · ${nCases} case${nCases === 1 ? "" : "s"}` : "no part", true,
      row("Part", sel(PARTS, o.part, (v) => set("part", v)), null, part?.notes?.[0]),
      o.part !== "custom" ? row("Axle", sel({ front: "Front", rear: "Rear" }, o.axle, (v) => set("axle", v))) : null,
      o.part !== "custom" ? el("div", { class: "prop" }, el("label", {}, "Loads"),
        el("div", { class: "prop-note" }, T.loadsFrom[car] === "inputs" ? "From the lap with your inputs (acceleration, skidpad, autocross)." : "From the baseline car's lap (acceleration, skidpad, autocross), pre-computed."),
        el("button", { class: "btn small", disabled: busy || null, title: "Run the events with the workspace's inputs and take the part loads from that lap", onclick: async (e) => {
          e.target.disabled = true; app.status("Topology: running the events for the part loads…", "busy");
          try { T.loads[car] = await app.engine.call("topology_loads", [car, JSON.parse(JSON.stringify(app.store.s.overrides[car]))]); T.loadsFrom[car] = "inputs"; app.log(`Topology: part loads from the lap with ${Object.keys(app.store.s.overrides[car]).length} changed input(s)`, "ok"); app.status("Topology: part loads updated", "ok"); }
          catch (err) { app.log("Topology loads failed: " + err.message, "err"); app.status("Topology loads failed: " + err.message, "err"); }
          changed("setup"); } }, "Loads from my inputs"),
        T.loadsFrom[car] === "inputs" ? el("button", { class: "btn small", onclick: () => { delete T.loads[car]; changed("setup"); } }, "Back to the baseline") : null) : null);
    // ---- design space
    const fileIn = el("input", { type: "file", accept: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf", hidden: true, onchange: async () => { const f = fileIn.files[0]; fileIn.value = ""; if (f) await importCad(app, f); } });
    const spaceSec = study(2, "Design space", o.space === "box" || !!T.cad, o.space === "cad" ? (T.cad ? T.cad.name : "import a CAD body") : `box, ${o.pad} mm room${oe.thick > 0 ? `, ${oe.thick} mm plate` : ""}`, true,
      el("div", { class: "prop" }, el("label", {}, "Start from"),
        el("label", { class: "tp-radio" }, el("input", { type: "radio", name: "tp-space", checked: o.space === "cad" || null, onchange: () => set("space", "cad") }), " a 3-D CAD model (the part, or the room it may fill)"),
        el("label", { class: "tp-radio" }, el("input", { type: "radio", name: "tp-space", checked: o.space === "box" || null, onchange: () => set("space", "box") }), " a box around the pickups")),
      o.space === "cad" ? el("div", { class: "prop" },
        el("div", { class: "prop-ctl" }, el("button", { class: "btn small primary", onclick: () => fileIn.click() }, T.cad ? "Replace the CAD model…" : "Import the CAD model…"), fileIn),
        T.cad ? el("div", { class: "prop-note" }, `${T.cad.name}: ${T.cad.n.toLocaleString()} triangles`) : el("div", { class: "prop-note" }, "STEP, IGES, SolidWorks (.SLDPRT / .SLDASM), STL, OBJ or GLB. Its round holes are fitted to the part's pickups (turned and moved into place); a body without them, export from the assembly in car axes (x forward, y left, z up), or line it up below. A closed solid; holes in the model stay holes."),
        T.cad ? el("div", {},
          row("Units in the file", sel({ mm: "mm", m: "m", in: "inch" }, T.cad.units, (v) => { T.cad.units = v; T.opt.place = null; save(); changed("setup"); })),
          el("div", { class: "prop-note" }, placeNote(part, T.cad, o)),
          el("div", { class: "prop-ctl" }, part?.key ? el("button", { class: "btn small", title: "Find the body's round holes and turn and move it so they sit on the part's pickups", onclick: () => { T.opt.place = null; T.opt.off = [0, 0, 0]; T.opt.mirror = false; currentPart(app); save(); changed("setup"); } }, "Fit to the pickups by its holes") : null,
            o.part === "custom" ? el("button", { class: "btn small", title: "A pickup on each round hole of the body, as it sits: the largest held, the others loaded (type their forces)", onclick: () => { const P = pickupsFromHoles(T.cad, T.opt); if (!P.length) { app.status("No round holes found in the body", "err"); return; } T.custom.pickups = P; save(); changed("setup"); } }, "Pickups from its holes") : null),
          el("div", { class: "prop" }, el("label", {}, "Move it [mm]"), el("div", { class: "prop-ctl" }, ...[0, 1, 2].map((k) => num(o.off[k], (v) => { o.off[k] = v; save(); changed("setup"); }, { step: 1, title: "xyz"[k], "aria-label": "offset " + "xyz"[k] }))),
            el("div", { class: "prop-ctl" }, el("button", { class: "btn small", title: "Move the model so its center is at the pickups' center", onclick: () => centerCad(app) }, "Center on the pickups"),
              el("label", { class: "small" }, el("input", { type: "checkbox", checked: o.mirror || null, onchange: (e) => set("mirror", e.target.checked) }), " mirror (a right-side part)")))) : null) : null,
      o.space === "box" ? row("Room around the pickups", num(o.pad, (v) => set("pad", v), { min: 0, max: 80, step: 1 }), "mm", "The box is laid along the part's own axes.") : null,
      o.space === "box" ? row("Plate thickness", num(oe.thick, (v) => set("thick", Math.max(0, v)), { min: 0, max: 60, step: 0.1 }), "mm", "When the pickups lie in one plane (a rocker) the box is a plate this thick, with the pins' bores through it. 0: a box as thick as the largest boss.") : null);
    // ---- goal (material and objective)
    let Pm = null, pErr = null; try { Pm = problem(app); } catch (e) { pErr = e; }
    const space_g = Pm ? Pm.meta.elements * (Pm.meta.grid.h_mm / 1e3) ** 3 * Pm.mat.rho * 1e3 : 0, h_mm = Pm?.meta.grid.h_mm || 0;
    const goalSec = study(3, "Goal", true, `${mats[oe.material]?.name || oe.material} · ${GOALS[o.goal]?.split(" (")[0] || o.goal}`, true,
      row("Material", sel(Object.fromEntries(Object.entries(mats).map(([k, m]) => [k, m.name])), oe.material, (v) => set("material", v)), null,
        `${mats[oe.material]?.yield_MPa} MPa ${isComposite(oe.material) ? "allowable" : "yield"}, ${mats[oe.material]?.rho} kg/m³.` + (isComposite(oe.material) ? ` Laid up in ${mats[oe.material]?.resin} (set on the site's Wings or Topology page). A quasi-isotropic laminate: its in-plane stiffness, and a design allowable in place of the yield. Cut the part from carbon sheet (Made by: plate) with the loads in the plate; through the thickness a laminate is far weaker than this. Typical values: put in your supplier's.` : "")),
      row("Objective", sel(GOALS, o.goal, (v) => set("goal", v)), null, GOAL_NOTE[o.goal]));
    // ---- constraints and manufacturing controls
    const red = Math.round(100 * (1 - oe.volfrac)), memb = +o.member_mm > 0 ? +o.member_mm : 2 * o.rmin * h_mm;
    const ctlSec = study(4, "Constraints & controls", true, `${o.goal === "light" ? `SF ${o.sf}` : `${red} % lighter`}${+o.umax > 0 ? ` · ≤ ${o.umax} mm` : ""}${+o.fmin > 0 ? ` · ≥ ${o.fmin} Hz` : ""} · member ${fmt(memb, 2)} mm · ${o.extrude ? "plate" : "3-D"}${mfgNote(o, part) ? " · " + mfgNote(o, part) : ""}`, false,
      row(o.goal === "light" ? "Mass reduction to start from" : "Target mass reduction", num(red, (v) => set("volfrac", Math.min(0.9, Math.max(0.02, 1 - v / 100))), { min: 10, max: 98, step: 1 }), "%",
        Pm ? `Of the design space (${fmt(space_g, 3)} g of ${Pm.mat.name}): the part keeps ${100 - red} %, about ${fmt(oe.volfrac * space_g, 3)} g, of which the bosses round the pins are ${fmt(Pm.meta.bossFrac * space_g, 3)} g.` : pErr?.message ? pErr.message + "." : ""),
      o.goal === "light" ? row("Safety factor on yield", num(o.sf, (v) => set("sf", Math.max(1, v)), { min: 1, max: 10, step: 0.1 }), null, "On the 99th-percentile von Mises stress of the worst load case.") : null,
      row("Largest displacement", num(+o.umax || 0, (v) => set("umax", Math.max(0, v)), { min: 0, step: 0.01 }), "mm",
        o.goal === "light" ? "A limit the lightest part must keep in every load case (0: none)." : "Checked on the result in every load case (0: none); with the objective Minimize mass it is a limit the optimizer keeps."),
      row("Lowest natural frequency", num(+o.fmin || 0, (v) => set("fmin", Math.max(0, v)), { min: 0, step: 10 }), "Hz",
        o.goal === "light" ? "The 0/1 part's first mode, held at its fixtures, must stay above this (0: none): a limit like the safety factor." : "The 0/1 part's first mode, held at its fixtures (0: none). If the result is under it, material is added back (up to 4 times), so the part comes out heavier than the target."),
      row("Smallest member", num(+o.member_mm || +memb.toFixed(2), (v) => set("member_mm", Math.max(0, v)), { min: 0, step: 0.5 }), "mm",
        `The thinnest member it may leave (about the density filter's diameter). ${h_mm ? `At this mesh (${fmt(h_mm, 3)} mm elements) the least is ${fmt(2.2 * h_mm, 3)} mm; ` : ""}larger gives fewer, thicker members (easier to machine). ${+o.member_mm > 0 ? "" : `Now set in elements (${o.rmin}).`}`),
      +o.member_mm > 0 ? el("button", { class: "btn small", onclick: () => set("member_mm", 0) }, "Set it in elements instead") : row("…or in elements", num(o.rmin, (v) => set("rmin", Math.max(1.1, v)), { min: 1.1, max: 4, step: 0.1 }), "elements"),
      row("Mesh", sel(RES, o.res, (v) => set("res", +v))),
      row("Made by", sel(MAKE, o.extrude ? "plate" : "free", (v) => set("extrude", v === "plate")), null, o.extrude ? MAKE_NOTE : null),
      row("Iterations at most", num(o.maxit, (v) => set("maxit", Math.max(5, Math.round(v))), { min: 5, max: 300, step: 5 })),
      mfgRows(o, part, oe, set, row, num, sel, Pm));
    // ---- load cases
    let casesSec = null;
    if (part) {
      const key = part.key || "custom", on = (o.caseOn = o.caseOn || {})[key] || {};
      const axleCases = o.part !== "custom" ? data.axles[part.axle || o.axle].cases : null;
      casesSec = sec("Load cases", true, el("table", { class: "gx-t tp-cases" }, el("tbody", {}, part.cases.map((c, i) => {
        const lc = c.why ? null : axleCases?.find((a) => a.name === c.name);
        return el("tr", {}, el("td", {}, el("label", {}, el("input", { type: "checkbox", checked: on[i] !== false || null, onchange: (e) => { o.caseOn[key] = Object.assign({}, on, { [i]: e.target.checked }); save(); changed("setup"); } }), " ", c.name)),
          el("td", { class: "small muted", title: lc?.why || c.why || "" }, lc ? `Fx ${fmt(lc.Fx, 3)} · Fy ${fmt(lc.Fy, 3)} · Fz ${fmt(lc.Fz, 3)} N` : (c.why || "")),
          el("td", {}, el("button", { class: "mini", title: "Show this case's forces in the view", onclick: () => { o.showCase = i; save(); changed("view"); } }, o.showCase === i ? "●" : "○")));
      }))), axleCases && part.cases.some((c) => !c.why && axleCases.find((a) => a.name === c.name)) ? el("div", { class: "prop-note" }, `Contact-patch forces of the ${part.axle || o.axle} left wheel (x forward, y left, z up), the envelope of the lap plus a bump case.`) : null);
    }
    // ---- pickups
    let pickSec = null;
    if (part && o.part !== "custom") {
      pickSec = sec("Pickups", false, el("table", { class: "gx-t tp-picks" }, el("thead", {}, el("tr", {}, el("th", {}, "pickup"), el("th", {}, "role"), el("th", {}, "boss r [mm]"))),
        el("tbody", {}, part.pickups.filter((q) => !q.yours).map((q) => el("tr", {}, el("td", {}, q.name),
          el("td", {}, sel(ROLES, q.role, (v) => { o.roles[`${part.key}.${q.name}`] = v; save(); changed("setup"); })),
          el("td", {}, num(q.boss_mm, (v) => { o.boss[`${part.key}.${q.name}`] = Math.max(1, v); save(); changed("setup"); }, { min: 1, max: 60, step: 0.5 })))))),
        el("div", { class: "prop-note" }, "Held pickups are fixed; loaded ones carry each case's force and moment; every boss is kept solid. Bolt holes are not cut: drill them in CAD."),
        el("button", { class: "btn small", onclick: () => { for (const k of Object.keys(o.roles)) if (k.startsWith(part.key + ".")) delete o.roles[k]; for (const k of Object.keys(o.boss)) if (k.startsWith(part.key + ".")) delete o.boss[k]; save(); changed("setup"); } }, "Back to the defaults"));
    } else if (o.part === "custom") {
      const P = T.custom.pickups, hp = app.bundle()?.geometry?.hardpoints, names = hp ? Object.keys(hp[o.axle]?.points || hp.front?.points || {}) : [];
      const put = () => { save(); changed("setup"); };
      pickSec = sec("Pickups (custom part)", true, ...P.map((p, i) => el("div", { class: "tp-pick" },
        el("div", { class: "prop-ctl" }, el("input", { type: "text", value: p.name, style: "flex:1", onchange: (e) => { p.name = e.target.value || `pickup ${i + 1}`; put(); } }),
          sel(ROLES, p.role, (v) => { p.role = v; if (v === "load") { p.F = p.F || [0, 0, -1000]; p.M = p.M || [0, 0, 0]; } put(); }),
          el("button", { class: "mini", title: "Remove", onclick: () => { P.splice(i, 1); put(); } }, "✕")),
        el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "at [mm]"), ...[0, 1, 2].map((k) => num(p.p_mm[k], (v) => { p.p_mm[k] = v; put(); }, { step: 1, "aria-label": "xyz"[k] })),
          names.length ? el("select", { title: "Put it on a hard point of the corner", onchange: (e) => { const q = (hp[o.axle]?.points || hp.front.points)[e.target.value]; if (q) { p.p_mm = q.map((v) => +(v * 1e3).toFixed(2)); put(); } } }, el("option", { value: "" }, "hard point…"), names.map((n) => el("option", { value: n }, n))) : null),
        el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "boss r"), num(p.boss_mm, (v) => { p.boss_mm = Math.max(1, v); put(); }, { min: 1, step: 0.5 }), el("span", { class: "unit" }, "mm")),
        p.role === "load" ? el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "F [N]"), ...[0, 1, 2].map((k) => num(p.F[k], (v) => { p.F[k] = v; put(); }, { step: 10 }))) : null,
        p.role === "load" ? el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "M [N·m]"), ...[0, 1, 2].map((k) => num(p.M[k], (v) => { p.M[k] = v; put(); }, { step: 1 }))) : null)),
        el("button", { class: "btn small", onclick: () => { P.push({ name: `pickup ${P.length + 1}`, p_mm: [0, 0, 0], boss_mm: 8, role: "support" }); put(); } }, "Add a pickup"),
        el("div", { class: "prop-note" }, "Car axes (x forward, y left, z up), mm. Hold at least one pickup and load at least one; forces in N, moments in N·m."));
    }
    const tree = el("ol", { class: "tp-tree" }, ...[["Fixtures & loads", partSec], ["Design space", spaceSec], ["Goal", goalSec], ["Constraints & controls", ctlSec], ["Optimize", null], ["Export & verify", null], ["Drawing", null]].map(([t, d], i) =>
      el("li", { class: (d ? (d.querySelector(".tp-n.ok") ? "ok" : "") : (T.res ? "ok" : "")) + (busy && i === 4 ? " on" : ""), title: d ? "Open this step" : "In the Result panel",
        onclick: () => { if (d) { d.open = true; d.scrollIntoView({ block: "nearest" }); } else document.querySelector(".tp-res [data-sec]")?.scrollIntoView({ block: "nearest" }); } }, t)));
    const go = el("div", { class: "tp-go" },
      busy ? el("button", { class: "btn", onclick: () => T.run?.stop() }, "Stop") : el("button", { class: "btn primary", disabled: !part || null, onclick: () => optimize(app) }, "Optimize"),
      el("span", { class: "small muted" }, T.msg || ""));
    if (o.part !== "custom" && part) partSec.append(el("div", { class: "tp-sub" }, extraSec(o, part, num, sel, busy)));
    if (casesSec) partSec.append(el("div", { class: "tp-sub" }, casesSec));
    if (pickSec) partSec.append(el("div", { class: "tp-sub" }, pickSec));
    root.replaceChildren(go, tree, partSec, spaceSec, goalSec, ctlSec);
  };
  const on = (e) => { if (e.detail === "setup" || e.detail === "result" || e.detail === "status") draw(); else if (e.detail === "live") { const m = $(".tp-go .muted", root); if (m) m.textContent = T.msg; } };
  bus.addEventListener("c", on);
  draw();
  return { update(keys) { if (keys.includes("car")) draw(); }, dispose() { bus.removeEventListener("c", on); } };
}

/* Fixtures and forces of your own on a lap part: placed by clicking the view (Click to add, over the view) or typed. */
function extraSec(o, part, num, sel, busy) {
  const X = extrasOf(o, part), put = () => { save(); changed("setup"); };
  const item = (x) => el("div", { class: "tp-pick" },
    el("div", { class: "prop-ctl" }, el("input", { type: "text", value: x.name, style: "flex:1", onchange: (e) => { const v = e.target.value.trim(); if (v && !part.pickups.some((q) => q.name === v)) x.name = v; put(); } }),
      sel({ support: "held", load: "loaded" }, x.role, (v) => { x.role = v; if (v === "load") { x.F = x.F || [0, 0, -1000]; x.M = x.M || [0, 0, 0]; } put(); }),
      el("button", { class: "mini", title: "Remove", onclick: () => { o.extra.splice(o.extra.indexOf(x), 1); put(); } }, "✕")),
    el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "at [mm]"), ...[0, 1, 2].map((k) => num(x.p_mm[k], (v) => { x.p_mm[k] = v; put(); }, { step: 1, "aria-label": "xyz"[k] })),
      el("span", { class: "unit" }, "r"), num(x.boss_mm, (v) => { x.boss_mm = Math.max(1, v); put(); }, { min: 1, step: 0.5, title: "boss radius [mm], kept solid" })),
    x.role === "load" ? el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "F [N]"), ...[0, 1, 2].map((k) => num(x.F[k], (v) => { x.F[k] = v; put(); }, { step: 10 }))) : null,
    x.role === "load" ? el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "M [N·m]"), ...[0, 1, 2].map((k) => num(x.M[k], (v) => { x.M[k] = v; put(); }, { step: 1 }))) : null,
    x.role === "load" ? el("div", { class: "prop-ctl" }, el("label", { class: "small" }, el("input", { type: "radio", name: "own-" + x.name, checked: !x.own || null, onchange: () => { x.own = false; put(); } }), " in every lap case"),
      el("label", { class: "small" }, el("input", { type: "radio", name: "own-" + x.name, checked: !!x.own || null, onchange: () => { x.own = true; put(); } }), " its own load case")) : null);
  return sec0("Your fixtures and forces", X.length > 0, el("div", { class: "prop-note" }, "Points of your own on the part, besides the lap's pickups: held (a fixture) or loaded (a force, N, and moment, N·m, in car axes). Click the view to place one on the body (Click to add, over the view: a force there pushes into the surface), or add one here and type where. Each gets a boss, kept solid."),
    ...X.map(item),
    el("div", { class: "prop-ctl" }, el("button", { class: "btn small", disabled: busy || null, onclick: () => { placePoint(o, T.custom, part, "support", part.pickups[0]?.p_mm || [0, 0, 0]); put(); } }, "Add a fixture"),
      el("button", { class: "btn small", disabled: busy || null, onclick: () => { placePoint(o, T.custom, part, "load", part.pickups[0]?.p_mm || [0, 0, 0]); put(); } }, "Add a force")));
}
const sec0 = (title, open, ...kids) => el("details", { class: "gx-sec", open: prefs.get("topo.sec." + title, open) || null, ontoggle: (e) => prefs.put("topo.sec." + title, e.target.open) }, el("summary", {}, title), ...kids);

/* Manufacturing controls: symmetry planes, the pull direction, and regions kept solid or empty (per part). */
function mfgRows(o, part, oe, set, row, num, sel, Pm) {
  const put = () => { save(); changed("setup"); }, Z = regionsOf(o, part);
  const symCtl = el("div", { class: "prop-ctl" }, ...[0, 1, 2].map((d) => el("label", { class: "small", title: d === 2 && oe.extrude ? "A plate profile is already the same through the plate" : `Mirror the design across the design space's mid-plane across ${AXN[d]}` },
    el("input", { type: "checkbox", disabled: (d === 2 && oe.extrude) || null, checked: !!o.sym?.[d] || null, onchange: (e) => { const v = [...(o.sym || [false, false, false])]; v[d] = e.target.checked; set("sym", v); } }), ` ${AXN[d]} `)));
  const pk = pullKey(o.pull), pullOpts = Object.fromEntries(Object.entries(PULLS).filter(([k]) => !(oe.extrude && k.startsWith("2:"))));
  const hp = part?.pickups || [];
  const region = (z, i) => el("div", { class: "tp-pick" },
    el("div", { class: "prop-ctl" },
      el("select", { onchange: (e) => { z.kind = e.target.value; put(); } }, el("option", { value: "keep", selected: z.kind !== "empty" || null }, "keep solid"), el("option", { value: "empty", selected: z.kind === "empty" || null }, "keep empty")),
      el("select", { onchange: (e) => { z.shape = e.target.value; put(); } }, el("option", { value: "ball", selected: z.shape !== "box" || null }, "ball"), el("option", { value: "box", selected: z.shape === "box" || null }, "box")),
      el("button", { class: "mini", title: "Remove", onclick: () => { o.frozen.splice(o.frozen.indexOf(z), 1); put(); } }, "✕")),
    el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "at [mm]"), ...[0, 1, 2].map((k) => num(z.c_mm[k], (v) => { z.c_mm[k] = v; put(); }, { step: 1, "aria-label": "xyz"[k] })),
      hp.length ? el("select", { title: "Center it on a pickup", onchange: (e) => { const q = hp.find((p) => p.name === e.target.value); if (q) { z.c_mm = q.p_mm.map((v) => +(+v).toFixed(2)); put(); } } }, el("option", { value: "" }, "pickup…"), hp.map((q) => el("option", { value: q.name }, q.name))) : null),
    z.shape === "box" ? el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "u v w [mm]"), ...[0, 1, 2].map((k) => num(z.size_mm[k], (v) => { z.size_mm[k] = Math.max(0, v); put(); }, { min: 0, step: 1, "aria-label": "size " + AXN[k] })))
      : el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "radius"), num(z.r_mm, (v) => { z.r_mm = Math.max(0, v); put(); }, { min: 0, step: 1 }), el("span", { class: "unit" }, "mm")));
  return el("div", {},
    row("Symmetry planes", symCtl, null, "Mid-planes of the design space across the part's axes (u, v, w: shown in Part axes). The design is mirrored across each; the loads need not be." + (Pm?.meta.symOff?.length ? ` The pickups are not mirror images across ${Pm.meta.symOff.join(", ")}: the mirrored members will have nothing to carry there.` : "")),
    row("Pull direction", sel(pullOpts, pk, (v) => set("pull", pullOf(v))), null, o.pull ? `A cast or molded part: no undercuts along ${AXN[o.pull.axis]}. ${o.pull.dir ? `The tool leaves toward ${o.pull.dir > 0 ? "+" : "−"}${AXN[o.pull.axis]}: every point of the part is backed by material all the way to the opposite face.` : "Both ways, a parting plane between: no hollow inside the part along that axis."} Not on an axis with a symmetry plane.` : "None: any shape (machined, printed). A plate profile already pulls straight through the plate."),
    el("div", { class: "prop" }, el("label", {}, "Frozen regions"),
      el("div", { class: "prop-note" }, `${part ? `${part.pickups.length} boss${part.pickups.length === 1 ? "" : "es"} round the pickups, kept solid (radii under Pickups)` : "The bosses round the pickups are kept solid"}; below, regions of your own (car axes, mm): kept solid (a face to bolt to, a weld land) or kept empty (room for a bolt head, a tool, a neighboring part).`),
      ...Z.map(region),
      el("button", { class: "btn small", disabled: !part || null, onclick: () => { o.frozen = [...(o.frozen || []), newRegion(part)]; put(); } }, "Add a region")));
}

/* ---- Export & verify: the part rebuilt in CAD from the optimized shape, checked under the same load cases (a plain
   linear static analysis of the body as it is, on the study's mesh): its stress, safety factor and displacement,
   then on to the Drawings page. Any CAD body can be checked this way, optimized here or not. */
async function importVerify(app, f) {
  try {
    app.status(`Reading ${f.name}…`, "busy");
    const { tris, n, units } = trianglesOf(await readMeshes(f.name, await f.arrayBuffer()));
    T.vcad = { name: f.name, tris, n, units }; T.vo = { off: [0, 0, 0], mirror: false, place: null }; T.ver = null; T.showVer = false;
    T.vmsg = `${f.name}: ${n.toLocaleString()} triangles, read as ${units}. Exported from the assembly (or from this page's STL) it is in car axes already; else fit it by its holes.`;
    app.log(`Topology: ${f.name} to verify (${n.toLocaleString()} triangles)`, "ok"); app.status(`${f.name} ready to verify`, "ok");
  } catch (e) { T.vmsg = `${f.name}: ${e.message}`; app.log(T.vmsg, "err"); app.status(T.vmsg, "err"); }
  changed("result");
}
async function verify(app) {
  if (!T.vcad || T.verifying || T.run) return;
  const car = app.store.s.car; let P;
  try { await loadsFor(app, car); P = verifyProblem(T.loads[car], T.opt, T.custom, T.vcad, car, T.vo); } catch (e) { T.vmsg = e.message; changed("result"); return; }
  T.verifying = true; app.commandsChanged(); T.vmsg = `Solving ${P.meta.cases.length} load case(s) on ${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm…`; changed("result");
  app.status(`Topology: verifying ${T.vcad.name}…`, "busy");
  try {
    const out = await new TopoRun(P.spec, { tol: 0.01, rho: P.mat.rho }).verify();
    T.ver = summarizeVerify(P, out, T.vcad, T.vo, T.opt); T.showVer = true;
    const r = T.ver;
    T.vmsg = `${r.loose ? "It moves as a mechanism: a force its fixtures cannot hold. " : ""}${out.seconds.toFixed(1)} s on the ${out.solver}.`;
    app.log(`Topology: ${T.vcad.name} verified: ${fmt(r.mass_g, 4)} g, safety factor ${fmt(r.sf, 3)}, largest displacement ${fmt(r.dmax_mm, 3)} mm`, "ok");
    app.status(`Verified: safety factor ${fmt(r.sf, 3)}, ${fmt(r.dmax_mm, 3)} mm`, "ok");
  } catch (e) { T.vmsg = "Verification failed: " + e.message; app.log(T.vmsg, "err"); app.status(T.vmsg, "err"); }
  T.verifying = false; changed("result"); app.commandsChanged();
}
function verifyDrawing(app) {
  const r = T.ver; if (!r || !T.vcad) return;
  const tris = cadOf(T.vcad, verifyOpt(T.opt, T.vo));
  const src = fromMeshes([{ positions: tris, index: null }], 1, { mass_g: r.mass_g, sf: r.sf, p99: Math.max(...r.p99_MPa), cases: r.cases.map((c) => c.name), material: r.mat?.name, yield: r.mat?.yield_MPa, count: r.part?.count, dmax_mm: r.dmax_mm });
  openDrawing(src, Object.assign(topologyMeta(r, app.store.s.car, T.opt, PARTS), { source: "verified CAD (" + T.vcad.name + ")" }))
    .then(() => app.log(`Topology: the verified ${T.vcad.name} sent to the Drawings page`, "ok"), (e) => app.log("Drawing failed: " + (e.message || e), "err"));
}
function verifyBlock(app) {
  const r = T.ver, o = T.opt, fileIn = el("input", { type: "file", accept: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf", hidden: true, onchange: async () => { const f = fileIn.files[0]; fileIn.value = ""; if (f) await importVerify(app, f); } });
  const kpi = (k, v, d) => el("div", { class: "tp-kpi" }, el("span", {}, k), el("b", {}, v), d ? el("small", {}, d) : null);
  const kids = [el("div", { class: "prop-note" }, "Rebuild the part in CAD from the shape above (Export STL), then check the CAD part here: the same load cases, no optimization, the body as it is. Any part can be checked, optimized here or not."),
    el("div", { class: "prop-ctl" }, el("button", { class: "btn small", onclick: () => fileIn.click() }, T.vcad ? "Another part…" : "Import the rebuilt part…"), fileIn,
      T.vcad ? el("button", { class: "btn small primary", disabled: T.verifying || T.run || null, onclick: () => verify(app) }, T.verifying ? "Verifying…" : r ? "Verify again" : "Verify") : null)];
  if (T.vcad) kids.push(el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, T.vcad.name),
    el("select", { title: "Units in the file", onchange: (e) => { T.vcad.units = e.target.value; T.ver = null; changed("result"); } }, ["mm", "m", "in"].map((u) => el("option", { value: u, selected: T.vcad.units === u || null }, u))),
    el("label", { class: "small" }, el("input", { type: "checkbox", checked: T.vo.mirror || null, onchange: (e) => { T.vo.mirror = e.target.checked; T.vo.place = null; T.ver = null; changed("result"); } }), " mirror"),
    el("button", { class: "mini", title: "Turn and move it so its round holes sit on the part's pickups", onclick: async () => { const car = app.store.s.car; await loadsFor(app, car); const f = fitVerify(T.loads[car], T.opt, T.custom, T.vcad, car, T.vo); T.vmsg = f ? `Fitted by ${f.matched} of ${f.of} holes (rms ${f.rms} mm).` : "No holes of the body match the pickups: it stays as it is (car axes)."; T.ver = null; changed("result"); } }, "Fit by its holes")));
  if (T.vmsg) kids.push(el("div", { class: "prop-note" }, T.vmsg));
  if (r) {
    const less = T.res ? 100 * (1 - r.mass_g / T.res.mass_g) : null;
    kids.push(el("div", { class: "tp-kpis" },
      kpi("Rebuilt part", `${fmt(r.mass_g, 4)} g`, T.res ? `optimized shape ${fmt(T.res.mass_g, 4)} g (${less >= 0 ? less.toFixed(0) + " % lighter" : (-less).toFixed(0) + " % heavier"})` : `voxels ${fmt(r.voxel_g, 4)} g`),
      kpi("Safety factor", fmt(r.sf, 3), `on yield (${r.mat.yield_MPa} MPa), 99th-percentile von Mises ${fmt(Math.max(...r.p99_MPa), 3)} MPa`),
      kpi("Largest displacement", `${fmt(r.dmax_mm, 3)} mm`, r.loose ? "a mechanism: check the fixtures" : +o.umax > 0 ? (r.dmax_mm <= +o.umax ? `within the ${o.umax} mm limit` : `over the ${o.umax} mm limit`) : "worst load case"),
      r.f1_Hz ? kpi("Lowest natural frequency", `${fmt(r.f1_Hz, 3)} Hz`, +o.fmin > 0 ? (r.f1_Hz >= +o.fmin ? `over the ${o.fmin} Hz limit` : `under the ${o.fmin} Hz limit`) : "first mode, held at its fixtures") : null),
      el("table", { class: "gx-t" }, el("thead", {}, el("tr", {}, el("th", {}, "load case"), el("th", {}, "von Mises p99 [MPa]"), el("th", {}, "largest disp. [mm]"))),
        el("tbody", {}, r.cases.map((c, i) => el("tr", { class: i === r.worst ? "ch" : "" }, el("td", {}, c.name), el("td", {}, fmt(c.p99, 3)), el("td", {}, Number.isFinite(c.disp) ? fmt(c.disp, 3) : "–"))))),
      el("div", { class: "prop-ctl" }, el("label", { class: "small" }, el("input", { type: "checkbox", checked: T.showVer || null, onchange: (e) => { T.showVer = e.target.checked; changed("view"); } }), " show it in the view, colored by stress"),
        el("button", { class: "btn small primary", onclick: () => verifyDrawing(app), title: "The verified CAD part on the Drawings page" }, "Drawing")),
      el("div", { class: "prop-note" }, `Linear static, ${r.meta.elements.toLocaleString()} elements of ${fmt(r.meta.grid.h_mm, 3)} mm (the study's mesh; a finer mesh reads the peaks closer). No fatigue or buckling.`));
  }
  return el("details", { class: "gx-sec", "data-sec": "verify", open: prefs.get("topo.sec.verify", true) || null, ontoggle: (e) => prefs.put("topo.sec.verify", e.target.open) }, el("summary", {}, "6 · Export & verify: check the rebuilt part"), ...kids);
}

async function importCad(app, f) {
  try {
    app.status(`Reading ${f.name}…`, "busy");
    useDesignSpace(app, f.name, await readMeshes(f.name, await f.arrayBuffer()));
  } catch (e) { app.log(`${f.name}: ${e.message}`, "err"); app.status(`${f.name}: ${e.message}`, "err"); }
}
/* Meshes ([{positions, index}], their units read from their size) as the design space: an imported CAD file, or a
   part sent from Part Design (partdesign.js "Send to Topology"). */
export function useDesignSpace(app, name, meshes, knownUnits = null) {
  const { tris, n, units: guess } = trianglesOf(meshes), units = knownUnits || guess;
  T.cad = { name, tris, n, units };
  T.opt.space = "cad"; T.opt.place = null; T.opt.off = [0, 0, 0]; T.opt.mirror = false; save();
  const part = currentPart(app), how = placeNote(part, T.cad, T.opt);
  app.log(`Topology: design space from ${name} (${n.toLocaleString()} triangles, read as ${T.cad.units}). ${how}`, "ok"); app.status(`${name} is the design space. ${how}`, "ok");
  changed("setup");
}
function centerCad(app) {
  const part = currentPart(app); if (!part || !T.cad) return;
  T.opt.place = { for: part.key || "custom", none: true }; T.opt.off = [0, 0, 0];
  T.opt.off = centerOffset(part, T.cad, T.opt);
  save(); changed("setup");
}

// ------------------------------------------------------------------ 3-D view
class TopoView {
  constructor(host, app) {
    this.app = app;
    this.wrap = el("div", { class: "vp" }); this.hud = el("div", { class: "vp-hud tp-hud" });
    host.append(this.wrap, this.hud);
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); this.wrap.append(r.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 1e5); this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, r.domElement); this.controls.enableDamping = true;
    this.controls.addEventListener("start", () => { this.moved = true; });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(300, 200, 500); this.scene.add(sun);
    const sun2 = new THREE.DirectionalLight(0xffffff, 0.6); sun2.position.set(-300, -200, -200); this.scene.add(sun2);
    // everything is drawn in car axes inside root, whose matrix shows it in the part's own axes (or leaves it in the car's)
    this.root = new THREE.Group(); this.root.matrixAutoUpdate = false; this.scene.add(this.root);
    this.g = {}; for (const k of ["space", "cad", "result", "picks", "arrows"]) { this.g[k] = new THREE.Group(); this.root.add(this.g[k]); }
    this.scene.add((this.axes = new THREE.AxesHelper(40)));   // at (0, 0, 0) of the view: the part's middle, or the car's origin
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.wrap);
    const loop = () => { this._raf = requestAnimationFrame(loop); this.controls.update(); r.render(this.scene, this.camera); };
    loop();
    this.fitted = null;
  }
  resize() {
    const w = this.wrap.clientWidth, h = this.wrap.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (this.lastBox && !this.moved) this.fit(this.lastBox);   // a resized view keeps the whole part in it until you turn it
  }
  dispose() { cancelAnimationFrame(this._raf); this.ro.disconnect(); this.renderer.dispose(); }
  /* The nearest surface under the pointer (CAD body, result, design space): the point and outward normal in car axes. */
  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const objs = ["cad", "result", "space"].filter((k) => this.g[k].visible).flatMap((k) => this.g[k].children.filter((c) => c.isMesh));
    const h = ray.intersectObjects(objs, false)[0]; if (!h) return null;
    const p = this.root.worldToLocal(h.point.clone());
    let n = h.face ? h.face.normal.clone() : null;
    if (n && n.dot(this.root.worldToLocal(ray.ray.origin.clone()).sub(p)) < 0) n.negate();   // the side facing the camera
    return { p: [p.x, p.y, p.z], n: n ? [n.x, n.y, n.z] : null };
  }
  clear(k) { const g = this.g[k]; for (const c of [...g.children]) { g.remove(c); c.traverse?.((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); } }
  meshOf(m, mat) { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3)); if (m.index) geo.setIndex(new THREE.BufferAttribute(m.index, 1)); geo.computeVertexNormals(); return new THREE.Mesh(geo, mat); }
  fit(box) {
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(30, box.getSize(new THREE.Vector3()).length() / 2);
    this.lastBox = box.clone(); this.moved = false;
    // far enough that the bounding sphere fits the narrower of the view's height and width
    const half = (this.camera.fov * Math.PI) / 360, d = (1.12 * r) / Math.sin(half) / Math.min(1, this.camera.aspect || 1);
    this.controls.target.copy(c);
    this.camera.position.copy(c).add(new THREE.Vector3(1.1, -1.6, 0.9).normalize().multiplyScalar(d));
    this.camera.near = d / 100; this.camera.far = d * 20; this.camera.updateProjectionMatrix();
    this.axes.scale.setScalar(Math.max(0.5, r / 120));
  }
  /* Everything but the result: design space (CAD ghost, or the voxel space), pickups, the shown case's forces. */
  setup() {
    const app = this.app, o = T.opt;
    for (const k of ["space", "cad", "picks", "arrows"]) this.clear(k);
    const part = currentPart(app); if (!part) return;
    const VF = viewFrame(part, !!o.view.car);
    this.root.matrix.set(...VF.M); this.root.updateMatrixWorld(true);
    let P = null; try { P = T.prob && T.run ? T.prob : problem(app); } catch (e) { this.hud.textContent = e.message; }
    const box = new THREE.Box3();
    if (P) {
      const ne = P.meta.grid.nx * P.meta.grid.ny * P.meta.grid.nz, val = new Float32Array(ne);
      for (let e = 0; e < ne; e++) val[e] = P.spec.mask[e];
      const sp = this.meshOf(isoSurface(P.meta.grid, P.meta.frame, val, 0.5), new THREE.MeshStandardMaterial({ color: 0x2a78d6, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
      this.g.space.add(sp); box.expandByObject(sp);
      // the frozen regions placed by hand: green kept solid, red kept empty
      for (const z of regionsOf(o, part)) this.g.space.add(this.meshOf(regionMesh(z, P.meta.frame), new THREE.MeshStandardMaterial({ color: z.kind === "empty" ? 0xe5484d : 0x22a06b, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })));
      this.hud.textContent = `Design space: ${P.meta.elements.toLocaleString()} elements of ${fmt(P.meta.grid.h_mm, 3)} mm` + (P.meta.cadElements != null ? ` (CAD body ${P.meta.cadElements.toLocaleString()})` : "");
    }
    const t = o.space === "cad" ? cadTris() : null;
    if (t) {
      const cad = this.meshOf({ positions: t, index: null }, new THREE.MeshStandardMaterial({ color: 0x9aa7bd, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
      cad.add(new THREE.LineSegments(new THREE.EdgesGeometry(cad.geometry, 30), new THREE.LineBasicMaterial({ color: 0x6b7a94, transparent: true, opacity: 0.5 })));
      this.g.cad.add(cad); box.expandByObject(cad);
    }
    for (const q of part.pickups) {
      if (q.role === "off") continue;
      const s = new THREE.Mesh(new THREE.SphereGeometry(Math.max(2, q.boss_mm * 0.35), 18, 12), new THREE.MeshStandardMaterial({ color: ROLE_COL[q.role] }));
      s.position.set(...q.p_mm); this.g.picks.add(s); s.updateMatrixWorld(); box.expandByPoint(s.getWorldPosition(new THREE.Vector3()));
    }
    const c = part.cases[Math.min(o.showCase || 0, part.cases.length - 1)];
    if (c) {
      const F = Object.values(c.loads).map((l) => Math.hypot(...l.F)), fmax = Math.max(1, ...F), L = 70;
      for (const [n, l] of Object.entries(c.loads)) {
        const q = part.pickups.find((p) => p.name === n); if (!q || q.role !== "load") continue;
        const f = new THREE.Vector3(...l.F), m = f.length(); if (m < 1e-6) continue;
        const len = 15 + L * m / fmax, dir = f.clone().normalize(), from = new THREE.Vector3(...q.p_mm).sub(dir.clone().multiplyScalar(len));
        this.g.arrows.add(new THREE.ArrowHelper(dir, from, len, 0x1d4ed8, 10, 6));
      }
    }
    for (const [k, v] of Object.entries({ space: o.view.space, cad: o.view.space, picks: o.view.picks, arrows: o.view.arrows })) this.g[k].visible = v !== false;
    if (VF.car) box.expandByPoint(new THREE.Vector3(0, 0, 0));   // the car's origin in view
    const key = `${app.store.s.car}.${o.part}.${o.axle}.${o.space}.${T.cad?.name || ""}.${VF.car ? "car" : "part"}`;
    if (!box.isEmpty() && this.fitted !== key) { this.fit(box); this.fitted = key; }
  }
  /* The design: the live density field while running, or the final result. */
  result() {
    this.clear("result");
    const o = T.opt;
    let grid, frame, val, scal = null;
    if (T.run && T.live?.xPhys && T.prob) {
      grid = T.prob.meta.grid; frame = T.prob.meta.frame; val = new Float32Array(grid.nx * grid.ny * grid.nz);
      const m = T.prob.spec.mask; let a = 0; for (let e = 0; e < val.length; e++) if (m[e]) val[e] = T.live.xPhys[a++];
    } else if (T.showVer && T.ver) { grid = T.ver.meta.grid; frame = T.ver.meta.frame; val = T.ver.val; scal = T.ver.vm; }
    else if (T.res) { grid = T.res.meta.grid; frame = T.res.meta.frame; val = T.res.val; scal = o.color === "stress" ? T.res.vm : null; }
    if (!val) return;
    const ver = !T.run && T.showVer && T.ver, res = ver ? T.ver : T.res;
    const mesh = T.run || ver ? isoSurface(grid, frame, val, 0.5, scal) : partMesh(T.res, o, scal);
    if (ver) smooth(mesh, 4, 0.5, -0.53);
    this.last = mesh;
    const mat = new THREE.MeshStandardMaterial({ color: scal ? 0xffffff : 0xeb6834, roughness: 0.55, metalness: 0.1, vertexColors: !!scal, side: THREE.DoubleSide });
    const obj = this.meshOf(mesh, mat);
    if (scal && mesh.scalar) {
      const top = Math.max(1, res.mat.yield_MPa), cols = new Float32Array(mesh.scalar.length * 3), c = new THREE.Color();
      mesh.scalar.forEach((s, i) => { c.setHSL(0.66 * (1 - Math.min(1, s / top)), 0.85, 0.5); cols.set([c.r, c.g, c.b], 3 * i); });
      obj.geometry.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    }
    this.g.result.add(obj);
    this.g.result.visible = o.view.result !== false;
  }
}

function mountView(host, app) {
  host.classList.add("tp-viewhost");
  const v = new TopoView(host, app);
  const bar = el("div", { class: "tp-bar" },
    ...[["space", "Design space"], ["result", "Result"], ["picks", "Pickups"], ["arrows", "Forces"]].map(([k, l]) =>
      el("label", {}, el("input", { type: "checkbox", checked: T.opt.view[k] !== false || null, onchange: (e) => { T.opt.view[k] = e.target.checked; save(); v.setup(); v.result(); } }), " ", l)),
    el("span", { class: "tp-frame", role: "group", "aria-label": "Axes of the view" },
      ...[[false, "Part axes", "The part square and centered in its own axes (u, v, w; w along the pin / through the plate), (0, 0, 0) at the middle of its pickups"], [true, "Car axes (0, 0, 0)", "Where the part sits on the car: car axes, the axes drawn at the car's origin (0, 0, 0)"]].map(([car, l, tip]) =>
        el("button", { class: "mini" + (!!T.opt.view.car === car ? " on" : ""), title: tip, onclick: (e) => { T.opt.view.car = car; save(); e.target.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.target)); v.setup(); } }, l))),
    el("button", { class: "mini", onclick: () => { v.fitted = null; v.setup(); } }, "Fit"),
    el("span", { class: "tp-frame tp-place", role: "group", "aria-label": "Click the view to add" }, el("span", { class: "unit" }, "Click to add:"),
      ...[["support", "Fixture"], ["load", "Force"], ["keep", "Keep solid"], ["empty", "Keep empty"]].map(([k, l]) =>
        el("button", { class: "mini" + (T.placing === k ? " on" : ""), title: `Then click the body (or the design space) in the view to put a ${l.toLowerCase()} there; click again here, or Esc, to stop`, onclick: (e) => { T.placing = T.placing === k ? null : k; e.target.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.target && !!T.placing)); v.wrap.style.cursor = T.placing ? "crosshair" : ""; } }, l))));
  host.append(bar);
  // a click (not a drag) on the view while placing: the point on the nearest surface under the pointer, in car axes
  let down = null;
  v.renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  v.renderer.domElement.addEventListener("pointerup", (e) => {
    if (!T.placing || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    const hit = v.pick(e); if (!hit) { app.status("Nothing under the pointer: click on the body or the design space", "warn"); return; }
    const o = T.opt, part = currentPart(app); if (!part) return;
    if (T.placing === "keep" || T.placing === "empty") { o.frozen = [...(o.frozen || []), Object.assign(newRegion(part), { kind: T.placing, c_mm: hit.p.map((x) => +x.toFixed(2)), r_mm: 8 })]; }
    else { const x = placePoint(o, T.custom, part, T.placing, hit.p, hit.n); app.log(`Topology: ${x.name} at (${x.p_mm.map((q) => fmt(q, 3)).join(", ")}) mm${x.F ? `, F (${x.F.join(", ")}) N into the surface` : ""}`, "ok"); }
    save(); changed("setup");
  });
  const esc = (e) => { if (e.key === "Escape" && T.placing) { T.placing = null; bar.querySelectorAll(".tp-place button").forEach((b) => b.classList.remove("on")); v.wrap.style.cursor = ""; } };
  window.addEventListener("keydown", esc);
  let t = null;
  const on = (e) => {
    if (e.detail === "live") { cancelAnimationFrame(t); t = requestAnimationFrame(() => v.result()); return; }
    if (e.detail === "setup" || e.detail === "view") { clearTimeout(v._d); v._d = setTimeout(() => v.setup(), 120); }
    if (e.detail === "result" || e.detail === "view") v.result();
    if (e.detail === "result") v.setup();
  };
  bus.addEventListener("c", on);
  loadsFor(app, app.store.s.car).then(() => { v.setup(); v.result(); }).catch(() => {});
  T.view = v;
  return { resize: () => v.resize(), update(keys) { if (keys.includes("car")) loadsFor(app, app.store.s.car).then(() => v.setup()); }, dispose() { bus.removeEventListener("c", on); window.removeEventListener("keydown", esc); v.dispose(); if (T.view === v) T.view = null; } };
}

// ------------------------------------------------------------------ results panel
function mountResults(host, app) {
  const root = el("div", { class: "gx-panel tp-res" }); host.append(root);
  const conv = el("div", { class: "tp-conv" });
  const draw = () => {
    const r = T.res, o = T.opt, kpi = (k, v, d) => el("div", { class: "tp-kpi" }, el("span", {}, k), el("b", {}, v), d ? el("small", {}, d) : null);
    const kids = [];
    if (T.run && T.live) kids.push(el("div", { class: "tp-kpis" }, kpi("Iteration", String(T.live.it || 0), `${(T.live.seconds || 0).toFixed(1)} s`), kpi("Compliance", fmt(T.live.compliance, 4) + " J"), kpi("Density change", (T.live.change ?? 1).toFixed(3))));
    if (r) {
      const less = r.cad_g ? 100 * (1 - r.mass_g / r.cad_g) : null;
      kids.push(el("div", { class: "tp-kpis" },
        kpi("Optimized part", `${fmt(r.mass_g, 4)} g`, r.cad_g ? `CAD body ${fmt(r.cad_g, 4)} g · ${less.toFixed(0)} % lighter` : `design space ${fmt(r.space_g, 4)} g`),
        kpi("Safety factor", fmt(r.sf, 3), `on yield (${r.mat.yield_MPa} MPa), 99th-percentile von Mises ${fmt(Math.max(...r.p99_MPa), 3)} MPa`),
        Number.isFinite(r.dmax_mm) && r.dmax_mm > 0 ? kpi("Largest displacement", `${fmt(r.dmax_mm, 3)} mm`, r.loose ? "it moves as a mechanism: a force the fixtures cannot hold (hold it at another point, or check your forces)" : +o.umax > 0 ? (r.dmax_mm <= +o.umax ? `within the ${o.umax} mm limit` : `over the ${o.umax} mm limit`) : "worst load case, any point of the part") : null,
        r.f1_Hz ? kpi("Lowest natural frequency", `${fmt(r.f1_Hz, 3)} Hz`, +o.fmin > 0 ? (r.f1_Hz >= +o.fmin ? `over the ${o.fmin} Hz limit` : `under the ${o.fmin} Hz limit: more material, or hold it at another point`) : "first mode of the 0/1 part, held at its fixtures (linear, no damping)") : null,
        kpi("Mesh", `${r.meta.elements.toLocaleString()} elements`, `${fmt(r.meta.grid.h_mm, 3)} mm, ${r.out.history.length} iterations${r.out.converged ? "" : r.out.stopped ? " (stopped)" : " (limit)"}`)),
        el("table", { class: "gx-t" }, el("thead", {}, el("tr", {}, el("th", {}, "load case"), el("th", {}, "compliance [J]"), el("th", {}, "von Mises p99 [MPa]"), el("th", {}, "largest disp. [mm]"))),
          el("tbody", {}, r.cases.map((c, i) => el("tr", { class: i === r.worst ? "ch" : "" }, el("td", {}, c.name), el("td", {}, fmt(c.compliance, 3)), el("td", {}, fmt(c.p99, 3)), el("td", {}, Number.isFinite(c.disp) ? fmt(c.disp, 3) : "–"))))),
        el("div", { class: "prop" }, el("label", {}, "Surface"),
          el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "density ≥"), el("input", { type: "range", min: 0.2, max: 0.8, step: 0.05, value: o.iso, oninput: (e) => { o.iso = +e.target.value; save(); changed("view"); } }), el("span", { class: "unit" }, String(o.iso))),
          el("div", { class: "prop-ctl" }, el("label", { class: "small" }, el("input", { type: "checkbox", checked: o.smooth || null, onchange: (e) => { o.smooth = e.target.checked; save(); changed("view"); } }), " smooth"),
            el("select", { onchange: (e) => { o.color = e.target.value; save(); changed("view"); } }, el("option", { value: "density", selected: o.color !== "stress" || null }, "Plain"), el("option", { value: "stress", selected: o.color === "stress" || null }, "Colored by stress (worst case)")))),
        el("div", { class: "prop", "data-sec": "export" }, el("label", {}, "6 · Export & verify → 7 · Drawing"),
          el("button", { class: "btn small primary", onclick: () => drawing(app) }, "Drawing"),
          el("button", { class: "btn small", onclick: () => exportStl(app) }, "Export STL"),
          el("div", { class: "prop-note" }, "Car axes, mm: it drops into the assembly where the design space was. Rebuild the CAD part from it, then check that part in FEA under the same load cases before machining. The Drawings page stays separate: it also takes parts from the Build workspace.")),
        intoCar(app, r));
    }
    if (!T.run && !r) kids.push(el("div", { class: "empty" }, "Pick a part and a design space, then Optimize. The new shape grows in the view as the optimizer works."));
    kids.push(verifyBlock(app));
    kids.push(conv);
    if (r?.part?.notes?.length) kids.push(el("details", { class: "gx-sec" }, el("summary", {}, "About this part's loads"), el("ul", { class: "small" }, r.part.notes.map((n) => el("li", {}, n)))));
    root.replaceChildren(...kids);
    plotConv();
  };
  const plotConv = () => {
    const h = T.run ? T.live?.history : T.res?.out?.history.map((x) => ({ it: x.it, c: x.compliance, ch: x.change }));
    if (!h?.length || typeof Plotly === "undefined") { conv.replaceChildren(); return; }
    conv.style.height = "200px";
    Plotly.react(conv, [{ x: h.map((p) => p.it), y: h.map((p) => p.c), name: "compliance [J]", mode: "lines", line: { color: "#2a78d6", width: 2 } },
      { x: h.map((p) => p.it), y: h.map((p) => p.ch), name: "density change", yaxis: "y2", mode: "lines", line: { color: "#eb6834", width: 1.5, dash: "dot" } }],
    { margin: { l: 44, r: 40, t: 8, b: 30 }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { size: 10 }, showlegend: false,
      xaxis: { title: { text: "iteration", font: { size: 10 } } }, yaxis: { type: "log", title: { text: "compliance [J]", font: { size: 10 } } }, yaxis2: { overlaying: "y", side: "right", range: [0, 0.25], title: { text: "change", font: { size: 10 } } } },
    { displayModeBar: false, responsive: true });
  };
  const on = (e) => { if (e.detail === "live") { clearTimeout(root._t); root._t = setTimeout(draw, 150); } else if (e.detail === "result" || e.detail === "status") draw(); };
  bus.addEventListener("c", on);
  draw();
  return { resize: () => { if (conv.data) Plotly.Plots.resize(conv); }, dispose() { bus.removeEventListener("c", on); } };
}
function intoCar(app, r) {
  if (r.part.name === "custom part") return null;
  const car = app.store.s.car, key = "vehicle:mass.mass_no_driver", inp = app.bundle()?.schema.inputs.find((i) => i.key === key);
  if (!inp) return null;
  const old = el("input", { type: "number", min: 0, step: 1, value: r.cad_g ? Math.round(r.cad_g) : "", placeholder: "g each", style: "width:90px" });
  return el("div", { class: "prop" }, el("label", {}, "Into the car"),
    el("div", { class: "prop-ctl" }, el("span", { class: "unit" }, "current part"), old, el("span", { class: "unit" }, "g each")),
    el("button", { class: "btn small", onclick: () => {
      const g0 = +old.value; if (!(g0 > 0)) return app.log("Topology: type the current part's mass first", "warn");
      const dm = (r.mass_g - g0) / 1e3 * (r.part.count || 2), ov = app.store.s.overrides[car], now = key in ov ? ov[key] : inp.value;
      app.store.exec(setInput(car, key, +(now + dm).toFixed(4), `Topology: ${r.part.name} ${dm >= 0 ? "+" : ""}${fmt(dm, 3)} kg`));
      app.status(`Car mass ${dm >= 0 ? "+" : ""}${fmt(dm, 3)} kg (${r.part.count || 2} × ${r.part.name}). Run the simulation for the lap times.`, "ok");
    } }, "Put the new mass in the car"),
    el("div", { class: "prop-note" }, `Changes the car's mass without driver by ${r.part.count || 2} × (new − current). Then Run for what it does to the lap.`));
}
function drawing(app) {
  const r = T.res; if (!r) return;
  openDrawing(fromTopology(r, partMesh(r, T.opt)), topologyMeta(r, app.store.s.car, T.opt, PARTS)).then(() => app.log(`Topology: the ${r.part.name} sent to the Drawings page`, "ok"), (e) => app.log("Drawing failed: " + (e.message || e), "err"));
}
function exportStl(app) {
  const r = T.res; if (!r) return;
  const mesh = partMesh(r, T.opt);
  const name = `${app.store.s.car}_${r.part.name.replace(/[^\w]+/g, "_")}_topology.stl`.replace(/_+/g, "_");
  const a = el("a", { href: URL.createObjectURL(new Blob([stl(mesh, r.part.name)], { type: "model/stl" })), download: name });
  document.body.append(a); a.click(); a.remove();
  app.log(`Topology: ${name} written (${(mesh.index.length / 3).toLocaleString()} triangles, mm, car axes)`, "ok");
}

// ------------------------------------------------------------------ registration
panels.register(
  { id: "topo-setup", title: "Topology setup", mount: mountSetup },
  { id: "topo-view", title: "Topology", mount: mountView },
  { id: "topo-results", title: "Result", mount: mountResults },
);
export function registerTopology(app) {
  const icon = '<svg viewBox="0 0 20 20"><path d="M3 15l4-9 3 5 2-3 5 7z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="7" cy="6" r="1.6" fill="currentColor"/></svg>';
  commands.register(
    { id: "topo.run", label: "Topology: optimize the part", short: "Optimize", group: "Topology", icon: '<svg viewBox="0 0 20 20"><path d="M6 4l10 6-10 6z" fill="currentColor"/></svg>', run: () => optimize(app), enabled: () => !T.run },
    { id: "topo.stop", label: "Topology: stop", short: "Stop", group: "Topology", icon: '<svg viewBox="0 0 20 20"><rect x="5" y="5" width="10" height="10" fill="currentColor"/></svg>', run: () => T.run?.stop(), enabled: () => !!T.run },
    { id: "topo.import", label: "Topology: import a CAD model as the design space (STEP, IGES, SolidWorks, STL, OBJ, GLB)", short: "CAD space", group: "Topology", icon: '<svg viewBox="0 0 20 20"><path d="M10 3v10M6 9l4 4 4-4M4 17h12" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
      run: () => { const i = el("input", { type: "file", accept: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf" }); i.onchange = () => i.files[0] && importCad(app, i.files[0]); i.click(); } },
    { id: "topo.drawing", label: "Topology: the optimized part as a machining drawing on the Drawings page (PDF, DXF, SVG, PNG)", short: "Drawing", group: "Topology", icon, run: () => drawing(app), enabled: () => !!T.res },
    { id: "topo.verify", label: "Topology: verify a rebuilt CAD part under the same load cases (stress, safety factor, displacement)", short: "Verify", group: "Topology", icon: '<svg viewBox="0 0 20 20"><path d="M4 10l4 4 8-8" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
      run: () => { if (T.vcad) return verify(app); const i = el("input", { type: "file", accept: ".step,.stp,.iges,.igs,.sldprt,.sldasm,.stl,.obj,.glb,.gltf" }); i.onchange = async () => { if (i.files[0]) { await importVerify(app, i.files[0]); verify(app); } }; i.click(); }, enabled: () => !T.run && !T.verifying },
    { id: "topo.stl", label: "Topology: export the optimized part as STL", short: "STL", group: "Topology", icon, run: () => exportStl(app), enabled: () => !!T.res },
    ...Object.entries(PARTS).map(([k, l]) => ({ id: "topo.part." + k, label: `Topology part: ${l}`, short: l.split(" (")[0], group: "Topology", icon, run: () => { T.opt.part = k; save(); changed("setup"); }, active: () => T.opt.part === k })),
  );
}
workspaces.register({
  id: "topology", label: "Topology",
  ribbon: [{ tab: "Topology", groups: [{ label: "Part", commands: Object.keys(PARTS).map((k) => "topo.part." + k) }, { label: "Design space", commands: ["topo.import"] },
    { label: "Optimize", commands: ["topo.run", "topo.stop", "topo.drawing", "topo.stl", "topo.verify"] }, { label: "Car", commands: ["sim.run", "edit.undo", "edit.redo"] }] }],
  regions: { left: ["topo-setup"], center: ["topo-view"], right: ["topo-results"], bottom: ["messages"] },
  sizes: { left: 330, right: 330, bottom: 120 },
});
