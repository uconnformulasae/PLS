"""Shared fixtures (the CFD tests use config_path)."""
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@pytest.fixture(scope="session")
def config_path():
    return ROOT / "configs" / "ct17_cfd.yaml"
