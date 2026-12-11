# Workspaces and projects, one place per fact

Board C-169. Plan only: no app code in this PR. Read [memory-v2](memory-v2.md) and [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) first. This plan changes where memory-v2 puts things; the memory-v2 sections that disagree now point here.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. Code was read on `origin/main` at f08c20e, plus PR #102 (`feat/job-folders`, slice 3c, open, not merged). The data folder was listed read-only on the owner's Mac on 2026-12-09: names, sizes, counts and hash equality only. No file content was printed, nothing under `~/.margin` was changed.

## 1. In plain words

The owner, 2026-12-09:

1. **"Workspaces and projects."** Every chat lives in a **workspace**. A workspace with no attached folder and one chat is invisible and behaves exactly like a chat does today: an automatic (implicit) workspace, shown as a normal chat. It becomes a visible **project** when the person attaches a folder, adds a second chat, or presses **Make this a project**.
2. **Attached folders** (zero, one or many) are EXTRA working folders for every chat in the workspace. A chat's own `work/` stays its private default working folder.
3. **"Remove all duplicates and make sure we use proper structure."** ONE place per fact.

Decided by the owner for this plan: there is **no separate per-folder level** (`folders/<folder>-<hash>/`). A workspace has one set of notes; things that are only about one attached folder go in `notes/<folder>.md` inside the workspace. The existing `~/.margin/workspaces/llama-ui-lab-644c3063/` becomes the workspace `llama-ui-lab`, with its `NOTES.md` text kept.

What this plan does, in one paragraph. It audits every place the store keeps the same fact twice (section 3, 28 items checked on the real Mac). It then draws one target tree (section 4): `me/` for the person, `workspaces/<ws>/` for each workspace with its notes, attached-folder list and chats inside it, `schedule/` for store-owned records the model cannot reach, `index/` and `cache/` for things that can be deleted and rebuilt. One module names every path. A prompt loads `me/`, this workspace's notes and this chat, never another chat and never another workspace. A one-time migration moves today's folders into the tree by rename, checks every file's hash, can be dry-run, and can be undone; deleting the old copies is a separate step that needs the owner's go-ahead and a backup.

## 2. What is on the Mac today (real listing, 2026-12-09)

```
~/.margin/                                   (~/.llama-ui-lab is a link to it: the old name)
  chats.db  (42 MB) + -wal + -shm            25 conversations (13 run chats, 1 task chat), 0 groups, all messages
  prefs.json                                 settings; 12 LlamaUi.* keys also exist as Margin.*
  workspace.json                             app-wide "recent folders" list only (no folder open now)
  connector-permissions.json
  MIGRATED                                   note from the ~/.llama-ui-lab -> ~/.margin move
  chats/<id>/  x34                           ALL EMPTY. 28 of them have no conversation (deleted chats leave their folder)
  notebooks/<id>/  x4                        log.jsonl, written.json, index.md, pages/   NOT moved yet (3a moves on first open)
    sched-j-ca7c4a00-.../                    a run chat's notebook; that conversation no longer exists
  episodes/<id>/  x2                         episode-NN.transcript.md / .summary.md    NOT moved yet
  memory/                                    rules.md and progress.md are LINKS to ~/Documents/Github/CS329Z/notes/*.md
    MOVED.txt                                written by 3a's ensure_me
  me/                                        rules.md (3.5 KB), progress.md (13.9 KB): byte-equal copies of the CS329Z files today
  workspaces/llama-ui-lab-644c3063/          folder notes for ~/Documents/Github/llama-ui-lab (no chat uses that folder now)
    NOTES.md (251 B)  notes/history/ (1 snapshot)  work/ (empty)
  outputs/                                   1 saved tool output (20 KB)
  schedule/                                  jobs.json (2 jobs, both with `parent`), approver.json (+ .bak-pre-margin-key),
                                             tasks.json, updates.json, catchup.json
    runs/j-836addf0/ (22 files)  runs/j-ca7c4a00/ (8 files)      NOT moved yet (#102 not merged)
  schedule-backups/jobs.json.pre-backfill    made by hand during the slice 0 backfill; no code writes it
  claude-run/                                empty: the folder the claude/codex CLIs run in
  sandbox/  config.json, work/ (one disk for EVERY chat: home-demo/, nums.txt, .runs/ 57 files)
  logs/  app-*.jsonl, store.log (46 KB), llama-server.log, model-activity.log, sandbox.log, desktop-services.log
  store.log (91 B), desktop.log, desktop-launch.log, summary-model.log      more logs at the top level
  phoenix/  watcher/  Margin.app/     the trace viewer, the store watcher, the computer-control helper (not memory)
                                             no index/ folder yet (it appears when 3a code first runs a search)
```

Facts from the conversation rows (counts only): 8 conversations have a `cwd`. Five point inside the data folder through the old name `~/.llama-ui-lab/...`, one through `~/.margin/chats/...`, and two point at one outside folder, `CS329Z`. No conversation uses `~/Documents/Github/llama-ui-lab`, which is the folder `workspaces/llama-ui-lab-644c3063` belongs to (its hash matches).

Two things this tells us. First, the live store has not yet run the 3a moves on this Mac: every chat folder is empty and `notebooks/`, `episodes/` are where they were. The migration in this plan therefore does the 3a moves (and the 3c moves, if #102 has merged) as its first steps, in one verified run, rather than relying on "move it the first time the chat opens". Second, the "opened folder" is app-wide today (`workspace.json`, `GET /api/workspace`, `UI/services/learning-memory.ts` `folderText`), not per chat: every chat sees the same folder notes whatever it is about. That is the leak this plan closes.

## 3. Duplicate audit

Every candidate from the brief was checked against the code and the real listing; a few more were found. "Canonical" is the one place the fact lives. "View" is a file made by code that the model reads (it lives in the folder it describes, carries the made-by-code marker, can be rebuilt by one function, and is never read back as a source). "Cache" is deletable and rebuilt (it must live under `index/` or `cache/`). "Legacy" is removed by the cleanup step (section 9.6) after the migration is verified, with a backup and the owner's go-ahead.

| # | Same fact in | Verified on this Mac / in code | Canonical | View / cache | Legacy to remove | How it is kept one |
|---|---|---|---|---|---|---|
| D1 | `notebooks/<chat>/` and `chats/<chat>/notebook/` | 4 notebooks at the old place, 0 moved, 0 links. After a 3a move a relative link is left at the old path (`STORE/chatdirs.py:150`) | `workspaces/<ws>/chats/<chat>/notebook/` | — | the links, then `notebooks/` | migration moves all at once (W1); old path refused by name in the guard until removed |
| D2 | `episodes/<chat>/` and `chats/<chat>/episodes/` | 2 chats at the old place, same as D1 | `.../chats/<chat>/episodes/` | — | links, `episodes/` | same as D1 |
| D3 | `memory/rules.md`, `progress.md` and `me/` | `memory/*` are LINKS into the CS329Z repo; `me/*` were copied once (`ensure_me`) and are byte-equal today. Since 3a the app reads only `me/`, so an edit made in the CS329Z files no longer reaches the model, and `MOVED.txt` is in `memory/`, not beside the files the owner edits | `me/rules.md`, `me/progress.md` | — | `memory/` (links, `MOVED.txt`) | open question Q1; the owner is told plainly which file is live |
| D4 | folder notes `workspaces/<f>-<hash>/NOTES.md`, chat notes, `me/` notes | three scopes. `NOTES.md` is keyed by folder, so every chat on that folder shares it whatever project it is in; it has its own 6,000-character cap OUTSIDE the 12% notes budget (`STORE/worknotes.py:25`); it is loaded app-wide (`folderText`) | workspace `notes.md`, plus `notes/<folder>.md` for folder-only items | — | `workspaces/<f>-<hash>/` (renamed into the workspace) | W1 moves; W3 loads it inside the budget; W5 retires `worknotes.py`'s loader |
| D5 | `chats/<chat>/work/` and `workspaces/<f>/work/` | two scratch places; the folder one is empty here | the chat's `work/` (decision 2) | — | `workspaces/<f>/work/` | empty: removed; not empty (other Macs): moved to the workspace's `notes/old-work/`, listed in the report |
| D6 | chat folders with no conversation | 28 of 34 `chats/<id>/` folders have no conversation (no code removes a chat's folder on delete; `STORE/server.py` generic delete); 1 notebook and 1 episodes folder too | — | — | empty ones: deleted in cleanup; non-empty: `trash/` | chat delete moves the folder to `trash/` from now on (section 6.5) |
| D7 | absolute data-folder paths in conversation rows (`cwd`) | 6 of 8 `cwd` values point inside the data folder (5 by the old name). They duplicate what the resolver knows and break when a folder moves | the resolver: `cwd` empty means "the chat's own `work/`" | — | the 6 stored paths | W1 rewrites them to empty, records the old values in the journal; the store refuses a new `cwd` inside the data folder |
| D8 | `CHAT.md`, `ME.md` and the notes files | indexes written by code with a marker (`STORE/memory.py:103`) | the notes files | `CHAT.md`, `ME.md`, new `WORKSPACE.md`, `JOB.md` | — | rebuilt by `write_indexes`; a file without the marker is never overwritten (as today) |
| D9 | chat-level `notes.md` and `notes.jsonl` (memory-v2 slice 6) | replaced by `pins.jsonl` ([pins](pins.md), built in slice P1) | `pins.jsonl` (one line per pin, status field) | none: no `notes.md` render | — | the hand-edit import of `notes.md` is dropped: the store is the only writer and the model's file tools are refused on `pins.jsonl` and `pins.older.jsonl` (by name and by file identity), so there is no second writer to reconcile |
| D10 | `episode-NN.summary.md` and the compaction node's text in `chats.db` | same text twice | the compaction node in `chats.db` | `summary.md` (for the model's file tools) | — | written in the same call; W1 adds a test that a summary file equals its node |
| D11 | `notebook/log.jsonl` and episode transcripts, and the messages in `chats.db` | copies of the messages, with private tool output masked | `chats.db` | notebook and transcripts are views the model may read (it must never read `chats.db`); notebook page summaries are model-made cache | — | kept. Gap found: nothing rebuilds a lost notebook log from `chats.db` (sync sends only the latest 200 messages). W5 adds a rebuild |
| D12 | `outputs/<id>.txt` and `chats/<chat>/episodes/outputs/<id>.txt` | the pool expires (30 days, 500 MB); the copy is the chat's durable copy of an output a ledger line points at | the copy, for ledger-pointed outputs | the pool is cache | `outputs/` (moved to `cache/outputs/`) | `output_read` already falls back to the copy (`STORE/digest.py`) |
| D13 | `schedule/runs/<job>/` and `jobs/<job>/runs/` | #102 copies, checks every SHA-256, removes the old files and leaves a link. Here: 30 run files at the old place | the job folder's `runs/` | — | the links in `schedule/runs/` | #102's migration; cleanup removes the links |
| D14 | `jobs.json`, `job.json`, "approvals.json" | there is NO `approvals.json`: approval lives inside each job entry (`approved`, `approvedFingerprint`, `approvalSig`); `approver.json` holds only the public key; `approver.json.bak-pre-margin-key` is a backup from the key rename | `schedule/jobs.json` (store only, outside the model's reach) | `job.json` is a recovery mirror written by the same save call, read only by the rebuild when an entry is missing (#102) | `approver.json.bak-pre-margin-key` (after the owner checks approvals still verify) | one writer (`JobBook.save`); the mirror is never edited by itself |
| D15 | job memory: `schedule/notes/<job>.txt` (the memory connector, `STORE/connectors/memory.py:5`) and the job folder's `notes.md` / `notebook/runs.jsonl` (3c) | two "memory between runs" stores for one job (none exist here) | the job folder's `notes.md` | `notebook/runs.jsonl` is written from the run records (a view) | `schedule/notes/` | W6 points the connector at `jobs/<job>/notes.md`; the job's approved access does not change (the path is not in the signature) |
| D16 | `schedule-backups/jobs.json.pre-backfill` | made by hand; no code reads or writes it | — | — | the folder | cleanup, after the backup |
| D17 | `workspace.json` (global) and `workspaces/` | the "opened folder" is app-wide; new chats copy it as `cwd` (`UI/stores/conversations/index.svelte.ts:368`) | each workspace's `folders.json` | "recent folders" is derived from all `folders.json` | `workspace.json` | W1 migrates; the desktop "Open Folder" becomes "Open a folder as a project" (W4) |
| D18 | "always allow" grants (`Margin.folderAccess` in `prefs.json`, keyed by opened folder, `STORE/folderguard.py:37`) and attached folders | two lists of "folders this chat may use without asking" | `folders.json` | — | the prefs key | open question Q5 |
| D19 | `claude-run/` | an empty scratch folder at the top (`STORE/providers.py:81`, `STORE/consolidate.py:165`) | — | cache | — | moved to `cache/claude-run/` by the path module |
| D20 | `MIGRATED`, `~/.llama-ui-lab` link, the UI alias list `['.margin', '.llama-ui-lab']` (`UI/stores/agentic/index.svelte.ts:516`) | left from the data-folder rename; 5 `cwd` values still use the old name | `~/.margin` | — | `MIGRATED`; the link and the alias only with the owner's go-ahead (old scripts may use it) | W1 rewrites the `cwd` values (D7) so nothing in the data needs the old name |
| D21 | three search indexes over overlapping text: the FTS in `chats.db` (`STORE/fts.py`), `index/notebook.sqlite`, `index/episodes.sqlite` | different corpora (messages, notebook pages, transcripts); all derived | the text they index | all three | old `notebooks/search.sqlite`, `episodes/search.sqlite` if present (none here) | kept; `index/` gains a workspace column (section 7) |
| D22 | limits and rules defined on both sides | `CHARS_PER_TOKEN` in `STORE/limits.py` and `UI/constants/compaction.constants.ts:10`; folder caps outside `limits.py` (`worknotes.MAX_PROMPT_CHARS`, `workspace.MAX_*`); the job id pattern in `UI/utils/schedule-approve.ts:9` and `chatdirs.JOB_ID` (#102); the guard's allowed list built twice: `chatdirs.allowed_for` and the UI's own list that hard-codes `${root}/chats/${id}` (`UI/stores/agentic/index.svelte.ts:523`) | the store | the UI reads them from the store | the UI copies | W2 (guard list from the store), W3 (limits served by `GET /api/defaults`) |
| D23 | `prefs.json` duplicates | 12 `LlamaUi.*` keys duplicated as `Margin.*` with a `Margin._copiedFromLlamaUi` marker; `LlamaUi.streamResume.<chat>` is per-chat state in global settings; `mode-watcher-*` are written only by `applyTheme` from the `theme` setting | `Margin.*` | `mode-watcher-*` (derived) | every `LlamaUi.*` key | cleanup, after checking each `Margin.*` twin exists |
| D24 | sidebar groups (`groups` table, `groupId` on a conversation) and workspaces | two ways to group chats; 0 groups and 0 grouped chats here | workspaces | — | the `groups` table and its UI | open question Q2 |
| D25 | `history/` folders under two names | `me/history/`, `chats/<c>/history/` (`STORE/memory.py:53`) and `workspaces/<f>/notes/history/` (`STORE/worknotes.py:73`) | one name, `history/`, in every notes folder | — | `notes/history/` | W1 renames; W5 points `snapshot` at `history/` |
| D26 | a run chat in `chats.db` and its run record | the conversation is built once from the record (`STORE/runchat.py`); after a reply they hold different facts | the record (what the run did); the conversation (what was said after) | — | — | kept, not a duplicate of truth |
| D27 | logs at the top and in `logs/` | `store.log` exists in BOTH places (91 B at the top, 46 KB in `logs/`); `desktop.log` (`desktop/main.js:33`), `summary-model.log` (`STORE/server.py:1376`) at the top | `logs/` | — | top-level log files | the path module gives one `logs()`; desktop and `run.sh` follow (W1) |
| D28 | `sandbox/work/` | not a duplicate, but ONE disk shared by every chat that uses the sandbox, so every workspace | — | — | — | open question Q4 (a leak path between workspaces) |

Not memory, left alone: `phoenix/`, `watcher/`, `Margin.app/` (renamed from the old helper app by C-155; the old app is left in place), `connector-permissions.json`, `chats.db-wal/-shm`.

## 4. The proper structure

### 4.1 Target tree

```
~/.margin/
  chats.db                       CANONICAL: conversations (each has workspaceId), messages, compaction nodes
  prefs.json                     settings (Margin.* only)
  connector-permissions.json
  me/                            the PERSON, seen by every workspace
    ME.md                        view (code-made index)
    rules.md  progress.md        the person's own notes (model may edit, as today)
    notes.md  notes.jsonl        approved notes ("Keep for all chats"): store writes only
    history/                     full copies before a cut, Undo copies
    jobs/<job>/                  jobs with no chat and no project (built-in, from a task), same shape as below
  workspaces/
    <ws>/                        "llama-ui-lab", "cs329z", or "c-1a2b3c4d" for an implicit workspace
      workspace.json             store only: id, name, created, project (pressed), colour
      folders.json               store only: attached folders [{path, label, added}]
      WORKSPACE.md               view: what is here, the attached folders, how to open things
      rules.md  progress.md  notes.md      workspace notes (a project only; an implicit workspace has none)
      notes/<label>.md           items about one attached folder; also topic files the model moves finished items into
      history/                   snapshots of the workspace notes (at each compaction, before a cut)
      chats/<chat>/              one folder per chat (folder name = chat id)
        CHAT.md                  view
        rules.md  progress.md  pins.jsonl  pins.older.jsonl  history/
        notebook/  episodes/     views of chats.db, plus the ledger, nodes and tree (memory-v2)
        work/                    the chat's own working folder (default cwd), versions in work/.versions/ (memory-v2 7d)
        jobs/<job>/              job.json (mirror)  rules.md  progress.md  notes.md  notebook/runs.jsonl
          runs/<t>.json          run records (store only)
          runs/<t>/              the folder of a run opened as a chat (sched-<job>-<t>)
      jobs/<job>/                jobs whose chat was deleted while the project lives on
  schedule/                      STORE-OWNED, outside every allowed list: jobs.json, approver.json, tasks.json, updates.json, catchup.json
  index/                         CACHE: notebook.sqlite, episodes.sqlite (rebuilt from the folders)
  cache/                         CACHE: outputs/ (30 days, 500 MB), claude-run/
  trash/<yyyy-mm-dd>/<what>/     deleted chats and workspaces, kept 30 days, then removed
  migrations/workspaces-v1/      plan.json (the last dry run), plan.<id>.json (each applied plan), journal.jsonl, report.md, chats.db.before-<id> and, after a same-id re-apply, the older copies chats.db.before-<id>.1, .2 ... (the migration's own record)
  logs/                          every log file
  sandbox/  phoenix/  watcher/  Margin.app/     services' own state (not memory)
```

An implicit workspace holds only `workspace.json`, `WORKSPACE.md` and `chats/<chat>/`. It has no notes files and no attached folders, so the chat in it loads exactly what a chat loads today.

### 4.2 Names

| Thing | Name | Rule |
|---|---|---|
| implicit workspace | `c-<first 8 hex of the chat id>` (`c-1a2b3c4d`) | made by the store with the chat; a clash adds `-2` |
| project | a readable slug from its name, frozen at creation (`cs329z`, `llama-ui-lab`) | lower case, `[a-z0-9-]{1,40}`, unique (`-2`, `-3` on a clash); renaming a project changes only `name` in `workspace.json`, never the folder, so no path ever changes after creation |
| promotion | an implicit `c-...` folder is renamed to the project's slug once, when it becomes a project | one rename, one database field per chat in it (one chat) |
| reserved | `me`, `index`, `cache`, `trash` are never slugs | `workspaceId: "me"` marks a run chat of a job in `me/jobs/` |
| chat | the chat id (as today); run chat `sched-<job>-<run>`; task chat `task-<id>` | unchanged |
| job | `j-xxxxxxxx` (as today) | unchanged |
| folder label | the folder's own name, `-2` on a clash inside one workspace | names `notes/<label>.md` |

### 4.3 One path module

`STORE/chatdirs.py` stays the ONE place that turns ids into paths, extended (and split so no file passes about 300 lines):

| Module | Holds |
|---|---|
| `chatdirs.py` (`ChatDirs`) | every path: `me`, `workspace(ws)`, `chat(conv)` (looks up the chat's workspace through a bound callable, as #102 binds `parent_of` for jobs), `work(conv)`, `notebook(conv)`, `episodes(conv)`, `job(...)`, `index`, `cache`, `trash`, `logs`, `schedule`, `migrations`; `allowed_for(conv)` (section 6.1). During the change it also knows the old places (as `_place` does for 3a) so a half-migrated folder is still found |
| `workspaces.py` (new) | the workspace records: create implicit, promote, rename, attach and detach a folder, move a chat, delete; reads and writes `workspace.json`, `folders.json` atomically; keeps `WORKSPACE.md` current |
| `workspaces_migrate.py` (new) | the one-time migration (section 9), `python -m chatstore.workspaces_migrate --dry-run / --apply / --rollback / --remove-legacy` |

Every other module stops building its own paths: `worknotes.folder_dir`, `digest`'s pool root (`STORE/server.py:1403`), `providers`' run folder (`:1449`), `ondemand`'s log path (`:1376`), the schedule home. `desktop/main.js` (`desktop.log`) and `run.sh` (`store.log`) write into `logs/`. A test greps `STORE/` for `/ "chats"`, `"notebooks"`, `"episodes"`, `"workspaces"`, `"outputs"` outside `chatdirs.py` and fails on a hit.

### 4.4 Who may write what

| File | The model (file tools) | The store | The person |
|---|---|---|---|
| `me/rules.md`, `me/progress.md` | read and write (as today: the notes tell it to keep them) | full copy before a cut | edits |
| `me/notes.md`, `notes.jsonl` | read only | writes on "Keep for all chats" (memory-v2 6.5) | through the Memory page |
| workspace `rules.md`, `progress.md`, `notes.md`, `notes/**` | read and write, its OWN workspace only | snapshots to `history/` | edits |
| `workspace.json`, `folders.json`, `*.md` views | read the views; never write any | only writer | through the Projects page |
| chat `rules.md`, `progress.md`, `work/**` | read and write, its own chat only | versions in `work/` | edits |
| chat `notes.md` | may append (memory-v2 6.3); imported as events (D9) | renders it | edits (imported) |
| `notebook/**`, `episodes/**`, `history/**` | read only | only writer | reads |
| job folders | as #102's `jobguard.py`: `rules.md`, `progress.md` of a job whose parent is this chat; nothing else | `job.json`, `runs/**`, `notebook/**` | through the Scheduled page |
| attached folders | read and write (they are the person's project) | never writes | owns |
| `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db` | never (blocked, no card, no grant) | only writer | — |

## 5. What a prompt loads

| Who | Loads | Never |
|---|---|---|
| a chat in an implicit workspace | `me/` + this chat's `rules.md`, `progress.md`, `notes.md` (exactly as today) | anything else |
| a chat in a project | `me/` + the workspace's `rules.md`, `progress.md`, `notes.md`, then `notes/<label>.md` of each attached folder (while the budget lasts) + this chat's files + a short description of each attached folder (path, two-level map, its AGENTS/CLAUDE/README, as `STORE/workspace.py` does for one folder today) | another chat, including chats in the same project; another workspace |
| a job run | as #102: the job's folder and its parent chat's `rules.md` and `progress.md`; plus the workspace's `rules.md` and `progress.md` if Q6 says yes | the parent's notes, notebook, episodes; other jobs; other chats |
| a run chat (the person replies to a run) | as #102, plus the workspace's `rules.md` and `progress.md` (Q6) | as above |

**The notes budget** stays 12% of the window (`STORE/limits.py` `NOTES_SHARE`). The split changes:

| Workspace kind | `me/` | workspace (notes + folder notes) | chat | At 32k (about 13,700 characters in all) |
|---|---|---|---|---|
| implicit | 1/3 | none | 2/3 | 4,600 / 0 / 9,200: identical to today |
| project | 1/4 | 1/4 | 1/2 | 3,400 / 3,400 / 6,900 |

A share that is not used passes to the chat. A file over its share is cut with the existing "Tidy it now" message and a full copy in `history/` (as `memory.py` does). The old separate 6,000-character cap for `NOTES.md` goes away: folder notes now count inside the budget. The folder descriptions are not notes; they keep one cap of 9,000 characters for all attached folders together (today the same cap holds one folder), the first-attached folder first and every other folder at least its path line. All these numbers move into `STORE/limits.py`.

**When the text changes.** As today: held per chat, read when the chat opens, at a new chat and at each compaction, so the cached prompt prefix stays the same between requests. Another chat in the same project editing the workspace notes reaches this chat at its next compaction. Moving a chat, or attaching or detaching a folder, refreshes the held text at once: one prompt re-read, and the person caused it.

**What replaces the app-wide folder.** `GET /api/memory?conv=` returns everything a chat needs in one answer: the notes text, the attached folders' descriptions, the folder paths, the allowed list (section 6.1) and the directories. `GET /api/workspace` and the UI's global `folderText`, `folderPath`, `folderNotesDir` (`UI/services/learning-memory.ts:28-30`) are removed; `withLearningNotes` (`UI/services/chat.service.ts:140`) takes the per-chat text.

## 6. Rules

### 6.1 The folder guard (HIGH risk: needs an Opus review)

The store decides; the UI asks. `ChatDirs.allowed_for(conv)` returns, for a chat:

- **private, allowed:** `me/` (minus `me/jobs/` internals, as #102), this chat's own folder (minus job internals, #102's `jobguard.py`), and this workspace's notes: `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` (read only);
- **outside, counted as inside the chat's folder:** every path in this workspace's `folders.json`, and the chat's `work/`;
- **blocked:** everything else under the data folder: other chats in the same workspace, other workspaces, `workspace.json` and `folders.json` (writes), `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db`, and the old folder names by text (as today).

Changes in code: `GuardRoots.inside` takes the attached folders (it is a list already); `check` takes the chat's working folder plus the attached folders instead of one `folder`; the grants (`FolderAccess`) move into `folders.json` (Q5). The UI stops building its own list (D22): `blockedPrivate` (`UI/stores/agentic/index.svelte.ts:509`) uses the list from `GET /api/memory?conv=` and loses the hard-coded `${root}/chats/${id}` and the alias names. Known limit carried over, not fixed here: the shell is scanned, not fenced (C-166, found in the #102 review). The guard slice says so in its PR and does not claim more.

### 6.2 Two workspaces attach the same folder

Allowed. Each workspace keeps its own `notes/<label>.md` about it; nothing is shared between them (there is no per-folder level, by the owner's decision). The attach screen shows one line, "Also attached to Spanish", so the person knows two projects work on it. Both chats may change files in it at the same time, exactly as two chats on one folder can today.

### 6.3 Making, promoting, and the implicit workspace

- A new chat gets a new implicit workspace in the same store call that makes the conversation. The store fills `workspaceId` when the UI sends none, and refuses a `workspaceId` that does not exist.
- An implicit workspace becomes a project when: a folder is attached, a second chat is moved or started in it ("New chat in this project"), or the person presses **Make this a project** and gives a name. The folder is renamed from `c-...` to the slug and the chat's `workspaceId` follows (one journaled step, section 6.4).
- A project stays a project when it later has one chat and no folder (the person made it on purpose).

### 6.4 Moving a chat between workspaces

One store route, `POST /api/workspaces/move {conv, to}`, crash-safe:

1. write an intent line to `migrations/moves.jsonl` (from, to, conv);
2. rename `workspaces/<from>/chats/<conv>` to `workspaces/<to>/chats/<conv>` (one disk: atomic). The chat's `work/`, notes, notebook, episodes and its jobs' folders move with it; a job's folder is found from its parent chat, so no job record changes;
3. set `workspaceId` on the conversation;
4. if the old workspace is implicit and now has no chat, move its folder to `trash/`;
5. mark the intent done.

At start the store finishes any intent that is not done (the folder says where the chat is; the database is brought into line). If the chat's `cwd` was an attached folder that the new workspace does not have, it goes back to the chat's own `work/` and the chat shows one line saying so. The frozen tool list does not change. The held notes are refreshed at once (section 5). Run chats and task chats are not movable by themselves: they follow their job or task.

### 6.5 Deleting (nothing the person can see is lost silently)

| Delete | What happens |
|---|---|
| a chat | the confirmation names what goes (messages, N files in `work/`, its notes) and what stays (its jobs). Jobs move first: to the project's `jobs/<job>/` when the chat is in a project, else to `me/jobs/<job>/` (the 3c rule; `parent` is cleared). Then the chat's folder moves to `trash/<date>/<chat>/`, kept 30 days. The confirmation says the files can be recovered from Margin's trash folder for 30 days. Its implicit workspace goes to `trash/` with it. |
| a project | one question: **"Keep its N chats as separate chats"** (default: each moves to a new implicit workspace) or **"Delete them too"** (each as above). The workspace notes, `folders.json` and `history/` go to `trash/`. Jobs in the project's `jobs/` move to `me/jobs/`. Attached folders are never touched: they belong to the person. |
| a folder from a project | detach only: removed from `folders.json`; its `notes/<label>.md` moves to `history/`; the folder itself is never touched. |

`trash/` is cleaned by the store's existing idle housekeeping after 30 days, and `sourcelog` writes a line for each removal.

### 6.6 Jobs

Unchanged from 3c (#102) except where they live: a chat's jobs are inside its folder, so they move with the chat; a project can hold jobs whose chat was deleted (`workspaces/<ws>/jobs/`); `me/jobs/` keeps jobs with no chat and no project. `schedule/jobs.json` stays the live list, outside the model's reach; approvals are unchanged (a signature over name, instructions, schedule and access; a job's workspace is not in it and a move does not void it, because notes never widen access, #102). `ChatDirs.job_roots()` adds `workspaces/*/chats/*/jobs` and `workspaces/*/jobs`, and the rebuild scans them.

### 6.7 Search and indexes

| Search | Today | Target |
|---|---|---|
| `search_chats` (the model) | every other chat (`STORE/fts_chats.py`, `convs` filter exists) | the other chats of THIS workspace by default (Q3); the person's Search page still searches everything |
| `notebook_search` | this chat, with its episodes | unchanged |
| `index/*.sqlite` | keyed by chat | unchanged keys; rebuilt from the folders after the migration (they read the new paths through `ChatDirs`) |
| `chats.db` queries | `FIELDS` per table (`STORE/db.py:20`) | `workspaceId` added to the indexed conversation fields, so "chats of a workspace" is one indexed query |

### 6.8 The conversation record

| Field | Rule |
|---|---|
| `workspaceId` | NEW, non-null, set by the store at creation; an existing workspace id, or `me` for a run chat of a job in `me/jobs/` |
| `cwd` | empty means the chat's own `work/`. Otherwise one of the workspace's attached folders. A path inside the data folder is refused (D7). `/cwd <path>` to a folder that is not attached asks "Attach this folder to the project?" |
| `groupId` | removed if Q2 says yes (groups become projects) |

## 7. The UI

One decision per screen; a row is a title, one short line and at most one status; no row expands in place (`AGENTS.md` section 4). Projects get Margin's own colours (never amber, gold or red) AND a shape: a rounded-square tile with the project's initial, the same tile everywhere a project is named. An implicit workspace shows nothing extra: it looks like today's chat.

| Screen | What it asks or shows |
|---|---|
| **Projects** `/projects` (like Scheduled) | one row per project: tile, name, "4 chats · 2 folders", one status only when something is wrong (red dot "Folder missing", from `folderstate.py`). Empty: "No projects yet". Shortcut `go-projects` (Cmd+8: Memory holds Cmd+7) in the one registry, with a handler and a sidebar row |
| **Project** `/projects/[id]` (like a Scheduled job page) | tabs: Chats (rows open the chat), Files (the files of its chats: attached to messages and made in work folders; rows open the chat), Folders (rows; "Attach a folder"), Notes (one row per notes file; opens the Memory page section for it, the one editor), Jobs (rows open the Scheduled job) |
| **Attach a folder** | the folder picker, then one screen: "Attach CS329Z to this project? Every chat in it can read and change files in this folder." [Attach]. One line "Also attached to Spanish" when true |
| **Make this a project** (chat menu) | one screen: "Name this project" [Create]. Then the chat shows the tile in its header |
| **Move to project** (chat menu) | a list: projects (tile, name, one line), then "New project". Picking one moves the chat. A run chat or task chat has no such item |
| **Delete a project** | the one question in section 6.5 |
| **Sidebar** | a Projects section above Recents: up to 5 projects (newest activity), each row opens the project page, "All projects" opens `/projects`. Recents lists every chat, a project chat with its tile before the title |
| **Home** | a "Projects" row group (up to 3), rows open the project page |
| **Desktop menu** | "Open Folder…" becomes "Open a folder as a project…": attaches to a new project named after the folder, or to an existing one (one choice) |

Skeletons through `Loadable`, solid floating surfaces, Back always works, failures say what failed with a way forward. e2e in the real Electron app at 1440 and 390, no horizontal overflow, tap targets at least 44 px at 390.

## 8. What changes in memory-v2

| memory-v2 part | Change |
|---|---|
| 3.1 tree, rules "load by chat" and "file tools reach `me/` and this chat" | replaced by sections 4 and 5 here: `me/` + this workspace's notes + this chat; the guard list in 6.1. memory-v2 3.1 now points here |
| 3.2, 3.3, 3c (#102) | jobs as 6.6. If #102 merges first, W1's migration moves its job folders with their chats and W6 adds the project `jobs/` level; if W1 lands first, #102 rebases on `ChatDirs.chat()` (no code change in `jobfolders.py`: it already asks `ChatDirs`) |
| slice 4 (tree, nodes, manifest) | every path through `ChatDirs` (no `chats/<chat>` text anywhere); the manifest's `<dir>` comes from `episodesDir` as today; nothing else changes |
| slice 5 (Memory page) | **built 2026-12-09 without the Projects section** (`memory-v2.md` 10.1; paths come from `ChatDirs`, so W1 changes no UI; the Projects rows and `/memory/project/[id]` arrive with W4). Plan: written against workspaces: **About you** (`me/`), then **Projects** (each project's notes, then its chats), then **Chats** not in a project. It is the ONE place notes are edited; the Project page's Notes tab links to it. Routes `/memory`, `/memory/project/[id]`, `/memory/chat/[id]`, `/memory/chat/[id]/node/[nid]` |
| slice 6 (live notes v1, now pins P4) | `scope` is `chat`, `workspace` or `me`; observers write only `chat` pins; the store writes `pins.jsonl` only (the model's file tools are refused on it) |
| slice 7 (promotion) | a ladder: **Keep for this project** (chat to workspace `notes.md`, only in a project) and **Keep for all chats** (to `me/notes.md`). Nothing moves up without a press |
| slice 7b (chip) | unchanged: it is about the person, so it writes `me/` |
| slice 7c (consolidation, built) | reads active chats' `notes.md` and `progress.md` across workspaces, ONE WRITER CALL PER SCOPE (the loose chats together, each project alone: two workspaces are never in one prompt), and writes only person-level lines into `me/notes.md`, with Undo. This is the one sanctioned path from one workspace to every other, and only for facts about the person; the leak eval (W3) counts `me/` as shared by definition |
| slice 7d (versions) | unchanged, under the chat's `work/` wherever its folder is |
| slices 8, 9 | unchanged |
| section 12 (eval) | adds arm W (section 10, W3) |
| pictures | `docs/images/mem-04-folders`, `mem-05-notes-budget` (drawn by `docs/images/src/diagrams_memory.py`), `security-01-trust-boundaries`, and the hand-made `memory-v2-architecture.svg` must be redrawn by the slice that changes what they show (W1, W2, W3). C-165 moves the diagram sources to editable OpenPencil files; whichever source is current then is the one updated. This PR does not redraw them. |

## 9. The one-time migration

### 9.1 Shape

`python -m chatstore.workspaces_migrate` (also offered by the store at start: it shows "Margin needs to reorganise its folders. Review" and does nothing until the person agrees). It holds the store lock (`instance.py`), so the live store and the migration never run together.

| Mode | Does |
|---|---|
| `--dry-run` (default) | reads only. Writes `migrations/workspaces-v1/plan.json` and `report.md`: every planned rename, every database field change, every conflict, every legacy item, counts. Changes no file and no row (the test hashes the whole tree before and after) |
| `--apply` | first copies `chats.db` with SQLite's backup API to `migrations/workspaces-v1/chats.db.before-<plan id>` (an older copy under that name is first moved to the lowest free `.1`, `.2`, ...; never overwritten or deleted, a full copy each; a copy that already equals the database is left alone), then runs the plan (saved as `plan.<id>.json`) step by step; each step is an intent line in `journal.jsonl`, then the action, then a done line with the hashes |
| `--rollback` | before legacy removal only: replays the journal backwards (renames back, database fields back to the old values recorded in the journal). Never restores `chats.db.before` wholesale, so chats made since are kept |
| `--remove-legacy --backup <file>` | a separate, explicit step (9.6) |

### 9.2 Steps of `--apply`

1. **Finish 3a** for every chat: `notebooks/<chat>` and `episodes/<chat>` into the chat folder (rename), even chats never opened since the update. A target that exists stops that item; it is listed, never merged.
2. **Finish 3c** if #102 has merged: its own migration (copy, SHA-256 check, remove old files, link).
3. **Decide the workspaces** (from the dry-run plan): each distinct outside `cwd` folder becomes a project named after the folder, with the folder attached and every chat that uses it; each sidebar group becomes a project (Q2); each `workspaces/<f>-<hash>/` becomes the project of its folder, or a new project with that folder attached and no chats when no chat uses it; every other chat gets an implicit workspace. Run chats follow their job's chat; run chats of a `me/jobs/` job get `workspaceId: "me"`.
4. **Move the chat folders**: `chats/<chat>` to `workspaces/<ws>/chats/<chat>` (rename; empty folders included, so the old place is empty). A relative link is left at `chats/<chat>` for one release.
5. **Move the folder notes**: `NOTES.md` to `notes.md`, `notes/history/*` to `history/`, topic files to `notes/`, a non-empty `work/` to `notes/old-work/`.
6. **Write** `workspace.json`, `folders.json` (from the outside folders and the grants, Q5), `WORKSPACE.md`.
7. **Database**, one transaction: set `workspaceId` on every conversation; set data-folder `cwd` values to empty (old values in the journal).
8. **Verify**: every file hashed in the dry run is at its new path with the same SHA-256; every conversation has a `workspaceId` whose folder exists; every workspace folder has a `workspace.json`; no file was overwritten; the indexes are rebuilt. `report.md` gets the result.

Crash-safe: every step is a rename or a single transaction, recorded before and after. Running `--apply` again finishes from the first step not marked done; a step half-done (intent without done) is checked on disk (is the folder at the old or the new place?) and completed or reported. Nothing is ever overwritten; nothing is deleted by `--apply`.

### 9.3 What the dry run should show on this Mac

From the listing (the real dry run prints the exact table; W1's definition of done includes pasting it): a project **cs329z** (the CS329Z folder attached, 2 chats); a project **llama-ui-lab** (`~/Documents/Github/llama-ui-lab` attached, 0 chats, its `NOTES.md` kept as `notes.md`, 1 history snapshot); 13 run chats placed under their jobs (both jobs have a `parent`); every other conversation in its own implicit workspace; 4 notebook and 2 episodes folders moved; 6 `cwd` values cleared; 28 empty orphan chat folders and 1 orphan notebook and episodes folder listed as legacy. If a chat's job parent was never found, that run chat is listed, not guessed.

### 9.4 Rollback

Before legacy removal: `--rollback`. After it: restore from the backup file given to `--remove-legacy`, which is a full archive of the data folder taken at that moment (the store stopped).

### 9.5 Compatibility for one release

Links at `chats/<chat>`, `notebooks/<chat>`, `episodes/<chat>`, `schedule/runs/<job>`; the guard refuses those names by text, as 3a does; `ChatDirs` reads an unmoved place where it is.

### 9.6 Removing the legacy copies (separate, owner's go-ahead, backup first)

`--remove-legacy --backup <file>` refuses to run unless the apply verified clean, the backup file exists and opens, and the person confirmed in the app ("Remove the old folders? A backup is at …"). It removes: the compatibility links; `notebooks/`, `episodes/`, the old `chats/` (only links and empty folders left); `memory/` (Q1); `workspaces/<f>-<hash>/` leftovers; `schedule-backups/`; `schedule/runs/` links; `approver.json.bak-pre-margin-key` (after a check that every approved job still verifies); `outputs/` and `claude-run/` (already moved to `cache/`); top-level log files (moved into `logs/` first); `MIGRATED`; every `LlamaUi.*` settings key whose `Margin.*` twin exists; the old `search.sqlite` files. It leaves `~/.llama-ui-lab` unless the owner says so. Each removal is a `sourcelog` line and a line in `report.md`.

**Built as W7 (C-241), not yet run on real data.** `python -m chatstore.workspaces_migrate --data-dir <dir> --remove-legacy --backup <archive> --confirm <plan id> [--dry-run]`. It refuses unless: the journal's last `finish` says ok and nothing was rolled back; the backup is OUTSIDE the data folder, reads end to end as tar or zip, and holds every file now in the data folder at the same size (the store stopped); `migrations/workspaces-v1/remove-legacy.confirmed.json` names this plan and this backup; and the store lock is free. Only links and empty folders are removed from `chats/`, `notebooks/`, `episodes/` and the leftover `workspaces/` folders (a folder with a real file stays and is named); `memory/` loses its links (never followed), `MOVED.txt` and files byte-equal to `me/`; `outputs/` and `claude-run/` are renamed into `cache/` or removed only when byte-equal there; top-level `*.log` files are moved into `logs/`; `approver.json.bak-pre-margin-key` goes only when every approved job still verifies against the current key. Journal: `legacy.jsonl` (intent, then done, per step); a rerun finishes what is left. **Review fixes (PR 185):** a `LlamaUi.*` key goes only when its value equals its `Margin.*` twin (equal as canonical JSON text, so `true` and `1` differ); a differing one stays and is named (`toolsources/mcp.py` still reads the MCP server list from `LlamaUi.config`). A file is "a second copy" only if it is a different file (realpaths differ, so a link back to the same file never counts). Only the top-level `memory/MOVED.txt` goes. An unreadable folder, or a file whose size or time differs from the archive, refuses. The confirmation and the journal pin the archive by path, size and SHA-256 (a replaced archive is re-checked in full). `prefs.json` is rewritten 0600 and atomically, after a 0600 copy `prefs.json.before-legacy`. `schedule/runs/` keeps its folder; only the links go. `--dry-run` without `--remove-legacy` is refused. **Second review:** the full backup check is skipped ONLY to finish a run that was killed (the journal's last `begin` has no `finish`, naming this very archive by SHA-256), and even then every file the remaining steps will remove or move must be in the archive as the same kind, size and time; a finished run that finds something new refuses until the backup is made again. A link or hard-link entry only counts as a backup when its kind matches the disk (a hard link's target must be in the archive at the right size). "The same file" is decided by device and inode (`os.path.samefile`). `true` and `1` are different settings. Known limit: a same-size edit that keeps its modification time cannot be told from the archived file without hashing every file.

**What is deleted with the archive as the only copy** (nothing else in the data folder keeps these): `schedule-backups/` (the by-hand `jobs.json.pre-backfill`), `MIGRATED` (a note), `schedule/approver.json.bak-pre-margin-key` (only when every approved job still verifies), the old `notebooks/search.sqlite` and `episodes/search.sqlite` (derived indexes), and the `LlamaUi.*` settings whose twin holds the same value. Keep the backup until you are sure. **The global `workspace.json` is NOT removed** (the store's `--workspace-file` default and the desktop menu still read and write it), so 9.6's mention of it no longer applies.

The in-app confirmation screen and its route are NOT built: `record_confirmation()` in `workspaces_legacy_checks.py` is what that route will call.

## 10. Slices

Each slice is one PR from `main`, RED test first, numbers in the PR, stale copies fixed in the same PR (`AGENTS.md` section 8), "Same pattern elsewhere" filled. At most 2 builders at once, one for a HIGH slice. Test data is shaped like the real tree in section 2 (same folder names and shapes, invented contents), in throwaway folders; never `~/.margin`, never 8123 or 8124.

| # | Slice | Touches | RED test first | Definition of done (measurable) |
|---|---|---|---|---|
| W0 | **This plan** | docs | — | merged after the owner's answers |
| W1 | **Data model, paths, migration** (HIGH: migration; Opus review; built, section 14) | `STORE/chatdirs.py`, new `workspaces.py`, `workspaces_migrate.py`, `STORE/db.py` (`workspaceId` field, refuse data-folder `cwd`), the conversation-create path, the path users listed in 4.3, `desktop/main.js` and `run.sh` log paths | on a fixture shaped like section 2: dry run changes nothing (tree hash equal); apply moves every file with equal SHA-256; a crash injected after each journal line, then a rerun, ends in the same tree; a target in the way is reported and nothing is overwritten; the CS329Z-like folder gives one project with 2 chats; the folder-notes fixture becomes `llama-ui-lab` with `notes.md` byte-equal to `NOTES.md`; run chats follow their job; rollback restores the tree hash; a conversation created with no `workspaceId` gets an implicit one; the path grep test fails on a planted `/ "chats"` | 100% of files hash-equal after apply on a copy of the real data folder (copied with the store stopped); 0 conversations without `workspaceId`; the crash test passes at every step (N of N); the dry-run report on that copy pasted in the PR and read by the owner before the live apply; `ARCHITECTURE-MEMORY.md` section D and `mem-04-folders` updated |
| W2 | **Folder guard** (HIGH: Opus review) | `STORE/folderguard.py`, `chatdirs.allowed_for`, `jobguard.py` (#102), `STORE/server.py` guard route, `UI/stores/agentic/index.svelte.ts` (`blockedPrivate` uses the store's list), `UI/utils/folder-scope.ts`, grants into `folders.json` | refuses: another chat's folder in the same workspace, another workspace's notes, a write to `workspace.json` or `folders.json`, `schedule/`, `trash/`, the old names by text; allows: `me/`, own chat, own workspace notes, every attached folder, `work/`; the UI test fails if a data-folder path is built in the UI | the guard's table above holds in 100% of a vector file (at least 40 cases, both answers); the UI has 0 hard-coded data-folder paths (grep test); `docs/SECURITY.md` and `security-01-trust-boundaries` updated; the shell limit (C-166) stated, not claimed fixed |
| W3 | **Loader, prompt, eval arm "no leak between workspaces"** | `STORE/memory.py` (three scopes, the split), `STORE/limits.py` (split, folder caps, served by `GET /api/defaults`), `STORE/workspace.py` (several folders), `GET /api/memory?conv=` (folders, allowed list), remove `GET /api/workspace`, `UI/services/learning-memory.ts` (no global folder), `UI/services/chat.service.ts`, `search_chats` scope, `store/tests/memory_eval.py` arm W | a request built for a chat in workspace A contains 0 bytes of workspace B's notes, of B's chats, or of another chat in A (byte check on the built request); an implicit-workspace chat's request is byte-identical to today's for the same files; the split cuts at the right characters; `search_chats` from A returns 0 hits from B | **arm W, real model, 3 seeds:** two projects with planted, conflicting facts and levels: 0 other-workspace bytes in 100% of requests; asked about the other project's fact, the model says it does not have it in at least 9 of 10 runs per seed (W0, today's code, is expected to leak through the app-wide folder notes, and is reported); level kept per project (memory-v2 12.1 metric) within 1.5 grades; `mem-05-notes-budget` updated |
| W4 | **UI: projects** | `UI/routes/projects/*`, sidebar, Home, chat menu (Make this a project, Move to project), attach flow, delete flow, shortcut registry, desktop menu, groups removal (Q2) | vitest: a workspace's visibility from its facts (folder, 2 chats, pressed); the shortcut test with `go-projects`; e2e: make a project, attach a folder, move a chat, delete a project keeping its chats | e2e at 1440 and 390 in the real Electron app: each flow completes; no horizontal overflow; 44 px targets at 390; skeleton and floating-surface guards green; README screenshots rerun |
| W5 | **Notes follow-ups** | `STORE/worknotes.py` retired into workspace notes (template, `notes/<label>.md`, snapshots into `history/` at compaction), "Keep for this project" with memory-v2 slices 6 and 7, notebook rebuild from `chats.db` (D11) | snapshot lands in `history/`; no code path writes `NOTES.md`; a deleted notebook log is rebuilt with every message (count equal to `chats.db`) | `docs/UI-CHANGES.md` and `docs/DESKTOP.md` folder-notes text updated |
| W6 | **Jobs follow-ups** | chat delete moves jobs to the project's `jobs/` or `me/jobs/`; project delete; job runs read workspace `rules.md`, `progress.md` (Q6); the memory connector's notes into the job folder (D15); Scheduled page "From <project> › <chat>" | deleting a chat in a project keeps its job running from `workspaces/<ws>/jobs/`; deleting the project moves it to `me/jobs/`; the scheduler still runs it (byte check of the run prompt) | a real two-run sequence after a delete still resumes from the job notebook |
| W7 | **Legacy removal** (owner's go-ahead) | `workspaces_migrate.py --remove-legacy` | refuses without a verified apply, a readable backup and the in-app confirmation; removes exactly the list in 9.6 and nothing else (fixture tree diff) | run on the live Mac by the owner's choice; report pasted |

Order: W1, then W2 (both HIGH, one builder each, one after the other), then W3 and W4 (two builders), then W5 and W6, W7 last. Memory-v2 slices 4 and later are built against W1's paths; slice 5 waits for W4 (it shares the project list).

## 11. Risks

| Risk | Likelihood | Effect | Answer |
|---|---|---|---|
| The migration renames a folder the live store is writing | low | a half-written file in the wrong place | the store lock; the migration runs only while the store is stopped or before it serves |
| A half-done migration | low | a chat looks empty | journal, resume on rerun, `ChatDirs` reads either place, links left |
| `cwd` values in old chats break | certain without care | a chat's tools start in the wrong folder | W1 clears data-folder `cwd` values (6 here) so they resolve through `ChatDirs` |
| Notes budget smaller for projects (3,400 characters for the workspace at 32k, against the old 6,000 for `NOTES.md` alone) | medium | long folder notes are cut | the cut keeps a full copy and tells the model to tidy; `llama-ui-lab`'s notes are 251 bytes; W3 measures |
| The guard misses a path into another workspace | medium | a leak between projects | W2 vector file, Opus review, the eval's byte check; the shell remains unfenced (C-166), stated |
| `search_chats`, the sandbox disk or consolidation carry facts across workspaces | medium | a leak the person did not expect | Q3, Q4; consolidation only into `me/`, with Undo |
| #102 and W1 both move job folders | medium | conflicting moves | whichever lands second rebases; both go through `ChatDirs` and neither overwrites |
| Many implicit workspace folders | certain | more folders on disk (one per chat) | each is one small folder; nothing is shown for them |
| Moving a chat breaks the server cache | certain, once | one prompt re-read | only on a move or attach the person chose |
| Old scripts use `~/.llama-ui-lab` | low | a script breaks | the link stays until the owner says |

## 12. Open questions (each with a recommendation and a cheaper default)

**Owner answers (2026-12-09).** Q1: `me/` is the one. Q2: merge groups into projects. Q3: `search_chats` searches only its own project's chats. Q4: yes, one sandbox disk per project (disk space, not RAM: one container, a different folder mounted per project). **Q5: attaching a folder and allowing it are two separate things.** Attaching makes it a working folder of the project and gives no access by itself. Access has three levels: *ask each time* (default), *allow once* (this chat or run only; does NOT attach), *always allow for this project* (attaches the folder and remembers the grant). The project's Folders list lets the person change a folder's level or attach one by hand; removing a folder revokes its grant. Scheduled jobs get only folders set to *always allow*, never a one-time grant. This replaces the Q5 recommendation below (D18, section 6.1 and the migration step that turns old grants into attached folders follow it: old "always allow" grants become attached folders at level *always*). **Q6: yes.** A job run (and a run chat) reads its project's `rules.md` and `progress.md` and `me/`. **Permission rule (owner, 2026-12-09):** the model reads the global notes (`me/`) and its own project's notes with no permission prompt. Permission is asked only for (1) attached folders and files outside the data folder and (2) running external commands. Nothing in this plan adds a prompt for reading `me/` or the project's own notes.

| # | Question | Recommendation | Cheaper default |
|---|---|---|---|
| Q1 | Your global notes: since 3a the app reads `me/rules.md` and `me/progress.md`, but `~/.margin/memory/` still links to `CS329Z/notes/*.md`, which you may still edit. Which is the one you edit? | `me/` is the one. The cleanup removes the `memory/` links; Margin never writes into the CS329Z repo. If you want the notes in git, a later "export my notes" button copies `me/` out | the same, and Margin tells you once on the Memory page that the CS329Z files are no longer read |
| Q2 | Sidebar groups and projects both group chats. Merge them? | yes: each group becomes a project (none exist on this Mac), the groups UI is removed in W4 | keep groups as they are and add projects beside them (two ways to group chats remain) |
| Q3 | `search_chats`: may the model search chats in other projects? | only the chats of its own workspace; your Search page still searches everything | the same |
| Q4 | The sandbox machine has one disk (`sandbox/work`) for every chat. Isolate it per project? | yes: each workspace gets `sandbox/work/<ws>/`, mounted as `/work` when that workspace's chat uses the sandbox (the machine restarts on a switch, a few seconds) | keep one shared disk, say so in the sandbox's tool text, and leave the sandbox out of the leak eval |
| Q5 | "Always allow this folder" on a guard card: keep it as a separate list, or make it attach the folder to the project? | attach (it asks once: "Attach this folder to the project?", which makes an implicit chat a project); the old grants become attached folders in the migration | keep a separate "allowed without asking" list, but move it into `folders.json` so it is still one file per workspace |
| Q6 | Should a scheduled job's runs also read its project's `rules.md` and `progress.md` (and `me/`, which #102 left open)? | the project's two files yes, like its parent chat's; `me/` yes too (a Spanish reminder should know the person) | the project's two files only, `me/` stays as #102 decides |

## 13. Stale copies updated in this PR

Searched for `workspaces/<folder>-<hash>`, "UNCHANGED", "unchanged", "exactly two", "me/ and the current chat", "Load by chat", "folder notes" in `docs/`, `AGENTS.md`, the README and the code comments. Fixed in this PR (docs only, each with a pointer here):

- `docs/plans/memory-v2.md` 3.1: the tree's `workspaces/<folder>-<hash>/ UNCHANGED` line and the two rules "Load by chat" and "file tools reach only `me/` and the current chat's folder";
- `docs/plans/memory-v2.md` 6.1: the table row "one opened project folder: unchanged";
- `docs/plans/memory-v2.md` 8.1: "The folder guard allows … exactly two places";
- `docs/plans/memory-v2.md` 13: a note that slices 4 to 9 are built against this plan;
- `docs/ARCHITECTURE-MEMORY.md`: the "Folder working notes" row, the folder notes line in the current picture, and the section 4 heading (pointer to the target here);
- `docs/README.md`: link to this plan.

Found and left to the slice that changes the code (it is code, and this PR changes no code): `STORE/digest.py` docstring says copies live in `<episodes>/<chat>/outputs` (they live in `chats/<chat>/episodes/outputs`) (W1, done: section 14); `STORE/worknotes.py`, `STORE/workspace.py`, `docs/DESKTOP.md`, `docs/UI-CHANGES.md:211`, `docs/SECURITY.md:24` describe the app-wide folder and `NOTES.md` (W3, W5); `UI/services/chat-folder.ts` header (W1); the pictures listed in section 8 (W1 to W3).

## 14. Slice W1: what was built (2026-12-09)

Built on `feat/workspaces-w1`. Tests: `store/tests/test_workspaces.py`, `test_workspaces_migrate.py`, `test_paths_one_place.py` (fixture `ws_fixture.py`, shaped like section 2, in throwaway folders).

**Built.** `ChatDirs` names every path (`workspaces`, `cache`, `trash`, `logs`, `schedule`, `migrations`, `outputs()`, `claude_run()`, `chat_in(ws, chat)`) and finds a chat through its conversation's `workspaceId` (`bind_workspaces`), falling back to the old `chats/<chat>/` until a chat is moved; a link left at an old path is never mistaken for a folder in use. `workspaces.py` holds the records (`workspace.json`, `folders.json`, `WORKSPACE.md`), the slug rules (4.2) and `ConversationRules`, which `Store` runs on every conversation it writes (`Store.bind_rules`): a NEW conversation gets a workspace (the one it names, which must exist; an implicit `c-<8 hex>`; a run chat takes its job's chat's, or `me`), a stored one keeps its own, and a `cwd` inside the data folder is never stored. `workspaceId` is an indexed conversation field. `worknotes.py` follows the workspace that has the folder attached (`notes.md`, `history/`) and the guard is given only the notes files of it, never the chats beside them. `workspaces_plan.py` and `workspaces_migrate.py` are the migration (section 9). `desktop.log` and `summary-model.log` are written into `logs/`. The UI's own pre-check of private paths also accepts the chat folder the store reports (one line in `blockedPrivate`), because a new chat's folder is no longer at `<data>/chats/<chat>`.

**How the owner runs the migration.** Never automatic: nothing in the store or the app starts it.

0. **Quit Margin and the store first.** The plan id hashes the live files (the database and every chat's files), so a running Margin changes the data between the dry run and the apply and the id stops matching.
1. `python -m chatstore.workspaces_migrate --data-dir ~/.margin` is a dry run (there is no default folder). It changes nothing outside `migrations/workspaces-v1/` and prints a plan id. Read `migrations/workspaces-v1/report.md`. It lists counts and names, never file contents. Pass `--folder PATH` for a folder whose old folder notes it could not match.
2. Keep Margin and the store stopped (apply refuses while the store's lock is held, and the store refuses to start while an apply is half done).
3. `python -m chatstore.workspaces_migrate --data-dir ~/.margin --apply --confirm <plan id>`. The id is tied to the data: if anything changed since the dry run the apply refuses and the dry run is read again. It copies `chats.db` to `migrations/workspaces-v1/chats.db.before-<plan id>`, saves the plan as `plan.<id>.json`, journals every step before and after, moves by rename only, and checks every file's SHA-256 at its new place.
4. If it was interrupted, run `--apply` again (no id needed): it finishes from the journal. To undo: `--rollback` (it undoes the apply the journal names, and refuses if the saved plan is not the one that was applied; run it again to undo an earlier apply; renames back, removes the links and files it made, puts back only the fields it changed; chats made since are kept).

**Differences from the plan, and why.**
- A `cwd` inside the data folder is dropped on write (the field is left out), not answered with an error: the page still sets the chat's own folder as `cwd` after it makes a chat (`conversations/index.svelte.ts`), so refusing would stop new chats from saving until W3 changes the page. The stored result is the plan's rule (empty means the chat's own `work/`).
- `--apply` needs `--confirm <plan id>`. The plan asks only for an "explicit trigger"; the id makes the apply run on exactly the data the person read.
- The migration does not call the 3c job migration (`jobfolders.migrate`): the store runs it at every start, and a job folder moves with its chat. It also moves `outputs/` and `claude-run/` into `cache/` (a link is left) and does not touch `memory/`, the top-level log files, `workspace.json`, `prefs.json`: those are W7.
- A conversation saved before this change keeps having no `workspaceId` until the migration places it (it may belong to a project); a chat made after it is placed at once.
- The old folder notes are matched to a folder by name and hash among: the chats' outside folders, `workspace.json`'s recent folders, folders with saved permissions, and `--folder`. Notes that match none stay where they are and are listed.
- Folders attached from a chat's `cwd` or a saved permission get `access: "always"` (what they were allowed before), so nothing the person could do stops working; Q5's "ask each time" default applies to folders attached later (W2/W4).

**Review fixes (PR #128, Opus review).** Rollback follows the plan named on the journal's begin line (`plan.<id>.json`, checked to hash to that id), so a later dry run or a second apply cannot make it undo nothing; each finished apply's journal is set aside and `--rollback` walks back one apply at a time. The backup is `chats.db.before-<plan id>` and is made again if the crash came between its intent and done lines (an older copy under that name goes to the lowest free `.1`, `.2`, ... first, never overwritten; one that already equals the database is left alone; a resume remakes the backup the same way). Each moved-aside copy is a full copy of the database and stays until a person removes it. A rollback moves a chat folder that came into a workspace after the apply back to `chats/<chat>` and reports every folder it made that is still not empty. Names that differ only in case count as taken (case-insensitive disks), and a rename the disk refuses is a conflict. The store refuses to start (exit 0, a message) while a migration has a begin line and no finish. An imported chat's unknown `workspaceId` is dropped (it gets its own workspace). One writer lock covers every conversation write, and a failed write leaves no workspace. `me` and the other reserved ids are never a workspace folder. Op ids are `o0001...` within one journal and are NOT prefixed with the plan id: each apply has its own journal, and the plan id on its begin line is what ties them.

**Second review fixes.** A rollback writes a `rollback-begin` journal line before its first undo, and the store will not start (nor a dry run run) while one has no `rolledback` line, so a rollback that crashed midway cannot leave the store running on half-moved folders. If `plan.<id>.json` of a half-done apply or rollback is lost, every command refuses; **`--abandon`** is the way out: `python -m chatstore.workspaces_migrate --data-dir ~/.margin --abandon` sets the journal aside as `journal.abandoned-N.jsonl`, keeps `chats.db.before-<id>` and every file where it is (nothing is moved back), prints what it did, and lets the store start and a new dry run run. The store's refusal message names `--abandon`. A write that would land on a file whose name differs only in case (`workspace.md` vs `WORKSPACE.md`) is a conflict, never an overwrite. Implicit workspaces a failed write made are tracked per thread, so another thread's write or delete cannot make a failing write lose track of them. A stored `workspaceId` that is reserved (`index`) or not a slug counts as "no such workspace" in the planner and the check.

**Difference (sidebar groups).** Q2's "a sidebar group becomes a project" is NOT in W1. The planner only lists the chats that are in a sidebar group in the report's Notes (each chat is placed by its folder as before). The `cwd` drop is logged (source `workspaces`, event `conversation.cwd_dropped`).

**Not done in W1 (later slices).** The store's start-up offer to run the review (W4), moving a chat between workspaces and deleting to `trash/` (W4, W6), `--remove-legacy` (W7), forcing the search indexes to rebuild (they rebuild when a chat is next read), the guard's new allowed list and `folders.json` grants (done in W2, section 15), and redrawing `mem-04-folders` (the OpenPencil source is edited in the app; `ARCHITECTURE-MEMORY.md` says the picture shows the earlier layout).

## 15. Slice W2: what was built (2026-12-09)

Built on `feat/workspaces-w2`. Tests: `store/tests/test_folderguard_vectors.py` (the vector file `store/tests/vectors/folderguard.json`: 116 cases, `allow`, `ask` and `blocked`, run through the real HTTP route over a throwaway world in `wsguard_world.py`), `test_folderguard_workspaces.py`; page: `ui/apps/chat/tests/unit/no-data-folder-paths.test.ts`, `folder-scope.test.ts`, `folder-guard.test.ts`, `learning-memory-per-chat.test.ts`.

**Built.**
- `ChatDirs.workspace_of(conv)` and `allowed_for(conv)`: `me/`, the chat's folder, and the chat's workspace's `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/`, `WORKSPACE.md`. A chat with no workspace gets the old two places.
- `guardscope.py` (new): the one place the allowed list is made. Each chat or workspace path is kept only if it is straight (no link on the way, none at its end), so a chat folder that is a link to another chat is not "its own". It also lists the attached folders at `always` (never the disk, never anything in the data folder, never one that is gone) and the data folder's other names.
- `jobguard.py`: its rules (episodes, a job's files, the pin files) are now judged in BOTH layouts, `workspaces/<ws>/chats/<chat>/` and the old `chats/<chat>/`. **Before this change they were not judged for a chat folder in a workspace** (the zone test looked only under `chats/`), so a write to `episodes/node-NN.md`, `jobs/<job>/job.json` or `pins.jsonl` of a chat that had been moved was not refused. New: writes inside a workspace folder are refused except `rules.md`, `progress.md`, `notes.md` and `notes/**` (so `history/`, `WORKSPACE.md`, `workspace.json`, `folders.json` are the store's); a regular file with a second hard link is refused a write anywhere in the data folder (a read is not: the pin files may be read and only the shell makes a hard link).
- `folderguard.py`: the old names (`notebooks/`, `episodes/`, `memory/`) are refused by their text read before any link is followed, in any case or Unicode spelling, through any name of the data folder, relative paths too (`through_legacy`; before, only an absolute path spelled in the exact case was checked).
- Grants: `Workspaces.attach(ws, folder, access)` writes `folders.json` (whole-file write, one writer at a time). `POST /api/folderguard/allow` takes `convId` and attaches the folder at `always` to that chat's workspace; the old per-folder list in the settings is used only for a chat that has no workspace. Q5: a folder attached at `ask` is a working folder and asks; "allow once" is the page's own memory for one chat or run and is never stored, so a scheduled job uses only `always` folders. The shell never uses a grant.
- `GET /api/memory?conv=` returns `allowed` and `aliases`; the page's pre-check (`blockedPrivate`) uses them and builds no data-folder path. The page test fails on any such path in `src/`.
- The opened folder's old app-wide notes (`workspaces/<f>-<hash>/`) are allowed only for a chat that has no workspace yet; a chat in a workspace gets its own workspace's notes and nothing else.

**Decisions where the plan was open.** `workspace.json` and `folders.json` are blocked for reading too (the model reads the `WORKSPACE.md` view); workspace `history/` is read only (4.4); a folder at `ask` asks (Q5 over 6.1's "counted as inside"); the shell never uses a grant (the older rule, kept).

**Not done.** The shell is still unfenced (C-166): it can read another chat's folder and write `folders.json`; `docs/SECURITY.md` says so. `me/history/` and `me/notes.md` are still writable by the model's file tools (4.4 says store only: a separate change). Redrawing `security-01-trust-boundaries` needs the OpenPencil app; nothing in it is false now (it says `~/.margin` is never allowed and names the shell limit). The UI that lets a person change a folder's level or detach it, and the rename of an implicit workspace when a folder is attached, are W4.

**Review fixes (Opus review of #136).** `me/jobſ/` (long s) no longer bypasses the `me/jobs/` rules: every name in `jobguard.py` is compared Unicode-folded (`_fold`). A run chat of a `me/` job is "placed" (`ChatDirs.is_unplaced` is False): it gets no old per-folder notes and no settings grants. The model may write only `me/rules.md` and `me/progress.md` directly under `me/` (`history/`, `notes.md`, `notes.jsonl`, new files are the store's; whether the two stay writable is an owner decision). Attaching or allowing a folder that CONTAINS the data folder, or the home folder itself, is refused (and a tampered `folders.json` entry like that grants nothing). Search tools follow links inside an attached folder (the guard judges the start path only): stated in `docs/SECURITY.md`, boarded, not closed. The docs no longer say a hard link is caught on read, and say plainly that unattended scheduled jobs have no Mac file tools.


## 16. Slice W3: what was built (2026-12-09)

Built on `feat/workspaces-w3`. Tests: `store/tests/test_workspace_isolation.py` (byte checks over `GET /api/memory?conv=` with planted markers, the split, run chats, `search_chats` scope), `test_memory_golden.py` (golden `tests/golden/memory-implicit.json`, captured from origin/main e39271a BEFORE the loader change), `test_memory_eval_workspaces.py` (arm W code, offline), UI `workspace-notes.test.ts`, `learning-memory-per-chat.test.ts`, `tests/client/search-chats.service.svelte.test.ts`.

**Built.** `memory.py` + `memory_scopes.py`: three scopes (me, workspace, chat); an implicit workspace has no workspace notes and keeps today's split exactly (1/3, 2/3; an unused `me/` share is NOT passed on there, so the bytes stay identical); a project splits 1/4, 1/4, 1/2 and passes the unused part of the first two to the chat. A workspace file is read only if it is a plain file whose real place is inside the workspace folder, and a folder label is a safe name (a hand-edited `folders.json` cannot point out). A run chat reads its project's `rules.md` and `progress.md` (Q6; found from where its job folder is, in all four layouts: this also fixes the parent chat of a job inside a workspace, which the old check missed). `memory_folders.py`: the folders attached to the chat's workspace, plus its own `cwd`, are described under one 9,000-character cap; a folder at `ask` is only named (describing a folder is reading it; attaching gives no access, Q5). `limits.py` holds the split and folder caps and serves them in `GET /api/defaults` (`limits`). `GET /api/workspace` is removed. `search_chats` is scoped in the store (`fts.Scope`) and in the page.

**Differences / decisions.** The desktop menu's remembered folder moved to `GET /api/workspace/remembered` (no text, no notes) so "Open Folder" keeps working until W4; `POST /api/workspace` is unchanged. The legacy per-folder `NOTES.md` is loaded only for a chat with NO workspace yet (stored before the migration), from that chat's own `cwd` folder under the old cap (owner decision recorded in the PR); never the app-wide folder, never for a chat with a workspace. Review fixes: a guide file linked into the data folder is skipped, arm W scores whole words, a non-UTF-8 notes file is read with replacement characters, folder labels up to 80 characters, at most 12 folders described, `GET /api/workspace` and unscoped `GET /api/search/messages` remain reachable by the unfenced shell (C-166). A chat's `cwd` that no workspace attached is described to that chat (map and project files only, no notes). The page keeps its own `CHARS_PER_TOKEN` copy (D22 partly open).

**Not done.** The real-model arm W run (see the PR). The level-kept metric of memory-v2 12.1 is not reproduced by arm W (it scores facts, not grades). `mem-05-notes-budget` was redrawn for this split on 2026-12-10.


## 17. Slice W4a: what was built (2026-12-09)

Built on `feat/workspaces-w4`. W1 to W3 had NO HTTP routes for projects and no move, delete, promote or detach in the store (W3 only removed `GET /api/workspace`), so W4a added them first: `workspace_ops.py` (list, detail, make, move, delete, detach, recover), `workspace_routes.py`, `Workspaces.rename` and `detach`, `ConversationRules.moving`, `ChatDirs.moves_journal`. Tests: `store/tests/test_workspace_ops.py` (26), `test_workspace_routes.py` (4), UI `tests/unit/projects-w4.test.ts`, real app `desktop/test/projects.mjs` (81 checks at 1440, 1024, 768, 390). See `docs/UI-CHANGES.md` "Projects".

**Differences from the plan, and why.**
- A project made from a chat keeps its workspace id (`c-...`); the folder is NOT renamed to a slug. A rename of a live chat folder is the journaled move machinery for no gain to the person; the id is never shown. A project made from the Projects page gets a slug id as planned.
- `go-projects` is Cmd+8: Cmd+7 is Memory's (built after this plan was written).
- Delete offers one action, "keep the chats". "Delete them too" is not offered: nothing in this slice removes a chat's data, and a button for it would be a second decision on the same screen. It comes with W6 (chat delete moves jobs first).
- Delete was refused while the project held scheduled tasks (`workspaces/<ws>/jobs/`); W6 (section 18) now moves them to `me/jobs/`.
- The trash is not emptied after 30 days (no clean-up exists); the dialog says only that Margin does not empty it.
- The project page's Notes and Jobs tabs are not built (no stubs): the Memory page has no project section yet, and jobs belong to W6.
- `GET /api/workspaces` lists only VISIBLE projects; `of?conv=` answers null for a chat that is only its own workspace.

**W4b (same branch).** Attach by hand (`desktop.pickFolder` gained an optional title), one question; level change (Always allow asks first, Ask each time at once); remove (grant goes with the entry); the permission card says what its buttons do and its second one reads "Always allow for this project"; File > "Open a Folder as a Project…" (`openFolderAsProject` in `desktop/main.js`, page `/projects/open`). Open Recent and Close Folder in the File menu still drive the older app-wide folder (the folder-gone banner and `/cwd` use it) and go with W7. `desktop/test/outside-folder.mjs` had a stale check from W2 (it read the folder from the old prefs list); it now reads the attached folder from the project (38 of 38).

**W4c (same branch).** Chat menu: Move to project (picker, New project as the last row), Remove from project (`WorkspaceOps.leave`, POST `/api/workspaces/leave`). Sidebar groups removed from the UI (stores, dialogs, sections, the database service's group methods); `groups_to_projects.convert` runs at start (after `ops.recover()`): each group with chats becomes a project, its id derived from the group's name plus a mark of the group's id (so a rerun after a stop finds the same project, and nothing is written on the group), and the group row goes once every chat is placed. After Opus review: the open chat is read again after a move, a leave, a delete and a folder removal (`services/project-sync.ts`); a move holds the chat's place in `ChatDirs` (`hold`) so a request mid-move never recreates the old folder; the conversion keeps a chat that is already in a project, makes its project from a name plus a mark of the group id (a rerun finds it), and keeps the group while any move failed; `leave` is refused for the only chat of a folder project; a project made for a chat is removed only if the move failed with nothing in it: a move that fails part way is undone first (the chat's folder and workspace go back), and if the undo fails too the project is kept and the start finishes the move; `detach` resets the working folder of the chats using it. Round 2: removing a folder is blocked while a chat of the project replies (one rule, `utils/replying-guard.ts`, shared by move, leave, delete and remove folder); a failed re-read after a change is retried once and then shown as an error (`project-sync.ts`, `projectsStore.error`); `workspace_ops.py` is split (`workspace_reads.py`, `workspace_folders.py`); detaching the last folder drops the grant before rewriting the views; delete and leave reuse the empty workspace a stopped try made. Not done: the store cannot tell that a chat is replying, so "not while replying" is checked by the page only.

**Not in W4a/b.** W4c: Move to project in a chat's menu, and the removal of sidebar groups. "Allow once" never attaches and is only the card's own answer, so there is nothing to store for it.

## 18. Slice W5: what was built (2026-12-09)

Built on `feat/workspaces-w5`. Tests: `store/tests/test_workspace_notes.py`, `test_notebook_restore.py`, `test_notebook_rebuild.py`, `test_pins_keep.py`; unit `pins-keep.test.ts`, `memory-pins.test.ts`.

- **`worknotes.py` is gone; `workspace_notes.py` replaces it.** A project's `notes.md` is made from the template when one of its chats is opened (`GET /api/memory?conv=`), never over a file that is there; a template nobody wrote in is left out of the prompt. A compaction copies `notes.md` into `history/` (D25: one name), for the chat's own project only (the old code copied the app-wide opened folder's notes). No code path writes `NOTES.md`: opening a folder no longer makes a notes folder. A chat with no workspace yet gets its own `cwd` folder's old `NOTES.md` read-only (nothing created, and never the notes of a workspace that has that folder attached; the guard's extra list is that one old folder only). `legacy_folder_dir` moved to `workspaces_plan.py` (the migration is its only user).
- **Keep for this project / Keep for all chats** (pins P8, the ladder of slice 7): `POST /api/pins/keep {conv, id, to: project|me}` (page token) copies an active pin's words into the project's `notes.md` (a chat in a project only) or `me/notes.md`, once (a marker `<!-- pin <chat>/<pin> -->` ends the line), after copying the file to its `history/`. `GET /api/pins` also answers `ladder: {project, kept}`. UI: two buttons on the pin's page in Memory, each a label and one line; a kept pin shows "Kept for this project". The pin stays where it is. Live notes v1/v2 (memory-v2 slices 6 and 7) were built as pins P4 and P7; this adds their promotion step. Still open from P8: the reply line's "Keep for all chats" offer, and slice 7c reading pins.
- **Notebook rebuild (D11):** `notebook_restore.py` (`stored_messages`, `restore`) over `notebook_rebuild.py` (drafted by the local model, reviewed, mutation-tested). A log with fewer entries than the chat has user, assistant and tool messages in `chats.db` is rebuilt from all of them in time order through `Notebook.sync` only: after a sync, before any notebook read, and on `POST /api/notebook/rebuild {conv}`. A short log is set aside as `log.before-rebuild-<time>.jsonl`. The root `system` row is never an entry (the page never sends it).
- **Differences from the plan:** snapshots are named `notes-<time>-<label>.md` (not `NOTES-...`) so no file in the data folder carries the retired name; the real-model desktop test `worknotes.mjs` was removed and `limits.mjs` B2 and `confine.mjs` 5a moved to store tests (their premise, a shared per-folder `NOTES.md`, is gone).

## 18. Slice W6: jobs follow chat and project delete (2026-12-10)

Built on `feat/w6-jobs`. `jobmoves.py` holds every job-folder move for a delete; `Scheduler.detach_chats(ids, keeps)` and `WorkspaceOps.delete` call it. Tests: `store/tests/test_job_follow_delete.py` (13), `test_workspace_ops.py`, UI `projects-w4.test.ts`.
- **Chat delete.** Each job of the chat moves by rename to `workspaces/<ws>/jobs/<job>/` when the workspace is still a project after the delete (`WorkspaceOps.keeps_jobs`: the workspace is STILL a project after the delete: named, an attached folder, or two or more chats left), else to `me/jobs/<job>/`. Then `parent` is cleared (not in the fingerprint: approval stands). The Scheduled page shows no "From" line for such a job (no parent), so "chat deleted" appears only for a link the store could not clear.
- **Project delete.** The chats become separate chats first; then its `jobs/` folders (and the live jobs in a deleted chat's leftover folder) move to `me/jobs/`, LAST, all or nothing. If that cannot be done, the project is not deleted (its chats are already separate chats), nothing is lost and the person is told. A leftover folder of an already-deleted chat no longer blocks the delete: its live jobs move to `me/jobs/` and the rest of it goes to trash with the project.
- **All or nothing.** `move_all` renames each folder, and on a failure renames the done ones back. A destination that already exists is never written into: a project delete stops with a plain message; a chat delete leaves the job where it is, keeps its `parent`, and the next start (`detach_missing_chats` at start, and the delete routes) tries again. A job id found in two folders is never moved (the store does not guess which is real). Job ids are the folder names, so a clash is never solved by renaming a folder.
- **Finding the job.** `JobFolders.folder` keeps a parentless job that sits in a project's `jobs/` there (it used to pull it to `me/jobs/` on the next save); `scan` gives such a folder no chat, so a rebuild restores it with no parent and leaves it in the project. A run of a project-kept job reads the project's `rules.md` and `progress.md` (Q6) then its own; its notebook resumes as before.
- **Not done / open.** A job that is running while its folder moves finishes writing through the new path (found by id), not guaranteed for a run caught mid-rename. The deleted chat's own folder is still not moved to `trash/` (plan 6.5): outside this slice.
- **Review fixes (Opus).** (1) A project delete moves the live jobs of a deleted chat's leftover folder to `me/jobs/` (after detaching them under the project lock) so they never go to trash. (2) Every job move refuses a link on the source or destination path, and `job_roots()` skips a linked `jobs/`. (3) Start-up no longer treats "no row in the store" as "deleted": a chat delete is recorded first (`migrations/job-detach.jsonl`, `jobmoves.record_intent`) and only a recorded delete is finished at start; the by-query sweep does nothing when the store holds no chat. (4) A run that ends after its chat was deleted can no longer rename the job back into that chat (`JobFolders.bind_chats`). (5) Project delete moves its jobs LAST, so a chat move that fails leaves the project whole. (6) The rename-onto-an-empty-folder gap is documented in `move_all` (an empty folder holds nothing, so nothing is lost). Tests: `store/tests/test_job_follow_delete_review.py` (11).
- **Review round 2.** The journal ends a torn last line before appending, flushes to disk, uses random ids (`uuid4`), and is rewritten with only its open intents at every start. A failing store check during a run end counts the chat as gone (the job stays put). Tests: `store/tests/test_job_follow_delete_round2.py` (14).
