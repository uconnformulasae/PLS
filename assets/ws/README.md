# Lap Sim Workspace (`workspace.html`)

A second front end for the same simulation, laid out like the desktop tools the team already uses:

| workspace | modelled on | what it has now |
|---|---|---|
| **Design** | SolidWorks (FeatureManager, PropertyManager, graphics area, CommandManager) | model tree of every car input and hard point, property editor with units and sources, 3-D view of the frame, both suspension corners and the wheels (standard views, fit, show/hide, pick, measure), undo/redo |
| **Data** | AiM RaceStudio | stacked channel graphs on distance or time with one cursor shared by every graph, the track map and a values table; runs overlaid; CSV log import (RaceStudio export or any CSV with a Time column); math channels |
| **Simulate** | ANSYS Workbench (project schematic, cells with status) | the analysis systems (vehicle model, quasi-steady lap, multibody OCP, setup optimisation, CFD aero map) with up-to-date / needs-update / runs-elsewhere status; double-click to open or update |
| **Subsystems** | SolidWorks CommandManager + the main site | every page of `index.html` (all subsystem plots and editors, aero tools, multibody, topology, studies, optimisation, team, import / export) in the centre, picked from the ribbon or the model tree; it edits the workspace's inputs (undo / redo included), Run is the workspace's run, and it uses the workspace's engine |

The Subsystems workspace embeds `index.html?embed=1` in an iframe. In that mode the page hides its own title bar, page
tabs and Run bar, and talks to the workspace through `window.lapsimHost` (`main.js`): `S.overrides` is the workspace's
document, each burst of edits on a page becomes one undoable step ("Edit on Suspension"), Run simulation and every engine
call go to the workspace, and a run's result is sent back to the page. A change made elsewhere in the workspace (property
panel, undo, reset, car switch) redraws the page. `index.html` on its own is unchanged.

It reads the same data bundle (`assets/data/*.json`) and runs the same in-browser engine (`assets/js/worker.js` +
`assets/py/lapsim.zip`) as `index.html`, so a run here gives the same numbers. The only change to the main page is
its embedded mode (`HOST` / `lapsimEmbed` in `assets/js/app.js`, `body.embed` in `app.css`). Serve the site (`python .github/build.py --serve`) and open `/workspace.html`.

## Structure

```
workspace.html            shell markup, import map (three.js 0.160.0), Plotly 2.35.2
assets/ws/
  main.js                 boots everything; the `app` object every panel and command receives
  workspaces.js           the commands (ribbon, shortcuts, palette) and the three workspaces
  panels.js               every dockable panel (tree, properties, graphs, track map, schematic, messages, the embedded site pages, ...)
  core/store.js           document state, change events, undo / redo (commands with do / undo), per-browser prefs
  core/commands.js        command registry, keyboard shortcuts, command palette (Ctrl/Cmd+K)
  core/layout.js          docking shell: ribbon, left / centre / right / bottom regions, splitters, tabs
  core/data.js            data sources: car bundle, multibody export, CSV log parser -> Runs
  core/engine.js          the Pyodide worker bridge
  views/viewport3d.js     three.js graphics area
  views/charts.js         channel graphs, track map, values at cursor
  views/schematic.js      Workbench-style project schematic (SYSTEMS is the extension point)
  ui/dom.js               el(), formatting, theme colours
  workspace.css           brand tokens (same navy as the site), light + dark, narrow-screen fallback
```

## Extending it

* **A command**: `commands.register({id, label, group, icon, key, run(app), enabled?(app), active?(app)})` in
  `workspaces.js`. It is then available in the palette and its shortcut works; list its id in a ribbon group to show it.
* **A panel**: `panels.register({id, title, mount(host, app) -> {update(keys), resize(), dispose()}})` in `panels.js`,
  then add the id to a workspace's `regions`. `update(keys)` is called with the state keys that changed.
* **An undoable edit**: `app.store.exec({label, do(s), undo(s), keys})`; `setInput(car, key, value)` covers car inputs
  (the same override keys the main page and the engine use, e.g. `vehicle:front.spring_rate`, `geom:hardpoints`).
* **A workspace**: `workspaces.register({id, label, ribbon, regions, sizes})`.
* **A data source**: add a loader in `core/data.js` that returns Runs (`{id, label, source, car, events: {ev: {channels}}}`).

## Road to SolidWorks / RaceStudio / ANSYS parity (next steps, in order of value)

1. **Feed it from the current lap sim.** Done 2026-11-30: `.github/build.py --lapsim ../fsae_lapsim` builds the
   bundle from `fsae_lapsim/IC` + `ev` with the bridge from `fsae_lapsim/web/bridge`. Next: export `fsae_mbd` runs
   (6-DOF manoeuvres) as Runs for the Data workspace, and get `fsae_lapsim` into a repository so CI can rebuild.
2. **Design**: drag hard points in the 3-D view (gizmo) with live kinematic curves; section view; mates/constraints
   (keep the upright rigid when one ball joint moves); parts from the CAD (STEP/STL) instead of tubes; configuration
   manager (named setups = override sets, like SolidWorks configurations).
3. **Data**: native `.xrk` reading (port `libxrk` or upload to a team service), lap splitting by beacon/GPS gate, time
   compare (delta-T between laps), scatter (g-g, histograms of damper velocity), report templates, workbook of saved
   layouts, overlay of sim on log aligned by distance (`processing.py` already does the alignment in Python).
4. **Simulate**: drag systems from the toolbox onto the schematic, parameter set (design points table, like Workbench
   Parameters) feeding sweeps, solver queue that sends multibody / CFD jobs to the UConn HPC and pulls results back,
   convergence monitor (IPOPT residuals) in the Messages area.
5. **Platform**: dockable panels that can be dragged between regions and floated, saved layouts per user, team
   sharing of runs and setups (the main page's team publishing), versioned projects.
6. **Cache busting** for the ES modules: `build.py` stamps `index.html`'s assets with `?v=<hash>`; do the same for
   `workspace.html` (and the module imports) so a deploy is picked up without a hard refresh.
