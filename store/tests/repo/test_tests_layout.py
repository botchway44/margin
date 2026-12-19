"""The tests folder stays tidy (C-435; the rules are in tests/README.md).

Fails when (a) a `test_*.py` sits directly in `store/tests` and is not on TOP_LEVEL (the list only shrinks: each PR that moves test files into a domain
folder deletes their names from it, and when it is empty the rule is absolute), (b) two `test_*.py` files anywhere under `tests/` share a basename (pytest's
default import mode needs unique basenames), (c) an `__init__.py` sits in a tests folder (ALLOWED_INIT names the one that must), (d) a test file finds its own
folder with `Path(__file__).parent` or `parents[N]` instead of `helpers/repo_paths.py` (ALLOWED_OWN_PATH names the ones that must, none today)."""

import re
from collections import Counter

from repo_paths import TESTS

# Every test file that sat directly in tests/ when this test was written (this file lives in repo/, so it is not on the list). Delete a name when its file moves.
TOP_LEVEL = frozenset(
    """

""".split()
)
ALLOWED_INIT = frozenset(
    {"evals/memeval/__init__.py"}
)  # the eval harness is a package (`from memeval import ...`); pythonpath puts evals/ on sys.path
ALLOWED_OWN_PATH: frozenset[str] = frozenset()
OWN_PATH = re.compile(
    r"Path\(__file__\)(\.resolve\(\))?\.parents?\b|os\.path\.dirname\(__file__\)"
)


def _test_files() -> list[str]:
    return sorted(
        str(p.relative_to(TESTS))
        for p in TESTS.rglob("test_*.py")
        if "__pycache__" not in p.parts
    )


def test_no_test_file_sits_in_the_tests_root_unless_it_is_on_the_list() -> None:
    top = {p.name for p in TESTS.glob("test_*.py")}
    assert not top - TOP_LEVEL, (
        f"put a new test in its domain folder, not in tests/ itself: {sorted(top - TOP_LEVEL)}"
    )
    assert not TOP_LEVEL - top, (
        f"these files moved or were deleted: remove them from TOP_LEVEL: {sorted(TOP_LEVEL - top)}"
    )


def test_two_test_files_never_share_a_basename() -> None:
    counts = Counter(name.rsplit("/", 1)[-1] for name in _test_files())
    twice = sorted(n for n, c in counts.items() if c > 1)
    assert not twice, (
        f"pytest imports test files by basename: rename one of each pair: {twice}"
    )


def test_a_tests_folder_has_no_init_file() -> None:
    found = {
        str(p.relative_to(TESTS))
        for p in TESTS.rglob("__init__.py")
        if "__pycache__" not in p.parts
    }
    assert found <= ALLOWED_INIT, (
        f"no __init__.py in tests folders (it changes how pytest imports the files): {sorted(found - ALLOWED_INIT)}"
    )


def test_a_test_finds_files_through_repo_paths_not_its_own_folder() -> None:
    me = "repo/test_tests_layout.py"
    bad = [
        name
        for name in _test_files()
        if name != me
        and name not in ALLOWED_OWN_PATH
        and OWN_PATH.search((TESTS / name).read_text(encoding="utf-8"))
    ]
    assert not bad, (
        f"use helpers/repo_paths.py (REPO, SRC, TESTS, VECTORS, FIXTURES, GOLDEN, EVALS), not Path(__file__).parent or parents[N]: {bad}"
    )
