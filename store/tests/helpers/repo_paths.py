"""Where things are, computed from this file's own location, so a test never counts `.parent` or `parents[N]` itself and a later move of a test file needs no path edit."""

from pathlib import Path

HELPERS = Path(__file__).resolve().parent
TESTS = HELPERS.parent
STORE = TESTS.parent
REPO = STORE.parent
SRC = STORE / "src"
VECTORS = TESTS / "vectors"
FIXTURES = TESTS / "fixtures"
GOLDEN = TESTS / "golden"
EVALS = TESTS / "evals"
