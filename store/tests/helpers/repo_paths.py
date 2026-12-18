"""Where things are, computed from this file's own location, so a test never counts `.parent` or `parents[N]` itself and a later move of a test file needs no path edit."""

from pathlib import Path

HELPERS = Path(__file__).resolve().parent
TESTS = HELPERS.parent
STORE = TESTS.parent
REPO = STORE.parent
SRC = STORE / "src"
VECTORS = TESTS  # the shared JSON vector files are still directly in tests/ today; the PR that moves them to tests/vectors/ changes only this line
FIXTURES = TESTS / "fixtures"
GOLDEN = TESTS / "golden"
EVALS = TESTS / "evals"
