# How Margin is put together

What is in each folder of the repo, and how the parts work together.

Back to the [README](../README.md) or the [docs index](README.md).

## What it is

Margin starts from the llama.cpp chat UI. We changed it so your chats are saved in a SQLite database on your disk, instead of inside the browser.

We use it as a learning chat. Later it can be the front end for tools such as email and a better PDF reader.

## Folders

- `ui/` is a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT license, see `ui/LICENSE.llama.cpp`), taken at commit c3e91d6 (2026-12-04).
- `store/` is a small Python service called `chatstore`. It owns the SQLite database at `~/.margin/chats.db`. The UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `desktop/` and `desktop.sh` are the Electron app. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together (with vision, the MTP drafter and the UI).
- `browser/` holds the hidden browser's daemon and page script. See [Browsers and computer control](BROWSER-AND-COMPUTER.md).
- `scripts/` holds `logs.py` and `memory.sh`.

## How the parts talk

- The UI talks to the store, not to the browser database. The store owns `~/.margin/chats.db` (`ui/apps/chat/src/lib/services/remote-db.ts`).
- The desktop app is a window around the same chat app. It does not run a model itself. It starts `run.sh` if the model is not running, or connects to it if it is. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together.

## More

- [Memory and compaction map](ARCHITECTURE-MEMORY.md): what Margin remembers, when, with which model, where it is stored, with code references.

- [What we changed in the UI](UI-CHANGES.md)
- [Security and privacy](SECURITY.md)
- [Development](DEVELOPMENT.md)
