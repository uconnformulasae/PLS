"""Split rear axle (``CornerChassisModel(driveline="halfshafts")``): Drexler LSD -> two halfshafts -> rear wheels.

    equilibrium   the static state is still an equilibrium with the four driveline states added
    shafts        each halfshaft carries its share of the axle torque and twists T / k
    carrier       the engine / gearbox inertia sits on the diff carrier: it resists the axle speed but not
                  the speed difference between the wheels (the rigid model put I/2 on each wheel, which did)
    inertia fit   the smooth reflected-inertia fit stays positive through the gear changes
    multibody     the same split axle in the full-car model (fsae_mbd.car_sym): same driveline equations,
                  rigid default unchanged"""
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


# ------------------------------------------------------------------ full-car multibody model (fsae_mbd.car_sym)
@pytest.fixture(scope="module")
def mb_split(split):
    from fsae_mbd.car_sym import MBChassisModel
    return MBChassisModel(split.veh, corner_model=split)


def test_mb_rigid_is_unchanged(veh):
    from fsae_mbd.car_sym import MBChassisModel, X_NAMES
    m = MBChassisModel(veh)
    assert m.driveline == "rigid" and tuple(m.x_names) == X_NAMES and m.nx == len(X_NAMES)


def test_mb_states_appended(mb_split):
    from fsae_mbd.car_sym import I_DL as I_DL_MB, X_NAMES
    assert mb_split.split and mb_split.nx == len(X_NAMES) + len(X_DRIVELINE)
    assert tuple(mb_split.x_names[I_DL_MB:]) == X_DRIVELINE


def test_mb_static_equilibrium(mb_split):
    from fsae_mbd.car_sym import I_DL as I_DL_MB
    x = mb_split.static_state(0.0)
    z = mb_split.solve_algebraic(x, [0.0, 0.0, 0.0])
    assert np.max(np.abs(z[:10])) < 0.05                                      # body and travel at rest
    xd = np.asarray(mb_split.f_time(x, [0.0, 0.0, 0.0], z, 0.0)[0]).ravel()
    assert np.max(np.abs(xd[I_DL_MB + 1:])) < 1e-9
    assert abs(xd[I_DL_MB]) < 1.0


def test_mb_driveline_matches_corner_model(split, mb_split):
    """Same carrier, side gears and shafts as the corner model: from the same wheel and driveline speeds and
    twist, both give the same driveline rates and halfshaft torques."""
    from fsae_mbd.car_sym import I_DL as I_DL_MB, X_NAMES
    xc, xm = split.static_state(12.0), mb_split.static_state(12.0)
    dl = np.array([xc[I_DL] + 0.3, 0.4, 0.012, -0.004])
    om_r = (xc[I_OM + 2] - 0.2, xc[I_OM + 3] + 0.5)
    xc[I_DL:], xm[I_DL_MB:] = dl, dl
    xc[I_OM + 2], xc[I_OM + 3] = om_r
    xm[X_NAMES.index("omega_rl")], xm[X_NAMES.index("omega_rr")] = om_r
    u = [0.0, 250.0, 0.0]
    dc_ = np.asarray(split.f_time(xc, u, split.solve_algebraic(xc, u), 0.0)[0]).ravel()[I_DL:]
    dm_ = np.asarray(mb_split.f_time(xm, u, mb_split.solve_algebraic(xm, u), 0.0)[0]).ravel()[I_DL_MB:]
    assert dm_ == pytest.approx(dc_, rel=1e-6, abs=1e-6)
    Tc = split.channels(xc, u, split.solve_algebraic(xc, u))["T_halfshaft"]
    Tm = mb_split.channels(xm, u, mb_split.solve_algebraic(xm, u))["T_halfshaft"]
    assert Tm == pytest.approx(Tc, rel=1e-9)


def test_mb_halfshafts_carry_the_drive_torque(mb_split):
    from fsae_mbd.car_sym import I_DL as I_DL_MB
    t, X, U, ch = simulate(mb_split, mb_split.static_state(8.0), lambda t, x, c: (0.0, 300.0, 0.0), 0.6, dt=0.005)
    T_hs = np.asarray(ch[-1]["T_halfshaft"], float)
    assert T_hs[0] == pytest.approx(T_hs[1], rel=2e-3)
    assert 0.8 * float(ch[-1]["T_drive"][0]) < T_hs.sum() < float(ch[-1]["T_drive"][0])
    assert X[-1, I_DL_MB + 2:I_DL_MB + 4] == pytest.approx(T_hs / mb_split.cm.hs_k, rel=0.05)
    assert X[-1, list(mb_split.x_names).index("u")] > 8.0 + 0.6 * 2.0        # it accelerates
