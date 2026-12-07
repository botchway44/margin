# store

`chatstore`, the small Python service that owns Margin's SQLite database (`~/.llama-ui-lab/chats.db`) and the chat-side features: schedule, tasks, notebook, sandbox and browser control. Back to the [root README](../README.md).

- Source: `src/chatstore/`. Tests: `tests/` (commands in [Development](../docs/DEVELOPMENT.md)).
- Run with `uv` (see `pyproject.toml`); `run.sh` at the repo root starts it with llama-server.
- Import an exported chat zip: `cd store && uv run chatstore import ~/Downloads/<export>.zip`.
- How it fits with the UI and desktop app: [Architecture](../docs/ARCHITECTURE.md).
