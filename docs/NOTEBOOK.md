# The notebook (context as a notebook)

How every chat is written down as a notebook the model can search. Built. Eval tables are in [history](history/notebook-history.md).

Back to the [README](../README.md) or the [docs index](README.md).

## How it works

Code: `store/src/chatstore/notebook.py` and `ui/apps/chat/src/lib/services/notebook.service.ts`. Tools: `notebook_index`, `notebook_search`, `notebook_read`, `notebook_resume`. Setting: "Keep a notebook of each chat".

- Each chat has a folder, `~/.margin/workspaces/<workspace>/chats/<chat id>/notebook/`. A chat not yet moved by the one-time [workspaces](plans/workspaces.md) migration is still at `~/.margin/chats/<chat id>/notebook/`. Older chats were at `~/.margin/notebooks/<chat id>/`. The first time such a chat opens, its folder is moved by rename and a link is left at the old path.
- `log.jsonl` only grows. It holds every message once: your words, the model's thinking, its answers, tool calls and results.
- There is one page per turn (`pages/0001.md`). `index.md` has one line per page: the time, what was asked, the tools used.
- After each answer the app sends the chat's messages. The store writes only the new ones.
- When something has left the context window (after a compaction, or long ago), the model reads the index, searches, and opens only the pages it needs.
- A short or lost log is rebuilt from the messages in `chats.db` (`notebook_restore.py`, also `POST /api/notebook/rebuild {conv}`). A short log is kept as `log.before-rebuild-<time>.jsonl`.

## The picture: written after each answer, read when needed

[![How the notebook is written and read](images/notebook-01-write-and-read.png)](images/notebook-01-write-and-read.svg)

The left column is the write side. It uses no model, except the optional page summaries. The right column is what the model does when something fell out of the window.

Where in the code: `notebook.py`, `notebook_rank.py`, `notebook_resume.py`, `fts_files.py`, `privacy.py`, `utils/notebook-tool.ts`.

## Search, summaries and resume

All of this works without a model, except the summaries.

- **Ranked search** (`fts_files.py`): SQLite FTS5 with bm25, in `~/.margin/index/notebook.sqlite` (and `episodes.sqlite` for episode files). It replaced the first BM25-on-every-search code in PR #64.
  - The index is derived. It is rebuilt from the files when it falls behind, and a row is replaced, never doubled.
  - The `porter` tokenizer stems words. Common question words are ignored (`STOP` in `notebook_rank.py`).
  - A word you typed counts 3 times as much as a word in an answer or tool result.
  - `notebook_search` returns the best 8 pages, each with a score and a snippet, plus matching episode transcripts.
  - If FTS finds nothing, it falls back to the first rule: pages with every word as typed. That still finds parts of file names.
- **Summaries** (the small model, optional). `POST /api/notebook/summarize {conv}` writes up to 3 summaries, one page at a time, as `pages/0007.summary.txt`.
  - The page is never changed. `index.md` shows `→ summary` under it.
  - The input is cut at 6000 characters and the output at 60 words.
  - It skips the latest page and any page of a private chat. It runs only while the chat model is idle (llama-server's `/slots` shows no busy slot; `--agent-url`), and stops at the first failure.
  - The app calls it after each sync and does not wait.
- **Resume**: `GET /api/notebook?conv=&what=resume` and `notebook_resume` return "where we were", at most 6,000 characters (`limits.py`):
  - the last 3 requests and the tools used since;
  - the last answer, up to 1,500 characters;
  - the open tasks (tasks are not tied to a chat, so all open ones);
  - the last 8 index lines.
- **Private chats**: list chat ids (a JSON list) in the setting `Margin.notebookPrivateChats`.
  - Such a chat keeps its order in the log but none of its words. The index says "(kept private)".
  - Taking a chat OFF the list does not bring those words back: pages written while it was private stay without words (and so without a meaning vector in hybrid search), because the words were never saved. Messages are re-indexed (their text is still in the chat database); only pages written after un-listing carry words. This is on purpose: a private chat keeps no words in the notebook (C-460).
  - The setting is read at every sync. There is no screen for it.
- **Private tools**: the output and arguments of a tool whose connector is private are replaced by a mark (`privacy.py`). Public tools (`PUBLIC_CHAT_TOOLS` in `chat_tools.py`: the sandbox and the file and shell tools) are kept.

## What was measured

Offline test: `store/tests/evals/notebook_eval.py` (not in the normal run). A made-up 40-turn chat with 12 planted facts. Whole-question queries found the right page first 12 of 12 times with FTS, against 0 of 12 for the first version. Queries of 2 to 3 keywords: 11 of 12 against 8 of 12. Limits: the questions are made up and share words with the facts, and a synonym is not handled.

Real model: `desktop/test/notebook-model.mjs` (6 of 6). A long chat was compacted and the summary dropped a planted code. The model used `notebook_search` and answered with the code.

## The recall harness

`store/tests/evals/memory_eval.py` (with `store/tests/evals/memeval/`) measures what the model recovers after 1 to 4 compactions. It is not in the normal tests. Its scoring is checked offline by `test_memory_eval_offline.py`.

- **Arms.** A0 is today's frame (summary, episodes hint, kept steps, the tools). A1 adds pins, A2 the actions ledger, A3 the summary tree.
- **Method.** Planted facts of four kinds (user said, only a tool result holds, corrected later, preference). The small model writes the summaries, then the chat model answers from the stored contexts. Code scores each answer as recovered, wrong or unknown. It uses throwaway ports, never 8123 or 8124.
- **Result on a small chat:** the median is 9 of 10 at every compaction for A0, A1 and A2, so it cannot rank the arms. The preference is never kept (0 of 1 in every arm). Tool facts are found only through the notebook or the files.
- **Result on a chat that fills a 16k window** (Qwen3.5-9B, thinking off, 3 seeds x 3 repeats): share recovered A0 49%, A1 (pins) 88%, A2 (ledger) 55%. Pins fix tool and corrected facts. The ledger fixes only "which file did you save".
- **Arm A3** ran once (1 seed, 1 repeat) and showed no gain and no harm. The long-chat run for A3 is not done. Thinking models and the 32k window are not measured.
- **Re-read after a compaction:** skipping the pre-encode makes the next send re-encode 516 to 913 tokens instead of about 140 on the small chat.

Tables, per-question counts, the exact commands and the setup are in [history](history/notebook-history.md). The summaries are [memory-baseline-2026-12-09](evals/memory-baseline-2026-12-09.md) and [the long-chat one](evals/memory-baseline-2026-12-09-long.md).
