# store

`chatstore` is a small Python service. It owns Margin's SQLite database (`~/.llama-ui-lab/chats.db`) and the chat features: schedule, tasks, notebook, sandbox and browser control.

Back to the [root README](../README.md) or the [docs index](../docs/README.md).

- Source: `src/chatstore/`. Tests: `tests/` (commands in [Development](../docs/DEVELOPMENT.md)).
- Run it with `uv` (see `pyproject.toml`). `run.sh` at the repo root starts it together with llama-server.
- Import an exported chat zip: `cd store && uv run chatstore import ~/Downloads/<export>.zip`.
- How it fits with the UI and the desktop app: [Architecture](../docs/ARCHITECTURE.md).
