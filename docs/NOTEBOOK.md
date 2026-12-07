# The notebook (context as a notebook)

How every chat is written down as a notebook the model can search, and how well that works. Back to the [README](../README.md).

How it works (`store/src/chatstore/notebook.py`, `services/notebook.service.ts`, tools `notebook_index`, `notebook_search`, `notebook_read`; setting "Keep a notebook of each chat"):
- Every chat is written down as it happens, in `~/.llama-ui-lab/notebooks/<chat id>/`:
  - `log.jsonl` is append-only, with every message once: your words, the model's thinking, its answers, tool calls and results.
  - There is one page per turn (`pages/0001.md`).
  - `index.md` has one line per page: time, what was asked, tools used.
- After each answer the app sends the chat's messages, and the store writes down only the new ones.
- When something is no longer in the context window (after a compaction, or long ago), the model reads the index, searches, and opens only the pages it needs. Summaries and the other notes stay as they are.
- Retrieval started plain (v1: an index line per page, a search where every word must appear). v2 is below.

**v2 (feature/notebook-v2)**, all without a model unless noted:
- **Ranked search** (`notebook_rank.py`): BM25 over pages. Words are lower-cased and stemmed (plurals, -ing, -ed, a final e), common question words are ignored, and a word the person typed counts 3 times a word in an answer or tool result. `notebook_search` returns the best 8 pages with a score and a snippet centred on the best-matching place. If ranking finds nothing it falls back to the v1 rule (every word as typed, which still finds parts of file names).
- **Summaries** (the small model, optional): `index.md` gets a line `→ summary` under a page when `pages/0007.summary.txt` exists (the page itself is never touched). `POST /api/notebook/summarize {conv}` writes up to 3, one page at a time, input cut at 6000 characters, output at 60 words, never the latest page or a private chat's page, only when llama-server's `/slots` shows the chat model idle (`--agent-url`), and it stops at the first failure. The app calls it after each sync, without waiting. It runs in the request's own thread, not a separate background thread.
- **Resume**: `GET /api/notebook?conv=&what=resume` and the tool `notebook_resume` return "where we were" (at most 3000 characters): the last 3 requests, tools used since, the last answer, open tasks (todo, doing, input; tasks are not tied to a chat, so all open ones are listed) and the last 8 index lines.
- **Private chats**: chat ids listed (JSON list) in the setting `Margin.notebookPrivateChats` keep their order in the log but none of their words (no text, thinking or tool calls; the index says "(kept private)"). The setting is read again at every sync. There is no screen for it yet.

What is measured (`store/tests/notebook_eval.py`, not part of the normal tests; a synthetic 40-turn chat, 12 planted facts, fixed seed, filler turns that share words with the facts; whether the right page is first or in the first three):

| query style | v1 top 1 | v1 top 3 | v2 top 1 | v2 top 3 |
|---|---|---|---|---|
| a whole natural question | 0/12 | 0/12 | 12/12 | 12/12 |
| 2-3 keywords | 8/12 | 8/12 | 11/12 | 11/12 |

v1 returns pages in order and needs every word, so a whole question finds nothing. These are synthetic questions that share words with the facts; a question that uses different words than the page (a synonym) is not handled, and the real-model behaviour of v2 is not measured.

Real-model check (`desktop/test/notebook-model.mjs`, 6/6): a long chat was compacted, and the summary dropped the planted code. The notebook had every turn as a page and the code on page 1. Asked later, the model used `notebook_search` and answered with the code. (It also ran one `grep_search` on the older episode files.)
