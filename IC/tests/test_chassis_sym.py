"""Symbolic (CasADi) chassis model: agrees with multibody.Chassis and is smooth enough for an NLP."""
from pathlib import Path

import numpy as np
import pytest

ca = pytest.importorskip("casadi")

import fsae_vd as vd
from fsae_vd.chassis_sym import ChassisModel

CFG = Path(__file__).resolve().parents[1] / "configs" / "ct17_baseline.yaml"


@pytest.fixture(scope="module")
def model():
    cfg = vd.load_config(CFG)
    cfg.powertrain.max_power = 60e3
    return ChassisModel(vd.Vehicle(cfg))


def _random_case(rng, ch):
    u = rng.uniform(8, 25)
    r = rng.uniform(-0.6, 0.6)
    y = [0, 0, 0, u, rng.uniform(-0.3, 0.3), r, rng.uniform(-0.01, 0.01), 0.05 * rng.standard_normal(),
         rng.uniform(-0.01, 0.01), 0.05 * rng.standard_normal(), rng.uniform(-0.02, 0.02),
         0.1 * rng.standard_normal(), *rng.uniform(-0.04, 0.04, 4)]
    delta, Fx = rng.uniform(-0.1, 0.1), rng.uniform(-1500, 800)
    prev = (0.9 * Fx, Fx / ch.m, u * r, ch.m * u * r * ch.b / ch.L)
    return y, delta, Fx, prev


def test_matches_transient_chassis(model):
    """Same aero tuple and same (lagged) load-transfer inputs -> same derivatives as Chassis._rhs."""
    ch = model.ch
    rng = np.random.default_rng(0)
    for _ in range(20):
        y, delta, Fx, prev = _random_case(rng, ch)
        aero, _, _ = ch._aero(y, prev[1], prev[2])
        dy, _ = ch._rhs(list(y), delta, Fx, aero, prev)
        xd, _ = model.f_time_aero(model.x_from_chassis(y), [delta, max(Fx, 0), max(-Fx, 0)], prev, 0.0, aero)
        ref = np.asarray(dy[3:16])
        got = np.asarray(xd).ravel()[2:]
        np.testing.assert_allclose(got, ref, rtol=1e-2, atol=2e-2)


def test_aero_surrogate(model):
    err = model.aero_fit["max_rel_err"]
    assert err["F"] < 0.05 and err["D"] < 0.05          # downforce and drag within 5 % over the grid
    assert err["Fy"] < 0.05 and err["Mz"] < 0.05
    ch = model.ch
    rng = np.random.default_rng(1)
    y, delta, Fx, prev = _random_case(rng, ch)
    aero, _, _ = ch._aero(y, prev[1], prev[2])
    out = model.outputs(model.x_from_chassis(y), [delta, 0, 0], prev, 0.0)
    assert float(out[5]) == pytest.approx(aero[6], rel=0.05)    # downforce
    assert float(out[6]) == pytest.approx(aero[0], rel=0.05)    # drag


def test_algebraic_load_transfer_consistent(model):
    x = np.zeros(model.nx)
    x[2], x[4] = 15.0, 15.0 / 20.0           # 15 m/s on a 20 m radius
    x[11:15] = 0.03                          # left-turn slip so the tires carry lateral load
    u = [0.06, 300.0, 0.0]
    z = model.solve_algebraic(x, u, kappa=1 / 20.0)
    _, g = model.f_time(x, u, z, 1 / 20.0)
    assert np.max(np.abs(np.asarray(g))) < 1e-6
    xd, _ = model.f_time(x, u, z, 1 / 20.0)
    xd = np.asarray(xd).ravel()
    assert z[2] == pytest.approx(xd[3] + x[2] * x[4], abs=1e-3)       # ay = v_dot + u r (smoothed u floor)
    assert z[2] > 0 and z[3] > 0                                       # left turn: +y acceleration and front Fy


def test_path_kinematics(model):
    x = np.zeros(model.nx)
    x[2], x[3] = 20.0, 0.5
    out = model.outputs(x, [0, 0, 0], [0, 0, 0, 0], 0.0)
    assert float(out[4]) == pytest.approx(20.0)                  # s_dot on a straight at n = 0
    xd, _ = model.f_time(x, [0, 0, 0], [0, 0, 0, 0], 0.0)
    assert float(xd[0]) == pytest.approx(0.5)                    # dn/dt = v
    x[0] = 1.0                                                   # 1 m inside a 10 m left turn
    out = model.outputs(x, [0, 0, 0], [0, 0, 0, 0], 0.1)
    assert float(out[4]) == pytest.approx(20.0 / 0.9)
    dxds, dtds, _ = model.f_space(x, [0, 0, 0], [0, 0, 0, 0], 0.1)
    assert float(dtds) == pytest.approx(0.9 / 20.0)


def test_derivatives_finite_at_switch_points(model):
    """Gradients exist where the original model has kinks (zero slip, zero Fx, drive/brake
    changeover, crawling speed, saturated tires, a lifted wheel)."""
    x, u, z, k = ca.SX.sym("x", model.nx), ca.SX.sym("u", model.nu), ca.SX.sym("z", model.nz), ca.SX.sym("k")
    dxds, dtds, g = model.f_space(x, u, z, k)
    J = ca.Function("J", [x, u, z, k], [ca.jacobian(ca.vertcat(dxds, dtds, g), ca.vertcat(x, u, z))])
    cases = []
    x0 = np.zeros(model.nx); x0[2] = 10.0
    cases.append((x0.copy(), [0, 0, 0], [0, 0, 0, 0], 0.0))                   # everything at zero
    x1 = x0.copy(); x1[2] = 0.3
    cases.append((x1, [0, 0, 0], [0, 0, 0, 0], 0.0))                           # below the speed floor
    x2 = x0.copy(); x2[11:15] = 0.4
    cases.append((x2, [0.3, 3000, 3000], [0, 0, 2.5 * 9.81, 3000], 0.05))     # saturated, both pedals
    x3 = x0.copy(); x3[4] = 1.2; x3[9] = 0.08
    cases.append((x3, [0.2, 0, 0], [0, 0, 30.0, 5000], 0.1))                   # inside wheel lifted
    for c in cases:
        assert np.all(np.isfinite(np.asarray(J(*c))))
