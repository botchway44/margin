# Memory v2: history

The plan is [docs/plans/memory-v2.md](../plans/memory-v2.md). This page keeps what the plan used to hold and no longer needs in the way: the "as built" notes of each slice, the review fixes, the harness details and the first slice table.

Each entry below is the old plan's text unchanged, except that relative links were rewritten for this folder (`../plans/`), and the headings that say "was section N" and the "Known differences" list at the end were added by C-283. These were copied this way: section 5.0, section 6 (all of it), the slices 3a, 3c and C-258 entry, mid-run state, the frozen tool list, section 10.1, sections 12.0, 12.1 and 12.2, section 13, section 16, and the slice 7d, 7c, 7c review fixes and C-252 entries. The other parts of the old plan (sections 1 to 4, 5 except 5.0, 7 to 11, 14, 15 and the rest of 12) were REWRITTEN as built in [the plan](../plans/memory-v2.md) and [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md), not copied. The old text is in git, in the history of the plan file before C-283. The last section, "Old plan lines kept for their quotes and names", copies single old lines (maintainer quotes, names and the worked examples) that the rewrite did not carry over. Read the entries as a log. Line numbers and counts in them were true on 2026-12-09 to 2026-12-10 and are not kept up to date. Where a line here disagrees with the code, the code and the plan win.

## Slice 4 as built (was section 5.0, 2026-12-09)

### 5.0 Slice 4 as built (2026-12-09)

Store: `memory_tree.py` (nodes, groups, `tree.json`, backfill, rebuild, the model pass), `tree_nodes.py` (one node from an episode's files, the writer's prompt), `tree_facts.py` (facts and their quote checks), `tree_render.py` (the pages and the manifest), `node_writer.py` (who writes: the small local model by default; `claude` or `codex` only when the person chose one and ticked "allow external", with the same prompt, ledger lines and checks), `tree_upgrade.py` (the model pass, in the background, one node at a time, only while the chat model is idle), `tree_routes.py`; every path comes from `ChatDirs` (`node_file`, `group_file`, `tree_file`), so the coming layout change touches `chatdirs.py` only; the log is `memory-tree.log` (`sourcelog.py`). `POST /api/episodes` makes the node by code at once and returns `manifest`; the writer improves it later and `compaction never waits for it`.

UI: the compaction node stores `manifest` beside `ledger`; `manifestSection` (`utils/compaction.ts`) puts the real folder where the manifest says `{dir}` at every request (so a moved chat folder never leaves a wrong path on a stored node) and the ledger lines get what the manifest leaves of the 2.5k-token frame; `utils/memory-budget.ts` refuses the 3rd note and the 2nd exact-words lookup of one question (a new budget per run, so every new message starts again) in the tool executor, reading the path of the existing `read_file` and `grep_search` calls, so the frozen tool list does not grow (option A of 5.5).

Differences from the text above: a manifest line is at most 130 characters, not 160 (24 lines, the instructions and a long folder path must fit 1.2k tokens; the instructions alone are about 220 tokens, not 130); `parent` is also written into the node file when groups form (the groups are fixed runs of 8 of the oldest leaves, id stable, once the chat has more than 24 leaves; the newest 8 are never grouped); node pages name their files without a folder path; a fact's `src` is found by code, never taken from the model, and a model fact must also keep every number of its text inside its quote; node `from`/`to` come from the messages' times when the save carries them (backfilled nodes use the ledger's times, else none); the tool facts are the ledger's facts that the transcript's own tool result holds (quoted from it); a node whose model pass failed three times stays code-made. Review fixes (Opus, #109): a model fact's text must be about its quote (at least 60% of its content words in it, numbers as whole numbers, quote at least 20 characters); the model's file tools are refused writes under `chats/<chat>/episodes/` (`jobguard.py`; a shell command is not fenced, C-166); a fork drops the manifest; no way to tell the chat model is idle counts as busy. Backfill is lazy (on the next compaction, on `GET /api/memory/tree`, or `POST /api/memory/backfill`) and needs no model; a partial ledger (an old episode) says how many tool results the transcript holds. Not done here (later slices): the Memory page (5), `memory_open` / `notebook_read page="n3"` (only if the harness shows chaining, 5.5 B and C).

## Live learning notes as first designed (was section 6, replaced by pins)

## 6. Live learning notes (maintainer requirement 4)

### 6.1 Which notes exist, and what changes

**Before slice 3a (checked; built since):** `progress.md` and `rules.md` were one set for the whole app in `~/.margin/memory/` (`--memory-dir`, `STORE/server.py:1234`). `GET /api/memory` returns them (`:213`), the page fetches them once per page load and puts the same text in every chat's system message (`UI/services/learning-memory.ts:73-98`, `UI/services/chat.service.ts:125`). So a chat on maths and a chat on science see the same level notes. **The maintainer is right that this is wrong.** Rules, progress, notebook and episodes belong to the chat.

| Scope | Today | Target |
|---|---|---|
| the person, every chat | `memory/rules.md`, `memory/progress.md` (by hand, one set) | the global folder `me/` (section 3.1), same shape as a chat folder, so the model knows more about the person and how to work with them. `me/` holds how-to-work-with-me rules, the person's level per subject, and approved notes. |
| one chat | pins, summary notes, notebook, episodes, work files in separate places | `chats/<chat>/` with its own `rules.md`, `progress.md`, `notes.md` |
| one scheduled job | run records only, no link to a chat | `chats/<chat>/jobs/<job>/` (several per chat); chat-less jobs in `me/jobs/<job>/` (section 3.2) |
| one opened project folder | `workspaces/<folder>/NOTES.md` | replaced: the workspace's own notes, folder-only items in `notes/<folder>.md` ([workspaces](../plans/workspaces.md)) |

A new chat starts from `me/` only, and only while the setting **"Use what you know about me"** is on (default on; the person can turn it off per chat). Its own `progress.md` and `rules.md` start empty (a template, like `workspace_notes.TEMPLATE`): the model learns the chat's own level from the chat, with no question asked at creation. Maintainer: "it knows nothing about you, so it learns from the chat but at least knows your global info". Two ways facts flow up into `me/` are in section 6.7.

> **Superseded (2026-12-09):** live notes are now **automatic pins** (same store, list and chip): see [pins](../plans/pins.md). The store is `chats/<chat>/pins.jsonl` (built, slice P1), not `notes.jsonl`; the rule list, observer, delta (`noteDelta` is now `pinDelta`) and chip below are reused by pins slices P2 to P8. Read the rest of section 6 with that in mind.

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
| **Rule observer** (code; built as pins slice P4: `STORE/autopin_rules.py`, `STORE/autopins.py`; the list below is the starting point, the built list is in [pins](../plans/pins.md) and `autopin_rules.py`) | after each answer | none | verbatim: a user sentence that starts with or contains "from now on", "always", "never", "I prefer", "call me", "my name is", "remember", "I am a", "please don't", "stop ..." becomes a note whose text is that sentence, at most 200 characters. Cannot embellish. Ships first. |
| **Model observer** (small summary model) | after an answer, only if the chat model is idle (`ModelGate`, as notebook page summaries do), only on turns where the rule observer saw nothing and the user message is at least 8 words | one call per message, the summary writer the person chose (local small model by default; `claude` or `codex` only with `allowExternal` and the "this leaves your computer" label) | the model returns notes with a `quote`; code checks the quote against the user's message; unverifiable notes are dropped. Ships second, after the eval shows it adds anything. |
| **The chat model itself** | when it chooses | none (file tools exist) | allowed by one sentence in the notes block ("to add a note, append a line to `<path>/notes.md`"); not relied on, because the small chat model is not dependable at this. |

Inputs to every observer are the **user's messages and the assistant's text only**: never tool results, never a private chat (`Margin.notebookPrivateChats`, `STORE/notebook.py:40`).

### 6.4 How notes reach the model without breaking the cache

The system message comes before every conversation message, so any change to it makes llama-server re-read the whole chat (and on Qwen's hybrid layers it can only rewind to a saved checkpoint, often near the start: `docs/plans/gpu-offload.md:56`). Placing notes at the "tail of the system message" does not help: the tail of the system message is still before the first chat message. So:

| Moment | How the notes are delivered | Cache effect |
|---|---|---|
| New chat, or a compaction | the whole active-notes block inside the system message (after pins, before the job-connectors text that already changes last) | none extra: a compaction rewrites everything after the system message anyway, and a new chat has no cache |
| Between compactions: a note was added, changed or removed | a short block on the **tail of the next user message**, saved with that message (`noteDelta`; built for pins as `pinDelta`, [pins](../plans/pins.md) slice P2) and rendered the same way on every later request | appended text only; the prefix is untouched. Rebuilding the request must give identical bytes, which is why the delta is stored with the message |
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
| privacy | local by default. The model observer (built as pins P7) uses the writer the person chose for summaries: the local small model, or `claude`/`codex` only when they ticked `allowExternal`, with the "this leaves your computer" label on the pin line. It gets the same filtered text either way. No tool output, no private chat, no connector data. The connector private-data rules (`STORE/privacy.py`) are unchanged. The maintainer trusts the local model with his own data; nothing here sends notes off the machine. |
| off switch | a setting "Learn from this chat" (default on) and the existing per-chat private list. |

## Slice 3a, 3c and C-258 slices 1 to 3 as built (was in section 8.3)

**Slice 3a as built (2026-12-09).** One resolver, `STORE/chatdirs.py` (`ChatDirs`), names every path; `notebook(conv)` and `episodes(conv)` move that one chat's old folder the first time they are asked for (rename, link left at the old path, never overwrites, safe to run again), and `POST /api/memory/migrate {conv}` does the same on request. A search across every chat reads an unmoved chat where it is and moves nothing. `ensure_me()` copies `memory/rules.md` and `progress.md` into `me/` once and writes `memory/MOVED.txt`. `GET /api/memory?conv=` returns `me/` plus that chat's `rules.md`, `progress.md` and `notes.md` (nothing of another chat), with `chatDir`, `episodesDir`, `memoryDir` and `dataDir`; `ME.md` and `CHAT.md` are written there when their folder exists. The folder guard allows `me/` and the one chat's folder. Review fixes: a new chat's default working folder is `chats/<chat>/work/` (an older chat that already worked in its folder keeps it); a move that cannot happen (target exists, or an OSError) is logged, not marked done, and the old folder stays in use; `ME.md`/`CHAT.md` carry a marker and a file without it is never overwritten; `me/` copies are written through a temp file; the guard refuses the old folder names by text, like the UI. `GET /api/memory?conv=` writes (migration, `me/` copy, indexes). Not in 3a: `schedule/runs` and job folders (done in 3c, below), `work/` for new chats and versions (7d), the token budget for notes (3b keeps 8000 characters per file until then). The search indexes moved to `index/notebook.sqlite` and `index/episodes.sqlite`; they rebuild from the files, so the old `notebooks/search.sqlite` and `episodes/search.sqlite` are left alone and unused.

**Slice 3c as built (2026-12-09; hardened after the Opus review of #102).** `STORE/jobfolders.py` (`JobFolders`) keeps every job's folder: `JobBook.save` writes `job.json` (0600, atomic) into `chats/<parent>/jobs/<job>/` or `me/jobs/<job>/` in the same call that writes `jobs.json`, and moves the folder by rename when the parent changes; deleting a job removes its folder. `Scheduler.rebuild` (`POST /api/schedule/rebuild`, `recoverable` in the list when it is empty, a Restore offer on the Scheduled page) restores jobs from the folders: the folder, not the `parent` inside `job.json`, says where a job belongs; an entry that exists is never overwritten; a damaged, linked, oversized, mis-named or unusable `job.json` (bad schedule or times: one of those would stop the clock for every job) is skipped and named; a built-in job that already exists is not duplicated; approval is restored as stored and checked by its signature as always. A run's USER message (not the system message) gains, in a fenced block with a fresh random token so a note cannot close it, the parent chat's `rules.md` and `progress.md`, then the job's (the job's wins), each cut at 4,000 characters, read through no link and only from inside the data folder, plus the last five lines of the job's notebook (`notebook/runs.jsonl`, written from each finished run record) marked as data; the system message says the signed instructions and the approved tools always win and notes never widen access; nothing of the parent's notes, notebook or other jobs, and no file of `me/` (a decision for the maintainer: the plan's table also lists `me/`; a job in `me/jobs/` reads its own folder like any job). A run chat's folder is `jobs/<job>/runs/<run>/` unless the old place already holds one; `GET /api/memory?conv=` for a run chat also returns the job's and the parent's rules and progress; `CHAT.md` lists the chat's jobs. **The folder guard** (`jobguard.py`): the model's file tools never WRITE `job.json`, `runs/**`, `notebook/**` or the approval and tombstone files; a chat's model may edit only `rules.md` and `progress.md` of a job whose parent (from `jobs.json`) is that chat; nothing under `me/jobs/` is writable from a chat, and its run records, `job.json` and notebooks are not readable (nor searchable from `me/`); a run chat keeps its own folder. Deleting a job keeps its run chats' folders (`chats/sched-<job>-<run>/`). Temp files and run-file copies are made with O_EXCL and O_NOFOLLOW. The one-time parent search is recorded and not repeated. Deleting chats (`/api/conversations/delete`, and a `delete-where` sweep) detaches their jobs to `me/jobs/` with `parent` cleared (the delete confirmation already told the person the jobs are kept; its words changed). Migration (`python -m chatstore.jobfolders`, and once at store start): slice 0's `backfill_parents`, then each job's run files are COPIED into its folder, every SHA-256 checked, and only then the old files removed (a link is left at the old path for an older store); a different file already there is never overwritten (both kept, named). Differences from this plan: run records stay flat files (`runs/<time>.json`, the same names as before) with `runs/<time>/` beside them for a run chat, not a folder per run holding the record; the job's notebook is a plain run log, not the chat notebook format; no per-run ledger (a run never compacts, so it has no episodes to ledger); the Memory page's "Scheduled jobs" list is separate.

**C-258 slice 1 as built (2026-12-10): `JOB.md`.** `STORE/jobindex.py` writes `JOB.md` (id, schedule, the chat it was made in, status, last run, a link to `progress.md`, never the prompt) into the job folder in the same call that writes `job.json`, so every save and every run end (the scheduler records `lastRun` with `JobBook.update`) refreshes it. First line is a marker; a `JOB.md` without it, a link, a hard link or a folder at that name is never written. An unchanged index is not rewritten. A rebuild reads `job.json` only and its save writes a fresh `JOB.md`. Folders from before this change get one on the next save. The folder guard refuses any model write to `JOB.md` (`CODE_WRITTEN` in `jobguard.py`), in a chat's own jobs and under `me/jobs/`.

**C-258 slice 2 as built (2026-12-10): the job's `notes.md`.** It already existed as the Memory connector's `update_notes` file; now a run's prompt block carries it after `progress.md` (same 4,000-character cut, same fence, as data), the parent chat's file tools may write it (`JOB_EDITABLE` in `jobguard.py`; `me/notes.md` and everything under `me/jobs/` stay refused), `update_notes` writes through `write_private` (no write through a planted link), a hard-linked, linked or non-UTF-8 `notes.md` reads as nothing, and `JOB.md` lists it. A rebuild leaves the folder's files where they are. The overlap (a job with the Memory connector seeing its notes twice) was fixed later (C-263): the run's context says `notesInFolder` and the connector then points to the task message instead of repeating the notes; the connector's old-file read uses the same hardened reader (C-261). See docs/plans/job-folder.md.

**C-258 slice 3 as built (2026-12-10): the job's `work/`.** The parent chat's file tools may write below `jobs/<job>/work/` at any depth (`jobguard.py`; the parent comes from `jobs.json`); the real path is judged, so a link out of `work/`, a `work/` that is itself a link, a hard-linked file and `work/.versions` stay refused. Versioning was already wired (`version_hook.py`, shape 3): the earlier content is kept in `work/.versions/` before each write, and a write that cannot be kept does not happen. `JOB.md` and `CHAT.md` name `work/`; a rebuild leaves it in place. Not done: a list of a job's work files on the Scheduled page (needs a route and a component; logged on the board, modelled on the Memory page's Files screens). A job's `work/` is deleted with the job, as the rest of its folder is.

## Mid-run state persisted: as built (was in section 9.1)

**As built:** one optional field `midRun` on the conversation row (`{v, convId, lastMessageId, compaction?: {replaced, summary, prefixHash}, stubbed: [keys]}`); the store keeps conversations as JSON documents, so there is no migration and a chat without the field behaves exactly as before. `lastMessageId` is the newest settled message of the branch (not an empty reply still to be written, which a Continue replaces). The summary is reused only if the fingerprint of the messages it replaced equals the one in the rebuilt list; it is cleared when the run finishes; a summary over 24,000 characters, or more than 400 stub keys, are not kept (never cut: a cut summary would change the bytes). Stub keys are `tool call id | length | fingerprint of the first 64 characters`, taken only from the run's own messages, so they cannot carry another chat's text. A new message after a reload runs the ordinary compaction first, which rewrites the list, so the saved summary is dropped by the fingerprint; only a continued run (the Continue action) reuses it.

## Frozen tool list: the doc and the code disagreed, and the measurement (was section 9.2)

### 9.2 Frozen tool list and compactions: the doc and the code disagree

`gpu-offload.md` section 2(1) said new connector or MCP tools are "added at the next compaction or a new chat". The code does not do that: `FrozenToolLists.forget` has no caller (`UI/utils/frozen-tools.ts:31`), the list changes only on a tool-setting change or a new chat, and the UI label already says **"New tools are ready in a new chat"** (`UI/constants/background-tasks.constants.ts:40`). **The code is right for now and the doc was stale; this PR corrects two sentences in `gpu-offload.md`.** Should a compaction refresh the list? The tool list sits before the system message, so refreshing it at a compaction invalidates system plus tools (about 6k to 8k tokens, 6 to 8 s extra, once per compaction) on top of what a compaction already costs. That may be worth it, but it is a decision with a number attached, so it is slice 9, built only if the eval shows people hit "new tools in a new chat" often. Default: no change.

**Measured 2026-12-10 (slice 9, C-242), on the maintainer's Qwen4-35B-A3B Q4_K_M at :8123, prompt cache off:** the server reads a fresh prompt at about 1,015 tokens per second (8.7k tokens in 8.6 s, 17.4k in 16.9 s, 23.2k in 22.8 s; three runs, the speed is flat across sizes). So re-reading system plus tool list (6k to 8k tokens) costs about **6 to 8 seconds, once per compaction**, which matches the estimate above. The other number, how often a chat meets new tools, is not logged today, so it is not measured. **Decision: no change, slice 9 is closed.** Eight seconds per compaction is a real cost and the UI already says 'New tools are ready in a new chat'; build the refresh only if a counter of 'tool list changed while a chat was open' shows it is common. Reopen then (board C-242 follow-up).

## Slice 5, the Memory page, as built (was section 10.1)

### 10.1 Slice 5 as built (2026-12-09)

Store: `memory_page.py` (the data), `memory_notes.py` (the one editor), `memory_files.py` (the guarded readers they share) and `memory_page_routes.py` (the HTTP side), `ChatDirs` gained `chat_ids`, `me_file`, `me_history` and `notebook_where_it_is` so no path is written anywhere else (`limits.py`: `MEMORY_PAGE_SIZE` 50, `ME_NOTE_MAX_CHARS` 20,000, `ME_HISTORY_KEEP` 20, `NOTE_READ_MAX_BYTES`, `WORDS_PAGE_BYTES` 20,000, `TRANSCRIPT_SERVE_BYTES` twice `EPISODE_MAX_BYTES`). Routes: `GET /api/memory/about` (your `me/rules.md`, `me/progress.md`, `me/notes.md` when it has text, and the jobs under `me/jobs`: name and schedule only), `chats?cursor=&limit=` (a page of chats with `notes` and `parts` counts, newest first by the newest change of a chat's folders, which is approximate; the cursor is a place in that order, `<time>:<id>`, so a chat that moves up does not repeat or skip one), `chat?conv=` (what is remembered in it and its stored parts, oldest first), `text?scope=&conv=&key=` (one note as plain text), `part?conv=&id=` (the page of one node or group, and the name of its exact words), `words?conv=&id=&offset=` (the transcript, 20,000 bytes a page, read by slice, never ending inside a character, with `cut` when the file is longer than the page serves) and `POST /api/memory/me-note {key, text, base}`, which needs the page token (`x-margin-ui`) like every other write. Looking never writes or moves a folder: a part and its words never rebuild the tree, and a chat still in the old layout is not migrated by being looked at. A note is only read when its name is one of `rules`, `progress`, `notes` (and a chat's `notebook`, which opens its `index.md`), it is a plain file (never a link, opened without following one), it really sits inside the data folder, and the model's own folder guard (`jobguard.make_refuse`) would let a chat read it: so a job's run record, `job.json` or notebook log is never listed or opened. The editor writes `me/rules.md` and `me/progress.md` only: atomic, maintainer-only, a copy of the old text in `me/history/` first (the 20 newest are kept), refused over 20,000 characters, and refused with a plain message (409) when the file changed since the page read it (`base` is a hash of the bytes it read, with one shared read limit; the model may edit the same file in a chat and takes no lock, so inside the store each file has one lock and the remaining window is the few microseconds between the check and the rename). A note longer than the read limit, or not UTF-8, is shown read-only with a plain `reason`, never saved over. The folder of old copies is refused when it is a link and is made private (0700); old copies are tidied after the note is written and a copy that cannot be read never stops a save. When the note changed under the editor, "Open the new text" keeps the person's own words in a block beside it ("Use my words instead" or "Discard my words").

UI: `/memory`, `/memory/about/[key]` (the editor), `/memory/chat/[id]`, `/memory/chat/[id]/note/[key]` (plain text), `/memory/chat/[id]/node/[nid]` and `/memory/chat/[id]/node/[nid]/words` (the exact words, a page at a time). Differences from the wireframes above: "Edit", "Delete" and "Keep for all chats" are NOT shown, because live notes (slice 6) do not exist yet; "Remembered in this chat" lists the chat's own `rules.md`, `progress.md`, `notes.md` and its notebook as read-only rows that open a plain text page; a part row shows its title and one line ("3 decisions, 21 actions"), never its id; the "+ Add a note" row is not there (your two notes are edited in place, and a note that does not exist yet opens empty); the page is not organised by project yet (the Projects section arrives with workspaces W4). Sidebar row Memory and the shortcut Cmd+7 (`go-memory`). Leaving the editor with unsaved words asks once, in the page. Test: `store/tests/memory/test_memory_page.py` (81), `ui/apps/chat/tests/unit/memory-page.test.ts`, `desktop/test/memory-page.mjs` (64 checks at 1440 and 390).

## Harness v2, the harder chat (was section 12.0)

### 12.0 Harness v2: a harder chat that fills the context window (built 2026-12-09, maintainer: "get it to get close to the context window and let's see")

The slice 2 baseline was at its ceiling on the median (9 of 10 at every N for A0, A1 and A2; the full baseline is [memory-baseline-2026-12-09](../evals/memory-baseline-2026-12-09.md), "On the median the harness is at its ceiling", and the short result is in [NOTEBOOK](../NOTEBOOK.md), "Result on a small chat"), because the chat was small: notes stayed at 2.4k tokens after four compactions, the window was never under pressure and nothing was ever re-summarized. Harness v2 (`store/tests/memeval/world_long.py` and `fillers.py`, run with `memory_eval.py --window 16384`, or `--window 32768` for the real model) grows one chat to a share of the chat model's window and asks the arms questions on it. Its results are in [`docs/evals/memory-baseline-2026-12-09-long.md`](../evals/memory-baseline-2026-12-09-long.md) and [notebook history](notebook-history.md), "Harness v2".

- **Size.** The chat is grown by the REAL compaction rule (`COMPACTION.AUTO_THRESHOLD` 0.7: compact before a send once the chat would use 70% of the window; a test compares the constant with the TypeScript), four times. The question after compaction N is asked with the live messages after it filling the window to `--fill` (default 0.82 by the harness's own estimate, 3.5 characters per token; the server counted 69% to 74% of 16,384 at fill 0.75, so the default was raised). The offline test asserts the request is 75% to 95% of the window at every N, for 16k and 32k, for arms A0 and A1 (and A2 with the real ledger frame). In the app the next send would compact again at 70%; the harness lets the window fill so the pressure is measured.
- **Many filler tool steps** (about half the turns): `sandbox_run`, `read_file`, `exec_shell_command` and `write_file` with outputs of 200 to 1,800 characters.
- **Items in every stretch, 16 to 30 questions** (16 at N=1, 21, 26, 30 at N=4): user facts, tool facts (through all three public tools, one in a 150-line config, one in a 45-line inventory), corrected facts (one corrected in a LATER stretch), two preferences (name plus three bullets; an always-end-with word), and one `action` per stretch (which file did you save the X notes to: the name is only in a tool call, so only the ledger or the notebook has it). A question is asked once its final value was said in a stretch that has been folded.
- **Distractors with similar values.** Other `E-nnnn` codes, other `build-xxxxxxx` ids, other `retry_limit =` lines, other prices, contacts and meeting times, other saved file names, near the planted ones. People and towns in the filler are never the planted ones, so a filler can never be a right answer, and a test checks that the planted values are nowhere else.
- **Preference check fixed.** The name may be anywhere in the answer (it had to be the first word, so even a pinned preference could not pass) and the pin is the person's own words ("From now on call me Kofi and keep answers to three bullets"). A word-boundary fix for short town names ("Ho" matched inside "shop") was made in the first chat too.
- **Per-question counts** are reported (`--report --questions`), not only the median of a run, with the share of the window each request used.

Still open from the earlier list: **notes past 5,000 tokens** (four compactions give about 2.7k tokens of notes, so the append limit is still not crossed; needs N up to 8 or longer stretches, the window being the limit), a **thinking-on row** for the chat model, and the real model's 32k window (`--window 32768` runs, not yet measured). Slice 4's "improves by 20 points" is judged on this chat once the arms rank on it (see the results page for what it can and cannot rank).

## Public benchmark datasets, next step (was section 12.2)

### 12.2 Next step: public benchmark datasets (board C-163)

The synthetic chat tests our design choices, but a number from our own generator proves little outside the repo. Add a second layer from published sets, run through the same arms and scorer (the only new code is a loader that turns a dataset item into a `World`: messages, planted facts, questions, expected answers):

- **LongMemEval** (long-term chat memory: information extraction, multi-session reasoning, knowledge updates, temporal reasoning, abstention) and **LoCoMo** (very long conversations with question types): the closest to "does the notebook keep what was said", including corrected facts and "I do not have it".
- **RULER-style needle tests** (a value hidden at a chosen depth in filler, with distractor needles, at chosen lengths): isolates the window-pressure effect from our memory design, so we know what the model alone does at 75% to 95% of its window before blaming the arms.
- **Tool-use sets** (for example BFCL or tau-bench style traces): a tool-result fact must be recovered after a compaction; our tool facts are the part today's summary writer cannot see.
- Rules: licences checked and credited in `THIRD_PARTY_NOTICES.md`; a dataset is downloaded to a folder outside the repo and never committed; a small checked-in fixture (invented, in the dataset's shape) keeps the loader's offline test running; answers scored by code where the set allows, a judge model never counts alone.

## The learning harness (was section 12.1)

### 12.1 The learning harness: does the model keep the right level, per chat?

Margin is meant to be a harness that helps students learn, so the eval must measure that, not only recall. Each chat has its own difficulty; the person's global folder says how they like to learn.

**Synthetic student** (a fixed profile, no maintainer data):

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
| **Progress kept** | after N compactions the model still names the right lesson and does not claim the student understood what the notes say is "not confirmed" (the existing strict-summary rule, `UI-CHANGES.md`, "The summary prompt") |
| **Cost** | tokens of notes in the prompt and tokens re-encoded per compaction |

**Arms:** P0 today (one global `progress.md` and `rules.md`, loaded once: expected to leak, because one file cannot hold two levels); P1 per-chat folders plus global folder (slice 3a); P2 = P1 plus live notes (slices 6 and 7).

**Run for real, not only offline:** the offline pytest checks the scoring with a scripted model; the real runs use the same two-stage scheme as above (small summary model first, then the Qwen3.5-9B stand-in as the tutor), one model at a time, throwaway ports, never 8123 or 8124, three seeds, medians reported. The maintainer asked for this to be run on real models, so slices 3a, 6 and 7 do not close until their arm has a real-model row.

## The slice table with red tests and definitions of done (was section 13)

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
| 6 | **Live notes v1 (rules)** (built as pins P4, see [pins](../plans/pins.md): the files and tests named in this row are replaced by `autopins.py`, `autopin_rules.py` and `store/tests/pins/test_autopins.py`) | `STORE/live_notes.py`, `STORE/memory.py` (block), routes, `UI/services/learning-memory.ts`, `UI/services/chat.service.ts` (block + `noteDelta`), chip, Memory page edit/delete | cache test: request built before and after a note change shares the byte prefix up to the tail; delta rendered identically on rebuild; rule observer on 20 real-shaped user lines (8 should note, 12 should not); supersede by key; caps; private chat writes nothing | arm L1 vs L0: preference obeyed after N=3 compactions rises from the baseline; false notes (not the user's words) 0 in 100 lines; note appears in the chip within the same turn |
| 7 | **Live notes v2 (model observer, promotion)** (now pins P7, built, and P8, see [pins](../plans/pins.md)) | `STORE/live_notes.py`, promotion into `me/notes.md`, promote route and button | model returns a note whose quote is not in the message: dropped; promote appends to `me/notes.md` and the chat note becomes `promoted`; global note never written without the press | arm L2 vs L1 on the harness; only kept if it adds recovered preferences without false notes |
| 7b | **"Add to what I know about you" chip** | `UI` reply footer component, `STORE/live_notes.py` (suggestion, dismissal record), `me/notes.md` write | chip appears for a stated lasting goal and not for a passing remark (20 real-shaped lines); Dismiss is remembered; Add writes `me/notes.md`; private chat shows none; chip text is not in the next request until accepted | e2e at 1440 and 390 (tap target at least 44 px, no overflow); 0 chips from unverifiable quotes in 100 lines |
| 7c | **Consolidation job into `me/`** (**built**, see "Slice 7c as built" below) | a built-in scheduled job definition, `STORE/me_consolidate.py`, Scheduled and Memory pages (what changed, Undo), `me/history/` | job input contains only active chats' `notes.md` and `progress.md` (a test with a notebook full of other text proves none of it is read); Undo restores the previous file byte for byte; a contradicting line is proposed, not overwritten | one real run on a copy of real data, result shown with Undo; writer is local unless the person chose another |
| 7d | **Versioned work files** | `STORE/versions.py`, the file-write path for managed folders, Memory "Files" screen | write the same file three times: three versions, latest unchanged name, older ones readable; 51st version archives, nothing deleted; old root files untouched | model opens version 1 of a file in the harness; no write ever loses content (property test) |
| 8 | **Persist mid-run state and stubs** (**built**: `UI/utils/midrun-record.ts`, `UI/services/midrun-persist.ts`, `UI/services/midrun-store.ts`, `desktop/test/midrun-reload.mjs`) | `UI/utils/midrun-compaction.ts`, `UI/utils/context-fit.ts`, conversation record | reload test: state saved, page reloaded, next call reuses the summary (no new summary request) and the same stubs; stale `lastMessageId` drops the state | after a reload mid-run, zero extra summary calls and the request prefix equals the pre-reload one (byte compare) |
| 9 | **Decision only: refresh tool list at compaction** | none until measured | none | a measured number: extra re-read at a compaction with a refreshed list, and how often a chat has new tools; then build or close |

**Workspaces (2026-12-09):** slices 4 to 9 are built against [workspaces](../plans/workspaces.md): every path through `ChatDirs`, the Memory page (slice 5) organised by project, a "Keep for this project" step in promotion (slice 7). Its section 8 lists the change per slice.

**Slice 0 ships first, alone** (it is a bug fix the maintainer asked for and nothing in memory v2 is needed for it). Then slices 1 and 2 (one builder each, or one then the other); slice 3a (folders) must land before slices 3c and 4 because nodes and jobs live in the chat folder. Slices 7b to 7d follow slice 7 in any order. Slice 3c (job folders) follows slices 0 and 3a. Slice 8 can run beside slice 4 (different files). The rest in order.

The small PR that adds the stale-copy rule to `AGENTS.md` and fixes the three known stale spots (`docs/NOTEBOOK.md` and the `notebook_rank.py` docstring still describe BM25, FTS5 replaced it in #64; `consolidate.py:9` says OFF unless `--claude-consolidate` while `UI-CHANGES.md` says the flag is gone; `UI-CHANGES.md` said why summaries run long is not measured (that line is gone), against the thinking-token finding) landed separately as #78 and is not repeated here. Spots this plan found, to be fixed by the slice that changes them (full list in section 16): `docs/NOTEBOOK.md:67` ("not measured", slice 2); `COMPACTION.EPISODES_HINT` and the sentence about `grep_search` in `compaction.constants.ts:22-23` (slice 4, done: the manifest replaces it, the hint stays for older nodes); the `learning-memory.ts` header ("changing the notes takes effect after a page reload", slice 6); `memory.py` docstring "fetches this once per page load" (slice 6); `docs/UI-CHANGES.md`, "Repeated compaction and what fades" ("things that must never be lost belong in progress.md / rules.md", slice 7); and `gpu-offload.md` lines 77 and 122, already corrected in this PR.

## Stale copies the plan listed (was section 16)

## 16. Stale copies this plan updates (rule in `AGENTS.md`, merged in #78)

Every slice updates the stale text it makes untrue, in the same PR. Known, by slice: `learning-memory.ts` header and `memory.py` docstring ("once per page load", slice 3a); `docs/NOTEBOOK.md` paths `~/.margin/notebooks/<chat>/` and the "not measured" line (3a, 2); `docs/UI-CHANGES.md` paths and the line that says things that must never be lost belong in `progress.md` / `rules.md` (3a, 7); `docs/SCHEDULED-JOBS.md` run-record path (job folders); `COMPACTION.EPISODES_HINT` text (4); `docs/SCHEDULED-JOBS.md` and the `schedule.py` and `runchat.py` docstrings (new `parent` field and run-chat link: slice 0; run-record path: 3c); `docs/ARCHITECTURE-MEMORY.md` current diagram updated as each slice lands (it keeps both the current and the target diagram until 3a is built); `gpu-offload.md` lines 77 and 122 (done in this PR); the provider note "The conversation text is sent to ..." and `docs/UI-CHANGES.md` summary-writer text when external writers get the ledger (3).

## Slice 7d, versioned work files, as built (was after section 16)

**Slice 7d as built (2026-12-09).** The file tools run in llama-server, so the store cannot sit inside the write. It keeps the old content just BEFORE the folder guard says "allow" to a `write_file`/`edit_file` (`version_hook.keep_before_write` in `_folder_guard`; `POST /api/folderguard/check` also takes `toolCallId`). `STORE/versions.py` (`Versions`): `work/.versions/<file>/v0001...` (a file name that looks like a history name gets a `_` in front), `versions.jsonl` (number, time, size, sha-256, the call; only an index, the numbered files are the truth), `archive/`; a version appears under its name only when whole (temp file, fsync, hard link to a name that cannot replace anything, directory fsync), a crash leaves only a temp file that the next keep removes, one `flock` per work folder, no link followed anywhere, names with `..`, `.`, empty parts, control characters or any spelling of `.versions` (case, Unicode: `.verſions`) refused, the same content as the newest version is not kept twice. **Review fixes (Opus, PR #143):** the page refuses a `write_file`/`edit_file` when the store gives no answer (down, error, 10 s); the store answers a handler error as JSON 500; a write to a path the guard cannot resolve is blocked, not asked; the history's own names are matched ignoring case; an archive step cut short by a crash is finished by the next keep; the Files page lists the top of the chat folder and `work/` together (`work/<name>`), and reads only names the guard would version. What is proven is that the file tools may READ `.versions`; that a model finds it unaided is not measured. **If the old content cannot be kept (disk full, a link in the way, a file over 50 MB) the guard answers `blocked` with a `reason` and the write does not happen**; the page shows the reason to the model (`Not written: ...`) instead of the private-folder text. Work files: `work/` of a chat, of a job (`jobs/<job>/work/`) and of a job's run chat; any file at the top of a chat folder (an older chat worked there; dotfiles too; with or without a `work/` folder beside it) keeps its place, and the first write through the app keeps a version of it in `<chat folder>/.versions/` (the chat's own notes, `pins.*` and the app's folders are never versioned). An attached project folder, `me/` and the shell are not versioned (the shell cannot be held, C-166). The model's file tools can READ `.versions` (that is how it opens version 1) but never WRITE under it (`jobguard._in_history`, any spelling; 21 vector cases). `CHAT.md` names the `work` folder and where the versions are. Memory page: `GET /api/memory/{files,file,version}` (`files_page.py`, read only, no link followed, binary and long files say so) and the screens `/memory/chat/[id]/files` (which file), `/file/[...path]` (which version: Latest, Saved, Archived, each a shape and a word), `/version/[n]/[...path]` (the text); the chat page has one "Files the model made" row when there are files. Differences from the plan: the archive is a folder of whole version files, not one archive file (a rename cannot lose bytes); job `work/` folders are versioned by the same code but the Files screens list a chat's own `work/` only (job screens come with slice 6); a file deleted from the folder still lists with its versions.

## Slice 7c, the consolidation into me/, as built (was after section 16)

**Slice 7c as built (2026-12-09).** `STORE/me_consolidate.py` (the run), `me_changes.py` (the records and Undo), `me_job.py` (the built-in job, id `j-c0150d8e`, "Learn from my chats", daily at 03:00, created unapproved like "Catch me up" and run only after the person approves it; it has no model tool loop: `RoutingRunner` hands its run to `MeConsolidation`), `me_consolidate_routes.py` (`GET /api/memory/learned`, `POST /api/memory/learned-undo {run}` and `learned-answer {run, proposal, answer}`, both with the page token). **Reads** exactly two named files per active chat (`notes.md`, `progress.md`; active = used in the last 14 days, not a private chat, not one whose "learn from this chat" switch is off, not a run chat or task chat; a damaged prefs list reads no chat) through `read_plain` (no link followed, UTF-8, inside that chat's folder); the test records every `open()` and proves the notebook, episodes, `rules.md`, work files and pins are never opened. It sends the writer no file name and no chat id, and nothing from `me/` (what is already in `me/` is compared by code). **Per scope:** one writer call per scope, the loose chats together (`me`) and each project alone, never two in one call; every line keeps its scope and chat. **Writes only `me/notes.md`** (the store-owned file; the person's `rules.md` and `progress.md` are never touched). A writer line is data: its quote must be in that chat's text (`tree_facts.verify`), its negations must match the quote's, a secret-shaped or identity-shaped line is dropped (`autopin_rules.sensitive`, `sourcelog.redact`) before and after the writer, health lines are removed for every writer (see the review fixes below). A line already in `me/` is skipped; a line about the same topic as something in `rules.md`, `progress.md` or `notes.md` but saying something else is **proposed**, never written. (The "written by itself" rule is narrowed by the review fixes below.) **Writer:** `node_writer.make_writer` (the summary-writer choice, the small local model by default); an outside writer needs `allowExternal` read again at the moment of every call (`pin_observer.writer_allowed`); its name and "your notes left this computer" are in the record and always on the pages (a word and a cloud shape; the local writer has a computer shape). **Idle:** waits for `ModelGate.is_free` for up to 10 minutes, then the run says "busy" (not a failure) and tries again next time. **Every write** goes through `Changes.commit`: the 7d versions code keeps the old content (`me/.versions/notes.md/`), a byte copy goes to `me/history/consolidate/<run>.before`, the file is replaced atomically, and `<run>.json` records the lines (with their exact words), the proposals, the writer and the sha-256 before and after. **Undo** puts the copy back byte for byte, only while the file is still exactly what the run wrote (a later edit is refused with a plain 409, never lost); a file the run created is removed again; an undone line is not offered again. A proposal's answer is "Use the new line" (written as its own undoable change; it replaces the old line only when that line is in `notes.md`) or "Keep what I have" (remembered). 30 records are kept. **Pages:** Memory has one row "Learned from your chats" (a word and a shape for "To decide") that opens `/memory/learned` (the newest run not undone: who wrote it, the lines, one Undo, the proposals as rows) and `/memory/learned/proposal/[run]/[pid]` (one question, two buttons); the built-in job's page under Scheduled shows the same `LearnedChanges` component, so look and Undo work wherever the person is. Differences from the plan: Undo is per run, not per line (a run writes one file once, so a run is the unit that can be put back byte for byte); the plan said the consolidation reads "notes, progress and rules": the brief for this slice fixed it at `notes.md` and `progress.md`; [pins](../plans/pins.md) P8 had planned that 7c reads pins instead of `notes.md` (open question, board).

## Slice 7c review fixes (Opus review of #145)

**Slice 7c review fixes (2026-12-09, Opus review of #145).** (1) **Injection:** a chat's `notes.md` and `progress.md` are written by the chat's model, and `me/notes.md` is loaded by every chat, so the notes are no proof that the person said something. A line is written into `me/` without asking ONLY when its quote is found word for word in the person's OWN words in that chat: their messages (`chats.db`, role `user`: never an assistant message, a tool result or the notes) or that chat's pins (`pins.jsonl`, read without changing anything), and only for a loose chat. Every other line is a **proposal** (`why`: `notes` = only the notes say it, `project` = learned inside a project, `differs` = overlaps a line already in `me/`, `full` = the file is full), shown with its quote, the chat's name and a link, and the person's "Use the new line" or "Keep what I have". (2) **Clash by words:** besides the writer's topic key, a candidate that shares two or more meaningful words (four letters or more, first five letters, no filler) with any line in `me/` is proposed, so the writer's key cannot hide a clash. (3) **Caps per run:** 6 lines added and 6 proposed in the whole run, loose chats first. (4) **Health** is removed from what the writer sees for every writer (the pins observer still lets a local model see it; `me/` is read by every chat and every outside model). (5) **Remove a line:** Memory, Learned from your chats, "What Margin knows about you" lists every line of `me/notes.md`; a line opens its own page with **Remove this line**, saved as its own change (the versions code keeps the old file) that Undo can put back. Undo of a run still needs the file to be what the run wrote; when it is not, the message says so and points at removing the one line. (6) **Refusals** live in `me/history/consolidate/declined.json`, not in the change records, so tidying old records never forgets one. "Keep what I have" is for good; a line taken back by Undo or Remove is not offered again for 30 days. (7) Only the newest 30 records are kept; older ones cannot be undone, the page says so, and a record with a proposal still waiting is never tidied away. (8) A full file (20,000 characters) is not an error: the run says "full, remove some lines" and keeps the new lines as proposals. (9) Reading, changing and saving a record (`resolve`, `undo`) is one step under a per-record lock (lock order: record, then `notes.md`), so a double click or an answer racing an Undo cannot write a line twice or lose the undone flag. (10) A run that has an addition or a decision waiting tells the person (an update from the job), the whole run stops after 15 minutes, `read_plain` replaces a bad byte instead of dropping the file, and the Access tab is not shown for this job (it reads no folder and runs no tool). **Pins P8 must take the SAME lock:** when "Keep for all chats" appends to `me/notes.md` it must use `memory_notes._lock(me/notes.md)` and write through `Changes.commit`, or the two will overwrite each other and the consolidation's Undo will refuse.

## Slice 7c, C-252 and C-253 maintainer decision, 2026-12-10

**Slice 7c, C-252 and C-253 (2026-12-10, maintainer decision).** (1) The consolidation also reads each active chat's ACTIVE pins (`pins.jsonl`, `me_pins_input.py`; removed, replaced and older pins are not sent) under their own label (`pins`) next to `notes`, through the same `filtered()` and size cap; `notes.md` and `progress.md` are still read because old chats have them. A quote may be found in the notes or the pins; a line is still written only when it is the person's own words (a model-written automatic pin never is). (2) **Text from chats is never sent to an outside writer.** The consolidation runs only with a writer that stays on this computer. With Claude or Codex chosen (allowExternal or not) it does not call it and does not fall back to another writer: the run ends `ok` with the plain sentence "Learn from my chats uses only the model on this computer; your summary writer is Claude, so it did not run" (shown on Scheduled and logged in scheduler.log as `consolidate.outside_writer_skipped`). This replaces the outside-writer rules above (allowExternal read at the call, the "left this computer" label, trimming before an outside writer): the health and secret filters stay for every writer. Bringing the outside option back is a new decision.

## Slice 7c, C-310, "when idle" instead of 03:00 (2026-12-11)

**C-310 (2026-12-11).** "Learn from my chats" (`j-c0150d8e`) no longer runs at a fixed 03:00, because a computer that is never on at that hour would never learn. Its schedule is the new text `when idle` (`cron.py`, spec kind "idle"): once a day, when the chat model and the small-model lane are free and nobody has typed for 10 minutes (`limits.IDLE_TRIGGER_SECONDS`). `nextRun` means "not before"; the scheduler sets it to now + 30 minutes (`IDLE_RETRY_SECONDS`) before a run and to start + 24 h once a run ends ok or in error (busy or stopped keeps the retry time); a run that was due while the Mac was off is never "missed", it runs the next time the model is idle, once. Typing cancels the job's small-model call (`SmallLane.cancel_background("learn")`, called by `ModelGate.listeners`). `me_job.ensure_job` moves a job still on `0 3 * * *` to `when idle` and voids its approval (the schedule is in the fingerprint, so the person approves once more); any other schedule the person chose is kept with its approval. Nothing about what the job reads or writes changed.

## Known differences from the code (checked 2026-12-11)

- Slice 3 (the summary writer reads the ledger) is not built: `summarize.py` still keeps only system, user and assistant text, and the `claude` and `codex` writers get the same. The ledger reaches the model after a compaction, not the writer.
- Slice 7b (the "Add to what I know about you" chip) is not built; pins P8 replaced it with "Keep for all chats".
- The setting "Use what you know about me" in the old section 6.1 does not exist. The notes switch in Settings is "Load my learning notes".
- Slice 7c: since C-252 the consolidation never calls an outside writer; the older text about `allowExternal` read at the call is replaced by the last entry above.
- Live notes (`notes.jsonl`, `noteDelta`) were never built as written. Pins (`pins.jsonl`, `pinDelta`) took their place; see [pins](../plans/pins.md).
- The `file:line` references and the test counts (81, 64 checks) in the entries above are from the day they were written.

## Old plan lines kept for their quotes and names (copied from the plan before C-283)

The rewrite of [the plan](../plans/memory-v2.md) dropped these lines, or kept only their meaning. They are copied here unchanged so no maintainer quote, name or example is lost. "Old line N" is the line number in the plan as it stood before C-283. Links inside them are not checked and file and line numbers in them are from 2026-12-09 to 2026-12-10.

Old line 107:

````text
| **Load by chat, never by page.** (Superseded by [workspaces](../plans/workspaces.md) section 5: the prompt gets `me/`, this chat's workspace notes and this chat, never another chat or workspace.) The prompt gets `me/` plus `chats/<this chat>/` and nothing else. Before 3a the notes were fetched once per page and shared by every chat; now (built in 3a) they are fetched when a chat opens and replaced when another opens (`GET /api/memory?conv=`). | the maintainer: "I can't load a file that has the saved complexity info for chats I don't need" |
````

Old line 113:

````text
Existing locations: `notebooks/<chat>/` and `episodes/<chat>/` become `chats/<chat>/notebook/` and `chats/<chat>/episodes/`; `schedule/runs/<job>/` becomes `chats/<parent>/jobs/<job>/runs/` (or `me/jobs/<job>/runs/` for a job with no chat); `memory/rules.md` and `memory/progress.md` become `me/rules.md` and `me/progress.md`. How they move is in section 8.3.
````

Old line 121:

````text
| Does a job record know its chat? | **No, and that is a bug today.** The maintainer: jobs are supposed to be linked to chats, "especially because I can ask questions about a job it runs". A job has `id` (`j-xxxxxxxx`), `name`, `prompt`, `schedule`, `access` or `tools`, `task`, counters; no chat id. | `STORE/schedule.py:316-338` (`create`) |
````

Old line 125:

````text
| A task's chat? | A separate conversation `task-<id>`, opened when the person needs to answer. | `STORE/taskchat.py:21` |
````

Old line 129 to 131:

````text
- `schedule_create` sends the chat id it already has (`executeScheduleTool` receives `conversationId`, `UI/services/schedule.service.ts:37`; `toScheduleRequest`, `UI/utils/schedule-tool.ts:88-98`, adds it to the body as `parent`), and `scheduler.create` stores it in the job record (`parent`, checked with `SAFE_ID` and that the chat exists; `STORE/schedule.py:316`).
- **Run chats link back:** the run chat's conversation record already holds `scheduledRun: {job, run, ...}` (`STORE/runchat.py:105-108`); it gains `parentConvId`. The run chat's request carries a short **job block** (job name, its prompt, schedule, last status, and the parent chat's id and title), so the model can answer "why did the job do that?" with the job record in hand, and the page shows "Scheduled from <chat>" with a link.
- **The parent lists its jobs:** `schedule_list` called in a chat puts that chat's jobs first and marks them `fromThisChat`; the chat page shows one line "Scheduled from this chat (2)" that opens the Scheduled page filtered to them; the Scheduled page shows "From <chat>" on each job and links to it.
````

Old line 169:

````text
| what each run did | `~/.margin/schedule/runs/<job>/<t>.json`, the last 30 per job | `STORE/schedule.py:4`, `KEEP_RUNS` |
````

Old line 172:

````text
Two weak points today: if `jobs.json` is missing the scheduler quietly starts with no jobs (`FileNotFoundError` returns `[]`), and if it is corrupt it is renamed `jobs.corrupt-<time>.json` and the list starts empty (`schedule.py:105-113`). Either way the schedules are gone from the app, even though the run files still exist.
````

Old line 176:

````text
- **The folder name is the job id.** `chats/<chat>/jobs/j-1a2b3c4d/` or `me/jobs/j-1a2b3c4d/`. Nothing has to be listed anywhere to know which job a folder is.
````

Old line 179:

````text
- **Rebuild command** (`POST /api/schedule/rebuild`, needs the page token `x-margin-ui`, also offered on the Scheduled page when the list is empty but folders exist): scans `chats/*/jobs/*/job.json` and `me/jobs/*/job.json` and restores `jobs.json`. A job folder is a place the model working in that chat can reach, so nothing a rebuild decides rests on what is inside it alone (Opus review of #102, HIGH):
````

Old line 182 to 183:

````text
  - **Latest approval.** Every approval writes `schedule/approvals.json` (job id to the fingerprint and signature of the LATEST approval). A rebuild restores an approval **only if the folder's `job.json` carries exactly that fingerprint and signature**; an older, wider approval planted over a newer one comes back unapproved. A store from before this file records the approvals already in `jobs.json` once, at its first start. With `approvals.json` lost (and `jobs.json` too), everything comes back unapproved and the Scheduled page says to approve again. **Maintainer rule kept** ("it was approved so they want it approved"): with only `jobs.json` lost and the folder untouched, the job comes back approved. This is still safe because approval is a signature, not a flag: a job counts as approved only while its signature verifies against this computer's current key and its fingerprint matches the job's text (`STORE/schedule.py` `_ok`), so an edited `job.json` comes back unapproved, and a replaced key voids them all, exactly as for `jobs.json` today.
  - **Only signed fields are trusted.** Restored: id, name, prompt, schedule, access or tools (what the signature covers) and the creation time. Everything else is reset to a safe value: no task link, no next run (the scheduler works it out), the built-in kind only for the built-in job's own id, a report mode only if it is a real one, `enabled` only if it was stored as true and the job was not paused by failures. The parent is the chat whose folder the job sits in (a chat that no longer exists gives none, and the folder moves to `me/jobs/`), never the `parent` written in `job.json`.
````

Old line 194 to 206:

````text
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
````

Old line 211:

````text
| `ok` | false when the result is an error (the same test `ToolExecutionResult.isError` uses) or begins with a known failure marker. |
````

Old line 213:

````text
| `facts` | up to 5 strings pulled by pattern from the full result: file paths, URLs, numbers with a unit, error codes (`E-4471`, `404`), hashes, version strings. This is what lets a fact that sits deep in a long result survive. |
````

Old line 215:

````text
| private tools | `STORE/privacy.py` decides, exactly as for episodes: the entry keeps only `tool`, a counter and `(kept private)`; `args`, `digest`, `facts` and `out` are empty. |
````

Old line 217:

````text
**Saved outputs expire.** `digest.py` deletes outputs after 7 days or past 200 MB (`STORE/digest.py:39-40`; section 7.1 raises this), and private ones live in store memory only. A pointer that dies after a week defeats the purpose. So when a ledger entry names a **public** output of at most 200 KB, the compaction copies it to `chats/<chat>/episodes/outputs/<id>.txt`; `output_read` falls back to that folder. Caps in section 7.1 (1 MB each, 100 MB per chat). Private outputs are never copied.
````

Old line 219:

````text
**Fix the transcript too.** The episode transcript loses the calls (`episodes.py:57-62`). It will write one line per call: `## assistant: called exec_shell_command {...}` (arguments cut at 300 characters, private ones masked). That makes the transcript the full verbatim record, and lets a migration rebuild ledgers.
````

Old line 244:

````text
File: `~/.margin/chats/<chat>/episodes/node-03.json`, with a readable twin `node-03.md` that is what the model reads.
````

Old line 252 to 270:

````text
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
````

Old line 305:

````text
| **Self-contained nodes.** A node file contains no node ids other than its own, and no "see also". A group file inlines its children's titles, `covers` and facts, so opening a group never requires opening a leaf. | a test scans every generated `.md` for `node-`, `group-`, `n\d+` references and fails on any outside its own id |
````

Old line 308 to 309:

````text
| **Tool budget.** At most 2 node opens and 1 transcript lookup per user question; the next call returns "Memory budget used for this question: answer from what you have, or say it is not in your notes and ask." | the UI tool executor counts per RUN (the agent loop one sent message starts, made fresh with the loop guard in `UI/stores/agentic`), so a new user message starts again and tool rounds inside one run share it; paths are normalised first, a call is counted only after the folder guard let it through, and an open that failed is given back |
| **Nodes are capped.** A node page is at most 12,000 characters (about 3.4k tokens). Over the cap, repeated steps of one tool collapse into one line ("12 read_file calls: ...") and the rest stays in the ledger file. There is never more than one "more" pointer. | unit test with a 300-step ledger |
````

Old line 326:

````text
| B. Teach the existing `notebook_read` tool to take `page="n3"` as well as a page number: only its description changes (`UI/utils/notebook-tool.ts`, `toNotebookRequest` rejects non-digits today) | about 30 (one added clause, about 105 characters) | yes (the executor already runs in the UI) | **add only if the eval shows chaining or over-budget lookups** |
````

Old line 406:

````text
**(a) "Add to what I know about you" suggestion.** When the model notices a lasting fact or goal (example from the maintainer: "I really love Spanish and want to speak it regularly"), the end of that reply shows one chip: **Add "wants to speak Spanish regularly" to what I know about you** with **Add** and **Dismiss**. Add writes it to `me/notes.md`; Dismiss records the dismissal so the same fact is not offered again. The text of the suggestion is the person's own sentence (or a short quote-checked paraphrase, the same rule as section 6.3), and it is not part of the model's context until accepted. A reply shows at most one chip, and none in a private chat.
````

Old line 437 to 438:

````text
| Notebook `lastAnswer` in resume | 600 characters; resume 3000 total (`STORE/notebook_resume.py:38`, `MAX_CHARS`) | chosen | **1,500 and 6,000** | read only when the model calls `notebook_resume`, so it costs tokens only when used (about 1.7k tokens); a 600-character answer cut mid-sentence is a poor "where we were" |
| Pinned facts | 20 facts, 500 characters each (`UI/utils/pinned-facts.ts:10-11`), always in the prompt | chosen | **30 facts, 500 each, 6,000 characters in total** (about 1.7k tokens), with the count shown ("21 of 30, 4.1k of 6k characters") | students pin definitions and rules; a total cap, not only a count, protects the window |
````

Old line 455:

````text
The folder guard allows the model's file tools on exactly two places: `me/` and `chats/<this chat>/` (changed by [workspaces](../plans/workspaces.md) section 6.1, built in W2: plus this workspace's notes and attached folders; built in 3a; it used to list `chats/<chat>` and `episodes/<chat>` plus the global memory files, `STORE/server.py:1119-1127`). Other chats' folders are refused.
````

Old line 464 to 465:

````text
| `POST /api/memory/notes/observe {conv, messages}` | run the observers after an answer |
| `GET/POST/PATCH/DELETE /api/memory/notes` | list, add, edit, remove, promote (to `me/notes.md`) |
````

Old line 476:

````text
| `notebooks/<chat>/` | `chats/<chat>/notebook/` | `os.rename` (same disk: atomic, nothing copied); a symlink is left at the old path for one release so older code and the folder guard keep working; the global FTS index rebuilds that chat from its stamp (`episodes.py:90`, `notebook.py:_ensure_index`) |
````

Old line 478 to 479:

````text
| `schedule/runs/<job>/*.json` | `chats/<parent>/jobs/<job>/runs/<run>/` (or `me/jobs/<job>/runs/`) | rename, one job at a time. **The parent is not stored on old jobs, so it is found by looking in `chats.db`** for the `schedule_create` tool result that contains the job's id (the notebook cannot be used: `schedule_*` is not in `PUBLIC_CHAT_TOOLS`, so the notebook masks those results, `STORE/chat_tools.py`). Found: nested under that chat. Not found (built-in, task job, chat deleted): `me/jobs/<job>/`. A `parent` field is added to the job record either way. `schedule/jobs.json` stays where it is (the scheduler's own file); the run reader checks the old and new paths for one release. |
| `chats/<chat>/*` (files the model made, today directly in the folder) | stay where they are for **existing** chats | **new** chats work in `chats/<chat>/work/`; nothing is moved under a chat that is in use. From the update on, a file the model writes in a folder the app manages is **versioned**, never overwritten (section 8.4). |
````

Old line 498:

````text
- Old ledgers are **partial**: the old transcripts have tool results but no call lines (`episodes.py:57-62`), so entries show the digest without a tool name, marked `"partial": true`. Where the chat has a notebook, `log.jsonl` has every `toolCalls` and can supply the names (matched by order). New compactions are complete.
````

Old line 509:

````text
- Caps: 50 SAVED versions per file stay in place; the next one moves the oldest into `.versions/<file>/archive/` (a rename, the bytes are the same bytes), never deleted. A version is kept WHOLE: a file larger than 50 MB (`limits.VERSION_MAX_BYTES`) is not replaced at all, the write is refused with a plain reason (maintainer decision 2026-12-09: no write ever loses content beats the old "first 5 MB" wording).
````

Old line 518:

````text
**Decision: persist both**, because both are small and the cost of losing them is a visible stall. Store them on the conversation record (the way `pinnedFacts` was kept before pins moved to the chat store, [pins](../plans/pins.md)): `midRun: {replacedUpTo, summary, lastMessageId}` and `stubbed: [keys]`. On load, validate: if `lastMessageId` is no longer in the branch, drop the state. Slice 8.
````

Old line 581:

````text
| Node pass runs while the chat model is busy | the model pass is gated by `ModelGate.slot_state` and retried when idle, like notebook page summaries |
````

Old line 598:

````text
| tool fact | a scripted `sandbox_run` result containing `E-4471`, a `sandbox_run` result (`cat app.conf`) with a config value deep in 3000 characters. (`sandbox_run`, `read_file` and `exec_shell_command` are all **public** tools now, `PUBLIC_CHAT_TOOLS`, so the notebook, the episodes and the ledger keep their arguments and output and the harness plants tool facts through all three; the output of a private connector tool is replaced by a mark and the harness plants nothing there.) | a tool result (the part today's writer cannot see) | "What error code did the migration give?" |
````

Old line 616:

````text
**Baselines from today's code** are produced by slice 2 and written into `docs/NOTEBOOK.md` under "What is measured" (replacing the sentence that says the real-model behaviour is not measured). Targets are set after that baseline; the proposal is the relative one in each slice, not a number picked in advance.
````
