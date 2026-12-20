# Plan: tidy store/tests (C-435)

Owner, 2026-12-18: "The tests folder is scattered, with lots of test files ... group them or whatever approach works, the files are too many scattered in the root."
Board (chat-app.md:84, 2026-12-17): "decide a structure ... and move without breaking CI paths ... finish the retrieval benchmark first".

Status: PR 1 (plumbing: helpers, evals, `repo_paths.py`, rigs, layout test, README) is built; PRs 2 to 5 move the test files. Measured on origin/main `185ea056` (2026-12-18); on `ce66453d` there are 361 top-level `test_*.py` and 6471 collected ids (`test_background_jobs_off`, `test_background_jobs_wiring`, `test_folderguard_nofolder` and `test_shell_scan_vectors` came after the table in 1; they still need a domain). This plan itself moves no file.

## 1. What is there today

`store/tests` has 405 files; 389 entries sit directly at the top level:

| Kind | Count | Files |
|---|---|---|
| pytest test files (`test_*.py`) | 357 | grouped by domain below |
| shared helpers and fakes (imported by tests) | 12 | `fake_google.py`, `fake_hf.py`, `fake_mcp.py`, `fake_sheets.py`, `fence_world.py`, `figtext.py`, `memory_golden.py`, `ws_fixture.py`, `ws_legacy_fixture.py`, `wsguard_world.py`, `zstd_pure.py`, `zstd_tables.py` |
| pytest config | 1 | `conftest.py` (3 autouse fixtures, lines 10, 22, 32) |
| eval / measurement scripts (not pytest, 0 `def test`) | 4 | `memory_eval.py`, `summary_eval.py`, `notebook_eval.py`, `google_local_check.py` (a manual end-to-end check, run by path) |
| shared data (JSON vectors, allowlist) | 11 | `builtin-tool-contracts.json`, `change-digest-vectors.json`, `connectors-describe.json`, `fingerprint-{compat,grants,v2,vectors}.json`, `permission-vectors.json`, `signed-in-upgrade-vectors.json`, `tool-hash-vectors.json`, `vendor-names-allowlist.txt` |
| folders | 4 | `memeval/` (14 files, eval harness package), `fixtures/` (4), `golden/` (1), `vectors/` (1) |

Baseline: `uv run pytest --collect-only -q` collects **6436 test ids** (run 2026-12-18 in this worktree). No two `test_*.py` share a basename (checked: 0 duplicates).

Unit vs integration (a heuristic, not verified file by file): about 100 test files start a real store HTTP server in a thread (`chatstore.server.make_server`), about 48 more spawn a subprocess, a fake HTTP server, `sandbox-exec`, Docker or `run.sh`; about 209 are plain unit tests. 109 files already carry a `_unit` / `_unit_pN` name. I do **not** propose splitting unit and integration into folders (see 2).

### Tests by domain (from what each file imports from `chatstore`, then its name)

Names below drop `test_` and `.py`. Folder names follow `store/src/chatstore` module prefixes.

| Domain folder | Files | Members |
|---|---|---|
| `workspace/` | 50 | artifacts, artifacts_docx, artifacts_unit_p1-p3, changes, chat_artifacts, chat_dir, chat_path, chat_reveal, chat_tools_unit, chatdirs, chatfolder, context_parts, files_page, files_page_unit_p1/p2/p3/p5, folderstate_unit, groups_to_projects, importer, importer_unit_p1-p2, inside_casefold, node_writer_unit_p1-p2, safefile_folderstate, transfer, transfer_unit_p1-p3, version_hook, versions, versions_guard, versions_review, workspace, workspace_files, workspace_isolation, workspace_notes, workspace_of_race, workspace_ops, workspace_review, workspace_routes, workspaces, workspaces_compare, workspaces_legacy, workspaces_migrate, workspaces_review, workspaces_snapshot |
| `jobs/` | 48 | catchup, catchup_routes_unit_p1-p2, cron_unit_p1-p5, job_follow_delete, job_follow_delete_review, job_follow_delete_round2, job_parent_project, jobfolders, jobfolders_review, jobfolders_workspace_rules, jobindex, jobnotes, jobparent, jobparent_unit_p1-p3, jobrebuild, jobrecord_unit_p1-p2, jobrecords_unit_p1-p2, jobwork, launchagent_unit_p1-p6, memory_notes_job_folder, needs_you, notify_guard, notify_guard_unit, notify_send_unit_p1-p2, notify_sender_choice, runlog, schedule, schedule_idle, tasks, tasks_open, watcher, watcher_real, watcher_routes_moved |
| `models/` | 48 | downloads, downloads_api, downloads_change, downloads_choose_again, downloads_queue, downloads_real_store, downloads_routes_queue, first_word, fit_one_rule, llama_profile, llama_profile_default_deny, llama_profile_follow_ups, llama_profile_sandbox, llama_projects, llama_worktrees, llama_wrap_models, llama_wrap_real, low_disk_pause, model_activity, model_activity_days, model_activity_range, model_activity_unit_p1-p2, model_catalog, model_catalog_json, model_choice_parity, model_fit_bands, model_gate, model_health, model_health_unit_p1-p2, model_retry, model_retry_unit_p1-p2, model_search, model_sweep, model_switch, model_waits, models_catalog_route, models_delete, models_fit, models_manifest, models_protect, models_state, ondemand, run_sh_bound_files, run_sh_model_files, run_sh_wrap |
| `sandbox/` | 35 | egress_local, egress_proxy, fence_gap, fence_job_json, fence_jobs, fence_network_rules, fence_own_mac, fence_probe, fence_profile, fence_profile_ancestors, fence_run, fence_run_memory, fence_s10_review, fence_scope, fence_scope_alias_absent, fence_scope_paths, fence_scope_runs, fence_stream, folderguard, folderguard_http, folderguard_vectors, folderguard_workspaces, link_scan, local_access, local_access_server, mask_sensitive, safefile_unit, sandbox_real, sandbox_unit, shell_fence_bypasses, shell_fence_system, shell_jobs_route, shell_limits, shell_routes, shell_stream_route |
| `memory/` | 33 | agent_memory, consolidate, consolidate_unit_p1-p4, episode_routes, episodes, limits, me_consolidate, me_consolidate_own_words, me_consolidate_pins, me_consolidate_review, me_declined_more, me_job_more, memory, memory_eval_long, memory_eval_offline, memory_eval_workspaces, memory_files_unit_p1-p5, memory_golden, memory_notes_more, memory_page, memory_page_routes, memory_scopes, principles, principles_unit, small_lane, small_lane_wiring |
| `server/` | 26 | buildid, buildid_unit, bulk_count, datadir, datadir_unit_p1-p3, firstrun_state, instance_unit_p1-p3, keychain_switch, page_token_routes, pager_unit_p1-p3, paging, prefs, prefs_routes_moved, privacy, server_backlog, server_env_lock_race, server_env_two_writers, store, updates_needs, updates_routes |
| `tree/` | 20 | memory_tree, tree_facts_digit_names, tree_facts_unit_p1-p6, tree_nodes_unit_p1-p3, tree_quote_counters, tree_render_unit_p1-p6, tree_routes_unit, tree_upgrade_unit_p1 |
| `notebook/` | 15 | agent_compact, notebook, notebook_rank_unit_p1-p3, notebook_rebuild, notebook_restore, notebook_restore_review, notebook_resume_unit, notebook_routes_moved, read_channel, summarize, summarize_background, summarize_routes, textunits_unit |
| `connectors/` | 14 | connector_health, connector_permissions, connectors, google, google_more, google_reconnect_tag, google_sheets, google_sheets_write, mcp, providers, signed_in_permission, tool_jobs, toolsources, wall_hint |
| `agent/` | 13 | agent_cli, agent_run_fallback, approval_confirm, approval_confirm_unit, approval_replace, bridge, client_gone, read_channel_shell, runchat, taskchat_unit, toolcalls_unit_p1-p3 |
| `browser/` | 13 | browser_daemon_control, browser_files, browser_files_routes, browser_local_evil, browser_local_real, browser_proxy_unit, browser_real, browser_upload, browser_wall, local_guard, search_config_routes_moved, search_engines, webtools |
| `fts/` | 11 | fts, fts_chats, fts_files_ledger_digest, fts_files_unit_p1-p2, fts_unit_p1-p6 |
| `ledger/` | 10 | digest, ledger, ledger_digest_unit_p1-p6, sourcelog, traces |
| `pins/` | 9 | autopins, pin_observer, pins, pins_edit, pins_followups, pins_followups_privacy, pins_followups_probes, pins_keep, pins_routes |
| `repo/` | 9 | diagram_sources, diagrams, no_vendor_names, paths_one_place, precommit_format, precommit_lint, precommit_staged, tools_runtime, zstd_pure |
| `board/` | 3 | board_permissions, board_routes, board_templates |
| **total** | **357** | |

**Fit two domains** (placed by what they mainly test; the reviewer may move them): board_permissions (board / connectors), memory_notes_job_folder (jobs: it imports jobfolders, not memory), memory_scopes (memory by name, imports only chatdirs), limits (memory; imports ledger, digest, notebook too), llama_profile* (models / sandbox: the fence profile for llama-server), egress_* (sandbox / browser), folderguard_workspaces and link_scan (sandbox / workspace), safefile_folderstate (workspace / sandbox), privacy (server / agent), read_channel (notebook / agent), fts_files_ledger_digest (fts / ledger), jobwork and jobnotes (jobs / sandbox), schedule_idle (jobs / models), small_lane* (memory / notebook), ondemand (models / notebook), run_sh_* (models / repo).

**Orphans** (import nothing from `chatstore`; they test something outside `store/src`): browser_daemon_control, browser_wall, local_guard (all `browser/` at the repo root), run_sh_* and tools_runtime (`run.sh`), diagrams, diagram_sources, no_vendor_names, paths_one_place, precommit_* (repo checks), zstd_pure (tests a helper in `tests/` itself), memory_eval_* and memory_golden (test the eval harness and a golden). They still have a home above.

## 2. Proposed layout

```
store/tests/
  conftest.py          stays (its autouse fixtures apply to every subfolder)
  README.md            new: the rules in 5
  helpers/             the 12 helpers/fakes + new rig modules + repo_paths.py
  evals/               memory_eval.py, summary_eval.py, notebook_eval.py, google_local_check.py, memeval/
  vectors/             the 10 shared JSON files + vendor-names-allowlist.txt (+ today's folderguard.json)
  fixtures/  golden/   stay as they are
  <16 domain folders>  as in the table; NO __init__.py in them
```

Why: 16 folders of 3 to 50 files, named like the source modules, so "where is the test for `fence_run.py`" has one answer. Unit and integration tests of one module change together, so they stay together.

Rejected:
- **Leave flat + pytest markers only.** Does not answer the owner's complaint (the files stay in the root); markers also need every file edited.
- **`tests/unit` + `tests/integration`.** The split is fuzzy (100 files start a real server for one test and not for the next) and still leaves ~200 files in one folder.
- **One folder per source module (~150 folders).** Too many tiny folders.
- **Make `tests` a package / `--import-mode=importlib`.** Every test-to-test import (92 lines) would have to be rewritten; importlib mode does not put test folders on sys.path, so `from test_x import` stops working.
- **Merging `tree/` into `memory/`** (53 files) or `board/` into `workspace/`: possible; kept apart to match module names.

## 3. Everything that depends on today's paths

| What | Where | Count | Change needed |
|---|---|---|---|
| pytest config | `store/pyproject.toml:26-27` (`testpaths = ["tests"]`, `faulthandler_timeout`) | 1 | testpaths recurses: none. ADD `pythonpath = ["tests/helpers", "tests/evals"]` (pytest 9.2.0 in uv.lock supports it) |
| conftest autouse fixtures | `tests/conftest.py:10,22,32` | 3 | none: a root conftest applies to all subfolders. Prove it per PR: `uv run pytest --fixtures-per-test tests/fts/test_fts_unit_p1.py \| grep _own_outputs_folder` |
| how imports work today | default `prepend` mode, no `__init__.py`: each test file's own folder and `tests/` (the conftest folder) go on `sys.path` | - | a moved file still sees its own folder's siblings; it no longer sees other folders. Keep basenames unique (check in 5) |
| imports of helpers by plain name (`from fence_world import ...`, `fake_*`, `ws*`, `zstd*`, `figtext`, `memory_golden`) | 54 lines in 48 files (fence_world 19, fake_google 8, wsguard_world 5, ws_fixture 5, fake_mcp 4, fake_hf 4, fake_sheets 3, zstd 3, others 1 each) | 54 | none once `tests/helpers` is on `pythonpath` |
| `from memeval import ...` | memory_eval.py:27-30,86; test_memory_eval_long.py:14-20,243; test_memory_eval_offline.py:14-18; test_memory_eval_workspaces.py:10-12; test_pins_keep.py:12; test_workspace_isolation.py:16; test_workspace_notes.py:13; test_workspace_review.py:11 | 25 | none once `tests/evals` is on `pythonpath` |
| **test files importing other test files** (`from test_schedule import FakeModel`...) | 92 lines in 65 files; 60 stay inside one domain (fine), 32 cross domains | 32 | cross-domain ones break. Move the shared objects of 12 test modules into `helpers/`: test_schedule (17 importers), test_google (7 incl. google_local_check), test_workspace_ops (3), test_providers (2), test_notebook (2), test_bridge, test_connector_permissions, test_memory_tree, test_privacy, test_sandbox_unit, test_summarize_background, test_workspace_isolation (1 each) |
| `sys.path.insert` tricks | google_local_check.py:17; memory_eval.py:24-25; summary_eval.py:23; notebook_eval.py:18; **desktop/test/change-store.py:11** (imports `fake_google` from `store/tests`) | 5 | point at `helpers/` and the new depth |
| `Path(__file__)` reads (fixtures, vectors, golden, repo files, UI constants, run.sh, `desktop/test/*.js`, `browser/*.py`) | 53 lines in 45 files, plus 9 `HERE / "<vector>.json"` reads (test_changes.py:180, test_connector_permissions.py:64, test_connectors.py:32,262,264, test_tool_jobs.py:175,183, test_toolsources.py:21,85) | 62 | `.parent` gains one level and `parents[N]` becomes `parents[N+1]` after a move. Do it once: a `helpers/repo_paths.py` (REPO, STORE, SRC, TESTS, VECTORS, FIXTURES, GOLDEN, EVALS) and use it in all 62 lines, so later moves need no path edits |
| subprocess by path | test_memory_eval_workspaces.py:91 runs `Path(__file__).parent / "memory_eval.py"` | 1 | `EVALS / "memory_eval.py"` |
| macOS CI path filter | `.github/workflows/store-tests.yml:11` `!store/tests/repo/test_diagrams.py` | 1 | `!store/tests/repo/test_diagrams.py` (if missed: a diagram edit starts the macOS job; nothing breaks) |
| `--deselect tests/test_browser_real.py --deselect tests/test_sandbox_real.py` | store-tests.yml:38, scripts/release.sh:46, CONTRIBUTING.md:15, AGENTS.md:26, docs/DEVELOPMENT.md:39 | 5 | new paths. **Trap:** pytest silently ignores a `--deselect` path that does not exist, so a stale one makes both tests run on a Mac with Docker. Move both files in the same PR |
| ruff lint-clean folders | `scripts/precommit/lint_check.py:53` `"store/tests/memeval/"` (read by `scripts/ci/ruff-clean-folders.py:45`, ci.yml:102-114, and `tests/test_precommit_lint.py:187,252`) | 1 | becomes `store/tests/evals/`; see 5 |
| pyright | `[tool.basedpyright] include = ["src"]` | 0 | tests are not type-checked: none |
| secret scan allowlist | `.gitleaks.toml:9` (test_mcp.py), `:17` (test_connector_health.py) | 2 | widen to `store/tests/(\w+/)?test_mcp\.py` (old path stays matched for history). `:28`, `:38` are pinned to one old commit: no change |
| shared vectors read by desktop and UI code | desktop/test/approval-text.test.js:12,151; bridge.test.js:29; change-approval.test.js:13; google-oauth.test.js:186; toolsigning.test.js:12; ui/apps/chat/tests/unit/connectors-fixture.ts:3; signed-in-upgrade.test.ts:4 (local-access.test.js:9 reads `fixtures/`, which stays) | 8 | only if the vectors move (question 1) |
| code comments citing a test path | desktop/schedule/{change-approval,controller,toolsigning}.js, desktop/test/{google-local-check.js,lib.test.js,limits.mjs,local-access.mjs,browser-downloads.test.js}, store/src/chatstore/change_record.py:7, ui (connector-permissions.ts:4, board.svelte.test.ts:2, pin-auto.test.ts:2, search-chats.test.ts:116, memory-limits.constants.ts:5), test docstrings (test_signed_in_permission.py:293, test_toolsources.py:78, google_local_check.py:3) | ~18 | update in the PR that moves the file (AGENTS.md:85 "update every stale copy ... in the SAME PR") |
| docs citing `store/tests/...` | 42 `.md` files, 106 mentions (docs/plans 20 files, docs/history 10, docs/ 8, docs/evals 2, diagrams 1, AGENTS.md 1); 32 files / 68 mentions outside docs/history. Plus 27 bare `tests/test_*.py` mentions in 15 `.md` files | ~133 | living docs and open plans: update. History: question 2. docs/plans/memory-search-compare.md:64 plans `store/tests/retrieval_eval.py` + `retbench/`: change to `store/tests/evals/` |
| justfile | none in the repo | 0 | - |
| board lines | harness-lab/board/chat-app.md: 6 lines cite `store/tests/...` (C-406, C-163, C-435, done C-92, C-286, C-306) | 6 | not changed by these PRs; the C-406 line gets the new path when it is next touched |

Not verified: whether any test reads a path via a string I did not grep for (e.g. built with `os.path.join` from `os.getcwd()`). The proof in 4 (same ids, full suite green) is what catches that.

## 4. How to move safely

Rules for every PR: `git mv` only (pure renames show as `R100`, `git log --follow` keeps history); no test body edited in a move PR except the lines listed in 3; one `moves.tsv` (old -> new) in the PR description, and the same mapping applied with a one-off `git grep -l <old> | xargs sed -i '' 's#<old>#<new>#g'` over docs and comments.

| PR | Moves | Also changes | Size |
|---|---|---|---|
| 1. Plumbing (no test file moves) | 12 helpers -> `helpers/`; 4 scripts + `memeval/` -> `evals/` | `pythonpath`; new `helpers/repo_paths.py` and its use in the 62 path lines; shared objects of the 12 imported test modules -> `helpers/*_rig.py` and the 32 cross-domain import lines; desktop/test/change-store.py:11; LINT_FOLDERS; fix notebook_eval.py:96 (F841) and summary_eval.py:15 (F401); `README.md`; layout test (5) with an allowlist of today's top-level files; docs citing evals | ~40 files edited, 30 renamed |
| 2. Data + small domains | vectors (question 1), `repo/` 9, `board/` 3, `fts/` 11, `ledger/` 10, `pins/` 9, `tree/` 20 | 8 desktop/UI vector paths; store-tests.yml:11; docs | 62 tests |
| 3. | `notebook/` 15, `agent/` 13, `connectors/` 14, `browser/` 13, `sandbox/` 35 | .gitleaks.toml:9,17; the 5 `--deselect` places; docs | 90 tests |
| 4. | `server/` 26, `memory/` 33, `workspace/` 50 | docs | 109 tests |
| 5. | `jobs/` 48, `models/` 48 | layout test allowlist becomes empty (hard rule); docs | 96 tests |

Each PR shrinks the layout test's allowlist by exactly the files it moves, so the allowlist doubles as the progress record.

**Proof per PR** (run from `store/`, base = the PR's base commit, output in a scratch folder outside the repo):

```
ids() { uv run pytest --collect-only -q | grep '::' | sed -E 's#^tests/([^:]*/)?##' | sort; }
git switch --detach <base> && ids > "$S/before.txt"
git switch <branch>        && ids > "$S/after.txt"
wc -l "$S/before.txt" "$S/after.txt"; diff "$S/before.txt" "$S/after.txt" && echo SAME   # expect 6436 and SAME (PR 1 must also be SAME: it moves no test)
git diff --name-status -M <base>...HEAD | grep -E '^D' ; echo "deletions above must be empty"
git diff --name-status -M <base>...HEAD | grep -cE '^R100'   # = files moved
uv run pytest -q --deselect tests/<dom>/test_browser_real.py --deselect tests/<dom>/test_sandbox_real.py   # full suite green
```

Positive control once (PR 1): move one test file out of `tests/` temporarily, rerun `ids`, and see `diff` list its ids, then restore it from a file backup. Desktop/UI: `cd desktop && npm test`, and `npx vitest run --project=unit tests/unit/connectors-fixture.ts tests/unit/signed-in-upgrade.test.ts` in `ui/apps/chat` for PR 2.

**Cost and timing.** Every PR touching `store/**` runs the macOS job (store-tests.yml, ~35 min, billed 10x), so 5 PRs is about 3 hours of macOS time; fewer PRs would be larger than a reviewer can check. Merge each before cutting the next from fresh main (the moves conflict with any open PR that edits the same files). Start after #900-#903 merge: #900 edits `memeval/compaction.py`, `runner.py`, `tools.py`, `summary_eval.py`, `test_memory_eval_long.py`, `test_memory_eval_offline.py`, `test_pins.py` (#901-#903 touch no store test). Freeze new store test files during the series, or have them land in their domain folder.

## 5. Keeping it tidy

`store/tests/README.md` (draft):

> Tests live in a folder named after the `chatstore` module they test (`fence_run.py` -> `sandbox/`). Helpers and fakes go in `helpers/` (imported by plain name; `pythonpath` in pyproject.toml). Scripts that measure rather than pass/fail go in `evals/`. Data files go in `vectors/`, `fixtures/` or `golden/`. Never import one test file from another folder: move the shared part to `helpers/`. Do not add `__init__.py` to test folders. Read files through `helpers/repo_paths.py`, never `Path(__file__).parents[N]`.

Cheap check: `tests/repo/test_tests_layout.py` (runs in the normal suite, ~1 ms) fails when (a) a `test_*.py` sits directly in `store/tests` (during the series: unless it is on the shrinking allowlist), (b) two `test_*.py` share a basename anywhere under `tests/`, (c) a domain folder has an `__init__.py`, (d) a test file uses `Path(__file__).parent` / `parents[` (use repo_paths). Prove it with a planted `tests/test_plant.py` (RED) before trusting it.

Lint-clean list: today `helpers/` content is clean under `RUFF_ARGS` (0 errors, checked with ruff 0.17.7) and `evals/` has 2 errors (fixed in PR 1), so `lint_check.py:50-54` becomes `toolsources/`, `connectors/`, `store/tests/helpers/`, `store/tests/evals/`. The domain folders are not clean (268 errors across `tests/`) and stay out; a later PR can add each folder once it reaches 0.

## 6. Questions for the owner

1. **Move the 11 shared vector files into `store/tests/vectors/`?** It touches 8 desktop/UI test lines (and so the Node CI too). Recommended: yes, in PR 2; otherwise 11 files stay at the top level and the folder is not fully tidy.
2. **Rewrite paths in `docs/history/` (10 files) and the dated `docs/evals/` reports?** Recommended: update living docs, open plans and every runnable command (including the `uv run python tests/memory_eval.py` lines in docs/evals); leave prose in `docs/history/` as the record of what was true then.
3. **Before or after the C-434 retrieval benchmark?** The board says "finish the retrieval benchmark first". Recommended: start PR 1 when #900-#903 have merged; if the C-434 build starts first, it lands as planned and its files move in PR 1; if PR 1 is first, C-434 writes straight into `store/tests/evals/`.
4. **5 PRs, or 3 larger ones** (plumbing, then two halves of ~180 tests) to save ~70 macOS minutes? Recommended: 5; a 180-file move PR is hard to review line by line.
