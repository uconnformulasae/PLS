"""Brake hardware, balance, pedal and the rotor temperature model (fsae_vd/brakes.py)."""
import dataclasses as dc
import math

import numpy as np
import pytest

from fsae_vd import MissingDataError, Vehicle, load_config
from fsae_vd import brakes as B
from fsae_vd.units import G0

CFG = "configs/ct17_baseline.yaml"


@pytest.fixture(scope="module")
def veh():
    return Vehicle(load_config(CFG))


def test_hardware_torque_and_implied_pad_mu(veh):
    c = veh.cfg.copy()
    area = math.pi * 0.02845 ** 2 / 4
    c.set("brakes.piston_area_front", area)
    c.set("brakes.piston_area_rear", area)
    c.set("brakes.rotor_radius_rear", 0.07)
    mu_f, mu_r = B.implied_pad_mu(c)
    # the implied friction reproduces the fitted torque through 2 * A * mu * r
    assert 2 * area * mu_f * c.brakes.rotor_radius_front == pytest.approx(c.brakes.torque_per_bar_front)
    assert 0.3 < mu_f < 0.6
    c.set("brakes.pad_mu", mu_f)
    s = B.hardware_summary(c, p_ref=30e5)
    assert s["torque_per_bar_front_hardware"] == pytest.approx(s["torque_per_bar_front_fit"])
    assert s["pad_pressure_front_MPa"] == pytest.approx(area * 30e5 / c.brakes.pad_area_front / 1e6)
    # without the fitted gains the hardware is what the simulator uses
    c.brakes.torque_per_bar_front = c.brakes.torque_per_bar_rear = None
    kf, kr = c.brakes.torque_gains()
    assert kf == pytest.approx(2 * area * mu_f * c.brakes.rotor_radius_front)
    assert kr == pytest.approx(2 * area * mu_f * 0.07)


def test_line_pressure_gives_the_deceleration_and_balance(veh):
    c = veh.cfg
    p_f, p_r = B.line_pressure_for(veh, 1.0, v=0.0)
    kf, kr = c.brakes.torque_gains()
    force = 2 * (kf * p_f + kr * p_r) / c.tires.tire_radius
    assert force == pytest.approx(veh.m * G0, rel=1e-9)
    assert float(B.force_fraction_front(c, p_f)) == pytest.approx(kf * p_f / (kf * p_f + kr * p_r))
    # load transfer moves the ideal share forward with deceleration
    ideal = B.ideal_front_fraction(veh, np.array([0.0, 1.0, 1.5]))
    assert ideal[0] == pytest.approx(veh.ff) and np.all(np.diff(ideal) > 0)
    assert ideal[1] == pytest.approx(veh.ff + veh.h / veh.L)
    rows = B.balance_table(veh, (0.5, 1.5))
    assert rows[0]["p_front_bar"] < rows[1]["p_front_bar"]
    assert rows[1]["locks_first"] == ("front" if rows[1]["front_share"] > rows[1]["ideal_front_share"] else "rear")


def test_pedal_force_needs_the_pedal_box(veh):
    with pytest.raises(MissingDataError, match="master_cylinder_area_front"):
        B.pedal_force(veh.cfg, 30e5)
    c = veh.cfg.copy()
    a = math.pi * 0.0159 ** 2 / 4
    c.set("brakes.master_cylinder_area_front", a)
    c.set("brakes.master_cylinder_area_rear", a)
    c.set("brakes.pedal_ratio", 5.0)
    r = B.pedal_force(c, 30e5, 18e5)
    assert r["pedal_force_N"] == pytest.approx((30e5 + 18e5) * a / 5.0)
    assert r["balance_bar_front"] == pytest.approx(30 / 48)


def test_rotor_heats_by_the_energy_and_cools_to_ambient():
    rot = B.Rotor(mass=0.64, area=0.043, cp=470.0, h0=0.0, h1=0.0, emissivity=0.0, heat_fraction=0.9)
    t = np.linspace(0, 2, 401)
    P = np.full(t.size, 8000.0)
    T = B.rotor_temperature(t, P, np.full(t.size, 15.0), rot, T0=40.0)
    assert T[-1] - 40.0 == pytest.approx(B.adiabatic_rise(rot, 16000.0), rel=1e-6)       # no cooling: all heat stays
    # pure convection: exponential decay with time constant m cp / (h A)
    cool = dc.replace(rot, h0=60.0)
    tc = np.linspace(0, 200, 2001)
    Tc = B.rotor_temperature(tc, np.zeros(tc.size), np.zeros(tc.size), cool, T0=300.0, T_air=25.0)
    tau = rot.mass * rot.cp / (60.0 * rot.area)
    assert Tc[-1] - 25.0 == pytest.approx(275.0 * math.exp(-200.0 / tau), rel=0.01)
    # radiation and airflow both cool more
    hot = B.rotor_temperature(tc, np.zeros(tc.size), np.zeros(tc.size), dc.replace(cool, emissivity=0.6), T0=300.0)
    fast = B.rotor_temperature(tc, np.zeros(tc.size), np.full(tc.size, 20.0), dc.replace(cool, h1=9.0), T0=300.0)
    assert hot[-1] < Tc[-1] and fast[-1] < Tc[-1]
    # the answer does not depend on the logging rate
    coarse = B.rotor_temperature(tc[::10], np.zeros(tc[::10].size), np.zeros(tc[::10].size), cool, T0=300.0)
    assert coarse[-1] == pytest.approx(Tc[-1], abs=1.0)


def test_repeated_stops_level_off(veh):
    df, peaks = B.repeated_stops(veh, 22.0, 8.0, n=12)
    f = peaks["T_front_C"].to_numpy()
    assert np.all(np.diff(f) > 0)                                      # still climbing ...
    assert np.all(np.diff(f, 2) < 0)                                   # ... but by less every cycle
    e_f, e_r = B.stop_energy(veh, 22.0, 8.0)
    front, _ = B.rotors(veh.cfg)
    assert f[0] - 25.0 < B.adiabatic_rise(front, e_f)                  # cooling keeps it under the no-cooling rise
    assert 2 * (e_f + e_r) == pytest.approx(0.5 * veh.m * (22.0 ** 2 - 8.0 ** 2))


def test_rotor_temperature_from_the_braking_simulation(veh):
    from fsae_vd import tire_dynamic as td
    r = td.simulate_braking(veh, 22.0, p_max=30e5)
    out = B.rotor_temps_from_sim(r.df, veh.cfg, T0=100.0)
    rise = out["T_rotor_fo"].iloc[-1] - 100.0
    e = np.trapz(out["T_brake_fo"] * out["omega_fo"], out["t"]) if not hasattr(np, "trapezoid") else \
        np.trapezoid(out["T_brake_fo"] * out["omega_fo"], out["t"])
    front, _ = B.rotors(veh.cfg)
    assert 0.8 * B.adiabatic_rise(front, e) < rise < B.adiabatic_rise(front, e)
    assert out["T_rotor_fo"].iloc[-1] > out["T_rotor_ro"].iloc[-1] > 100.0   # fronts do more of the work
