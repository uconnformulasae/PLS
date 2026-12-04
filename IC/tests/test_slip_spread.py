"""Ackermann and toe reach the quasi-steady model: static toe on a hardpoint car, and the axle slip-spread loss."""
import numpy as np
import pytest

import fsae_vd as vd
from fsae_vd.vehicle import Vehicle

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def base():
    return vd.load_config(ROOT / "configs/ct17_baseline.yaml")


def _veh(base, **changes):
    c = base.copy()
    for k, v in changes.items():
        c.set(k, v)
    veh = Vehicle(c)
    veh.pt.unlimited = True
    return veh


def test_static_toe_adds_to_hardpoint_toe(base):
    v0 = _veh(base)
    v1 = _veh(base, **{"front.static_toe_deg": -0.25})
    assert v1.Af.source == "hardpoints"
    assert v1.toe_f == pytest.approx(v0.toe_f - 0.25, abs=1e-9)
    assert v1.toe_drag_coef > v0.toe_drag_coef        # toe scrub now reaches the resistance


def test_slip_spread_is_a_loss_and_can_be_switched_off(base):
    v = np.array([9.0, 15.0])
    on = _veh(base)
    off = _veh(base, **{"sim.slip_spread": False})
    st = on.state(v, 0 * v, np.full(2, 12.0))
    assert np.all(st["slip_eta_front"] <= 1.0) and np.all(st["slip_eta_front"] > 0.95)
    assert np.all(off.state(v, 0 * v, np.full(2, 12.0))["slip_eta_front"] == 1.0)
    assert np.all(on.ay_max(v) <= off.ay_max(v) + 1e-9)


def test_ackermann_changes_front_slip_spread(base):
    v, ay = np.array([8.0]), np.array([12.0])       # tight corner (R about 5 m)
    d = {a: float(_veh(base, **{"steering.ackermann_fraction": a}).state(v, 0 * v, ay)["slip_spread_front"][0])
         for a in (0.0, 1.0)}
    assert d[1.0] == pytest.approx(0.0, abs=np.radians(0.6))   # only bump steer left at 100 %
    assert d[0.0] < d[1.0] - np.radians(2.0)        # parallel steer: inside wheel well short of its path
