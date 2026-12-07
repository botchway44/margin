# How Margin is put together

What is in each folder of the repo and how the pieces talk to each other. Back to the [README](../README.md).

## What it is

The llama.cpp chat UI, patched so conversations are stored in a local SQLite database on disk instead of inside the browser. Used as a learning chat, and later as a front end for tools (email, a better PDF reader).

## Layout

- `ui/` - a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT, see `ui/LICENSE.llama.cpp`) at commit c3e91d6 (2026-12-04).
- `store/` - a small Python service (`chatstore`) that owns the SQLite database at `~/.llama-ui-lab/chats.db`. The UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `desktop/` + `desktop.sh` - the Electron app (below).
- `run.sh` - starts the store and llama-server (with vision, the MTP drafter and the UI) in one go.
- `browser/` - the hidden browser's daemon and page script (see [Browsers and computer control](BROWSER-AND-COMPUTER.md)).
- `scripts/` - `logs.py` and `memory.sh`.

## How the pieces talk

- The UI talks to the store instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`); the store owns `~/.llama-ui-lab/chats.db`.
- The desktop app is a window around the same chat app. It does not run a model: it starts `run.sh` if the model is not running, or attaches if it is. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together.

More: [what we changed in the UI](UI-CHANGES.md), [security and privacy](SECURITY.md), [development](DEVELOPMENT.md).
