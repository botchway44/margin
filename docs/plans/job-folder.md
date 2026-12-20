# Job folder: JOB.md, notes.md, work/ (C-258, issue #404)

Goal: every scheduled job's folder holds what `docs/plans/memory-v2.md` draws (3.1 and 3.2): `JOB.md`, `notes.md`, `work/`, beside `job.json`, `rules.md`, `progress.md`, `notebook/`, `runs/`. Three slices, one PR each, all built: slice 1 (JOB.md, #468), slice 2 (notes.md, #470), slice 3 (work/). HIGH risk (job files are written unwatched).

## What I found before planning (differs from the issue text)
- A job's `notes.md` already existed: the Memory connector (`update_notes`) wrote it (4,000 characters, 0600) through a plain `.tmp` name (a planted link would be followed), and only runs with that connector saw it in their prompt.
- An unattended run has NO file tools; only that connector writes into its folder. The chat file tools belong to a chat and `jobguard.py` decides what they may write. So "the model writes notes.md and work/" means the chat that made the job (its parent); a run opened as a chat stays in its own `runs/<run>/`.
- Versioning for `jobs/<job>/work/` already exists (`version_hook.py` shape 3, history in `work/.versions/`); only the guard refused the write.

## Rules (both slices)
1. Nothing under `me/` and nothing of another chat is writable because of a job. New writable places are only inside the job's own folder and only for the job's parent chat (from `jobs.json`, which only the store writes; never the `parent` in `job.json`). `me/jobs/` stays unwritable from a chat.
2. All paths come from `ChatDirs`. Names are compared Unicode- and case-folded. The guard judges the REAL path, so a link in `work/` to `job.json`, `runs/`, `notebook/` or `JOB.md` is refused.
3. A hard-linked file is refused a write and skipped on read.
4. Text from these files reaches a run only as data, in the existing fenced block (random token), cut at 4,000 characters; it never changes the run's tools (the signed approval does).
5. A failed or refused write is a plain message, never a silent skip; a damaged file reads as nothing.

## Slice 2: notes.md
`jobguard.py` `JOB_EDITABLE = rules.md, progress.md, notes.md` for a chat's own job (`EDITABLE` for `me/` unchanged, so `me/notes.md` stays refused). `jobfolders.prompt_block` adds the job's `notes.md` after `progress.md` (4,000-character cut, `read_note` plus a hard-link check). `update_notes` writes with `write_private` (O_EXCL, O_NOFOLLOW, atomic). `JOB.md` lists `notes.md`; a rebuild leaves files in place. Known overlap, logged: a job with the Memory connector sees its notes twice (generic code may not name the connector). Tests (RED first): guard refusals (another chat's job, `me/notes.md`, `me/jobs/*`, `job.json`, `JOB.md`, `runs/`, `notebook/`), parent-only, bad `notes.md` skipped, 4,000 cut, no write through a planted link, rebuild keeps notes, guard mutation by file backup.

## Slice 3: work/
The parent chat may write below `jobs/<job>/work/` (not `work/.versions`). Versions already wired: tests prove a second write keeps version 1 and an unversionable write does not happen. `JOB.md` and `CHAT.md` name `work/`. `work/` goes with the job on delete (question raised in the PR). The Scheduled page does not list work files (needs a route and component; logged as a follow-up). Tests: `work/x` and nested allowed; links out to `job.json`/`runs`/`notebook`/`JOB.md`/`me/`, `work/.versions/*`, other chats' `work/`, `me/jobs/*/work/` refused; versioning; rebuild keeps `work/`; mutation check.

## Done means
Full store suite, basedpyright clean, diagrams `mem-04-folders` and `memory-v2` updated, `memory-v2.md` updated, board C-258 closed with PR numbers, an Opus review of each PR with findings fixed or answered.

## What the Opus reviews changed (2026-12-10)
- Slice 2: the Memory connector's `notes.md` read uses the hardened reader (`safefile.read_plain_text`: no link, at most one hard link, strict UTF-8, no NUL, checked on the open descriptor); notes lines are quoted `> ` in both places so notes cannot fake a heading or close a fence; a run opened as a chat is refused any write in a job's folder in `jobguard.py` itself; a chat cannot create a job folder by writing into it. Later (C-261, C-263): notes reach a run once (`notesInFolder`).
- Slice 3: tests pin `== "blocked"`, a file named `work`, upper-case `WORK/`, deeper `.versions`; the delete dialogs say the job's files are removed too.
- Logged, not fixed: no byte budget per folder for versions (chat `work/` too), the Scheduled page does not list work files, `work/` is deleted with the job, notes shown twice with the Memory connector.
