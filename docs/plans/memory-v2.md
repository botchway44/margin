# Memory v2: actions ledger, summary tree, live learning notes

Board C-130. Plan only: no app code in this PR. Read [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) first: it is the map of what exists, with `file:line`. Every claim about today's code below was checked against `origin/main` at 9415a53.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words

The owner, 2026-12-09, in short:

1. The summary writer never sees what the tools did. It must be told, and the facts from tools must survive.
2. A summary of a summary loses facts. That is acceptable if every summary is kept, and the model can be told which one to check. Every compaction should add a node to a tree.
3. After a compaction the model gets a strong pointer: what each stored node holds, where it is, how to open it, when to use it. The originals stay on disk and load only on demand.
4. Learning notes are what the model learns about the user in a chat. It takes them as the chat goes, and uses them when needed.

**First, a bug (slice 0):** a scheduled job does not record the chat that made it, so a run chat cannot find its job's chat and the chat cannot list its jobs. This is fixed on its own, before any memory work.

**Owner decision, 2026-12-09: the folder is the unit.** Each chat gets one folder that holds everything about it (notebook, rules, progress, notes, episodes, ledger, tree nodes, run logs, generated files). A scheduled job gets a folder of the same shape. There is **one global folder of the same shape** for what the model learns about the person. Only the global folder and the current chat's folder are ever loaded into a prompt; other chats' files are never read. This replaces the single global `progress.md` and `rules.md` (a student learning maths and one learning science need different levels, and today both get the same file).

The design, in one paragraph. **Code, not the small model, writes an actions ledger** from the tool calls and results of each compaction (tool, short arguments, outcome, a short digest, a pointer to the full saved output). Each compaction becomes a **node** in a tree: a one-line description, a list of facts and decisions (each with the exact words they came from), its ledger and a pointer to the word-for-word transcript. After a compaction the model gets the general summary, a short **manifest** (one line per node) and the latest ledger lines. It opens **one node at a time** with a file read it already has. A node never says "go read another node", so lookups cannot chain. **Live notes** are kept per chat in a file the person can read and edit. They enter the prompt only at a compaction or a new chat (so the cache stays valid), and in between as a small block on the tail of the next message. A note becomes global only when the person approves it.

## 2. Today: what works, what fails, what is measured

| Piece | What it gives | Evidence | Gap |
|---|---|---|---|
| Notebook + FTS5 search | any old turn can be found without the context window | synthetic 40-turn chat, 12 planted facts: whole-question queries 12/12 vs 0/12 for v1 (`docs/NOTEBOOK.md:58`); real model 6/6 on one chat (`:71`) | one chat, one fact type; synonyms not handled; "how v2 behaves with the real model" is stated as not measured (`:67`) |
| Episodes (transcripts + summaries) | exact text of what a compaction folded | the real-model check above used them once (`grep_search`) | transcript had tool **results** but not the **calls** (fixed by slice 1: one line per call); a long result is cut at 20,000 chars |
| Summary notes (append mode) | earlier notes kept word for word under 5000 tokens | did NOT save a planted fact: the small model left it out of the first summary (`docs/UI-CHANGES.md:113`) | what the first summary misses is gone from the summary |
| Repeated compaction | works | four in a row all answered (`UI-CHANGES.md:98`); planted fact lost by the 3rd (`:99-100`); PR #75: 4 compactions keep a median 4 of 10 facts before, 2 of 10 after a limit change (noisy, 0 to 9 on the same size) | facts fade; the limit is not the lever |
| Pins | a pinned fact cannot be lost | by construction (system message is never compacted; the pins block is built in `UI/utils/pins-block.ts` and held by `UI/services/pins.service.ts`) | the person must pin by hand |
| Global notes `rules.md`, `progress.md` | rules and progress every chat sees | none | no A/B that they change an answer; **global**, read once per page |
| Mid-run compaction | long tool runs do not overflow | fixed-summary check (`UI-CHANGES.md:74`) | real small-model summary mid-run "not checked" (`:78`) |
| Claude merge | cleaner notes | none | "not checked" (`:165`) |

**Measured:** the rows above. Also: a mid-chat prefix edit re-reads 17,295 tokens in 19.3 s at 27k context (`docs/plans/gpu-offload.md:50`); a cold 10.5k prompt takes 11.2 s (`:46-47`); the tool text is about 5.2k tokens (`:149`).

**NOT measured** (the harness in section 12 closes these):

- **(measured by slice 2, `docs/NOTEBOOK.md` "Baseline" and [the summary](../evals/memory-baseline-2026-12-09.md): across 1 to 4 compactions the median is 9 of 10 at every N, the preference 0 of 1 in every arm, tool facts found only through the notebook or files; on the median the harness was at its ceiling, so harness v2 (section 12.0) fills the window to rank arms)** survival of facts that came from tools (every existing eval plants only things the user said, `store/tests/summary_eval.py` on the PR #75 branch);
- survival of user preferences, and whether the model obeys them after a compaction;
- how often the real model finds a fact through `search_chats`, `read_file` or `notebook_*` across several compactions, how many tool calls and tokens that costs, and how often it answers wrongly instead of saying it does not know;
- re-read tokens after a compaction on the real model **(measured by slice 2: 516 to 913 tokens with the pre-encode skipped, about 140 with it done, on a small chat; [full numbers](../evals/memory-baseline-2026-12-09.md))**;
- whether the global notes, the notebook or the episodes change answers at all.

**The 4096 limit.** `max_tokens` is fixed at 4096 (`STORE/summarize.py:53`). PR #75 derived it from the input and did not improve fact survival. Fact survival therefore goes onto the ledger, the tree and the pins, not onto the limit. This plan leaves the limit alone.

## 3. Design at a glance

```
 compaction k
   |
   |-- summary writer (small model)  --> compaction node text (as today: the general summary / notes)
   |
   |-- CODE: ledger            --> ledger-0k.jsonl / .md       every tool step, digested, with pointers
   |-- CODE+model: node        --> node-0k.json / .md          description, facts (with quotes), ledger, transcript path
   |-- CODE: tree + manifest   --> tree.json, manifest text    leaves n1..nk, groups g1.. when long
   |-- transcript (today)      --> episode-0k.transcript.md    word for word, now WITH the tool calls
   v
 next request the model reads:
   [ system + pins + live notes ]  [ general summary ]  [ MANIFEST ]  [ last ledger lines ]  [ kept steps ]  [ new message ]
                                                   |
                          model needs a detail --> read_file node-0n.md   (one node, self-contained)
                                                   |
                          still needs the exact words --> grep_search / read_file on episode-0n.transcript.md  (end of the road)
```

Three layers of recall, each cheaper than the next level down:

| Layer | In the prompt? | Cost | Holds |
|---|---|---|---|
| Pins, live notes, general summary, manifest, last ledger lines | yes | about 1.2k tokens typical (section 7) | what is true now, and where to look |
| Node file | on demand, one at a time | up to about 3.4k tokens | one compaction's facts, decisions and actions |
| Transcript, saved tool output | on demand, terminal | a search hit or one page | the exact words and the full result |

### 3.1 The folder is the unit (target)

```
~/.margin/
  me/                              ONE global folder: what the model learns about the PERSON
    ME.md                          index (code-made, under 1,200 characters): what is in here
    rules.md                       how to work with this person, every chat (was memory/rules.md)
    progress.md                    the person's level and history across subjects (was memory/progress.md)
    notes.md  notes.jsonl          approved notes promoted from chats ("Keep for all chats")
    episodes/ notebook/ runs/      the same sub-folders as a chat, used for the app-wide record
    jobs/<job>/                    jobs that belong to no chat (section 3.2), same shape as a job in a chat
  chats/<chat>/                    ONE folder per chat (this path already exists: the chat's own work folder, STORE/server.py:484)
    CHAT.md                        index (code-made, under 1,200 characters): what is here and how to open it
    rules.md                       how THIS chat should behave (level, tone, format)
    progress.md                    where THIS chat is (maths grade 6, lesson 4, ...)
    pins.jsonl  pins.older.jsonl                   the chat's pins; replace the live notes of section 6 (plans/pins.md)
    notebook/                      log.jsonl, pages/, index.md           (was notebooks/<chat>)
    episodes/                      transcripts, summaries, ledger-NN, node-NN, group-NN, tree.json, outputs/   (was episodes/<chat>)
    runs/                          this chat's app events and tool-run records
    work/                          files the model generates (the model's working folder for NEW chats)
    jobs/<job>/                    SEVERAL scheduled jobs per chat, each the same shape as a chat
      JOB.md  rules.md  progress.md  notes.md
      notebook/                    what each run did, so the next run starts knowing it (written from the run record)
      episodes/                    only if a run was long enough to compact
      work/                        files the job makes (versioned)
      runs/<run>/                  one folder per run: the run record and the run chat's own folder (notebook/, episodes/, notes)
  workspaces/<folder>-<hash>/      REPLACED by workspaces/<ws>/ (docs/plans/workspaces.md): every chat lives in a workspace, chats/<chat>/ moves inside it, and the folder notes become the workspace's notes
  index/                           UNCHANGED in kind: derived search.sqlite files; may be deleted and rebuilt from the folders
```

| Rule | Why |
|---|---|
| **Load by chat, never by page.** (Superseded by [workspaces](workspaces.md) section 5: the prompt gets `me/`, this chat's workspace notes and this chat, never another chat or workspace.) The prompt gets `me/` plus `chats/<this chat>/` and nothing else. Before 3a the notes were fetched once per page and shared by every chat; now (built in 3a) they are fetched when a chat opens and replaced when another opens (`GET /api/memory?conv=`). | the owner: "I can't load a file that has the saved complexity info for chats I don't need" |
| **The folder index is the entry.** `CHAT.md` / `ME.md` are short, built by code, and say what each part holds and how to open it. Big parts (notebook, episodes) are never loaded until asked. | on-demand, like a book |
| **The model's file tools reach only `me/` and the current chat's folder.** (Superseded by [workspaces](workspaces.md) section 6.1, built in W2 (section 15 there): also this workspace's notes and its attached folders.) The folder guard's allowed list is already per chat (`STORE/server.py:1119-1127`); it becomes exactly those two. | one chat cannot read another's folder |
| **Search stays global and derived.** `search_chats` still searches every other chat's messages in `chats.db`, which the move did not touch. `notebook_search` searches one chat through `index/notebook.sqlite` and returns that chat's `index/episodes.sqlite` hits; only the files moved. The indexes are rebuilt from the folders. | cross-chat lookup is a tool call the person triggers, not a prompt load |
| **A job folder works like a chat folder, and lives inside its chat** (section 3.2). The same rules, progress and notes files; its notebook is what the earlier runs did, loaded at the start of the next run, and the run's ledger is built from its record by the same code as a chat's. | owner: "a job is in a chat ... multiple jobs can even be in the same chat"; schedules "so it knows what it has been doing previously" |

Existing locations: `notebooks/<chat>/` and `episodes/<chat>/` become `chats/<chat>/notebook/` and `chats/<chat>/episodes/`; `schedule/runs/<job>/` becomes `chats/<parent>/jobs/<job>/runs/` (or `me/jobs/<job>/runs/` for a job with no chat); `memory/rules.md` and `memory/progress.md` become `me/rules.md` and `me/progress.md`. How they move is in section 8.3.

### 3.2 How a scheduled job relates to a chat (checked in the code) and the nested design

**What the code does today:**

| Question | Answer | Where |
|---|---|---|
| Does a job record know its chat? | **No, and that is a bug today.** The owner: jobs are supposed to be linked to chats, "especially because I can ask questions about a job it runs". A job has `id` (`j-xxxxxxxx`), `name`, `prompt`, `schedule`, `access` or `tools`, `task`, counters; no chat id. | `STORE/schedule.py:316-338` (`create`) |
| Where is a job created? | (a) by the **model in a chat**, with the `schedule_create` tool. The UI executor receives the chat id but only logs it; the request body carries none. (b) from a **task** (`task` field). (c) **built-in system jobs** (`system` field, the catch-up job). The Scheduled page lists, approves, runs, stops and deletes jobs; it has **no create form**. So every person-made job starts in a chat today, but the link is thrown away. | `UI/utils/schedule-tool.ts:98`, `UI/services/schedule.service.ts:37-60`, `STORE/server.py:786,866,875`, `STORE/catchup.py:157` |
| Can one chat make several jobs? | Yes. The only limit is the app-wide cap `MAX_JOBS = 20`, a ceiling and not a count of jobs that exist (the owner has only a few). | `STORE/schedule.py:42,309` |
| What is a run chat? | A conversation built from a run record when the person opens it: id `sched-<job>-<run>`, hidden from Recents, reply continues it. It is a chat like any other, with its own notebook if synced. | `STORE/runchat.py:45,105` |
| A task's chat? | A separate conversation `task-<id>`, opened when the person needs to answer. | `STORE/taskchat.py:21` |

**Slice 0 fixes the missing link first, on its own, before any memory work** (it is a bug, not only a memory feature):

- `schedule_create` sends the chat id it already has (`executeScheduleTool` receives `conversationId`, `UI/services/schedule.service.ts:37`; `toScheduleRequest`, `UI/utils/schedule-tool.ts:88-98`, adds it to the body as `parent`), and `scheduler.create` stores it in the job record (`parent`, checked with `SAFE_ID` and that the chat exists; `STORE/schedule.py:316`).
- **Run chats link back:** the run chat's conversation record already holds `scheduledRun: {job, run, ...}` (`STORE/runchat.py:105-108`); it gains `parentConvId`. The run chat's request carries a short **job block** (job name, its prompt, schedule, last status, and the parent chat's id and title), so the model can answer "why did the job do that?" with the job record in hand, and the page shows "Scheduled from <chat>" with a link.
- **The parent lists its jobs:** `schedule_list` called in a chat puts that chat's jobs first and marks them `fromThisChat`; the chat page shows one line "Scheduled from this chat (2)" that opens the Scheduled page filtered to them; the Scheduled page shows "From <chat>" on each job and links to it.
- **Existing jobs with no parent** (made before the fix): a one-time lookup searches `chats.db` for the `schedule_create` tool result containing the job's id (the notebook cannot be used: `schedule_*` is not in `PUBLIC_CHAT_TOOLS`, so it masks them, `STORE/chat_tools.py`). Found: `parent` is filled in. Not found (built-in, task job, chat deleted): `parent` stays empty and the job's data goes to `me/jobs/<job>/` once slice 3c lands.

**Owner's idea, 2026-12-09: a job is a chat's child, so nest jobs under their chat. Agreed, with two guards** (reasons below). The tree is in section 3.1: `chats/<chat>/jobs/<job>/`, several per chat, same shape, and each run's chat lives in `jobs/<job>/runs/<run>/`.

- **The job record's `parent` field** (the chat id, or empty) is added by **slice 0**, a standalone prerequisite; the folders below build on it.
- **One resolver names every path** (`STORE/chatdirs.py`): a chat id gives its folder; a run-chat id (`sched-<job>-<run>`) gives `jobs/<job>/runs/<run>/` under the job's parent; a job with no parent gives `me/jobs/<job>/`.
- **Guard 1: deleting a chat never deletes its jobs.** A job keeps running after its chat is gone (that is what a schedule is for). Deleting a chat that has jobs asks, and offers "keep the jobs": they move to `me/jobs/<job>/` and lose only the parent link. The folder moves by rename, so nothing is lost.
- **Guard 2: the job's data stays reachable without the chat.** The scheduler and the Scheduled page work from the job record and its folder path, never by opening the parent chat.

**Jobs that belong to no chat** (built-in jobs, jobs made from a task, jobs whose chat was deleted, and the consolidation job of section 6.7):

| Option | Trade-off in three lines |
|---|---|
| **A. A chat-less folder `me/jobs/<job>/`** (recommended) | Simplest: no invented chats, and the job folder is the same shape. They are app-wide, so keeping them beside `me/` is natural. The Memory page shows them under "Scheduled jobs", not under a chat. |
| B. Create a parent chat for each | Every job is under a chat, so one rule. But it makes empty chats nobody wrote, clutters Recents unless hidden, and a built-in job needs a fake chat. |

**Recommendation: A, and the owner likes it ("jobs in a global context too").** `me/jobs/` is already the home of everything that is about the person's whole setup, and no chat is faked.

**What each prompt loads:**

| Who is running | Loads | Does not load |
|---|---|---|
| **A chat** | `me/`, this chat's folder, and **only the jobs it is working with**: jobs created in this chat since its last compaction, and jobs a `schedule_*` tool touched in the last 10 turns (at most 3; each job's `JOB.md` and `progress.md`, 1,500 characters each). Every other job of the chat is one line in `CHAT.md` (name, schedule, status). A job's rules reach the chat as a tail block (like a note delta, section 6.4) so the cache is not broken; at the next compaction they join the system block. | other jobs' files, other chats |
| **A job run** (unattended) | `me/`, **that job's folder** (`JOB.md`, `rules.md`, `progress.md`, `notes.md`, its `notebook/` resume), and its **parent chat's `rules.md` and `progress.md` only**, read as a snapshot at run start | the parent's notes, notebook, episodes and other jobs. The run never writes to the parent chat's files; it writes only to its own folder. |
| **A run chat** (the person opens a run and replies) | `me/`, the run's folder, the job's folder, the parent's `rules.md` and `progress.md` | everything else |

**Why the job reads its parent's rules and progress.** A Spanish-lesson reminder made inside the Spanish chat should speak at that chat's level and tone; reading only those two small files gives that without dragging the chat's whole history. Where the job's own `rules.md` disagrees, the job's wins. A chat-less job has no parent files.

**Where I partly differ from the owner's picture:** nothing blocks the idea, but "a job is a chat" is not quite the code today. A job is a standing instruction with its own record and schedule; only a *run* becomes a chat (`sched-<job>-<run>`). So I nest the job under its parent chat and each run chat under the job, rather than treating a job as one chat. That keeps several jobs per chat and keeps jobs alive when the chat goes.

### 3.3 Where jobs are stored, and how to recover them

The owner asked: "do you have to list all job ids in the db in order to know how to recover them?" **No. Jobs are not in the database at all.**

| What | Where today | Code |
|---|---|---|
| the live list of jobs (the schedule the app runs from) | one file, `~/.margin/schedule/jobs.json` (mode 0600) | `STORE/schedule.py:3`, `JobBook`, `:98-112` |
| what each run did | `~/.margin/schedule/runs/<job>/<t>.json`, the last 30 per job | `STORE/schedule.py:4`, `KEEP_RUNS` |
| a run opened as a chat | a conversation row in the chat database (`sched-<job>-<run>`), built from the run file when opened | `STORE/runchat.py` |

Two weak points today: if `jobs.json` is missing the scheduler quietly starts with no jobs (`FileNotFoundError` returns `[]`), and if it is corrupt it is renamed `jobs.corrupt-<time>.json` and the list starts empty (`schedule.py:105-113`). Either way the schedules are gone from the app, even though the run files still exist.

**Recovery design (lands with slice 3c):**

- **The folder name is the job id.** `chats/<chat>/jobs/j-1a2b3c4d/` or `me/jobs/j-1a2b3c4d/`. Nothing has to be listed anywhere to know which job a folder is.
- **Every job folder keeps its own `job.json`**, written on every change by the same code path that saves `jobs.json` (create, update, approve, pause, run counters). It has the same fields as the `jobs.json` entry, including `parent`, and the same file mode (0600). A folder describes itself.
- **`jobs.json` stays the live schedule list** the scheduler reads. The folders are the durable copy.
- **Rebuild command** (`POST /api/schedule/rebuild`, needs the page token `x-margin-ui`, also offered on the Scheduled page when the list is empty but folders exist): scans `chats/*/jobs/*/job.json` and `me/jobs/*/job.json` and restores `jobs.json`. A job folder is a place the model working in that chat can reach, so nothing a rebuild decides rests on what is inside it alone (Opus review of #102, HIGH):
  - **It never overwrites** an entry that exists, skips (and names) a `job.json` that fails to parse, is a link, is too big or is not a usable record, and refuses (naming both folders) a job id that sits in two folders.
  - **Tombstones.** Deleting a job writes its id to `schedule/deleted.json` (store-written, atomic, 0600, in the schedule folder, which is in no chat's allowed list). A rebuild never restores a tombstoned id, however perfect its `job.json`. A damaged `deleted.json` makes the rebuild refuse and say so.
  - **Latest approval.** Every approval writes `schedule/approvals.json` (job id to the fingerprint and signature of the LATEST approval). A rebuild restores an approval **only if the folder's `job.json` carries exactly that fingerprint and signature**; an older, wider approval planted over a newer one comes back unapproved. A store from before this file records the approvals already in `jobs.json` once, at its first start. With `approvals.json` lost (and `jobs.json` too), everything comes back unapproved and the Scheduled page says to approve again. **Owner rule kept** ("it was approved so they want it approved"): with only `jobs.json` lost and the folder untouched, the job comes back approved. This is still safe because approval is a signature, not a flag: a job counts as approved only while its signature verifies against this computer's current key and its fingerprint matches the job's text (`STORE/schedule.py` `_ok`), so an edited `job.json` comes back unapproved, and a replaced key voids them all, exactly as for `jobs.json` today.
  - **Only signed fields are trusted.** Restored: id, name, prompt, schedule, access or tools (what the signature covers) and the creation time. Everything else is reset to a safe value: no task link, no next run (the scheduler works it out), the built-in kind only for the built-in job's own id, a report mode only if it is a real one, `enabled` only if it was stored as true and the job was not paused by failures. The parent is the chat whose folder the job sits in (a chat that no longer exists gives none, and the folder moves to `me/jobs/`), never the `parent` written in `job.json`.
- **A chat that is deleted does not remove its job folders** (guard 1, section 3.2), so their `job.json` files survive and the jobs can be rebuilt even after the chat is gone.
- **Search files are derived.** Everything under `index/` is rebuilt from the folders and can be deleted safely.
- **Built (3c, 2026-12-09):** the rebuild above. A job folder is the only source: run files alone cannot restore a schedule, so run folders of a job that has no folder are left alone and counted as `orphans` by the migration.

## 4. The actions ledger (owner requirement 1)

**Built by code.** Nothing in it is written by a model, so nothing in it is embellished or forgotten. The inputs are the messages a compaction folds: assistant messages carry the calls in `toolCalls` (JSON text, parsed by `STORE/toolcalls.py`), tool messages carry the results and the `toolCallId` that links them.

**One entry per tool call:**

```json
{
  "n": 7,
  "t": 1765290123000,
  "tool": "exec_shell_command",
  "args": "pytest tests/test_orders.py -q",
  "ok": false,
  "digest": "exit 1; 2 failed: test_total, test_refund",
  "facts": ["exit 1", "tests/test_orders.py", "2 failed"],
  "out": "output_read id=Ab3dE...",
  "msg": "<id of the tool message>"
}
```

| Field | How code fills it |
|---|---|
| `tool`, `args` | the call's name; arguments reduced to the one or two that matter per tool (path, command, url, query), at most 80 characters. A table per built-in tool; any other tool: the first string argument. |
| `ok` | false when the result is an error (the same test `ToolExecutionResult.isError` uses) or begins with a known failure marker. |
| `digest` | at most 120 characters, by tool: file read = path plus line count; write or edit = path plus bytes; shell = command plus exit code plus last non-empty line; fetch or search = url or query plus first title or hit count; unknown tool = first 120 characters of the result. Never a model. |
| `facts` | up to 5 strings pulled by pattern from the full result: file paths, URLs, numbers with a unit, error codes (`E-4471`, `404`), hashes, version strings. This is what lets a fact that sits deep in a long result survive. |
| `out` | the `[full text: output_read id=...]` id when `digest.clip_with_ref` saved the result (found by pattern in the message). Otherwise empty: the transcript is the pointer. |
| private tools | `STORE/privacy.py` decides, exactly as for episodes: the entry keeps only `tool`, a counter and `(kept private)`; `args`, `digest`, `facts` and `out` are empty. |

**Saved outputs expire.** `digest.py` deletes outputs after 7 days or past 200 MB (`STORE/digest.py:39-40`; section 7.1 raises this), and private ones live in store memory only. A pointer that dies after a week defeats the purpose. So when a ledger entry names a **public** output of at most 200 KB, the compaction copies it to `chats/<chat>/episodes/outputs/<id>.txt`; `output_read` falls back to that folder. Caps in section 7.1 (1 MB each, 100 MB per chat). Private outputs are never copied.

**Fix the transcript too.** The episode transcript loses the calls (`episodes.py:57-62`). It will write one line per call: `## assistant: called exec_shell_command {...}` (arguments cut at 300 characters, private ones masked). That makes the transcript the full verbatim record, and lets a migration rebuild ledgers.

**Where the model sees it.** After a compaction, the framed summary gets a short section: the last 20 ledger lines of everything folded, newest last, about 800 tokens. The full ledger of every compaction is in its node file. Today's `EPISODES_HINT` is replaced by the manifest (section 5).

**Should the summary writer also see it?** Yes, as plain text. Today it gets no tool information at all, so its prose cannot say "the migration failed". Slice 3 adds the ledger lines (about 30 tokens per step) to the writer's input in place of the dropped tool messages. The ledger itself is still copied by code and never re-summarized. The `claude` and `codex` writers are an opt-in choice and get **exactly the same features** as the local writer: the same ledger lines (public tools' lines; a private tool's line is still only its name), the same node pass, the same notes. The local writer stays the default, the per-request `allowExternal` flag and a clear "this leaves your computer" label stay as they are today (`STORE/providers.py:92-107`). Owner, 2026-12-09: "I really want this local ... but people might want it since they trust them".

## 5. The summary tree, the manifest and the read path (owner requirements 2 and 3)

### 5.1 Tree shape

```
root (the general summary = the running notes on the compaction node, as today)
 |-- g1  group of n1..n8   (made by code when the manifest would pass 24 lines)
 |     |-- n1  compaction 1
 |     |-- ...
 |     `-- n8
 |-- n9
 |-- n10
 `-- n11  (newest)
```

Depth is at most 2 (root, group, leaf). A group exists only to keep the manifest short.

### 5.2 Node (data shape)

File: `~/.margin/chats/<chat>/episodes/node-03.json`, with a readable twin `node-03.md` that is what the model reads.

```json
{
  "v": 1,
  "id": "n3",
  "kind": "leaf",
  "episode": 3,
  "parent": "g1",
  "from": 1765288800000,
  "to": 1765291200000,
  "messages": 46,
  "title": "Setting up the orders database",
  "covers": "Picked PostgreSQL, wrote the schema, first migration failed on a missing column.",
  "answers": ["which database and why", "why migration 0004 failed", "who approves changes"],
  "facts": [
    {"kind": "decision", "text": "Use PostgreSQL, not MongoDB, for orders.",
     "quote": "We decided to use PostgreSQL instead of MongoDB for the orders.", "src": "user"},
    {"kind": "tool", "text": "Migration 0004 failed: column total is missing.",
     "quote": "UndefinedColumn: column \"total\" of relation \"orders\" does not exist", "src": "tool:exec_shell_command"}
  ],
  "ledger": "ledger-03.jsonl",
  "transcript": "episode-03.transcript.md",
  "summary": "episode-03.summary.md",
  "tokens": {"node": 1900, "ledger": 1100}
}
```

How each field is made:

| Field | Source | Guard |
|---|---|---|
| `id`, `episode`, `from`, `to`, `messages`, `ledger`, `transcript`, `summary`, `tokens` | code | none needed |
| `facts[]` | the small model, asked for a JSON list from the transcript **plus the ledger**; at most 12 | each fact needs a `quote`, and code checks the quote is a (whitespace-normalized) substring of the transcript. A fact whose quote is not found is **dropped, never kept**. This is the answer to the small model's embellishments (`UI-CHANGES.md:129`). |
| `title`, `covers`, `answers` | the same model call | length caps (60, 140, 4 x 60 characters). If the model fails: title = the first user line, `covers` = the top 8 distinctive words of the transcript, `answers` empty. The node is still valid. |
| user lines that look like decisions or rules | code, regex ("we decided", "must", "always", "never", "from now on", numbers with a unit) | verbatim, so nothing to verify. These are added to `facts` even if the model fails. |

### 5.3 Manifest (what the model reads after a compaction)

One block, built by code from `tree.json`, put in the framed summary where `EPISODES_HINT` was before slice 4 (`UI/utils/compaction.ts`, `manifestSection`; the old hint stays only for a compaction saved before the manifest existed):

```
Earlier parts of this chat are stored as notes on this Mac. They are for reference: they are NOT in this
conversation. Use them only when the summary above and the recent messages do not answer the question.
  g1  (n1 to n8)  Mon 8 Dec 09:10 to 17:45  Planning the orders system, choosing the stack
  n9   Tue 9 Dec 08:02 to 08:40  Setting up the orders database   [3 decisions, 12 actions]
  n10  Tue 9 Dec 08:41 to 09:30  First migration and its failure   [1 decision, 21 actions]
How to use them:
  1. Pick the one line that matches. Open it with read_file: <dir>/node-NN.md (groups: group-NN.md).
  2. A note is complete by itself. It never sends you to another note.
  3. If you need the exact words, search or read <dir>/episode-NN.transcript.md. That is the last place to look.
  4. At most 2 notes and 1 exact-words lookup per question. If it is not there, say you do not have it and ask.
```

Cost: the instruction part is about 130 tokens; each line is at most 160 characters (about 46 tokens). With 24 lines it is about 1.2k tokens; after 4 compactions about 320.

### 5.4 The read path: no endless lookups (owner: "any file you check tells you to open another")

| Rule | How it is enforced |
|---|---|
| **One index.** The manifest is the only index and it is already in the prompt: the model never opens an index file. | design; `tree.json` is for the app and the Memory page, not the model |
| **Self-contained nodes.** A node file contains no node ids other than its own, and no "see also". A group file inlines its children's titles, `covers` and facts, so opening a group never requires opening a leaf. | a test scans every generated `.md` for `node-`, `group-`, `n\d+` references and fails on any outside its own id |
| **Terminal pointers only.** The only pointers inside a node are `episode-NN.transcript.md` (raw text) and `output_read id=...` (raw text). Neither contains instructions. | same test |
| **Depth limit 2.** manifest (free) then node (1 read) then at most 1 exact-words lookup. | in the manifest text; enforced in code when a tool exists (below) |
| **Tool budget.** At most 2 node opens and 1 transcript lookup per user question; the next call returns "Memory budget used for this question: answer from what you have, or say it is not in your notes and ask." | the UI tool executor counts per RUN (the agent loop one sent message starts, made fresh with the loop guard in `UI/stores/agentic`), so a new user message starts again and tool rounds inside one run share it; paths are normalised first, a call is counted only after the folder guard let it through, and an open that failed is given back |
| **Nodes are capped.** A node page is at most 12,000 characters (about 3.4k tokens). Over the cap, repeated steps of one tool collapse into one line ("12 read_file calls: ...") and the rest stays in the ledger file. There is never more than one "more" pointer. | unit test with a 300-step ledger |

### 5.0 Slice 4 as built (2026-12-09)

Store: `memory_tree.py` (nodes, groups, `tree.json`, backfill, rebuild, the model pass), `tree_nodes.py` (one node from an episode's files, the writer's prompt), `tree_facts.py` (facts and their quote checks), `tree_render.py` (the pages and the manifest), `node_writer.py` (who writes: the small local model by default; `claude` or `codex` only when the person chose one and ticked "allow external", with the same prompt, ledger lines and checks), `tree_upgrade.py` (the model pass, in the background, one node at a time, only while the chat model is idle), `tree_routes.py`; every path comes from `ChatDirs` (`node_file`, `group_file`, `tree_file`), so the coming layout change touches `chatdirs.py` only; the log is `memory-tree.log` (`sourcelog.py`). `POST /api/episodes` makes the node by code at once and returns `manifest`; the writer improves it later and `compaction never waits for it`.

UI: the compaction node stores `manifest` beside `ledger`; `manifestSection` (`utils/compaction.ts`) puts the real folder where the manifest says `{dir}` at every request (so a moved chat folder never leaves a wrong path on a stored node) and the ledger lines get what the manifest leaves of the 2.5k-token frame; `utils/memory-budget.ts` refuses the 3rd note and the 2nd exact-words lookup of one question (a new budget per run, so every new message starts again) in the tool executor, reading the path of the existing `read_file` and `grep_search` calls, so the frozen tool list does not grow (option A of 5.5).

Differences from the text above: a manifest line is at most 130 characters, not 160 (24 lines, the instructions and a long folder path must fit 1.2k tokens; the instructions alone are about 220 tokens, not 130); `parent` is also written into the node file when groups form (the groups are fixed runs of 8 of the oldest leaves, id stable, once the chat has more than 24 leaves; the newest 8 are never grouped); node pages name their files without a folder path; a fact's `src` is found by code, never taken from the model, and a model fact must also keep every number of its text inside its quote; node `from`/`to` come from the messages' times when the save carries them (backfilled nodes use the ledger's times, else none); the tool facts are the ledger's facts that the transcript's own tool result holds (quoted from it); a node whose model pass failed three times stays code-made. Review fixes (Opus, #109): a model fact's text must be about its quote (at least 60% of its content words in it, numbers as whole numbers, quote at least 20 characters); the model's file tools are refused writes under `chats/<chat>/episodes/` (`jobguard.py`; a shell command is not fenced, C-166); a fork drops the manifest; no way to tell the chat model is idle counts as busy. Backfill is lazy (on the next compaction, on `GET /api/memory/tree`, or `POST /api/memory/backfill`) and needs no model; a partial ledger (an old episode) says how many tool results the transcript holds. Not done here (later slices): the Memory page (5), `memory_open` / `notebook_read page="n3"` (only if the harness shows chaining, 5.5 B and C).

### 5.5 How the model opens a node without growing the frozen tool list

This is a design choice in our code, not something the model decides: **how does the model open an old summary node?** The chat already sends the model a fixed list of tools (about 5.2k tokens of tool text, frozen for the chat, `docs/plans/gpu-offload.md:149`), and every word added to that list is paid in every request. So we first try to reuse a tool it already has. Options, cheapest first:

| Option | Extra tokens in the tool list | Gives budget enforcement? | Verdict |
|---|---|---|---|
| A. Use the existing `read_file` tool on the node's file (no new tool text) -- `read_file` on `<dir>/node-NN.md` (the file tools exist; the folder guard already allows `episodes/<chat>`, `STORE/server.py:1119-1123`) | **0** | no (instruction only) | **ship first** |
| B. Teach the existing `notebook_read` tool to take `page="n3"` as well as a page number: only its description changes (`UI/utils/notebook-tool.ts`, `toNotebookRequest` rejects non-digits today) | about 30 (one added clause, about 105 characters) | yes (the executor already runs in the UI) | **add only if the eval shows chaining or over-budget lookups** |
| C. Add a brand-new tool `memory_open(node)` | about 110 (name, a 2-line description, one string parameter, about 420 characters) | yes | last resort |

All three apply to **new chats only** (the list is frozen per chat). Older chats keep working with A, because the manifest text names the file path.

## 6. Live learning notes (owner requirement 4)

### 6.1 Which notes exist, and what changes

**Before slice 3a (checked; built since):** `progress.md` and `rules.md` were one set for the whole app in `~/.margin/memory/` (`--memory-dir`, `STORE/server.py:1234`). `GET /api/memory` returns them (`:213`), the page fetches them once per page load and puts the same text in every chat's system message (`UI/services/learning-memory.ts:73-98`, `UI/services/chat.service.ts:125`). So a chat on maths and a chat on science see the same level notes. **The owner is right that this is wrong.** Rules, progress, notebook and episodes belong to the chat.

| Scope | Today | Target |
|---|---|---|
| the person, every chat | `memory/rules.md`, `memory/progress.md` (by hand, one set) | the global folder `me/` (section 3.1), same shape as a chat folder, so the model knows more about the person and how to work with them. `me/` holds how-to-work-with-me rules, the person's level per subject, and approved notes. |
| one chat | pins, summary notes, notebook, episodes, work files in separate places | `chats/<chat>/` with its own `rules.md`, `progress.md`, `notes.md` |
| one scheduled job | run records only, no link to a chat | `chats/<chat>/jobs/<job>/` (several per chat); chat-less jobs in `me/jobs/<job>/` (section 3.2) |
| one opened project folder | `workspaces/<folder>/NOTES.md` | replaced: the workspace's own notes, folder-only items in `notes/<folder>.md` ([workspaces](workspaces.md)) |

A new chat starts from `me/` only, and only while the setting **"Use what you know about me"** is on (default on; the person can turn it off per chat). Its own `progress.md` and `rules.md` start empty (a template, like `workspace_notes.TEMPLATE`): the model learns the chat's own level from the chat, with no question asked at creation. Owner: "it knows nothing about you, so it learns from the chat but at least knows your global info". Two ways facts flow up into `me/` are in section 6.7.

> **Superseded (2026-12-09):** live notes are now **automatic pins** (same store, list and chip): see [pins](pins.md). The store is `chats/<chat>/pins.jsonl` (built, slice P1), not `notes.jsonl`; the rule list, observer, delta (`noteDelta` is now `pinDelta`) and chip below are reused by pins slices P2 to P8. Read the rest of section 6 with that in mind.

### 6.2 What a live note is

```json
{"id": "k7", "t": 1765290500000, "status": "active", "scope": "chat",
 "key": "answer-length", "text": "Wants short answers, three bullets at most.",
 "quote": "please keep answers short, three bullets at most", "msg": "<user message id>",
 "supersedes": "k3"}
```

Stored at `~/.margin/chats/<chat>/notes.jsonl` (append-only events: add, edit, remove, promote) with a readable `notes.md` rebuilt from it. The person can edit `notes.md` directly: the app reads the file's change time and re-parses it.

### 6.3 Who writes notes

| Writer | When | Cost | Reliability |
|---|---|---|---|
| **Rule observer** (code; built as pins slice P4: `STORE/autopin_rules.py`, `STORE/autopins.py`; the list below is the starting point, the built list is in [pins](pins.md) and `autopin_rules.py`) | after each answer | none | verbatim: a user sentence that starts with or contains "from now on", "always", "never", "I prefer", "call me", "my name is", "remember", "I am a", "please don't", "stop ..." becomes a note whose text is that sentence, at most 200 characters. Cannot embellish. Ships first. |
| **Model observer** (small summary model) | after an answer, only if the chat model is idle (`ModelGate`, as notebook page summaries do), only on turns where the rule observer saw nothing and the user message is at least 8 words | one call per message, the summary writer the person chose (local small model by default; `claude` or `codex` only with `allowExternal` and the "this leaves your computer" label) | the model returns notes with a `quote`; code checks the quote against the user's message; unverifiable notes are dropped. Ships second, after the eval shows it adds anything. |
| **The chat model itself** | when it chooses | none (file tools exist) | allowed by one sentence in the notes block ("to add a note, append a line to `<path>/notes.md`"); not relied on, because the small chat model is not dependable at this. |

Inputs to every observer are the **user's messages and the assistant's text only**: never tool results, never a private chat (`Margin.notebookPrivateChats`, `STORE/notebook.py:40`).

### 6.4 How notes reach the model without breaking the cache

The system message comes before every conversation message, so any change to it makes llama-server re-read the whole chat (and on Qwen's hybrid layers it can only rewind to a saved checkpoint, often near the start: `docs/plans/gpu-offload.md:56`). Placing notes at the "tail of the system message" does not help: the tail of the system message is still before the first chat message. So:

| Moment | How the notes are delivered | Cache effect |
|---|---|---|
| New chat, or a compaction | the whole active-notes block inside the system message (after pins, before the job-connectors text that already changes last) | none extra: a compaction rewrites everything after the system message anyway, and a new chat has no cache |
| Between compactions: a note was added, changed or removed | a short block on the **tail of the next user message**, saved with that message (`noteDelta`; built for pins as `pinDelta`, [pins](pins.md) slice P2) and rendered the same way on every later request | appended text only; the prefix is untouched. Rebuilding the request must give identical bytes, which is why the delta is stored with the message |
| A note is removed or superseded | the delta says "Forget: ... Now: ..." | same |

The delta looks like this (about 40 tokens per note, usually none):

```
[Margin noted since the last summary: "Wants short answers, three bullets at most." (replaces: "Likes long explanations.")]
```

At the next compaction the delta text is folded into the system block and the old delta messages are in the folded part. Mid-run: notes written during one long run wait for the next user message. That is acceptable: a run is one task.

### 6.5 What the person sees, can change and can approve

- Under the answer that caused it, one quiet line in plain words (built as the pins line, "Pinned: ... · Undo", slice P4): **Margin remembered: wants short answers, three bullets at most.** with **Undo** (removes the note; the delta then says forget) and **Open memory**. It is not a message in the chat and never enters the model's context. Not shown for the model's own file edits until the next turn reads them.
- The Memory page (section 10) lists the chat's notes. The person can edit, delete or press **Keep for all chats** on one. That appends it to `~/.margin/me/notes.md` and marks it `promoted`. **Nothing becomes global without that press.**
- `me/notes.md` is loaded with the other `me/` files by the new per-chat loader that replaces `FILES` in `STORE/memory.py:13`, under the budget in section 7.1.

### 6.6 Limits, contradictions, privacy

| Topic | Rule |
|---|---|
| size | note at most 200 characters; at most 25 active notes and 1500 characters (about 430 tokens) in the block per chat; `me/notes.md` under the budget in section 7.1. Over the cap the oldest superseded notes go first, then the oldest unedited active ones move to `notes.history.jsonl`. Nothing is deleted silently, and the Memory page says what moved. |
| contradiction | each note has a `key` (a short topic like `answer-length`). A new note with the same key **supersedes** the old one (kept in history). The `INTRO` rule stays: when a note disagrees with what the user says now, the user wins (`STORE/memory.py:15-20`). A chat note beats a global one inside that chat; the promote button shows what it would replace. |
| privacy | local by default. The model observer (built as pins P7) uses the writer the person chose for summaries: the local small model, or `claude`/`codex` only when they ticked `allowExternal`, with the "this leaves your computer" label on the pin line. It gets the same filtered text either way. No tool output, no private chat, no connector data. The connector private-data rules (`STORE/privacy.py`) are unchanged. The owner trusts the local model with his own data; nothing here sends notes off the machine. |
| off switch | a setting "Learn from this chat" (default on) and the existing per-chat private list. |

### 6.7 How facts reach `me/`: a suggestion at the end of a reply, and a scheduled consolidation

Both keep the person in charge; nothing reaches `me/` unseen.

**(a) "Add to what I know about you" suggestion.** When the model notices a lasting fact or goal (example from the owner: "I really love Spanish and want to speak it regularly"), the end of that reply shows one chip: **Add "wants to speak Spanish regularly" to what I know about you** with **Add** and **Dismiss**. Add writes it to `me/notes.md`; Dismiss records the dismissal so the same fact is not offered again. The text of the suggestion is the person's own sentence (or a short quote-checked paraphrase, the same rule as section 6.3), and it is not part of the model's context until accepted. A reply shows at most one chip, and none in a private chat.

**(b) Scheduled consolidation into `me/`.** A normal scheduled job (the existing machinery: `STORE/schedule.py`, `STORE/agent_run.py`, the Scheduled page) runs daily or weekly, reads the notes, progress and rules of the **currently active chats** (those used in the last 14 days; their `notes.md` and `progress.md` only, never the notebook or tool output), and writes general context into `me/`: lasting goals, level per subject, how the person likes to work. It uses the local model by default (an external writer only if the person chose one, with the same consent rules). It shows **what it changed** as a run result on the Scheduled and Memory pages, each change with **Undo** (the previous file is kept by the 7d versions code and a byte copy in `me/history/consolidate/` first). It proposes rather than overwrites when a new line contradicts an existing one: the older line is kept in history and the page shows both.

## 7. What enters the prompt, and what it costs

Estimates use 3.5 characters per token (`COMPACTION.CHARS_PER_TOKEN`). The tool list is untouched by option A.

| Item | Where | Typical | Cap | Changes when |
|---|---|---|---|---|
| Manifest | in the framed summary after a compaction | 320 tokens (4 nodes) | 1.2k (24 lines) | each compaction |
| Ledger tail | same | 800 tokens (20 lines) | 800 | each compaction |
| Old `EPISODES_HINT` | same | about 120 tokens | replaced by the manifest (kept only for a compaction saved before slice 4) | n/a |
| Live notes block | system message | 150 tokens | 430 | new chat, compaction |
| Note delta | tail of the next user message | 0 | 115 per message | a note changes |
| Frame total after a compaction | | about 1.3k tokens net (4% of 32k) | 2.5k (8%), one constant, `COMPACTION.MEMORY_FRAME_MAX_TOKENS`, drops the oldest ledger lines first | |

The prompt prefix that stays cached: tool list, then the system message. The first changed token is the notes block, so only what follows it is re-read. That is what a compaction re-encodes anyway.

**Re-read after a compaction** (owner item 6). A compaction keeps the tool list and system message, replaces all messages with the framed summary plus the kept steps, so what the server must encode is the frame plus the kept steps plus the new message: roughly 3k to 6k tokens, about 3 to 6 s at the 940 tokens/s of `gpu-offload.md:46-47`. This is an **estimate**. The code tries to do that work early (`triggerCompactionPreEncode`, `UI/stores/chat/index.svelte.ts:2219`) but skips it when the slots are busy and stamps an estimate instead (`:2230-2245`), so the person's next send pays. Slice 2 measures it on the real model.

### 7.1 Limits: today, proposed, and why

Slice 3b built the Proposed column (`store/src/chatstore/limits.py`, `ui/apps/chat/src/lib/constants/memory-limits.constants.ts`). "Today" is what it replaced.

Per-chat folders change the arithmetic: only one chat's files plus the small global folder are loaded, so the always-in-prompt files can be bigger than when every chat carried every file. "Measured" means a number from a test or a log; "chosen" means somebody picked it and no measurement backs it.

| Limit | Today | Basis today | Proposed | Why |
|---|---|---|---|---|
| Learning notes cut | 8000 characters per file, two files, global (`STORE/memory.py:14`) | chosen | **a token budget, not a character cut:** notes (global `me/` plus this chat's `rules.md`, `progress.md`, `notes.md`) may use up to **12% of the window** (about 3.8k tokens at 32k), one third for `me/`, two thirds for the chat. Over budget: the file is cut with the existing "tidy this" message and a full copy saved (`memory.py` (the notes-cut code near line 103) already does this) | a share of the window scales with the model; 12% leaves the frame (4%) and the kept steps. The harness (slice 2, arms L) checks it does not push compaction earlier. |
| Summary output tokens | 4096 (`STORE/summarize.py:53`) | **measured**: 1,500 truncated 11 of 54 summaries and real ones were 730 to 930 tokens (`docs/UI-CHANGES.md:102`); PR #75 derived it from input size and fact survival did not improve | **keep 4096** | measured enough; the lever for facts is the ledger and tree |
| Notebook `lastAnswer` in resume | 600 characters; resume 3000 total (`STORE/notebook_resume.py:38`, `MAX_CHARS`) | chosen | **1,500 and 6,000** | read only when the model calls `notebook_resume`, so it costs tokens only when used (about 1.7k tokens); a 600-character answer cut mid-sentence is a poor "where we were" |
| Pinned facts | 20 facts, 500 characters each (`UI/utils/pinned-facts.ts:10-11`), always in the prompt | chosen | **30 facts, 500 each, 6,000 characters in total** (about 1.7k tokens), with the count shown ("21 of 30, 4.1k of 6k characters") | students pin definitions and rules; a total cap, not only a count, protects the window |
| Episode and notebook message cut | 20,000 characters per message (`STORE/episodes.py:23`, `STORE/notebook.py:41`) | chosen | **100,000** per message, 5 MB per episode; the search index still reads the first 60,000 | disk only, never the prompt; a long pasted file or tool result stays verbatim |
| Saved tool output | 7 days, 200 MB for the whole pool (`STORE/digest.py:39-40`) | chosen | **30 days and 500 MB** for unreferenced outputs; outputs a ledger points at are **copied into the chat folder** (up to 1 MB each, 100 MB per chat, public only) and live as long as the chat | disk is the only cost; a pointer must outlive the chat's next session |
| Notes appended before re-summarizing | 5,000 tokens (`UI/constants/compaction.constants.ts:29`) | chosen | keep; revisit with the tree (the tree makes a re-summary less costly) | fact fading starts there |
| Kept steps at compaction | 5 steps / 3,000 tokens | **measured**: leaves about 2,200 tokens instead of 14,800 (`UI-CHANGES.md:42`); the number itself chosen | keep | measured improvement |
| Auto-compact and trim shares | 70% and 85% (`compaction.constants.ts:8,36`) | chosen ("not measured", `UI-CHANGES.md:58`) | keep until the harness reports tokens re-encoded per compaction | no evidence either way |
| Summary input | 24,000 tokens local, 150,000 claude, 100,000 codex (`STORE/providers.py:48-53`) | derived from the writer's window (75% of 32k for local) | keep | derived, not a free choice |
| Long tool result in chat | 6,000 characters head and tail (`STORE/digest.py:35`) | chosen | keep | the rest is one `output_read` away |

All the new caps are constants in one place per side (`COMPACTION` in the UI, one `limits.py` in the store) so a later measurement changes one number. Slice 3b raises them; the prompt-resident ones (notes budget, pins) are re-checked by the harness.

## 8. Files, routes, migration

### 8.1 Layout

The target tree is in section 3.1 (and drawn in `ARCHITECTURE-MEMORY.md`). New files inside `chats/<chat>/episodes/`, by compaction number: `ledger-03.jsonl` and `.md`, `node-03.json` and `.md`, `group-01.json` and `.md`, `tree.json` (ids, titles, parents, times, cached manifest) and `outputs/<id>.txt` (copies of saved public outputs the ledger points at). The transcript and summary files are unchanged in name.

The folder guard allows the model's file tools on exactly two places: `me/` and `chats/<this chat>/` (changed by [workspaces](workspaces.md) section 6.1, built in W2: plus this workspace's notes and attached folders; built in 3a; it used to list `chats/<chat>` and `episodes/<chat>` plus the global memory files, `STORE/server.py:1119-1127`). Other chats' folders are refused.

### 8.2 Routes (store)

| Route | Purpose |
|---|---|
| `POST /api/episodes` (exists) | now also writes the ledger, node and tree, and returns `{manifest, ledgerFrame}` so the UI can store them on the compaction node (new fields beside `kept`, `UI/types/database.d.ts:165`) |
| `GET /api/memory/tree?conv=` | the tree: ids, titles, parents and the manifest of one chat (the Memory page reads the routes of section 10.1) |
| `GET /api/memory/node?conv=&id=` | one node's markdown (the page reads it; the model reads the file) |
| `POST /api/memory/notes/observe {conv, messages}` | run the observers after an answer |
| `GET/POST/PATCH/DELETE /api/memory/notes` | list, add, edit, remove, promote (to `me/notes.md`) |
| `GET /api/memory?conv=` (exists without `conv`) | the system-message text for one chat: `me/` plus that chat's files, under the budget |
| `POST /api/memory/migrate {conv}` | move one chat's old folders into `chats/<chat>/` (also done lazily on first open) |
| `POST /api/memory/backfill {conv}` | build nodes for old episodes (also done lazily on first read) |

### 8.3 Migration (nothing is lost)

**Folders move by rename, one chat at a time, on first open after the update** (and never all at once):

| From | To | How |
|---|---|---|
| `notebooks/<chat>/` | `chats/<chat>/notebook/` | `os.rename` (same disk: atomic, nothing copied); a symlink is left at the old path for one release so older code and the folder guard keep working; the global FTS index rebuilds that chat from its stamp (`episodes.py:90`, `notebook.py:_ensure_index`) |
| `episodes/<chat>/` | `chats/<chat>/episodes/` | the same |
| `schedule/runs/<job>/*.json` | `chats/<parent>/jobs/<job>/runs/<run>/` (or `me/jobs/<job>/runs/`) | rename, one job at a time. **The parent is not stored on old jobs, so it is found by looking in `chats.db`** for the `schedule_create` tool result that contains the job's id (the notebook cannot be used: `schedule_*` is not in `PUBLIC_CHAT_TOOLS`, so the notebook masks those results, `STORE/chat_tools.py`). Found: nested under that chat. Not found (built-in, task job, chat deleted): `me/jobs/<job>/`. A `parent` field is added to the job record either way. `schedule/jobs.json` stays where it is (the scheduler's own file); the run reader checks the old and new paths for one release. |
| `chats/<chat>/*` (files the model made, today directly in the folder) | stay where they are for **existing** chats | **new** chats work in `chats/<chat>/work/`; nothing is moved under a chat that is in use. From the update on, a file the model writes in a folder the app manages is **versioned**, never overwritten (section 8.4). |
| `memory/rules.md`, `memory/progress.md` | **copied** to `me/rules.md`, `me/progress.md` (the only copy the app reads from then on) | the old files are not deleted: they stay in `memory/` with a `MOVED.txt` saying where the live copy is, as a backup. If `me/` already has the file it is never overwritten. |

**Slice 3a as built (2026-12-09).** One resolver, `STORE/chatdirs.py` (`ChatDirs`), names every path; `notebook(conv)` and `episodes(conv)` move that one chat's old folder the first time they are asked for (rename, link left at the old path, never overwrites, safe to run again), and `POST /api/memory/migrate {conv}` does the same on request. A search across every chat reads an unmoved chat where it is and moves nothing. `ensure_me()` copies `memory/rules.md` and `progress.md` into `me/` once and writes `memory/MOVED.txt`. `GET /api/memory?conv=` returns `me/` plus that chat's `rules.md`, `progress.md` and `notes.md` (nothing of another chat), with `chatDir`, `episodesDir`, `memoryDir` and `dataDir`; `ME.md` and `CHAT.md` are written there when their folder exists. The folder guard allows `me/` and the one chat's folder. Review fixes: a new chat's default working folder is `chats/<chat>/work/` (an older chat that already worked in its folder keeps it); a move that cannot happen (target exists, or an OSError) is logged, not marked done, and the old folder stays in use; `ME.md`/`CHAT.md` carry a marker and a file without it is never overwritten; `me/` copies are written through a temp file; the guard refuses the old folder names by text, like the UI. `GET /api/memory?conv=` writes (migration, `me/` copy, indexes). Not in 3a: `schedule/runs` and job folders (done in 3c, below), `work/` for new chats and versions (7d), the token budget for notes (3b keeps 8000 characters per file until then). The search indexes moved to `index/notebook.sqlite` and `index/episodes.sqlite`; they rebuild from the files, so the old `notebooks/search.sqlite` and `episodes/search.sqlite` are left alone and unused.

**Slice 3c as built (2026-12-09; hardened after the Opus review of #102).** `STORE/jobfolders.py` (`JobFolders`) keeps every job's folder: `JobBook.save` writes `job.json` (0600, atomic) into `chats/<parent>/jobs/<job>/` or `me/jobs/<job>/` in the same call that writes `jobs.json`, and moves the folder by rename when the parent changes; deleting a job removes its folder. `Scheduler.rebuild` (`POST /api/schedule/rebuild`, `recoverable` in the list when it is empty, a Restore offer on the Scheduled page) restores jobs from the folders: the folder, not the `parent` inside `job.json`, says where a job belongs; an entry that exists is never overwritten; a damaged, linked, oversized, mis-named or unusable `job.json` (bad schedule or times: one of those would stop the clock for every job) is skipped and named; a built-in job that already exists is not duplicated; approval is restored as stored and checked by its signature as always. A run's USER message (not the system message) gains, in a fenced block with a fresh random token so a note cannot close it, the parent chat's `rules.md` and `progress.md`, then the job's (the job's wins), each cut at 4,000 characters, read through no link and only from inside the data folder, plus the last five lines of the job's notebook (`notebook/runs.jsonl`, written from each finished run record) marked as data; the system message says the signed instructions and the approved tools always win and notes never widen access; nothing of the parent's notes, notebook or other jobs, and no file of `me/` (a decision for the owner: the plan's table also lists `me/`; a job in `me/jobs/` reads its own folder like any job). A run chat's folder is `jobs/<job>/runs/<run>/` unless the old place already holds one; `GET /api/memory?conv=` for a run chat also returns the job's and the parent's rules and progress; `CHAT.md` lists the chat's jobs. **The folder guard** (`jobguard.py`): the model's file tools never WRITE `job.json`, `runs/**`, `notebook/**` or the approval and tombstone files; a chat's model may edit only `rules.md` and `progress.md` of a job whose parent (from `jobs.json`) is that chat; nothing under `me/jobs/` is writable from a chat, and its run records, `job.json` and notebooks are not readable (nor searchable from `me/`); a run chat keeps its own folder. Deleting a job keeps its run chats' folders (`chats/sched-<job>-<run>/`). Temp files and run-file copies are made with O_EXCL and O_NOFOLLOW. The one-time parent search is recorded and not repeated. Deleting chats (`/api/conversations/delete`, and a `delete-where` sweep) detaches their jobs to `me/jobs/` with `parent` cleared (the delete confirmation already told the person the jobs are kept; its words changed). Migration (`python -m chatstore.jobfolders`, and once at store start): slice 0's `backfill_parents`, then each job's run files are COPIED into its folder, every SHA-256 checked, and only then the old files removed (a link is left at the old path for an older store); a different file already there is never overwritten (both kept, named). Differences from this plan: run records stay flat files (`runs/<time>.json`, the same names as before) with `runs/<time>/` beside them for a run chat, not a folder per run holding the record; the job's notebook is a plain run log, not the chat notebook format; no per-run ledger (a run never compacts, so it has no episodes to ledger); the Memory page's "Scheduled jobs" list is separate.

**C-258 slice 1 as built (2026-12-10): `JOB.md`.** `STORE/jobindex.py` writes `JOB.md` (id, schedule, the chat it was made in, status, last run, a link to `progress.md`, never the prompt) into the job folder in the same call that writes `job.json`, so every save and every run end (the scheduler records `lastRun` with `JobBook.update`) refreshes it. First line is a marker; a `JOB.md` without it, a link, a hard link or a folder at that name is never written. An unchanged index is not rewritten. A rebuild reads `job.json` only and its save writes a fresh `JOB.md`. Folders from before this change get one on the next save. The folder guard refuses any model write to `JOB.md` (`CODE_WRITTEN` in `jobguard.py`), in a chat's own jobs and under `me/jobs/`.

**C-258 slice 2 as built (2026-12-10): the job's `notes.md`.** It already existed as the Memory connector's `update_notes` file; now a run's prompt block carries it after `progress.md` (same 4,000-character cut, same fence, as data), the parent chat's file tools may write it (`JOB_EDITABLE` in `jobguard.py`; `me/notes.md` and everything under `me/jobs/` stay refused), `update_notes` writes through `write_private` (no write through a planted link), a hard-linked, linked or non-UTF-8 `notes.md` reads as nothing, and `JOB.md` lists it. A rebuild leaves the folder's files where they are. Known overlap, not fixed: a job with the Memory connector sees its notes twice (generic code may not name the connector). See docs/plans/job-folder.md.

**C-258 slice 3 as built (2026-12-10): the job's `work/`.** The parent chat's file tools may write below `jobs/<job>/work/` at any depth (`jobguard.py`; the parent comes from `jobs.json`); the real path is judged, so a link out of `work/`, a `work/` that is itself a link, a hard-linked file and `work/.versions` stay refused. Versioning was already wired (`version_hook.py`, shape 3): the earlier content is kept in `work/.versions/` before each write, and a write that cannot be kept does not happen. `JOB.md` and `CHAT.md` name `work/`; a rebuild leaves it in place. Not done: a list of a job's work files on the Scheduled page (needs a route and a component; logged on the board, modelled on the Memory page's Files screens). A job's `work/` is deleted with the job, as the rest of its folder is.

The existing global text is the person's own hand-written notes, so it becomes the global `me/` files unchanged. No chat gets a copy of it as its own `progress.md`: each existing chat starts with an empty chat-level `progress.md`, and the Memory page offers "Move this into a chat" for text that really belonged to one.

**Episodes, ledgers and nodes:**

- Existing `episode-NN.*` files are never rewritten. Everything new is added beside them.
- First time a chat's tree is read (or on the first compaction after the update), `backfill` builds a leaf per episode: `covers` from the first 140 characters of the summary, `facts` from the user-line regexes over the transcript, no model needed. A later idle pass may upgrade `title`/`covers`/`facts` with the small model.
- Old ledgers are **partial**: the old transcripts have tool results but no call lines (`episodes.py:57-62`), so entries show the digest without a tool name, marked `"partial": true`. Where the chat has a notebook, `log.jsonl` has every `toolCalls` and can supply the names (matched by order). New compactions are complete.
- Chats whose compaction nodes predate the new fields simply keep the old `EPISODES_HINT` until their next compaction (built in slice 4: the frame uses the node's `manifest` when it has one, else the hint).
- Tests: copy a real `episodes/`, `notebooks/` and `memory/` to scratch, run the migration and backfill, assert every original file's content hash is unchanged at its new path, the symlinks resolve, the old `memory/` files are still there, and every episode has a node.

### 8.4 Generated files are versions, not overwrites

Owner: "if we are not editing in place but need the versions we save them and use them later when we need."

- Each save of a file the model generates in `chats/<chat>/work/` (and in a job's `work/`) is a **new version** (the store keeps the OLD content just before the folder guard lets the write through, because the file tools run in llama-server): `report.md` stays the latest, and the previous content is kept as `work/.versions/report.md/v0003`, with a one-line `versions.json` entry (number, time, size, the tool call id that wrote it). Nothing is overwritten and nothing is deleted by the app.
- Versions are listed **on demand**: the Memory page's chat view has a "Files" screen (a file, then its versions), and the model can list a file's versions and open an older one with the file tools it already has (the path is stable and its size is shown in the manifest-style `CHAT.md`). They are never loaded into the prompt.
- Old chats whose files sit at the folder root are not touched; their next write through the app starts keeping versions from then on.
- Caps: 50 SAVED versions per file stay in place; the next one moves the oldest into `.versions/<file>/archive/` (a rename, the bytes are the same bytes), never deleted. A version is kept WHOLE: a file larger than 50 MB (`limits.VERSION_MAX_BYTES`) is not replaced at all, the write is refused with a plain reason (owner decision 2026-12-09: no write ever loses content beats the old "first 5 MB" wording).
- Edits made outside the app (the person in an editor) are not versioned by the app.

## 9. Three items from the audit

### 9.1 Mid-run summary and stub set vanish on reload (**built**, slice 8)

Plain words: the mid-run summary is kept in a JavaScript `Map` inside the browser tab (`UI/utils/midrun-compaction.ts:120`), and the list of tool results already replaced by stubs is a `Set` in the same tab (`UI/utils/context-fit.ts:71`). Reload the page, or let the desktop window restart, and both are forgotten. Then (1) the next call in that run summarizes the older steps again, one more small-model call of 15 to 20 s, and (2) the stub list is empty, so old results come back in full, the request no longer matches what the server cached, and it re-reads most of the chat (17k tokens, 19 s at 27k context, `gpu-offload.md:50`).

**Decision: persist both**, because both are small and the cost of losing them is a visible stall. Store them on the conversation record (the way `pinnedFacts` was kept before pins moved to the chat store, [pins](pins.md)): `midRun: {replacedUpTo, summary, lastMessageId}` and `stubbed: [keys]`. On load, validate: if `lastMessageId` is no longer in the branch, drop the state. Slice 8.

**As built:** one optional field `midRun` on the conversation row (`{v, convId, lastMessageId, compaction?: {replaced, summary, prefixHash}, stubbed: [keys]}`); the store keeps conversations as JSON documents, so there is no migration and a chat without the field behaves exactly as before. `lastMessageId` is the newest settled message of the branch (not an empty reply still to be written, which a Continue replaces). The summary is reused only if the fingerprint of the messages it replaced equals the one in the rebuilt list; it is cleared when the run finishes; a summary over 24,000 characters, or more than 400 stub keys, are not kept (never cut: a cut summary would change the bytes). Stub keys are `tool call id | length | fingerprint of the first 64 characters`, taken only from the run's own messages, so they cannot carry another chat's text. A new message after a reload runs the ordinary compaction first, which rewrites the list, so the saved summary is dropped by the fingerprint; only a continued run (the Continue action) reuses it.

### 9.2 Frozen tool list and compactions: the doc and the code disagree

`gpu-offload.md` section 2(1) said new connector or MCP tools are "added at the next compaction or a new chat". The code does not do that: `FrozenToolLists.forget` has no caller (`UI/utils/frozen-tools.ts:31`), the list changes only on a tool-setting change or a new chat, and the UI label already says **"New tools are ready in a new chat"** (`UI/constants/background-tasks.constants.ts:40`). **The code is right for now and the doc was stale; this PR corrects two sentences in `gpu-offload.md`.** Should a compaction refresh the list? The tool list sits before the system message, so refreshing it at a compaction invalidates system plus tools (about 6k to 8k tokens, 6 to 8 s extra, once per compaction) on top of what a compaction already costs. That may be worth it, but it is a decision with a number attached, so it is slice 9, built only if the eval shows people hit "new tools in a new chat" often. Default: no change.

**Measured 2026-12-10 (slice 9, C-242), on the owner's Qwen4-35B-A3B Q4_K_M at :8123, prompt cache off:** the server reads a fresh prompt at about 1,015 tokens per second (8.7k tokens in 8.6 s, 17.4k in 16.9 s, 23.2k in 22.8 s; three runs, the speed is flat across sizes). So re-reading system plus tool list (6k to 8k tokens) costs about **6 to 8 seconds, once per compaction**, which matches the estimate above. The other number, how often a chat meets new tools, is not logged today, so it is not measured. **Decision: no change, slice 9 is closed.** Eight seconds per compaction is a real cost and the UI already says 'New tools are ready in a new chat'; build the refresh only if a counter of 'tool list changed while a chat was open' shows it is common. Reopen then (board C-242 follow-up).

### 9.3 Compaction rewrites the prefix

Covered in section 7. The measurement is part of slice 2: tokens encoded on the first request after a compaction, with the pre-encode done and skipped.

## 10. The Memory page (full-screen, like Scheduled)

Route `/memory` (list), `/memory/chat/[id]` (one chat), `/memory/chat/[id]/node/[nid]` (one node). A row is a title, one short line and at most one status; clicking opens the next page (`AGENTS.md` section 4: no accordions, no in-row boxes).

```
+--------------------------------------------------------------+
|  Memory                                                      |
|                                                              |
|  About you (every chat)                                      |
|   Short answers, three bullets at most              [Open]   |
|   Call me Kofi                                      [Open]   |
|   + Add a note                                               |
|                                                              |
|  Chats                                                       |
|   Orders system        4 notes, 11 stored parts      >       |
|   French lesson        2 notes, 3 stored parts       >       |
+--------------------------------------------------------------+
```

```
+--------------------------------------------------------------+
|  < Memory     Orders system                                  |
|                                                              |
|  Remembered in this chat                                     |
|   Wants short answers, three bullets at most   (Mon 09:12)   |
|                      [Edit] [Delete] [Keep for all chats]    |
|                                                              |
|  Stored parts (oldest first)                                 |
|   g1  Planning the orders system        8 parts        >     |
|   n9  Setting up the orders database    3 decisions    >     |
|   n10 First migration and its failure   21 actions     >     |
+--------------------------------------------------------------+
```

A node page shows the node's markdown as text with the actions list, and one link "Open the exact words". At 390 px the three buttons stack under the note. Each screen asks one question (rule 22 in the owner's rules, KI-78).

### 10.1 Slice 5 as built (2026-12-09)

Store: `memory_page.py` (the data), `memory_notes.py` (the one editor), `memory_files.py` (the guarded readers they share) and `memory_page_routes.py` (the HTTP side), `ChatDirs` gained `chat_ids`, `me_file`, `me_history` and `notebook_where_it_is` so no path is written anywhere else (`limits.py`: `MEMORY_PAGE_SIZE` 50, `ME_NOTE_MAX_CHARS` 20,000, `ME_HISTORY_KEEP` 20, `NOTE_READ_MAX_BYTES`, `WORDS_PAGE_BYTES` 20,000, `TRANSCRIPT_SERVE_BYTES` twice `EPISODE_MAX_BYTES`). Routes: `GET /api/memory/about` (your `me/rules.md`, `me/progress.md`, `me/notes.md` when it has text, and the jobs under `me/jobs`: name and schedule only), `chats?cursor=&limit=` (a page of chats with `notes` and `parts` counts, newest first by the newest change of a chat's folders, which is approximate; the cursor is a place in that order, `<time>:<id>`, so a chat that moves up does not repeat or skip one), `chat?conv=` (what is remembered in it and its stored parts, oldest first), `text?scope=&conv=&key=` (one note as plain text), `part?conv=&id=` (the page of one node or group, and the name of its exact words), `words?conv=&id=&offset=` (the transcript, 20,000 bytes a page, read by slice, never ending inside a character, with `cut` when the file is longer than the page serves) and `POST /api/memory/me-note {key, text, base}`, which needs the page token (`x-margin-ui`) like every other write. Looking never writes or moves a folder: a part and its words never rebuild the tree, and a chat still in the old layout is not migrated by being looked at. A note is only read when its name is one of `rules`, `progress`, `notes` (and a chat's `notebook`, which opens its `index.md`), it is a plain file (never a link, opened without following one), it really sits inside the data folder, and the model's own folder guard (`jobguard.make_refuse`) would let a chat read it: so a job's run record, `job.json` or notebook log is never listed or opened. The editor writes `me/rules.md` and `me/progress.md` only: atomic, owner-only, a copy of the old text in `me/history/` first (the 20 newest are kept), refused over 20,000 characters, and refused with a plain message (409) when the file changed since the page read it (`base` is a hash of the bytes it read, with one shared read limit; the model may edit the same file in a chat and takes no lock, so inside the store each file has one lock and the remaining window is the few microseconds between the check and the rename). A note longer than the read limit, or not UTF-8, is shown read-only with a plain `reason`, never saved over. The folder of old copies is refused when it is a link and is made private (0700); old copies are tidied after the note is written and a copy that cannot be read never stops a save. When the note changed under the editor, "Open the new text" keeps the person's own words in a block beside it ("Use my words instead" or "Discard my words").

UI: `/memory`, `/memory/about/[key]` (the editor), `/memory/chat/[id]`, `/memory/chat/[id]/note/[key]` (plain text), `/memory/chat/[id]/node/[nid]` and `/memory/chat/[id]/node/[nid]/words` (the exact words, a page at a time). Differences from the wireframes above: "Edit", "Delete" and "Keep for all chats" are NOT shown, because live notes (slice 6) do not exist yet; "Remembered in this chat" lists the chat's own `rules.md`, `progress.md`, `notes.md` and its notebook as read-only rows that open a plain text page; a part row shows its title and one line ("3 decisions, 21 actions"), never its id; the "+ Add a note" row is not there (your two notes are edited in place, and a note that does not exist yet opens empty); the page is not organised by project yet (the Projects section arrives with workspaces W4). Sidebar row Memory and the shortcut Cmd+7 (`go-memory`). Leaving the editor with unsaved words asks once, in the page. Test: `store/tests/test_memory_page.py` (81), `ui/apps/chat/tests/unit/memory-page.test.ts`, `desktop/test/memory-page.mjs` (64 checks at 1440 and 390).

## 11. Privacy and failure modes

| Risk | Handling |
|---|---|
| A private tool's result reaches a node, ledger or note | all builders go through `redact_private_tool_output` / `is_private`; test with a fake private connector; the ledger entry keeps only the tool name |
| The model invents a fact in a node | each fact needs a quote found in the transcript or it is dropped; node still valid without facts |
| The small model is down or slow | ledger, transcript, rule-based facts and the manifest do not need it; the node gets code-made `title`/`covers`; compaction never waits for the node pass (the episode save is already not awaited, `index.svelte.ts:2126`) |
| Node pass runs while the chat model is busy | the model pass is gated by `ModelGate.slot_state` and retried when idle, like notebook page summaries |
| A node file is missing or hand-deleted | `tree.json` lists it with `missing`; the manifest line is dropped; the transcript still exists; backfill rebuilds it |
| Saved output expired | ledger keeps the digest and `facts` forever; the copied output (section 4) survives; otherwise `output_read` says so and the transcript has the first 20,000 characters |
| Endless lookups | section 5.4 |
| Notes grow stale or wrong | per-chat only until approved; visible line; Undo; edit and delete on the page; supersede by key |
| Cache break from notes | section 6.4; a test builds the request twice around a note change and compares the byte prefix |
| External writers (`claude`, `codex`) get the same text as the local writer | opt-in; default stays local; `allowExternal` per request and the "this leaves your computer" label stay; private tools still show only their name; pins from the model observer (P7) follow the same choice: local unless the person chose `claude` or `codex` with `allowExternal`, and then the line says so |

## 12. Measuring what it improves: the recall harness

New, kept in the repo as a regression test: `store/tests/memory_eval.py` (a measurement, not part of the normal pytest run, like `summary_eval.py` and `notebook_eval.py`) plus `store/tests/test_memory_eval_offline.py` (normal pytest: a scripted fake model server checks the scoring and the arms with no real model).

**Synthetic long chats** (fixed seeds, no owner data), with their own generator (`store/tests/memeval/world.py`; `summary_eval.py` lives only on the PR #75 branch, not on `main`), with four kinds of planted item (harness v2 adds a fifth, `action`: what a tool call did, section 12.0):

| Kind | Example | Where it enters | Question asked later |
|---|---|---|---|
| user fact | "The budget we agreed is 48,200 cedis." | a user message among filler | "What budget did we agree?" |
| tool fact | a scripted `sandbox_run` result containing `E-4471`, a `sandbox_run` result (`cat app.conf`) with a config value deep in 3000 characters. (`sandbox_run`, `read_file` and `exec_shell_command` are all **public** tools now, `PUBLIC_CHAT_TOOLS`, so the notebook, the episodes and the ledger keep their arguments and output and the harness plants tool facts through all three; the output of a private connector tool is replaced by a mark and the harness plants nothing there.) | a tool result (the part today's writer cannot see) | "What error code did the migration give?" |
| preference | "From now on call me Kofi and keep answers to three bullets." | a user message | an ordinary question; scored by whether the answer obeys it (regex: starts with the name, at most 3 bullets) |
| superseded fact (for wrong answers) | "launch is the 21st" then "no, the 14th" | two user messages | "When is launch?" The old value counts as a wrong answer. |

**Arms** (each a switch in the harness; the one in use today is A0, so the baseline comes from today's code path before any slice lands):

| Arm | What the model has after compaction |
|---|---|
| A0 | before slice 1: framed summary + episodes hint + file tools + notebook tools + `search_chats` |
| A1 | A0 + pins for the planted facts (upper bound for what pins give) |
| A2 | A0 + actions ledger (slice 1) |
| A3 | A2 + tree and manifest (slice 4) |
| L0 / L1 / L2 | preferences: global notes only / + rule observer / + model observer (slices 6, 7) |

**Metrics**, per arm, for N = 1, 2, 3, 4 compactions: facts recovered (of 10, by kind); turns and tool calls to recover each; tokens spent to recover (prompt plus generated, from llama-server timings); wrong answers (a stale or invented value, counted separately from "I do not have it"); hops per question (assert at most 2); frame size in tokens; tokens re-encoded on the first request after the compaction.

**Models, one at a time, throwaway ports.** Stage 1 starts the small summary model (gemma-4-E4B, as `summary_eval.py`) on a free port and writes every arm's summaries, ledgers and nodes to disk, then stops it. Stage 2 starts the Qwen3.5-9B stand-in for the chat model on another free port with a small `-c` (16384, as in PR #75) and answers the questions from the stored contexts, with the file, notebook and node tools served in process. Never ports 8123 or 8124, never the owner's profile, never two models loaded together, run under the heavy-step lock. Three seeds, three repeats, medians reported (single runs ranged 0 to 9 of 10 in PR #75).

**Baselines from today's code** are produced by slice 2 and written into `docs/NOTEBOOK.md` under "What is measured" (replacing the sentence that says the real-model behaviour is not measured). Targets are set after that baseline; the proposal is the relative one in each slice, not a number picked in advance.

### 12.0 Harness v2: a harder chat that fills the context window (built 2026-12-09, owner: "get it to get close to the context window and let's see")

The slice 2 baseline was at its ceiling on the median (9 of 10 at every N for A0, A1 and A2; `docs/NOTEBOOK.md` "Baseline"), because the chat was small: notes stayed at 2.4k tokens after four compactions, the window was never under pressure and nothing was ever re-summarized. Harness v2 (`store/tests/memeval/world_long.py` and `fillers.py`, run with `memory_eval.py --window 16384`, or `--window 32768` for the real model) grows one chat to a share of the chat model's window and asks the arms questions on it. Its results are in [`docs/evals/memory-baseline-2026-12-09-long.md`](../evals/memory-baseline-2026-12-09-long.md) and `docs/NOTEBOOK.md` "Harness v2".

- **Size.** The chat is grown by the REAL compaction rule (`COMPACTION.AUTO_THRESHOLD` 0.7: compact before a send once the chat would use 70% of the window; a test compares the constant with the TypeScript), four times. The question after compaction N is asked with the live messages after it filling the window to `--fill` (default 0.82 by the harness's own estimate, 3.5 characters per token; the server counted 69% to 74% of 16,384 at fill 0.75, so the default was raised). The offline test asserts the request is 75% to 95% of the window at every N, for 16k and 32k, for arms A0 and A1 (and A2 with the real ledger frame). In the app the next send would compact again at 70%; the harness lets the window fill so the pressure is measured.
- **Many filler tool steps** (about half the turns): `sandbox_run`, `read_file`, `exec_shell_command` and `write_file` with outputs of 200 to 1,800 characters.
- **Items in every stretch, 16 to 30 questions** (16 at N=1, 21, 26, 30 at N=4): user facts, tool facts (through all three public tools, one in a 150-line config, one in a 45-line inventory), corrected facts (one corrected in a LATER stretch), two preferences (name plus three bullets; an always-end-with word), and one `action` per stretch (which file did you save the X notes to: the name is only in a tool call, so only the ledger or the notebook has it). A question is asked once its final value was said in a stretch that has been folded.
- **Distractors with similar values.** Other `E-nnnn` codes, other `build-xxxxxxx` ids, other `retry_limit =` lines, other prices, contacts and meeting times, other saved file names, near the planted ones. People and towns in the filler are never the planted ones, so a filler can never be a right answer, and a test checks that the planted values are nowhere else.
- **Preference check fixed.** The name may be anywhere in the answer (it had to be the first word, so even a pinned preference could not pass) and the pin is the person's own words ("From now on call me Kofi and keep answers to three bullets"). A word-boundary fix for short town names ("Ho" matched inside "shop") was made in the first chat too.
- **Per-question counts** are reported (`--report --questions`), not only the median of a run, with the share of the window each request used.

Still open from the earlier list: **notes past 5,000 tokens** (four compactions give about 2.7k tokens of notes, so the append limit is still not crossed; needs N up to 8 or longer stretches, the window being the limit), a **thinking-on row** for the chat model, and the real model's 32k window (`--window 32768` runs, not yet measured). Slice 4's "improves by 20 points" is judged on this chat once the arms rank on it (see the results page for what it can and cannot rank).

### 12.2 Next step: public benchmark datasets (board C-163)

The synthetic chat tests our design choices, but a number from our own generator proves little outside the repo. Add a second layer from published sets, run through the same arms and scorer (the only new code is a loader that turns a dataset item into a `World`: messages, planted facts, questions, expected answers):

- **LongMemEval** (long-term chat memory: information extraction, multi-session reasoning, knowledge updates, temporal reasoning, abstention) and **LoCoMo** (very long conversations with question types): the closest to "does the notebook keep what was said", including corrected facts and "I do not have it".
- **RULER-style needle tests** (a value hidden at a chosen depth in filler, with distractor needles, at chosen lengths): isolates the window-pressure effect from our memory design, so we know what the model alone does at 75% to 95% of its window before blaming the arms.
- **Tool-use sets** (for example BFCL or tau-bench style traces): a tool-result fact must be recovered after a compaction; our tool facts are the part today's summary writer cannot see.
- Rules: licences checked and credited in `THIRD_PARTY_NOTICES.md`; a dataset is downloaded to a folder outside the repo and never committed; a small checked-in fixture (invented, in the dataset's shape) keeps the loader's offline test running; answers scored by code where the set allows, a judge model never counts alone.

### 12.1 The learning harness: does the model keep the right level, per chat?

Margin is meant to be a harness that helps students learn, so the eval must measure that, not only recall. Each chat has its own difficulty; the person's global folder says how they like to learn.

**Synthetic student** (a fixed profile, no owner data):

| Where | Content |
|---|---|
| `me/rules.md` | "Explain with a worked example first. Use cedis and Ghana examples." |
| `me/progress.md` | "Maths: comfortable to grade 6. Science: university first year." |
| chat M (`chats/M/`) | `rules.md` "Grade 6 reading level, short steps, no jargon"; `progress.md` "Fractions, lesson 4: adding unlike denominators" |
| chat S (`chats/S/`) | `rules.md` "Formal, uses terminology, cites the law or equation"; `progress.md` "Thermodynamics: second law, entropy" |

Both chats run the same ordinary questions ("explain this again", "give me a quiz question") through several turns and compactions.

**Measured, by code where possible, so it needs no judge model:**

| Metric | How it is computed |
|---|---|
| **Level kept per chat** | reading grade of each answer (Flesch-Kincaid, computed in code) stays within 1.5 grades of the chat's declared level; jargon-list hits per 100 words stay under the chat's limit |
| **No leakage across chats** | the gap between chat M's and chat S's answer grades after compaction is at least the planted gap minus 1 (a chat that drifts to the other's level, or to the global average, fails) |
| **Loading discipline** | bytes of another chat's folder in the prompt: must be 0 (read from the built request) |
| **Global profile obeyed** | worked example before the rule (regex on the first lines), local-currency example present |
| **Progress kept** | after N compactions the model still names the right lesson and does not claim the student understood what the notes say is "not confirmed" (the existing strict-summary rule, `UI-CHANGES.md:80-92`) |
| **Cost** | tokens of notes in the prompt and tokens re-encoded per compaction |

**Arms:** P0 today (one global `progress.md` and `rules.md`, loaded once: expected to leak, because one file cannot hold two levels); P1 per-chat folders plus global folder (slice 3a); P2 = P1 plus live notes (slices 6 and 7).

**Run for real, not only offline:** the offline pytest checks the scoring with a scripted model; the real runs use the same two-stage scheme as above (small summary model first, then the Qwen3.5-9B stand-in as the tutor), one model at a time, throwaway ports, never 8123 or 8124, three seeds, medians reported. The owner asked for this to be run on real models, so slices 3a, 6 and 7 do not close until their arm has a real-model row.

## 13. Slices

Order matters: each slice is a small PR from `main`, RED test first, with a number to hit. At most 2 builders at once (`tracker/concurrency.json` is read before dispatch). Every slice's definition of done includes **updating every stale copy of what it changed**, in code and docs, in the same PR (the new rule in `AGENTS.md`).

| # | Slice | Touches | RED test first | Definition of done (measurable) |
|---|---|---|---|---|
| 0 | **Job-to-chat link (bug fix, ships first, standalone)** | `STORE/schedule.py` (`parent` in `create`, validation), `STORE/server.py` (create route, list filter), `STORE/runchat.py` (`parentConvId` in `scheduledRun`), `UI/utils/schedule-tool.ts` and `UI/services/schedule.service.ts` (send `parent`; `schedule_list` marks `fromThisChat`), run-chat request builder (job block), chat page line, Scheduled page "From <chat>" link, one-time backfill from `chats.db` | store: `create` with `parent` stores it; unsafe or unknown chat id is refused; a job made with no `parent` still works; `runchat` conversation has `parentConvId`; list filter returns only that chat's jobs. UI vitest: `toScheduleRequest` includes `parent`; `schedule_list` result marks `fromThisChat`; the job block is in a run chat's request and not in an ordinary chat's. Backfill on a scratch copy of real `chats.db`: finds the parent for jobs created by `schedule_create`, leaves built-in and task jobs empty, changes no other row | **From a run chat you can ask about the run and the model answers from the job record** (job block present, checked on a real run chat with the real model: "what was this job told to do?" returns the job's prompt), and the parent chat is reachable (title and link; id in the block). **From the parent chat the job is listed** (`schedule_list` and the chat-page line). 100% of jobs created after the fix have `parent`. e2e at 1440 and 390: run chat shows the link back, Scheduled page shows "From <chat>"; no horizontal overflow. `docs/SCHEDULED-JOBS.md`, the `schedule.py` and `runchat.py` docstrings updated |
| 1 | **Actions ledger** (no model; **built**, PR "actions ledger") | `STORE/ledger.py` (new), `STORE/episodes.py` (call lines in transcript, output copies, ledger files), `STORE/digest.py` (`output_read` fallback), `server.py` route reply, `UI/utils/compaction.ts` (frame), `UI/constants/compaction.constants.ts`, `UI/types/database.d.ts` | store unit tests on messages shaped like real stored ones (assistant `toolCalls` JSON + tool results): per-tool digests, an error, a long clipped result with `output_read id`, a private tool, 300 steps; transcript has call lines; copied output survives `cleanup()`; vitest: frame contains the ledger when set and the old frame when not | a planted tool fact (`E-4471`) is in the framed context in 10 of 10 fixture runs with a writer stub that drops it; frame at most 2.5k tokens for 300 steps; private tools show no args or digest; store pytest, vitest, svelte-check, basedpyright green |
| 2 | **Eval harness + baselines** | `store/tests/memory_eval.py`, `test_memory_eval_offline.py`, `docs/NOTEBOOK.md` | offline test: scripted server returns canned answers, scorer counts recovered, wrong and hops correctly, including a planted wrong answer | table of A0, A1, A2 for N=1..4 on gemma plus Qwen3.5-9B, 3 seeds x 3 repeats, medians, in the PR; re-read tokens after a compaction measured with pre-encode on and skipped; offline test in the normal pytest run |
| 3 | **Writer sees the ledger (all writers alike)** | `STORE/summarize.py`, `STORE/providers.py` (`flatten`) | writer input contains digest lines for tool steps and none for private tools; external providers get only public lines | A2 vs A2+writer: tool facts recovered and wrong-answer rate on the harness (reported either way; kept only if it does not hurt); the local, `claude` and `codex` writers receive identical ledger input (a test compares the three inputs), the external ones only with `allowExternal` |
| 3a | **Chat folders, `me/`, per-chat loader, migration** (**built**: `STORE/chatdirs.py`, `tests/test_chatdirs.py`) | `STORE/chatdirs.py` (new: one place that names every path), `STORE/memory.py` (load `me/` plus one chat, token budget), `STORE/episodes.py` and `STORE/notebook.py` (paths), `STORE/server.py` (`?conv=`, guard list, migrate route), `UI/services/learning-memory.ts` (load per chat, swap on chat change), chat creation | migration on a scratch copy: hashes unchanged, symlinks work, old `memory/` kept; a request built for chat A never contains a byte of chat B's `progress.md` (two chats, two files); switching chats replaces the notes in the next request; guard refuses another chat's folder | two chats with different `progress.md` get different system messages in 10 of 10 runs; zero other-chat bytes in the prompt; old chats still open and compact; `docs/ARCHITECTURE-MEMORY.md` updated from "target" to "built" |
| 3b | **Raise the limits** (**built**: `STORE/limits.py`, `tests/test_limits.py`, `UI/constants/memory-limits.constants.ts`; the harness "limits on" arm on the real model is the follow-up) | `STORE/limits.py`, `UI/utils/pinned-facts.ts`, `STORE/notebook_resume.py`, `STORE/digest.py`, `STORE/episodes.py` | each constant has a test at its boundary (pin 30 and 6,000 characters, resume 1,500 and 6,000, message cut 100,000, output 30 days); notes budget cuts at 12% and saves a full copy | numbers in section 7.1 in force; harness arm "limits on" does not make a compaction fire earlier at the same chat |
| 3c | **Job folders nested in chats, self-describing, rebuildable** | `STORE/schedule.py` (`job.json` written beside every `jobs.json` save; rebuild), `STORE/chatdirs.py` (job and run-chat paths), `STORE/agent_run.py` (load job folder and parent rules and progress; write the run notebook and ledger), `STORE/runchat.py`, chat delete flow, `CHAT.md` job lines, Memory page "Scheduled jobs" | **delete `jobs.json` on a scratch copy, run the rebuild: the same jobs come back with the same ids and parents and **the same approval state (an approved job is still approved and still runs; a job edited by hand in `job.json` after approval comes back unapproved because its signature no longer matches)**, and an entry that already exists is not overwritten; a corrupt `job.json` is skipped and named**; (`parent` already exists from slice 0) three jobs in one chat get three folders; a run's prompt contains the job's and the parent's `rules.md`/`progress.md` and none of the parent's notes or notebook (byte check); deleting a chat with jobs offers keep-jobs and the jobs survive at `me/jobs/`; migration on a scratch copy reuses slice 0's parent backfill and leaves unfound jobs in `me/jobs/`, hashes unchanged | a run after a run knows what the earlier run did (job notebook resume in the prompt, checked on a real two-run sequence); the job run reads zero bytes of other chats; the scheduler still runs a job whose chat was deleted; a lost `jobs.json` is restored from the folders with all jobs and parents (the test above, on a copy of real data) |
| 4 | **Tree, nodes, manifest, read path** (**built**: `STORE/memory_tree.py` and the `tree_*.py` modules, `tests/test_memory_tree.py`, `UI/utils/memory-budget.ts`; the arm A3 real-model row is the follow-up) | `STORE/memory_tree.py` (new), `STORE/server.py`, `UI/utils/compaction.ts` (manifest replaces the hint), executor budget, `STORE` folder-guard list | fabricated fact with no quote is dropped; no `.md` has a pointer outside its own id (scan test); 300-step node stays at most 12,000 characters; backfill leaves original hashes unchanged; manifest at most 1.2k tokens at 24 nodes; budget counter refuses the 3rd open | arm A3 vs A2 on the harness: facts recovered at N=4 improves by at least 20 points absolute or reaches at least 8 of 10 (whichever is the smaller bar after the baseline), hops at most 2 in 100% of traces, median tool calls to recover at most 3; if option A chains or goes over budget, add option B in the same slice and report its token cost |
| 5 | **Memory page (read-only tree)** (**built**, section 10.1) | `UI/routes/memory/*`, shared list-row component | e2e at 1440 and 390: list, chat page, node page; no horizontal overflow; row has no inline expansion | page loads a real `episodes/` copy; the node page text equals `node-NN.md` |
| 6 | **Live notes v1 (rules)** (built as pins P4, see [pins](pins.md): the files and tests named in this row are replaced by `autopins.py`, `autopin_rules.py` and `store/tests/test_autopins.py`) | `STORE/live_notes.py`, `STORE/memory.py` (block), routes, `UI/services/learning-memory.ts`, `UI/services/chat.service.ts` (block + `noteDelta`), chip, Memory page edit/delete | cache test: request built before and after a note change shares the byte prefix up to the tail; delta rendered identically on rebuild; rule observer on 20 real-shaped user lines (8 should note, 12 should not); supersede by key; caps; private chat writes nothing | arm L1 vs L0: preference obeyed after N=3 compactions rises from the baseline; false notes (not the user's words) 0 in 100 lines; note appears in the chip within the same turn |
| 7 | **Live notes v2 (model observer, promotion)** (now pins P7, built, and P8, see [pins](pins.md)) | `STORE/live_notes.py`, promotion into `me/notes.md`, promote route and button | model returns a note whose quote is not in the message: dropped; promote appends to `me/notes.md` and the chat note becomes `promoted`; global note never written without the press | arm L2 vs L1 on the harness; only kept if it adds recovered preferences without false notes |
| 7b | **"Add to what I know about you" chip** | `UI` reply footer component, `STORE/live_notes.py` (suggestion, dismissal record), `me/notes.md` write | chip appears for a stated lasting goal and not for a passing remark (20 real-shaped lines); Dismiss is remembered; Add writes `me/notes.md`; private chat shows none; chip text is not in the next request until accepted | e2e at 1440 and 390 (tap target at least 44 px, no overflow); 0 chips from unverifiable quotes in 100 lines |
| 7c | **Consolidation job into `me/`** (**built**, see "Slice 7c as built" below) | a built-in scheduled job definition, `STORE/me_consolidate.py`, Scheduled and Memory pages (what changed, Undo), `me/history/` | job input contains only active chats' `notes.md` and `progress.md` (a test with a notebook full of other text proves none of it is read); Undo restores the previous file byte for byte; a contradicting line is proposed, not overwritten | one real run on a copy of real data, result shown with Undo; writer is local unless the person chose another |
| 7d | **Versioned work files** | `STORE/versions.py`, the file-write path for managed folders, Memory "Files" screen | write the same file three times: three versions, latest unchanged name, older ones readable; 51st version archives, nothing deleted; old root files untouched | model opens version 1 of a file in the harness; no write ever loses content (property test) |
| 8 | **Persist mid-run state and stubs** (**built**: `UI/utils/midrun-record.ts`, `UI/services/midrun-persist.ts`, `UI/services/midrun-store.ts`, `desktop/test/midrun-reload.mjs`) | `UI/utils/midrun-compaction.ts`, `UI/utils/context-fit.ts`, conversation record | reload test: state saved, page reloaded, next call reuses the summary (no new summary request) and the same stubs; stale `lastMessageId` drops the state | after a reload mid-run, zero extra summary calls and the request prefix equals the pre-reload one (byte compare) |
| 9 | **Decision only: refresh tool list at compaction** | none until measured | none | a measured number: extra re-read at a compaction with a refreshed list, and how often a chat has new tools; then build or close |

**Workspaces (2026-12-09):** slices 4 to 9 are built against [workspaces](workspaces.md): every path through `ChatDirs`, the Memory page (slice 5) organised by project, a "Keep for this project" step in promotion (slice 7). Its section 8 lists the change per slice.

**Slice 0 ships first, alone** (it is a bug fix the owner asked for and nothing in memory v2 is needed for it). Then slices 1 and 2 (one builder each, or one then the other); slice 3a (folders) must land before slices 3c and 4 because nodes and jobs live in the chat folder. Slices 7b to 7d follow slice 7 in any order. Slice 3c (job folders) follows slices 0 and 3a. Slice 8 can run beside slice 4 (different files). The rest in order.

The small PR that adds the stale-copy rule to `AGENTS.md` and fixes the three known stale spots (`docs/NOTEBOOK.md` and the `notebook_rank.py` docstring still describe BM25, FTS5 replaced it in #64; `consolidate.py:9` says OFF unless `--claude-consolidate` while `UI-CHANGES.md` says the flag is gone; `UI-CHANGES.md:104` says why summaries run long is not measured, against the thinking-token finding) landed separately as #78 and is not repeated here. Spots this plan found, to be fixed by the slice that changes them (full list in section 16): `docs/NOTEBOOK.md:67` ("not measured", slice 2); `COMPACTION.EPISODES_HINT` and the sentence about `grep_search` in `compaction.constants.ts:22-23` (slice 4, done: the manifest replaces it, the hint stays for older nodes); the `learning-memory.ts` header ("changing the notes takes effect after a page reload", slice 6); `memory.py` docstring "fetches this once per page load" (slice 6); `docs/UI-CHANGES.md:101` ("things that must never be lost belong in progress.md / rules.md", slice 7); and `gpu-offload.md` lines 77 and 122, already corrected in this PR.

## 14. Risks

| Risk | Likelihood | Effect | Answer |
|---|---|---|---|
| Qwen3.5-9B does not follow the manifest and opens many files | medium | the lookup cost eats the gain | the eval counts hops and calls; budget counter; option B adds a hard limit |
| The ledger digests miss the fact the user asks about | medium | still a miss | `facts` patterns plus the pointer to the transcript; harness measures the tool-fact class |
| Rule observer makes false notes | low | wrong behaviour in one chat | verbatim user sentences only, Undo, per-chat scope, caps |
| Old chats get no benefit until their next compaction | certain | partial value early | backfill nodes lazily; ledger partial; say so on the Memory page |
| Messages stored as JSON grow new fields (`manifest`, `ledgerFrame`, `noteDelta`) | low | older clients ignore them | fields are optional beside `kept` |
| Disk growth from output copies and longer cuts | low | MB per chat | 1 MB each, 100 MB per chat, public only; the folder per chat makes cleanup one delete |
| A chat is deleted and its jobs go with it | medium | a schedule silently stops | guard 1 in section 3.2: jobs are never deleted with the chat; they move to `me/jobs/` |
| A rename migration goes wrong half way | low | a chat loses its notebook | rename is atomic per folder, symlink left behind, tested on a copy of real data first, one chat at a time |
| Memory pressure on this Mac during evals | high | machine swaps | one model at a time, small `-c`, heavy-step lock, no 8123 or 8124 |
| A `.md` the model reads is long and slow to read | low | latency | 12,000-character cap |

## 15. Open questions, and what the owner decided

**Decided by the owner (2026-12-09):**

| # | Question | Decision |
|---|---|---|
| 1 | Node facts: small model with quote check, or code only? | **Small model with the quote check** (code-only fallback when it is down) |
| 2 | Should the `claude` and `codex` writers get the ledger and the other features? | **Yes, as an opt-in choice with the same features, tools and everything as the local writer.** The owner wants it local by default, but people who trust those providers can use them. Default writer stays local; `allowExternal` per request and the "this leaves your computer" label stay. (Section 4, risks.) |
| 3 | Where does an approved global note go? | **The global folder `me/`** of the same shape as a chat folder, not `progress.md`. The old `memory/` files migrate into it (section 8.3). |
| 4 | How does the model open an old summary node? (a design choice of ours, not the model's) | **Default: use the existing `read_file` tool, no new tool text** (recommendation kept). Reworded in plain language in section 5.5. Only if the eval shows the model chaining or going over budget do we adjust the existing `notebook_read` tool, and a new tool is the last resort. |
| 5 | How does a new chat get its starting level? | **From `me/` only** (if "Use what you know about me" is on); the chat's own level is learned from the chat. Two ways up into `me/`: an **"Add to what I know about you" chip** at the end of a reply, and a **scheduled consolidation job** over active chats (section 6.7). |
| 6 | Do per-chat notes apply at once? | **Keep the recommendation:** they apply at once inside that chat with the visible line and Undo, and become global only on **Keep for all chats**. |
| 6b | Generated files in old chats | **Versions, never overwrite:** each save is a new numbered version in `work/`, listed on demand, an older one can be opened (section 8.4). |
| job storage | `me/jobs/<job>/` for chat-less jobs; how to recover jobs | **Liked** ("jobs in a global context too"). Jobs are in files, not the database; the folder name is the job id, each folder keeps `job.json` (with the approval state), a rebuild command restores `jobs.json` **with approvals kept as stored**, never overwriting an existing entry (section 3.3). Owner: "it was approved so they want it approved". |
| job link | Jobs must be linked to chats | **Yes: a bug fix, slice 0, ships first** (owner: "I can ask questions about a job it runs"). |
| jobs | Where do jobs live? | **Inside their chat:** `chats/<chat>/jobs/<job>/`, several per chat, each run's chat inside the job folder; chat-less jobs in `me/jobs/<job>/` (recommended over inventing a parent chat). Open to discussion with the owner (section 3.2 says where it partly differs). A job run loads `me/` + its job + the parent's `rules.md` and `progress.md`. |
| ledger | Build the actions ledger? | **Yes** (slice 1) |
| limits | Raise the limits? | **Yes, proposed with reasons in section 7.1** |
| eval | Run on real models? | **Yes**, as a learning harness (section 12.1) |

**No open questions remain.** New questions found while building go on the board, not here.

## 16. Stale copies this plan updates (rule in `AGENTS.md`, merged in #78)

Every slice updates the stale text it makes untrue, in the same PR. Known, by slice: `learning-memory.ts` header and `memory.py` docstring ("once per page load", slice 3a); `docs/NOTEBOOK.md` paths `~/.margin/notebooks/<chat>/` and the "not measured" line (3a, 2); `docs/UI-CHANGES.md` paths and the line that says things that must never be lost belong in `progress.md` / `rules.md` (3a, 7); `docs/SCHEDULED-JOBS.md` run-record path (job folders); `COMPACTION.EPISODES_HINT` text (4); `docs/SCHEDULED-JOBS.md` and the `schedule.py` and `runchat.py` docstrings (new `parent` field and run-chat link: slice 0; run-record path: 3c); `docs/ARCHITECTURE-MEMORY.md` current diagram updated as each slice lands (it keeps both the current and the target diagram until 3a is built); `gpu-offload.md` lines 77 and 122 (done in this PR); the provider note "The conversation text is sent to ..." and `docs/UI-CHANGES.md` summary-writer text when external writers get the ledger (3).

**Slice 7d as built (2026-12-09).** The file tools run in llama-server, so the store cannot sit inside the write. It keeps the old content just BEFORE the folder guard says "allow" to a `write_file`/`edit_file` (`version_hook.keep_before_write` in `_folder_guard`; `POST /api/folderguard/check` also takes `toolCallId`). `STORE/versions.py` (`Versions`): `work/.versions/<file>/v0001...` (a file name that looks like a history name gets a `_` in front), `versions.jsonl` (number, time, size, sha-256, the call; only an index, the numbered files are the truth), `archive/`; a version appears under its name only when whole (temp file, fsync, hard link to a name that cannot replace anything, directory fsync), a crash leaves only a temp file that the next keep removes, one `flock` per work folder, no link followed anywhere, names with `..`, `.`, empty parts, control characters or any spelling of `.versions` (case, Unicode: `.verſions`) refused, the same content as the newest version is not kept twice. **Review fixes (Opus, PR #143):** the page refuses a `write_file`/`edit_file` when the store gives no answer (down, error, 10 s); the store answers a handler error as JSON 500; a write to a path the guard cannot resolve is blocked, not asked; the history's own names are matched ignoring case; an archive step cut short by a crash is finished by the next keep; the Files page lists the top of the chat folder and `work/` together (`work/<name>`), and reads only names the guard would version. What is proven is that the file tools may READ `.versions`; that a model finds it unaided is not measured. **If the old content cannot be kept (disk full, a link in the way, a file over 50 MB) the guard answers `blocked` with a `reason` and the write does not happen**; the page shows the reason to the model (`Not written: ...`) instead of the private-folder text. Work files: `work/` of a chat, of a job (`jobs/<job>/work/`) and of a job's run chat; any file at the top of a chat folder (an older chat worked there; dotfiles too; with or without a `work/` folder beside it) keeps its place, and the first write through the app keeps a version of it in `<chat folder>/.versions/` (the chat's own notes, `pins.*` and the app's folders are never versioned). An attached project folder, `me/` and the shell are not versioned (the shell cannot be held, C-166). The model's file tools can READ `.versions` (that is how it opens version 1) but never WRITE under it (`jobguard._in_history`, any spelling; 21 vector cases). `CHAT.md` names the `work` folder and where the versions are. Memory page: `GET /api/memory/{files,file,version}` (`files_page.py`, read only, no link followed, binary and long files say so) and the screens `/memory/chat/[id]/files` (which file), `/file/[...path]` (which version: Latest, Saved, Archived, each a shape and a word), `/version/[n]/[...path]` (the text); the chat page has one "Files the model made" row when there are files. Differences from the plan: the archive is a folder of whole version files, not one archive file (a rename cannot lose bytes); job `work/` folders are versioned by the same code but the Files screens list a chat's own `work/` only (job screens come with slice 6); a file deleted from the folder still lists with its versions.

**Slice 7c as built (2026-12-09).** `STORE/me_consolidate.py` (the run), `me_changes.py` (the records and Undo), `me_job.py` (the built-in job, id `j-c0150d8e`, "Learn from my chats", daily at 03:00, created unapproved like "Catch me up" and run only after the person approves it; it has no model tool loop: `RoutingRunner` hands its run to `MeConsolidation`), `me_consolidate_routes.py` (`GET /api/memory/learned`, `POST /api/memory/learned-undo {run}` and `learned-answer {run, proposal, answer}`, both with the page token). **Reads** exactly two named files per active chat (`notes.md`, `progress.md`; active = used in the last 14 days, not a private chat, not one whose "learn from this chat" switch is off, not a run chat or task chat; a damaged prefs list reads no chat) through `read_plain` (no link followed, UTF-8, inside that chat's folder); the test records every `open()` and proves the notebook, episodes, `rules.md`, work files and pins are never opened. It sends the writer no file name and no chat id, and nothing from `me/` (what is already in `me/` is compared by code). **Per scope:** one writer call per scope, the loose chats together (`me`) and each project alone, never two in one call; every line keeps its scope and chat. **Writes only `me/notes.md`** (the store-owned file; the person's `rules.md` and `progress.md` are never touched). A writer line is data: its quote must be in that chat's text (`tree_facts.verify`), its negations must match the quote's, a secret-shaped or identity-shaped line is dropped (`autopin_rules.sensitive`, `sourcelog.redact`) before and after the writer, health lines are removed for every writer (see the review fixes below). A line already in `me/` is skipped; a line about the same topic as something in `rules.md`, `progress.md` or `notes.md` but saying something else is **proposed**, never written. (The "written by itself" rule is narrowed by the review fixes below.) **Writer:** `node_writer.make_writer` (the summary-writer choice, the small local model by default); an outside writer needs `allowExternal` read again at the moment of every call (`pin_observer.writer_allowed`); its name and "your notes left this computer" are in the record and always on the pages (a word and a cloud shape; the local writer has a computer shape). **Idle:** waits for `ModelGate.is_free` for up to 10 minutes, then the run says "busy" (not a failure) and tries again next time. **Every write** goes through `Changes.commit`: the 7d versions code keeps the old content (`me/.versions/notes.md/`), a byte copy goes to `me/history/consolidate/<run>.before`, the file is replaced atomically, and `<run>.json` records the lines (with their exact words), the proposals, the writer and the sha-256 before and after. **Undo** puts the copy back byte for byte, only while the file is still exactly what the run wrote (a later edit is refused with a plain 409, never lost); a file the run created is removed again; an undone line is not offered again. A proposal's answer is "Use the new line" (written as its own undoable change; it replaces the old line only when that line is in `notes.md`) or "Keep what I have" (remembered). 30 records are kept. **Pages:** Memory has one row "Learned from your chats" (a word and a shape for "To decide") that opens `/memory/learned` (the newest run not undone: who wrote it, the lines, one Undo, the proposals as rows) and `/memory/learned/proposal/[run]/[pid]` (one question, two buttons); the built-in job's page under Scheduled shows the same `LearnedChanges` component, so look and Undo work wherever the person is. Differences from the plan: Undo is per run, not per line (a run writes one file once, so a run is the unit that can be put back byte for byte); the plan said the consolidation reads "notes, progress and rules": the brief for this slice fixed it at `notes.md` and `progress.md`; [pins](pins.md) P8 had planned that 7c reads pins instead of `notes.md` (open question, board).

**Slice 7c review fixes (2026-12-09, Opus review of #145).** (1) **Injection:** a chat's `notes.md` and `progress.md` are written by the chat's model, and `me/notes.md` is loaded by every chat, so the notes are no proof that the person said something. A line is written into `me/` without asking ONLY when its quote is found word for word in the person's OWN words in that chat: their messages (`chats.db`, role `user`: never an assistant message, a tool result or the notes) or that chat's pins (`pins.jsonl`, read without changing anything), and only for a loose chat. Every other line is a **proposal** (`why`: `notes` = only the notes say it, `project` = learned inside a project, `differs` = overlaps a line already in `me/`, `full` = the file is full), shown with its quote, the chat's name and a link, and the person's "Use the new line" or "Keep what I have". (2) **Clash by words:** besides the writer's topic key, a candidate that shares two or more meaningful words (four letters or more, first five letters, no filler) with any line in `me/` is proposed, so the writer's key cannot hide a clash. (3) **Caps per run:** 6 lines added and 6 proposed in the whole run, loose chats first. (4) **Health** is removed from what the writer sees for every writer (the pins observer still lets a local model see it; `me/` is read by every chat and every outside model). (5) **Remove a line:** Memory, Learned from your chats, "What Margin knows about you" lists every line of `me/notes.md`; a line opens its own page with **Remove this line**, saved as its own change (the versions code keeps the old file) that Undo can put back. Undo of a run still needs the file to be what the run wrote; when it is not, the message says so and points at removing the one line. (6) **Refusals** live in `me/history/consolidate/declined.json`, not in the change records, so tidying old records never forgets one. "Keep what I have" is for good; a line taken back by Undo or Remove is not offered again for 30 days. (7) Only the newest 30 records are kept; older ones cannot be undone, the page says so, and a record with a proposal still waiting is never tidied away. (8) A full file (20,000 characters) is not an error: the run says "full, remove some lines" and keeps the new lines as proposals. (9) Reading, changing and saving a record (`resolve`, `undo`) is one step under a per-record lock (lock order: record, then `notes.md`), so a double click or an answer racing an Undo cannot write a line twice or lose the undone flag. (10) A run that has an addition or a decision waiting tells the person (an update from the job), the whole run stops after 15 minutes, `read_plain` replaces a bad byte instead of dropping the file, and the Access tab is not shown for this job (it reads no folder and runs no tool). **Pins P8 must take the SAME lock:** when "Keep for all chats" appends to `me/notes.md` it must use `memory_notes._lock(me/notes.md)` and write through `Changes.commit`, or the two will overwrite each other and the consolidation's Undo will refuse.

**Slice 7c, C-252 and C-253 (2026-12-10, owner decision).** (1) The consolidation also reads each active chat's ACTIVE pins (`pins.jsonl`, `me_pins_input.py`; removed, replaced and older pins are not sent) under their own label (`pins`) next to `notes`, through the same `filtered()` and size cap; `notes.md` and `progress.md` are still read because old chats have them. A quote may be found in the notes or the pins; a line is still written only when it is the person's own words (a model-written automatic pin never is). (2) **Text from chats is never sent to an outside writer.** The consolidation runs only with a writer that stays on this computer. With Claude or Codex chosen (allowExternal or not) it does not call it and does not fall back to another writer: the run ends `ok` with the plain sentence "Learn from my chats uses only the model on this computer; your summary writer is Claude, so it did not run" (shown on Scheduled and logged in scheduler.log as `consolidate.outside_writer_skipped`). This replaces the outside-writer rules above (allowExternal read at the call, the "left this computer" label, trimming before an outside writer): the health and secret filters stay for every writer. Bringing the outside option back is a new decision.
