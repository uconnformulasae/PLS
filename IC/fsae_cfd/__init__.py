"""fsae_cfd - local full-car aerodynamics for the CT17 FSAE car.

Incompressible LES (finite volume, immersed boundary, wall model) of the air around the car as it
moves: straight running, yaw / sideslip, crosswind, steady cornering (rotating frame), ride height,
pitch and roll, rotating wheels, moving ground and the radiator.

    from fsae_cfd import CarCase, VehicleMotion
    res = CarCase("configs/ct17_cfd.yaml", VehicleMotion(speed=15.0), resolution="coarse").run()
    res.summary_table()
"""
from .case import RESOLUTIONS, CarCase, CarResult, DomainSpec
from .geometry.car import Attitude, build_car
from .motion import Atmosphere, VehicleMotion, motion_from_lap_state

__all__ = ["CarCase", "CarResult", "DomainSpec", "RESOLUTIONS", "VehicleMotion", "Atmosphere", "Attitude",
           "build_car", "motion_from_lap_state"]
__version__ = "0.1.0"
