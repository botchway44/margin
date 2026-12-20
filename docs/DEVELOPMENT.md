# Developing Margin

How to run Margin from source, the tests with their exact commands, and the known limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # all tools (the default): six from llama-server, plus the fenced shell
    TOOLS=readonly ./run.sh                          # only read_file, file_glob_search, grep_search, get_info
    TOOLS=none ./run.sh                              # no tools
    TOOLS_RUNTIME=docker:ubuntu ./run.sh             # run the tools in a container, not on this Mac

Then open http://127.0.0.1:8123.

Your chats are saved in `~/.margin/chats.db`. They survive browser changes and restarts.

## Tools and approval

- By default the model can write files and run shell commands on this machine (`write_file`, `edit_file` from llama-server; `exec_shell_command` through the chat store's fence, which can write in the chat folder, the opened folder, the folders you set to always allow and the folders you approved for that one command). llama-server no longer serves `exec_shell_command` or `background_task`, except when `TOOLS_RUNTIME` is set (then it serves its own shell, which runs inside the container).
- How much the chat UI asks is the setting "Approve tool calls": Ask, Inside the opened folder, or Everything; a new install starts at "Inside the opened folder". At Ask it asks before each tool until you choose "always allow". See [UI changes](UI-CHANGES.md) and the tool approval picture in [Architecture](ARCHITECTURE.md).
- The settings, including the allow-list, are kept by the store in `~/.margin/prefs.json`, not in the browser.

## Architecture diagrams

The pictures in [Architecture](ARCHITECTURE.md) and the other docs are made in OpenPencil. The editable source is the `.fig` files in `docs/diagrams/`; the PNG and SVG in `docs/images/` are exports of them. To change a picture: open its `.fig`, edit the box, text, colour or arrow, then export the page's top frame as PNG (about 2400 px wide) and SVG with the same name into `docs/images/`. Commit the `.fig` and both exports. Open the PNG at full size and read it before you commit: look for clipped text and arrows that miss a box. Never edit an SVG by hand. How to script the app, and which file holds which picture, is in [docs/diagrams/README.md](diagrams/README.md).

`store/tests/repo/test_diagrams.py` checks that every image a doc links exists and is not empty, and that every `.fig` is listed in that README.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Chats that already exist are skipped. They are never overwritten. (You can also drop the zip on the UI's import box.)

## Tests

    cd store && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py   # storage, importer, workspace, proxy rules
    cd store && uv run pytest tests/jobs/test_schedule.py          # cron text, the scheduler's rules, the unattended loop (fake model)
    cd store && uv run pytest tests/browser/test_browser_real.py   # hidden browser in a real container (needs Docker, the 3 GB image, internet)
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store
    cd store && uv run pytest tests/jobs/test_tasks.py tests/workspace/test_artifacts.py tests/server/test_prefs.py   # tasks, the files shelf, the settings file
    # real app (start a throwaway store with --schedule-dir/--prefs-file in a NEW temp folder first; the approval key is first-come):
    PREFS_FILE=<tmp>/prefs.json node desktop/test/prefs.mjs
    STORE_EXTRA_ARGS="--schedule-dir <tmp> --prefs-file <tmp>/prefs.json" node desktop/test/home-model.mjs

## Changing the chat model

The plan is [plans/change-model.md](plans/change-model.md) (3.6). The store decides and remembers, the desktop app restarts the model:

- `store/src/chatstore/model_switch.py` (routes in `model_switch_routes.py`): `POST /api/models/switch {id}` refuses before touching anything (unknown, not verified, already in use, a switch, download or scheduled task running, too big for the memory, no disk room, no way back), saves `switch.json` with the OLD and the NEW values of `MODEL_FILE`, `MTP_FILE` and `MMPROJ_FILE`, then writes the new values in one locked write (`model_env.restore`; a key the new model has no file for is removed). `/switch/commit` runs only after the new model answered; `/switch/rollback {reason}` puts the old values back; `/switch/ack` closes the Home notice. The first three need the page token AND the app's pairing token (`x-bridge-token`): a web page alone cannot start a change. `POST /api/model/health/check` (pairing token) forces a fresh health probe.
- `desktop/services/model-switch.js` (called by the control panel as the `switch-model` action, and `recover-switch` at start): holds the watchdog for the whole change (`panelBusy`), restarts the model, waits for the NEW model to answer (the store's health check, the model that answers is the one asked for, and the process the app started is still alive). `loading` is never a failure (a 33 GB model takes minutes); `down` for longer than a minute, `failing` twice, an exited process or the 15 minute limit are. Then it commits, or rolls back, restarts the old model and waits for it.
- The reason is a code from `model_switch.REASONS`, picked from what llama-server wrote to its log during THIS start (`reasonFromLog`); the words are the store's, so a path or a log line never reaches a screen.
- Tests: `store/tests/models/test_model_switch.py`; `desktop/test/model-switch.test.js` with a fake llama-server (`desktop/test/support/fake-llama/llama-server`, which does what the NAME of its model file says); `desktop/test/models-switch.mjs` is the real Electron e2e.

## First-run models and the summary helper

The suggestion rule lives in `desktop/firstrun/choose.js`, with the same rule in `store/src/chatstore/model_catalog.py`; both read `store/src/chatstore/model_catalog.json` (name, file, size and licence of each model).

- A chat model must fit in 55% of the Mac's memory, and the disk needs room for the files plus a 2,000,000,000 byte margin. The largest that fits is suggested.
- Disk checks and `has_room` count the whole download (`download_bytes`: the model plus its drafter and vision file); the fit rule below uses the model alone (the 2,000,000,000-byte allowance already stands for its drafter and vision file), the same in the catalog, the download guard, the first-run chooser and the model switch (`test_fit_one_rule.py`).
- Three fit bands (`fitBand` in `choose.js`, `fit_band` in `model_catalog.py`; `store/tests/models/test_model_fit_bands.py` runs both against one table of machines): **good** (at most 55%: the only band that can be suggested), **tight** (bytes plus the 2,000,000,000 byte cache allowance at most 70% of memory: it can be chosen, and its row says "Tight: replies may be slow") and **too big**. Qwen4 35B A3B (32.9 GB) is tight on a 48 GiB Mac.
- `GET /api/models/state` (`models_state.py`) says whether any chat model can run (`ok`, `loading`, `no-model`, `missing-file`, `failing`, `down` with `gaveUp`); its file search is the same as run.sh's and `desktop/lib.js` `findChatModel` (`store/tests/models/test_model_choice_parity.py` keeps all three equal). `POST /api/downloads/choose-again` forgets a finished choice without deleting files.
- The summary helper is Gemma 4 E4B quantised Q3_K_S (`gemma-4-E4B-it-Q3_K_S.gguf` from `unsloth/gemma-4-E4B-it-GGUF`), 3,862,379,648 bytes (3.9 GB), Apache-2.0 (the `summary` row of the catalog). It is stored in `models-summary/`, outside `models/`, so it is never taken for the chat model.
- It is offered only when memory is at least 16 GB (`SUMMARY_MIN_RAM`) and the chat pick is not the smallest. Below 20 GB (`SUMMARY_TIGHT_RAM`) it is offered only if chat + helper + 2,000,000,000 bytes for the context caches fit in 55% of memory. With today's sizes that never holds (Gemma 4 12B + helper + 2 GB is 13.1 GB, more than 55% of 16 GiB), so in practice it is offered from 20 GB up. `wantsSummary` in `choose.js` is the check.
- The model server unloads the helper after 120 seconds without use. If the helper file is missing, the chat model writes the summaries.

## Commit checks (pre-commit hook)

Turn the hook on once with `scripts/install-hooks.sh` (it sets `core.hooksPath` to `.githooks/`; `git config --unset core.hooksPath` turns it off). On every commit it:

1. refuses lines you add that hold your own home folder (the rule: no absolute machine path in the repo; the hook learns the folder from your own home, so no name is stored here);
2. scans the staged changes for secrets with gitleaks, when `gitleaks` is installed (`brew install gitleaks`). CI scans every PR with the same `.gitleaks.toml`, so a missing local gitleaks only delays the catch;
3. checks the format of staged `store/*.py` files with `ruff format --check` (`scripts/precommit/format_check.py`). A file is checked only when it is new, or was already formatted at HEAD; an old file that is not formatted is left alone, so a one-line fix never forces a whole-file reformat. A renamed file counts as new (`--no-renames`), so renaming a bad file does not skip the check. A file that does not parse is refused as `syntax error`, not as unformatted. Format a file with `cd store && uv run ruff format <file>`. ruff is found as described below; with none found it prints one line and skips, like gitleaks;
4. lints staged Python files with `ruff check` in the lint-clean folders only (`scripts/precommit/lint_check.py`, folder list `LINT_FOLDERS`: today `store/src/chatstore/toolsources/`, `store/src/chatstore/connectors/`, `store/tests/helpers/` and `store/tests/evals/`). A hit is refused with `file:line: RULE`. Same ruff lookup and skip as step 3;
5. runs the UI hook (format and type check) when files under `ui/apps/chat/` are staged.

ruff is the version pinned in the store's dev group (`ruff==0.17.7` in `store/pyproject.toml` and `store/uv.lock`), so everyone formats and lints the same way. The hook looks for it in this order: the `MARGIN_RUFF` override (tests), `uv run --project store ruff` (after `cd store && uv sync`, or on the first run), then a `ruff` on `PATH` (`brew install ruff`). To move to a newer ruff, change the pin, run `uv lock` in `store/`, and re-check the lint folders and the format of the scripts under it.

Only step 1 cannot run in CI (CI does not know whose home to look for). The repo has no ruff settings file. The format check uses ruff's defaults, and most existing store files do not pass them (about 400 of 476), which is why old files are skipped. The lint check names its rules itself (`E4,E7,E9,F`, the long-standing default set, with `--isolated`) because newer ruff releases widened the defaults: with ruff 0.17.7 the plain defaults report 845 errors in the store and no folder is clean, with the named rules 215 (before the first folders were cleaned; `LINT_FOLDERS` lists the folders that are clean now). To lint one more folder: make it report 0 errors, add it to `LINT_FOLDERS` in its own PR. `store/tests/repo/test_precommit_lint.py` runs the real ruff over every listed folder and fails when one is not clean. A settings file comes in a later step.

## Type checks

    scripts/typecheck.sh                              # all three
    scripts/typecheck-store.sh                        # basedpyright, standard mode
    cd desktop && npm run typecheck                   # tsc checkJs
    cd ui/apps/chat && npx svelte-kit sync && npx svelte-check

- The UI has 0 errors. Keep it at 0.
- The store has a few known errors in `store/.basedpyright/baseline.json`. Only a new error fails. After fixing some, shrink it with `cd store && uv run basedpyright --writebaseline`. It must never grow.
- Desktop needs `npm ci` in `desktop/` first: with TypeScript missing the check fails (exit 2) rather than reporting 0 errors (C-179). It has known errors in `desktop/typecheck-baseline.txt` (tests are not checked). Only a new error fails. Shrink it with `bash desktop/scripts/typecheck.sh --update` after fixing some.
- No escape hatches: fix the type, do not add a suppression.

## Test-only switches

- `MARGIN_STALE_ANSWER=restart|later`: answers the "background service is older" dialog without showing it, for tests that cannot click a native dialog (`desktop/test/stale-store.mjs`). Never set it for real use. The real dialog is checked by `desktop/test/stale-dialog.mjs`, which clicks it through System Events (needs Accessibility for your terminal) and saves a screenshot of the Margin window to `assets/screenshots/`.


## Known limits

- The store's `transaction()` is not atomic across calls. This is fine for one person with one UI. See `remote-db.ts`.

## See also

- Repo layout: [Architecture](ARCHITECTURE.md).
- Releases: [RELEASE.md](RELEASE.md).
