/* Garage catalog (Phase 2): every team's cars, in one format, that the lap sim can open and run.
   A car is a base model ("ic" or "ev", the UConn vehicle model) plus the inputs that differ from it (the same
   {overrides, wings} a published Team design or site_changes.json carries), so any car in the catalog runs as-is.
   A past car can also be a record (sim: false): its own specs and the results it scored at competition, nothing taken
   from the CT-17. It is not simulated unless "Simulate" puts its specs on the CT-17 model, and the baseline is untouched.

   Where packs come from:
     assets/data/catalog/index.json  the shared catalog on the site: one team pack per file (added by pull request,
                                     or published straight from here by people with write access to the repository)
     this browser (IndexedDB)        teams and cars made or imported here, plus attached files (CAD, dyno, .tir…)
   A team pack travels as .zip (pack.json + files/…) or as a bare .json. Format: docs/catalog.md.
   Loaded after workbench.js (uses TEAM, download, readFile) and before shell.js (which calls CATALOG.page()). */
"use strict";

const CATALOG = (() => {
  const FORMAT = "lapsim-team-pack", BASES = { ic: "CT-17 IC model", ev: "CT-17 EV model" };
  const STATUS = { built: "Built", design: "Design", concept: "Concept" };
  const st = { packs: null, local: {}, team: "all", cls: "all", q: "", sort: "year", pick: [], form: null, msg: "" };

  /* Spec fields shown on cards and offered in the quick-add form, mapped to the model's inputs. */
  const SPECS = [
    ["mass", "Mass (no driver)", "kg", "vehicle:mass.mass_no_driver", 1],
    ["front", "Front weight", "%", "vehicle:mass.front_weight_fraction", 100],
    ["cg", "CG height", "mm", "vehicle:mass.cg_height", 1000],
    ["wb", "Wheelbase", "mm", "vehicle:geometry.wheelbase", 1000],
    ["tf", "Track front", "mm", "vehicle:geometry.track_front", 1000],
    ["tr", "Track rear", "mm", "vehicle:geometry.track_rear", 1000],
    ["rt", "Tire radius", "mm", "vehicle:tires.tire_radius", 1000],
    ["cla", "ClA", "m²", "vehicle:aero.calib_ClA", 1],
    ["cda", "CdA", "m²", "vehicle:aero.calib_CdA", 1],
  ];
  const SPECS_BASE = {
    ic: [["restr", "Restrictor", "mm", "pt:intake.restrictor_diameter", 1000], ["fs", "Front sprocket", "teeth", "pt:final_drive.front_sprocket", 1], ["rs", "Rear sprocket", "teeth", "pt:final_drive.rear_sprocket", 1]],
    ev: [["tq", "Motor peak torque", "N·m", "ev:motor.peak_torque", 1], ["pw", "Motor peak power", "kW", "ev:motor.peak_power", 1e-3], ["rpm", "Motor max speed", "rpm", "ev:motor.max_rpm", 1], ["pk", "Pack power limit", "kW", "pack:limits.max_power", 1e-3]],
  };
  const specsFor = (base) => SPECS.concat(SPECS_BASE[base] || []);
  const baseVal = (base, key) => { const d = S.data[base]; const i = d && d.schema.inputs.find((x) => x.key === key); return i ? i.value : null; };
  const isRecord = (c) => c.sim === false;
  const specVal = (car, key) => (isRecord(car) ? (car.specs && key in car.specs ? car.specs[key] : null) : car.overrides && key in car.overrides ? car.overrides[key] : baseVal(car.base, key));
  const isBaseline = (c) => c.baseline === true || (!c._local && /^ct17-(ic|ev)$/.test(c.id));

  // ---------------------------------------------------------------- storage (IndexedDB: packs + attached files)
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open("lapsim-catalog", 1); r.onupgradeneeded = () => { r.result.createObjectStore("packs"); r.result.createObjectStore("files"); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const idb = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode), s = t.objectStore(store), q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
  const saveLocal = (p) => idb("packs", "readwrite", (s) => s.put(p, p.team.id));
  const dropLocal = (id) => idb("packs", "readwrite", (s) => s.delete(id));
  const putFile = (key, blob) => idb("files", "readwrite", (s) => s.put(blob, key));
  const getFile = (key) => idb("files", "readonly", (s) => s.get(key));
  async function loadLocal() {
    try { const d = await db(); st.local = await new Promise((res) => { const out = {}, t = d.transaction("packs"), c = t.objectStore("packs").openCursor(); c.onsuccess = () => { const k = c.result; if (k) { out[k.key] = k.value; k.continue(); } else res(out); }; c.onerror = () => res(out); }); }
    catch (e) { st.local = {}; }                              // private window: the shared catalog still works
  }

  // ---------------------------------------------------------------- loading
  async function load(force) {
    if (st.packs && !force) return st.packs;
    const packs = {};
    try {
      const idx = await (await fetch("assets/data/catalog/index.json", { cache: "no-store" })).json();
      await Promise.all((idx.packs || []).map(async (e) => { try { const p = validate(await (await fetch("assets/data/catalog/" + e.file, { cache: "no-store" })).json()); p._shared = true; packs[p.team.id] = p; } catch (err) { console.warn("catalog pack", e.file, err); } }));
    } catch (e) { /* no shared catalog on this copy of the site */ }
    await loadLocal();
    for (const [id, lp] of Object.entries(st.local)) {          // a local pack with a shared team's id adds cars to that team
      if (packs[id]) {
        const byId = new Map(packs[id].cars.map((c) => [c.id, c]));
        for (const c of lp.cars) { const sh = byId.get(c.id);
          if (sh) Object.assign(sh, { files: c.files || sh.files, overrides: c.overrides || sh.overrides, events: c.events || sh.events, _localEdits: true });   // files attached here to a shared car
          else packs[id].cars.push(Object.assign({}, c, { _local: true })); }
        packs[id]._localTeam = lp.team; }
      else packs[id] = Object.assign({}, lp, { cars: lp.cars.map((c) => Object.assign({}, c, { _local: true })), _localOnly: true });
    }
    try {                                                       // UConn designs published on the Team page join the UConn team
      const t = typeof TEAM !== "undefined" ? await TEAM.load() : null;
      if (t && packs.uconn) for (const d of t.designs || []) packs.uconn.cars.push({ id: "team-" + d.id, name: d.name, year: +String(d.date || "").slice(0, 4) || null, base: d.car, status: "design",
        notes: d.note || "Published on the Team page.", events: d.events, _teamDesign: d, by: d.by, date: d.date });
    } catch (e) { /* team data is optional */ }
    st.packs = packs; return packs;
  }
  function validate(p) {
    if (!p || p.format !== FORMAT) throw new Error("not a lap-sim team pack (format must be \"" + FORMAT + "\")");
    if (!p.team || !p.team.id || !p.team.name) throw new Error("the pack has no team id and name");
    p.team.id = slug(p.team.id); p.cars = Array.isArray(p.cars) ? p.cars : [];
    for (const c of p.cars) { if (!c.id || !c.name) throw new Error("every car needs an id and a name"); if (!BASES[c.base]) throw new Error(`car ${c.name}: base must be "ic" or "ev"`); c.id = slug(c.id); c.overrides = c.overrides || {}; if (c.sim === false) c.specs = c.specs || {}; }
    return p;
  }
  const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x";
  const ensureBases = () => Promise.all(["ic", "ev"].map((c) => S.data[c] ? null : loadCar(c).catch(() => null)));

  // ---------------------------------------------------------------- open a car in the simulator
  async function open(team, car) {
    const rec = isRecord(car);
    if (rec && !confirm(`${car.name} is a record: its own specs and competition results, not a CT-17 model.\n\nSimulate it on the ${BASES[car.base]}? The ${Object.keys(car.specs || {}).length} spec(s) you entered go in; every other input stays the CT-17 value. The record itself is not changed.`)) return;
    if (car._teamDesign) { await teamLoadDesign(car._teamDesign); }
    else {
      const has = Object.keys(S.overrides[car.base] || {}).length;
      if (has && !confirm(`Opening ${car.name} replaces the ${car.base.toUpperCase()} changes you have in this browser. Continue?`)) return;
      S.overrides[car.base] = JSON.parse(JSON.stringify(rec ? car.specs || {} : car.overrides || {}));
      if (car.wings && typeof WD !== "undefined") WD.set(car.wings);
      if (typeof FR !== "undefined") delete FR._w[car.base];
    }
    S.catalogCar = { team: team.name, car: car.name, base: car.base, record: rec };
    location.hash = `${car.base}/overview`;
    if (S.car !== car.base) await setCar(car.base);
    render(); pending();
    setStatus(rec ? `${car.name}'s specs are on the ${BASES[car.base]} (simulated; its record keeps its competition results). Press Run simulation.` : Object.keys(S.overrides[car.base]).length ? `${team.name} · ${car.name} is in the car. Press Run simulation for its lap times and points.` : `${team.name} · ${car.name} is the baseline car.`, "ok");
  }

  // ---------------------------------------------------------------- local teams and cars
  function localPack(teamId, base) {
    if (!st.local[teamId]) { const t = base || (st.packs[teamId] && st.packs[teamId].team); st.local[teamId] = { format: FORMAT, version: 1, team: Object.assign({}, t), cars: [] }; }
    return st.local[teamId];
  }
  async function addCar(teamId, car) {
    const p = localPack(teamId); p.cars = p.cars.filter((c) => c.id !== car.id); p.cars.push(car);
    await saveLocal(p); await load(true); render();
  }
  async function removeCar(teamId, carId) {
    const p = st.local[teamId]; if (!p) return;
    p.cars = p.cars.filter((c) => c.id !== carId);
    if (!p.cars.length && st.packs[teamId] && st.packs[teamId]._localOnly && !confirm(`That was the last car of ${p.team.name}. Keep the team (empty)?`)) await dropLocal(teamId); else await saveLocal(p);
    st.pick = st.pick.filter((k) => k !== `${teamId}/${carId}`); await load(true); render();
  }
  async function saveResults(teamId, car) {
    const p = localPack(teamId), c = p.cars.find((x) => x.id === car.id) || (p.cars.push(clean(car)), p.cars[p.cars.length - 1]);
    c.events = JSON.parse(JSON.stringify(S.data[car.base].result.events)); c.run = new Date().toISOString().slice(0, 10);
    await saveLocal(p); await load(true); st.msg = `Results saved to ${car.name}.`; render();
  }
  async function saveBuild() {
    const car = S.car, ov = S.overrides[car], dirty = !same(ov, S.applied[car]);
    const teams = Object.values(st.packs);
    const tid = teams.length > 1 ? prompt(`Save the ${car.toUpperCase()} car as it is now (${Object.keys(ov).length} change(s)) under which team?\n\n` + teams.map((p) => `${p.team.id}  (${p.team.name})`).join("\n"), st.team !== "all" ? st.team : "uconn") : "uconn";
    if (!tid || !st.packs[tid]) return tid && alert("No team with that id: make the team first (New team).");
    const name = prompt("Name of this car (for example: CT-18 IC concept, softer rear):"); if (!name) return;
    const c = { id: slug(name) + "-" + Date.now().toString(36).slice(-4), name, year: new Date().getFullYear(), base: car, status: "design", notes: prompt("One line about it (optional):", "") || "",
      overrides: JSON.parse(JSON.stringify(ov)), wings: typeof WD !== "undefined" && WD.edited && WD.edited() ? WD.load() : null, saved: new Date().toISOString().slice(0, 10) };
    if (!dirty && Object.keys(S.applied[car]).length) c.events = R().events;  // results belong to these inputs
    await addCar(tid, c);
    st.msg = `Saved “${name}” to ${st.packs[tid].team.name}` + (c.events ? " with its results." : dirty ? ". Run the simulation and save again to keep its results." : ".");
    render();
  }

  // ---------------------------------------------------------------- import / export
  let zipLib = null;
  const jszip = () => zipLib || (zipLib = new Promise((res, rej) => { if (window.JSZip) return res(window.JSZip); const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"; s.onload = () => res(window.JSZip); s.onerror = () => { zipLib = null; rej(new Error("the zip library could not be loaded (offline?)")); }; document.head.append(s); }));
  const clean = (p) => JSON.parse(JSON.stringify(p, (k, v) => (k.startsWith("_") ? undefined : v)));
  async function exportPack(id) {
    const p = st.packs[id], out = clean({ format: FORMAT, version: 1, team: p._localTeam || p.team, cars: p.cars.filter((c) => !c._teamDesign) });
    const files = out.cars.flatMap((c) => (c.files || []).map((f) => ({ car: c, f })));
    const bin = [];
    for (const { f } of files) { if (f.text == null) { const b = await getFile(f.key).catch(() => null); if (b) bin.push([f, b]); } }
    if (!bin.length) return download(`${id}.lapsim-pack.json`, JSON.stringify(out, null, 1), "application/json");
    const Z = await jszip(), z = new Z();
    for (const [f, b] of bin) { f.path = `files/${f.key}`; z.file(f.path, b); delete f.key; }
    z.file("pack.json", JSON.stringify(out, null, 1));
    const blob = await z.generateAsync({ type: "blob" }), a = el("a", { href: URL.createObjectURL(blob), download: `${id}.lapsim-pack.zip` }); document.body.append(a); a.click(); a.remove();
  }
  async function importFile(file) {
    let p, blobs = [];
    if (/\.zip$/i.test(file.name)) {
      const Z = await jszip(), z = await Z.loadAsync(file), j = z.file("pack.json"); if (!j) throw new Error("the zip has no pack.json");
      p = validate(JSON.parse(await j.async("string")));
      for (const c of p.cars) for (const f of c.files || []) if (f.path && z.file(f.path)) { f.key = `${p.team.id}/${c.id}/${f.name}`; blobs.push([f.key, await z.file(f.path).async("blob")]); delete f.path; }
    } else p = validate(JSON.parse(await file.text()));
    const shared = st.packs[p.team.id] && st.packs[p.team.id]._shared;
    const have = st.local[p.team.id], n = p.cars.length;
    if (have && !confirm(`${p.team.name} is already in this browser. Replace its local cars with the ${n} in this pack?`)) return;
    if (shared) { const ids = new Set(st.packs[p.team.id].cars.filter((c) => !c._local).map((c) => c.id)); p.cars = p.cars.filter((c) => !ids.has(c.id)); }
    for (const [k, b] of blobs) await putFile(k, b);
    await saveLocal(p); await load(true);
    st.team = p.team.id; st.msg = `Imported ${p.team.name}: ${n} car${n === 1 ? "" : "s"}` + (shared ? " (cars already in the shared catalog were skipped)." : "."); render();
  }
  async function attach(teamId, car, file) {
    const text = /\.(csv|txt|tir|ya?ml|json|dat)$/i.test(file.name) && file.size < 512e3 ? await file.text() : null;
    const kind = /hard|optimum/i.test(file.name) ? "hardpoints" : /tube|frame/i.test(file.name) ? "frame" : /dyno/i.test(file.name) ? "dyno" : /\.tir$/i.test(file.name) ? "tire" : /\.(step|stp|iges|igs|stl|obj|glb|gltf|sldprt|sldasm)$/i.test(file.name) ? "cad" : /\.ya?ml$/i.test(file.name) ? "config" : "other";
    const f = { name: file.name, kind, size: file.size };
    if (text != null) f.text = text; else { f.key = `${teamId}/${car.id}/${file.name}`; await putFile(f.key, file); }
    const p = localPack(teamId), c = p.cars.find((x) => x.id === car.id) || (p.cars.push(clean(car)), p.cars[p.cars.length - 1]);
    c.files = (c.files || []).filter((x) => x.name !== file.name).concat(f);
    let note = "";
    const into = isRecord(c) ? (c.specs = c.specs || {}) : c.overrides;   // a record keeps geometry with its specs (used when simulated)
    if ((kind === "hardpoints" || kind === "frame") && text != null) {         // geometry the model reads goes straight into the car
      try {
        if (S.car !== c.base) await setCar(c.base);
        if (kind === "frame") { const fr = await call("import_frame", [text]); fr.materials = fr.materials || GEO().frame.materials; into["geom:frame"] = fr; note = ` Frame: ${fr.tubes.length} tubes now in the car.`; }
        else { const r = await call("import_hardpoints", [text]), all = into["geom:hardpoints"] || {}; let n = 0;
          for (const [k, pts] of Object.entries(r.points)) { const a = k === "null" ? r.axle_guess : k; if (!GEO().hardpoints[a]) continue; all[a] = all[a] || {};
            for (const [nm, q] of Object.entries(pts)) { const b0 = GEO().hardpoints[a].points[nm]; if (b0 && dist3(b0, q) > 1e-6) { all[a][nm] = q; n++; } } if (!Object.keys(all[a]).length) delete all[a]; }
          if (Object.keys(all).length) into["geom:hardpoints"] = all; note = ` ${n} suspension point(s) differ from the CT-17 and are now in the car.`; }
      } catch (e) { note = " (Kept as a file; the model could not read it: " + (e.message || e) + ")"; }
    }
    await saveLocal(p); await load(true);
    st.msg = `${file.name} attached to ${c.name}.${note}`; render();
  }
  async function getAttachment(f) {
    if (f.text != null) return download(f.name, f.text);
    const b = await getFile(f.key); if (!b) return alert("That file is not in this browser any more.");
    const a = el("a", { href: URL.createObjectURL(b), download: f.name }); document.body.append(a); a.click(); a.remove();
  }
  async function publish(id) {
    if (typeof TEAM === "undefined" || !TEAM.token() || !TEAM.canPush) return alert("Publishing to the site's shared catalog needs a GitHub sign-in with write access (Team page). Other teams: export the pack and open a pull request that adds it to assets/data/catalog/ (see docs/catalog.md).");
    const p = st.packs[id], out = clean({ format: FORMAT, version: 1, team: p._localTeam || p.team, cars: p.cars.filter((c) => !c._teamDesign).map((c) => Object.assign({}, c, { files: (c.files || []).filter((f) => f.text != null) })) });
    if (!confirm(`Publish ${out.team.name} (${out.cars.length} cars) to the shared catalog for everyone?\n\nAttached CAD and other binary files stay in this browser; text files (hard points, .tir, dyno CSV, YAML) are published.`)) return;
    const path = (f) => `/repos/${TEAM.repo}/contents/assets/data/catalog/${f}`, ref = "?ref=" + encodeURIComponent(TEAM.branch);
    const put = async (f, obj, msg) => { const cur = await TEAM.api("GET", path(f) + ref); return TEAM.api("PUT", path(f), { message: msg, content: TEAM.b64(JSON.stringify(obj, null, 1)), branch: TEAM.branch, sha: cur ? cur.sha : undefined }); };
    await teamBusy("Publishing to the catalog", async () => {
      await put(`${out.team.id}.json`, out, `Catalog: ${out.team.name} (${out.cars.length} cars)`);
      const t = await TEAM.api("GET", path("index.json") + ref, null, true), idx = t ? JSON.parse(t) : { format: "lapsim-catalog", version: 1, packs: [] };
      if (!idx.packs.some((e) => e.id === out.team.id)) { idx.packs.push({ id: out.team.id, file: `${out.team.id}.json` }); await put("index.json", idx, `Catalog: add ${out.team.name}`); }
    });
  }

  // ---------------------------------------------------------------- page
  const fmtT = (ev, e) => (ev && ev[e] && ev[e].time_s != null ? ev[e].time_s.toFixed(e === "endurance" ? 0 : 2) + " s" : "—");
  const pts = (ev) => (ev ? Object.values(ev).reduce((a, d) => a + (d.points || 0), 0) : null);
  const eventsOf = (c) => c.events || (isBaseline(c) && !Object.keys(c.overrides || {}).length && S.base[c.base] ? S.base[c.base].events : null);
  const RESULT_EVENTS = ["acceleration", "skidpad", "autocross", "endurance"];
  const frame = () => ["tl", "tr", "bl", "br"].map((k) => el("i", { class: "tick " + k }));
  const CAR_PATH = "M18 35 C18 27 40 24 70 24 L110 20 C140 17 175 19 200 24 L246 27 C262 29 272 32 272 35 C272 38 262 41 246 43 L200 46 C175 51 140 53 110 50 L70 46 C40 46 18 43 18 35 Z M8 28 L8 42 M8 35 L40 35 M282 22 L282 48 M272 35 L282 35 M150 28 C162 28 168 31 168 35 C168 39 162 42 150 42 C138 42 132 39 132 35 C132 31 138 28 150 28 Z M60 10 h22 v8 h-22 Z M60 52 h22 v8 h-22 Z M214 8 h26 v10 h-26 Z M214 52 h26 v10 h-26 Z";
  const carSvg = (color) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 290 70"); s.setAttribute("aria-hidden", "true"); s.innerHTML = `<path d="${CAR_PATH}" style="stroke:${color || "rgba(255,255,255,.55)"}"/>`; return s; };
  const fmtSpec = (v, k) => (v == null ? "—" : Array.isArray(v) ? v.join(", ") : fmt(v * k, 4));

  function filtered() {
    const q = st.q.trim().toLowerCase(), out = [];
    for (const p of Object.values(st.packs)) {
      if (st.team !== "all" && p.team.id !== st.team) continue;
      const cars = p.cars.filter((c) => (st.cls === "all" || c.base === st.cls) && (!q || `${p.team.name} ${c.name} ${c.notes || ""} ${c.year || ""}`.toLowerCase().includes(q)));
      const key = { year: (c) => -(c.year || 0), autocross: (c) => { const e = eventsOf(c); return e && e.autocross && e.autocross.time_s != null ? e.autocross.time_s : 1e9; }, points: (c) => -(pts(eventsOf(c)) || 0), name: (c) => c.name };
      const k = key[st.sort]; cars.sort((a, b) => { const x = k(a), y = k(b); return typeof x === "string" ? x.localeCompare(y) : x - y; });
      if (cars.length || (!q && st.cls === "all")) out.push([p, cars]);
    }
    return out.sort((a, b) => (a[0].team.id === "uconn" ? -1 : b[0].team.id === "uconn" ? 1 : a[0].team.name.localeCompare(b[0].team.name)));
  }

  function carCard(p, c) {
    const ev = eventsOf(c), key = `${p.team.id}/${c.id}`, picked = st.pick.includes(key), accent = (p.team.colors && p.team.colors.accent) || null;
    const isCur = S.catalogCar && S.catalogCar.car === c.name && S.catalogCar.team === p.team.name;
    return el("div", { class: "carcard" + (isCur ? " cur" : "") + (picked ? " picked" : "") },
      el("div", { class: "tags" }, el("span", { class: "tag " + c.base }, c.base === "ev" ? "Electric" : "Combustion"), el("span", { class: "tag na" }, STATUS[c.status] || "Design"),
        isRecord(c) ? el("span", { class: "tag na", title: "A record: its own specs and competition results, not run on the CT-17 model" }, "Record") : null,
        c._local ? el("span", { class: "tag na", title: "Only in this browser until it is exported or published" }, "Local") : null),
      el("h3", {}, c.name), el("div", { class: "muted small" }, [c.year, c.by ? `by ${c.by}` : null].filter(Boolean).join(" · ")),
      carSvg(accent),
      el("dl", {}, el("div", {}, el("dt", {}, "Autocross"), el("dd", {}, fmtT(ev, "autocross"))), el("div", {}, el("dt", {}, "Accel"), el("dd", {}, fmtT(ev, "acceleration"))),
        el("div", {}, el("dt", {}, "Mass, no driver"), el("dd", {}, fmtSpec(specVal(c, "vehicle:mass.mass_no_driver"), 1) + " kg")),
        el("div", {}, el("dt", {}, isRecord(c) ? "Comp. points" : "Dyn. points"), el("dd", {}, ev ? pts(ev).toFixed(0) : isRecord(c) ? "—" : "run it"))),
      c.files && c.files.length ? el("div", { class: "files" }, c.files.map((f) => el("button", { class: "file", title: `Download ${f.name}`, onclick: () => getAttachment(f) }, f.kind.toUpperCase(), " ", f.name))) : null,
      el("div", { class: "acts" },
        el("button", { class: "btn primary small", title: isRecord(c) ? "Put this car's specs on the CT-17 model and simulate it (the record is kept as it is)" : "", onclick: () => open(p.team, c) }, isRecord(c) ? "Simulate" : "Open"),
        el("button", { class: "btn ghost-light small", "aria-pressed": picked, onclick: () => { st.pick = picked ? st.pick.filter((k) => k !== key) : st.pick.concat(key).slice(-4); render(); } }, picked ? "✓ Compare" : "Compare"),
        !c._teamDesign ? el("label", { class: "btn ghost-light small", title: "Attach CAD, hard points (OptimumK CSV), frame tubes, dyno CSV, .tir or YAML" }, "Attach", el("input", { type: "file", hidden: true, onchange: (e) => { const f = e.target.files[0]; if (f) attach(p.team.id, c, f).catch((er) => alert(er.message || er)); } })) : null,
        isCur && !c._teamDesign && S.data[c.base] && same(c.overrides || {}, S.applied[c.base]) && same(S.overrides[c.base], S.applied[c.base]) && Object.keys(S.applied[c.base]).length && !c.events
          ? el("button", { class: "btn ghost-light small", title: "Keep the times and points of the run you just made with this car", onclick: () => saveResults(p.team.id, c) }, "Save results") : null,
        c._local && !c._teamDesign ? el("button", { class: "btn ghost-light small", onclick: () => { st.form = { kind: "car", team: p.team.id, edit: c }; render(); scrollTo({ top: 0, behavior: "smooth" }); } }, "Edit") : null,
        c._local ? el("button", { class: "btn ghost-light small", onclick: () => confirm(`Delete ${c.name} from this browser?`) && removeCar(p.team.id, c.id) }, "Delete") : null),
      c.notes ? el("p", { class: "note-line" }, c.notes) : null);
  }

  function compareTable() {
    if (!st.pick.length) return null;
    const cars = st.pick.map((k) => { const [t, id] = k.split("/"), p = st.packs[t]; const c = p && p.cars.find((x) => x.id === id); return c ? [p, c] : null; }).filter(Boolean);
    if (!cars.length) return null;
    const rows = [["Team", ...cars.map(([p]) => p.team.name)], ["Class", ...cars.map(([, c]) => c.base.toUpperCase())], ["Year", ...cars.map(([, c]) => c.year || "—")]];
    for (const e of ["acceleration", "skidpad", "autocross", "endurance"]) rows.push([EVENT_NAMES[e] + " [s]", ...cars.map(([, c]) => fmtT(eventsOf(c), e).replace(" s", ""))]);
    rows.push(["Dynamic points", ...cars.map(([, c]) => { const e = eventsOf(c); return e ? pts(e).toFixed(1) : "—"; })]);
    rows.push(["Results from", ...cars.map(([, c]) => (isRecord(c) ? (eventsOf(c) ? "Competition" : "—") : eventsOf(c) ? "Simulation" : "—"))]);
    const keys = SPECS.concat(SPECS_BASE.ic, SPECS_BASE.ev).filter(([, , , k]) => cars.some(([, c]) => specsFor(c.base).some((s) => s[3] === k)));
    for (const [, label, unit, k, m] of keys) rows.push([`${label} [${unit}]`, ...cars.map(([, c]) => (specsFor(c.base).some((s) => s[3] === k) ? fmtSpec(specVal(c, k), m) : "—"))]);
    return el("section", { class: "panel bp cmp" }, ...frame(), el("span", { class: "kicker" }, "Compare"), el("h2", {}, `${cars.length} car${cars.length === 1 ? "" : "s"} side by side`),
      el("div", { class: "tablewrap" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, ""), ...cars.map(([, c]) => el("th", {}, c.name)))),
        el("tbody", {}, rows.map((r) => el("tr", {}, ...r.map((v, i) => el(i ? "td" : "th", {}, String(v)))))))),
      el("p", { class: "muted small" }, "Simulated cars show their last saved run; records show the results typed in from competition. A car without results shows —. A record's blank specs stay blank (nothing is taken from the CT-17)."),
      el("button", { class: "btn ghost-light small", onclick: () => { st.pick = []; render(); } }, "Clear"));
  }

  function teamForm() {
    const f = st.form, box = el("section", { class: "panel bp form" }, ...frame());
    if (f.kind === "team") {
      const i = (label, name, ph, type = "text") => el("label", {}, label, el("input", { name, placeholder: ph, type }));
      const form = el("form", { onsubmit: async (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(form)); const id = slug(d.id || d.name);
        if (st.packs[id]) return alert("There is already a team with that id."); localPack(id, { id, name: d.name, school: d.school, location: d.location, site: d.site, colors: { primary: d.primary, accent: d.accent } });
        await saveLocal(st.local[id]); st.form = null; st.team = id; await load(true); st.msg = `Team ${d.name} made. Add its cars with Add car.`; render(); } },
        el("div", { class: "fgrid" }, i("Team name", "name", "e.g. Example State Racing"), i("Short id", "id", "e.g. esr (letters and digits)"), i("University", "school", ""), i("Location", "location", "City, country"), i("Website", "site", "https://…", "url"),
          el("label", {}, "Primary colour", el("input", { name: "primary", type: "color", value: "#1b2a4a" })), el("label", {}, "Accent colour", el("input", { name: "accent", type: "color", value: "#ee6921" }))),
        el("div", { class: "acts" }, el("button", { class: "btn primary", type: "submit" }, "Make the team"), el("button", { class: "btn ghost-light", type: "button", onclick: () => { st.form = null; render(); } }, "Cancel")));
      box.append(el("span", { class: "kicker" }, "New team"), el("h2", {}, "Add your team"), el("p", {}, "Your team and its cars live in this browser until you export the pack or publish it to the shared catalog."), form);
      return box;
    }
    // add (or edit) a car. Two kinds: a record (a past car: its own specs and competition results, nothing taken from
    // the CT-17, not simulated) or a model car (the CT-17 IC / EV model with the inputs that differ).
    const ed = f.edit || null, teams = Object.values(st.packs);
    const base = f.base || (ed && ed.base) || "ic", rec = f.sim != null ? !f.sim : ed ? isRecord(ed) : f.record !== false;
    const v0 = f.vals || {};
    const pre = (k, key, m) => { if (k in v0) return v0[k]; if (!ed) return ""; const x = rec ? ed.specs && ed.specs[key] : ed.overrides && ed.overrides[key]; return x == null || Array.isArray(x) ? "" : fmt(x * m, 6); };
    const preEv = (e, k) => { const n = `${e}_${k}`; if (n in v0) return v0[n]; const d = ed && ed.events && ed.events[e]; return d && d[k === "t" ? "time_s" : "points"] != null ? String(d[k === "t" ? "time_s" : "points"]) : ""; };
    const keepVals = () => { const d = Object.fromEntries(new FormData(form)); return Object.assign({}, f, { vals: d, team: d.team }); };
    const form = el("form", { onsubmit: async (e) => { e.preventDefault(); const d = new FormData(form), ov = {}, sp = {};
      for (const [k, , , key, m] of specsFor(base)) { const v = d.get(k); if (v === "" || v == null || !isFinite(+v)) continue; const x = +(+v / m).toPrecision(8);
        if (rec) sp[key] = x; else { const b = baseVal(base, key); if (b == null || Math.abs(x - b) > 1e-9 * Math.max(1, Math.abs(b))) ov[key] = x; } }
      if (!rec && d.get("withbuild") && S.car === base) Object.assign(ov, JSON.parse(JSON.stringify(S.overrides[base])));
      const events = {};
      if (rec) for (const ev of RESULT_EVENTS) { const t = d.get(ev + "_t"), q = d.get(ev + "_p"); if ((t !== "" && isFinite(+t)) || (q !== "" && isFinite(+q))) events[ev] = { time_s: t !== "" && isFinite(+t) ? +t : null, points: q !== "" && isFinite(+q) ? +q : 0 }; }
      const name = d.get("name");
      const car = Object.assign({}, ed ? clean(ed) : {}, { id: ed ? ed.id : slug(name) + "-" + Date.now().toString(36).slice(-4), name, year: +d.get("year") || null, base, status: d.get("status"), notes: d.get("notes") || "" });
      if (rec) { Object.assign(car, { sim: false, specs: sp, overrides: {}, events: Object.keys(events).length ? events : undefined, results: Object.keys(events).length ? "competition" : undefined }); }
      else { Object.assign(car, { overrides: ov }); delete car.sim; delete car.specs; delete car.results; if (!ed || !same(ov, ed.overrides || {})) delete car.events; }
      if (ed && d.get("team") !== f.team) await removeCar(f.team, ed.id);
      st.form = null; await addCar(d.get("team"), car);
      st.msg = rec ? `${name} ${ed ? "updated" : "added"} as a record: ${Object.keys(sp).length} spec(s), ${Object.keys(events).length} competition result(s). The baseline cars are unchanged.`
        : `${name} ${ed ? "updated" : "added"} to ${st.packs[d.get("team")].team.name} with ${Object.keys(ov).length} input(s) different from the ${BASES[base]}. Open it and Run simulation for its results.`;
      render(); } },
      el("div", { class: "fgrid" },
        el("label", {}, "Team", el("select", { name: "team" }, teams.map((p) => el("option", { value: p.team.id, selected: p.team.id === (v0.team || f.team || (st.team !== "all" ? st.team : "uconn")) }, p.team.name)))),
        el("label", {}, "Car name", el("input", { name: "name", required: true, placeholder: "e.g. CT-16 IC", value: v0.name ?? (ed ? ed.name : f.name || "") })),
        el("label", {}, "Year", el("input", { name: "year", type: "number", min: 1980, max: 2100, value: v0.year ?? (ed ? ed.year || "" : f.year || "") })),
        el("label", {}, "Class", el("select", { name: "base", onchange: (e) => { st.form = Object.assign(keepVals(), { base: e.target.value }); render(); } },
          [["ic", "IC (combustion)"], ["ev", "EV (electric)"]].map(([k, v]) => el("option", { value: k, selected: k === base }, v)))),
        el("label", {}, "Status", el("select", { name: "status" }, Object.entries(STATUS).map(([k, v]) => el("option", { value: k, selected: k === (v0.status || (ed && ed.status) || f.status || "built") }, v)))),
        el("label", { class: "wide" }, "Notes", el("input", { name: "notes", placeholder: "What this car is, where the numbers come from", value: v0.notes ?? (ed ? ed.notes || "" : "") }))),
      el("div", { class: "seg", role: "radiogroup", "aria-label": "What this car is" },
        el("label", { class: "check" }, el("input", { type: "radio", name: "kind", checked: rec, onchange: () => { st.form = Object.assign(keepVals(), { sim: false }); render(); } }),
          el("span", {}, el("b", {}, "Record"), " — a past car: its own specs and competition results. Nothing is taken from the CT-17 and it is not simulated (Simulate on its card does that later).")),
        el("label", { class: "check" }, el("input", { type: "radio", name: "kind", checked: !rec, onchange: () => { st.form = Object.assign(keepVals(), { sim: true }); render(); } }),
          el("span", {}, el("b", {}, `Run on the ${BASES[base]}`), " — a design or concept: the inputs you type replace the CT-17's, blanks keep the CT-17 value."))),
      el("h4", { class: "kicker" }, rec ? "Specs (leave blank what you don't know: it stays blank)" : "Specs (leave blank to keep the base model's value)"),
      el("div", { class: "fgrid specs" }, specsFor(base).map(([k, label, unit, key, m]) => { const b = baseVal(base, key);
        return el("label", {}, `${label} [${unit}]`, el("input", { name: k, type: "number", step: "any", value: pre(k, key, m), placeholder: rec || b == null || Array.isArray(b) ? "" : fmt(b * m, 4) })); })),
      rec ? el("h4", { class: "kicker" }, "Competition results (optional)") : null,
      rec ? el("div", { class: "fgrid specs" }, RESULT_EVENTS.flatMap((ev) => [
        el("label", {}, `${EVENT_NAMES[ev]} time [s]`, el("input", { name: ev + "_t", type: "number", step: "any", min: 0, value: preEv(ev, "t") })),
        el("label", {}, `${EVENT_NAMES[ev]} points`, el("input", { name: ev + "_p", type: "number", step: "any", min: 0, value: preEv(ev, "p") }))])) : null,
      !rec ? el("label", { class: "check" }, el("input", { type: "checkbox", name: "withbuild" }), ` Also include the ${Object.keys(S.overrides[base] || {}).length} change(s) made to the ${base.toUpperCase()} car on this site`) : null,
      el("div", { class: "acts" }, el("button", { class: "btn primary", type: "submit" }, ed ? "Save the car" : "Add the car"), el("button", { class: "btn ghost-light", type: "button", onclick: () => { st.form = null; render(); } }, "Cancel")));
    box.append(el("span", { class: "kicker" }, ed ? "Edit a car" : "Add a car"), el("h2", {}, ed ? `Edit ${ed.name}` : "Add a car to the catalog"),
      el("p", {}, rec ? "A record keeps a past car as it was: type the specs and results you have. It does not change the baseline cars and nothing is filled in from the CT-17."
        : "Every model car runs on the UConn vehicle model: type the numbers you have; anything left blank keeps the base model's value, shown greyed. Attach hard points, frame tubes, a dyno sheet, a .tir or CAD afterwards with Attach on the car's card."), form);
    return box;
  }

  function page() {
    if (!st.packs) { load().then(() => { ensureBases().then(() => S.page === "garage" && render()); if (S.page === "garage") render(); }); return el("section", { class: "panel bp" }, ...frame(), el("span", { class: "kicker" }, "Garage"), el("h2", {}, "Loading the catalog…")); }
    if (!S.data.ic || !S.data.ev) ensureBases().then(() => S.page === "garage" && render());
    const groups = filtered(), teams = Object.values(st.packs);
    const fileIn = el("input", { type: "file", accept: ".zip,.json", hidden: true, onchange: (e) => { const f = e.target.files[0]; if (f) importFile(f).catch((er) => { st.msg = "Not imported: " + (er.message || er); render(); }); } });
    const bar = el("div", { class: "gbar" },
      el("input", { type: "search", placeholder: "Search cars and teams", value: st.q, "aria-label": "Search", oninput: (e) => { st.q = e.target.value; clearTimeout(page._t); page._t = setTimeout(() => { render(); const s = $(".gbar input[type=search]"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250); } }),
      el("select", { "aria-label": "Team", onchange: (e) => { st.team = e.target.value; render(); } }, el("option", { value: "all" }, "All teams"), teams.map((p) => el("option", { value: p.team.id, selected: st.team === p.team.id }, p.team.name))),
      el("select", { "aria-label": "Class", onchange: (e) => { st.cls = e.target.value; render(); } }, [["all", "IC and EV"], ["ic", "IC"], ["ev", "EV"]].map(([v, t]) => el("option", { value: v, selected: st.cls === v }, t))),
      el("select", { "aria-label": "Sort", onchange: (e) => { st.sort = e.target.value; render(); } }, [["year", "Newest first"], ["autocross", "Fastest autocross"], ["points", "Most points"], ["name", "Name"]].map(([v, t]) => el("option", { value: v, selected: st.sort === v }, t))),
      el("span", { class: "spacer" }),
      el("button", { class: "btn primary small", onclick: () => { st.form = { kind: "car" }; render(); } }, "Add car"),
      el("button", { class: "btn ghost-light small", title: "Save the car as it is on the site now", onclick: () => saveBuild() }, "Save current build"),
      el("button", { class: "btn ghost-light small", onclick: () => { st.form = { kind: "team" }; render(); } }, "New team"),
      el("label", { class: "btn ghost-light small" }, "Import pack", fileIn));
    const head = el("section", { class: "panel bp" }, ...frame(), el("span", { class: "kicker" }, `Garage · ${teams.length} team${teams.length === 1 ? "" : "s"} · ${teams.reduce((n, p) => n + p.cars.length, 0)} cars`),
      el("h2", {}, "The catalog"), el("p", {}, "Every team's cars on one vehicle model. Open a car to analyse it, compare up to four, or add your own team and keep its catalog here; export the pack to share it."), bar,
      st.msg ? el("div", { class: "gmsg" }, st.msg, el("button", { class: "x", "aria-label": "Dismiss", onclick: () => { st.msg = ""; render(); } }, "×")) : null);
    const sections = groups.map(([p, cars]) => {
      const t = p.team, col = (t.colors && t.colors.accent) || "var(--orange)";
      return el("section", { class: "panel bp team", style: `--team:${col}` }, ...frame(),
        el("div", { class: "thead" }, el("span", { class: "badge" }, t.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase()),
          el("div", {}, el("h2", {}, t.name), el("div", { class: "muted small" }, [t.school, t.location].filter(Boolean).join(" · "), t.site ? [" · ", el("a", { href: t.site, target: "_blank", rel: "noopener" }, "website")] : null)),
          el("span", { class: "spacer" }),
          el("button", { class: "btn ghost-light small", onclick: () => exportPack(t.id).catch((e) => alert(e.message || e)) }, "Export pack"),
          p._shared || TEAM.canPush ? el("button", { class: "btn ghost-light small", title: "Write this pack to the site's shared catalog (needs write access)", onclick: () => publish(t.id) }, "Publish") : null),
        el("div", { class: "showroom" }, cars.map((c) => carCard(p, c)),
          t.id === "uconn" && !st.q && st.cls === "all" ? el("button", { class: "carcard empty", onclick: () => { st.form = { kind: "car", team: "uconn", base: "ic", status: "built", name: "CT-16 IC", year: 2025, record: true }; render(); } },
            el("b", {}, "Older UConn cars"), el("span", {}, "Add CT-14 to CT-16 as records: their own specs and results, the baseline untouched.")) : null,
          el("button", { class: "carcard empty", onclick: () => { st.form = { kind: "car", team: t.id }; render(); } }, el("b", {}, "+ Add a car"), el("span", {}, `to ${t.name}`))));
    });
    return [head, st.form ? teamForm() : null, compareTable(), ...sections].filter(Boolean);
  }

  return { page, load, open, addCar, exportPack, importFile, state: st };
})();
