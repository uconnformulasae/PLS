"""V01 log replay (fsae_vd.replay_log) on a synthetic run, so it runs without the (git-ignored) AiM logs:
a 240 m slalom driven at a steady speed, with the lateral acceleration and yaw rate a car on that line has."""
import numpy as np
import pandas as pd
import pytest

pytest.importorskip("casadi")

from fsae_vd import golden as G
from fsae_vd import replay_log as RL
from fsae_vd.track import from_xy
from fsae_vd.units import G0


@pytest.fixture(scope="module")
def model():
    from fsae_pt.vehicle_pt import PTVehicle
    from fsae_vd.chassis_corner_sym import CornerChassisModel
    from fsae_vd.vehicle import for_model
    st = G.golden_study()
    return CornerChassisModel(for_model(PTVehicle(st.cfg0, st.ptc0), "corner"), driveline="halfshafts")


def synthetic_run(v):
    """A slalom (+-2.5 m, 40 m pitch: ~0.06 1/m peak curvature) driven at ``v`` m/s."""
    x = np.arange(0.0, 240.0, 0.5)
    y = 2.5 * np.sin(2 * np.pi * x / 40.0) * np.clip(x / 30.0, 0, 1)
    tr = from_xy(x, y, 0.5, 0.02, name="synthetic slalom", closed=False)
    s = tr.s
    k = tr.kappa
    df = pd.DataFrame({"t": s / v, "s": s, "v": np.full_like(s, v), "ax": 0.0, "ay": v * v * k,
                       "yaw_rate": v * k, "roll_rate": 0.0, "pitch_rate": 0.0, "throttle": 0.3,
                       "p_front": 0.0, "p_rear": 0.0})
    return RL.LoggedRun(tr.name, df, tr, [])


def test_speed_mode_follows_a_slalom(model):
    run = synthetic_run(12.0)
    r = RL.replay(model, run, mode="speed")
    assert r.completed, r.error
    assert r.metrics["resets"] == 0, r.events
    assert r.metrics["max_path_offset_m"] < 1.0
    assert r.metrics["ay_corr"] > 0.9
    assert r.metrics["yaw_rate_corr"] > 0.9
    assert abs(r.metrics["time_err_pct"]) < 5.0


def test_reset_where_the_model_cannot_follow(model):
    """At 3x the grip limit's speed the model must leave the line, be reset and still reach the end."""
    run = synthetic_run(12.0)
    run.df["v"] = 30.0
    run.df["ay"] = 30.0 ** 2 * run.track.kappa[np.searchsorted(run.track.s, run.df["s"]).clip(max=len(run.track.s) - 1)]
    assert np.abs(run.df["ay"]).max() > 2.5 * G0
    r = RL.replay(model, run, mode="speed")
    assert r.completed, r.error
    assert r.metrics["resets"] >= 1
    assert set(r.events.columns) >= {"s", "reason", "v_model", "v_log"}
    assert RL.replay(model, run, mode="speed", resets=False).completed is False
