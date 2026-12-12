"""Strict YAML configuration loading for engine runs."""

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class NetworkConfig(StrictModel):
    blocks: int = Field(ge=1, le=40)
    channels: int = Field(ge=16, le=512)
    input_planes: int = 105
    policy_size: int = 4672


class TrainingConfig(StrictModel):
    batch_size: int = Field(ge=1)
    learning_rate: float = Field(gt=0)
    weight_decay: float = Field(ge=0)
    smoke_steps: int = Field(ge=1)


class RuntimeConfig(StrictModel):
    device: Literal["cpu", "cuda", "auto"]
    max_ram_gib: float = Field(gt=0, le=8)
    cpu_threads: int = Field(ge=1, le=16)
    mixed_precision: Literal["none", "bf16", "fp16"]
    seed: int = Field(ge=0)
    selfplay_workers: int = Field(ge=1, le=2)


class AppConfig(StrictModel):
    schema_version: int = 1
    name: str
    network: NetworkConfig
    training: TrainingConfig
    runtime: RuntimeConfig

    @model_validator(mode="after")
    def validate_precision(self):
        if self.runtime.device == "cpu" and self.runtime.mixed_precision != "none":
            raise ValueError("CPU profiles must set runtime.mixed_precision to 'none'")
        return self


class ConfigError(ValueError):
    """Raised when a config is invalid or cannot be read."""


def load_config(path: str | Path) -> AppConfig:
    path = Path(path)
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ConfigError("configuration root must be a mapping")
        return AppConfig.model_validate(raw)
    except (OSError, yaml.YAMLError, ValidationError, TypeError) as exc:
        if isinstance(exc, ValidationError):
            unknown = [e for e in exc.errors() if e["type"] == "extra_forbidden"]
            if unknown:
                keys = ", ".join(".".join(map(str, e["loc"])) for e in unknown)
                raise ConfigError(f"unknown configuration key(s): {keys}") from exc
        raise ConfigError(str(exc)) from exc
