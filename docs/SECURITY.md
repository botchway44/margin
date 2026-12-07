# Security and privacy

Where Margin keeps your data, what it asks before doing, and the limits it states openly. Back to the [README](../README.md). This page is a map: the full rules sit with each feature, linked below.

## What is stored where

- Chats, notes and tasks: a SQLite database at `~/.llama-ui-lab/chats.db`, owned by the store (see [Architecture](ARCHITECTURE.md)).
- Settings: `~/.llama-ui-lab/prefs.json` (mode 0600), shared by the desktop app and the browser ([UI changes](UI-CHANGES.md)).
- Scheduled jobs: `~/.llama-ui-lab/schedule/jobs.json`; the approval public key in `~/.llama-ui-lab/schedule/approver.json` ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Notebooks of your chats: `~/.llama-ui-lab/notebooks/<chat id>/` ([Notebook](NOTEBOOK.md)).
- Working notes per folder: `~/.llama-ui-lab/workspaces/<name>-<hash>/` ([UI changes](UI-CHANGES.md)).
- Google sign-in tokens and the client secret: the macOS Keychain (service `margin-google`), never a file ([Google connector](google-connector.md)).
- The scheduled-job approval key: an Ed25519 key inside the desktop app, encrypted with the macOS Keychain ([Scheduled jobs](SCHEDULED-JOBS.md)).

## What asks first

- Tool calls: the chat asks before a tool runs, at the level set in "Approve tool calls", and before tools leave the opened folder ([UI changes](UI-CHANGES.md)).
- Scheduled jobs do not run until you approve their exact text in a native dialog ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Computer control asks before first use of an app, before typing, and before risky keys ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).

## Privacy rules

- Pages, mail and files the model reads are marked as data, never instructions ([Browsers](BROWSER-AND-COMPUTER.md), [Google connector](google-connector.md)).
- A job allowed to read mail gets no sandbox, browser or internet tools ([Google connector](google-connector.md)).
- Private chats keep none of their words in the notebook ([Notebook](NOTEBOOK.md)).

## Known limits

- The tools are not confined to the opened folder ([Desktop app](DESKTOP.md)).
- The Keychain entries are readable by any program running as you ([Google connector](google-connector.md)).
- Computer control's clicking, typing and screenshots of real apps have not been run ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).
