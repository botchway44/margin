#!/usr/bin/env bash
# The fast pre-commit checks (board C-59): lint, format, secret scan.
# Install once per checkout:  git config core.hooksPath scripts/ci/hooks
# CI runs this same script (.github/workflows/ci.yml), so a check added here runs there too.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

echo "== lint: store type check (basedpyright) =="
bash scripts/typecheck-store.sh

echo "== format: Python (ruff) =="
# ruff is not a project dependency; run it through uv so no install is needed.
uvx ruff check store/src store/tests
uvx ruff format --check store/src store/tests

echo "== secret scan =="
bash scripts/ci/secret-scan.sh

echo "pre-commit checks passed"
