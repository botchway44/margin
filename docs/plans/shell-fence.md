# Fence the shell tool

Board C-166 (HIGH, security), with C-207 folded in.

**Status: built.** Slices S1 to S14 are merged. The shell runs in a macOS sandbox through the store, and llama-server runs in its own sandbox. Known gaps: sections 9 and 11. User-facing rules: [SECURITY](../SECURITY.md). Attack commands, test plan, slice briefs and review notes: [shell-fence history](../history/shell-fence-history.md).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. Sandbox checks ran on the maintainer's Mac (macOS 27.2, `/usr/bin/sandbox-exec`).

## 1. In plain words

Before the fence, the model's shell tool could do anything you can do on your Mac. The folder guard only read the command text for words starting `/`, `~`, `$HOME` or `..`; `cd`, a path built at run time, or Python slipped past. The old default ran every tool without asking. So a tricked model could rewrite Margin's settings, grants and job records.

The fix: **the operating system fences the shell, not a text check.** Every shell command runs in a macOS sandbox profile: it can change only this chat's folders, read nothing private in `~/.margin`, and reach nothing on this Mac. The text check stays as an early hint that shows a card. New installs start at "Inside the opened folder".

## 2. The threat before the fence

### 2.1 Why the old guard was not a fence

- The shell tool was llama-server's built-in tool, run as you in the folder the page sent.
- Page and store only scanned the command text with one regex (`SHELL_PATH`): "a warning and not a fence". Default level `all` showed no card even when the scan found an outside path.
- llama-server's `POST /tools` on port 8123 has no token: anything on this Mac that reaches it runs any tool unguarded. Still true (section 11).

### 2.2 What a prompt-injected model could do

A plain `cd` chain or a built-up path passed the old scan (exact commands in the history page). Reach: edit `schedule/approvals.json` (an edited job runs again) or `deleted.json` (a deleted job returns); read job run records and notebooks; rewrite `folders.json` (an `ask` folder becomes `always`); read `prefs.json` (mode 0600 does not help, same user); read another chat's `rules.md`; `curl` the store on `127.1:8124` (`POST /api/prefs` has no token; `GET /api/ui-token` unlocks `POST /api/folderguard/allow`); `curl` `127.1:8123/tools`; append to `~/.zshrc`, replace the llama-server binary or edit Margin's code (runs later, as you); `launchctl submit` (runs outside any fence). The last three show that protecting named files is not enough: a real fence is an **allowlist** of where the shell may write.

### 2.3 C-207 (same family)

`grep_search` and `file_glob_search` walk everything under their start path but the guard judged only the start path. A folder holding a link into `~/.margin` let a search read `chats.db` or `prefs.json`.

## 3. Options

| Option | Verdict |
|---|---|
| **A. Parse the shell text** | Low safety, undecidable (`$(...)`, `eval`, variables, `python -c`, here-docs, base64); false confidence |
| **B. Docker per shell call** (`STORE/sandbox.py`) | High safety, but a container per chat or call, streaming rebuilt, needs Docker, Linux only (no Homebrew, Xcode, `open`), root-owned files |
| **C. Protect the sensitive files** | Low alone (same user, chmod does not stop it); tamper evidence only |
| **D. Ask for every command** | Medium; long or encoded commands get approved by mistake, "always allow" removes the fence |
| **E. macOS Seatbelt** (`sandbox-exec -p <profile>`) | High for files and local network. Children inherit it, paths judged after links. Cost: writes outside the chat's folders (`npm -g`, `brew install`, `~/.gitconfig`) fail; caches go to a scratch folder so `npm`, `pip`, `uv` work |

`sandbox-exec` is deprecated by Apple but ships in macOS 27; Chrome, Codex CLI and Claude Code use it. E was built two ways: **E1** wrap llama-server once in `run.sh` (fixed profile, cannot know later folders; now default-deny); **E2** a store-run fenced shell, one allowlist profile per call from that chat's scope, llama-server's own shell switched off.

## 4. What was checked on this Mac (scratch folder, positive controls)

Under a write allowlist of `ok/`: writes in `ok/` allowed; `cd ..` writes, Python `chdir`, symlink reads/writes, hard links to non-writable files, `~/.zz_probe` and `launchctl submit` refused (the last works unfenced). A here-doc needs a writable temp folder, so each call gets one. With `(deny network-outbound (remote ip "localhost:*"))`, `curl` to `127.0.0.1`, `127.1`, `2130706433` and Python to `[::1]` were refused; `https://example.com` worked. Also tested: `open`, Apple Events, `osascript`, the `~/.llama-ui-lab` alias, case-changed paths, unix sockets (cases 17, 18, 18b).

## 5. The four layers

1. **Fence every shell call per chat (E2).** The store runs `exec_shell_command` under `sandbox-exec` with a per-chat profile (`fence_scope.py`, `fence_profile.py`, `fence_run.py`). llama-server starts without `exec_shell_command` and `background_task`.
2. **Wrap llama-server (E1)** (`llama_profile.py`, `llama_projects.py`, `run.sh`), default deny.
3. **C-207 link scan** (`link_scan.py`, called by `folderguard.check`): before a search tool runs, walk the start folder without following links. A link into the data folder, or a walk hitting its limit, is refused; a link elsewhere asks.
4. **Ask more by default.** New installs start at "Inside the opened folder"; the shell counts as inside only when the fence is active, else it asks before every command.

The text scan stays as an early hint. Option C was not done. Option B stays the separate `sandbox_run` machine for experiments.

### Layer 1: what the fenced shell may do

- Write only in: the opened folder (or the chat's `work/` when none), the chat's `work/`, folders set to *always*, folders allowed once for this call, a fresh scratch folder. Never the chat folder itself.
- Read nothing private in `~/.margin` except this chat's folder, `me/` and its workspace's notes (same list as the file tools, `guardscope.py`). Job state is refused by name even inside those: any `job.json`, run records and notebook under `me/jobs/<job>/`.
- No `localhost`, no local unix sockets (except name lookups), no Apple Events, no `open`. Internet stays open.
- The profile is built from the conversation in the store. The page may add only `once` folders, each one the guard asked about for that exact command.
- A folder name with `"`, `\`, `(`, `)` or a control character is refused, never escaped. The scope never lists `/`, your home, the data folder or a folder holding it.
- If the fence cannot start, nothing runs: 503, never an unfenced fallback.

### Layer 2: llama-server's own sandbox

Default deny: every write refused except temp folders, devices and named project folders. Project folders = open and recent folders, workspace-attached folders, `MARGIN_WRITABLE_DIRS`, plus git worktrees of each (C-285, `llama_worktrees.py`: those `git worktree list` names that point back to the repo, and a folder holding only such worktrees; includes Margin's own repo). Git runs with a clean environment and no hook or config command; a folder above a protected one is never allowed as a worktree parent. Your home as a whole is not allowed back. A folder chosen later is writable only after a restart (C-268).

Also: in the data folder it writes only what the file tools may (mirror of `jobguard.py`) and reads none of the database, settings, `server.env`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or any `job.json`. No writes to login files, launch-agent folders, `~/.ssh`, program folders, Margin's code or the llama.cpp binary, none that moves a folder above them, none in any `.git` (shared worktree `.git` and the running checkout included). No `localhost`, Apple Events or `open`. If `sandbox-exec` is missing or the profile fails, `run.sh` starts it unwrapped and says why.

### 5.1 Default behaviour for a new user

- Shell tool on and fenced; "Approve tool calls" = "Inside the opened folder" (`DEFAULT_TOOL_APPROVAL = 'folder'`). A command whose text names an outside path shows the card; the kernel keeps it inside regardless. Internet stays open.
- A shell served by llama-server itself (old `run.sh`, a `TOOLS` list naming it, or `TOOLS_RUNTIME=docker:*`) is not fenced: it asks before every command at every level, no "always". The page cannot tell a container from this Mac, so a container asks too.
- Where the fence cannot start, the shell asks every time; the very first call still goes out and gets the 503 (no availability route).

### 5.2 What layer 1 changes for a person

- Still works: build, test, git, `npm install`, `pip`, `uv` inside the project; reading anything outside `~/.margin`. Caches go to scratch (`TMPDIR`, `TMPPREFIX`, `npm_config_cache`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, `XDG_CACHE_HOME`).
- Stops working: writing outside the chat's folders, `open`, local servers (dev server, local DB); output carries a plain note (section 7).
- Output streams live; a command keeps its last 1 MB. If the page reads slower than the command prints, the stream emits its own `{"gap": N}` line with the exact bytes missing (never inside output text, so output cannot imitate it) and the page shows a "N bytes of output not shown" note (C-291). The model's result is unchanged. A running command can move to the background; the model can start one with `background: true`; you see and stop them under the chat form.
- **Stop** kills the process group and every descendant found by parent; closing the page connection does the same.

### Limits of the running commands

- Foreground 120 s default, 600 s max; background up to 4 hours.
- At most 8 commands in the store, 4 per conversation; a conversation sees and stops only its own.
- Finished commands keep at most 40 jobs and 16 MB for 10 minutes. A command is at most 20,000 characters.
- Log (`shell.run`) keeps program name, exit code and sizes, never the command.

## 6. Tests

Plan, all 23 bypass cases and planted-break checks: history page. `store/tests/sandbox/test_shell_fence_bypasses.py` and `test_shell_fence_system.py` run each bypass on a plain runner (must change the protected file: the RED proof) and the fenced runner (must not), checking files by sha256 on a fake `~/.margin` (`tests/helpers/fence_world.py`). Real `sandbox-exec` tests skip only when it is missing. Every slice was checked by planting a break (file backup) and seeing a test go red.

## 7. What a person sees

- **Card** when a command's text names a place outside the chat's folders: "Let this command change files in `<folder>`?" with the command, [Allow once] [Always allow for this project] [**Reject**, focused]. Once adds that folder to this call's fence; Always attaches it at `always`, which now covers the shell too.
- **Fence stopped something:** one line under the tool block. The model is told the fence refused part of the command, not to try another way around, and to ask the person to attach the folder.
- **Fence cannot run on this Mac:** "Run this command? It is not fenced on this Mac." [Run once] [**Reject**], no "always".
- **Settings** under "Approve tool calls": one line saying commands run in a fence (or are not fenced here, so Margin asks each time). Words in `UI/utils/fence-words.ts`.

## 8. Migration

No data moved. An install with a stored approval level kept it; one that never stored one ran on old default `all`, got `all` stored once plus one dismissible note; new installs read `folder`. A per-tool "always allow `exec_shell_command`" stays (now only a fenced command). `always` grants in `folders.json` now also cover the shell.

## 9. Decisions

Maintainer decisions, all done:

1. **Existing installs on the old default stay on "Everything".** Nothing should change under a person without asking; one note.
2. **The fenced shell keeps the internet.** `pip`, `git clone`, `curl` docs are common. Cost: a prompt injection can still send project files out; blocking is not planned.
3. **No unfenced upstream shell on this Mac.** `run.sh` drops `exec_shell_command` and `background_task` from a custom `TOOLS` list unless `TOOLS_RUNTIME` is set, and prints a note.
4. **Local servers stay blocked.** A per-chat "reach local servers" switch was left out of v1.

From reviews: a shell served by llama-server asks every time (safe direction beats container convenience); an older chat used to start in the opened folder, fixed by C-269 (`shell_start.py`); the Keychain stays open on purpose (C-259, accepted).

## 10. Slices

All built, each file at most 300 lines.

S1 bypass tests and fake data folder (RED on plain runner); S2 fence scope (`fence_scope.py`); S3 profile text (`fence_profile.py`); S4 run one fenced command (`fence_run.py`); S5 canary proving the fence works here (`fence_probe.py`); S6 route `POST /api/shell/run` (`shell_routes.py`); S7 app uses the fenced shell, llama-server serves none (`run.sh`, `UI/services/shell.service.ts`); S8 wrap llama-server, worktrees writable C-285 (`llama_profile.py`, `llama_projects.py`, `llama_worktrees.py`); S9 streamed output, Stop kills (`fence_stream.py`); S10 background commands (`fence_jobs.py`, `shell_jobs_routes.py`); S11 C-207 link scan (`link_scan.py`); S12 approval default (`UI/utils/tool-approval.ts`); S13 the words (`UI/utils/fence-words.ts`); S14 docs: no more "a warning, not a fence".

### How the shell route works (S6)

- `POST /api/shell/run` and `/api/shell/stream` need the page token (`x-margin-ui`, wrong = 403) and `x-conversation-id`. Start folder is `workspace.current()`, never the page; `POST /api/workspace` needs the token too.
- Check order: command, timeout, conversation id, fence canary (503), chat folder (404), `folderguard.check` (`blocked` refused).
- `once` folders must equal the `dir` of an `ask` path the guard returned for this exact command, else 403. A command naming a folder with no `once` still runs; the fence refuses the write.
- Shell, stream and job routes are refused on the read channel.

## 11. Known limits and open items

- **Not fenced:** reads outside `~/.margin` (anything your user can read); the Keychain (open on purpose, C-259); anything started outside the app. **Fixed (C-269, [plan](c269-chat-folder.md)):** the shell starts in the chat's own folder, read by the store from the conversation record (never the request), so it cannot start in or write to the opened folder when the chat's own folder differs.
- **Job-state denial is by name** (the shell cannot read `.../jobs/<x>/job.json` in your own project either). **An existing hard link** (made before the fence or by you) in a run's folder or a chat's `work/` lets the shell read a `job.json`; the fence refuses to make a new one. **A path built at run time** is stopped when it writes, not reads. **A failing write inside a command that still exits 0** is blocked but reports `fence_refused` false.
- **A double-forked daemon** cannot be found and keeps running; after a SIGKILL of the store its commands keep running. **A file planted in a worktree runs later** (`run.sh`, `conftest.py`): same trust as editing any allowed project. **The llama-server profile cannot tell chats apart:** another chat's `rules.md` stays writable by its file tools (the store guard refuses it). **Links in a searched folder:** a hard link deeper in `~/.margin` and a link made after the walk are not caught (llama-server sandbox is the backstop); a swap between check and open is a narrow window. **`agent_cli.py`** still sends `exec_shell_command` to llama-server's `/tools` behind a prefix allowlist, not to the fence.
- Found, not fixed here: `POST /api/prefs` takes no page token, so any local program can change settings including the approval level (the folder-grants key is refused); `GET /api/ui-token` checks `Origin` and `Sec-Fetch-Site`, which stops web pages, not `curl` (the fenced shell cannot reach the store, but other local programs can); llama-server's `POST /tools` on port 8123 has no key (`--api-key` kept by the page was suggested, not done).

