import json
import subprocess
import sys
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_tiny_config_runs_cpu_training_smoke_under_ten_minutes():
    started = time.monotonic()
    result = subprocess.run(
        [sys.executable, "-m", "train.loop", "--config", "configs/tiny_cpu.yaml", "--smoke"],
        cwd=ROOT,
        check=True,
        text=True,
        capture_output=True,
        timeout=600,
    )
    record = json.loads(result.stdout.strip().splitlines()[-1])
    assert record["device"] == "cpu"
    assert record["steps"] >= 1
    assert record["loss_finite"] is True
    assert time.monotonic() - started < 600
