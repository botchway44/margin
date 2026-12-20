# A better quant for the summary model (C-12, issue 236)

Status: plan only. No code, no downloads, no model runs.

## Decisions (owner, 2026-12-14)
- People who have Q3_K_S are OFFERED the upgrade on the Models page (a Get it button), never a silent download.
- The 16 GB Get it memory gap is fixed in the same slice.
- Q6_K and Q8_0 are left out (not the default, not an option).
- The night download and comparison run waits for the owner's explicit go.
- Q4_K_M from `unsloth/gemma-4-E4B-it-GGUF` stays the first candidate.

## Today
- One catalog row, `summary`: `unsloth/gemma-4-E4B-it-GGUF` / `gemma-4-E4B-it-Q3_K_S.gguf`, 3,862,379,648 bytes, context 8192 (`store/src/chatstore/model_catalog.json:183-197`). Tests pin it: `store/tests/models/test_model_catalog_json.py:67-71`, `desktop/test/firstrun-choose.test.js:20`.
- First run adds it only from 20 GB (`model_catalog.py:159-167`, twin in `desktop/firstrun/choose.js:82`). A 16 GB Mac with the 12B chat model never gets it at first run (7.2 + 3.9 + 2 GB > 55%), whatever the quant.
- Models > Summary model > Get it is offered from 16 GB with only a disk check (`models_catalog_routes.py:64-78`). "Installed" means the `SUMMARY_FILE` file exists, so nothing ever offers a newer file; `start_summary` refuses once one is set up (`downloads_api.py:242-244`).
- The fit bands (`fit_band`, "tight" at 70%) apply to chat models only; the summary row has no band.
- Measured so far: nothing on invented details. `docs/evals/memory-baseline-2026-12-09*.md` used Q3_K_S but measure recall of planted facts, not invention. `store/tests/summary_eval.py` counts planted facts that survive, not extra ones.

## Candidates (same repo; sizes from the Hugging Face tree API, 2026-12-14)
| quant | size | vs today | 24 GB Mac: 12B 7.2 + helper + 2 GB cache |
|---|---|---|---|
| Q3_K_S (today) | 3.86 GB | - | 13.1 GB = 51% |
| Q4_K_M | 4.98 GB | +1.1 | 14.2 GB = 55% |
| Q5_K_M | 5.48 GB | +1.6 | 14.7 GB = 57% |
| Q6_K | 7.07 GB | +3.2 | 16.3 GB = 63% |
| Q8_0 | 8.19 GB | +4.3 | 17.4 GB = 68%: at the 70% tight line, past the ~2/3 the GPU may wire |

16 GB Mac through Models (no memory check today): Q3_K_S is already 76%, Q4_K_M 83%. Q6_K and Q8_0 are out as a default.

## How to measure invented details
- Step 0 (tiny, offline): add `--invented` to `summary_eval.py`: count names and numbers in each summary that are not in the source chat (the number rule of `tree_facts.verify_why`). Offline test on hand-written summaries, no model.
- Night run, only when the owner says (real-model evals never run in the daytime), and only with the owner's go to fetch the candidate file:
  `cd store && uv run python tests/summary_eval.py --model <models-summary>/gemma-4-E4B-it-<QUANT>.gguf --sizes 30,60,100 --chats 3 --repeats 3 --compactions --invented`
  once for Q3_K_S, once for Q4_K_M (Q5_K_M only if Q4_K_M fails). Free port, never 8123/8124; the live model stopped first.
- Report per quant: invented items per 100 summaries, planted facts kept, summaries finished, median seconds per summary.

## Decision rule
Default to the smallest quant that (a) at least halves invented items per 100 summaries vs Q3_K_S, (b) keeps planted facts no lower, (c) keeps the median summary under the 30 s bar (`docs/PERFORMANCE.md:60`). +1.1 GB is worth it on (a) alone; +1.6 GB only if Q4_K_M fails (a). Nothing meets (a): no change.

## Migration for people who have Q3_K_S
Keep it working; never download silently. Models shows "A better summary model is available (+1.1 GB)" with Get it. On done: new file sha256-checked, `SUMMARY_FILE` rewritten, then the old file is deleted only if it is a known catalog name, a real file in `models-summary/` (not a link), and the summary server is not running; otherwise the delete waits for the next store start. Unknown files are never deleted.

## Risk
HIGH: the catalog row (size + sha256 guard every download) and the `SUMMARY_FILE` rewrite + file delete in `downloads_api.py`. MEDIUM: the route's new state and the 16 GB memory check. LOW: copy, docs, the eval scorer.

## Tests (no real downloads; the HF tree test stays opt-in)
Catalog row and twins (`test_model_catalog_json.py:67`, `firstrun-choose.test.js:10,20`, `firstrun-copy.test.js:84` "3.9 GB"/"11.5 GB"); route: an old file present gives `upgrade`; `start_summary` allows the upgrade but still refuses a same-file setup; old file deleted after a verified swap, kept after a failed or cancelled one, kept while the summary server runs, never a link or an unknown name; Models refuses on 16 GB when chat + helper + cache pass 70%.

## The one builder slice (after the night numbers pass)
`model_catalog.json:183-197` (row), `models_catalog_routes.py:64-78` (`upgrade` state + memory check), `downloads_api.py:227-255` (upgrade + safe delete), `ui/apps/chat/src/lib/components/app/models/installed/SummaryModel.svelte` (button), the tests above, and stale copies: `docs/INSTALL.md:69,103`, `docs/DEVELOPMENT.md:65`, `RELEASE_NOTES.md:14`, `docs/plans/zero-setup-first-run.md:13,54`, `store/tests/summary_eval.py:27`. `run.sh:159` (maintainer fallback path) stays.

## Recommendation
Measure first (step 0, then one night run). If Q4_K_M passes, make it the default and offer the upgrade to current users. If not, keep Q3_K_S and close C-12 with the numbers.
