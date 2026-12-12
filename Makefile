.PHONY: smoke test

smoke:
	uv run python -m train.loop --config configs/tiny_cpu.yaml --smoke

test:
	uv run python -m pytest
