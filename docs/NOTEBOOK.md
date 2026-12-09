# The notebook (context as a notebook)

How every chat is written down as a notebook the model can search, and how well that works.

Back to the [README](../README.md) or the [docs index](README.md).

## How it works

Code: `store/src/chatstore/notebook.py` and `services/notebook.service.ts`. Tools: `notebook_index`, `notebook_search`, `notebook_read`. Setting: "Keep a notebook of each chat".

- Every chat is written down as it happens, in `~/.margin/workspaces/<workspace>/chats/<chat id>/notebook/` (`chats/<chat id>/notebook/` at the top of the data folder until the one-time workspaces migration moves the chat; it was `~/.margin/notebooks/<chat id>/` before that; the first time a chat is opened its folder is moved there by rename, nothing is copied, and a link is left at the old path):
  - `log.jsonl` only ever grows. It has every message once: your words, the model's thinking, its answers, tool calls and results.
  - There is one page per turn (`pages/0001.md`).
  - `index.md` has one line per page: the time, what was asked, and the tools used.
- After each answer, the app sends the chat's messages. The store writes down only the new ones.
- Sometimes something is no longer in the context window (after a compaction, or long ago). Then the model reads the index, searches, and opens only the pages it needs. Summaries and the other notes stay as they are.
- Search started plain (v1: one index line per page, and a search where every word must appear). v2 is below.

## The picture: written after each answer, read when needed

[![How the notebook is written and read](images/notebook-01-write-and-read.png)](images/notebook-01-write-and-read.svg)

The left column is the write side and never uses a model, except the optional page summaries. The right column is what the model does when something fell out of the window.

Where in the code: `store/src/chatstore/notebook.py`, `notebook_rank.py`, `notebook_resume.py`, `fts_files.py`, `privacy.py`, `ui/apps/chat/src/lib/services/notebook.service.ts`, `utils/notebook-tool.ts`.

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
- **Resume**: `GET /api/notebook?conv=&what=resume` and the tool `notebook_resume` return "where we were" (at most 6,000 characters; the last answer up to 1,500; `limits.py`). It has:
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
- **What the model has after a compaction (the arms).** A0 is today: the framed summary (notes appended, as the app does), the episodes hint (A0 and A1; A2 and A3 have the ledger, A3 the manifest), the last steps kept as written, and the file, notebook and `search_chats` tools. A1 adds pins for the planted facts (the upper bound for pins). A2 adds the actions ledger (slice 1). A3 adds the summary tree (slice 4): a node per compaction, the manifest in place of the hint, and the budget of 2 notes and 1 exact-words lookup per question; stage 1 also has the small model write the nodes (`--arms A0,A1,A2,A3`). The A3 row is below (one seed, one repeat); the long chat and 3 seeds are still to run.
- **Two stages, one model at a time, throwaway ports.** The small summary model writes the summaries; then the chat model answers from the stored contexts, with the tools served in process. It never uses ports 8123 or 8124.
- **Scored by code.** Each answer is recovered, wrong (a stale or invented value) or unknown ("I do not have it"). It also counts tool calls, hops (model turns that asked for tools), tokens per question and the size of the frame. Medians over 3 seeds x 3 repeats.
- **Re-read after a compaction (C-131).** `--reread` fills the server's cache with the chat as it was before the compaction, then counts the tokens the server encodes for the next question with the pre-encode skipped, and again with the new context sent first (what `triggerCompactionPreEncode` does).
- **Only public tools are kept.** The sandbox (`sandbox_run`) and the built-in file and shell tools (`read_file`, `exec_shell_command`, `write_file`, `grep_search`) are public (`chat_tools.py`, `PUBLIC_CHAT_TOOLS`), so their arguments and output are in the notebook, the episodes and the ledger, and the harness plants tool facts through all of them. Output of a private tool (a linked account, an outside server) is replaced by a mark, so a fact only it returned cannot be found after a compaction; that is by design and the harness does not plant such facts.

Run: `~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work <folder> --summary-model <gemma.gguf> --chat-model <qwen.gguf> --model-label <name> --reread`, then `--report --model-label <name>` for the tables.

### Baseline (2026-12-09)

Setup: gemma-4-E4B Q3_K_S wrote the summaries (`-c 8192`); Qwen3.5-9B Q4_K_M answered (`-c 16384`, one slot, **thinking off**, 700 answer tokens, 6 tool rounds). 3 seeds (20261209, 20261210, 20261211) x 3 repeats = 9 runs per row, **medians**; the bracket is the lowest and highest run. Each run asks the ten questions on its own against the stored context. "Hops" are model turns that asked for tools. Free ports, never 8123 or 8124. The summary with per-question counts, tool usage and the rerun notes is [`docs/evals/memory-baseline-2026-12-09.md`](evals/memory-baseline-2026-12-09.md).

| arm | N | runs | recovered /10 (min-max over runs) | user | tool | corrected | pref | wrong | unknown | hops med (max) | tokens/question | frame tokens |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A0 | 1 | 9 | 9 (7-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (3) | 1740 | 595 |
| A0 | 2 | 9 | 9 (6-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (3) | 2178 | 1143 |
| A0 | 3 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (4) | 2708 | 1654 |
| A0 | 4 | 9 | 9 (6-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (5) | 3120 | 2415 |
| A1 | 1 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (2) | 1850 | 595 |
| A1 | 2 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (2) | 2228 | 1143 |
| A1 | 3 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (1) | 2723 | 1654 |
| A1 | 4 | 9 | 9 (9-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (1) | 3212 | 2415 |
| A2 | 1 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (2) | 1930 | 791 |
| A2 | 2 | 9 | 9 (8-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (3) | 2307 | 1339 |
| A2 | 3 | 9 | 8 (8-9) | 4/4 | 2/3 | 2/2 | 0/1 | 0 | 2 | 0 (3) | 2766 | 1850 |
| A2 | 4 | 9 | 9 (7-9) | 4/4 | 3/3 | 2/2 | 0/1 | 0 | 1 | 0 (2) | 3292 | 2611 |

**Caveat: on the median the harness is at its ceiling.** Every arm recovers 9 of 10 at every N, so the medians cannot rank the arms. The spread under them can: per question (36 answers per arm), A0 recovers the tool facts 26 to 30 times in 36, A1 (pins) 36 in 36, and A2 (ledger) 36 in 36 for the error code and build id but only 22 in 36 for the config value. A better test needs a harder chat: that is harness v2 below (`docs/plans/memory-v2.md` section 12.0).

What it says:

- **User facts and corrected facts are answered at 0 hops** (the summary holds them). **Tool facts need the notebook or the files**: the writer never sees tool output and 0 of 9 summaries held `E-nnnn`. Median 1 hop (2 for the build id), up to 5 calls (repeated `grep_search`) in the worst run; `grep_search` was the most used tool (115 calls), then `notebook_search` (27).
- **The preference is never kept: 0 of 1 in every arm, including A1 with a pin.** The model keeps to three bullets but does not start with the name. Slices 6 and 7 start from this.
- **A2 (ledger) fixes the error code and the build id (36 in 36) and costs 200 to 400 frame tokens**, but it did worse than A0 on the config value (22 vs 30 in 36): often the model copies the filler pattern of the kept steps instead of answering.
- **The frame grows with each compaction** (595 to 2415 tokens at N=1 to 4 for A0), because the notes are appended word for word.
- Two scoring faults were found after the first look and fixed (a value split over two bullets, and "not specified" read as wrong instead of unknown); the answers are stored, so every run was rescored.

**Re-read after a compaction (C-131)**, same setup, medians of 9. The server's cache first held the chat as it was before the compaction.

| compaction N | runs | prompt tokens | re-encoded, pre-encode skipped | re-encoded, pre-encode done | pre-encode itself encoded | next send ms, skipped | next send ms, done |
|---|---|---|---|---|---|---|---|
| 1 | 9 | 1640 | 516 | 140 | 500 | 541 | 211 |
| 2 | 9 | 2022 | 913 | 140 | 500 | 958 | 214 |
| 3 | 9 | 2468 | 900 | 141 | 500 | 917 | 213 |
| 4 | 9 | 3005 | 871 | 141 | 500 | 860 | 217 |

Skipping the pre-encode makes the person's next send re-encode 516 to 913 tokens instead of about 140 (a quarter to a third of the prompt), 0.5 to 1 s slower here. The plan's estimate of 3k to 6k tokens was for real 27k-token chats; this chat is small, so the real cost is larger.

**Rerun** (about 36 minutes of summaries and 25 of answers on an M-series Mac with 48 GB; stop the live model first, use a folder outside the repo and never `~/.margin`):

```
cd store
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work <folder> \
  --summary-model ~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf \
  --model-label qwen3.5-9b --reread
uv run python tests/memory_eval.py --work <folder> --report --model-label qwen3.5-9b
```

Not measured here: a model that thinks (`--thinking`), real 27k-token chats, other summary writers, and A3.

### Harness v2: the chat fills the window (2026-12-09)

The baseline above is at its ceiling because its chat is small. Harness v2 grows one chat to a share of the chat model's context window and asks the arms questions on it: `memory_eval.py --window 16384` (the Qwen3.5-9B stand-in run with `-c 16384`) or `--window 32768` (the real model's window). Details are in `docs/plans/memory-v2.md` section 12.0; results and what they can and cannot rank are in [`docs/evals/memory-baseline-2026-12-09-long.md`](evals/memory-baseline-2026-12-09-long.md).

- **Size and compactions.** About 800 messages for a 16k window, about half of the turns tool steps (`sandbox_run`, `read_file`, `exec_shell_command`, `write_file`). Four compactions fire by the real 70% rule; the question after compaction N is asked with the live messages after it filling the window to `--fill` (0.84). The size is counted with per-kind token constants measured on the model (`memeval/tokens.py`), because the app's 3.5 characters per token was wrong by 20% to 30% for this mix: filler prose is 6.6 characters per token, tool output 2.1. The results table has a "window used" column, the server's own count.
- **16 to 30 questions per arm and N** in five kinds: user facts, tool facts, corrected facts (one corrected in a later stretch), two preferences, and one "action" per stretch (which file did you save the X notes to: only the ledger or the notebook has it). Distractors with the same shape sit in the filler (other error codes, build ids, `retry_limit` lines, prices, contacts, file names).
- **The preference check was fixed**: the name may be anywhere in the answer, and the pin holds the person's own words.
- **Reports**: `--report` (per arm and N, with the window used), `--report --questions` (per question and arm: recovered / wrong / unknown, summed over runs and N).
- **Result (Qwen3.5-9B at `-c 16384`, thinking off, 3 seeds x 3 repeats, the request 79% to 92% of the window by the server's count).** Share of questions recovered over all four N, median of the 9 runs: **A0 (today) 49%** (37% to 55%), **A1 (pins) 88%** (80% to 92%), **A2 (ledger) 55%** (44% to 60%). By kind, A0 recovers user facts 82%, corrected facts 51%, tool facts 24%, actions 11%, preferences 21%; pins fix tool facts (90%), corrected facts (88%) and actions (100%); the ledger fixes only actions (52%). The harness now ranks the arms; it cannot yet rank A0 against A2 on user, tool and corrected facts, the effect of N, or preferences, and it has not run the 32k window or a thinking model. 6% to 15% of the A0 and A2 answers copy the formulaic filler instead of answering (a limit of the chat). Tables, per-question counts, the re-read at this size, limits and the exact 32k command: [`docs/evals/memory-baseline-2026-12-09-long.md`](evals/memory-baseline-2026-12-09-long.md).
- **Run** (a throwaway folder outside the repo; about 3.5 hours for 3 seeds x 3 repeats on an M-series Mac with 48 GB):

```
cd store
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work <folder> --window 16384 \
  --summary-model ~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work <folder> --window 16384 \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf \
  --model-label qwen3.5-9b --arms A0,A1,A2 --reread --reread-repeats 1
uv run python tests/memory_eval.py --work <folder> --report --model-label qwen3.5-9b
```

### Arm A3, the summary tree (slice 4, 2026-12-09): one seed, one repeat

Same setup as the baseline (gemma-4-E4B wrote the summaries and the nodes, Qwen3.5-9B answered, thinking off), but **1 seed (20261209) x 1 repeat**, as agreed for the slice 4 pull request. A single run ranged 0 to 9 of 10 in PR #75, so read this as "it runs and does not break anything", not as a ranking. The long, harder chat (`feat/memory-eval-long`) is where arm A3 gets its real row.

| arm | N | recovered /10 | user | tool | corrected | wrong | unknown | hops med (max) | tokens/question | frame tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A0 | 1 / 2 / 3 / 4 | 9 / 9 / 8 / 8 | 4/4 each | 3, 3, 2, 2 of 3 | 2/2 each | 0 | 1, 1, 2, 2 | 0.5 (2) / 0 (4) / 0.5 (1) / 0.5 (1) | 2610 / 2108 / 3668 / 4284 | 598 / 1267 / 1724 / 2240 |
| A2 | 1 / 2 / 3 / 4 | 7 / 7 / 9 / 9 | 3, 3, 4, 4 of 4 | 3/3 each | 1, 1, 2, 2 of 2 | 2, 2, 0, 0 | 1 each | 0 (5) / 0 (3) / 0 (3) / 0 (2) | 1920 / 2332 / 2654 / 3078 | 794 / 1463 / 1920 / 2435 |
| A3 | 1 / 2 / 3 / 4 | 6 / 9 / 8 / 8 | 3, 4, 4, 4 of 4 | 2, 3, 2, 2 of 3 | 1, 2, 2, 2 of 2 | 2, 0, 1, 0 | 2, 1, 1, 2 | 0 (2) / 0 (2) / 0 (6) / 0 (2) | 2057 / 2512 / 2865 / 3306 | 898 / 1586 / 2062 / 2596 |

What it says:

- **Every fact the small model proposed for a node had its quote in the transcript** (8 of 8, 4 of 4, 3 of 3, 2 of 2 on this chat): the check did not have to drop anything here. It is covered by tests that plant a fabricated fact, an invented number and a too-short quote.
- **A3 is not better than A0 or A2 on this chat.** Across N=1 to 4 the arms score 8 to 9 (A0), 7 to 9 (A2) and 6 to 9 (A3), inside the 0-to-9 spread one run can show. A3 is lowest at N=1 (6 of 10: one user fact and one corrected fact were answered wrongly, and one tool fact, the config value, was missed); at N=2 it is 9, at N=3 and 4 it is 8. Nothing here shows the tree helping, and one run cannot show it hurting. Its frame is 104 to 161 tokens larger than A2's (the manifest replaces a 120-token hint and adds one line per note).
- **Hops stayed at 2 or fewer in 39 of 40 questions.** One question at N=3 (the config value) made six `read_file` calls and ended by writing a tool call as text: the budget refused the extra calls as designed and the small model kept asking. That is the chaining the plan names (section 5.5); option B (`notebook_read` taking `n3`) would not stop it because the executor already enforces the budget. Left as a finding for the harder chat; not fixed by adding a tool.
- **Not measured here:** the long chat (notes past 5,000 tokens, where "facts fade" and a tree should help), three seeds, thinking on.
