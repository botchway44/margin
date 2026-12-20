# Workspaces and projects, one place per fact

Board C-169. **Status: built, slices W1 to W7.** Not built: deleting a chat's folder to `trash/`, emptying `trash/` after 30 days, a Notes tab and a Jobs tab on the project page, a Projects section on the Memory page, the in-app confirmation for removing the old folders, and one sandbox disk per project. The legacy removal (W7) is built and has not run on real data. Section 13 has the list.

Read [memory-v2](memory-v2.md) and [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) first. This plan changed where memory-v2 puts things. The full as-built reports, the real listing of the data folder and the first audit table are in [history](../history/workspaces-history.md).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words

The maintainer, 2026-12-09:

1. **"Workspaces and projects."** Every chat lives in a **workspace**. A workspace with no attached folder and one chat is invisible and behaves like a chat always did: an automatic (implicit) workspace. It becomes a visible **project** when the person attaches a folder, adds a second chat, or presses **Make this a project**.
2. **Attached folders** (zero, one or many) are EXTRA working folders for every chat in the workspace. A chat's own `work/` stays its private default folder.
3. **"Remove all duplicates and make sure we use proper structure."** ONE place per fact.

The maintainer decided there is **no separate per-folder level**. A workspace has one set of notes. Notes about one attached folder go in `notes/<folder>.md` inside the workspace.

The plan has four parts:

- An audit of every fact the store kept twice (section 3).
- One target tree (section 4): `me/` for the person, `workspaces/<ws>/` for each workspace, `schedule/` for store-owned records, `index/` and `cache/` for what can be rebuilt. One module names every path.
- A prompt loads `me/`, this workspace's notes and this chat, never another chat or workspace (section 5).
- A one-time migration moves the old folders by rename, checks every hash, can be dry-run and undone (section 9). Deleting the old copies is a separate step.

## 2. What the data folder looked like (2026-12-09)

The tests use data shaped like this, with invented contents. The full listing is in [history](../history/workspaces-history.md).

- `chats.db`, `prefs.json`, `workspace.json` (an app-wide "recent folders" list only), `connector-permissions.json`.
- `chats/<id>/` folders, almost all empty (28 of 34 had no conversation: deleting a chat left its folder).
- `notebooks/<id>/` and `episodes/<id>/` at the old place, not yet moved.
- `memory/` held links to notes in another repo; `me/` held byte-equal copies.
- `workspaces/<folder>-<hash>/` held one old per-folder `NOTES.md`.
- `schedule/` with `jobs.json`, `approver.json`, `runs/<job>/`. Logs at the top and in `logs/`. `sandbox/work/` is one disk for every chat.
- 6 of 8 chats with a `cwd` pointed inside the data folder, 5 of them through the old name `~/.llama-ui-lab`.

Two lessons. The store had not run the notebook move on that Mac, so the migration does all the moves in one verified run. And the "opened folder" was app-wide, so every chat saw the same folder notes. That was the leak this plan closes.

## 3. Duplicate audit

"Canonical" is the one place a fact lives. A "view" is a file made by code that the model reads, rebuilt by one function, never read back as a source. A "cache" is deletable and lives under `index/` or `cache/`. "Legacy" is removed by the cleanup (9.6). Each row's status is as built. The full table with the evidence is in [history](../history/workspaces-history.md).

| # | Same fact in | One place | Status |
|---|---|---|---|
| D1, D2 | `notebooks/<chat>/`, `episodes/<chat>/`, and the chat folder | `workspaces/<ws>/chats/<chat>/` | the migration moves them (W1) |
| D3 | `memory/rules.md`, `progress.md` and `me/` | `me/` (maintainer Q1) | `memory/` is removed by W7 (not run) |
| D4 | folder notes `workspaces/<f>-<hash>/NOTES.md` and chat and `me/` notes | the workspace's `notes.md`, plus `notes/<folder>.md` | built (W1 moves, W3 loads inside the budget, W5 retires `worknotes.py`) |
| D5 | `chats/<chat>/work/` and `workspaces/<f>/work/` | the chat's `work/` | a non-empty old one goes to `notes/old-work/` |
| D6 | chat folders with no conversation | none | the migration lists them, W7 removes the empty ones. A deleted chat's folder is NOT yet moved to `trash/` |
| D7 | data-folder paths in `cwd` | empty `cwd` means the chat's own `work/` | built: the store drops such a `cwd` |
| D8 | `CHAT.md`, `ME.md`, `WORKSPACE.md`, `JOB.md` | the notes files | views, rebuilt by `write_indexes`; a file without the made-by-code marker is never overwritten |
| D9 | chat `notes.md` and `notes.jsonl` | `pins.jsonl` ([pins](pins.md)) | built. The store is its only writer |
| D10 | `episode-NN.summary.md` and the compaction node | the node in `chats.db` | written in one call |
| D11 | notebook log and transcripts, and `chats.db` messages | `chats.db` | built (W5): a short or lost log is rebuilt from it |
| D12 | `outputs/<id>.txt` and the chat's copy | the copy, for outputs a ledger line points at | the pool is cache, moved to `cache/outputs/` |
| D13 | `schedule/runs/<job>/` and `jobs/<job>/runs/` | the job folder's `runs/` | built (3c); links removed by W7 |
| D14 | `jobs.json`, `job.json`, `approver.json.bak-pre-margin-key` | `schedule/jobs.json` (store only); `job.json` is a recovery mirror | one writer (`JobBook.save`); the backup goes with W7 |
| D15 | job memory in `schedule/notes/<job>.txt` and the job folder's `notes.md` | the job folder's `notes.md` | built: the connector writes the new place and removes the old file |
| D16 | `schedule-backups/` | none | W7 |
| D17 | `workspace.json` and `folders.json` | each workspace's `folders.json` | built. The global `workspace.json` stays: the desktop menu still reads it |
| D18 | "always allow" grants in `prefs.json` and attached folders | `folders.json` | built (W2, Q5) |
| D19 | `claude-run/` | `cache/claude-run/` | moved by the migration |
| D20 | `MIGRATED`, the `~/.llama-ui-lab` link, the UI alias list | `~/.margin` | W1 clears the `cwd` values; the link stays until the maintainer says |
| D21 | three search indexes | each over its own text | kept; all derived |
| D22 | limits and rules defined on both sides | the store | partly open: the page keeps its own `CHARS_PER_TOKEN`; the guard list now comes from the store |
| D23 | `LlamaUi.*` and `Margin.*` settings | `Margin.*` | W7 removes a `LlamaUi.*` key only when its twin has the same value |
| D24 | sidebar groups and workspaces | workspaces | built (W4c): groups become projects at start |
| D25 | `history/` and `notes/history/` | `history/` everywhere | built (W5) |
| D26 | a run chat and its run record | the record (what ran); the chat (what was said after) | kept, not a duplicate of truth |
| D27 | logs at the top and in `logs/` | `logs/` | built for `desktop.log`, `summary-model.log`, `store.log` |
| D28 | `sandbox/work/`, one disk for every chat | none yet | open: Q4 is decided, not built |

Not memory, left alone: `phoenix/`, `watcher/`, `Margin.app/`, `connector-permissions.json`, `chats.db-wal` and `-shm`.

## 4. The proper structure

### 4.1 Target tree

```
~/.margin/
  chats.db                       conversations (each has workspaceId), messages, compaction nodes
  prefs.json                     settings (Margin.* only)
  connector-permissions.json
  me/                            the PERSON, seen by every workspace
    ME.md                        view
    rules.md  progress.md        the person's notes (the model may edit these two)
    notes.md  notes.jsonl        approved notes ("Keep for all chats"): the store writes only
    history/                     full copies before a cut, Undo copies
    jobs/<job>/                  jobs with no chat and no project
  workspaces/
    <ws>/                        "llama-ui-lab", "cs329z", or "c-1a2b3c4d" (implicit)
      workspace.json             store only: id, name, created, project, colour
      folders.json               store only: attached folders [{path, label, added, access}]
      WORKSPACE.md               view
      rules.md  progress.md  notes.md      workspace notes (a project only)
      notes/<label>.md           items about one attached folder, and topic files
      history/                   snapshots of the workspace notes
      chats/<chat>/              one folder per chat
        CHAT.md                  view
        rules.md  progress.md  pins.jsonl  pins.older.jsonl  history/
        notebook/  episodes/     views of chats.db, plus the ledger, nodes and tree
        work/                    the chat's own working folder (default cwd); versions in work/.versions/
        jobs/<job>/              job.json (mirror)  rules.md  progress.md  notes.md  notebook/runs.jsonl
          runs/<t>.json          run records (store only)
          runs/<t>/              the folder of a run opened as a chat (sched-<job>-<t>)
      jobs/<job>/                jobs whose chat was deleted while the project lives on
  schedule/                      store-owned, outside every allowed list: jobs.json, approver.json, tasks.json, updates.json, catchup.json
  index/                         cache: notebook.sqlite, episodes.sqlite
  cache/                         cache: outputs/ (30 days, 500 MB), claude-run/
  trash/<yyyy-mm-dd>/<what>/     deleted projects and emptied implicit workspaces (see 6.5)
  migrations/workspaces-v1/      plan.json, plan.<id>.json, journal.jsonl, report.md, chats.db.before-<id> (and .1, .2 ... for older copies of the same id)
  logs/                          every log file
  sandbox/  phoenix/  watcher/  Margin.app/     services' own state (not memory)
```

An implicit workspace holds only `workspace.json`, `WORKSPACE.md` and `chats/<chat>/`. Its chat loads exactly what a chat loaded before workspaces.

### 4.2 Names

| Thing | Name | Rule |
|---|---|---|
| implicit workspace | `c-<first 8 hex of the chat id>` | made with the chat; a clash adds `-2` |
| project | a slug of its name, frozen at creation | `[a-z0-9-]{1,40}`, unique; renaming changes only `name`, never the folder |
| reserved | `me`, `index`, `cache`, `trash` | `workspaceId: "me"` marks a run chat of a job in `me/jobs/` |
| chat, job | the chat id; `sched-<job>-<run>`; `task-<id>`; `j-xxxxxxxx` | unchanged |
| folder label | the folder's own name, `-2` on a clash in one workspace | names `notes/<label>.md` |

A project made from a chat keeps its `c-...` id. The folder is not renamed to a slug: the rename of a live chat folder is journaled move machinery for no gain, and the id is never shown. A project made from the Projects page gets a slug id.

### 4.3 One path module

`STORE/chatdirs.py` (`ChatDirs`) is the ONE place that turns ids into paths. It finds a chat through its conversation's `workspaceId` and still finds an unmoved chat at `chats/<chat>/`. `workspaces.py` holds the records (`workspace.json`, `folders.json`, `WORKSPACE.md`) and `ConversationRules`, which gives every new conversation a workspace. `workspaces_migrate.py` is the migration.

The `ChatDirs` methods: `me`, `workspace(ws)`, `chat(conv)` (looks up the chat's workspace through a bound callable, as the job book binds `parent_of` for jobs), `work(conv)`, `notebook(conv)`, `episodes(conv)`, `job(...)`, `index`, `cache`, `trash`, `logs`, `schedule`, `migrations`, and `allowed_for(conv)` (section 6.1). During the change it also knows the old places, so a half-migrated folder is still found.

No other module builds these paths. `store/tests/repo/test_paths_one_place.py` fails if a source file builds `<data> / "chats"` (or notebooks, episodes, workspaces, outputs, and so on) itself.

### 4.4 Who may write what

| File | The model (file tools) | The store | The person |
|---|---|---|---|
| `me/rules.md`, `progress.md` | read and write | full copy before a cut | edits |
| `me/notes.md`, `notes.jsonl`, `history/` | read only | writes on "Keep for all chats" | through the Memory page |
| workspace `rules.md`, `progress.md`, `notes.md`, `notes/**` | read and write, its OWN workspace only | snapshots to `history/` | edits |
| `workspace.json`, `folders.json`, `*.md` views | read the views only | only writer | through the Projects page |
| chat `rules.md`, `progress.md`, `work/**` | read and write, its own chat only | versions in `work/` | edits |
| `pins.jsonl`, `pins.older.jsonl`, `notebook/**`, `episodes/**`, `history/**` | read only | only writer | reads |
| job folders | as `jobguard.py`: `rules.md`, `progress.md` of a job whose parent is this chat | `job.json`, `runs/**`, `notebook/**` | through the Scheduled page |
| attached folders | read and write at level *always*; asks at level *ask* | never writes | owns |
| `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db` | never | only writer | none |

## 5. What a prompt loads

| Who | Loads | Never |
|---|---|---|
| a chat in an implicit workspace | `me/` and this chat's `rules.md`, `progress.md`, `notes.md` (as before workspaces) | anything else |
| a chat in a project | `me/`, the workspace's `rules.md`, `progress.md`, `notes.md`, `notes/<label>.md` of each attached folder (while the budget lasts), this chat's files, and a short description of each attached folder | another chat, even in the same project; another workspace |
| a job run, a run chat | the job's folder, its chat's `rules.md` and `progress.md`, and the project's `rules.md` and `progress.md` (maintainer Q6) | the parent's notes, notebook, episodes; other jobs or chats |

**The notes budget** is 12% of the window (`NOTES_SHARE` in `STORE/limits.py`).

| Workspace kind | `me/` | workspace | chat | At 32k (about 13,700 characters) |
|---|---|---|---|---|
| implicit | 1/3 | none | 2/3 | 4,600 / 0 / 9,200: identical to before |
| project | 1/4 | 1/4 | 1/2 | 3,400 / 3,400 / 6,900 |

- An unused share passes to the chat. In an implicit workspace the bytes stay identical to before, so an unused `me/` share does not pass on.
- A file over its share is cut with the "Tidy it now" message and a full copy in `history/`.
- The old separate 6,000-character cap for `NOTES.md` is gone. Folder notes count inside the budget.
- Folder descriptions are not notes. They share one cap of 9,000 characters, at most 12 folders. A folder at level *ask* is only named. Attaching gives no access, so describing it would be reading it.
- All these numbers are in `STORE/limits.py`, served by `GET /api/defaults`.

**When the text changes.** It is held per chat and read when the chat opens, at a new chat and at each compaction, so the cached prompt prefix stays the same. Another chat's edit to the workspace notes reaches this chat at its next compaction. Moving a chat, or attaching or detaching a folder, refreshes the held text at once.

**What replaced the app-wide folder.** `GET /api/memory?conv=` returns what a chat needs in one answer: the notes, the folder descriptions, the allowed list and the directories. `GET /api/workspace` is gone. The desktop menu reads `GET /api/workspace/remembered` (names only, no notes).

## 6. Rules

### 6.1 The folder guard

The store decides; the UI asks. `ChatDirs.allowed_for(conv)` (built by `guardscope.py`) returns, for a chat:

- **private, allowed:** `me/` (minus `me/jobs/` internals), this chat's folder (minus job internals), and this workspace's `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` (read only) and the `WORKSPACE.md` view;
- **outside, counted as inside:** the `work/` folder and every attached folder at level *always*;
- **blocked:** everything else in the data folder, including other chats of the same workspace, other workspaces, writes to `workspace.json` and `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db`, and the old names (`notebooks/`, `episodes/`, `memory/`) by text, in any case or spelling.

Decisions:

- `workspace.json` and `folders.json` are blocked for reading too. The model reads the `WORKSPACE.md` view.
- A chat folder that is a link is not "its own". A file with a second hard link is refused a write in the data folder.
- Attaching a folder that contains the data folder, or the home folder, is refused.
- The shell never uses a grant.
- `store/tests/vectors/folderguard.json` (162 cases, both answers) runs through the real HTTP route. The page builds no data-folder path (`no-data-folder-paths.test.ts`).
- Known limit: the shell is scanned, not fenced (C-166, [shell-fence](shell-fence.md)). Search tools follow links inside an attached folder, because the guard judges only the start path. [SECURITY](../SECURITY.md) says both.

### 6.2 Two workspaces attach the same folder

Allowed. Each keeps its own `notes/<label>.md` about it and nothing is shared. The attach screen shows "Also attached to Spanish". Both may change files in it at once, as two chats on one folder always could.

### 6.3 Making, promoting, and the implicit workspace

- A new chat gets an implicit workspace in the same store call. The store refuses a `workspaceId` that does not exist.
- It becomes a project when a folder is attached, a second chat is moved or started in it, or the person presses **Make this a project** and names it.
- A project stays a project when it later has one chat and no folder.

### 6.4 Moving a chat between workspaces

`POST /api/workspaces/move {conv, to}` is crash-safe. It writes an intent line to `migrations/moves.jsonl`. It renames the chat folder atomically (its `work/`, notes, notebook, episodes and jobs go with it). Then it sets `workspaceId` and writes the done line.

At start the store finishes any intent not done. An implicit workspace left with no chat goes to `trash/`. A chat whose `cwd` was a folder the new workspace lacks goes back to its own `work/`. Run chats and task chats follow their job or task and cannot be moved alone. `POST /api/workspaces/leave` makes a chat a chat of its own again.

### 6.5 Deleting

| Delete | What happens | Built |
|---|---|---|
| a chat | its jobs move first, to the project's `jobs/<job>/` if the workspace is still a project, else to `me/jobs/<job>/`; `parent` is cleared (the approval stands) | jobs: yes (W6). The chat folder is NOT yet moved to `trash/` |
| a project | the one action is **"Keep its chats as separate chats"**; its jobs move to `me/jobs/`; its notes, `folders.json` and `history/` go to `trash/<date>/`; attached folders are never touched | yes. "Delete them too" is not offered |
| a folder from a project | detach only: the grant goes, `notes/<label>.md` moves to `history/`, the folder is never touched | yes |

`trash/` is not emptied: the plan said 30 days, and no clean-up exists. The delete dialog says Margin does not empty it.

### 6.6 Jobs

A chat's jobs live in its folder and move with it. A project can hold jobs whose chat was deleted (`workspaces/<ws>/jobs/`). `me/jobs/` keeps jobs with no chat and no project. `schedule/jobs.json` stays the live list, outside the model's reach. Approvals do not change: the signature covers name, instructions, schedule and access, and a move voids none of it. `ChatDirs.job_roots()` scans `workspaces/*/chats/*/jobs` and `workspaces/*/jobs`.

### 6.7 Search and indexes

`search_chats` (the model) sees only the chats of its own workspace (maintainer Q3, `fts.Scope`, also checked in the page). The person's Search page still searches everything. `notebook_search` is per chat. `workspaceId` is an indexed conversation field.

### 6.8 The conversation record

| Field | Rule |
|---|---|
| `workspaceId` | non-null, set by the store at creation; an existing workspace id, or `me` for a run chat of a job in `me/jobs/` |
| `cwd` | empty means the chat's own `work/`; otherwise an attached folder. A path inside the data folder is dropped on write, not refused, because the page still sends the chat folder as `cwd` after it makes a chat. Typing `/cwd <path>` for a folder that is not attached asks "Attach this folder to the project?" |
| `groupId` | no longer used by the UI. Groups become projects at start (`groups_to_projects.py`) |

## 7. The UI

One decision per screen. A row is a title, one short line and at most one status, and no row expands in place ([AGENTS](../../AGENTS.md) section 4). A project is a rounded tile with its initial (`ProjectTile`), in Margin's own colours. An implicit workspace shows nothing extra. Built:

| Screen | What it does |
|---|---|
| **Projects** `/projects` | one row per visible project: tile, name, "4 chats · 2 folders", one status only when something is wrong. Shortcut `go-projects` is Cmd+8 (Cmd+7 is Memory) |
| **Project** `/projects/[id]` | three tabs: Chats, Files, Folders. Rename and Delete are on its menu |
| **Attach a folder** | the picker, then one question. Level *Always allow* asks first; *Ask each time* applies at once. Shows "Also attached to ..." |
| **Chat menu** | Make this a project, Move to project (picker, "New project" last), Remove from project. A run chat or task chat has none of these |
| **Delete a project** | the one question in 6.5 |
| **Sidebar and Home** | a Projects section in the sidebar, a Projects row group on Home |
| **Desktop menu** | File > "Open a Folder as a Project…" (`/projects/open`). Open Recent and Close Folder still drive the older app-wide folder |

Not built: a Notes tab and a Jobs tab on the project page, and a project section on the Memory page. Skeletons through `Loadable`, solid floating surfaces and Back always working apply to all of them. `desktop/test/projects.mjs` is the e2e at 1440, 1024, 768 and 390.

Rules found while building:

- Removing a folder, moving, leaving and deleting are blocked while a chat of the project replies (`utils/replying-guard.ts`). The store cannot tell a chat is replying, so only the page checks.
- After each change the open chat is read again (`services/project-sync.ts`); a failed re-read is retried once, then shown as an error.

## 8. What changed in memory-v2

| memory-v2 part | Change |
|---|---|
| 3.1 tree and the "load by chat" rule | replaced by sections 4 and 5 here |
| slice 4 (tree, nodes, manifest), 7d (versions) | every path through `ChatDirs`; nothing else changes |
| slice 5 (Memory page) | built without a Projects section. The page is `/memory` with About you, chats and the summary tree. It is the one place notes are edited |
| slice 6 (live notes) | built as pins. `scope` is `chat`, `workspace` or `me`; the store writes `pins.jsonl` only |
| slice 7 (promotion) | **Keep for this project** and **Keep for all chats** (`POST /api/pins/keep`), a copy into `notes.md`, once, with a copy of the file to `history/` first. Nothing moves up without a press |
| slice 7c (consolidation) | reads the active chats of each scope, ONE WRITER CALL PER SCOPE (two workspaces are never in one prompt), and writes only person-level lines into `me/notes.md`, with Undo. It is the one sanctioned path from one workspace to every other, for facts about the person only |
| section 12 (eval) | arm W: no leak between workspaces |
| pictures | `mem-04-folders`, `mem-05-notes-budget` (redrawn 2026-12-10), `security-01-trust-boundaries`, `memory-v2-architecture.svg` change with the slice that changes what they show. C-165 moves the diagram sources to editable OpenPencil files; whichever source is current then is the one updated |

## 9. The one-time migration

### 9.1 Shape

`python -m chatstore.workspaces_migrate --data-dir <dir>` is run by a person, never by the store, and never starts by itself. It holds the store lock, so the live store and the migration never run together.

| Mode | Does |
|---|---|
| (default) dry run | reads only. Writes `migrations/workspaces-v1/plan.json` and `report.md`, and prints a plan id. Changes no file and no row |
| `--apply --confirm <plan id>` | copies `chats.db` to `chats.db.before-<id>` (SQLite backup API; an older copy under that name is first moved to the lowest free `.1`, `.2`, ..., never overwritten or deleted; a copy that already equals the database is left alone), then runs the saved plan step by step. Each step is an intent line in `journal.jsonl`, the action, then a done line with hashes |
| `--apply` (no id) | finishes an apply the journal says is half done; the backup step is made again the same way |
| `--rollback` | before legacy removal only: replays the journal backwards. It never restores `chats.db.before` wholesale, so chats made since are kept |
| `--abandon` | the way out when the plan file of a half-done apply is lost: sets the journal aside, moves nothing back |
| `--remove-legacy` | the separate cleanup (9.6) |

Each moved-aside backup is a full copy of the database and stays until a person removes it, so it takes disk space. The plan id hashes the live files, so Margin must be stopped between the dry run and the apply. The store refuses to start while an apply or rollback is half done, and its message names `--abandon`.

### 9.2 Steps of `--apply`

1. Finish the notebook and episodes move for every chat: rename into the chat folder. A target in the way stops that item and is listed, never merged.
2. Decide the workspaces. Each distinct outside `cwd` folder becomes a project with that folder attached and every chat that uses it. Each old `workspaces/<f>-<hash>/` becomes the project of its folder. Every other chat gets an implicit workspace. Run chats follow their job's chat.
3. Move the chat folders: `chats/<chat>` to `workspaces/<ws>/chats/<chat>` (rename, with a link left for one release).
4. Move the folder notes: `NOTES.md` to `notes.md`, `notes/history/*` to `history/`, a non-empty `work/` to `notes/old-work/`.
5. Write `workspace.json`, `folders.json` (folders from `cwd` values and saved permissions get level *always*, what they had), `WORKSPACE.md`.
6. In one database transaction set `workspaceId` on every conversation and clear data-folder `cwd` values (old values kept in the journal).
7. Verify: every file hashed in the dry run is at its new path with the same SHA-256, every conversation has a `workspaceId` whose folder exists, nothing was overwritten, the indexes rebuild. `report.md` gets the result.

Every step is a rename or one transaction, recorded before and after. Nothing is overwritten and `--apply` deletes nothing. It also moves `outputs/` and `claude-run/` into `cache/`. Old folder notes are matched to a folder by name and hash; notes that match none stay and are listed. Sidebar groups are not placed by the migration: the store converts them to projects at start (W4c).

### 9.3 What the dry run should show

On a copy of the real data, the report lists every planned rename, database change, conflict and legacy item with counts. The expected table for the 2026-12-09 listing is in [history](../history/workspaces-history.md).

### 9.4 Rollback

Before legacy removal, `--rollback` undoes the apply the journal names. After it, restore from the backup given to `--remove-legacy`.

### 9.5 Compatibility for one release

For one release the links at `chats/<chat>`, `notebooks/<chat>`, `episodes/<chat>` and `schedule/runs/<job>` stay, the guard refuses those names by text, and `ChatDirs` reads an unmoved place where it is.

### 9.6 Removing the legacy copies (W7, the maintainer's go-ahead, backup first)

Built as W7 (C-241). **It has not run on real data.**

`python -m chatstore.workspaces_migrate --data-dir <dir> --remove-legacy --backup <archive> --confirm <plan id> [--dry-run]` refuses unless all of these hold:

- the journal's last `finish` is ok and nothing was rolled back;
- the archive is outside the data folder, reads end to end as tar or zip, and holds every file now in the data folder at the same size (taken with the store stopped);
- `remove-legacy.confirmed.json` names this plan and this archive;
- the store lock is free.

It removes only links and empty folders from `chats/`, `notebooks/`, `episodes/` and the old `workspaces/<f>-<hash>/`. A folder with a real file stays and is named.

It also removes `memory/`'s links, `MOVED.txt` and files byte-equal to `me/`, `schedule-backups/`, `MIGRATED`, the old `search.sqlite` files, `approver.json.bak-pre-margin-key` (only when every approved job still verifies), and a `LlamaUi.*` setting whose `Margin.*` twin has an equal value. Top-level `*.log` files move into `logs/`. `prefs.json` is rewritten atomically and 0600 after a `prefs.json.before-legacy` copy. The global `workspace.json` is NOT removed, because the desktop menu still uses it.

The archive is pinned by path, size and SHA-256. The full backup check is skipped only to finish a run that was killed, and then every file still to change must be in the archive. Known limit: a same-size edit that keeps its modification time cannot be told from the archived file without hashing every file. Each removal is a `sourcelog` line and a line in `report.md`; `legacy.jsonl` journals the steps. Keep the backup until you are sure.

The in-app confirmation screen is not built: `record_confirmation()` in `workspaces_legacy_checks.py` is what its route will call.

## 10. Slices

Each slice was one PR from `main`, test first, with stale copies fixed in the same PR. At most 2 builders at once, one for a high-risk slice.

| # | Slice | Status |
|---|---|---|
| W1 | Data model, paths, migration (high risk, Opus review) | built, section 14 |
| W2 | Folder guard (high risk, Opus review) | built, section 15 |
| W3 | Loader, prompt budget split, arm W eval | built, section 16. The real-model arm W run is not done |
| W4 | UI: projects (W4a store routes, W4b folders and menu, W4c chat menu and groups) | built, section 17. Notes and Jobs tabs not built |
| W5 | Notes follow-ups: `worknotes.py` retired, Keep for this project, notebook rebuild | built, section 18 |
| W6 | Jobs follow chat and project delete | built, section 19. A chat folder is not yet moved to `trash/` |
| W7 | Legacy removal (maintainer's go-ahead) | built, not run on real data, section 9.6 |

Order was W1, W2, then W3 and W4, then W5 and W6, W7 last. Test data is shaped like section 2, in throwaway folders, never `~/.margin`, never ports 8123 or 8124. The definitions of done and test lists are in [history](../history/workspaces-history.md).

## 11. Risks

| Risk | Answer |
|---|---|
| The migration renames a folder the live store is writing | the store lock; it runs only while the store is stopped |
| A half-done migration | journal, resume on rerun, `ChatDirs` reads either place, links left |
| Old `cwd` values break | W1 clears data-folder `cwd` values so they resolve through `ChatDirs` |
| The notes budget is smaller for projects (3,400 characters against the old 6,000 for `NOTES.md` alone) | a cut keeps a full copy and tells the model to tidy |
| The guard misses a path into another workspace | the vector file, Opus review, the eval's byte check. The shell stays unfenced (C-166) |
| `search_chats`, the sandbox disk or consolidation carry facts across workspaces | Q3; consolidation writes only `me/` with Undo; the shared sandbox disk is open (D28) |
| Many implicit workspace folders | each is one small folder and nothing is shown for them |
| Old scripts use `~/.llama-ui-lab` | the link stays until the maintainer says |

## 12. Maintainer decisions (2026-12-09)

- **Q1.** `me/` is the one set of global notes. The old `memory/` links go with W7. Margin never writes into the other repo.
- **Q2.** Merge groups into projects. Built.
- **Q3.** `search_chats` searches only its own project's chats. Built.
- **Q4.** One sandbox disk per project (disk space, not RAM: one container, a different folder mounted per project). **Not built:** `sandbox/work` is still one disk for every chat.
- **Q5.** Attaching a folder and allowing it are two separate things. Attaching makes it a working folder and gives no access.
  - Access has three levels: *ask each time* (default), *allow once* (this chat or run only, does not attach), *always allow for this project* (attaches and remembers).
  - The Folders list changes a level or attaches by hand, and removing a folder revokes its grant. Scheduled jobs get only folders at *always*. Old "always allow" grants became attached folders at *always*. Built (W2, W4).
- **Q6.** A job run reads its project's `rules.md` and `progress.md`, then its parent chat's and its own. It reads no file of `me/` (`JobFolders.prompt_block`). A run chat is a chat: it reads the same two project files and `me/` like any chat. Built.
- **Permission rule.** The model reads `me/` and its own project's notes with no prompt. Permission is asked only for attached folders and files outside the data folder, and for running external commands.

## 13. What is not built

- Moving a deleted chat's folder to `trash/`, and emptying `trash/` after 30 days.
- A Notes tab and a Jobs tab on the project page. A Projects section on the Memory page.
- The in-app confirmation for `--remove-legacy`, and a run of it on real data.
- One sandbox disk per project (Q4).
- The store start-up offer to run the migration review.
- The real-model arm W run. The level-kept metric of memory-v2 12.1 is not reproduced by arm W.
- Redrawing `mem-04-folders` and `security-01-trust-boundaries`, which need the OpenPencil app. Nothing in the security picture is false.
- A running job whose folder moves finishes writing through the new path, not guaranteed for a run caught mid-rename.

## 14. Slice W1: data model, paths, migration

Tests: `store/tests/workspace/test_workspaces.py`, `test_workspaces_migrate.py`, `test_paths_one_place.py` (fixture `ws_fixture.py`).

- `ChatDirs` names every path; `workspaces.py` holds the records, the slug rules and `ConversationRules`; `workspaceId` is an indexed field; `workspaces_plan.py` and `workspaces_migrate.py` are the migration. `desktop.log` and `summary-model.log` go to `logs/`.
- Differences from the plan: a `cwd` inside the data folder is dropped on write, not refused. `--apply` needs `--confirm <plan id>`. The migration does not call the 3c job migration (the store runs it at start). A conversation saved before this keeps no `workspaceId` until the migration places it.
- Review fixes: rollback follows the plan named on the journal's begin line; the store refuses to start while a migration or rollback is half done; names that differ only in case count as taken; a lost plan file is handled by `--abandon`.

## 15. Slice W2: folder guard

Tests: `store/tests/sandbox/test_folderguard_vectors.py` with `vectors/folderguard.json`, `test_folderguard_workspaces.py`; page tests `no-data-folder-paths`, `folder-scope`, `folder-guard`.

- `ChatDirs.workspace_of` and `allowed_for`; `guardscope.py` makes the allowed list and keeps a path only if it is straight (no link on the way). `jobguard.py` judges its rules in both layouts. Before W2 it did not judge a chat folder inside a workspace, so a write to `episodes/node-NN.md` or `pins.jsonl` of a moved chat was not refused.
- `folderguard.py` refuses the old names by their text before any link is followed. `POST /api/folderguard/allow {convId}` attaches the folder at *always* to the chat's workspace.
- The model may write only `me/rules.md` and `me/progress.md` directly under `me/`. A name with a look-alike character (`me/jobſ/`) is compared Unicode-folded.
- Not done: the shell is still unfenced (C-166).

## 16. Slice W3: loader and prompt

Tests: `store/tests/workspace/test_workspace_isolation.py` (byte checks over `GET /api/memory?conv=` with planted markers), `test_memory_golden.py` (golden file captured before the loader change), `test_memory_eval_workspaces.py` (arm W, offline).

- `memory.py` and `memory_scopes.py` read three scopes. `memory_folders.py` describes the attached folders under one cap. `limits.py` holds the split and caps.
- A workspace file is read only if it is a plain file inside the workspace folder. A folder label is a safe name.
- The old per-folder `NOTES.md` is read only for a chat with no workspace yet, from its own `cwd`.
- Not done: the real-model arm W run.

## 17. Slice W4: projects UI

Tests: `store/tests/workspace/test_workspace_ops.py`, `test_workspace_routes.py`, UI `projects-w4.test.ts`, real app `desktop/test/projects.mjs`. See [UI-CHANGES](../UI-CHANGES.md) "Projects".

- W4a added the store side (`workspace_ops.py`, `workspace_reads.py`, `workspace_folders.py`, `workspace_routes.py`), because W1 to W3 had no routes to make, move, delete or detach. `GET /api/workspaces` lists only visible projects.
- W4b: attach by hand, level change, remove, the permission card's "Always allow for this project", File > "Open a Folder as a Project…".
- W4c: chat menu, groups removed from the UI. `groups_to_projects.convert` runs at start. A move holds the chat's place in `ChatDirs` (`hold`), so a request mid-move never recreates the old folder.

## 18. Slice W5: notes follow-ups

Tests: `test_workspace_notes.py`, `test_notebook_restore.py`, `test_notebook_rebuild.py`, `test_pins_keep.py`.

- `worknotes.py` is gone; `workspace_notes.py` replaces it. A project's `notes.md` is made from the template when one of its chats opens, never over an existing file. A compaction copies it to `history/`. No code writes `NOTES.md`.
- Keep for this project and Keep for all chats (`pins_keep.py`). Still open from the pins plan P8: the reply line's "Keep for all chats" offer.
- The notebook rebuild (D11) is in [NOTEBOOK](../NOTEBOOK.md).

## 19. Slice W6: jobs follow chat and project delete

Tests: `test_job_follow_delete.py`, `test_job_follow_delete_review.py`, `test_job_follow_delete_round2.py`. (The first version of this plan numbered this section 18 as well.)

- `jobmoves.py` holds every job-folder move for a delete. All or nothing: each folder is renamed, and a failure renames the done ones back. A destination that exists is never written into. A job id found in two folders is never moved.
- A chat delete is recorded first (`migrations/job-detach.jsonl`) and only a recorded delete is finished at start. A link on a source or destination path is refused.
- A project delete moves its jobs LAST, so a chat move that fails leaves the project whole. If the jobs cannot move, the project is not deleted.
