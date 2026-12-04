# Where each analysis on main lives on the site

Everything below is under **Analyze** in the top menu. The menu groups pages by subsystem and lists every analysis card
on each page. Type in its search box to find a card. Each card has its own link, `#<car>/<page>/<card id>`. Opening it
goes to the page, switches the card on if it was hidden and scrolls to it. Cards for one car only (IC or EV) appear in
the menu only for that car.

| On main | What it does | On the site |
|---|---|---|
| `IC/notebooks/vehicle_dynamics.ipynb` | events, g-g, limits, load transfer | Full-car sim; Tires & grip; Lap explorer |
| `IC/notebooks/tire_dynamics.ipynb`, `tools/tire_dynamics_demo.py`, `tools/tire_braking_check.py` | tire deformation, slip dynamics, temperature, braking with lock-up | Tires & grip → **Dynamic tires around the lap** (new) |
| `IC/notebooks/suspension/0–2` | hard points, kinematics, rods and rockers, springs | Suspension → hard-point editor, kinematics cards, link lengths |
| `IC/notebooks/suspension/3_members_materials_loads.ipynb` | link forces, tube stress and buckling | Suspension → **Link loads and tube safety factors** (new) |
| `IC/notebooks/suspension/4_compare_and_sweep.ipynb` | design variants and sweeps | Studies → Sweep one input; Garage → Compare |
| `IC/notebooks/compare/00–14` | 15 subsystem variant comparisons | Garage → Compare (variants are cars); Studies → Sweep; Studies → **Which inputs move the lap** (new: the compare notebooks' `lap_effect.csv`) |
| `IC/notebooks/powertrain.ipynb` | engine, VE, gearing, driveline losses, cooling and fuel | Powertrain; Cooling & fuel |
| `IC/notebooks/aerodynamics.ipynb` | component aero, wings, balance | Aero (wing studio, wing designer, endplates, loads) |
| `IC/notebooks/cfd_*.ipynb` | CFD cases and their effect on the lap | Aero → 3-D flow replay (results exported by `web/export_cfd.py`); Fluent itself does not run in a browser |
| `IC/notebooks/frame.ipynb` | spaceframe beam model, torsional stiffness | Chassis & frame (editor, 3-D, tubes, sizes, materials) |
| `IC/notebooks/multibody/` | time-domain car, minimum-lap-time solve | Multibody (transient check runs live; the CasADi/IPOPT optimum is pre-computed by `web/export_mb.py`) |
| topology (`fsae_frame` topology) | rocker / upright topology optimisation | Topology |
| `fsae_vd` brakes | balance, rotor temperature, repeated stops | Brakes |
| sensitivity, optimiser, trackside adjust | which inputs matter, set-up search | Optimize |
| log import (RaceStudio CSV) | predicted vs measured | Optimize → Predicted against measured: a logged run |
| `ev/notebooks/ev_lapsim.ipynb` | EV motor, accumulator, energy | EV car: Powertrain; Accumulator; Studies (power limit, reduction ratio) |

## Full-car simulation, scored at Michigan

The **Michigan 2026 scorecard** (first card under Full-car sim) scores the run with the official 2026 best times
(`events.tmin_*`, and the efficiency limits in `scoring:` of `ct17_powertrain.yaml` / `ct17ev_powertrain.yaml`).
It sets each event beside what the CT-17 did there, and ranks the total in the real 2026 field. That field is in
`assets/data/competition/michigan2026.json`, read from the official results PDFs. Static events use the CT-17's
actual 2026 scores. For the EV, **Endurance strategy** (`lapsim_web.endurance_strategy`) sweeps the endurance power
limit and picks the one that scores the most endurance + efficiency points while finishing.

## Whole-car optimisation

**Optimize → Optimize the whole car for its track** works on one or more cars: the inputs on screen, and any car in
the Garage, so older cars count once they are added there. For each car it runs three steps:

1. **Screen** (`lapsim_web.optimise_screen`): every chosen design input alone, at the bottom and top of its range.
2. **Search** (`lapsim_web.optimise_search`): SciPy differential evolution over the inputs that helped most. Teeth
   stay whole, and inputs with fixed settings (springs, diff preload) stay on those settings.
3. **Check**: the best set is run on all four events and scored at Michigan 2026.

The goal is Michigan points (three short events, or all four plus efficiency), or the fastest autocross or endurance
on a chosen track. The design choices and their ranges are in `DESIGN_SPACE` in `web/bridge/lapsim_web.py`. They
cover set-up, layout, aero placement and powertrain. Measured properties (tire grip, engine VE, drag coefficients,
mass) are left out, because an optimiser only learns "more is better" from them. A result can be opened in the car
or saved to the Garage.

## Wing studio

The first card on **Aero** designs a wing step by step, in the look of the wing story (navy blueprint, mono tags,
chapter bar), and works out the story's information for the wing you design (`assets/js/wingstudio.js`):

1. **Sections**: each element's airfoil (the CAD, a NACA 4-digit code or pasted coordinates), its thickness, camber
   and chord. The view shows the section, the CAD section dashed, the camber line and where it is thickest.
2. **Angles**: each element's angle of attack, flaps together, and the gap and overlap to the element ahead. The
   narrowest slot gaps are measured live.
3. **Mesh**: panels per section (cosine spaced, dense at the leading and trailing edges), the grid the air is sampled
   on, the room around the wing, air speed, and the road under the front wing.
4. **Results**: downforce of the whole wing, pressure along each element, the slots and each element's share of the
   load, the tip vortex and induced drag, endplate height, ground effect (front wing), and **On the lap**. That writes
   both wings into the car's aero inputs (downforce, drag, mass) and runs the full-car simulation.
5. **Flow & drag**: the air around your wing (particles or the pressure field), the drag broken into skin friction and
   induced drag, and the whole car: both wings on its side view with their downforce, induced drag, centre of
   pressure and front balance (this replaced the 2-D lattice-Boltzmann wind tunnel).

How the numbers are made: `lapsim_web.wing_stack` and `wing_flow` solve each stretch of span with the 2-D panel
method on your meshed sections. `wdFinite` corrects for the span and endplates (effective aspect ratio
AR(1 + 1.9 h/b), lifting line). `_profile_drag` estimates skin friction (turbulent flat plate × form factor). Every
result is set beside the CAD wing solved on the same mesh, so the change is like for like. The model has no
viscosity, so nothing stalls; trust the change between designs more than the absolute load.

The design is the wing designer's: changes made in either one show in the other.

## The engine studio (Powertrain page, IC)

The restricted R6 animated cycle by cycle, in the wing studio's look: 1 the engine turning, 2 the cycle (p-V loop,
pressure against crank angle for all four cylinders, burn, valve lifts, knock), 3 crank torque, 4 the dyno, 5 a
standing start through the six gears on the pneumatic paddle shifter, drawn on a dash.

The model is `IC/fsae_pt/cycle.py`, a crank-angle model on top of the mean-value engine the lap uses
(`fsae_pt.engine`). The mean-value model sets the air each cylinder traps (20 mm restrictor, plenum, VE with the
runner and primary tuning). The cycle model resolves one cycle: slider-crank geometry, intake at plenum pressure,
compression from IVC, a Wiebe burn from the spark, expansion, blow-down and the exhaust stroke. The share of the
fuel's heat that does work is fitted per rpm so that at the base settings (config compression ratio, best spark, base
burn) the gross work equals the mean-value model's; spark, burn and compression ratio then move the work through the
cycle itself. Knock is a Livengood-Wu integral of the Douaud-Eyzat ignition delay in the end gas. The crank torque is
each cylinder's pressure × piston area × dx/dθ, plus the reciprocating inertia, firing 1-2-4-3 on a flat-plane crank.
Con-rod length, valve events and lifts, burn duration and reciprocating mass are ASSUMED (`CycleSettings`).

The bridge's `engine_cycle()` returns one operating point, the full-throttle curves (with the settings and for the
car as it stands), a spark sweep and the motor dyno; `engine_launch()` runs `accel_run` on a 150 m straight.
"Put into the car" writes the restrictor, fuel, lambda, runner and primary lengths and rev limit as powertrain
inputs, and spark, burn and compression ratio as `engine.torque_scale` (their full-throttle torque from 6000 rpm up
over the base model's).

The engine is calibrated to the spec sheet's 85 hp: `engine.spec_power` in `ct17_powertrain.yaml`, met at the
dyno correction air (101.325 kPa, 25 °C) by fitting `eta_indicated` (now 0.4142, `calibrate.fit_spec_power`). At the
track's 95.9 kPa the same engine makes 79.0 hp, next to the motor dyno's 79.2 hp. Every lap, the multibody car and
the optimal-control lap use this engine.

## The differential studio (Powertrain page, IC)

The Drexler FSAE V3 limited-slip differential, in the wing studio's look (`assets/js/diffstudio.js`): 1 a section
through the diff turning (sprocket and housing, cross pins in the ramp notches, pressure rings, plate packs, side
gears, halfshafts), with each rear tire's force, whether the plates slip, the ramp unrolled and the car from above
with the yaw moment; 2 lock torque and torque bias ratio against axle torque on the drive and coast ramps; 3 one
corner at the skidpad's speed swept from full lift to full throttle, with an open diff and a spool beside it;
4 a lap driven by the quasi-steady model and by the multibody car (`fsae_vd.multibody.Chassis`); 5 event times and
points through the preload or ramp options.

The model is `fsae_pt.drivetrain.Differential`: lock torque = preload + L·|T|, L = lock-up at 45° / tan(ramp)
(0.51 from the binder), so 43 N·m and 60° / 45° give bias ratios of 1.83 on power and 3.08 off power. The same model
now drives the multibody car: `Chassis` splits the rear drive with `split_scalar` (quasi-steady fast path) or
`torque_split` (wheel speeds), and the CasADi corner models (`chassis_corner_sym`, `fsae_mbd.car_sym`, `car`) with
the smooth `drexler_torques`. The bridge's `diff_curves()`, `diff_lap()` and `diff_sweep()` feed the studio; "Put into
the car" writes `pt:differential.type`, `.preload`, `.drive_ramp_deg` and `.coast_ramp_deg`.

The Multibody page lists what each studio (engine, differential, wings, topology) has put into the car, and the
transient check plots each rear wheel's drive force, the torque across the diff, its lock torque and its yaw
moment. The minimum-lap-time solve lumps each axle, so the differential does not act there; its engine limit is the
85 hp engine.

## The suspension studio (Suspension page, both cars)

The suspension in the wing studio's look (`assets/js/suspstudio.js`), seven chapters:

1. **Kinematics**: one axle from behind in bump or roll, solved in 3-D from the OptimumK hardpoints
   (`fsae_vd.hardpoints.Corner`): arms, upright, tie rod, pull rod, rocker and damper, the front-view instant
   centres and the roll centre they make, and camber, toe (bump steer), roll centre, half track and motion ratio
   against wheel travel.
2. **Steering**: the front corner from the side (caster, mechanical trail, side-view instant centre, anti-dive;
   anti-squat and anti-lift for the rear), the steering axis from the front (KPI, scrub radius), Ackermann from above,
   and the camber that caster and KPI add with steer.
3. **Springs & roll**: the body rolling about the roll centre on springs, bar and tires; roll stiffness split
   (springs, ARB, with the tires in series), wheel and ride rates, ride frequencies, roll gradient, and pitch against
   longitudinal g on the anti geometry.
4. **Dampers**: a quarter car (corner sprung mass, unsprung mass, wheel rate, tire rate, split bump / rebound
   damping from the damping ratios) over a 25 mm cosine bump at 12 m/s: body, wheel, tire load (0 = airborne), the
   damper force-velocity line and the road-to-body and road-to-wheel transmissibility.
5. **In a corner**: `vehicle.state` at 15 m/s swept in lateral g: each tire's load, camber to the road and μ, the
   lateral load transfer split into geometric (roll centre), elastic (springs and bar) and unsprung parts, the front
   share of it, and which axle limits first at 10-25 m/s.
6. **Around a lap**: the transient check (`fsae_vd.multibody`) on one event with the studio's settings: roll, pitch
   and wheel loads against the quasi-steady lap.
7. **Setup**: event times and points through the spring rates and ARB blades of `adjustability`, or static camber.

Settings: spring rate, ARB blade, static camber, camber shim, tie-rod and pull-rod length change (trackside
`adjust.*`: toe and ride height through the linkage), bump and rebound damping ratio, per axle. Bridge
`susp_studio(car, settings, overrides)` and `susp_sweep()`; "Put into the car" writes them as `vehicle:` inputs, which
the lap, the transient (multibody) check and the Multibody page's studio card read.

## The wing story (kept, not on the site)

The animated, recordable version (`assets/js/wingstory.js`, data in `assets/data/wingflow.json`) is kept for videos.
Open the site with `?wingstory` in the address (for example `index.html?wingstory#ic/aero`) to show it and record
the rear or front wing as MP4, 16:9 or 9:16.

## Race

**Race** (`assets/js/race.js`) runs up to four cars as ghosts on one event: your last run, the baseline, and any Garage
car (simulated in the browser when picked). Each car moves along its own simulated lap, so the map, the live gap and
the speed and gap traces show where one car gains on another. All cars follow the same centre line; it is not a
racing line. A gap under 0.1 % of the lap is called too close to call. Cars whose lap for that event is a different
length (IC and EV endurance) are left out of that race, with a note.

## Not on the site, and why

- **`tools/brake_analysis.py` (AiM `.xrk` files)** reads logs with `libxrk`, a compiled package the browser's Python
  (Pyodide) does not have. Export the run as CSV from RaceStudio and use Optimize → logged run.
- **`IC/fsae_batt` / `ev/fsae_ev_bms` live estimation** needs cell logs from the car. The EV accumulator model itself is
  on the site.
- **The interactive notebook panels** (`*/panel.py`, ipywidgets) are replaced by the site's own controls.
