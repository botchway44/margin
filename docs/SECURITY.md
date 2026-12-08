# Security and privacy

Where Margin keeps your data, what it asks before doing something, and the limits we state openly.

Back to the [README](../README.md) or the [docs index](README.md).

This page is a map. The full rules are with each feature, linked below.

## What is stored where

- Everything below lives in `~/.margin` (it was `~/.llama-ui-lab`; Margin moves it once and leaves a link at the old name, see [Install](INSTALL.md)). Tools that guard private files treat both names as the same folder.
- Chats, notes and tasks: a SQLite database at `~/.margin/chats.db`, owned by the store (see [Architecture](ARCHITECTURE.md)).
- Settings: `~/.margin/prefs.json` (mode 0600), shared by the desktop app and the browser ([UI changes](UI-CHANGES.md)).
- Scheduled jobs: `~/.margin/schedule/jobs.json`. The approval public key is in `~/.margin/schedule/approver.json` ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Notebooks of your chats: `~/.margin/notebooks/<chat id>/` ([Notebook](NOTEBOOK.md)).
- Working notes for each folder: `~/.margin/workspaces/<name>-<hash>/` ([UI changes](UI-CHANGES.md)).
- Google sign-in tokens and the client secret: the macOS Keychain (service `margin-google`), never a file ([Google connector](google-connector.md)).
- The scheduled-job approval key: an Ed25519 key inside the desktop app, encrypted with the macOS Keychain ([Scheduled jobs](SCHEDULED-JOBS.md)).

## What asks you first

- Tool calls: the chat asks before a tool runs, at the level set in "Approve tool calls". It also asks before tools leave the opened folder ([UI changes](UI-CHANGES.md)).
- Scheduled jobs do not run until you approve their exact text in a native dialog ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Computer control asks before it uses an app for the first time, before typing, and before risky keys ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).

## Privacy rules

- Pages, mail and files the model reads are marked as data, never as instructions ([Browsers](BROWSER-AND-COMPUTER.md), [Google connector](google-connector.md)).
- A job that is allowed to read mail gets no sandbox, browser or internet tools ([Google connector](google-connector.md)).
- Private chats keep none of their words in the notebook ([Notebook](NOTEBOOK.md)).

## Known limits

- The tools are not confined to the opened folder ([Desktop app](DESKTOP.md)).
- Any program running as you can read the Keychain entries ([Google connector](google-connector.md)).
- Computer control's clicking, typing and screenshots of real apps have not been run ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).
