# Margin docs

This is the list of all the guides. Back to the [main README](../README.md).

## Start here

- [INSTALL](INSTALL.md): how to install Margin and what it needs, with a first-run diagram.
- [ARCHITECTURE](ARCHITECTURE.md): what is in each folder, how the parts work together, and nine diagrams (system map, a message's journey, tool approval, memory, scheduled jobs, connectors, what leaves the Mac, restarts, code versus judgment).
- [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md): the map of knowledge, memory and compaction as built today, with six diagrams (layers, one compaction, what the model reads after it, the folder tree, how notes reach the prompt, how the model looks back) and code references.
- [DEVELOPMENT](DEVELOPMENT.md): run Margin from source, run the tests, import chats.
- [SECURITY](SECURITY.md): where your data is kept, what asks you first, and the known limits, with a trust-boundaries diagram.

## Features

- [BROWSER-AND-COMPUTER](BROWSER-AND-COMPUTER.md): the hidden browser, the visible browser, and computer control, with two diagrams.
- [SCHEDULED-JOBS](SCHEDULED-JOBS.md): tasks that run on a timer, and how you approve them (with the job diagram).
- [WATCHER](WATCHER.md): the background login item that keeps the store running, and how to remove it by hand, with a restart diagram.
- [HOME-AND-TASKS](HOME-AND-TASKS.md): the Home page, the task list, files made for you, and the control panel, with a diagram of what lands on Home.
- [NOTEBOOK](NOTEBOOK.md): how each chat is saved as a notebook the model can search, with a write-and-read diagram.
- [google-connector](google-connector.md): connect Google, read-only, with a connect-and-use diagram.
- [DESKTOP](DESKTOP.md): the Electron app and working in a folder, with a diagram of what the model is told.

## More

- [UI-CHANGES](UI-CHANGES.md): what the chat app does that a plain llama.cpp chat does not (compaction, memory, tools, connectors, projects, logs), by topic. Dated notes and test logs: [UI changes history](history/ui-changes-history.md).
- [PERFORMANCE](PERFORMANCE.md): swap and slow replies, measured.
- [plans/memory-v2](plans/memory-v2.md): decisions and reasons for the actions ledger, the summary tree and per-chat folders (built; history in [history/memory-v2-history](history/memory-v2-history.md)).
- [plans/workspaces](plans/workspaces.md): plan for workspaces and projects, the duplicate audit of the data folder and its one structure.
- [RELEASE](RELEASE.md): how to build a release, with a pipeline diagram.
- [NOTIFICATIONS](NOTIFICATIONS.md): what notifies you, open or closed, and what a click opens, with a diagram.
- [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES.md) (in the repo root): licenses of the open-source parts we use.
- [store/README](../store/README.md): the chat store (Python).
- [desktop/README](../desktop/README.md): the desktop app.
- [ui/README](../ui/README.md): the chat UI (a copy from llama.cpp).
