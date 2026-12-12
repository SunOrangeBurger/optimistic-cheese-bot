"""M0 training entry point and fixed-batch CPU smoke run."""

import argparse
import hashlib
import json
import random
import subprocess
import os
import resource

import numpy as np
import torch
from torch.nn import functional as F

from engine.config import ConfigError, load_config
from engine.network import PolicyValueNet, parameter_count


def resolve_device(wanted: str) -> torch.device:
    if wanted == "cuda":
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA was requested but torch.cuda.is_available() is false")
        return torch.device("cuda")
    if wanted == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    return torch.device("cpu")


def resident_bytes() -> int | None:
    """Read current process RSS without an additional dependency (Linux)."""
    try:
        with open("/proc/self/statm", encoding="ascii") as statm:
            pages = int(statm.read().split()[1])
        return pages * os.sysconf("SC_PAGE_SIZE")
    except (OSError, ValueError, IndexError):
        return None


def provenance(cfg) -> dict:
    canonical = json.dumps(cfg.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
    try:
        commit = subprocess.run(["git", "rev-parse", "HEAD"], check=True, capture_output=True,
                                text=True).stdout.strip()
        dirty = bool(subprocess.run(["git", "status", "--porcelain"], check=True,
                                    capture_output=True, text=True).stdout.strip())
    except (OSError, subprocess.CalledProcessError):
        commit, dirty = "unavailable", True
    return {"config_hash": hashlib.sha256(canonical.encode()).hexdigest(),
            "git_commit": commit, "git_dirty": dirty, "seed": cfg.runtime.seed}


def run(config_path: str, smoke: bool) -> dict:
    cfg = load_config(config_path)
    random.seed(cfg.runtime.seed)
    np.random.seed(cfg.runtime.seed)
    torch.manual_seed(cfg.runtime.seed)
    torch.set_num_threads(cfg.runtime.cpu_threads)
    device = resolve_device(cfg.runtime.device)
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats(device)
    model = PolicyValueNet(cfg.network.input_planes, cfg.network.blocks,
                           cfg.network.channels, cfg.network.policy_size).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg.training.learning_rate,
                                  weight_decay=cfg.training.weight_decay)
    precision = {"fp16": torch.float16, "bf16": torch.bfloat16}.get(cfg.runtime.mixed_precision)
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda" and precision == torch.float16)
    steps = cfg.training.smoke_steps
    batch = cfg.training.batch_size
    # Synthetic fixed batch verifies the full forward/backward/optimizer path only.
    generator = torch.Generator(device="cpu").manual_seed(cfg.runtime.seed)
    positions = torch.randn(batch, cfg.network.input_planes, 8, 8, generator=generator).to(device)
    policies = torch.randint(cfg.network.policy_size, (batch,), generator=generator).to(device)
    values = torch.rand(batch, generator=generator).mul_(2).sub_(1).to(device)
    last = None
    model.train()
    for _ in range(steps):
        optimizer.zero_grad(set_to_none=True)
        with torch.autocast(device.type, dtype=precision, enabled=precision is not None):
            policy_logits, value_pred = model(positions)
            policy_loss = F.cross_entropy(policy_logits, policies)
            value_loss = F.mse_loss(value_pred, values)
            weight_loss = cfg.training.weight_decay * sum(p.float().square().sum() for p in model.parameters())
            loss = policy_loss + value_loss + weight_loss
        if not torch.isfinite(loss):
            raise RuntimeError("non-finite training loss")
        scaler.scale(loss).backward()
        scaler.unscale_(optimizer)
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        scaler.step(optimizer)
        scaler.update()
        rss = resident_bytes()
        if rss is not None and rss > cfg.runtime.max_ram_gib * (1024 ** 3):
            raise RuntimeError(f"process RSS exceeded {cfg.runtime.max_ram_gib:g} GiB RAM budget")
        last = {"policy_loss": policy_loss.item(), "value_loss": value_loss.item(),
                "weight_decay_loss": weight_loss.item(), "loss": loss.item()}
    gpu_memory = ({"max_vram_allocated_gib": round(torch.cuda.max_memory_allocated(device) / (1024 ** 3), 3),
                  "max_vram_reserved_gib": round(torch.cuda.max_memory_reserved(device) / (1024 ** 3), 3)}
                 if device.type == "cuda" else {})
    return {"device": str(device), "steps": steps, "batch_size": batch,
            "parameters": parameter_count(model), "loss_finite": True,
            "max_rss_gib": round((resident_bytes() or 0) / (1024 ** 3), 3),
            **gpu_memory, **provenance(cfg), **last}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--smoke", action="store_true", help="run the configured CPU/GPU smoke steps")
    args = parser.parse_args()
    try:
        print(json.dumps(run(args.config, args.smoke), sort_keys=True))
    except (ConfigError, RuntimeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
