# The notebook: measurements and history

The guide is [docs/NOTEBOOK.md](../NOTEBOOK.md). This page keeps the eval tables it used to hold (C-283). It is a log of 2026-12-09; where it disagrees with the code or the guide, they win.

## What is measured

`store/tests/notebook_eval.py` (not in the normal tests): a made-up 40-turn chat, 12 planted facts, fixed seed, filler turns that share words with the facts. It checks whether the right page is first, or in the first three.

| query style | v1 top 1 | v1 top 3 | v2 top 1 | v2 top 3 |
|---|---|---|---|---|
| a whole natural question | 0/12 | 0/12 | 12/12 | 12/12 |
| 2-3 keywords | 8/12 | 8/12 | 11/12 | 11/12 |

v1 returns pages in order and needs every word, so a whole question finds nothing. Limits: the questions are made up and share words with the facts; synonyms are not handled.

## Real-model check

`desktop/test/notebook-model.mjs` (6/6). A long chat was compacted and the summary dropped the planted code. The notebook had every turn as a page. Asked later, the model used `notebook_search` and answered with the code.

## The recall harness (memory v2, slice 2)

`store/tests/memory_eval.py` (with `store/tests/memeval/`) measures what the model recovers after 1 to 4 compactions. Not in the normal tests; its scoring is checked offline by `store/tests/memory/test_memory_eval_offline.py`.

- **The chat.** Fixed seeds, 5 stretches of 16 turns, ten planted items in the first: 4 user facts, 3 facts only a tool result holds (`sandbox_run`), 2 later-corrected facts (the old value is wrong) and 1 preference ("call me Kofi, three bullets").
- **Arms.** A0 is today (framed summary, episodes hint, last steps, file, notebook and `search_chats` tools). A1 adds pins (the upper bound for pins). A2 adds the actions ledger (slice 1). A3 adds the summary tree (slice 4): a node per compaction, a manifest in place of the hint, a budget of 2 notes and 1 exact-words lookup per question.
- **Two stages, one model at a time, throwaway ports** (never 8123 or 8124): the small model writes summaries, then the chat model answers from the stored contexts.
- **Scored by code:** recovered, wrong (stale or invented), or unknown. Also tool calls, hops (model turns that asked for tools), tokens per question and frame size. Medians over 3 seeds x 3 repeats.
- **Re-read (C-131).** `--reread` fills the server cache with the pre-compaction chat, then counts tokens re-encoded for the next question with the pre-encode skipped, and with it done (`triggerCompactionPreEncode`).
- **Only public tools are kept** (`PUBLIC_CHAT_TOOLS` in `chat_tools.py`: sandbox, file and shell tools). Output of a private tool (linked account, outside server) is replaced by a mark, so a fact only it returned cannot be found after compaction. By design; the harness plants no such facts.

Run: `uv run python tests/memory_eval.py --work <folder> --summary-model <gemma.gguf> --chat-model <qwen.gguf> --model-label <name> --reread`, then `--report --model-label <name>`.

### Baseline (2026-12-09)

gemma-4-E4B Q3_K_S wrote summaries; Qwen3.5-9B Q4_K_M answered (`-c 16384`, one slot, thinking off, 700 answer tokens, 6 tool rounds). 3 seeds (20261209 to 20261211) x 3 repeats = 9 runs per row, medians. Details: [`docs/evals/memory-baseline-2026-12-09.md`](../evals/memory-baseline-2026-12-09.md).

Medians of 9 runs: every arm (A0, A1 pins, A2 ledger) recovered 9 of 10 at every N=1 to 4 (A2 8 at N=3). User facts 4/4, tool facts 3/3 (2/3 for A2 at N=3), corrected 2/2, preference 0/1, wrong 0, unknown 1. Median hops 0 (max 1 to 5). Tokens per question 1740 to 3292; frame tokens (A0) 595, 1143, 1654, 2415 at N=1 to 4 (A2 about 200 to 400 more).

**Caveat: on the median the harness is at its ceiling** (every arm 9 of 10 at every N), so it cannot rank the arms. Per question (36 answers per arm): A0 recovers tool facts 26 to 30 in 36, A1 (pins) 36 in 36, A2 (ledger) 36 in 36 for error code and build id but 22 in 36 for the config value. A harder chat is needed (harness v2, `docs/plans/memory-v2.md` section 12.0).

- User and corrected facts are answered at 0 hops (the summary holds them). Tool facts need the notebook or files: the writer never sees tool output and 0 of 9 summaries held `E-nnnn`. Median 1 hop, up to 5 calls in the worst run; `grep_search` was the most used tool (115 calls), then `notebook_search` (27).
- **The preference is never kept: 0 of 1 in every arm, including A1 with a pin.** The model keeps to three bullets but does not start with the name. Slices 6 and 7 start from this.
- A2 fixes error code and build id and costs 200 to 400 frame tokens, but did worse than A0 on the config value (22 vs 30 in 36): the model often copies the filler pattern of the kept steps.
- The frame grows with each compaction (595 to 2415 tokens at N=1 to 4 for A0), because notes are appended word for word.
- Two scoring faults were found and fixed (a value split over two bullets; "not specified" read as wrong); all runs were rescored.

**Re-read after a compaction (C-131)**, medians of 9:

| N | prompt tokens | re-encoded, pre-encode skipped | re-encoded, pre-encode done | next send ms, skipped | next send ms, done |
|---|---|---|---|---|---|
| 1 | 1640 | 516 | 140 | 541 | 211 |
| 2 | 2022 | 913 | 140 | 958 | 214 |
| 3 | 2468 | 900 | 141 | 917 | 213 |
| 4 | 3005 | 871 | 141 | 860 | 217 |

Skipping the pre-encode makes the next send re-encode 516 to 913 tokens instead of about 140, 0.5 to 1 s slower. The plan's 3k to 6k estimate was for real 27k-token chats; this chat is small.

Rerun: about 36 minutes of summaries and 25 of answers on an M-series Mac with 48 GB; stop the live model first, use a folder outside the repo, never `~/.margin`.

Not measured: a thinking model, real 27k-token chats, other summary writers.

### Harness v2: the chat fills the window (2026-12-09)

The baseline is at its ceiling because its chat is small. v2 grows one chat to a share of the model's window: `--window 16384` (the Qwen3.5-9B stand-in at `-c 16384`) or `--window 32768` (the real model). Plan: `docs/plans/memory-v2.md` section 12.0. Results: [`docs/evals/memory-baseline-2026-12-09-long.md`](../evals/memory-baseline-2026-12-09-long.md).

- About 800 messages for a 16k window, about half tool steps. Four compactions fire by the real 70% rule; the live messages after each fill the window to `--fill` (0.84). Size is counted with per-kind token constants measured on the model (`memeval/tokens.py`), because the app's 3.5 characters per token was off by 20% to 30% (filler prose 6.6 chars per token, tool output 2.1).
- 16 to 30 questions per arm and N: user facts, tool facts, corrected facts, two preferences, and one "action" per stretch (only the ledger or notebook has it). Same-shape distractors sit in the filler.
- The preference check was fixed: the name may be anywhere in the answer, and the pin holds the person's own words.
- **Result** (Qwen3.5-9B, `-c 16384`, thinking off, 3 seeds x 3 repeats, request 79% to 92% of the window). Share recovered over all four N, median: **A0 49%** (37-55), **A1 (pins) 88%** (80-92), **A2 (ledger) 55%** (44-60). A0 by kind: user 82%, corrected 51%, tool 24%, actions 11%, preferences 21%. Pins fix tool facts (90%), corrected facts (88%) and actions (100%); the ledger fixes only actions (52%). The harness now ranks the arms but cannot yet rank A0 against A2 on user, tool and corrected facts, the effect of N, or preferences; the 32k window and a thinking model have not run. 6% to 15% of A0 and A2 answers copy the filler instead of answering.
- Run time: about 3.5 hours for 3 seeds x 3 repeats.

### Arm A3, the summary tree (slice 4, 2026-12-09): one seed, one repeat

Same setup, **1 seed (20261209) x 1 repeat**, as agreed for the slice 4 PR. A single run ranged 0 to 9 of 10 in PR #75, so read it as "it runs and breaks nothing", not a ranking. Arm A3 gets its real row on the long chat (`feat/memory-eval-long`).

Recovered /10 at N=1/2/3/4: A0 9/9/8/8, A2 7/7/9/9, A3 6/9/8/8 (wrong 2,0,1,0). A3 frame tokens 898 to 2596 (A0 598 to 2240, A2 794 to 2435).

- Every fact the small model proposed for a node had its quote in the transcript (8/8, 4/4, 3/3, 2/2), so the check dropped nothing. Tests plant a fabricated fact, an invented number and a too-short quote.
- **A3 is not better than A0 or A2 on this chat.** Scores sit inside the 0-to-9 spread one run can show; A3 is lowest at N=1 (6). Its frame is 104 to 161 tokens larger than A2's. Nothing shows the tree helping, and one run cannot show it hurting.
- Hops stayed at 2 or fewer in 39 of 40 questions. One question at N=3 made six `read_file` calls and ended by writing a tool call as text: the budget refused extra calls as designed and the small model kept asking. That is the chaining the plan names (section 5.5). Left as a finding for the harder chat; not fixed by adding a tool.
- Not measured: the long chat (notes past 5,000 tokens, where a tree should help), three seeds, thinking on.
