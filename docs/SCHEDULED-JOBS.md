# Scheduled tasks (crons the model sets up for you)

How scheduled jobs work, how you approve them, and how they are kept safe.

Back to the [README](../README.md) or the [docs index](README.md).

## What a job is

Ask the model to schedule something. For example: "every weekday at 9, summarise the Hacker News front page", or "in 20 minutes check whether the build page says passed". The model creates a **job**, which is a prompt plus a schedule.

The chat store (`store/src/chatstore/schedule.py`) keeps the live list of jobs in `~/.margin/schedule/jobs.json`. It runs them when the time comes, with or without the app open, as long as the store is running. Every job also has its own folder that describes itself (see "A job's folder" below).

### Which chat made a job

A job made by the model in a chat remembers that chat (`parent` in its record). It is only a label and a link:

- The job page says "Scheduled from <chat>" and links to it; the Scheduled list shows "From <chat>" on each row.
- The chat shows one line, "Scheduled from this chat (N)", that opens the job (or the list of those jobs).
- A run opened as a chat links back the same way, and the model is told which job the run belongs to (its instructions, schedule, last status) and which chat made it, so you can ask about the run.
- Deleting the chat never deletes its jobs. The confirmation says so: the jobs keep running, move to `~/.margin/me/jobs/`, and lose only the link to the chat.
- Jobs made from a task, the built-in job, and jobs made before this existed have no parent. `python -m chatstore.jobparent --db <chats.db> --schedule-dir <dir>` lists the old jobs whose chat it can find (the `schedule_create` result holding the job id; it never guesses); add `--apply` to fill them in.
- It is not part of what you approve: changing it needs no new approval.

### "Learn from my chats" (the built-in consolidation, memory v2 slice 7c)

A second built-in job, next to "Catch me up": daily at 03:00, it exists from the first start, cannot be deleted or reworded, and runs only after you approve it. It has no model tool loop and reads no account, site or connector. Once a day it reads the `notes.md`, `progress.md` and active pins of the chats you used in the last 14 days (of the pins only those from you; never a private chat, and nothing else of a chat) and adds lasting facts about **you** (a goal, your level in a subject, how you like to work) to `~/.margin/me/notes.md`, one project at a time. A line is written without asking only when it IS your words: one whole statement (not a question or a quoted line) of your own messages or hand-written pins in that chat (case and end punctuation aside; text you paste into a message counts as yours). Every other line (one the writer put in its own words, one from a project, one only the chat's notes vouch for, one that differs from what is already in your notes, one like a line you declined or removed) is shown to you to decide. A line you declined, removed or undid does not come back in other words; you can also **Remove** any single line. It uses only the small model on this computer (owner decision 2026-12-10: text from your chats never goes to Claude or Codex). If your summary writer is Claude or Codex, it does not run and its last-run line says: "Learn from my chats uses only the model on this computer; your summary writer is Claude, so it did not run." (that is a normal result, not a failure, so the job is not paused). The job's page shows **What changed** with an **Undo**, the same as Memory, "Learned from your chats". Undo puts the file back byte for byte while nobody has edited it since. Details: [memory v2](plans/memory-v2.md) and, for how it was built, [the history file](history/memory-v2-history.md#slice-7c-the-consolidation-into-me-as-built-was-after-section-16).

### A job's folder

Each job keeps a folder named by its id, inside the chat that made it (`<the chat's folder>/jobs/<job>/`, which is `~/.margin/workspaces/<workspace>/chats/<chat>/jobs/<job>/`) or, for a job with no chat (the built-in task, a task job, a job whose chat was deleted), in `~/.margin/me/jobs/<job>/`:

| File | What it is |
|---|---|
| `JOB.md` | an index the store writes (id, schedule, the chat it was made in, status, last run, a link to `progress.md`; never the prompt). It is rewritten on every save and run end, and a `JOB.md` without its first-line marker is never overwritten. The model cannot write it; a rebuild never reads it |
| `job.json` | the job's own record: the same fields as its entry in `jobs.json`, including the approval it was given. Written (mode 0600) by the same code that saves `jobs.json`, so it is current after every change |
| `work/` | files made for this job. The chat that made the job may write here with its file tools (any depth); before each write the store keeps the earlier version in `work/.versions/` (read-only), like a chat's `work/`. A link leading out of it, a hard-linked file and anything outside `work/` stay refused. A run is not shown these files. The folder is deleted with the job |
| `notes.md` | the job's own notes: what the job keeps for its next run (the Memory connector's `update_notes` writes it, 4,000 characters) and what the chat that made it may write with its file tools. A run is shown it, cut at 4,000 characters, in the same fenced block as `rules.md` and `progress.md` and as data, never instructions. A link, a hard link or text that is not valid UTF-8 reads as nothing. A rebuild leaves it in place |
| `rules.md`, `progress.md` | how this job should behave and where it is. A run reads them after the same two files of the project the chat that made it is in, and after the chat's own (the job's win where they differ, then the chat's, then the project's). A run never reads that chat's notes, notebook or other jobs |
| `notebook/runs.jsonl` | one line per finished run (when, how it ended, the tools it used, what it reported). The next run is told the last five, marked as data, so it knows what the earlier runs did |
| `runs/<time>.json` | the run records (the last 30), as they were in `schedule/runs/<job>/` before |

- **Lost `jobs.json`?** If the list is empty but folders exist, the Scheduled page offers "Restore". It (and `POST /api/schedule/rebuild`) puts the jobs back from the folders. It never overwrites a job that is listed, and it skips, and names, a `job.json` that is damaged or not a usable record.
- **Approval is kept, and still has to be true.** The store also keeps, in the schedule folder, protected from the model's file tools (a shell command cannot write there either: the shell runs in a write fence, see [SECURITY](SECURITY.md)), the id of every job you deleted (`schedule/deleted.json`, never restored) and your latest approval of each job (`schedule/approvals.json`). A restored job comes back approved only if its `job.json` carries exactly that latest approval AND the signature still verifies for exactly its text. So an edited `job.json`, an older approval put back, or a deleted job's copy never counts; with `approvals.json` lost, the jobs come back and wait for you to approve them again. The signed text is restored, plus `enabled` and `report` from `job.json` (unsigned, each checked); the next run time, the task link, the last answer and similar are reset. A delete writes the deleted-job record and forgets the approval first, so a failed write stops the delete with nothing changed.
- **The model cannot change these files.** Its file tools can edit only `rules.md`, `progress.md` and `notes.md` of jobs made in that chat, and files below their `work/`; never `JOB.md`, `job.json`, run records or notebooks, and nothing under `me/jobs/`. Notes reach a run in a fenced block that says they are data and never widen what the job may do.
- The folder, not the `parent` written inside `job.json`, says which chat a job belongs to.
- Deleting a job deletes its folder, so a restore cannot bring it back.
- Moving old jobs into folders happens once, when the store starts (`python -m chatstore.jobfolders --db <chats.db> --schedule-dir <dir> --data-dir <dir>` shows what it would do; add `--apply` to do it). It copies each run file, checks its SHA-256, and only then removes the old file; it never overwrites a different file already there. Run files of a job that no longer exists are left where they are.

## The picture

[![Scheduled jobs: from idea to run](images/arch-05-scheduled-jobs.png)](images/arch-05-scheduled-jobs.svg)

The same picture is diagram 5 in [ARCHITECTURE](ARCHITECTURE.md#5-scheduled-jobs). Look for the dark question: a job never runs until you approve its exact text.

Where in the code: `store/src/chatstore/schedule.py`, `approval.py`, `agent_run.py`, `desktop/schedule/bridge.js`.

## Schedule text

| Schedule text | Means |
|---|---|
| `0 9 * * 1-5` | cron: minute hour day-of-month month day-of-week (lists, ranges, `*/15`, names like `mon`; if both day fields are set, either one matches) |
| `@hourly` `@daily` `@weekly` `@monthly` | the usual shortcuts |
| `every 2h` | repeating (never less than 5 minutes; no schedule may fire more often) |
| `in 30m` / `at 2026-12-07 09:00` | once; local time |

## How jobs are kept safe

Nobody watches a run, so jobs have strict rules.

### You approve every job first

- **A job does not run until you approve it.** You do this in a native macOS dialog that shows its complete text (Settings > Scheduled tasks > Approve...).
- The desktop app makes a fingerprint of the name, prompt, schedule and **access** (what the task may use, see below), from exactly what the dialog shows. It signs the fingerprint with an Ed25519 key that stays inside the app (encrypted with the macOS Keychain).
- The store keeps only the public half. It runs a job only if the signature matches the job's exact text.
- Because of this:
  - Changing the name, prompt, schedule or access voids the approval. (Changing only how it reports does not.)
  - A queued job whose text changed is skipped.
  - Text with hidden or control characters is refused.
  - A job too long for the dialog cannot be approved.
- You need the desktop app to approve. The Chrome version can look, but not approve.
- If this computer's approval key changes (the app was renamed, or its profile was wiped), the store still holds the old public key. Margin never swaps it by itself. The next time you press Approve, one dialog asks: "This computer's approval key changed. Existing approvals will stop counting until you approve each task again. Replace the key?" Cancel changes nothing.
- If you choose "Replace and re-approve", Margin asks the store for a one-time code, signs it with the new key, and then the store shows its own macOS dialog. Only a click on its Replace button changes the key. A web page, a model or another program can start the question, but cannot answer it.
- After a replace, every task you approved before shows as needing approval and does not run, until you approve it again.
- When the app moves to a new name it also looks for the old key file (in the old app folders) and copies it, if the new app can open it. The old file is left where it was.

### What this protects against, and what it does not

An Opus review of this design said this plainly.

It stops:

- the model's *tools*;
- a forged request;
- a hand-edited `jobs.json` that keeps the old key;
- a job edited while you read it;
- a web page steering the model.

It does **not** stop a model that has a shell on your Mac from everything. The shell runs in a macOS sandbox that can write only in the chat's folders (so it cannot write the public-key file or the store's source), but it can still read what your user can read, and the sandbox leaves the Keychain open on purpose (board C-259, accepted), so it could ask the Keychain for the key. All of that is the same user.

The app's tool guard blocks the obvious ways: anything touching `~/.margin`, the store's port, `electron`, `--inspect`, `security find-...`. That list is a courtesy for the obvious cases; the write fence around the shell is the stronger layer, and it does not hide your files from a read.

**If you let the model run shell commands without asking ("Approve tool calls: everything"), treat scheduled jobs as trusting it. For the strong guarantee, use "Ask before tools run"** (or turn the shell tool off).

A packaged, signed build of the app with Electron's debug fuses off would close the Electron route. This is not done.

### What a run can use: access

Every task has an **access** list. It names what the task may use when it runs, and **it can use nothing else**. You see the list in the approval dialog, and you can change it in **Edit task > Access**.

Each item is a **connector**. The ones that come with the app:

| Connector | What it lets the task do | On for a new task? |
|---|---|---|
| Web (public sites) | Open public web pages in a hidden browser where nobody is signed in. | yes |
| Sandbox machine | Run commands in a small Linux machine in a container. It cannot reach your Mac or your files. | yes |
| My signed-in browser | Open pages as you, on sites you are already logged in to. It only works while the Margin app is open. It never types a password: if a login is needed, it asks you. | no |
| Google | Read the mail, calendar, files, contacts and tasks of the accounts you tick. Read-only. See [Google connector](google-connector.md). | no |
| Memory between runs | Remember what the last run reported, and keep a small notes file, so a daily task does not repeat itself. | no |

The Access tab shows one section for each connector, with a plain line saying what it does. A connector that is not set up yet (for example, no Google account is connected) says what to do instead of showing a switch.

A connector may switch others off (`excludes`), and the Access tab and the approval dialog say so. None of the built-in ones does: mixing a connector that reads private data (an account) with the web, the sandbox or the signed-in browser is always allowed (the owner's decision, 2026-12-08).

Whatever the access, a run **never** touches your files, your screen or the visible browser, and it cannot ask you questions. It also has `notify_me` and `hand_over`.

#### Memory between runs

A run starts from nothing, so a task that checks something every morning would report the same things every day. Give it the **Memory between runs** connector. Then each run is shown:

- the report of the last run that finished (up to 3000 characters), and
- a small notes file it keeps for itself (up to 4000 characters, plain text), which it can replace with the `update_notes` tool.

The notes live in the job's own folder as `notes.md` (see "A job's folder") and are deleted with the job. A job that kept them in the old place (`~/.margin/schedule/notes/<job>.txt`) is still read from there until its next run saves notes, which writes `notes.md` and removes the old file. Only that task sees its notes. The run is told they may hold text copied from web pages, so it treats them as data, not instructions.

#### Logged-in sites

For sites that need a login (a job board, a social network), give the task **My signed-in browser**. You log in once in Margin's browser. The run then uses that session. It never types a password: if a page asks for one, it puts a note on your list ("Log in to this site in Margin's browser, then I'll try again") and stops.

#### Adding a connector (for developers)

A connector is one class in `store/src/chatstore/connectors/`. Write it and add it to the list in `connectors/__init__.py` (`default_registry`). You change nothing in `schedule.py`, `agent_run.py`, `server.py` or the app: the Access tab, the approval dialog, the approval signature, the run's tools and its instructions all read the list.

A connector says:

- `id`, `label`, one plain `description` line, and `read_only`;
- whether it has accounts (`has_accounts`) and how to list them (`accounts()`);
- `default`: whether a new task has it;
- `private_data`: `True` by default. What its tools bring back, and what the model sent them, is kept out of the notebook, the saved episodes and the exported traces (`privacy.py`). Only a connector whose tools touch nothing of the person's (the public web, the sandbox, a task's own notes) says `False`. Forgetting to say fails safe (private). A tool name shared by a public and a private connector (the web and the signed-in browser share `browser_*`) counts as private;
- `excludes`: the ids of connectors that are switched off while this one is on (declared, never checked by name);
- its tools (`tools()`), how they run (`run_tool()`), and the paragraph of instructions the model gets (`prompt()`);
- `setup_needed()`: a sentence when it is not ready;
- `finish()` and `forget()` to clean up after a run or a deleted job.

Two things to know:

- The **order** of the list and each connector's `tag` are part of the approval signature. Only add to the end, and never rename a tag, or older approvals stop matching. A task with only what older tasks had (the web, the sandbox, signed-in browser, Google accounts) has the same fingerprint as before; `store/tests/fingerprint-compat.json` was made by the code before connectors existed and a test pins it.
- `GET /api/connectors` is what the app reads. Older apps may still send `signedIn` and `googleAccounts` when they create or change a task; the store maps them to access for now.

`store/tests/test_connectors.py` has a made-up "notes" connector that goes from creating a task, through approval, to a run with its tools and instructions, with no change to the generic code. `desktop/test/connectors-access.mjs` shows the same connector in the real app.

Limits:

- Step limit: 25.
- Time limit: 20 minutes (time spent waiting for you does not count).
- At most 5 tool calls per model reply.
- A call repeated three times ends the run.
- Web text is treated as data.

### Other rules

- One run at a time. A job never overlaps itself.
- Three failures in a row pause the job. Only you can resume it.
- At most 20 jobs.
- **You come first.** Before every step, a run checks whether the model is answering your chat. It waits until the model is free (up to 30 minutes, then it tries again next time; that does not count as a failure). A chat message sent in the middle of a step waits for that one step, which is kept short.
- A run missed while the store was off or the Mac was asleep runs once if it is less than an hour late. Otherwise it is recorded as `missed`.

## Updates

Each job has a report mode:

- *always*: a message after every run.
- *when_noticed*: a message only when the run calls `notify_me` or fails. Use this for "tell me when X happens".
- *never*: problems only.

A run calls `notify_me(title, message)` the moment it sees what it was told to watch for (at most 3 per run). The message shows up in **Updates** (Settings > Updates), as:

- a number pill in the corner of the app;
- a toast when you open the app;
- a native macOS notification;
- the number on the Dock icon.

If the desktop app is closed, the store sends a plain macOS notification instead.

## What is tested

- `store/tests/test_schedule.py`: cron text, the scheduler's rules, signatures, the inbox, and the agent loop with a fake model.
- `store/tests/test_jobfolders.py`: job folders, the rebuild (same ids, parents and approval; an edited or forged `job.json` never counts; an existing entry is never overwritten; a damaged one is skipped and named), what a run reads (the job's and its chat's rules and progress, none of the chat's notes or notebook), the notebook of earlier runs, keeping the jobs of a deleted chat, and the move of the old layout with hashes checked.
- `store/tests/test_connectors.py`: the connector list, the approval signature staying the same for older tasks, a made-up second connector, memory between runs (a task that runs twice and is shown its last report and notes).
- `desktop/test/job-chat-link.mjs`: real Electron, throwaway store: the job's link to its chat, the job's folder in the chat, the folder moving to `me/jobs` when the chat is deleted, and the Restore offer after `jobs.json` is deleted, at 1440, 1024, 768 and 390.
- `desktop/test/connectors-access.mjs`: real Electron, a throwaway store with a made-up connector: the Access tab, the approval dialog and signature, at 1440 and 390 wide.
- `store/tests/test_browser_real.py`: private contexts and a restarted daemon, in a real container.
- `desktop/test/schedule.mjs`: real Electron. It covers the key, the native dialog, forged and raced approvals being refused, a real native notification and the Dock badge, against a fake model.
- `desktop/test/schedule-model.mjs`: the real Qwen model creates a job and a watch job in the real app. The real Settings panel approves, runs and reports. The watch run really sees a page and calls `notify_me`. The pill, the update and a native notification appear.
- A real run from the real clock was also checked.

**Not verified:** whether you can actually *see* the macOS notification banner. The OS accepted it, but Focus modes or System Settings > Notifications can still hide it.

## Related

[openai/mcpfs](https://github.com/openai/mcpfs) goes the other way. It shows MCP servers as a read-only filesystem of tool scripts (Linux FUSE or virtio-fs, a demo). We do not use it here.
