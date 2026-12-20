# Plan: take pressure off the GPU (C-113)

Status: partly built. Commits on main name C-113 PRs 2 to 7 (frozen tool list, trim once and deep, one model gate, pre-digested tool text, FTS5 search, summary model GPU option via `MARGIN_SUMMARY_GPU_LAYERS`). Not verified: which of the six approaches are complete. Board line C-113.

Maintainer, 2026-12-08: take pressure off the GPU with all six approaches, "it will improve the way we work a lot". Storage is not a concern if it speeds up reasoning.

## 1. What we measured

Real model: the maintainer's llama-server build (commit c3e91d6), Qwen4-35B-A3B Q4_K_M with the MTP drafter, `run.sh` flags, a throwaway copy on port 8561 at 32k context, same request shape as Margin (principles, notes, workspace block, sources line, the real tool list: 8 server and 34 UI tools). Scripts in `docs/plans/gpu-offload-bench/` so each PR can rerun them.

### 1.1 Sizes

| What | Tokens |
|---|---|
| System message + "hi", no tools | 746 |
| **Tool definitions (42 tools)** | **7,807** |
| Static prefix (system + tools) | 8,553 |
| + Google tools (8 more) | +1,030 |
| One web page tool result (8,000 chars) | 1,504 |
| Scheduled-job request | 856 |

**The Qwen4 template writes the tools first** (after `Reasoning effort is set to <x>.`), so tools are 91% of the static prefix and any tool-list change changes everything after it.

### 1.2 Prefix reuse

| Pair of requests | Tokens in common | New tokens |
|---|---|---|
| Same chat, turn 1 to 2 | 10,112 of 10,514 | 402 |
| Chat A vs B (different pinned facts) | 8,497 | 75 |
| **A connector is added** | **7,770** | **1,821, then the whole chat** |
| **Reasoning effort / thinking switched** | **9** | **everything** |
| Same job next day (`{now}` line) | 486 of 856 | 370 |

### 1.3 Timings (single slot)

| Case | Prompt tokens read | Time |
|---|---|---|
| Turn 1, cold (10.1k) | 10,113 | 11.3 s (about 900 t/s) |
| Turn 2, cache on | 406 | 0.55 s |
| Turn 2, cache off (or `--cache-ram 0` after a title/job request) | 10,515 | 11.2 s |
| 27k chat, cold | 27,316 | 29.5 s |
| 27k chat: oldest tool result stubbed | 17,295 | **19.3 s** |
| 27k chat: 9th of 11 stubbed | 8,770 / 3,655 (`-cms 2048`) | 9.8 s / 4.1 s |

- **Within one chat the cache works** (0.55 s vs 11.2 s), and a title or job request in between does not hurt **only because** llama-server's host prompt cache (`--cache-ram`, default 8192 MiB) keeps the chat's state. `run.sh` relied on that default without saying so.
- **Qwen4 is hybrid** (10 of 40 layers keep a growing cache): it can only rewind to a saved checkpoint, often the conversation start. A middle edit is costly.
- **`fitToContext` triggers exactly that**: each trim re-reads most of the chat (19 s at 27k), and the next trim does it again.
- **The tool list is the most fragile part of the prefix**: Google tools join once an account connects, schedule tool text is built from the connector list, MCP tools arrive as servers connect. Any change after a chat started re-reads the whole chat.

### 1.4 Server settings (10k-token prompt, 350 to 400 token answer)

| Setting | Prompt read | Writing |
|---|---|---|
| Today (`-ub 512`, drafter n-max 3) | 881-925 t/s | 62-64 t/s |
| **`-ub 2048 -b 2048` and drafter n-max 2** | **1,059 t/s (+15%)** | **74 t/s (+19%)** |
| Drafter off | 1,043 t/s | 53 t/s |
| `--n-cpu-moe 40` | 232 t/s (4x slower) | 37 t/s (40% slower) |

Experts on the CPU lose on Apple Silicon (unified memory: no space saved, slower unit). The drafter pays for itself; at n-max 2 it wastes 40% fewer draft tokens. Each setting was measured once or twice (about 5% noise).

## 2. The six approaches

### (1) Stable prompt prefix
Today notes are built in `withLearningNotes` in the order principles, learning notes, workspace, **pinned (per chat)**, connected-sources line; principles and notes are stable. Jobs put `{now}` on line 2, harmless (tools render first, job prompts under 1k tokens).

Design: (a) **freeze the tool list per chat**: snapshot at the first request, sorted by name within each source, changed only when the person changes a tool setting; a later connector or MCP server is added in a new chat. (Built as new-chat-only: nothing refreshes at a compaction; `FrozenToolLists.forget` has no caller; whether a compaction should refresh is decided in [memory-v2](memory-v2.md) section 9.) (b) Volatile text (connector names in the schedule tool) goes to the system message tail. (c) Connected-sources line before pinned facts. (d) Never switch reasoning effort or thinking mid-chat (line 1 of the template); any routing must keep effort fixed per chat. And `fitToContext` trims **once and deep**: stub every old tool result except the newest 2, down to 70% of the limit, in step with compaction.

### (2) Search and memory without the big model
`notebook_search` already ranks with BM25 in code; chat search scanned messages on the UI main thread; the store list search was a `LIKE` on the name; episodes needed several model turns. Design: **SQLite FTS5 first, no embeddings** (`porter unicode61` works in the stdlib SQLite), `docs_fts` filled by triggers, plus FTS over notebook pages and episode transcripts; `search_chats` and `notebook_search` become store routes returning ranked snippets. A tiny CPU embedding model only if FTS recall measures poor on real chats. Win: fewer model turns for "what did we decide about X" (measure turns and tokens on 5 recall questions).

### (3) Code pre-digests what the model reads
`web_fetch` clips at 12,000 chars; Gmail bodies at 20,000 with a duplicate `html_to_text` and no stripping of quoted replies; job tool results at 8,000 with the rest lost. Design: one `digest.py` (one `html_to_text`, `email_latest` keeping the newest message plus "n earlier messages", `clip_with_ref`). A long result is saved whole; the model gets head, tail and `[full text: output_read id=…]`; `output_read(id, offset, length)` reads the rest, for jobs and chats.

### (4) Rules first for small decisions
Mostly code already (privacy, `cron.py`, titles from the first line, small model for compaction and page summaries). Left: (a) **cut tool text**: `schedule_create` (3,008 chars) and `search_chats` (2,940) are 26% of UI tool text; move detail into their error/help text. (b) Small model on CPU (`-ngl 0` at `ondemand.py:87`) if a page summary stays under 30 s. (c) Rule-based intent picks tool groups **once per chat** with an `enable_tools(group)` tool; must respect (1).

### (5) Interactive first
Jobs check `/slots` before each step (unknown counts as free); page summaries check with the opposite default; once a job step starts, a typing person waits for its whole prefill plus up to 2,048 tokens (30 to 40 s); catch-up runs every 2 h. Design: **one `model_gate.py`** for jobs, catch-up, page summaries and consolidation. The UI calls `POST /api/model/interactive` when the person types or sends; the gate holds new background steps and **cancels the in-flight background request** by closing its stream (job steps use `stream: true`); the step retries after 20 s idle, cheap because `--cache-ram` keeps the prefix. Keep `-np 1` (two slots would slow the person's answer; measure first). Cancel only during the model call, never during a tool's run.

### (6) Model settings
Design: `-b 2048 -ub 2048`, drafter n-max 2, `--cache-ram 8192` explicit, `-cms 2048`; all layers and experts on the GPU; flash-attn on, `q8_0` cache.

## 3. Order, one small PR each

| # | PR | Effort | Win |
|---|---|---|---|
| 1 | Server settings (`run.sh`, `controller.js`, config test, `docs/PERFORMANCE.md`) | tiny | +15% reading, +19% writing, cache protection explicit |
| 2 | Frozen per-chat tool list, volatile text out of tools | small | no whole-chat re-read when a connector loads |
| 3 | Trim once and deep (`context-fit.ts`) | small | one 19 s re-read per cycle |
| 4 | Interactive first (`model_gate.py`) | medium | first token while a job runs: about 30 s to under 2 s (expected) |
| 5 | Pre-digest + `output_read` | medium | fewer tool-result tokens, nothing lost |
| 6 | FTS5 search | medium | fewer recall turns |
| 7 | Tool text diet + small model on CPU + intent once per chat | small to medium | smaller prefix |

Every PR's definition of done is a **before/after table from `docs/plans/gpu-offload-bench/` on the real model** (prompt tokens, prompt ms, generation t/s, plus its own case) in the PR body, plus RED-first tests. Parallel: 1, 3 and 4-store touch different files; 2 and 7 both edit `schedule-tool.ts` (7 after 2); 4 and 5 both touch `agent_run.py`; merge 4 before 6. Pairs: (1+3), (2+4), (5+6), 7.

## 4. Risks
- **Memory:** `-ub 2048` and 2k checkpoints cost RAM; the Mac already swaps. PR 1 reports llama-server memory before and after (`footprint`) and drops `-cms` to 4096 if it grows over 1 GB.
- **Noise:** rerun the bench three times, report the median. Drafter n-max 2 was measured on English prose, thinking off; PR 1 also runs a code prompt and keeps 3 if it wins there.
- A frozen tool list means a mid-chat tool is not usable until a new chat; the UI must say so in one line ("New tools are ready in a new chat").
- Cancelling a job step must never lose a tool call with side effects.
- The effort-on-line-1 quirk is model-specific: documented, not worked around.

## 5. First PR brief (Sonnet builder): server settings

Builder brief (done): `run.sh` and `desktop/services/controller.js` `CONFIG` get `UBATCH=2048`, `DRAFT_N=2`, `CACHE_RAM=8192`, `CHECKPOINT_STEP=2048` (flags `-b -ub --cache-ram -cms --spec-draft-n-max`; no new `ModelConfigDialog` fields: never cram); RED tests in `services-config.test.js` that keys, defaults and `run.sh` cannot drift; a "Model settings" section in `docs/PERFORMANCE.md` with the 1.4 table and why no `--n-cpu-moe`. Done when, in the PR body: 3-run medians of cold prompt t/s, gen_400 t/s, turn2_after_title prompt_n and `stub_9th_of_11` for before vs after; a code prompt n-max 2 vs 3; llama-server memory before and after; `node --test` green. Do not restart the maintainer's llama-server (settings apply after Home > Systems > Chat model > Restart). `ondemand.py` flags are PR 7.

## 6. PR 7 result (C-113)

- (a) **Done.** `schedule_create` 2,912 to about 1,650 characters and `search_chats` 2,940 to about 1,600; syntax and how-to moved into `SCHEDULE_HELP` and `SEARCH_CHATS_HELP`, carried by every error. The UI's 34 tools went from 5,965 to 5,240 prefix tokens (-725, 12%), less than the guessed 1.5k.
- (b) **Kept on the GPU.** A 3.2k-token page summary took 150 s on the CPU (GPU 13.6 s); `-ngl 0` is not the default, `MARGIN_SUMMARY_GPU_LAYERS` makes it an option.
- (c) **Not built; proposal.** Rule-based tool groups need a group table, an intent rule, `enable_tools(group)` and a person-visible setting change on each enable (it re-freezes the list, one full re-read); it touches `tools.svelte.ts`, `frozen-tools.ts`, `chat.service.ts` and the tool-settings UI, and a wrong rule hides a needed tool. The remaining win is at most 3 to 4k cold-start tokens, not worth the risk until PRs 4 to 6 are measured.

## 7. PR 5 result (C-113)

`digest.py` is the one place that shortens what the model reads; long results are saved whole and `output_read` returns any piece. Public results are files in `<data dir>/outputs/` (30 days, 500 MB cap, cleaned at start and every 25 saves). **Private results (mail, calendar, the signed-in browser, outside tools; not the built-in file and shell tools, public since 2026-12-09) are never written to disk**: memory only (64 entries, 16M characters), gone on restart, and `output_read` then says so. Measured with `measure7.py` on Qwen3.5-9B Q4_K_M: table in the PR body.

## 8. PR 6 result (C-113): search without the big model
- **Done.** `docs_fts` (FTS5, `porter unicode61`, `fts.py`) is kept in step by triggers, holding only user and assistant text; an existing database is filled once on open in one transaction. Notebook pages and episode transcripts have their own index in `search.sqlite` (`fts_files.py`), rebuilt per chat when behind.
- `GET /api/search/messages?q=&conv=&from=&to=&limit=&cursor=` returns bm25-ranked hits with marked snippets, keyset-paged. `search_chats` `by_matches` uses it (words, not LIKE patterns); `notebook_search` also returns the chat's episode hits; list search matches words inside a chat (`scope=name` for names only); the Search dialog's "In messages" asks `group=chat&kind=message&hl=1` (one row per chat, the person's own words weighted 3, 20 chats a page, `fts_chats.py`), and the phone Search page uses the same shared state (`conversation-search.svelte.ts`).
- Not done on purpose: embeddings. On a synthetic set the one miss was a vocabulary mismatch ("supplier" vs "supplies").
