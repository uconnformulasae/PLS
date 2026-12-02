"""Aerodynamic loads from the solver's force history: per part and per group, time-averaged,
with statistical uncertainty, converted to vehicle quantities.

Car axes: x rearward, y right, z up; moments about the front-axle ground point.
    drag      D  = +F_x        downforce  L = -F_z        side force S = +F_y (to the right)
Axle loads are the extra ground reactions the aero load causes (moment balance about the
contact points, including the pitching moment of drag acting above the ground):
    dN_rear = M_y / wheelbase      dN_front = -F_z - dN_rear
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats


def batch_mean_ci(x, n_batches=8, conf=0.95):
    """Mean and confidence half-width of a correlated time series by non-overlapping batch means."""
    x = np.asarray(x, float)
    if len(x) < 2 * n_batches:
        return float(np.mean(x)) if len(x) else np.nan, np.nan
    m = len(x) // n_batches
    b = x[: m * n_batches].reshape(n_batches, m).mean(axis=1)
    se = b.std(ddof=1) / np.sqrt(n_batches)
    return float(x.mean()), float(stats.t.ppf(0.5 + conf / 2, n_batches - 1) * se)


def axle_loads(F, M, wheelbase):
    """Front and rear aero axle loads (positive = pushes the axle down) from total force and moment."""
    F, M = np.asarray(F, float), np.asarray(M, float)
    rear = M[..., 1] / wheelbase
    front = -F[..., 2] - rear
    return front, rear


class LoadSet:
    """Force/moment histories per label, with grouping and averaging helpers."""

    def __init__(self, t, dt, F, M, Ff, labels, groups, rho, speed, area, wheelbase, t_avg_start):
        self.t = np.asarray(t)
        self.dt = np.asarray(dt)
        self.F = np.asarray(F)          # (nt, nlab, 3)
        self.M = np.asarray(M)
        self.Ff = np.asarray(Ff)
        self.labels = list(labels)
        self.groups = list(groups)
        self.rho = rho
        self.speed = speed
        self.area = area
        self.wheelbase = wheelbase
        self.t_avg_start = t_avg_start

    @property
    def q(self):
        return 0.5 * self.rho * self.speed ** 2

    @property
    def window(self):
        return self.t >= self.t_avg_start

    def group_names(self):
        seen = []
        for g in self.groups:
            if g not in seen:
                seen.append(g)
        return seen

    def series(self, group=None):
        """Total (or one group's) force and moment history, (nt, 3) each."""
        if group is None:
            sel = np.ones(len(self.labels), bool)
        else:
            sel = np.array([g == group or n == group for g, n in zip(self.groups, self.labels)])
        return self.F[:, sel].sum(axis=1), self.M[:, sel].sum(axis=1), self.Ff[:, sel].sum(axis=1)

    def _avg(self, x):
        w = self.window
        if not w.any():
            w = np.ones_like(w)
        dt = self.dt[w]
        return (x[w] * dt[:, None]).sum(axis=0) / dt.sum() if x.ndim == 2 else (x[w] * dt).sum() / dt.sum()

    def mean(self, group=None):
        F, M, Ff = self.series(group)
        return self._avg(F), self._avg(M), self._avg(Ff)

    def summary(self, n_batches=8):
        """Whole-car coefficients with 95 % statistical confidence half-widths."""
        F, M, Ff = self.series()
        front, rear = axle_loads(F, M, self.wheelbase)
        w = self.window if self.window.any() else np.ones(len(self.t), bool)
        q, A = self.q, self.area
        out = {}
        for name, x in (("drag_N", F[:, 0]), ("downforce_N", -F[:, 2]), ("side_N", F[:, 1]),
                        ("front_downforce_N", front), ("rear_downforce_N", rear),
                        ("roll_moment_Nm", M[:, 0]), ("yaw_moment_Nm", M[:, 2]),
                        ("friction_drag_N", Ff[:, 0])):
            m, ci = batch_mean_ci(x[w], n_batches)
            out[name] = (m, ci)
        D, Ld = out["drag_N"], out["downforce_N"]
        out["CdA_m2"] = (D[0] / q, D[1] / q)
        out["ClA_m2"] = (Ld[0] / q, Ld[1] / q)
        out["CD"] = (D[0] / q / A, D[1] / q / A)
        out["CL"] = (Ld[0] / q / A, Ld[1] / q / A)
        out["CsA_m2"] = (out["side_N"][0] / q, out["side_N"][1] / q)
        bal = front[w] / np.where(np.abs(-F[w, 2]) > 1e-9, -F[w, 2], np.nan)
        m, ci = batch_mean_ci(bal[np.isfinite(bal)], n_batches)
        out["front_balance"] = (m, ci)
        out["L_over_D"] = (Ld[0] / D[0] if D[0] else np.nan, np.nan)
        out["cop_x_m"] = (self.wheelbase * out["rear_downforce_N"][0] / Ld[0] if Ld[0] else np.nan, np.nan)
        return out

    def summary_table(self):
        s = self.summary()
        return pd.DataFrame([{"quantity": k, "mean": v[0], "95% CI +/-": v[1]} for k, v in s.items()])

    def group_table(self):
        rows = []
        q = self.q
        for g in self.group_names():
            F, M, Ff = self.mean(g)
            front, rear = axle_loads(F, M, self.wheelbase)
            rows.append({"group": g, "drag [N]": F[0], "downforce [N]": -F[2], "side [N]": F[1],
                         "CdA [m^2]": F[0] / q, "ClA [m^2]": -F[2] / q, "friction drag [N]": Ff[0],
                         "front axle [N]": front, "rear axle [N]": rear})
        df = pd.DataFrame(rows)
        tot = df.drop(columns="group").sum()
        tot["group"] = "TOTAL"
        return pd.concat([df, tot.to_frame().T], ignore_index=True)

    def part_table(self):
        rows = []
        q = self.q
        w = self.window if self.window.any() else np.ones(len(self.t), bool)
        dt = self.dt[w]
        Fm = (self.F[w] * dt[:, None, None]).sum(axis=0) / dt.sum()
        for i, (n, g) in enumerate(zip(self.labels, self.groups)):
            rows.append({"part": n, "group": g, "drag [N]": Fm[i, 0], "downforce [N]": -Fm[i, 2],
                         "side [N]": Fm[i, 1], "ClA [m^2]": -Fm[i, 2] / q, "CdA [m^2]": Fm[i, 0] / q})
        return pd.DataFrame(rows)

    def running_mean(self, group=None):
        """Cumulative time-average of drag and downforce from the start of the averaging window."""
        F, _, _ = self.series(group)
        w = self.window
        dt = self.dt[w]
        c = np.cumsum(dt)
        return self.t[w], np.cumsum(F[w, 0] * dt) / c, np.cumsum(-F[w, 2] * dt) / c
