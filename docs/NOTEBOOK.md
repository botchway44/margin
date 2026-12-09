# The notebook (context as a notebook)

How every chat is written down as a notebook the model can search, and how well that works.

Back to the [README](../README.md) or the [docs index](README.md).

## How it works

Code: `store/src/chatstore/notebook.py` and `services/notebook.service.ts`. Tools: `notebook_index`, `notebook_search`, `notebook_read`. Setting: "Keep a notebook of each chat".

- Every chat is written down as it happens, in `~/.margin/chats/<chat id>/notebook/` (it was `~/.margin/notebooks/<chat id>/`; the first time a chat is opened its folder is moved there by rename, nothing is copied, and a link is left at the old path):
  - `log.jsonl` only ever grows. It has every message once: your words, the model's thinking, its answers, tool calls and results.
  - There is one page per turn (`pages/0001.md`).
  - `index.md` has one line per page: the time, what was asked, and the tools used.
- After each answer, the app sends the chat's messages. The store writes down only the new ones.
- Sometimes something is no longer in the context window (after a compaction, or long ago). Then the model reads the index, searches, and opens only the pages it needs. Summaries and the other notes stay as they are.
- Search started plain (v1: one index line per page, and a search where every word must appear). v2 is below.

## v2 (feature/notebook-v2)

It works without a model, unless noted.

- **Ranked search** (`fts_files.py`): SQLite FTS5 with bm25, one small `~/.margin/index/notebook.sqlite` file (and `episodes.sqlite` for the episode files) (it replaced the first BM25-on-every-search code in PR #64).
  - The index is derived data: it is rebuilt from the files when it falls behind, and a row is replaced, never doubled.
  - Words are stemmed by the `porter` tokenizer, and common question words are ignored (`STOP` in `notebook_rank.py`).
  - A word you typed counts 3 times as much as a word in an answer or tool result (bm25 column weights).
  - `notebook_search` returns the best 8 pages, each with a score and a snippet, and also returns matching episode transcripts.
  - If FTS finds nothing, it falls back to the v1 rule: every word as typed. That still finds parts of file names.
- **Summaries** (the small model, optional):
  - `index.md` gets a line `→ summary` under a page when `pages/0007.summary.txt` exists. The page itself is never touched.
  - `POST /api/notebook/summarize {conv}` writes up to 3 summaries, one page at a time. The input is cut at 6000 characters, and the output at 60 words.
  - It never summarizes the latest page, or a page of a private chat.
  - It runs only when llama-server's `/slots` shows the chat model is idle (`--agent-url`). It stops at the first failure.
  - The app calls it after each sync, without waiting. It runs in the request's own thread, not in a separate background thread.
- **Resume**: `GET /api/notebook?conv=&what=resume` and the tool `notebook_resume` return "where we were" (at most 3000 characters). It has:
  - the last 3 requests;
  - the tools used since;
  - the last answer;
  - the open tasks (todo, doing, input). Tasks are not tied to a chat, so all open ones are listed;
  - the last 8 index lines.
- **Private chats**: you can list chat ids (a JSON list) in the setting `Margin.notebookPrivateChats`.
  - Those chats keep their order in the log, but none of their words (no text, thinking or tool calls). The index says "(kept private)".
  - The setting is read again at every sync.
  - There is no screen for it yet.

## What is measured

The test is `store/tests/notebook_eval.py`. It is not part of the normal tests. Setup:

- a made-up 40-turn chat with 12 planted facts;
- a fixed seed;
- filler turns that share words with the facts.

It checks whether the right page is first, or in the first three.

| query style | v1 top 1 | v1 top 3 | v2 top 1 | v2 top 3 |
|---|---|---|---|---|
| a whole natural question | 0/12 | 0/12 | 12/12 | 12/12 |
| 2-3 keywords | 8/12 | 8/12 | 11/12 | 11/12 |

v1 returns pages in order and needs every word, so a whole question finds nothing.

Limits of this test:

- The questions are made up, and they share words with the facts.
- A question that uses different words than the page (a synonym) is not handled.
- How v2 behaves with the real model is measured by the recall harness below, across several compactions and three kinds of fact.

## Real-model check

The check is `desktop/test/notebook-model.mjs` (6/6).

- A long chat was compacted, and the summary dropped the planted code.
- The notebook had every turn as a page, and the code was on page 1.
- Asked later, the model used `notebook_search` and answered with the code.
- (It also ran one `grep_search` on the older episode files.)

## The recall harness (memory v2, slice 2)

`store/tests/memory_eval.py` (with `store/tests/memeval/`) measures what the model recovers after 1 to 4 compactions. It is not part of the normal tests; its scoring is checked offline by `store/tests/test_memory_eval_offline.py` (a scripted server, no model).

- **The chat.** Fixed seeds, 5 stretches of 16 turns, ten planted items in the first stretch: 4 things the user said, 3 facts only a tool result holds (`sandbox_run`), 2 facts that were corrected later (the old value is a wrong answer) and 1 preference ("call me Kofi, three bullets").
- **What the model has after a compaction (the arms).** A0 is today: the framed summary (notes appended, as the app does), the episodes hint, the last steps kept as written, and the file, notebook and `search_chats` tools. A1 adds pins for the planted facts (the upper bound for pins). A2 adds the actions ledger and runs once slice 1 has merged.
- **Two stages, one model at a time, throwaway ports.** The small summary model writes the summaries; then the chat model answers from the stored contexts, with the tools served in process. It never uses ports 8123 or 8124.
- **Scored by code.** Each answer is recovered, wrong (a stale or invented value) or unknown ("I do not have it"). It also counts tool calls, hops (model turns that asked for tools), tokens per question and the size of the frame. Medians over 3 seeds x 3 repeats.
- **Re-read after a compaction (C-131).** `--reread` fills the server's cache with the chat as it was before the compaction, then counts the tokens the server encodes for the next question with the pre-encode skipped, and again with the new context sent first (what `triggerCompactionPreEncode` does).
- **Tool output of private tools is never kept.** `exec_shell_command` and `read_file` on the person's own disk are private (`privacy.py`): their output is not in the notebook or the episodes, so a fact only they returned cannot be found after a compaction. This is by design; the harness uses the public `sandbox_run` for tool facts.

Run: `~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work <folder> --summary-model <gemma.gguf> --chat-model <qwen.gguf> --model-label <name> --reread`, then `--report --model-label <name>` for the tables.

### Baseline (2026-12-09, Qwen3.5-9B Q4_K_M as the chat model at `-c 16384`, thinking off; gemma-4-E4B Q3_K_S wrote the summaries)

3 seeds x 3 repeats = 9 runs per row, medians. Each run asks the ten questions on its own against the stored context. "Hops" are model turns that asked for tools.

| arm | N | recovered /10 | user /4 | tool /3 | corrected /2 | pref /1 | wrong | unknown | hops med (max) | tokens/question | frame tokens |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A0 | 1 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (3) | 1740 | 595 |
| A0 | 2 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (3) | 2178 | 1143 |
| A0 | 3 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (4) | 2708 | 1654 |
| A0 | 4 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (5) | 3120 | 2415 |
| A1 | 1 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (2) | 1850 | 595 |
| A1 | 2 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (2) | 2228 | 1143 |
| A1 | 3 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (1) | 2723 | 1654 |
| A1 | 4 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (1) | 3212 | 2415 |
| A2 | 1 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (2) | 1930 | 791 |
| A2 | 2 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (3) | 2307 | 1339 |
| A2 | 3 | 8 | 4 | 2 | 2 | 0 | 1 | 1 | 0 (3) | 2766 | 1850 |
| A2 | 4 | 9 | 4 | 3 | 2 | 0 | 0 | 1 | 0 (2) | 3292 | 2611 |

What it says:

- **Every arm recovers 9 of 10 at every N, with 0 wrong answers.** With a 4096-token writer limit, appended notes under 5000 tokens, the notebook and the episode files, this harness does not separate the arms: it is at its ceiling. No arm is better than another here, so slice 4's "20 points better" target cannot be shown on this chat; the harness needs a harder chat (more compactions of larger segments so that notes pass 5000 tokens, or facts planted later) before it can rank arms.
- **User facts (the summary holds them) and corrected facts are answered at 0 hops.** **Tool facts always need the notebook or the files**: the writer never sees tool output, and 0 of 9 summaries held `E-nnnn`. Median 1 hop for `t-error` and `t-config`, 2 for `t-build`, up to 5 calls (repeated `grep_search`) in the worst run.
- **The preference is never kept: 0 of 1 in every arm, including A1 with a pin.** The model keeps to three bullets but does not start with the name. Pins as worded did not fix it; slices 6 and 7 start from this baseline.
- **A2 (ledger) costs about 200 to 400 frame tokens** (791 vs 595 at N=1, 2611 vs 2415 at N=4) and 80 to 170 tokens per question, and did not change what was recovered; one A2 run at N=3 gave an invented answer (1 wrong).
- **The frame grows with each compaction** (595 to 2415 tokens at N=1 to 4 for A0), because the notes are appended word for word.

**Re-read after a compaction (C-131)**, same model, medians of 9. The server's cache first held the chat as it was before the compaction.

| compaction N | prompt tokens of the next send | re-encoded, pre-encode skipped | re-encoded, pre-encode done | the pre-encode itself | next send, skipped / done |
|---|---|---|---|---|---|
| 1 | 1640 | 516 | 140 | 500 | 541 ms / 211 ms |
| 2 | 2022 | 913 | 140 | 500 | 958 ms / 214 ms |
| 3 | 2468 | 900 | 141 | 500 | 917 ms / 213 ms |
| 4 | 3005 | 871 | 141 | 500 | 860 ms / 217 ms |

Skipping the pre-encode makes the person's next send re-encode 516 to 913 tokens instead of 140 (a quarter to a third of the prompt), 0.5 to 1 s slower on this model and these small contexts. The plan's estimate of 3k to 6k tokens (3 to 6 s) was for real 27k-token chats; this harness chat is small, so the real cost is larger. The cache only shares the system message, the first user message and the tool list with the old chat, which is why most of the new frame is encoded.

Not measured here: a model that thinks (`--thinking`), the real 27k-token chats, summaries from any writer but gemma-4-E4B, and A3.
