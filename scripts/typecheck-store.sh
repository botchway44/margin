#!/usr/bin/env bash
# Type-check store/src with basedpyright ("standard" mode, see store/pyproject.toml). The existing errors are in
# store/.basedpyright/baseline.json; only a NEW error fails. Shrink the baseline (never grow it) with
# `cd store && uv run basedpyright --writebaseline` after fixing some.
set -euo pipefail
cd "$(dirname "$0")/../store"
exec uv run basedpyright
