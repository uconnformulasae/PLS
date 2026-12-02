"""A free rigid body with the full Newton-Euler equations (step B4 of the multibody roadmap).

State  x = [r (3, world), q (4, body -> world), v (3, CG velocity in body axes), w (3, body axes)]
Equations (body axes, no small-angle assumption):
    m (dv/dt + w x v) = F
    I dw/dt + w x (I w) = M          (I: full inertia tensor about the CG, products allowed)
    dr/dt = R(q) v,   dq/dt = 1/2 q * (0, w)

This is the reference the vehicle model's sprung mass is checked against: it conserves energy and
angular momentum when unforced, and shows the intermediate-axis instability.
"""
from __future__ import annotations

import dataclasses as dc

import numpy as np

from .spatial import quat_rate, quat_to_matrix


@dc.dataclass
class RigidBody:
    mass: float
    inertia: np.ndarray            # 3x3 about the CG, body axes

    def __post_init__(self):
        self.inertia = np.asarray(self.inertia, float)
        if self.inertia.shape == (3,):
            self.inertia = np.diag(self.inertia)
        self.inv_inertia = np.linalg.inv(self.inertia)

    def rates(self, x, force_body=np.zeros(3), moment_body=np.zeros(3)):
        q, v, w = x[3:7], x[7:10], x[10:13]
        R = quat_to_matrix(q)
        dv = force_body / self.mass - np.cross(w, v)
        dw = self.inv_inertia @ (moment_body - np.cross(w, self.inertia @ w))
        return np.concatenate([R @ v, quat_rate(q, w), dv, dw])

    def energy(self, x):
        v, w = x[7:10], x[10:13]
        return 0.5 * self.mass * v @ v + 0.5 * w @ self.inertia @ w

    def angular_momentum_world(self, x):
        return quat_to_matrix(x[3:7]) @ (self.inertia @ x[10:13])


def rk4(f, x, dt):
    k1 = f(x)
    k2 = f(x + 0.5 * dt * k1)
    k3 = f(x + 0.5 * dt * k2)
    k4 = f(x + dt * k3)
    return x + dt / 6.0 * (k1 + 2 * k2 + 2 * k3 + k4)
