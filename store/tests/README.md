# store/tests

The plan and reasons are in [docs/plans/store-tests-tidy.md](../../docs/plans/store-tests-tidy.md) (C-435).

## Rules

- A test lives in a folder named after the `chatstore` module it tests (`fence_run.py` -> `sandbox/`). Until the move is done, files still here are listed in `repo/test_tests_layout.py` (`TOP_LEVEL`); a new test never goes there.
- Helpers and fakes go in `helpers/`, imported by plain name (`from fence_world import ...`): `pythonpath` in `store/pyproject.toml` puts `tests/helpers` and `tests/evals` on `sys.path`.
- Scripts that measure rather than pass or fail go in `evals/` (`memory_eval.py`, `summary_eval.py`, `notebook_eval.py`, `google_local_check.py`, the `memeval/` harness). Run them by path from `store/`: `uv run python tests/evals/memory_eval.py`.
- Data files go in `vectors/`, `fixtures/` or `golden/`.
- Never import one test file from another. Shared objects (a fake model, a rig, a constant) go in `helpers/` as a `<name>_rig.py` module.
- No `__init__.py` in test folders (pytest imports by basename, so basenames must be unique).
- Read files through `helpers/repo_paths.py` (`REPO`, `STORE`, `SRC`, `TESTS`, `VECTORS`, `FIXTURES`, `GOLDEN`, `EVALS`), never `Path(__file__).parent` or `parents[N]`, so a moved test needs no path edit.

`repo/test_tests_layout.py` fails when a `test_*.py` sits directly in `tests/` and is not listed, when two test files share a basename, when a tests folder has an `__init__.py` (one exception: `evals/memeval/`), or when a test counts its own parents.

## Run

From `store/`: `uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py`. The autouse fixtures in `conftest.py` apply to every folder below it.
