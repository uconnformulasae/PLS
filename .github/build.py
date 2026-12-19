#!/usr/bin/env python
"""Build the website's simulation bundle and baseline results from the lap sim repository, uconnformulasae/PLS-sim (IC/, EV/, web/).

    python .github/build.py --lapsim ../PLS-sim                # bundle + baseline results
    python .github/build.py --lapsim ../PLS-sim --serve        # ... then serve the site at http://localhost:8000
    python .github/build.py --serve                            # serve the site as it is (no rebuild)

--lapsim is a checkout of PLS-sim (IC/ = fsae_vd, fsae_pt, fsae_frame; EV/ = fsae_ev, fsae_ev_bms; web/bridge/ =
lapsim_web.py, the JSON bridge). Without it nothing is rebuilt. The bridge's single source is
main's web/bridge/; the build copies it to assets/py/ so this branch shows what the browser runs.

What it writes (everything under assets/):
    py/lapsim.zip                 IC/ and EV/ code, configs, hard points, dyno, frame tubes, tracks and the fitted
                                  .tir tire file + bridge/ (lapsim_web.py, wing_sections.json): what the browser runs
    data/ic.json, data/ev.json    baseline inputs + results of each car (shown the moment the page opens)
    data/mb/transient_<car>.json  baseline transient check (Multibody page)
    data/topology3d_<car>.json    3-D load cases of every part, both axles (the Topology Optimization page and the workspace's Topology tab)
    data/wingflow.json            air around the rear and front wing stacks, 2-D panel method (Aero → wing story)
    data/meta.json                build time, main's commit, the bundle's file list
and stamps index.html's scripts and style sheet with ?v=<hash of their contents>.

The baseline results are computed FROM THE BUNDLE (unzipped to a temporary folder), so a build that succeeds
proves the bundle holds every file the simulation needs.

Pre-computed data is not touched: data/mb/ic.json (minimum-lap-time runs), data/cfd/ (3-D CFD replay) and
py/wing_sections.json come from tools in the team's research folder (see docs/website.md).
The team's published designs (data/team/) are written by the site itself.
"""
import argparse
import datetime as dt
import functools
import hashlib
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]          # the website branch's root (index.html, assets/)
ASSETS = SITE / "assets"
BRIDGE = ASSETS / "py"

# (folder in the main checkout, glob patterns). Only these go on the public site: no raw TTC data, logs, CAD or results.
FROM_LAPSIM = [
    ("IC/fsae_vd", ["*.py"]),
    ("IC/fsae_pt", ["*.py"]),
    ("IC/fsae_frame", ["*.py"]),
    ("IC/fsae_susp", ["*.py"]),                   # suspension link loads and tube checks
    ("IC/fsae_compare", ["lap_effect.csv"]),      # which inputs move the lap (read by lapsim_web.lap_effect)
    ("IC/configs", ["ct17_baseline.yaml", "ct17_powertrain.yaml", "ct17_cfd.yaml"]),
    ("IC/configs/tracks", ["*.yaml"]),
    ("IC/data/hardpoints", ["*.csv"]),
    ("IC/data/dyno", ["*.csv"]),
    ("IC/data/frame", ["*.csv"]),
    ("IC/data/aero", ["*.csv"]),                  # the CFD attitude table the aero map is fitted to (web/export_cfd_loads.py)
    ("IC/data/ttc", ["*.tir"]),                   # the fitted MF 6.1 coefficients the IC config uses (not the raw data)
    ("IC/data/tracks/ic_tracks2026", ["*.csv"]),
    ("IC/data/tracks", ["*.csv"]),
    ("EV/fsae_ev", ["*.py"]),
    ("EV/configs", ["*.yaml"]),
    ("EV/configs/tracks", ["*.yaml"]),
    ("EV/fsae_ev_bms/fsae_ev_bms", ["*.py"]),
    ("EV/fsae_ev_bms/configs", ["*.yaml"]),
]
# modules that need packages the browser cannot load (CasADi / IPOPT, ipywidgets): left out of the bundle
EXCLUDE = {"ocp.py", "chassis_sym.py", "chassis_corner_sym.py", "mf61_sym.py", "powertrain_sym.py", "validate_mb.py",
           "mb_panel.py", "mb_study.py", "plots_mb.py", "predictive_driver.py"}
BRIDGE_FILES = ["lapsim_web.py", "studios_web.py", "wing_sections.json"]   # main's web/bridge/ -> assets/py/ and bridge/ in the zip


def bundle(root: Path, out: Path):
    if not (root / "IC" / "fsae_vd").is_dir():
        sys.exit(f"{root} has no IC/fsae_vd: pass a checkout of PLS-sim (IC/, EV/, web/) with --lapsim")
    for n in BRIDGE_FILES:                        # the bridge's single source is main's web/bridge/
        src = root / "web" / "bridge" / n
        if src.exists():
            (BRIDGE / n).write_bytes(src.read_bytes())
    files = []
    for folder, patterns in FROM_LAPSIM:
        for pat in patterns:
            for f in sorted((root / folder).glob(pat)):
                if f.is_file() and f.name not in EXCLUDE:
                    files.append((str(f.relative_to(root)).replace(os.sep, "/"), f))
    files += [(f"bridge/{n}", BRIDGE / n) for n in BRIDGE_FILES if (BRIDGE / n).exists()]
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, f in files:
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))    # fixed timestamp: the zip changes only with its contents
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes())
    return [name for name, _ in files]


BASELINE = r"""
import json, os, sys
import lapsim_web as w
out = sys.argv[1]
for car in ("ic", "ev"):
    d = {"schema": w.schema(car), "result": w.run(car), "tracks": w.tracks(car), "geometry": w.geometry(car)}
    if car == "ev" and sys.argv[2] == "1":
        d["studies"] = w.ev_studies()
    json.dump(d, open(f"{out}/{car}.json", "w"), allow_nan=False, separators=(",", ":"))
    print(f"  {car}: " + ", ".join(f"{e} {v['time_s']} s" for e, v in d["result"]["events"].items() if v["time_s"]))
    tr = w.transient(car)
    json.dump(tr, open(f"{out}/mb/transient_{car}.json", "w"), allow_nan=False, separators=(",", ":"))
    print(f"  {car} transient: " + ", ".join(f"{e} {v['summary']['time_s']} s" for e, v in tr["events"].items() if "summary" in v))
    t3 = w.topology_loads(car)
    json.dump(t3, open(f"{out}/topology3d_{car}.json", "w"), allow_nan=False, separators=(",", ":"))
    print(f"  {car} 3-D topology loads: " + ", ".join(f"{a} {len(d.get('parts', {}))} parts" for a, d in t3["axles"].items()))
wf = {"rear": w.wing_flow(("R1", "R2", "R3", "R4"), nx=170, nz=100, pad=0.95), "front": w.wing_flow(("F1", "F2", "F3"), nx=150, nz=70, pad=0.8)}
sweep = []
for dz in [-0.07, -0.06, -0.05, -0.04, -0.03, -0.02, -0.01, 0.0, 0.01, 0.02, 0.035, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3]:
    try:
        r = w.wing_stack(["F1", "F2", "F3"], dz=dz)
        sweep.append({"lowest_mm": r["lowest_point_mm"], "N_per_m": r["downforce_N_per_m"]})
    except ValueError:
        pass
wf["front"]["height_sweep"] = sweep
wf["front"]["free_air_N_per_m"] = w.wing_stack(["F1", "F2", "F3"], ground=False)["downforce_N_per_m"]
wf["front"]["lowest_mm"] = w.wing_stack(["F1", "F2", "F3"])["lowest_point_mm"]
json.dump(wf, open(f"{out}/wingflow.json", "w"), allow_nan=False, separators=(",", ":"))
print(f"  wing flow: rear {wf['rear']['downforce_N_per_m']} N/m, front {wf['front']['downforce_N_per_m']} N/m at 15 m/s (2-D panel method)")
"""


def baseline(zip_path: Path, studies=True):
    """Run both cars from the unzipped bundle, in a fresh interpreter with matplotlib stubbed (as in the browser)."""
    (ASSETS / "data" / "mb").mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        zipfile.ZipFile(zip_path).extractall(tmp)
        env = dict(os.environ, LAPSIM_HOME=tmp, LAPSIM_STUB_MPL="1", PYTHONPATH=str(Path(tmp) / "bridge"))
        subprocess.run([sys.executable, "-c", BASELINE, str(ASSETS / "data"), "1" if studies else "0"],
                       check=True, env=env, cwd=tmp)


def stamp_assets():
    """index.html asks for its scripts and style sheet with ?v=<hash of their contents>, so a browser never runs an
    old cached copy of one file against a new copy of another."""
    names = ["css/app.css", "css/theme.css", "css/studios.css", "css/mobile.css"] + [f"js/{n}.js" for n in ("app", "editors", "wings", "wingstory", "wingstudio", "enginestudio", "diffstudio", "suspstudio", "studiokit", "cfd3d", "tirestudio", "brakestudio", "chassisstudio", "gearstudio", "coolstudio", "edrivestudio", "packstudio", "aerostudio", "workbench", "multibody", "topology", "worker", "penalties", "catalog", "analyses", "fullcar", "optimizer", "race", "carstudio", "studios", "studio3d", "shell", "pwa")]
    h = hashlib.sha1(b"".join((ASSETS / n).read_bytes() for n in names)).hexdigest()[:10]
    f = SITE / "index.html"
    f.write_text(re.sub(r'(assets/(?:%s))(\?v=\w+)?"' % "|".join(re.escape(n) for n in names), r'\1?v=%s"' % h, f.read_text()))
    # the workspace page: its style sheet and entry module (the modules it imports are not stamped yet)
    ws = sorted((ASSETS / "ws").rglob("*.js")) + [ASSETS / "ws" / "workspace.css"]
    if all(p.exists() for p in ws):
        h = hashlib.sha1(b"".join(p.read_bytes() for p in ws)).hexdigest()[:10]
        f = SITE / "workspace.html"
        if f.exists():
            f.write_text(re.sub(r'(assets/ws/(?:workspace\.css|main\.js))(\?v=\w+)?"', r'\1?v=%s"' % h, f.read_text()))
    # the data-analysis page: its own modules plus the workspace modules and style sheet it uses
    da = sorted((ASSETS / "da").glob("*")) + ws
    f = SITE / "data.html"
    if f.exists() and all(p.exists() for p in da):
        h = hashlib.sha1(b"".join(p.read_bytes() for p in da)).hexdigest()[:10]
        f.write_text(re.sub(r'(assets/(?:ws/workspace\.css|da/da\.css|da/main\.js))(\?v=\w+)?"', r'\1?v=%s"' % h, f.read_text()))
    # the drawings page: its own modules plus the workspace modules it uses (drawing.js, holes, the CAD readers)
    dw = sorted((ASSETS / "dw").glob("*")) + ws
    f = SITE / "drawings.html"
    if f.exists() and all(p.exists() for p in dw):
        h = hashlib.sha1(b"".join(p.read_bytes() for p in dw)).hexdigest()[:10]
        f.write_text(re.sub(r'(assets/(?:ws/workspace\.css|dw/dw\.css|dw/main\.js))(\?v=\w+)?"', r'\1?v=%s"' % h, f.read_text()))
    stamp_modules()


def stamp_modules():
    """The entry modules above are stamped, but the modules they import (drawing.js, holes.js, ...) are asked for by
    plain URL, so a browser could pair a new main.js with an old cached drawing.js ("DR.logoData is not a function").
    Each page's import map gets one entry per module, mapping its URL to URL?v=<hash of that file>: the browser fetches
    a module again exactly when it changed."""
    mods = sorted(p for d in ("ws", "dw", "da") for p in (ASSETS / d).rglob("*.js"))
    stamped = {"./" + p.relative_to(SITE).as_posix(): "./%s?v=%s" % (p.relative_to(SITE).as_posix(), hashlib.sha1(p.read_bytes()).hexdigest()[:10]) for p in mods}
    rx = re.compile(r'(<script type="importmap">)(.*?)(</script>)', re.S)
    for page in ("workspace.html", "data.html", "drawings.html", "index.html"):   # index.html: studio3d.js and carstudio.js import ws/partlib.js
        f = SITE / page
        if not f.exists():
            continue
        html = f.read_text()
        m = rx.search(html)
        if not m:   # no import map yet: add an empty one before the first module script (an import map must come first)
            at = html.find('<script type="module"')
            if at < 0:
                continue
            html = html[:at] + '<script type="importmap">\n{}\n</script>\n' + html[at:]
            m = rx.search(html)
        imap = json.loads(m.group(2))
        imports = {k: v for k, v in imap.get("imports", {}).items() if not k.startswith("./assets/")}
        imap["imports"] = {**imports, **stamped}
        f.write_text(html[:m.start(2)] + "\n" + json.dumps(imap, indent=2) + "\n" + html[m.end(2):])


def git_commit(repo: Path):
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=repo, capture_output=True, text=True).stdout.strip()
    except OSError:
        return ""


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lapsim", type=Path, help="a checkout of PLS-sim (IC/, EV/, web/bridge/)")
    ap.add_argument("--no-studies", action="store_true", help="skip the EV power-limit / gearing studies (faster)")
    ap.add_argument("--bundle-only", action="store_true", help="only rebuild assets/py/lapsim.zip")
    ap.add_argument("--serve", action="store_true", help="serve the site at http://localhost:PORT")
    ap.add_argument("--port", type=int, default=8000)
    a = ap.parse_args()

    if a.lapsim:
        main_dir = a.lapsim.resolve()          # the main checkout
        z = BRIDGE / "lapsim.zip"
        files = bundle(main_dir, z)
        print(f"bundle: {len(files)} files, {z.stat().st_size / 1e3:.0f} kB -> {z}")
        if not a.bundle_only:
            print("baseline results (run from the bundle):")
            baseline(z, studies=not a.no_studies)
        meta = {"built": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "commit": git_commit(main_dir),
                "bundle_kB": round(z.stat().st_size / 1e3), "files": files}
        (ASSETS / "data" / "meta.json").write_text(json.dumps(meta, indent=1))
        stamp_assets()
    elif not a.serve:
        ap.error("nothing to do: pass --lapsim <main checkout> to rebuild, or --serve")
    if a.serve:
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(SITE))
        print(f"serving http://localhost:{a.port}  (Ctrl-C to stop)")
        http.server.ThreadingHTTPServer(("", a.port), handler).serve_forever()


if __name__ == "__main__":
    main()
