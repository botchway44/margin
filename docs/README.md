# Margin docs

Back to the [main README](../README.md).

## Start here

- [INSTALL](INSTALL.md): install and what it needs.
- [ARCHITECTURE](ARCHITECTURE.md): folders, how the parts work together, nine diagrams.
- [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md): knowledge, memory and compaction as built, six diagrams, code references.
- [DEVELOPMENT](DEVELOPMENT.md): run from source, tests, import chats.
- [SECURITY](SECURITY.md): where data is kept, what asks first, known limits.

## Features

- [BROWSER-AND-COMPUTER](BROWSER-AND-COMPUTER.md): hidden and visible browsers, the local-address switch, computer control.
- [SCHEDULED-JOBS](SCHEDULED-JOBS.md): tasks on a timer and how you approve them.
- [WATCHER](WATCHER.md): the login item that keeps the store running.
- [HOME-AND-TASKS](HOME-AND-TASKS.md): Home, the task list, files made for you, the control panel.
- [MEMORY](MEMORY.md): pins, summaries, the notebook and the daily learning job.
- [SCREENSHOTS](SCREENSHOTS.md): every screenshot, dark and light.
- [NOTEBOOK](NOTEBOOK.md): how each chat is saved as a searchable notebook.
- [google-connector](google-connector.md): connect Google, read, and change Sheet cells after you approve.
- [WHITEBOARD-TEMPLATES](WHITEBOARD-TEMPLATES.md): the Board tab, its templates (`/interview`, `/board`), adding your own.
- [DESKTOP](DESKTOP.md): the Electron app, working in a folder, the side panel's Files, Board and browser tabs.

## More

- [UI-CHANGES](UI-CHANGES.md): what the chat app does that plain llama.cpp chat does not, by topic.
- [PERFORMANCE](PERFORMANCE.md): swap and slow replies, measured.
- [RELEASE](RELEASE.md): build a release.
- [NOTIFICATIONS](NOTIFICATIONS.md): what notifies you, open or closed.
- [diagrams/README](diagrams/README.md): the editable `.fig` sources and how to export them.
- [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES.md) (repo root): licenses of the open-source parts.
- [store/README](../store/README.md): the chat store (Python).
- [desktop/README](../desktop/README.md): the desktop app.
- [ui/README](../ui/README.md): the chat UI (a copy from llama.cpp).

## Plans

What we decided to build and why. Most start with a status line saying how much is built; these do not: chat-paging, model-matrix, job-folder and c23-background-presummary (title says "no code yet").

- [ASK](ASK.md): select things in the side panel and ask about them.
- [plans/annotate](plans/annotate.md): mark up pages and documents and send them to the model (C-128).
- [plans/c23-background-presummary](plans/c23-background-presummary.md): start the summary in the background at about 60% full (C-23; no code yet).
- [plans/c269-chat-folder](plans/c269-chat-folder.md): the fenced shell starts in the chat's own folder (C-269; built in `shell_start.py`).
- [plans/C-184](plans/C-184.md): read-only access for the model's tools, enforced by the store (built).
- [plans/chat-paging](plans/chat-paging.md): a long chat must not load every message (C-106).
- [plans/connectors](plans/connectors.md): connectors as full-screen pages (C-127; partly built).
- [plans/context-panel](plans/context-panel.md): a Context tab showing what is in the prompt (C-175; partly built).
- [plans/dynamic-tools](plans/dynamic-tools.md): a live tool catalog for scheduled tasks (partly built).
- [plans/gpu-offload](plans/gpu-offload.md): take pressure off the GPU (C-113; partly built).
- [plans/job-folder](plans/job-folder.md): `JOB.md`, `notes.md` and `work/` in every job's folder (C-258; built).
- [plans/memory-v2](plans/memory-v2.md): the actions ledger, summary tree and per-chat folders (C-130; built except three things).
- [plans/model-matrix](plans/model-matrix.md): test Margin against other local models (C-118).
- [plans/needs-you](plans/needs-you.md): urgent updates stay on Home until handled (C-204; partly built).
- [plans/pins](plans/pins.md): pins, by hand and automatic (C-178; partly built).
- [plans/shell-fence](plans/shell-fence.md): fence the shell tool in a macOS sandbox (C-166; built).
- [plans/workspaces](plans/workspaces.md): workspaces and projects, the data-folder audit (C-169; built, slices W1 to W7).
- [plans/zero-setup-first-run](plans/zero-setup-first-run.md): zero-setup first run (C-90) and the release gate (C-91; partly built).

### Small builder briefs (plans/qwen)

- [plans/qwen/C-16](plans/qwen/C-16.md): a UI button to open a folder, .app packaging, Windows and Linux untested.
- [plans/qwen/C-67](plans/qwen/C-67.md): fix flaky tests and unify the test runner.
- [plans/qwen/C-92](plans/qwen/C-92.md): a store test that fails only on the GitHub macOS runners.
- [plans/qwen/C-107](plans/qwen/C-107.md): the export picker pages its list and counts messages in the store.
- [plans/qwen/C-108](plans/qwen/C-108.md): page the tasks list and pinned and grouped chats beyond 200.
- [plans/qwen/C-156](plans/qwen/C-156.md): download models from Hugging Face and other sources inside Margin.
- [plans/qwen/C-182](plans/qwen/C-182.md): the client test browser crashes under load (step 1 built: batches; CI use not done).
- [plans/qwen/C-190](plans/qwen/C-190.md): ship the measured hint text for connected sources.
- [plans/qwen/C-248](plans/qwen/C-248.md): low disk should pause a download, not fail it.

## History and audits

How things were decided. The live guides above say what is true now.

- [history/PAGINATION-AUDIT](history/PAGINATION-AUDIT.md): which lists page and which are capped (C-106).
- [history/SKELETON-AUDIT](history/SKELETON-AUDIT.md): why the maintainer saw no skeleton loader, and what was built (C-71).
- [history/docs-inventory](history/docs-inventory.md): the C-283 list of every doc, its purpose and what was stale.
- [history/memory-v2-history](history/memory-v2-history.md): the memory v2 plan's as-built notes, review fixes, harness details, first slice table.
- [history/notebook-history](history/notebook-history.md): the notebook guide's measurements and run notes.
- [history/workspaces-history](history/workspaces-history.md): the data-folder listing, first audit table and as-built reports of the workspaces plan.
- [history/annotate-history](history/annotate-history.md): the annotate plan's history.
- [history/context-panel-history](history/context-panel-history.md): the context panel plan's history.
- [history/scheduled-jobs-history](history/scheduled-jobs-history.md): the scheduled jobs guide's history.
- [history/pins-history](history/pins-history.md): the pins plan's history.
- [history/dynamic-tools-history](history/dynamic-tools-history.md): the dynamic tools plan's history.
- [history/connectors-history](history/connectors-history.md): the connectors plan's history.
- [history/security-history](history/security-history.md): how the limits in Security and privacy were found and decided.
- [history/shell-fence-history](history/shell-fence-history.md): the shell fence plan's attack commands, test plan, migration, slice list, signatures, as-built notes.
- [history/ui-changes-history](history/ui-changes-history.md): dated notes, test logs and review stories from UI changes.

## Measurements

- [evals/memory-baseline-2026-12-09](evals/memory-baseline-2026-12-09.md): the baseline numbers behind the notebook guide (memory v2 slice 2).
- [evals/memory-baseline-2026-12-09-long](evals/memory-baseline-2026-12-09-long.md): memory recall on a chat that fills the context window.
