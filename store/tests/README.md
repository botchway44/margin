# store/tests

The plan and the reasons are in [docs/plans/store-tests-tidy.md](../../docs/plans/store-tests-tidy.md) (C-435).

## Rules

- A test lives in a folder named after the `chatstore` module it tests (`fence_run.py` -> `sandbox/`). While the move is under way, the files still in this folder are listed in `repo/test_tests_layout.py` (`TOP_LEVEL`); a new test never goes there.
- Helpers and fakes go in `helpers/`. They are imported by plain name (`from fence_world import ...`) because `pythonpath` in `store/pyproject.toml` puts `tests/helpers` and `tests/evals` on `sys.path`.
- Scripts that measure rather than pass or fail go in `evals/` (`memory_eval.py`, `summary_eval.py`, `notebook_eval.py`, `google_local_check.py`, and the `memeval/` harness). They are run by path from `store/`, for example `uv run python tests/evals/memory_eval.py`.
- Data files go in `vectors/`, `fixtures/` or `golden/`.
- Never import one test file from another. If two tests need the same object (a fake model, a rig, a constant), move it to `helpers/` in a `<name>_rig.py` module and import it from there.
- Do not add `__init__.py` to test folders (pytest imports files by their basename, so basenames must be unique).
- Read files through `helpers/repo_paths.py` (`REPO`, `STORE`, `SRC`, `TESTS`, `VECTORS`, `FIXTURES`, `GOLDEN`, `EVALS`), never `Path(__file__).parent` or `parents[N]`. A test then needs no path edit when its file moves.

## Checked by a test

`repo/test_tests_layout.py` fails when a `test_*.py` sits directly in `tests/` and is not on its list, when two test files share a basename, when a tests folder has an `__init__.py` (one allowed exception: `evals/memeval/`), or when a test file counts its own parents.

## Run

From `store/`: `uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py`. The autouse fixtures in `conftest.py` apply to every folder below it.
