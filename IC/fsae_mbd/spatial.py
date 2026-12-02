"""Rotations for the multibody core: unit quaternions, rotation matrices, skew matrices, Euler angles.

Conventions (ISO 8855, as the rest of the lap sim): x forward, y left, z up. A quaternion
q = [w, x, y, z] maps body-frame vectors to the world frame: v_world = R(q) v_body. Euler angles are
the vehicle-dynamics yaw-pitch-roll sequence (z, then y, then x): psi yaw (+ left), theta pitch
(+ nose down), phi roll (+ right side down), the same signs as ``fsae_vd.multibody``.
"""
from __future__ import annotations

import numpy as np


def skew(v):
    """Matrix S(v) with S(v) @ w = v x w."""
    x, y, z = v
    return np.array([[0.0, -z, y], [z, 0.0, -x], [-y, x, 0.0]])


def quat_to_matrix(q):
    w, x, y, z = q / np.linalg.norm(q)
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
        [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
        [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


def quat_rate(q, omega_body):
    """dq/dt for a body angular velocity given in body axes."""
    w, x, y, z = q
    p, r_, s = omega_body
    return 0.5 * np.array([-x * p - y * r_ - z * s,
                           w * p + y * s - z * r_,
                           w * r_ + z * p - x * s,
                           w * s + x * r_ - y * p])


def euler_to_quat(phi=0.0, theta=0.0, psi=0.0):
    """Roll phi, pitch theta, yaw psi [rad] (applied yaw, then pitch, then roll) -> quaternion."""
    cr, sr = np.cos(phi / 2), np.sin(phi / 2)
    cp, sp = np.cos(theta / 2), np.sin(theta / 2)
    cy, sy = np.cos(psi / 2), np.sin(psi / 2)
    return np.array([cr * cp * cy + sr * sp * sy,
                     sr * cp * cy - cr * sp * sy,
                     cr * sp * cy + sr * cp * sy,
                     cr * cp * sy - sr * sp * cy])


def quat_to_euler(q):
    """Quaternion -> (phi roll, theta pitch, psi yaw) [rad]."""
    w, x, y, z = q / np.linalg.norm(q)
    phi = np.arctan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
    theta = np.arcsin(np.clip(2 * (w * y - z * x), -1.0, 1.0))
    psi = np.arctan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return phi, theta, psi


def cross(a, b):
    """3-vector cross product (np.cross is ~10x slower for single vectors)."""
    return np.array([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])
