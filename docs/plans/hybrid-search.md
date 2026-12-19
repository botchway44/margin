# Hybrid search in the store: FTS5 plus a small dense model (C-445)

Status: plan, nothing built. Board line C-445. Follows C-434 (`docs/plans/memory-search-compare.md`). The evidence is in the private benchmark repository `margin-memory-bench` (`docs/results/retrieval-compare-2026-12-17/README.md`, and the hybrid proxy arm in `src/margin_bench/e2e/{hybrid,dense,rerank,storeread,proxy}.py`).

Owner, 2026-12-18: "the goal is we are going to go with FTS5 plus the small dense model because of the performance we saw ... we benchmark both granularities on Margin and see"; "I want us to test hybrid search as part of the benchmark".

## 0. Headline

Add a **meaning-based second list** next to the FTS5 word search, and **fuse the two with reciprocal rank fusion (RRF, k = 60, first 50 of each, equal weights)**, exactly as the benchmark did. Only two replies change their order: the notebook page search and the message search the model's `search_chats` tool uses. Their JSON shape stays the same.

- **Model:** bge-small-en-v1.5, Q8_0 GGUF, 36,806,944 bytes, MIT, 384 dimensions. It runs in its own `llama-server --embedding -ngl 0` (CPU only, the GPU stays with the chat model), started on demand and stopped when idle, like the summary model.
- **Storage:** stdlib only, in the two SQLite files that already hold the FTS5 rows. Each vector is an `array('f')` BLOB. Ranking is brute-force cosine in Python. When the scope holds more than 5,000 vectors, a 384-bit sign code (Python `int.bit_count`) picks the 1,000 nearest, and only those get the exact cosine.
- **What gets embedded:** only text that is already in the FTS5 index, written by a background step after the FTS row is written. A private tool's result is never embedded, and neither is a chat on the private list.
- **Failure:** if the model is missing, fails to start, or is slow, the search answers with FTS5 alone and writes one log line. A search never fails because of the dense side.
- **Benchmark switch:** `MARGIN_SEARCH=fts|hybrid` (environment, read by the store at start). With it, the benchmark's `hybrid` arm can use the real product instead of the proxy, and the report can compare proxy with product.

An honest note: the C-434 pass bar (+5 points recall_any on two sets) was **not** met. recall_any rose +1.9 on S and +1.0 on M (the M gain is not significant). The case for shipping is recall_all (+6.2 and +4.8) and ndcg (+3.7 and +2.6), with both intervals above zero. The owner chose to ship on that basis (quote above). This plan does not reopen the decision. It makes sure the end-to-end run can still show it was wrong (section 4).

## 1. Where Margin searches today, and at what unit

| Route (who calls it) | Code | Unit | Index | Ranking |
|---|---|---|---|---|
| `GET /api/notebook?conv=&what=search&q=` (`notebook_search` tool, margin-cli) | `notebook_routes.py:54-58` → `Notebook.search` `notebook.py:247-269` → `FileIndex.search` `fts_files.py:65-83` | one notebook **page** (one turn) of ONE chat, top 8 (`notebook_rank.TOP`, `notebook_rank.py:20`) | `index/notebook.sqlite`, table `parts(mine, other, conv, key)`, filled from the redacted log (`notebook.py:155-157`, `_page_parts` `:169-174`) | bm25, `mine` weighted 3x; all words, then any word; then a substring fallback with score 0.0 (`notebook.py:261-269`) |
| same reply, field `episodes` | `episodes.py:132-141` | one compaction **episode** transcript | `index/episodes.sqlite` (same `FileIndex`) | bm25 |
| `GET /api/search/messages?q=&scope=&conv=&from=&to=&limit=` (`search_chats` tool: `ui/.../search-chats.service.ts:107-125`, margin-cli) | `server.py:1005-1031` → `Store.search_messages` `db.py:185-190` → `fts.search` `fts.py:158-191` | one chat **message** (or a chat name, `kind='chat'`) across the scope: the asking chat's workspace (`server.py:1023-1028`) or a conv list; page size `limit` (default 20), keyset cursor | `docs_fts` in `chats.db`, kept by triggers (`fts.py:49-67`): user and assistant text only, never tool output or arguments, never synthetic (`fts.py:30-31`), first 20,000 characters (`fts.py:24`) | bm25, user rows 3x (`fts.py:112-114`) |
| same route with `group=chat` (the search dialog, `conversation-search.service.ts:79`) | `fts_chats.py:17-54` | one row per **chat** (its best message) | `docs_fts` | bm25, MIN per chat |
| chat list search box | `fts.chats_matching` `fts.py:194-199` | chat ids | `docs_fts` | none (filter) |

**The seams for fusion** (the same two replies the proxy rewrites, `rerank.py:55-62`):

1. `notebook_routes.read`, `what == "search"`: after `notebook.search(conv, words)` returns `found`, the fused list replaces `found`. `episodes` is passed through unchanged, as the proxy does.
2. `server._search_messages`: only when `group == "message"` and there is no `cursor`. The fused list replaces `items`; `nextCursor` becomes null and `hasMore` false, as in the proxy (`rerank.py:143`). The in-app tool never sends a cursor (`search-chats.service.ts:114`). `group=chat`, a later page (`cursor`) and `chats_matching` stay pure FTS5 in this plan.

The fusion code goes in new modules. `server.py` (1,904 lines) and `notebook.py` get only the call.

## 2. The design

### 2.1 Vector tables (stdlib only)

| File | New table | Key | Removed when |
|---|---|---|---|
| `chats.db` | `msg_vecs(mid TEXT, piece INT, conv TEXT, ts REAL, textsha TEXT, vec BLOB, code BLOB, PRIMARY KEY(mid, piece))` and a queue `vec_todo(mid TEXT PRIMARY KEY)` | message id | a trigger on `docs` delete, added beside `docs_fts_delete` (`fts.py:62-66`): `DELETE FROM msg_vecs WHERE mid=old.id`. Deleting a chat deletes its messages, so its vectors go with them, in the same transaction. |
| `index/notebook.sqlite` | `part_vecs(rid INT, piece INT, textsha TEXT, vec BLOB, code BLOB, PRIMARY KEY(rid, piece))` and `part_todo(rid INT PRIMARY KEY)` | `part_rows.rid` (conv, page) | in `FileIndex.put` and `FileIndex.rebuild` (`fts_files.py:44-63`), inside the same transaction that deletes the `parts` row |
| both | `vec_meta(key, value)`: model key, model file sha256, dimension, query prefix, piece size, store format | — | a mismatch at start empties the vector tables and queues every row again (2.6) |

- `vec` is `array('f', normalised vector).tobytes()`: 1,536 bytes for 384 floats. `code` is the 48-byte sign code (one bit per dimension).
- A text longer than 900 characters is cut at spaces into pieces of at most 900 (`dense.pieces`, `dense.py:42-56`; bge-small `chunk_chars=900`, `retrieval/models.py:30`). A document scores its best piece, as in the proxy (`dense.py:115`).
- Queries add the prefix `"Represent this sentence for searching relevant passages: "`; documents get none (`retrieval/models.py:30`, `arms_dense.py:94-98`). Vectors are L2-normalised, so the dot product is the cosine (`arms_dense.py:50-55`).

**Measured cost of brute force** (this Mac, Python 3.12.9, 384-dim `array('f')`, `sum(map(mul))`, while other work ran):

| Vectors in scope | Exact cosine | Sign-code Hamming + top 1,000 |
|---|---|---|
| 2,000 | 20 ms (C-434 measured 12 ms) | — |
| 20,000 | 180 to 206 ms (C-434: 125 ms) | — |
| 100,000 | 916 to 937 ms | 8 ms, plus about 10 ms to rescore 1,000 exactly |

How big a scope gets: the notebook route ranks the pages of **one chat** (hundreds of pages, a few thousand pieces at most), so exact ranking is fine there. The message route ranks **every message of the workspace**. I could not measure the owner's real store (`~/.margin` is off limits here). A rough guide: LongMemEval-M, about 1.5M tokens or 6M characters per question, is about 7,000 pieces. A heavy year of real use could reach 50,000 to 100,000 pieces in one workspace. So:

- **Exact below 5,000 vectors in scope** (about 30 to 50 ms, below FTS5's 39 ms p50 on M plus the query embed of 6 to 7 ms).
- **Above that, sign-code prefilter then exact rescore of the best 1,000.** This is approximate and **not benchmarked**. Slice S6 runs the retrieval benchmark on M with the prefilter forced on, to measure what it loses. If the loss is real, the fallback without a new dependency is a coarse cluster index (k-means centroids built by the backfill, scan the nearest clusters). That is also pure Python, more code, and also approximate.
- The sign codes, ids, conv and ts of a workspace stay in memory once loaded (about 100 bytes a vector, so 100,000 vectors is about 10 MB). Full vectors are read from SQLite only for the rescore.

**Disk:** about 1.7 KB per piece with the row overhead. 100,000 pieces is about 170 MB. Pages are the risk, because a page holds thinking and tool output (2.3). If disk turns out to matter, storing int8 vectors with one scale each is four times smaller and still stdlib (`array('b')`). That is not planned now.

### 2.2 When vectors are made

- **Messages:** the existing `docs` INSERT/UPDATE triggers (`fts.py:51-61`) also write `INSERT OR IGNORE INTO vec_todo(mid)`, **with the same `_MESSAGE_OK` condition**. So a message is queued only if FTS5 indexes it. The worker reads the text back from `docs_fts.content` (the exact indexed text, already cut to 20,000 characters), never from `docs.data`. That makes "embed only what FTS5 holds" true by construction.
- **Pages:** `FileIndex.put` and `rebuild` add the rid to `part_todo` and drop that rid's old vectors. The worker embeds from the `parts` row (already redacted by `privacy.py` before `put`, `fts_files.py:6`).
- **Worker:** one background thread in the store. It drains new rows first (a turn is a few pieces: under 0.1 s at the measured 170 passages/s), and old rows (backfill) only while the chat model is idle (the `model_idle` check the summarizer already uses, `server.py:1045`), in batches of 64, oldest last. It skips a row whose `textsha` is unchanged. Backfilling 100,000 pieces takes about 10 minutes of CPU at 170/s.
- **Query:** a query embeds its words once (LRU cache by text, 256 entries). Any rows in scope still queued are simply absent from the dense list. The fused result is then FTS5 plus whatever is embedded, never an error.

### 2.3 Which text, exactly

| Unit | Text embedded | Same as FTS5? | Same as the proxy? |
|---|---|---|---|
| message | `docs_fts.content` | yes, identical | yes for fixtures under 20,000 characters: the proxy reads `content` (`storeread.py:81-92`) with the same filter (`storeread.py:32-35`) |
| page | **open question Q3.** Proxy today: the whole page markdown from `what=page` (`storeread.py:67-79`), including headings, thinking and tool calls, cut at 60,000 characters (`notebook.py:236-245`). My recommendation: the person's words plus the answers (`mine` plus the answer text of `other`), no thinking, no tool traffic. | subset of the FTS5 text: allowed | only if the proxy is changed to the same text before the end-to-end run (S6) |

Why the recommendation: thinking and tool output could multiply page pieces by 10 or more. The retrieval benchmark's dense side saw user turns only. And adding assistant text to FTS5 hurt recall_all by 7.2 (README result 5; that was tested on FTS5 only).

### 2.4 The model and its process

- **File:** `bge-small-en-v1.5-q8_0.gguf` from Hugging Face `CompendiumLabs/bge-small-en-v1.5-gguf`, sha256 `ec38e8da142596baa913124ae50550de284b6916bf59577ef2f0cb9660c2f514`. The bytes and sha are as on disk in `~/margin-bench-data/models/`. S5 re-reads them from the Hugging Face tree API, as `model_catalog.json` requires. Licence MIT (model card). It goes in `THIRD_PARTY_NOTICES.md`.
- **Delivery (Q2):** a new catalog entry with `role: "embedding"` in `model_catalog.json`, fetched by the existing `DownloadManager` (sha256 checked before the final name, `downloads_api.py:5`) after the summary model, into `models-embedding/`. `run.sh` passes `--embedding-model` the way it passes `--summary-model` (`run.sh:155-157, 246`). The alternative is bundling 37 MB in the app.
- **Process:** an `OnDemandServer` (`ondemand.py:90-130`) with `extra_args = ("--embedding", "-ngl", "0", "-t", "4", "-c", "8192", "-b", "4096", "-ub", "4096", "--no-webui")`, the benchmark's settings (`e2e/hybrid.py:41-44`). It binds 127.0.0.1 on a free port, registers the port with `LocalAccess` like the summary server (`server.py:1748-1755`, so the shell and the browsers are refused it), keeps a pid file, and sweeps an orphan. It has its own log, `embedding-model.log`. Idle stop is 600 s: it is small, and a cold start on the first search costs time. Its RAM use is **not measured**; S2 measures it.
- **New store arguments:** `--embedding-model <gguf>`, `--embedding-url <url>` (an already-running server: used by tests, the bench fake and the parity test), `--embedding-idle`.
- **Failure:** model file missing, start timeout, a non-200, or a query embed slower than 2 s all mean FTS5 alone for this request, plus one log line: `chatstore: hybrid search off for this query (<reason>); words only`. The line is rate-limited to once a minute per reason. The worker backs off (1, 5, then 30 minutes) and leaves the queue intact. Nothing is shown as an error to the person.

### 2.5 Privacy

- Nothing leaves the Mac: loopback only, no network fetch except the one-time checksummed model download.
- **A private tool's result is never embedded.** Messages: tool rows are not in `docs_fts` (`fts.py:30`), so they are never queued. Pages: `parts` holds the redacted text (`notebook.py:138`). When the person turns the private-tool rule off (`KEEP_MAIL_PREF`, `notebook.py:39`), FTS5 holds that text and the vectors follow FTS5: same rule, no new exception.
- **A chat on the private list (`Margin.notebookPrivateChats`, `notebook.py:41`) is never embedded.** Its pages are already empty. Its **messages are in `docs_fts` today**, because the triggers ignore that preference. The worker checks the list before embedding a message. Adding a chat to the list deletes its message vectors (prefs change hook). Whether word search should also leave those messages out is Q5, because it is a behaviour change outside this plan.
- Episodes are not embedded in this plan. The proxy did not re-rank them either.

### 2.6 Deletion, rebuild, version

- Deleting a message or a chat (`server.py:809-815` → `db.py:299-303`) removes its message vectors through the trigger. **Found while planning, to verify in S3:** deleting a chat does not seem to remove its `notebook.sqlite` / `episodes.sqlite` rows (no forget path in `fts_files.py`). S3 adds `FileIndex.forget(conv)` (parts, part_rows, stamps and vectors) and calls it from the conversations delete. This fixes the old leak too.
- Rebuild is idempotent: a row's vectors are replaced only when its `textsha` changed, and `FileIndex.rebuild` re-queues exactly the chat's rows. Running it twice gives byte-identical tables (tested).
- `vec_meta` stamp = model key + model sha256 + dimension + prefix + piece size + format version. Any change at start empties the vectors and re-queues everything (backfill). A model change therefore re-embeds, and old vectors are never mixed with new ones.

### 2.7 The setting

- Pref `Margin.hybridSearch` = `"1"` / `"0"`, saved by the existing settings autosave. It is shown in Settings, Memory as "Search by meaning too (small local model, CPU)" with a status line: "On", "Off", "Model not downloaded: words only", or "Indexing old chats: 4,120 of 9,800".
- `MARGIN_SEARCH=fts|hybrid` overrides the pref at start (for the benchmark and for tests).
- Off means: no model process, no worker, and replies **byte-identical** to today (tested). Vectors already made are kept; a "Remove the meaning index" action deletes them.
- **Default (Q1):** off until S6 passes, then on.

## 3. The fusion

- One function, ported line for line from `rerank.fuse` (`rerank.py:34-42`): RRF k = 60, depth 50, equal weights, ties to the first key in the tie order, FTS5 hits past depth 50 continue as 1/(k + rank). The constants come from `arms_dense.py:23-24`. The store gets its own copy, because the store has no dependencies (`store/pyproject.toml: dependencies = []`). The parity test (below) keeps the copies equal.
- **Notebook route:** the FTS5 list is the store's own `found` (top 8, including the substring fallback). The dense list is every embedded page of that chat, best first. Fused top 8 → `{page, score, snippet}`. A dense-only page gets a one-line 160-character snippet cut from its text (`rerank.py:29-31, 99`). `score` becomes the fused score rounded to 6 digits (`rerank.py:26`).
- **Message route:** the FTS5 list is the reply's `items` (`limit` hits, any `kind`). The dense list is the embedded messages of the same scope (workspace or conv list) within `from`/`to`. Fused top `limit`. A dense-only message gets `{id, convId, kind: "message", role, timestamp, snippet, score}` (`rerank.py:136-142`).
- **The shapes do not change** for the UI, the CLI or the tools: same keys, same types; only the order and `score` change. The `search_chats` tool output (`search-chats.service.ts:95-100`) reads only `convId, id, kind, score`.
- **A known gap that the parity rule keeps on purpose:** the e2e proxy fuses with the store's top 8 / top `limit` FTS5 hits, not the top 50 the retrieval benchmark used. The product does the same, so product equals proxy. A deeper FTS5 list (50) would be a separate, measured change after S6.

**Granularity.** The retrieval benchmark scored **sessions**. Margin ranks **pages** and **messages**. The product behaviour is validated at that granularity by the end-to-end benchmark through margin-cli (the `hybrid` arm), not by the session numbers. The rule: **the product's fused order must equal the proxy's fused order** on the same store and the same embeddings (S6 parity test).

## 4. How the benchmark tests it

- `margin-cli stack` inherits the bench's environment (`e2e/cli.py:73-78, 102-110`). So:
  - `margin` arm: `MARGIN_SEARCH=fts`
  - `hybrid` arm (proxy, today): `MARGIN_SEARCH=fts` plus the proxy
  - new `hybrid-product` arm: `MARGIN_SEARCH=hybrid` plus `--embedding-url` set to the bench's own CPU embedding server (`e2e/hybrid.py:47-59`) or `--embedding-model`, and no proxy
- `index_store()` becomes "wait until the store's queue is empty", read from a small read-only status route (`GET /api/search/index` → `{on, model, queued, embedded}`; it also feeds the settings status line, so it is not test-only).
- **Parity test (bench repo, offline):** a fake embedding llama-server (extend `e2e/fake_llama.py` with `/v1/embeddings`, deterministic vectors from a word hash) serves both sides. Two throwaway stores are seeded with the same fixture chats (messages, pages, a chat name, a private tool result, a private chat, a deleted chat). Store A runs FTS-only behind the proxy; store B runs `MARGIN_SEARCH=hybrid` with no proxy. For 30 fixed queries on both routes (scope, conv list, from/to, limit, empty result, substring fallback), the test asserts the same keys in the same order and equal scores. It must turn red when one fusion constant is changed (mutation check).
- **Report:** `margin` vs `hybrid` (proxy) vs `hybrid-product`, paired per question as in C-434. Product and proxy should agree within run noise. Any disagreement larger than that is a bug to explain before Q1 flips the default.
- **Prefilter check:** the retrieval benchmark on M with the sign-code prefilter forced on, vs exact.

## 5. Slices

| # | What | Risk | Tests (offline, deterministic) | Effort |
|---|---|---|---|---|
| S1 | `vectors.py` (tables, put, delete, rank exact plus prefilter), `hybrid_fuse.py` (the port of `fuse`), `embedder.py` protocol plus a fake embedder with fixed vectors. Not wired. | MEDIUM | fuse: the bench's hand-worked numbers; rank: exact equals brute force; prefilter returns the exact top-k when k is 1,000 or more; BLOB round-trip | 1 day |
| S2 | the embedding process: `OnDemandServer` with embedding args, `--embedding-model/url/idle`, `MARGIN_SEARCH`, fallback plus log line, `LocalAccess` port | MEDIUM-HIGH (new model process) | a fake llama-server (stdlib HTTP) that answers, fails, hangs and is missing: the search always answers from FTS5 and logs once; no process when off; orphan sweep; RAM measured once on the real model (reported, not a test) | 1 day |
| S3 | indexing: triggers plus queue, page queue in `FileIndex`, worker (new first, backfill when idle), version stamp, private list, `FileIndex.forget`, status route | HIGH (background job, privacy) | private tool result never in any vector table; private chat never embedded, and its vectors are removed when listed; delete removes vectors (message, chat, page); rebuild twice gives identical tables; model sha change re-embeds everything; off gives byte-identical replies (golden replies) | 2 days |
| S4 | wiring both seams, dense-only snippets, shapes unchanged | MEDIUM | reply-shape tests on both routes; cursor, `group=chat` and off stay FTS5 byte for byte; slow embed (more than 2 s) answers FTS5 | 0.5 day |
| S5 | catalog entry, download, `run.sh`, Settings toggle plus status, notices | MEDIUM (download) | catalog checksum test (existing pattern), settings autosave unit test, one desktop e2e for the toggle | 1 day |
| S6 | bench repo: fake embedding endpoint, parity test, `hybrid-product` arm, prefilter run, the end-to-end report | MEDIUM (private repo, no Margin CI) | the parity test with its mutation check; then a real run (owner's go: hours of CPU and GPU) | 1.5 days plus the run |

Order: S1 → S2 → S3 → S4 (one store PR, or two: S1+S2, then S3+S4) → S6 parity → S5 → S6 real run → Q1.

**Needs the owner's go:** answers to Q1 to Q5; the real end-to-end run (machine time); flipping the default; any later move to approximate clusters or int8 vectors.

**PR cost:** anything under `store/**` starts the macOS `store-tests.yml` job (about 35 minutes of 10x-billed minutes, `store-tests.yml:1-26`). So: run the store pytest locally before pushing, bundle S1 to S4 into at most two PRs, push fewer and bigger commits, and never re-run CI to check. S5 touches `store/src/chatstore/model_catalog.json`, so it starts the job too; fold it into the second store PR if it is ready. S6 is in the bench repo and costs no Margin CI.

## 6. Open questions (each with my recommendation)

1. **Default on or off?** Recommended: off behind the setting until the S6 parity test passes and the `hybrid-product` arm is no worse than `margin` end to end. Then on for everyone who has the model.
2. **Download or bundle the 37 MB model?** Recommended: download it as a third first-run item through the existing checksummed queue. It is small and it reuses tested code. Bundle it later only if first-run friction shows up.
3. **Which page text is embedded?** Recommended: the person's words plus the answers (no thinking, no tool traffic). The proxy is changed to the same text before the end-to-end run, so the benchmark measures what ships. The alternative, the whole page, is what the proxy does today, and it is far more vectors.
4. **Is an approximate search acceptable for large workspaces (more than 5,000 vectors in scope)?** Recommended: yes, with the sign-code prefilter plus exact rescore of 1,000, provided the M-split check in S6 shows under 1 point of loss. If it shows more, raise the rescore count before adding cluster code.
5. **Private chats in word search.** `docs_fts` already finds messages from chats on the private list (the triggers ignore the preference). This plan never embeds them. Should word search leave them out too? Recommended: yes, as its own board line (a behaviour change to FTS5, LOW-MEDIUM), not inside C-445.

Uncertain, and checked in the slices: the embedding server's RAM; real vector counts on a long-used store (the S3 status route will show them); the bge-small English-only model on non-English chats (not tested anywhere); exact strings such as error codes and file names (dense is weakest there). FTS5 stays in the fusion, but RRF can still push down an exact word hit: a page ranked first by FTS5 and missing from the dense top 50 scores 1/61, the same as a page ranked first by dense alone. S6 should add a handful of exact-string questions to the fixtures to see how often this happens.
