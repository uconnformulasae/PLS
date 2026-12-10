# Predictive LapSim: website

This branch is the lap-simulation website, published by GitHub Pages at
**https://uconnformulasae.github.io/PLS/**. It holds only the website. The site runs the lap sim on
[`main`](https://github.com/uconnformulasae/PLS/tree/main) (`IC/` = fsae_vd, fsae_pt, fsae_frame; `ev/` = fsae_ev,
fsae_ev_bms; `web/bridge/`), checked out next to this one as `../PLS-main` (`git worktree add ../PLS-main main`).

```
index.html             the page
workspace.html         the engineering workspace (Design / Simulate / Build / Topology; see assets/ws/README.md)
data.html              data analysis: logged runs (RaceStudio / MoTeC CSV), laps, math channels and filters, the real
                       car against the lap sim, and the lap sim's optimizer on the calibrated real car (assets/da/)
drawings.html          machining drawings of the parts designed in the lap sim (Topology, Build) or imported from CAD:
                       every view, dimension, tolerance, hole and note editable; PDF, DXF, SVG, PNG (assets/dw/)
_config.yml            GitHub Pages settings
docs/website.md        how the site works: build, publishing, every page, pre-computed data
assets/
  css/  js/  img/      style sheets (app.css = layout, theme.css = look), scripts (shell.js = navigation, Home, Garage, Build, Race), logo
  py/                  the bridge (lapsim_web.py, copied from main's web/bridge), wing sections, the bundle (lapsim.zip)
  ws/                  the workspace's modules and style sheet (ws/topo/: the 3-D topology solver, its workers and mesher)
  da/                  the data-analysis page: log.js (parsing, laps, sectors, math, filters), main.js (views), da.css
  dw/                  the drawings page: main.js (the editor), library.js (drawings kept in the browser), dw.css
  data/                baseline results, drivers, pre-computed multibody and CFD runs, team designs (team/),
                       the Garage catalog (catalog/: one team pack per file, see docs/catalog.md)
.github/
  build.py             builds assets/py/lapsim.zip and assets/data/ from main
  workflows/build.yml  automatic rebuild from main (see the note below)
```

Rebuild the bundle and the baseline results by hand after a change to the model, a config, a track or the bridge,
and commit them.

> **Note:** since 2026-12-01 `main` holds the lap sim (`IC/`, `ev/`, `web/`), so `workflows/build.yml` (on a push to
> this branch) builds from the same code as a local build. `main`'s own workflow only runs the tests; it no longer
> rebuilds the site.

```bash
python .github/build.py --lapsim ../PLS-main --serve        # ../PLS-main: a checkout of main (IC/, ev/, web/bridge/)
```

See [docs/website.md](docs/website.md).

## Design and credits

The site is being redesigned in phases (Phase 1: theme, navigation, Home, Build and Race shells; Phase 2: the Garage catalog, where other teams add
their cars, see [docs/catalog.md](docs/catalog.md); Phase 3: the 3-D builder, `workspace.html#build`, see
[assets/ws/README.md](assets/ws/README.md); Phase 4: the Analyze menu lists every analysis card by subsystem, with a
finder and a link to each card, plus dynamic tires, suspension link loads and "which inputs move the lap". See
[docs/analyses.md](docs/analyses.md) for where each analysis on main lives on the site; Phase 5: the Michigan 2026 scorecard on Full-car sim, which
scores the run with the official 2026 best times and ranks it in the real field, plus the EV endurance strategy; Phase 6: whole-car optimization across Garage cars, on Optimize; Phase 7: the Race page, a ghost race of up to four cars on one event; the wing studio on Aero: design sections, angles and mesh, then results, flow and drag; the wing story videos are kept behind ?wingstory).

- **Interface and feature model:** the build → drive/race → compare flow, the car showroom, part picking by subsystem,
  live specs labelled by where each number comes from, build-vs-baseline comparison and ghost racing follow
  ModVision 3D's *Drive and race your build*: <https://modvision3d.com/drive-and-race-your-build>. Only the ideas are
  borrowed; no ModVision code, graphics or branding is used.
- **Colours and type:** UConn Formula SAE, <https://uconnformulasae.com/> (navy `#000e2f`, orange `#ee6921`,
  IC `#f97316`, EV `#2dd4bf`; Archivo and Inter). All brand tokens are in `assets/css/theme.css`.
- **Motion style** (blueprint grid, mono labels, strokes that draw in, callout rings, segmented progress): inspired by
  Formula Electric Belgium's explainer animations (Instagram `@formulaelectricbelgium`).

