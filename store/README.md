# store

`chatstore` is a small Python service. It owns Margin's SQLite database (`~/.margin/chats.db`) and the chat features: schedule, tasks, notebook, sandbox and browser control.

Back to the [root README](../README.md) or the [docs index](../docs/README.md).

- Source: `src/chatstore/`. Tests: `tests/` (commands in [Development](../docs/DEVELOPMENT.md)).
- Run it with `uv` (see `pyproject.toml`). `run.sh` at the repo root starts it together with llama-server.
- Import an exported chat zip: `cd store && uv run chatstore import ~/Downloads/<export>.zip`.
- How it fits with the UI and the desktop app: [Architecture](../docs/ARCHITECTURE.md).

## Meaning index (C-445, slice S3: indexing; default OFF)

A second, optional index sits beside the FTS5 word search: small local embedding vectors, made by ONE background thread, only while hybrid search is on (`MARGIN_SEARCH=hybrid`, or the setting `Margin.hybridSearch` = `1`; `MARGIN_SEARCH=fts` forces it off). Off means no thread, no model process, no vector written and replies byte for byte as before.

- What is embedded: only text the word index already holds. Messages are queued by the same triggers that write `docs_fts` (`vec_todo`) and read back from `docs_fts.content`. A notebook page embeds the person's words plus the answers (`part_text`, queue `part_todo`), never thinking, tool calls or tool results.
- Privacy: a private tool's result is never embedded; a chat on the private list (`Margin.notebookPrivateChats`) is never embedded, adding a chat to the list deletes its vectors at once, removing it queues it again.
- The worker (`hybrid_worker.py`, thread in `hybrid_indexer.py`): new rows first in small batches, old rows (backfill) in batches of 64 only while the chat model is idle; an unavailable model pauses it 1, 5, then 30 minutes with every queue intact.
- `vec_meta` stamps the model, its file sha256, dimension, prefix, piece size, format and byte order; any change empties the vectors and queues everything again.
- Deleting a chat removes its message vectors, its notebook and episode index rows and its page vectors (`chat_forget.py`).
- `GET /api/search/hybrid/status` returns counts only. The search routes do not use the vectors yet (slice S4).
