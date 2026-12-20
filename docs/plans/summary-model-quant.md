# A better quant for the summary model (C-12, issue 236)

Status: plan only. No code, no downloads, no model runs.

## Decisions (owner, 2026-12-14)
- People who have Q3_K_S are OFFERED the upgrade on the Models page (a Get it button), never a silent download.
- The 16 GB Get it memory gap is fixed in the same slice.
- Q6_K and Q8_0 are left out (not the default, not an option).
- The night download and comparison run waits for the owner's explicit go.
- Q4_K_M from `unsloth/gemma-4-E4B-it-GGUF` stays the first candidate.

## Today
- One catalog row `summary`: `gemma-4-E4B-it-Q3_K_S.gguf`, 3,862,379,648 bytes, context 8192 (`model_catalog.json:183-197`), pinned by tests.
- First run adds it only from 20 GB (`model_catalog.py:159-167`, twin `desktop/firstrun/choose.js:82`); a 16 GB Mac with the 12B chat model never gets it, whatever the quant. Models > Summary model > Get it is offered from 16 GB with only a disk check (`models_catalog_routes.py:64-78`).
- "Installed" means the `SUMMARY_FILE` file exists, so a newer file is never offered; `start_summary` refuses once one is set up (`downloads_api.py:242-244`). Fit bands apply to chat models only.
- Nothing measured on invented details: `docs/evals/memory-baseline-2026-12-09*.md` and `summary_eval.py` count planted facts kept, not extras.

## Candidates (Hugging Face sizes, 2026-12-14)
| quant | size | 24 GB Mac: 12B 7.2 + helper + 2 GB cache |
|---|---|---|
| Q3_K_S (today) | 3.86 GB | 13.1 GB = 51% |
| Q4_K_M | 4.98 GB | 14.2 GB = 55% |
| Q5_K_M | 5.48 GB | 14.7 GB = 57% |
| Q6_K | 7.07 GB | 16.3 GB = 63% |
| Q8_0 | 8.19 GB | 17.4 GB = 68%, near the 70% tight line and past the ~2/3 the GPU may wire |

On a 16 GB Mac through Models (no memory check today) Q3_K_S is already 76%, Q4_K_M 83%.

## How to measure invented details
- Step 0 (tiny, offline): add `--invented` to `summary_eval.py`, counting names and numbers in a summary that are not in the source chat (the number rule of `tree_facts.verify_why`). Offline test on hand-written summaries.
- Night run, only on the owner's go (real-model evals never run in the daytime, and the file is fetched only with his go): `cd store && uv run python tests/summary_eval.py --model <models-summary>/gemma-4-E4B-it-<QUANT>.gguf --sizes 30,60,100 --chats 3 --repeats 3 --compactions --invented`, once for Q3_K_S and Q4_K_M (Q5_K_M only if Q4_K_M fails). Free port, never 8123/8124; live model stopped first.
- Report per quant: invented items per 100 summaries, planted facts kept, summaries finished, median seconds per summary.

## Decision rule
Default to the smallest quant that (a) at least halves invented items per 100 summaries vs Q3_K_S, (b) keeps planted facts no lower, (c) keeps the median summary under the 30 s bar (`docs/PERFORMANCE.md:60`). +1.1 GB is worth it on (a) alone; +1.6 GB only if Q4_K_M fails (a). Nothing meets (a): no change.

## Migration for people who have Q3_K_S
Keep it working; never download silently. Models shows "A better summary model is available (+1.1 GB)" with Get it. On done: new file sha256-checked, `SUMMARY_FILE` rewritten, then the old file is deleted only if it is a known catalog name, a real file in `models-summary/` (not a link), and the summary server is not running; otherwise the delete waits for the next store start. Unknown files are never deleted.

## Risk
HIGH: the catalog row (size + sha256 guard every download) and the `SUMMARY_FILE` rewrite + file delete in `downloads_api.py`. MEDIUM: the route's new `upgrade` state and the 16 GB memory check. LOW: copy, docs, the eval scorer.

## Tests (no real downloads; the HF tree test stays opt-in)
Catalog row and its twins; route gives `upgrade` when an old file is present; `start_summary` allows the upgrade but refuses a same-file setup; old file deleted after a verified swap, kept after a failed or cancelled one, kept while the summary server runs, never a link or unknown name; Models refuses on 16 GB when chat + helper + cache pass 70%.

## The one builder slice (after the night numbers pass)
`model_catalog.json` row, `models_catalog_routes.py:64-78` (`upgrade` state + memory check), `downloads_api.py:227-255` (upgrade + safe delete), `SummaryModel.svelte` (button), the tests, and stale copies (`docs/INSTALL.md:69,103`, `docs/DEVELOPMENT.md:65`, `RELEASE_NOTES.md:14`, `docs/plans/zero-setup-first-run.md:13,54`, `summary_eval.py:27`). `run.sh:159` (maintainer fallback path) stays.

## Recommendation
Measure first (step 0, then one night run). If Q4_K_M passes, make it the default and offer the upgrade to current users. If not, keep Q3_K_S and close C-12 with the numbers.
