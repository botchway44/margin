# The notebook (context as a notebook)

Every chat is written down as a notebook the model can search. Built. Eval tables: [history](history/notebook-history.md).

Back to the [README](../README.md) or the [docs index](README.md).

## How it works

Code: `store/src/chatstore/notebook.py`, `ui/apps/chat/src/lib/services/notebook.service.ts`. Tools: `notebook_index`, `notebook_search`, `notebook_read`, `notebook_resume`. Setting: "Keep a notebook of each chat".

- Each chat has `~/.margin/workspaces/<workspace>/chats/<chat id>/notebook/` (a chat not yet moved by the [workspaces](plans/workspaces.md) migration is still at `~/.margin/chats/<chat id>/notebook/`; older chats were at `~/.margin/notebooks/<chat id>/` and move by rename when first opened, with a link left behind).
- `log.jsonl` only grows: every message once (your words, the model's thinking, answers, tool calls and results). One page per turn (`pages/0001.md`); `index.md` has one line per page (time, what was asked, tools used).
- After each answer the app sends the chat's messages and the store writes only the new ones.
- When something has left the context window, the model reads the index, searches, and opens only the pages it needs.
- A short or lost log is rebuilt from `chats.db` (`notebook_restore.py`, `POST /api/notebook/rebuild {conv}`); a short log is kept as `log.before-rebuild-<time>.jsonl`.

[![How the notebook is written and read](images/notebook-01-write-and-read.png)](images/notebook-01-write-and-read.svg)

Left: the write side, no model except the optional page summaries. Right: what the model does when something fell out of the window.

## Search, summaries and resume

All of this works without a model, except the summaries.

- **Ranked search** (`fts_files.py`): SQLite FTS5 with bm25 in `~/.margin/index/notebook.sqlite` (and `episodes.sqlite`). The index is derived and rebuilt when behind. The `porter` tokenizer stems words; common question words are ignored. A word you typed counts 3 times as much as one in an answer or tool result. `notebook_search` returns the best 8 pages with score and snippet, plus matching episode transcripts. If FTS finds nothing it falls back to pages with every word as typed (still finds parts of file names).
- **Summaries** (small model, optional). `POST /api/notebook/summarize {conv}` writes up to 3 summaries, one page at a time, as `pages/0007.summary.txt`; the page is never changed and `index.md` shows `→ summary`. Input cut at 6000 characters, output at 60 words. Skips the latest page and private chats. Runs only while the chat model is idle and stops at the first failure. The app calls it after each sync without waiting.
- **Resume**: `GET /api/notebook?conv=&what=resume` and `notebook_resume` return "where we were", at most 6,000 characters (`limits.py`): the last 3 requests and tools used since; the last answer (up to 1,500); the open tasks (all, since tasks are not tied to a chat); the last 8 index lines.
- **Private chats**: list chat ids (a JSON list) in the setting `Margin.notebookPrivateChats` (no screen; read at every sync). Such a chat keeps its order in the log but none of its words; the index says "(kept private)". Taking a chat OFF the list does not bring those words back: pages written while private stay without words (and without a meaning vector in hybrid search); messages are re-indexed, only pages written after un-listing carry words. On purpose: a private chat keeps no words in the notebook (C-460).
- **Private tools**: the output and arguments of a tool whose connector is private are replaced by a mark (`privacy.py`). Public tools (`PUBLIC_CHAT_TOOLS` in `chat_tools.py`) are kept.

## What was measured

Offline (`store/tests/evals/notebook_eval.py`, not in the normal run): a made-up 40-turn chat with 12 planted facts. Whole-question queries found the right page first 12 of 12 with FTS against 0 of 12 for the first version; 2 to 3 keyword queries 11 of 12 against 8 of 12. Limits: the questions are made up and share words with the facts; a synonym is not handled. Real model (`desktop/test/notebook-model.mjs`): 6 of 6; a long chat was compacted, the summary dropped a planted code, and the model used `notebook_search` and answered with it.

## The recall harness

`store/tests/evals/memory_eval.py` (with `memeval/`) measures what the model recovers after 1 to 4 compactions. Not in the normal tests; scoring is checked offline by `test_memory_eval_offline.py`.

- **Arms.** A0 today's frame (summary, episodes hint, kept steps, tools); A1 adds pins; A2 the actions ledger; A3 the summary tree.
- **Method.** Planted facts of four kinds (user said, only a tool result holds, corrected later, preference). The small model writes summaries, the chat model answers from the stored contexts, code scores recovered, wrong or unknown. Throwaway ports, never 8123 or 8124.
- **Small chat:** median 9 of 10 at every compaction for A0, A1 and A2, so it cannot rank the arms. The preference is never kept (0 of 1 in every arm). Tool facts are found only through the notebook or files.
- **Chat that fills a 16k window** (Qwen3.5-9B, thinking off, 3 seeds x 3 repeats): recovered A0 49%, A1 (pins) 88%, A2 (ledger) 55%. Pins fix tool and corrected facts; the ledger fixes only "which file did you save".
- **A3** ran once (1 seed, 1 repeat): no gain, no harm. The long-chat run for A3 is not done; thinking models and the 32k window are not measured.
- **Re-read after a compaction:** skipping the pre-encode makes the next send re-encode 516 to 913 tokens instead of about 140 on the small chat.

Tables and setup: [history](history/notebook-history.md). Summaries: [memory-baseline-2026-12-09](evals/memory-baseline-2026-12-09.md) and [the long-chat one](evals/memory-baseline-2026-12-09-long.md).
