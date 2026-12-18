# How often does the quote check drop TRUE facts? (C-318)

Owner, 2026-12-13: "tackle this too and lets see if its possible".

This is a plan and a first measurement. It changes no product code.

## The question

`store/src/chatstore/tree_facts.py` (`verify_why`) keeps a model's fact only if:

1. its quote is in the transcript **exactly** (only runs of spaces are merged; case, punctuation, curly quotes and dashes must match), at least 20 characters, inside one part (user, assistant or tool);
2. every number in the fact's text is in the quote as the same whole number or name (`1,200` is not `1200`, `14` is not `14th`);
3. at least 60% of the fact's content words are in the quote.

Pins (`pins.verify_auto`) and the `me/` consolidation (`me_consolidate.verified`) add a negation check on top. Summary-tree facts do **not** have it.

A strict check throws away invented facts. It may also throw away true facts that the model copied a little differently (a straight `'` for a curly `'`, a capital letter at the start). We want to know how often, and whether a looser match is safe.

## 1. What data exists today

Counted read-only from the owner's data folder, numbers only.

| Source | What it holds | Can it give the drop rate? |
|---|---|---|
| `memory-tree.log` | 8 lines: 6 `node.backfilled`, 1 `node.built`, 1 `node.upgraded` | No. The one `node.upgraded` line is from before PR #639, so it has no drop counts. |
| Summary-tree node files | 7 nodes: 6 made by code, 1 by the small model. 7 stored facts in all. | No. A node keeps only the facts that passed; what was dropped is not saved. |
| Pins | 6 rule pins (code copies the person's sentence, so they cannot fail the quote check), 3 hand pins | No. The model observer has not run (`model=no` on every `auto.observe` line). |
| `me/` consolidation | 0 `consolidate.done` lines | No. It has not run yet. |
| Earlier recall eval (`docs/evals/memory-baseline-2026-12-09-long.md`: A0 49%, A1 88%, A2 55%) | Recall of planted facts by arm | No. The summary-tree arm (A3) was not run, and the node replies were never saved. Its saved summaries (9 runs, invented chat) can be reused. |

**Measurable today:** how much of the real transcripts the strict rule is exposed to (section 2), and how candidate matchers behave on an invented test set (section 3).

**Only after the new build runs:** the real drop count by reason. The owner's running app does not have PR #639 yet. The 6 code-made nodes still have model tries left, so they should be upgraded soon after the update. That gives about 6 `node.upgraded` lines with drop counts quickly, then about one per compaction.

**Gap in the log line:** `node.upgraded` has `dropped=` and the reasons, but not how many facts the model **proposed**. `facts=` is the count after merging with code-made facts and the 12 cap. So a drop **rate** cannot be computed from it. It needs a `proposed=` field (one small change, see section 5).

## 2. Offline measurement on real data (no model)

Run read-only over the 7 real transcripts that have nodes. Counts only.

- **Stored quotes:** all 7 stored quotes pass every candidate matcher below (7/7). A looser match does not lose anything that is kept today.
- **Exposure:** of 4,429 sentences of at least 20 characters (user 604, assistant 1,691, tool 2,065, tool calls 69), the share holding a character a model often rewrites when copying:

| Holds | Sentences | Share |
|---|---|---|
| any non-ASCII character | 515 | 11.6% |
| en dash, em dash, Unicode hyphen or minus | 395 | 8.9% |
| a number glued to letters (`14th`, `9am`) | 25 | 0.6% |
| a thousands number (`1,200`) | 19 | 0.4% |
| the ellipsis character | 10 | 0.2% |
| curly quotes or apostrophes | 0 | 0% |
| non-breaking or thin spaces | 0 | 0% (the space rule already merges them) |

How to read this: if the model always rewrote these characters when it copied, about **9 to 12%** of possible quotes would be dropped for typography alone. That is a ceiling for the typography part, not the drop rate. How often the model really rewrites them is unknown until section 4 runs. Changes of case (a capital at the start of a cut sentence) cannot be estimated from the transcripts at all.

## 3. Offline experiment on an invented test set

An invented transcript (no owner data) with 18 true facts quoted the way a small model might, and 15 invented facts. Every candidate **finds the quote in the transcript and saves the transcript's own text**, then runs the existing number and content-word rules on that saved text.

Candidates:

- **V0** today: exact.
- **V1** V0 plus case ignored.
- **V2** V1 plus typography: Unicode NFKC, curly quotes to straight, all dashes and the minus sign to `-` (runs of `-` count as one), the ellipsis character to `...`.
- **V3** V2 plus number values: `1,200` and `1200` are the same number, only for well-formed thousands groups. Applies to the number rule too.
- **VX** a deliberately too loose contrast: punctuation dropped, one missing or extra word allowed.

Results (false drop = a true fact thrown away; false keep = an invented fact kept):

| Matcher | False drop, no negation check (node facts today) | False keep, no negation check | False keep, with negation check |
|---|---|---|---|
| V0 today | 13/18 | 5/15 | 3/15 |
| V1 | 11/18 | 5/15 | 3/15 |
| V2 | 7/18 | 5/15 | 3/15 |
| **V3** | **5/18** | **5/15** | **3/15** |
| VX too loose | 12/18 | 5/15 | 2/15 |

**These are rates on an invented set built to contain these cases. They are not the real rate.** They show which cases each matcher handles, nothing about how often the cases happen.

What the table shows:

- **V3 rescues 8 of the 13 true facts V0 drops** (case, curly quotes, dashes, the Unicode hyphen in a date, `1,200` vs `1200`) and **keeps no extra invented fact**. The invented facts it keeps are the same ones V0 keeps.
- **Still dropped by V3, on purpose:** a dropped word, an `...` join of two pieces, a reworded quote. These are not quotes any more. `14` vs `14th` and `9 am` vs `9am` are also still dropped (see the risk below).
- **The weak spot is not the quote match.** The invented facts every matcher keeps are a swapped name, swapped "opens/closes" and a swapped month, with the quote real: the 60% content-word rule lets them through. Without a negation check (summary-tree facts today), "will not" turned into "will" is kept too. Adding the negation check that pins already use cuts false keeps from 5 to 3 on this set.
- **VX is worse on both sides.** Dropping punctuation breaks numbers (`1,200` becomes `1 200`, so the number rule fails on true facts), and allowing a missing word lets a quote with its "not" removed pass.

## 4. The candidate (V3), exactly

1. Normalise the quote and each transcript part the same way: merged spaces (as today), case folded, NFKC, curly quotes to straight, every dash and the minus sign to `-` (a run of `-` as one), the ellipsis character to `...`.
2. Find the quote inside ONE part (the two-parts rule stays). Map the match back to the part's **own characters** and save those as the quote. The saved quote is always real text from the transcript, never the model's version.
3. Run the existing rules on the saved quote: length of at least 20, every number held whole (with `1,200` equal to `1200` for well-formed thousands groups only), at least 60% content words. The content-word rule is **not** loosened.
4. Add the negation check (`pins._negations`) to summary-tree facts too, one shared function, so all three users of `verify` behave the same.

**What it newly accepts:** only facts whose quote is the same words, in the same order, as the transcript, differing in case, quote marks, dash or hyphen characters, the ellipsis character, Unicode forms, or thousands commas.

**New risks, with a bound:**

- A word whose meaning lives in its case (`US`/`us`, `May`/`may`). The content-word rule already ignores case today, and the saved quote shows the real text, so this adds no new way for an invented claim to pass.
- A transcript that writes a decimal with a comma (`1,200` meaning 1.2). Only exact 3-digit groups are merged. Real exposure: 0.4% of sentences hold such a number at all.
- A dash turned into a minus sign changes a number's sign (`-5`). The number rule ignores the sign today too. No change.
- **Bound:** V3 can newly keep at most the facts that today fail as `quote_not_found` (or `number` because of a thousands comma) **and** match after normalising. Once the new build has run, the `quote_not_found` count in `memory-tree.log` is the ceiling on how many more facts V3 could keep. On the invented set it kept 0 more invented facts.

**Not proposed:** joining pieces with `...`, a missing word, or splitting `14th`/`9am`. Splitting `9am` would let "opens at 9 pm" pass under a quote saying "9am" (`pm` is too short to be a content word).

## 5. Measuring the real rate

**Is the true rate knowable now?** No. There are no saved model replies anywhere, on real or invented chats. One model-written node exists and its drops were not counted.

**Step A, shadow counter (cheapest, real data, no behaviour change).** Add `proposed=` and `fuzzy_would_keep=` to the `node.upgraded` line (numbers only). The second is how many dropped facts V3 would have kept. It needs no model of its own: it runs on replies the app already gets. Because V3 only accepts the same words, `fuzzy_would_keep / proposed` is the real rate of true facts lost to typography and case. Cost: one small store PR (MEDIUM: memory code, no money, no auth). Wait: about 6 lines soon after the update (the pending code-made nodes), then about one per compaction. The logs show about 2 to 3 summaries a day, so **about 1 to 2 weeks for 20 nodes**, roughly 100 to 200 proposed facts. That is enough to tell 5% from 20%.

**Step B, replay on the invented long chat (the part a counter cannot see).** Drops for a dropped word, a reworded quote, or a fact with an invented number cannot be judged true or false by code. Use the eval's invented world (`store/tests/evals/memeval/world_long.py`), so anyone can read it with no privacy issue:

- Start the same small model file the app uses as its summary writer on a **free throwaway port** (never 8123/8124), under the heavy-step lock, through `memeval.model.Server`.
- Call `memeval.runner.stage1_nodes` with the 9 saved summaries (3 seeds x 3 repeats x 4 compactions = 36 node replies). The raw replies are saved to a JSON file outside the repo.
- Score offline, with no model: run `verify_why` and every candidate over each proposed fact. A dropped fact counts as TRUE if its words are in the world's planted items or a reader marks it true. Have one person (or Claude, since the chat is invented) mark 40 drops by hand. Report counts only.
- Cost: about 36 calls at 20 to 50 seconds each, so 15 to 30 minutes of local machine time. No cloud credits. One small helper (a `--nodes-only` switch for `memory_eval.py` and an offline scorer with a test) is about one NORMAL builder task.

**Step C (optional), the owner's own chats.** Same replay over the owner's real transcripts, on a throwaway port, replies kept outside the repo, numbers only in the report. Only if B and A disagree.

## 6. Recommendation

1. **Next:** Step A (shadow counter plus `proposed=`) in one small store PR. The owner updates the app to a build with it.
2. **In parallel:** Step B on the invented long chat (30 minutes of local model time).
3. **Decide after about 20 real nodes:** turn V3 on if `fuzzy_would_keep` is more than about 2% of proposed facts and Step B shows no invented fact newly kept. Add the negation check to summary-tree facts in the same PR either way.

## How these numbers were made

A read-only script over a copy of the data, counts only. It was kept outside the repo: it reads a private folder and is a one-off. The invented test cases are listed in section 3 by name. Step A's code and Step B's scorer, when built, come with tests.
