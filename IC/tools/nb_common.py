"""Cells shared by every notebook generator (tools/make_*_notebook.py).

Every notebook writes its figures and tables to  results/<notebook>/<date_time>/  (one folder per
run; results/<notebook>/latest points at the newest) through RUN.fig / RUN.table, and runs on the
tracks of one TRACK SET (configs/tracks/<name>.yaml), chosen at the top of the notebook.
"""

TRACK_SETTINGS = '''
# ============================ TRACKS: change these to simulate other tracks ============================
# A track set says which track file each event uses (configs/tracks/README.md explains how to add one).
TRACK_SET = "ic_2026"      # configs/tracks/ic_2026.yaml -> data/tracks/ic_tracks2026/  (IC car, Michigan 2026)
                           # or another set ("ic_2027"), a path to a track-set .yaml, or a folder of track .csv
                           # files, e.g. "data/tracks/testday_2026-04-12" (events found from the file names)
TRACK_OVERRIDE = {}        # swap single events, e.g. {"autocross": "data/tracks/ic_tracks2026/autocross_2024.csv"}
                           #                       or {"endurance": "data/tracks/ic_tracks2026/endurance_2026_full_site.csv"}
EXTRA_TRACKS = []          # more tracks to lap, e.g. ["data/logs/<test day run>.xrk"] (a logged run becomes its course)
# ========================================================================================================
'''


def run_setup(name: str) -> str:
    """Code appended to a notebook's setup cell: the track choice, the per-run results folder and save helpers."""
    return TRACK_SETTINGS + f'''
# --- results of this run: results/{name}/<date_time>/  (results/{name}/latest -> newest run)
from fsae_vd import notebook_utils as nu
TS = nu.load_track_set(TRACK_SET, override=TRACK_OVERRIDE, extra=EXTRA_TRACKS)
RUN = nu.start_run("{name}")
OUT = RUN.dir
def save(fig, name, sub=None):
    """figure -> OUT/[sub/]name.png (returns the figure so it still shows)"""
    return RUN.fig(fig, name, sub)
def save_table(df, name, sub=None, index=True):
    """table -> OUT/[sub/]name.csv (returns it)"""
    return RUN.table(df, name, sub, index)
print(TS)
'''


def tracks_section(md, code, ds_expr="0.5", images=False, title="Tracks of this run"):
    md(f"""
## {title}
The tracks come from the **track set** chosen at the top of the notebook (`TRACK_SET`, default `ic_2026` =
`configs/tracks/ic_2026.yaml` → `data/tracks/ic_tracks2026/`). The first table shows which file each event uses.
The events use those files. Every other track in the set's folder, plus `EXTRA_TRACKS`, is run as an extra lap further down.

**To run on other tracks** (another year, a test day, the EV car):
* swap one event: `TRACK_OVERRIDE = {{"autocross": "data/tracks/ic_tracks2026/autocross_2024.csv"}}`
* use a folder of track files: `TRACK_SET = "data/tracks/<folder>"` (each event's file is found from its name: `acceleration*`, `skidpad*`, `autocross*`, `endurance*`, `brake*`)
* add a reusable set: copy `configs/tracks/ic_2026.yaml` to `configs/tracks/<new name>.yaml`, edit the folder and file names, then set `TRACK_SET = "<new name>"`

Then re-run the notebook. Its results go to a new dated folder, and `track_set.csv` records which tracks it used.
""")
    src = f'''
display(save_table(TS.table(), "track_set"))
if TS.missing(): print("MISSING track files:", TS.missing())
TRACKS = nu.track_catalog({ds_expr}, TS)
display(save_table(nu.track_table(TRACKS, TS).round(2), "tracks_in_set"))
save(nu.plot_tracks(TRACKS), "tracks_in_set");
'''
    if images:
        src += '''_imgs = nu.track_images(TS)
if _imgs: save(nu.show_images(_imgs), "track_layouts");
'''
    code(src)


def finish(code):
    code('''
manifest = RUN.finish()
display(manifest.groupby("kind").size().rename("files"))
''')
