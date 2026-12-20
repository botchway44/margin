# How often does the quote check drop TRUE facts? (C-318)

Owner, 2026-12-13: "tackle this too and lets see if its possible". A plan and a first measurement; no product code changes.

## The question
`store/src/chatstore/tree_facts.py` (`verify_why`) keeps a model's fact only if: (1) its quote is in the transcript **exactly** (only runs of spaces merged; case, punctuation, curly quotes, dashes must match), at least 20 characters, inside one part; (2) every number in the fact is in the quote as the same whole number (`1,200` is not `1200`, `14` is not `14th`); (3) at least 60% of the fact's content words are in the quote. Pins (`pins.verify_auto`) and the `me/` consolidation add a negation check; summary-tree facts do **not**. A strict check discards invented facts but may discard true ones copied slightly differently. How often, and is a looser match safe?

## 1. What data exists today
Counted read-only from the owner's data folder. None gives the drop rate: `memory-tree.log` has 8 lines (the one `node.upgraded` predates PR #639, no drop counts); 7 nodes keep only facts that passed; pins are 6 rule pins (code copies the sentence, cannot fail) and 3 hand pins, the model observer never ran; `me/` consolidation never ran; the earlier recall eval (A0 49%, A1 88%, A2 55%) never ran A3 and saved no node replies (its 9 saved summaries can be reused).

Measurable today: exposure of real transcripts (section 2) and candidate matchers on an invented set (section 3). The real drop count needs the new build (the owner's app lacks PR #639; 6 code-made nodes will be upgraded soon, then about one `node.upgraded` per compaction). **Gap:** `node.upgraded` has `dropped=` and reasons but not how many facts the model **proposed**, so a rate cannot be computed; it needs `proposed=` (section 5).

## 2. Offline measurement on real data (no model)
Over the 7 real transcripts with nodes, counts only. All 7 stored quotes pass every candidate matcher (a looser match loses nothing kept today). Of 4,429 sentences of 20+ characters, the share holding a character a model often rewrites: any non-ASCII 11.6%; en/em dash, Unicode hyphen or minus 8.9%; number glued to letters (`14th`, `9am`) 0.6%; thousands number (`1,200`) 0.4%; ellipsis character 0.2%; curly quotes 0%; non-breaking spaces 0%. If the model always rewrote these, about **9 to 12%** of quotes would drop for typography: a ceiling, not the rate. Case changes cannot be estimated from transcripts.

## 3. Offline experiment on an invented test set
Invented transcript, 18 true facts quoted as a small model might, 15 invented facts. Every candidate finds the quote in the transcript and **saves the transcript's own text**, then runs the number and content-word rules. Candidates: **V0** today (exact); **V1** plus case ignored; **V2** plus typography (NFKC, curly to straight quotes, all dashes and minus to `-`, ellipsis to `...`); **V3** plus number values (`1,200` = `1200`, well-formed thousands groups only, also in the number rule); **VX** a too-loose contrast (punctuation dropped, one missing or extra word).

False drop (true thrown away) / false keep without negation check / with it: V0 13/18, 5/15, 3/15; V1 11/18, 5/15, 3/15; V2 7/18, 5/15, 3/15; **V3 5/18, 5/15, 3/15**; VX 12/18, 5/15, 2/15. These are rates on a set built to contain the cases, not the real rate.
- **V3 rescues 8 of the 13 true facts V0 drops** and keeps no extra invented fact.
- Still dropped by V3, on purpose: a dropped word, an `...` join, a reworded quote, `14` vs `14th`, `9 am` vs `9am`.
- **The weak spot is not the quote match.** Invented facts every matcher keeps (swapped name, opens/closes, month, with a real quote) pass the 60% content-word rule. Without a negation check (summary-tree facts today) "will not" turned into "will" is kept too; adding the pins' check cuts false keeps from 5 to 3.
- **VX is worse both ways:** dropping punctuation breaks numbers (`1,200` becomes `1 200`) and a missing word lets a quote with its "not" removed pass.

## 4. The candidate (V3), exactly
1. Normalise quote and each transcript part the same way: merged spaces, case folded, NFKC, curly quotes straight, dashes and minus to `-` (a run as one), ellipsis to `...`.
2. Find the quote inside ONE part (two-parts rule stays); map back to the part's **own characters** and save those. The saved quote is always real transcript text.
3. Run the existing rules on the saved quote: 20+ characters, every number whole (`1,200` = `1200` for well-formed groups only), 60% content words (**not** loosened).
4. Add the negation check (`pins._negations`) to summary-tree facts, one shared function for all three `verify` users.

It newly accepts only quotes with the same words in the same order differing in case, quote marks, dash/hyphen characters, ellipsis character, Unicode forms or thousands commas. Risks, bounded: case-meaningful words (`US`/`us`) add no new way to pass (content-word rule already ignores case, saved quote shows real text); a decimal comma (`1,200` meaning 1.2): only exact 3-digit groups merge, 0.4% of sentences hold one; dash-to-minus sign change: the number rule ignores sign today too. **Bound:** V3 can newly keep at most facts that today fail `quote_not_found` (or `number` via a thousands comma) and match after normalising; the `quote_not_found` count in `memory-tree.log` is the ceiling. **Not proposed:** joining pieces with `...`, a missing word, splitting `14th`/`9am` (it would let "opens at 9 pm" pass a quote saying "9am").

## 5. Measuring the real rate
No saved model replies exist anywhere, so the true rate is not knowable now.
- **Step A, shadow counter** (cheapest, real data, no behaviour change): add `proposed=` and `fuzzy_would_keep=` (numbers only) to `node.upgraded`; the second is how many dropped facts V3 would have kept, run on replies the app already gets. `fuzzy_would_keep / proposed` is the real rate lost to typography and case. One small store PR (MEDIUM). About 1 to 2 weeks for 20 nodes (100 to 200 proposed facts), enough to tell 5% from 20%.
- **Step B, replay on the invented long chat** (what a counter cannot judge: dropped words, rewordings, invented numbers): start the app's summary model on a **free throwaway port** (never 8123/8124) under the heavy-step lock via `memeval.model.Server`; call `memeval.runner.stage1_nodes` with the 9 saved summaries (36 node replies, saved outside the repo); score offline with `verify_why` and every candidate; mark 40 drops by hand (a drop is TRUE if its words are in the world's planted items). About 36 calls at 20 to 50 s, 15 to 30 min local; one NORMAL builder task (a `--nodes-only` switch for `memory_eval.py` and an offline scorer with a test).
- **Step C (optional):** same replay over the owner's real transcripts, throwaway port, replies outside the repo, numbers only; only if A and B disagree.

## 6. Recommendation
1. Next: Step A in one small store PR; the owner updates the app.
2. In parallel: Step B (30 minutes of local model time).
3. After about 20 real nodes: turn V3 on if `fuzzy_would_keep` is over about 2% of proposed facts and Step B shows no invented fact newly kept. Add the negation check to summary-tree facts in the same PR either way.

Numbers were made by a read-only script over a copy of the data, kept outside the repo (one-off, reads a private folder). Step A's code and Step B's scorer come with tests.
