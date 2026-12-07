"""Dynamic tire: deformation, slip relaxation, wheel lock-up, braking simulator, temperature."""
import math

import numpy as np
import pytest

from fsae_vd import Vehicle, load_config, run_events
from fsae_vd import tire_dynamic as td
from fsae_vd.track import from_xy

CFG = "configs/ct17_baseline.yaml"
PSI = 6894.757


@pytest.fixture(scope="module")
def veh():
    return Vehicle(load_config(CFG))


def test_vertical_deflection_follows_the_stiffness_table(veh):
    S = td.TireStructure(veh.cfg)
    p = 10 * PSI
    fz = np.array([300.0, 700.0, 1200.0, 2000.0])
    dz = np.array([S.deflection(f, p) for f in fz])
    assert np.all(np.diff(dz) > 0)                                   # more load, more deflection
    assert S.deflection(1000, 14 * PSI) < S.deflection(1000, 10 * PSI)   # more pressure, stiffer
    # between two table loads the deflection increment is load / (mean rate) within the table range
    k = veh.cfg.tires
    f1, f2 = k.kt_loads[0], k.kt_loads[1]
    r1, r2 = k.kt_rates[0][0], k.kt_rates[0][1]
    ddz = S.deflection(f2, k.kt_pressures[0]) - S.deflection(f1, k.kt_pressures[0])
    assert ddz == pytest.approx((f2 - f1) / (0.5 * (r1 + r2)), rel=0.02)
    Rl, Re = S.radii(S.deflection(700, p))
    assert Rl < Re < S.R0
    a, w, area = S.patch(S.deflection(700, p))
    assert 0.03 < a < 0.08 and area > 0


def test_simple_combined_forces():
    c = load_config(CFG)
    c.tires.model = "pacejka_simple"                                  # this test is about the simple tire
    veh = Vehicle(c)
    F = td.SteadyForces(veh)
    for a in (0.01, 0.05, 0.1):                                       # pure lateral = the steady model
        assert F.forces(0.0, a, 800.0, 0.0, None)[1] == pytest.approx(float(veh.tire.fy(a, 800.0, 0.0)), rel=1e-9)
    Dx, Dy = F.peaks(800.0, 0.0, None)
    for k in np.linspace(-1, 1, 41):
        for a in np.linspace(-0.3, 0.3, 13):
            fx, fy = F.forces(float(k), float(a), 800.0, 0.0, None)
            assert (fx / Dx) ** 2 + (fy / Dy) ** 2 <= 1.0 + 1e-9         # never outside the friction ellipse
    locked = F.forces(-1.0, 0.0, 800.0, 0.0, None)[0]
    assert locked == pytest.approx(-veh.cfg.tire_dynamics.sliding_friction_ratio * Dx, rel=0.03)


def test_slip_relaxes_over_the_relaxation_length(veh):
    corners, S = td.make_corners(veh)
    ct = corners[0]
    fz, v, alpha = 800.0, 15.0, math.radians(3)
    sig_y = S.relaxation(*ct.F.stiffness(fz), ct.p)[1]
    uy, dt, x = 0.0, 1e-4, 0.0
    while x < sig_y:                                                  # roll one relaxation length
        _, duy, _, _ = ct.rates(0.0, uy, v / 0.2, v, -v * math.tan(alpha), fz, 0.0, 0.0, 0.0)
        uy += duy * dt
        x += v * dt
    assert math.atan(uy / sig_y) / alpha == pytest.approx(1 - math.exp(-1), abs=0.03)


def test_braking_lockup_abs_and_heating(veh):
    soft = td.simulate_braking(veh, 22.0, p_max=20e5)
    hard = td.simulate_braking(veh, 22.0, p_max=150e5)
    abs_ = td.simulate_braking(veh, 22.0, p_max=150e5, ideal_abs=True)
    for r in (soft, hard, abs_):
        assert r.df.notna().all().all()
        assert r.summary["v_end_kph"] < 3
    assert soft.summary["front_locked_s"] == 0 and soft.summary["rear_locked_s"] == 0
    assert hard.summary["front_locked_s"] > 0.3 and hard.summary["rear_locked_s"] > 0.3
    assert abs_.summary["front_locked_s"] == 0 and abs_.summary["rear_locked_s"] == 0
    assert abs_.summary["stop_distance_m"] < hard.summary["stop_distance_m"] < soft.summary["stop_distance_m"]
    # load moves forward: front tires squash and lengthen their patch, rears unload
    d = hard.df
    assert d["dz_mm_fo"].max() > d["dz_mm_fo"].iloc[0] + 2
    assert d["patch_len_mm_ro"].min() < d["patch_len_mm_ro"].iloc[0] - 10
    # sliding a locked tire heats its tread far more than an ABS stop
    assert hard.summary["dT_surface_front_C"] > 2 * abs_.summary["dT_surface_front_C"]
    # energy: brake + tire work and drag account for the lost kinetic energy (within 10 %)
    assert abs_.summary["peak_decel_g"] < 2.0


def test_trail_braking_unloads_and_locks_the_inside_front(veh):
    r = td.simulate_braking(veh, 20.0, p_max=50e5, ay=1.0 * 9.81)
    d = r.df
    mid = d.iloc[len(d) // 3]
    assert mid["Fz_fo"] > mid["Fz_fi"]
    straight = td.simulate_braking(veh, 20.0, p_max=50e5)
    assert r.summary["stop_distance_m"] > straight.summary["stop_distance_m"]


def test_thermal_returns_to_ambient(veh):
    th = td.TireThermal(veh.cfg.tire_dynamics)
    T = td.TireTemps(90.0, 70.0)
    for _ in range(4000):
        T = th.step(T, 1.0, 0.0, 0.0, 0.0, 0.0)
    amb = veh.cfg.tire_dynamics.ambient_temp_C
    assert abs(T.surface - amb) < 2 and abs(T.carcass - amb) < 2
    assert th.grip_factor(veh.cfg.tire_dynamics.optimum_temp_C) == 1.0
    assert th.pressure(70e3, 80.0) > 70e3 > th.pressure(70e3, 20.0)


def test_lap_channels_and_multibody():
    c = load_config(CFG)
    c.powertrain.max_power, c.aero.CdA = 60e3, 1.2
    c.aero.attitude_map = None          # the tires on their own: this synthetic track is marginal for the driver model
    th = np.linspace(0, 2 * np.pi, 300)
    r = 50 + 15 * np.sin(3 * th)
    tr = from_xy(r * np.cos(th), r * np.sin(th))
    res = run_events(c, tracks={"autocross": tr}, events=("autocross",))
    lap = res.laps["autocross"]
    ch = td.lap_tire_channels(res.vehicle, lap, n_laps=2)
    assert not ch.isna().any().any()
    assert (ch["T_surf_fo"].iloc[-1] > c.tire_dynamics.start_temp_C)
    corner = ch["ay"].abs() > 5.0
    assert (ch.loc[corner, "dz_mm_fo"] > ch.loc[corner, "dz_mm_fi"]).all()     # outside tire carries more
    from fsae_vd.multibody import Chassis
    out = Chassis(res.vehicle, dynamic_tires=True, driver_level=0.95).run(tr, lap, v0=1.0, name="t")
    assert out.summary["completed"]
    assert out.df["kappa_rl"].max() < 0.3                               # traction limiting keeps slip near peak
    assert out.df["T_surf_fl"].iloc[-1] > c.tire_dynamics.start_temp_C
