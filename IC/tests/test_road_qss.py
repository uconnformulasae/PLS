"""Road grade, banking and surface grip in the quasi-steady lap simulations (fsae_vd and fsae_pt)."""
from pathlib import Path

import numpy as np
import pytest

import fsae_pt as fp
import fsae_vd as vd
from fsae_pt.lapsim_pt import PTTables, solve_pt
from fsae_vd.lapsim import road_profile
from fsae_vd.track import circle, from_csv, straight
from fsae_vd.units import G0

ROOT = Path(__file__).resolve().parents[1]
AUTOX = ROOT / "data" / "tracks" / "ic_tracks2026" / "autocross_2026.csv"


@pytest.fixture(scope="module")
def car():
    cfg = vd.load_config(ROOT / "configs" / "ct17_baseline.yaml")
    cfg.powertrain.max_power = 60e3
    veh = vd.Vehicle(cfg)
    return veh, veh.ggv(n_v=20, n_ay=10)


@pytest.fixture(scope="module")
def ic_car():
    from fsae_vd.identification import tire_from_two_points
    c = vd.load_config(ROOT / "configs" / "ct17_baseline.yaml")           # as tests/test_powertrain.py
    c.tires.mu0, c.tires.mu_fz = tire_from_two_points(222.4, 550, 1112, 2600)
    c.tires.lambda_mu = 0.55
    veh = fp.PTVehicle(c, fp.load_pt_config(ROOT / "configs" / "ct17_powertrain.yaml"))
    return veh, veh.traction_ggv(), PTTables(veh)


def test_road_profile():
    tr = straight(50.0)
    assert road_profile(tr) is None and road_profile(tr.with_surface(grip=1.0, bank=0.0)) is None
    p = road_profile(tr.with_surface(z=0.1 * tr.s, bank=0.05, grip=0.9))
    cg = 1 / np.hypot(1, 0.1)
    assert np.allclose(p["gt"], -G0 * 0.1 * cg) and np.allclose(p["gn"], G0 * np.sin(0.05) * cg)
    assert np.allclose(p["c"], np.cos(0.05) * cg) and np.allclose(p["grip"], 0.9)


def test_flat_road_path_matches_the_flat_solver(car):
    """The road path with an (almost) flat road reproduces the original solver: the split of the power
    limit from the tire envelope is consistent."""
    veh, g = car
    for tr, kw in ((circle(9.125), dict(flying=True)), (from_csv(AUTOX), dict(v0=0.0))):
        flat = vd.solve(tr, veh, g, **kw)
        near = vd.solve(tr.with_surface(grip=1.0 + 1e-9), veh, g, **kw)
        assert flat.road is None and near.road is not None
        assert near.time == pytest.approx(flat.time, rel=2e-3)


def test_grip_banking_grade_vd(car):
    veh, g = car
    sk = circle(9.125)
    t0 = vd.solve(sk, veh, g, flying=True).time
    assert vd.solve(sk.with_surface(grip=0.8), veh, g, flying=True).time / t0 == pytest.approx(0.8 ** -0.5, rel=0.02)
    assert vd.solve(sk.with_surface(bank=np.radians(5)), veh, g, flying=True).time < 0.99 * t0     # banked into the turn
    assert vd.solve(sk.with_surface(bank=-np.radians(5)), veh, g, flying=True).time > 1.01 * t0
    st = straight(100.0)
    flat = vd.solve(st, veh, g, v0=0.0)
    up, down = (vd.solve(st.with_surface(z=gr * st.s), veh, g, v0=0.0) for gr in (0.05, -0.05))
    assert down.time < flat.time < up.time
    assert up.energy_J > flat.energy_J > down.energy_J                  # climbing costs energy
    # ax is dv/dt along the path; the tires supply ax - gt (more than ax uphill)
    assert np.allclose(up.road["ax_tire"], up.ax + G0 * 0.05 / np.hypot(1, 0.05))
    assert "ax_tire" in up.frame() and "grade" in up.frame()


def test_banked_skidpad_lateral_balance(car):
    """On a banked circle the tires carry v^2/R - g sin(bank) (per unit mass)."""
    veh, g = car
    b = np.radians(8.0)
    r = vd.solve(circle(9.125).with_surface(bank=b), veh, g, flying=True)
    assert np.allclose(r.road["ay_tire"], r.v ** 2 / 9.125 - G0 * np.sin(b), atol=1e-6)


def test_downhill_braking_is_longer(car):
    veh, g = car
    st = straight(120.0)
    # a hairpin at the end of a straight: the braking zone starts earlier downhill
    k = np.where(st.s > 100.0, 1 / 8.0, 0.0)
    from fsae_vd.track import Track
    hp = Track("hairpin", st.s, k, False, st.x, st.y)
    bz = {}
    for gr in (0.0, -0.08, 0.08):
        r = vd.solve(hp.with_surface(z=gr * hp.s) if gr else hp, veh, g, v0=20.0)
        bz[gr] = float(hp.s[np.argmax(r.v)])                              # where braking starts
    assert bz[-0.08] < bz[0.0] < bz[0.08]


def test_grip_banking_grade_pt(ic_car):
    veh, tg, T = ic_car
    st = straight(75.3, 0.1)
    flat = solve_pt(st, veh, tg, T, v0=0.0)
    assert solve_pt(st.with_surface(grip=1.0 + 1e-9), veh, tg, T, v0=0.0).time == pytest.approx(flat.time, rel=2e-3)
    up = solve_pt(st.with_surface(z=0.05 * st.s), veh, tg, T, v0=0.0)
    down = solve_pt(st.with_surface(z=-0.05 * st.s), veh, tg, T, v0=0.0)
    assert down.time < flat.time < up.time
    assert up.summary["fuel_L"] > flat.summary["fuel_L"]                 # the engine pushes the car up the hill
    low = solve_pt(st.with_surface(grip=0.7), veh, tg, T, v0=0.0)
    assert low.time > flat.time and (low.limit == "traction").mean() > (flat.limit == "traction").mean()
    sk = circle(9.125)
    t0 = solve_pt(sk, veh, tg, T, flying=True).time
    assert solve_pt(sk.with_surface(bank=np.radians(5)), veh, tg, T, flying=True).time < t0
    assert solve_pt(sk.with_surface(grip=0.9), veh, tg, T, flying=True).time > t0
