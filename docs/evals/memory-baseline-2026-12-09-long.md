# Memory recall on a chat that fills the window, 2026-12-09

Harness v2 (PR "Memory eval harness v2", `store/tests/evals/memeval/world_long.py`, `fillers.py`, `tokens.py`; plan section 12.0 in [`docs/plans/memory-v2.md`](../plans/memory-v2.md)). The first baseline ([`memory-baseline-2026-12-09.md`](memory-baseline-2026-12-09.md)) was at its ceiling (9 of 10 in every arm) because its chat was small. Maintainer, 2026-12-09: "get it to get close to the context window and let's see". This page summarises the raw results (108 arm runs and 12 re-read runs, answers included, kept outside the repo in `~/margin-eval/long-2026-12-09/`).

## Result

- **The harness now ranks the arms.** Share of questions recovered, over 3 seeds x 3 repeats and all four N: **A0 (today) 49%** (runs 37% to 55%), **A1 (facts pinned in the system message, the upper bound) 88%** (80% to 92%), **A2 (A0 plus the actions ledger) 55%** (44% to 60%).
- **Pins are far ahead of today.** A1 recovers 90% of tool facts and 100% of "which file did you save" questions; A0 recovers 24% and 11%.
- **The ledger (A2) helps only "action" questions** (52% against 11%; at least as good as A0 in all 9 paired runs, +7 points on the median, strictly better in 7). It does **not** help tool facts (26% against 24%): the frame carries only the newest ledger lines, and the filler's look-alike codes sit in them.
- **Today's code loses most of what was said in tools and a lot of what the person said**, once the window is 80% full: A0 user facts 82%, corrected facts 51%, tool facts 24%, actions 11%, preferences 21%.

## Setup

| | |
|---|---|
| Harness | `store/tests/evals/memory_eval.py --window 16384` with `store/tests/evals/memeval/` (checked offline by `store/tests/memory/test_memory_eval_long.py` and `test_memory_eval_offline.py`) |
| Summary model | gemma-4-E4B-it Q3_K_S, `-c 16384`, one summary per folded stretch (append mode), `max_tokens` 4096 |
| Chat model | Qwen3.5-9B Q4_K_M, `-c 16384`, one slot, thinking off, up to 700 answer tokens, 6 tool rounds; a tool result is cut at 2,730 characters (a sixth of the window) |
| Chat | 836 to 898 messages per seed, 147 to 166 tool results, four compactions by the real 70% rule; the request is 79% to 92% of the window when the question is asked |
| Questions | 16, 21, 26, 30 at N = 1..4: 11 user, 9 tool (all three public tools), 4 corrected, 2 preferences, 4 actions; look-alike distractors in the filler |
| Seeds, repeats | 20261209, 20261210, 20261211; 3 repeats each (own summaries, own sampling seed); 9 runs per row, medians |
| Arms | A0 today; A1 = A0 + every said fact pinned (the preference in the person's own words); A2 = A0 + the ledger lines and ledger-aware hint. A3 (summary tree, slice 4) is in the harness (`--arms A3`) but was not run on this chat |
| Machine | the maintainer's live model (8123) and store (8124) stayed untouched; answers ran in two parallel servers on free ports; run under the heavy-run lock script |

## Recall

Across all 108 runs (837 answers per arm), recovered over asked, by kind:

| arm | user | tool | corrected | preference | action | all | wrong | unknown |
|---|---|---|---|---|---|---|---|---|
| A0 | 258/315 (82%) | 58/243 (24%) | 60/117 (51%) | 15/72 (21%) | 10/90 (11%) | 401/837 (48%) | 329 | 107 |
| A1 | 297/315 (94%) | 218/243 (90%) | 103/117 (88%) | 22/72 (31%) | 90/90 (100%) | 730/837 (87%) | 56 | 51 |
| A2 | 266/315 (84%) | 62/243 (26%) | 60/117 (51%) | 17/72 (24%) | 47/90 (52%) | 452/837 (54%) | 280 | 105 |

Share recovered per run (the nine runs in order): A0 51, 51, 47, 43, 55, 37, 47, 49, 52% (median 49.5%); A1 92, 89, 88, 86, 86, 80, 89, 84, 90% (88%); A2 55, 51, 54, 53, 55, 44, 59, 60, 56% (55%). The per-N table was cut in C-484; the unchanged text is in git at origin/main commit cabcfd23. Each row is read against its own asked count.

A0's tool facts are mostly wrong, not unknown (`t-error` 2 recovered, 15 wrong, 19 unknown; `t-build` 3 / 29 / 4): the model gives a look-alike value from the filler (another `E-nnnn`, another `build-xxxxxxx`) and does not search. The median tool calls is 0 for nearly every question, even with the hint. The most-used tool is `grep_search` (178 calls in A0), then `read_file` (40) and `notebook_search` (34). `p-name` (call me X) is never obeyed in any arm, even pinned in the person's own words; `p-sign` (end with a word) 15, 22 and 17 of 36.

## Re-read after a compaction (C-131), at this size

Medians of 3 runs. Skipping the pre-encode makes the next send re-encode 960 to 1,590 tokens (about half the new prompt) instead of 125 to 235: 0.9 to 1.5 s against 0.2 to 0.3 s. That is a little more than the first, small chat (516 to 913 tokens) and less than the plan's 3k to 6k estimate for real 27k-token chats: the saving grows with the window. The 32k run (not yet done) is the one that tests C-131 at the real size.

## What it can rank, and what it cannot

**Can rank:**
- A1 above A0 and A2 on every kind except preferences; the runs do not overlap (A1 80% to 92%, A0 and A2 37% to 60%).
- A2 above A0 on `action` questions (47 against 10 of 90), at or above A0 in all nine paired runs. The overall gain is small and comes from that one kind.
- An arm that keeps the exact words (A1) fixes tool facts, corrected facts and actions; one that only adds recent ledger lines (A2) fixes actions only. This is the case for a ledger the model can search, and for the tree and manifest slices, not only a bigger frame.

**Cannot rank (yet):**
- **A0 against A2 on user, tool and corrected facts**: the differences are inside the spread of single runs.
- **The effect of N.** The question set grows with N, so medians are not comparable across N. No sign that more compactions cost more here: notes stay under the 5,000-token append limit (frame 635 to 3,076 tokens), so nothing is re-summarized and "facts fade" is not exercised.
- **Preferences.** Two items, 0 to 1 of 2 in every arm. Slices 6 and 7 cannot be judged on this.
- **Any model other than Qwen3.5-9B Q4 at `-c 16384` with thinking off.** The real model has a 32k window, and a thinking model may use tools more.
- **Window pressure itself.** One fill level (80% to 92%); whether A0 is bad because of the compaction or because the 9B model degrades near a full window is not separated (the public needle tests in plan section 12.2 do that).

## Limits of this chat

- **The filler is formulaic** ("A short general answer about the ..."), and the model sometimes copies it instead of answering: 6% to 15% of A0 and A2 answers and 6% of A1. Counted as misses. A varied filler may lift every arm a little; it should not change the order (A1 has the fewest copies and still leads), but it was not measured.
- **An answer naming several values counts as right if the right one is among them**, which inflates A0 slightly.
- **14, 14 and 3 answers (A0, A2, A1) are the text of a tool call**, typed after the model ran out of its 6 rounds or broke the format.
- **A fact only in the middle of a stretch** is asked at the first N after it is folded; "in the last folded stretch, with the kept steps holding a stale value" is not covered.
- **The tool-result cut** (2,730 characters) is the harness's stand-in for the app's shrinking of old tool output; the app's rule may cut differently.

## What was not run, and the command

Not run: the 32k window (the real model's), a thinking-on row, A3 on this chat (needs the nodes from stage 1, then `--arms A0,A1,A2,A3`), a second chat model. The 32k run has a longer chat and prompt, so expect several times the 16k run's three hours. Start it with the maintainer's chat model stopped, or on a second machine:

```
cd store
W=<a folder outside the repo, never ~/.margin>
uv run python tests/evals/memory_eval.py --work $W --window 32768 \
  --summary-model ~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf
uv run python tests/evals/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms A0,A1,A2 --shard 0/2 &
uv run python tests/evals/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms A0,A1,A2 --shard 1/2
uv run python tests/evals/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms "" --reread --reread-repeats 1
uv run python tests/evals/memory_eval.py --work $W --report --model-label qwen3.5-9b-32k
```

The 16k run was: the summary command with `--window 16384` (about 36 minutes), the two answer shards with `--window 16384 --model-label qwen3.5-9b` (about 2 hours in parallel), and the re-read pass alone (about 12 minutes). `--report --questions` prints the per-question table; answers are stored, so a scoring change rescores every run.

## Next

1. A **varied filler**, then a rerun, to see how much of the "wrong" is copying.
2. **Notes past 5,000 tokens** (N up to 8 at 16k, or the 32k window) so the lossy re-summary is exercised.
3. **Public benchmark datasets** (plan section 12.2, board C-163): LongMemEval, LoCoMo, RULER-style needle tests, tool-use sets.
4. A3 on this chat (the tree should help once notes pass 5,000 tokens), the 32k window, and a thinking-on row.
