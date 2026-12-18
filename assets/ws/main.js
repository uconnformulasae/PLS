/* Engineering workspace: boots the store, commands, engine and docking shell.

   app (passed to every panel and command):
     store            document + view state (core/store.js)
     bundle()         the car's data bundle (schema, geometry, baseline result)
     workspace(id)    switch workspace          setCar(car)      switch car
     runSim()         run the lap sim in the browser with the current inputs
     log(text, lvl)   message to the Messages panel
     openPage(id)     show one of the site's pages (index.html) in the Subsystems workspace
     frame            the embedded pages' API while the Subsystems panel is open (index.html, lapsimEmbed)
*/
import { Store, prefs } from "./core/store.js";
import { commands, bindKeys } from "./core/commands.js";
import { Shell, workspaces } from "./core/layout.js";
import { getJSON, loadCar, loadMultibody, runFromResult, parseCSV } from "./core/data.js";
import { Engine } from "./core/engine.js";
import { el, $, fmt } from "./ui/dom.js";
import { registerCommands } from "./workspaces.js";
import { registerBuild } from "./build.js";
import { registerTopology } from "./topology3d.js";
import { registerPartDesign } from "./partdesign.js";
import "./panels.js";

const CARS = { ic: "CT-17 IC", ev: "CT-17 EV" };

const app = {
  prefs,
  store: new Store({
    car: prefs.get("car", "ic"), workspace: "design", selection: null,
    overrides: { ic: {}, ev: {} }, runs: [], event: "autocross", xKey: "s", cursor: null, graphs: [],
  }),
  bundles: {}, meta: {}, multibody: null, messages: [], busy: false, viewport: null, frame: null, fromFrame: false,

  bundle() { return this.bundles[this.store.s.car]?.bundle; },
  log(text, level = "info") {
    const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    this.messages.push({ t, text, level });
    this.store.emit("change", ["messages"]);
  },
  status(text, state = "") {
    $("#ws-status").textContent = text;
    $("#ws-dot").className = "dot " + state;
  },
  commandsChanged() { this.shell?.refreshRibbon(); },
  run(id) { return commands.run(id); },
  workspace(id) { if (id === "data") { location.href = "data.html"; return; }   // Data analysis is its own area now (data.html)
    if (id !== this.store.s.workspace || !this.shell.ws) { this.viewport = null; this.shell.activate(id); } },
  openPage(id) {
    prefs.put("page", id);
    if (this.store.s.workspace === "subsystems" && this.frame) this.frame.show(id);
    else this.workspace("subsystems");             // the panel opens on prefs "page"
  },

  defaultGraphs() {
    const r = this.store.s.runs.find((x) => x.car === this.store.s.car);
    const ch = r?.events[this.store.s.event]?.channels || {};
    return [["v"], ["ax", "ay"], ["roll_deg", "pitch_deg"], ["rpm"], ["gear"]].map((g) => g.filter((c) => c in ch)).filter((g) => g.length).slice(0, 5);
  },

  async setCar(car) {
    this.store.set({ car, selection: null });
    prefs.put("car", car);
    $("#ws-car").value = car;
    if (!this.bundles[car]) {
      this.status(`Loading ${CARS[car]}…`, "busy");
      try {
        this.bundles[car] = await loadCar(car, this.meta);
        this.store.s.runs.push(this.bundles[car].baseline);
        this.log(`${CARS[car]}: baseline loaded (${this.bundles[car].bundle.schema.inputs.length} inputs, built ${this.meta.built || "?"})`);
      } catch (e) {
        this.status("Could not load the car: " + e.message, "err");
        this.log(e.message, "err");
        return;
      }
    }
    if (!this.store.s.graphs.length) this.store.s.graphs = this.defaultGraphs();
    this.status(`${CARS[car]} · ${Object.keys(this.store.s.overrides[car]).length} changed input(s)`, "ok");
    this.store.set({ bundle: Date.now(), runs: this.store.s.runs });
  },

  async runSim() {
    if (this.busy) return;
    const s = this.store.s, car = s.car, ov = JSON.parse(JSON.stringify(s.overrides[car])), t0 = performance.now();
    this.busy = true; this.commandsChanged();
    this.status("Starting the simulation engine…", "busy");
    this.log(`Run started: ${CARS[car]}, ${Object.keys(ov).length} changed input(s)`);
    try {
      const res = await this.engine.call("run", [car, ov]);
      const n = s.runs.filter((r) => r.source === "sim" && r.car === car).length + 1;
      const run = runFromResult(res, car, "sim", `Run ${n}`);
      run.inputs = JSON.stringify(ov);
      s.runs.push(run);
      const dt = ((performance.now() - t0) / 1000).toFixed(1);
      const ev = res.events || {};
      this.log(`Run ${n} finished in ${dt} s: ` + Object.entries(ev).map(([k, v]) => `${k} ${fmt(v.time_s)} s`).join(", "), "ok");
      this.status(`Run ${n} done in ${dt} s`, "ok");
      this.store.set({ runs: s.runs });
      this.frame?.result(car, res, ov);
    } catch (e) {
      this.log("Run failed: " + e.message, "err");
      this.status("Run failed: " + e.message, "err");
    }
    this.busy = false; this.commandsChanged();
  },

  importLog() {
    const inp = el("input", { type: "file", accept: ".csv,.txt", multiple: true });
    inp.onchange = async () => {
      for (const f of inp.files) {
        try {
          const run = parseCSV(await f.text(), f.name);
          this.store.s.runs.push(run);
          this.log(`Imported ${f.name}: ${Object.keys(run.events.log.channels).length} channels, ${run.events.log.channels.t.length} samples`, "ok");
        } catch (e) { this.log(`${f.name}: ${e.message}`, "err"); }
      }
      this.store.set({ runs: this.store.s.runs });
    };
    inp.click();
  },

  mathChannel() {
    const s = this.store.s;
    const expr = prompt("Math channel, e.g.  lat_g = ay / 9.81   or   comb_g = sqrt(ax*ax + ay*ay) / 9.81");
    if (!expr || !expr.includes("=")) return;
    const [name, body] = expr.split("=").map((x) => x.trim());
    if (!/^[A-Za-z_]\w*$/.test(name)) return this.log("Math channel: the name must be a single word", "err");
    let made = 0;
    for (const r of s.runs) {
      for (const e of Object.values(r.events)) {
        const ch = e.channels, keys = Object.keys(ch).filter((k) => /^[A-Za-z_]\w*$/.test(k) && Array.isArray(ch[k]));
        let f;
        try { f = new Function(...keys, "const {sqrt,abs,sin,cos,tan,atan2,min,max,PI,pow,sign}=Math; return (" + body + ");"); } catch (err) { return this.log("Math channel: " + err.message, "err"); }
        const n = ch.s?.length || ch.t?.length || 0, out = new Array(n);
        try { for (let i = 0; i < n; i++) out[i] = f(...keys.map((k) => ch[k][i])); } catch { continue; }
        if (out.every((v) => typeof v === "number" && !Number.isNaN(v))) { ch[name] = out; made++; }
      }
    }
    this.log(made ? `Math channel ${name} = ${body} added to ${made} run event(s)` : `Math channel ${name}: no run has every channel it uses`, made ? "ok" : "warn");
    if (made) this.store.set({ runs: s.runs, graphs: [...s.graphs, [name]] });
  },

  massProps() {
    const inp = (k) => this.bundle()?.schema.inputs.find((i) => i.key === k);
    const ov = this.store.s.overrides[this.store.s.car];
    const val = (k) => (k in ov ? ov[k] : inp(k)?.value);
    const lines = (this.bundle()?.schema.inputs || []).filter((i) => i.section === "mass").map((i) => `${i.key.split(".").pop()} = ${fmt(val(i.key))} ${i.unit}`);
    this.log("Mass properties: " + (lines.join("; ") || "no mass section in this car"));
  },
};

/* ------------------------------------------------------------------ the site's pages, embedded
   index.html?embed=1 runs inside the Subsystems panel and reaches the workspace through window.lapsimHost: it edits
   the workspace's inputs (undoable), runs through app.runSim and calls the same engine. */
const clone = (o) => JSON.parse(JSON.stringify(o));
const putInPlace = (ovs, car, v) => { const o = ovs[car]; for (const k of Object.keys(o)) delete o[k]; Object.assign(o, clone(v)); };
window.lapsimHost = {
  overrides: () => app.store.s.overrides,
  call: (fn, args) => app.engine.call(fn, args),
  runSim: () => app.runSim(),
  status: (text, state) => app.status(text, state),
  edited(car, before, after, where) {
    // the page already changed the inputs in place; record the step so Undo / Redo can take it back
    app.fromFrame = true;
    try {
      app.store.exec({ label: `Edit on ${where}`, keys: ["overrides"], do: (s) => putInPlace(s.overrides, car, after), undo: (s) => putInPlace(s.overrides, car, before) });
    } finally { app.fromFrame = false; }
  },
  pageShown(id) { if (app.store.s.page !== id) { prefs.put("page", id); app.store.set({ page: id }); } },
  lastResult(car) {
    const r = [...app.store.s.runs].reverse().find((x) => x.car === car && x.source === "sim");
    return r ? { result: r.result, inputs: JSON.parse(r.inputs || "{}") } : null;
  },
  frameReady(api) { app.frame = api; app.store.set({ frame: Date.now(), page: api.page() }); },
};

/* ------------------------------------------------------------------ boot */
window.addEventListener("DOMContentLoaded", async () => {
  app.engine = new Engine((text, state) => { app.status(text, state); if (state === "err") app.log(text, "err"); });
  registerCommands(app);
  registerBuild(app);
  registerTopology(app);
  registerPartDesign(app);
  commands.setContext(app);
  bindKeys();
  app.shell = new Shell($("#ws"), app);
  app.store.on("change", (keys) => {
    app.shell.update(keys);
    if (app.frame && keys.includes("overrides") && !app.fromFrame) app.frame.refresh();
    if (app.frame && keys.includes("car")) app.frame.setCar(app.store.s.car);
    if (keys.includes("overrides") && !app.busy) {
      const n = Object.keys(app.store.s.overrides[app.store.s.car]).length;
      app.status(`${CARS[app.store.s.car]} · ${n} changed input(s)` + (n ? " · results need an update (Run)" : ""), n ? "" : "ok");
    }
  });
  app.store.on("history", (label) => app.log(label));

  // title bar: workspaces, car, palette
  const ORDER = ["design", "part", "build", "topology", "subsystems", "simulate"], rank = (w) => (ORDER.indexOf(w.id) + 1 || 99);
  $(".ws-switch").append(...workspaces.all().filter((w) => w.id !== "data").sort((a, b) => rank(a) - rank(b)).map((w) => el("button", { "data-ws": w.id, onclick: () => app.workspace(w.id) }, w.label)),
    el("a", { class: "ws-area", href: "data.html", title: "Data analysis: logged runs, laps, math channels, and the real car against the lap sim (its own page)" }, "Data ↗"),
    el("a", { class: "ws-area", href: "drawings.html", title: "Machining drawings of the parts you design here or import: every dimension and tolerance editable; PDF, DXF, SVG, PNG (its own page)" }, "Drawings ↗"));
  $("#ws-car").addEventListener("change", (e) => app.setCar(e.target.value));
  $("#ws-search").addEventListener("click", () => commands.run("app.palette"));

  try { app.meta = await getJSON("assets/data/meta.json"); } catch { app.meta = {}; }
  $("#ws-build").textContent = app.meta.built ? `Data built ${app.meta.built}` : "";
  await app.setCar(app.store.s.car);
  app.multibody = await loadMultibody(app.store.s.car, app.meta);
  const want = location.hash.slice(1);
  if (want === "data") { location.replace("data.html"); return; }
  const saved = prefs.get("workspace", "design");
  app.shell.activate(workspaces.get(want) ? want : saved === "data" ? "design" : saved);
  window.addEventListener("hashchange", () => { const w = location.hash.slice(1); if (workspaces.get(w)) app.workspace(w); });
  window.addEventListener("resize", () => app.shell.resizeAll());
  window.app = app;              // for debugging from the console
});
