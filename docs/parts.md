# The parts library and the Full car studio

The **Full car** studio (Studios, last card) draws the whole car in one model and lets you pick a subsystem to light it up. It draws two things together:

- **The model.** These are the parts the other studios already build from the car's inputs: frame, suspension, brakes, engine, gearbox, diff, cooling, wings and wheels.
- **The CAD.** These are the team's own parts from the **parts library**, placed where they sit on the car.

The **Show** switch in Controls picks the model, the CAD, or both.

## Where the parts live

```
assets/data/parts/
  index.json                 every car and every part (the manifest)
  ct15-ic/                   one folder per car
    <subsystem>/<part>.bin   the display mesh, simplified (LPM1, a few kB each)
    <subsystem>/<file>       the original CAD file, only if it was published "with the CAD files"
```

`index.json` has `{"format": "lapsim-parts", "version": 1, "cars": [...]}`. Each car is `{id, name, base: "ic"|"ev", year, from, parts}`. Each part is:

| field | what it is |
|---|---|
| `id`, `name`, `number` | the part, its name as in SolidWorks, and its team number (`221-02-15IC`) |
| `subsystem` | aero, wheels, brakes, electrical, cooling, powertrain, suspension, driver, chassis, other |
| `mesh`, `file` | its `.bin` mesh, and the CAD file if published |
| `instances` | where it sits on the car: one 4×4 matrix (column-major, m) per copy |
| `place` | a hand placement for a part that came without an assembly: `{x, y, z (mm), up, turn, mirror}` |
| `size`, `volume`, `material`, `mass` | read from the CAD where the file has them |
| `status`, `from` | `new`, `carried` (from the last car, unchanged) or `revised`, and the part it came from |

The car's axes are the studios' axes: x forward, y left, z up, in meters. The origin is on the ground under the front axle center.

## Adding parts

Open **Studios → Full car → Controls → Add parts**, then drop in as many files as you like. It reads SolidWorks parts and assemblies, STEP, IGES, STL, OBJ and glTF.

- **A whole-car assembly** (for example `A0-15IC Full Car Model.SLDASM`) is split into its parts, already placed:
  - The car is placed from its four tires: they set the ground, the axles and the front (the CT-15 IC file reports "placed from the 4 tires").
  - The file name says which car it is (`15IC` goes to the CT-15 IC), and that car is made in the library if it is not there yet.
  - Fasteners (bolts, nuts, washers, rivets, spacers) and parts under 12 mm are left out.
  - Hidden parts are kept, since designers hide parts to keep SolidWorks fast. A hidden copy is dropped only where a visible version of the same part sits in the same place.
  - The CT-15 IC assembly (95 MB) took about 30 s and gave 337 parts, about 4 MB of meshes. It is in the repository as `ct15-ic/`, meshes only (no CAD files).
- **A single part** comes in unplaced. Use ⌖ on its row to give it a position (mm, in the car's axes), which way is up, a turn, and a mirror for the other side.
- **Subsystems** come from the team part number first, then the name:

  | number | subsystem |
  |---|---|
  | 1xx | chassis |
  | 2xx | suspension (the wheel and tire of a 22x corner go to wheels) |
  | 3xx | powertrain (32x fuel, and radiators or pumps, go to cooling & fuel) |
  | 4xx | electrical |
  | 5xx | brakes |
  | 6xx | aero |

  Change any part's subsystem with its row's menu.

Parts you add stay in **this browser** until they are published.

## The design cycle

**Controls → Design cycle → Start the next car…** makes a new car, such as the CT-18 IC from the CT-17 IC. Every part is carried over as `carried`; no files are copied, since the new car points at the old car's meshes. Then add the new car's parts as they are designed. A part with the same name or team number in another year replaces the carried one and is marked `revised`; for example, `110-16 Lower Fire Wall` replaces `110-15 Lower Fire Wall`. Anything else is `new`. The table on the Diagram tab counts new, revised and carried parts per subsystem, so you can see how much of the car has moved on.

## Sharing

- **Publish to the repository.** This needs the team sign-in with push rights. It writes the meshes, and optionally the original CAD files (each up to 45 MB), into `assets/data/parts/` in one commit, then merges `index.json`. **The repository is public:** anything published there can be downloaded by anyone. Publish only CAD the team is happy to share.
- **Download zip.** This saves the same folder as a zip, for a commit by hand or to keep the CAD out of the public repository.

## Code

| file | role |
|---|---|
| `assets/ws/partlib.js` | reads CAD into parts; classify, simplify, mesh format, browser store, design cycle, publish, zip |
| `assets/js/carstudio.js` | the studio's steps, the Diagram table and the Controls |
| `assets/js/studio3d.js` | `MODELS.carstudio`, the whole-car scene, and the subsystem highlight shared by every studio |
| `assets/js/studios.js` | the studio card, and the Parts tab's subsystem list |
