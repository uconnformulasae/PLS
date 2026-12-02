"""Grid convergence: observed order, Richardson extrapolation and the Grid Convergence Index.

Celik, Ghia, Roache, Freitas, Coleman & Raad (2008), "Procedure for estimation and reporting of
uncertainty due to discretization in CFD applications", J. Fluids Eng. 130, 078001.
"""
from __future__ import annotations

import numpy as np


def observed_order(errors, h):
    """Least-squares slope of log(error) vs log(h) (for cases with an exact solution)."""
    e, h = np.asarray(errors, float), np.asarray(h, float)
    p = np.polyfit(np.log(h), np.log(e), 1)[0]
    pairs = np.log(e[:-1] / e[1:]) / np.log(h[:-1] / h[1:])
    return float(p), pairs


def gci_three_grids(phi, h, safety=1.25):
    """phi, h ordered fine -> coarse (phi1, phi2, phi3). Returns a dict with apparent order p,
    extrapolated value, relative errors and the fine-grid GCI (fraction)."""
    f1, f2, f3 = map(float, phi)
    h1, h2, h3 = map(float, h)
    r21, r32 = h2 / h1, h3 / h2
    e21, e32 = f2 - f1, f3 - f2
    out = {"phi": (f1, f2, f3), "h": (h1, h2, h3), "r21": r21, "r32": r32}
    if e21 == 0 or e32 == 0:
        out.update(p=np.nan, converged="exact", phi_ext=f1, ea21=0.0, gci21=0.0)
        return out
    s = np.sign(e32 / e21)
    p = 2.0
    for _ in range(100):
        q = np.log((r21 ** p - s) / (r32 ** p - s))
        pn = abs(np.log(abs(e32 / e21)) + q) / np.log(r21)
        if abs(pn - p) < 1e-10:
            p = pn
            break
        p = pn
    R = e21 / e32
    kind = "monotonic" if 0 < R < 1 else ("oscillatory" if -1 < R < 0 else "divergent")
    phi_ext = (r21 ** p * f1 - f2) / (r21 ** p - 1)
    ea21 = abs((f1 - f2) / f1) if f1 != 0 else np.nan
    eext = abs((phi_ext - f1) / phi_ext) if phi_ext != 0 else np.nan
    gci = safety * ea21 / (r21 ** p - 1)
    out.update(p=float(p), convergence=kind, R=float(R), phi_ext=float(phi_ext), ea21=float(ea21),
               e_ext21=float(eext), gci21=float(gci))
    return out


def gci_two_grids(phi_fine, phi_coarse, r, p_assumed=1.0, safety=3.0):
    """Two-grid estimate with an assumed order (Roache's safety factor 3)."""
    ea = abs((phi_fine - phi_coarse) / phi_fine)
    return safety * ea / (r ** p_assumed - 1)
