# Scheduled tasks (crons the model sets up for you)

Status: built. Not done: a signed app with Electron's debug fuses off. Not verifiable here: the macOS banner (end of page). Tools from a live catalog instead of `access` are partly built: [dynamic tools](plans/dynamic-tools.md). The review text, the connector guide and the full test list are in the [history](history/scheduled-jobs-history.md).

Back to the [README](../README.md) or the [docs index](README.md).

## What a job is

Ask the model to schedule something: "every weekday at 9, summarise the Hacker News front page", or "in 20 minutes check whether the build page says passed". The model creates a **job**: a prompt plus a schedule.

The chat store (`store/src/chatstore/schedule.py`) keeps the live list in `~/.margin/schedule/jobs.json` and runs jobs when due, with or without the app open, as long as the store runs. Each job also has a folder (see "A job's folder").

### Which chat made a job

A job made in a chat remembers it (`parent`): a label and a link, not part of what you approve.

- The job page says "Scheduled from <chat>"; the list says "From <chat>"; the chat shows "Scheduled from this chat (N)".
- A run opened as a chat links back. The model is told its job (instructions, schedule, last status) and the chat that made it, so you can ask about the run.
- Task jobs, built-in jobs and old jobs have no parent (`python -m chatstore.jobparent` can fill old ones in; [history](history/scheduled-jobs-history.md)).
- Deleting the chat keeps its jobs running; they lose only the link, and the delete dialog says so. Their folders move to the project's `jobs/` if the project still holds something, else to `~/.margin/me/jobs/`.

### "Learn from my chats" (the built-in consolidation, memory v2 slice 7c)

A built-in job next to "Catch me up". Once a day, when the model is idle (no chat for 10 minutes; a Mac that was off or asleep catches up the next time it is idle), from the first start, cannot be deleted or reworded, runs only after you approve it. When you start typing, a run in progress stops (it ends "busy") and is tried again half an hour later; a day is counted from a run that finished. No tool loop; no account, site or connector.

- **Reads** for each chat used in the last 14 days (not a private chat, not one with "learn from this chat" off, not a run or task chat): its `notes.md`, `progress.md` and active pins (only pins that come from you: by hand, or by a code rule from your own sentence; never a model, tool or web pin). Nothing else of a chat. A project is read on its own.
- **Writes** lasting facts about you (a goal, your level, how you work) to `~/.margin/me/notes.md`.
- **Written without asking** only if it is your own words: one whole statement (case and end punctuation aside) from your messages or hand-written pins (text you paste into a message counts as yours: the code cannot tell it apart, an owner decision), in a chat that is not in a project.
- **Shown to you to decide** otherwise: a line the writer put in its own words, a project line, one only the chat's notes vouch for, one that says more than the quote, one that differs from `me/notes.md`, one like a line you declined or removed (it does not come back reworded). You can **Remove** any line.
- **Writer:** only the small model on this computer (maintainer, 2026-12-10: chat text never goes to Claude or Codex).
- With Claude or Codex chosen it does not run. The last-run line says: "Learn from my chats uses only the model on this computer; your summary writer is Claude, so it did not run. Choose the small model on this computer in the summary-writer settings to use it." That is a normal result: the job is not paused.
- **Undo:** the job's page shows **What changed** with an **Undo**, as Memory does under "Learned from your chats". It restores the file byte for byte while nobody has edited it since.

See [memory v2](plans/memory-v2.md) and [how it was built](history/memory-v2-history.md#slice-7c-the-consolidation-into-me-as-built-was-after-section-16).

### A job's folder

Named by the job id. It sits in the chat that made it (`~/.margin/workspaces/<workspace>/chats/<chat>/jobs/<job>/`), in its project's `jobs/`, or, with no chat, in `~/.margin/me/jobs/<job>/`. The chat's `CHAT.md` lists its jobs (at most `MAX_JOB_LINES` = 8, then "and N more in jobs/").

| File | What it is |
|---|---|
| `JOB.md` | Index the store writes: id, schedule, chat, status, last run, a link to `progress.md`; never the prompt. Rewritten on every save and at each run's end. One without its first-line marker is never overwritten. The model cannot write it; a rebuild never reads it. |
| `job.json` | The job's record and approval, mode 0600, written with `jobs.json`. |
| `work/` | Files made for the job. The chat that made it may write here, at any depth; before each write the store keeps the earlier version in `work/.versions/` (read-only), as for a chat's `work/`. A link out or a hard link stays refused. A run is not shown these. |
| `notes.md` | What the job keeps for its next run (`update_notes`, 4,000 characters) and what its chat may write. A link, a hard link or text that is not valid UTF-8 reads as nothing; a rebuild leaves it in place. |
| `rules.md`, `progress.md` | How the job should behave; where it is. |
| `notebook/runs.jsonl` | One line per finished run (last 50). |
| `runs/<time>.json` | Run records (last 30; they used to be in `schedule/runs/<job>/`). |

**What a run reads** (`jobfolders.prompt_block`), in order, each file cut at 4,000 characters and marked as data:

1. `rules.md` and `progress.md` of the project the chat is in.
2. The same two files of the chat that made the job.
3. The job's own `rules.md` and `progress.md` (they win where they differ), then its `notes.md`, quoted line by line. All of it sits in one fenced block that says it is data and never widens what the job may do.
4. The last five runs (800 characters each).

A run reads no file of `me/`, never the chat's notes, notebook or episodes, and no other job. A job kept in a project after its chat was deleted reads that project's two files.

- **Lost `jobs.json`?** Scheduled offers "Restore" (`POST /api/schedule/rebuild`) when the list is empty but folders exist. It never overwrites a listed job and names any damaged `job.json` it skips.
- **Approval is kept and still has to be true.** The schedule folder (out of reach of the file tools and the fenced shell, [SECURITY](SECURITY.md)) holds the id of each deleted job (`schedule/deleted.json`, never restored) and your latest approval of each job (`schedule/approvals.json`).
- A restored job is approved only if its `job.json` carries exactly that approval and the signature verifies for its text. An edited `job.json`, an older approval or a deleted job's copy never counts. Without `approvals.json`, jobs come back unapproved. `enabled` and `report` come from `job.json` (checked); the rest resets.
- A delete records the deletion and forgets the approval first; a failed write stops it with nothing changed.
- The model's file tools edit only `rules.md`, `progress.md`, `notes.md` and `work/` of jobs made in that chat; never `JOB.md`, `job.json`, run records or notebooks, nothing under `me/jobs/`.
- The folder, not the `parent` in `job.json`, says which chat owns a job. Deleting a job deletes its folder.
- Old jobs move into folders once, at store start (`python -m chatstore.jobfolders --db <chats.db> --schedule-dir <dir> --data-dir <dir>` shows the plan, `--apply` does it): copy, check SHA-256, remove the old file; never overwrite a different file. Run folders of a job that no longer exists are left where they are.

## The picture

[![Scheduled jobs: from idea to run](images/arch-05-scheduled-jobs.png)](images/arch-05-scheduled-jobs.svg)

Diagram 5 in [ARCHITECTURE](ARCHITECTURE.md#5-scheduled-jobs) is the same picture. Look for the dark question: a job never runs until you approve its exact text. Code: `schedule.py`, `approval.py`, `agent_run.py` (in `store/src/chatstore/`) and `desktop/schedule/bridge.js`.

## Schedule text

| Schedule text | Means |
|---|---|
| `0 9 * * 1-5` | cron: minute hour day-of-month month day-of-week (lists, ranges, `*/15`, names like `mon`; if both day fields are set, either matches) |
| `@hourly` `@daily` `@weekly` `@monthly` | shortcuts (also `@midnight`, `@yearly`) |
| `every 2h` | repeating |
| `in 30m` / `at 2026-12-07 09:00` | once, local time |

No schedule may fire more often than every 5 minutes.

## How jobs are kept safe

### You approve every job first

- A job does not run until you approve its complete text in a native macOS dialog (Scheduled > the job > Approve...). You need the desktop app; Chrome can look, not approve.
- The app fingerprints the name, prompt, schedule and **access** exactly as the dialog shows them and signs it with an Ed25519 key that stays inside the app (encrypted with the macOS Keychain). The store keeps only the public half and runs a job only if the signature matches its exact text.
- Changing the name, prompt, schedule or access voids the approval; changing only how it reports does not. A queued job whose text changed is skipped. Hidden or control characters are refused. A job too long for the dialog cannot be approved.

**If the approval key changes** (app renamed, profile wiped), the store keeps the old public key and Margin never swaps it by itself.

- Approve then asks: "This computer's approval key changed. Existing approvals will stop counting until you approve each task again. Replace the key?" Cancel changes nothing.
- "Replace and re-approve" signs a one-time code from the store with the new key, then the store shows its own macOS dialog. Only a click on its Replace button changes the key; a web page, a model or another program cannot answer it.
- Afterwards every task needs approval again. After an app rename, the app copies the old key file from the old app folders if the new app can open it. The old file is left where it was.

### What this protects against, and what it does not

It stops the model's tools, a forged request, a hand-edited `jobs.json` that keeps the old key, a job edited while you read it, and a web page steering the model (an Opus review, [history](history/scheduled-jobs-history.md)).

It does **not** stop a model with a shell on your Mac from everything. The shell runs in a macOS sandbox that writes only in the chat's folders, but it reads what your user reads, and the sandbox leaves the Keychain open on purpose (board C-259, accepted), so it could ask for the key. The write fence is the strong layer only while "This is my own Mac" keeps local sockets, starting apps and Apple Events off; with any of those on, a command can start a process outside the sandbox and the fence is best-effort ([SECURITY](SECURITY.md#this-is-my-own-mac)). A text check on commands is a hint. A scheduled job never uses the fenced shell.

**If you let the model run shell commands without asking ("Approve tool calls: everything"), treat scheduled jobs as trusting it. For the strong guarantee, use "Ask before tools run"** (or turn the shell tool off).

### What a run can use: access

Every task has an **access** list: what it may use, and **nothing else**. It is in the approval dialog and in **Edit task > Access**. Each item is a **connector**:

| Connector | What it lets the task do | On for a new task? |
|---|---|---|
| Web (public sites) | Open public pages in a hidden browser where nobody is signed in. | yes |
| Sandbox machine | Run commands in a small Linux machine in a container; it cannot reach your Mac or files. | yes |
| My signed-in browser | Open pages as you on sites you are logged in to; only while Margin is open. It never types a password: it asks you. | no |
| Google | Read mail, calendar, files, contacts and tasks of the accounts you tick. Read-only for a job: a job cannot change a Sheet. [Google connector](google-connector.md). | no |
| Memory between runs | Remember the last report and keep a small notes file. | no |

The Access tab shows one section per connector with a plain line saying what it does; a connector that is not set up says what to do instead of showing a switch. A connector may switch others off (`excludes`) and the tab and the approval dialog say so ("While this is on, the task has no ..."); no built-in one does.

A run that holds **My signed-in browser** and **Web** decides ONCE, when it starts, which browser it has (C-418). If the Margin app is closed then, the hidden browser (signed out) answers the browser tools for the whole run, the instructions say so ("The person's browser is not available for this run ... If a page needs a login, call hand_over with needs="input""), and the run result lists one `unavailable` entry for the signed-in browser. The choice is never made again: if the app closes in the middle of a run that began with it, the calls fail as before ("needs the Margin app to be open"), because the two browsers' tabs differ. Web is on by default, so an older job with the signed-in browser (and any job made without an `access` list) falls back too; a job keeps the old failure only if the person turned Web off, or Blocked it in Connectors (then the instructions do not promise a browser every call refuses). A job never moves from the hidden browser to the signed-in one, and the fallback gives it none of the signed-in powers.

Mixing a private-data connector with the web, sandbox or signed-in browser is always allowed (maintainer, 2026-12-08). A run **never** touches your files, screen or the visible browser and cannot ask you questions. It has `notify_me` and `hand_over`.

- **Memory between runs:** a run is shown the last finished report (3,000 characters) and the job's `notes.md` (4,000, set by `update_notes`), as data, once (in the task message; the Memory connector only points to them). Old notes at `~/.margin/schedule/notes/<job>.txt` are read until the next save moves them.
- **Adding a connector:** one class in `store/src/chatstore/connectors/` plus one entry in `default_registry`; generic code never changes. See `connectors/base.py` and `store/tests/connectors/test_connectors.py` (a made-up connector).
- Two rules: `private_data` is `True` unless it says otherwise (its output stays out of the notebook, episodes and traces, `privacy.py`). The list's **order** and each `tag` are in the approval signature: only add to the end, never rename a tag (`store/tests/vectors/fingerprint-compat.json` pins it).

Limits per run: 25 steps; 20 minutes (waiting for you does not count); 5 tool calls per reply; a call repeated three times ends the run; web text is data.

### Other rules

- One run at a time; a job never overlaps itself.
- Three failures in a row pause the job. Only you can resume it.
- At most 20 jobs.
- **You come first.** Before each step a run waits until the model is free of your chat (up to 30 minutes, then tries next time; not a failure). A chat message mid-step waits for that one short step.
- A run missed while the store was off or the Mac asleep runs once if under an hour late; otherwise it is recorded as `missed`.

## Updates

Each job has a report mode: *always* (a message after every run), *when_noticed* (only when the run calls `notify_me` or fails; use it for "tell me when X happens") or *never* (problems only).

A run calls `notify_me(title, message)` when it sees what it was told to watch for (at most 3 per run). It shows in **Updates** (sidebar) as a number pill, a toast on opening the app, a native macOS notification and the Dock number. With the app closed, the store sends a plain macOS notification.

## What is tested

- Store: `test_schedule.py`, `test_jobfolders.py` and its siblings, `test_connectors.py`, `test_me_consolidate*.py`, `test_browser_real.py`.
- Real Electron: `desktop/test/schedule.mjs`, `schedule-model.mjs` (the real Qwen model), `job-chat-link.mjs`, `connectors-access.mjs`.
- A real run from the real clock was also checked. What each file covers: [history](history/scheduled-jobs-history.md).

**Not verified:** whether you can *see* the macOS notification banner. The OS accepted it, but Focus modes or System Settings > Notifications can still hide it.
