# Plan: tidy store/tests (C-435)

Owner, 2026-12-18: "The tests folder is scattered, with lots of test files ... group them or whatever approach works, the files are too many scattered in the root."
Board (chat-app.md:84, 2026-12-17): "decide a structure ... and move without breaking CI paths ... finish the retrieval benchmark first".

Status: PR 1 (plumbing: helpers, evals, `repo_paths.py`, rigs, layout test, README) is built; PRs 2 to 5 move the test files. Measured on origin/main `185ea056` (2026-12-18); on `ce66453d` there are 361 top-level `test_*.py` and 6471 ids (four newer files still need a domain: `test_background_jobs_off`, `test_background_jobs_wiring`, `test_folderguard_nofolder`, `test_shell_scan_vectors`). This plan moves no file itself.

## 1. What is there today

`store/tests` has 405 files, 389 at the top level: 357 `test_*.py`; 12 helpers/fakes (`fake_google.py`, `fake_hf.py`, `fake_mcp.py`, `fake_sheets.py`, `fence_world.py`, `figtext.py`, `memory_golden.py`, `ws_fixture.py`, `ws_legacy_fixture.py`, `wsguard_world.py`, `zstd_pure.py`, `zstd_tables.py`); `conftest.py` (3 autouse fixtures); 4 eval scripts (`memory_eval.py`, `summary_eval.py`, `notebook_eval.py`, `google_local_check.py`); 11 shared data files (JSON vectors, `vendor-names-allowlist.txt`); folders `memeval/`, `fixtures/`, `golden/`, `vectors/`.

Baseline: `uv run pytest --collect-only -q` collects **6436 ids** (2026-12-18). No two `test_*.py` share a basename. Unit vs integration (heuristic): ~100 files start a real store server in a thread, ~48 spawn a subprocess, fake server, `sandbox-exec`, Docker or `run.sh`, ~209 are plain unit; 109 already carry `_unit`/`_unit_pN`. I do **not** propose a unit/integration folder split (section 2).

### Tests by domain

Folders follow `store/src/chatstore` module prefixes (assigned by what each file imports, then its name). File lists are in the move table in the PR; counts:

`workspace/` 50, `jobs/` 48, `models/` 48, `sandbox/` 35, `memory/` 33, `server/` 26, `tree/` 20, `notebook/` 15, `connectors/` 14, `agent/` 13, `browser/` 13, `fts/` 11, `ledger/` 10, `pins/` 9, `repo/` 9, `board/` 3. Total 357.

**Fit two domains** (placed by main subject; reviewer may move): board_permissions (board/connectors), memory_notes_job_folder (jobs), memory_scopes and limits (memory), llama_profile* (models/sandbox), egress_* (sandbox/browser), folderguard_workspaces and link_scan (sandbox/workspace), safefile_folderstate (workspace/sandbox), privacy (server/agent), read_channel (notebook/agent), fts_files_ledger_digest (fts/ledger), jobwork and jobnotes (jobs/sandbox), schedule_idle (jobs/models), small_lane* (memory/notebook), ondemand (models/notebook), run_sh_* (models/repo).

**Orphans** (import nothing from `chatstore`, test things outside `store/src`): browser_daemon_control, browser_wall, local_guard, run_sh_*, tools_runtime, diagrams, diagram_sources, no_vendor_names, paths_one_place, precommit_*, zstd_pure, memory_eval_*, memory_golden. They still have a home above.

## 2. Proposed layout

```
store/tests/
  conftest.py   stays (autouse fixtures apply to every subfolder)
  README.md     new: rules in 5
  helpers/      the 12 helpers/fakes + new rig modules + repo_paths.py
  evals/        4 scripts + memeval/
  vectors/      the shared JSON files + vendor-names-allowlist.txt
  fixtures/ golden/   stay
  <16 domain folders>  NO __init__.py
```

Why: 16 folders of 3 to 50 files named like the source modules, so "where is the test for `fence_run.py`" has one answer; a module's unit and integration tests change together.

Rejected: flat + markers only (root stays cluttered, every file edited); `unit/` + `integration/` (fuzzy split, ~200 files in one folder); one folder per module (~150 tiny folders); making `tests` a package or `--import-mode=importlib` (92 test-to-test imports would need rewriting; importlib does not put test folders on sys.path); merging `tree/` into `memory/` or `board/` into `workspace/` (kept apart to match module names).

## 3. Everything that depends on today's paths

- **pytest config** (`store/pyproject.toml:26-27`): testpaths recurses; ADD `pythonpath = ["tests/helpers", "tests/evals"]`. Covers the 54 plain-name helper imports (48 files) and the 25 `from memeval import` lines.
- **conftest autouse fixtures** apply to subfolders; prove per PR with `uv run pytest --fixtures-per-test tests/fts/test_fts_unit_p1.py | grep _own_outputs_folder`.
- **Import mode** stays `prepend`, no `__init__.py`: a moved file sees its own folder's siblings, not other folders'. Keep basenames unique.
- **Test files importing other test files:** 92 lines in 65 files; 32 cross domains and would break. Move the shared objects of 12 test modules into `helpers/` (test_schedule has 17 importers, test_google 7, test_workspace_ops 3, test_providers 2, test_notebook 2, plus test_bridge, test_connector_permissions, test_memory_tree, test_privacy, test_sandbox_unit, test_summarize_background, test_workspace_isolation).
- **`sys.path.insert` tricks** (5): google_local_check.py, memory_eval.py, summary_eval.py, notebook_eval.py, and **desktop/test/change-store.py:11** (imports `fake_google`). Point at `helpers/`.
- **`Path(__file__)` reads:** 62 lines (53 in 45 files + 9 `HERE / "<vector>.json"`). Add `helpers/repo_paths.py` (REPO, STORE, SRC, TESTS, VECTORS, FIXTURES, GOLDEN, EVALS) and use it everywhere, so later moves need no path edits. test_memory_eval_workspaces.py:91 runs `memory_eval.py` by path: use `EVALS`.
- **macOS CI path filter** `store-tests.yml:11` `!store/tests/repo/test_diagrams.py` (if missed, a diagram edit starts the macOS job; nothing breaks).
- **`--deselect tests/test_browser_real.py --deselect tests/test_sandbox_real.py`** in store-tests.yml:38, scripts/release.sh:46, CONTRIBUTING.md:15, AGENTS.md:26, docs/DEVELOPMENT.md:39. **Trap:** pytest silently ignores a `--deselect` path that does not exist, so a stale one runs both tests on a Mac with Docker. Move both files in the same PR as the path edits.
- **ruff lint-clean folders:** `scripts/precommit/lint_check.py:53` `store/tests/memeval/` becomes `store/tests/evals/` (read by `ruff-clean-folders.py`, ci.yml:102-114, `test_precommit_lint.py`).
- **pyright** covers `src` only: none. **Secret scan** `.gitleaks.toml:9,17`: widen to `store/tests/(\w+/)?test_mcp\.py` and the connector_health equivalent (`:28`, `:38` pinned to an old commit: no change).
- **Shared vectors read by desktop/UI code** (8 lines: desktop/test approval-text, bridge, change-approval, google-oauth, toolsigning tests; `connectors-fixture.ts`, `signed-in-upgrade.test.ts`): change only if vectors move (question 1).
- **Code comments citing a test path** (~18, in desktop/schedule, desktop/test, `change_record.py:7`, ui files, test docstrings): update in the moving PR (AGENTS.md:85, same PR).
- **Docs citing `store/tests/...`:** 42 `.md` files, 106 mentions (plus 27 bare `tests/test_*.py` in 15 files). Update living docs and open plans; history is question 2. `docs/plans/memory-search-compare.md:64` plans `store/tests/retrieval_eval.py` + `retbench/`: change to `store/tests/evals/`. No justfile references. Board lines (6 cite store/tests) change when next touched.

Not verified: tests that build a path from `os.getcwd()`; the proof in 4 (same ids, full suite green) catches that.

## 4. How to move safely

Every PR: `git mv` only (pure `R100`, `git log --follow` works); no test body edited except the lines in 3; a `moves.tsv` (old -> new) in the PR description, applied to docs and comments with one-off `git grep -l <old> | xargs sed`.

- **PR 1, plumbing (no test moves):** helpers -> `helpers/`; scripts + `memeval/` -> `evals/`; `pythonpath`; `repo_paths.py` and its 62 uses; shared objects -> `helpers/*_rig.py`; desktop change-store.py; LINT_FOLDERS; fix notebook_eval.py:96 (F841) and summary_eval.py:15 (F401); README; layout test with an allowlist of today's top-level files. ~40 files edited, 30 renamed.
- **PR 2, data + small domains:** vectors (question 1), `repo/`, `board/`, `fts/`, `ledger/`, `pins/`, `tree/` (62 tests); 8 desktop/UI vector paths; store-tests.yml:11; docs.
- **PR 3:** `notebook/`, `agent/`, `connectors/`, `browser/`, `sandbox/` (90); .gitleaks.toml; the 5 `--deselect` places; docs.
- **PR 4:** `server/`, `memory/`, `workspace/` (109); docs.
- **PR 5:** `jobs/`, `models/` (96); layout allowlist becomes empty (hard rule); docs.

Each PR shrinks the layout test's allowlist by exactly the files it moves: the allowlist is the progress record.

**Proof per PR** (from `store/`): list sorted collected ids (`pytest --collect-only -q`, strip the folder prefix) at the base commit and the branch; `diff` must say SAME with 6436 ids (PR 1 too: it moves no test); `git diff --name-status -M <base>...HEAD` shows no `D` lines and the `R100` count equals files moved; full suite green with the two `--deselect` paths updated. Positive control once (PR 1): move one test out, see `diff` list its ids, restore from a file backup. Desktop/UI: `cd desktop && npm test`; for PR 2 also `npx vitest run --project=unit tests/unit/connectors-fixture.ts tests/unit/signed-in-upgrade.test.ts` in `ui/apps/chat`.

**Cost and timing.** Every PR touching `store/**` runs the macOS job (~35 min, billed 10x): 5 PRs is about 3 hours of macOS time; fewer PRs would be too big to review. Merge each before cutting the next from fresh main. Start after #900-#903 merge (#900 edits `memeval/compaction.py`, `runner.py`, `tools.py`, `summary_eval.py`, `test_memory_eval_long.py`, `test_memory_eval_offline.py`, `test_pins.py`). Freeze new store test files during the series, or land them in their domain folder.

## 5. Keeping it tidy

`store/tests/README.md` rules: tests live in a folder named after the `chatstore` module they test; helpers and fakes in `helpers/` (plain-name imports via `pythonpath`); measuring scripts in `evals/`; data in `vectors/`, `fixtures/`, `golden/`; never import a test file from another folder (move the shared part to `helpers/`); no `__init__.py` in test folders; read files through `helpers/repo_paths.py`, never `Path(__file__).parents[N]`.

Cheap check `tests/repo/test_tests_layout.py` (~1 ms, normal suite) fails when (a) a `test_*.py` sits directly in `store/tests` (unless on the shrinking allowlist), (b) two share a basename, (c) a domain folder has `__init__.py`, (d) a test uses `Path(__file__).parent` / `parents[`. Prove it with a planted `tests/test_plant.py` (RED) first.

Lint-clean list: `helpers/` is clean (ruff 0.17.7), `evals/` has 2 errors (fixed in PR 1), so `lint_check.py:50-54` becomes `toolsources/`, `connectors/`, `store/tests/helpers/`, `store/tests/evals/`. Domain folders (268 errors across `tests/`) stay out until each reaches 0.

## 6. Questions for the owner

1. **Move the 11 shared vector files into `store/tests/vectors/`?** Touches 8 desktop/UI test lines (and the Node CI). Recommended: yes, in PR 2.
2. **Rewrite paths in `docs/history/` (10 files) and dated `docs/evals/` reports?** Recommended: update living docs, open plans and every runnable command (incl. `uv run python tests/memory_eval.py` in docs/evals); leave `docs/history/` prose as the record.
3. **Before or after the C-434 retrieval benchmark?** Recommended: start PR 1 when #900-#903 merge; if C-434 builds first it lands as planned and moves in PR 1; if PR 1 is first, C-434 writes straight into `store/tests/evals/`.
4. **5 PRs, or 3 larger** (saves ~70 macOS minutes)? Recommended: 5; a 180-file move PR is hard to review.
