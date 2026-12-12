#!/usr/bin/env bash
set -euo pipefail
exec uv run python -m train.loop --config "${1:-configs/tiny_cpu.yaml}" --smoke
