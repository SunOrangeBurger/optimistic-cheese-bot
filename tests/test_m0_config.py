from pathlib import Path

import pytest

from engine.config import ConfigError, load_config


ROOT = Path(__file__).resolve().parents[1]


def test_tiny_profile_is_cpu_sized_and_within_ram_budget():
    cfg = load_config(ROOT / "configs" / "tiny_cpu.yaml")
    assert (cfg.network.blocks, cfg.network.channels) == (4, 64)
    assert cfg.training.batch_size == 16
    assert cfg.runtime.device == "cpu"
    assert cfg.runtime.max_ram_gib == 8


def test_unknown_keys_are_rejected(tmp_path):
    config = tmp_path / "bad.yaml"
    config.write_text("runtime:\n  device: cpu\n  typo: true\n", encoding="utf-8")
    with pytest.raises(ConfigError, match="unknown"):
        load_config(config)


def test_gpu_profile_is_explicitly_cuda():
    cfg = load_config(ROOT / "configs" / "small_gpu.yaml")
    assert cfg.runtime.device == "cuda"
    assert cfg.runtime.max_ram_gib == 8


def test_every_profile_respects_the_accepted_ram_and_worker_limits():
    for name in ("tiny_cpu.yaml", "small_gpu.yaml", "base.yaml", "large_gpu.yaml"):
        cfg = load_config(ROOT / "configs" / name)
        assert cfg.runtime.max_ram_gib <= 8
        assert cfg.runtime.selfplay_workers <= 2
