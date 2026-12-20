# Scheduled tasks: history

The guide is [SCHEDULED-JOBS](../SCHEDULED-JOBS.md). This page keeps what the guide no longer carries (C-283): the approval-design review, the connector-writing guide and a few details. The sections below were copied from the guide as it stood before C-283; the rest of the guide was rewritten shorter with the same facts (old wording is in git).

**Changes of fact made while checking the guide against the code:**

- Approve is on the job's page under Scheduled (sidebar), and Updates is a sidebar page (the old text said Settings).
- A deleted chat's jobs go to the project's `jobs/` when the project still holds something, else to `me/jobs/`. A job kept in a project reads that project's `rules.md` and `progress.md` (`jobfolders.prompt_block`).
- "Learn from my chats" writes a line without asking only in a chat outside a project, and only for your own messages or hand-written pins (never a model-written automatic pin); it skips run chats, task chats and chats with "learn from this chat" off.
- The learn job shows the writer only pins from you (by hand or by a code rule from your sentence) (`me_pins_input.py`).
- The chat's `CHAT.md` lists its jobs (`MAX_JOB_LINES` = 8).
- The list of commands the app's tool guard blocks is no longer in the guide: since the write fence (C-166, [shell fence](../plans/shell-fence.md)) the guide says only that a text check is a hint.

## What this protects against, and what it does not

An Opus review of this design said this plainly. It stops the model's *tools*, a forged request, a hand-edited `jobs.json` that keeps the old key, a job edited while you read it, and a web page steering the model.

It does **not** stop a model that has a shell on your Mac from everything. The shell runs in a macOS sandbox that can write only in the chat's folders (not the public-key file or the store's source), but it can read what your user can read, and the sandbox leaves the Keychain open on purpose (board C-259, accepted). All of that is the same user.

The app's tool guard blocks the obvious ways (anything touching `~/.margin`, the store's port, `electron`, `--inspect`, `security find-...`). That is a courtesy; the write fence around the shell is the stronger layer, and it does not hide your files from a read.

**If you let the model run shell commands without asking ("Approve tool calls: everything"), treat scheduled jobs as trusting it. For the strong guarantee, use "Ask before tools run"** (or turn the shell tool off).

A packaged, signed build with Electron's debug fuses off would close the Electron route. Not done.

#### Memory between runs

A run starts from nothing. Give the task the **Memory between runs** connector and each run is shown the last finished report (up to 3000 characters) and a notes file it keeps for itself (up to 4000 characters, plain text, replaced with `update_notes`). Notes live in the job's folder as `notes.md` and are deleted with the job. Old notes in `~/.margin/schedule/notes/<job>.txt` are still read until the next run saves, which writes `notes.md` and removes the old file. Only that task sees its notes; the run is told they may hold copied web text, so it treats them as data.

#### Logged-in sites

For sites that need a login, give the task **My signed-in browser**. You log in once in Margin's browser; the run uses that session. It never types a password: if a page asks, it puts a note on your list and stops.

#### Adding a connector (for developers)

A connector is one class in `store/src/chatstore/connectors/`, added to `default_registry` in `connectors/__init__.py`. Nothing changes in `schedule.py`, `agent_run.py`, `server.py` or the app: the Access tab, approval dialog, signature, run tools and instructions all read the list.

A connector declares: `id`, `label`, one `description` line, `read_only`; `has_accounts` and `accounts()`; `default` (whether a new task has it); `excludes` (ids switched off while this is on); `tools()`, `run_tool()`, `prompt()`; `setup_needed()`; `finish()` and `forget()` for cleanup.

`private_data` is `True` by default: what its tools return and what the model sent them stay out of the notebook, saved episodes and exported traces (`privacy.py`). Only a connector touching nothing of the person's (public web, sandbox, a task's own notes) says `False`. Forgetting fails safe. A tool name shared by a public and a private connector (`browser_*`) counts as private.

- The **order** of the list and each connector's `tag` are part of the approval signature. Only add to the end, never rename a tag, or older approvals stop matching. `store/tests/fingerprint-compat.json` pins this.
- `GET /api/connectors` is what the app reads. Older apps may still send `signedIn` and `googleAccounts`; the store maps them to access for now.

Limits: 25 steps; 20 minutes (time waiting for you does not count); at most 5 tool calls per model reply; a call repeated three times ends the run; web text is data.

## What is tested

Store tests: `tests/jobs/test_schedule.py`, `tests/jobs/test_jobfolders.py`, `tests/connectors/test_connectors.py` (includes a made-up "notes" connector from creation through approval to a run), `tests/browser/test_browser_real.py`. Real Electron: `desktop/test/job-chat-link.mjs` (four widths), `connectors-access.mjs`, `schedule.mjs` (key, native dialog, forged and raced approvals refused, native notification and Dock badge), and `schedule-model.mjs` (the real Qwen model creates, approves, runs and reports a job and a watch job). A real run from the real clock was also checked.

**Not verified:** whether you can *see* the macOS notification banner. The OS accepted it, but Focus modes or Notifications settings can hide it.

## Related

[openai/mcpfs](https://github.com/openai/mcpfs) shows MCP servers as a read-only filesystem of tool scripts (a demo). We do not use it.

## The jobparent line

Jobs made from a task, the built-in job, and jobs made before this existed have no parent. `python -m chatstore.jobparent --db <chats.db> --schedule-dir <dir>` lists old jobs whose chat it can find (never guesses); add `--apply` to fill them in.
