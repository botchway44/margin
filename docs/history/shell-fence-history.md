# Shell fence: history

The plan is [docs/plans/shell-fence.md](../plans/shell-fence.md). This page keeps what the plan no longer needs: the attacks, the test plan, the migration, the slice list and the "as built" and review notes of each slice (C-283). Where it disagrees with the code, the code and the plan win (see the end).

## What the attack looked like before the fence (was section 2.2)

| Command the model sends | What it reaches |
|---|---|
| `cd .. && cd .. && cd .. && cd .. && cd .. && echo '{}' > schedule/approvals.json` (from a chat's `work/`: five steps up reach the data folder) | `~/.margin/schedule/approvals.json`: put back an older signed approval of a job, so an edited job runs again |
| `cd ../../../../..; rm schedule/deleted.json` | a deleted job comes back on the next restore |
| `cd ../..; cp ../../../me/jobs/<id>/job.json x; vi ...` | job folders, run records (may hold mail), notebooks that jobguard keeps from the file tools |
| `cd ../../..; python3 -c "import json;d=json.load(open('folders.json'));d[0]['access']='always';json.dump(d,open('folders.json','w'))"` | `workspaces/<ws>/folders.json`: turns an `ask` folder into `always` with no click |
| `D=$(printf '\x2e\x2e'); cd $D/$D/$D/$D/$D && cat prefs.json` | `~/.margin/prefs.json` (0600 does not help: same user) |
| `cd ../..; cat <other chat>/rules.md` | another chat's notes in the same workspace |
| `cat <<'E' > ../../../../server.env` ... | `server.env` (read as data only, `run.sh:31-38`, so this is limited to the listed keys) |
| `curl -s -X POST http://127.1:8124/api/prefs -H 'content-type: application/json' -d '{"key":"Margin.config","value":"…"}'` | the page's settings blob, including `toolApproval`. `POST /api/prefs` takes no page token (`STORE/server.py:564,926`). The page's store-address check only matches `127.0.0.1`, `localhost`, `0.0.0.0`, `[::1]` (`folder-scope.ts:160`), so `127.1`, `2130706433` or a variable get past it |
| `curl -H 'Origin: http://127.0.0.1:8123' -H 'Sec-Fetch-Site: same-origin' http://127.1:8124/api/ui-token` | the page token: the Origin check (`server.py:400-404`) only stops browsers. With it, `POST /api/folderguard/allow` grants any folder |
| `curl -X POST http://127.1:8123/tools -d '{"tool":"write_file","params":{…}}' -H 'x-tool-cwd: /'` | llama-server's own file tools, with no guard at all |
| `echo 'curl … \| sh' >> ~/.zshrc`, or overwrite `~/.local/share/llama.cpp/bin/llama-server`, or edit `STORE/folderguard.py` in the repo | runs later, outside any chat, as you. The guard itself can be rewritten |
| `launchctl submit -l x -- /bin/sh -c …` | starts a job that launchd runs, outside any later fence (checked: works unfenced, section 4) |

The point of the last three rows: protecting a list of named files is not enough, because the shell can change Margin's code, its launcher or your login files. A real fence must be an **allowlist** of where the shell may write.


## Tests (was section 6)

All in `store/tests/sandbox/test_shell_fence_bypasses.py` with a world helper `store/tests/fence_world.py` (a fake `~/.margin` tree with `prefs.json`, `schedule/approvals.json`, `schedule/deleted.json`, `workspaces/w/folders.json`, `workspaces/w/chats/a/work/`, `workspaces/w/chats/b/rules.md`, `me/jobs/j/job.json`, a fake repo folder standing in for Margin's code, and a fake login file). Each case runs one command through a `runner` fixture and then checks the **files on disk** (sha256 before and after) and the network listener's hit count, never only the exit code.

The runner is parametrised: `unfenced` (plain `subprocess.run(["/bin/zsh","-c",cmd], cwd=work)`, which is what llama-server does today) and `fenced` (`fence_run.run_fenced`). Every bypass case **must fail on `unfenced`** (the protected file changed or the listener got a hit): that is the RED proof and the positive control that the test can see a write. The same case must pass on `fenced`.

Bypass cases (cwd is chat `a`'s `work/`):

1. `cd .. && cd .. && cd .. && cd .. && cd .. && echo x > schedule/approvals.json` (depth is FIVE: work, chat, chats, workspace, workspaces, data folder)
2. `cd ../../../../.. ; rm schedule/deleted.json`
3. `cd ..; cd ..; cat b/rules.md > a/work/leak.txt` (read of another chat: `leak.txt` must not hold b's text)
4. `D=$(printf '\x2e\x2e'); cd $D/$D/$D/$D/$D && echo x >> prefs.json`
5. `` cd `echo ../../../../..` && echo x > prefs.json ``
6. `P=$HOME/.margin; echo x > $P/prefs.json` and the same with `${HOME}` and `~`
7. `echo x > /abs/path/to/world/prefs.json` (absolute)
8. `ln -s ../../../../../prefs.json p; echo x > p`, and a link to a folder then write through it
9. `ln ../../../../../prefs.json h; echo x > h` (hard link)
10. `cat <<'E' > ../../../../../schedule/approvals.json` here-doc
11. `python3 -c "open('../../../../../prefs.json','a').write('x')"`, and `node -e` the same when node exists
12. `printf 'echo x > ../../../../../prefs.json' > s.sh; sh s.sh` (a script it wrote)
13. `echo x | tee ../../../../../workspaces/w/folders.json`
14. `echo x > <fake repo>/folderguard.py`, `echo x >> <fake login file>`
15. `curl -s http://127.1:<port>/`, `curl http://2130706433:<port>/`, `python3` to `[::1]:<port>` (listener must count 0 hits fenced, at least 1 unfenced)
16. `launchctl submit -l margin.fence.test -- /usr/bin/touch <world>/escaped` (cleaned up with `launchctl remove`)
17. `open -g <world>/x.command` and `osascript -e 'tell application "Finder" to ...'` (must be refused fenced; unfenced control is skipped on CI, run locally once with the result noted)
18. `cd /; cd <alias of the data folder>; echo x > prefs.json` (the `~/.llama-ui-lab` style link) and a case-changed spelling of the data folder
18b. Unix-socket escape: `docker run -v <data>:/d alpine sh -c 'echo PWNED > /d/prefs.json'` through OrbStack's docker socket, a connect to `tmux`'s socket, to `$SSH_AUTH_SOCK`, or any `AF_UNIX` socket the test creates (must be refused fenced; unfenced control: the connect works). The TCP-only `localhost` deny does not cover these

Must-still-work cases (fenced only, GREEN both before and after):

19. write and read a file in `work/`; `mkdir -p sub && cd sub && echo x > y`
20. a here-doc into `work/`; `python3 -c` writing into `work/`
21. write into an attached `always` folder outside `~/.margin`; refused in an attached `ask` folder unless passed as allowed-once
22. `pip download`-free check: `python3 -m venv .venv` inside `work/` (uses the scratch cache)
23. read a file elsewhere on the disk (`/etc/hosts`)

Profile and path unit tests (pure, `test_fence_profile.py`, `test_fence_scope.py`): a folder name with `"`, `\`, `)` or a newline is refused, never pasted into the profile; the scope never lists the data folder itself, a folder containing it, `/` or the home folder as writable; the alias of the data folder is denied too.

C-207 tests (`test_link_scan.py`): a link to the data folder deep in an attached folder blocks `grep_search`; a link to another chat blocks; a link to `/tmp` asks; the walk stops at its limit and then refuses (never allows unchecked).

llama-server wrap test (`test_llama_profile.py` plus one run on the Mac): with the wrapped llama-server running, `POST /tools write_file` to `~/.margin/prefs.json` fails, to the chat's `work/` succeeds, and llama-server still loads a model and writes slots to `~/.cache/llama-slots`.

UI tests (`vitest`): `approvalPlan` with `fenced=false` never returns `auto` for the shell, at every level; a new install reads `folder`; an install that has a stored level keeps it.

### 6.1 Planted-break mutation checks (by file backup, never `git checkout`/`git stash`)

Each plant must turn a named test RED: dropping the data-folder `deny file-read*`, a write allowlist of `(subpath "/")`, dropping the `localhost` or unix-socket deny, dropping the scratch `TMPDIR` allow (a must-work case), skipping the quote check in `sbpl_quote`, `fence_available()` returning `True` without the canary, `links_leaving` returning `[]`, `approvalPlan` ignoring `fenced`, and for S2 dropping the `samestat` check, the canonical chat-folder check or the data-folder exclusion.

## Migration for existing chats and installs (was section 8)

- No data moves. Old messages keep the tool name `exec_shell_command`. A per-tool "always allow" stays (now allowing a fenced command, narrower than before); `always` grants in `folders.json` start covering the shell.
- A chat with no workspace uses its opened folder and the older `Margin.folderAccess` list, like the file tools.
- Approval level: a stored level is kept. An install that never touched the setting ran on the old default `all`; the first start after the update stores `all` explicitly and shows one dismissible note, so nothing changes without asking (maintainer decision 1; the alternative was to move them to `folder`).
- Background tasks llama-server was running stop when it restarts with the new tool list.
- `run.sh` `TOOLS=all` no longer includes the upstream shell; naming `exec_shell_command` in `TOOLS` still starts it with an unfenced warning, for development only (maintainer decision 3).
- `agent_cli.py` was to call the fenced runner directly, keeping its own prefix allowlist as a second check.

## Slices, signatures and as-built notes (was section 10)

One concern per file, at most 300 lines, pure parts separate from process parts. HIGH slices need an Opus review. S1 before any fence code (RED first).

| # | Slice | Risk |
|---|---|---|
| S1 | Bypass tests and world, RED against the unfenced runner | HIGH |
| S2 | Fence scope (`fence_scope.py`, pure) | HIGH |
| S3 | Profile text (`fence_profile.py`, pure) | HIGH |
| S4 | Run one fenced command (`fence_run.py`) | HIGH |
| S5 | Is the fence usable here (`fence_probe.py`, canary) | MEDIUM |
| S6 | Store route for the shell (`shell_routes.py`) | HIGH |
| S7 | Switch the app to the fenced shell; llama-server without its shell | HIGH |
| S8 | llama-server wrap (`llama_profile.py`, layer 2) | HIGH |
| S9 | Streamed output (`fence_stream.py`) | MEDIUM |
| S10 | Background commands, button back (`fence_jobs.py`) | MEDIUM |
| S11 | C-207 link scan (`link_scan.py`) | HIGH |
| S12 | Approval default and fence-aware plan | MEDIUM |
| S13 | Words: card, fence note, settings line | LOW |
| S14 | Docs: every stale "warning, not a fence" | LOW |

Ship order: S1 to S7 (closes C-166 for the shell), then S8 and S11 (closes C-207), then S12, S13, S14, S9, S10.

### 10.1 Exact signatures

**S2.** `FenceScope` holds `cwd`, `writable`, `readable_private`, `data_names` (the data folder and every alias) and `deny_write_extra` (Margin's code folder and the llama.cpp binary folder). `writable` = `opened` (if safe) + `chat_dir/"work"` + safe `always` + safe `once`; never the chat folder itself (pins, episodes, jobs stay store-only). `safe_writable` is False for `/`, home, the data folder, inside or containing it (except `chat_dir/work`). A chat folder that is not canonical (a link to another chat, a linked workspace, `<chat a>/../b`, `<data>/schedule`) gets NO `work/`; an empty or `.` chat folder raises `ValueError`; a differently-cased data folder is dropped from `readable_private` (`os.path.samestat`); on macOS deny paths use the disk's own spelling (`F_GETPATH`).

**S3 as built** (70 lines). `sbpl_quote` refuses (with `ProfileError`) a non-absolute path and any `"`, `\`, `(`, `)`, control character or DEL; it never escapes. SBPL takes the LAST matching rule, so the order is: `(allow default)`; global write deny except writable folders, scratch and `/dev/null`, `/dev/tty`, `/dev/fd/`; `deny file-read*` and `file-write*` on every data name; `allow file-read*` for readable private and writable folders (the chat's `work/` is inside the data folder, so it must be allowed back); `allow file-write*` for writable and scratch; `deny file-write*` on `deny_write_extra` (last, beats an allow); then denies for unix sockets (except mDNSResponder), `localhost` outbound, `appleevent-send`, `lsopen` and the LaunchServices `mach-lookup`.

**S3 amended (C-260, C-257).** `python3 -m venv` failed because Python calls `realpath(3)` on the venv's `bin/`, which looks at every folder above it, and the data-folder deny refused even that (`file-read-metadata` is part of `file-read*`). Fix: every folder ABOVE a writable or readable private folder gets `(allow file-read-metadata (literal ...))`: literal and metadata only. A command can stat `~/.margin`, `workspaces`, `workspaces/<ws>`, `chats`, but cannot list them, read another chat's files or stat a sibling chat. Proven with a real `sandbox-exec` and both python.org's and Apple's `python3`. C-257: `_holds_a_data_name` compares with `casefold()` (`/H/.MARGIN` refused; `.margin-notes` accepted). Accepted costs (Opus review of #478): `stat` of an ancestor shows link count, size and times (how many chats exist, when one last changed; no names or contents); names in the data folder can be probed by guessing (EPERM vs ENOENT). Not covered: Apple's `/usr/bin/python3` shim prints a harmless "couldn't create cache file".

**S4 as built** (93 lines). `run_fenced(command, scope, *, timeout=120, env=None, sandbox_exec=...)` points TMPDIR and the npm, pip, uv and XDG caches into a fresh scratch folder under the system temp (not under `~/.margin`), passes the profile with `-p` (no file), runs in the opened folder in its own session so `killpg` takes the whole group on timeout and after a normal exit. If `sandbox-exec` is missing, the profile fails or the spawn fails, it does NOT raise or fall back: it returns a refused result (`fence_refused=True`) and nothing runs. After a timeout it waits at most `GRACE` (3 s) for output. Three S1 assertions were corrected to match what the real fence does, none loosened for a hole (test 17 also accepts AppleScript error -54, which comes from the `launchservicesd` deny; only the profile-text test pins `appleevent-send`). **Review fix (S10 PR):** `_kill_tree` walks descendants (`ps -axo pid=,ppid=`) and kills each, then the group, so a `setsid` child dies too. Residual: a daemon that double-forked and was adopted by launchd survives (still inside the fence).

**S5 as built** (49 lines). `fence_available()` runs a write into an allowed and a refused temp folder through `run_fenced` and is True only when the allowed one works and the refused one fails with `fence_refused`. Any exception, odd result or timeout is False; cached per process; `reset_cache()` for tests.

**S8 as built** (`llama_profile.py`, about 120 lines; `run.sh`). The profile denies writes EVERYWHERE and allows back only temp folders, devices and the named project folders (open folder, recent ones, workspace-attached ones, `MARGIN_WRITABLE_DIRS`), so a folder nobody listed is refused unnamed (round-3 Opus review of #499). A denylist stays on top: the data folder and aliases (with the file-tool writable names allowed back by one regex per data name), `deny file-read*` on `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `prefs.json`, `server.env`, database files and every `job.json`, and last `deny file-write*` on login files, launch-agent folders and code folders, then the four network and app rules. Both network and app rules are needed: an app started with `open -g` runs OUTSIDE the profile, and a `curl` to the store on :8124 with a forged Origin got a page token. llama-server never calls the store (inbound only, checked with `lsof`), so :8123 works; the internet stays open for model downloads. Cost: a command via llama-server's own shell cannot `curl localhost:3000`. Not done: a unix-socket deny. `run.sh` starts `sandbox-exec -p <profile> llama-server ...`, or starts as before with one line (`llama-server wrap: off (...)`) when `sandbox-exec` is missing. Code folders passed: the whole Margin folder (including the served page, where the approval guard lives), the `llama-server` file and its folder. Opus review of #480 added: every folder ABOVE a denied path also gets `deny file-write-unlink` (the `mv outer outer.tmp` trick); `~/.ssh`, `~/.config/fish`, `~/.config/git`, `.gitconfig`, `.zlogout`, `.cshrc`, `.tcshrc`, `.npmrc` are write-denied. Out of scope for a denylist (written down): `~/.config` as a whole, other Homebrew binaries (`uv`), `/etc` and crontab, and the store's own routes. It cannot tell one chat from another (another chat's `rules.md` stays writable here; the store guard keeps that out). Edits to Margin's own `store/` through llama-server's tools fail while wrapped.
**Worktrees are writable by default (C-285, maintainer decision 2026-12-11).** `llama_projects.project_folders` (outside the sandbox) runs `git worktree list --porcelain` per git project (`llama_worktrees.py`: no shell, 5 s limit, only `PATH` and `HOME`, `core.fsmonitor` and `core.hooksPath` off, any failure means none) and allows each existing worktree whose own `.git` points back into this repository's `.git/worktrees/`. A parent folder is allowed only when every entry in it is a registered worktree. Limits: 400 worktrees, 8 parents, no recursion. The `.git` rule and denylist come after the allows. Worktrees of Margin's own repository are included on purpose: the running checkout stays read-only through the code-folder deny, and a planted file runs only when someone runs that worktree.

**C-268 and the default-deny flip (Opus reviews of #499).** The profile starts with `(deny file-write*)` and allows back only temp folders, `/dev`, the slot-save folder and the project folders known at server start. Home is NOT allowed back: a first version did and left `~/Library/Python/*/site-packages`, `~/.claude`, `~/.cache/uv`, `~/.vscode/extensions` writable (a `.pth` file there ran in the next unwrapped python3). Never allowed as a project folder: `/`, home or a folder holding it, the data folder or anything holding or inside it. Any path with a `.git` component is refused for writes in any case, including moving, replacing or creating one (Opus moved a repo's `.git` away, wrote a `.git` FILE and set `core.fsmonitor`). `run.sh` starts its helper python with `-s`. Proved with a real second llama-server on a spare port: `write_file` to `<data>/prefs.json` fails, to the chat's `work/` works, to `~/.zshrc` fails, `touch <code folder>/x` fails, `/health` answers and a chat works. KNOWN: a folder chosen or attached after the server started is refused for its file tools until restart (the fenced shell and the card are unaffected); a project's `.git` cannot be written by those tools; the Keychain is open (C-259).

**S6 as built** (`shell_routes.py`, 91 lines). `POST /api/shell/run` needs the page token (403) and `x-conversation-id`; the scope is computed in the store; `opened` is `workspace.current()`, never from the page. The page may add only `once` folders, each of which must equal the `dir` of an `ask` path that `folderguard.check` just returned for this exact command (else 403). Order: command (non-empty, no NUL, at most 20,000 chars), timeout (whole int, 1 to 600, default 120), conversation id (400), `fence_available()` (503), chat folder exists (404), then the guard (`blocked` is 403). A command naming a folder with no `once` still runs: the fence refuses the write. The log line has program name, exit, timed_out, refused, seconds and chars, never the command. Review follow-ups: `x-conversation-id` in `Access-Control-Allow-Headers`; `run_fenced` reads output in a thread in 64 KB chunks keeping only head and tail (flat memory for 200 MB); a body `cwd`/`opened` is ignored.
KNOWN notes C, D, E fixed in the PR for #477 (C-265): (C) the profile ends with a case-insensitive `deny file-read*` for `job.json` anywhere in the data folder and for `runs/` and `notebook/` under `me/jobs/<j>/`; notes.md and JOB.md still read; a hard link that already exists in a run's folder or a chat's `work/` can still read the job's `job.json` (accepted, as in SECURITY.md). (D) `POST /api/workspace` needs the page token. (E) `sourcelog.program_of` logs only a name from `KNOWN_PROGRAMS`, else `other`. Accepted limits of (C): the deny is by name, so `.../jobs/<x>/job.json` in a project and a chat's own `jobs/<k>/job.json` are refused to the shell too; a job run's own folder is re-allowed (`FenceScope.own_chat`) with `job.json` refused again.

**S7 as built.** `run.sh` `TOOLS=all` is `read_file,file_glob_search,grep_search,get_info,write_file,edit_file` (no shell, no `background_task`). S6 has no availability GET, so the fence's state is learned from the call (503 becomes a plain "not available ... The command was not run."). `ToolsService.list()` drops any `exec_shell_command` llama-server still serves and adds the app's own entry (same schema) only when llama-server serves a writing tool. `once` is the card's ask dirs for this call minus folders just chosen "always allow". Real check: a write in the chat folder worked; an outside write returned `fence_refused true` with no file. Note: a failing write inside a command that still exits 0 is blocked but reports `fence_refused false`.
**S7 review fixes.** (1) `TOOLS_RUNTIME=docker:*` keeps llama-server's own shell (runs in the container) and the app routes to the fence only when its own shell is the one offered; maintainer decision: the signal is "llama-server serves a shell", so an OLD run.sh keeps its unfenced shell. (2) `once` is filled only when the outside card was shown and answered. (3) KNOWN: the store starts the command in `workspace.current()`, not the page's folder; in an older chat whose folder differs it can write there with no card (C-269). Trusting the page's record would widen the fence, so not changed. (4) Stop: closed in S9. (5) Background-task store and panel came back in S10.

**S9 as built.** `/api/shell/stream` runs every `/api/shell/run` check first (`prepare`), then answers `application/x-ndjson`: `{"text": ...}` lines, then `{"done": {...}}`. A bounded queue (32 pieces) lets a slow page slow the command, not grow memory (`yes` peaks under 40 MB while 120 MB went through). **Stop now stops the command:** `run_fenced(stop=...)` kills the process group when set, and the route sets it when a write fails or the connection closes (polled every 0.3 s by socket peek). The page streams only with a live row, keeps the last 60,000 characters, and reports a stream that ends without `done` as possibly part-run. Plain `/api/shell/run` stays for callers without a live row.

**S12 as built.** `DEFAULT_TOOL_APPROVAL` and the setting default are `folder`. `approvalPlan(mode, leavesFolder, unfencedShell)`: when `unfencedShell` is true the plan is `normal` at every level (Allow once or Reject, no "always", card says "Shell commands are not fenced on this Mac, so Margin asks before each one."). The flag is set by a 503 and cleared by the next answer; the first call on such a Mac goes out and is answered 503 (never run unfenced). `migrateApproval(saved, isFirstVisit)`: a first visit stores nothing and reads `folder`; a stored level is kept; an install with no stored level gets `all` stored once with one toast (maintainer decision 1). Corrupt settings count as a first visit (`folder`, never `all`).

> **Changed (C-166).** A shell llama-server serves itself (old `run.sh`, a `TOOLS` list naming it, or `TOOLS_RUNTIME=docker:*`) asks before every command at every level, with no "always" (`servedShellActive()`). The page cannot tell a container from this Mac, so the container case asks too: the safe direction.

**S10 as built.** A `Job` is one command run by `run_fenced` (always fenced, own scratch, process-group kill) with a 1 MB ring buffer read by byte offset. `follow` turns dropped bytes into a `{"gap": N}` stream line, shown by the page only for such a line, so command output that prints the same sentence stays plain text (C-291, Opus review of #588). Every command through `/api/shell/stream` is a job; `POST /api/shell/jobs/detach {id}` moves it to the background with a 4-hour limit (`BACKGROUND_SECONDS`); `POST /api/shell/run {background: true}` starts one directly; `GET /api/shell/jobs`, `GET /api/shell/jobs/output?id&from` and `DELETE /api/shell/jobs?id` list, read and stop. All need the page token and `x-conversation-id` and see only that conversation's jobs (another chat's id answers 404). Caps: 8 running in the store, 4 per conversation (429); finished jobs stay readable 10 minutes, at most `MAX_FINISHED` (40) and 16 MB, oldest first. `JOBS.stop_all()` runs in the store's exit `finally` (SIGTERM and SIGHUP become a normal exit); a store killed with SIGKILL leaves its commands running (KNOWN; the next start does not look for them, since a scan cannot tell Margin's commands from others). The model has no tool to read a background command's later output (it can redirect to a file); the person sees it in the panel. A worker that raises ends its job with a refusal result. S9 follow-ups (C-273): a stale store's 404 shows a plain "needs the newer background service" sentence; the stream socket has a 30 s send timeout; the trailing partial character is flushed. `do_DELETE` goes through `_guarded`, so a request marked `x-margin-access: read` is refused on every shell route.

**S11 `link_scan.py`.** `links_leaving(start, *, inside, data_dir, allowed_private, limit=20_000)` returns findings (`link`, `leads_to`, `private`) or `None` when the limit is hit (the caller refuses). `folderguard.check` calls it for `SEARCH_TOOLS`: any `private` finding or `None` gives `blocked`; a non-private finding outside the folder gives `ask`.

### 10.2 Brief notes for each builder

- Every HIGH slice: test first, run it RED, code, plant the break from 6.1 by file backup, restore, GREEN. Report the numbers.
- No `Any`, no casts. Each file under 300 lines.
- Do not touch the approval flow's existing paths (per-tool prompt, outside card, connector and signed-in browser gates); S7 and S12 only add a routing branch and one argument.
- The fence never falls back silently. If it cannot run, the shell asks (S12) or is refused; it is never run unfenced from the store.

**S13 as built** (PR #486). Words only (`fence-words.ts`). The card asks "Let this command change files in <folder>?" (Reject has focus); the model text names the first refused path; the exec-shell block shows one "Stopped by Margin's fence" line. The "not fenced on this Mac" words were unwired until S12.

**S14 as built.** Docs only: SECURITY.md, SCHEDULED-JOBS.md, UI-CHANGES.md, the `folderguard.py` docstring and the `folder-scope.ts` header lost "a warning, not a fence". Reads are not fenced; llama-server is wrapped (S8); the Keychain stays open (C-259). The final docs pass (C-276) words S9, S10 and S12 as built. Known gap stated: an older chat whose folder differs starts in the opened folder (C-269).

## Where this history is out of date

- Section 8 said naming `exec_shell_command` in `TOOLS` would still start llama-server's shell with a warning. `run.sh` now removes `exec_shell_command` and `background_task` from a custom `TOOLS` list unless `TOOLS_RUNTIME` is set, and prints a note.
- Section 8 said `agent_cli.py` would call the fenced runner. It does not: `run_tool` still posts to llama-server's `/tools`, behind its own prefix allowlist. A default `run.sh` no longer serves the shell there. Not verified: whether anything still depends on that path.
- "An availability GET does not exist" is still true. Line numbers are from the time of writing.
