# Workspaces and projects: history

The plan is [docs/plans/workspaces.md](../plans/workspaces.md). This page keeps what the plan no longer needs (C-283): the listing of the data folder, the first duplicate audit, the legacy-removal notes, the slice table, the maintainer's answers and the "as built" reports of W1 to W6. It is a log of 2026-12-09 to 2026-12-10; where it disagrees with the code, the code and the plan win.

Known differences from the code today:

- The folder-guard vector file has 162 cases now, not 116.
- "Not done" lines in the W1 to W6 reports were later closed or restated in the plan's section 13.
- Two sections were numbered 18; the second (W6) is section 19 in the plan.
- The first text of 9.6 lists the global `workspace.json` among the removed files; it is NOT removed.
- The old D6 row and section 6.5 promised a deleted chat's folder goes to `trash/` and is emptied after 30 days. Neither is built.

## 2. What is on the Mac today (real listing, 2026-12-09)

`~/.margin/` (with `~/.llama-ui-lab` a link, the old name) held: `chats.db` (25 conversations: 13 run chats, 1 task chat, 0 groups); `chats/<id>/` x34 all EMPTY (28 have no conversation: deleted chats leave their folder); `notebooks/` x4 and `episodes/` x2 not yet moved; `memory/rules.md` and `progress.md` as LINKS into the CS329Z repo, with byte-equal copies in `me/`; `workspaces/llama-ui-lab-644c3063/` (folder notes, no chat uses it); `schedule/` (2 jobs, both with `parent`; 30 run files at the old place, #102 not merged); one shared sandbox disk `sandbox/work/` for EVERY chat; logs at the top level and in `logs/` (`store.log` in both); not-memory folders `phoenix/`, `watcher/`, `Margin.app/`.

Of 8 conversation `cwd` values, five point inside the data folder by the old name, one by `~/.margin/chats/...`, two at the outside folder `CS329Z`. Two conclusions. The live store had not run the 3a moves, so the migration does them as its first steps in one verified run. And the "opened folder" was app-wide (`workspace.json`, `GET /api/workspace`, `folderText`), not per chat: every chat saw the same folder notes. That is the leak this plan closes.

## 3. Duplicate audit (the first table)

Each candidate was checked against the code and the listing. Outcomes (D1 to D28), by decision:

- **Moved into the workspace layout by W1:** notebooks and episodes (D1, D2), folder notes into workspace `notes.md` plus `notes/<folder>.md` (D4), `history/` under one name (D25), logs into `logs/` (D27), `outputs/` and `claude-run/` into `cache/` (D12, D19), `schedule/runs/` into the job folder's `runs/` (D13, #102). The old path is refused by name in the guard until removed.
- **One truth, others are views or caches:** `me/` is canonical and `memory/` links go (D3, Q1); the compaction node in `chats.db` over `episode-NN.summary.md` (D10); `chats.db` over notebook logs and transcripts (D11: W5 adds a rebuild, since nothing rebuilt a lost log and sync sends only the latest 200 messages); `schedule/jobs.json` over the `job.json` recovery mirror (D14: there is NO `approvals.json`; approval lives in each job entry); the job folder's `notes.md` over `schedule/notes/<job>.txt` (D15, W6; the path is not in the approval signature); the three search indexes are derived and kept (D21); `pins.jsonl` replaces chat-level `notes.md` and its hand-edit import is dropped, since the store is the only writer and the file tools are refused on it (D9); a run chat and its run record hold different facts (D26).
- **Rewritten or removed:** conversation `cwd` values inside the data folder become empty, meaning the chat's own `work/` (D7: W1 journals the old values; the store refuses a new one); the global `workspace.json` is replaced by each workspace's `folders.json` (D17); "always allow" grants join `folders.json` (D18, Q5); limits and the guard's allowed list defined on both store and UI come from the store (D22, W2 and W3); `LlamaUi.*` prefs keys go once their `Margin.*` twin exists (D23); sidebar groups merge into projects (D24, Q2); `MIGRATED` and the `~/.llama-ui-lab` link go only with the maintainer's go-ahead (D20); orphan chat folders: empty ones deleted, non-empty to `trash/` (D6); `schedule-backups/` and `approver.json.bak-pre-margin-key` removed after backup (D14, D16).
- **Open then:** the shared sandbox disk is a leak between workspaces (D28, Q4); empty `work/` folders removed, non-empty moved to `notes/old-work/` (D5).

### 9.3 What the dry run should show on this Mac

A project **cs329z** (2 chats), a project **llama-ui-lab** (0 chats, `NOTES.md` kept as `notes.md`, 1 history snapshot); 13 run chats placed under their jobs; every other conversation in its own implicit workspace; 4 notebook and 2 episodes folders moved; 6 `cwd` values cleared; 28 empty orphan chat folders and 1 orphan notebook and episodes folder listed as legacy. A run chat whose job parent was never found is listed, not guessed.

### 9.6 Removing the legacy copies: W7 review notes

`--remove-legacy --backup <file>` refuses unless the apply verified clean, the backup exists and opens, and the person confirmed in the app. It removes the compatibility links, old `notebooks/`, `episodes/`, `chats/` (only links and empty folders), `memory/`, `workspaces/<f>-<hash>/` leftovers, `schedule-backups/`, `schedule/runs/` links, `approver.json.bak-pre-margin-key` (after every approved job still verifies), `outputs/` and `claude-run/`, top-level logs (moved to `logs/`), `MIGRATED`, `LlamaUi.*` keys with an equal `Margin.*` twin, old `search.sqlite` files. `~/.llama-ui-lab` stays unless the maintainer says so. Each removal is a `sourcelog` line and a `report.md` line.

**Built as W7 (C-241), not yet run on real data:** `python -m chatstore.workspaces_migrate --data-dir <dir> --remove-legacy --backup <archive> --confirm <plan id> [--dry-run]`. It refuses unless the journal's last `finish` is ok with no rollback, the backup is OUTSIDE the data folder, reads end to end and holds every file at the same size (store stopped), a confirmation file names this plan and backup, and the store lock is free. A folder with a real file stays and is named. Journal `legacy.jsonl` (intent then done); a rerun finishes what is left. Review fixes (PR 185): a `LlamaUi.*` key goes only when equal to its twin as canonical JSON (`toolsources/mcp.py` still reads `LlamaUi.config`); "a second copy" means a different file by device and inode; the archive is pinned by path, size and SHA-256; `prefs.json` is rewritten 0600 atomically after `prefs.json.before-legacy`; the full backup check is skipped ONLY to finish a killed run, and then every file still to be removed must be in the archive with the same kind, size and time. Known limit: a same-size edit that keeps its modification time is not seen without hashing every file. **Deleted with the archive as the only copy:** `schedule-backups/`, `MIGRATED`, the key backup, old `search.sqlite` files, equal `LlamaUi.*` keys. **The global `workspace.json` is NOT removed** (the store default and the desktop menu use it). The in-app confirmation screen and route are NOT built (`record_confirmation()` in `workspaces_legacy_checks.py` is what it will call).

## 10. Slices (the first table)

Each slice is one PR from `main`, RED test first, numbers in the PR, at most 2 builders (one for HIGH). Test data is shaped like the real tree, in throwaway folders; never `~/.margin`, never 8123 or 8124.

| # | Slice | Definition of done |
|---|---|---|
| W0 | **This plan** | merged after the maintainer's answers |
| W1 | **Data model, paths, migration** (HIGH; Opus review) | on a copy of the real data folder (store stopped): 100% of files hash-equal after apply; 0 conversations without `workspaceId`; the crash test passes at every step; dry run changes nothing; rollback restores the tree hash; the dry-run report read by the maintainer before the live apply |
| W2 | **Folder guard** (HIGH; Opus review) | the guard table holds in 100% of a vector file (at least 40 cases); 0 hard-coded data-folder paths in the UI; SECURITY.md updated; shell limit (C-166) stated, not claimed fixed |
| W3 | **Loader, prompt, eval arm "no leak between workspaces"** | a request for a chat in A holds 0 bytes of B's notes or chats; an implicit-workspace request is byte-identical to today's; arm W, real model, 3 seeds: 0 other-workspace bytes in 100% of requests, and asked about the other project's fact the model says it does not have it in at least 9 of 10 runs per seed |
| W4 | **UI: projects** | e2e at 1440 and 390 in real Electron: each flow completes, no overflow, 44 px targets |
| W5 | **Notes follow-ups**: `worknotes.py` retired, "Keep for this project", notebook rebuild | snapshot lands in `history/`; no code path writes `NOTES.md`; a deleted notebook log is rebuilt with every message |
| W6 | **Jobs follow-ups** | deleting a chat in a project keeps its job running from `workspaces/<ws>/jobs/`; deleting the project moves it to `me/jobs/`; a real two-run sequence still resumes |
| W7 | **Legacy removal** (maintainer's go-ahead) | refuses without a verified apply, a readable backup and the in-app confirmation |

Order: W1, W2 (HIGH, one builder each, in turn), then W3 and W4, then W5 and W6, W7 last. Memory-v2 slice 5 waits for W4.

## 12. Open questions (with the first recommendations)

**Maintainer answers (2026-12-09).** Q1: `me/` is the one. Q2: merge groups into projects. Q3: `search_chats` searches only its own project's chats. Q4: yes, one sandbox disk per project (disk space, not RAM: one container, a different folder mounted per project). **Q5: attaching a folder and allowing it are two separate things.** Attaching makes it a working folder and gives no access. Access has three levels: *ask each time* (default), *allow once* (this chat or run only; does NOT attach), *always allow for this project* (attaches and remembers). Removing a folder revokes its grant. Scheduled jobs get only *always allow* folders. Old "always allow" grants become attached folders at *always*. **Q6: yes**, a job run reads its project's `rules.md` and `progress.md` and `me/`. **Permission rule (2026-12-09):** the model reads `me/` and its own project's notes with no prompt; permission is asked only for (1) attached folders and files outside the data folder and (2) running external commands.

The questions: Q1 which global notes you edit; Q2 merge sidebar groups into projects; Q3 may `search_chats` cross projects; Q4 isolate the sandbox disk per project; Q5 "Always allow" as a separate list or attach; Q6 should job runs read the project's notes.

## 13. Stale copies updated in this PR

Fixed in the plan PR: `docs/plans/memory-v2.md` 3.1, 6.1, 8.1, 13; `docs/ARCHITECTURE-MEMORY.md`; `docs/README.md`. Left to the slices that change the code: `STORE/digest.py` docstring (W1, done), `worknotes.py`, `workspace.py`, `docs/DESKTOP.md`, `docs/UI-CHANGES.md:211`, `docs/SECURITY.md:24` (W3, W5), the pictures (W1 to W3).

## 14. Slice W1: what was built (2026-12-09)

Branch `feat/workspaces-w1`. `ChatDirs` names every path and finds a chat through its conversation's `workspaceId`, falling back to the old `chats/<chat>/` until moved. `workspaces.py` holds the records (`workspace.json`, `folders.json`, `WORKSPACE.md`), the slug rules and `ConversationRules`, which `Store` runs on every conversation write: a NEW conversation gets a workspace (the one it names, an implicit `c-<8 hex>`, or for a run chat its job's chat's, else `me`), a stored one keeps its own, a `cwd` inside the data folder is never stored. `workspaceId` is an indexed field. `workspaces_plan.py` and `workspaces_migrate.py` are the migration.

**Running the migration (never automatic).** Quit Margin and the store first (the plan id hashes the live files). `python -m chatstore.workspaces_migrate --data-dir ~/.margin` is a dry run: it changes nothing outside `migrations/workspaces-v1/`, prints a plan id, and writes `report.md` (counts and names, never contents; `--folder PATH` for folder notes it could not match). Then `... --apply --confirm <plan id>`: refuses if anything changed since the dry run; copies `chats.db` to `chats.db.before-<plan id>`, journals every step, moves by rename only, checks every SHA-256. If interrupted, run `--apply` again. `--rollback` undoes the apply the journal names (chats made since are kept). `--abandon` sets a journal aside when `plan.<id>.json` of a half-done apply is lost: nothing is moved back, the store can start.

**Differences from the plan.** A `cwd` inside the data folder is dropped on write, not refused (the page still sets it until W3). `--apply` needs `--confirm <plan id>`. The migration leaves `memory/`, top-level logs, `workspace.json` and `prefs.json` to W7 and moves `outputs/` and `claude-run/` into `cache/`. Old folder notes are matched by name and hash; unmatched ones stay and are listed. Folders attached from a `cwd` or saved permission get `access: "always"` (what they were allowed before). Q2's group conversion is NOT in W1.

**Review fixes (PR #128, Opus; second review).** Rollback follows the plan named on the journal's begin line and walks back one apply at a time; the store refuses to start while a migration or rollback has a begin line and no finish; names differing only in case count as taken; an imported chat's unknown `workspaceId` is dropped; one writer lock covers every conversation write; reserved ids (`me`, `index`) are never a workspace folder.

**Not done in W1.** The start-up offer to run the review (W4), move between workspaces and delete to `trash/` (W4, W6), `--remove-legacy` (W7), the guard's new list (W2), redrawing `mem-04-folders`.

## 15. Slice W2: what was built (2026-12-09)

Branch `feat/workspaces-w2`; vector file `store/tests/vectors/folderguard.json` (116 cases through the real HTTP route).

- `ChatDirs.allowed_for(conv)`: `me/`, the chat's folder, and its workspace's `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/`, `WORKSPACE.md`. A chat with no workspace gets the old two places. `guardscope.py` is the one place the list is made; a path is kept only if straight (no link on the way or at its end).
- `jobguard.py` rules now apply in BOTH layouts. **Before this they were not judged for a chat folder in a workspace** (the zone test looked only under `chats/`). Writes inside a workspace folder are refused except `rules.md`, `progress.md`, `notes.md`, `notes/**`; a regular file with a second hard link is refused a write anywhere in the data folder.
- `folderguard.py` refuses the old names (`notebooks/`, `episodes/`, `memory/`) by text before any link is followed, in any case or Unicode spelling.
- Grants: `POST /api/folderguard/allow` takes `convId` and attaches the folder at `always`; the old settings list serves only a chat with no workspace. A folder at `ask` is a working folder and asks; "allow once" is never stored, so a scheduled job uses only `always` folders. The shell never uses a grant.
- `GET /api/memory?conv=` returns `allowed` and `aliases`; the page builds no data-folder path.

**Decisions.** `workspace.json` and `folders.json` are blocked for reading too (the model reads `WORKSPACE.md`); workspace `history/` is read only; a folder at `ask` asks.

**Not done.** The shell is still unfenced (C-166). `me/history/` and `me/notes.md` are still writable by the file tools. The UI to change or detach a folder's level is W4.

**Review fixes (Opus, #136).** `me/jobſ/` (long s) no longer bypasses `me/jobs/` rules: names are Unicode-folded (`_fold`). The model may write only `me/rules.md` and `me/progress.md` directly under `me/`. Attaching a folder that CONTAINS the data folder, or home, is refused. Search tools follow links inside an attached folder (the guard judges the start path only): in SECURITY.md, boarded, not closed.

## 16. Slice W3: what was built (2026-12-09)

Branch `feat/workspaces-w3`; golden `memory-implicit.json` captured from origin/main e39271a BEFORE the loader change.

`memory.py` + `memory_scopes.py`: three scopes (me, workspace, chat). An implicit workspace has no workspace notes and keeps today's split exactly (1/3, 2/3; an unused `me/` share is NOT passed on, so bytes stay identical); a project splits 1/4, 1/4, 1/2 and passes the unused part of the first two to the chat. A run chat reads its project's `rules.md` and `progress.md` (Q6). `memory_folders.py` describes attached folders plus the chat's `cwd` under one 9,000-character cap; a folder at `ask` is only named (describing is reading). `limits.py` serves the split and folder caps in `GET /api/defaults`. `GET /api/workspace` is removed; the desktop menu's remembered folder moved to `GET /api/workspace/remembered`. `search_chats` is scoped in the store (`fts.Scope`) and the page.

**Decisions.** The legacy `NOTES.md` loads only for a chat with NO workspace yet, from its own `cwd` under the old cap (maintainer decision); never the app-wide folder. At most 12 folders described, labels up to 80 characters. Unscoped `GET /api/search/messages` and `GET /api/workspace` remain reachable by the unfenced shell (C-166). The page keeps its own `CHARS_PER_TOKEN` (D22 partly open).

**Not done.** The real-model arm W run; the level-kept metric of memory-v2 12.1. `mem-05-notes-budget` was redrawn on 2026-12-10.

## 17. Slice W4a: what was built (2026-12-09)

Branch `feat/workspaces-w4`. W1 to W3 had no HTTP routes for move, delete, promote or detach, so W4a added `workspace_ops.py`, `workspace_routes.py`, `Workspaces.rename` and `detach`. Real app check `desktop/test/projects.mjs` (81 checks at 1440, 1024, 768, 390). See `docs/UI-CHANGES.md` "Projects".

**Differences from the plan.**
- A project made from a chat keeps its workspace id (`c-...`); the folder is not renamed (a live rename is the journaled move machinery for no gain; the id is never shown).
- `go-projects` is Cmd+8 (Cmd+7 is Memory's).
- Delete offers one action, "keep the chats"; "delete them too" comes with W6 (a second decision on one screen otherwise).
- The trash is not emptied after 30 days; the dialog says only that Margin does not empty it.
- The project page's Notes and Jobs tabs are not built (no stubs).
- `GET /api/workspaces` lists only VISIBLE projects.

**W4b.** Attach by hand; level change (Always allow asks first); remove (grant goes with the entry); the permission card's second button reads "Always allow for this project"; File > "Open a Folder as a Project...". Open Recent and Close Folder still drive the older app-wide folder and go with W7.

**W4c.** Chat menu: Move to project, Remove from project (`POST /api/workspaces/leave`). Sidebar groups removed; `groups_to_projects.convert` runs at start: each group with chats becomes a project (id from the group's name plus a mark of the group's id, so a rerun finds it), and the group row goes once every chat is placed. After Opus review: the open chat is re-read after a move, leave, delete and folder removal; a move holds the chat's place in `ChatDirs` so a request mid-move never recreates the old folder; `leave` is refused for the only chat of a folder project; a part-way move is undone first; removing a folder is blocked while a chat of the project replies (`utils/replying-guard.ts`; the store cannot tell, so the page checks). "Allow once" never attaches.

## 18. Slice W5: what was built (2026-12-09)

Branch `feat/workspaces-w5`.

- **`worknotes.py` is gone; `workspace_notes.py` replaces it.** A project's `notes.md` is made from the template when one of its chats is opened, never over an existing file; an unedited template is left out of the prompt. A compaction copies `notes.md` into `history/` (D25) for the chat's own project only. No code writes `NOTES.md`. A chat with no workspace gets its `cwd` folder's old `NOTES.md` read-only.
- **Keep for this project / Keep for all chats** (pins P8): `POST /api/pins/keep {conv, id, to: project|me}` (page token) copies an active pin's words into the project's `notes.md` (a chat in a project only) or `me/notes.md`, once (marker `<!-- pin <chat>/<pin> -->`), after copying the file to `history/`. The pin stays where it is. Still open from P8: the reply line's offer and slice 7c reading pins.
- **Notebook rebuild (D11):** a log with fewer entries than the chat has user, assistant and tool messages in `chats.db` is rebuilt from all of them in time order through `Notebook.sync` only (after a sync, before any read, and on `POST /api/notebook/rebuild {conv}`). A short log is set aside as `log.before-rebuild-<time>.jsonl`.
- **Differences:** snapshots are named `notes-<time>-<label>.md` (no file carries the retired name); `worknotes.mjs` was removed and its checks moved to store tests.

## 18. Slice W6: jobs follow chat and project delete (2026-12-10)

Branch `feat/w6-jobs`. `jobmoves.py` holds every job-folder move for a delete.
- **Chat delete.** Each job moves by rename to `workspaces/<ws>/jobs/<job>/` when the workspace is still a project after the delete (named, has an attached folder, or two or more chats left), else to `me/jobs/<job>/`. Then `parent` is cleared (not in the fingerprint: approval stands).
- **Project delete.** Chats become separate chats first; then its `jobs/` folders (and live jobs in a deleted chat's leftover folder) move to `me/jobs/`, LAST, all or nothing. If that fails, the project is not deleted, nothing is lost and the person is told.
- **All or nothing.** `move_all` renames each folder and renames the done ones back on a failure. An existing destination is never written into: a project delete stops with a plain message; a chat delete leaves the job and its `parent`, and the next start tries again. A job id found in two folders is never moved.
- A run of a project-kept job reads the project's `rules.md` and `progress.md` (Q6) then its own.
- **Open.** A job running while its folder moves is not guaranteed if caught mid-rename. The deleted chat's own folder is still not moved to `trash/`.
- **Review fixes (Opus, two rounds).** A project delete moves a deleted chat's leftover live jobs to `me/jobs/`; every move refuses a link on the source or destination; start-up no longer treats "no row in the store" as "deleted" (a chat delete is recorded first in `migrations/job-detach.jsonl`, and only a recorded delete is finished); a run ending after its chat was deleted can no longer rename the job back; the journal ends a torn last line, flushes, uses random ids and keeps only open intents at start; a failing store check during a run end counts the chat as gone (the job stays put).

## Old plan lines kept verbatim (C-283 step 2 check)

Shortened in C-484; the word-for-word copy is in git at origin/main commit cabcfd23. Facts from the plan's old lines that name code, routes and commands (line numbers then pointed at code of that time):

- `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. Code read on `origin/main` f08c20e plus PR #102 (open). The data folder was listed read-only on 2026-12-09 (names, sizes, counts, hash equality only).
- Maintainer decision: **no separate per-folder level** (`folders/<folder>-<hash>/`); a workspace has one set of notes, and things only about one attached folder go in `notes/<folder>.md`. `workspaces/llama-ui-lab-644c3063/` becomes the workspace `llama-ui-lab` with its `NOTES.md` text kept.
- Migration CLI: `python -m chatstore.workspaces_migrate --dry-run / --apply / --rollback / --remove-legacy`; the store also offers it at start ("Margin needs to reorganise its folders. Review") and does nothing until the person agrees. It holds the store lock (`instance.py`).
- Other modules stop building their own paths; a test greps `STORE/` for `/ "chats"`, `"notebooks"`, `"episodes"`, `"workspaces"`, `"outputs"` outside `chatdirs.py`.
- `GET /api/memory?conv=` returns notes text, attached folders' descriptions, folder paths, the allowed list and directories; the UI's global `folderText`, `folderPath`, `folderNotesDir` are removed.
- Moving a chat: rename `workspaces/<from>/chats/<conv>` to `workspaces/<to>/chats/<conv>` (one disk: atomic); its `work/`, notes, notebook, episodes and jobs' folders move with it. Planned chat delete (`trash/`, kept 30 days, not built): jobs move first, then the folder.
- `search_chats` (the model) searches the other chats of THIS workspace (Q3); the Search page searches everything. `workspaceId` is an indexed conversation field.
- **Projects** `/projects`: one row per project (tile, name, "4 chats · 2 folders", a red "Folder missing" dot only when wrong; empty "No projects yet"); shortcut `go-projects` (Cmd+8).
- Memory page (slice 5) was built 2026-12-09 without the Projects section (arrives with W4); planned: **About you**, **Projects**, **Chats** not in a project.
- Pictures `mem-04-folders`, `mem-05-notes-budget`, `security-01-trust-boundaries` and `memory-v2-architecture.svg` are redrawn by the slice that changes what they show.
- Known limit carried over, not fixed in the guard slice: the shell is scanned, not fenced (C-166, found in the #102 review).
- Trash rule (planned): a chat delete moves its jobs first, then its folder to `trash/<date>/<chat>/`, kept 30 days; the confirmation names what goes (messages, N files in `work/`, its notes) and what stays (its jobs).
- The live store and the migration never run together (the migration holds the store lock).
- The cs329z migration listing: a project **cs329z** (CS329Z folder attached, 2 chats); a project **llama-ui-lab** (0 chats, `NOTES.md` kept as `notes.md`, 1 history snapshot); 13 run chats placed under their jobs; 4 notebook and 2 episodes folders moved; 6 `cwd` values cleared; 28 empty orphan chat folders and 1 orphan notebook and episodes folder listed as legacy.
