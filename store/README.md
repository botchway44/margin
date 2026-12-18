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
- Privacy: a private tool's result is never embedded; a chat on the private list (`Margin.notebookPrivateChats`) is never embedded, adding a chat to the list deletes its vectors at once, removing it queues it again. If the settings file is damaged, the list is frozen: chats are added to it but none is taken off until a good file is saved. An edited message loses its old vectors at the edit.
- The worker (`hybrid_worker.py`, thread in `hybrid_indexer.py`): new rows first in small batches, old rows (backfill) in batches of 64 only while the chat model is idle; an unavailable model pauses it 1, 5, then 30 minutes with every queue intact.
- `vec_meta` stamps the model, its file sha256, dimension, prefix, piece size, format and byte order; any change empties the vectors and queues everything again.
- Deleting a chat removes its message vectors, its notebook index rows and its page vectors (`chat_forget.py`). Its episode index rows are removed too, but the episode files stay on disk with the chat's folder and an all-chats episode search indexes them again, so that part is not complete yet (an owner decision). A row the model cannot embed is retried alone and dropped after 3 attempts.
- The queue is filled even when hybrid search is off: the triggers write one small row per message (about 50 bytes) and every page write one per page, so turning it on later finds the work already listed. Nothing else runs while it is off.
- A page gives the meaning index at most 60,000 characters of the person's words and the answers (after redaction); the word index keeps the whole page.
- A chat with no conversation row (deleted) is never rebuilt, queued or embedded again, although its notebook and episode files stay on disk. If the store starts with a damaged settings file, the private chat list is unknown: nothing is embedded and the queues stay until the file is readable.
- `GET /api/search/hybrid/status` (not on the read channel, no page token, like `/api/search/config`) returns exactly six fields and never any text:
  `{"mode": "on" | "off", "model": "ready" | "missing" | "starting", "queued_messages": n, "queued_pages": n, "embedded_messages": n, "embedded_pages": n}`.
  `mode` follows `MARGIN_SEARCH` and the `Margin.hybridSearch` setting; `model` describes the running embedder (`missing` when there is none, when its file is absent or after a failed start). The counts are rows still queued and distinct messages or pages that hold vectors. The search routes do not use the vectors yet (slice S4).
