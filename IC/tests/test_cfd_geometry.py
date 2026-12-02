import numpy as np
import pytest

from fsae_cfd.geometry import mesh as M
from fsae_cfd.geometry.airfoils import naca4, place_element
from fsae_cfd.geometry.car import Attitude, build_car
from fsae_cfd.geometry.sdf import mesh_volume_fraction, voxelize
from fsae_cfd.solver.grid import Grid, stretched_faces


@pytest.mark.parametrize("m, exact", [
    (M.box((0, 0, 0), (1, 2, 3)), 6.0),
    (M.tube((0, 0, 0), (0.3, 0.5, 1.0), 0.2, 128), np.pi * 0.04 * np.sqrt(1.34)),
    (M.uv_sphere((1, 2, 3), 0.5, 64, 128), 4 / 3 * np.pi * 0.125),
    (M.extrude_polygon([(0, 0), (1, 0), (1, 1), (0, 1)], 0, 2), 2.0),
])
def test_meshes_closed_outward_and_right_volume(m, exact):
    assert m.is_watertight()
    assert m.volume() == pytest.approx(exact, rel=2e-3)


def test_naca_thickness():
    p = naca4("0012", 200)
    assert p[:, 1].max() - p[:, 1].min() == pytest.approx(0.12, rel=0.01)
    q = place_element(p, 0.5, 10.0, (1.0, 2.0), inverted=True)
    assert q[0] == pytest.approx([1.0 + 0.5 * np.cos(np.radians(10)), 2.0 + 0.5 * np.sin(np.radians(10))], abs=1e-3)


def test_stl_round_trip(tmp_path):
    m = M.uv_sphere((0, 0, 0), 0.3, 16, 32)
    p = m.to_stl(tmp_path / "s.stl")
    r = M.read_stl(p)
    assert r.is_watertight()
    assert r.volume() == pytest.approx(m.volume(), rel=1e-5)


def test_oriented_fixes_flipped_faces():
    m = M.uv_sphere((0, 0, 0), 0.3, 16, 32)
    F = m.faces.copy()
    F[::3] = F[::3, ::-1]
    fixed = M.oriented(M.TriMesh(m.vertices, F))
    assert fixed.volume() == pytest.approx(m.volume(), rel=1e-9)


def test_volume_fraction_thin_plate():
    g = Grid(stretched_faces(-0.5, 1.5, 0.05, [(-0.1, 1.1, 0.02)], 1.1), np.linspace(-0.5, 0.5, 11),
             stretched_faces(-0.5, 0.5, 0.05, [(-0.05, 0.05, 0.02)], 1.1))
    plate = M.box((0, -1, -0.001), (1, 1, 0.001))
    f, sl = mesh_volume_fraction(g, plate)
    assert (f * g.volumes()[sl]).sum() == pytest.approx(1.0 * 1.0 * 0.002, rel=0.02)
    assert f.max() < 0.25          # a 2 mm sheet in 20 mm cells is mostly fluid


def test_car_builds_closed_parts_and_frontal_area(config_path):
    car = build_car(config_path)
    assert all(p.mesh.is_watertight() for p in car.parts)
    assert all(p.mesh.volume() > 0 for p in car.parts)
    if car.cad:                        # the binder area is for the CAD car (data/cad is local only)
        assert car.frontal_area(0.004) == pytest.approx(car.reference["area"], rel=0.10)   # CAD wings: 1.00 vs AB22 1.098
    lo, hi = car.bounds()
    assert hi[2] < 1.2                 # FSAE height limit
    # aerodynamic devices <= 700 mm ahead of the front tires (the CAD nose cone reaches 794 mm: bodywork)
    aero_lo = min(p.mesh.bounds()[0][0] for p in car.parts if p.group in ("front_wing", "rear_wing"))
    assert aero_lo > -0.203 - 0.70


def test_attitude_moves_axles_by_the_ride_height_change(config_path):
    base = build_car(config_path)
    moved = build_car(config_path, Attitude(dz_front=-0.010, dz_rear=0.015))
    b0 = {p.name: p.mesh for p in base.parts}
    b1 = {p.name: p.mesh for p in moved.parts}
    # body bottom near the front axle and the rear axle
    v0, v1 = b0["body"].vertices, b1["body"].vertices
    L = base.reference["wheelbase"]
    for x in (0.0, L):
        i = np.argmin(np.abs(v0[:, 0] - x) + 10 * np.abs(v0[:, 1]) + np.abs(v0[:, 2]))
        xi = v0[i, 0]
        expected = -0.010 + (0.015 + 0.010) * xi / L          # rigid pitch about the front-axle ground point
        assert v1[i, 2] - v0[i, 2] == pytest.approx(expected, abs=2e-4)
    # wheels do not move
    assert np.allclose(b0["wheel_fl"].vertices, b1["wheel_fl"].vertices)


def test_voxelize_labels_nearest_part():
    g = Grid(np.linspace(-1, 1, 41), np.linspace(-1, 1, 41), np.linspace(-1, 1, 41))
    a = M.uv_sphere((-0.5, 0, 0), 0.3, 16, 32, name="a")
    b = M.uv_sphere((0.5, 0, 0), 0.3, 16, 32, name="b")
    sdf, lab, info = voxelize(g, [a, b])
    i, j, k = g.index_of(np.array([-0.5, 0.5]), np.array([0, 0]), np.array([0, 0]))
    assert list(lab[i, j, k]) == [0, 1]
    assert (sdf[i, j, k] < 0).all()


# ---------------------------------------------------------------------------- CAD assemblies
def _hollow_skin(poly, y0, y1, t=0.001):
    """Open-ended hollow skin (outer and inner surface joined at the span ends), like a carbon
    wing skin exported from CAD."""
    from fsae_cfd.geometry.cad import polygon_area
    poly = np.asarray(poly, float)
    if polygon_area(poly) < 0:
        poly = poly[::-1]
    e = np.roll(poly, -1, axis=0) - np.roll(poly, 1, axis=0)
    nrm = np.stack([e[:, 1], -e[:, 0]], 1)
    inner = poly - t * nrm / np.linalg.norm(nrm, axis=1, keepdims=True)
    n = len(poly)
    V = np.vstack([np.c_[q[:, 0], np.full(n, y), q[:, 1]] for q in (poly, inner) for y in (y0, y1)])
    o0, o1, i0, i1 = (k * n + np.arange(n) for k in range(4))
    nx = lambda a: np.roll(a, -1)
    quad = lambda a, b: np.vstack([np.c_[a, nx(a), nx(b)], np.c_[a, nx(b), b]])
    return M.TriMesh(V, np.vstack([quad(o0, o1), quad(i1, i0), quad(o0, i0)[:, ::-1], quad(o1, i1)]), "skin")


def test_cad_skin_becomes_solid_section():
    from fsae_cfd.geometry import cad as C
    foil = naca4("4412", 80) * 0.3
    skin = _hollow_skin(foil, 0.1, 0.9)
    assert skin.is_watertight()
    area = abs(C.polygon_area(foil))
    assert abs(M.oriented(skin).volume()) < 0.1 * area * 0.8          # a thin shell, not the wing volume
    solid, poly = C.solid_from_skins(skin, axis=1, name="el")
    assert solid.is_watertight()
    assert solid.volume() == pytest.approx(area * 0.8, rel=2e-3)
    assert solid.bounds()[0][1] == pytest.approx(0.1) and solid.bounds()[1][1] == pytest.approx(0.9)
    two = M.merge([skin, _hollow_skin(foil, 1.0, 1.5)], "two")         # a skin in two pieces
    assert C.solid_from_skins(two, axis=1)[0].volume() == pytest.approx(area * 1.3, rel=2e-3)


def test_cad_axes_anchor_and_tube():
    from fsae_cfd.geometry import cad as C
    R = C.axes_matrix(["-z", "-x", "+y"])
    assert R @ [0, 0, 1] == pytest.approx([-1, 0, 0])                  # assembly forward z -> car -x
    assert R @ [0, 1, 0] == pytest.approx([0, 0, 1])                   # assembly up y -> car z
    with pytest.raises(ValueError):
        C.axes_matrix(["+x", "+y", "-z"])
    b = {"a": M.box((0, 0, 0), (1, 2, 3)), "b": M.box((2, 0, 1), (3, 1, 2))}
    t = C.anchor_shift(b, {"x": ["max", 5.0], "y": ["mid", 0.0, "a"], "z": ["min", 0.1]})
    assert t == pytest.approx([2.0, -1.0, 0.1])
    tube = C.tube_from_shell(M.tube((0, 0, 0), (0.3, 0.4, 0.0), 0.02, n=48), n=48)
    assert tube.volume() == pytest.approx(M.tube((0, 0, 0), (0.3, 0.4, 0.0), 0.02, n=48).volume(), rel=1e-6)


def test_cad_shell_becomes_closed_solid(tmp_path):
    """An open half-pipe skin (like a nose cover) closes into the half cylinder it bounds."""
    from fsae_cfd.geometry import cad as C
    r, L, n, k = 0.2, 1.0, 96, 60
    th = np.linspace(0, np.pi, n + 1)
    xs = np.linspace(0, L, k + 1)
    V = np.array([[x, r * np.cos(t), r * np.sin(t)] for x in xs for t in th])
    F = []
    for i in range(k):
        for j in range(n):
            a, b = i * (n + 1) + j, (i + 1) * (n + 1) + j
            F += [[a, b, b + 1], [a, b + 1, a + 1]]
    shell = M.TriMesh(V, np.array(F), "cover")
    assert not shell.is_watertight()
    assert len(C.plane_points(shell, 0, 0.5)) > n                      # the cut is an open arc
    solid, info = C.solid_from_shell(shell, axis=0, name="cover", n_stations=40, n_pts=180)
    assert solid.is_watertight()
    assert solid.volume() == pytest.approx(0.5 * np.pi * r ** 2 * L, rel=0.02)
    lo, hi = solid.bounds()
    assert lo == pytest.approx([0.0, -r, 0.0], abs=2e-3) and hi == pytest.approx([L, r, r], abs=2e-3)
    assert info["half_width"] == pytest.approx(r, abs=2e-3) and info["z_bottom"] == pytest.approx(0.0, abs=1e-3)
    # through the assembly loader, from an STL in mm
    shell.vertices = shell.vertices * 1000.0
    M.TriMesh(shell.vertices, shell.faces, "cover").to_stl(tmp_path / "cover.STL")
    spec = {"group": "body", "scale": 0.001, "anchor": {"x": ["min", -0.8], "z": ["min", 0.17]},
            "parts": [{"name": "nose", "file": "cover", "kind": "shell"}]}
    parts, _secs, cad_info = C.load_assembly(spec, tmp_path)
    (m, g), = parts
    assert g == "body" and m.is_watertight() and m.volume() > 0
    assert m.bounds()[0][[0, 2]] == pytest.approx([-0.8, 0.17], abs=2e-3)
    assert "nose" in cad_info["shells"]


def test_cad_assembly_places_and_mirrors(tmp_path):
    from fsae_cfd.geometry import cad as C
    foil = naca4("2412", 60) * 300.0                                   # mm, in the assembly's (z, y) plane
    skin = _hollow_skin(foil, 0.0, 500.0, t=1.0)                        # axes here: x chord, y span, z up
    skin.vertices = skin.vertices[:, [1, 2, 0]]                         # -> assembly: x span, y up, z chord
    M.oriented(skin).to_stl(tmp_path / "asm - main.STL")
    M.box((-6.0, -20.0, -50.0), (0.0, 120.0, 350.0)).to_stl(tmp_path / "asm - plate.STL")
    spec = {"group": "front_wing", "prefix": "asm - ", "scale": 0.001, "axes": ["-z", "-x", "+y"], "mirror": "all",
            "anchor": {"x": ["min", -0.9], "y": ["min", 0.0, "main"], "z": ["min", 0.095]},
            "parts": [{"name": "main", "file": "main", "kind": "skin"}, {"name": "plate", "file": "plate"}]}
    parts, secs, info = C.load_assembly(spec, tmp_path)
    names = [m.name for m, _ in parts]
    assert names == ["main_r", "main_l", "plate_r", "plate_l"]
    assert all(m.is_watertight() and m.volume() > 0 for m, _ in parts)
    lo = np.min([m.bounds()[0] for m, _ in parts], axis=0)
    hi = np.max([m.bounds()[1] for m, _ in parts], axis=0)
    assert lo[0] == pytest.approx(-0.9) and lo[2] == pytest.approx(0.095)
    assert hi[1] == pytest.approx(0.506) and lo[1] == pytest.approx(-0.506)      # 500 mm half span + 6 mm plate
    main = dict(zip(names, [m for m, _ in parts]))["main_r"]
    assert main.volume() == pytest.approx(abs(C.polygon_area(foil)) * 500.0 * 1e-9, rel=3e-3)
    assert "main" in secs


def test_ct17_cad_wings():
    """The CT17 config with the team's CAD wings (skipped without the STL folder)."""
    from pathlib import Path
    cfg = Path(__file__).resolve().parents[1] / "configs" / "ct17_cfd.yaml"
    if not (cfg.parent / "../data/cad/Aerodynamic Elements").exists():
        pytest.skip("Aerodynamic Elements STL folder not present")
    car = build_car(cfg)
    assert all(p.mesh.is_watertight() and p.mesh.volume() > 0 for p in car.parts)
    nose = [p.mesh for p in car.parts if p.name.startswith("nose")]
    if nose:                                                           # 633-01-17IC Nood, read from the .SLDPRT
        lo, hi = nose[0].bounds()
        assert hi[0] - lo[0] == pytest.approx(1.156, abs=3e-3) and hi[1] == pytest.approx(0.241, abs=2e-3)
        assert lo[0] == pytest.approx(-0.997, abs=3e-3) and lo[2] == pytest.approx(0.099, abs=3e-3)   # CAD datum = car datum
        body = next(p.mesh for p in car.parts if p.name == "body")
        assert body.bounds()[0][0] > lo[0] + 0.3                       # the frame starts behind the nose cone's tip
    fw = [p.mesh for p in car.parts if p.group == "front_wing"]
    rw = [p.mesh for p in car.parts if p.group == "rear_wing"]
    assert min(m.bounds()[0][2] for m in fw) == pytest.approx(3.75 * 0.0254, abs=1e-4)     # measured clearance
    assert max(m.bounds()[1][1] for m in fw) == pytest.approx(-min(m.bounds()[0][1] for m in fw), abs=1e-6)
    assert max(m.bounds()[1][2] for m in rw) <= 1.2 and max(m.bounds()[1][0] for m in rw) <= 1.5494 + 0.2032 + 0.25
    assert min(m.bounds()[0][0] for m in fw) >= -0.2032 - 0.700
    low = build_car(cfg, Attitude(dz_front=-0.015, dz_rear=-0.015))
    assert min(p.mesh.bounds()[0][2] for p in low.parts if p.group == "front_wing") == pytest.approx(3.75 * 0.0254 - 0.015, abs=1e-4)
