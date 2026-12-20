# Memory v2: history

The plan is [docs/plans/memory-v2.md](../plans/memory-v2.md). This page keeps what the plan no longer needs in the way: the "as built" notes of each slice, review fixes, harness details and the first slice table, shortened to decisions, limits and reasons. File-by-file listings, test counts and long walkthroughs were cut (the code and tests have them); the old text is in git before C-283. Sections 1 to 4, 5 (except 5.0), 7 to 11, 14 and 15 were rewritten in [the plan](../plans/memory-v2.md) and [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md).

Read it as a log. Line numbers and counts were true on 2026-12-09 to 2026-12-10. Where a line here disagrees with the code, the code and the plan win.

## Slice 4 as built (was section 5.0, 2026-12-09)

### 5.0 Slice 4 as built (2026-12-09)

Store: `memory_tree.py` and the `tree_*.py` modules (nodes, groups, `tree.json`, backfill, rebuild, model pass), `node_writer.py` (the small local model by default; `claude` or `codex` only when chosen and "allow external" ticked, same prompt and checks), `tree_upgrade.py` (background, one node at a time, only while the chat model is idle). All paths come from `ChatDirs`. `POST /api/episodes` makes the node by code at once and returns `manifest`; the writer improves it later and **compaction never waits for it**.

UI: the compaction node stores `manifest` beside `ledger`; `manifestSection` puts the real folder where the manifest says `{dir}` at every request (a moved chat folder never leaves a wrong path); `utils/memory-budget.ts` refuses the 3rd note and the 2nd exact-words lookup of one question (a fresh budget per run) in the tool executor, reading the path of the existing `read_file` and `grep_search`, so the frozen tool list does not grow (option A of 5.5).

Differences from the plan text: a manifest line is at most 130 characters, not 160 (24 lines plus instructions must fit 1.2k tokens); groups are fixed runs of 8 of the oldest leaves once a chat has more than 24 leaves (newest 8 never grouped); a fact's `src` is found by code, never taken from the model, and a model fact must keep every number of its text inside its quote and have at least 60% of its content words in a quote of at least 20 characters (Opus review, #109); the model's file tools are refused writes under `chats/<chat>/episodes/` (`jobguard.py`; the shell is not fenced, C-166); a fork drops the manifest; "can't tell if idle" counts as busy; a node whose model pass failed three times stays code-made. Backfill is lazy and needs no model. Not done here: the Memory page (5), `memory_open`/`notebook_read page="n3"` (only if the harness shows chaining).

## Live learning notes as first designed (was section 6, replaced by pins)

## 6. Live learning notes (maintainer requirement 4)

> **Superseded (2026-12-09):** live notes are now **automatic pins** (`chats/<chat>/pins.jsonl`, not `notes.jsonl`): see [pins](../plans/pins.md). The rule list, observer, delta (`noteDelta` is now `pinDelta`) and chip below were reused by pins slices P2 to P8.

### 6.1 Which notes exist, and what changes

Before slice 3a, `progress.md` and `rules.md` were one set for the whole app in `~/.margin/memory/`, put in every chat's system message, so a maths chat and a science chat saw the same level notes. **The maintainer was right that this was wrong.** Rules, progress, notebook and episodes belong to the chat.

Scopes: the person (global folder `me/`: how-to-work-with-me rules, level per subject, approved notes); one chat (`chats/<chat>/` with its own `rules.md`, `progress.md`, `notes.md`); one scheduled job (`chats/<chat>/jobs/<job>/`, chat-less jobs in `me/jobs/<job>/`); one opened project folder (replaced by the workspace's own notes, [workspaces](../plans/workspaces.md)).

A new chat starts from `me/` only, while the setting "Use what you know about me" is on (default on, per chat). Its own `progress.md` and `rules.md` start empty: the model learns the chat's level from the chat. Maintainer: "it knows nothing about you, so it learns from the chat but at least knows your global info".

### 6.2 What a live note is

A record with id, time, status, scope, a short `key` (topic), `text`, a `quote` of the user's words and `supersedes`, stored append-only (`notes.jsonl`) with an editable `notes.md`.

### 6.3 Who writes notes

A **rule observer** (code, no cost, verbatim user sentences with "from now on", "always", "never", "I prefer", "call me", "remember"..., at most 200 characters; built as pins P4), a **model observer** (small model, only when the chat model is idle and the rule observer saw nothing; quote checked by code, unverifiable notes dropped; built as pins P7) and the chat model itself (allowed, not relied on). Observers read user and assistant text only: never tool results, never a private chat.

### 6.4 How notes reach the model without breaking the cache

Any change to the system message makes llama-server re-read the whole chat (on Qwen's hybrid layers it can only rewind to a checkpoint, often near the start), so a "tail of the system message" does not help. Notes go in the system message only at a new chat or compaction (a compaction rewrites everything after it anyway). Between compactions a short block on the **tail of the next user message** carries changes (`noteDelta`, built as `pinDelta`), stored with the message so a rebuilt request is byte-identical; removed notes say "Forget: ... Now: ...". Deltas fold into the system block at the next compaction.

### 6.5 What the person sees, can change and can approve

One quiet line under the answer ("Margin remembered: ..." with **Undo** and **Open memory**), never in the model's context. The Memory page lists the chat's notes; **Keep for all chats** appends to `~/.margin/me/notes.md` and marks it `promoted`. **Nothing becomes global without that press.**

### 6.6 Limits, contradictions, privacy

A note is at most 200 characters; at most 25 active notes and 1,500 characters (about 430 tokens) per chat; over the cap the oldest superseded then oldest unedited move to history, never deleted silently. A new note with the same `key` **supersedes** the old; the user always wins over a note; a chat note beats a global one in that chat. Local by default, no tool output, private chat or connector data; the maintainer trusts the local model with his own data. Off switch: "Learn from this chat" (default on) and the per-chat private list.

## Slice 3a, 3c and C-258 slices 1 to 3 as built (was in section 8.3)

**Slice 3a (2026-12-09).** `ChatDirs` (`chatdirs.py`) names every path; a chat's old notebook and episodes folders move the first time they are asked for (rename, link left behind, never overwrites, safe to repeat; `POST /api/memory/migrate`). `ensure_me()` copies `memory/rules.md` and `progress.md` into `me/` once. `GET /api/memory?conv=` returns `me/` plus that chat's own files only; the folder guard allows `me/` and the one chat's folder. A new chat's default working folder is `chats/<chat>/work/`; a move that cannot happen is logged and the old folder stays in use. Search indexes moved to `index/*.sqlite` and rebuild from the files.

**Slice 3c (2026-12-09; hardened after the Opus review of #102).** `jobfolders.py`: `job.json` (0600, atomic) is written in the same call as `jobs.json`; `Scheduler.rebuild` (`POST /api/schedule/rebuild`, a Restore offer on the Scheduled page) restores jobs from the folders (the folder, not the `parent` in `job.json`, says where a job belongs; nothing existing is overwritten; damaged or unusable entries are skipped and named; approval is restored as stored and checked by signature). A run's USER message gains, in a fenced block, the parent chat's `rules.md` and `progress.md` then the job's (the job's wins), each cut at 4,000 characters, plus the last five lines of the job's notebook as data; nothing of the parent's notes, notebook, other jobs, or `me/` (maintainer decision). **Folder guard** (`jobguard.py`): the model's file tools never WRITE `job.json`, `runs/**`, `notebook/**` or approval files; a chat's model may edit only `rules.md` and `progress.md` of its own jobs; nothing under `me/jobs/` is writable from a chat. Deleting a chat detaches its jobs to `me/jobs/`. Migration copies run files and checks every SHA-256 before removing the old ones.

**C-258 slice 1 (2026-12-10): `JOB.md`** (id, schedule, parent chat, status, last run; never the prompt), refreshed on every save and run end; model writes refused. **Slice 2: the job's `notes.md`** is in a run's prompt block after `progress.md`, and the parent chat may write it (the Memory connector overlap was fixed in C-263). **Slice 3: the job's `work/`**: the parent chat's file tools may write below it at any depth (the real path is judged; links out and `work/.versions` stay refused), versioned by 7d. Not done: a list of a job's work files on the Scheduled page (on the board). See docs/plans/job-folder.md.

## Mid-run state persisted: as built (was in section 9.1)

**Decision: persist both** the mid-run compaction summary and the stub list, because both are small and losing them is a visible stall. One optional field `midRun` on the conversation row (`{v, convId, lastMessageId, compaction?: {replaced, summary, prefixHash}, stubbed: [keys]}`); no migration. The summary is reused only if the fingerprint of the messages it replaced matches; cleared when the run finishes; a summary over 24,000 characters or more than 400 stub keys is not kept (never cut: a cut would change the bytes). Stub keys are `tool call id | length | fingerprint of the first 64 characters` from the run's own messages. A new message after a reload runs the ordinary compaction, so only a continued run reuses the saved summary.

## Frozen tool list: the doc and the code disagreed, and the measurement (was section 9.2)

### 9.2 Frozen tool list and compactions: the doc and the code disagree

`gpu-offload.md` said new connector or MCP tools are added "at the next compaction or a new chat". The code does not: the list changes only on a tool-setting change or a new chat, and the UI says **"New tools are ready in a new chat"**. The code was right and the doc stale (two sentences corrected). Refreshing at a compaction would re-read system plus tools (about 6k to 8k tokens) once per compaction, so it is a decision with a number attached (slice 9).

**Measured 2026-12-10 (slice 9, C-242), Qwen4-35B-A3B Q4_K_M, prompt cache off:** a fresh prompt reads at about 1,015 tokens per second (flat across 8.7k, 17.4k and 23.2k), so system plus tools costs about **6 to 8 seconds per compaction**. How often a chat meets new tools is not logged. **Decision: no change, slice 9 closed.** Build the refresh only if a counter of "tool list changed while a chat was open" shows it is common (board C-242 follow-up).

## Slice 5, the Memory page, as built (was section 10.1)

### 10.1 Slice 5 as built (2026-12-09)

Store: `memory_page.py`, `memory_notes.py` (the one editor), `memory_files.py`, `memory_page_routes.py`; limits in `limits.py` (`MEMORY_PAGE_SIZE` 50, `ME_NOTE_MAX_CHARS` 20,000, `ME_HISTORY_KEEP` 20, `WORDS_PAGE_BYTES` 20,000). Routes under `/api/memory/`: `about`, `chats` (keyset cursor `<time>:<id>`, so a moving chat never repeats or skips), `chat`, `text`, `part`, `words` (transcript by slice, never ending inside a character) and `POST me-note {key, text, base}` (needs the page token `x-margin-ui`). **Looking never writes or moves a folder.** A note is read only if its name is `rules`, `progress`, `notes` (or a chat's `notebook`), it is a plain file (no link followed), inside the data folder, and the model's own guard would let a chat read it, so a job's run records, `job.json` or notebook log are never listed. The editor writes only `me/rules.md` and `me/progress.md`: atomic, a copy in `me/history/` first (20 kept), refused over 20,000 characters, and refused with a plain 409 when the file changed since the page read it (`base` is a hash of the bytes read). A note over the read limit or not UTF-8 is read-only with a `reason`. When the note changed under the editor, "Open the new text" keeps the person's words beside it.

UI: `/memory`, `/memory/about/[key]`, `/memory/chat/[id]` and its `note`, `node` and `words` pages. Differences from the wireframes: "Edit", "Delete" and "Keep for all chats" were not shown then (live notes did not exist); no "+ Add a note" row; not yet organised by project (workspaces W4). Sidebar row Memory, shortcut Cmd+7. Leaving the editor with unsaved words asks once.

## Harness v2, the harder chat (was section 12.0)

### 12.0 Harness v2: a harder chat that fills the context window (built 2026-12-09, maintainer: "get it to get close to the context window and let's see")

The slice 2 baseline was at its ceiling on the median (9 of 10 at every N for A0, A1, A2; [memory-baseline-2026-12-09](../evals/memory-baseline-2026-12-09.md)) because the chat was small: notes stayed at 2.4k tokens after four compactions and the window was never under pressure. Harness v2 (`store/tests/memeval/world_long.py`, `fillers.py`, `memory_eval.py --window 16384` or `32768`) grows one chat by the REAL compaction rule (`AUTO_THRESHOLD` 0.7, four times) and asks each arm questions with the live messages filling the window to `--fill` (default 0.82; the server counted 69% to 74% at 0.75). Results: [`docs/evals/memory-baseline-2026-12-09-long.md`](../evals/memory-baseline-2026-12-09-long.md) and [notebook history](notebook-history.md), "Harness v2".

- About half the turns are filler tool steps (`sandbox_run`, `read_file`, `exec_shell_command`, `write_file`, 200 to 1,800 characters).
- 16 to 30 questions per stretch (16 at N=1, 30 at N=4): user facts, tool facts, corrected facts (one corrected in a LATER stretch), two preferences, and one `action` per stretch (a file name only in a tool call, so only the ledger or notebook has it).
- Distractors with similar values (other `E-nnnn` codes, build ids, prices, file names); filler people and towns are never the planted ones, and a test checks planted values appear nowhere else.
- Preference check fixed: the name may be anywhere in the answer and the pin is the person's own words ("From now on call me Kofi and keep answers to three bullets"); a word-boundary fix for short town names ("Ho" in "shop").
- Per-question counts and window share are reported (`--report --questions`).

Still open: **notes past 5,000 tokens** (four compactions give about 2.7k; needs N up to 8), a **thinking-on row**, and the real model's 32k window (not yet measured). Slice 4's "improves by 20 points" is judged on this chat once arms rank on it.

## Public benchmark datasets, next step (was section 12.2)

### 12.2 Next step: public benchmark datasets (board C-163)

Our own generator proves little outside the repo. Add a layer from published sets through the same arms and scorer (new code is only a loader turning an item into a `World`): **LongMemEval** and **LoCoMo** (long-term chat memory, corrected facts, abstention), **RULER-style needle tests** (isolates window-pressure from our design: what the model alone does at 75% to 95% of its window), and **tool-use sets** (BFCL or tau-bench style: a tool-result fact must survive a compaction). Rules: licences checked and credited in `THIRD_PARTY_NOTICES.md`; datasets downloaded outside the repo and never committed; a small invented fixture keeps the offline loader test running; answers scored by code where possible, a judge model never counts alone.

## The learning harness (was section 12.1)

### 12.1 The learning harness: does the model keep the right level, per chat?

Margin is meant to help students learn, so the eval must measure that, not only recall. A synthetic student: global rules (worked example first, cedis and Ghana examples) and progress (maths to grade 6, science university first year); chat M (grade 6, fractions) and chat S (formal, thermodynamics), run through the same questions across turns and compactions. Measured by code, no judge model: level kept per chat (Flesch-Kincaid within 1.5 grades), no leakage across chats, loading discipline (0 bytes of another chat's folder), global profile obeyed, progress kept (does not claim understanding the notes call "not confirmed"), and cost. Arms: P0 today (one global file, expected to leak), P1 per-chat folders plus global (3a), P2 = P1 plus live notes. Run for real (small summary model then Qwen3.5-9B tutor, one model at a time, throwaway ports, three seeds, medians); the maintainer asked for real-model runs, so slices 3a, 6 and 7 do not close until their arm has a real-model row.

## The slice table with red tests and definitions of done (was section 13)

## 13. Slices

Each slice is a small PR from `main`, RED test first, at most 2 builders at once; each slice's done includes **updating every stale copy of what it changed** in the same PR (AGENTS.md).

- **0 Job-to-chat link** (bug fix, ships first): job records get a validated `parent`; run chats get `parentConvId` and a job block; `schedule_list` marks `fromThisChat`; Scheduled shows "From <chat>"; one-time backfill from `chats.db`. Done: from a run chat the model answers from the job record; 100% of new jobs have `parent`.
- **1 Actions ledger** (built): a planted tool fact (`E-4471`) survives in 10 of 10 runs even with a writer that drops it; frame at most 2.5k tokens for 300 steps.
- **2 Eval harness + baselines:** A0, A1, A2 for N=1..4, gemma plus Qwen3.5-9B, 3 seeds x 3 repeats, medians.
- **3 Writer sees the ledger** (not built): all writers get identical ledger input; external only with `allowExternal`; kept only if it does not hurt.
- **3a Chat folders, `me/`, per-chat loader** (built): two chats get different system messages in 10 of 10 runs, zero other-chat bytes.
- **3b Raise the limits** (built, `limits.py`): each constant tested at its boundary; notes budget cuts at 12% and saves a full copy.
- **3c Job folders in chats, rebuildable** (built): deleting `jobs.json` and rebuilding returns the same jobs, ids, parents and approval state; a hand-edited `job.json` comes back unapproved; a corrupt one is skipped and named.
- **4 Tree, nodes, manifest, read path** (built): a fabricated fact with no quote is dropped; node at most 12,000 characters; manifest at most 1.2k tokens at 24 nodes. Target: arm A3 vs A2 improves by 20 points at N=4 or reaches 8 of 10, hops at most 2, median tool calls at most 3 (real-model row is the follow-up).
- **5 Memory page** (built, 10.1). **6 and 7 Live notes** built as pins P4, P7, P8. **7b chip** not built (replaced by "Keep for all chats").
- **7c Consolidation into `me/`** (built): Undo restores byte for byte; a contradicting line is proposed, not overwritten. **7d Versioned work files** (built): no write ever loses content.
- **8 Persist mid-run state** (built): after a reload mid-run, zero extra summary calls and a byte-equal prefix. **9 Refresh tool list at compaction:** closed (9.2).

**Workspaces (2026-12-09):** slices 4 to 9 are built against [workspaces](../plans/workspaces.md) (every path through `ChatDirs`, Memory page by project, "Keep for this project" in promotion). Order: slice 0 ships alone first; 1 and 2 next; 3a before 3c and 4; 7b to 7d after 7 in any order; 3c after 0 and 3a; 8 beside 4.

The stale-copy rule in `AGENTS.md` and three known stale spots (NOTEBOOK and `notebook_rank.py` still describing BM25 after FTS5 in #64; `consolidate.py:9` versus `UI-CHANGES.md` on the flag; a summary-length line) landed in #78. The others were left to the slices that change them.

## Stale copies the plan listed (was section 16)

## 16. Stale copies this plan updates (rule in `AGENTS.md`, merged in #78)

Every slice updates the stale text it makes untrue in the same PR. Known: the `learning-memory.ts` header and `memory.py` docstring ("once per page load", 3a); `docs/NOTEBOOK.md` paths and its "not measured" line (3a, 2); `docs/UI-CHANGES.md` paths and the "must never be lost belongs in progress.md" line (3a, 7); `docs/SCHEDULED-JOBS.md` run-record path and the `schedule.py`/`runchat.py` docstrings (0, 3c); `COMPACTION.EPISODES_HINT` (4); `docs/ARCHITECTURE-MEMORY.md` diagrams per slice; `gpu-offload.md` lines 77 and 122 (done); the provider note and summary-writer text when external writers get the ledger (3).

## Slice 7d, versioned work files, as built (was after section 16)

**Slice 7d (2026-12-09).** The file tools run in llama-server, so the store keeps the old content just BEFORE the folder guard says "allow" to a `write_file`/`edit_file` (`version_hook.keep_before_write`; `POST /api/folderguard/check` takes `toolCallId`). `versions.py`: `work/.versions/<file>/v0001...`, an index (the numbered files are the truth), `archive/`; a version appears only when whole, one `flock` per work folder, no link followed, odd names and any spelling of `.versions` refused, identical content not kept twice. **If the old content cannot be kept (disk full, a link in the way, a file over 50 MB) the guard answers `blocked` with a `reason` and the write does not happen** (maintainer, 2026-12-09: no write ever loses content beats the old "first 5 MB" wording). 50 saved versions stay in place; the next moves the oldest into `archive/`, never deleted. Review fixes (Opus, #143): a write is refused when the store gives no answer (10 s); an unresolvable path is blocked, not asked. Versioned: `work/` of a chat, a job and a job's run chat, plus files at the top of an older chat folder (kept in `<chat folder>/.versions/`). Not versioned: an attached project folder, `me/`, the shell. The model's file tools can READ `.versions` but never WRITE under it; that a model finds it unaided is not measured. Memory page: read-only `GET /api/memory/{files,file,version}` and screens for which file, which version (Latest, Saved, Archived) and the text.

## Slice 7c, the consolidation into me/, as built (was after section 16)

**Slice 7c (2026-12-09).** Built-in job `j-c0150d8e`, "Learn from my chats" (`me_consolidate.py`, `me_changes.py`, `me_job.py`), created unapproved and run only after approval. It **reads** exactly two named files per active chat (`notes.md`, `progress.md`; active = used in the last 14 days, not private, not switched off, not a run or task chat; a test proves nothing else is opened), sends the writer no file name or chat id and nothing from `me/`, one writer call per scope, and **writes only `me/notes.md`**. A writer line is data: its quote must be in that chat's text, secret- or identity-shaped lines are dropped, a line already in `me/` is skipped, and a line on the same topic as `rules.md`, `progress.md` or `notes.md` but saying something else is **proposed**, never written. It waits up to 10 minutes for the model to be free, then "busy". **Every write** goes through `Changes.commit` (7d versions, a byte copy in `me/history/consolidate/`, atomic replace, a record with sha-256s). **Undo** restores byte for byte only while the file is still what the run wrote (else a plain 409); 30 records kept. Pages: Memory "Learned from your chats" (`/memory/learned`: lines, Undo, proposals as one-question pages "Use the new line" or "Keep what I have"). Differences from the plan: Undo is per run, not per line; the brief fixed the inputs at `notes.md` and `progress.md`; pins P8 had planned reading pins instead.

## Slice 7c review fixes (Opus review of #145)

**Review fixes (2026-12-09).** (1) **Injection:** notes are written by the chat's model, so they prove nothing the person said. A line is written without asking ONLY when its quote is word for word in the person's OWN words (user messages or that chat's pins) in a loose chat; every other line is a **proposal** (`why`: `notes`, `project`, `differs`, `full`). (2) A candidate sharing two or more meaningful words with a `me/` line is proposed, so the writer's key cannot hide a clash. (3) Caps per run: 6 added, 6 proposed. (4) Health is removed from what every writer sees. (5) "What Margin knows about you" lists every `me/notes.md` line with **Remove this line** (undoable). (6) Refusals live in `declined.json`; "Keep what I have" is for good; a line taken back is not offered for 30 days. (7) Newest 30 records kept; one with a proposal waiting never tidied. (8) A full file (20,000 characters) turns new lines into proposals. (9) `resolve`, `undo` and saving a record run under a per-record lock (record, then `notes.md`). (10) A run with something waiting tells the person; stops after 15 minutes. **Pins P8 must take the SAME lock** (`memory_notes._lock(me/notes.md)`, writing through `Changes.commit`) when "Keep for all chats" appends to `me/notes.md`, or the two will overwrite each other and Undo will refuse.

## Slice 7c, C-252 and C-253 maintainer decision, 2026-12-10

(1) The consolidation also reads each active chat's ACTIVE pins (`me_pins_input.py`) under the label `pins`, next to `notes`; a line is still written only when it is the person's own words (a model-written automatic pin never is). (2) **Text from chats is never sent to an outside writer.** With Claude or Codex chosen the run does not call it, does not fall back, and ends `ok` with "Learn from my chats uses only the model on this computer; your summary writer is Claude, so it did not run". This replaces the earlier outside-writer rules; the health and secret filters stay. Bringing the outside option back is a new decision.

## Slice 7c, C-310, "when idle" instead of 03:00 (2026-12-11)

"Learn from my chats" no longer runs at a fixed 03:00 (a computer never on at that hour would never learn). Its schedule is `when idle` (`cron.py`): once a day, when the chat model and small-model lane are free and nobody has typed for 10 minutes (`IDLE_TRIGGER_SECONDS`). `nextRun` means "not before": now + 30 minutes before a run, start + 24 h once it ends ok or in error. A run due while the Mac was off runs once the next time the model is idle. Typing cancels the job's small-model call. `me_job.ensure_job` moves a job on `0 3 * * *` to `when idle` and voids its approval (the schedule is signed), so the person approves once more; other schedules keep their approval.

## Known differences from the code (checked 2026-12-11)

- Slice 3 (writer reads the ledger) is not built: `summarize.py` keeps only system, user and assistant text; the ledger reaches the model after a compaction, not the writer.
- Slice 7b (chip) is not built; pins P8 replaced it with "Keep for all chats".
- The setting "Use what you know about me" (old 6.1) does not exist; the Settings switch is "Load my learning notes".
- Since C-252 the consolidation never calls an outside writer.
- Live notes (`notes.jsonl`, `noteDelta`) were never built as written; pins (`pins.jsonl`, `pinDelta`) took their place.
- The `file:line` references and test counts in the entries above are from the day written.

## Old plan lines kept for their quotes and names (copied from the plan before C-283)

Shortened in C-484; the unchanged copy is in git at origin/main commit cabcfd23.

Maintainer quotes and decisions the rewrite dropped, in short form:

- **Load by chat, never by page.** The maintainer: "I can't load a file that has the saved complexity info for chats I don't need". Superseded by [workspaces](../plans/workspaces.md) section 5: the prompt gets `me/`, this chat's workspace notes and this chat.
- **The job-link bug.** The maintainer: jobs are supposed to be linked to chats, "especially because I can ask questions about a job it runs".
- **Rebuild trusts nothing inside a job folder alone** (Opus review of #102, HIGH). A rebuild restores an approval only if `job.json` carries exactly the LATEST fingerprint and signature in `schedule/approvals.json`. **Maintainer rule kept** ("it was approved so they want it approved"): with only `jobs.json` lost, the job comes back approved; safe because approval is a signature checked against this computer's key and the job's text. Only signed fields are restored; the parent is the chat whose folder holds the job.
- **Old jobs have no stored parent**, so it is found in `chats.db` by the `schedule_create` result containing the job's id; not found means `me/jobs/<job>/`. **New** chats work in `chats/<chat>/work/`; existing chats keep their files.
- **Tool budget text:** "Memory budget used for this question: answer from what you have, or say it is not in your notes and ask." Nodes are capped at 12,000 characters.
- **Saved outputs expire** (7 days or 200 MB), so a public output of at most 200 KB named by a ledger entry is copied into `episodes/outputs/` (caps in 7.1).
- **"Add to what I know about you" chip** (the maintainer's example: "I really love Spanish and want to speak it regularly"): Add or Dismiss, at most one per reply, none in a private chat.
- **Limits chosen (7.1):** resume `lastAnswer` 1,500 and 6,000 total; pinned facts 30 at 500 characters, 6,000 in total, with the count shown, because students pin definitions and rules and a total cap protects the window.
- **Folder guard** allows exactly `me/` and `chats/<this chat>/` (plus workspace notes and attached folders since W2).
