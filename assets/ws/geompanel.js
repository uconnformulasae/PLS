/* The Geometry panel (Build workspace, right dock): every dimension of the car you can type, by subsystem.

     Corner      pick FL / FR / RL / RR; "Apply to" repeats each edit on the other corners you tick (geomedit.js)
       Dimensions   wishbones, upright and kingpin, tie rod / toe link, pull or push rod, rocker, damper, anti-roll bar
       Hard points  every point of the corner, x / y / z (the rigid-part rule of the Planes sketch applies)
     Wheels and axles   track, wheelbase, static camber and toe (inputs of the lap sim: both sides of an axle)
     Mass               CG height and front weight fraction
     Frame              each frame station's fore–aft position (its joints move together), the frame's size
     Wings              each wing as a whole (fore–aft, height, angle) and each element (angle, chord, position)
   Each edit is one undoable step on the same inputs the Planes sketch and the rest of the site use. */
import { panels } from "./core/layout.js";
import { setInput, prefs } from "./core/store.js";
import { el } from "./ui/dom.js";
import { CORNERS, cornerOf, targetChips, targetsOf, targetsText, paramTable, applyParam, asymmetric, cornersCmd, pointEdit, rigidC, rigidMode, toLocal } from "./geomedit.js";
import { carModel, wingEl, wingDesign, wingCmd, frameStations, frameCmd, multi, applyWings, commitPoint, inputVal, moveRearOn, wingEdited } from "./planes.js";

const DEG = 180 / Math.PI;
const SHORT = { CHAS_LowFor: "Lower wishbone, front pivot", CHAS_LowAft: "Lower wishbone, rear pivot", CHAS_UppFor: "Upper wishbone, front pivot", CHAS_UppAft: "Upper wishbone, rear pivot",
  UPRI_LowPnt: "Lower ball joint", UPRI_UppPnt: "Upper ball joint", CHAS_TiePnt: "Tie rod / toe link, inboard", UPRI_TiePnt: "Tie rod / toe link, upright", NSMA_PPAttPnt: "Rod, upright end",
  CHAS_AttPnt: "Damper, chassis end", CHAS_RocAxi: "Rocker axis point", CHAS_RocPiv: "Rocker pivot", ROCK_RodPnt: "Rocker, rod point", ROCK_CoiPnt: "Rocker, damper point",
  NSMA_UBarAttPnt: "Drop link, rocker end", UBAR_AttPnt: "Anti-roll bar, blade tip", CHAS_PivPnt: "Anti-roll bar, pivot" };

const num = (label, value, unit, onSet, o = {}) => el("tr", { class: (o.changed ? "ch" : "") + (o.ro ? " ro" : ""), title: o.title || "" }, el("td", {}, label),
  el("td", {}, o.ro ? el("span", { class: "gx-ro" }, value) : el("input", { type: "number", step: o.step || "0.1", value, onchange: (e) => { const v = +e.target.value; if (isFinite(v)) onSet(v); } })),
  el("td", { class: "u" }, unit), el("td", { class: "d" }, o.delta || ""));
const sec = (key, title, open, ...kids) => el("details", { class: "gx-sec", open: prefs.get("geom.open." + key, open) || null, ontoggle: (e) => prefs.put("geom.open." + key, e.target.open) }, el("summary", {}, title), ...kids);
const dmm = (v, b) => (Math.abs(v - b) > 5e-6 ? `${v - b > 0 ? "+" : ""}${((v - b) * 1000).toFixed(2)}` : "");

function cornerSection(app, M) {
  const cid = prefs.get("geom.corner", "FL"), c = cornerOf(cid), C = M.C[cid]; if (!C) return el("p", { class: "muted small" }, "This car has no hard points for that corner.");
  const G = M.G, H = G.hardpoints[c.axle], base = H.points, rerender = () => app.store.set({ planeOpts: Date.now() });
  const pick = el("div", { class: "gx-corners" }, ...CORNERS.map((d) => el("button", { class: "chip" + (d.id === cid ? " on" : ""), title: d.name, onclick: () => { prefs.put("geom.corner", d.id); prefs.put("planes.side", d.side); rerender(); } }, d.id)),
    el("select", { title: "How the upright and the rocker follow when you move one of their points", onchange: (e) => { prefs.put("planes.rigid", e.target.value); rerender(); } },
      ...[["turn", "Rigid parts: turn"], ["move", "Rigid parts: move whole"], ["off", "Free points"]].map(([v, t]) => el("option", { value: v, selected: v === rigidMode() }, t))));
  const asym = asymmetric(app.store.s.overrides[M.car]);
  // hard points, in car axes (y signed for the side)
  const sd = c.side, rows = Object.keys(base).map((nm) => { const q = C[nm], b = base[nm], ch = q.some((v, k) => Math.abs(v - b[k]) > 1e-7);
    const put = (i, mmv) => { const p = q.slice(); p[i] = (i === 1 ? sd : 1) * mmv / 1000; const r = rigidC(C, nm, p), ch2 = pointEdit(M.C, cid, nm, r ? r[nm] || q : p);
      app.store.exec(cornersCmd(app, ch2, `Move ${SHORT[nm] || nm} · ${Object.keys(ch2).join(", ")}`)); };
    return el("tr", { class: ch ? "ch" : "", title: `${nm} · CAD ${b.map((v, k) => ((k === 1 ? sd : 1) * v * 1000).toFixed(1)).join(", ")} mm` }, el("td", {}, SHORT[nm] || nm),
      ...[0, 1, 2].map((i) => el("td", {}, el("input", { type: "number", step: "0.5", value: ((i === 1 ? sd : 1) * q[i] * 1000).toFixed(1), onchange: (e) => { const v = +e.target.value; if (isFinite(v)) put(i, v); } })))); });
  const opp = CORNERS.find((d) => d.axle === c.axle && d.id !== cid);
  return el("div", {}, pick, targetChips(cid, rerender),
    asym.length ? el("div", { class: "note warn small" }, `The two sides of the ${asym.join(" and ")} axle differ. The lap sim models one corner per axle and uses the left one; the 3-D view and the exports (OptimumK, xyz, SolidWorks) carry both.`) : null,
    sec("dims", `Dimensions · ${c.name}`, true, el("div", { class: "muted small" }, "Type a value; hover a row to see which points move. Δ is the change from the CAD."),
      paramTable(c.axle, C, M.ctx[cid], null, (pid, v) => applyParam(app, M.C, M.ctx, cid, c.axle, pid, v), base)),
    sec("hp", `Hard points · ${c.name} (mm, car axes)`, false, el("table", { class: "gx-t gx-hp" }, el("tr", {}, el("th", {}, ""), el("th", {}, "x"), el("th", {}, "y"), el("th", {}, "z")), ...rows),
      el("div", { class: "psk-acts" },
        el("button", { class: "btn small", title: `Make the ${opp.name} corner the mirror of this one`, onclick: () => app.store.exec(cornersCmd(app, { [opp.id]: JSON.parse(JSON.stringify(C)) }, `${opp.id} = mirror of ${cid}`)) }, `Mirror onto ${opp.id}`),
        el("button", { class: "btn small", title: `Every point of ${targetsText(cid)} back to the CAD`, onclick: () => { const ch = {}; for (const t of targetsOf(cid)) { const tc = cornerOf(t); if (G.hardpoints[tc.axle]) ch[t] = JSON.parse(JSON.stringify(G.hardpoints[tc.axle].points)); } app.store.exec(cornersCmd(app, ch, `Corners back to the CAD · ${Object.keys(ch).join(", ")}`)); } }, "Back to the CAD"))));
}

function axleSection(app, M) {
  const B = app.bundle(), base = (k) => B.schema.inputs.find((i) => i.key === k)?.value, v = (k) => inputVal(app, k), car = M.car;
  const set = (k, val, label) => app.store.exec(setInput(car, k, Math.abs(val - base(k)) < 1e-9 ? undefined : val, label));
  const rows = [];
  for (const a of ["front", "rear"]) { const k = `vehicle:geometry.track_${a}`, t = v(k); if (t == null) continue;
    rows.push(num(`Track, ${a}`, (t * 1000).toFixed(1), "mm", (x) => commitPoint(app, M, `wc:${a}:1`, [M.pts.get(`wc:${a}:1`).p[0], x / 2000, M.R], "", `Track, ${a} → ${x} mm`), { changed: Math.abs(t - base(k)) > 1e-9, delta: dmm(t, base(k)) })); }
  const wb = v("vehicle:geometry.wheelbase");
  if (wb != null) rows.push(num("Wheelbase", (wb * 1000).toFixed(1), "mm", (x) => commitPoint(app, M, "wc:rear:1", [-x / 1000, M.pts.get("wc:rear:1").p[1], M.R], "", `Wheelbase → ${x} mm`),
    { changed: Math.abs(wb - base("vehicle:geometry.wheelbase")) > 1e-9, delta: dmm(wb, base("vehicle:geometry.wheelbase")), title: moveRearOn(app) ? "The rear suspension moves with the rear axle (Planes: wheel center, to change)" : "The rear suspension stays where it is" }));
  for (const a of ["front", "rear"]) for (const [f, l] of [["static_camber_deg", "Static camber"], ["static_toe_deg", "Static toe"]]) { const k = `vehicle:${a}.${f}`, x = v(k); if (x == null) continue;
    rows.push(num(`${l}, ${a}`, (+x).toFixed(2), "°", (y) => set(k, y, `${l}, ${a} → ${y}°`), { step: "0.05", changed: Math.abs(x - base(k)) > 1e-9, delta: Math.abs(x - base(k)) > 1e-9 ? `${x - base(k) > 0 ? "+" : ""}${(x - base(k)).toFixed(2)}` : "" })); }
  const ch = v("vehicle:mass.cg_height"), fw = v("vehicle:mass.front_weight_fraction"), mass = [];
  if (ch != null) mass.push(num("CG height", (ch * 1000).toFixed(1), "mm", (y) => set("vehicle:mass.cg_height", y / 1000, `CG height → ${y} mm`), { changed: Math.abs(ch - base("vehicle:mass.cg_height")) > 1e-9, delta: dmm(ch, base("vehicle:mass.cg_height")) }));
  if (fw != null) mass.push(num("Weight on the front axle", (fw * 100).toFixed(2), "%", (y) => set("vehicle:mass.front_weight_fraction", y / 100, `Front weight → ${y} %`), { step: "0.1", changed: Math.abs(fw - base("vehicle:mass.front_weight_fraction")) > 1e-9 }),
    num("CG behind the front axle", ((1 - fw) * M.wb * 1000).toFixed(1), "mm", (y) => set("vehicle:mass.front_weight_fraction", +Math.min(0.75, Math.max(0.25, 1 - y / 1000 / M.wb)).toFixed(4), `CG → ${y} mm behind the front axle`), { title: "Sets the front weight fraction for this wheelbase" }));
  return [sec("axle", "Wheels and axles (both sides)", false, el("table", { class: "gx-t" }, ...rows)), sec("mass", "Mass", false, el("table", { class: "gx-t" }, ...mass))];
}

function frameSection(app, M) {
  if (!M.frame?.nodes) return null;
  const st = frameStations(M), N = M.frame.nodes.map((n) => [-n[0], -n[1], n[2]]), B = (M.G.frame?.nodes?.length === M.frame.nodes.length ? M.G.frame.nodes : M.frame.nodes).map((n) => -n[0]);   // an imported frame is its own reference
  const xs = N.map((p) => p[0]), ys = N.map((p) => p[1]), zs = N.map((p) => p[2]), span = (a) => ((Math.max(...a) - Math.min(...a)) * 1000).toFixed(0);
  const rows = st.map((ids, k) => { const x = ids.reduce((t, i) => t + N[i][0], 0) / ids.length, b = ids.reduce((t, i) => t + B[i], 0) / ids.length;
    return num(`Station ${k + 1} (${ids.length} joints)`, (x * 1000).toFixed(1), "mm", (v) => { const dx = v / 1000 - x, mv = {}; ids.forEach((i) => (mv[i] = [N[i][0] + dx, N[i][1], N[i][2]])); app.store.exec(frameCmd(app, M, mv, `Frame station ${k + 1} → x ${v} mm`)); },
      { changed: Math.abs(x - b) > 1e-6, delta: dmm(x, b), title: "Fore–aft position (x, from the front axle) of the station; its joints move together and the tubes to it stretch" }); });
  return sec("frame", "Frame", false, el("div", { class: "muted small" }, `Length ${span(xs)} mm · width ${span(ys)} mm · height ${span(zs)} mm (joint to joint). To edit one joint and its tubes' lengths, click it in a plane sketch (Planes → a frame station).`),
    el("table", { class: "gx-t" }, ...rows));
}

function wingSection(app, M) {
  const G = M.G, d = wingDesign(M.car), out = [];
  for (const wing of ["front_wing", "rear_wing"]) {
    const els = (G.wing_elements || []).filter((e) => e.wing === wing).map((b) => wingEl(G, d, b.name)).filter(Boolean); if (!els.length) continue;
    const main = els.reduce((a, e) => (e.chord > a.chord ? e : a)), nm = wing === "front_wing" ? "Front wing" : "Rear wing", base = (e) => e.base;
    const patchOf = (e, le, ang) => ({ dx: +(le[0] - base(e).le[0]).toFixed(5), dz: +(le[1] - base(e).le[1]).toFixed(5), ...(ang != null ? { angle: +ang.toFixed(3) } : {}) });
    const whole = (label, fn) => app.store.exec(multi(`${nm}: ${label}`, els.map((e) => { const r = fn(e); return wingCmd(app, e.name, patchOf(e, r.le, r.ang), ""); })));
    const rows = [num("Whole wing: fore–aft (main element leading edge)", (-main.le[0] * 1000).toFixed(1), "mm", (v) => { const dx = -v / 1000 - main.le[0]; whole(`fore–aft → ${v} mm`, (e) => ({ le: [e.le[0] + dx, e.le[1]] })); }, { title: "x of the main element's leading edge, from the front axle (forward +). All elements move." }),
      num("Whole wing: height (main element leading edge)", (main.le[1] * 1000).toFixed(1), "mm", (v) => { const dz = v / 1000 - main.le[1]; whole(`height → ${v} mm`, (e) => ({ le: [e.le[0], e.le[1] + dz] })); }, { title: "All elements move up or down." }),
      num("Whole wing: angle (main element)", main.angle.toFixed(2), "°", (v) => { const da = (v - main.angle) / DEG, c = Math.cos(da), s = Math.sin(da), p = main.le;
        whole(`angle → ${v}°`, (e) => { const r = [e.le[0] - p[0], e.le[1] - p[1]]; return { le: [p[0] + c * r[0] - s * r[1], p[1] + s * r[0] + c * r[1]], ang: e.angle + (v - main.angle) }; }); }, { step: "0.1", title: "All elements turn together about the main element's leading edge." })];
    els.forEach((e, i) => {
      const b = e.base, prev = i ? els[i - 1] : null, gap = prev ? Math.hypot(e.le[0] - prev.te[0], e.le[1] - prev.te[1]) : null, ovl = prev ? (prev.te[0] - e.le[0]) : null;
      rows.push(el("tr", { class: "gx-h" }, el("td", { colspan: "4" }, `${e.name}${e.edited ? " · changed" : ""}`)),
        num("Angle", e.angle.toFixed(2), "°", (v) => app.store.exec(wingCmd(app, e.name, { angle: v }, `${e.name} angle → ${v}°`)), { step: "0.1", changed: Math.abs(e.angle - b.angle_deg) > 1e-6, delta: Math.abs(e.angle - b.angle_deg) > 1e-6 ? `${(e.angle - b.angle_deg > 0 ? "+" : "") + (e.angle - b.angle_deg).toFixed(2)}` : "" }),
        num("Chord", (e.chord * 1000).toFixed(1), "mm", (v) => app.store.exec(wingCmd(app, e.name, { chord: v / 1000 }, `${e.name} chord → ${v} mm`)), { changed: Math.abs(e.chord - b.chord) > 1e-7, delta: dmm(e.chord, b.chord) }),
        num("Leading edge, fore–aft (x)", (-e.le[0] * 1000).toFixed(1), "mm", (v) => app.store.exec(wingCmd(app, e.name, { dx: +(-v / 1000 - b.le[0]).toFixed(5) }, `${e.name} → x ${v} mm`)), { changed: Math.abs(e.le[0] - b.le[0]) > 1e-7, delta: dmm(-e.le[0], -b.le[0]) }),
        num("Leading edge, height (z)", (e.le[1] * 1000).toFixed(1), "mm", (v) => app.store.exec(wingCmd(app, e.name, { dz: +(v / 1000 - b.le[1]).toFixed(5) }, `${e.name} → z ${v} mm`)), { changed: Math.abs(e.le[1] - b.le[1]) > 1e-7, delta: dmm(e.le[1], b.le[1]) }),
        prev ? num(`Gap to ${prev.name}'s trailing edge`, (gap * 1000).toFixed(1), "mm", (v) => { const dir = [e.le[0] - prev.te[0], e.le[1] - prev.te[1]], k = v / 1000 / (gap || 1), le = [prev.te[0] + dir[0] * k, prev.te[1] + dir[1] * k];
          app.store.exec(wingCmd(app, e.name, { dx: +(le[0] - b.le[0]).toFixed(5), dz: +(le[1] - b.le[1]).toFixed(5) }, `${e.name} gap → ${v} mm`)); }, { title: `Moves ${e.name} along the line from ${prev.name}'s trailing edge to its leading edge` }) : null,
        prev ? num(`Overlap with ${prev.name}`, (ovl * 1000).toFixed(1), "mm", (v) => app.store.exec(wingCmd(app, e.name, { dx: +(prev.te[0] - v / 1000 - b.le[0]).toFixed(5) }, `${e.name} overlap → ${v} mm`)), { title: `How far ${e.name}'s leading edge sits ahead of ${prev.name}'s trailing edge; moves ${e.name} fore–aft` }) : null);
    });
    out.push(sec(wing, nm, false, el("table", { class: "gx-t" }, ...rows.filter(Boolean))));
  }
  if (!out.length) return null;
  const ed = wingEdited(G, d, "front_wing") || wingEdited(G, d, "rear_wing");
  return [...out, el("div", { class: "psk-acts" }, el("button", { class: "btn small primary", onclick: () => applyWings(app), title: "Solve both wings (2-D panel method, span and endplate correction) and scale their downforce, drag and mass in the car's aero inputs" }, "Apply the wings to the car"),
    el("span", { class: "muted small" }, ed ? "The wing design differs from the CAD." : "The wings are as in the CAD."))];
}

panels.register({
  id: "geometry", title: "Geometry",
  mount(host, app) {
    const wrap = el("div", { class: "gx-panel" }); host.append(wrap);
    const draw = () => {
      const M = carModel(app); if (!M) { wrap.replaceChildren(el("p", { class: "muted small" }, "Loading the car…")); return; }
      const open = [...wrap.querySelectorAll("details")].map((d) => d.open), sc = host.scrollTop;
      wrap.replaceChildren(el("p", { class: "muted small" }, "Every dimension of the car you can type. Each edit is one undo step; Run simulation to see its effect."),
        cornerSection(app, M), ...axleSection(app, M), frameSection(app, M), ...(wingSection(app, M) || []));
      void open; host.scrollTop = sc;
    };
    draw();
    return { update: (k) => { if (k.some((x) => ["overrides", "car", "bundle", "wings", "planeOpts"].includes(x))) draw(); } };
  },
});
void toLocal;
