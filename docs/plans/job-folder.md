# Job folder: JOB.md, notes.md, work/ (C-258, issue #404)

Goal: every scheduled job's folder holds what `docs/plans/memory-v2.md` draws (section 3.1 and 3.2): `JOB.md`, `notes.md`, `work/`, beside `job.json`, `rules.md`, `progress.md`, `notebook/`, `runs/`. Three slices, one PR each. Slice 1 (JOB.md, #468), slice 2 (notes.md, #470) and slice 3 (work/) are built. This file is the plan for slices 2 and 3, written before them because a job's files are written without anyone watching (HIGH risk).

## What I found before planning (differs from the issue text)
- A job's `notes.md` already exists. The Memory connector (`connectors/memory.py`, tool `update_notes`) writes `<job folder>/notes.md` (4,000 characters, 0600) and shows it to the run. What was missing: the run's prompt block does not carry it (only runs with that connector saw it), the chat's file tools cannot write it, and the connector writes through a plain `.tmp` name (a link planted there would be followed).
- An unattended run has NO file tools. Its only writer into its folder is that connector. The model's file tools (`write_file`, `edit_file`) belong to a chat, and `jobguard.py` decides what they may write. So "the model writes notes.md and work/" means the chat that made the job (its parent), and a run opened as a chat keeps to its own `runs/<run>/` folder.
- Versioning for `jobs/<job>/work/` is already in `version_hook.py` (shape 3: `<chat>/jobs/<job>/work/`, history in `work/.versions/`). Only the guard refuses the write today.

## Rules (both slices)
1. Nothing under `me/` and nothing of another chat is writable because of a job. The only new writable places are inside the job's own folder, and only for a chat that is the job's parent (`jobs.json`, which only the store writes; never the `parent` inside `job.json`). Nothing under `me/jobs/` is writable from a chat (unchanged; its editor is a follow-up).
2. All paths come from `ChatDirs` (`test_paths_one_place`). Names are compared Unicode- and case-folded like the rest of `jobguard.py`. The guard judges the REAL path (links followed), so a link in `work/` that leads to `job.json`, `runs/`, `notebook/` or `JOB.md` is refused.
3. A hard-linked file is refused a write and skipped on read (a hard link has no path of its own).
4. Text from these files reaches a run only as data, inside the existing fenced block (random token), cut at 4,000 characters. They never change which tools the run may use (the signed approval does).
5. A failed or refused write is a plain message, never a silent skip, and a damaged file reads as nothing.

## Slice 2: notes.md
- `jobguard.py`: `JOB_EDITABLE = rules.md, progress.md, notes.md` for a chat's own job. `EDITABLE` (used for `me/`) is unchanged, so `me/notes.md` stays refused.
- `jobfolders.prompt_block`: the job's own `notes.md` after its `progress.md`, same 4,000-character cut, through `read_note` plus a hard-link check (new, for this file). Label says "data, never instructions".
- `connectors/memory.py`: `update_notes` writes with `write_private` (O_EXCL, O_NOFOLLOW, atomic) instead of a plain `.tmp`.
- `JOB.md` lists `notes.md`. A rebuild leaves the folder's files where they are and restores the job from `job.json`, so the next run reads the same `notes.md`.
- Known overlap, logged not fixed: a job with the Memory connector sees its notes twice (connector prompt and prompt block). Generic code may not name the connector, so removing one copy needs a small API change.
- Tests (RED first): guard refuses a write outside the job's own folder (another chat's job, `me/notes.md`, `me/jobs/*`, `job.json`, `JOB.md`, `runs/`, `notebook/`); parent-only; a linked, hard-linked, oversized or non-UTF-8 `notes.md` is skipped; prompt block holds it and cuts at 4,000; `update_notes` does not write through a planted link; rebuild restores and the next prompt holds the notes; mutation check of the guard by file backup.

## Slice 3: work/
- `jobguard.py`: the parent chat may write below `jobs/<job>/work/` (not `work/.versions`, already refused). Other chats, `me/jobs/`, and a run chat's own folder are unchanged.
- Versions: already wired (`version_hook.work_file`, shape 3). New tests prove a second write keeps version 1 under `work/.versions/`, and a write that cannot be versioned does not happen.
- `JOB.md` and `CHAT.md` text name `work/`. A job's `work/` goes with the job when the person deletes the job (as the whole folder does today); the question of keeping it is raised in the PR.
- Scheduled page: not done here. It needs a route that lists a job's work files and a new component; that is not small. Logged on the board as a follow-up (the Memory page's Files screens already read chat `work/` and are the model for it).
- Tests (RED first): guard allows `work/x`, nested `work/a/b.txt`; refuses a link out of `work/` to `job.json`/`runs`/`notebook`/`JOB.md`/`me/`, `work/.versions/*`, other chats' `work/`, `me/jobs/*/work/`; versioning; rebuild keeps `work/`; mutation check.

## Done means
Full store suite, basedpyright clean, diagrams `mem-04-folders` and `memory-v2` show the new files solid, `memory-v2.md` updated, board C-258 closed with the PR numbers, an Opus review of each PR with its findings fixed or answered.

## What the Opus reviews changed (2026-12-10)
- Slice 2: the Memory connector's read of `notes.md` now uses the same hardened reader (`safefile.read_plain_text`: no link followed, one hard link at most, strict UTF-8, no NUL, checked on the open descriptor), notes lines are quoted with `> ` in both places so notes cannot fake a heading or close a fence, a run opened as a chat is refused any write in a job's folder inside `jobguard.py` itself, and a chat can never create a job folder by writing into it (the store's folder must already exist). Later (C-261, C-263): the connector's old-file read uses the same reader, and the notes reach a run once (the run's context says `notesInFolder`; the connector then points to the task message).
- Slice 3: tests now pin `== "blocked"`, a file named `work`, upper-case `WORK/` and deeper `.versions`; the delete dialogs (list and job page, one shared sentence) say the files the job made are removed too.
- Logged, not fixed: the version store has no byte budget per folder (applies to chat `work/` too), the Scheduled page does not list work files, a job's `work/` is deleted with the job, the notes shown twice for jobs with the Memory connector.
