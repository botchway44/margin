# Workspaces and projects, one place per fact

Board C-169. **Status: built, slices W1 to W7.** Not built: section 13. The legacy removal (W7) has not run on real data.

Read [memory-v2](memory-v2.md) and [ARCHITECTURE-MEMORY](../ARCHITECTURE-MEMORY.md) first; this plan changed where memory-v2 puts things. As-built reports, the real data-folder listing and the first audit table: [history](../history/workspaces-history.md).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words

The maintainer, 2026-12-09:

1. **"Workspaces and projects."** Every chat lives in a **workspace**. One with no attached folder and one chat is invisible and behaves as a chat always did (implicit). It becomes a visible **project** when a folder is attached, a second chat is added, or the person presses **Make this a project**.
2. **Attached folders** (zero, one or many) are EXTRA working folders for every chat in the workspace. A chat's own `work/` stays its private default.
3. **"Remove all duplicates and make sure we use proper structure."** ONE place per fact.

Decided: **no separate per-folder level.** A workspace has one set of notes; notes about one attached folder go in `notes/<folder>.md` inside it.

Four parts: an audit of duplicated facts (3); one target tree with one module naming every path (4); a prompt loads `me/`, this workspace's notes and this chat, never another chat or workspace (5); a one-time migration by rename, hash-checked, dry-runnable and undoable, with deleting old copies a separate step (9).

## 2. What the data folder looked like (2026-12-09)

Tests use data shaped like this (invented contents): `chats/<id>/` folders, 28 of 34 empty (deleting a chat left its folder); `notebooks/` and `episodes/` at the old place; `memory/` links plus byte-equal copies in `me/`; one old per-folder `NOTES.md`; `sandbox/work/` one disk for every chat; 6 of 8 chats with a `cwd` inside the data folder (5 via `~/.llama-ui-lab`). Lessons: the migration does all moves in one verified run; the app-wide "opened folder" made every chat see the same folder notes, the leak this plan closes.

## 3. Duplicate audit

Canonical = the one place a fact lives; view = code-made file the model reads, never read back; cache = deletable under `index/` or `cache/`; legacy = removed by W7 (9.6). Evidence: [history](../history/workspaces-history.md). Built unless noted.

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


Not memory, left alone: `phoenix/`, `watcher/`, `Margin.app/`, `connector-permissions.json`, `chats.db-wal`/`-shm`.

## 4. The proper structure

### 4.1 Target tree

```
~/.margin/
  chats.db  prefs.json (Margin.* only)  connector-permissions.json
  me/                            the PERSON, seen by every workspace
    ME.md (view)  rules.md progress.md (model may edit)  notes.md notes.jsonl (store writes only)
    history/  jobs/<job>/        jobs with no chat and no project
  workspaces/<ws>/               "llama-ui-lab", "cs329z", or "c-1a2b3c4d" (implicit)
    workspace.json  folders.json [{path,label,added,access}]   store only
    WORKSPACE.md (view)  rules.md progress.md notes.md (project only)  notes/<label>.md  history/
    chats/<chat>/  CHAT.md  rules.md progress.md  pins.jsonl pins.older.jsonl  history/
                   notebook/ episodes/ (views of chats.db, ledger, nodes, tree)
                   work/ (default cwd; versions in work/.versions/)
                   jobs/<job>/  job.json (mirror) rules.md progress.md notes.md notebook/runs.jsonl runs/<t>.json runs/<t>/
    jobs/<job>/                  jobs whose chat was deleted while the project lives on
  schedule/  store-owned, outside every allowed list: jobs.json approver.json tasks.json updates.json catchup.json
  index/ (notebook.sqlite, episodes.sqlite)  cache/ (outputs/ 30 days 500 MB, claude-run/)  [cache]
  trash/<yyyy-mm-dd>/<what>/     deleted projects and emptied implicit workspaces
  migrations/workspaces-v1/      plan.json, journal.jsonl, report.md, chats.db.before-<id>
  logs/  sandbox/ phoenix/ watcher/ Margin.app/   (services' own state)
```

An implicit workspace holds only `workspace.json`, `WORKSPACE.md` and `chats/<chat>/`; its chat loads exactly what it did before workspaces.

### 4.2 Names

- implicit workspace: `c-<first 8 hex of chat id>` (clash adds `-2`). Project: slug of its name frozen at creation, `[a-z0-9-]{1,40}`, unique; renaming changes only `name`. Reserved: `me`, `index`, `cache`, `trash`; `workspaceId: "me"` marks a run chat of a job in `me/jobs/`. Chat/job ids unchanged (`sched-<job>-<run>`, `task-<id>`, `j-xxxxxxxx`). Folder label: the folder's own name, `-2` on a clash; names `notes/<label>.md`.
- A project made from a chat keeps its `c-...` id: renaming a live chat folder is journaled move machinery for no gain and the id is never shown. A project made from the Projects page gets a slug.

### 4.3 One path module

`STORE/chatdirs.py` (`ChatDirs`) is the ONE place that turns ids into paths; it finds a chat through its conversation's `workspaceId` and still finds an unmoved one at `chats/<chat>/`. `workspaces.py` holds the records and `ConversationRules` (gives every new conversation a workspace); `workspaces_migrate.py` is the migration. `allowed_for(conv)` is in 6.1. `store/tests/repo/test_paths_one_place.py` fails if a source file builds `<data> / "chats"` (or notebooks, episodes, workspaces, outputs...) itself.

### 4.4 Who may write what

The model reads and writes `me/rules.md`, `progress.md`, its OWN workspace's `rules.md`, `progress.md`, `notes.md`, `notes/**`, its own chat's `rules.md`, `progress.md`, `work/**`, and (as `jobguard.py`) `rules.md`, `progress.md` of a job whose parent is this chat; attached folders at level *always* (asks at *ask*). It reads only: `me/notes.md`, `notes.jsonl`, `history/`, `*.md` views, `pins*.jsonl`, `notebook/**`, `episodes/**`. It never touches `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db`. The store is the only writer of everything else (full copy before a cut, snapshots to `history/`, `job.json`, `runs/**`, "Keep for all chats" notes) and never writes attached folders.

## 5. What a prompt loads

- **Implicit-workspace chat:** `me/` plus this chat's `rules.md`, `progress.md`, `notes.md` (as before). **Project chat:** `me/`, the workspace's `rules.md`, `progress.md`, `notes.md`, `notes/<label>.md` of each attached folder (while the budget lasts), this chat's files, a short description of each attached folder; never another chat or workspace. **Job run / run chat:** the job's folder, its chat's `rules.md` and `progress.md`, the project's `rules.md` and `progress.md` (Q6); never the parent's notes, notebook, episodes, or other jobs.
- **Notes budget** = 12% of the window (`NOTES_SHARE`, `STORE/limits.py`). Implicit: `me/` 1/3, chat 2/3 (at 32k, ~13,700 chars: 4,600 / 9,200, identical to before). Project: `me/` 1/4, workspace 1/4, chat 1/2 (3,400 / 3,400 / 6,900). Unused share passes to the chat (not in an implicit workspace). A file over its share is cut with "Tidy it now" and a full copy in `history/`; the old 6,000-char `NOTES.md` cap is gone. Folder descriptions are not notes: one cap of 9,000 chars, at most 12 folders; a folder at *ask* is only named (describing it would be reading it). Numbers are served by `GET /api/defaults`.
- **When text changes:** held per chat, read at open, new chat and each compaction (keeps the cached prefix). Another chat's edit arrives at the next compaction; moving a chat or attaching/detaching a folder refreshes at once. `GET /api/memory?conv=` returns notes, descriptions, allowed list and directories; `GET /api/workspace` is gone (desktop menu uses `GET /api/workspace/remembered`, names only).

## 6. Rules

### 6.1 The folder guard

`ChatDirs.allowed_for(conv)` (`guardscope.py`): **allowed:** `me/` (minus `me/jobs/` internals), this chat's folder (minus job internals), this workspace's `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` (read only), the `WORKSPACE.md` view; **inside:** `work/` and attached folders at *always*; **blocked:** everything else in the data folder (other chats and workspaces, `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `chats.db`, and old names `notebooks/`, `episodes/`, `memory/` by text, any case or spelling).

- `workspace.json`, `folders.json` are blocked for reading too (the model reads `WORKSPACE.md`). A chat folder that is a link is not "its own"; a file with a second hard link is refused a write in the data folder. Attaching a folder containing the data folder or home is refused. The shell never uses a grant.
- `store/tests/vectors/folderguard.json` (162 cases) runs through the real HTTP route; the page builds no data-folder path.
- Known limit: the shell is scanned, not fenced (C-166, [shell-fence](shell-fence.md)); search tools follow links inside an attached folder (guard judges only the start path). [SECURITY](../SECURITY.md) says both.

### 6.2 Two workspaces attach the same folder

Allowed. Each keeps its own `notes/<label>.md`; nothing is shared. The attach screen shows "Also attached to <name>". Both may change files at once, as two chats on one folder always could.

### 6.3 Making, promoting, and the implicit workspace

A new chat gets an implicit workspace in the same store call; the store refuses a nonexistent `workspaceId`. It becomes a project on folder attach, a second chat moved or started in it, or **Make this a project**. A project stays a project with one chat and no folder.

### 6.4 Moving a chat between workspaces

`POST /api/workspaces/move {conv, to}` is crash-safe: intent line in `migrations/moves.jsonl`, atomic rename of the chat folder, set `workspaceId`, done line; at start the store finishes any intent not done. An emptied implicit workspace goes to `trash/`; a chat whose `cwd` the new workspace lacks goes back to its own `work/`. Run and task chats follow their job or task and cannot move alone. `POST /api/workspaces/leave` makes a chat a chat of its own again.

### 6.5 Deleting

A chat delete moves its jobs first (to the project's `jobs/<job>/` if still a project, else `me/jobs/<job>/`; `parent` cleared, approval stands); its folder is NOT yet moved to `trash/`. A project delete has one action, **"Keep its chats as separate chats"**: jobs go to `me/jobs/`, notes, `folders.json`, `history/` go to `trash/<date>/`, attached folders never touched ("Delete them too" not offered). Detaching a folder removes the grant, moves `notes/<label>.md` to `history/`, never touches the folder. `trash/` is not emptied (plan said 30 days; no clean-up exists); the delete dialog says so.

### 6.6 Jobs

A chat's jobs live in its folder and move with it; a project can hold jobs whose chat was deleted; `me/jobs/` holds jobs with no chat and no project; `schedule/jobs.json` stays the live list outside the model's reach. Approvals do not change (the signature covers name, instructions, schedule, access). `ChatDirs.job_roots()` scans both job locations.

### 6.7 Search and indexes

`search_chats` (model) sees only its own workspace's chats (Q3, `fts.Scope`, also checked in the page); the person's Search page searches everything. `notebook_search` is per chat. `workspaceId` is indexed.

### 6.8 The conversation record

`workspaceId`: non-null, set by the store at creation; an existing id, or `me` for a run chat of a job in `me/jobs/`. `cwd`: empty means the chat's `work/`, else an attached folder; a path inside the data folder is dropped on write, not refused (the page still sends the chat folder as `cwd` after making a chat); `/cwd <path>` for an unattached folder asks "Attach this folder to the project?". `groupId`: unused by the UI; groups become projects at start (`groups_to_projects.py`).

## 7. The UI

One decision per screen; a row is a title, one short line and at most one status, no row expands in place ([AGENTS](../../AGENTS.md) section 4). A project is a rounded tile with its initial (`ProjectTile`); an implicit workspace shows nothing extra. Built: **Projects** `/projects` (one row per visible project, status only when something is wrong; `go-projects` Cmd+8) and **Project** `/projects/[id]` (tabs Chats, Files, Folders; Rename and Delete on its menu); attach-a-folder (picker, then one question; *Always allow* asks first; shows "Also attached to ..."); chat menu (Make this a project, Move to project, Remove from project; none on run/task chats); delete-a-project (the one question in 6.5); Projects section in sidebar and Home; File > "Open a Folder as a Project…" (Open Recent and Close Folder still drive the older app-wide folder). Not built: Notes and Jobs tabs on the project page; a project section on the Memory page. E2E `desktop/test/projects.mjs` at 1440, 1024, 768, 390. Rules found: remove-folder, move, leave and delete are blocked while a chat of the project replies (`utils/replying-guard.ts`, page-only check); after each change the open chat is re-read (`services/project-sync.ts`), retried once, then an error.

## 8. What changed in memory-v2

- 3.1 tree and load-by-chat rule: replaced by sections 4 and 5; slice 4 and 7d: every path through `ChatDirs`. Slice 5 (Memory page): built without a Projects section; `/memory` is the one place notes are edited. Slice 6 (live notes): built as pins, `scope` `chat`, `workspace` or `me`.
- Slice 7 (promotion): **Keep for this project** and **Keep for all chats** (`POST /api/pins/keep`), a one-time copy into `notes.md` with a file copy to `history/` first; nothing moves up without a press.
- Slice 7c (consolidation): ONE WRITER CALL PER SCOPE, writes only person-level lines into `me/notes.md`, with Undo: the one sanctioned path from one workspace to all others, for facts about the person only. Section 12 (eval): arm W, no leak between workspaces. Pictures change with the slice that changes them (C-165 moves sources to OpenPencil).

## 9. The one-time migration

### 9.1 Shape

`python -m chatstore.workspaces_migrate --data-dir <dir>` is run by a person, never by the store, and holds the store lock. Default: dry run, reads only, writes `migrations/workspaces-v1/plan.json` and `report.md`, prints a plan id. `--apply --confirm <plan id>`: backs up `chats.db` to `chats.db.before-<id>` (SQLite backup API; an older copy moves to the lowest free `.1`, `.2`..., never overwritten or deleted), then runs the plan step by step, each an intent line in `journal.jsonl`, the action, a done line with hashes. `--apply` alone finishes a half-done apply. `--rollback` (before legacy removal only) replays the journal backwards and never restores `chats.db.before` wholesale, so new chats are kept. `--abandon` is the way out when a half-done apply's plan file is lost. `--remove-legacy` is 9.6. Each backup is a full copy and stays until removed. The plan id hashes live files, so Margin must stay stopped between dry run and apply; the store refuses to start while an apply or rollback is half done (message names `--abandon`).

### 9.2 Steps of `--apply`

1. Finish the notebook and episodes move (a target in the way stops that item, listed, never merged). 2. Decide workspaces: each distinct outside `cwd` folder becomes a project with that folder attached and its chats; each old `workspaces/<f>-<hash>/` becomes that folder's project; every other chat gets an implicit workspace; run chats follow their job's chat. 3. Move `chats/<chat>` to `workspaces/<ws>/chats/<chat>` (link left for one release). 4. Move folder notes (`NOTES.md` to `notes.md`, `notes/history/*` to `history/`, non-empty `work/` to `notes/old-work/`). 5. Write `workspace.json`, `folders.json` (folders from `cwd` and saved permissions at level *always*), `WORKSPACE.md`. 6. One transaction: set `workspaceId` on every conversation, clear data-folder `cwd` (old values kept in the journal). 7. Verify: every dry-run-hashed file is at its new path with the same SHA-256, every conversation has a `workspaceId` whose folder exists, nothing overwritten, indexes rebuild; result in `report.md`.

Every step is a rename or one transaction, recorded before and after; `--apply` deletes nothing. It also moves `outputs/` and `claude-run/` into `cache/`. Unmatched old folder notes stay and are listed. Sidebar groups are converted by the store at start (W4c).

### 9.3 What the dry run should show

On a copy of real data, the report lists every planned rename, database change, conflict and legacy item with counts; expected table for the 2026-12-09 listing is in [history](../history/workspaces-history.md).

### 9.4 Rollback

Before legacy removal, `--rollback` undoes the apply the journal names. After it, restore from the backup given to `--remove-legacy`.

### 9.5 Compatibility for one release

Links at `chats/<chat>`, `notebooks/<chat>`, `episodes/<chat>`, `schedule/runs/<job>` stay, the guard refuses those names by text, and `ChatDirs` reads an unmoved place where it is.

### 9.6 Removing the legacy copies (W7, the maintainer's go-ahead, backup first)

Built as W7 (C-241). **It has not run on real data.** `python -m chatstore.workspaces_migrate --data-dir <dir> --remove-legacy --backup <archive> --confirm <plan id> [--dry-run]` refuses unless: the journal's last `finish` is ok and nothing rolled back; the archive is outside the data folder, reads end to end as tar or zip, and holds every file now in the data folder at the same size (store stopped); `remove-legacy.confirmed.json` names this plan and archive; the store lock is free.

It removes only links and empty folders from `chats/`, `notebooks/`, `episodes/` and old `workspaces/<f>-<hash>/` (a folder with a real file stays and is named), plus `memory/`'s links, `MOVED.txt` and files byte-equal to `me/`, `schedule-backups/`, `MIGRATED`, old `search.sqlite`, `approver.json.bak-pre-margin-key` (only when every approved job still verifies), and `LlamaUi.*` settings whose `Margin.*` twin is equal. Top-level `*.log` move into `logs/`. `prefs.json` is rewritten atomically at 0600 after a `prefs.json.before-legacy` copy. The global `workspace.json` is NOT removed. The archive is pinned by path, size and SHA-256; the full check is skipped only to finish a killed run. Known limit: a same-size edit keeping its mtime cannot be told from the archived file without hashing everything. Each removal is a `sourcelog` and `report.md` line; `legacy.jsonl` journals steps. The in-app confirmation screen is not built (`record_confirmation()` in `workspaces_legacy_checks.py` is what its route will call).

## 10. Slices

Each slice was one PR from `main`, test first, stale copies fixed in the same PR; at most 2 builders, one for a high-risk slice; test data in throwaway folders, never `~/.margin`, never ports 8123/8124. W1 data model, paths, migration (high risk, Opus review, built, 14); W2 folder guard (high risk, Opus review, built, 15); W3 loader, prompt budget, arm W eval (built, 16; real-model arm W run not done); W4 projects UI (W4a store routes, W4b folders and menu, W4c chat menu and groups; built, 17; Notes and Jobs tabs not built); W5 notes follow-ups (built, 18); W6 jobs follow chat and project delete (built, 19; chat folder not yet moved to `trash/`); W7 legacy removal (built, not run on real data, 9.6). Order: W1, W2, then W3 and W4, then W5 and W6, W7 last. Definitions of done: [history](../history/workspaces-history.md).

## 11. Risks

Migration vs live store: store lock, runs only while stopped. Half-done migration: journal, resume, `ChatDirs` reads either place, links left. Old `cwd`: W1 clears data-folder ones. Project notes budget smaller (3,400 vs old 6,000 chars): a cut keeps a full copy and tells the model to tidy. Guard misses a path: vectors, Opus review, eval byte check; shell unfenced (C-166). Cross-workspace facts via `search_chats`, sandbox disk or consolidation: Q3; consolidation writes only `me/` with Undo; shared sandbox disk open (D28). Old scripts using `~/.llama-ui-lab`: link stays until the maintainer says.

## 12. Maintainer decisions (2026-12-09)

- **Q1.** `me/` is the one set of global notes; old `memory/` links go with W7; Margin never writes into the other repo. **Q2.** Merge groups into projects (built). **Q3.** `search_chats` searches only its own project's chats (built).
- **Q4.** One sandbox disk per project (disk space, not RAM: one container, a different folder mounted per project). **Not built:** `sandbox/work` is one disk for every chat.
- **Q5.** Attaching and allowing are separate: attaching makes a working folder with no access. Levels: *ask each time* (default), *allow once* (this chat or run only, does not attach), *always allow for this project* (attaches, remembers). Removing a folder revokes its grant; scheduled jobs get only *always* folders; old "always allow" grants became attached folders at *always*. Built (W2, W4).
- **Q6.** A job run reads its project's `rules.md` and `progress.md`, then its parent chat's and its own, no `me/` file (`JobFolders.prompt_block`); a run chat is a chat (same project files and `me/`). Built.
- **Permission rule.** The model reads `me/` and its own project's notes with no prompt; permission is asked only for attached folders, files outside the data folder, and external commands.

## 13. What is not built

- Moving a deleted chat's folder to `trash/`; emptying `trash/` after 30 days.
- Notes and Jobs tabs on the project page; a Projects section on the Memory page.
- The in-app confirmation for `--remove-legacy`, and a run of it on real data.
- One sandbox disk per project (Q4). The store start-up offer to run the migration review.
- The real-model arm W run (the level-kept metric of memory-v2 12.1 is not reproduced by arm W).
- Redrawing `mem-04-folders` and `security-01-trust-boundaries` (need OpenPencil); nothing in the security picture is false.
- A running job whose folder moves finishes writing through the new path; not guaranteed for a run caught mid-rename.

## 14. Slice W1: data model, paths, migration

Tests: `store/tests/workspace/test_workspaces.py`, `test_workspaces_migrate.py`, `test_paths_one_place.py`. `ChatDirs` names every path; `workspaces.py`, `workspaces_plan.py`, `workspaces_migrate.py`; `desktop.log` and `summary-model.log` go to `logs/`. Differences from the plan: a `cwd` inside the data folder is dropped on write, not refused; `--apply` needs `--confirm <plan id>`; the store (not the migration) runs the 3c job migration at start; a conversation saved before keeps no `workspaceId` until the migration places it. Review fixes: rollback follows the plan on the journal's begin line; the store refuses to start while half done; case-only name differences count as taken; `--abandon` for a lost plan file.

## 15. Slice W2: folder guard

Tests: `store/tests/sandbox/test_folderguard_vectors.py` (`vectors/folderguard.json`), `test_folderguard_workspaces.py`; page tests `no-data-folder-paths`, `folder-scope`, `folder-guard`. `ChatDirs.workspace_of` and `allowed_for`; `guardscope.py` keeps a path only if straight (no link on the way); `jobguard.py` judges rules in both layouts (before W2 a write to `episodes/node-NN.md` or `pins.jsonl` of a moved chat was not refused). `folderguard.py` refuses old names by text before following any link. `POST /api/folderguard/allow {convId}` attaches the folder at *always*. The model may write only `me/rules.md` and `me/progress.md` directly under `me/`; look-alike names (`me/jobſ/`) are Unicode-folded. Not done: shell unfenced (C-166).

## 16. Slice W3: loader and prompt

Tests: `test_workspace_isolation.py` (byte checks over `GET /api/memory?conv=` with planted markers), `test_memory_golden.py`, `test_memory_eval_workspaces.py` (arm W, offline). `memory.py`, `memory_scopes.py` read three scopes; `memory_folders.py` describes attached folders under one cap; `limits.py` holds the split. A workspace file is read only if a plain file inside the workspace folder; the old per-folder `NOTES.md` only for a chat with no workspace yet. Not done: real-model arm W run.

## 17. Slice W4: projects UI

Tests: `test_workspace_ops.py`, `test_workspace_routes.py`, `projects-w4.test.ts`, `desktop/test/projects.mjs`; see [UI-CHANGES](../UI-CHANGES.md) "Projects". W4a added the store routes (`workspace_ops.py`, `workspace_reads.py`, `workspace_folders.py`, `workspace_routes.py`; `GET /api/workspaces` lists only visible projects). W4b: attach by hand, level change, remove, the permission card's "Always allow for this project", File > "Open a Folder as a Project…". W4c: chat menu; groups removed from the UI; `groups_to_projects.convert` at start; a move holds the chat's place in `ChatDirs` (`hold`) so a mid-move request never recreates the old folder.

## 18. Slice W5: notes follow-ups

Tests: `test_workspace_notes.py`, `test_notebook_restore.py`, `test_notebook_rebuild.py`, `test_pins_keep.py`. `worknotes.py` replaced by `workspace_notes.py`: a project's `notes.md` is made from the template when a chat opens, never over an existing file; a compaction copies it to `history/`; nothing writes `NOTES.md`. Keep for this project / all chats in `pins_keep.py`; still open from pins plan P8: the reply line's "Keep for all chats" offer. Notebook rebuild (D11): [NOTEBOOK](../NOTEBOOK.md).

## 19. Slice W6: jobs follow chat and project delete

Tests: `test_job_follow_delete.py`, `_review.py`, `_round2.py`. (The first version numbered this section 18 as well.) `jobmoves.py` holds every job-folder move for a delete, all or nothing (a failure renames the done ones back); a destination that exists is never written into; a job id in two folders is never moved. A chat delete is recorded first (`migrations/job-detach.jsonl`) and only a recorded delete is finished at start; a link on a source or destination is refused. A project delete moves its jobs LAST, so a failed chat move leaves the project whole; if jobs cannot move, the project is not deleted.

