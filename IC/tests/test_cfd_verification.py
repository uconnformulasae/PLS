"""Code verification cases (exact solutions, conservation, consistency). ~2-3 minutes."""
import pytest

from fsae_cfd.verification import cases as C

FAST = [C.poisson_exact, C.projection_divergence, C.taylor_green_order, C.kovasznay_order, C.tvd_boundedness,
        C.rotating_frame_exact, C.momentum_budget, C.wall_law, C.axle_load_algebra, C.gci_procedure,
        C.sdf_sphere, C.ib_geometry, C.cavity_re100]


@pytest.mark.parametrize("case", FAST, ids=[f.__name__ for f in FAST])
def test_case(case):
    r = case("quick")
    for x in (r if isinstance(r, list) else [r]):
        assert x.passed, f"{x.name}: {x.quantity} = {x.value} (criterion {x.criterion})"


def test_car_geometry(config_path):
    if not (config_path.parent / "../data/cad/Aerodynamic Elements").is_dir():
        pytest.skip("frontal area is checked on the CAD car; data/cad not present")
    assert C.car_geometry(config_path).passed
