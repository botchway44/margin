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
- Privacy: a private tool's result is never embedded. A chat on the private list (`Margin.notebookPrivateChats`) is never embedded, and adding it deletes its vectors at once. The store also keeps the list itself (chats.db, `vec_meta` key `private`), because the settings file can be damaged or replaced by a file without the key. A chat is added whenever a readable file lists it, and is taken off only when it was in one readable snapshot and is missing from the next, and both snapshots held the key (then it is queued again). After damage, or a file without the key, the next file can only add; to take such a chat off, list it again and unlist it. If the store starts with no kept list and a damaged file, the list is unknown: nothing is embedded and the status shows `waiting` until a file with the key is readable. An edited message loses its old vectors at the edit.
- The worker (`hybrid_worker.py`, thread in `hybrid_indexer.py`): new rows first in small batches, old rows (backfill) in batches of 64 only while the chat model is idle; an unavailable model pauses it 1, 5, then 30 minutes with every queue intact.
- `vec_meta` stamps the model, its file sha256, dimension, prefix, piece size, format and byte order; any change empties the vectors and queues everything again.
- Deleting a chat removes its message vectors, its notebook and episode index rows and its page vectors (`chat_forget.py`). The files stay on disk, but a chat with no conversation row is never rebuilt, queued or embedded from them again: an all-chats episode search, a notebook read and a late notebook sync skip it (a chat with no log yet counts as new, so a chat whose conversation row is not saved yet still indexes). A row the model cannot embed is retried alone and dropped after 3 attempts; if every row of a batch fails, the worker pauses instead.
- The queue is filled even when hybrid search is off: the triggers write one small row per message (about 50 bytes) and every page write one per page, so turning it on later finds the work already listed. Nothing else runs while it is off.
- A page gives the meaning index at most 60,000 characters of the person's words and the answers (after redaction); the word index keeps the whole page.
- A message saved after its chat was deleted (an orphan) is queued and embedded, exactly as FTS5 also indexes it: the vectors follow the word index.
- `GET /api/search/hybrid/status` (not on the read channel, no page token, like `/api/search/config`) returns exactly seven fields and never any text:
  `{"mode": "on" | "off", "model": "ready" | "missing" | "starting", "queued_messages": n, "queued_pages": n, "embedded_messages": n, "embedded_pages": n, "waiting": null | "private-list-unknown"}`. `waiting` says why a switched-on worker does nothing.
  `mode` follows `MARGIN_SEARCH` and the `Margin.hybridSearch` setting; `model` describes the running embedder (`missing` when there is none, when its file is absent or after a failed start). The counts are rows still queued and distinct messages or pages that hold vectors. The search routes do not use the vectors yet (slice S4).
