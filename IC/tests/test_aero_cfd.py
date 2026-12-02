"""CFD -> lap-sim aero coupling (fsae_vd/aero_cfd.py): sign conventions against the CFD code itself,
an exact round trip through the fit, and the three ways of putting the fit into the lap sim."""
from pathlib import Path

import numpy as np
import pytest

import fsae_vd as vd
from fsae_vd import aero_cfd as AC

CFG = Path(__file__).resolve().parents[1] / "configs" / "ct17_baseline.yaml"
C = AC.cfd()
from fsae_cfd.geometry.car import sprung_transform  # noqa: E402


@pytest.fixture(scope="module")
def cfg():
    c = vd.load_config(CFG)
    c.powertrain.max_power = 60e3
    return c


@pytest.fixture(scope="module")
def model(cfg):
    m = AC.model_for(cfg)
    m.scale(1.0, 1.0)
    return m


def _geometry(model):
    fw = model.get("front_wing")
    return {"front_wing": {"chord": fw.chord, "ground_clearance": fw.ground_clearance, "span": fw.span},
            "rear_wing": {"chord": None, "ground_clearance": None, "span": model.get("rear_wing").span},
            "body": {"chord": None, "ground_clearance": None, "span": model.get("body").span},
            "wheelbase": model.L, "cg": [model.a, 0.0, 0.28]}


# ------------------------------------------------------------------------------------ sign conventions
def test_sideslip_sign_matches_cfd_freestream():
    """beta > 0 (velocity left of the nose): the air streams to the driver's right in the CFD, so the
    side force on the car is +y there and points away from the 'turn' in lap-sim terms."""
    m = C.VehicleMotion(speed=20.0, sideslip_deg=5.0)
    w = m.freestream(np.array(m.cg))
    assert w[1] > 0 and w[0] > 0          # rearward (+x) and to the right (+y)


def test_motion_from_state_attitude_signs():
    """A left turn with the body compressed and rolled to the outside maps to a CFD motion whose
    geometry transform lowers the front, the rear and the outside (right) of the car."""
    st = {"v": [15.0], "ay": [12.0], "kappa": [12.0 / 15.0 ** 2], "beta": [np.radians(1.5)],
          "heave_front": [0.006], "heave_rear": [0.004], "roll_deg": [1.2]}
    m, s = AC.motion_from_state(st)
    assert s == 1 and m.corner_radius == pytest.approx(15.0 ** 2 / 12.0)
    assert m.yaw_rate > 0 and m.sideslip_deg == pytest.approx(1.5)
    assert m.dz_front == pytest.approx(-0.006) and m.dz_rear == pytest.approx(-0.004)
    f = sprung_transform(m.attitude(), 1.5494)
    P = np.array([[0.0, 0.5, 0.3], [0.0, -0.5, 0.3], [1.5494, 0.0, 0.3]])
    Q = f(P)
    assert Q[0, 2] < 0.3 - 0.006 < Q[1, 2]      # right (outside) side lower than the left
    assert Q[2, 2] == pytest.approx(0.3 - 0.004, abs=2e-4)
    # mirror: the same state as a right turn
    st["ay"] = [-12.0]
    m2, s2 = AC.motion_from_state(st)
    assert s2 == -1 and m2.corner_radius < 0 and m2.roll_deg == pytest.approx(-1.2)


# ------------------------------------------------------------------------------------ fit round trip
# ------------------------------------------------------------------------------------ into the lap sim
def test_config_mapping_of_cfd_geometry():
    gi = AC.cfd_geometry_info()
    assert gi["front_wing"]["chord"] == pytest.approx(0.35)
    assert gi["front_wing"]["ground_clearance"] == pytest.approx(0.1154)     # measured 3.75 in + 20 mm (CAD)
    h = AC.drag_heights()
    assert h["front_wing"] < 0.3 < h["rear_wing"] and 0.2 < h["body"] < 0.6


