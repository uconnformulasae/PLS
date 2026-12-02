"""Aero maps: run a set of motion states and tabulate the coefficients for the lap simulator.

    states = ride_height_grid(dz_front=[-0.01, 0, 0.01], dz_rear=[-0.01, 0, 0.01])
    df = sweep(config, states, resolution="quick")
    df.to_csv("results/cfd/aero_map.csv")      # -> ct17_baseline.yaml aero.aero_map_file

Each row: the state (speed, sideslip, corner radius, ride heights, roll) and ClA, CdA, CsA,
front/rear ClA, balance, with 95 % statistical half-widths.
"""
from __future__ import annotations

import itertools

import pandas as pd

from .case import CarCase
from .motion import VehicleMotion


def ride_height_grid(speed=15.0, dz_front=(0.0,), dz_rear=(0.0,), sideslip_deg=(0.0,), corner_radius=(None,),
                     roll_deg=(0.0,)):
    return [VehicleMotion(speed=speed, dz_front=f, dz_rear=r, sideslip_deg=b, corner_radius=R, roll_deg=ph)
            for f, r, b, R, ph in itertools.product(dz_front, dz_rear, sideslip_deg, corner_radius, roll_deg)]


def sweep(config, states, resolution="quick", car_lengths=10.0, average_from=4.0, log=print, save_dir=None, **case_kw):
    rows = []
    for i, m in enumerate(states):
        log(f"[{i + 1}/{len(states)}] {m.describe()}")
        res = CarCase(config, m, resolution=resolution, log=lambda s: None, **case_kw).run(car_lengths, average_from)
        if save_dir:
            res.save(f"{save_dir}/state_{i:03d}")
        s = res.summary()
        q = res.loads.q
        rows.append({"speed": m.speed, "sideslip_deg": m.sideslip_deg, "corner_radius": m.corner_radius,
                     "dz_front": m.dz_front, "dz_rear": m.dz_rear, "roll_deg": m.roll_deg,
                     "ClA": s["ClA_m2"][0], "ClA_ci": s["ClA_m2"][1], "CdA": s["CdA_m2"][0], "CdA_ci": s["CdA_m2"][1],
                     "CsA": s["CsA_m2"][0], "ClA_front": s["front_downforce_N"][0] / q,
                     "ClA_rear": s["rear_downforce_N"][0] / q, "front_balance": s["front_balance"][0],
                     "yaw_moment_Nm_per_q": s["yaw_moment_Nm"][0] / q, "roll_moment_Nm_per_q": s["roll_moment_Nm"][0] / q})
        log(f"      ClA {rows[-1]['ClA']:.3f}  CdA {rows[-1]['CdA']:.3f}  balance {rows[-1]['front_balance']:.3f}")
    return pd.DataFrame(rows)
