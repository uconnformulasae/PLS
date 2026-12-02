"""Run the verification and validation suite and tabulate the results."""
from __future__ import annotations

import time
import traceback

import pandas as pd

from . import cases as C


def run_suite(level="full", include=None, exclude=(), config=None, log=print):
    results = []
    fns = list(C.CODE_VERIFICATION) + list(C.VALIDATION)
    if config is not None:
        fns.insert(len(C.CODE_VERIFICATION), lambda level, _c=config: C.car_geometry(_c, level))
    for fn in fns:
        name = getattr(fn, "__name__", "car_geometry")
        name = "car_geometry" if name == "<lambda>" else name
        if include is not None and name not in include:
            continue
        if name in exclude:
            continue
        t0 = time.perf_counter()
        try:
            r = fn(level)
            rs = r if isinstance(r, list) else [r]
            results.extend(rs)
            for x in rs:
                log(f"{'PASS' if x.passed else 'FAIL'}  {x.name}: {x.quantity} = {x.value:.4g}  ({x.criterion})")
        except Exception as e:  # report, keep going
            log(f"ERROR {name}: {e}")
            log(traceback.format_exc())
            results.append(C.Result(name, "error", "exception", float("nan"), str(e), False, "runs"))
        log(f"      [{time.perf_counter() - t0:.0f} s]")
    return results


def table(results):
    return pd.DataFrame([r.row() for r in results])


def markdown(results):
    df = table(results)
    df["value"] = df["value"].map(lambda v: f"{v:.4g}")
    cols = ["case", "quantity", "value", "reference", "criterion", "pass"]
    lines = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
    for _, r in df.iterrows():
        lines.append("| " + " | ".join(str(r[c]) for c in cols) + " |")
    return "\n".join(lines)
