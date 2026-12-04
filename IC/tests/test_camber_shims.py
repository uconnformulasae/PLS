"""Camber shim packs: the static camber is measured with shims already fitted, so shims can come out as well as go in,
up to what the upper bracket takes."""
import pytest

import fsae_vd as vd
from fsae_vd import adjust
from fsae_vd.axlemodel import AxleModel

IN = 0.0254


@pytest.fixture(scope="module")
def cfg():
    return vd.load_config("configs/ct17_baseline.yaml")


def test_fitted_pack_and_reach(cfg):
    a = cfg.adjustability
    assert adjust.shim_pack_known(a) and sum(a.shims_installed) == 4 and a.shims_max == 10
    lo, hi = adjust.shim_change_range(a)
    assert lo == pytest.approx(-adjust.shim_stack(a, a.shims_installed))            # every shim out
    assert hi == pytest.approx(a.shims_max * max(a.shim_thicknesses) - adjust.shim_stack(a, a.shims_installed))
    assert all(sum(c) <= a.shims_max for c, _ in adjust.shim_packs(a))
    assert adjust.shim_counts_for(a, 0.0) == tuple(a.shims_installed)                  # no change = the fitted pack


def test_shims_move_camber_both_ways(cfg):
    cams = []
    for d in (-0.05 * IN, 0.0, 0.05 * IN):
        c = cfg.copy()
        c.set("adjust.camber_shim_front", d)
        cams.append(AxleModel(c, "front").static_camber())
    assert cams[0] < cams[1] < cams[2]                                                 # out = more negative
    assert cams[1] == pytest.approx(cfg.front.static_camber_deg, abs=0.3)
    assert cams[2] - cams[1] == pytest.approx(0.343, abs=0.03)                         # 0.137 deg per 0.02 in


def test_space_and_out_of_reach_note(cfg):
    feats, _ = adjust.build_space(cfg)
    f = next(x for x in feats if x.path == "adjust.camber_shim_front")
    assert min(f.values) < 0 < max(f.values)
    c = cfg.copy()
    c.set("adjust.camber_shim_front", -0.2 * IN)                                       # more than is fitted
    assert any("outside what the bracket takes" in n for n in AxleModel(c, "front").notes)
