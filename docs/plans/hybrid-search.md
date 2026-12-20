# Hybrid search in the store: FTS5 plus a small dense model (C-445)

Status: plan, nothing built. Board line C-445. Follows C-434 (`docs/plans/memory-search-compare.md`). Evidence: private repo `margin-memory-bench` (`docs/results/retrieval-compare-2026-12-17/README.md`; proxy arm in `src/margin_bench/e2e/{hybrid,dense,rerank,storeread,proxy}.py`).

Owner, 2026-12-18: "the goal is we are going to go with FTS5 plus the small dense model because of the performance we saw ... we benchmark both granularities on Margin and see"; "I want us to test hybrid search as part of the benchmark".

## 0. Headline

Add a **meaning-based second list** next to FTS5 word search and **fuse the two with reciprocal rank fusion (RRF, k = 60, first 50 of each, equal weights)**, as the benchmark did. Only two replies change order: the notebook page search and the message search used by `search_chats`. JSON shapes stay the same.

- **Model:** bge-small-en-v1.5, Q8_0 GGUF, 36,806,944 bytes, MIT, 384 dimensions, in its own `llama-server --embedding -ngl 0` (CPU only), started on demand and stopped when idle, like the summary model.
- **Storage:** stdlib only, in the two SQLite files that hold the FTS5 rows. Vector = `array('f')` BLOB; brute-force cosine in Python. Above 5,000 vectors in scope, a 384-bit sign code (`int.bit_count`) picks the 1,000 nearest for exact cosine.
- **What is embedded:** only text already in the FTS5 index, by a background step after the FTS row. A private tool's result and a chat on the private list are never embedded.
- **Failure:** model missing, failing or slow means FTS5 alone plus one log line. A search never fails because of the dense side.
- **Benchmark switch:** `MARGIN_SEARCH=fts|hybrid` (read at store start), so the `hybrid` arm can use the real product instead of the proxy.

Honest note: the C-434 pass bar (+5 points recall_any on two sets) was **not** met (+1.9 on S, +1.0 on M, M not significant). The case is recall_all (+6.2, +4.8) and ndcg (+3.7, +2.6), intervals above zero; the owner chose to ship on that basis. This plan does not reopen that; it makes sure the end-to-end run can still show it wrong (4).

## 1. Where Margin searches today, and at what unit

| Route | Unit | Index | Ranking |
|---|---|---|---|
| `GET /api/notebook?conv=&what=search&q=` (`notebook_search`, margin-cli) via `Notebook.search` and `FileIndex.search` | one notebook **page** (turn) of ONE chat, top 8 | `index/notebook.sqlite` `parts(mine, other, conv, key)` from the redacted log | bm25, `mine` 3x; all words, then any word, then substring fallback (score 0.0) |
| same reply, `episodes` | one compaction **episode** | `index/episodes.sqlite` | bm25 |
| `GET /api/search/messages?q=&scope=&conv=&from=&to=&limit=` (`search_chats`) via `fts.search` | one **message** (or chat name) across the asking chat's workspace or a conv list; keyset cursor | `docs_fts` in `chats.db`, kept by triggers: user and assistant text only, never tool output or synthetic, first 20,000 characters | bm25, user rows 3x |
| same route `group=chat` (search dialog) | one row per **chat** | `docs_fts` | bm25, MIN per chat |
| chat list search box | chat ids | `docs_fts` | filter |

**The two fusion seams** (the same two replies the proxy rewrites): (1) `notebook_routes.read`, `what == "search"`: the fused list replaces `found`, `episodes` passes through. (2) `server._search_messages`, only when `group == "message"` and no `cursor`: the fused list replaces `items`, `nextCursor` null, `hasMore` false (the in-app tool never sends a cursor). `group=chat`, later pages and `chats_matching` stay pure FTS5. Fusion code goes in new modules; `server.py` (1,904 lines) and `notebook.py` get only the call.

## 2. The design

### 2.1 Vector tables (stdlib only)

| File | New table | Removed when |
|---|---|---|
| `chats.db` | `msg_vecs(mid, piece, conv, ts, textsha, vec, code, PK(mid, piece))` and queue `vec_todo(mid)` | a trigger on `docs` delete beside `docs_fts_delete` (a chat delete cascades in one transaction) |
| `index/notebook.sqlite` | `part_vecs(rid, piece, textsha, vec, code)` and `part_todo(rid)` | in `FileIndex.put`/`rebuild`, in the same transaction that deletes the `parts` row |
| both | `vec_meta(key, value)`: model key and sha256, dimension, query prefix, piece size, format | a mismatch at start empties the vectors and re-queues everything (2.6) |

`vec` is the L2-normalised vector (1,536 bytes), `code` the 48-byte sign code. Text over 900 characters is cut at spaces into pieces of at most 900; a document scores its best piece. Queries get the prefix `"Represent this sentence for searching relevant passages: "`, documents none.

**Brute-force cost** (this Mac, Python 3.12.9): 2,000 vectors 20 ms; 20,000 about 180 to 206 ms; 100,000 about 920 ms exact, versus 8 ms Hamming plus about 10 ms to rescore 1,000. The notebook route ranks one chat (a few thousand pieces at most): exact. The message route ranks the whole workspace (a heavy year could reach 50,000 to 100,000 pieces; real store not measurable here). So **exact below 5,000 vectors in scope; above that, sign-code prefilter then exact rescore of 1,000** (approximate, **not benchmarked**; S6 runs the retrieval benchmark on M with the prefilter forced on; the pure-Python fallback is a coarse k-means cluster index). Sign codes, ids, conv, ts stay in memory once loaded (about 100 bytes a vector); full vectors are read only for the rescore.

**Disk:** about 1.7 KB per piece, 100,000 pieces about 170 MB; pages are the risk (thinking and tool output, 2.3). int8 vectors would be 4x smaller, not planned.

### 2.2 When vectors are made

- **Messages:** the `docs` INSERT/UPDATE triggers also `INSERT OR IGNORE INTO vec_todo(mid)` **under the same `_MESSAGE_OK` condition**, and the worker reads text from `docs_fts.content` (never `docs.data`), so "embed only what FTS5 holds" is true by construction.
- **Pages:** `FileIndex.put`/`rebuild` queue the rid and drop its old vectors; the worker embeds the (already redacted) `parts` row.
- **Worker:** one background thread; new rows first (under 0.1 s a turn at 170 passages/s), backfill only while the chat model is idle (`model_idle`), batches of 64; skips rows whose `textsha` is unchanged. Backfilling 100,000 pieces is about 10 minutes of CPU.
- **Query:** embeds once (LRU 256); rows still queued are absent from the dense list; the result is FTS5 plus whatever is embedded, never an error.

### 2.3 Which text

| Unit | Text embedded | Same as FTS5? | Same as the proxy? |
|---|---|---|---|
| message | `docs_fts.content` | identical | yes under 20,000 characters |
| page | **open question Q3.** Proxy today: the whole page markdown (headings, thinking, tool calls, cut at 60,000). Recommended: the person's words plus the answers, no thinking or tool traffic | subset: allowed | only if the proxy is changed to the same text before the end-to-end run (S6) |

Why: thinking and tool output could multiply page pieces 10x; the retrieval benchmark's dense side saw user turns only; adding assistant text to FTS5 hurt recall_all by 7.2.

### 2.4 The model and its process

- **File:** `bge-small-en-v1.5-q8_0.gguf` from Hugging Face `CompendiumLabs/bge-small-en-v1.5-gguf`, sha256 `ec38e8da142596baa913124ae50550de284b6916bf59577ef2f0cb9660c2f514` (S5 re-reads it from the HF tree API as `model_catalog.json` requires). MIT; add to `THIRD_PARTY_NOTICES.md`.
- **Delivery (Q2):** a catalog entry `role: "embedding"` fetched by `DownloadManager` (checksum before final name) after the summary model into `models-embedding/`; `run.sh` passes `--embedding-model` like `--summary-model`. Alternative: bundle 37 MB.
- **Process:** `OnDemandServer` with `--embedding -ngl 0 -t 4 -c 8192 -b 4096 -ub 4096 --no-webui` (the benchmark's settings), 127.0.0.1 on a free port registered with `LocalAccess` like the summary server (shell and browsers refused), pid file, orphan sweep, own log `embedding-model.log`, idle stop 600 s. RAM **not measured** (S2 measures). New store args `--embedding-model`, `--embedding-url` (an already-running server: tests, bench fake, parity test), `--embedding-idle`.
- **Failure:** missing file, start timeout, non-200 or a query embed over 2 s gives FTS5 alone plus `chatstore: hybrid search off for this query (<reason>); words only` (rate-limited to once a minute per reason). The worker backs off 1, 5, 30 minutes, queue intact. Nothing shown to the person.

### 2.5 Privacy

- Loopback only; the one network fetch is the checksummed model download.
- **A private tool's result is never embedded:** tool rows are not in `docs_fts`; pages hold redacted text. If the person turns the private-tool rule off (`KEEP_MAIL_PREF`), FTS5 holds it and vectors follow FTS5: no new exception.
- **A chat on the private list (`Margin.notebookPrivateChats`) is never embedded.** Its pages are empty, but its **messages are in `docs_fts` today** (the triggers ignore the preference). The worker checks the list; adding a chat deletes its message vectors. Whether word search should also drop them is Q5 (a behaviour change outside this plan).
- Episodes are not embedded (the proxy did not re-rank them either).

### 2.6 Deletion, rebuild, version

- Deleting a message or chat removes message vectors via the trigger. **Found while planning, verify in S3:** deleting a chat does not seem to remove its `notebook.sqlite`/`episodes.sqlite` rows; S3 adds `FileIndex.forget(conv)` (parts, part_rows, stamps, vectors) called from the conversation delete, fixing the old leak too.
- Rebuild is idempotent (vectors replaced only when `textsha` changed; `rebuild` re-queues exactly the chat's rows; twice gives byte-identical tables).
- `vec_meta` stamp = model key + sha256 + dimension + prefix + piece size + format. Any change empties and re-queues: old and new vectors are never mixed.

### 2.7 The setting

Pref `Margin.hybridSearch` `"1"`/`"0"` in Settings, Memory: "Search by meaning too (small local model, CPU)" with status "On", "Off", "Model not downloaded: words only", "Indexing old chats: 4,120 of 9,800". `MARGIN_SEARCH` overrides at start. Off means no process, no worker, and replies **byte-identical** to today (tested); existing vectors kept; a "Remove the meaning index" action deletes them. **Default (Q1):** off until S6 passes, then on.

## 3. The fusion

- One function ported line for line from `rerank.fuse`: RRF k = 60, depth 50, equal weights, ties to the first key in tie order, FTS5 hits past 50 continue as 1/(k + rank). The store keeps its own copy (it has no dependencies); a parity test keeps them equal.
- **Notebook:** the FTS5 list is the store's `found` (top 8, including substring fallback); the dense list is every embedded page of that chat; fused top 8 gives `{page, score, snippet}`; a dense-only page gets a 160-character snippet; `score` is the fused score rounded to 6 digits.
- **Message:** FTS5 list is `items` (`limit` hits, any `kind`); dense list is the embedded messages of the same scope within `from`/`to`; fused top `limit`; a dense-only message gets `{id, convId, kind: "message", role, timestamp, snippet, score}`.
- **Shapes do not change** for UI, CLI or tools; only order and `score`.
- **Known gap kept on purpose:** the e2e proxy fuses with the store's top 8 / top `limit` FTS5 hits, not the top 50 the retrieval benchmark used; the product does the same, so product equals proxy. A deeper FTS5 list is a separate measured change after S6.

**Granularity.** The retrieval benchmark scored **sessions**; Margin ranks **pages** and **messages**. The rule: **the product's fused order must equal the proxy's fused order** on the same store and embeddings (S6 parity test); behaviour is validated end to end through margin-cli.

## 4. How the benchmark tests it

- Arms: `margin` (`MARGIN_SEARCH=fts`), `hybrid` (proxy, today), new `hybrid-product` (`MARGIN_SEARCH=hybrid` plus `--embedding-url` to the bench's CPU embedding server, no proxy). `index_store()` waits until the queue is empty, read from `GET /api/search/index` → `{on, model, queued, embedded}` (also feeds the settings status line).
- **Parity test (bench repo, offline):** a fake embedding server (`/v1/embeddings`, word-hash vectors) serves two throwaway stores with the same fixtures (including a private tool result, a private chat, a deleted chat); store A FTS-only behind the proxy, store B hybrid without; 30 queries on both routes assert the same keys, order and scores; red when a fusion constant changes.
- **Report:** the three arms paired per question as in C-434; product and proxy should agree within noise, else a bug before Q1 flips. **Prefilter check:** retrieval benchmark on M, prefilter forced on vs exact.

## 5. Slices

| # | What | Risk | Tests | Effort |
|---|---|---|---|---|
| S1 | `vectors.py` (tables, put, delete, exact and prefilter rank), `hybrid_fuse.py`, `embedder.py` protocol plus fake embedder. Not wired. | MEDIUM | fuse hand-worked numbers; exact equals brute force; prefilter returns exact top-k when k is 1,000 or more; BLOB round trip | 1 day |
| S2 | embedding process: `OnDemandServer`, args, `MARGIN_SEARCH`, fallback and log line, `LocalAccess` port | MEDIUM-HIGH | fake llama-server that answers, fails, hangs, is missing: always FTS5 and logs once; no process when off; orphan sweep; RAM measured once | 1 day |
| S3 | indexing: triggers and queue, page queue, worker, version stamp, private list, `FileIndex.forget`, status route | HIGH (background job, privacy) | private tool result never in a vector table; private chat never embedded and removed when listed; deletes remove vectors; rebuild twice identical; sha change re-embeds; off byte-identical (golden replies) | 2 days |
| S4 | wire both seams, dense-only snippets | MEDIUM | shape tests; cursor, `group=chat`, off stay FTS5 byte for byte; slow embed answers FTS5 | 0.5 day |
| S5 | catalog entry, download, `run.sh`, Settings toggle and status, notices | MEDIUM | catalog checksum test, settings unit test, one desktop e2e | 1 day |
| S6 | bench repo: fake embedding endpoint, parity test, `hybrid-product` arm, prefilter run, report | MEDIUM | parity test with mutation check; then a real run (owner's go) | 1.5 days plus run |

Order: S1, S2, S3, S4 (one store PR, or S1+S2 then S3+S4), S6 parity, S5, S6 real run, Q1. **Needs the owner's go:** Q1 to Q5; the real end-to-end run; flipping the default; any move to clusters or int8.

**PR cost:** anything under `store/**` starts the macOS `store-tests.yml` job (about 35 minutes, 10x billed): run store pytest locally first, bundle S1 to S4 into at most two PRs, never re-run CI to check. S5 touches `model_catalog.json` so fold it into the second store PR. S6 costs no Margin CI.

## 6. Open questions (each with my recommendation)

1. **Default on or off?** Off behind the setting until the S6 parity test passes and `hybrid-product` is no worse than `margin` end to end; then on for everyone with the model.
2. **Download or bundle the 37 MB model?** Download as a third first-run item via the checksummed queue; bundle only if first-run friction shows.
3. **Which page text?** The person's words plus the answers; change the proxy to match before the end-to-end run.
4. **Approximate search above 5,000 vectors?** Yes, sign-code prefilter plus exact rescore of 1,000, if the M check shows under 1 point of loss; else raise the rescore count before adding cluster code.
5. **Private chats in word search.** `docs_fts` already finds their messages; this plan never embeds them. Recommended: leave them out of word search too, as its own board line (LOW-MEDIUM), not inside C-445.

Uncertain, checked in the slices: the embedding server's RAM; real vector counts on a long-used store; bge-small English-only on non-English chats (untested); exact strings such as error codes and file names (dense is weakest). RRF can still push down an exact word hit: a page first in FTS5 and missing from the dense top 50 scores 1/61, the same as first by dense alone. S6 adds a few exact-string questions to see how often.
