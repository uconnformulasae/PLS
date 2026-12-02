"""Multibody core (fsae_mbd): rigid body, Kane assembly, force elements, and the 6-DOF full car.

The 6-DOF car is checked against physics (exact static equilibrium, energy conservation with the
losses off, load transfer = m a h, anti geometry) and against the previous step, the 31-state corner
model (steady cornering), as the roadmap asks of every new model."""
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("casadi")

import fsae_vd as vd
import fsae_mbd as mbd
from fsae_mbd.car import I_T, I_U, NU
from fsae_mbd.kane import KaneSystem, Part
from fsae_mbd.spatial import euler_to_quat, quat_to_euler, quat_to_matrix

ROOT = Path(__file__).resolve().parents[1]
CFG = ROOT / "configs" / "ct17_baseline.yaml"
G0 = 9.80665


# ------------------------------------------------------------------ rigid body and rotations
def test_euler_quaternion_roundtrip():
    for ang in [(0.1, -0.2, 0.3), (-0.5, 0.4, 2.5), (0.0, 0.0, -3.0)]:
        assert np.allclose(quat_to_euler(euler_to_quat(*ang)), ang, atol=1e-12)
    R = quat_to_matrix(euler_to_quat(0.0, 0.1, 0.0))
    assert (R @ [1, 0, 0])[2] < 0                      # + pitch is nose down
    R = quat_to_matrix(euler_to_quat(0.1, 0.0, 0.0))
    assert (R @ [0, -1, 0])[2] < 0                     # + roll is right side down


def _spin(body, w0, t_end=10.0, dt=1e-3):
    x = np.zeros(13); x[3] = 1.0; x[10:13] = w0
    E0, H0 = body.energy(x), body.angular_momentum_world(x)
    ws = []
    for _ in range(int(t_end / dt)):
        x = mbd.rk4(body.rates, x, dt)
        x[3:7] /= np.linalg.norm(x[3:7])
        ws.append(x[10:13].copy())
    return x, E0, H0, np.array(ws)


def test_rigid_body_conserves_energy_and_momentum():
    I = np.array([[30.0, 0.0, -2.0], [0.0, 90.0, 0.0], [-2.0, 0.0, 100.0]])      # with a product of inertia
    body = mbd.RigidBody(250.0, I)
    x, E0, H0, _ = _spin(body, [0.3, 1.0, 0.5])
    assert body.energy(x) == pytest.approx(E0, rel=1e-8)
    assert np.allclose(body.angular_momentum_world(x), H0, rtol=1e-7, atol=1e-9)


def test_intermediate_axis_is_unstable():
    """Spin about the middle principal axis flips (the gyroscopic term is in); about the largest it stays."""
    body = mbd.RigidBody(1.0, [1.0, 2.0, 3.0])
    _, _, _, ws = _spin(body, [1e-3, 2.0, 1e-3], t_end=20.0)
    assert ws[:, 1].min() < -1.5                      # flipped
    _, _, _, ws = _spin(body, [1e-3, 1e-3, 2.0], t_end=20.0)
    assert ws[:, 2].min() > 1.99                      # stable


def test_kane_single_body_matches_newton_euler():
    I = np.diag([2.0, 3.0, 4.0]); m = 5.0
    v, w = np.array([1.0, -0.5, 0.2]), np.array([0.3, -0.7, 1.1])
    F, M = np.array([3.0, 1.0, -2.0]), np.array([0.5, 0.2, -0.1])
    s = KaneSystem(6)
    Jv = np.hstack([np.eye(3), np.zeros((3, 3))]); Jw = np.hstack([np.zeros((3, 3)), np.eye(3)])
    s.add(Part("b", m, I, Jv, Jw, np.cross(w, v), np.zeros(3), w, force=F, moment=M))
    x = np.concatenate([[0, 0, 0, 1, 0, 0, 0], v, w])
    ref = mbd.RigidBody(m, I).rates(x, F, M)
    assert np.allclose(s.solve(), ref[7:13], atol=1e-12)


def test_damper_curve_and_coefficients():
    d = mbd.Damper.linear(2000.0, 3000.0)
    assert d.force(0.1) == pytest.approx(200.0, rel=1e-3)
    assert d.force(-0.1) == pytest.approx(-300.0, rel=1e-3)
    t = mbd.Damper(np.array([-0.2, -0.05, 0.0, 0.05, 0.2]), np.array([-900, -400, 0, 300, 600]))
    assert t.force(0.025) == pytest.approx(150.0)
    assert t.force(0.3) == pytest.approx(600 + 0.1 * 300 / 0.15)        # end slope continued


# ------------------------------------------------------------------ the 6-DOF car
@pytest.fixture(scope="module")
def veh():
    cfg = vd.load_config(CFG)
    cfg.powertrain.max_power = 60e3
    return vd.Vehicle(cfg)


@pytest.fixture(scope="module")
def car(veh):
    return mbd.MultibodyCar(veh)


def test_static_equilibrium_is_exact(car, veh):
    x = car.static_state(0.0)
    xd = car.rates(x, [0.0, 0.0, 0.0])
    assert np.max(np.abs(xd[I_U:I_U + NU])) < 1e-8
    ch = car.channels(x, [0.0, 0.0, 0.0])
    fz = [ch[f"Fz_{c}"] for c in mbd.CORNERS]
    assert sum(fz) == pytest.approx(veh.m * G0, rel=1e-9)
    assert (fz[0] + fz[1]) / sum(fz) == pytest.approx(veh.b / veh.L, rel=1e-6)


def test_energy_conserved_without_losses(veh):
    """Drop the car 15 mm with dampers, tire damping and tire friction off: every energy store is
    in the model, so the total stays constant while the car bounces."""
    car = mbd.MultibodyCar(veh, friction=0.0, tire_damping=0.0,
                           damper_curves=[mbd.Damper.linear(0.0, 0.0)] * 2)
    x = car.static_state(0.0)
    x[2] += 0.015
    x[I_U + 3] = 0.2                                    # and a roll rate, so roll and pitch are excited too
    E0 = car.energy(x)
    _, X, _, df = car.simulate(x, lambda t, x, ch: (0.0, 0.0, 0.0), 0.6, dt=2e-4, every=50)
    E = np.array([car.energy(xx) for xx in X])
    assert np.ptp(df["heave_mm"]) > 10                  # it really bounced
    assert np.max(np.abs(E - E0)) / (car.ms * G0 * 0.015) < 0.02


def _steady_turn(model, v=15.0, steer=0.05, t_end=4.0):
    ctrl = lambda t, x, ch: (min(t, 1.0) * steer, max(0.0, 300 * (v - ch["speed"]) + 60), 0.0)
    _, _, _, df = model.simulate(model.static_state(v), ctrl, t_end, dt=1e-3, every=20)
    return df.iloc[-1]


@pytest.fixture(scope="module")
def turn_nogyro(veh, car):
    return _steady_turn(mbd.MultibodyCar(veh, corner_model=car.cm, gyroscopic=False))


@pytest.fixture(scope="module")
def turn_corner(car):
    from fsae_vd.chassis_corner_sym import simulate
    cm = car.cm
    ctrl = lambda t, x, ch: [min(t, 1.0) * 0.05, max(0.0, 300 * (15.0 - x[2]) + 60), 0.0]
    _, X, _, CH = simulate(cm, cm.static_state(15.0), ctrl, 4.0, dt=0.02)
    return X[-1], CH[-1]


def test_steady_turn_matches_corner_model(turn_nogyro, turn_corner):
    """Same car, same steer and speed: the 6-DOF model (wheel gyroscopics off, which the corner model
    does not have) reaches the same lateral acceleration, yaw rate and wheel loads."""
    xc, cc = turn_corner
    r = turn_nogyro
    assert r.ay == pytest.approx(cc["ay"][0] / G0, rel=0.01)
    assert r.yaw_rate == pytest.approx(xc[4], rel=0.01)
    for i, c in enumerate(mbd.CORNERS):
        assert r[f"Fz_{c}"] == pytest.approx(cc["Fz"][i], rel=0.04, abs=15)
    assert np.sign(r.roll_deg) == np.sign(np.degrees(xc[9]))


def test_load_transfer_is_m_a_h(turn_nogyro, car, veh):
    """Total lateral load transfer moment = m ay h (plus the small roll shift of the sprung CG)."""
    r = turn_nogyro
    y = [c.p0[1] for c in car.corners]
    lt = -sum(r[f"Fz_{c}"] * yy for c, yy in zip(mbd.CORNERS, y))
    roll_shift = car.ms * G0 * (car.hs - 0.075) * np.radians(abs(r.roll_deg))
    assert lt == pytest.approx(veh.m * r.ay * G0 * veh.h + roll_shift, rel=0.03)


def test_wheel_gyroscopics_add_load_transfer(car, turn_nogyro):
    r = _steady_turn(car)
    y = [c.p0[1] for c in car.corners]
    lt = lambda row: -sum(row[f"Fz_{c}"] * yy for c, yy in zip(mbd.CORNERS, y))
    I = np.array([c.I_axle for c in car.corners])
    gyro = I.sum() * (r.speed / 0.2) * r.yaw_rate          # I * Omega * r, Omega ~ v / R
    assert lt(r) - lt(turn_nogyro) == pytest.approx(gyro, rel=0.25)


def test_anti_geometry_in_braking(veh, car):
    """Anti-dive (~50 %) and anti-lift (~10 %) come out of the path slopes: the front dives about half
    as much, the rear lifts a little less, the body pitches less."""
    def run(model):
        ctrl = lambda t, x, ch: (0.0, 0.0, min(t / 0.2, 1.0) * 600.0)
        _, _, _, df = model.simulate(model.static_state(15.0), ctrl, 0.8, dt=1e-3, every=20)
        return df.iloc[-1]
    a = run(car)
    n = run(mbd.MultibodyCar(veh, corner_model=car.cm, anti=False))
    assert a.ax < -0.9 and n.ax < -0.9                # really braking, same deceleration
    assert a.ax == pytest.approx(n.ax, rel=0.01)
    assert n.pitch_deg > 0.3                          # nose down
    assert 0.45 < a.travel_fl / n.travel_fl < 0.75    # anti-dive ~ 50 %
    assert 0.85 < a.travel_rl / n.travel_rl < 0.99    # anti-lift ~ 10 %
    assert 0 < a.pitch_deg < 0.9 * n.pitch_deg
