import numpy as np
import pytest

from fsae_cfd.forces import LoadSet, axle_loads, batch_mean_ci


def test_batch_means_cover_the_mean():
    rng = np.random.default_rng(0)
    hits = 0
    for _ in range(200):
        x = 5 + np.convolve(rng.standard_normal(4000), np.ones(20) / 20, "same")   # correlated noise
        m, ci = batch_mean_ci(x, 8)
        hits += abs(m - 5) <= ci
    assert 0.88 <= hits / 200 <= 1.0


def test_loadset_coefficients_and_balance():
    n = 400
    t = np.linspace(0, 1, n)
    F = np.zeros((n, 2, 3))
    M = np.zeros((n, 2, 3))
    F[:, 0] = [100.0, 0.0, -300.0]          # wing: downforce 300 N at x = 0.4
    M[:, 0] = np.cross([0.4, 0, 0.3], F[0, 0])
    F[:, 1] = [50.0, 0.0, 0.0]              # body drag only
    L = LoadSet(t, np.full(n, t[1] - t[0]), F, M, np.zeros_like(F), ["fw", "body"], ["front_wing", "body"],
                1.2, 15.0, 1.1, 1.5, 0.2)
    s = L.summary()
    q = 0.5 * 1.2 * 225
    assert s["CdA_m2"][0] == pytest.approx(150 / q)
    assert s["ClA_m2"][0] == pytest.approx(300 / q)
    fr, rr = axle_loads(F[0].sum(0), M[0].sum(0), 1.5)
    assert rr == pytest.approx((300 * 0.4 + 100 * 0.3) / 1.5)
    assert s["front_balance"][0] == pytest.approx(fr / 300)
    gt = L.group_table()
    assert float(gt.set_index("group").loc["TOTAL", "drag [N]"]) == pytest.approx(150)
