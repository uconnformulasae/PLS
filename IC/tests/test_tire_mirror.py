"""Roadmap A12: the corner model and fsae_mbd use the wheel's physical inclination for camber thrust
(continuous through alpha = 0) and run right-side tires as the mirror image of the .tir, the same fix
the axle models got in A10.

    mirror:      a right tire at (kappa, alpha, lean) gives Fx(-)= Fx and Fy = -Fy of a left tire at
                 (kappa, -alpha, -lean), so a car on a straight is symmetric
    continuity:  Fy is smooth through alpha = 0 and carries the camber thrust there"""
from pathlib import Path

import numpy as np
import pytest

ca = pytest.importorskip("casadi")

import fsae_vd as vd
from fsae_vd.chassis_corner_sym import CornerChassisModel
from fsae_vd.tire_dynamic import SteadyForces

ROOT = Path(__file__).resolve().parents[1]
CFG = ROOT / "configs" / "ct17_baseline.yaml"
FZ, LEAN = 800.0, 1.5          # N, deg (top toward +y)


@pytest.fixture(scope="module")
def veh():
    cfg = vd.load_config(CFG)
    cfg.powertrain.max_power = 60e3
    return vd.Vehicle(cfg)


@pytest.fixture(scope="module")
def sym_tire(veh):
    return CornerChassisModel(veh).tire


def _sym(tire, veh, kap, alp, lean, side):
    fx, fy, *_ = tire.forces_lean(kap, alp, FZ, lean, side, veh.p_f, 1.0)
    return float(ca.evalf(fx)), float(ca.evalf(fy))


@pytest.mark.parametrize("kap", [0.0, 0.05, -0.08])
@pytest.mark.parametrize("alp", [0.0, 0.02, -0.06, 0.15])
def test_sym_right_tire_is_mirror_of_left(sym_tire, veh, kap, alp):
    fxl, fyl = _sym(sym_tire, veh, kap, alp, LEAN, +1.0)
    fxr, fyr = _sym(sym_tire, veh, kap, -alp, -LEAN, -1.0)
    assert fxr == pytest.approx(fxl, rel=1e-9, abs=1e-6)
    assert fyr == pytest.approx(-fyl, rel=1e-9, abs=1e-6)


@pytest.mark.parametrize("side", [1.0, -1.0])
def test_sym_fy_continuous_through_zero_slip(sym_tire, veh, side):
    a = np.radians(np.linspace(-0.2, 0.2, 41))
    fy = np.array([_sym(sym_tire, veh, 0.0, ai, LEAN, side)[1] for ai in a])
    assert np.max(np.abs(np.diff(fy))) < 0.2 * (np.max(fy) - np.min(fy)) + 5.0     # no jump at alpha = 0
    thrust = _sym(sym_tire, veh, 0.0, 0.0, LEAN, side)[1]
    assert abs(thrust) > 5.0                                                         # camber thrust at alpha = 0
    # +/- lean: opposite thrust (equal within the .tir's own asymmetry, PEY3 / PEY4 at alpha = 0)
    assert thrust == pytest.approx(-_sym(sym_tire, veh, 0.0, 0.0, -LEAN, side)[1], rel=1e-2)


@pytest.mark.parametrize("kap", [0.0, 0.05])
@pytest.mark.parametrize("alp", [0.0, 0.03, -0.1])
def test_numeric_matches_sym_and_mirrors(veh, sym_tire, kap, alp):
    F = SteadyForces(veh)
    for side in (1.0, -1.0):
        fx, fy = F.forces_lean(kap, alp, FZ, LEAN, side, veh.p_f)
        fxs, fys = _sym(sym_tire, veh, kap, alp, LEAN, side)
        assert fy == pytest.approx(fys, rel=0.02, abs=5.0)
        assert fx == pytest.approx(fxs, rel=0.02, abs=5.0)
    fxl, fyl = F.forces_lean(kap, alp, FZ, LEAN, 1.0, veh.p_f)
    fxr, fyr = F.forces_lean(kap, -alp, FZ, -LEAN, -1.0, veh.p_f)
    assert fxr == pytest.approx(fxl, abs=1e-6) and fyr == pytest.approx(-fyl, abs=1e-6)
