"""Smooth symbolic (CasADi) Magic Formula 6.1: the same equations as ``mf61.MF61`` (pure and
combined Fx, Fy) with every sign / min / max / abs replaced by a smooth stand-in, so an NLP
solver gets continuous gradients. Works on CasADi SX/MX symbols or plain floats.

Differences from ``mf61.MF61`` (all vanish away from the switch points):
    sign(x)      -> tanh(x / eps)
    abs(x)       -> sqrt(x^2 + eps^2)
    min(E, 1)    -> smooth minimum
    max(G, 0)    -> smooth maximum
    max(Fz, 1)   -> smooth maximum
    sign(Kya)    -> the constant sign at FNOMIN (it does not change with load in a fitted tire)
"""
from __future__ import annotations

import math

import casadi as ca

from .mf61 import DEFAULTS, MF61

EPS = 1e-6


def _smax(a, b, e):
    return 0.5 * (a + b + ca.sqrt((a - b) ** 2 + e * e))


def _smin(a, b, e):
    return 0.5 * (a + b - ca.sqrt((a - b) ** 2 + e * e))


def _sabs(x, e):
    return ca.sqrt(x * x + e * e)


class MF61Sym:
    """Symbolic MF 6.1. ``coef``: .tir dictionary (or ``mf61.MF61.c``). ``eps_sign`` is the slip
    width [-, rad] over which the sign switches are smoothed, ``eps_ratio`` the width of the
    min / max clamps on the shape factors."""

    def __init__(self, coef: dict, eps_sign=1e-3, eps_ratio=1e-3):
        self.c = {**DEFAULTS, **{k: v for k, v in coef.items() if not str(k).startswith("_")}}
        self.es, self.er = eps_sign, eps_ratio
        ref = MF61(self.c)
        k0 = float(ref.cornering_stiffness(self.c["FNOMIN"] * self.c["LFZO"]))
        self._sKya = 1.0 if k0 >= 0 else -1.0

    def _sgn(self, x):
        return ca.tanh(x / self.es)

    def _base(self, fz, gamma, p):
        c = self.c
        fz = _smax(fz, 1.0, 1.0)
        fz0 = c["FNOMIN"] * c["LFZO"]
        dfz = (fz - fz0) / fz0
        p = c["NOMPRES"] if p is None else p
        dpi = (p - c["NOMPRES"]) / c["NOMPRES"]
        return c, fz, fz0, dfz, dpi, gamma

    # ---- pure longitudinal
    def fx0(self, kappa, fz, gamma=0.0, p=None, parts=False, mu_scale=1.0):
        """``mu_scale`` (may be symbolic) multiplies the friction like LMUX: peak and offset, not stiffness."""
        c, fz, fz0, dfz, dpi, g = self._base(fz, gamma, p)
        SHx = (c["PHX1"] + c["PHX2"] * dfz) * c["LHX"]
        SVx = fz * (c["PVX1"] + c["PVX2"] * dfz) * c["LVX"] * c["LMUX"] * mu_scale
        kx = kappa + SHx
        Cx = c["PCX1"] * c["LCX"]
        mux = (c["PDX1"] + c["PDX2"] * dfz) * (1 + c["PPX3"] * dpi + c["PPX4"] * dpi ** 2) * \
            (1 - c["PDX3"] * g ** 2) * c["LMUX"] * mu_scale
        Dx = mux * fz
        Ex = _smin((c["PEX1"] + c["PEX2"] * dfz + c["PEX3"] * dfz ** 2) * (1 - c["PEX4"] * self._sgn(kx)) * c["LEX"],
                   1.0, self.er)
        Kxk = fz * (c["PKX1"] + c["PKX2"] * dfz) * ca.exp(c["PKX3"] * dfz) * \
            (1 + c["PPX1"] * dpi + c["PPX2"] * dpi ** 2) * c["LKX"]
        Bx = Kxk / (Cx * Dx + EPS)
        F = Dx * ca.sin(Cx * ca.atan(Bx * kx - Ex * (Bx * kx - ca.atan(Bx * kx)))) + SVx
        if parts:
            return F, {"Kxk": Kxk, "Dx": Dx, "mux": mux}
        return F

    # ---- pure lateral
    def fy0(self, alpha, fz, gamma=0.0, p=None, parts=False, mu_scale=1.0):
        """``mu_scale`` (may be symbolic) multiplies the friction like LMUY: peak and offsets, not stiffness."""
        c, fz, fz0, dfz, dpi, g = self._base(fz, gamma, p)
        ag = _sabs(g, self.es)
        Kya = c["PKY1"] * fz0 * (1 + c["PPY1"] * dpi) * (1 - c["PKY3"] * ag) * \
            ca.sin(c["PKY4"] * ca.atan(fz / ((c["PKY2"] + c["PKY5"] * g ** 2) * (1 + c["PPY2"] * dpi) * fz0 + EPS))) \
            * c["LKY"]
        Kyg0 = fz * (c["PKY6"] + c["PKY7"] * dfz) * (1 + c["PPY5"] * dpi) * c["LKYC"]
        SVyg = fz * (c["PVY3"] + c["PVY4"] * dfz) * g * c["LKYC"] * c["LMUY"] * mu_scale
        SVy = fz * (c["PVY1"] + c["PVY2"] * dfz) * c["LVY"] * c["LMUY"] * mu_scale + SVyg
        SHy = (c["PHY1"] + c["PHY2"] * dfz) * c["LHY"] + (Kyg0 * g - SVyg) / (Kya + self._sKya * EPS)
        ay = alpha + SHy
        Cy = c["PCY1"] * c["LCY"]
        muy = (c["PDY1"] + c["PDY2"] * dfz) * (1 + c["PPY3"] * dpi + c["PPY4"] * dpi ** 2) * \
            (1 - c["PDY3"] * g ** 2) * c["LMUY"] * mu_scale
        Dy = muy * fz
        Ey = _smin((c["PEY1"] + c["PEY2"] * dfz) * (1 + c["PEY5"] * g ** 2 - (c["PEY3"] + c["PEY4"] * g) * self._sgn(ay))
                   * c["LEY"], 1.0, self.er)
        By = Kya / (Cy * Dy + EPS)
        F = Dy * ca.sin(Cy * ca.atan(By * ay - Ey * (By * ay - ca.atan(By * ay)))) + SVy
        if parts:
            return F, {"Kya": Kya, "By": By, "Cy": Cy, "Dy": Dy, "muy": muy, "SHy": SHy, "SVy": SVy}
        return F

    # ---- combined slip
    def fx(self, kappa, alpha, fz, gamma=0.0, p=None):
        c, fz_, fz0, dfz, dpi, g = self._base(fz, gamma, p)
        F0 = self.fx0(kappa, fz, gamma, p)
        if c["RBX1"] == 0:
            return F0
        SHxa = c["RHX1"]
        Bxa = (c["RBX1"] + c["RBX3"] * g ** 2) * ca.cos(ca.atan(c["RBX2"] * kappa)) * c["LXAL"]
        Cxa, Exa = c["RCX1"], _smin(c["REX1"] + c["REX2"] * dfz, 1.0, self.er)
        a_s = alpha + SHxa
        G = ca.cos(Cxa * ca.atan(Bxa * a_s - Exa * (Bxa * a_s - ca.atan(Bxa * a_s)))) / \
            ca.cos(Cxa * ca.atan(Bxa * SHxa - Exa * (Bxa * SHxa - ca.atan(Bxa * SHxa))))
        return _smax(G, 0.0, self.er) * F0

    def fy(self, kappa, alpha, fz, gamma=0.0, p=None):
        c, fz_, fz0, dfz, dpi, g = self._base(fz, gamma, p)
        F0, parts = self.fy0(alpha, fz, gamma, p, parts=True)
        if c["RBY1"] == 0:
            return F0
        SHyk = c["RHY1"] + c["RHY2"] * dfz
        Byk = (c["RBY1"] + c["RBY4"] * g ** 2) * ca.cos(ca.atan(c["RBY2"] * (alpha - c["RBY3"]))) * c["LYKA"]
        Cyk, Eyk = c["RCY1"], _smin(c["REY1"] + c["REY2"] * dfz, 1.0, self.er)
        ks = kappa + SHyk
        G = ca.cos(Cyk * ca.atan(Byk * ks - Eyk * (Byk * ks - ca.atan(Byk * ks)))) / \
            ca.cos(Cyk * ca.atan(Byk * SHyk - Eyk * (Byk * SHyk - ca.atan(Byk * SHyk))))
        DVyk = parts["muy"] * fz_ * (c["RVY1"] + c["RVY2"] * dfz + c["RVY3"] * g) * ca.cos(ca.atan(c["RVY4"] * alpha))
        SVyk = DVyk * ca.sin(c["RVY5"] * ca.atan(c["RVY6"] * kappa)) * c["LVYKA"]
        return _smax(G, 0.0, self.er) * F0 + SVyk

    def stiffness(self, fz, gamma=0.0, p=None):
        """(C_kappa, C_alpha) slip and cornering stiffness magnitudes [N, N/rad]."""
        _, px = self.fx0(0.0, fz, gamma, p, parts=True)
        _, py = self.fy0(0.0, fz, gamma, p, parts=True)
        return _sabs(px["Kxk"], 1.0), _sabs(py["Kya"], 1.0)

    def peaks(self, fz, gamma=0.0, p=None):
        """(Dx, Dy) Magic-Formula peak factors [N] (the peak force when C >= 1 and E <= 1)."""
        _, px = self.fx0(0.0, fz, gamma, p, parts=True)
        _, py = self.fy0(0.0, fz, gamma, p, parts=True)
        return _sabs(px["Dx"], 1.0), _sabs(py["Dy"], 1.0)


class MF61TireSym:
    """Vehicle-facing wrapper with the sign conventions of ``mf61.MF61Tire``: turn-relative camber
    (deg, - = top leaning toward the force), lateral force + for + slip angle."""

    def __init__(self, tire, eps_sign=1e-3, eps_ratio=1e-3):
        """``tire``: an ``mf61.MF61Tire`` (its coefficients already include lambda_mu)."""
        self.m = MF61Sym(tire.m.c, eps_sign, eps_ratio)
        self.sK = float(tire.sK)
        self.thrust_sign = float(tire.thrust_sign)
        self.es = eps_sign

    def gamma_mf(self, gamma_turn_deg, d):
        return -d * self.thrust_sign * gamma_turn_deg * (math.pi / 180.0)

    def forces(self, kappa, alpha, fz, gamma_turn_deg, p=None):
        d = self.sK * ca.tanh(alpha / self.es)
        g = self.gamma_mf(gamma_turn_deg, d)
        return self.m.fx(kappa, alpha, fz, g, p), self.sK * self.m.fy(kappa, alpha, fz, g, p)
