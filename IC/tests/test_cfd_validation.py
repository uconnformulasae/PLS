"""Validation cases against experiments / literature. Minutes each: pytest -m slow"""
import pytest

from fsae_cfd.verification import cases as C

SLOW = [C.poiseuille_order, C.taylor_couette, C.cylinder_re40, C.cylinder_re100, C.sphere_re100, C.flat_plate, C.flat_plate_penalty,
        C.naca0012, C.ground_effect_trend]


@pytest.mark.slow
@pytest.mark.parametrize("case", SLOW, ids=[f.__name__ for f in SLOW])
def test_case(case):
    r = case("quick")
    for x in (r if isinstance(r, list) else [r]):
        assert x.passed, f"{x.name}: {x.quantity} = {x.value} (criterion {x.criterion})"
