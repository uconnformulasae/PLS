---
title: How the website works
---

# How the lap-simulation website works

A static website for the CT-17 IC and CT-17 EV predictive lap simulation, published by GitHub Pages from the
`main` branch of `uconnformulasae/PLS`. It is a second way to use the simulation, next to the notebooks in the lap
sim repository (`uconnformulasae/PLS-sim`); it runs the same packages and the same car files.

> **Since 2026-12-12** the website and the lap sim are separate repositories. The site is built from a clone of
> PLS-sim (`IC/`, `EV/`, and the bridge's single source in `web/bridge/`) next to this one as `../PLS-sim`. It replaced the earlier `lapsim` package.
> Parts of this page still describe the `lapsim` package layout.

```bash
cd PLS                                                       # the website, next to PLS-sim/ (the lap sim clone)
python .github/build.py --lapsim ../PLS-sim --serve          # build, then open http://localhost:8000
```

## How it works

| piece | what it does |
|---|---|
| `index.html`, `assets/css/`, `assets/js/`, `assets/img/` | The page: `app.js` (pages, visuals, running), `editors.js`, `cfd3d.js` (3-D flow replay), `wings.js`, `wingstudio.js`, `enginestudio.js`, `diffstudio.js`, `suspstudio.js`, `workbench.js` (team publishing, import / export, optimization), `multibody.js`, `topology.js`, and `worker.js` (Pyodide). |
| `assets/py/lapsim_web.py` | The bridge: calls `lapsim` and returns JSON (inputs, event results, every lap channel, subsystem data, sweeps). |
| `.github/build.py` | Zips `lapsim/`, `cars/` and `tracks/` from a checkout of `main`, with the bridge, into `assets/py/lapsim.zip`, then runs both cars **from that zip** to write the baseline `assets/data/*.json`. |
| `assets/data/` | What the page reads: baseline results, drivers, pre-computed multibody and CFD runs, the team's published designs (`team/`). |

The page opens on the pre-computed baseline, so it is instant on a phone. Pressing **Run simulation**
starts Pyodide (Python in WebAssembly) in a web worker and runs the real model with the edited inputs.
The browser result for the baseline is identical to the native one. The page has to be served (GitHub Pages,
or `build.py --serve`); opened straight from disk the browser blocks its files.

## Publishing

GitHub Pages publishes `main` from its root on every commit (Settings -> Pages -> Deploy from a branch:
`main`, `/ (root)`); `_config.yml` holds the site settings. The bundle and the baseline are rebuilt only when you
ask for it, so a change to the lap sim never changes the site by itself:

* locally: `python .github/build.py --lapsim ../PLS-sim`, then commit `assets/` (the usual way);
* on GitHub: Actions -> Build site -> Run workflow, with the PLS-sim branch, tag or commit to build from.

`assets/data/meta.json` records which PLS-sim commit the site was built from.

## What is published

Only what `.github/build.py` bundles: the `lapsim` package, the car files with their data (`cars/`: hard points,
the dyno curve, the frame tube list) and the track centre lines (`tracks/`). Raw TTC data, logs, CAD and results
are not in this repository.

**Check before making the site public:** the car files contain tire coefficients fitted from TTC data
(`tires.mu0`, `mu_fz`, ...). The TTC agreement restricts sharing tire data outside the team. A public
Pages site exposes everything in the bundle to anyone. A private repository with access-controlled Pages
needs GitHub Enterprise Cloud; Pages from a private repository on other paid plans is still a public site.

## Team styling

Colours are the variables at the top of `assets/css/app.css`. `--navy` (`#000E2F`) is sampled from the team logo.
`assets/img/logo.png` is the team mark cut out of the square logo image (white on transparent) and
`favicon.png` is the square logo. A vector (SVG) copy of the logo would be sharper on high-density screens.

## Interactive figures and live preview

`assets/js/editors.js` holds the figures you can drag and the sliders:

* **Frame editor** (Chassis & frame): drag nodes in side / top / front views, add or delete tubes, change each
  stock size's section, wall and material, or a tube's length. The frame's beam model (`lapsim/subsystems/frame.py` on `main`) recomputes mass, CG and
  torsional stiffness; the lap simulation gets the new mass and CG (and the frame's twist when that box is ticked).
* **Hard-point editor** (Suspension): drag any suspension point; the kinematics are re-solved from the edited
  OptimumK export and feed the lap simulation.
* **Car layout** (Chassis, Aero), **volumetric efficiency** and **gear ratios** (IC powertrain), **event tracks** (Overview).
* **Quick adjust** sliders on every subsystem page, for the main values in everyday units.

* **Joints**: "Add joint on tube" splits the selected tube, "Add joint" makes a free one, "Remove joint" takes a joint and
  its tubes away; "Frame joints by number", "Hard points by number" and "Link lengths" are the same geometry as tables.
* The hard-point editor draws the frame behind the suspension and keeps chassis-side points within a tab's length of a tube.
* **Driver** page: profiles from `assets/data/drivers.json` (edit it, or edit on the site and Export), the seating / sight-line
  figure, and what the chosen driver changes in the car (mass, CG, grip scale, shift time, endurance power).
* **Brakes**: rotor temperature through the lap and through endurance, repeated stops, corner hardware.
* **Aero**: each wing element alone, from a panel method in the bridge (`airfoil()`); real section coordinates can be pasted in.

* **Wing studio** on the Aero page (`assets/js/wingstudio.js`): the wing designed step by step and solved with the
  bridge's panel method. Its Flow step has a **Whole car** view (both wings on the car's side outline from
  `tunnel_shapes()`, their downforce, induced drag, centre of pressure and front balance, against the CAD). It
  replaced the 2-D lattice-Boltzmann wind tunnel, whose loads were per metre of one slice at a Reynolds number far
  below the car's.

* **Engine studio** on the Powertrain page (IC, `assets/js/enginestudio.js`): the R6 animated cycle by cycle, in the
  wing studio's look. Five steps: the engine turning (pistons, rods, flat-plane crank, valves, spark, restrictor,
  plenum, titanium 4-2-1 exhaust), the cycle (p-V and pressure against crank angle, burn, valve lifts, knock), crank
  torque (each cylinder, piston inertia, speed ripple), the dyno (full throttle with your settings, the car as it
  stands, the motor dyno and the spec sheet), and a standing start through the six gears on the paddle shifter.
  The model is `fsae_pt.cycle` through the bridge's `engine_cycle()` and `engine_launch()`; see docs/analyses.md.

* **Differential studio** on the Powertrain page (IC, `assets/js/diffstudio.js`): the Drexler LSD in the same look.
  Five steps: a section through the diff turning, the locking curves, one corner from lift to full throttle (open and
  spool beside it), a lap by the quasi-steady and the multibody car, and a preload or ramp sweep. Bridge
  `diff_curves()`, `diff_lap()`, `diff_sweep()`; see docs/analyses.md.

* **Suspension studio** first on the Suspension page (both cars, `assets/js/suspstudio.js`): kinematics from the
  hardpoints in bump and roll, steering and anti geometry, springs and roll, a quarter car over a bump, each tire in a
  corner, the multibody car around an event, and a spring / bar / camber sweep. Bridge `susp_studio()`,
  `susp_sweep()` and `transient()`; see docs/analyses.md.

* **3-D flow replay** on the Aero page: the saved CFD runs (surface pressure, streamlines, smoke) rotated in the
  page, from `assets/data/cfd/*.json`. These files hold the car's surface mesh. They are pre-computed (see
  "Pre-computed data" below).

* **Real wing sections**: `assets/py/wing_sections.json` holds F1 to F3 and R1 to R4 cut out of the wing CAD (the CAD's
  fourth front flap, F4, is not on the car and is left out): shape, chord, angle, where along the span each one runs.
  The single-element card, the wing studio and the **wing stacks** card (elements solved together in ground effect,
  `wing_stack()` in the bridge) all use it. It is pre-computed (see "Pre-computed data" below).

Each of these writes an ordinary input override (`geom:frame`, `geom:hardpoints`, `geom:tracks`, or a config key),
so Export / Import, sweeps and Run simulation all see it. With **Live preview** on, a change re-computes that page's
subsystem data in the browser (`preview()` in the bridge, no lap); lap times change only with Run simulation.

## Working on the whole car, and sharing it

* **Full car simulation** lists every change made in any section ("Changes in this car") and sets the last run against
  the baseline, event by event. Run simulation only ever changes what that visitor sees.
* **Team** page: publishing is separate from running. A team member signs in with their own GitHub access token
  (fine-grained, this repository, Contents: read and write) and publishes a **car design** (inputs, frame, hard points,
  wings and its results), the **driver list**, or a **corner assembly**. Each publish is a commit made through the
  GitHub API to `assets/data/team/` on this branch (`TEAM` in `assets/js/workbench.js` names the repository and
  branch), so GitHub decides who may publish and the history shows who did. An adopted design is what
  everybody opens on. Do not edit `assets/data/team/` by hand: the site writes it.
* **Import & export**: `export_files()` in the bridge writes hard points (OptimumK format, an XYZ list, SolidWorks
  equations), the frame's tubes and joints, and the changed inputs as YAML; the page adds results and wing sections.
  Hard points and frame tubes come back in through `import_hardpoints()` / `import_frame()`.
* **Optimization**: a logged run exported from RaceStudio as .csv goes through the model's own cleaning pipeline
  (`lapsim/validation/logs.py`) and the car is simulated on the logged course (`log_import()`); grip and coast-down fits
  are offered as inputs. Sensitivity, the differential-evolution search with its robustness check, and the
  trackside-adjustment search are `lapsim.studies.optimize` and `lapsim.studies.adjust`, run with the full powertrain
  model (`sensitivity()`, `optimize()`, `trackside()`).
* **Wing designer** (`assets/js/wings.js`): every element to scale where it sits on the car; section, chord, angle,
  position, slot and skin can be changed, and the endplates' size and material. It feeds the wing studio directly and
  the lap simulation only through "Use this wing in the full car simulation".

## Multibody

The **Multibody** page (`assets/js/multibody.js`) shows the car as a multibody system, in two parts:

* **Minimum-lap-time solve** (lumped-axle chassis, optimal control, CasADi + IPOPT): the racing line, speed, steering,
  drive and brake from one optimization, graded A to F with the checks behind the grade, next to the quasi-steady lap
  and the logged runs. IPOPT is not in the browser build of CasADi, so these are pre-computed for the baseline IC car
  (`assets/data/mb/ic.json`, see "Pre-computed data"). The EV car has no minimum-lap-time run yet.
* **Transient check** (`lapsim/solvers/transient.py` on `main`: pitch, roll, heave, yaw and tire lag, RK4 at 2 ms, plain NumPy):
  the car driven in the time domain along the quasi-steady speed profile. `.github/build.py` writes the baseline
  (`assets/data/mb/transient_<car>.json`); **Run transient check** runs it in the browser on the car with the inputs as
  they stand (`transient()` in the bridge), both cars, about 20 s.

## Topology

The **Topology Optimization** page (`assets/js/topology.js`) and the workspace's **Topology** tab
(`assets/ws/topology3d.js`) run the same 3-D optimizer, `assets/ws/topo/core.js`: a part (rocker, upright, lower or
upper A-arm (wishbone), the rear and front wing swan necks, the brake caliper bracket, the brake pedal, the welded frame
tabs at every chassis pickup (rocker pivot, coil-over, each A-arm leg, toe link), or a custom bracket from your own
pickups) in a design space (your CAD body, or a box around its
pickups), its load cases from acceleration, skidpad and autocross plus a bump case, carried through the corner's links
to the pickups (`assets/data/topology3d_<car>.json` from `.github/build.py`, or `topology_loads()` in the bridge with
the inputs as they stand). On the page it is one studio card in the look of the subsystem studios (navy blueprint
panel, chapter bar, headline, the 3-D stage and the settings beside it), a step per stage in the order of a SolidWorks topology
study: 1 Fixtures & loads, 2 Design space, 3 Goal (material and objective), 4 Constraints & controls (mesh, how it is
made, smallest member, iterations; the bosses are the frozen regions), 5 Optimize (live shape and convergence), 6 Export
& verify (the machined profile, its stress, the STL, Drawing; the page goes there when the run ends), 7 Into the car;
the load-case table and the model notes are cards below it. The workspace's Topology tab has the same study tree: a
numbered list at the top of the setup panel (a tick when a step is set) over sections 1–4, with 5–7 in the Result
panel. Objectives (`GOALS` in `ws/topo/core.js`): *best stiffness to weight* (minimum summed compliance), *minimize
maximum displacement* (a p-norm, p 8, of each case's largest nodal displacement D_k; each D_k's sensitivity is its
case's compliance sensitivity scaled by D_k / c_k, so the worst cases take the material; on the quick-mesh upright it
cut the largest displacement 26 % for 13 % more summed compliance, and a part whose cases all push one way, like the
rocker, comes out the same as best stiffness) and *minimize mass* (material removed until the next step would break
the safety factor or the displacement limit). Constraints: the target mass reduction in % of the design space (the
volume fraction is 1 − it), the safety factor, the largest displacement in mm (a limit for minimize mass, checked on
the result otherwise) and the smallest member in mm (`member_mm`: the density filter radius is member / 2h, at least
1.1 elements; 0 keeps the radius in elements). Results give the largest displacement of the 0/1 part per case.
Manufacturing controls (`ws/topo/simp3d.js` setup, `problem.js`): *symmetry planes* (`o.sym`, the design space's
mid-planes across the part's u, v, w; an element and its mirror share a design variable, and the filter folds its
neighbours the same way; the panel warns when the pickups are not mirror images, as on the rocker, where mirrored
members end at nothing); a *pull direction* (`o.pull = {axis, dir}`: one-sided ±u/v/w or both ways) for a cast or
moulded part, applied between the filter and the projection: along each line of the axis a position is the smooth
"or" 1 − ∏(1 − x) of the densities beyond it toward the die side (both ways: the product of the two sides, so no
hollow inside a line), with its exact transpose for the sensitivities and the bosses counted as material; on the
quick-mesh upright, +w left no void under material (634 free) for a 60 % rise in compliance; not with a symmetry
plane on the same axis, and a plate needs none through its thickness); and *frozen regions* (`o.frozen`, per part:
a ball or a box along the part's axes, car-axis centre, kept solid or kept empty; drawn green / red in both views).
Fixtures and loads of your own (`o.extra`, per part, `withExtra` in `core.js`): held points and forces besides the
lap's pickups, each with a boss; a force is added to every lap case or is a load case of its own (after the lap's,
so their indices keep); they do not decide whether a box is a plate. **Click to add** over either 3-D view (the
workspace raycasts the CAD body, result or design space and takes the surface normal, so a force pushes into the
surface; the studio takes Plotly's clicked mesh point and pushes toward the middle of the pickups, one point a click)
places a fixture, a force or a frozen region; on the custom part they go to its pickup table. `viewFrame().inv` maps
the view back to car axes. A result that moves more than 2 % of its size is flagged as a mechanism (a force the
fixtures cannot hold). `solid01` now also fills joints where solid elements touch only along an edge or at a corner
(a hinge in a brick mesh): on the quick-mesh rocker with a placed force these had made the 0/1 part fold (46–1380 mm
against 0.6 mm), and the plain rocker comes out a little stiffer (largest displacement 0.0913 mm against 0.0952).
**Export & verify** (`TopoRun.verify`, `verifyProblem` / `summariseVerify` / `fitVerify` in `core.js`): the part
rebuilt in CAD (STEP, IGES, SolidWorks, STL, OBJ, GLB in the workspace; STL, OBJ, SolidWorks in the studio) is the
design space, every element solid, solved tightly under the same load cases (your fixtures and forces included) on
the study's mesh: stress, safety factor, largest displacement per case, the mass of the body from its triangles. It
sits in car axes as exported from the assembly or from this page's STL, or is fitted to the pickups by its holes
(its own placement, apart from the design space's). Shown in the view coloured by stress; **Drawing** sends the CAD
body itself (not the voxels) to the Drawings page, which stays its own page. The workspace's Result panel has it for
any part (ribbon: Verify); the studio under 6 Export & verify. Check: the quick-mesh rocker's exported STL verified
at 133.3 g, safety factor 10.0 and 0.103 mm against the optimizer's own 10.4 and 0.0945 mm; in node its safety factor
went 12.8, 12.2, 11.5 at 3,700, 10,800 and 19,600 elements (the optimizer: 10.4).
**Frequency** (`modes` in `simp3d.js`, `TopoRun.modes` on a CPU worker of its own, setting `fmin` in Hz): the lowest
natural frequency of the 0/1 part held at its fixtures, lumped mass (an empty element is not in the model, so no false
modes), inverse iteration on the multigrid-CG solves (warm started at v / w^2; 3 to 8 steps). `check.mjs` checks it on
the cantilever against Euler-Bernoulli: 99.5-100.1 % at 1, 2 and 4 elements deep. With Minimize mass it is a limit like
the safety factor's; with the other goals a result under it has material added back (volume fraction x (fmin / f1)^2,
up to 4 times, the projection softened to beta 2 first: at full sharpness the design has no sensitivity off its edges
to grow, and the optimality-criteria bisection ran its multiplier to 0 (0 / 0); it now stops before). Worked out only
with a limit set, and always in Export & verify. Rocker, quick mesh: solid design space 663 Hz, optimized at 25 %
800 Hz (2.7 s); with an 850 Hz limit it came out 164.9 g and 898 Hz (from 133.3 g).
SIMP on a voxel grid of 8-node hexahedra, solved in parallel Web Workers, for the stiffest
part at the material kept or the lightest that keeps a safety factor on yield; the surface exports as STL and the new
part's mass goes into the car. **Drawing ↗** (also on the workspace's Topology tab and on each imported part in Build)
sends the part to the **Drawings** page (`drawings.html`, see *Drawings* below); `assets/ws/topo/drawing.js` makes the machinist's drawing in the team's SolidWorks layout: A4 sheets with the zone
border and UConn title block (part, number, parent assembly, drawn by, material, rev, sheet), three sheets laid out
like the team's CT-17 upright drawing. Sheet 1: the front view and the views around it (left / right / bottom for a CAD
part, top / right for a plate) with hidden lines removed, a shaded isometric, hole callouts (⌀, fit tolerance, THRU,
X2), hole positions from datum hole A, face depths, boss radii, plate thickness with flatness / parallelism to datum A.
Sheet 2: section A-A, hatched, with a stepped bore's diameters and shoulder widths. Sheet 3: a line isometric with
"concentric holes" notes, the hole or pickup table and notes (material, edges, the optimizer's mass and safety
factor). Print / Save as PDF, SVG per sheet, **DXF (edit in
CAD)**: one editable R12 DXF per sheet, in sheet mm, with real lines, circles, polylines and text on layers VISIBLE,
CENTER, DIM, HATCH, ANNOTATION, TEXT, TITLE and BORDER, so a change can be made in SolidWorks (File > Open, type DXF,
*Import to a new drawing*), AutoCAD or DraftSight; and for plates the profile as DXF (mm, holes as circles) for CAM or
water-jet, which can also be sketched and extruded back into an editable part. Each solve is conjugate gradients with a geometric multigrid preconditioner (Galerkin
coarse grids, Chebyshev smoothing, W-cycle; a thin plate's thickness is not coarsened, the other two directions are); a Heaviside projection sharpened in steps makes the part solid / void, and
its reported stress and stiffness are those of that 0/1 part. On a CAD body each pickup's boss is the body's own
material around the pin, so bores and clevis gaps stay empty. An imported body is fitted to the part by its own
geometry (`assets/ws/topo/holes.js`): its round bores are found (the axis its faces turn about, a circle fit, faces
looking in, most of the way round; a clevis's two ears are one hole), and the body is turned, moved and if need be
mirrored so the bores sit on the part's pickups. Every way three (two) pickups' spacing matches three (two) bores' is
tried; the pose that lands the most pickups on a bore of their size wins and all matched pairs refine it. Each
matched pickup then moves onto its bore and takes its axis, diameter and length: the boss is the body's material round
that bore along its length, and the support or load acts on the bore's wall. The panel says how many pickups matched
and how far apart (rms); with no match the body is centred on the pickups to line up by hand. For a custom part,
"Pickups from its holes" puts a pickup on each bore (the largest held, the others loaded: type their forces). The 3-D
views show the part square and centred in its own axes (u, v, w, from the part's frame: w along the pin or through
the plate; (0, 0, 0) at the middle of its pickups, `core.viewFrame`); "Car axes (0, 0, 0)" shows it where it sits on
the car, with the car's origin and axes drawn. Exports (STL, drawing) stay in car axes. A box around pickups that lie in one plane (a rocker,
a wishbone) is a plate of the set thickness (12.7 mm by default) with the pins' bores cut through it and a boss ring
round each; supports and loads act on the bore's ring. "Machined from plate" (the default) keeps one profile through
the part's thickness (its third axis: the rocker's pivot axis), for a part you mill or water-jet, and the final part
is drawn and exported as that profile extruded through the plate: the outline smoothed as a signed distance, the
bosses filleted on, the bores true circles, flat faces (`machined()` in `topo/mesh.js`); its mass is that solid's.
Too small a volume fraction for the bosses plus members is refused with the least that works. Plate thickness,
volume fraction and material are per part: each part starts from its design hint in the loads file (`design` in
`parts3d`: a swan neck 6.35 mm at 12 %, a frame tab 4.8 mm 4130 at 50 %, a wishbone 9.5 mm) and keeps any value
set for it; a large thin plate is meshed two or one element through. A plate held at two or more bolts has each bolt
finer than the mesh as a pin on its axis, so the bolts share the moment. The final 0/1 part joins any held or loaded
boss the threshold left as an island (a member thinner than the filter can stay grey) along the densest path through
the design (`solid01` in `topo/simp3d.js`); its stress and mass are of that joined part. A frame tab is one plate of a
double-shear clevis (half the pickup's force, four an axle). The swan necks
carry half their wing's downforce and drag at the lap's top speed plus its mass in a bump, braking and cornering (and,
front, the aero binder's 150 / 50 lbf design load); the frame tabs what the links put on the chassis, welded to the
nearest tube of `IC/data/frame`; the caliper bracket the brake torque over the rotor's radius; the pedal 2000 N (FSAE).
The wing mounts' bolt and frame positions, the caliper's place and the pedal box are ASSUMED in `fsae_vd/topology.py`
(`WING_MOUNT`, `CALIPER`, `PEDAL`). Materials include carbon laminates (2x2 twill, plain weave, 5-harness satin, UD
T700 and M40J quasi-isotropic, forged carbon) as in-plane properties with a design allowable, for parts cut from
carbon sheet; the wing designer's skins and endplates, the frame tubes and the suspension links have carbon options. The page reads STL and OBJ; the workspace also reads STEP, IGES and glTF and has a
three.js view. The settings are shared between the two.

## Pre-computed data

Three parts of the site come from tools that need software or files this repository does not hold (CasADi with
IPOPT, the CFD solver, the CAD). Their output is committed here and the build leaves it alone; the tools
(`export_mb.py`, `export_cfd.py`, `export_wings.py`) live on `main` in `web/`:

| file | what | tool |
|---|---|---|
| `assets/data/mb/ic.json` | minimum-lap-time runs of the IC car | `export_mb.py` (CasADi + IPOPT) |
| `assets/data/cfd/*.json` | 3-D CFD flow replay | `export_cfd.py` (the CFD solver, numba, wing STL files) |
| `assets/py/wing_sections.json` | wing sections cut from the CAD | `export_wings.py` (the CFD geometry tools, wing STL files) |
| `assets/data/input_effects.json` | which inputs change the simulation (see "Inputs the simulation ignores") | `export_input_effects.py` (runs every input through the bridge, about an hour per car) |

## The workspace

`workspace.html` is the SolidWorks / RaceStudio / ANSYS-style front end (Design, Data, Subsystems, Simulate; see
`assets/ws/README.md`). Its Subsystems workspace shows every page of this site, embedded (`index.html?embed=1`), working
on the workspace's inputs, undo history, runs and engine. The Simulate toolbox and schematic open the page where each
analysis runs.

## Inputs the simulation ignores

Every field of the car's config files is an input on the site, but the lap model does not read all of them.
`assets/data/input_effects.json` tags each input that does not change lap times; both pages read it when a car loads:

| effect | meaning | on the site |
|---|---|---|
| `unused` | changes nothing: lap times, results, page data or the transient check | hidden from Inputs, Quick adjust, sweeps and the optimizer; "Show … not used" brings them back |
| `estimator` | a BMS state-estimator setting (`pack:filter`, `sensors`, `clean`, ...), used on logged data only | hidden, as above |
| `display` | no change to event times; changes other results or the page's plots (brake temperatures, tables, points) | shown, tagged "no lap-time effect" |
| `transient` | changes only the transient check on the Multibody page | shown, tagged "transient check only" |

An edited input is always shown, so saved designs keep working. Re-run `web/export_input_effects.py` (on `main`)
after a change to the model or a config: an input the model starts reading must lose its tag.

## Adding a visual

In `assets/js/app.js`, add one line to the list of visuals:

```js
V("aero", "my_id", "Title", "One-line description.", (body) => { /* draw into body */ }, { wide: true, off: true });
```

`off: true` means it starts switched off; the visitor turns it on with its chip. If it needs new data,
return it from `run()` in `assets/py/lapsim_web.py`.

## Limits

* Multibody optimal control (CasADi / IPOPT) and the CFD solver (Numba) do not run in a browser: both are pre-computed
  (see "Pre-computed data").
* `.xrk` logs: export the session to .csv from RaceStudio. Fitting tires from TTC data is not on the site.
* First run downloads about 40 MB (cached after). Needs a browser with WebAssembly: current Safari, Chrome, Firefox.

## Drawings (`drawings.html`)

Its own area next to the Workspace and Data (title-bar links on every page). Machining drawings of the parts designed in
the lap sim or imported from CAD, kept in the browser (IndexedDB `lapsim-drawings`, `assets/dw/library.js`).

- **Where parts come from.** Topology's *Drawing ↗* (site page and workspace tab) and Build's *Drawing ↗* save the part
  and open it here (`openDrawing` in `drawing.js`). The page also lists the Build workspace's imported parts (IndexedDB
  `lapsim-builder`). *Import part…* (or a file dropped on the page) reads STEP / IGES, SolidWorks .SLDPRT / .SLDASM,
  STL, OBJ, GLB / glTF (`assets/ws/meshio.js`, shared with Build and Topology), guesses the units (changeable), finds
  the round bores (`topo/holes.js`) and puts the largest face toward the viewer.
- **Editing.** Every element is drawn from its defaults plus the drawing's edits (`edits.info / orient / holes / items /
  annos`), so nothing is baked in. Click to select (the drawing tree lists everything, with hide / show), drag to
  move, arrow keys nudge, Delete hides or removes, Ctrl/⌘ Z / Y. Views move with their dimensions; a hole dragged or
  typed moves the hole (its dimensions, callout, table row and the DXF profile follow); a hole-position dimension's
  value drives the hole. Dimensions: shown value (a typed value is underlined, not to scale), decimals, prefix /
  suffix, tolerance (none, symmetric, deviation, limits, basic, reference), line offset, text slide. Hole callouts:
  diameter, thread spec, depth, tolerance for the whole group. A typed press-fit size (⌀2.8333 ±0.0005 on a bore
  measured at ⌀2.8346) can drop its not-to-scale underline. The section line: vertical or horizontal, position, which
  half to look at. GD&T frames (14 characteristics, drawn, so they print in
  any font), datums, section line position, notes, general tolerance block, hole table heading, title block (part,
  number, parent, drawn / checked by, material, finish, rev, car, team line). Drawing settings: units, decimals,
  scale, paper, which views, hole positions (baseline, ordinate, table only), hole count style (THRU X2 or 2X), default
  hole tolerance, front face, turn, levelling, squaring to the bores (a CAD part modelled slightly off its axes), datum
  (auto, corner or any hole). Add: notes, leaders, linear dimensions (ends snap to holes and to view corners),
  angle dimensions,
  GD&T frames, datums, balloons, surface finish, centre lines, holes.
- **Export.** PDF (vector, written by `toPDF` in `drawing.js`, every sheet, A4 / A3 / A2 / Letter / Tabloid / ANSI C),
  Print, DXF per sheet (layered R12), DXF profile (CAM / water-jet), SVG, PNG (300 dpi), STL of the part, and the
  drawing file (`.drawing.json`: part + edits; Import re-opens it).

