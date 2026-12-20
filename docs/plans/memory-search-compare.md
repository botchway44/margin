# Memory search: compare FTS5 with hybrid search and reranking (C-434)

Status: plan, nothing built. Related: C-174 (A3 never run), C-163 (public benchmarks), C-214, C-113 (take pressure off the GPU), C-318 and C-12 (summary tree, not changed here).

Owner, 2026-12-17: "we need to run a benchmark against this harness and many other harness. I want to understand the retrieval part, if we need to improve it or let it stay the same"; "we havent run the benchmark for the summary tree"; "I am thinking we try hybrid search and reranking since we already have this SQLite FTS5 but I wanted us to compare the benchmark results of both searches. I know it will take time."

## 0. Headline

**Keep FTS5 for now. Measure before building.** Recall is lost at compaction and because the model almost never searches; nothing shows the search returning the wrong page. FTS5 has never been measured on its own. Order: (1) run summary-tree arm A3 (night run); (2) add a cheap retrieval-only benchmark with no chat model; (3) compare FTS5 with dense, hybrid and reranked search against a bar fixed before the run. Hybrid ships only if it clears the bar; otherwise keep FTS5 and record the numbers.

## 1. Where retrieval happens today

- **Other chats** (`search_chats`): `GET /api/search/messages`, `docs_fts` in `chats.db`, FTS5 `porter unicode61`, bm25, the person's words 3x, user and assistant text only, 20,000 characters per message.
- **This chat's notebook** (`notebook_search`, top 8): `index/notebook.sqlite`, FTS5 columns `mine` (weight 3) and `other` (redacted); ANDs words, falls back to OR, then substring.
- **Compaction transcripts:** `index/episodes.sqlite`, first 60,000 characters plus summary, all in `other` (no 3x).
- **Summary-tree notes:** not searched; a manifest of at most 24 lines goes in the prompt and the model opens a note with `read_file` (budget: 2 notes and 1 exact lookup per question).
- **Transcripts word for word:** `grep_search`/`read_file`, no ranking.
- **`me/`, workspace and chat notes, pins:** loaded whole into the system message (up to 12% of the window).

No embeddings or reranker anywhere; `docs/plans/gpu-offload.md` records "SQLite FTS5 first, no embeddings" and left room for "a tiny CPU embedding model ... only if FTS recall is measured as poor". Its one synthetic miss: "supplier" asked, "supplies" written (porter stems them differently).

Stale copy to fix in slice 2: `gpu-offload.md` says the file index is `search.sqlite`; code uses `notebook.sqlite` and `episodes.sqlite`.

## 2. What is measured today, and is FTS5 the bottleneck?

Measured: end-to-end harness (`store/tests/evals/memory_eval.py`, arms A0, A1, A2, long chat; 3 seeds x 3 repeats, Qwen3.5-9B, 16k window; report `docs/evals/memory-baseline-2026-12-09-long.md`). A0 49%, A1 (facts pinned) 88%, A2 55%: when the fact is in front of the model it answers. Median tool calls is 0; notebook_search ran on about 4% of questions (grep_search 178, read_file 40, notebook_search 34 over 837 answers). Tool facts were mostly wrong (look-alike code), not unknown. A3 was not run (C-174). Dense vectors are known weaker than words on exact codes like `E-4471` (to confirm on our exact-token subset).

Not measured: whether a search returns the gold page (recall@k; traces keep no results); `search_chats` in the harness is a substring stub, not FTS5; any public dataset (C-163).

**No evidence FTS5 is the bottleneck.** A better search helps only on the ~4% of questions where the model searches. The end-to-end harness cannot see a retrieval change, hence the retrieval-only benchmark.

## 3. Experiment design, in order

### 3a. A3 baseline on the long harness (C-174)
`--window 16384 --arms A0,A2,A3`, seeds 20261209 to 20261211 x 3 repeats, Qwen3.5-9B Q4_K_M, thinking off. A0 and A2 rerun on today's `main`. Saved 2026-12-09 summaries are **copied** in (pins stage 1); only the 36 node calls are made. First (slice 1) record `search_hit` per search trace (whether the result held the gold message). Report medians with min-max and paired A3 minus A2, judged against the +20-point bar from memory-v2.

### 3b. Retrieval-only benchmark (no chat model)
New script `store/tests/retrieval_eval.py` plus `store/tests/retbench/`, not part of pytest, with an offline test on a tiny invented fixture. Each question: corpus (one chat), query, gold ids. **Primary: recall@8** (what notebook and episode search return). Secondary: MRR@8, recall@20 (reranker pool), query latency p50/p95, indexing time per document, on CPU.

| Set | What | Licence | Use |
|---|---|---|---|
| LongMemEval-S (cleaned) | 500 questions, haystack of about 50 sessions each; 277 MB | MIT | **primary public set**; corpus = the question's haystack; abstention questions left out of recall |
| LoCoMo (`locomo10.json`) | 10 long conversations, QA with evidence ids; 2.8 MB | **CC BY-NC 4.0** | secondary; aggregate numbers only, never redistributed |
| Our planted set | `world_long.py` worlds for 3 seeds, indexed as the store does; item questions plus one hand-written paraphrase each | ours | our real document shape, look-alike distractors, and an **exact-token subset** (codes, file names, numbers) |

Datasets live outside the repo, never committed, credited in `THIRD_PARTY_NOTICES.md` when used. Cost control: embedding ~115k tokens per LongMemEval question is too much for one CPU night, so slice 3 measures CPU throughput on 1,000 turns, then **pins a subset**: 120 questions stratified by type, seed 20261217, ids in a committed file, sized for under 4 h of embedding. Embeddings are cached on disk by (model, sha256 of text).

### 3c. Arms
- **R0:** today's exact FTS5 path through the real store functions.
- **R1:** dense only: cosine top-k over chunks (max 256 tokens, 32 overlap; a document scores its best chunk).
- **R2:** hybrid: reciprocal rank fusion of R0 top-50 and R1 top-50, `k=60`, equal weights, fixed in advance (tuning only on a held-out dev split).
- **R3:** R2 top-30 reranked by a cross-encoder, top 8.
- **R4:** R0 top-30 plus reranker, no vectors (simplest change if it wins).

Models (at most 2 embedders x 2 rerankers; licences from model cards, 2026-12-17): embedders bge-small-en-v1.5 Q8_0 (MIT, 37 MB, 384 dims) and nomic-embed-text-v1.5 Q8_0 (Apache-2.0, 146 MB, 768 dims); rerankers jina-reranker-v1-tiny-en Q8_0 (Apache-2.0, 37 MB) and bge-reranker-v2-m3 Q4_K_M (Apache-2.0, 438 MB, dropped if it misses the CPU latency bar). Not used: EmbeddingGemma-300m (gated terms); Qwen3-Embedding/Reranker 0.6B (639 MB, probably too slow on CPU; only if small ones pass).

### 3d. What "better" means (fixed before any run)
An arm **beats R0** only if all hold:
1. recall@8 is at least **+5 points** over R0 on **both** the LongMemEval subset and the planted set, and the 95% paired-bootstrap interval (10,000 resamples, seed 20261217) is entirely above 0.
2. On the exact-token subset, recall@8 drops by at most 2 points.
3. CPU query latency at the owner's largest chat size: p95 <= 250 ms without a reranker, <= 1,000 ms with one.
4. Background indexing averages <= 50 ms per message on CPU.

If several pass, take the simplest (R4, then R2, then R3). No metric, subset or k picked after seeing results; all arms reported. Retrieval has no sampling: each arm runs twice with fixed threads and batch size and rankings must be identical (a mismatch is investigated first). Planted set: each seed reported separately.

### 3e. Taking the winner end to end
Only if an arm passes 3d: build it behind an off-by-default preference (slice 5); run as arm A3 plus Rx against A3 (3 seeds x 3 repeats, same saved summaries, paired). Adopt only if median paired difference >= +3 points, at least 7 of 9 runs not worse, and `search_hit` up. Expected now: a small end-to-end change, because the model rarely searches (owner question 5).

## 4. Constraints

- **Store is standard library only** (`dependencies = []`): no new Python package. Embeddings and reranking come from **llama-server** (`--embedding`, `--pooling`, `--rerank`), client is `urllib`.
- **Vectors:** brute-force cosine in plain Python at 384 dims: 12 ms for 2,000 vectors, 125 ms for 20,000 (2026-12-17). Start with plain tables `vec_chunks(conv, key, chunk, blob)` beside the FTS file under `index/` (derived, rebuilt like FTS rows). Workspace-wide `search_chats` grows linearly (~600 ms at 100,000 chunks), so slice 5 measures real size first. sqlite-vec only if brute force misses the bar (check the packaged interpreter first). int8 cuts size 4x.
- **CPU, not GPU (C-113):** the summary model took 150 s on CPU vs 14 s on GPU per page. Every embedder and reranker runs `-ngl 0` on a free port via an on-demand server, never 8123 or 8124. Slice 3 measures tokens/s first; a model that misses the bar is dropped, not moved to the GPU.
- **Indexing:** embedding in the background after a message is stored, never on the send path, in its own lane (the small summary lane stays free). Backfill is a night job.
- **Privacy rule: a vector index holds exactly the text of the FTS index beside it, never more** (same redacted text, same `index/` folder with private modes, deleted with the chat). A private chat gets no vectors. Models run on this Mac.
- **Licences:** credit in `THIRD_PARTY_NOTICES.md` only if a model ever ships.

## 5. Cost, time, machine

1. A3 run: GPU, about 20 to 40 min of nodes plus about 2 h of answers; **night run, needs the owner's go**.
2. R0 on all sets: CPU, under 10 min.
3. Throughput probe: CPU, under 30 min, daytime with `nice`.
4. Embedding cache for the pinned subset then R1 to R4: CPU, under 4 h; **night run, needs go**.
5. End-to-end A3 plus Rx (only if a winner): GPU, about 1.5 h; **night run, needs go**.
6. Downloads: about 0.3 GB data, about 0.66 GB models, outside the repo.

Owner's Mac (48 GB, 18 cores), one model at a time on the GPU. The running app, data folder and ports are never touched; the work folder is refused inside the live data folder.

## 6. Slices

1. **Harness: `search_hit` per search call, then the A3 night run and `docs/evals/memory-a3-<date>.md`.** LOW. Done when an offline test with the scripted fake model asserts `search_hit` true/false correctly and the report has A0, A2, A3 medians, spread and paired differences.
2. **Retrieval bench with R0 only:** loaders, planted-set builder, scoring, bootstrap, pinned subset ids; fix the stale `search.sqlite` line. LOW. Done on an invented fixture with exact recall@8 and MRR, byte-identical reruns.
3. **Local model client (`-ngl 0`), embedding cache, arms R1 to R4, latency and throughput probe.** LOW. Done with a fake HTTP server giving exact rankings; cache makes no second call; no new `pyproject.toml` entry.
4. **Night run and `docs/evals/retrieval-compare-<date>.md`, with other-harness adapters (section 7).** LOW. Report gives every arm on every set and pass/fail against 3d.
5. **Only if an arm passes:** vector table, background embedding, hybrid behind an off preference, then end-to-end A3 plus Rx. MEDIUM. Vectors written only for text already in FTS (no private tool result); deleting a chat removes its vectors; rebuild idempotent; preference off gives byte-identical R0.

**If no arm passes:** keep FTS5, merge slices 1 to 4 (benchmark stays as a regression check), record numbers, close C-434. Word-level fixes (stemming/vocabulary fallback for "supplier"/"supplies") get their own board line.

## 7. Other harnesses

Verified from source: **opencode** (FTS5 over session titles and messages incl. compaction, bm25 weights `(3.0, 2.0, 1.5, 1.0)`, no embeddings; commit 73572288), **pi** (FTS5 `message_search`, bm25 for tool search, no embeddings; commit b9aae3596), **codex** (no index; a model extracts `raw_memory` and `rollout_summary` per session; memory `search` is substring match; commit 8e5955e). Letta, mem0, Zep/Graphiti, Continue, Aider, Claude Code: **not verified from source**; clone before quoting. None of the three verified uses embeddings.

Fair comparison in two layers: (1) **retrieval layer (slice 4, cheap):** adapters re-implement each harness's ranking (opencode FTS5 weights and query building, pi default bm25, codex substring) on our corpus and k, scored by recall@8, citing source lines; (2) **end to end (later, owner's go):** same local model, LongMemEval-S subset scored by code; a judge model never counts alone. Costly and less fair; not part of C-434's decision.

## 8. Open questions for the owner

1. **LoCoMo is non-commercial:** internal measurement only, never committed, aggregate numbers only? *Recommended: yes.*
2. **Two night runs** (slice 1 about 2.5 h GPU; slice 4 at most 4 h CPU): OK to leave your chat model loaded during slice 1? *Recommended: yes.*
3. **CPU only (C-113), even if it rules out the 438 MB reranker?** *Recommended: yes.*
4. **Is the pass bar right?** *Recommended: yes, fixed before any run.*
5. **Hybrid passes retrieval but end to end shows no gain?** *Recommended: do not ship; "get the model to search, or put facts in front of it" is the bigger lever (A1 pins gave +39 points).*

## 9. Decisions and setup state (2026-12-17, after the owner's review)

- **Main public set: LongMemEval-S.** LoCoMo secondary; RULER-style needle tests dropped (they measure long context, not memory). MemoryAgentBench and LongMemEval-V2 after first results.
- **Run order changes:** first LongMemEval on the **current architecture** (R0) for a baseline, so slice 2 runs **before** slice 1.
- **Built inside Margin first, extracted later** behind one narrow interface ("given a corpus and a question, return ranked pieces").
- **Data stays out of git** (outside every repo, in `.gitignore`); repo holds code, scripts, pinned ids, result tables.
- **The owner reviews every step;** setup is step by step, no agents.

Questions 1 to 5 are **not yet answered**; recommendations stand as proposals.

Downloaded (MIT per the dataset card): `longmemeval_s_cleaned.json` (277,383,467 bytes, sha256 `d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442`), `longmemeval_oracle.json` (15,388,478 bytes, sha256 `821a2034d219ab45846873dd14c14f12cfe7776e73527a483f9dac095d38620c`).

S file (measured): 500 questions, 38 to 62 sessions each (median 48), median 491 turns, 30 abstention (`_abs`). Types: multi-session 133, temporal-reasoning 133, knowledge-update 78, single-session-user 70, single-session-assistant 56, single-session-preference 30. Evidence sessions: 1 for 176, 2 for 250, 3 to 6 for 74. Every question lists at least one evidence session, so session-level recall is defined for all 500. Whether to score abstention questions in recall is open (3b leaves them out).
