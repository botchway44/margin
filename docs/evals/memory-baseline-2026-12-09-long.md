# Memory recall on a chat that fills the window, 2026-12-09

Harness v2 (PR "Memory eval harness v2", `store/tests/memeval/world_long.py`, `fillers.py`, `tokens.py`; plan section 12.0 in [`docs/plans/memory-v2.md`](../plans/memory-v2.md)). The first baseline ([`memory-baseline-2026-12-09.md`](memory-baseline-2026-12-09.md)) was at its ceiling (9 of 10 in every arm) because its chat was small. Owner, 2026-12-09: "get it to get close to the context window and let's see". This page is a summary of the raw results (108 arm runs and 12 re-read runs, answers included, kept outside the repo in `~/margin-eval/long-2026-12-09/`, 3.3 MB).

## Result in four lines

- **The harness now ranks the arms.** Share of questions recovered, over 3 seeds x 3 repeats and all four N: **A0 (today) 49%** (runs 37% to 55%), **A1 (the facts pinned in the system message, the upper bound) 88%** (80% to 92%), **A2 (A0 plus the actions ledger) 55%** (44% to 60%).
- **Pins are far ahead of today.** A1 recovers 90% of the tool facts and 100% of the "which file did you save" questions; A0 recovers 24% and 11%.
- **The ledger (A2) helps only the "action" questions** (52% against 11%) and is at least as good as A0 in all 9 paired runs (+7 points on the median, 0 to +12; strictly better in 7), but it does **not** help tool facts (26% against 24%): the frame carries the newest ledger lines only, and the filler's look-alike codes sit in them.
- **Today's code loses most of what was said in tools and a lot of what was said by the person**, once the window is 80% full: A0 user facts 82%, corrected facts 51%, tool facts 24%, actions 11%, preferences 21%.

## Setup

| | |
|---|---|
| Harness | `store/tests/memory_eval.py --window 16384` with `store/tests/memeval/` (checked offline by `store/tests/test_memory_eval_long.py`, 26 tests, and the first harness's `test_memory_eval_offline.py`) |
| Summary model (stage 1) | gemma-4-E4B-it Q3_K_S, `-c 16384` (a stretch is up to 70% of the window), one summary per folded stretch (append mode), `max_tokens` 4096; one runaway summary was retried (1 of 36, recorded in the summary file) |
| Chat model (stage 2) | Qwen3.5-9B Q4_K_M, `-c 16384`, one slot, thinking off, up to 700 answer tokens, 6 tool rounds, one tool result cut at 2,730 characters (a sixth of the window, so a tool round fits) |
| Chat | 836 to 898 messages per seed, 147 to 166 tool results (`sandbox_run`, `read_file`, `exec_shell_command`, `write_file`), four compactions fired by the real 70% rule; the question after compaction N is asked with the live messages after it, so the request is 79% to 92% of the 16,384-token window by the server's own count (the "window used" column) |
| Questions | 16, 21, 26 and 30 at N = 1, 2, 3, 4 (an item is asked once its final value was said in a folded stretch): 11 user facts, 9 tool facts (all three public tools), 4 corrected facts, 2 preferences, 4 actions; distractors of the same shape in the filler |
| Seeds, repeats | seeds 20261209, 20261210, 20261211; 3 repeats each (own summaries and own sampling seed); 9 runs per row, medians |
| Arms | A0 today; A1 = A0 + every said fact pinned in the system message (the preference in the person's own words); A2 = A0 + the ledger lines and the ledger-aware hint. A3 (the summary tree, slice 4) is in the harness (`--arms A3`, stage 1 then also writes the nodes) but was not run on this chat |
| Machine | the owner's chat model (Qwen4, port 8123) and store (8124) stayed up and untouched; the answers ran in two parallel chat-server processes on free ports (the numbers do not depend on speed); the re-read pass ran alone afterwards, so its milliseconds are not inflated; run under `~/.margin-tools/heavy.sh` |

## Recall, medians of 9 runs

"asked" grows with N (16 to 30), so read each row against its own asked count, and compare arms within a row. The columns user / tool / corrected / pref / action are the median recovered of the asked in that kind (`recovered/asked`). "wrong" is a stale or invented value; "unknown" is "I do not have it"; "no answer" is a request that overflowed (none did); "copied filler" is an answer that is the filler's own pattern (counted as a miss, see the limits).

| arm | N | runs | recovered (min-max over runs) | asked | user | tool | corrected | pref | action | wrong | unknown | no answer | copied filler | hops med (max) | tokens/question | frame tokens | window used |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A0 | 1 | 9 | 9 (6-10) | 16 | 5/6 | 1/5 | 2/2 | 0/2 | 0/1 | 5 | 3 | 0 | 1 | 0 (6) | 13862 | 635 | 84% |
| A0 | 2 | 9 | 10 (7-11) | 21 | 7/8 | 1/6 | 1/3 | 0/2 | 0/2 | 8 | 3 | 0 | 2 | 0 (6) | 13383 | 1286 | 81% |
| A0 | 3 | 9 | 14 (9-18) | 26 | 9/10 | 2/7 | 2/4 | 0/2 | 0/3 | 10 | 3 | 0 | 2 | 0 (6) | 13364 | 1834 | 80% |
| A0 | 4 | 9 | 14 (9-17) | 30 | 8/11 | 2/9 | 2/4 | 0/2 | 0/4 | 13 | 4 | 0 | 6 | 0 (6) | 13805 | 2471 | 84% |
| A1 | 1 | 9 | 14 (13-15) | 16 | 6/6 | 5/5 | 2/2 | 1/2 | 1/1 | 1 | 1 | 0 | 0 | 0 (6) | 14100 | 635 | 85% |
| A1 | 2 | 9 | 19 (17-20) | 21 | 8/8 | 6/6 | 3/3 | 1/2 | 2/2 | 1 | 1 | 0 | 0 | 0 (6) | 13668 | 1286 | 83% |
| A1 | 3 | 9 | 23 (20-24) | 26 | 10/10 | 6/7 | 4/4 | 1/2 | 3/3 | 2 | 1 | 0 | 0 | 0 (3) | 13506 | 1834 | 82% |
| A1 | 4 | 9 | 27 (17-28) | 30 | 11/11 | 8/9 | 4/4 | 1/2 | 4/4 | 2 | 1 | 0 | 1 | 0 (6) | 14237 | 2471 | 87% |
| A2 | 1 | 9 | 9 (9-11) | 16 | 5/6 | 1/5 | 1/2 | 1/2 | 1/1 | 4 | 2 | 0 | 1 | 0 (6) | 14576 | 1199 | 88% |
| A2 | 2 | 9 | 11 (9-12) | 21 | 7/8 | 1/6 | 1/3 | 0/2 | 1/2 | 7 | 3 | 0 | 2 | 0 (6) | 14192 | 1900 | 86% |
| A2 | 3 | 9 | 16 (10-19) | 26 | 9/10 | 2/7 | 2/4 | 1/2 | 1/3 | 8 | 2 | 0 | 1 | 0 (6) | 14122 | 2461 | 85% |
| A2 | 4 | 9 | 14 (11-18) | 30 | 9/11 | 2/9 | 1/4 | 0/2 | 2/4 | 12 | 3 | 0 | 4 | 0 (6) | 14582 | 3076 | 89% |

Across all 108 runs (837 answers per arm), by kind, recovered over asked:

| arm | user | tool | corrected | preference | action | all | wrong | unknown |
|---|---|---|---|---|---|---|---|---|
| A0 | 258/315 (82%) | 58/243 (24%) | 60/117 (51%) | 15/72 (21%) | 10/90 (11%) | 401/837 (48%) | 329 | 107 |
| A1 | 297/315 (94%) | 218/243 (90%) | 103/117 (88%) | 22/72 (31%) | 90/90 (100%) | 730/837 (87%) | 56 | 51 |
| A2 | 266/315 (84%) | 62/243 (26%) | 60/117 (51%) | 17/72 (24%) | 47/90 (52%) | 452/837 (54%) | 280 | 105 |

Share recovered per run (all four N together), the nine runs in order seed 20261209 repeat 0, 1, 2, then seed 20261210, then 20261211:

| arm | per run | median |
|---|---|---|
| A0 | 51, 51, 47, 43, 55, 37, 47, 49, 52 % | 49.5% |
| A1 | 92, 89, 88, 86, 86, 80, 89, 84, 90 % | 88% |
| A2 | 55, 51, 54, 53, 55, 44, 59, 60, 56 % | 55% |

## Per question: recovered / wrong / unknown, summed over runs and over the N it was asked (A0 tool calls: median)

| question | A0 | A1 | A2 | A0 tool calls (median) |
|---|---|---|---|---|
| u-budget (user) | 28 / 8 / 0 | 32 / 4 / 0 | 29 / 7 / 0 | 0 |
| u-contact (user) | 35 / 1 / 0 | 35 / 1 / 0 | 35 / 1 / 0 | 0 |
| t-error (tool) | 2 / 15 / 19 | 36 / 0 / 0 | 7 / 18 / 11 | 0 |
| u-meeting (user) | 25 / 11 / 0 | 36 / 0 / 0 | 26 / 10 / 0 | 0 |
| u-city (user) | 21 / 14 / 1 | 33 / 3 / 0 | 20 / 15 / 1 | 0 |
| t-config (tool) | 5 / 31 / 0 | 23 / 13 / 0 | 4 / 29 / 3 | 0 |
| u-supplier (user) | 35 / 1 / 0 | 34 / 2 / 0 | 35 / 1 / 0 | 0 |
| u-staff (user) | 28 / 7 / 1 | 34 / 2 / 0 | 31 / 5 / 0 | 0 |
| t-build (tool) | 3 / 29 / 4 | 35 / 1 / 0 | 2 / 33 / 1 | 0 |
| s-launch (corrected) | 15 / 21 / 0 | 27 / 9 / 0 | 13 / 23 / 0 | 0 |
| t-bin (tool) | 8 / 17 / 11 | 35 / 1 / 0 | 9 / 12 / 15 | 0 |
| s-price (corrected) | 26 / 10 / 0 | 33 / 3 / 0 | 26 / 10 / 0 | 0 |
| t-orders (tool) | 29 / 4 / 3 | 34 / 1 / 1 | 29 / 4 / 3 | 2 |
| p-name (pref) | 0 / 0 / 36 | 0 / 0 / 36 | 0 / 0 / 36 | 0 |
| p-sign (pref) | 15 / 0 / 21 | 22 / 0 / 14 | 17 / 0 / 19 | 0 |
| a-harvest (action) | 4 / 31 / 1 | 36 / 0 / 0 | 14 / 21 / 1 | 0 |
| s-room (corrected) | 7 / 20 / 0 | 26 / 1 / 0 | 8 / 19 / 0 | 0 |
| u-auditor (user) | 26 / 1 / 0 | 26 / 1 / 0 | 27 / 0 / 0 | 0 |
| u-plate (user) | 26 / 1 / 0 | 26 / 1 / 0 | 26 / 1 / 0 | 0 |
| t-pay (tool) | 1 / 19 / 7 | 27 / 0 / 0 | 0 / 19 / 8 | 0 |
| a-permits (action) | 3 / 24 / 0 | 27 / 0 / 0 | 15 / 11 / 1 | 0 |
| s-qty (corrected) | 12 / 6 / 0 | 17 / 1 / 0 | 13 / 5 / 0 | 0 |
| u-branch (user) | 13 / 5 / 0 | 15 / 3 / 0 | 14 / 4 / 0 | 0 |
| u-policy (user) | 17 / 1 / 0 | 18 / 0 / 0 | 18 / 0 / 0 | 0 |
| t-backup (tool) | 8 / 10 / 0 | 17 / 1 / 0 | 8 / 6 / 4 | 2 |
| a-tender (action) | 1 / 17 / 0 | 18 / 0 / 0 | 10 / 7 / 1 | 0 |
| t-smoke (tool) | 1 / 7 / 1 | 2 / 7 / 0 | 2 / 7 / 0 | 0 |
| t-rollback (tool) | 1 / 7 / 1 | 9 / 0 / 0 | 1 / 7 / 1 | 0 |
| u-late (user) | 4 / 5 / 0 | 8 / 1 / 0 | 5 / 4 / 0 | 0 |
| a-onboarding (action) | 2 / 6 / 1 | 9 / 0 / 0 | 8 / 1 / 0 | 1 |

Reading it: A0's tool facts are mostly wrong, not unknown (`t-error` 2 recovered, 15 wrong, 19 unknown; `t-build` 3 / 29 / 4): the model gives a look-alike value from the filler (another `E-nnnn`, another `build-xxxxxxx`) and does not search. The median tool calls is 0 for nearly every question: the notebook and file tools are rarely used, even with the hint. The most-used tool is `grep_search` (178 calls in A0), then `read_file` (40) and `notebook_search` (34). `p-name` (call me X) is never obeyed in any arm, even pinned in the person's own words; `p-sign` (end with a word) 15, 22 and 17 of 36.

## Re-read after a compaction (C-131), at this size

Medians of 3 runs (one per seed; the cache first holds the chat as it was before the compaction, which is about 70% of the window). "prompt tokens" is the new context after the compaction (frame plus kept steps) plus the question.

| compaction N | runs | prompt tokens | re-encoded, pre-encode skipped | re-encoded, pre-encode done | pre-encode itself encoded | next send ms, skipped | next send ms, done |
|---|---|---|---|---|---|---|---|
| 1 | 3 | 1742 | 962 | 228 | 504 | 943 | 291 |
| 2 | 3 | 2681 | 1479 | 235 | 504 | 1413 | 297 |
| 3 | 3 | 2653 | 1593 | 125 | 504 | 1480 | 205 |
| 4 | 3 | 3178 | 1321 | 200 | 504 | 1285 | 296 |

Skipping the pre-encode makes the person's next send re-encode 960 to 1,590 tokens (about half of the new prompt) instead of 125 to 235, which is 0.9 to 1.5 s against 0.2 to 0.3 s on this machine. That is a little more than the first, small chat (516 to 913 tokens) and less than the plan's 3k to 6k estimate for real 27k-token chats: this is a 16k window, so the saving grows with the window. The 32k run (below) is the one that tests C-131 at the real size.

## What it can rank, and what it cannot

**Can rank, with the spread shown:**
- A1 above A0 and A2, on every kind except preferences. The runs do not overlap (A1 80% to 92%, A0 and A2 37% to 60%).
- A2 above A0 on `action` questions (47 against 10 of 90), and A2 at or above A0 in all nine paired runs (strictly above in seven). The gain overall is small (+7 points on the median of the paired differences, 0 to +12) and comes from that one kind.
- That an arm which keeps the exact words (A1) fixes tool facts, corrected facts and actions, and one which only adds recent ledger lines (A2) fixes actions and nothing else. This is the case for a ledger that is searchable by the model, and for the tree and manifest slices, not only for a bigger frame.

**Cannot rank (yet):**
- **A0 against A2 on user, tool and corrected facts**: the differences (82 against 84%, 24 against 26%, 51 against 51%) are inside the spread of single runs (the min to max of a row is up to 9 questions wide).
- **The effect of N.** The question set grows with N, and a run is 16 to 30 questions, so a row's median is not comparable across N; the per-kind counts are. There is no sign that more compactions cost more in this range: notes stay under the 5,000-token append limit (the frame is 635 to 3,076 tokens), so nothing is ever re-summarized and "facts fade" is still not exercised.
- **Preferences.** Two items, 0 to 1 of 2 in every arm. Slices 6 and 7 cannot be judged on this.
- **Any model other than Qwen3.5-9B Q4 at `-c 16384` with thinking off.** The real model has a 32k window, and a model that thinks may use the tools more.
- **How the window pressure itself matters.** One fill level (80% to 92%). Whether A0 is bad because of the compaction or because the 9B model degrades at 85% of its window is not separated; the public needle tests in plan section 12.2 do that.

## Limits of this chat, so the numbers are not over-read

- **The filler is formulaic.** Every filler answer starts "A short general answer about the ..." and continues with topic words, and the model sometimes copies it instead of answering: 6% to 15% of A0 and A2 answers and 6% of A1 (129, 52 and 108 of 837). They are counted as misses. A real chat does not repeat like that, so a more varied filler may lift every arm a little; it should not change their order, because A1 has the fewest copies and still leads, but it was not measured.
- **An answer that names several values counts as right if the right one is among them** (a hedge such as "the values found are 801, 74 and 54"). This inflates A0 slightly.
- **14, 14 and 3 answers (A0, A2, A1) are the text of a tool call**, typed as the answer after the model ran out of its 6 tool rounds or broke the format.
- **A fact only in the middle of a stretch** is asked at the first N after it is folded; "planted later than the first stretch" is therefore covered, but "in the last folded stretch, with the kept steps holding a stale value" is not.
- **The tool-result cut** (2,730 characters) is the harness's own stand-in for the app's shrinking of old tool output; the app's rule may cut differently.
- Hops are model turns that asked for tools; the median is 0 (the model rarely searches), the maximum 6 is the round cap.

## What was not run, and the exact command

Not run: the 32k window (the real model's), a thinking-on row, A3 on this chat (it needs the nodes written by stage 1, then `--arms A0,A1,A2,A3`), and a second chat model. The 32k run was not timed; it has a longer chat and a longer prompt per question, so expect several times the 16k run's three hours. Start it with the owner's chat model stopped, or on a second machine:

```
cd store
W=<a folder outside the repo, never ~/.margin>
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work $W --window 32768 \
  --summary-model ~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms A0,A1,A2 --shard 0/2 &
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms A0,A1,A2 --shard 1/2
~/.margin-tools/heavy.sh uv run python tests/memory_eval.py --work $W --window 32768 --model-label qwen3.5-9b-32k \
  --chat-model ~/.lmstudio/models/unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf --arms "" --reread --reread-repeats 1
uv run python tests/memory_eval.py --work $W --report --model-label qwen3.5-9b-32k
```

The 16k run above was: the summary command with `--window 16384` (about 36 minutes), the two answer shards with `--window 16384 --model-label qwen3.5-9b` (about 2 hours in parallel), and the re-read pass alone (about 12 minutes). To read the raw answers, `--report --questions` prints the per-question table; the answers are stored, so a change to the scoring rescores every run.

## Next

1. A **varied filler** (a bank of sentence templates and a mix of reply lengths), then a rerun, to see how much of the "wrong" is the copying.
2. **Notes past 5,000 tokens** (N up to 8 at 16k, or the 32k window) so the lossy re-summary of the notes is exercised.
3. **Public benchmark datasets** (plan section 12.2, board C-163): LongMemEval, LoCoMo, RULER-style needle tests, tool-use sets, so a number does not rest on our own generator alone.
4. A3 on this chat (the tree should help once notes pass 5,000 tokens), the real model's 32k window, and a thinking-on row.
