"""Kane's method in minimal coordinates: the assembly step of the multibody core.

Each moving part k (a sprung body, an unsprung mass, a spinning wheel, later a rack or a crank)
describes, at the current configuration, how its CG velocity and angular velocity depend on the
generalized speeds u (n of them), and what is left over when u_dot = 0:

    V_k     = Jv_k u                 (3 x n, any frame common to all parts)
    a_k     = Jv_k u_dot + av_k      (av_k: centripetal, Coriolis, transport terms)
    omega_k = Jw_k u
    alpha_k = Jw_k u_dot + aw_k

Kane's equations  sum_k Jv_k^T (F_k - m_k a_k) + Jw_k^T (T_k - I_k alpha_k - omega_k x I_k omega_k) + Q = 0
give M u_dot = f with
    M = sum_k m_k Jv_k^T Jv_k + Jw_k^T I_k Jw_k
    f = sum_k Jv_k^T (F_k - m_k av_k) + Jw_k^T (T_k - I_k aw_k - omega_k x I_k omega_k) + Q
F_k, T_k are the applied force at the CG and the applied moment; a force F applied at another
point P adds Jv_P^T F (``Part.add_point_force``). Q holds generalized forces of internal elements
(a spring between two parts does work only on their relative coordinate). Constraint forces do
no work and never appear: the joints are built into the coordinates.
"""
from __future__ import annotations

import dataclasses as dc

import numpy as np

from .spatial import cross


@dc.dataclass
class Part:
    name: str
    mass: float
    inertia: np.ndarray          # 3x3 in the common frame at this configuration
    Jv: np.ndarray               # 3 x n
    Jw: np.ndarray               # 3 x n
    av: np.ndarray               # 3
    aw: np.ndarray               # 3
    omega: np.ndarray            # 3, angular velocity (for the gyroscopic term)
    force: np.ndarray = dc.field(default_factory=lambda: np.zeros(3))
    moment: np.ndarray = dc.field(default_factory=lambda: np.zeros(3))


class KaneSystem:
    def __init__(self, n):
        self.n = n
        self.parts: list[Part] = []
        self.Q = np.zeros(n)
        self.M_add = np.zeros((n, n))     # inertia acting directly on generalized speeds
        self.point_terms = []          # (Jv_P, F)

    def add(self, part: Part):
        self.parts.append(part)
        return part

    def add_point_force(self, Jv_point, force):
        """A force applied at a point whose velocity is Jv_point @ u."""
        self.point_terms.append((Jv_point, np.asarray(force, float)))

    def assemble(self):
        n = self.n
        M = self.M_add.copy()
        f = self.Q.copy()
        for p in self.parts:
            if p.mass:
                M += p.mass * p.Jv.T @ p.Jv
                f += p.Jv.T @ (p.force - p.mass * p.av)
            I = p.inertia
            if np.any(I):
                M += p.Jw.T @ I @ p.Jw
                f += p.Jw.T @ (p.moment - I @ p.aw - cross(p.omega, I @ p.omega))
            elif np.any(p.moment):
                f += p.Jw.T @ p.moment
        for Jv, F in self.point_terms:
            f += Jv.T @ F
        return M, f

    def solve(self):
        M, f = self.assemble()
        return np.linalg.solve(M, f)
