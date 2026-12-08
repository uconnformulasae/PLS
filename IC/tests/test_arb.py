import numpy as np

from fsae_vd import arb, load_config
from fsae_vd.optimize import arb_penalty
from fsae_vd.vehicle import Vehicle

CFG = "configs/ct17_baseline.yaml"
INCH = 0.0254


def test_section_properties():
    s = arb.Section(12.7e-3, 12.7e-3 - 2 * 0.028 * INCH)
    assert np.isclose(s.area, np.pi * (s.D ** 2 - s.d ** 2) / 4)
    assert np.isclose(s.J, 9.66e-10, rtol=2e-3)            # binder B43
    solid = arb.Section(12.7e-3)
    assert np.isclose(solid.J, np.pi * 12.7e-3 ** 4 / 32) and solid.valid()
    assert not arb.Section(10e-3, 11e-3).valid()


def test_wall_wins_over_id_and_rigid_blades_unchanged():
    c = load_config(CFG)
    ax = c.front
    assert np.isclose(arb.tube_id(ax), 12.7e-3 - 2 * 0.028 * INCH)
    ax.arb_wall = None
    assert arb.tube_id(ax) == ax.arb_id
    v = Vehicle(load_config(CFG))
    r = v.Af.arb_report()
    assert r["blades_rigid"] and np.isclose(r["effectiveness"], 1.0)
    assert np.isclose(r["roll_stiffness"], v.Rf.roll_stiffness_arb)


def test_blade_bending_in_series_lowers_roll_stiffness():
    c = load_config(CFG)
    k0 = Vehicle(c).Rf.roll_stiffness_arb
    c.front.arb_blade_width, c.front.arb_blade_thickness = 1.0 * INCH, 0.1875 * INCH
    v = Vehicle(c)
    r = v.Af.arb_report()
    kt, kb = r["k_torsion"], r["k_blade"]
    assert np.isclose(r["k_bar"], 1 / (1 / kt + 2 / kb))
    assert np.isclose(v.Rf.roll_stiffness_arb / k0, r["effectiveness"]) and r["effectiveness"] < 1
    assert r["sigma_blade"] > 0 and r["sf_blade"] > 0


def test_stiffness_scales_with_J_and_stress_with_od():
    c = load_config(CFG)
    v = Vehicle(c)
    A = v.Af
    r1 = A.arb_report()
    c.front.arb_od, c.front.arb_wall = 0.625 * INCH, 0.035 * INCH
    r2 = Vehicle(c).Af.arb_report()
    assert np.isclose(r2["roll_stiffness"] / r1["roll_stiffness"], r2["J"] / r1["J"])
    # rigid blades: twist set by geometry, so shear tau = G r theta / L grows with the OD
    assert np.isclose(r2["tau_tube"] / r1["tau_tube"], 0.625 / 0.5)
    assert r1["tau_tube"] > 0 and r1["sf_min"] > 1


def test_design_tube_lightest_meeting_target():
    v = Vehicle(load_config(CFG))
    A = v.Af
    tgt = v.Rf.roll_stiffness_arb / np.degrees(1) * 1.5
    d = arb.design_tube(A.ax, A.arb_rot_per_travel(), A.arb_blade_length(), A.track, tgt, tol=0.15)
    assert d["found"]
    ok = d["table"][(abs(d["table"].roll_stiffness_Nm_deg / tgt - 1) <= 0.15) & (d["table"].sf_min >= 1.5)]
    assert np.isclose(d["row"]["mass_kg"], ok.mass_kg.min())
    dc = arb.design_tube(A.ax, A.arb_rot_per_travel(), A.arb_blade_length(), A.track, tgt, tol=None,
                         continuous=((0.008, 0.0254), (0.0007, 0.004)))
    assert dc["found"] and dc["row"]["roll_stiffness"] / np.degrees(1) >= tgt * 0.999
    assert dc["row"]["mass"] <= d["row"]["mass_kg"] + 1e-9


def test_penalty_for_impossible_or_yielding_section():
    c = load_config(CFG)
    assert arb_penalty(Vehicle(c)) == 0.0
    c.front.arb_wall = 0.4 * INCH                         # wall past the radius of a 1/2 in tube -> solid, still valid
    assert arb_penalty(Vehicle(c)) == 0.0
    c.front.arb_wall, c.front.arb_yield_strength = 0.028 * INCH, 150e6
    assert arb_penalty(Vehicle(c)) > 0
