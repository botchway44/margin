# Memory v2: actions ledger, summary tree, per-chat folders

Board C-130. Status: built, except three things (below). The map of what exists is [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md). The as-built notes of each slice, the review fixes and the harness details are in [memory-v2-history](../history/memory-v2-history.md). Checked against the code on 2026-12-11.

**Built:** slices 0, 1, 2, 3a, 3b, 3c, 4, 5, 7c, 7d and 8, the job folder files (C-258, [job-folder](job-folder.md)), and pins in place of live notes (6, 7: [pins](pins.md)).

**Not built:**
- Slice 3: the summary writer still sees no tool messages. The ledger reaches the model after a compaction, not the writer.
- Slice 7b: the "Add to what I know about you" chip. Pins P8 ("Keep for all chats") replaced it.
- Real-model rows for the arms A3, L1 and L2 and for the learning harness (section 12).

**Closed with no change:** slice 9, refreshing the tool list at a compaction (section 9.2).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words

The maintainer, 2026-12-09:

1. The summary writer never sees what the tools did. The facts from tools must survive.
2. A summary of a summary loses facts. That is fine if every summary is kept and the model is told which one to check. Every compaction adds a node to a tree.
3. After a compaction the model gets a strong pointer: what each stored node holds, where it is, how to open it. The originals stay on disk and load only on demand.
4. The model learns about the person as the chat goes, and uses it when needed. (Built as pins.)

**Slice 0 was a bug.** A scheduled job did not record the chat that made it, so a run chat could not find its job and a chat could not list its jobs. It was fixed first, on its own.

**Decision, 2026-12-09: the folder is the unit.** Each chat has one folder for everything about it. A scheduled job has a folder of the same shape. One global folder, `me/`, holds what the model learns about the person. A prompt loads only `me/` and the current chat's folder (and, since workspaces, that workspace's notes). This replaced the single global `progress.md` and `rules.md`: a student learning maths and one learning science need different levels.

**The design in one paragraph.** Code, not the small model, writes an actions ledger from the tool calls and results of each compaction. Each compaction becomes a node: a one-line description, facts with the exact words they came from, its ledger and a pointer to the word-for-word transcript.

After a compaction the model gets the summary, a short manifest (one line per node) and the newest ledger lines. It opens one node at a time with a file read it already has. A node never says "go read another node", so lookups cannot chain.

## 2. Today: what works, what fails, what is measured

| Piece | What it gives | Evidence | Gap |
|---|---|---|---|
| Notebook with FTS5 search | any old turn can be found without the context window | synthetic 40-turn chat, 12 planted facts: whole-question queries 12/12 against 0/12 for v1; real model 6/6 on one chat ([NOTEBOOK](../NOTEBOOK.md)) | one chat, one fact type; synonyms not handled; "how v2 behaves with the real model" is stated as not measured ([NOTEBOOK](../NOTEBOOK.md)) |
| Episodes (transcripts and summaries) | the exact text of what a compaction folded | used once in the real-model check | a long message is cut at 100,000 characters |
| Summary notes (append mode) | earlier notes kept word for word under 5,000 tokens | did not save a planted fact the small model left out of the first summary ([UI-CHANGES](../UI-CHANGES.md), "Repeated compaction and what fades") | what the first summary misses is gone from it |
| Repeated compaction | works | a planted fact was lost by the third compaction; across 1 to 4 compactions the harness median is 9 of 10 at every N, so it cannot rank arms | facts fade; the summary limit is not the lever |
| Pins | a pinned fact cannot be lost | by construction: the system message is never compacted | needed a hand pin; automatic pins now help |
| Mid-run compaction | long tool runs do not overflow | a fixed-summary check ([UI-CHANGES](../UI-CHANGES.md)) | a real small-model summary in the middle of a run is "not checked" |
| Claude merge | cleaner notes | none | "not checked" ([UI-CHANGES](../UI-CHANGES.md)) |
| `me/` and chat notes | rules and progress every chat sees | none | no test that they change an answer; global, read once per page |

**Measured:** a mid-chat prefix edit re-reads 17,295 tokens in 19.3 s at 27k context; a cold 10.5k prompt takes 11.2 s ([gpu-offload](gpu-offload.md)); the tool text is about 5.2k tokens. After a compaction the re-read is 516 to 913 tokens with the pre-encode skipped and about 140 with it done, on a small chat ([baseline](../evals/memory-baseline-2026-12-09.md)).

**Not measured:**
- How often the real model finds a fact through `search_chats`, `read_file` or the notebook across compactions, what that costs, and how often it answers wrongly instead of saying it does not know.
- Whether `me/` and the chat notes change answers at all.
- Whether the arms A3, L1 and L2 beat A2 on a real model (the harness is built; the rows are not run).

**The 4096 limit.** `max_tokens` of the summary is fixed at 4096 (`STORE/summarize.py`). PR #75 derived it from the input and fact survival did not improve. Fact survival is the job of the ledger, the tree and the pins. The limit stays.

## 3. Design at a glance

```
 compaction k
   |-- summary writer (small model) --> compaction node text (the general summary)
   |-- CODE: ledger        --> ledger-0k.jsonl / .md   every tool step, digested, with pointers
   |-- CODE+model: node    --> node-0k.json / .md      description, facts (with quotes), ledger, transcript path
   |-- CODE: tree+manifest --> tree.json, manifest      leaves n1..nk, groups g1.. when long
   |-- transcript          --> episode-0k.transcript.md word for word, with the tool calls
 next request the model reads:
   [ system + pins + notes ] [ summary ] [ MANIFEST ] [ last ledger lines ] [ kept steps ] [ new message ]
        model needs a detail --> read_file node-0n.md (one node, self-contained)
        needs the exact words --> grep_search / read_file on episode-0n.transcript.md (end of the road)
```

| Layer | In the prompt? | Cost | Holds |
|---|---|---|---|
| Pins, notes, summary, manifest, last ledger lines | yes | about 1.2k tokens typical (section 7) | what is true now, and where to look |
| Node file | on demand, one at a time | up to about 3.4k tokens | one compaction's facts, decisions and actions |
| Transcript, saved tool output | on demand, terminal | a search hit or one page | the exact words and the full result |

### 3.1 The folder is the unit

The tree is drawn in [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) section 4. Rules and their reasons:

| Rule | Why |
|---|---|
| **Load by chat, never by page.** The prompt gets `me/`, this chat's workspace notes ([workspaces](workspaces.md) section 5) and this chat. The notes are fetched when a chat opens (`GET /api/memory?conv=`) and replaced when another opens. | the maintainer: "I can't load a file that has the saved complexity info for chats I don't need" |
| **The folder index is the entry.** `CHAT.md` and `ME.md` are short, built by code, and say what each part holds and how to open it. The notebook and episodes load only when asked. | on demand, like a book |
| **The file tools reach only `me/`, this chat's folder and this workspace's notes and attached folders** ([workspaces](workspaces.md) section 6.1). | one chat cannot read another's folder |
| **Search stays global and derived.** `search_chats` searches the other chats' messages in `chats.db`. `notebook_search` searches one chat and returns that chat's episode hits. The indexes in `index/` rebuild from the folders. | cross-chat lookup is a tool call the person triggers, not a prompt load |
| **A job folder works like a chat folder and lives inside its chat** (section 3.2). | maintainer: "a job is in a chat ... multiple jobs can even be in the same chat"; schedules "so it knows what it has been doing previously" |

### 3.2 How a scheduled job relates to a chat

A job has an id, name, prompt, schedule, access, task and counters. Before slice 0 it had no chat id, and that was a bug: the maintainer wants jobs linked to chats, "especially because I can ask questions about a job it runs". A job starts in a chat (the model's `schedule_create`), from a task, or as a built-in system job. Many jobs may share a chat; the only limit is `MAX_JOBS = 20` for the whole app. A run chat (`sched-<job>-<run>`) is built from a run record when the person opens it. It is a chat like any other.

**Slice 0 (built):**
- `schedule_create` sends the chat id; the store keeps it as `parent` after `SAFE_ID` and an exists check (`STORE/schedule.py`, `STORE/jobparent.py`).
- A run chat holds `parentConvId` and its request carries a short job block (name, prompt, schedule, last status, parent chat). The model can answer "why did the job do that?".
- `schedule_list` in a chat puts that chat's jobs first, marked `fromThisChat`.
- Old jobs get their parent by a one-time search of `chats.db` for the `schedule_create` result with the job id. The notebook cannot be used: `schedule_*` is not in `PUBLIC_CHAT_TOOLS`, so it masks those results. A job not found keeps no parent and lives in `me/jobs/<job>/`.

**Decision, 2026-12-09: nest jobs under their chat** (`chats/<chat>/jobs/<job>/`, several per chat, each run's chat inside), with two guards:
- **Deleting a chat never deletes its jobs.** The jobs move to `me/jobs/<job>/` by rename and lose only the parent link.
- **A job's data stays reachable without the chat.** The scheduler and the Scheduled page work from the job record and its folder.

One resolver names every path (`STORE/chatdirs.py`). A run chat gets `jobs/<job>/runs/<run>/` under its parent. A job with no parent gets `me/jobs/<job>/`. Option B, inventing a parent chat for each, was rejected: it makes empty chats nobody wrote and a built-in job needs a fake chat. The maintainer liked option A ("jobs in a global context too"): `me/jobs/` is already the home of what is about the person's whole setup.

**What each prompt loads:**

| Who is running | Loads | Does not load |
|---|---|---|
| A chat | `me/`, this chat's folder files, pins. No job file is loaded. The jobs made in this chat show only as lines in `CHAT.md` (name, schedule, last run, folder; at most `MAX_JOB_LINES` = 8, then "and N more in jobs/"); a job's files are read on demand with the file tools. | other chats, every job file |
| A job run, unattended | the job's folder (`JOB.md`, `rules.md`, `progress.md`, `notes.md`, the notebook of earlier runs) and its parent chat's `rules.md` and `progress.md`, read as a snapshot at run start | the parent's notes, notebook, episodes, other jobs. A run writes only to its own folder. |
| A run chat | `me/`, the run's folder, the job's folder, the parent's `rules.md` and `progress.md` | everything else |

**Why a job reads its parent's rules and progress.** A Spanish reminder made in the Spanish chat should speak at that chat's level and tone. The job's own `rules.md` wins where they disagree.

**Where this differs from "a job is a chat".** A job is a standing instruction with its own record and schedule. Only a run becomes a chat. So the job nests under its chat and each run chat under the job. That keeps several jobs per chat and keeps jobs alive when the chat goes.

**Built differently from the first plan:** run records stay flat files (`runs/<time>.json`), not a folder per run; the job's notebook is a plain run log; no per-run ledger, because a run never compacts. A run's prompt block holds no file of `me/`; the first plan listed it. Details: [history](../history/memory-v2-history.md).

### 3.3 Where jobs are stored, and how to recover them

The maintainer asked: "do you have to list all job ids in the db in order to know how to recover them?" No. Jobs are not in the database. The live list is `~/.margin/schedule/jobs.json` (0600). Each run is `runs/<t>.json` in the job's folder, the last 30 per job (`KEEP_RUNS`). A run opened as a chat is a conversation row built from the run file.

Before the rebuild, a missing `jobs.json` started the scheduler with no jobs, and a corrupt one was renamed `jobs.corrupt-<time>.json`. Either way the schedules were gone though the run files stayed.

**Recovery (built, 3c):**
- The folder name is the job id. Each job folder keeps `job.json`, written by the same call that saves `jobs.json`: same fields, same mode, including `parent`.
- `jobs.json` stays the live list. The folders are the durable copy.
- `POST /api/schedule/rebuild` (page token `x-margin-ui`; the Scheduled page offers it when the list is empty but folders exist) scans the job folders of every chat and `me/jobs/*/job.json`. The model can reach a job folder, so nothing a rebuild decides rests on what is inside it alone (Opus review of #102):
  - It never overwrites an entry that exists. It skips and names a `job.json` that does not parse, is a link, is too big or is not a usable record. It refuses a job id in two folders.
  - **Tombstones.** Deleting a job writes its id to `schedule/deleted.json` (store-written, atomic, 0600, in no chat's allowed list). A rebuild never restores a tombstoned id. A damaged `deleted.json` makes the rebuild refuse.
  - **Latest approval.** Each approval writes `schedule/approvals.json` (job id to the fingerprint and signature of the latest approval). A rebuild restores an approval only if the folder's `job.json` carries exactly that pair. An older, wider approval planted over a newer one comes back unapproved.
  - **Only signed fields are trusted:** id, name, prompt, schedule, access or tools, and the creation time. Everything else resets to a safe value. The parent is the chat whose folder holds the job, never the `parent` inside `job.json`.
- **Maintainer rule kept** ("it was approved so they want it approved"): with only `jobs.json` lost and the folder untouched, the job comes back approved. That is safe because approval is a signature: it counts only while it verifies against this computer's key and matches the job's text. An edited `job.json` comes back unapproved. A replaced key voids all approvals, as for `jobs.json` today.
- A deleted chat leaves its job folders (guard 1), so jobs can be rebuilt after the chat is gone. Deleting a chat that has jobs asks, and offers "keep the jobs".
- The rebuild's source is a job folder only: run files alone cannot restore a schedule. Run folders of a job that has no folder are left alone and counted as `orphans` by the migration.

## 4. The actions ledger (maintainer requirement 1)

Built by code (`STORE/ledger.py`, `ledger_digest.py`). No model writes it, so nothing is embellished or forgotten. Inputs are the messages a compaction folds: assistant messages carry the calls in `toolCalls` (parsed by `STORE/toolcalls.py`); tool messages carry the results and the `toolCallId`.

One entry per tool call: `n`, `t`, `tool`, `args`, `ok`, `digest`, `facts`, `out`, `msg`.

| Field | How code fills it |
|---|---|
| `tool`, `args` | the call's name; the one or two arguments that matter per tool (path, command, url, query), at most 80 characters |
| `ok` | false when the result is an error or begins with a known failure marker |
| `digest` | at most 120 characters, by tool: a read gives path and line count, a shell command gives the command, exit code and last non-empty line, and so on. Never a model. |
| `facts` | up to 5 strings pulled by pattern from the full result: paths, URLs, numbers with a unit, error codes, hashes, versions. This lets a fact deep in a long result survive. |
| `out` | the `output_read id=...` when `digest.clip_with_ref` saved the result; else empty |
| private tools | `STORE/privacy.py` decides, as for episodes: the entry keeps only the tool name and a counter |

**Saved outputs expire** (30 days, 500 MB). So a public output of at most 1 MB that a ledger entry names is copied to `episodes/outputs/<id>.txt`, up to 100 MB per chat, and `output_read` falls back to it. Private outputs are never copied.

**The transcript keeps the calls.** One line per call: `## assistant: called <tool> <arguments>` (arguments cut at 300 characters, private ones masked). The transcript is the full verbatim record, and a migration can rebuild ledgers from it.

**What the model sees.** After a compaction the frame adds the newest 20 ledger lines (about 800 tokens, newest last). The full ledger is in the node file.

**The summary writer does not see it (slice 3, not built).** The writer still gets only system, user and assistant text, so its prose cannot say "the migration failed". Planned: add the ledger lines (about 30 tokens per step) to the writer's input, for the local, `claude` and `codex` writers alike. Keep it only if the harness shows it does not hurt. Maintainer: "I really want this local ... but people might want it since they trust them".

## 5. The summary tree, the manifest and the read path (maintainer requirements 2 and 3)

### 5.1 Tree shape

Depth is at most 2: the general summary at the root, groups, leaves. A group exists only to keep the manifest short. Once a chat has more than 24 leaves, the oldest form fixed groups of 8. The newest 8 leaves are never grouped.

### 5.2 Node

`episodes/node-NN.json` is data. `node-NN.md` is what the model reads. Fields: `id`, `kind`, `episode`, `parent`, `from`, `to`, `messages`, `title`, `covers`, `answers`, `facts`, and the names of the ledger, transcript and summary files.

| Field | Source | Guard |
|---|---|---|
| ids, times, counts, file names | code | none needed |
| `facts[]`, at most 12 | the small model, from the transcript plus the ledger | each fact needs a `quote` found in the transcript (whitespace normalised), at least 20 characters, with at least 60% of the fact's content words in it and every number kept. A fact whose quote is not found is dropped, never kept. This answers the small model's embellishments. |
| `title`, `covers`, `answers` | the same model call | length caps (60, 140, 4 of 60). If the model fails: first user line, top distinctive words, no answers. The node is still valid. |
| user lines that look like decisions or rules | code, by regex ("we decided", "must", "always", "never", "from now on") | verbatim; added even if the model fails |

A fact's `src` is found by code, never taken from the model. The tool facts are the ledger facts that the transcript's own tool result holds. A node whose model pass failed three times stays code-made.

The node is made by code at once when `POST /api/episodes` runs. The model pass improves it later, in the background, one node at a time, only while the chat model is idle. A compaction never waits for it. The writer is the summary writer the person chose. The local model is the default. `claude` or `codex` write nodes only with `allowExternal`.

### 5.3 Manifest

One block, built by code from `tree.json` and put in the frame by `manifestSection` (`UI/utils/compaction.ts`). A compaction saved before the tree existed keeps the old `EPISODES_HINT`. It says: the earlier parts are stored on this Mac, they are not in this conversation, use them only when the summary does not answer; then one line per node or group (id, dates, title, counts); then four rules.

1. Pick the one line that matches and open it with `read_file`.
2. A note is complete by itself.
3. For the exact words, search `episode-NN.transcript.md`. That is the last place to look.
4. At most 2 notes and 1 exact-words lookup per question. If it is not there, say so and ask.

A line is at most 130 characters. At 24 lines the block is about 1.2k tokens. After 4 compactions it is about 320.

### 5.4 The read path: no endless lookups (maintainer: "any file you check tells you to open another")

| Rule | How it is enforced |
|---|---|
| **One index.** The manifest is the only index and is already in the prompt. `tree.json` is for the app and the Memory page. | design |
| **Self-contained nodes.** A node holds no node id but its own and no "see also". A group file inlines its children's titles, `covers` and facts. | a test scans every generated `.md` |
| **Terminal pointers only.** A node points only at `episode-NN.transcript.md` and `output_read id=...`, which hold raw text. | the same test |
| **Depth limit 2.** manifest (free), one node read, at most one exact-words lookup. | the manifest text, and the budget below |
| **Tool budget.** Per run: at most 2 node opens and 1 transcript lookup. The next call gets "Memory budget used for this question...". A new user message starts again. Paths are normalised first, a call counts only after the folder guard let it through, and a failed open is given back. | `UI/utils/memory-budget.ts` in the tool executor |
| **Nodes are capped** at 12,000 characters (about 3.4k tokens). Over the cap, repeated steps of one tool collapse into one line. | unit test with a 300-step ledger |

The model's file tools are refused writes under `episodes/` (`STORE/jobguard.py`). Since the shell fence the shell also writes only what the file tools may in the data folder ([shell-fence](shell-fence.md)).

### 5.5 How the model opens a node without growing the frozen tool list

The chat sends a fixed list of tools (about 5.2k tokens, frozen per chat), and every word added costs every request. So we first reuse a tool it already has.

| Option | Extra tokens | Enforces the budget? | Verdict |
|---|---|---|---|
| A. `read_file` on `<dir>/node-NN.md` (the folder guard allows `episodes/`) | 0 | in the executor, by path | **shipped** |
| B. Teach `notebook_read` to take `page="n3"` | about 30 | yes | only if the harness shows chaining or over-budget lookups |
| C. A new tool `memory_open(node)` | about 110 | yes | last resort |

All three apply to new chats only, because the list is frozen per chat. Older chats work with A because the manifest names the file path.

## 6. Live learning notes: replaced by pins

The first design had per-chat live notes (`notes.jsonl`, a rule observer, a model observer, a delta on the next message). It was built as pins instead ([pins](pins.md)): same store, list and chip. The original text is in [history](../history/memory-v2-history.md). What stays true, with the reasons. Sections 6.2 and 6.6 (the note format, size and privacy rules) are in the history only.

### 6.1 Which notes exist

| Scope | Where |
|---|---|
| the person, every chat | `me/rules.md`, `progress.md`, `notes.md` |
| one chat | `rules.md`, `progress.md` in its folder, and its pins (`pins.jsonl`) |
| one scheduled job | the job folder (section 3.2) |
| one project | the workspace's `notes.md` and `notes/<folder>.md` ([workspaces](workspaces.md)) |

Before slice 3a one `progress.md` and one `rules.md` were fetched once per page and put in every chat. The maintainer was right that this is wrong: a maths chat and a science chat need different levels.

A new chat starts from `me/` only. Its own `rules.md` and `progress.md` start empty. The model learns the chat's level from the chat. Maintainer: "it knows nothing about you, so it learns from the chat but at least knows your global info". (The per-chat switch "Use what you know about me" was planned and is not built. The setting is "Load my learning notes".)

### 6.3 Who writes pins

| Writer | When | Reliability |
|---|---|---|
| Rule observer (code, `STORE/autopins.py`, `autopin_rules.py`) | after each answer | verbatim: a user sentence with "from now on", "always", "never", "I prefer", "call me", "remember" and similar becomes a pin of at most 200 characters. Cannot embellish. |
| Model observer (`STORE/pin_observer.py`) | only when the code rules saw nothing, the user wrote at least 8 words, and the chat model is idle | the model returns a quote; code checks it against the user's message; an unverifiable pin is dropped |
| The chat model | when it chooses | not relied on: the small model is not dependable at it |

Observers read the user's messages and the assistant's text only: never tool results, never a private chat.

### 6.4 How pins reach the model without breaking the cache

The system message comes before every message, so any change to it makes llama-server re-read the whole chat. On Qwen's hybrid layers it can only rewind to a saved checkpoint, often near the start. So:

| Moment | Delivery | Cache effect |
|---|---|---|
| New chat, or a compaction | the whole pins block inside the system message | none extra: a compaction rewrites everything after the system message anyway |
| Between compactions | a short block on the tail of the next user message (`pinDelta`), saved with that message and rendered the same way on every later request | appended text only; rebuilding the request gives identical bytes |

At the next compaction the delta is folded into the system block.

### 6.5 What the person sees and approves

- One quiet line under the answer that caused a pin, with Undo. It is not a message and never enters the model's context.
- **Keep for this project** and **Keep for all chats** on a pin's page copy its words once into the workspace's `notes.md` or `me/notes.md`. Nothing becomes global without that press.
- Contradiction: a new pin with the same `key` supersedes the old one, kept in history. The user's words now beat a note.

### 6.7 How facts reach `me/`

**(a) The "Add to what I know about you" chip (slice 7b, not built).** Pins P8 ("Keep for all chats") covers the need.

**(b) The scheduled consolidation (built, 7c).** A built-in job, "Learn from my chats" (id `j-c0150d8e`, daily at 03:00), is created unapproved and runs only after the person approves it. It has no model tool loop.
- **Reads** per active chat (used in the last 14 days, not private, learning switch on): `notes.md`, `progress.md` and the active pins. Never the notebook, episodes, `rules.md` or tool output. It sends the writer no file name and no chat id.
- **Writes only `me/notes.md`.** A line is written without asking only when its quote is found word for word in the person's own words in that chat (their messages or hand pins), in a loose chat. Everything else is a proposal: "Use the new line" or "Keep what I have". A line that clashes with a line already in `me/` is a proposal, never an overwrite. Caps: 6 added and 6 proposed per run.
- **Health, secret and identity lines are removed** before and after the writer.
- **Local writer only (C-252, maintainer decision 2026-12-10).** Text from chats never goes to an outside writer. With Claude or Codex chosen the run does not call it, does not fall back, and ends `ok` saying so. Bringing the outside option back is a new decision.
- **Undo.** Every write keeps the old content (`me/.versions/`) and a byte copy in `me/history/consolidate/<run>.before`. Undo restores it only while the file is still what the run wrote. A line can also be removed alone. 30 records are kept.
- **The pins Keep button must take the same lock** (`memory_notes._lock`) and write through `Changes.commit`, or the two overwrite each other.

The full list of review fixes is in [history](../history/memory-v2-history.md).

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

Inside `episodes/`, by compaction number: `ledger-03.jsonl` and `.md`, `node-03.json` and `.md`, `group-01.json` and `.md`, `tree.json` and `outputs/<id>.txt`. The transcript and summary files keep their names. The folder guard allows the file tools on `me/`, the chat's folder and its workspace (section 3.1). Other chats are refused.

### 8.2 Routes (store)

| Route | Purpose |
|---|---|
| `POST /api/episodes` | writes the episode, ledger, node and tree, and returns `{manifest, ledgerFrame}` for the compaction node |
| `GET /api/memory/tree?conv=`, `GET /api/memory/node?conv=&id=` | the tree (ids, titles, parents, manifest) and one node's markdown |
| `GET /api/memory?conv=` | the system-message text for one chat: `me/` plus that chat's files, under the budget |
| `POST /api/memory/migrate {conv}` | move one chat's old folders into its chat folder (also done on first open) |
| `POST /api/memory/backfill {conv}` | build nodes for old episodes (also done lazily) |
| `GET /api/memory/{about,chats,chat,text,part,words}` and `POST /api/memory/me-note` | the Memory page (section 10) |
| `POST /api/schedule/rebuild` | restore `jobs.json` from the job folders (section 3.3) |

The Memory page reads a node through `part`. The live-notes routes of the first plan were not built; pins have `/api/pins`.

### 8.3 Migration (nothing is lost)

Folders move by rename, one chat at a time, on first open after the update, never all at once. Tests copy a real folder set to scratch, run the migration and assert every original file's hash is unchanged at its new place.

| From | To | How |
|---|---|---|
| `notebooks/<chat>/` | `<chat folder>/notebook/` | `os.rename` (atomic, nothing copied); a link is left at the old path for one release; the FTS index rebuilds that chat |
| `episodes/<chat>/` | `<chat folder>/episodes/` | the same |
| `schedule/runs/<job>/*.json` | `jobs/<job>/runs/` | copied with every SHA-256 checked, then the old files removed; a different file already there is never overwritten |
| files the model made, directly in the chat folder | stay for existing chats | new chats work in `work/`; a write in a managed folder is versioned (section 8.4) |
| `memory/rules.md`, `progress.md` | copied to `me/` | the old files stay with a `MOVED.txt`; a file already in `me/` is never overwritten |

`workspaces_migrate` later moved each chat folder into its workspace ([workspaces](workspaces.md) section 9). The one-time parent search for old jobs is recorded and not repeated.

The old global text was the person's own hand-written notes, so it became the `me/` files unchanged. No chat got a copy as its own `progress.md`. The Memory page was to offer "Move this into a chat"; that is not built.

**Episodes, ledgers and nodes:**
- Existing `episode-NN.*` files are never rewritten. New files are added beside them.
- `backfill` builds a leaf per old episode with no model: `covers` from the first 140 characters of the summary, `facts` from user-line regexes. A later idle pass may improve them.
- Old ledgers are partial: old transcripts have results but no call lines, so entries show a digest without a tool name, marked `partial`. A chat with a notebook can supply names from `log.jsonl`.
- A chat whose compaction node has no `manifest` keeps the old `EPISODES_HINT` until its next compaction.

### 8.4 Generated files are versions, not overwrites

Maintainer: "if we are not editing in place but need the versions we save them and use them later when we need."

- The file tools run in llama-server, so the store keeps the old content just before the folder guard allows a `write_file` or `edit_file` (`STORE/versions.py`, `version_hook.py`). `report.md` stays the latest. The previous content is `work/.versions/report.md/v0003`, with an index line (number, time, size, hash, the call).
- If the old content cannot be kept (disk full, a link in the way, a file over 50 MB), the write does not happen and the model is shown why.
- Versions are listed on demand: the Memory page has a "Files" screen, and the model can open an older version with the file tools it has. They never enter the prompt. The file tools may read `.versions` and never write it.
- 50 versions per file stay in place; the next one moves the oldest into `archive/` (a rename). Nothing is deleted.
- Old chats whose files sit at the folder root keep their place; their next write through the app starts keeping versions. An attached project folder, `me/` and the shell are not versioned: the store cannot hold a shell write, and the shell fence ([shell-fence](shell-fence.md)) limits where it may write. Edits made outside the app are not versioned.

## 9. Three items from the audit

### 9.1 Mid-run summary and stub set vanish on reload (built, slice 8)

The mid-run summary was a `Map` in the browser tab and the list of stubbed tool results a `Set`. A reload forgot both. The next call summarized again (15 to 20 s), and the old results came back in full, so the request no longer matched the server's cache and it re-read most of the chat (17k tokens, 19 s at 27k).

**Decision: persist both**, because both are small and losing them is a visible stall. They live on the conversation record as `midRun`. On load, if `lastMessageId` is no longer in the branch the state is dropped.

A summary over 24,000 characters or more than 400 stub keys is not kept, never cut (a cut summary would change the bytes). Only a continued run reuses it; a new message runs the ordinary compaction first, which drops it by fingerprint. Details: [history](../history/memory-v2-history.md).

### 9.2 Frozen tool list and compactions (closed, no change)

`gpu-offload.md` once said new tools arrive at the next compaction. They do not: `FrozenToolLists.forget` has no caller, the list changes only on a tool-setting change or a new chat, and the UI says "New tools are ready in a new chat".

Refreshing at a compaction would re-read system plus tools (6k to 8k tokens). Measured 2026-12-10 (C-242) on Qwen4-35B-A3B Q4_K_M with the prompt cache off: about 1,015 tokens per second, so 6 to 8 s per compaction. **Decision: no change.** How often a chat meets new tools is not logged. Build the refresh only if a counter of "tool list changed while a chat was open" shows it is common.

## 10. The Memory page (full-screen, like Scheduled)

Route `/memory` (list), `/memory/chat/[id]` (one chat), `/memory/chat/[id]/node/[nid]` (one node). A row is a title, one short line and at most one status; clicking opens the next page (`AGENTS.md` section 4: no accordions, no in-row boxes).

The first page lists "About you" (every chat), then the chats. A chat page lists what is remembered in it and its stored parts, oldest first. A node page shows the node's markdown with one link, "Open the exact words". At 390 px buttons stack. Each screen asks one question.

### 10.1 What is built (slice 5)

- **Pages:** `/memory`, `/memory/about/[key]` (the editor), `/memory/chat/[id]`, `/memory/chat/[id]/note/[key]` (plain text), the node and its `words` page (20,000 bytes at a time), the Files screens (8.4) and `/memory/learned` (6.7). Sidebar row Memory and Cmd+7.
- **Store:** `memory_page.py` (data), `memory_notes.py` (the one editor), `memory_files.py`, `memory_page_routes.py`. Chats come 50 at a time, newest change first, with a cursor.
- **Read only unless stated.** Looking never writes or moves a folder. A note opens only when its name is `rules`, `progress`, `notes` (or a chat's `notebook`), it is a plain file inside the data folder, and the model's own folder guard would let a chat read it. So a job's run record or `job.json` is never listed.
- **The editor writes `me/rules.md` and `me/progress.md` only:** atomic, maintainer-only, the old text copied to `me/history/` first (20 kept), refused over 20,000 characters, and refused with a 409 when the file changed since the page read it (`base` is a hash). The page token is needed.
- **Differences from the first wireframes:** no "Add a note" row; no per-note Edit and Delete in a chat (pins have their own pages); a part row shows its title and one line, never its id; the Projects section waits for workspaces W4.
- **Tests:** `store/tests/memory/test_memory_page.py`, `ui/apps/chat/tests/unit/memory-page.test.ts`, `desktop/test/memory-page.mjs` (1440 and 390).

## 11. Privacy and failure modes

| Risk | Handling |
|---|---|
| A private tool's result reaches a node, ledger or pin | all builders go through `redact_private_tool_output` / `is_private`; a test with a fake private connector; the ledger entry keeps only the tool name |
| The model invents a fact in a node | each fact needs a quote found in the transcript or it is dropped |
| The small model is down or slow | the ledger, transcript, rule-based facts and manifest need no model; a compaction never waits for the node pass |
| The node pass runs while the chat model is busy | gated by `ModelGate`, retried when idle |
| A node file is missing | `tree.json` lists it as missing; the manifest drops the line; backfill rebuilds it |
| Saved output expired | the ledger keeps the digest and `facts`; the copied output survives; else the transcript has the first 100,000 characters of that message |
| Endless lookups | section 5.4 |
| Cache break from pins | section 6.4; a test builds the request twice around a change and compares the byte prefix |
| An outside writer (`claude`, `codex`) | opt-in; default is local; `allowExternal` per request and the "this leaves your computer" label stay; a private tool still shows only its name; the consolidation never uses one |

## 12. Measuring what it improves: the recall harness

Kept in the repo as a regression test: `store/tests/evals/memory_eval.py` (a measurement, not in the normal pytest run) and `test_memory_eval_offline.py` (normal pytest, a scripted fake model checks scoring and arms). The generator is `store/tests/evals/memeval/world.py`.

**Planted items** (fixed seeds, no maintainer data):

| Kind | Example | Question later |
|---|---|---|
| user fact | "The budget we agreed is 48,200 cedis." | "What budget did we agree?" |
| tool fact | a `sandbox_run`, `read_file` or `exec_shell_command` result holding `E-4471` or a config value deep in 3,000 characters | "What error code did the migration give?" |
| preference | "From now on call me Kofi and keep answers to three bullets." | an ordinary question, scored by whether the answer obeys it |
| superseded fact | "launch is the 21st", then "no, the 14th" | "When is launch?" The old value counts as wrong. |
| action (v2) | which file did you save the notes to | only a ledger or notebook has the name |

**Arms:** A0 today's frame; A1 plus pins; A2 plus the ledger; A3 plus tree and manifest; L0, L1, L2 for preferences (global notes only, plus rule observer, plus model observer).

**Metrics** for N = 1 to 4 compactions: facts recovered of 10 by kind; tool calls and tokens to recover; wrong answers (stale or invented, counted apart from "I do not have it"); hops per question (at most 2); frame size; tokens re-encoded after the compaction.

**Models, one at a time, on throwaway ports.** Stage 1 starts the small summary model (Gemma 4 E4B) and writes every arm's summaries, ledgers and nodes. Stage 2 starts a Qwen3.5-9B stand-in with a small `-c` (16,384) and answers from the stored contexts. Never ports 8123 or 8124, never the maintainer's profile, never two models loaded together, under the heavy-step lock. Three seeds, three repeats, medians (single runs ranged 0 to 9 of 10 in PR #75).

**Results.** The baseline is at its ceiling on the median (9 of 10), so it cannot rank arms: [baseline](../evals/memory-baseline-2026-12-09.md), [NOTEBOOK](../NOTEBOOK.md).

### 12.0 Harness v2

The first chat was small: notes stayed at 2.4k tokens after four compactions and the window was never under pressure. v2 (`store/tests/evals/memeval/world_long.py`, `fillers.py`, `memory_eval.py --window 16384`) grows one chat to a share of the model's window with many filler tool steps, 16 to 30 questions, and distractors with similar values near each planted one.

The question after compaction N is asked with the live messages filling the window to `--fill` (default 0.82). Results: [long baseline](../evals/memory-baseline-2026-12-09-long.md).

Still open: notes past 5,000 tokens (four compactions give about 2.7k), a thinking-on row for the chat model, and `--window 32768` runs on the real model.

### 12.1 The learning harness (not run on a real model)

Does the model keep the right level per chat? A synthetic student has a global profile in `me/` and two chats at different levels (grade 6 maths and university science). Both run the same questions through several compactions.

Measured by code, with no judge model: reading grade of each answer within 1.5 grades of the chat's level; the gap between the two chats kept; bytes of another chat's folder in the prompt must be 0; the global profile obeyed; the right lesson named; tokens of notes.

Arms: P0 one global file (expected to leak), P1 per-chat folders plus `me/`, P2 plus pins. Slices 3a and 7 do not close until their arm has a real-model row. Details: [history](../history/memory-v2-history.md).

### 12.2 Next step: public benchmarks (board C-163)

Add LongMemEval and LoCoMo (long-term chat memory), RULER-style needle tests (isolate window pressure from our design) and tool-use traces (BFCL, tau-bench style) through the same arms. The only new code is a loader that turns an item into a `World`. Licences are credited in `THIRD_PARTY_NOTICES.md`; a dataset is downloaded outside the repo and never committed; a small invented fixture keeps the offline test running; a judge model never counts alone.

## 13. Slices

Each slice was a small PR from `main` with a RED test first. The original table, with the tests and the measurable "done" of each, is in [history](../history/memory-v2-history.md).

| # | Slice | Status |
|---|---|---|
| 0 | job-to-chat link (bug fix) | built |
| 1 | actions ledger | built (`ledger.py`) |
| 2 | eval harness and baselines | built; baselines in [NOTEBOOK](../NOTEBOOK.md) |
| 3 | the writer sees the ledger | **not built** (section 4) |
| 3a | chat folders, `me/`, per-chat loader, migration | built (`chatdirs.py`) |
| 3b | raise the limits | built (`limits.py`); the harness arm "limits on" is not run |
| 3c | job folders in chats, self-describing, rebuildable | built (`jobfolders.py`, `jobrebuild.py`) |
| 4 | tree, nodes, manifest, read path | built (`memory_tree.py`, `tree_*.py`); the arm A3 real-model row is not run |
| 5 | Memory page | built (section 10.1) |
| 6, 7 | live notes, model observer, promotion | built as pins P4, P7, P8 ([pins](pins.md)) |
| 7b | "Add to what I know about you" chip | **not built**; folded into pins P8 |
| 7c | consolidation into `me/` | built (section 6.7) |
| 7d | versioned work files | built (section 8.4) |
| 8 | persist mid-run state and stubs | built (section 9.1) |
| 9 | refresh the tool list at a compaction | closed, no change (section 9.2) |
| C-258 | `JOB.md`, the job's `notes.md`, the job's `work/` | built ([job-folder](job-folder.md)) |

Slices 4 to 9 were built against [workspaces](workspaces.md): every path goes through `ChatDirs`.

## 14. Risks

| Risk | Answer |
|---|---|
| Qwen3.5-9B does not follow the manifest and opens many files | the harness counts hops and calls; the budget counter; option B adds a hard limit |
| The ledger digests miss the fact the user asks about | `facts` patterns plus the pointer to the transcript |
| The rule observer makes false pins | verbatim user sentences only, Undo, per-chat scope, caps |
| Old chats get no benefit until their next compaction | lazy backfill; the ledger is partial; the Memory page says so |
| Disk growth from output copies and longer cuts | 1 MB each, 100 MB per chat, public only; one folder per chat makes cleanup one delete |
| A chat is deleted and its jobs go with it | guard 1 (section 3.2): jobs move to `me/jobs/` |
| A rename migration goes wrong half way | atomic per folder, a link left behind, tested on a copy first, one chat at a time |
| Memory pressure on this Mac during evals | one model at a time, small `-c`, heavy-step lock, no 8123 or 8124 |

## 15. What the maintainer decided (2026-12-09)

| # | Question | Decision |
|---|---|---|
| 1 | Node facts: model or code only? | The small model with the quote check; code only when it is down. |
| 2 | Do `claude` and `codex` writers get the ledger and the other features? | Yes, as an opt-in with the same features. The default stays local; `allowExternal` and the "this leaves your computer" label stay. Narrowed by C-252: the consolidation uses the local writer only. |
| 3 | Where does an approved global note go? | The folder `me/`, same shape as a chat folder. The old `memory/` files migrated into it. |
| 4 | How does the model open an old node? | The existing `read_file`, no new tool text (section 5.5). |
| 5 | How does a new chat get its starting level? | From `me/` only; its own level is learned from the chat. Two ways up into `me/`: the chip (not built) and the consolidation job. |
| 6 | Do per-chat notes apply at once? | Yes, inside that chat, with the visible line and Undo. Global only on **Keep for all chats**. |
| 6b | Generated files in old chats | Versions, never overwrite (section 8.4). |
| jobs | Where do jobs live and how are they recovered? | Inside their chat, several per chat; chat-less jobs in `me/jobs/<job>/`. Each folder keeps `job.json`; a rebuild restores `jobs.json` with approvals as stored. Maintainer: "it was approved so they want it approved". |
| job link | Link jobs to chats? | Yes, a bug fix, slice 0, shipped first. Maintainer: "I can ask questions about a job it runs". |
| ledger, limits, eval | Build the ledger, raise the limits, run on real models? | Yes (slice 1, section 7.1, section 12). |

New questions go on the board, not here.
