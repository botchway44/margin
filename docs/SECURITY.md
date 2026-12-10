# Security and privacy

Where Margin keeps your data, what it asks before doing something, and the limits we state openly.

Back to the [README](../README.md) or the [docs index](README.md).

This page is a map. The full rules are with each feature, linked below.

## The picture: who decides

[![Trust boundaries: who decides and who is only believed](images/security-01-trust-boundaries.png)](images/security-01-trust-boundaries.svg)

The model only proposes. Four fixed checks sit between a proposal and a tool running, and you feed them with your answers. Text from strangers goes to the model as data and nowhere else. The grey boxes at the bottom are the limits this page states.

**Limits of the earlier-versions copy (memory 7d).** The store keeps the old content of a work file just BEFORE the folder guard allows a `write_file`/`edit_file`; the write itself is done by llama-server and cannot be hooked. So the copy and the write are not one atomic step: a second window, an editor or the shell (C-166) can change the file in between (the next write keeps whatever is there then), and a change made only by the shell or outside the app is not versioned at all. A write the store cannot be asked about (down, an error, no answer in 10 seconds) is refused by the page, and a write to a path the guard cannot resolve is refused by the guard, never asked about. A file the store cannot keep (disk full, a link in the way, over 50 MB) is not written. What is proven is that the file tools are ALLOWED to read `.versions`; whether a model finds it by itself (for instance whether `file_glob_search` lists hidden folders) is not measured, which is why `CHAT.md` names it.

Where in the code: `store/src/chatstore/folderguard.py` (the verdict), `guardscope.py` (the allowed list for one chat), `jobguard.py` (what may not be written inside it, including anything under a `.versions` folder: the kept earlier versions of the model's work files, `versions.py`, which the store writes just before a work-file write is allowed and which can be read but never written by the file tools), `approval.py`, `connectors/permissions.py`, `privacy.py`, `egress_proxy.py`, and the `GET /api/ui-token` and `x-margin-ui` checks in `store/src/chatstore/server.py`.

## What is stored where

- Everything below lives in `~/.margin` (it was `~/.llama-ui-lab`; Margin moves it once and leaves a link at the old name, see [Install](INSTALL.md)). Tools that guard private files treat both names as the same folder.
- Chats, notes and tasks: a SQLite database at `~/.margin/chats.db`, owned by the store (see [Architecture](ARCHITECTURE.md)).
- Settings: `~/.margin/prefs.json` (mode 0600), shared by the desktop app and the browser ([UI changes](UI-CHANGES.md)).
- Scheduled jobs: the live list is `~/.margin/schedule/jobs.json`; each job also has a folder with its own `job.json` (mode 0600) in its chat's folder (`chats/<chat>/jobs/<job>/`) or in `me/jobs/<job>/`. A restore from those folders trusts only the signed text; the deleted-job list (`schedule/deleted.json`) and the latest approval of each job (`schedule/approvals.json`) are kept in the schedule folder, which the model's file tools cannot touch (the shell is not fenced, see the shell note in this section), so a planted or edited `job.json` can neither bring back a deleted job nor an older approval. The folder guard keeps the model's file tools off `job.json`, run records and notebooks. The approval public key is in `~/.margin/schedule/approver.json` ([Scheduled jobs](SCHEDULED-JOBS.md)).
- One folder per chat, `~/.margin/workspaces/<workspace>/chats/<chat id>/` (`~/.margin/chats/<chat id>/` until the one-time workspaces migration moves it): its notebook, episodes and notes ([Notebook](NOTEBOOK.md)), and `work/` for the files the model makes. The old folder names (`notebooks/`, `episodes/`, `memory/`) are refused by name for the model's file tools, even through the link left there. `~/.margin/me/` holds what the model knows about you. The model's file tools reach only `me/`, the folder of the chat it is working in, and its own workspace's notes (`rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` to read, the `WORKSPACE.md` view). Not another chat in the same workspace, not another workspace, and not `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or the database. It may write the notes files and `notes/`; `history/`, `WORKSPACE.md`, the episodes, a job's files and the pin files are written by the store only. A regular file that has a second hard link is refused a write anywhere in the folder (a read is not: only the shell can make a hard link), and a chat folder or workspace folder that is a link is not trusted as the chat's own.
- The scheduled "Learn from my chats" job ([Scheduled jobs](SCHEDULED-JOBS.md)) is the one path that carries a fact from one chat to every other chat, and only into `me/notes.md`. It runs only after you approve it, opens exactly two files per active chat (`notes.md`, `progress.md`; never a private chat, the notebook, episodes or tool output; every open is recorded in its test), sends the text only to the summary writer you chose (one scope per call, never two projects together; an outside writer needs `allowExternal` read again at the call, and lines that look like secrets or are about health are removed before it), and treats the writer's answer as data (each line needs a quote that is really in that chat's notes). Every write keeps the old content ([versions](plans/memory-v2.md)) and has an Undo; a line that contradicts your notes is shown to you, not written. A compromised writer can propose lines, not write them without the checks, and cannot change `rules.md` or `progress.md`.
- Working notes: in the chat's workspace, `~/.margin/workspaces/<workspace>/` (`notes.md`, `notes/<folder>.md`). A folder's notes from before workspaces are at `~/.margin/workspaces/<name>-<hash>/` until the one-time migration moves them ([UI changes](UI-CHANGES.md)).
- Google sign-in tokens and the client secret: the macOS Keychain (service `margin-google`), never a file ([Google connector](google-connector.md)).
- The scheduled-job approval key: an Ed25519 key inside the desktop app, encrypted with the macOS Keychain ([Scheduled jobs](SCHEDULED-JOBS.md)).

## What asks you first

- Tool calls: the chat asks before a tool runs, at the level set in "Approve tool calls" ([UI changes](UI-CHANGES.md)).
- Files outside the opened folder: see "Folders and files outside the opened folder" below.
- Scheduled jobs do not run until you approve their exact text in a native dialog ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Computer control asks before it uses an app for the first time, before typing, and before risky keys ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).

## Folders and files outside the opened folder

- A chat works in one folder: the one you opened, or a folder of its own. When the model asks a file tool (read, write, edit, search) to use a place outside it, the chat stops and shows one short card. It names the tool and the path, and gives three answers: **Allow once**, **Always allow this folder** and **Reject**. Reject is the one that has the focus.
- The path is checked where it really leads, not as it is written. `..`, `~`, `$HOME`, links (a link inside your folder that points elsewhere counts as elsewhere) and capital or small letters on a Mac are all followed. A file that does not exist yet is judged by the folder it would be made in.
- "Always allow this folder" attaches the folder to the chat's workspace at the level *always* (`folders.json` in the workspace's folder) and covers that folder and what is under it, for every chat in that workspace. (Scheduled jobs that run unattended have no file tools on this Mac at all, `agent_run.py`; only a run you open as a chat can use a folder, and it uses only the folders set to *always*.) A folder attached at *ask* (the default) is a working folder of the project but gets no access by that: the card still asks. "Allow once" lives only in the page for that chat or run; it is never stored, so a run opened as a chat, which cannot be asked, uses only the folders set to *always*. The grant is not offered for the whole disk or for anything inside `~/.margin`. Other workspaces do not share it. Only a click on the card (or the person on the project's Folders list) can add to it: the model's file tools cannot write `folders.json`. A chat that has no workspace yet (stored before workspaces, until the migration) keeps the older list in your settings (`Margin.folderAccess`).
- The chat store (`~/.margin`, also reachable as `~/.llama-ui-lab`) is never allowed: not once, not always, not by a link that points into it. The decision is made by the store, not only by the screen, and the app runs a file tool only after the store has said yes or you have.
- The setting "Approve tool calls" still decides how much asks. At "Everything" (the default) a call outside the folder runs without the card, and the log records it (`tool.outside_auto`). Private files stay blocked at every level.

## Privacy rules

- Pages, mail and files the model reads are marked as data, never as instructions ([Browsers](BROWSER-AND-COMPUTER.md), [Google connector](google-connector.md)).
- A job that is allowed to read mail gets no sandbox, browser or internet tools ([Google connector](google-connector.md)).
- Private chats keep none of their words in the notebook ([Notebook](NOTEBOOK.md)).

## Known limits

- The model's tools run in the model server, not in Margin. The card and the store's check are the fence, and they apply to the file tools. The shell tool takes free text, so it is only scanned for obvious paths (`/abs`, `~`, `$HOME`, `..`): a command that builds a path while it runs is not seen, and "Always allow this folder" never covers the shell. This is **not closed** (board C-166). In workspaces it means a shell command can still read another chat's folder or another workspace's notes (`cd work; cd ..; cd ..; cat <other chat>/rules.md` is not seen), and can write `folders.json` or `schedule/`. Only the file tools are fenced between chats and workspaces.
- The page's quick check of a tool call and the store's guard use the same allowed list for a chat that has a workspace. A chat with no workspace yet (stored before workspaces) is different: the page asks without an opened folder, the store adds the old notes of the opened folder, so the store may allow what the page refuses; the store's answer is the one that counts. A symbolic link is followed by the file tools (it is judged where it leads); a hard link has no path of its own, so a file with two hard links is refused a WRITE but a READ of it is not refused, and a search tool that walks a folder holding one reads through it. **Search tools follow links inside an attached folder:** the guard judges only the path a search STARTS at, so `grep_search` on an attached folder that contains a link into `~/.margin` can walk into it. This is a limit of the model server's search tools (not closed, on the board). A folder that holds Margin's data folder, or your whole home folder, cannot be attached or allowed, so the start path cannot be above `~/.margin`.
- A link can be swapped between the check and the moment the tool opens the file. This is a narrow window and is not closed.
- If the store cannot be reached, the app falls back to a plainer check that cannot see links and cannot remember "always allow".
- Any program running as you can read the Keychain entries ([Google connector](google-connector.md)).
- Computer control's clicking, typing and screenshots of real apps have not been run ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).
