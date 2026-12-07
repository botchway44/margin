# Developing Margin

How to run Margin from source, the tests with their exact commands, and the known limits. Back to the [README](../README.md).

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # all 8 tools (the default)
    TOOLS=readonly ./run.sh                          # only read_file, file_glob_search, grep_search, get_info
    TOOLS=none ./run.sh                              # no tools
    TOOLS_RUNTIME=docker:ubuntu ./run.sh             # run the tools in a container, not on this Mac

Then open http://127.0.0.1:8123. Chats live in `~/.llama-ui-lab/chats.db`, so they survive browser changes and restarts.
By default the model can write files and run shell commands on this machine (`write_file`, `edit_file`, `exec_shell_command`, `background_task`). The chat UI asks before running a tool until you choose "always allow" for it. That allow-list is saved per browser, like the other settings (localStorage), so it is empty in a new browser or after clearing site data.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Conversations that already exist are skipped, never overwritten. (Dropping the zip on the UI's import box also works.)

## Tests

    cd store && uv run pytest                        # storage, importer, workspace, proxy rules
    cd store && uv run pytest tests/test_schedule.py          # cron text, the scheduler's rules, the unattended loop (fake model)
    cd store && uv run pytest tests/test_browser_real.py   # hidden browser in a real container (needs Docker, the 3 GB image, internet)
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store
    cd store && uv run pytest tests/test_tasks.py tests/test_artifacts.py tests/test_prefs.py   # tasks, the files shelf, the settings file
    # real app (start a throwaway store with --schedule-dir/--prefs-file in a NEW temp folder first; the approval key is first-come):
    PREFS_FILE=<tmp>/prefs.json node desktop/test/prefs.mjs
    STORE_EXTRA_ARGS="--schedule-dir <tmp> --prefs-file <tmp>/prefs.json" node desktop/test/home-model.mjs

## Known limits

- The store's `transaction()` is not atomic across calls (one person, one UI). See `remote-db.ts`.
- Pre-existing: `npm run check` reports errors in `ui/lib/demo` (missing Playwright types). Nothing in our changes.

Repo layout: see [Architecture](ARCHITECTURE.md). Releases: [RELEASE.md](RELEASE.md).
