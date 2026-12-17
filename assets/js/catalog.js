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
  const st = { packs: null, local: {}, team: "all", cls: "all", q: "", sort: "year", pick: [], form: null, msg: "", notes: {} };   // notes: card key -> "open" | "edit"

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
  /* Measured at a competition and kept with its final results: shown and compared, never fed to the simulation.
     A record with no spec of its own shows its measured weight instead. */
  const MEAS = { cost_usd: ["Car cost (cost report)", "$"], mass_kg: ["Weight at tech (no driver)", "kg"], cylinders: ["Engine cylinders", ""], displacement_cc: ["Engine displacement", "cc"], motors: ["Number of motors", ""], ts_voltage: ["Tractive system voltage", "V"] };
  const MEAS_IC = ["cylinders", "displacement_cc"], MEAS_EV = ["motors", "ts_voltage"];
  const lastFinalWith = (c, pred) => { const L = (c.final || []).filter(pred); return L.length ? L[L.length - 1] : null; };
  const measured = (c, k) => { const f = lastFinalWith(c, (x) => x.measured && x.measured[k] != null && x.measured[k] !== ""); return f ? { v: +f.measured[k], comp: f.comp } : null; };
  const carNumber = (c) => { const f = lastFinalWith(c, (x) => x.number != null && x.number !== ""); return f ? { n: f.number, comp: f.comp } : null; };
  const massShown = (c) => { const v = specVal(c, "vehicle:mass.mass_no_driver"); if (v != null) return { v, from: null }; const m = measured(c, "mass_kg"); return m ? { v: m.v, from: m.comp } : { v: null, from: null }; };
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
          if (sh) Object.assign(sh, { files: c.files || sh.files, overrides: c.overrides || sh.overrides, events: c.events || sh.events, image: c.image || sh.image, final: c.final || sh.final, notes: c.notes ?? sh.notes, _localEdits: true });   // files attached here to a shared car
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
    const kind = /\.(step|stp|iges|igs|stl|obj|glb|gltf|sldprt|sldasm)$/i.test(file.name) ? "cad" : /hard|optimum/i.test(file.name) ? "hardpoints" : /tube|frame/i.test(file.name) ? "frame" : /dyno/i.test(file.name) ? "dyno" : /\.tir$/i.test(file.name) ? "tire" : /\.ya?ml$/i.test(file.name) ? "config" : /\.pdf$/i.test(file.name) ? "drawing" : /\.(png|jpe?g|webp|gif)$/i.test(file.name) ? "image" : "other";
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
    if (f.url) { const a = el("a", { href: f.url, download: f.name, target: "_blank", rel: "noopener" }); document.body.append(a); a.click(); a.remove(); return; }
    const b = await getFile(f.key); if (!b) return alert("That file is not in this browser any more.");
    const a = el("a", { href: URL.createObjectURL(b), download: f.name }); document.body.append(a); a.click(); a.remove();
  }
  const PUBLISH_MAX = 10e6;                      // binary files up to this size are published with the pack (drawings, pictures)
  const bytesB64 = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const safeName = (n) => String(n).replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, " ").trim();
  async function publish(id) {
    if (typeof TEAM === "undefined" || !TEAM.token() || !TEAM.canPush) return alert("Publishing to the site's shared catalog needs a GitHub sign-in with write access (Team page). Other teams: export the pack and open a pull request that adds it to assets/data/catalog/ (see docs/catalog.md).");
    const p = st.packs[id], out = clean({ format: FORMAT, version: 1, team: p._localTeam || p.team, cars: p.cars.filter((c) => !c._teamDesign) });
    // every attached file: text goes inside the pack, a binary file up to 10 MB goes next to it in the repository, a bigger one (CAD) stays in this browser
    const uploads = [], local = [];
    for (const c of out.cars) for (const f of c.files || []) {
      if (f.text != null || f.url) continue;
      const src = p.cars.find((x) => x.id === c.id), orig = src && (src.files || []).find((x) => x.name === f.name);
      if (orig && orig.key && f.size <= PUBLISH_MAX) uploads.push({ c, f, key: orig.key }); else local.push(`${c.name}: ${f.name}`);
    }
    for (const c of out.cars) c.files = (c.files || []).filter((f) => f.text != null || f.url || uploads.some((u) => u.f === f));
    const mb = (n) => (n / 1e6).toFixed(1) + " MB";
    if (!confirm(`Publish ${out.team.name} (${out.cars.length} cars) to the shared catalog for everyone?\n\n` +
      (uploads.length ? `Files published with it (${uploads.length}): ${uploads.map((u) => u.f.name + " " + mb(u.f.size)).join(", ")}\n\n` : "") +
      (local.length ? `Kept in this browser only (over 10 MB, e.g. CAD): ${local.join(", ")}\n\n` : "") + "Specs, results, pictures and text files (hard points, .tir, dyno CSV, YAML) are published.")) return;
    const path = (f) => `/repos/${TEAM.repo}/contents/assets/data/catalog/${f.split("/").map(encodeURIComponent).join("/")}`, ref = "?ref=" + encodeURIComponent(TEAM.branch);
    const putRaw = async (f, b64, msg) => { const cur = await TEAM.api("GET", path(f) + ref); return TEAM.api("PUT", path(f), { message: msg, content: b64, branch: TEAM.branch, sha: cur ? cur.sha : undefined }); };
    const put = (f, obj, msg) => putRaw(f, TEAM.b64(JSON.stringify(obj, null, 1)), msg);
    await teamBusy("Publishing to the catalog", async () => {
      for (const u of uploads) {
        const blob = await getFile(u.key); if (!blob) { u.c.files = u.c.files.filter((x) => x !== u.f); continue; }
        const rel = `files/${out.team.id}/${u.c.id}/${safeName(u.f.name)}`;
        await putRaw(rel, bytesB64(await blob.arrayBuffer()), `Catalog: ${u.c.name}, ${u.f.name}`);
        u.f.url = "assets/data/catalog/" + rel; delete u.f.key;
      }
      await put(`${out.team.id}.json`, out, `Catalog: ${out.team.name} (${out.cars.length} cars)`);
      const t = await TEAM.api("GET", path("index.json") + ref, null, true), idx = t ? JSON.parse(t) : { format: "lapsim-catalog", version: 1, packs: [] };
      if (!idx.packs.some((e) => e.id === out.team.id)) { idx.packs.push({ id: out.team.id, file: `${out.team.id}.json` }); await put("index.json", idx, `Catalog: add ${out.team.name}`); }
    });
  }

  // ---------------------------------------------------------------- import a car from its files: a CAD zip, a SolidWorks assembly, drawings, pictures
  /* What a browser can take from a SolidWorks assembly by itself: the preview picture SolidWorks saves in it and the
     number of parts. Its 3-D shapes live in the part files, so a lone .SLDASM has no geometry; dimensions come from
     the drawing (typed into the form). Everything is attached to the new car; Publish shares files up to 10 MB. */
  const IMPORT_EXT = /\.(sldasm|sldprt|slddrw|pdf|png|jpe?g|webp|svg|step|stp|iges|igs|stl|csv|tir|ya?ml|json|txt)$/i;
  async function swPreview(file) {
    const { readStreams } = await import("../ws/sldprt.js");
    const st2 = await readStreams(await file.arrayBuffer()), png = st2.PreviewPNG;
    const xml = st2["swXmlContents/COMPINSTANCETREE"], parts = xml ? (new TextDecoder().decode(xml).match(/<sw:?swReference\b|<swReference\b/g) || []).length : null;
    if (!png) return { parts };
    // crop the white margin SolidWorks leaves around the model
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(new Blob([png], { type: "image/png" })); });
    const cv = document.createElement("canvas"); cv.width = img.naturalWidth; cv.height = img.naturalHeight; const g = cv.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, cv.width, cv.height).data; let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) { const k = 4 * (y * cv.width + x); if (d[k + 3] > 0 && (d[k] < 245 || d[k + 1] < 245 || d[k + 2] < 245)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (x1 <= x0) return { parts };
    const m = 8, w = x1 - x0 + 1 + 2 * m, h = y1 - y0 + 1 + 2 * m, c2 = document.createElement("canvas"); c2.width = w; c2.height = h;
    const g2 = c2.getContext("2d"); g2.fillStyle = "#fff"; g2.fillRect(0, 0, w, h); g2.drawImage(cv, x0 - m, y0 - m, w, h, 0, 0, w, h);
    return { parts, image: c2.toDataURL("image/png") };
  }
  async function importCar(list) {
    st.msg = "Reading the files…"; render();
    let files = [];
    for (const f of list) {
      if (/\.zip$/i.test(f.name)) { const Z = await jszip(), z = await Z.loadAsync(f);
        for (const e of Object.values(z.files)) { const nm = e.name.split("/").pop(); if (!e.dir && IMPORT_EXT.test(nm) && !/^\._|__MACOSX/.test(e.name)) files.push(new File([await e.async("blob")], nm)); } }
      else if (IMPORT_EXT.test(f.name)) files.push(f);
    }
    if (!files.length) throw new Error("no CAD, drawing or picture in the files (.SLDASM, .SLDPRT, .PDF, .PNG, .JPG, STEP / STL…).");
    const asm = files.filter((f) => /\.sldasm$/i.test(f.name)).sort((a, b) => (/full|car/i.test(b.name) - /full|car/i.test(a.name)) || b.size - a.size)[0];
    let pv = {};
    if (asm) { st.msg = `Reading ${asm.name} (${(asm.size / 1e6).toFixed(0)} MB)…`; render(); try { pv = await swPreview(asm); } catch (e) { console.warn("SolidWorks preview", e); } }
    const firstImg = files.find((f) => /\.(png|jpe?g|webp|svg)$/i.test(f.name)), drw = files.find((f) => /\.slddrw$/i.test(f.name));
    if (!pv.image && !firstImg && drw) { try { const sh = await swImages(drw), cvs = document.createElement("canvas"), im = await loadImg(sh[0].url); cvs.width = im.naturalWidth; cvs.height = im.naturalHeight; cvs.getContext("2d").drawImage(im, 0, 0); pv.image = cvs.toDataURL("image/png"); pv.from = drw.name; } catch (e) { console.warn("SolidWorks drawing", e); } }
    const image = pv.image ? { kind: "upload", data: pv.image, name: (pv.from || asm.name) + " (SolidWorks preview)" } : firstImg ? { kind: "upload", data: await readPicture(firstImg), name: firstImg.name } : null;
    const stem = (asm || files[0]).name, m = /(?:ct|car)?[\s_-]*(\d{2})[\s_-]*(ic|ev)\b/i.exec(files.map((f) => f.name).join(" "));
    const name = m ? `CT-${m[1]} ${m[2].toUpperCase()}` : stem.replace(/\.[^.]+$/, "");
    const base = m && /ev/i.test(m[2]) ? "ev" : "ic";
    const drawings = files.filter((f) => /\.pdf$/i.test(f.name)).sort((a, b) => (/final/i.test(b.name) - /final/i.test(a.name)));
    const notes = [`Imported from ${list.map((f) => f.name).join(", ")}`, pv.parts ? `${pv.parts} parts in ${asm.name}` : null].filter(Boolean).join("; ") + ". Dimensions from the drawing.";
    // drafts of the same drawing (initial draft, an unmarked copy) are not attached when a final one is there
    const keep = files.filter((f) => !/\.pdf$/i.test(f.name) || f === drawings[0] || !/final/i.test(drawings[0].name));
    st.form = { kind: "car", record: true, base, status: "built", name, vals: { name, notes, base, status: "built" }, pending: { files: keep, image, drawings } };
    st.msg = `${files.length} file${files.length === 1 ? "" : "s"} read${asm ? `: ${asm.name}` + (pv.parts ? ` (${pv.parts} parts)` : "") + (pv.image ? ", its preview is the picture" : "") : ""}. Check the name, type the specs from the drawing, then Add the car.`;
    render(); scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------------------------------------------------------------- page
  const fmtT = (ev, e) => (ev && ev[e] && ev[e].time_s != null ? ev[e].time_s.toFixed(e === "endurance" ? 0 : 2) + " s" : "—");
  const pts = (ev) => (ev ? Object.values(ev).reduce((a, d) => a + (d.points || 0), 0) : null);
  /* a car's event results: its own (a saved run, or typed in with the car), the site's baseline run for the CT-17s,
     or for a record the latest competition under Final results (its times as run and the points it scored) */
  const lastFinal = (c) => { const L = (c.final || []).filter((f) => f && f.events && Object.keys(f.events).length); return L.length ? L[L.length - 1] : null; };
  const eventsOf = (c) => c.events || (isBaseline(c) && !Object.keys(c.overrides || {}).length && S.base[c.base] ? S.base[c.base].events : null)
    || (isRecord(c) && lastFinal(c) ? lastFinal(c).events : null);
  const RESULT_EVENTS = ["acceleration", "skidpad", "autocross", "endurance"];
  const frame = () => ["tl", "tr", "bl", "br"].map((k) => el("i", { class: "tick " + k }));
  const CAR_PATH = "M18 35 C18 27 40 24 70 24 L110 20 C140 17 175 19 200 24 L246 27 C262 29 272 32 272 35 C272 38 262 41 246 43 L200 46 C175 51 140 53 110 50 L70 46 C40 46 18 43 18 35 Z M8 28 L8 42 M8 35 L40 35 M282 22 L282 48 M272 35 L282 35 M150 28 C162 28 168 31 168 35 C168 39 162 42 150 42 C138 42 132 39 132 35 C132 31 138 28 150 28 Z M60 10 h22 v8 h-22 Z M60 52 h22 v8 h-22 Z M214 8 h26 v10 h-26 Z M214 52 h26 v10 h-26 Z";
  const carSvg = (color) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 290 70"); s.setAttribute("aria-hidden", "true"); s.innerHTML = `<path d="${CAR_PATH}" style="stroke:${color || "rgba(255,255,255,.55)"}"/>`; return s; };
  const fmtSpec = (v, k) => (v == null ? "—" : Array.isArray(v) ? v.join(", ") : fmt(v * k, 4));

  // ---------------------------------------------------------------- car picture: an uploaded image or a wireframe drawn from the model
  const ord = (n) => n + (["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4] || "th");
  function carPicture(c, accent) {
    const im = c.image;
    if (im && im.kind === "upload" && (im.data || im.src)) return el("img", { class: "carpic", src: im.data || im.src, alt: `${c.name}`, loading: "lazy" });
    if (im && im.kind === "wireframe") { const w = wireframe(c, accent, true); if (w) return w; }
    return carSvg(accent);
  }
  /* Side and plan view of the car from the model it runs on: frame tubes, suspension links, wheels, body and wings.
     The car's own inputs are used: wheelbase and track (outboard points and wheels move with them), tire radius, CG,
     and any frame or hard points attached or edited (geom:frame, geom:hardpoints). Null when the base model is not loaded. */
  function wireframe(c, accent, small) {
    const G = S.data[c.base] && S.data[c.base].geometry; if (!G || !G.hardpoints) return null;
    const ov = (isRecord(c) ? c.specs : c.overrides) || {}, H = G.hardpoints, T = G.tunnel || {};
    const num = (k, d) => { const v = specVal(c, k); return typeof v === "number" && isFinite(v) ? v : d; };
    const wb0 = (T.wheels && T.wheels.wheelbase) || -H.rear.wheel.x_offset || 1.55, wb = num("vehicle:geometry.wheelbase", wb0);
    const R = num("vehicle:tires.tire_radius", H.front.wheel.tire_diameter / 2), cgH = num("vehicle:mass.cg_height", null), fr = num("vehicle:mass.front_weight_fraction", null);
    const half = { front: num("vehicle:geometry.track_front", 2 * H.front.wheel.half_track) / 2, rear: num("vehicle:geometry.track_rear", 2 * H.rear.wheel.half_track) / 2 };
    const ax = { front: 0, rear: -wb }, side = [], plan = [];
    const P = (x, z) => `${(-x * 1000).toFixed(1)},${(-z * 1000).toFixed(1)}`, Q = (x, y) => `${(-x * 1000).toFixed(1)},${(-y * 1000).toFixed(1)}`;
    const line = (arr, a, b, cls) => arr.push(`<polyline class="${cls}" points="${a} ${b}"/>`);
    // frame (frame axes: x back from the front axle, y right) -> car axes (x forward, y left)
    const F = ov["geom:frame"] || G.frame;
    if (F && F.tubes && typeof frameEnds === "function") for (const e of frameEnds(F)) if (e[0] && e[1]) {
      const [a, b] = e.map((q) => [-q[0], -q[1], q[2]]); line(side, P(a[0], a[2]), P(b[0], b[2]), "fr"); line(plan, Q(a[0], a[1]), Q(b[0], b[1]), "fr"); }
    // suspension, both sides
    for (const axle of ["front", "rear"]) {
      const A = H[axle]; if (!A) continue;
      const pts = Object.assign({}, A.points, ((ov["geom:hardpoints"] || {})[axle]) || {});
      const dx = ax[axle] - A.wheel.x_offset, dy = half[axle] - A.wheel.half_track;
      const at = (n) => { const q = pts[n]; if (!q) return null; return [q[0] + dx, q[1] + (/^(UPRI|NSMA)_/.test(n) ? dy : 0), q[2]]; };
      for (const [n1, n2, kind] of H.links || []) { const a = at(n1), b = at(n2); if (!a || !b) continue;
        for (const s of [1, -1]) { line(side, P(a[0], a[2]), P(b[0], b[2]), "su " + kind); line(plan, Q(a[0], s * a[1]), Q(b[0], s * b[1]), "su " + kind); } }
      const x = ax[axle], tw = A.wheel.tire_width || 0.19;
      side.push(`<circle class="wh" cx="${(-x * 1000).toFixed(1)}" cy="${(-R * 1000).toFixed(1)}" r="${(R * 1000).toFixed(1)}"/><circle class="rim" cx="${(-x * 1000).toFixed(1)}" cy="${(-R * 1000).toFixed(1)}" r="${(A.wheel.rim_diameter / 2 * 1000).toFixed(1)}"/>`);
      for (const s of [1, -1]) plan.push(`<rect class="wh" x="${(-(x + R) * 1000).toFixed(1)}" y="${(-(s * half[axle] + tw / 2) * 1000).toFixed(1)}" width="${(2 * R * 1000).toFixed(1)}" height="${(tw * 1000).toFixed(1)}" rx="12"/>`);
    }
    // body and wings (tunnel profiles: x back from the front axle)
    const stretch = (xb) => (xb > wb0 * 0.5 ? xb + (wb - wb0) : xb);
    if (T.body) side.push(`<polygon class="bd" points="${T.body.map(([xb, z]) => P(-stretch(xb), z)).join(" ")}"/>`);
    if (T.body_half_width) { const hw = T.body_half_width; plan.push(`<polygon class="bd" points="${hw.map(([xb, y]) => Q(-stretch(xb), y)).concat(hw.slice().reverse().map(([xb, y]) => Q(-stretch(xb), -y))).join(" ")}"/>`); }
    if (T.elements) for (const [w, els] of Object.entries(T.elements)) for (const poly of els) {
      const sh = /rear/.test(w) ? wb - wb0 : 0; side.push(`<polygon class="wg" points="${poly.map(([xb, z]) => P(-(xb + sh), z)).join(" ")}"/>`);
      if (/front/.test(w) || /rear/.test(w)) { const xs = poly.map((q) => q[0] + sh), span = /rear/.test(w) ? (+T.rear_half_span || 0.43) : Math.max(half.front + 0.06, 0.66);
        plan.push(`<rect class="wg" x="${(Math.min(...xs) * 1000).toFixed(1)}" y="${(-span * 1000).toFixed(1)}" width="${((Math.max(...xs) - Math.min(...xs)) * 1000).toFixed(1)}" height="${(2 * span * 1000).toFixed(1)}"/>`); } }
    if (cgH != null && fr != null) { const cx = -(1 - fr) * wb; side.push(`<circle class="cg" cx="${(-cx * 1000).toFixed(1)}" cy="${(-cgH * 1000).toFixed(1)}" r="22"/>`); }
    // layout: side view on top, plan view below, front of the car on the left
    const x0 = -1000, x1 = Math.max(2100, wb * 1000 + 600), zTop = -1250, yH = 900, ty = 40 + 120 + yH, yEnd = ty + yH + (small ? 0 : 120);
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", small ? `${x0 - 40} ${zTop - 40} ${x1 - x0 + 80} ${-zTop + 80}` : `${x0 - 40} ${zTop - 40} ${x1 - x0 + 80} ${yEnd - zTop + 80}`);   // cards: side view only
    s.setAttribute("class", "wire" + (small ? " small" : ""));
    s.setAttribute("role", "img"); s.setAttribute("aria-label", `${c.name}: side and plan view from the model`);
    const acc = accent || "#ee6921";
    const css = `.wire *{fill:none;vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round}.wire .fr{stroke:#9fb0cf;stroke-width:.8}.wire .su{stroke:${acc};stroke-width:1.2}.wire .su.upright,.wire .su.rocker{stroke:#ffffff}.wire .su.damper{stroke:#eda100}
      .wire .wh{stroke:#ffffff;stroke-width:1.3}.wire .rim{stroke:#7f8db0;stroke-width:.8}.wire .bd{stroke:#5f6f93;stroke-width:.8;stroke-dasharray:6 4}.wire .wg{stroke:#2dd4bf;stroke-width:1}.wire .cg{stroke:#ee6921;stroke-width:1.5}.wire .gd{stroke:#5f6f93;stroke-width:.8}
      .wire .lb{fill:#9fb0cf;stroke:none;font:600 64px ui-monospace,monospace;letter-spacing:4px}`;
    const lbl = small ? "" : `<text x="${x0}" y="${zTop + 50}" class="lb">SIDE</text><text x="${x0}" y="${ty - yH + 50}" class="lb">PLAN</text>
      <text x="${x1}" y="${yEnd}" class="lb" text-anchor="end">wheelbase ${(wb * 1000).toFixed(0)} mm · track ${(2 * half.front * 1000).toFixed(0)} / ${(2 * half.rear * 1000).toFixed(0)} mm · tire ${(2 * R * 1000).toFixed(0)} mm</text>`;
    s.innerHTML = `<style>${css}</style><line class="gd" x1="${x0}" x2="${x1}" y1="0" y2="0"/><g>${side.join("")}</g>${small ? "" : `<g transform="translate(0 ${ty})">${plan.join("")}</g>`}${lbl}`;
    return s;
  }
  async function readPicture(file) {
    if (file.size > 25e6) throw new Error("that image is over 25 MB");
    if (/svg/.test(file.type) || /\.svg$/i.test(file.name)) {
      if (file.size > 600e3) throw new Error("SVG over 600 kB: export a simpler drawing or a PNG");
      return "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(await file.text())));
    }
    const url = URL.createObjectURL(file), img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("not an image the browser can read")); i.src = url; });
    const k = Math.min(1, 1200 / img.naturalWidth, 800 / img.naturalHeight), cv = document.createElement("canvas");
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k); cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
    const png = cv.toDataURL("image/png"); return png.length < 700e3 ? png : cv.toDataURL("image/jpeg", 0.85);
  }
  async function saveCarField(teamId, car, field, value, msg) {   // a change kept with the car (a shared car gets a local copy of the change)
    const p = localPack(teamId), c = p.cars.find((x) => x.id === car.id) || (p.cars.push(clean(car)), p.cars[p.cars.length - 1]);
    if (value == null) delete c[field]; else c[field] = value;
    await saveLocal(p); await load(true); st.msg = msg; render();
    return c;
  }

  // ---------------------------------------------------------------- pictures from drawings: SolidWorks sheets, crop, flip, garage line style
  /* A SolidWorks drawing (.SLDDRW) keeps a picture of every sheet (Images/Sheet_N, 640 x 480); an assembly or part
     keeps one preview. lineArt() turns a black-on-white drawing into the Garage's style: the lines in the class
     colour on a clear background, grey dimension and title-block lines dropped, cropped to the drawing, 1100 px
     wide, line weight matched to the other cars. */
  const CLASS_COLOR = { ic: [0xee, 0x69, 0x21], ev: [0x2d, 0xd4, 0xbf] };
  const pngUrl = (bytes) => URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  async function swImages(file) {
    const { readStreams } = await import("../ws/sldprt.js");
    const sx = await readStreams(await file.arrayBuffer());
    const sheets = Object.keys(sx).filter((k) => /^Images\/Sheet_\d+$/.test(k)).sort((a, b) => +a.split("_")[1] - +b.split("_")[1]);
    let names = [];
    if (sx["SheetPreviews/SheetNames"]) { const t = new TextDecoder("utf-16le").decode(sx["SheetPreviews/SheetNames"].slice(1)); names = t.split(/[\u0000-\u001f�﻿ۿ￿]+/).map((x) => x.trim()).filter((x) => /^[\w .()#-]{1,40}$/.test(x)); }
    const out = sheets.map((k, i) => ({ name: names[i] || `Sheet ${i + 1}`, url: pngUrl(sx[k]) }));
    if (!out.length && sx.PreviewPNG) out.push({ name: "Preview", url: pngUrl(sx.PreviewPNG) });
    if (!out.length) throw new Error(`${file.name}: no sheet or preview picture saved in the file`);
    return out;
  }
  const loadImg = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("not an image the browser can read")); i.src = url; });
  function lineArt(img, crop, { flip = false, color = CLASS_COLOR.ic, dropGrey = true, width = 1100, stroke = 0.0029 } = {}) {
    const [x0, y0, w0, h0] = crop || [0, 0, img.naturalWidth, img.naturalHeight];
    const cv = document.createElement("canvas"); cv.width = w0; cv.height = h0; const g = cv.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, w0, h0); g.drawImage(img, x0, y0, w0, h0, 0, 0, w0, h0);
    const d = g.getImageData(0, 0, w0, h0).data, n = w0 * h0, dark = new Float32Array(n), core = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const r = d[4 * i], gg = d[4 * i + 1], b = d[4 * i + 2], L = 0.299 * r + 0.587 * gg + 0.114 * b, m = Math.min(r, gg, b);
      dark[i] = 255 - Math.min(L, m + 60); core[i] = (Math.max(r, gg, b) - m > 60 ? m < 200 : L < 90) ? 1 : 0; }   // coloured lines count as lines
    const a = new Float32Array(n);
    for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) { const i = y * w0 + x; let keep = !dropGrey;
      if (!keep) for (let dy = -1; dy <= 1 && !keep; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h0 && xx >= 0 && xx < w0 && core[yy * w0 + xx]) { keep = true; break; } }
      a[i] = keep ? dark[i] : 0; }
    // line weight in the source: area / (boundary edges / 2)
    let area = 0, edges = 0, X0 = w0, X1 = -1, Y0 = h0, Y1 = -1;
    for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) { const i = y * w0 + x; if (a[i] < 20) continue;
      if (x < X0) X0 = x; if (x > X1) X1 = x; if (y < Y0) Y0 = y; if (y > Y1) Y1 = y;
      if (a[i] > 128) { area++; edges += (x === 0 || a[i - 1] <= 128) + (x === w0 - 1 || a[i + 1] <= 128) + (y === 0 || a[i - w0] <= 128) + (y === h0 - 1 || a[i + w0] <= 128); } }
    if (X1 < 0) throw new Error("no lines found in the selected area");
    const m = 6; X0 = Math.max(0, X0 - m); Y0 = Math.max(0, Y0 - m); X1 = Math.min(w0 - 1, X1 + m); Y1 = Math.min(h0 - 1, Y1 + m);
    const cw = X1 - X0 + 1, ch = Y1 - Y0 + 1, k = width / cw, W = width, H = Math.round(ch * k);
    const src = document.createElement("canvas"); src.width = cw; src.height = ch; const sg = src.getContext("2d"), sd = sg.createImageData(cw, ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const o = 4 * (y * cw + x); sd.data[o] = sd.data[o + 1] = sd.data[o + 2] = 0; sd.data[o + 3] = a[(y + Y0) * w0 + x + X0]; }
    sg.putImageData(sd, 0, 0);
    const out = document.createElement("canvas"); out.width = W; out.height = H; const og = out.getContext("2d", { willReadFrequently: true });
    og.imageSmoothingQuality = "high"; if (flip) { og.translate(W, 0); og.scale(-1, 1); } og.drawImage(src, 0, 0, W, H); og.setTransform(1, 0, 0, 1, 0, 0);
    const od = og.getImageData(0, 0, W, H), A = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) A[i] = od.data[4 * i + 3];
    // thicken to the target weight: separable max filter of radius r at the output size
    const have = (edges ? (2 * area) / edges : 1) * k, r = Math.max(0, Math.round((stroke * W - have) / 2));
    let B = A;
    if (r > 0) { const T = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let j = Math.max(0, x - r); j <= Math.min(W - 1, x + r); j++) v = Math.max(v, A[y * W + j]); T[y * W + x] = v; }
      B = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let j = Math.max(0, y - r); j <= Math.min(H - 1, y + r); j++) v = Math.max(v, T[j * W + x]); B[y * W + x] = v; } }
    for (let i = 0; i < W * H; i++) { od.data[4 * i] = color[0]; od.data[4 * i + 1] = color[1]; od.data[4 * i + 2] = color[2]; od.data[4 * i + 3] = Math.min(255, B[i] * 1.15); }
    og.putImageData(od, 0, 0);
    return out.toDataURL("image/png");
  }
  /* The picture editor: choose a sheet, drag a box round the car, flip it, keep it as it is or make it garage line art. */
  function pictureEditor(f, c) {
    const ed = f.editor, img = ed.img, box = el("div", { class: "picedit" });
    const cv = el("canvas", { class: "picsrc", width: img.naturalWidth, height: img.naturalHeight, title: "Drag a box round the car to crop to it" });
    const g = cv.getContext("2d");
    const draw = () => { g.clearRect(0, 0, cv.width, cv.height); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0);
      if (ed.crop) { const [x, y, w, h] = ed.crop; g.fillStyle = "rgba(0,14,47,.45)"; g.fillRect(0, 0, cv.width, y); g.fillRect(0, y + h, cv.width, cv.height - y - h); g.fillRect(0, y, x, h); g.fillRect(x + w, y, cv.width - x - w, h);
        g.strokeStyle = "#ee6921"; g.lineWidth = Math.max(2, cv.width / 400); g.strokeRect(x, y, w, h); } };
    let start = null; const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.addEventListener("pointerdown", (e) => { start = pt(e); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", (e) => { if (!start) return; const [x, y] = pt(e); ed.crop = [Math.min(x, start[0]), Math.min(y, start[1]), Math.abs(x - start[0]), Math.abs(y - start[1])].map(Math.round); draw(); });
    cv.addEventListener("pointerup", () => { start = null; if (ed.crop && (ed.crop[2] < 8 || ed.crop[3] < 8)) ed.crop = null; draw(); preview(); });
    const prev = el("img", { class: "carpic big", alt: "Preview" }), note = el("div", { class: "muted small" });
    const opts = () => ({ flip: ed.flip, color: CLASS_COLOR[c.base] || CLASS_COLOR.ic, dropGrey: ed.dropGrey });
    const result = () => { if (ed.style === "lines") return lineArt(img, ed.crop, opts());
      const [x, y, w, h] = ed.crop || [0, 0, img.naturalWidth, img.naturalHeight], k = Math.min(1, 1200 / w, 800 / h), o = document.createElement("canvas"); o.width = Math.round(w * k); o.height = Math.round(h * k);
      const og = o.getContext("2d"); if (ed.flip) { og.translate(o.width, 0); og.scale(-1, 1); } og.drawImage(img, x, y, w, h, 0, 0, o.width, o.height); return o.toDataURL("image/png"); };
    const preview = () => { try { prev.src = result(); note.textContent = ""; } catch (er) { note.textContent = er.message || String(er); } };
    const chk = (label, key, title) => el("label", { class: "chk", title }, el("input", { type: "checkbox", checked: !!ed[key], onchange: (e) => { ed[key] = e.target.checked; preview(); } }), " ", label);
    box.append(
      ed.sheets && ed.sheets.length > 1 ? el("div", { class: "seg fin-tabs" }, ed.sheets.map((sh, i) => el("button", { type: "button", class: ed.sheet === i ? "on" : "", onclick: async () => { ed.sheet = i; ed.img = await loadImg(sh.url); ed.crop = null; render(); } }, sh.name))) : null,
      el("div", { class: "picrow" }, el("div", { class: "picopt" }, el("h4", { class: "kicker" }, `${ed.name}: drag a box round the car`), cv),
        el("div", { class: "picopt" }, el("h4", { class: "kicker" }, "As it will show"), el("div", { class: "picprev" }, prev), note)),
      el("div", { class: "acts" },
        el("label", { class: "chk" }, el("input", { type: "radio", name: "pstyle", checked: ed.style === "lines", onchange: () => { ed.style = "lines"; preview(); } }), " Garage line drawing (class colour, clear background)"),
        el("label", { class: "chk" }, el("input", { type: "radio", name: "pstyle", checked: ed.style !== "lines", onchange: () => { ed.style = "as-is"; preview(); } }), " As it is"),
        chk("Flip (nose to the left)", "flip", "The Garage shows every car facing left"),
        chk("Drop grey dimension lines", "dropGrey", "Keeps only the black lines of the drawing")),
      el("div", { class: "acts" },
        el("button", { class: "btn primary small", type: "button", onclick: async () => { const data = result(); st.form = null; await saveCarField(f.team, c, "image", { kind: "upload", data, name: ed.name }, `${ed.name} is now ${c.name}'s picture.`); } }, "Use this picture"),
        el("button", { class: "btn ghost-light small", type: "button", onclick: () => { delete f.editor; render(); } }, "Back")));
    draw(); preview();
    return box;
  }
  async function openPictureFile(f, file) {
    let sheets = null, url;
    if (/\.(slddrw|sldasm|sldprt)$/i.test(file.name)) { st.msg = `Reading ${file.name} (${(file.size / 1e6).toFixed(0)} MB)…`; render(); sheets = await swImages(file); url = sheets[0].url; st.msg = ""; }
    else if (/svg/.test(file.type) || /\.svg$/i.test(file.name)) url = await readPicture(file);
    else url = URL.createObjectURL(file);
    const img = await loadImg(url), drawing = !!sheets || /\.(png|gif)$/i.test(file.name);
    f.editor = { name: file.name, img, sheets, sheet: 0, crop: null, flip: false, dropGrey: true, style: drawing ? "lines" : "as-is" };
    render();
  }
  function pictureForm() {
    const f = st.form, p = st.packs[f.team], c = p && p.cars.find((x) => x.id === f.car); if (!c) { st.form = null; return null; }
    const accent = (p.team.colors && p.team.colors.accent) || null, wf = wireframe(c, accent, false);
    const file = el("input", { type: "file", accept: "image/*,.svg,.slddrw,.sldasm,.sldprt", hidden: true, onchange: async (e) => { const x = e.target.files[0]; e.target.value = ""; if (!x) return;
      try { await openPictureFile(f, x); } catch (er) { st.msg = "Picture not used: " + (er.message || er); render(); } } });
    if (f.editor) return el("section", { class: "panel bp form" }, ...frame(), el("span", { class: "kicker" }, "Picture"), el("h2", {}, `${c.name}: the car's picture`), pictureEditor(f, c));
    const box = el("section", { class: "panel bp form" }, ...frame(), el("span", { class: "kicker" }, "Picture"), el("h2", {}, `${c.name}: the car's picture`),
      el("p", {}, "Upload a wireframe, render or photo of the real car (PNG, JPG, SVG), or a SolidWorks drawing (.SLDDRW: pick the sheet) or assembly (its saved preview). Crop it, flip it to face left and turn it into the Garage's line style before saving. Or use a wireframe drawn from the model: the frame tubes, suspension links, wheels, body and wings of the ", BASES[c.base],
        ", moved to this car's wheelbase, track and tire size, with any frame or hard points attached to it. The picture is kept with the car and goes with it when the pack is exported or published."),
      el("div", { class: "picrow" },
        el("div", { class: "picopt" }, el("h4", { class: "kicker" }, "Drawn from the model"), wf || el("div", { class: "muted" }, "The base model is still loading…"),
          el("button", { class: "btn primary small", disabled: !wf, onclick: async () => { st.form = null; await saveCarField(f.team, c, "image", { kind: "wireframe" }, `${c.name} now shows its model wireframe (it follows the car's specs when they change).`); } }, "Use this wireframe"),
          wf ? el("button", { class: "btn ghost-light small", onclick: () => { const t = new XMLSerializer().serializeToString(wf); download(`${slug(c.name)}-wireframe.svg`, `<?xml version="1.0"?>\n` + (t.includes("xmlns=") ? t : t.replace("<svg", `<svg xmlns="http://www.w3.org/2000/svg"`)).replace("</style>", `</style><rect x="-1e5" y="-1e5" width="2e5" height="2e5" style="fill:#000e2f"/>`), "image/svg+xml"); } }, "Download SVG") : null),
        el("div", { class: "picopt" }, el("h4", { class: "kicker" }, "Your own"), c.image && c.image.kind === "upload" ? el("img", { class: "carpic big", src: c.image.data || c.image.src, alt: c.name }) : el("div", { class: "muted small" }, "No picture uploaded."),
          el("label", { class: "btn primary small" }, "Upload a picture", file))),
      el("div", { class: "acts" }, c.image ? el("button", { class: "btn ghost-light small", onclick: async () => { st.form = null; await saveCarField(f.team, c, "image", null, `${c.name}'s picture removed.`); } }, "Back to the plain outline") : null,
        el("button", { class: "btn ghost-light", onclick: () => { st.form = null; render(); } }, "Close")));
    return box;
  }

  // ---------------------------------------------------------------- final results: what the car scored at a competition, penalties included
  let MI = null, miP = null;
  const mich = () => miP || (miP = getJSON("assets/data/competition/michigan2026.json").then((d) => (MI = d), () => null));
  const FIN_EVENTS = ["acceleration", "skidpad", "autocross", "endurance"], FIN_STATIC = ["cost", "presentation", "design"];
  const parseLaps = (txt) => String(txt || "").split(/[\s,;]+/).filter(Boolean).map((x) => { const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(x); return m ? +m[1] * 60 + +m[2] : +x; }).filter((x) => isFinite(x) && x > 0);
  function scoreFinal(w) {
    const E = w.events || {}, val = (e, k) => (E[e] && E[e][k] != null && E[e][k] !== "" ? +E[e][k] : null);
    const times = {}, tmin = {}, given = {}, other = {};
    for (const e of FIN_EVENTS) { times[e] = val(e, "time_s"); tmin[e] = val(e, "tmin_s"); if (val(e, "points") != null && (times[e] == null || tmin[e] == null)) given[e] = val(e, "points"); }
    if (val("efficiency", "points") != null) other.efficiency = val("efficiency", "points");
    for (const e of FIN_STATIC) if (w.statics && w.statics[e] != null && w.statics[e] !== "") other[e] = +w.statics[e];
    const r = PEN.apply(times, w.penalties || [], tmin, other, given);
    /* The officials' points, when typed, are the score (they already include the penalties); the points the rules give
       from the times stay in r.computed, shown next to them when the two differ. Clear the points to see what a
       penalty would have cost. */
    r.computed = Object.assign({}, r.points); r.official = {};
    for (const e of FIN_EVENTS) { const o = val(e, "points"); if (o == null || (w.penalties || []).some((q) => q.event === e && /^dn[fa]$/.test(q.kind))) continue; r.official[e] = true; r.points[e] = o; }
    r.total = Object.values(r.points).reduce((a, b) => a + (b || 0), 0) - ((r.deducted && r.deducted.overall) || 0);
    return r;
  }
  function placeIn(w, base, team, total) {
    if (!MI || !MI[base] || !/michigan/i.test(w.comp || "") || !/2026/.test(w.comp || "")) return null;
    // this team's own row in the field: the most specific word of its school or name (not "University", "College"…)
    const word = `${team.school || ""} ${team.name || ""}`.split(/[^A-Za-z]+/).filter((x) => x.length > 4 && !/^(univ|university|college|institute|technology|state|formula|racing|motorsports?)$/i.test(x)).sort((a, b) => b.length - a.length)[0];
    const me = word ? new RegExp(`\\b${word}\\b`, "i") : /^$/;
    const others = MI[base].teams.filter((t) => !me.test(t.team));
    return { place: 1 + others.filter((t) => (t.total || 0) > total).length, field: others.length + 1 };
  }
  function finalStrip(p, c) {
    const L = c.final || []; if (!L.length) return null;
    const f = L[L.length - 1];
    return el("div", { class: "final", title: "Final results kept with this car. Open Final results to see or edit them." },
      el("span", { class: "k" }, "Final"), el("span", {}, f.comp || "Competition"),
      f.place ? el("b", {}, ord(f.place) + (f.field ? `/${f.field}` : "")) : null,
      f.total != null ? el("b", {}, f.total.toFixed(1) + " pts") : null,
      (f.penalties || []).length ? el("span", { class: "pen" }, `${f.penalties.length} penalt${f.penalties.length === 1 ? "y" : "ies"}`) : null,
      L.length > 1 ? el("span", { class: "muted" }, `+${L.length - 1} more`) : null,
      f.measured ? measLine(f.measured, c.base) : null);
  }
  function measLine(m, base) {
    const kg = m.mass_kg != null && m.mass_kg !== "" ? +m.mass_kg : null;
    const bits = [m.cost_usd != null && m.cost_usd !== "" ? "$" + Math.round(+m.cost_usd).toLocaleString("en-US") : null, kg != null ? `${kg.toFixed(1)} kg (${Math.round(kg / 0.45359237)} lb)` : null,
      base !== "ev" && m.cylinders ? `${m.cylinders} cyl` : null, base !== "ev" && m.displacement_cc ? `${m.displacement_cc} cc` : null,
      base === "ev" && m.motors ? `${m.motors} motor${+m.motors === 1 ? "" : "s"}` : null, base === "ev" && m.ts_voltage ? `${m.ts_voltage} V` : null].filter(Boolean);
    return bits.length ? el("span", { class: "meas", title: "Measured at the competition (recorded, not used by the simulation)" }, bits.join(" · ")) : null;
  }
  function measFields(w, base) {
    const m = w.measured = w.measured || {};
    const num = (key, attrs = {}) => el("input", Object.assign({ type: "number", step: "any", min: 0, value: m[key] ?? "", oninput: (e) => { m[key] = e.target.value === "" ? null : +e.target.value; sync(key); } }, attrs));
    const kg = num("mass_kg"), lb = el("input", { type: "number", step: "any", min: 0, value: m.mass_kg != null && m.mass_kg !== "" ? +(m.mass_kg / 0.45359237).toFixed(1) : "",
      oninput: (e) => { m.mass_kg = e.target.value === "" ? null : +(+e.target.value * 0.45359237).toFixed(2); kg.value = m.mass_kg ?? ""; } });
    const sync = (key) => { if (key === "mass_kg") lb.value = m.mass_kg != null ? +(m.mass_kg / 0.45359237).toFixed(1) : ""; };
    return el("div", { class: "fgrid specs" }, el("label", { title: "The car's total cost from its cost report" }, "Car cost [$]", num("cost_usd", { step: 1 })), el("label", {}, "Weight at tech, no driver [kg]", kg), el("label", {}, "… or in lb", lb),
      ...(base === "ev" ? [el("label", {}, "Number of motors", num("motors", { step: 1 })), el("label", {}, "Tractive system voltage [V]", num("ts_voltage"))] : [el("label", {}, "Engine cylinders", num("cylinders", { step: 1 })), el("label", {}, "Engine displacement [cc]", num("displacement_cc", { step: 1 }))]));
  }
  function finalForm() {
    const f = st.form, p = st.packs[f.team], c = p && p.cars.find((x) => x.id === f.car); if (!c) { st.form = null; return null; }
    if (!MI) mich().then(() => S.page === "garage" && st.form === f && render());
    const list = c.final || [];
    if (f.idx === undefined) f.idx = list.length ? list.length - 1 : null;
    if (!f.work) f.work = f.idx != null ? JSON.parse(JSON.stringify(list[f.idx])) : { comp: `FSAE Michigan ${c.year || new Date().getFullYear()}`, date: "", events: {}, statics: {}, penalties: [], laps: [], notes: "" };
    const w = f.work; w.events = w.events || {}; w.statics = w.statics || {}; w.penalties = w.penalties || [];
    const sum = el("div", { class: "fin-sum" });
    const recompute = () => {
      const r = scoreFinal(w), pl = placeIn(w, c.base, p.team, r.total), laps = parseLaps(w.lapsText != null ? w.lapsText : (w.laps || []).join(", "));
      const cell = (e) => { const t = r.times[e], a = r.added[e], q = w.penalties.find((x) => x.event === e && /^dn[fa]$/.test(x.kind));
        if (q) return q.kind === "dna" ? "DNA" : "DNF" + (PEN.dnfNote(q) ? ` (${PEN.dnfNote(q)})` : "");
        return t === undefined ? "—" : t === null ? "DNF" : (e === "endurance" ? mmss(t) : t.toFixed(3) + " s") + (a ? ` (+${fmt(a, 3)} s)` : ""); };
      sum.replaceChildren(el("div", { class: "kpis" },
        el("div", { class: "kpi" }, el("div", { class: "k" }, "Total"), el("div", { class: "v" }, r.total.toFixed(1)), el("div", { class: "d" }, Object.keys(r.deducted).length ? `after ${Object.values(r.deducted).reduce((a, b) => a + b, 0).toFixed(1)} penalty pts` : "points")),
        el("div", { class: "kpi" }, el("div", { class: "k" }, "Place"), el("div", { class: "v" }, pl ? ord(pl.place) : w.place ? ord(+w.place) : "—"), el("div", { class: "d" }, pl ? `of ${pl.field} (Michigan 2026 ${c.base.toUpperCase()} field)` : w.field ? `of ${w.field}` : "type it below")),
        laps.length ? el("div", { class: "kpi" }, el("div", { class: "k" }, "Endurance laps"), el("div", { class: "v" }, String(laps.length)), el("div", { class: "d" }, `fastest ${fmt(Math.min(...laps), 5)} s · sum ${mmss(laps.reduce((a, b) => a + b, 0))}`)) : null),
        el("div", { class: "sub" }, FIN_EVENTS.map((e) => `${EVENT_NAMES[e]}: ${cell(e)} → ${r.points[e] != null ? r.points[e].toFixed(1) : "—"} pts` +
          (r.official[e] && r.computed[e] != null && Math.abs(r.computed[e] - r.points[e]) > 0.5 ? ` (official; the times give ${r.computed[e].toFixed(1)})` : "")).join(" · ")),
        FIN_EVENTS.some((e) => w.penalties.some((q) => q.event === e && PEN.KINDS[q.kind] && PEN.KINDS[q.kind][1]) && !(w.events[e] && w.events[e].tmin_s)) ? el("div", { class: "muted small" }, "A time penalty changes the points only when the event's best time is filled in (it sets the scoring).") : null);
      return { r, pl, laps };
    };
    const inp = (obj, key, attrs = {}) => el("input", Object.assign({ type: "number", step: "any", min: 0, value: obj[key] ?? "", oninput: (e) => { obj[key] = e.target.value === "" ? null : +e.target.value; recompute(); } }, attrs));
    const evRow = (e) => { const d = w.events[e] = w.events[e] || {};
      return el("div", { class: "fin-ev" }, el("b", {}, EVENT_NAMES[e]), el("label", {}, "Raw time [s]", inp(d, "time_s")), el("label", {}, "Best time at the event [s]", inp(d, "tmin_s")),
        el("label", { title: "The officials' points: when typed they are the score. Leave blank to score from the times and penalties." }, "Official points", inp(d, "points"))); };
    const useMich = async () => { await mich(); const C = MI && MI[c.base]; if (!C) return alert("The Michigan 2026 results could not be loaded.");
      for (const e of FIN_EVENTS) { w.events[e] = w.events[e] || {}; w.events[e].tmin_s = C.events[e].tmin_s; }
      if (p.team.id === "uconn") { for (const e of FIN_EVENTS) if (w.events[e].time_s == null) w.events[e].time_s = C.events[e].uconn_s;
        const uc = C.teams.find((t) => /Connecticut/.test(t.team)); if (uc) { for (const e of FIN_STATIC) if (w.statics[e] == null) w.statics[e] = uc[e]; w.events.efficiency = w.events.efficiency || {}; if (w.events.efficiency.points == null) w.events.efficiency.points = uc.efficiency; } }
      w.comp = w.comp || "FSAE Michigan 2026"; render(); };
    const save = async () => {
      const { r, pl, laps } = recompute(), out = JSON.parse(JSON.stringify(w)); delete out.lapsText;
      if (out.measured) { for (const k of Object.keys(out.measured)) if (out.measured[k] == null || out.measured[k] === "" || (c.base === "ev" ? MEAS_IC : MEAS_EV).includes(k)) delete out.measured[k]; if (!Object.keys(out.measured).length) delete out.measured; }
      if (out.number == null || out.number === "") delete out.number;
      Object.assign(out, { laps, total: +r.total.toFixed(2), result: { times: r.times, points: Object.fromEntries(Object.entries(r.points).map(([k, v]) => [k, +(+v).toFixed(3)])) }, saved: new Date().toISOString().slice(0, 10) });
      if (pl) Object.assign(out, pl); else { out.place = w.place ? +w.place : null; out.field = w.field ? +w.field : null; }
      const L = JSON.parse(JSON.stringify(c.final || [])); if (f.idx != null) L[f.idx] = out; else L.push(out);
      st.form = null;
      const saved = await saveCarField(f.team, c, "final", L, `Final results for ${c.name} saved: ${out.comp}, ${out.total.toFixed(1)} pts` + (out.place ? `, ${ord(out.place)}` : "") + ((out.penalties || []).length ? `, ${out.penalties.length} penalt${out.penalties.length === 1 ? "y" : "ies"} included.` : "."));
      if (isRecord(saved)) {                                 // a record's card times and points are its competition results
        saved.events = Object.fromEntries(FIN_EVENTS.concat("efficiency").filter((e) => r.points[e] != null).map((e) => [e, { time_s: r.times[e] ?? null, points: +r.points[e].toFixed(3) }]));
        await saveLocal(localPack(f.team)); await load(true); render(); }
    };
    const pick = list.length ? el("div", { class: "seg fin-tabs" }, list.map((x, i) => el("button", { type: "button", class: f.idx === i ? "on" : "", onclick: () => { st.form = { kind: "final", team: f.team, car: f.car, idx: i }; render(); } }, x.comp || `Result ${i + 1}`)),
      el("button", { type: "button", class: f.idx == null ? "on" : "", onclick: () => { st.form = { kind: "final", team: f.team, car: f.car, idx: null }; render(); } }, "+ New competition")) : null;
    const text = (key, ph, attrs = {}) => el("input", Object.assign({ value: w[key] ?? "", placeholder: ph, oninput: (e) => { w[key] = e.target.value; recompute(); } }, attrs));
    const box = el("section", { class: "panel bp form fin" }, ...frame(), el("span", { class: "kicker" }, "Final results"), el("h2", {}, `${c.name} at competition`),
      el("p", {}, "What the car actually did, kept with the car: raw times off the timing sheet, the penalties the officials gave (they add to the times, or take points), static scores, endurance laps and what the team remembers. With the event's best time filled in, the points are scored the FSAE way, so the penalties show in the final score."),
      pick,
      el("div", { class: "fgrid" }, el("label", {}, "Competition", text("comp", "e.g. FSAE Michigan 2026", { list: "fin-comps" }), el("datalist", { id: "fin-comps" }, el("option", { value: "FSAE Michigan 2026" }), el("option", { value: "FSAE Michigan 2027" }), el("option", { value: "FSAE California" }), el("option", { value: "Formula Student Germany" }))),
        el("label", {}, "Date", text("date", "", { type: "date" })), el("label", {}, "Car number", inp(w, "number", { step: 1, min: 0 })), el("label", {}, "Place (if not Michigan 2026)", inp(w, "place", { step: 1, min: 1 })), el("label", {}, "Teams in the class", inp(w, "field", { step: 1, min: 1 }))),
      el("div", { class: "acts" }, el("button", { class: "btn ghost-light small", type: "button", onclick: useMich, title: p.team.id === "uconn" ? "Fills the best times, and the CT-17's times and static scores where blank" : "Fills the best time of each event" }, `Use Michigan 2026 best times (${c.base.toUpperCase()})`)),
      el("h4", { class: "kicker" }, "Dynamic events"), ...FIN_EVENTS.map(evRow),
      el("div", { class: "fgrid specs" }, el("label", {}, "Efficiency points", inp(w.events.efficiency = w.events.efficiency || {}, "points")), ...FIN_STATIC.map((e) => el("label", {}, `${e[0].toUpperCase() + e.slice(1)} points`, inp(w.statics, e)))),
      el("h4", { class: "kicker" }, "Measured at the competition"),
      el("p", { class: "muted small" }, "Recorded with the results, not used by the simulation. A past car with no mass spec of its own shows this weight."),
      measFields(w, c.base),
      el("h4", { class: "kicker" }, "Penalties"), PEN.editor(w.penalties, recompute),
      el("h4", { class: "kicker" }, "Endurance laps"),
      el("textarea", { rows: 2, placeholder: "Lap times, one per line or comma separated (63.2 or 1:03.2)", oninput: (e) => { w.lapsText = e.target.value; recompute(); } }, w.lapsText != null ? w.lapsText : (w.laps || []).join(", ")),
      el("h4", { class: "kicker" }, "Notes for the record"),
      el("textarea", { rows: 3, placeholder: "What happened, what we learnt, who drove", oninput: (e) => { w.notes = e.target.value; } }, w.notes || ""),
      sum,
      el("div", { class: "acts" }, el("button", { class: "btn primary", type: "button", onclick: () => save().catch((e) => alert(e.message || e)) }, "Save with the car"),
        f.idx != null ? el("button", { class: "btn ghost-light", type: "button", onclick: async () => { if (!confirm(`Delete the ${list[f.idx].comp || "selected"} results from ${c.name}?`)) return; const L = list.filter((_, i) => i !== f.idx); st.form = null; await saveCarField(f.team, c, "final", L.length ? L : null, "Results deleted."); } }, "Delete these results") : null,
        el("button", { class: "btn ghost-light", type: "button", onclick: () => { st.form = null; render(); } }, "Cancel")));
    recompute();
    return box;
  }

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
    const num = carNumber(c), ms = massShown(c);
    return el("div", { class: "carcard" + (isCur ? " cur" : "") + (picked ? " picked" : "") + (num ? " has-num" : "") },
      num ? el("div", { class: "carnum " + (c.base === "ev" ? "ev" : "ic"), title: `Car number at ${num.comp || "competition"}` }, el("span", {}, "No."), String(num.n)) : null,
      el("div", { class: "tags" }, el("span", { class: "tag " + c.base }, c.base === "ev" ? "Electric" : "Combustion"), el("span", { class: "tag na" }, STATUS[c.status] || "Design"),
        isRecord(c) ? el("span", { class: "tag na", title: "A record: its own specs and competition results, not run on the CT-17 model" }, "Record") : null,
        c._local ? el("span", { class: "tag na", title: "Only in this browser until it is exported or published" }, "Local") : null),
      el("h3", {}, c.name), el("div", { class: "muted small" }, [c.year, c.by ? `by ${c.by}` : null].filter(Boolean).join(" · ")),
      carPicture(c, accent),
      el("dl", {}, el("div", {}, el("dt", {}, "Autocross"), el("dd", {}, fmtT(ev, "autocross"))), el("div", {}, el("dt", {}, "Accel"), el("dd", {}, fmtT(ev, "acceleration"))),
        el("div", {}, el("dt", { title: ms.from ? `Weighed at ${ms.from} (no spec of its own)` : null }, ms.from ? "Mass, weighed" : "Mass, no driver"), el("dd", {}, fmtSpec(ms.v, 1) + " kg")),
        el("div", {}, el("dt", { title: isRecord(c) && ev ? "Points the car scored in the dynamic events (efficiency included); the total with the statics is in Final" : null }, isRecord(c) && !ev ? "Comp. points" : "Dyn. points"), el("dd", {}, ev ? pts(ev).toFixed(0) : isRecord(c) ? "—" : "run it"))),
      finalStrip(p, c),
      c.files && c.files.length ? el("div", { class: "files" }, c.files.map((f) => el("button", { class: "file", title: `Download ${f.name}`, onclick: () => getAttachment(f) }, f.kind.toUpperCase(), " ", f.name))) : null,
      el("div", { class: "acts" },
        el("button", { class: "btn primary small", title: isRecord(c) ? "Put this car's specs on the CT-17 model and simulate it (the record is kept as it is)" : "", onclick: () => open(p.team, c) }, isRecord(c) ? "Simulate" : "Open"),
        el("button", { class: "btn ghost-light small", "aria-pressed": picked, onclick: () => { st.pick = picked ? st.pick.filter((k) => k !== key) : st.pick.concat(key).slice(-4); render(); } }, picked ? "✓ Compare" : "Compare"),
        !c._teamDesign ? el("label", { class: "btn ghost-light small", title: "Attach CAD, hard points (OptimumK CSV), frame tubes, dyno CSV, .tir or YAML" }, "Attach", el("input", { type: "file", hidden: true, onchange: (e) => { const f = e.target.files[0]; if (f) attach(p.team.id, c, f).catch((er) => alert(er.message || er)); } })) : null,
        isCur && !c._teamDesign && S.data[c.base] && same(c.overrides || {}, S.applied[c.base]) && same(S.overrides[c.base], S.applied[c.base]) && Object.keys(S.applied[c.base]).length && !c.events
          ? el("button", { class: "btn ghost-light small", title: "Keep the times and points of the run you just made with this car", onclick: () => saveResults(p.team.id, c) }, "Save results") : null,
        !c._teamDesign ? el("button", { class: "btn ghost-light small", title: "Type in the times, points and penalties this car scored at a competition, kept with the car", onclick: () => { st.form = { kind: "final", team: p.team.id, car: c.id }; render(); scrollTo({ top: 0, behavior: "smooth" }); } }, "Final results") : null,
        !c._teamDesign ? el("button", { class: "btn ghost-light small", title: "Upload a picture or wireframe of the car, or draw one from its model geometry", onclick: () => { st.form = { kind: "picture", team: p.team.id, car: c.id }; render(); scrollTo({ top: 0, behavior: "smooth" }); } }, "Picture") : null,
        c._local && !c._teamDesign ? el("button", { class: "btn ghost-light small", onclick: () => { st.form = { kind: "car", team: p.team.id, edit: c }; render(); scrollTo({ top: 0, behavior: "smooth" }); } }, "Edit") : null,
        !c._teamDesign ? el("button", { class: "btn ghost-light small", "aria-pressed": !!st.notes[key], title: c.notes ? "Show this car's notes: where its numbers come from" : "No notes yet: add some", onclick: () => { if (st.notes[key]) delete st.notes[key]; else st.notes[key] = c.notes ? "open" : "edit"; render(); } }, c.notes ? "Notes" : "Notes (0)") : null,
        c._local ? el("button", { class: "btn ghost-light small", onclick: () => confirm(`Delete ${c.name} from this browser?`) && removeCar(p.team.id, c.id) }, "Delete") : null),
      st.notes[key] ? notesBox(p, c, key) : null);
  }

  // a car's notes, hidden until its Notes button is pressed; editable (kept in this browser, shared with Export pack)
  function notesBox(p, c, key) {
    if (st.notes[key] === "edit") {
      const ta = el("textarea", { rows: 5, placeholder: "Where this car's numbers come from, what is assumed, what is still missing" }, c.notes || "");
      return el("div", { class: "notes-box" },
        ta,
        el("div", { class: "acts" },
          el("button", { class: "btn primary small", onclick: async () => { const v = ta.value.trim(); st.notes[key] = "open"; if (!v) delete st.notes[key]; await saveCarField(p.team.id, c, "notes", v, `${c.name}'s notes saved in this browser (Export pack to share them).`); } }, "Save notes"),
          el("button", { class: "btn ghost-light small", onclick: () => { if (c.notes) st.notes[key] = "open"; else delete st.notes[key]; render(); } }, "Cancel")));
    }
    return el("div", { class: "notes-box" },
      el("p", { class: "note-line" }, c.notes),
      el("button", { class: "btn ghost-light small", onclick: () => { st.notes[key] = "edit"; render(); } }, "Edit notes"));
  }

  function compareTable() {
    if (!st.pick.length) return null;
    const cars = st.pick.map((k) => { const [t, id] = k.split("/"), p = st.packs[t]; const c = p && p.cars.find((x) => x.id === id); return c ? [p, c] : null; }).filter(Boolean);
    if (!cars.length) return null;
    const rows = [["Team", ...cars.map(([p]) => p.team.name)], ["Class", ...cars.map(([, c]) => c.base.toUpperCase())], ["Year", ...cars.map(([, c]) => c.year || "—")]];
    for (const e of ["acceleration", "skidpad", "autocross", "endurance"]) rows.push([EVENT_NAMES[e] + " [s]", ...cars.map(([, c]) => fmtT(eventsOf(c), e).replace(" s", ""))]);
    rows.push(["Dynamic points", ...cars.map(([, c]) => { const e = eventsOf(c); return e ? pts(e).toFixed(1) : "—"; })]);
    const fin = (c) => (c.final && c.final.length ? c.final[c.final.length - 1] : null);
    if (cars.some(([, c]) => fin(c))) {
      rows.push(["Final: competition", ...cars.map(([, c]) => (fin(c) ? fin(c).comp : "—"))]);
      rows.push(["Final: total points", ...cars.map(([, c]) => (fin(c) && fin(c).total != null ? fin(c).total.toFixed(1) : "—"))]);
      rows.push(["Final: place", ...cars.map(([, c]) => (fin(c) && fin(c).place ? ord(fin(c).place) + (fin(c).field ? ` of ${fin(c).field}` : "") : "—"))]);
      rows.push(["Final: penalties", ...cars.map(([, c]) => (fin(c) ? String((fin(c).penalties || []).length) : "—"))]);
      rows.push(["Car number", ...cars.map(([, c]) => (carNumber(c) ? String(carNumber(c).n) : "—"))]);
      for (const [k, [label, unit]] of Object.entries(MEAS)) if (cars.some(([, c]) => measured(c, k)))
        rows.push([`Measured: ${label}` + (unit ? ` [${unit}]` : ""), ...cars.map(([, c]) => (measured(c, k) ? String(measured(c, k).v) : "—"))]);
    }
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
    const keepVals = () => { const d = Object.fromEntries(new FormData(form)); return Object.assign({}, f, { vals: d, team: d.team }); };   // keeps f.pending (imported files)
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
      const pend = f.pending; st.form = null; await addCar(d.get("team"), car);
      if (pend) { const tid = d.get("team"), c0 = st.packs[tid].cars.find((x) => x.id === car.id) || car;
        for (const file of pend.files) { try { await attach(tid, c0, file); } catch (er) { console.warn("attach", file.name, er); } }
        if (pend.image) await saveCarField(tid, c0, "image", pend.image, ""); }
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
    const pend = f.pending, openFile = (file) => window.open(URL.createObjectURL(file), "_blank", "noopener");
    const pendBox = pend ? el("div", { class: "gmsg imp" },
      pend.image ? el("img", { class: "carpic", src: pend.image.data, alt: "Picture from the files" }) : null,
      el("div", {}, el("b", {}, "From the files: "), `${pend.files.length} file${pend.files.length === 1 ? "" : "s"} will be attached to this car`,
        pend.image ? ", with the picture shown." : ".", " Big CAD files stay in this browser; Publish shares the drawings and pictures (up to 10 MB each).",
        el("div", { class: "files" }, pend.files.map((x) => el("span", { class: "file" }, x.name, ` ${(x.size / 1e6).toFixed(1)} MB`))),
        pend.drawings && pend.drawings.length ? el("div", { class: "acts" }, pend.drawings.map((x) => el("button", { class: "btn ghost-light small", type: "button", onclick: () => openFile(x) }, "Open " + x.name))) : null,
        pend.drawings && pend.drawings.length ? el("div", { class: "muted small" }, "Read the wheelbase, track and other numbers off the drawing and type them below.") : null)) : null;
    box.append(el("span", { class: "kicker" }, ed ? "Edit a car" : pend ? "Import a car" : "Add a car"), el("h2", {}, ed ? `Edit ${ed.name}` : "Add a car to the catalog"), pendBox,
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
      el("label", { class: "btn ghost-light small", title: "A car from its files: a CAD zip, a SolidWorks assembly (.SLDASM), drawings (PDF) or pictures. The picture and part count are read from the assembly." }, "Import car files",
        el("input", { type: "file", multiple: true, hidden: true, accept: ".zip,.sldasm,.slddrw,.sldprt,.pdf,.png,.jpg,.jpeg,.webp,.svg,.step,.stp,.stl,.iges,.igs", onchange: (e) => { const fl = [...e.target.files]; e.target.value = ""; if (fl.length) importCar(fl).catch((er) => { st.msg = "Not imported: " + (er.message || er); render(); }); } })),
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
          t.id === "uconn" && !st.q && st.cls === "all" ? el("button", { class: "carcard empty", onclick: () => { st.form = { kind: "car", team: "uconn", base: "ic", status: "built", name: "CT-14 IC", year: 2023, record: true }; render(); } },
            el("b", {}, "Older UConn cars"), el("span", {}, "Add CT-14 and older as records: their own specs and results, the baseline untouched.")) : null,
          el("button", { class: "carcard empty", onclick: () => { st.form = { kind: "car", team: t.id }; render(); } }, el("b", {}, "+ Add a car"), el("span", {}, `to ${t.name}`))));
    });
    const form = !st.form ? null : st.form.kind === "final" ? finalForm() : st.form.kind === "picture" ? pictureForm() : teamForm();
    return [head, form, compareTable(), ...sections].filter(Boolean);
  }

  return { page, load, open, addCar, exportPack, importFile, state: st };
})();
