"""Split rear axle (``CornerChassisModel(driveline="halfshafts")``): Drexler LSD -> two halfshafts -> rear wheels.

    equilibrium   the static state is still an equilibrium with the four driveline states added
    shafts        each halfshaft carries its share of the axle torque and twists T / k
    carrier       the engine / gearbox inertia sits on the diff carrier: it resists the axle speed but not
                  the speed difference between the wheels (the rigid model put I/2 on each wheel, which did)
    inertia fit   the smooth reflected-inertia fit stays positive through the gear changes"""
from pathlib import Path
import contextlib
import io

import numpy as np
import pytest

ca = pytest.importorskip("casadi")

from fsae_vd.chassis_corner_sym import CornerChassisModel, I_DL, I_OM, X_DRIVELINE, simulate

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def veh():
    import fsae_pt as fp
    from fsae_pt.vehicle_pt import PTVehicle
    from fsae_vd.track_sets import load_track_set
    from fsae_vd.vehicle import for_model
    ts = load_track_set("ic_2026")
    with contextlib.redirect_stdout(io.StringIO()):
        cfg, ptc, _, _ = fp.calibrate.build_car(ROOT, verbose=False, use_logs=False, **ts.build_car_kwargs())
    return for_model(PTVehicle(cfg, ptc), "corner")


@pytest.fixture(scope="module")
def split(veh):
    return CornerChassisModel(veh, driveline="halfshafts")


def test_states_appended(split):
    assert split.nx == 31 + len(X_DRIVELINE)
    assert tuple(split.x_names[I_DL:]) == X_DRIVELINE


def test_static_equilibrium(split):
    x = split.static_state(0.0)
    z = split.solve_algebraic(x, [0.0, 0.0, 0.0])
    xd = np.asarray(split.f_time(x, [0.0, 0.0, 0.0], z, 0.0)[0]).ravel()
    assert np.max(np.abs(xd[I_DL + 1:])) < 1e-9                               # no speed difference, no twist rate
    # the carrier sees the smooth torque clip's ~0.5 N m at zero input (the rigid model has it on the wheels)
    assert abs(xd[I_DL]) < 1.0


def test_halfshafts_carry_the_drive_torque(split):
    t, X, U, ch = simulate(split, split.static_state(8.0), lambda t, x, c: (0.0, 300.0, 0.0), 1.0, dt=0.005)
    T_hs = np.asarray(ch[-1]["T_halfshaft"], float)
    assert T_hs[0] == pytest.approx(T_hs[1], rel=1e-3)                        # straight line: symmetric
    T_ax = float(ch[-1]["T_drive"][0])
    assert 0.8 * T_ax < T_hs.sum() < T_ax                                     # less what spins up the driveline
    tw = X[-1, I_DL + 2:I_DL + 4]
    assert tw == pytest.approx(T_hs / split.hs_k, rel=0.05)                    # steady twist T / k


def test_engine_inertia_only_on_the_axle_speed(split):
    """The reflected engine / gearbox inertia slows the carrier (axle speed) but not the side gears' speed
    difference: doubling it changes d(omega_diff)/dt and leaves d(omegad_diff)/dt alone."""
    x = split.static_state(10.0)
    x[I_DL + 1] = 0.5                                                         # side gears 1 rad/s apart
    x[I_DL + 2] = 0.01                                                        # some shaft twist on one side
    u = [0.0, 200.0, 0.0]
    z = split.solve_algebraic(x, u)
    xd = np.asarray(split.f_time(x, u, z, 0.0)[0]).ravel()
    pt = split.pt
    f_I, I0 = pt.f_I, pt.I_const
    try:
        pt.f_I, pt.I_const = None, 2.0                                        # a much heavier engine
        m2 = CornerChassisModel(split.veh, driveline="halfshafts", powertrain=pt)
        xd2 = np.asarray(m2.f_time(x, u, z, 0.0)[0]).ravel()
    finally:
        pt.f_I, pt.I_const = f_I, I0
    assert abs(xd2[I_DL]) < 0.5 * abs(xd[I_DL])                               # carrier: slowed by the engine
    assert xd2[I_DL + 1] == pytest.approx(xd[I_DL + 1], rel=1e-9)             # difference: not


def test_reflected_inertia_fit_stays_positive(split):
    w = np.linspace(0.0, 200.0, 2001)
    I = np.asarray(split.pt.I_driveline(w), float)
    assert I.min() > 0
