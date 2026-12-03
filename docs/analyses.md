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
| `IC/notebooks/aerodynamics.ipynb` | component aero, wings, balance | Aero (wing designer, virtual wind tunnel, endplates, loads) |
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
   induced drag, and the 2-D wind tunnel of the whole car with your wing in it.

How the numbers are made: `lapsim_web.wing_stack` and `wing_flow` solve each stretch of span with the 2-D panel
method on your meshed sections. `wdFinite` corrects for the span and endplates (effective aspect ratio
AR(1 + 1.9 h/b), lifting line). `_profile_drag` estimates skin friction (turbulent flat plate × form factor). Every
result is set beside the CAD wing solved on the same mesh, so the change is like for like. The model has no
viscosity, so nothing stalls; trust the change between designs more than the absolute load.

The design is the wing designer's: changes made in either one show in the other and in the wind tunnel.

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
