"""The web bridge's subsystem studios (web/bridge/studios_web.py): each one solves for the car it belongs to, returns
JSON-safe numbers, and its options reach the model through the override keys the site's studio pages use."""
import json
import math
import sys
from pathlib import Path

import pytest

BRIDGE = Path(__file__).resolve().parents[2] / "web" / "bridge"
sys.path.insert(0, str(BRIDGE))
lapsim_web = pytest.importorskip("lapsim_web")


def _finite(x):
    """Every number in a nested result is finite (or None) and the whole thing is JSON."""
    json.dumps(x)
    if isinstance(x, dict):
        return all(_finite(v) for v in x.values())
    if isinstance(x, list):
        return all(_finite(v) for v in x)
    return not isinstance(x, float) or math.isfinite(x)


@pytest.mark.parametrize("fn, car", [("tire_studio", "ic"), ("tire_studio", "ev"), ("brake_studio", "ic"), ("chassis_studio", "ic"),
                                     ("chassis_studio", "ev"), ("gear_studio", "ic"), ("cool_studio", "ic"), ("edrive_studio", "ev"),
                                     ("pack_studio", "ev")])
def test_studio_solves(fn, car):
    r = getattr(lapsim_web, fn)(car, {})
    assert r["options"] and _finite(r)


def test_edrive_envelope_is_one_curve_per_charge():
    r = lapsim_web.edrive_studio("ev", {})
    for e in r["envelope"].values():
        assert len(e["torque"]) == len(r["rpm"]) and isinstance(e["torque"][0], float)
    t = {round(x["ratio"], 3): x for x in r["traction"]}
    assert t[3.0]["force"][0] < t[4.0]["force"][0]          # a taller ratio pulls harder at launch
    assert t[3.0]["v_top_kph"] > t[4.0]["v_top_kph"]


def test_studio_values_reads_overrides():
    v = lapsim_web.studio_values("ic", {"vehicle:brakes.front_bias": 0.62}, ["vehicle:brakes.front_bias", "pt:final_drive.rear_sprocket"])
    assert v["vehicle:brakes.front_bias"] == pytest.approx(0.62) and v["pt:final_drive.rear_sprocket"] > 0


def test_sweep_moves_the_lap():
    r = lapsim_web.studio_sweep("ic", {}, "vehicle:brakes.front_bias", [0.55, 0.65], ["autocross"])
    a, b = r["rows"]
    assert a["value"] == 0.55 and a["autocross"] and b["autocross"] and a["autocross"] != b["autocross"]
