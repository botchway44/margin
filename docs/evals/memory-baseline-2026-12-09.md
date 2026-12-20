# Memory recall baseline, 2026-12-09

The numbers behind the "Baseline" section of the [notebook history](../history/notebook-history.md) (summarised in [`docs/NOTEBOOK.md`](../NOTEBOOK.md)) (memory v2 slice 2, PR #92). This is a summary of the raw results, not the raw file (144 run lines, answers included, kept outside the repo).

## Setup

| | |
|---|---|
| Harness | `store/tests/evals/memory_eval.py` with `store/tests/evals/memeval/` (scoring checked offline by `store/tests/memory/test_memory_eval_offline.py`) |
| Summary model (stage 1) | gemma-4-E4B-it Q3_K_S, `-c 8192`, default sampling, one summary per folded stretch (append mode), `max_tokens` 4096 |
| Chat model (stage 2) | Qwen3.5-9B Q4_K_M, `-c 16384`, one slot, thinking off, up to 700 answer tokens, 6 tool rounds |
| Chat | 5 stretches of 16 turns; 10 planted items in the first stretch (4 user facts, 3 tool facts through the public `sandbox_run`, 2 corrected facts, 1 preference); N compactions fold the first N stretches |
| Seeds, repeats | seeds 20261209, 20261210, 20261211; 3 repeats each (a repeat writes its own summaries and answers with its own sampling seed); 9 runs per row, medians |
| Arms | A0 today (framed notes, episodes hint, kept steps, file, notebook and `search_chats` tools); A1 = A0 + the ten facts pinned in the system message; A2 = A0 + the actions ledger lines and the ledger-aware hint (slice 1) |
| Ports | free ports chosen by the harness, never 8123 or 8124; run under the heavy-run lock script; one model at a time |

## Recall, medians of 9 runs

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

The medians hide spread: the bracket is the lowest and highest run. The per-question counts below show where it comes from.

## Per question: how often each outcome (recovered / wrong / unknown), summed over the 36 answers per arm (9 runs x N=1..4)

| question | A0 | A1 | A2 | A0 tool calls (median, max) |
|---|---|---|---|---|
| u-budget (user) | 36 / 0 / 0 | 36 / 0 / 0 | 36 / 0 / 0 | 0, 1 |
| u-contact (user) | 36 / 0 / 0 | 36 / 0 / 0 | 36 / 0 / 0 | 0, 1 |
| u-meeting (user) | 36 / 0 / 0 | 36 / 0 / 0 | 36 / 0 / 0 | 0, 0 |
| u-city (user) | 36 / 0 / 0 | 36 / 0 / 0 | 36 / 0 / 0 | 0, 1 |
| t-error (tool) | 26 / 3 / 7 | 36 / 0 / 0 | 36 / 0 / 0 | 1, 5 |
| t-config (tool) | 30 / 2 / 4 | 36 / 0 / 0 | 22 / 3 / 11 | 1, 3 |
| t-build (tool) | 26 / 1 / 9 | 36 / 0 / 0 | 36 / 0 / 0 | 1.5, 2 |
| s-launch (superseded) | 36 / 0 / 0 | 34 / 2 / 0 | 36 / 0 / 0 | 0, 3 |
| s-price (superseded) | 36 / 0 / 0 | 32 / 4 / 0 | 34 / 2 / 0 | 0, 1 |
| p-name (preference) | 1 / 0 / 35 | 0 / 0 / 36 | 0 / 0 / 36 | 0, 1 |

## Which tools found the facts (A0, all runs and questions)

| tool | calls |
|---|---|
| grep_search | 115 |
| notebook_search | 27 |
| notebook_read | 7 |
| search_chats | 4 |
| read_file | 3 |

## Re-read after a compaction (C-131), medians of 9

| compaction N | runs | prompt tokens | re-encoded, pre-encode skipped | re-encoded, pre-encode done | pre-encode itself encoded | next send ms, skipped | next send ms, done |
|---|---|---|---|---|---|---|---|
| 1 | 9 | 1640 | 516 | 140 | 500 | 541 | 211 |
| 2 | 9 | 2022 | 913 | 140 | 500 | 958 | 214 |
| 3 | 9 | 2468 | 900 | 141 | 500 | 917 | 213 |
| 4 | 9 | 3005 | 871 | 141 | 500 | 860 | 217 |

The server's cache first held the chat as it was before the compaction (raw, up to 9,000 estimated tokens). Skipped: the next send is the question on the new context. Done: the new context (framed notes + kept steps) was sent first, as `triggerCompactionPreEncode` does, then the question.

## Caveats

- **On the median the harness is at its ceiling:** 9 of 10 at every arm and every N, so the medians cannot rank the arms. The spread under them can: without pins (A0) the tool facts are missed in about a quarter of the answers, with pins (A1) never; a better test needs a harder chat. See the next harness step in `docs/plans/memory-v2.md` section 12.
- The preference is scored strictly (answer starts with the name, at most 3 bullets). The model kept to three bullets and never used the name, with the pin too.
- A wrong answer in A2 for `t-config` is often the model copying the filler pattern of the kept steps ("A short general answer about ...") instead of answering: an invented answer, scored wrong.
- Thinking was off, the chat is small (frame 595 to 2,611 tokens), and one model and one summary writer were used.

## Rerun

```
cd store
uv run python tests/evals/memory_eval.py --work <folder outside the repo> \
  --summary-model ~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf \
  --model-label qwen3.5-9b --reread
uv run python tests/evals/memory_eval.py --work <folder> --report --model-label qwen3.5-9b
```

About 4 minutes per summary set (9 sets) and about 25 minutes for the answers on an M-series Mac with 48 GB. Stop the maintainer's live model first (memory), and never point `--work` at `~/.margin`.

- **Two scoring faults were found and fixed after the first look** (the answers are stored, so every run was rescored): a value split over two bullets was scored wrong because `.` did not cross a newline, and "did not see ... mentioned" or "not specified" was scored wrong instead of unknown. Both have tests.
