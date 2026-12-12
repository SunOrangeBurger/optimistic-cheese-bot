# AlphaZero Chess

This repository is being rebuilt in milestones as a Python, PyTorch, python-chess
self-play system. The old Knightwatch browser frontend is retained temporarily while
the replacement engine is developed; it is not part of training or inference.

## Environment

Python 3.12+, `uv`, and a working NVIDIA driver are required for CUDA training. The
CPU smoke profile works without CUDA. Project process memory is budgeted to at most
8 GiB; worker counts are deliberately conservative.

```sh
uv sync --all-groups
uv run python -m train.loop --config configs/tiny_cpu.yaml --smoke
```

CUDA profiles are `configs/small_gpu.yaml` and `configs/base.yaml`. The local Fedora host
has been verified with `nvidia-smi` and `torch.cuda.is_available()`; the previous isolated
runner lacked device access. Check both commands again after driver or environment changes.

Development is gated by `reports/` milestone reports and acceptance tests. A milestone
is not complete until its tests have been run and their real output recorded.
