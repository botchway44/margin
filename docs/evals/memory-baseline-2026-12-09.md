# Memory recall baseline, 2026-12-09

The numbers behind the "Baseline" section of the [notebook history](../history/notebook-history.md) (summarised in [`docs/NOTEBOOK.md`](../NOTEBOOK.md)); memory v2 slice 2, PR #92. A summary of the raw results (144 run lines, kept outside the repo).

## Setup

| | |
|---|---|
| Harness | `store/tests/evals/memory_eval.py` with `store/tests/evals/memeval/` (scoring checked offline by `store/tests/memory/test_memory_eval_offline.py`) |
| Summary model | gemma-4-E4B-it Q3_K_S, `-c 8192`, one summary per folded stretch (append mode), `max_tokens` 4096 |
| Chat model | Qwen3.5-9B Q4_K_M, `-c 16384`, one slot, thinking off, up to 700 answer tokens, 6 tool rounds |
| Chat | 5 stretches of 16 turns; 10 planted items in the first stretch (4 user facts, 3 tool facts through `sandbox_run`, 2 corrected facts, 1 preference); N compactions fold the first N stretches |
| Seeds, repeats | 20261209, 20261210, 20261211; 3 repeats each; 9 runs per row, medians |
| Arms | A0 today (framed notes, episodes hint, kept steps, file, notebook and `search_chats` tools); A1 = A0 + the ten facts pinned in the system message; A2 = A0 + the actions ledger lines and the ledger-aware hint (slice 1) |
| Ports | free ports chosen by the harness, never 8123 or 8124; heavy-run lock script; one model at a time |

## Result

Medians of 9 runs: **9 of 10 recovered at every arm and every N** (user 4/4, tool 3/3, corrected 2/2, preference 0/1; A2 at N=3 got 8, one tool fact missed). Frame size grew from 595 to 2,415 tokens and tokens per question from about 1,740 to 3,120 (A0 at N=1 to 4).

The medians hide spread. Per question over the 36 answers per arm: A0 recovered the tool facts 26 to 30 of 36 (`t-error` 26/3 wrong/7 unknown, `t-config` 30/2/4, `t-build` 26/1/9); A1 (pins) recovered all of them, 36 of 36. With pins, corrected facts slipped: A1 `s-launch` 34/2 wrong, `s-price` 32/4 (A2 `s-price` 34/2). A2 `t-config` was 22/3/11. The user facts were 36 of 36 in every arm. The preference `p-name` was recovered once in 108 answers.

Tools that found the facts (A0): `grep_search` 115 calls, `notebook_search` 27, `notebook_read` 7, `search_chats` 4, `read_file` 3.

## Re-read after a compaction (C-131), medians of 9

After a compaction the server's cache held the old, raw chat. If the pre-encode is skipped, the next send re-encodes 516 to 913 tokens (541 to 958 ms); if it was done first (as `triggerCompactionPreEncode` does), 140 tokens (about 210 ms). The pre-encode itself encodes about 500 tokens.

## Caveats

- **On the median the harness is at its ceiling**, so the medians cannot rank the arms. The spread can: without pins (A0) tool facts are missed in about a quarter of answers, with pins (A1) never. A better test needs a harder chat: see `docs/plans/memory-v2.md` section 12.
- The preference is scored strictly (answer starts with the name, at most 3 bullets). The model kept to three bullets and never used the name, with the pin too.
- A wrong A2 answer for `t-config` is often the model copying the filler pattern of the kept steps ("A short general answer about ..."): an invented answer, scored wrong.
- Thinking was off, the chat is small (frame 595 to 2,611 tokens), and one model and one summary writer were used.
- **Two scoring faults were found and fixed after the first look** (answers are stored, so every run was rescored): a value split over two bullets was scored wrong, and "did not see ... mentioned" or "not specified" was scored wrong instead of unknown. Both have tests.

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
