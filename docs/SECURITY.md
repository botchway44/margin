# Security and privacy

Where Margin keeps your data, what it asks before doing something, and the limits we state openly.

Back to the [README](../README.md) or the [docs index](README.md).

This page holds the rules that cut across features. Each feature page has its own detail, linked below. How each limit was found is in [security history](history/security-history.md).

## The picture: who decides

[![Trust boundaries: who decides and who is only believed](images/security-01-trust-boundaries.png)](images/security-01-trust-boundaries.svg)

The model only proposes. Four fixed checks sit between a proposal and a tool running, and you feed them with your answers. Text from strangers goes to the model as data and nowhere else. The grey boxes at the bottom are the limits this page states.

Where in the code:

- `store/src/chatstore/folderguard.py`: the verdict on one tool call.
- `guardscope.py`: the allowed list for one chat.
- `jobguard.py`: what the file tools may not write, including anything under a `.versions` folder.
- `versions.py`: the kept earlier versions of the model's work files.
- `approval.py`, `connectors/permissions.py`, `privacy.py`, `egress_proxy.py`.
- `shell_routes.py`, `fence_*.py`, `llama_profile.py`: the shell fence and the llama-server fence.
- `read_channel.py`: the read-only channel.
- `server.py`: `GET /api/ui-token` and the `x-margin-ui` checks.

## What is stored where

Everything below lives in `~/.margin`. It was `~/.llama-ui-lab`. Margin moves it once and leaves a link at the old name (see [Install](INSTALL.md)). Tools that guard private files treat both names as the same folder.

- Chats, notes and tasks: a SQLite database at `~/.margin/chats.db`, owned by the store (see [Architecture](ARCHITECTURE.md)).
- Settings: `~/.margin/prefs.json` (mode 0600), shared by the desktop app and the browser ([UI changes](UI-CHANGES.md)).
- Google sign-in tokens and the client secret: the macOS Keychain (service `margin-google`), never a file ([Google connector](google-connector.md)).
- The scheduled-job approval key: an Ed25519 key inside the desktop app, encrypted with the macOS Keychain. Its public half is in `~/.margin/schedule/approver.json` ([Scheduled jobs](SCHEDULED-JOBS.md)).

### One folder per chat

- Path: `~/.margin/workspaces/<workspace>/chats/<chat id>/`. It was `~/.margin/chats/<chat id>/` until the one-time workspaces migration.
- It holds the chat's notebook, episodes and notes ([Notebook](NOTEBOOK.md)), and `work/` for the files the model makes.
- The old folder names (`notebooks/`, `episodes/`, `memory/`) are refused by name for the model's file tools, even through the link left there.
- `~/.margin/me/` holds what the model knows about you.

### What the model's file tools can reach

- They reach only `me/`, the folder of the chat it is working in, and its own workspace's notes.
- Workspace notes it may read: `rules.md`, `progress.md`, `notes.md`, `notes/`, `history/` and the `WORKSPACE.md` view.
- Not another chat in the same workspace, not another workspace, and not `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or the database.
- They may write the notes files and `notes/`.
- Only the store writes `history/`, `WORKSPACE.md`, the episodes, a job's `JOB.md`, `job.json`, run records and notebook, and the pin files. A job's `rules.md`, `progress.md` and `notes.md` are the exception, see "Scheduled jobs" below.
- A regular file with a second hard link is refused a write anywhere in the folder. A read is not refused, because only the shell can make a hard link.
- A chat folder or workspace folder that is a link is not trusted as the chat's own.

### Scheduled jobs

- The live list is `~/.margin/schedule/jobs.json`.
- Each job also has a folder with its own `job.json` (mode 0600), in its chat's folder (`chats/<chat>/jobs/<job>/`) or in `me/jobs/<job>/`.
- A restore from those folders trusts only the signed text.
- The deleted-job list (`schedule/deleted.json`) and the latest approval of each job (`schedule/approvals.json`) live in the schedule folder. Neither the file tools nor a shell command can write there.
- So a planted or edited `job.json` can neither bring back a deleted job nor an older approval.
- A chat's file tools may write only `rules.md`, `progress.md`, `notes.md` and the files below `work/` of the jobs made in that chat. A run is shown the notes as data. `work/` is versioned like a chat's.
- They are kept off `JOB.md` (the index the store writes), `job.json`, run records and notebooks.

### Working notes

- Where: the chat's own project, `~/.margin/workspaces/<workspace>/`. That holds `notes.md`, `notes/<folder>.md` and `history/` (the copies taken at a compaction and before a Keep press).
- Nothing writes a `NOTES.md` any more.
- A folder's old `NOTES.md` from before workspaces (`~/.margin/workspaces/<name>-<hash>/`) is read only, for a chat with no workspace yet. Nothing is created there. The one-time migration renames it to `notes.md` ([UI changes](UI-CHANGES.md)).
- **Keep for this project** and **Keep for all chats** are the only ways a pin's words reach a project's or your notes. Each needs a press on the Memory page (`POST /api/pins/keep`, page token).
- The notes file is copied to `history/` first. A linked or oversized notes file is refused.

### The "Learn from my chats" job

The scheduled job ([Scheduled jobs](SCHEDULED-JOBS.md)) is the one path that carries a fact from one chat to every other chat. It writes only into `me/notes.md`.

What runs it:

- It runs only after you approve it, and only while the chat model is idle.
- It sends text only to a writer that stays on this computer (the small local model). Owner decision 2026-12-10: if your summary writer is Claude or Codex, installed or not and allowed or not, the job does not run. It says so in its result and never falls back to another writer.
- It makes one writer call per scope and never mixes two projects in one call.

What the writer sees:

- Per active chat, only `notes.md`, `progress.md` and the chat's active pins from `pins.jsonl`. Of the pins, only the ones that come from you: hand pins and pins a code rule made from your own sentence, never a model, tool, web or assistant pin.
- Never a private chat, the notebook, episodes or tool output. A test records every file the job opens.
- The request is capped as a whole. It drops the oldest whole chats and writes a line in the scheduler log.
- Lines that look like secrets or are about health are removed before the writer sees them. A pin you removed while the run waited is read again and not sent.
- Separately, code (never a writer) reads the text of your own messages in that chat and its pins files. That is only to check whose words a quote is.

What gets written:

- The writer's answer is data. Each line needs a quote that is really in that chat's notes or pins.
- A line is written without asking only when both hold. The quote is also in your own words in that chat (your messages, or your own hand-written pins, never a pin the model wrote). And the line is one whole sentence of those words: not a question, not a quoted line. Text you paste into a message counts as your words.
- A rephrased line can say who, how often, when or whether differently, and no word list catches every such change. So a rephrased line is only a proposal.
- Every other line is only shown to you to decide: every line from a project, and every line that overlaps what is already known.
- A line you declined, removed or undid is never written again, not even reworded. A line like one of them is at most a proposal.
- Every write keeps the old content ([versions](plans/memory-v2.md)) and has an Undo. Any single line can be removed.
- Undo, Remove and every answer are written to the scheduler log.
- A compromised writer, or a planted note, can propose lines, not write them. It cannot change `rules.md` or `progress.md`.

## What asks you first

- Tool calls: the chat asks before a tool runs, at the level set in "Approve tool calls" ([UI changes](UI-CHANGES.md)).
- Files outside the opened folder: see "Folders and files outside the opened folder" below.
- Scheduled jobs do not run until you approve their exact text in a native dialog ([Scheduled jobs](SCHEDULED-JOBS.md)).
- Computer control asks before it uses an app for the first time, before typing, and before risky keys ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).

## Folders and files outside the opened folder

### The card

- A chat works in one folder: the one you opened, or a folder of its own.
- When the model asks a file tool (read, write, edit, search) to use a place outside it, the chat stops and shows one short card. It names the tool and the path.
- The card has three answers: **Allow once** (this call only; attaches nothing), **Always allow for this project** (attaches the folder to the chat's project and remembers it) and **Reject**. Reject has the focus.

### How a path is judged

- The path is checked where it really leads, not as it is written.
- `..`, `~`, `$HOME`, links and capital or small letters on a Mac are all followed. A link inside your folder that points elsewhere counts as elsewhere.
- A file that does not exist yet is judged by the folder it would be made in.
- The store makes the decision, not only the screen. The app runs a file tool only after the store has said yes or you have.

### What "Always allow" does

- It attaches the folder to the chat's workspace at the level *always* (`folders.json` in the workspace's folder). It covers that folder and what is under it, for every chat in that workspace. Other workspaces do not share it.
- A folder attached at *ask* (the default) is a working folder of the project but gets no access by that: the card still asks.
- "Allow once" lives only in the page for that chat or run. It is never stored.
- The grant is not offered for the whole disk or for anything inside `~/.margin`.
- Only a click on the card (or the person on the project's Folders list) can add to it. The model's file tools cannot write `folders.json`. The store's `POST /api/folderguard/allow` needs the page's token (`x-margin-ui`), like the Projects routes. A bare request gets 403.
- Taking a folder off a project also clears the stored working folder of every chat in that project that was using it.
- A chat that has no workspace yet (stored before workspaces, until the migration) keeps the older list in your settings (`Margin.folderAccess`).

### Unattended runs

- Scheduled jobs that run unattended have no file tools on this Mac at all (`agent_run.py`).
- Only a run you open as a chat can use a folder. It cannot be asked, so it uses only the folders set to *always*.

### Never allowed

- The chat store (`~/.margin`, also reachable as `~/.llama-ui-lab`) is never allowed: not once, not always, not by a link that points into it.
- A folder that holds Margin's data folder, or your whole home folder, cannot be attached or allowed. So the start path cannot be above `~/.margin`.

### The approval level

- "Approve tool calls" still decides how much asks.
- At "Everything", a call outside the folder runs without the card, and the log records it (`tool.outside_auto`). An install from before 2026-12-11 keeps "Everything". A new install starts at "Inside the opened folder".
- Private files stay blocked at every level.

## Privacy rules

- Pages, mail and files the model reads are marked as data, never as instructions ([Browsers](BROWSER-AND-COMPUTER.md), [Google connector](google-connector.md)).
- A job that is allowed to read mail gets no sandbox, browser or internet tools ([Google connector](google-connector.md)).
- Private chats keep none of their words in the notebook ([Notebook](NOTEBOOK.md)).

## The shell fence

The app's shell tool (`exec_shell_command`) is not run by llama-server on this Mac. It goes through the chat store, in a macOS sandbox. Why a sandbox and not only a card: a card can only ask about a path it can see in the command text, and a command can build a path while it runs.

### What it does

- The app calls `POST /api/shell/run` (page token and `x-conversation-id` header needed).
- The command can write only in these places: the chat's `work/` folder, the opened folder, the folders you set to *always allow*, and the folders you approved on the card for that one command.
- It starts in the opened folder, or in the chat's `work/` when none is open.
- A write anywhere else fails with "Operation not permitted".
- The page still scans a command for obvious paths, to ask first.
- The store builds the allowed places itself from the conversation. The page can add only "once" folders, and only ones the guard just asked about for that exact command.
- There is no unfenced fallback. If the fence cannot run on this Mac, the command is refused (503), and the shell is off until Margin restarts.
- If the fence cannot run on this Mac, the page asks every time at every level, and the store refuses the command anyway.
- The store's log keeps only the name of a well-known program (`git`, `npm`, ...) and otherwise `other`. A token pasted at the start of a command never reaches the log.

### What it cannot do

- Network: no connection to this Mac (`localhost`), no Apple Events, no launching apps, and no connection to a local unix socket (docker, tmux, ssh-agent) except name lookups. The internet stays open.
- Inside `~/.margin` the command cannot read or write anything except what its chat may read: this chat's folder, `me/` and its workspace's notes. It cannot read another chat's folder or another workspace's notes.
- It cannot read a job's `job.json`, or the run records and notebook under `me/jobs/`. The job's notes, `JOB.md` and rules can still be read.
- Why: the data folder holds approval signatures and mail from job runs.
- `POST /api/workspace` decides where the shell starts and what it may write. It needs the page token like the other writing routes.

### Limits we accept

- Reads outside `~/.margin` are not fenced. A command can read whatever your user can read.
- The macOS Keychain is left open on purpose (board C-259, accepted).
- Anything started outside the app is not fenced.
- The job-state rule matches by name. A project of yours laid out as `.../jobs/<x>/job.json` cannot be read by the shell, and neither can a chat's own `jobs/<k>/job.json`, which the file tools may read.
- A job run's own chat folder, `me/jobs/<job>/runs/<run>/`, stays readable to that run, except its `job.json`.
- A hard link that already exists (made before the fence, or by you) in a job run's folder or a chat's `work/` lets the shell read the job's `job.json` and another run's files. The deny is by name, and a hard link has no path of its own. The fence refuses to make a new one.
- A command that builds a path while it runs is stopped when it writes, but not when it only reads.
- A command starts in the opened folder. In an older chat whose own folder differs, it can write there with no card (C-269, [planned](plans/c269-chat-folder.md)).
- At the default approval level no card is shown, so a command can write only in the chat folder, the opened folder and the always-allowed folders.

### Running and stopping

- Output streams while the command runs.
- **Stop** stops the command. The store kills the command's process group, and every descendant it can find by parent, as soon as the page's connection closes.
- The time limit of a foreground command is 120 s by default, at most 600 s.
- A command moved to the background (or started with `background: true`) runs in the same fence for up to 4 hours. Stop, the time limit and the store's exit end it and everything below it. A child that called `setsid` is found by parent while the command is alive, so it is ended too.
- At most 8 commands run in the store at once and 4 per conversation. A background job is visible and stoppable only from its own conversation.
- Finished commands keep at most 40 jobs and 16 MB of output for 10 minutes, oldest dropped first.
- Not covered: a daemon that double-forked, so that its parent already exited, cannot be found and keeps running inside the fence.
- Not covered: if the store is killed with SIGKILL or crashes, nothing can stop its commands, and the next start does not look for them. They run on until they end.
- The shell, stream and job routes are refused on the read channel (below).

### A shell that llama-server serves itself

- A llama-server that serves its own host shell (an old `run.sh`, or a custom `TOOLS` list that names it) is not behind the fence.
- Margin asks before every command it runs, at every approval level, with no "always".
- The page cannot tell a container from this Mac, so a `TOOLS_RUNTIME=docker:*` shell asks too.
- To move the shell into the fence, restart llama-server from the current `run.sh`.
- llama-server no longer serves `background_task` on this Mac either.

### llama-server itself is fenced

llama-server is started inside its own macOS sandbox (`llama_profile.py`, started by `run.sh`). Its file tools (`write_file`, `edit_file`) still write, but only where the profile lets them.

- **Default deny.** Every write is refused except in the temp folders, the devices, its chat folders and the project folders known when it started: the open folder, the recent ones, the folders attached to a workspace, and `MARGIN_WRITABLE_DIRS`.
- Why default deny and not a list of refused folders: a list leaves every other folder open (a `.pth` file in the python libraries, the Homebrew folders, `~/.local/bin`). Your home folder as a whole is not allowed back.
- A folder chosen after it started is writable for its file tools only after a restart of llama-server.
- It never writes inside a git `.git` folder, in any spelling of the name. No write there, and none that moves, replaces or makes one.
- Inside the data folder it may write only the names the file tools may write (a mirror of `jobguard.py`). It may not read the database, settings, `server.env`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or any `job.json`.
- It may not write login files (`.zshrc`, `.gitconfig`, ...), launch-agent folders, `~/.ssh`, the folders that hold programs, Margin's code, or the llama.cpp binary. A rename cannot get round this, because moving a folder above a refused path is refused too.
- It refuses connections to this Mac, Apple Events and launching apps. Why: an app started with `open` runs outside the profile, and a request to the store with a forged Origin header can get a page token. llama-server never calls the store, so nothing it needs is lost. A command run through llama-server's own shell cannot reach `localhost:3000` either.
- If `sandbox-exec` is missing or the profile cannot be built, `run.sh` starts it unwrapped and prints one line saying so.
- The profile cannot tell one chat from another, so another chat's `rules.md` has the same name as this chat's and stays writable there. The store guard keeps that out.
- `.versions/` under a `work/` is writable there too. The guard refuses it.
- A project's `.git` cannot be written by those tools at all. Git itself runs through the fenced shell.
- The macOS Keychain is left open on purpose here too (C-259).

## The read channel for the model's read tools

The model's read tools (`search_chats` and the four notebook tools) send every store request with the header `x-margin-access: read`. The page's read-only table views send it on every request they make, writes included.

The store (`store/src/chatstore/read_channel.py`) lets a marked request do only these things:

- `POST /api/<table>/get` and `/query`.
- `GET /api/<table>`.
- `GET /api/search/messages`.
- `GET /api/notebook`. It may still repair its own log from the chat database before it reads.

Every other request is refused with 403, including routes added later. Any other header value is refused with 400. It is a plain mark, not a secret.

What it does not stop:

- Page code that leaves the header off (it shares one JavaScript world with the page token).
- Other programs on this Mac. They can leave the mark off, or fetch the page token.
- A command run in an unfenced shell.

It guards against a bug that makes a read tool write, not against an attacker.

## Known limits

### Search tools and links

- A symbolic link is followed by the file tools. It is judged where it leads.
- A hard link has no path of its own. A file with two hard links is refused a write, but a read of it is not refused, and a search tool that walks a folder holding one reads through it.
- Search tools follow links inside an attached folder, so the store looks first (C-207). Before `grep_search` or `file_glob_search` runs, with or without a path (with none it starts in the opened folder), the store walks the folder without following links.
- It refuses the search if a link leads into `~/.margin` (any spelling of its name, upper or lower case) or to a folder holding it.
- It refuses the search if a hard link points at one of the files directly in `~/.margin` (the database, settings, `server.env`, `approver.json`).
- A link to somewhere else asks first.
- It also refuses a folder it cannot check fully: more than 20,000 entries ("too many files to check; pick a smaller folder"), too deep, or a folder it may not read.
- A hard link to a file deeper in `~/.margin` (a chat's notes) is not found.
- A link made after the check and before the search runs is not stopped by the check alone. The macOS sandbox around llama-server is the backstop.
- `exec_shell_command` is not covered by this check. It runs in the shell fence, which stops writes outside the allowed places and reads inside `~/.margin`, but not reads elsewhere.
- A link can be swapped between the check and the moment the tool opens the file. This is a narrow window and is not closed.

### Page and store can differ

- For a chat that has a workspace, the page's quick check and the store's guard use the same allowed list.
- A chat with no workspace yet (stored before workspaces) is different. The page asks without an opened folder, and the store adds the old notes of the opened folder. So the store may allow what the page refuses. The store's answer is the one that counts.
- If the store cannot be reached, the app falls back to a plainer check that cannot see links and cannot remember "always allow".
- A write the store cannot be asked about (store down, an error, no answer in 10 seconds) is refused by the page. Why: the store keeps the earlier version before a write, and cannot do that unasked.
- A write to a path the guard cannot resolve is refused by the guard, never asked about.

### The earlier-versions copy

- Before the folder guard allows a `write_file` or `edit_file`, the store keeps the old content of the work file. The write itself is done by llama-server and cannot be hooked.
- So the copy and the write are not one atomic step. A second window, an editor or a shell command can change the file in between. The next write keeps whatever is there then.
- A change made only by the shell, or outside the app, is not versioned at all.
- A file the store cannot keep (disk full, a link in the way, over 50 MB) is not written.
- The file tools are allowed to read `.versions`. Whether a model finds it by itself (for instance whether `file_glob_search` lists hidden folders) is not measured. That is why `CHAT.md` names it.

### Other limits

- Any program running as you can read the Keychain entries ([Google connector](google-connector.md)).
- `POST /api/prefs` takes no page token, so any program on this Mac can set most settings. The one settings key that holds folder grants is refused there. Other writing routes (Projects, pins, workspace, shell, folder grants) need the token.
- Computer control's clicking, typing and screenshots of real apps have not been run ([Browsers and computer control](BROWSER-AND-COMPUTER.md)).
