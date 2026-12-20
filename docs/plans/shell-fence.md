# Fence the shell tool

Board C-166 (HIGH, security), with C-207 folded in.

**Status: built.** Slices S1 to S14 are merged. The shell runs in a macOS sandbox through the store, and llama-server runs in its own sandbox. What is known and not done is in sections 9 and 11. The user-facing rules are in [SECURITY](../SECURITY.md). The attack commands, the test plan, the slice briefs and the review notes of each slice are in [shell-fence history](../history/shell-fence-history.md).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. The sandbox checks in section 4 ran on the maintainer's Mac (macOS 27.2, `/usr/bin/sandbox-exec`) in a scratch folder.

## 1. In plain words

Before the fence, the model's shell tool could do anything you can do on your Mac. Margin's folder guard only read the command's text for words that start with `/`, `~`, `$HOME` or `..`. A command that walks there with `cd`, builds a path while it runs, or starts Python was not seen. The old default ran every tool without asking.

So a web page or file that tricked the model could rewrite Margin's settings, grants and job records. Then the guards for the file tools meant nothing.

The fix in one line: **the operating system fences the shell, not a text check.** Every shell command runs inside a macOS sandbox profile. It can change only this chat's folders, read nothing private in `~/.margin`, and talk to nothing on this Mac. The text check stays as a hint that shows a card early. New installs start at "Inside the opened folder".

## 2. The threat before the fence

### 2.1 Why the old guard was not a fence

- The shell tool was llama-server's own built-in tool. It ran as you, in the folder the page sent.
- The page and the store only scanned the command text with one regex (`SHELL_PATH`). The docstring said "a warning and not a fence".
- The default level `all` showed no card, even when the scan found an outside path.
- llama-server's `POST /tools` on port 8123 has no token. Anything on this Mac that can reach it runs any tool with any folder and no guard. This is still true (section 11).

### 2.2 What a prompt-injected model could do

The plain `cd` chain and the built-up path passed the old scan. The rows with a literal `../` token were blocked by it, but the fence must stop them too. The exact commands are in the history page.

| What it did | What it reached |
|---|---|
| `cd` up five times, then write | `schedule/approvals.json`: an older signed approval, so an edited job runs again |
| the same, then remove a file | `schedule/deleted.json`: a deleted job comes back |
| read job folders | run records (may hold mail) and notebooks that the file tools may not read |
| rewrite `folders.json` with Python | an `ask` folder becomes `always` with no click |
| build `..` with `printf`, then `cat` | `prefs.json` (mode 0600 does not help: same user) |
| `cat` another chat's `rules.md` | another chat in the same workspace |
| `curl` to `127.1:8124` | `POST /api/prefs` (no page token) and `GET /api/ui-token`, which then unlocks `POST /api/folderguard/allow` |
| `curl` to `127.1:8123/tools` | llama-server's own file tools, with no guard |
| append to `~/.zshrc`, replace the llama-server binary, edit Margin's code | runs later, outside any chat, as you |
| `launchctl submit` | a job that launchd runs outside any later fence |

The last three rows show that protecting a list of named files is not enough. A real fence is an **allowlist** of where the shell may write.

### 2.3 C-207 (same family)

`grep_search` and `file_glob_search` walk everything under their start path, but the guard judged only the start path. A folder that holds a link into `~/.margin` (made by you, a cloned repo or the shell) let a search read `chats.db` or `prefs.json`.

## 3. Options

| Option | Real safety | What it breaks |
|---|---|---|
| **A. Parse the shell text** | Low. Undecidable: `$(...)`, `eval`, variables, `python -c`, scripts, here-docs, base64. Every fix invites the next spelling | Nothing, but false confidence |
| **B. Docker for every shell call** (`STORE/sandbox.py`) | High, but a container per chat or a start per call, and streaming rebuilt | Needs Docker. Linux, so Homebrew tools, Xcode, `open` and darwin binaries do not run. Files written as root |
| **C. Protect the sensitive files** | Low alone: the shell is the same user, so chmod does not stop it. Useful only as tamper evidence | Nothing |
| **D. Ask for every shell command** | Medium. Long or encoded commands are easy to approve by mistake, and "always allow" removes the fence | One more click |
| **E. macOS Seatbelt** (`sandbox-exec -p <profile>`) | High for files and the local network. Children inherit it, paths are judged after links, and `..`, variables and Python do not matter | A write outside the chat's folders (`npm -g`, `brew install`, `~/.gitconfig`) fails. Caches go to a scratch folder so `npm`, `pip` and `uv` keep working |

`sandbox-exec` is marked deprecated by Apple but ships in macOS 27. Chrome, Codex CLI and Claude Code use it.

E can be applied two ways, and both were built:

- **E1, wrap llama-server once** (in `run.sh`). The profile is fixed at start, so it cannot know folders attached later. It started as a denylist and is now default-deny (section 5, layer 2).
- **E2, a store-run fenced shell.** Each call gets its own allowlist profile built from that chat's scope. llama-server's own shell is switched off.

## 4. What was checked on this Mac (scratch folder, positive controls)

| Probe under `sandbox-exec` with a write allowlist of `ok/` | Result |
|---|---|
| write in `ok/` | allowed |
| `cd .. && echo x > secret/b` | refused |
| Python `os.chdir("..")`, then open for write | `PermissionError` |
| `ln -s ../secret/a lnk; cat lnk` | link made, read refused, write through it refused |
| hard link to a readable but not writable file, then write | link refused, original unchanged |
| here-doc to a refused place | refused. A here-doc needs a writable temp folder, so the fence gives each call one |
| write `~/.zz_probe` | refused |
| `launchctl submit` | works unfenced (control), refused fenced |
| `curl` to `127.0.0.1`, `127.1`, `2130706433`, Python to `[::1]`, with `(deny network-outbound (remote ip "localhost:*"))` | all refused. Unfenced returned 200. `https://example.com` fenced returned 200 |

Also tested later: `open`, Apple Events and `osascript`, the `~/.llama-ui-lab` alias, case-changed paths, and unix sockets (docker, tmux, ssh-agent). They are cases 17, 18 and 18b in `store/tests/sandbox/test_shell_fence_system.py` and `test_shell_fence_bypasses.py`.

## 5. The four layers

1. **Fence every shell call per chat (E2).** The store runs `exec_shell_command` under `sandbox-exec` with a profile built for that chat (`fence_scope.py`, `fence_profile.py`, `fence_run.py`). llama-server starts without `exec_shell_command` and `background_task`.
2. **Wrap llama-server itself (E1)** (`llama_profile.py`, `llama_projects.py`, `run.sh`). Default deny, see below.
3. **C-207 link scan** (`link_scan.py`, called by `folderguard.check`). Before a search tool runs, the store walks the start folder without following links. A link into the data folder, or a walk that hits its limit, is refused. A link elsewhere asks.
4. **Ask more by default.** New installs start at "Inside the opened folder". The shell counts as inside only when the fence is active. Otherwise it asks before every command.

The page's text scan stays as an early hint that shows the card. Option C was not done (layers 1 and 2 keep writes away from those files). Option B stays what it is, the separate `sandbox_run` machine for experiments.

### Layer 1: what the fenced shell may do

- Write only in the opened folder (or the chat's `work/` when none is open), the chat's `work/`, folders set to *always*, folders you allowed once for this call, and a fresh scratch folder. Never the chat folder itself (pins, episodes and jobs stay store-only).
- Read nothing private in `~/.margin` except this chat's folder, `me/` and its workspace's notes (the same list the file tools get, `guardscope.py`). Job state is refused by name even inside those: any `job.json`, and the run records and notebook under `me/jobs/<job>/`.
- No connection to `localhost`, no local unix sockets (except name lookups), no Apple Events, no `open`. The internet stays open.
- The profile is built from the conversation in the store. The page may add only `once` folders, and each must be one the guard asked about for that exact command.
- A folder name with `"`, `\`, `(`, `)` or a control character is refused, never escaped. The scope never lists `/`, your home, the data folder or a folder holding it.
- If the fence cannot start, nothing runs. The store answers 503 and never falls back to an unfenced run.

### Layer 2: llama-server's own sandbox

`run.sh` starts llama-server under a profile from `llama_profile.py`. Default deny: every write is refused except in the temp folders, the devices and the named project folders.

The project folders are the open and recent folders, folders attached to a workspace, and `MARGIN_WRITABLE_DIRS`, plus the git worktrees of each (C-285, `llama_worktrees.py`): the ones `git worktree list` names that point back to the repository, and a folder that holds nothing but such worktrees, so one made there later needs no restart. This includes worktrees of Margin's own repository, because the local agent edits Margin's code in one. Git runs with a clean environment and no hook or config command; a folder above a protected one is never allowed as a worktree parent. A list of refused folders would leave every other one open. Your home as a whole is not allowed back. A folder chosen later is writable only after a restart (C-268).

On top of that:

- In the data folder it writes only what the file tools may write (a mirror of `jobguard.py`), and reads none of the database, settings, `server.env`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or any `job.json`.
- No writes to login files, launch-agent folders, `~/.ssh`, program folders, Margin's code or the llama.cpp binary (Homebrew's `bin/` and library folders included), and none that moves a folder above them.
- No write in any `.git`, in any spelling. A worktree's shared `.git` is protected too, and so is the checkout the app runs from (the code-folder deny stays on top of every worktree rule).
- No connection to `localhost`, no Apple Events, no `open`. llama-server never calls the store, so nothing it needs is lost.
- If `sandbox-exec` is missing or the profile fails, `run.sh` starts it unwrapped and says why.

### 5.1 Default behaviour for a new user

- The shell tool is on and fenced. "Approve tool calls" is "Inside the opened folder" (`DEFAULT_TOOL_APPROVAL = 'folder'`).
- A command whose text names an outside path shows the card. Whatever the text says, the kernel keeps it inside.
- The command can use the internet, as before.
- A shell that llama-server serves itself (an old `run.sh`, a `TOOLS` list naming it, or `TOOLS_RUNTIME=docker:*`) is not behind the fence. It asks before every command at every level, with no "always". The page cannot tell a container from this Mac, so a container asks too.
- On a Mac where the fence cannot start, the shell asks every time. The very first call still goes out and gets the 503, because the store has no availability route. Every call after that asks.

### 5.2 What layer 1 changes for a person

- Still works: build, test, git, `npm install`, `pip install` and `uv` inside the project, and reading anything outside `~/.margin`. Caches go to the scratch folder (`TMPDIR`, `TMPPREFIX`, `npm_config_cache`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, `XDG_CACHE_HOME`).
- Stops working: writing outside the chat's folders, starting apps with `open`, and talking to local servers (a dev server, a local database). The output then carries a plain note (section 7).
- Output streams while the command runs. A command keeps only its last 1 MB of output for the page to read; if the page reads more slowly than the command prints, the stream says so where the output is missing, as its own `{"gap": N}` line with the exact number of bytes (never inside the output text, so output cannot imitate it), and the page shows "[... N bytes of output not shown: ...]" instead of dropping it silently (C-291). The model's result is not changed by this. A running command can be moved to the background, and the model can start one with `background: true`. You see and stop them under the chat form.
- **Stop** kills the process group and every descendant found by parent. Closing the page's connection does the same.

### Limits of the running commands

- Foreground: 120 s by default, 600 s at most. Background: up to 4 hours.
- At most 8 commands run in the store and 4 per conversation. A conversation sees and stops only its own.
- Finished commands keep at most 40 jobs and 16 MB for 10 minutes.
- The route takes a command of at most 20,000 characters.
- The log (`shell.run`) keeps the program name, exit code and sizes, never the command.

## 6. Tests

The test plan, all 23 bypass cases, the planted-break checks and the must-still-work cases are in the history page. Where the tests are:

- `store/tests/sandbox/test_shell_fence_bypasses.py` and `test_shell_fence_system.py`: each bypass case runs on a plain runner (it must change the protected file: the RED proof) and on the fenced runner (it must not). They check the files on disk by sha256, never only the exit code.
- `store/tests/helpers/fence_world.py`: a fake `~/.margin` for all of them. No test touches the real data folder.
- Unit tests for each part: `test_fence_scope*.py`, `test_fence_profile*.py`, `test_fence_run*.py`, `test_fence_probe.py`, `test_fence_stream.py`, `test_fence_jobs.py`, `test_shell_routes.py`, `test_llama_profile.py`, `test_llama_wrap_real.py`, `test_link_scan.py`.
- UI tests: `tool-approval.test.ts`, `shell-*.test.ts`, `fence-words.test.ts`.

Real `sandbox-exec` tests skip only when it is missing. Every fence slice was checked by planting a break (by file backup, never `git checkout` or `git stash`) and seeing a test go red.

## 7. What a person sees

**Card when a command's text names a place outside the chat's folders.** The same card as the file tools, one question:

> **Let this command change files in `~/Projects/site`?**
> `npm run build --prefix ~/Projects/site`
> [ Allow once ] [ Always allow for this project ] [ **Reject** ]

Reject has the focus. "Allow once" adds that folder to this one call's fence. "Always allow" attaches it at `always`, which now covers the shell too.

**When the fence stopped something.** One line under the tool block:

> Stopped by Margin's fence: this command tried to change or read something outside this chat's folders.

The model reads: "Margin's fence refused part of this command (Operation not permitted outside this chat's folders: <first refused path if known>). Do not try another way around it. Ask the person to attach the folder if it is needed."

**When the fence cannot run on this Mac.** A normal prompt on every command, with no "always":

> **Run this command? It is not fenced on this Mac.**
> [ Run once ] [ **Reject** ]

**Settings, under "Approve tool calls".** One line, no new control: "Shell commands run inside a fence: they can change only this chat's folders." or, when unavailable, "Shell commands are not fenced on this Mac, so Margin asks before each one." The words are in `UI/utils/fence-words.ts`.

## 8. Migration

No data moved, and old messages render the same. The details are in the history page. What matters now:

- An install that stored an approval level kept it. An install that never stored one ran on the old default `all`. It got `all` stored once, plus one dismissible note. A new install reads `folder`.
- A per-tool "always allow `exec_shell_command`" the person gave stays. It now allows a fenced command, which is narrower.
- Grants at `always` in `folders.json` now also cover the shell.

## 9. Decisions

Each was an maintainer decision. All are done.

1. **Existing installs on the old default stay on "Everything".** Reason: nothing should change under a person without asking. They get one note.
2. **The fenced shell keeps the internet.** Reason: `pip`, `git clone` and `curl` docs are common. Cost: a prompt injection can still send project files out. Blocking it is not planned.
3. **No unfenced upstream shell on this Mac.** `run.sh` drops `exec_shell_command` and `background_task` from a custom `TOOLS` list unless `TOOLS_RUNTIME` is set, and prints a note.
4. **Local servers stay blocked.** A per-chat "reach local servers" switch was left out of v1.

Decisions that came from reviews:

- A shell that llama-server serves itself asks every time. The safe direction wins over a container's convenience.
- An older chat used to start in the opened folder, not its own folder; fixed by C-269 (`shell_start.py`, section 11).
- The Keychain stays open to the fenced shell on purpose (C-259, accepted).

## 10. Slices

All built. Each file is at most 300 lines, with pure parts apart from process parts. The history page holds the briefs, signatures and review notes.

| # | Slice | Main files |
|---|---|---|
| S1 | Bypass tests and a fake data folder, RED on the plain runner | `tests/helpers/fence_world.py`, `tests/sandbox/test_shell_fence_bypasses.py` |
| S2 | Fence scope (pure) | `STORE/fence_scope.py` |
| S3 | Profile text (pure) | `STORE/fence_profile.py` |
| S4 | Run one fenced command | `STORE/fence_run.py` |
| S5 | A canary that proves the fence works here | `STORE/fence_probe.py` |
| S6 | The store route `POST /api/shell/run` | `STORE/shell_routes.py` |
| S7 | The app uses the fenced shell; llama-server serves none | `run.sh`, `UI/services/shell.service.ts`, `UI/utils/shell-tool.ts` |
| S8 | Wrap llama-server (layer 2); worktrees writable (C-285) | `STORE/llama_profile.py`, `STORE/llama_projects.py`, `STORE/llama_worktrees.py`, `run.sh` |
| S9 | Streamed output, Stop kills the command | `STORE/fence_stream.py` |
| S10 | Background commands | `STORE/fence_jobs.py`, `STORE/shell_jobs_routes.py` |
| S11 | C-207 link scan | `STORE/link_scan.py` |
| S12 | Approval default and a fence-aware plan | `UI/utils/tool-approval.ts` |
| S13 | The words: card, fence note, settings line | `UI/utils/fence-words.ts` |
| S14 | Docs: no more "a warning, not a fence" | `docs/SECURITY.md` and others |

### How the shell route works (S6)

- `POST /api/shell/run` and `/api/shell/stream` need the page token (`x-margin-ui`) and the `x-conversation-id` header. A wrong token is a 403.
- The folder where the command starts is `workspace.current()`, never the page. `POST /api/workspace` needs the page token too.
- The order of checks: command, timeout, conversation id, then the fence canary (503 if not usable), then the chat folder (404), then `folderguard.check` (`blocked` is refused).
- `once` folders must equal the `dir` of an `ask` path the guard returned for this exact command, else 403.
- The shell, stream and job routes are refused on the read channel.
- A command that names a folder with no `once` still runs. The fence refuses the write.

## 11. Known limits and open items

- **Reads outside `~/.margin` are not fenced.** A command can read whatever your user can.
- **The Keychain is open on purpose** (C-259). Anything started outside the app is not fenced.
- **Fixed (C-269, [plan](c269-chat-folder.md)):** the shell starts in the chat's own folder, read by the store from the conversation record (never the request), so it cannot start in or write to the opened folder when the chat's own folder differs.
- **Job-state denial is by name.** The shell cannot read `.../jobs/<x>/job.json` in your own project either.
- **An existing hard link** (made before the fence or by you) in a run's folder or a chat's `work/` lets the shell read a `job.json` and other runs' files. The fence refuses to make a new one.
- **A command that builds a path while it runs** is stopped when it writes, not when it reads.
- **A failing write inside a command that still exits 0** is blocked but reports `fence_refused` false.
- **A daemon that double-forked** cannot be found and keeps running. If the store is killed with SIGKILL, its commands keep running and the next start does not look for them.
- **A file planted in a worktree runs later.** llama-server's file tools can write in a project's worktrees, so a `run.sh` or `conftest.py` put there runs the next time someone runs that worktree. It is the same trust as editing any allowed project.
- **The llama-server profile cannot tell chats apart.** Another chat's `rules.md` stays writable by its file tools. The store guard refuses it.
- **Links in a searched folder.** A hard link to a file deeper in `~/.margin` and a link made after the walk are not caught (the llama-server sandbox is the backstop). A link swapped between check and open is a narrow open window.
- **`agent_cli.py`** still sends `exec_shell_command` to llama-server's `/tools` behind a prefix allowlist, not to the fence.

Found while reading, not fixed here:

- `POST /api/prefs` takes no page token, so any program on this Mac can change settings, including the approval level. The key that holds folder grants is refused there.
- `GET /api/ui-token` checks `Origin` and `Sec-Fetch-Site`. That stops web pages, not `curl`. The fenced shell cannot reach the store, but other local programs can.
- llama-server's `POST /tools` on port 8123 has no key. Starting it with `--api-key` kept by the page was suggested and not done.
