# Developing Margin

Run Margin from source, the tests with exact commands, and known limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # all tools (the default): six from llama-server, plus the fenced shell
    TOOLS=readonly ./run.sh                          # only read_file, file_glob_search, grep_search, get_info
    TOOLS=none ./run.sh                              # no tools
    TOOLS_RUNTIME=docker:ubuntu ./run.sh             # run the tools in a container, not on this Mac

Then open http://127.0.0.1:8123. Chats are saved in `~/.margin/chats.db`.

## Tools and approval

- By default the model can write files and run shell commands on this machine (`write_file`, `edit_file` from llama-server; `exec_shell_command` through the chat store's fence, which writes in the chat folder, the opened folder, always-allowed folders and folders you approved for that command). llama-server no longer serves `exec_shell_command` or `background_task`, except when `TOOLS_RUNTIME` is set (then its own shell runs inside the container).
- "Approve tool calls" (Ask, Inside the opened folder, Everything; a new install starts at "Inside the opened folder") sets how much the UI asks. See [UI changes](UI-CHANGES.md) and [Architecture](ARCHITECTURE.md).
- Settings, including the allow-list, are kept by the store in `~/.margin/prefs.json`, not the browser.

## Architecture diagrams

Made in OpenPencil. The source is the `.fig` files in `docs/diagrams/`; the PNG and SVG in `docs/images/` are exports. To change one: edit the `.fig`, export the page's top frame as PNG (about 2400 px wide) and SVG with the same name into `docs/images/`, commit all three. Open the PNG at full size first: look for clipped text and arrows that miss a box. Never edit an SVG by hand. Details: [docs/diagrams/README.md](diagrams/README.md). `store/tests/repo/test_diagrams.py` checks every linked image exists and every `.fig` is listed in that README.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Existing chats are skipped, never overwritten. (You can also drop the zip on the UI's import box.)

## Tests

    cd store && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py   # storage, importer, workspace, proxy rules
    cd store && uv run pytest tests/jobs/test_schedule.py          # cron text, scheduler rules, the unattended loop (fake model)
    cd store && uv run pytest tests/browser/test_browser_real.py   # hidden browser in a real container (needs Docker, the 3 GB image, internet)
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store
    cd store && uv run pytest tests/jobs/test_tasks.py tests/workspace/test_artifacts.py tests/server/test_prefs.py
    # real app (start a throwaway store with --schedule-dir/--prefs-file in a NEW temp folder first; the approval key is first-come):
    PREFS_FILE=<tmp>/prefs.json node desktop/test/prefs.mjs
    STORE_EXTRA_ARGS="--schedule-dir <tmp> --prefs-file <tmp>/prefs.json" node desktop/test/home-model.mjs

## Changing the chat model

Plan: [plans/change-model.md](plans/change-model.md) (3.6). The store decides and remembers; the desktop app restarts the model.

- `store/src/chatstore/model_switch.py`: `POST /api/models/switch {id}` refuses before touching anything (unknown, not verified, already in use, a switch, download or scheduled task running, too big for memory, no disk room, no way back), saves `switch.json` with the OLD and NEW `MODEL_FILE`, `MTP_FILE`, `MMPROJ_FILE`, then writes the new values in one locked write. `/switch/commit` runs only after the new model answered; `/switch/rollback {reason}` restores the old values; `/switch/ack` closes the Home notice. The first three need the page token AND the app's pairing token (`x-bridge-token`): a web page alone cannot start a change.
- `desktop/services/model-switch.js` (`switch-model`, and `recover-switch` at start) holds the watchdog for the whole change, restarts the model and waits for the NEW model to answer (health check, the model that answers is the one asked for, and the app's process is alive). `loading` is never a failure (a 33 GB model takes minutes); `down` over a minute, `failing` twice, an exited process or the 15 minute limit are. Then it commits, or rolls back and restarts the old model.
- The reason is a code from `model_switch.REASONS`, picked from llama-server's log during THIS start; the words are the store's, so no path or log line reaches a screen.

## First-run models and the summary helper

The suggestion rule is in `desktop/firstrun/choose.js` and, identically, `store/src/chatstore/model_catalog.py`; both read `model_catalog.json`.

- A chat model must fit in 55% of the Mac's memory, and the disk needs room for the files plus a 2,000,000,000 byte margin. The largest that fits is suggested.
- Disk checks count the whole download (`download_bytes`: model plus drafter and vision file); the fit rule uses the model alone (the 2,000,000,000-byte allowance already stands for the drafter and vision file), the same everywhere (`test_fit_one_rule.py`).
- Three fit bands (`fitBand` / `fit_band`; `test_model_fit_bands.py` runs both against one table): **good** (at most 55%: the only band suggested), **tight** (size plus the 2,000,000,000 byte allowance at most 70%: can be chosen, "Tight: replies may be slow") and **too big**. Qwen4 35B A3B (32.9 GB) is tight on a 48 GiB Mac.
- `GET /api/models/state` says whether any chat model can run (`ok`, `loading`, `no-model`, `missing-file`, `failing`, `down` with `gaveUp`); its file search matches run.sh's and `desktop/lib.js` `findChatModel` (`test_model_choice_parity.py`). `POST /api/downloads/choose-again` forgets a finished choice without deleting files.
- The summary helper is Gemma 4 E4B Q3_K_S (`gemma-4-E4B-it-Q3_K_S.gguf` from `unsloth/gemma-4-E4B-it-GGUF`), 3,862,379,648 bytes (3.9 GB), Apache-2.0, stored in `models-summary/` so it is never taken for the chat model.
- Offered only at memory of at least 16 GB (`SUMMARY_MIN_RAM`) and when the chat pick is not the smallest. Below 20 GB (`SUMMARY_TIGHT_RAM`) only if chat + helper + 2,000,000,000 bytes fit in 55% of memory, which with today's sizes never holds (Gemma 4 12B + helper + 2 GB is 13.1 GB, over 55% of 16 GiB), so in practice from 20 GB up (`wantsSummary`).
- The model server unloads the helper after 120 seconds unused. If the helper file is missing, the chat model writes the summaries.

## Commit checks (pre-commit hook)

Turn on once with `scripts/install-hooks.sh` (sets `core.hooksPath` to `.githooks/`; `git config --unset core.hooksPath` turns it off). Each commit:

1. refuses added lines that hold your own home folder (no absolute machine path in the repo; the hook learns the folder from your home);
2. scans staged changes for secrets with gitleaks if installed (`brew install gitleaks`); CI scans every PR with the same `.gitleaks.toml`;
3. checks staged `store/*.py` with `ruff format --check` (`scripts/precommit/format_check.py`), only for a new file or one already formatted at HEAD (a renamed file counts as new), so a one-line fix never forces a whole-file reformat. A file that does not parse is refused as `syntax error`. Format with `cd store && uv run ruff format <file>`;
4. lints staged Python files with `ruff check` in the lint-clean folders only (`scripts/precommit/lint_check.py`, `LINT_FOLDERS`: `store/src/chatstore/toolsources/`, `store/src/chatstore/connectors/`, `store/tests/helpers/`, `store/tests/evals/`). A hit is refused with `file:line: RULE`;
5. runs the UI hook (format and type check) when files under `ui/apps/chat/` are staged.

ruff is pinned in the store's dev group (`ruff==0.17.7` in `store/pyproject.toml` and `store/uv.lock`). The hook finds it via `MARGIN_RUFF` (tests), then `uv run --project store ruff`, then `ruff` on `PATH`; with none found it prints one line and skips. To move to a newer ruff: change the pin, `uv lock` in `store/`, re-check the lint folders and format.

Only step 1 cannot run in CI. The repo has no ruff settings file: format uses ruff's defaults and most store files fail them (about 400 of 476), hence old files are skipped. The lint check names its rules itself (`E4,E7,E9,F`, with `--isolated`) because newer ruff widened the defaults: with 0.17.7 plain defaults report 845 errors and no folder is clean. To lint one more folder: make it report 0 errors, add it to `LINT_FOLDERS` in its own PR. `store/tests/repo/test_precommit_lint.py` fails when a listed folder is not clean.

## Type checks

    scripts/typecheck.sh                              # all three
    scripts/typecheck-store.sh                        # basedpyright, standard mode
    cd desktop && npm run typecheck                   # tsc checkJs
    cd ui/apps/chat && npx svelte-kit sync && npx svelte-check

- The UI has 0 errors. Keep it at 0.
- The store's known errors are in `store/.basedpyright/baseline.json`; only a new error fails. Shrink it with `cd store && uv run basedpyright --writebaseline`. It must never grow.
- Desktop needs `npm ci` in `desktop/` first: with TypeScript missing the check fails (exit 2) rather than reporting 0 (C-179). Known errors: `desktop/typecheck-baseline.txt` (tests not checked); shrink with `bash desktop/scripts/typecheck.sh --update`.
- No escape hatches: fix the type, do not add a suppression.

## Test-only switches

- `MARGIN_STALE_ANSWER=restart|later` answers the "background service is older" dialog for tests that cannot click a native dialog (`desktop/test/stale-store.mjs`). Never set it for real use. The real dialog is checked by `desktop/test/stale-dialog.mjs` (clicks it through System Events; needs Accessibility for your terminal; saves a screenshot to `assets/screenshots/`).

## Known limits

- The store's `transaction()` is not atomic across calls. Fine for one person with one UI. See `remote-db.ts`.

## See also

[Architecture](ARCHITECTURE.md), [RELEASE.md](RELEASE.md).
