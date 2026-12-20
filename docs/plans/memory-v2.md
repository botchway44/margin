# Memory v2: actions ledger, summary tree, per-chat folders

Board C-130. Built, except three things (below). Map of what exists: [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md). As-built notes, review fixes, harness details: [memory-v2-history](../history/memory-v2-history.md). Checked against the code 2026-12-11.

**Built:** slices 0, 1, 2, 3a, 3b, 3c, 4, 5, 7c, 7d, 8; job folder files (C-258, [job-folder](job-folder.md)); pins in place of live notes (6, 7: [pins](pins.md)).
**Not built:** slice 3 (the summary writer still sees no tool messages); slice 7b (the "Add to what I know about you" chip; Pins P8 replaced it); real-model rows for arms A3, L1, L2 and the learning harness (section 12).
**Closed with no change:** slice 9, refreshing the tool list at a compaction (9.2).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words
Maintainer, 2026-12-09: (1) the summary writer never sees what tools did, tool facts must survive; (2) a summary of a summary loses facts, fine if every summary is kept and the model is told which to check (each compaction adds a node to a tree); (3) after a compaction the model gets a strong pointer to what each node holds and how to open it, originals stay on disk; (4) the model learns about the person as the chat goes (built as pins).

**Slice 0 was a bug:** a scheduled job did not record the chat that made it. Fixed first, alone.

**Decision, 2026-12-09: the folder is the unit.** Each chat has one folder; a job has one of the same shape; one global `me/` holds what is learned about the person. A prompt loads only `me/`, the current chat's folder and its workspace notes. This replaced the single global `progress.md`/`rules.md` (a maths chat and a science chat need different levels).

**Design:** code, not the small model, writes an actions ledger from each compaction's tool calls. Each compaction becomes a node: one-line description, facts with the exact words they came from, its ledger, a pointer to the verbatim transcript. After a compaction the model gets the summary, a short manifest (one line per node) and the newest ledger lines, and opens one node at a time with `read_file`. A node never says "go read another node", so lookups cannot chain.

## 2. Today: what works, what fails, what is measured
- Notebook FTS5: whole-question queries 12/12 vs 0/12 for v1 (synthetic); real model 6/6 on one chat. Synonyms not handled.
- Repeated compaction: a planted fact was lost by the third; harness median is 9 of 10 at every N, so it cannot rank arms.
- Pins: cannot be lost (system message never compacted). Mid-run compaction, Claude merge, `me/` and chat notes: not checked on a real model.
- **Measured:** a mid-chat prefix edit re-reads 17,295 tokens in 19.3 s at 27k context; cold 10.5k prompt 11.2 s ([gpu-offload](gpu-offload.md)); tool text about 5.2k tokens; after a compaction the re-read is 516 to 913 tokens (about 140 with pre-encode) ([baseline](../evals/memory-baseline-2026-12-09.md)).
- **Not measured:** how often the real model finds a fact via `search_chats`, `read_file` or the notebook across compactions, at what cost, how often it answers wrongly instead of "I do not know"; whether `me/` and notes change answers; whether A3, L1, L2 beat A2.
- **The 4096 limit:** summary `max_tokens` is fixed at 4096 (`STORE/summarize.py`). PR #75 derived it from input and fact survival did not improve; the ledger, tree and pins carry survival. It stays.

## 3. Design at a glance
Per compaction k: summary writer makes the node text; CODE writes `ledger-0k.jsonl/.md`; CODE+model writes `node-0k.json/.md`; CODE builds `tree.json` and the manifest; the transcript goes to `episode-0k.transcript.md`. Next request: system + pins + notes, summary, MANIFEST, last ledger lines, kept steps, new message. Detail: `read_file node-0n.md` (up to about 3.4k tokens, one at a time); exact words: `grep_search`/`read_file` on the transcript (end of the road).

### 3.1 The folder is the unit
Tree in [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) section 4.
- **Load by chat, never by page** (`GET /api/memory?conv=`). Maintainer: "I can't load a file that has the saved complexity info for chats I don't need".
- **The folder index is the entry:** `CHAT.md` and `ME.md`, short, built by code; notebook and episodes load only when asked.
- **File tools reach only `me/`, this chat's folder, this workspace's notes and attached folders** ([workspaces](workspaces.md) 6.1).
- **Search stays global and derived:** `search_chats` over `chats.db`; `notebook_search` one chat plus its episode hits; `index/` rebuilds from the folders.
- **A job folder lives inside its chat** (3.2).

### 3.2 How a scheduled job relates to a chat
A job has id, name, prompt, schedule, access, task, counters; it starts in a chat (`schedule_create`), from a task, or as a built-in. Many jobs per chat; limit `MAX_JOBS = 20` app-wide. A run chat (`sched-<job>-<run>`) is built from a run record when opened.

**Slice 0 (built):** `schedule_create` sends the chat id, kept as `parent` (after `SAFE_ID` and exists check); a run chat holds `parentConvId` and its request carries a short job block; `schedule_list` puts this chat's jobs first. Old jobs get a parent by a one-time search of `chats.db` for the `schedule_create` result; not found means it lives in `me/jobs/<job>/`.

**Decision, 2026-12-09: nest jobs under their chat** (`chats/<chat>/jobs/<job>/`), with two guards: **deleting a chat never deletes its jobs** (they move to `me/jobs/<job>/`, losing only the parent link); **a job's data stays reachable without the chat**. One resolver names every path (`STORE/chatdirs.py`). Rejected: a fake parent chat per job.

**What each prompt loads:**
- **A chat:** `me/`, its own files, pins; its jobs only as lines in `CHAT.md` (at most `MAX_JOB_LINES` = 8).
- **A job run:** the job's folder (`JOB.md`, `rules.md`, `progress.md`, `notes.md`, notebook) plus its parent chat's `rules.md` and `progress.md` (snapshot at start); writes only its own folder. The job's `rules.md` wins on conflict.
- **A run chat:** `me/`, the run's folder, the job's folder, the parent's `rules.md` and `progress.md`.

Built differently from the first plan: run records stay flat files (`runs/<time>.json`); the job notebook is a plain run log; no per-run ledger; a run's prompt block holds no `me/` file. See [history](../history/memory-v2-history.md).

### 3.3 Where jobs are stored, and how to recover them
Jobs are not in the database: live list `~/.margin/schedule/jobs.json` (0600); runs `runs/<t>.json` per job, last 30 (`KEEP_RUNS`).

**Recovery (built, 3c):** folder name is the job id; each folder keeps `job.json`, written by the same call that saves `jobs.json`. `POST /api/schedule/rebuild` (page token; offered when the list is empty but folders exist) scans every chat's job folders and `me/jobs/*/job.json`. The model can reach a job folder, so nothing rests on what is inside it alone (Opus review of #102):
- Never overwrites an existing entry; skips and names an unparsable, linked, too-big or unusable `job.json`; refuses a job id in two folders.
- **Tombstones:** deleting a job writes its id to `schedule/deleted.json` (store-written, atomic, 0600, in no chat's allowed list); never restored; a damaged file makes the rebuild refuse.
- **Latest approval:** `schedule/approvals.json` maps id to fingerprint and signature; restored only if `job.json` carries exactly that pair (an older wider approval planted over a newer one comes back unapproved).
- **Only signed fields trusted** (id, name, prompt, schedule, access/tools, creation time); the parent is the chat whose folder holds the job.
- **Maintainer rule kept** ("it was approved so they want it approved"): with only `jobs.json` lost, the job returns approved; safe because approval is a signature valid only for this computer's key and the job's text; an edited `job.json` returns unapproved.
- Deleting a chat with jobs asks and offers "keep the jobs". Run files alone cannot restore a schedule.

## 4. The actions ledger (requirement 1)
Built by code (`STORE/ledger.py`, `ledger_digest.py`), no model. Per tool call: `n`, `t`, `tool`, `args` (at most 80 characters), `ok`, `digest` (at most 120, by tool), `facts` (up to 5 by pattern: paths, URLs, numbers with unit, error codes, hashes, versions), `out` (`output_read id=...`), `msg`. Private tools keep only name and counter (`STORE/privacy.py`).

**Saved outputs expire** (30 days, 500 MB), so a public output at most 1 MB that a ledger entry names is copied to `episodes/outputs/<id>.txt` (100 MB per chat); `output_read` falls back to it. Private outputs never copied. **The transcript keeps the calls** (`## assistant: called <tool> <arguments>`, args cut at 300, private masked), so migration can rebuild ledgers. **The model sees** the newest 20 ledger lines (about 800 tokens) after a compaction; the full ledger is in the node file.

**The summary writer does not see it (slice 3, not built).** Planned: add ledger lines (about 30 tokens per step) to the writer's input for local, `claude` and `codex` writers; keep only if the harness shows no harm. Maintainer: "I really want this local ... but people might want it since they trust them".

## 5. The summary tree, the manifest and the read path (requirements 2 and 3)
### 5.1 Tree shape
Depth at most 2: root summary, groups, leaves. Above 24 leaves the oldest form fixed groups of 8; the newest 8 are never grouped.

### 5.2 Node
`episodes/node-NN.json` (data) and `.md` (what the model reads); fields `id`, `kind`, `episode`, `parent`, `from`, `to`, `messages`, `title`, `covers`, `answers`, `facts`, file names.
- `facts[]` (at most 12) from the small model; each needs a `quote` found in the transcript (spaces normalised), at least 20 characters, at least 60% of the fact's content words in it, every number kept; else dropped.
- `title`, `covers`, `answers` capped (60, 140, 4 of 60); on model failure: first user line, distinctive words, no answers.
- User lines that look like decisions or rules ("we decided", "must", "always", "never", "from now on") added verbatim by code.
- `src` found by code. A node whose model pass failed three times stays code-made.
Made by code at once on `POST /api/episodes`; the model pass improves it later in the background, one node at a time, only while the chat model is idle; a compaction never waits. Writer: the chosen summary writer (local default; `claude`/`codex` only with `allowExternal`).

### 5.3 Manifest
Built by code from `tree.json` (`manifestSection`, `UI/utils/compaction.ts`); old compactions keep `EPISODES_HINT`. It says earlier parts are on this Mac, one line per node or group (at most 130 characters), then four rules: (1) open the one matching line with `read_file`; (2) a note is complete by itself; (3) exact words from `episode-NN.transcript.md`, the last place; (4) at most 2 notes and 1 exact-words lookup per question, else say so and ask. 24 lines is about 1.2k tokens; after 4 compactions about 320.

### 5.4 The read path: no endless lookups (maintainer: "any file you check tells you to open another")
One index (the manifest); self-contained nodes (no other node id, no "see also"; a test scans every `.md`); terminal pointers only (transcript and `output_read`); depth limit 2; **budget per run** at most 2 node opens and 1 transcript lookup, then "Memory budget used for this question..." (paths normalised, counted only after the folder guard passes, a failed open given back; `UI/utils/memory-budget.ts`); nodes capped at 12,000 characters (about 3.4k tokens), repeated steps collapse. File tools are refused writes under `episodes/` (`STORE/jobguard.py`; shell: [shell-fence](shell-fence.md)).

### 5.5 Opening a node without growing the frozen tool list
The tool list (about 5.2k tokens) is frozen per chat. **A. `read_file` on `<dir>/node-NN.md`: 0 tokens, shipped.** B. `notebook_read page="n3"`: about 30 tokens, only if the harness shows chaining. C. new `memory_open(node)`: about 110, last resort. B and C hit new chats only; older chats work with A because the manifest names the path.

## 6. Live learning notes: replaced by pins
Built as pins ([pins](pins.md)); original text, and sections 6.2 and 6.6 (note format, size, privacy), in [history](../history/memory-v2-history.md).

### 6.1 Which notes exist
`me/rules.md`, `progress.md`, `notes.md` (every chat); per chat `rules.md`, `progress.md` and `pins.jsonl`; per job its folder (3.2); per project the workspace's `notes.md` and `notes/<folder>.md`. A new chat starts from `me/` only and learns its level from the chat. Maintainer: "it knows nothing about you, so it learns from the chat but at least knows your global info". (The per-chat switch "Use what you know about me" is not built; the setting is "Load my learning notes".)

### 6.3 Who writes pins
Rule observer (code, `autopins.py`, `autopin_rules.py`, after each answer): a user sentence with "from now on", "always", "never", "I prefer", "call me", "remember" becomes a pin of at most 200 characters, verbatim. Model observer (`pin_observer.py`): only when rules saw nothing, the user wrote 8+ words and the chat model is idle; its quote is checked against the user's message. The chat model: not relied on. Observers read user and assistant text only, never tool results or private chats.

### 6.4 How pins reach the model without breaking the cache
A system-message change makes llama-server re-read the whole chat. So at a new chat or compaction the whole pins block goes in the system message; between compactions a short block rides the tail of the next user message (`pinDelta`), saved with it and rendered identically each time; the next compaction folds it in.

### 6.5 What the person sees and approves
A quiet line under the answer that caused a pin, with Undo (never in the model's context). **Keep for this project** / **Keep for all chats** copy the words once into the workspace `notes.md` or `me/notes.md`; nothing becomes global without that press. A new pin with the same `key` supersedes the old (kept in history).

### 6.7 How facts reach `me/`
**(a) The "Add to what I know about you" chip (7b, not built)** — P8 covers it.

**(b) The scheduled consolidation (built, 7c).** Built-in job "Learn from my chats" (id `j-c0150d8e`, daily 03:00), created unapproved, runs only after approval, no model tool loop.
- Reads per active chat (used in last 14 days, not private, learning on): `notes.md`, `progress.md`, active pins; never notebook, episodes, `rules.md` or tool output; sends the writer no file name or chat id.
- Writes only `me/notes.md`. A line is written without asking only if its quote is found word for word in the person's own words in a loose chat; else a proposal ("Use the new line" / "Keep what I have"); a clash is a proposal, never an overwrite. Caps: 6 added, 6 proposed per run. Health, secret and identity lines removed before and after the writer.
- **Local writer only (C-252, maintainer 2026-12-10):** chat text never goes to an outside writer; with Claude or Codex chosen the run does not call it, does not fall back, ends `ok` saying so. Bringing it back is a new decision.
- **Undo:** old content kept (`me/.versions/`) and a copy in `me/history/consolidate/<run>.before`; undo restores only while the file is still what the run wrote; a line can be removed alone; 30 records kept.
- The pins Keep button must take the same lock (`memory_notes._lock`) and write through `Changes.commit`.

## 7. What enters the prompt, and what it costs

Sizes use 3.5 characters per token (`COMPACTION.CHARS_PER_TOKEN`). The tool list is untouched by option A.

| Item | Where | Typical | Cap | Changes when |
|---|---|---|---|---|
| Manifest | the frame after a compaction | 320 tokens (4 nodes) | 1.2k (24 lines) | each compaction |
| Ledger tail | same | 800 tokens (20 lines) | 800 | each compaction |
| Notes (`me/`, workspace, chat) | system message | up to the share below | 12% of the window | new chat, compaction |
| Pins block | system message | varies | about 1.7k (6,000 characters) | new chat, compaction |
| Pin change | tail of the next user message | 0 | one short block | a pin changes |
| Frame total after a compaction | | about 1.3k tokens (4% of 32k) | 2.5k (`COMPACTION.MEMORY_FRAME_MAX_TOKENS`), oldest ledger lines dropped first | |

The cached prefix is the tool list, then the system message. The first changed token is the notes block, so only what follows it is re-read, which a compaction re-encodes anyway.

**Re-read after a compaction.** The server must encode the frame, the kept steps and the new message: roughly 3k to 6k tokens, about 3 to 6 s at 940 tokens per second. The code tries to do this early (`triggerCompactionPreEncode`) but skips it when the slots are busy and stamps an estimate (`stampEstimatedSize`), so the next send pays.

### 7.1 Limits and why

All limits are constants in one place per side: `STORE/limits.py` and `UI/constants/memory-limits.constants.ts`, plus `compaction.constants.ts`. A later measurement changes one number. "Measured" means a number from a test or a log; "chosen" means somebody picked it.

| Limit | Value | Basis | Why |
|---|---|---|---|
| Notes | 12% of the window (about 3.8k tokens at 32k). An ordinary chat: one third `me/`, two thirds the chat. A project: a quarter, a quarter, a half. | chosen | a share scales with the model and leaves the frame (4%) and the kept steps. A file over its share is cut with "Tidy it now" and a full copy is saved. |
| Summary output | 4,096 tokens | measured: 1,500 truncated 11 of 54 summaries; real ones were 730 to 930 | the lever for facts is the ledger and tree |
| `notebook_resume` | last answer 1,500 characters, whole 6,000 | chosen | read only when called; a 600-character answer cut mid-sentence is a poor "where we were" |
| Pins | 30, 500 characters each, 6,000 in all | chosen | a total cap protects the window |
| One message on disk | 100,000 characters; episode file 5 MB; the search index reads 60,000 | chosen | disk only, never the prompt |
| Saved tool output | 30 days and 500 MB; copies a ledger points at: 1 MB each, 100 MB per chat | chosen | disk is the only cost; a pointer must outlive the next session |
| Notes appended before re-summarizing | 5,000 tokens | chosen | fact fading starts there |
| Kept steps at compaction | 5 steps, 3,000 tokens | measured: leaves about 2,200 tokens instead of 14,800 | |
| Auto-compact point and trim | compact at 70% of the window; trim a request over 85% (`REQUEST_LIMIT`) down to 70% of that limit (`TRIM_TARGET`) | chosen, not measured | no evidence either way |
| Summary input | 24,000 tokens local, 150,000 Claude, 100,000 Codex | derived from the writer's window | not a free choice |
| Long tool result in chat | 6,000 characters, head and tail | chosen | the rest is one `output_read` away |
| Versions | 50 per file in place, then archived; a file over 50 MB is not replaced | chosen | nothing is ever lost (section 8.4) |

## 8. Files, routes, migration
### 8.1 Layout
In `episodes/` by compaction number: `ledger-03.jsonl/.md`, `node-03.json/.md`, `group-01.json/.md`, `tree.json`, `outputs/<id>.txt`; transcript and summary keep their names.

### 8.2 Routes (store)
`POST /api/episodes` (returns `{manifest, ledgerFrame}`); `GET /api/memory/tree?conv=`, `/node?conv=&id=`; `GET /api/memory?conv=`; `POST /api/memory/migrate {conv}` and `/backfill {conv}` (also on first open / lazy); `GET /api/memory/{about,chats,chat,text,part,words}`, `POST /api/memory/me-note` (Memory page); `POST /api/schedule/rebuild`. Live-notes routes not built; pins have `/api/pins`.

### 8.3 Migration (nothing is lost)
One chat at a time, on first open after the update; tests assert every original file's hash is unchanged. `notebooks/<chat>/` and `episodes/<chat>/` move into the chat folder by `os.rename` (link left for one release; FTS rebuilds); `schedule/runs/<job>/*.json` to `jobs/<job>/runs/` copied with SHA-256 checked, never overwriting; old chat files stay, new chats use `work/`; `memory/rules.md`, `progress.md` copied to `me/` (old files stay with `MOVED.txt`, never overwriting). No chat got a copy; "Move this into a chat" not built. `workspaces_migrate` later moved chat folders into workspaces ([workspaces](workspaces.md) 9). Existing `episode-NN.*` never rewritten; `backfill` builds a leaf per old episode with no model (`covers` from the first 140 characters of the summary, `facts` from user-line regexes); old ledgers are `partial`; a chat whose compaction node has no `manifest` keeps `EPISODES_HINT` until its next compaction.

### 8.4 Generated files are versions, not overwrites
Maintainer: "if we are not editing in place but need the versions we save them and use them later when we need." The store keeps old content just before the folder guard allows `write_file`/`edit_file` (`STORE/versions.py`, `version_hook.py`): `report.md` stays latest, previous is `work/.versions/report.md/v0003` with an index line. If the old content cannot be kept (disk full, link, over 50 MB) the write does not happen and the model is told why. Versions are listed on demand (Memory page "Files" screen; the model can open one), never in the prompt; tools may read `.versions`, never write. 50 per file, the next moves the oldest to `archive/`; nothing is deleted. Not versioned: attached project folders, `me/`, the shell, edits outside the app.

## 9. Three items from the audit
### 9.1 Mid-run summary and stub set vanish on reload (built, slice 8)
A reload lost both (a `Map` and a `Set`), re-summarizing (15 to 20 s) and breaking the server cache (17k tokens, 19 s). **Decision: persist both** as `midRun` on the conversation; dropped if `lastMessageId` is no longer in the branch; a summary over 24,000 characters or more than 400 stub keys is not kept, never cut; only a continued run reuses it.

### 9.2 Frozen tool list and compactions (closed, no change)
`gpu-offload.md` once said new tools arrive at the next compaction; they do not (`FrozenToolLists.forget` has no caller; the UI says "New tools are ready in a new chat"). A refresh re-reads 6k to 8k tokens: measured 2026-12-10 (C-242, Qwen4-35B-A3B Q4_K_M, cache off) about 1,015 tokens/s, 6 to 8 s per compaction. **Decision: no change**; build only if a counter of "tool list changed while a chat was open" shows it is common.

## 10. The Memory page (full-screen, like Scheduled)
Routes `/memory`, `/memory/chat/[id]`, `/memory/chat/[id]/node/[nid]`; a row is a title, one line, at most one status, and opens the next page (`AGENTS.md` section 4: no accordions). First page: "About you", then chats. A node page shows markdown with one link, "Open the exact words".

### 10.1 What is built (slice 5)
- Pages: `/memory`, `/memory/about/[key]` (editor), `/memory/chat/[id]`, `.../note/[key]`, the node and its `words` page (20,000 bytes at a time), Files screens (8.4), `/memory/learned` (6.7). Sidebar row and Cmd+7. Store: `memory_page.py`, `memory_notes.py`, `memory_files.py`, `memory_page_routes.py`; chats 50 at a time with a cursor.
- Read only unless stated. A note opens only if named `rules`, `progress`, `notes` (or a chat's `notebook`), a plain file in the data folder the model's folder guard would allow; job run records and `job.json` never listed.
- The editor writes `me/rules.md` and `me/progress.md` only: atomic, maintainer-only, old text to `me/history/` (20 kept), refused over 20,000 characters, 409 when changed since read (`base` hash), page token needed.
- Differences from wireframes: no "Add a note" row; no per-note Edit/Delete in a chat; a part row never shows its id; Projects section waits for workspaces W4.

## 11. Privacy and failure modes
Private tool result: all builders use `redact_private_tool_output`/`is_private`. Invented fact: needs a transcript quote. Small model down: ledger, transcript, rule facts, manifest need no model. Node pass while chat busy: `ModelGate`, retry when idle. Node file missing: `tree.json` lists it, manifest drops the line, backfill rebuilds. Expired output: digest and `facts` kept, copy survives, else first 100,000 characters of that message. Cache break from pins: 6.4, tested by building the request twice around a change. Outside writer: opt-in, `allowExternal` per request, "this leaves your computer" label; consolidation never uses one.

## 12. Measuring what it improves: the recall harness
`store/tests/evals/memory_eval.py` (a measurement, not normal pytest) and `test_memory_eval_offline.py`; generator `memeval/world.py`. **Planted items** (fixed seeds): user fact, tool fact (e.g. `E-4471` deep in a 3,000-character result), preference (scored by obedience), superseded fact (the old value is wrong), action (which file did you save the notes to). **Arms:** A0 today's frame; A1 plus pins; A2 plus ledger; A3 plus tree and manifest; L0, L1, L2 for preferences (global notes only, plus rule observer, plus model observer). **Metrics** for N = 1 to 4 compactions: facts recovered of 10 by kind, calls and tokens to recover, wrong answers (stale or invented, apart from "I do not have it"), hops (at most 2), frame size, tokens re-encoded. **Models, one at a time, throwaway ports:** stage 1 the small summary model (Gemma 4 E4B) writes summaries, ledgers, nodes; stage 2 a Qwen3.5-9B stand-in with `-c 16384` answers. Never 8123/8124 or the maintainer's profile, never two models together, under the heavy-step lock. Three seeds, three repeats, medians (single runs ranged 0 to 9 of 10 in PR #75). **Results:** the baseline is at its ceiling (9 of 10), so it cannot rank arms: [baseline](../evals/memory-baseline-2026-12-09.md), [NOTEBOOK](../NOTEBOOK.md).

### 12.0 Harness v2
v1's chat was small (notes 2.4k tokens after four compactions). v2 (`world_long.py`, `fillers.py`, `--window 16384`) grows a chat to a share of the window with filler tool steps, 16 to 30 questions and look-alike distractors; asked with live messages filling the window to `--fill` (default 0.82). [Long baseline](../evals/memory-baseline-2026-12-09-long.md). Open: notes past 5,000 tokens, a thinking-on row, `--window 32768` on the real model.

### 12.1 The learning harness (not run on a real model)
A synthetic student (global profile in `me/`, two chats: grade 6 maths, university science) through several compactions. By code, no judge: reading grade within 1.5 of the chat's level; gap between chats kept; bytes of another chat's folder in the prompt = 0; global profile obeyed; right lesson named; tokens of notes. Arms: P0 one global file (expected to leak), P1 per-chat folders plus `me/`, P2 plus pins. Slices 3a and 7 do not close until their arm has a real-model row.

### 12.2 Next step: public benchmarks (board C-163)
LongMemEval, LoCoMo, RULER-style needle tests, tool-use traces (BFCL, tau-bench) through the same arms; new code is a loader to a `World`. Credit licences in `THIRD_PARTY_NOTICES.md`; download outside the repo; a judge model never counts alone. See [memory-search-compare](memory-search-compare.md).

## 13. Slices
Each was a small PR from `main` with a RED test first (tests and "done" in [history](../history/memory-v2-history.md)). 0 job-to-chat link: built. 1 ledger: built. 2 eval harness: built. 3 writer sees the ledger: **not built**. 3a chat folders, `me/`, loader, migration: built (`chatdirs.py`). 3b raise limits: built (`limits.py`; arm "limits on" not run). 3c job folders in chats, rebuildable: built (`jobfolders.py`, `jobrebuild.py`). 4 tree, nodes, manifest, read path: built (`memory_tree.py`, `tree_*.py`; A3 real-model row not run). 5 Memory page: built. 6, 7 live notes, observer, promotion: built as pins P4, P7, P8. 7b chip: **not built**, folded into P8. 7c consolidation: built. 7d versioned work files: built. 8 persist mid-run state: built. 9 refresh tool list: closed. C-258 `JOB.md`, job `notes.md`, `work/`: built. Slices 4 to 9 were built against [workspaces](workspaces.md): every path goes through `ChatDirs`.

## 14. Risks
Qwen3.5-9B ignores the manifest: harness counts hops, budget counter, option B. Ledger digests miss the fact: `facts` patterns plus transcript pointer. False rule pins: verbatim only, Undo, per-chat scope, caps. Old chats get no benefit until next compaction: lazy backfill, partial ledger. Disk growth: 1 MB each, 100 MB per chat, public only. Chat deleted with jobs: guard 1. Rename migration fails half way: atomic per folder, link left, tested on a copy. Memory pressure in evals: one model, small `-c`, heavy-step lock.

## 15. What the maintainer decided (2026-12-09)
1. Node facts: the small model with the quote check; code only when it is down.
2. `claude`/`codex` writers get the ledger and features as opt-in; default local; `allowExternal` and the "this leaves your computer" label stay; narrowed by C-252 (consolidation local only).
3. An approved global note goes in `me/`, same shape as a chat folder; old `memory/` files migrated.
4. The model opens an old node with the existing `read_file` (5.5).
5. A new chat starts from `me/` only; two ways up into `me/`: the chip (not built) and the consolidation job.
6. Per-chat notes apply at once with the visible line and Undo; global only on **Keep for all chats**. 6b: generated files in old chats are versioned (8.4).
- jobs: inside their chat, several per chat; chat-less in `me/jobs/<job>/`; each keeps `job.json`; rebuild restores approvals as stored ("it was approved so they want it approved").
- job link: yes, slice 0 first ("I can ask questions about a job it runs").
- ledger, limits, eval: yes (slice 1, 7.1, section 12).

New questions go on the board, not here.
