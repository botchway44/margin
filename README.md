# llama-ui-lab

The llama.cpp chat UI, patched so conversations are stored in a local SQLite database on disk instead of inside the browser. Used as a learning chat, and later as a front end for tools (email, a better PDF reader).

## Layout

- `ui/` - a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT, see `ui/LICENSE.llama.cpp`) at commit c3e91d6 (2026-12-04).
- `store/` - a small Python service (`chatstore`) that owns the SQLite database at `~/.llama-ui-lab/chats.db`. The UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `run.sh` - starts the store and llama-server (with vision, the MTP drafter and the UI) in one go.

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # read-only tools
    TOOLS=all ./run.sh                               # also write_file, edit_file, exec_shell_command

Then open http://127.0.0.1:8123. Chats live in `~/.llama-ui-lab/chats.db`, so they survive browser changes and restarts.
`TOOLS=all` lets the model run shell commands and write files on this machine: use it only on work you are happy for it to change.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Conversations that already exist are skipped, never overwritten. (Dropping the zip on the UI's import box also works.)

## Tests

    cd store && uv run pytest                        # storage + importer
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store

## Known limits

- The store's `transaction()` is not atomic across calls (one person, one UI). See `remote-db.ts`.
- Pre-existing: `npm run check` reports errors in `ui/lib/demo` (missing Playwright types). Nothing in our changes.

