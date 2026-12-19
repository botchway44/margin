# Scheduled tasks: history

The guide is [SCHEDULED-JOBS](../SCHEDULED-JOBS.md). This page keeps what the guide no longer carries (C-283): the review of the approval design, the connector-writing guide, the full test list and a few details.

**Word for word, copied from the guide as it stood before C-283** (only the level of the first heading changed): "What this protects against, and what it does not" (with the paragraph about the app's tool guard that the guide dropped), "Memory between runs", "Logged-in sites", "Adding a connector (for developers)" with its limits, "What is tested", "Related", and the one line about `chatstore.jobparent`.

**Not here word for word:** everything else in the guide was rewritten in place (shorter sentences, the same facts, in the same order). The old wording is in git, in the commit before the one that added this page.

**Changes of fact made while checking the guide against the code** (the old guide was wrong or incomplete):

- Approve is on the job's page under Scheduled (sidebar), and Updates is a sidebar page; the old text said "Settings > Scheduled tasks > Approve..." and "Settings > Updates".
- A deleted chat's jobs go to the project's `jobs/` when the project still holds something, else to `me/jobs/` (the old text said only `me/jobs/`). A job kept in a project reads that project's `rules.md` and `progress.md` (`jobfolders.prompt_block`).
- "Learn from my chats" writes a line without asking only in a chat that is not part of a project, and only for your own messages or hand-written pins (never a model-written automatic pin); it also skips run chats, task chats and chats with "learn from this chat" off. The last-run sentence has a second half ("Choose the small model on this computer in the summary-writer settings to use it.").
- The learn job shows the writer only pins that come from you (by hand or by a code rule from your sentence), not any active pin (`me_pins_input.py`). The old text said "of the pins only those from you" without saying how that is decided.
- The chat's `CHAT.md` lists its jobs (`MAX_JOB_LINES` = 8). The old guide did not say so.
- The list of commands the app's tool guard blocks (below) is not repeated in the guide: since the write fence (C-166, [shell fence](../plans/shell-fence.md)) the guide says only that a text check is a hint.

## What this protects against, and what it does not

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

`store/tests/connectors/test_connectors.py` has a made-up "notes" connector that goes from creating a task, through approval, to a run with its tools and instructions, with no change to the generic code. `desktop/test/connectors-access.mjs` shows the same connector in the real app.

Limits:

- Step limit: 25.
- Time limit: 20 minutes (time spent waiting for you does not count).
- At most 5 tool calls per model reply.
- A call repeated three times ends the run.
- Web text is treated as data.

## What is tested

- `store/tests/jobs/test_schedule.py`: cron text, the scheduler's rules, signatures, the inbox, and the agent loop with a fake model.
- `store/tests/jobs/test_jobfolders.py`: job folders, the rebuild (same ids, parents and approval; an edited or forged `job.json` never counts; an existing entry is never overwritten; a damaged one is skipped and named), what a run reads (the job's and its chat's rules and progress, none of the chat's notes or notebook), the notebook of earlier runs, keeping the jobs of a deleted chat, and the move of the old layout with hashes checked.
- `store/tests/connectors/test_connectors.py`: the connector list, the approval signature staying the same for older tasks, a made-up second connector, memory between runs (a task that runs twice and is shown its last report and notes).
- `desktop/test/job-chat-link.mjs`: real Electron, throwaway store: the job's link to its chat, the job's folder in the chat, the folder moving to `me/jobs` when the chat is deleted, and the Restore offer after `jobs.json` is deleted, at 1440, 1024, 768 and 390.
- `desktop/test/connectors-access.mjs`: real Electron, a throwaway store with a made-up connector: the Access tab, the approval dialog and signature, at 1440 and 390 wide.
- `store/tests/browser/test_browser_real.py`: private contexts and a restarted daemon, in a real container.
- `desktop/test/schedule.mjs`: real Electron. It covers the key, the native dialog, forged and raced approvals being refused, a real native notification and the Dock badge, against a fake model.
- `desktop/test/schedule-model.mjs`: the real Qwen model creates a job and a watch job in the real app. The real Settings panel approves, runs and reports. The watch run really sees a page and calls `notify_me`. The pill, the update and a native notification appear.
- A real run from the real clock was also checked.

**Not verified:** whether you can actually *see* the macOS notification banner. The OS accepted it, but Focus modes or System Settings > Notifications can still hide it.

## Related

[openai/mcpfs](https://github.com/openai/mcpfs) goes the other way. It shows MCP servers as a read-only filesystem of tool scripts (Linux FUSE or virtio-fs, a demo). We do not use it here.

## The jobparent line

- Jobs made from a task, the built-in job, and jobs made before this existed have no parent. `python -m chatstore.jobparent --db <chats.db> --schedule-dir <dir>` lists the old jobs whose chat it can find (the `schedule_create` result holding the job id; it never guesses); add `--apply` to fill them in.
