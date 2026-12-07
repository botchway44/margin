# Scheduled tasks (crons the model sets up for you)

How scheduled jobs work, how you approve them, and how they are kept safe.

Back to the [README](../README.md) or the [docs index](README.md).

## What a job is

Ask the model to schedule something. For example: "every weekday at 9, summarise the Hacker News front page", or "in 20 minutes check whether the build page says passed". The model creates a **job**, which is a prompt plus a schedule.

The chat store (`store/src/chatstore/schedule.py`) keeps the jobs in `~/.llama-ui-lab/schedule/jobs.json`. It runs them when the time comes, with or without the app open, as long as the store is running.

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
- The desktop app makes a fingerprint of the name, prompt and schedule, from exactly what the dialog shows. It signs the fingerprint with an Ed25519 key that stays inside the app (encrypted with the macOS Keychain).
- The store keeps only the public half. It runs a job only if the signature matches the job's exact text.
- Because of this:
  - Changing the name, prompt or schedule voids the approval.
  - A queued job whose text changed is skipped.
  - Text with hidden or control characters is refused.
  - A job too long for the dialog cannot be approved.
- You need the desktop app to approve. The Chrome version can look, but not approve.
- If you ever wipe the app's profile, delete `~/.llama-ui-lab/schedule/approver.json`. Then every job needs approving again.

### What this protects against, and what it does not

An Opus review of this design said this plainly.

It stops:

- the model's *tools*;
- a forged request;
- a hand-edited `jobs.json` that keeps the old key;
- a job edited while you read it;
- a web page steering the model.

It does **not** stop a model that has a free shell on your Mac. Such a shell can write the public-key file, run the store's source, or start Electron itself and ask the Keychain for the key. All of that is the same user.

The app's tool guard blocks the obvious ways: anything touching `~/.llama-ui-lab`, the store's port, `electron`, `--inspect`, `security find-...`. But that is a denylist, not a fence.

**If you let the model run shell commands without asking ("Approve tool calls: everything"), treat scheduled jobs as trusting it. For the strong guarantee, use "Ask before tools run"** (or turn the shell tool off).

A packaged, signed build of the app with Electron's debug fuses off would close the Electron route. This is not done.

### What a run can use

A run is a separate model loop (`agent_run.py`). It has **only**:

- the sandbox machine;
- a **private** hidden-browser context of its own (no logins or tabs shared with your chat, thrown away afterwards);
- `notify_me`.

It has no access to your files, your screen or the visible browser. It cannot ask you questions.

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
- `store/tests/test_browser_real.py`: private contexts and a restarted daemon, in a real container.
- `desktop/test/schedule.mjs`: real Electron. It covers the key, the native dialog, forged and raced approvals being refused, a real native notification and the Dock badge, against a fake model.
- `desktop/test/schedule-model.mjs`: the real Qwen model creates a job and a watch job in the real app. The real Settings panel approves, runs and reports. The watch run really sees a page and calls `notify_me`. The pill, the update and a native notification appear.
- A real run from the real clock was also checked.

**Not verified:** whether you can actually *see* the macOS notification banner. The OS accepted it, but Focus modes or System Settings > Notifications can still hide it.

## Related

[openai/mcpfs](https://github.com/openai/mcpfs) goes the other way. It shows MCP servers as a read-only filesystem of tool scripts (Linux FUSE or virtio-fs, a demo). We do not use it here.
