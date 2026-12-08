/* Project schematic (ANSYS Workbench-style): the simulation as analysis systems, each a column of
   cells (model -> setup -> solution -> results) with a status, linked where one feeds another.
   Statuses come from the document: changed inputs make every downstream cell "needs update".
   A system that cannot run in the browser yet says where it runs (Python / HPC).

   SYSTEMS is the extension point: add a system here and give its cells an `open` action. */
import { el } from "../ui/dom.js";

const STATUS = {
  ok: { ico: "✓", label: "Up to date" },
  update: { ico: "⟳", label: "Needs update" },
  edit: { ico: "✎", label: "Changed" },
  off: { ico: "⧉", label: "Runs in Python (notebooks / HPC)" },
  none: { ico: "?", label: "Not available in this build" },
  page: { ico: "↗", label: "Runs in the browser on its page (Subsystems)" },
};

export function systems(app) {
  const s = app.store.s, n = Object.keys(s.overrides[s.car]).length;
  const simRun = s.runs.find((r) => r.car === s.car && r.source === "sim" && r.inputs === JSON.stringify(s.overrides[s.car]));
  const qss = n === 0 || simRun ? "ok" : "update";
  const hasMB = !!app.multibody;
  return [
    { id: "A", title: "Vehicle Model", cells: [
      { id: "A1", name: "Car inputs", status: n ? "edit" : "ok", info: n ? `${n} input(s) changed from the CT-17 baseline` : "CT-17 baseline", open: () => app.workspace("design") },
      { id: "A2", name: "Geometry (hard points, frame)", status: s.overrides[s.car]["geom:hardpoints"] ? "edit" : "ok", info: "OptimumK hard points, frame tubes from the CAD", open: () => app.workspace("design") },
      { id: "A3", name: "Tire model (MF 6.1 / TTC)", status: "off", info: "fsae_vd.mf61_fit on the TTC data; the .tir file feeds every lap model" },
    ] },
    { id: "B", title: "Quasi-Steady Lap", from: ["A"], cells: [
      { id: "B1", name: "Setup (events, tracks)", status: "ok", info: "Acceleration, skidpad, autocross, endurance; 2026 Michigan tracks" },
      { id: "B2", name: "Solution", status: qss, info: qss === "ok" ? "Results match the inputs" : "Inputs changed since the last run: Update to re-solve in the browser", run: "sim.run" },
      { id: "B3", name: "Results", status: qss, info: "Lap channels, points, subsystem loads", open: () => app.workspace("data") },
    ] },
    { id: "C", title: "Multibody (min-time OCP)", from: ["A", "B"], cells: [
      { id: "C1", name: "Setup (axle / corner / 6-DOF)", status: hasMB ? "ok" : "none", info: "fsae_vd.ocp (CasADi + IPOPT); fsae_mbd 6-DOF Kane model" },
      { id: "C2", name: "Solution", status: "off", info: "Run in notebooks/multibody (axle ~3-7 min, corner ~30 min per autocross)" },
      { id: "C3", name: "Results", status: hasMB ? (n ? "update" : "ok") : "none", info: hasMB ? `Exported ${app.multibody.built || ""}` : "Export with web/export_mb.py", open: () => app.openPage("multibody") },
    ] },
    { id: "F", title: "Transient Check", from: ["A", "B"], cells: [
      { id: "F1", name: "Solution (pitch, roll, heave, yaw, tire lag)", status: "page", info: "Runs in the browser with the inputs as they stand (Multibody page, Run transient check)", open: () => app.openPage("multibody") },
    ] },
    { id: "G", title: "Topology", from: ["B"], cells: [
      { id: "G1", name: "Rocker / upright for the lap's loads", status: "page", info: "SIMP topology optimization in the browser; the new part's mass goes back into the lap (Topology page)", open: () => app.openPage("topology") },
    ] },
    { id: "D", title: "Setup Optimization", from: ["B"], cells: [
      { id: "D1", name: "Design space", status: "page", info: "Pick the inputs and ranges on the Optimization page", open: () => app.openPage("optimise") },
      { id: "D2", name: "Optimization", status: "page", info: "Sensitivity, differential-evolution search and trackside adjustment, in the browser (Optimization page)", open: () => app.openPage("optimise") },
    ] },
    { id: "E", title: "CFD Aero Map", cells: [
      { id: "E1", name: "Geometry (wings from CAD)", status: "off", info: "fsae_cfd.geometry from the SolidWorks parts" },
      { id: "E2", name: "Solution", status: "off", info: "Local panel/vortex solver, or ANSYS Fluent on the HPC (fsae_cfd.fluent)" },
      { id: "E3", name: "Aero map", status: "off", info: "Feeds A1 (aero.aero_map_file) through fsae_vd.aero_cfd. The saved runs replay in 3-D on the Aero page", open: () => app.openPage("aero") },
    ] },
  ];
}

export class Schematic {
  constructor(host, app) {
    this.app = app;
    this.host = el("div", { class: "schem" });
    host.append(this.host);
    this.draw();
  }
  draw() {
    const S = systems(this.app), sel = this.app.store.s.selection;
    const cols = S.map((sys) => el("div", { class: "sys", "data-id": sys.id },
      el("div", { class: "sys-head" }, el("span", { class: "sys-letter" }, sys.id), sys.title),
      ...sys.cells.map((c, i) => el("button", {
        class: "cell" + (sel?.kind === "cell" && sel.id === c.id ? " on" : ""), title: `${STATUS[c.status].label}. ${c.info}`,
        onclick: () => this.app.store.set({ selection: { kind: "cell", id: c.id } }),
        ondblclick: () => (c.run ? this.app.run(c.run) : c.open?.()),
      }, el("span", { class: "cell-n" }, i + 1), el("span", { class: "cell-name" }, c.name), el("span", { class: `st st-${c.status}`, "aria-label": STATUS[c.status].label }, STATUS[c.status].ico))),
      el("div", { class: "sys-foot" }, sys.from ? "← " + sys.from.join(", ") : "")));
    this.host.replaceChildren(el("div", { class: "schem-row" }, cols),
      el("div", { class: "schem-legend" }, ...Object.entries(STATUS).map(([k, v]) => el("span", {}, el("span", { class: `st st-${k}` }, v.ico), " ", v.label))),
      el("p", { class: "muted small" }, "Double-click a cell to open it, or to update a solution that runs in the browser."));
  }
  update(keys) { if (keys.some((k) => ["overrides", "runs", "selection", "car"].includes(k))) this.draw(); }
}

export function cellById(app, id) { for (const s of systems(app)) for (const c of s.cells) if (c.id === id) return { sys: s, cell: c, status: STATUS[c.status] }; return null; }
