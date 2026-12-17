# The Garage catalog: adding your team

The Garage holds every team's cars on one vehicle model (UConn's CT-17 IC or CT-17 EV model). A car is a **base
model plus the inputs that differ from it**. That means any car in the catalog can be opened, run on all four events and
compared with any other.

## Three ways to add a team

1. **In your browser only.** In the Garage, click **New team**, then **Add car**. Fill in the numbers you have; anything
   left blank keeps the base model's value. Teams and cars made this way stay in that browser (IndexedDB) until you
   export them.
2. **Share a pack file.** Click **Export pack** on your team. You get `<team>.lapsim-pack.json`, or a `.zip` if any
   CAD or other binary files are attached. Anyone can load it with **Import pack**.
3. **Put it in the shared catalog** so everyone sees it when they open the site:
   - **Other teams:** open a pull request on `uconnformulasae/PLS` (branch `main`). It should add
     `assets/data/catalog/<team-id>.json` (your exported pack) and one line in `assets/data/catalog/index.json`:
     `{ "id": "<team-id>", "file": "<team-id>.json" }`.
   - **People with write access** (signed in on the Team page) can click **Publish** instead. It writes the same two
     files to the repository directly.

   Text attachments (hard points, frame tubes, dyno CSV, `.tir`, YAML) go inside the pack. Other files up to 10 MB
   (drawing PDFs, pictures, small CAD) are written next to it, to `assets/data/catalog/files/<team>/<car>/`, and the
   pack points at them with a `url`. Bigger files (a full-car SolidWorks assembly) stay in the browser and in the
   exported `.zip`: GitHub is not the place for them.

## Adding a car from its CAD files

**Import car files** in the Garage takes a car straight from what a team already has: the CAD zip, a SolidWorks
assembly (`.SLDASM`), drawings as PDF, pictures (or several of these at once).

- From the assembly it reads the preview picture SolidWorks saves in the file (it becomes the car's picture, margins
  cropped) and the number of parts. An assembly keeps its parts' shapes in the part files, so a lone `.SLDASM` gives
  no 3-D geometry and no dimensions.
- The name and class are guessed from the file names (`15IC` -> CT-15 IC). It opens the Add car form as a record with
  those filled in, and a button to open each drawing: type the wheelbase, track and other specs from it.
- **Add the car** attaches the files: the final drawing (drafts are left out when a file says "final"), the
  assemblies, the pictures. A SolidWorks drawing (`.SLDDRW`) gives the picture of its first sheet when nothing
  better is there; pick another sheet, crop and restyle it with **Picture**.
- Then **Publish** (write access) or **Export pack** and a pull request puts it in the shared catalog, as above.

The CT-15 IC in UConn's pack was added this way from the A0-15IC full car model zip.

A true side profile can also be drawn from a full-car assembly that saved its 3-D display meshes, with the
sim repository's reader: `python tools/sw_read.py "<car>.SLDASM" --profile car.png --color "#2dd4bf"` (in
`PLS-sim/IC`; see its README). The CT-17 EV picture was made this way. Put the PNG in
`assets/data/catalog/img/` and set the car's `"image": {"kind": "upload", "src": "assets/data/catalog/img/<file>.png"}`.

## Pack format (version 1)

```json
{
  "format": "lapsim-team-pack",
  "version": 1,
  "team": {
    "id": "esr", "name": "Example State Racing", "school": "Example State University",
    "location": "City, Country", "site": "https://…", "colors": { "primary": "#1b2a4a", "accent": "#ee6921" }
  },
  "cars": [
    {
      "id": "esr-25", "name": "ESR-25", "year": 2025,
      "base": "ic",                      // "ic" or "ev": which vehicle model it runs on
      "status": "built",                 // built | design | concept
      "notes": "Where the numbers come from",
      "overrides": {                     // model inputs that differ from the base, in SI units
        "vehicle:mass.mass_no_driver": 225,
        "vehicle:aero.calib_ClA": 2.4
      },
      "wings": null,                     // optional: the wing designer's state (Aero page)
      "events": { "autocross": { "time_s": 47.01, "points": 60.2 } },   // optional: results of a saved run
      "files": [                         // optional attachments
        { "name": "front.csv", "kind": "hardpoints", "text": "…" },     // small text files inline
        { "name": "rear_wing.stl", "kind": "cad", "path": "files/esr/esr-25/rear_wing.stl" }   // zip only
      ]
    }
  ]
}
```

- **`overrides`** use the same keys as the site's **All inputs** page and as `site_changes.json` from **Import & export**.
  For example, the quick-add form writes `vehicle:mass.mass_no_driver`, `vehicle:mass.front_weight_fraction`,
  `vehicle:mass.cg_height`, `vehicle:geometry.wheelbase`, `vehicle:geometry.track_front` / `track_rear`,
  `vehicle:tires.tire_radius`, `vehicle:aero.calib_ClA` / `calib_CdA`, and, by base, `pt:intake.restrictor_diameter`,
  `pt:final_drive.*_sprocket` (IC) or `ev:motor.peak_torque`, `ev:motor.peak_power`, `ev:motor.max_rpm`,
  `pack:limits.max_power` (EV).
- **Geometry** goes in as `geom:hardpoints` and `geom:frame`, the same as on the Import & export page. Clicking
  **Attach** on a car card with an OptimumK hard-point export or a frame-tube CSV converts it into these overrides.
- **`events`** are written by **Save results** after you open the car and run the simulation. A car with no
  `events` shows "run it".

## Past cars: records

A past car does not have to be the CT-17 plus edits. In **Add car** pick **Record** (the default; the "Older UConn
cars" card opens it for CT-14 to CT-16): type the specs you have and, if you have them, the times and points it scored
at competition. Blanks stay blank, nothing is filled in from the CT-17, the car is not simulated, and the baseline cars
are not changed. **Simulate** on its card puts its specs on the CT-17 model when you want a simulated comparison (the
record keeps its competition results). **Edit** changes a local car later.

```json
{ "id": "ct16-ic", "name": "CT-16 IC", "year": 2025, "base": "ic", "status": "built",
  "sim": false,                                   // a record: not run on the model
  "specs": { "vehicle:mass.mass_no_driver": 228 }, // same keys as overrides, SI units, only what is known
  "events": { "autocross": { "time_s": 52.1, "points": 88.4 } }, "results": "competition" }
```

The ghost race and the whole-car optimizer list only simulated cars. Only `"baseline": true` cars (CT-17 IC and EV)
show the pre-computed baseline results without a run.

## Pictures and final results

Every car can carry two more optional fields (Picture and Final results on its card):

```jsonc
"image": { "kind": "wireframe" },                        // drawn live from the model: frame, suspension, wheels, body, wings
"image": { "kind": "upload", "name": "ct17.png", "data": "data:image/png;base64,..." },   // resized to 1200 x 800 at most
"image": { "kind": "upload", "name": "ct15.png", "src": "assets/data/catalog/img/ct15-ic.png" },   // or a picture file on the site
"files": [ { "name": "drawing.pdf", "kind": "drawing", "size": 459576, "url": "assets/data/catalog/files/uconn/ct15-ic/drawing.pdf" } ],
"final": [ {                                             // one entry per competition, newest last
  "comp": "FSAE Michigan 2026", "date": "2026-05-16", "place": 4, "field": 111, "total": 793.3,
  "events": { "autocross": { "time_s": 40.508, "tmin_s": 39.031 }, "efficiency": { "points": 35.8 } },   // raw times + best time
  "statics": { "cost": 84.4, "presentation": 69.6, "design": 80 },
  "penalties": [ { "event": "autocross", "kind": "cone", "count": 2, "seconds": null, "reason": "slalom" } ],
  "laps": [63.2, 62.8], "notes": "…", "result": { "times": {…}, "points": {…} } } ]
```

Penalty kinds: `cone`, `off_course`, `missed_slalom`, `time` (seconds added), `points` (deducted from an event or
`"overall"`) and `dnf`. `seconds` empty uses the FSAE default (cone 2 s, skidpad cone 0.25 s, off course / missed
slalom 20 s). The same rules are in `assets/js/penalties.js` and the lap sim's `IC/fsae_vd/penalties.py`: change both
together. A record's card shows its latest final results.

## Limits to know

- Every car runs on UConn's vehicle model. A different engine, tire or aero concept counts only as far as these inputs
  describe it. Dyno sheets, `.tir` files and CAD files are kept with the car but do not change the model yet; Phase 3
  (the 3-D builder) adds that.
- The site has no accounts. Local teams live in one browser until exported.
- Interface ideas for the Garage follow ModVision 3D (<https://modvision3d.com/drive-and-race-your-build>); see the
  README.
