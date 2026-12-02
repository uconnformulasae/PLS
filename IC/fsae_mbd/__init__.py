"""fsae_mbd: multibody core for the full-car simulation (roadmap steps B4-B6).

    spatial     quaternions, rotation matrices, Euler angles
    rigid_body  free 6-DOF rigid body, full Newton-Euler (the reference for the sprung mass)
    kane        Kane's method in minimal coordinates: parts -> mass matrix and forcing
    forces      springs, bump stops, dampers (dyno curve or coefficients), anti-roll bars
    car         MultibodyCar: 6-DOF sprung body + 4 corners on hard-point paths, wheel spin, tires

    import fsae_vd as vd, fsae_mbd as mbd
    car = mbd.MultibodyCar(vd.Vehicle(vd.load_config("configs/ct17_baseline.yaml")))
    t, X, U, ch = car.simulate(car.static_state(15.0), lambda t, x, c: (0.05, 120.0, 0.0), 3.0)
"""
from .car import CORNERS, MultibodyCar
from .forces import AntiRollBar, BumpStop, Damper, Spring
from .kane import KaneSystem, Part
from .rigid_body import RigidBody, rk4
from .spatial import euler_to_quat, quat_to_euler, quat_to_matrix
