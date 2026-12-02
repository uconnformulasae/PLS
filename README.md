# Predictive LapSim: website

This branch is the lap-simulation website, published by GitHub Pages at
**https://uconnformulasae.github.io/PLS/**. It holds only the website. The site runs the lap sim on
[`main`](https://github.com/uconnformulasae/PLS/tree/main) (`IC/` = fsae_vd, fsae_pt, fsae_frame; `ev/` = fsae_ev,
fsae_ev_bms; `web/bridge/`), checked out next to this one as `../PLS-main` (`git worktree add ../PLS-main main`).

```
index.html             the page
workspace.html         the engineering workspace (Design / Data / Simulate; see assets/ws/README.md)
_config.yml            GitHub Pages settings
docs/website.md        how the site works: build, publishing, every page, pre-computed data
assets/
  css/  js/  img/      style sheet, scripts, logo
  py/                  the bridge (lapsim_web.py, copied from main's web/bridge), wing sections, the bundle (lapsim.zip)
  ws/                  the workspace's modules and style sheet
  data/                baseline results, drivers, pre-computed multibody and CFD runs, team designs (team/)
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
