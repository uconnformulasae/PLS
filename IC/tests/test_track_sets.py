from pathlib import Path

import pytest

from fsae_vd import notebook_utils as nu
from fsae_vd.track_sets import load_track_set

ROOT = Path(__file__).resolve().parents[1]
pytestmark = pytest.mark.skipif(not (ROOT / "data/tracks/ic_tracks2026/autocross_2026.csv").exists(),
                                reason="IC 2026 track files not present")


def test_ic_2026_set_files_exist():
    ts = load_track_set("ic_2026")
    assert ts.events["autocross"].name == "autocross_2026.csv"
    assert ts.events["endurance"].name == "endurance_2026_full_site.csv"        # full-site layout (set changed 2026-11-10)
    assert not ts.missing()


def test_override_extra_and_folder_mode():
    ts = load_track_set("ic_2026", override={"autocross": "autocross_2024.csv"},
                        extra=["data/tracks/ic_tracks2026/endurance_2026_backstretch.csv"])   # the alternative layout
    assert ts.events["autocross"].name == "autocross_2024.csv"
    assert ts.extra[0].exists()
    f = load_track_set("data/tracks/ic_tracks2026")       # a bare folder: events from the file names
    assert f.events["autocross"].name == "autocross_2026.csv"
    assert f.events["brake_test"].name == "brake_test_runup_2026.csv"


def test_catalog_and_apply():
    ts = load_track_set("ic_2026")
    tracks = nu.track_catalog(1.0, ts)
    assert {"autocross_2026", "skidpad_fsae_rules_left", "endurance_2026_full_site"} <= set(tracks)
    ev = nu.event_tracks(1.0, ts)
    assert {"autocross", "endurance", "brake_test"} <= set(ev)

    class _E:  # minimal cfg.events stand-in
        autocross_track = endurance_track = None
    class _C:
        events = _E()
    cfg = ts.apply(_C())
    assert cfg.events.autocross_track.endswith("ic_tracks2026/autocross_2026.csv")


def test_unknown_set_lists_available():
    with pytest.raises(FileNotFoundError, match="ic_2026"):
        load_track_set("no_such_set")
