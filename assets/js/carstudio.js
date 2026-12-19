/* The Full car studio: the whole car, every part the studios model plus the team's own CAD parts, by subsystem.
   Pick a subsystem (its step, the list on the model, or the Parts tab) and it lights up in the car.

   The CAD parts come from the parts library (assets/ws/partlib.js): a folder of the repository
   (assets/data/parts/) with every part of every car, by subsystem, that this studio adds to. Its Controls:
     - the library car on show (CT-17 IC, CT-18 IC…) and whether the model, the CAD or both are drawn
     - Add parts: any number of CAD files at once (SolidWorks parts and assemblies, STEP, IGES, STL, OBJ, glTF). A
       whole-car assembly is split into its parts, placed and sorted; a single part is placed by typing where it goes
     - each part: its subsystem (change it if the name guessed wrong), its place, remove
     - Start the next car: a new car that starts with this car's parts, carried over, to replace as they are redesigned
     - Publish: the car's parts into the repository in one commit (GitHub sign-in with write access, as on the Team
       page), or Download the zip to hand to someone who has it
   Registers the studio card (VISUALS, page "overview") that studios.js puts on the Studios page, last in the list.
   The 3-D model is studio3d.js MODELS.carstudio; it reads window.CARLIB, kept here. */
"use strict";
(() => {
const L = (window.CARLIB = { mod: null, data: null, carId: null, mode: localStorage.getItem("lapsim.partmode") || "both", sub: null, busy: "", msg: "", err: "", form: null,
  view() { const c = this.data && this.data.cars.find((x) => x.id === this.carId); return c ? { car: c, parts: c.parts } : null; } });
const keyCar = () => "lapsim.partcar." + S.car;
let loading = null;
function load(force) {
  if (loading && !force) return loading;
  // the page's import map gives partlib.js its ?v= (build.py stamp_modules), so this and studio3d.js share one copy
  loading = (L.mod ? Promise.resolve(L.mod) : import("../ws/partlib.js").then((x) => (L.mod = x)))
    .then((M) => M.library(force)).then((d) => { L.data = d; pickCar(); return d; }, (e) => { L.err = "The parts library could not be read: " + (e.message || e); throw e; });
  return loading;
}
function pickCar() {
  const cars = (L.data ? L.data.cars : []);
  const want = localStorage.getItem(keyCar());
  L.carId = cars.some((c) => c.id === want) ? want : (cars.find((c) => c.base === S.car) || {}).id || null;
}
/* redraw the studio (its 3-D model too) once the library changed */
const redraw = () => { if (S.page === "studios") render(); };
const busy = async (what, fn) => {
  L.busy = what; L.err = ""; L.msg = ""; redrawSide();
  try { const r = await fn(); L.busy = ""; return r; } catch (e) { L.busy = ""; L.err = `${what.replace(/…$/, "")} failed: ${e.message || e}`; redrawSide(); throw e; }
};
let side = null, stageNode = null;
const redrawSide = () => { if (side && side.isConnected) side.replaceChildren(...controls()); if (stageNode && stageNode.isConnected) stageNode.replaceChildren(diagram()); };

// ------------------------------------------------------------------ the studio card
const SUBS = () => (L.mod ? L.mod.SUBSYSTEMS.map(([id, label, color]) => ({ id, label, color })) : []);
V("overview", "carstudio", "Full car studio",
  "The whole car in one model: every part the studios draw, and the team's own CAD parts from the parts library. Pick a subsystem and it lights up inside the car; add CAD parts and they go into the library folder of the repository, the starting point of the next car.",
  (b) => {
    if (!L.data && !L.err) load().then(redraw, redraw);
    const head = el("div", { class: "stu-head" }, el("span", { class: "kicker" }, "Full car"), el("h3", {}, "Full car studio"));
    const subs = SUBS(), stepIds = [null, ...subs.map((s) => s.id)];
    const steps = el("div", { class: "stu-steps", style: `grid-template-columns:repeat(${stepIds.length},1fr)` });
    const title = el("div", { class: "stu-title" });
    const drawSteps = () => {
      steps.replaceChildren(...stepIds.map((id, i) => { const s = subs.find((x) => x.id === id);
        return el("button", { class: id === L.sub ? "on" : "", style: s ? `--c:${s.color}` : "", onclick: () => window.dispatchEvent(new CustomEvent("lapsim:pick-subsystem", { detail: { id } })) },
          el("i"), el("span", {}, `${i + 1} · ${s ? s.label : "Whole car"}`)); }));
      const s = subs.find((x) => x.id === L.sub);
      title.replaceChildren(el("b", {}, s ? s.label : "The whole car"), el("span", {}, s ? ` · lit up in the car, the rest faded. ${count(s.id)}` : " · every subsystem. Pick one to light it up."));
    };
    stageNode = el("div", { class: "stu-stage cs-stage" }, diagram());
    side = el("div", { class: "stu-side cs-side" }, ...controls());
    const root = el("div", { class: "stu panel bp carstu" }, head, steps, title, el("div", { class: "stu-body" }, stageNode, side),
      el("div", { class: "stu-foot" }, "The model is the studios' parts, built from the car's inputs; the CAD is the parts library (assets/data/parts/ in the repository)."));
    drawSteps();
    const onSub = (e) => { L.sub = e.detail ? e.detail.id : null; if (!root.isConnected) return window.removeEventListener("lapsim:subsystem", onSub); drawSteps(); redrawSide(); };
    window.addEventListener("lapsim:subsystem", onSub);
    b.append(root);
  });
function count(gid) {
  const v = L.view(); if (!v) return "";
  const ps = v.parts.filter((p) => p.subsystem === gid), placed = ps.filter((p) => L.mod.placements(p).length).length;
  return ps.length ? `${ps.length} CAD part${ps.length === 1 ? "" : "s"} in the library${placed < ps.length ? `, ${ps.length - placed} not placed yet` : ""}.` : "No CAD parts in the library yet.";
}

// ------------------------------------------------------------------ the diagram: the subsystems and the library, as a table
function diagram() {
  if (L.err && !L.data) return el("div", { class: "err" }, L.err);
  if (!L.data) return el("div", { class: "muted" }, "Reading the parts library…");
  const v = L.view(), subs = SUBS();
  const rows = subs.map((s) => {
    const ps = v ? v.parts.filter((p) => p.subsystem === s.id) : [], st = (k) => ps.filter((p) => p.status === k).length, placed = ps.filter((p) => L.mod.placements(p).length).length;
    const mass = ps.reduce((a, p) => a + (p.mass || 0) * Math.max(1, L.mod.placements(p).length), 0);
    return el("tr", { class: s.id === L.sub ? "on" : "", style: `--c:${s.color}`, onclick: () => window.dispatchEvent(new CustomEvent("lapsim:pick-subsystem", { detail: { id: s.id === L.sub ? null : s.id } })) },
      el("th", {}, el("i"), s.label), el("td", {}, ps.length || "—"), el("td", {}, ps.length ? `${placed}` : "—"), el("td", {}, st("new") + st("revised") || "—"), el("td", {}, st("carried") || "—"), el("td", {}, mass ? fmt(mass, 3) + " kg" : "—"));
  });
  return el("div", { class: "cs-diagram" },
    el("p", { class: "stu-note" }, v ? `Parts library: ${v.car.name}${v.car.from ? `, started from ${carName(v.car.from)}` : ""}. Click a subsystem to light it up in the 3-D model.` : "No car in the parts library for this car yet: add parts in Controls and it is made."),
    el("table", { class: "cs-table" }, el("thead", {}, el("tr", {}, ["Subsystem", "CAD parts", "Placed", "New or revised", "Carried over", "Mass (where known)"].map((t) => el("th", {}, t)))), el("tbody", {}, rows)));
}
const carName = (id) => { const c = L.data && L.data.cars.find((x) => x.id === id); return c ? c.name : id; };

// ------------------------------------------------------------------ controls: the parts library
function controls() {
  if (!L.data) return [el("p", { class: "stu-note" }, L.err || "Reading the parts library…")];
  const M = L.mod, v = L.view(), cars = L.data.cars, out = [];
  out.push(el("h4", { class: "cs-h" }, "Show"),
    el("div", { class: "seg cs-seg" }, [["both", "Model + CAD"], ["model", "Model"], ["cad", "CAD"]].map(([k, t]) =>
      el("button", { class: L.mode === k ? "on" : "", onclick: () => { L.mode = k; localStorage.setItem("lapsim.partmode", k); redraw(); } }, t))));
  out.push(el("h4", { class: "cs-h" }, "Library car"),
    cars.length ? el("select", { class: "cs-sel", "aria-label": "Library car", onchange: (e) => { if (e.target.value === "+") { L.form = "new"; return redrawSide(); } L.carId = e.target.value; localStorage.setItem(keyCar(), L.carId); L.sub = null; redraw(); } },
      cars.map((c) => el("option", { value: c.id, selected: c.id === L.carId }, `${c.name}${c.base !== S.car ? ` (${c.base.toUpperCase()})` : ""} · ${c.parts.length} parts${c.local ? " · this browser" : ""}`)),
      el("option", { value: "+" }, "+ New car…")) : el("p", { class: "stu-note" }, "None yet: the first parts you add make one (a whole-car assembly names its own car: A0-15IC… goes to the CT-15 IC)."),
    L.form === "new" ? carForm() : null);
  // add parts
  const input = el("input", { type: "file", multiple: true, accept: M.PART_FILES, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addFiles(f); } });
  const drop = el("label", { class: "cs-drop" + (L.busy ? " busy" : ""), ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }, ondragleave: (e) => e.currentTarget.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); addFiles([...e.dataTransfer.files]); } }, input,
    el("b", {}, L.busy ? L.busy : "Add parts"), el("span", {}, L.busy ? "" : "Drop CAD files here or click: SolidWorks parts and assemblies, STEP, IGES, STL, OBJ, glTF. As many as you like; a whole-car assembly is split into its parts."));
  out.push(el("h4", { class: "cs-h" }, `Add to ${v ? v.car.name : defaultCar().name}`), drop);
  if (L.msg) out.push(el("p", { class: "cs-msg" }, L.msg));
  if (L.err) out.push(el("p", { class: "cs-msg err" }, L.err));
  if (!v) return out;
  // the parts, by subsystem (the picked subsystem first and open)
  const subs = SUBS(), order = L.sub ? [subs.find((s) => s.id === L.sub), ...subs.filter((s) => s.id !== L.sub)] : subs;
  const list = el("div", { class: "cs-parts" });
  for (const s of order) {
    const ps = v.parts.filter((p) => p.subsystem === s.id).sort((a, b) => a.name.localeCompare(b.name)); if (!ps.length) continue;
    list.append(el("details", { class: "cs-sub", open: s.id === L.sub || (!L.sub && v.parts.length < 30), style: `--c:${s.color}` },
      el("summary", {}, el("i"), el("span", {}, s.label), el("small", {}, `${ps.length}`)),
      el("ul", {}, ps.map((p) => partRow(p)))));
  }
  out.push(el("h4", { class: "cs-h" }, `${v.car.name} · ${v.parts.length} part${v.parts.length === 1 ? "" : "s"}`), v.parts.length ? list : el("p", { class: "stu-note" }, "No parts yet."));
  // the next car, publishing
  const local = v.parts.filter((p) => p.local).length;
  out.push(el("h4", { class: "cs-h" }, "Design cycle"),
    el("p", { class: "stu-note" }, `Start the next car from the ${v.car.name}: it begins with these ${v.parts.length} parts, carried over. Add a redesigned part to it and it replaces the old one (marked revised, linked to the part it came from).`),
    L.form === "next" ? nextForm(v.car) : el("button", { class: "btn small ghost-light", onclick: () => { L.form = "next"; redrawSide(); } }, "Start the next car…"));
  out.push(el("h4", { class: "cs-h" }, "Share"),
    el("p", { class: "stu-note" }, local ? `${local} part${local === 1 ? " is" : "s are"} only in this browser. Publish writes them, their CAD files (up to ${Math.round(M.PUBLISH_FILE_MAX / 1e6)} MB each) and the library list into assets/data/parts/ of the repository, in one commit. It needs a GitHub sign-in with write access (Team page). Or download the zip and unzip it into that folder.` : "Every part of this car is in the repository."),
    el("div", { class: "cs-btns" },
      local ? el("button", { class: "btn small primary", onclick: () => publish(v.car) }, "Publish to the repository") : null,
      local ? el("label", { class: "check cs-check" }, el("input", { type: "checkbox", checked: L.withFiles !== false, onchange: (e) => { L.withFiles = e.target.checked; } }), "with the CAD files") : null,
      el("button", { class: "btn small ghost-light", onclick: () => busy("Packing the zip…", async () => { const z = await M.exportCar(v.car.id); download(`${v.car.id}-parts.zip`, z, "application/zip"); L.msg = "Zip downloaded: unzip it into assets/data/parts/ (its car.json goes into index.json's cars)."; redrawSide(); }) }, "Download zip")));
  return out;
}
function partRow(p) {
  const M = L.mod, placed = M.placements(p).length, n = (p.instances || []).length || (p.place ? (p.place.mirror ? 2 : 1) : 0);
  const tag = { new: "new", revised: "revised", carried: "carried over" }[p.status] || p.status;
  const li = el("li", { class: "cs-part" + (placed ? "" : " unplaced") },
    el("button", { class: "cs-pname", title: placed ? "Light it up in the car" : "Not placed in the car yet: Place it", onclick: () => window.dispatchEvent(new CustomEvent("lapsim:part", { detail: { key: p.key } })) },
      el("span", {}, p.name), el("small", {}, [tag, p.number && !p.name.startsWith(p.number) ? p.number : null, p.size ? p.size.join(" × ") + " mm" : null, n > 1 ? `× ${n}` : null, p.mass ? fmt(p.mass, 3) + " kg" : null, p.material, placed ? null : "not placed", p.local ? "this browser" : null, p.from && p.status !== "new" ? `from ${p.from}` : null].filter(Boolean).join(" · "))),
    el("select", { class: "cs-psub", "aria-label": `Subsystem of ${p.name}`, onchange: (e) => busy("Saving…", async () => { await M.editPart(p, { subsystem: e.target.value }); await load(true); redraw(); }) },
      SUBS().map((s) => el("option", { value: s.id, selected: s.id === p.subsystem }, s.label))),
    el("button", { class: "cs-icon", title: placed && !p.place ? "Placed from its assembly" : "Place it in the car", "aria-label": `Place ${p.name}`, onclick: () => { L.form = L.form === "place:" + p.key ? null : "place:" + p.key; redrawSide(); } }, "⌖"),
    el("button", { class: "cs-icon", title: "Remove it from this car", "aria-label": `Remove ${p.name}`, onclick: () => confirm(`Remove ${p.name} from the ${L.view().car.name}?` + (p.mesh ? "\n\nIt is in the repository: it stays there until this car is published again." : "")) && busy("Removing…", async () => { await M.removePart(p); await load(true); redraw(); }) }, "×"));
  if (L.form === "place:" + p.key) li.append(placeForm(p));
  return li;
}
/* where a single part goes: its position in the car (mm: x forward of the front axle, y to the left, z up from the
   ground), which of its own axes points up, a turn about the vertical, and a mirrored copy on the right */
function placeForm(p) {
  const q = Object.assign({ x: 0, y: 0, z: 0, up: "y", turn: 0, mirror: false }, p.place || {});
  const f = el("form", { class: "cs-place", onsubmit: (e) => { e.preventDefault(); const d = new FormData(f);
    const place = { x: +d.get("x") || 0, y: +d.get("y") || 0, z: +d.get("z") || 0, up: d.get("up"), turn: +d.get("turn") || 0, mirror: !!d.get("mirror") };
    busy("Placing…", async () => { await L.mod.editPart(p, { place, instances: [] }); L.form = null; await load(true); redraw(); }); } },
    el("p", { class: "stu-note" }, (p.instances || []).length && !p.place ? "Placed from its assembly. Typing a place here moves it." : "Where the part's own origin goes in the car, mm: x forward of the front axle, y to the car's left, z up from the ground."),
    el("div", { class: "cs-pgrid" }, ["x", "y", "z", "turn"].map((k) => el("label", {}, k === "turn" ? "turn °" : k, el("input", { name: k, type: "number", step: "any", value: q[k] }))),
      el("label", {}, "up", el("select", { name: "up" }, el("option", { value: "y", selected: q.up === "y" }, "its Y (SolidWorks)"), el("option", { value: "z", selected: q.up === "z" }, "its Z")))),
    el("label", { class: "check" }, el("input", { name: "mirror", type: "checkbox", checked: !!q.mirror }), "and a mirrored copy on the right (y → −y)"),
    el("div", { class: "cs-btns" }, el("button", { class: "btn small primary", type: "submit" }, "Place"), el("button", { class: "btn small ghost-light", type: "button", onclick: () => { L.form = null; redrawSide(); } }, "Cancel")));
  return f;
}
function nextForm(car) {
  const yr = (car.year || 2026) + 1, num = (car.name.match(/\d+/) || ["17"])[0], nn = String(+num + 1), base = car.base;
  const name = car.name.replace(num, nn), id = L.mod.slug(name);
  const f = el("form", { class: "cs-place", onsubmit: (e) => { e.preventDefault(); const d = new FormData(f);
    const c = { id: L.mod.slug(d.get("id") || d.get("name")), name: d.get("name"), year: +d.get("year") || yr, base: d.get("base") };
    busy("Starting the next car…", async () => { await L.mod.nextCar(car.id, c); L.form = null; await load(true); L.carId = c.id; localStorage.setItem("lapsim.partcar." + c.base, c.id); L.msg = `${c.name} started with the ${car.name}'s ${car.parts.length} parts, carried over.`; redraw(); }); } },
    el("div", { class: "cs-pgrid" }, el("label", {}, "name", el("input", { name: "name", value: name, required: true })), el("label", {}, "id", el("input", { name: "id", value: id })),
      el("label", {}, "year", el("input", { name: "year", type: "number", value: yr })),
      el("label", {}, "car", el("select", { name: "base" }, el("option", { value: "ic", selected: base === "ic" }, "IC"), el("option", { value: "ev", selected: base === "ev" }, "EV")))),
    el("div", { class: "cs-btns" }, el("button", { class: "btn small primary", type: "submit" }, "Start it"), el("button", { class: "btn small ghost-light", type: "button", onclick: () => { L.form = null; redrawSide(); } }, "Cancel")));
  return f;
}
/* a car named in a file name: "A0-15IC Full Car Model", "CT16EV …" -> {id: "ct15-ic", name: "CT-15 IC", base, year} */
const carFromName = (n) => { const m = String(n).match(/(?:ct)?[\s_-]*(1\d)[\s_-]*(ic|ev)\b/i); if (!m) return null; const nn = m[1], b = m[2].toLowerCase();
  return { id: `ct${nn}-${b}`, name: `CT-${nn} ${b.toUpperCase()}`, base: b, year: 2009 + +nn }; };      // CT-17: 2026
function carForm() {
  const d = defaultCar();
  const f = el("form", { class: "cs-place", onsubmit: (e) => { e.preventDefault(); const q = new FormData(f);
    const c = { id: L.mod.slug(q.get("id") || q.get("name")), name: q.get("name"), year: +q.get("year") || d.year, base: q.get("base") };
    busy("Making the car…", async () => { if (L.data.cars.some((x) => x.id === c.id)) throw new Error(`there is already a car ${c.id}`); await L.mod.saveCar(c); L.form = null; await load(true); L.carId = c.id; localStorage.setItem(keyCar(), c.id); redraw(); }).catch(() => {}); } },
    el("p", { class: "stu-note" }, "A car of its own in the library, empty: add its parts. To start from an earlier car's parts use Start the next car instead."),
    el("div", { class: "cs-pgrid" }, el("label", {}, "name", el("input", { name: "name", value: d.name, required: true })), el("label", {}, "id", el("input", { name: "id", value: d.id })),
      el("label", {}, "year", el("input", { name: "year", type: "number", value: d.year })),
      el("label", {}, "car", el("select", { name: "base" }, el("option", { value: "ic", selected: d.base === "ic" }, "IC"), el("option", { value: "ev", selected: d.base === "ev" }, "EV")))),
    el("div", { class: "cs-btns" }, el("button", { class: "btn small primary", type: "submit" }, "Make it"), el("button", { class: "btn small ghost-light", type: "button", onclick: () => { L.form = null; redrawSide(); } }, "Cancel")));
  return f;
}
const defaultCar = () => (S.car === "ev" ? { id: "ct17-ev", name: "CT-17 EV", base: "ev", year: 2026 } : { id: "ct17-ic", name: "CT-17 IC", base: "ic", year: 2026 });
async function addFiles(files) {
  if (!files.length || L.busy) return;
  const M = L.mod;
  let car = L.view() && L.view().car;
  await busy("Reading the files…", async () => {
    let added = 0, placed = 0, hw = 0, small = 0, bad = [], tris = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const r = await M.readParts(f.name, await f.arrayBuffer(), { onProgress: (t) => { L.busy = `${f.name} (${i + 1} of ${files.length}): ${t}…`; redrawSide(); } });
        // a whole car names its own car: its parts go to that car of the library (made if it is not there)
        const named = (r.car ? carFromName(f.name) : null) || (car ? null : defaultCar());   // no library car yet: the CT-17 of this page
        let into = car;
        if (named && (!car || named.id !== car.id)) {
          if (!L.data.cars.some((c) => c.id === named.id)) await M.saveCar(named);
          await load(true); into = L.data.cars.find((c) => c.id === named.id); L.carId = into.id; localStorage.setItem("lapsim.partcar." + into.base, into.id);
        }
        const ps = await M.addParts(into.id, r, { file: f, by: (typeof TEAM !== "undefined" && TEAM.user) || "" });
        if (into !== car) { car = into; }
        added += ps.length; placed += ps.filter((p) => p.instances.length).length; hw += r.skipped.hardware; small += r.skipped.small; tris += r.triangles;
      } catch (e) { bad.push(`${f.name}: ${e.message || e}`); }
    }
    await load(true);
    L.msg = `${added} part${added === 1 ? "" : "s"} added to the ${car ? car.name : "library"}` + (placed ? `, ${placed} placed from ${placed === added ? "their" : "an"} assembly` : "") + (added - placed ? `, ${added - placed} to place (⌖)` : "") +
      (hw || small ? `. Left out: ${hw ? `${hw} fasteners` : ""}${hw && small ? ", " : ""}${small ? `${small} parts under 12 mm` : ""}` : "") + `. ${Math.round(tris / 1000)}k triangles to draw.` + (bad.length ? `\n\nNot read: ${bad.join("; ")}` : "");
    if (bad.length && !added) L.err = L.msg, L.msg = "";
    redraw();
  }).catch(() => {});
}
async function publish(car) {
  if (typeof TEAM !== "undefined") await TEAM.ready();
  if (typeof TEAM === "undefined" || !TEAM.token() || !TEAM.canPush) return alert("Publishing to the repository needs a GitHub sign-in with write access: open the Team page and sign in first. Or use Download zip.");
  const local = car.parts.filter((p) => p.local);
  if (!confirm(`Publish the ${car.name}'s ${local.length} new or changed part${local.length === 1 ? "" : "s"} to the repository (uconnformulasae/PLS, assets/data/parts/${car.id}/)?\n\n` +
    (L.withFiles !== false ? "Their CAD files go with them. The repository is public: anyone can download what is published.\n\n" : "Only the display meshes go (no CAD files). The repository is public.\n\n") + "It is one commit, under your GitHub name.")) return;
  await busy("Publishing…", async () => {
    const r = await L.mod.publishCar(car.id, { withFiles: L.withFiles !== false, onProgress: (t) => { L.busy = `Publishing: ${t}…`; redrawSide(); } });
    await load(true);
    L.msg = `Published ${r.parts} part${r.parts === 1 ? "" : "s"} (${r.files} files) in commit ${r.commit.slice(0, 7)}. The site has them after GitHub Pages rebuilds (a minute or two).` + (r.kept.length ? ` Kept in this browser (too big for GitHub): ${r.kept.join(", ")}.` : "");
    redraw();
  }).catch(() => {});
}
// start reading the library as the page loads, so the studio's first 3-D model already has the CAD
window.addEventListener("DOMContentLoaded", () => { load().catch(() => {}); });
})();
