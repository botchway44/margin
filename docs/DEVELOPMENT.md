# Developing Margin

How to run Margin from source, the tests with their exact commands, and the known limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # all 8 tools (the default)
    TOOLS=readonly ./run.sh                          # only read_file, file_glob_search, grep_search, get_info
    TOOLS=none ./run.sh                              # no tools
    TOOLS_RUNTIME=docker:ubuntu ./run.sh             # run the tools in a container, not on this Mac

Then open http://127.0.0.1:8123.

Your chats are saved in `~/.margin/chats.db`. They survive browser changes and restarts.

## Tools and approval

- By default the model can write files and run shell commands on this machine (`write_file`, `edit_file`, `exec_shell_command`, `background_task`).
- How much the chat UI asks is the setting "Approve tool calls": Ask, Inside the opened folder, or Everything (the default). At Ask it asks before each tool until you choose "always allow". See [UI changes](UI-CHANGES.md) and the tool approval picture in [Architecture](ARCHITECTURE.md).
- The settings, including the allow-list, are kept by the store in `~/.margin/prefs.json`, not in the browser.

## Architecture diagrams

The pictures in [Architecture](ARCHITECTURE.md) are drawn by one script, `docs/images/src/diagrams.py` (shared look in `docs/images/src/style.py`). Edit a picture there, then:

    python3 docs/images/src/diagrams.py --png       # rewrites the SVGs and the PNGs (needs rsvg-convert: brew install librsvg)

Commit both. `store/tests/test_diagrams.py` fails when a committed SVG differs from what the script draws. Open the PNG at full size and read it before you commit: look for clipped text and arrows that miss a box. A box that does not fit its text raises an error while drawing.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Chats that already exist are skipped. They are never overwritten. (You can also drop the zip on the UI's import box.)

## Tests

    cd store && uv run pytest                        # storage, importer, workspace, proxy rules
    cd store && uv run pytest tests/test_schedule.py          # cron text, the scheduler's rules, the unattended loop (fake model)
    cd store && uv run pytest tests/test_browser_real.py   # hidden browser in a real container (needs Docker, the 3 GB image, internet)
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store
    cd store && uv run pytest tests/test_tasks.py tests/test_artifacts.py tests/test_prefs.py   # tasks, the files shelf, the settings file
    # real app (start a throwaway store with --schedule-dir/--prefs-file in a NEW temp folder first; the approval key is first-come):
    PREFS_FILE=<tmp>/prefs.json node desktop/test/prefs.mjs
    STORE_EXTRA_ARGS="--schedule-dir <tmp> --prefs-file <tmp>/prefs.json" node desktop/test/home-model.mjs

## Type checks

    scripts/typecheck.sh                              # all three
    scripts/typecheck-store.sh                        # basedpyright, standard mode
    cd desktop && npm run typecheck                   # tsc checkJs
    cd ui/apps/chat && npx svelte-kit sync && npx svelte-check

- The UI has 0 errors. Keep it at 0.
- The store has a few known errors in `store/.basedpyright/baseline.json`. Only a new error fails. After fixing some, shrink it with `cd store && uv run basedpyright --writebaseline`. It must never grow.
- Desktop has known errors in `desktop/typecheck-baseline.txt` (tests are not checked). Only a new error fails. Shrink it with `bash desktop/scripts/typecheck.sh --update` after fixing some.
- No escape hatches: fix the type, do not add a suppression.

## Test-only switches

- `MARGIN_STALE_ANSWER=restart|later`: answers the "background service is older" dialog without showing it, for tests that cannot click a native dialog (`desktop/test/stale-store.mjs`). Never set it for real use. The real dialog is checked by `desktop/test/stale-dialog.mjs`, which clicks it through System Events (needs Accessibility for your terminal) and saves a screenshot of the Margin window to `assets/screenshots/`.


## Known limits

- The store's `transaction()` is not atomic across calls. This is fine for one person with one UI. See `remote-db.ts`.

## See also

- Repo layout: [Architecture](ARCHITECTURE.md).
- Releases: [RELEASE.md](RELEASE.md).
