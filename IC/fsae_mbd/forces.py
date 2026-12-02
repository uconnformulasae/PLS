"""Force elements (step B6 of the multibody roadmap): springs with preload, bump stops, dampers from a
force-velocity curve (the damper dyno, data/dampers) or from bump / rebound coefficients, and the
anti-roll bar as a torsion element.

Every element returns the force at the damper (or bar) and its stored energy, so the whole-car
model can check energy conservation."""
from __future__ import annotations

import dataclasses as dc
from pathlib import Path

import numpy as np


@dc.dataclass
class Spring:
    """Coil spring at the damper: force = preload + k * compression (compression + shortens)."""
    rate: float                  # N/m
    preload: float = 0.0         # N at zero compression

    def force(self, compression):
        return self.preload + self.rate * compression

    def energy(self, compression):
        return self.preload * compression + 0.5 * self.rate * compression ** 2


@dc.dataclass
class BumpStop:
    """Progressive bump stop: zero until ``gap`` of compression is used, then k1 x + k3 x^3."""
    gap: float                   # m of damper compression before contact
    k1: float = 50e3             # N/m       ASSUMED until the bump-stop rubber is measured
    k3: float = 5e8              # N/m^3     ASSUMED

    def force(self, compression):
        x = max(compression - self.gap, 0.0)
        return self.k1 * x + self.k3 * x ** 3

    def energy(self, compression):
        x = max(compression - self.gap, 0.0)
        return 0.5 * self.k1 * x ** 2 + 0.25 * self.k3 * x ** 4


class Damper:
    """Force at the damper vs damper speed (+ compression / bump).

    ``Damper.linear(c_bump, c_rebound)``: two slopes, blended smoothly through zero.
    ``Damper.from_csv(path)``: a dyno curve with columns velocity [m/s] and force [N] (+ in bump);
    columns named like 'velocity'/'vel'/'v' and 'force'/'f' are found automatically, inch and lbf
    headers (e.g. 'velocity_in_s', 'force_lbf') are converted. Outside the measured range the end
    slopes are continued."""

    def __init__(self, v, f, source="table", blend=0.01):
        order = np.argsort(v)
        self.v, self.f = np.asarray(v, float)[order], np.asarray(f, float)[order]
        self.source, self.blend = source, blend

    @classmethod
    def linear(cls, c_bump, c_rebound, blend=0.01):
        d = cls(np.array([-1.0, 0.0, 1.0]), np.array([-c_rebound, 0.0, c_bump]), "coefficients", blend)
        d.c = (c_bump, c_rebound)
        return d

    @classmethod
    def from_csv(cls, path):
        import pandas as pd
        df = pd.read_csv(path)
        cols = {c.lower(): c for c in df.columns}
        vcol = next(cols[c] for c in cols if c.startswith(("vel", "v_", "v")) and "lbf" not in c)
        fcol = next(cols[c] for c in cols if c.startswith(("force", "f_", "f")) and c != vcol.lower())
        v = df[vcol].to_numpy(float) * (0.0254 if "in" in vcol.lower() else 1.0)
        f = df[fcol].to_numpy(float) * (4.4482216 if "lbf" in fcol.lower() else 1.0)
        return cls(v, f, f"dyno {Path(path).name}")

    def force(self, speed):
        if hasattr(self, "c"):
            cb, cr = self.c
            w = 0.5 * (1.0 + np.tanh(speed / self.blend))
            return (cr + (cb - cr) * w) * speed
        v, f = self.v, self.f
        if speed < v[0]:
            return f[0] + (speed - v[0]) * (f[1] - f[0]) / (v[1] - v[0])
        if speed > v[-1]:
            return f[-1] + (speed - v[-1]) * (f[-1] - f[-2]) / (v[-1] - v[-2])
        return float(np.interp(speed, v, f))


@dc.dataclass
class AntiRollBar:
    """Torsion bar between the left and right wheel travel of one axle, expressed at the wheels:
    force on the left wheel = k_wheel * (t_left - t_right), equal and opposite on the right."""
    k_wheel: float               # N/m (roll stiffness / track^2)

    def forces(self, t_left, t_right):
        f = self.k_wheel * (t_left - t_right)
        return f, -f

    def energy(self, t_left, t_right):
        return 0.5 * self.k_wheel * (t_left - t_right) ** 2
