"""Pull-rod length changes (adjust.pull_rod_front / _rear): the static wheel position moves with the rod,
large changes widen the kinematics table instead of crashing, and impossible ones say why."""
import copy
from pathlib import Path

import numpy as np
import pytest

import fsae_vd as vd
from fsae_vd.axlemodel import AxleModel, REACH

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def cfg():
    return vd.load_config(ROOT / "configs" / "ct17_baseline.yaml")


def _axle(cfg, which, d):
    c = copy.deepcopy(cfg)
    setattr(c.adjust, f"pull_rod_{which}", d)
    return AxleModel(c, which)


@pytest.mark.parametrize("which", ["front", "rear"])
def test_small_change_moves_the_static_wheel_both_ways(cfg, which):
    up, down = _axle(cfg, which, 0.002), _axle(cfg, which, -0.002)
    assert up.z_static > 0 > down.z_static
    assert abs(up.z_static) == pytest.approx(abs(down.z_static), rel=0.1)


@pytest.mark.parametrize("which", ["front", "rear"])
def test_change_past_the_old_table_still_runs(cfg, which):
    a = _axle(cfg, which, 0.02)                      # ~50 mm of wheel travel: used to raise brentq's ValueError
    assert a.z_static > 0.045
    assert a.k.travel[0] <= a.z_static - 0.045 + 1e-9 and a.k.travel[-1] >= a.z_static + 0.045 - 1e-9
    assert np.isfinite(a.dcamber(0.02)) and np.isfinite(a.rc(0.0)) and np.isfinite(a.mr_d)


@pytest.mark.parametrize("d", [0.5, -0.5, 0.05])
def test_unreachable_change_names_the_problem(cfg, d):
    with pytest.raises(ValueError, match=f"more than {REACH * 1e3:.0f} mm"):
        _axle(cfg, "front", d)
