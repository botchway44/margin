# Plan: take pressure off the GPU (C-113)

Status: partly built. Commits on main name C-113 PRs 2 to 7 (frozen tool list, trim once and deep, one model gate, pre-digested tool text, FTS5 search, summary model GPU option via `MARGIN_SUMMARY_GPU_LAYERS` in `ondemand.py`). Not verified: which of the six approaches below are complete. Board line C-113.

The owner said (2026-12-08): take pressure off the GPU with all six approaches, "it will improve the way we work a lot". Storage is not a concern if it speeds up reasoning.

## 1. What we measured

All numbers come from the real model: the owner's llama-server build (`~/.local/share/llama.cpp/bin/llama-server`, commit c3e91d6), Qwen4-35B-A3B Q4_K_M with the MTP drafter, and the same flags as `run.sh`. It ran as a throwaway copy on port 8561 with a 32k context and no vision file. It was started and stopped by PID under `~/.margin-tools/heavy.sh`. Nothing touched ports 8123/8124 or `~/.margin`.

The requests had the same shape as Margin's: `CHAT_PRINCIPLES`, the learning notes, a workspace block and the connected-sources line in the system message, plus the chat's real tool list (8 server tools and 34 UI tools, dumped from the source). The scripts are in `docs/plans/gpu-offload-bench/` so every PR below can rerun them.

### 1.1 Sizes

| What | Tokens |
|---|---|
| System message + "hi", no tools | 746 |
| **Tool definitions (42 tools)** | **7,807** |
| Static prefix (system + tools) | 8,553 |
| + Google tools (8 more) | +1,030 |
| One web page tool result (8,000 chars) | 1,504 |
| Short chat with one web fetch (turn 1 / turn 2) | 10,112 / 10,514 |
| Scheduled-job request (system + 2 tools + prompt) | 856 |

**The Qwen4 template writes the tools first.** The rendered prompt starts with `Reasoning effort is set to <x>.`, then the tools, then our system text. So tools are 91% of the static prefix, and any change in the tool list changes everything after it.

### 1.2 Prefix reuse (what changes between requests)

| Pair of requests | Tokens in common | New tokens |
|---|---|---|
| Same chat, turn 1 → turn 2 | 10,112 of 10,514 | 402 |
| Chat A vs chat B (different pinned facts) | 8,497 | 75 |
| Connected-sources line changes | 8,508 | 53 |
| **A connector is added (its tools join the list)** | **7,770** | **1,821, then the whole chat** |
| **Reasoning effort / thinking switched** | **9** | **everything** |
| Same job, next day (the `{now}` line) | 486 of 856 | 370 |
| Job vs chat, title vs chat | 63 / 11 | everything (different prompts) |

### 1.3 Timings (single slot)

| Case | Prompt tokens read | Time |
|---|---|---|
| Turn 1, cold (10.1k tokens) | 10,113 | 11.3 s (about 900 tokens/s) |
| Turn 2, cache on | 406 | 0.55 s |
| Turn 2, cache off | 10,515 | 11.2 s |
| Turn 2 after a title or job request ran in between | 4–406 | 0.04–0.5 s |
| Same, with `--cache-ram 0` | 10,515 | **11.4 s** |
| New chat (only the system + tools prefix is shared) | 21 | 0.14 s (8,543 restored) |
| 27k-token chat, cold | 27,316 | 29.5 s |
| 27k chat: oldest tool result replaced by a stub | 17,295 | **19.3 s** |
| 27k chat: 9th of 11 tool results stubbed | 8,770 (default) / 3,655 (`-cms 2048`) | 9.8 s / 4.1 s |

What this tells us:

- **Within one chat the cache already works.** Turn 2 costs 0.55 s instead of 11.2 s. A title or job request in between does not hurt, **only because** llama-server's host prompt cache (`--cache-ram`, default 8192 MiB) keeps the chat's state. `run.sh` relies on that default without saying so. With it off, every job or title request costs the next chat turn a full re-read.
- **Qwen4 is a hybrid model** (10 of 40 layers keep a growing cache, the rest keep a fixed state). It cannot rewind to any position, only to a saved checkpoint. A change in the middle of a chat re-reads from the last checkpoint before it. Often that is the start of the conversation (8,543). This is what makes a middle edit so costly.
- **`fitToContext` triggers exactly that.** When a request no longer fits, `ui/apps/chat/src/lib/utils/context-fit.ts:61-110` replaces old tool results with a stub. Each trim re-reads most of the chat (19 s at 27k tokens). The next trim, a few requests later, does it again.
- **The tool list is the most fragile part of the prefix.** Google tools are added only once `_googleAccounts > 0` (`stores/tools.svelte.ts:166`). The schedule tools' text is built from the connector list (`:162`). MCP tools arrive when each server connects. Any of these changing after a chat started re-reads the whole chat, because tools come first.

### 1.4 Server settings (same 10k-token prompt, then a 350–400 token answer)

| Setting | Prompt read | Writing | Draft tokens made / used |
|---|---|---|---|
| Today (`-ub 512`, drafter n-max 3) | 881–925 t/s | 62–64 t/s | 525 / 198 |
| `-ub 2048 -b 2048` | 1,004 t/s | 62.5 t/s | — |
| Drafter n-max 2 | 958 t/s | 70 t/s | 375 / 211 |
| **Both** | **1,059 t/s (+15%)** | **74 t/s (+19%)** | **314 / 197** |
| Drafter off | 1,043 t/s | 53 t/s | — |
| `--n-cpu-moe 40` (experts on CPU) | 232 t/s (**4x slower**) | 37 t/s (**40% slower**) | — |

Putting experts on the CPU is a loss on Apple Silicon: memory is unified, so it saves no space and only moves the work to a slower unit. The drafter pays for itself (+19% writing speed for about 13% slower reading). At n-max 2 it wastes 40% fewer draft tokens, so the GPU does less useless work. Each setting was measured once or twice, so expect ±5% noise.

## 2. The six approaches: where Margin is today, and the design

### (1) Stable prompt prefix
- Today: notes are built in `withLearningNotes` (`ui/apps/chat/src/lib/services/chat.service.ts:98-130`). The order is principles, learning notes, workspace, **pinned (per chat)**, connected-sources line. Learning notes load once per page (`services/learning-memory.ts`), so they are stable. The principles come from `store/src/chatstore/principles.py` via `/api/defaults` and are stable. Tool order is server, then UI, MCP and custom (`stores/tools.svelte.ts:78-150`). Jobs: `agent_run.py:242` puts `{now}` on line 2 of the system text. That is harmless because tools render first and a job prompt is under 1k tokens.
- Design: (a) **freeze the tool list per chat.** Take a snapshot at the chat's first request, sort it by name within each source, and change it only when the person changes a tool setting. A connector or MCP server that arrives later is added in a new chat, never mid-chat. (Built as a new-chat-only rule: nothing refreshes the list at a compaction. `FrozenToolLists.forget` in `utils/frozen-tools.ts` has no caller. Whether a compaction should refresh it is decided in [memory-v2](memory-v2.md), section 9.) (b) Move anything that changes out of tool descriptions: the connector names in `buildScheduleToolDefinitions(connectorsStore.list)` go to the tail of the system message. (c) In the notes, put the connected-sources line before the pinned facts. (d) Never switch reasoning effort or thinking automatically mid-chat. It is line 1 of the template, so a switch means a full re-read. Any future routing (item 4) must keep effort fixed for a chat.
- `fitToContext` (same item, its own PR): trim **once and deep**. When it must trim, stub every old tool result except the newest 2, down to 70% of the limit, so the next several requests reuse that new prefix. Also stub in step with compaction, never one result at a time.

### (2) Search and memory without the big model
- Today: `notebook_search` already ranks with BM25 in code (`notebook_rank.py`). Chat search (`search_chats`) loads conversations and messages into the UI and pattern-matches on the main thread (`services/search-chats.service.ts`, `utils/search-chats.ts`). The store's list search is a `LIKE` on the chat name only (`db.py:111-115`). Episodes (`episodes.py`) are reached by the model calling `grep_search`, which costs several model turns. Learning memory is loaded whole, with no retrieval.
- Design: **SQLite FTS5 first, no embeddings.** It is in the standard library: checked with SQLite 3.53.1 in the store's Python, `porter unicode61` works. Add one `docs_fts` table, filled by triggers on message documents, plus FTS over notebook pages and episode transcripts. `search_chats` and `notebook_search` become store routes that return ranked snippets. A tiny CPU embedding model comes only if FTS recall is measured as poor on real chats. It would run through `ondemand.py` with `-ngl 0` and an embedding GGUF. Do not plan it now.
- Win: fewer model turns per "what did we decide about X". Measure turns and prompt tokens for 5 recall questions before and after.

### (3) Code pre-digests what the model reads
- Today: `web_fetch` already turns HTML into text and clips at 12,000 chars (`webtools.py:272,287`). Gmail bodies clip at 20,000 (`google.py:46`), with **a second, separate `html_to_text`** (`google.py:139`) and no stripping of quoted replies. Job tool results clip at 8,000 chars, and the rest is lost (`agent_run.py:40`). Chat tool results are cut only by `fitToContext`. PDFs in the UI use pdf.js (`utils/pdf-processing.ts`).
- Design: one `store/src/chatstore/digest.py` with one `html_to_text` (removing the duplicate), `email_latest` (drops quoted history and signatures, keeps the newest message plus a one-line "n earlier messages"), and `clip_with_ref`. A long tool result is saved whole under `~/.margin/outputs/<id>.txt`. The model gets the head, the tail and `[full text: output_read id=…]`. A new `output_read(id, offset, length)` tool reads the rest. The same function serves the job runner and chat tools.

### (4) Rules first for small decisions
- Today, most of this is already code: privacy is a connector property (`privacy.py`); schedules are parsed by `cron.py`; titles use the first line by default (LLM titles are an experimental option, off); compaction and page summaries use the small model (`summarize.py`, `ondemand.py`).
- Left to do: (a) **cut the tool text.** `schedule_create` (3,008 chars) and `search_chats` (2,940 chars) are 26% of the UI tool text. Shorten them and move the details into the tool's error messages and help. (b) Run the small model on the CPU: `ondemand.py:87` passes `-ngl 99`. Make it `-ngl 0` when measurement shows a page summary on the CPU stays under 30 s, so it stops competing with the chat for the GPU. (c) Rule-based intent picks the tool groups **once per chat** (from the first message), with an `enable_tools(group)` tool for later. This must respect item 1: it is decided once, never per request.

### (5) Interactive first
- Today: jobs check `/slots` before each step (`agent_run.py:133-150`, where unknown counts as free). Page summaries check separately with the opposite default (`notebook.py:274`, where unreachable counts as busy). Once a job step starts, a person typing waits for its whole prefill plus up to 2,048 tokens (`agent_run.py:123`), about 30–40 s. Catch-up runs every 2 h (`catchup.py:39`).
- Design: **one `model_gate.py`** that every background caller uses (jobs, catch-up, page summaries, consolidation). The UI calls `POST /api/model/interactive` when the person starts typing or sends. The gate then (a) holds new background steps, and (b) **cancels the background request in flight** by closing its HTTP stream. llama-server stops generating, and the step is retried when the person has been idle for 20 s. The retry is cheap because `--cache-ram` keeps the job's prefix (measured above). Job steps switch to `stream: true` so they can be cancelled. Keep `-np 1`. Two slots would share the GPU and slow the person's answer, so measure that first and only adopt it if it wins.
- Win: the person's time to first token while a job runs. Measure today's against after.

### (6) Model settings
- Today: `run.sh:81-86,154-161` and `desktop/services/controller.js:78-87`. Batch and ubatch are left at their defaults (2048/512). The drafter uses n-max 3. `--cache-ram` and `--checkpoint-min-step` are implicit.
- Design: `-b 2048 -ub 2048`, drafter n-max 2, `--cache-ram 8192` written explicitly, `-cms 2048`. Keep all layers and experts on the GPU (no `--n-cpu-moe`). Keep flash-attn on and the `q8_0` cache.

## 3. Order (biggest win per effort first), one small PR each

| # | PR | Files | Effort | Win (measured or expected) |
|---|---|---|---|---|
| 1 | Server settings | `run.sh`, `desktop/services/controller.js`, `desktop/test/services-config.test.js`, `docs/PERFORMANCE.md` | tiny | +15% prompt reading, +19% writing, late middle-edit re-reads 2.4x smaller, cache protection made explicit |
| 2 | Frozen per-chat tool list + volatile text out of tools | `stores/tools.svelte.ts`, `utils/schedule-tool.ts`, `services/chat.service.ts` (notes order) | small | no whole-chat re-read when a connector or MCP server loads (up to 30 s at 27k tokens) |
| 3 | Trim once and deep | `utils/context-fit.ts` only | small | one 19 s re-read per trim cycle instead of one per request near the limit |
| 4 | Interactive first | new `store/src/chatstore/model_gate.py`, `agent_run.py`, `notebook.py`, a route in `server.py`, one UI call | medium | person's first token while a job runs: about 30 s → under 2 s (expected) |
| 5 | Pre-digest + `output_read` | new `digest.py`, `webtools.py`, `google.py`, `agent_run.py:40`, UI tool def | medium | fewer tool-result tokens; nothing lost past the clip |
| 6 | FTS5 search | `db.py` (+ a migration), `notebook.py`, `episodes.py`, `services/search-chats.service.ts` | medium | fewer model turns for recall; no main-thread scan |
| 7 | Tool text diet + small model on CPU + intent once per chat | `utils/schedule-tool.ts`, `constants/search-chats.ts`, `ondemand.py` | small to medium | about 1.5k fewer prefix tokens per cold start; small model off the GPU |

Every PR's definition of done is a **before/after table from `docs/plans/gpu-offload-bench/` on the real model** (prompt tokens read, prompt ms, generation t/s, plus that PR's own case), written in the PR body, along with the normal tests (RED first).

**Parallel or not:** 1 (run.sh, desktop), 3 (context-fit.ts) and 4-store-side (store) touch different files and can run together. 2 and 7 both edit `schedule-tool.ts`, so 7 goes after 2. 4 and 5 both touch `agent_run.py`, so one after the other. 6 and 4 both touch `notebook.py` (lightly), so merge 4 first. Suggested pairs: (1 + 3), then (2 + 4), then (5 + 6), then 7.

## 4. Risks
- **Memory.** `-ub 2048` makes the compute buffer bigger, and checkpoints every 2k tokens cost RAM. The Mac already swaps (9.6 of 11 GB in use while measuring). PR-1 must report llama-server's memory before and after (`footprint` / `vmmap --summary` on its PID) and drop `-cms` to 4096 if it grows by more than 1 GB.
- **Noise.** Each setting was measured once or twice on a shared Mac. Each PR reruns the bench three times and reports the median.
- **Drafter n-max 2** was measured on English prose with thinking off. PR-1 also runs one code-writing prompt. If n-max 3 wins there, keep 3.
- A frozen tool list means a tool added mid-chat is not usable until a new chat. The UI must say so in one line ("New tools are ready in a new chat"). It must not be a silent gap.
- Cancelling a job step (item 5) must never lose a tool call that had side effects. Cancel only during the model call, never during a tool's run.
- The template quirk (effort on line 1) is model-specific. It is documented, not worked around with a custom template.

## 5. First PR brief (Sonnet builder): server settings

Read `AGENTS.md` first. Board: add a line `python3 board/board.py add chat-app Next "C-113.1 llama-server settings: ubatch 2048, drafter n-max 2, explicit cache-ram, checkpoints every 2k"` in `~/Documents/Github/harness-lab`, then push it. Worktree: `git worktree add ../llama-ui-lab-wt/gpu-settings -b feature/gpu-settings origin/main`.

Change exactly this:
1. `run.sh`, next to the other defaults (`:81-86`): `UBATCH="${UBATCH:-2048}"`, `DRAFT_N="${DRAFT_N:-2}"`, `CACHE_RAM="${CACHE_RAM:-8192}"`, `CHECKPOINT_STEP="${CHECKPOINT_STEP:-2048}"`, each with a one-line comment that gives the measured reason (copy it from section 1.4).
2. `run.sh:154`: `--spec-draft-n-max "$DRAFT_N"`. `run.sh` llama-server line (`:157-161`): add `-b "$UBATCH" -ub "$UBATCH" --cache-ram "$CACHE_RAM" -cms "$CHECKPOINT_STEP"`.
3. `run.sh:34` server.env allowlist: add `UBATCH|DRAFT_N|CACHE_RAM|CHECKPOINT_STEP`.
4. `desktop/services/controller.js` `CONFIG` (`:78`): `UBATCH: {default:'2048', values:['512','1024','2048']}`, `DRAFT_N: {default:'2', values:['1','2','3','4']}`, `CACHE_RAM: {default:'8192', values:['0','4096','8192','16384']}`, `CHECKPOINT_STEP: {default:'2048', values:['1024','2048','4096','8192']}`. **No new fields in `ModelConfigDialog.svelte`** (never cram). The keys are only allowed in the file.
5. Tests first (RED): in `desktop/test/services-config.test.js`, test that the four keys are read with their defaults and that a bad value falls back. Add a test that greps `run.sh` for each flag and for each key in the allowlist, so `run.sh` and `controller.js` cannot drift.
6. `docs/PERFORMANCE.md`: a short "Model settings" section with the table from section 1.4, and why there is no `--n-cpu-moe`.

Definition of done (numbers in the PR body):
- `SPEC="--spec-type draft-mtp --spec-draft-model <mtp file> --spec-draft-n-max 3" ~/.margin-tools/heavy.sh docs/plans/gpu-offload-bench/run.sh before measure2.py` against the same with n-max 2 plus `-ub 2048 -b 2048 -cms 2048 --cache-ram 8192`. Run each 3 times and report the medians: cold prompt t/s, gen_400 t/s, turn2_after_title prompt_n. Also run `measure3.py` before and after and report `stub_9th_of_11` prompt_n and ms. Also run one code prompt (edit `gen_400` locally to "Write a Python function that parses a CSV line", without committing that change) and compare n-max 2 against 3.
- llama-server memory before and after (`footprint <pid>`), for both runs. If it grows more than 1 GB, set `CHECKPOINT_STEP` to 4096 and re-measure.
- `cd desktop && node --test test/*.test.js` green. Run `bash -n run.sh`. Start `ONLY=model PORT=8562 STORE_PORT=8563 MARGIN_DATA_DIR=<tmp> ./run.sh`, check it starts with the new flags (grep its log for `n_ubatch = 2048`), then stop it by PID.
- Do **not** restart the owner's llama-server. Say in the PR that the new settings apply after the owner restarts the model (Home > Systems > Chat model > Restart).
- Same pattern elsewhere: `ondemand.py:87` also starts llama-server. Note in the PR that its flags are handled in PR 7, not here.
- Commit trailer `Co-Authored-By: Claude <noreply@anthropic.com>`. Open the PR to `main`, but do not merge it yourself until its numbers are in the body.

## 6. PR 7 result (C-113)

- (a) **Done.** `schedule_create` 2,912 -> about 1,650 characters and `search_chats` 2,940 -> about 1,600. The rules the model needs on every call stay (approval, no chat history, notify_me, the filters). The schedule syntax, report modes, access and task details, and the search how-to and examples moved into `SCHEDULE_HELP` and `SEARCH_CHATS_HELP`, which every error from those tools carries. Measured with the Qwen2.5 bench template: the UI's 34 tools went from 5,965 to 5,240 prefix tokens (-725, 12%), less than the 1.5k the plan guessed because the other tools are small already.
- (b) **Kept on the GPU.** On the CPU a 3.2k-token page summary took 150 s (GPU: 13.6 s), so `-ngl 0` is not the default. `MARGIN_SUMMARY_GPU_LAYERS` makes it an option.
- (c) **Not built; proposal.** Rule-based tool groups per chat need: a group table over the 34 tools (and MCP/connector tools), an intent rule on the first message, an `enable_tools(group)` tool, and a person-visible setting change each time a group is enabled (it re-freezes the list from PR 2 and costs one full re-read). It touches `tools.svelte.ts`, `frozen-tools.ts`, `chat.service.ts` and the tool-settings UI, and a wrong rule hides a tool the model needs. After (a) the whole UI list is 5.2k tokens, so the remaining win is at most about 3-4k tokens on a cold start. That does not justify the risk until the rest of this plan is measured. Revisit if prefix size is still the main cost after PRs 4-6.

## 7. PR 5 result (C-113)

`store/src/chatstore/digest.py` is the one place that shortens what the model reads. Long results are saved whole and the model gets head, tail and `[full text: output_read id=...]`; `output_read(id, offset, length)` returns any piece (chat tool and job tool). Public results are files in `<data dir>/outputs/` (30 days, 500 MB cap since memory v2 slice 3b, cleaned at start and every 25 saves). **Private results (mail, calendar, the signed-in browser, outside tools; not the built-in file and shell tools, which are public since 2026-12-09) are never written to disk**: they stay in the store's memory (64 entries, 16M characters) and are gone when the store restarts; `output_read` then says so. Measured with `docs/plans/gpu-offload-bench/measure7.py` on Qwen3.5-9B Q4_K_M (tokenizer and chat template only, no generation): see the PR body for the table.

## 8. PR 6 result (C-113): search without the big model
- **Done.** `docs_fts` (SQLite FTS5, `porter unicode61`) is kept in step with message documents and chat names by triggers (`store/src/chatstore/fts.py`). It holds only user and assistant text (no tool output, no synthetic messages). An existing database is filled once on open, in one transaction, and a half-done fill is redone. Notebook pages and episode transcripts have their own small index in `search.sqlite` beside them (`fts_files.py`), rebuilt per chat when it is behind the files.
- `GET /api/search/messages?q=&conv=&from=&to=&limit=&cursor=` returns ranked hits (bm25) with marked snippets, paged by the shared keyset cursor. `search_chats` with `by_matches` now asks it (one request per entry) instead of reading every message into the page. The tool name, the other filters and the short description are unchanged except that `by_matches` is words, not LIKE patterns. `notebook_search` now also returns the episode hits of the chat in the same answer. The chat list search matches words inside a chat, not only its name (`scope=name` limits it to names). The Search dialog's "In messages" asks the same index with `group=chat&kind=message&hl=1`: one row per chat (its best message), the person's own words ranking above the model's (weight 3, like the notebook), 20 chats a page (`fts_chats.py`). The phone's Search page asks the same two routes through the same shared state (`ui/apps/chat/src/lib/hooks/conversation-search.svelte.ts`), so a person on a phone gets the ranked, marked results too.
- Not done on purpose: embeddings. On a synthetic set the one miss was a vocabulary mismatch ("supplier" asked, "supplies" written), which is where embeddings would help.
