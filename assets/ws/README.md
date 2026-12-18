# Lap Sim Workspace (`workspace.html`)

A second front end for the same simulation, laid out like the desktop tools the team already uses:

| workspace | modeled on | what it has now |
|---|---|---|
| **Design** | SolidWorks (FeatureManager, PropertyManager, graphics area, CommandManager) | model tree of every car input and hard point, property editor with units and sources, 3-D view of the frame, both suspension corners and the wheels (standard views, fit, show/hide, pick, measure), undo/redo |
| **Data** (now its own page, `data.html` / `assets/da/`; the workspace's Data switch and Alt+2 open it) | AiM RaceStudio | stacked channel graphs on distance or time with one cursor shared by every graph, the track map and a values table; runs overlaid; CSV log import (RaceStudio export or any CSV with a Time column); math channels |
| **Simulate** | ANSYS Workbench (project schematic, cells with status) | the analysis systems (vehicle model, quasi-steady lap, multibody OCP, setup optimization, CFD aero map) with up-to-date / needs-update / runs-elsewhere status; double-click to open or update |
| **Part Design** | SolidWorks part modeling (FeatureManager, PropertyManager with ✓ / ✕, CommandManager tabs, confirmation corner, rollback bar), FreeCAD's Part Design workbench | design a part from sketches: Front / Top / Right planes, offset planes, sketch on a plane or a flat face; sketch tools (line, centerline, corner / center rectangle, circle, arc, slot, polygon, point, sketch fillet), relations (coincident, horizontal, vertical, parallel, perpendicular, tangent, equal, concentric, midpoint, symmetric, fix, ...) with SolidWorks' blue / black / red under / fully / over defined colors and a DOF count, Smart Dimension with the Modify box (values, inch / mm, `=equations`); features Extruded Boss / Cut (blind, mid plane, through all, two directions), Revolved Boss / Cut, Hole Wizard (ANSI inch and metric, close / normal / loose / tap, counterbore, countersink), linear and circular patterns, mirror; equations and global variables that can read the car's inputs (`car('vehicle:...')`); material library, mass properties (mass, CG, inertia); templates (frame tab, rocker, spacer, L-bracket). Hand-offs: **To Topology** (the part becomes the design space, its round holes become the pickups), **To Drawing** (a drawing on `drawings.html` with its holes dimensioned, re-sending keeps the drawing's edits), **To Car** (into the Build workspace's parts with position and rotation, its mass in `mass_no_driver`, and optionally run the lap sim). Export STEP AP214, STL, OBJ, sketch DXF and the part file; import a part file. Solids by `manifold-3d` 4.0.0 (WebAssembly, jsDelivr); parts kept in the browser's IndexedDB (`lapsim-parts`) (`partdesign.js`, `part/`) |
| **Build** | SolidWorks (FeatureManager steps, PropertyManager, graphics area) | build the car step by step: Frame → Suspension → Powertrain → Aero → Full car; skip a step to keep the CT-17 setup. The whole car in 3-D (frame, suspension, wheels, body lofted from the aero outlines, every wing element and endplate, driver, powertrain envelope), step focus, exploded and section views, drag hard points with arrows, measure. Import STEP / IGES (OpenCascade in WebAssembly, `occt-import-js` 0.0.23), SolidWorks .SLDPRT / .SLDASM (the display mesh saved in the file, read by `sldprt.js`, the twin of IC/tools/sw_read.py; material sets the density), STL, OBJ, GLB / glTF parts with units, placement, material and mass properties ("use its mass" changes `mass_no_driver`); import OptimumK hard points and frame-tube CSVs into the model. Bottom panel: the change as config edits, Generate config files (inputs_changed.yaml, OptimumK CSVs, frame tubes, SolidWorks equations), Run, results vs CT-17 with Michigan points, Save to Garage, Open in Full-car sim (`build.js`). Planes: isolate the front / side / top plane or any part's plane of action (rocker, wishbones, rods, damper, steering arm, upright, ARB, wheel, frame stations, wing sections, three picked points) and edit what lies in it in a 2-D sketch (`planes.js`) |
| **Topology** | SolidWorks Topology Study / Fusion Generative Design | a part (rocker, upright, A-arms, wing swan necks, caliper bracket, brake pedal, frame tabs, or your own pickups) in a design space: a box around its pickups, or your own CAD (STEP / SolidWorks / STL / OBJ / glTF), fitted to the pickups by its own round holes (`topo/holes.js`) so bosses, supports and loads sit on its bores; its load cases from the car's inputs; 3-D SIMP on a voxel grid in Web Workers, multigrid-preconditioned CG, Heaviside projection, machined-from-plate (2.5-D) constraint, on by default (stiffest at a mass target, or lightest that keeps a safety factor on yield); a flat part's box is a plate with the pins' bores through it; the result as the machined profile extruded through the plate (or a Taubin-smoothed surface for a free 3-D shape), its stress, STL export, a machining drawing (PDF / SVG, and an editable DXF per sheet for SolidWorks or AutoCAD, in the team's title-block layout, `topo/drawing.js`), and the new mass put in the car (`topology3d.js`, `topo/`) |
| **Subsystems** | SolidWorks CommandManager + the main site | every page of `index.html` (all subsystem plots and editors, aero tools, multibody, topology, studies, optimization, team, import / export) in the center, picked from the ribbon or the model tree; it edits the workspace's inputs (undo / redo included), Run is the workspace's run, and it uses the workspace's engine |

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
  workspaces.js           the commands (ribbon, shortcuts, palette) and the Design / Data / Subsystems / Simulate workspaces
  build.js                the Build workspace (Phase 3): steps, BuildViewport (extends views/viewport3d.js), CAD import, config output
  partdesign.js           the Part Design workspace: commands, ribbon, FeatureManager tree, PropertyManager forms, equations, mass, part library, Send to Topology / Drawing / Car
  part/sketch.js          sketch entities, relations and dimensions, the constraint solver (Gauss-Newton, DOF and defined-state by rank), closed profiles
  part/model.js           the feature tree and its rebuild (manifold-3d), planes, materials, Hole Wizard tables, equations, mass properties, STEP / STL / OBJ / DXF writers, templates
  part/view.js            the Part Design graphics area: 3-D view, face / plane picking, sketch editing overlay (SVG), Modify box, measure
  part/state.js           shared Part Design state, undo steps ("Part: ..."), autosave
  part/kernel.js          loads manifold-3d; part/library.js  the parts saved in this browser (IndexedDB)
  planes.js               Build → Planes: isolate a main plane or any part's plane of action, edit what lies in it in a 2-D sketch
  geomedit.js             the four corners (per-corner hard points, "Apply to" other corners), rigid parts, the typed dimensions
  geompanel.js            Build → Geometry (right dock): every dimension of the car you can type, by subsystem
  panels.js               every dockable panel (tree, properties, graphs, track map, schematic, messages, the embedded site pages, ...)
  core/store.js           document state, change events, undo / redo (commands with do / undo), per-browser prefs
  core/commands.js        command registry, keyboard shortcuts, command palette (Ctrl/Cmd+K)
  core/layout.js          docking shell: ribbon, left / center / right / bottom regions, splitters, tabs
  core/data.js            data sources: car bundle, multibody export, CSV log parser -> Runs
  core/engine.js          the Pyodide worker bridge
  views/viewport3d.js     three.js graphics area
  views/charts.js         channel graphs, track map, values at cursor
  views/schematic.js      Workbench-style project schematic (SYSTEMS is the extension point)
  ui/dom.js               el(), formatting, theme colors
  workspace.css           brand tokens (same navy as the site), light + dark, narrow-screen fallback
```

## Planes (Build workspace)

The **Planes** tab (left dock, and the ribbon's Planes tab) isolates one plane of the car. The Graphics area then shows
the 3-D view and the plane's sketch side by side (layout: 3-D / Both / Sketch).

* **Planes**: front (YZ), side (XZ) and top (XY) at any offset, with snaps (axles, CG, wheel centers, wing sections,
  frame stations, rocker pivots, ball-joint heights); for each corner (left or right: "Corner planes" in the list) the rocker plane
  (normal = the rocker's pivot axis), upper and lower wishbone, pull / push rod, damper, steering (toe) arm (normal = the
  kingpin axis), upright, anti-roll-bar blade (normal = the bar) and wheel plane; frame stations (planes fitted through
  groups of frame joints: rear of the frame, hoops, front bulkhead); each wing's section plane; and planes through any three
  points you pick. Element planes are worked out from the hard points as they are now, so they follow every edit.
* **Sketch**: opens fitted to the frame as seen in the plane (Frame / Part / All in its bar; pref `planes.fit`), with the
  frame always drawn faintly for context. What lies in the plane (within a tolerance, 2 mm by default) in color, where a
  tube or section crosses it as a cross, the rest ghosted (main planes) or hidden (element planes). Drag a point to move it in the plane (its distance
  from the plane is kept; Shift locks one direction, 0.5 mm snap unless Alt), or type along / up / off the plane or x / y / z.
  "Into the plane" moves a point onto it along the normal.
* **Measured in the plane**: e.g. the rod, damper and drop link's angle to the rocker plane, lever arms and ratio;
  wishbone angles; tie-rod angle to the steering-arm plane; kingpin inclination, caster, scrub and trail; ARB blade and
  drop link; wing angles, chords and gaps; frame-station spread and tilt. The front plane at an axle draws the front-view
  instant centers and the roll center (front 88.9 mm on the CT-17 IC, the same as `fsae_vd.hardpoints`); the side plane
  through a wheel center draws the side-view instant center and the anti geometry.
* **3-D**: the plane drawn on the car, "Normal to" turns the view to face it, "Isolate" ghosts what is not in it.
* **Dimensions** (corner planes): the plane's subsystems as typed values (below), with the "Apply to" chips.
* **Groups**: Ctrl / ⌘-click points (hard points, frame joints) to group them; drag one to move them all, or type a move
  along / up / off the plane and a turn about their center in the plane.
* **Frame joint**: its tubes' lengths (type one: the joint moves along that tube) and angles.
* **What an edit changes** (one undoable step each): hard points → `geom:hardpoints` (the corners in "Apply to");
  frame joints → `geom:frame` (optionally mirrored); wheel center → `track_front` / `track_rear`, and for the rear
  `wheelbase` (the rear suspension moves with the axle unless you untick it); CG → `front_weight_fraction`, `cg_height`;
  wing leading / trailing edges → the wing design shared with the site's Aero page (`lapsim.wings.<car>`), which
  "Apply the wings to the car" solves (2-D panel method, span and endplate correction, as the Wing designer) into the
  wings' `cfd_downforce`, `cfd_drag` and `mass`.
* **Rigid parts** (`BODIES` in `geomedit.js`, pref `planes.rigid`, chosen in the point editor): the upright (both ball
  joints, tie-rod point, pull/push-rod point) and the rocker (pivot, axis point, rod, damper and drop-link points) move
  as bodies. "Turn" (default): a ball joint or the rod point swings the upright about the other ball joint, the tie-rod
  point steers it about the kingpin axis; a rocker arm point turns the rocker about its pivot axis, the axis point
  swings it about the pivot, the pivot moves it whole. "Move": the whole part moves with the point. "Free": only that
  point. Links keep their other ends, so their lengths change. "Back to the CAD" resets the whole part when rigid.

## Geometry (Build workspace, right dock) and the four corners

* **Corners**: each corner's points are kept as on the left (axle-local, y outboard). `geom:hardpoints` = `{front, rear}`
  (the left corner, where it differs from the CAD) plus `front_right` / `rear_right` (the right corner, where it differs
  from the left's mirror); `writeCorners()` keeps that canonical, so a symmetric car has no `*_right`. The lap sim's
  models read the left corner (one corner per axle); the bridge writes the right side into the OptimumK file's right
  columns, so the 3-D view and the exports (OptimumK, xyz, SolidWorks) carry both. The panel warns when the sides differ.
* **Apply to** (pref `geom.targets`, relative to the corner you edit: other side of the axle, same side of the other
  axle, diagonal; presets This / Axle / All): a moved point repeats as the same displacement (mirrored across the car)
  with its rigid part following by the same rule; a typed dimension repeats as the same change of that dimension
  (front → rear: "+5 mm", not "the same value"). Every corner edit (Planes sketch, Geometry panel, 3-D arrows, Model tree)
  goes through it.
* **Dimensions** (`cornerParams()`, each with the points it moves in its tooltip; angles and coupled values are solved
  with the secant method): wishbones (leg lengths, pivot span, pivot position, front-view angle, side- and top-view pivot
  axis angles, reach, ball-joint height); upright and kingpin (KPI, caster, ball-joint spacing, scrub radius, kingpin
  offset, mechanical trail, upright height, steering-arm length and top-view angle, tie-rod and rod point heights); tie
  rod / toe link (length, inboard end x / y / z); pull or push rod (length by turning the rocker, or by moving the rocker
  point); rocker (rod / damper / drop-link arms, lever ratio, angles between arms, rocker angle, pivot position, pivot
  axis tilt); damper (static length, chassis end); anti-roll bar (blade length and angle, drop link length, bar
  position); read-only angles (links to the rocker plane, tie-rod angle, drop link to blade).
* **Hard points**: every point of the corner in car axes; "Mirror onto" the other side; "Back to the CAD".
* **Wheels and axles, Mass**: track, wheelbase (moves the rear suspension), static camber and toe; CG height, front
  weight fraction or CG position.
* **Frame**: each frame station's x (its joints move together; the tubes to it stretch), the frame's size.
* **Wings**: each wing as a whole (fore–aft, height, angle about the main element's leading edge) and each element
  (angle, chord, leading-edge x and z, gap to and overlap with the element before); "Apply the wings to the car".

## Extending it

* **A command**: `commands.register({id, label, group, icon, key, run(app), enabled?(app), active?(app)})` in
  `workspaces.js`. It is then available in the palette and its shortcut works; list its id in a ribbon group to show it.
* **A panel**: `panels.register({id, title, mount(host, app) -> {update(keys), resize(), dispose()}})` in `panels.js`,
  then add the id to a workspace's `regions`. `update(keys)` is called with the state keys that changed.
* **An undoable edit**: `app.store.exec({label, do(s), undo(s), keys})`; `setInput(car, key, value)` covers car inputs
  (the same override keys the main page and the engine use, e.g. `vehicle:front.spring_rate`, `geom:hardpoints`).
* **A workspace**: `workspaces.register({id, label, ribbon, regions, sizes})`.
* **A data source**: add a loader in `core/data.js` that returns Runs (`{id, label, source, car, events: {ev: {channels}}}`).

## Part Design: how a part goes from sketch to lap time

1. **New** (Features tab) → a template or a blank part (units mm or inch, material). Pick a plane or a flat face, **Sketch**.
2. Draw, then fix the shape: select entities for relations (Sketch tab, or they are added automatically while drawing),
   **Smart Dimension** (D) and type values or `=equations` in the Modify box. Black = fully defined.
3. ✓ (corner or Enter), then **Extruded Boss**, **Hole Wizard** (pick a face, place points, choose the fastener), patterns.
   Double-click a feature to edit it; dimensions are also listed under Properties (D1@Sketch1) and drive with equations.
4. **Send & Export**: To Topology optimizes it with the car's load cases; To Drawing makes the machining drawing;
   To Car puts it in Build with its mass and can run the lap sim at once. STEP goes back to SolidWorks.

Shortcuts: L line, R rectangle, C circle, A arc, P point, D Smart Dimension, Esc cancel, Delete, Ctrl+Z / Ctrl+Y,
Ctrl+1..8 standard views, F fit. New modules are picked up by `.github/build.py` (it rebuilds the import map).

## Road to SolidWorks / RaceStudio / ANSYS parity (next steps, in order of value)

1. **Feed it from the current lap sim.** Done 2026-11-30: `.github/build.py --lapsim ../fsae_lapsim` builds the
   bundle from `fsae_lapsim/IC` + `ev` with the bridge from `fsae_lapsim/web/bridge`. Next: export `fsae_mbd` runs
   (6-DOF maneuvers) as Runs for the Data workspace, and get `fsae_lapsim` into a repository so CI can rebuild.
2. **Design**: drag hard points in the 3-D view (gizmo) with live kinematic curves; section view; mates/constraints
   (rigid upright and rocker: done 2026-12-03 in Planes; next, links that keep their length); parts from the CAD (STEP/STL) instead of tubes; configuration
   manager (named setups = override sets, like SolidWorks configurations).
3. **Data**: native `.xrk` reading (port `libxrk` or upload to a team service), lap splitting by beacon/GPS gate, time
   compare (delta-T between laps), scatter (g-g, histograms of damper velocity), report templates, workbook of saved
   layouts, overlay of sim on log aligned by distance (`processing.py` already does the alignment in Python).
4. **Simulate**: drag systems from the toolbox onto the schematic, parameter set (design points table, like Workbench
   Parameters) feeding sweeps, solver queue that sends multibody / CFD jobs to the UConn HPC and pulls results back,
   convergence monitor (IPOPT residuals) in the Messages area.
5. **Platform**: dockable panels that can be dragged between regions and floated, saved layouts per user, team
   sharing of runs and setups (the main page's team publishing), versioned projects.
6. **Part Design** (next, in order): 3-D fillet / chamfer and shell; sketch trim / extend / offset and convert entities
   from edges; sketches that follow a face when the part changes (face IDs are by triangle today); a B-rep STEP for
   curved faces (cylinders are faceted now); assemblies with mates to the car's hard points (a rocker placed by its
   pivot and pushrod points); FEA of a designed part with the Topology solver's load cases.
7. **Cache busting** for the ES modules: `build.py` stamps `index.html`'s assets with `?v=<hash>`; do the same for
   `workspace.html` (and the module imports) so a deploy is picked up without a hard refresh.
