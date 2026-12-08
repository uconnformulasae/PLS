/* Workspaces (the SolidWorks / RaceStudio / ANSYS-style modes) and the commands behind their ribbons.
   To add a workspace: register it here with ribbon tabs (command ids) and regions (panel ids). */
import { workspaces } from "./core/layout.js";
import { commands, openPalette } from "./core/commands.js";
import { resetInputs } from "./core/store.js";

const I = {   // inline icons (stroke = currentColor), 20x20
  run: '<svg viewBox="0 0 20 20"><path d="M6 4l10 6-10 6z" fill="currentColor"/></svg>',
  undo: '<svg viewBox="0 0 20 20"><path d="M7 5L3 9l4 4M3 9h9a5 5 0 010 10H9" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  redo: '<svg viewBox="0 0 20 20"><path d="M13 5l4 4-4 4M17 9H8a5 5 0 000 10h3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  reset: '<svg viewBox="0 0 20 20"><path d="M4 10a6 6 0 106-6H6M6 1v3h3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  cube: '<svg viewBox="0 0 20 20"><path d="M10 2l7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  front: '<svg viewBox="0 0 20 20"><rect x="4" y="4" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  top: '<svg viewBox="0 0 20 20"><path d="M3 7l7-4 7 4-7 4z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  side: '<svg viewBox="0 0 20 20"><path d="M3 13h14M5 13l2-5h7l2 5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6" cy="14" r="2" fill="currentColor"/><circle cx="14" cy="14" r="2" fill="currentColor"/></svg>',
  fit: '<svg viewBox="0 0 20 20"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  eye: '<svg viewBox="0 0 20 20"><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.3" fill="currentColor"/></svg>',
  ruler: '<svg viewBox="0 0 20 20"><path d="M3 14L14 3l3 3L6 17z M6 11l2 2M9 8l2 2M12 5l2 2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  import: '<svg viewBox="0 0 20 20"><path d="M10 3v10M6 9l4 4 4-4M4 17h12" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  wave: '<svg viewBox="0 0 20 20"><path d="M2 10c2-6 4-6 6 0s4 6 6 0 3-4 4-2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  axis: '<svg viewBox="0 0 20 20"><path d="M3 17h14M3 17V3M3 12l4-3 3 2 6-6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  search: '<svg viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12.5 12.5L17 17" stroke="currentColor" stroke-width="1.6"/></svg>',
  page: '<svg viewBox="0 0 20 20"><path d="M5 2h7l4 4v12H5z M12 2v4h4 M8 10h5M8 13h5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  flag: '<svg viewBox="0 0 20 20"><path d="M4 18V3h10l-2 3 2 3H4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
};

/* The site's pages (index.html), shown in the Subsystems workspace: [page id, ribbon label, palette label]. */
const PAGES = [
  ["overview", "Full car", "Full car simulation"], ["drivers", "Driver", "Driver"], ["lap", "Lap explorer", "Lap explorer"],
  ["powertrain", "Powertrain", "Powertrain"], ["energy", "Energy", "Accumulator (EV) / cooling and fuel (IC)"], ["tires", "Tires", "Tires and grip"],
  ["suspension", "Suspension", "Suspension"], ["aero", "Aero", "Aero (wing studio, wing designer, CFD replay)"], ["brakes", "Brakes", "Brakes"],
  ["chassis", "Chassis", "Chassis and frame"], ["multibody", "Multibody", "Multibody (min-time lap, transient check)"], ["topology", "Topology", "Topology optimization"],
  ["studies", "Studies", "Studies (sweeps)"], ["optimise", "Optimize", "Optimization"], ["data", "Import / export", "Import and export (CAD, results)"],
  ["team", "Team", "Team designs and publishing"], ["inputs", "All inputs", "All inputs"], ["about", "Home", "Home (what each section does)"],
];

export function registerCommands(app) {
  const vp = () => app.viewport;
  const s = () => app.store.s;
  commands.register(
    // ---- document
    { id: "sim.run", label: "Run simulation (update results)", short: "Run", group: "Simulation", icon: I.run, key: "Mod+Enter", run: () => app.runSim(), enabled: () => !app.busy },
    { id: "edit.undo", label: "Undo", group: "Edit", icon: I.undo, key: "Mod+Z", run: () => app.store.undo(), enabled: () => app.store.canUndo },
    { id: "edit.redo", label: "Redo", group: "Edit", icon: I.redo, key: "Mod+Shift+Z", run: () => app.store.redo(), enabled: () => app.store.canRedo },
    { id: "edit.reset", label: "Reset all inputs to the baseline", short: "Reset", group: "Edit", icon: I.reset, run: () => app.store.exec(resetInputs(s().car)), enabled: () => Object.keys(s().overrides[s().car]).length > 0 },
    { id: "app.palette", label: "Search commands", short: "Search", group: "Help", icon: I.search, key: "Mod+K", run: openPalette },
    { id: "car.ic", label: "Car: CT-17 IC", group: "Car", run: () => app.setCar("ic"), active: () => s().car === "ic" },
    { id: "car.ev", label: "Car: CT-17 EV", group: "Car", run: () => app.setCar("ev"), active: () => s().car === "ev" },
    { id: "ws.design", label: "Workspace: Design (model + 3-D)", group: "Workspace", key: "Alt+1", run: () => app.workspace("design") },
    { id: "ws.data", label: "Data analysis (its own page)", group: "Workspace", key: "Alt+2", run: () => app.workspace("data") },
    { id: "ws.simulate", label: "Workspace: Simulation project", group: "Workspace", key: "Alt+3", run: () => app.workspace("simulate") },
    { id: "ws.subsystems", label: "Workspace: Subsystems (every page of the site)", group: "Workspace", key: "Alt+4", run: () => app.workspace("subsystems") },
    ...PAGES.map(([id, short, label]) => ({ id: "page." + id, label: `Open page: ${label}`, short, group: "Page", icon: I.page,
      run: () => app.openPage(id), active: () => s().workspace === "subsystems" && s().page === id })),
    // ---- 3-D view (SolidWorks view shortcuts: Ctrl+1 front, Ctrl+3 left, Ctrl+5 top, Ctrl+7 iso, F fit)
    ...[["front", "Front", "Mod+1", I.front], ["back", "Back", "Mod+2", I.front], ["left", "Left", "Mod+3", I.side], ["right", "Right", "Mod+4", I.side], ["top", "Top", "Mod+5", I.top], ["iso", "Isometric", "Mod+7", I.cube]]
      .map(([v, l, k, ic]) => ({ id: "view." + v, label: `View: ${l}`, short: l, group: "View", icon: ic, key: k, run: () => vp()?.view(v), enabled: () => !!vp() && s().workspace === "design" })),
    { id: "view.fit", label: "Zoom to fit", short: "Fit", group: "View", icon: I.fit, key: "F", run: () => vp()?.view("fit"), enabled: () => !!vp() && s().workspace === "design" },
    ...[["frame", "Frame"], ["suspension", "Suspension"], ["wheels", "Wheels"], ["points", "Hard points"]].map(([k, l]) => ({
      id: "show." + k, label: `Show / hide ${l.toLowerCase()}`, short: l, group: "Display", icon: I.eye,
      run: () => { vp().show[k] = !vp().show[k]; vp().applyVisibility(); app.commandsChanged(); },
      active: () => !!vp()?.show[k], enabled: () => !!vp() && s().workspace === "design" })),
    { id: "tool.measure", label: "Measure between two hard points", short: "Measure", group: "Evaluate", icon: I.ruler, key: "M", run: () => { vp().startMeasure(); app.commandsChanged(); }, active: () => !!vp()?.measure, enabled: () => !!vp() && s().workspace === "design" },
    { id: "tool.mass", label: "Mass properties", short: "Mass props", group: "Evaluate", icon: I.cube, run: () => app.massProps() },
    // ---- data analysis
    ...["acceleration", "skidpad", "autocross", "endurance"].map((ev) => ({ id: "event." + ev, label: `Event: ${ev}`, short: ev[0].toUpperCase() + ev.slice(1), group: "Event", icon: I.flag,
      run: () => app.store.set({ event: ev, cursor: null }), active: () => s().event === ev })),
    { id: "axis.s", label: "X axis: distance", short: "Distance", group: "Axis", icon: I.axis, run: () => app.store.set({ xKey: "s", cursor: null }), active: () => s().xKey === "s" },
    { id: "axis.t", label: "X axis: time", short: "Time", group: "Axis", icon: I.axis, run: () => app.store.set({ xKey: "t", cursor: null }), active: () => s().xKey === "t" },
    { id: "data.import", label: "Import a logged run (.csv: RaceStudio export or any CSV with a Time column)", short: "Import log", group: "Data", icon: I.import, run: () => app.importLog() },
    { id: "data.math", label: "Add a math channel", short: "Math channel", group: "Data", icon: I.wave, run: () => app.mathChannel() },
    { id: "data.defaultGraphs", label: "Default graph layout", short: "Default layout", group: "Data", icon: I.axis, run: () => app.store.set({ graphs: app.defaultGraphs() }) },
  );
}

workspaces.register(
  { id: "design", label: "Design",
    ribbon: [
      { tab: "Model", groups: [{ label: "Simulation", commands: ["sim.run"] }, { label: "Edit", commands: ["edit.undo", "edit.redo", "edit.reset"] }, { label: "Evaluate", commands: ["tool.measure", "tool.mass"] }] },
      { tab: "View", groups: [{ label: "Orientation", commands: ["view.front", "view.left", "view.top", "view.iso", "view.fit"] }, { label: "Display", commands: ["show.frame", "show.suspension", "show.wheels", "show.points"] }] },
    ],
    regions: { left: ["tree", "props"], center: ["viewport"], right: [], bottom: ["messages"] },
    sizes: { left: 320, bottom: 140 } },
  { id: "data", label: "Data",
    ribbon: [
      { tab: "Analysis", groups: [{ label: "Event", commands: ["event.acceleration", "event.skidpad", "event.autocross", "event.endurance"] }, { label: "X axis", commands: ["axis.s", "axis.t"] }, { label: "Channels", commands: ["data.math", "data.defaultGraphs"] }] },
      { tab: "Data", groups: [{ label: "Runs", commands: ["data.import", "sim.run"] }] },
    ],
    regions: { left: ["channels", "runs"], center: ["graphs"], right: ["trackmap", "cursor", "summary"], bottom: [] },
    sizes: { left: 230, right: 330 } },
  { id: "subsystems", label: "Subsystems",
    ribbon: [
      { tab: "Car", groups: [{ label: "Simulation", commands: ["sim.run"] }, { label: "Edit", commands: ["edit.undo", "edit.redo", "edit.reset"] },
        { label: "Whole car", commands: ["page.overview", "page.drivers", "page.lap", "page.inputs"] }] },
      { tab: "Subsystems", groups: [{ label: "Subsystems", commands: ["page.powertrain", "page.energy", "page.tires", "page.suspension", "page.aero", "page.brakes", "page.chassis"] }] },
      { tab: "Analysis", groups: [{ label: "Analysis", commands: ["page.multibody", "page.topology", "page.studies", "page.optimise"] }, { label: "Share", commands: ["page.data", "page.team", "page.about"] }] },
    ],
    regions: { left: ["tree", "props"], center: ["pages"], right: [], bottom: ["messages"] },
    sizes: { left: 280, bottom: 110 } },
  { id: "simulate", label: "Simulate",
    ribbon: [
      { tab: "Project", groups: [{ label: "Solve", commands: ["sim.run"] }, { label: "Edit", commands: ["edit.undo", "edit.redo", "edit.reset"] }] },
    ],
    regions: { left: ["toolbox"], center: ["schematic"], right: ["props", "summary"], bottom: ["messages"] },
    sizes: { left: 230, right: 330, bottom: 150 } },
);
