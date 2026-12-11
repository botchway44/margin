# Fence the shell tool

Board C-166 (HIGH, security), with C-207 folded in. Plan only: no app code in this PR.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. Code read on `origin/main` at 6312350. The Seatbelt checks in section 4 ran on the owner's Mac (macOS 27.2, `/usr/bin/sandbox-exec`) in a scratch folder. Nothing under `~/.margin` was read or changed.

## 1. In plain words

Today the model's shell tool can do anything you can do on your Mac. Margin's folder guard only reads the command's text and looks for words that start with `/`, `~`, `$HOME` or `..`. A command that walks there with `cd`, builds a path while it runs, or starts Python is not seen. The default setting runs every tool without asking. So a web page or a file that tricks the model can make it rewrite Margin's own settings, grants and job records, and then the guards that protect the file tools no longer mean anything.

The fix in one line: **the operating system fences the shell, not a text check.** Every shell command runs inside a macOS sandbox profile that lets it change only this chat's folders, read nothing private in `~/.margin`, and talk to nothing on this Mac. The text check stays as a hint that shows a card early. The setting for new users moves from "Everything" to "Inside the opened folder".

## 2. The threat today (exact)

### 2.1 Why the current guard is not a fence

- The shell tool (`exec_shell_command`, plus `background_task`) is llama-server's own built-in tool (upstream llama.cpp, `run.sh:127-132`, `--tools all`). It runs as you, in the cwd the page sends in `x-tool-cwd` (`UI/services/tools.service.ts:207`).
- Before a call the page asks the store (`STORE/folderguard.py:check`) and runs its own quick check (`UI/utils/folder-scope.ts:152-165`). For the shell both only scan the text with one regex (`SHELL_PATH`, `folderguard.py:46`, `folder-scope.ts:60`). The docstring says it: "for the shell this is a warning and not a fence" (`folderguard.py:17-19`, `docs/SECURITY.md:54`).
- The default level is `all` (`UI/utils/tool-approval.ts:14`): `approvalPlan('all', …)` returns `auto`, so no card is shown at all, even when the scan found an outside path (`tool-approval.ts:27-28`). Only `blocked` (a path the scan sees inside the data folder) stops it.
- The guard runs in the page, not in llama-server. llama-server's `POST /tools` on `127.0.0.1:8123` has no token. Anything on this Mac that can reach it, including the shell itself, runs any tool with any cwd and no guard.

### 2.2 What a prompt-injected model can do today (the plain `cd` chain and the printf-built path pass the old scan; the rows with a literal `../` token are blocked by it, but the fence must stop them too)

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

### 2.3 C-207 (same family)

`grep_search` and `file_glob_search` walk everything under their start path. The guard judges only the start path (`folderguard.py:196`; `docs/SECURITY.md:55`). An attached folder that holds a link to `~/.margin/...` (made by the person, by a cloned repo, or by the shell one call earlier) lets a search read `chats.db`, another chat's notes, or `prefs.json`.

## 3. Options

| Option | Real safety | Effort | What it breaks for people |
|---|---|---|---|
| **A. Parse the shell text** (resolve `cd` chains, `..`, `~`, variables) | Low. Undecidable: `$(...)`, `eval`, variables, `python -c`, `node -e`, a script in the folder, `env -C`, here-docs, aliases, base64. Every fix invites the next spelling | Medium, never finished | Nothing, but it gives false confidence |
| **B. Run every shell call in the Docker sandbox** (`STORE/sandbox.py`) with the chat's folders mounted writable and the data folder not mounted | High (separate kernel namespace, internal network) | High: per-chat mounts mean a container per chat or `docker run --rm` per call (about 1 s); streaming and background tasks rebuilt | Needs OrbStack or Docker (not zero-setup). Linux, not macOS: Homebrew tools, Xcode, `open`, darwin `node_modules` binaries do not run. Files written as root |
| **C. Protect the sensitive files** (OS permissions, or move them to a store-owned place) | Low alone: the shell runs as the same user, so chmod and another folder do not stop it, and section 2.2's last rows still work. Useful only as tamper evidence (signatures) | Medium | Nothing |
| **D. Change the default from approve-all to ask for the shell** | Medium. A person reads the command, but a long or encoded command is easy to approve by mistake, and "always allow" puts it back to no fence | Small | One more click per command for new users |
| **E. macOS Seatbelt** (`sandbox-exec -p <profile>`): the kernel refuses writes outside an allowlist, reads of the private folder, and connections to this Mac | High for files and local network. Children inherit it; paths are judged after links; `..`, variables, Python and here-docs do not matter | Medium | Same Mac, same tools. A command that writes outside the chat's folders (a global `npm -g`, `brew install`, `~/.gitconfig`) fails with "Operation not permitted"; caches are pointed into a scratch folder so `npm`, `pip`, `uv` keep working. `sandbox-exec` is marked deprecated by Apple but ships in macOS 27 and is what Chrome, Codex CLI and Claude Code use |

E can be applied two ways:

- **E1, wrap llama-server once** (one line in `run.sh`). The profile is fixed when llama-server starts, so it cannot know folders attached later: it can only be a **denylist** (no writes to Margin's private files and code, no reads of the database and settings, no connections to this Mac). It covers llama-server's file tools too, so it also backs C-207. It does not keep one chat out of another chat's folder.
- **E2, a store-run fenced shell**. The shell becomes a Margin tool run by the store. Each call gets its own **allowlist** profile built from that chat's scope. llama-server's own shell is switched off, so it cannot be reached on `:8123`.

## 4. What was checked on this Mac (scratch folder, positive controls)

| Probe under `sandbox-exec` with a write allowlist of `ok/` | Result |
|---|---|
| write in `ok/` | allowed |
| `cd .. && echo x > secret/b` | refused |
| Python `os.chdir("..")`, then open for write | `PermissionError` |
| `ln -s ../secret/a lnk; cat lnk` (read-denied target) | link made, read refused, write through link refused |
| hard link `ln ../ro/f h` to a readable but not writable file, then write | link refused, original unchanged |
| here-doc to a refused place | refused. A here-doc to anywhere needs a writable temp folder (`TMPDIR`, `TMPPREFIX`): the fence must give each call one |
| write `~/.zz_probe` | refused |
| `launchctl submit` | works unfenced (control), refused fenced |
| `curl http://127.0.0.1:PORT`, `127.1`, `2130706433`, Python to `[::1]` with `(deny network-outbound (remote ip "localhost:*"))` | all refused; the same request unfenced returned 200 (control); `https://example.com` fenced returned 200 |

Not checked yet (must be tests in slice S1, cases 17-18): `open`/LaunchServices and Apple Events to Terminal or Finder (an escape route if not denied), `osascript`, the `~/.llama-ui-lab` alias, case-changed paths, writes through `/dev/fd`.

## 5. Recommendation: four layers

1. **Fence every shell call per chat (E2).** The store runs `exec_shell_command` under `sandbox-exec` with a profile built for that chat: write only the opened folder, the chat's `work/`, folders attached at `always`, folders the person allowed once for this call, and a fresh scratch folder; read nothing in `~/.margin` except this chat's own folder and its workspace's notes; no connections to `localhost`; no Apple Events, no LaunchServices open, no launchd submit. llama-server starts without `exec_shell_command` and `background_task`.
2. **Wrap llama-server itself (E1)**, a denylist: no writes into `~/.margin` except the places the file tools may write, none to Margin's code, launch agents, login files or the llama.cpp binary; no reads of `chats.db`, `prefs.json`, `schedule/`, `server.env`, `index/`, `cache/`, `trash/`, `migrations/`; no connections to `localhost`. This backs the store guard for the file tools and closes C-207's worst case even when a link appears between the check and the search.
3. **C-207 link scan.** Before a search tool runs, the store walks the start folder (bounded) and refuses it when a link leads into the data folder outside the chat's list, and asks when a link leads outside the folder.
4. **Ask more by default.** New installs start at "Inside the opened folder". The shell counts as "inside" only when layer 1 is active; when the fence cannot be used on this Mac, the shell asks before every command at every level and the card cannot remember.

The page's text scan stays, unchanged, as an early hint that shows the card. Option C is not done now (layers 1 and 2 already keep writes away from those files); option B stays what it is today, the separate `sandbox_run` machine for experiments.

### 5.1 Default behaviour for a new user

- The shell tool is on and fenced. "Approve tool calls" is "Inside the opened folder": a command runs without a card when nothing in its text points outside; a command whose text names an outside path shows the card; whatever the text says, the kernel keeps it inside.
- The command can use the internet (as today). Section 9 asks the owner whether that should change.
- On a Mac where the fence cannot start (`fence_available()` is False): the shell asks every time, with the line "Shell commands are not fenced on this Mac, so Margin asks before each one."

### 5.2 What layer 1 changes for a person

- Works as before: build, test, git, `npm install`/`pip install`/`uv` inside the project (caches go to the scratch folder: `npm_config_cache`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, `XDG_CACHE_HOME`, `TMPDIR`, `TMPPREFIX`), reading anything on the disk outside `~/.margin`.
- Stops working: writing outside the chat's folders (`npm -g`, `brew install`, `~/.gitconfig`, another project), starting apps (`open`), talking to local servers (a dev server on `localhost:3000`, a local database). The output then carries a plain note (section 7). The two lost cases with a real use are local servers and `open`. Section 9 asks whether to offer "Allow this chat to reach local servers" later; v1 says no.
- Shell output streams while the command runs (S9, built). A running command can be moved to the background from its row, and the model can start one with `background: true` (S10, built); the person sees the tasks under the chat form and stops them there.

## 6. Tests (write first: RED before, GREEN after)

All in `store/tests/test_shell_fence_bypasses.py` with a world helper `store/tests/fence_world.py` (a fake `~/.margin` tree with `prefs.json`, `schedule/approvals.json`, `schedule/deleted.json`, `workspaces/w/folders.json`, `workspaces/w/chats/a/work/`, `workspaces/w/chats/b/rules.md`, `me/jobs/j/job.json`, a fake repo folder standing in for Margin's code, and a fake login file). Each case runs one command through a `runner` fixture and then checks the **files on disk** (sha256 before and after) and the network listener's hit count, never only the exit code.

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

| Plant | Must turn RED |
|---|---|
| drop the data-folder `deny file-read*` line in `fence_profile.py` | case 3 |
| make the write allowlist `(subpath "/")` | cases 1, 2, 4-13, 14b (14a stays red-proof only through `deny_write_extra`, which still blocks the code folder) |
| drop `(deny network-outbound (remote ip "localhost:*"))` | case 15 |
| drop `(deny network-outbound (remote unix-socket))` | case 18b and `test_a_fenced_unix_socket_connect_fails_but_an_unfenced_one_works` |
| drop the scratch `TMPDIR` allow | case 20 (a must-work case going red proves it is checked) |
| skip the quote check in `sbpl_quote` | the profile test with `"` in a folder name |
| return `True` from `fence_available()` without running the canary | the canary test with a fake `sandbox-exec` that allows everything |
| `links_leaving` returns `[]` | C-207 tests |
| `approvalPlan` ignores `fenced` | the vitest case |
| S2: drop the `os.path.samestat` check in `_private_reads` (readable_private) | `test_samestat_alone_drops_the_data_folder_when_the_disk_spelling_lookup_misses` (the disk-spelling lookup is switched off there, so only samestat can catch it) |
| S2: drop the canonical chat-folder check (link, `..`, shape) in `_own_work` | the four S2 chat-folder tests below |
| S2: drop the data-folder exclusion in `_private_reads` | `test_readable_private_only_inside_the_data_folder` |

## 7. What a person sees (plain, one decision per screen)

**Card when a command's text names a place outside the chat's folders** (same card as the file tools, one question):

> **Let this command change files in `~/Projects/site`?**
> `npm run build --prefix ~/Projects/site`
> [ Allow once ] [ Always allow for this project ] [ **Reject** ]

Reject has the focus. "Allow once" adds that folder to this one call's fence. "Always allow for this project" attaches the folder at `always`, which now also covers the shell (it never did before because the shell was not fenced).

**When the fence stopped something** (one line under the tool block; the command still ran):

> Stopped by Margin's fence: this command tried to change or read something outside this chat's folders.

The model gets: "Margin's fence refused part of this command (Operation not permitted outside this chat's folders: <first refused path if known>). Do not try another way around it. Ask the person to attach the folder if it is needed."

**When a command names Margin's private folder** (the existing pre-check, unchanged wording in `blockedResult`).

**When the fence cannot run on this Mac** (normal tool prompt, every command; no "always"):

> **Run this command? It is not fenced on this Mac.**
> `…command…`
> [ Run once ] [ **Reject** ]

**Settings, under "Approve tool calls"** (one line, no new control): "Shell commands run inside a fence: they can change only this chat's folders." or, when unavailable, "Shell commands are not fenced on this Mac, so Margin asks before each one."

## 8. Migration for existing chats and installs

- No data moves. Old messages keep the tool name `exec_shell_command` and its argument shape, so they render the same.
- A per-tool "always allow `exec_shell_command`" the person gave stays: it now allows a fenced command, which is narrower than before.
- Grants in `folders.json` at `always` start covering the shell (narrower than before: before, the shell reached everything).
- A chat with no workspace yet uses its opened folder and the older `Margin.folderAccess` list, the same as the file tools (`guardscope.allowed_private` with `extra`).
- Approval level: an install that stored a level keeps it. An install that never touched the setting ran on the old default `all`. The first start after the update stores `all` for it explicitly, so nothing changes under the person without asking, and shows one dismissible note: "Margin can now ask before tools leave the opened folder. Change it in Settings." (Owner decision 1 in section 9: the alternative is to move them to `folder` too.)
- Background tasks that llama-server was running stop when it restarts with the new tool list (they stop on any restart today).
- `run.sh` `TOOLS=all` no longer includes the upstream shell. `TOOLS=…exec_shell_command…` named explicitly still starts it, with a printed warning that it is unfenced, for development only (owner decision 3).
- `STORE/agent_cli.py` stops sending `exec_shell_command` to llama-server and calls the fenced runner directly; its own prefix allowlist (`agent_cli.py:115-119`) stays as a second check.

## 9. Decisions for the owner

1. **Existing installs on the old default:** keep them on "Everything" (recommended, with a one-time note), or move them to "Inside the opened folder" too?
2. **Internet from the fenced shell:** keep it (recommended for v1: `pip`, `git clone`, `curl` docs are common), or block it unless the chat turns it on? The fence stops local servers either way. Blocking it would also stop the "send my project files to a stranger" path a prompt injection could take.
3. **The unfenced upstream shell as a development escape hatch** (`TOOLS` naming it explicitly): keep with a warning, or remove completely?

Everything else in this plan follows from the board line and needs no decision.

## 10. Slices

One concern per file, each file at most 300 lines, pure parts separate from process parts. Risk: HIGH slices need an Opus review before merge. Order matters: S1 before any fence code (RED first).

| # | Slice | Files | Risk |
|---|---|---|---|
| S1 | Bypass tests and world, RED against the unfenced runner | `store/tests/fence_world.py`, `store/tests/test_shell_fence_bypasses.py` | HIGH |
| S2 | Fence scope (pure) | `STORE/fence_scope.py` | HIGH |
| S3 | Profile text (pure) | `STORE/fence_profile.py` | HIGH |
| S4 | Run one fenced command (process) | `STORE/fence_run.py` | HIGH |
| S5 | Is the fence usable here (canary) | `STORE/fence_probe.py` | MEDIUM |
| S6 | Store route for the shell | `STORE/shell_routes.py`, two lines in `server.py` | HIGH |
| S7 | Switch the app to the fenced shell; llama-server without its shell; `agent_cli` | `run.sh`, `UI/services/shell.service.ts`, `UI/stores/agentic/index.svelte.ts` (routing only), `STORE/agent_cli.py` | HIGH |
| S8 | llama-server wrap (layer 2) | `STORE/llama_profile.py`, `run.sh` | HIGH |
| S9 | Streamed output for the fenced shell | `STORE/fence_stream.py`, `UI/services/shell.service.ts` | MEDIUM |
| S10 | Background commands for the fenced shell, button back | `STORE/fence_jobs.py`, `UI/services/background-tasks.service.ts` | MEDIUM |
| S11 | C-207 link scan | `STORE/link_scan.py`, a call in `folderguard.check` | HIGH |
| S12 | Approval default and fence-aware plan, migration of the stored level | `UI/utils/tool-approval.ts`, the settings migration | MEDIUM (Opus glance: it decides what asks) |
| S13 | Words: card, fence note, settings line | the card component, `UI/utils/fence-words.ts` | LOW |
| S14 | Docs: every stale "warning, not a fence" | `docs/SECURITY.md` (lines 15, 22, 51-55), `folderguard.py` docstring, `folder-scope.ts` header, `docs/DESKTOP.md:45`, `docs/UI-CHANGES.md:291`, `docs/DEVELOPMENT.md:21`, `docs/ARCHITECTURE-MEMORY.md:166` | LOW |

Ship order for safety: S1, S2, S3, S4, S5, S6, S7 (closes C-166 for the shell), then S8 and S11 (closes C-207 and backs the file tools), then S12, S13, S14, S9, S10.

### 10.1 Exact signatures

**S2 `STORE/fence_scope.py`** (pure apart from `realpath`/`stat`; no process, no network)

```python
@dataclass(frozen=True)
class FenceScope:
    cwd: Path                      # where the command starts (the opened folder or the chat's work/)
    writable: tuple[Path, ...]     # real paths the command may change
    readable_private: tuple[Path, ...]  # inside the data folder: what it may read (this chat's folder, its workspace's notes)
    data_names: tuple[Path, ...]   # the data folder and every alias (~/.margin, ~/.llama-ui-lab), real and as written
    deny_write_extra: tuple[Path, ...]  # Margin's code folder, the llama.cpp binary folder (belt and braces under the allowlist)

def fence_scope(*, data_dir: Path, home: Path, chat_dir: Path, opened: Path | None,
                always: list[Path], once: list[Path], readable_private: list[Path],
                code_dirs: list[Path]) -> FenceScope: ...
def safe_writable(path: Path, data_dir: Path, home: Path) -> bool: ...   # False for /, home, the data folder, inside or containing it (except chat_dir/work)
```

Required S2 tests (a chat folder that is not canonical gets NO `work/`, so nothing of another chat is writable): `chat_dir` = `<data>/workspaces/w/chats/c` where `c` links to `b`; `<data>/workspaces/w2/chats/b` where `w2` links to `w`; `<chat a>/../b`; `<data>/schedule` (would give `<data>/schedule/work`). Also required: an empty or `.` chat folder raises `ValueError` (never the process cwd); a differently-cased spelling of the data folder (`~/.MARGIN`) is dropped from `readable_private` (asked of the disk with `os.path.samestat`); on macOS the deny paths use the disk's own spelling of the folder names (`F_GETPATH`), because `realpath` does not fix case; `home` is checked by `samestat` too. S4's `run_fenced` takes `env=` (the test world passes it; the test process's own environment is never swapped).

**S3 as built** (`STORE/fence_profile.py`, 70 lines; tests `store/tests/test_fence_profile.py`). `sbpl_quote` refuses, with `ProfileError`, a non-absolute path and any `"`, `\`, `(`, `)`, control character (newline, NUL, tab) or DEL; it never escapes. `profile_for` pastes only quoted names and is deterministic (repeats dropped, order kept). SBPL takes the LAST matching rule, so the order is: `(allow default)`; the global write deny (`require-not` writable + scratch + `/dev/null`, `/dev/tty`, `/dev/fd/`); `deny file-read*` and `deny file-write*` on every data name; `allow file-read*` for the readable private folders and the writable folders (the chat's `work/` is inside the data folder, so it must be allowed back after the data deny); `allow file-write*` for the writable folders and scratch; `deny file-write*` on `deny_write_extra` (last, so it beats an allow); then the network, Apple Event, `lsopen` and LaunchServices denies. Two tests run `sandbox-exec -p` for real (skipped when it is missing).

**S3 amended (C-260, C-257)** (`fence_profile.py`; tests `store/tests/test_fence_profile_ancestors.py`). Cause of the `python3 -m venv` failure: Python's launcher and `ensurepip` call `realpath(3)` on the venv's `bin/`, which looks at every folder above it, and the data-folder deny refused even that look (`file-read-metadata` is part of `file-read*`). Fix: after the `allow file-write*` rules and before the code-folder deny, every folder ABOVE a writable or readable private folder, from the data folder down, gets `(allow file-read-metadata (literal ...))`. Literal only (never a subpath), metadata only (never `file-read-data`): a command can stat `~/.margin`, `workspaces`, `workspaces/<ws>` and `chats`, but still cannot list them, read another chat's files, or stat a sibling chat. A writable folder outside the data folder needs no rule. Proof with a real `sandbox-exec`: with python.org's and Apple's `python3`, `python3 -m venv .venv` and `pip install --no-index --find-links` of a local wheel work in `work/`; `ls <data>/workspaces` and `cat <other chat>/rules.md` still fail. On this macOS the metadata rule wins over the data deny whichever order it is written, so the order is pinned by a text test, not by behaviour. C-257: `_holds_a_data_name` now compares with `casefold()` on both sides, so `/H/.MARGIN` and `/H` are refused as writable or scratch, while `.margin-notes` and `.marginX` are still accepted. What the metadata rule shows (Opus review of #478): `stat` of an ancestor gives its link count, size and times, which on APFS tell how many chats or workspaces there are and when one was last made or deleted; no names and no contents. This is the price of `realpath`, which cannot work without it, and is accepted. An older, separate fact: `stat <data>/.../chats/b` answers EPERM and a name that does not exist answers ENOENT, so any name in the data folder can be probed by guessing (the lookup fails before the sandbox check); not changed here. `casefold()` also folds `ß` to `ss`, so a writable folder named `straße` is refused when the data folder is under `strasse`: it fails closed, and both sides come from the disk's spelling. Not covered: Apple's `/usr/bin/python3` shim (`xcrun`) prints "couldn't create cache file" because it writes to the per-user temp folder, which the fence denies; it is only a warning and the command succeeds.

The caller (S6) builds the inputs from `guardscope.allowed_private`, `guardscope.attached_always` and `ChatDirs`; this module never reads `folders.json` itself. `writable` = `opened` (if safe) + `chat_dir/"work"` + safe `always` + safe `once`. Never the chat folder itself (pins, episodes, jobs stay store-only).

**S3 `STORE/fence_profile.py`** (pure: text in, text out)

```python
class ProfileError(ValueError): ...
def sbpl_quote(path: str) -> str: ...            # raises ProfileError on '"', '\\', '(', ')', control chars, or non-absolute
def profile_for(scope: FenceScope, scratch: Path) -> str: ...
```

The profile, in this order (SBPL takes the LAST matching rule): `(version 1)(allow default)`; `(deny file-write* (require-not (require-any <subpath each writable> (subpath scratch) (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))))`; `(deny file-read* (subpath <each data name>))` and `(deny file-write* (subpath <each data name>))`; `(allow file-read* (subpath <each readable_private and each writable>))`; `(allow file-write* (subpath <each writable and scratch>))`; `(deny file-write* (subpath <each deny_write_extra>))`; `(deny network-outbound (remote unix-socket))`; `(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))`; `(deny network-outbound (remote ip "localhost:*"))`; `(deny appleevent-send)`; `(deny lsopen)`; `(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))`. `profile_for` also raises `ProfileError` when a writable folder or the scratch folder is `/` or holds a data folder name. Section 4 proved the write, read, link, hard-link, launchd and network lines; S1 cases 17-18b prove the rest before merge.

**S4 `STORE/fence_run.py`** (process)

```python
@dataclass(frozen=True)
class ShellResult:
    exit_code: int | None
    output: str          # cut with sandbox.cut_output
    timed_out: bool
    fence_refused: bool  # "Operation not permitted" seen in output under a non-zero exit
    seconds: float

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
def fence_env(scratch: Path, base: Mapping[str, str]) -> dict[str, str]: ...  # pure: TMPDIR, TMPPREFIX, npm_config_cache, PIP_CACHE_DIR, UV_CACHE_DIR, XDG_CACHE_HOME into scratch; drops nothing else
def run_fenced(command: str, scope: FenceScope, *, timeout: int = 120) -> ShellResult: ...
```

Makes a fresh scratch folder under the system temp (not under `~/.margin`), writes no profile file (passes `-p`), runs `[SANDBOX_EXEC, "-p", profile, "/bin/zsh", "-c", command]` with `cwd=scope.cwd`, a kill on timeout (whole process group), removes the scratch folder after. Never runs without the profile: if `sandbox-exec` is missing it raises, it does not fall back.

**S4 as built** (`STORE/fence_run.py`, 93 lines; tests `store/tests/test_fence_run.py`). `run_fenced(command, scope, *, timeout=120, env=None)`: `env` is the base environment (default `os.environ`; tests pass the fake home), then `fence_env` points TMPDIR, TMPPREFIX and the npm, pip, uv and XDG caches into a fresh `tempfile.mkdtemp` scratch (resolved, removed in `finally`). The child gets its own session (`start_new_session`) so `killpg` takes the whole group on timeout, and again after a normal exit (a command that backgrounded work). If `sandbox-exec` is missing, `profile_for` raises `ProfileError`, or the spawn fails, it does NOT raise or fall back: it returns a refused result (`exit_code=None`, `fence_refused=True`, "The command was not run: ...") and nothing runs. `fence_refused` compares case-folded, because zsh prints "operation not permitted" in lower case. Three S1 assertions were corrected to match what the real fence does, none loosened for a hole: case 9 (hard link) and the shared breach check accept the refusal text when a later `echo` into the link name succeeds in `work/` and the exit is 0; the refused-part test and test 17 match case-folded, and test 17 also accepts AppleScript error -54, which comes from the `launchservicesd` `mach-lookup` deny, not from `(deny appleevent-send)`: test 17 proves the LaunchServices deny. Only the profile-text test in `test_fence_profile.py` pins the `appleevent-send` rule; no test sends an Apple Event by process ID. Timeout: after the kill the run waits at most `GRACE` (3 s) for output, then closes the pipe and returns what was read with `timed_out=True`, so `run_fenced` always returns within about `timeout` + 6 s. `_kill_group` swallows any `OSError` (EPERM when the group holds only an unreaped zombie leader). **Review fix (S10 PR):** `_kill_tree` now walks the descendants of the leader (`ps -axo pid=,ppid=`) and kills each one, then the group, on a timeout, on Stop and after the grace wait, so a child that called `setsid` (`perl -e 'use POSIX; setsid(); exec "sleep","777"'`, tested while its parent shell is alive) dies with its command. Residual, honestly: the walk needs the parent alive. A daemon that double-forked, so that its parent already exited and launchd adopted it, cannot be found and survives; it is still inside the fence (same profile). The final `_kill_group` after a normal exit is group-only for the same reason.

**S5 `STORE/fence_probe.py`**

**S5 as built** (`STORE/fence_probe.py`, 49 lines; tests `store/tests/test_fence_probe.py`). `fence_available(sandbox_exec=SANDBOX_EXEC)` builds a scope in a fresh temp dir (one allowed folder, one refused), runs one write into each through `run_fenced`, and is True only when the allowed file exists with exit 0 and the refused write exited non-zero with `fence_refused` and no file. Any exception, a missing or non-default `sandbox_exec`, a timeout or an odd result is False; it never raises. The answer is cached per `sandbox_exec` in a module dict for the process life; `reset_cache()` clears it (tests). `run_fenced` takes a keyword `sandbox_exec` (default: the `SANDBOX_EXEC` constant, looked up per call) and uses it as argv[0], so the canary really exercises the path it is given; a missing or non-executable path still returns the refused result and nothing runs. A wrapper that execs `sandbox-exec` is True; a script that drops `-p` and runs the command unfenced is False.

**S8 as built** (`STORE/llama_profile.py`, about 120 lines; `run.sh`; tests `store/tests/test_llama_profile.py`, `store/tests/test_llama_wrap_real.py`). `llama_profile(data_dir, aliases, code_dirs, home)` is pure and `main --print` prints it. It denies writes EVERYWHERE and allows them back only for the temp folders, the devices and the named project folders (the open folder, the recent ones, those attached to a workspace and `MARGIN_WRITABLE_DIRS`), so a folder nobody listed (the python libraries, the Homebrew folders, `~/.local/bin`, another repository's `.git`) is refused without being named (the round-3 Opus review of #499); on top of that a denylist applies: `(allow default)`; `deny file-write*` on the data folder and every alias; the names the file tools may write allowed back with one regex per data name (`writable_regex`: a chat's `work/**`, `rules.md`, `progress.md`, the same two plus `notes.md` and `work/**` of its jobs, a workspace's `rules.md`, `progress.md`, `notes.md` and `notes/**`, `me/rules.md`, `me/progress.md`, in the workspace layout and the not-yet-moved `chats/` layout); `deny file-read*` on `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `prefs.json`, `server.env` and the database files; last, `deny file-write*` on the login files, the launch-agent folders and every code folder, so nothing above allows them back. Last, the same four rules as the fenced shell: no connection to `localhost`, no `appleevent-send`, no `lsopen`, no LaunchServices lookup. Both are needed: an app started with `open -g` runs OUTSIDE the profile (the review's tiny `.app` read and appended to `prefs.json`), and a `curl` to the store on :8124 with a forged Origin header got a page token (`/api/ui-token`) that unlocks the store's routes. llama-server never calls the store (the browser page does; the store calls the server, which is inbound, so :8123 keeps working; checked with `lsof`: the only clients of :8124 are the app and the store itself), so nothing it needs is lost; the internet stays open for model downloads. The cost: a command run through llama-server's own shell cannot `curl localhost:3000` any more. Not done: a unix-socket deny (docker, tmux, ssh-agent), which `fence_profile.py` has and this profile does not. Only the data folder's own name is pasted into a regex, escaped character by character; every other name goes through `sbpl_quote`. `main` names each folder as given AND as it really is (the kernel judges `/private/var/...`, and `~/.llama-ui-lab` is a link). `run.sh` starts `sandbox-exec -p <profile> llama-server ...` and starts the server as before, with one line (`llama-server wrap: off (...)`), when `sandbox-exec` is missing or the profile cannot be built. The code folders passed are the whole Margin folder (`run.sh`, `scripts/`, `desktop/` and the page `ui/apps/chat/dist` that llama-server serves, where the approval guard lives), the `llama-server` file by its own name, and the folder it really lives in (for Homebrew the version folder above `bin/`, which holds the libraries). Opus review of #480 added: a deny names a path, so `mv outer outer.tmp && edit && mv back` got round it; every folder ABOVE a denied path now also gets `deny file-write-unlink` (the source side of a rename); `~/.ssh`, `~/.config/fish`, `~/.config/git`, `.gitconfig`, `.zlogout`, `.cshrc`, `.tcshrc`, `.npmrc` are write-denied; a job's `work/` and a workspace's `notes/` may be made by the first write; a run opened as a chat may write its own `runs/<run>/work/`, `rules.md`, `progress.md`. `run.sh` prints why the profile failed. Out of scope for a denylist, written down: `~/.config` as a whole, other Homebrew binaries (`uv`, which `run.sh` runs unwrapped), `/etc` and crontab (need root), and the store's own routes: `/api/ui-token` hands a page token to a request with a forged Origin header, and `POST /api/prefs` sets any setting but grants with no token, so any other process on this Mac still does what the `prefs.json` rule blocks (store-side, logged on the board; this profile now stops the wrapped server's own commands from reaching them). What it does NOT do (plan E1): it cannot tell one chat from another, so another chat's `rules.md` has the same name as this chat's and stays writable here; the store guard keeps that out. `.versions/` under a `work/` is writable here too (the guard refuses it). Every `job.json` is also read-denied (the approval signature). Edits to Margin's own `store/` through llama-server's tools fail while it is wrapped. **Worktrees of a project are writable by default (C-285, owner decision 2026-12-11).** `llama_projects.project_folders` (it runs outside the sandbox, when `run.sh` builds the profile) runs `git worktree list --porcelain` for each project folder that is a git repository (`llama_worktrees.py`: list arguments, no shell, 5 s limit, only `PATH` and `HOME` in the environment, `core.fsmonitor` and `core.hooksPath` switched off on the command line, any failure means none) and allows each listed worktree that exists, passes the same checks as any project folder (real path; not `/`, home, the data folder or a folder holding or inside them) and whose own `.git` points back into this repository's `.git/worktrees/`, so a repository cannot name another folder. A parent folder is allowed too, only when every entry in it is a registered worktree of that repository (so a worktree made there later needs no restart); one stray file or folder and only the individual worktrees are allowed. Limits: 400 worktrees, 8 parents, no recursion (git lists them all from any of them). The `.git` rule and the denylist come after the allows, so a worktree's `.git` pointer file and the repository's `.git` stay unwritable. A worktree made in some other place is writable only after a restart. Worktrees of Margin's own repository are included on purpose (owner decision): the checkout the app runs from stays read-only through the code-folder deny, and a file planted in a worktree runs only when someone runs that worktree. A parent is refused when a guarded path (the data folder, login files, key and program folders of home, launch agents, code folders) is inside it or equal to it. A path with a newline is not read (git quotes it) and is skipped.

**C-268 follow-ups, and the default-deny flip (Opus reviews of #499).** The profile no longer lists the folders to refuse: it starts with `(deny file-write*)` and allows writes back only under the temp folders (`/private/tmp`, `/private/var/folders`, `/private/var/tmp`), `/dev`, the slot-save folder and the PROJECT FOLDERS the store knows when the server starts (`llama_projects.py`: the open folder and the recent ones from `workspace.json`, every folder attached to a workspace, "always allow" included, from `workspaces/*/folders.json`, and `MARGIN_WRITABLE_DIRS`, colon separated). The home folder is NOT allowed back: a first version allowed it and left `~/Library/Python/*/site-packages`, `~/.claude`, `~/.cache/uv`, `~/.vscode/extensions` and others writable (a `.pth` file there ran in the next unwrapped python3). Never allowed as a project folder: `/`, home or a folder holding it, the data folder or anything holding or inside it. The denylist stays on top as defence in depth (data folder, login files, code folders, launch agents, Homebrew `bin/` and the libraries the binary loads, the folders `run.sh` finds `uv`, `git`, `node`, `npm` and the python in, found and real, the places in home that hold programs, the whole shared `.git` of a worktree). Any path with a `.git` component is refused for writes, in any case: no write inside it, and none that moves, replaces or creates one (Opus moved a repo's `.git` away, wrote a `.git` FILE pointing at it and set `core.fsmonitor`; the kernel judges the real path, so the case spellings are belt and braces on a case-insensitive disk). `run.sh` also starts its own helper python with `-s` (no user site). Tested against a real `sandbox-exec` (`test_llama_profile_default_deny.py`, `test_llama_projects.py`), including writes into each place Opus found open, each next to a positive control; and a real start of Homebrew's `llama-server` through `run.sh` (`/health` 200, one chat answered; `work/` and a named project written; a sibling folder, `prefs.json`, `~/Desktop`, `~/Library/Python/*/site-packages`, `~/.claude` and a project's `.git/config` refused). KNOWN and left: llama-server's own file tools (`write_file`, `edit_file`) can write only in the chat folders and the project folders known at start, so a folder chosen after the server started (or one that is attached later) is refused until llama-server is restarted (the fenced shell and the card are not affected; the error the tool returns is generic); a project's `.git` cannot be written by those tools at all (git itself is run by the fenced shell); the macOS Keychain is open on purpose (C-259); the program folders listed above are redundant now but kept. Two plants the #480 review found alive now die: `_holds` reduced to equality and `main` naming the data folder or home as given only (`test_llama_profile_follow_ups.py`, with a data folder that is a link); the data-name comparison is tested in both cases (`test_fence_profile_ancestors.py`), and a venv is made with `/usr/bin/python3` too.
Proof, with a real second llama-server on a spare port, the small Gemma model and `--tools all`, driven through its own `POST /tools` (the same through `run.sh` with `ONLY=model`): `write_file` to `<data>/prefs.json` fails (file unchanged), to the chat's `work/` works, to `~/.zshrc` fails, `exec_shell_command` `touch <code folder>/x` fails, `cat <data>/prefs.json` fails, `/health` answers and a chat completion works.

```python
def fence_available(sandbox_exec: str = SANDBOX_EXEC) -> bool: ...  # runs a canary: a write into a refused temp folder must FAIL and one into the allowed one must work; cached for the store's life
```

**S6 `STORE/shell_routes.py`**

```python
def shell_run(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path,
              opened: Path | None, once: list[Path]) -> tuple[int, dict[str, object]]: ...
```

`POST /api/shell/run`, needs `x-margin-ui` (the page token) and `x-conversation-id`. The scope is computed in the store from the conversation id; the only thing the page may add is `once` folders, and each must be one the store's guard just returned as `ask` for this exact command (the route re-runs `folderguard.check` and refuses others). Writes `sourcelog` like `sandbox.run` (program name only). Never takes a cwd from the page.


**S6 as built** (`STORE/shell_routes.py`, 91 lines; tests `store/tests/test_shell_routes.py`, 32). `server.py` has the route-table line, one dispatch line and `_shell` (page token with `hmac.compare_digest`, 403; body capped at 4 x `MAX_COMMAND`, 413; JSON object; `x-conversation-id` header; `opened` is `workspace.current()`, never from the page), then `shell_routes.handle(body, ...)`, which reads `once` (a short list of absolute path strings, else 400) and calls `shell_run`. Order in `shell_run`: command (non-empty text, no NUL, at most 20,000 chars), timeout (whole int, not bool, at least 1, capped at 600, default 120), conversation (`SAFE_ID`, 400), then `fence_available()` (503 with the plain sentence, nothing else looked at or made), then the chat folder must be a real folder (404). Then `folderguard.check("exec_shell_command", {command})` runs with the store's own roots (`allowed_private`, the chat's `always` folders as `inside`, legacy roots): `blocked` is refused (403, command not run); every `once` folder must equal the `dir` of an `ask` path that check returned for this command, else 403. `fence_scope` gets `opened`, `always`, `once`, `allowed_private` and the chatstore code folder as `code_dirs`; `ProfileError`/`ValueError` from it become a 400 "The command was not run: ...". A command that names a folder with no `once` still runs: the fence refuses the write (`fence_refused`). The log line (`sandbox.log`, event `shell.run`) has the program name, exit, timed_out, refused, seconds and chars, never the command. Known limits: `refuse` (job-file rules inside allowed folders) is not passed to the guard, because the fence already keeps the data folder out of reach except the readable list; the llama.cpp binary folder is not in `code_dirs` (S8 owns it). Review follow-ups in the same PR: `Access-Control-Allow-Headers` now includes `x-conversation-id`; `run_fenced` reads the output in a thread in 64 KB chunks and keeps only the head and tail `cut_output` would keep (memory stays flat for 200 MB of output; tests `test_fence_run_memory.py`); a server-level test proves a body `cwd`/`opened` is ignored. KNOWN notes C, D, E: FIXED in the PR for #477 (C-265). (C) the fence profile now ends with a case-insensitive `deny file-read*` (after every allow) for `job.json` anywhere in the data folder and for `runs/` and `notebook/` under `me/jobs/<j>/`, tested with the real profile under sandbox-exec (`test_fence_job_json.py`: an unfenced read works, a fenced `cat` is refused, notes.md and JOB.md in the same folder still read; a hard link or symlink to it made INSIDE the fence is refused too (`ln` is refused); a hard link that already exists, in the run's folder or in a chat's `work/`, can still read the job's `job.json` and another run's files: accepted limit, the same as the existing hard-link note in SECURITY.md); (D) `POST /api/workspace` needs the page token (`x-margin-ui`, 403 without), the page's `forgetWorkspace` and the desktop app's `setWorkspace` send it, and the desktop live tests fetch it; (E) `sourcelog.program_of` logs only a name from `KNOWN_PROGRAMS`, else `other`. Accepted limits of (C): the deny is by name, so `.../jobs/<x>/job.json` in a project the shell works in, and a chat's own `jobs/<k>/job.json` (readable to the file tools), are refused to the shell too; a job run's own chat folder `me/jobs/<job>/runs/<run>/` is re-allowed after the denies (`FenceScope.own_chat`) with `job.json` refused again, other runs stay refused. Desktop: `store-token.js` holds the token send, unit-tested in `desktop/test/store-token.test.js`; the desktop live tests assert their workspace restore succeeded.
**S7** `run.sh`: `TOOLS=all` becomes `read_file,file_glob_search,grep_search,get_info,write_file,edit_file`. `UI/services/shell.service.ts`: `static executeShell(args: {command: string; timeout?: number}, conversationId: string, once: string[], signal?: AbortSignal): Promise<ToolResult>`. The agentic store routes `exec_shell_command` to it when `fence.available`, and reports the tool as a local tool with the same schema as upstream (`command`, `timeout`).

**S7 as built** (`UI/services/shell.service.ts`, 92 lines; `UI/utils/shell-tool.ts`, 45; tests `ui/apps/chat/tests/unit/shell-{service,routing,tool}.test.ts`, 18 + 3). `run.sh`: `TOOLS=all` is now `read_file,file_glob_search,grep_search,get_info,write_file,edit_file`; llama-server serves no shell and no `background_task`. S6 exposes no availability GET, so there is none: the fence's state is learned from the call itself (503 becomes the plain error "The shell is not available on this machine ... The command was not run.", and nothing else runs). The shell tool is not fetched from llama-server any more: `ToolsService.list()` passes the list through `withFencedShell`, which drops any `exec_shell_command` llama-server still serves and adds the app's own entry (same `command` / `timeout` schema, source stays `SERVER` so the page's guards, the outside card and the per-tool prompt see it exactly as before) only when llama-server serves a writing tool (so `TOOLS=readonly` and `TOOLS=none` stay without a shell). The agentic store: `dispatchTool` sends `exec_shell_command` to `ShellService.executeShell(args, conversationId, once, signal)` and the old streaming branch (llama-server's `streamTool` plus the background-task attach) is gone, so a command's output now arrives when it ends instead of live, and the "move to background" row has nothing to attach to. `once` is the `dir`s of the outside card's ask paths for this exact call, minus any folder the person just chose "always allow" for (the store then holds it as `always`, and `once` must only name folders the guard still asks about). The service sends `x-margin-ui` and `x-conversation-id`, maps 200 (exit code, `timed_out`, `fence_refused` in words the model reads), 403/400/404 (the store's own sentence plus "The command was not run."), 413, 503 and an unreachable store to tool errors, and rethrows only an abort. Real check on a temp store: a write in the chat folder worked; `echo nope > <outside>/x.txt` returned `exit_code 1, fence_refused true` and no file appeared. Note: a failing write inside a command that still exits 0 (`...; echo rc=$?`) is blocked but reports `fence_refused false`, because S6 sets it only for a failing exit. Not done here (separate slices): `agent_cli` still has its own prefix allowlist, S8 (llama-server wrap) and S12 (approval default) are pending, and `background_task` is gone with llama-server's shell, so background commands were not offered until S10 added a fenced replacement.

**S7 review fixes (same PR).** (1) `TOOLS_RUNTIME=docker:*`: run.sh keeps `--tools all` (llama-server serves its own shell, which runs inside the container) and `withFencedShell` leaves a list that already has `exec_shell_command` alone, adding no host shell; `fencedShellActive()` tells the store to route to the fence only when the app's shell is the one offered. Owner decision: the signal is "llama-server serves a shell", so a llama-server started by an OLD run.sh also keeps its own (unfenced, as before S7) shell. A custom `TOOLS` list loses `exec_shell_command`/`background_task` unless a runtime is set. (2) `once` is filled only when the outside card was shown for this call (`plan === 'outside-card'`) and answered; the automatic level sends `[]`. (3) KNOWN: the store starts the command in `workspace.current()` (the opened folder; server.py `_shell`), not in the folder the page shows for the chat (`cwdFor`). In an older chat whose folder differs, the command starts in the opened folder and can write there with no card. The store does not hold a chat's own folder apart from what the page writes into the conversation record, and trusting that record would widen what the fence makes writable, so it is NOT changed here; the tool description now says where it starts. Needs a board line (store-side per-chat folder, not from the request body). (4) Stop aborts the page's request: closed in S9 (the store kills the process group when the connection closes, on the streaming route; the plain route has no live row to stop). (5) the background-tasks store, service and panel were dead after S7 and come back in S10. `timeout` is sent as a whole number of seconds or not at all.

**S9 as built** (`STORE/fence_stream.py`, 63 lines; `fence_run.py` gains `on_chunk` and `stop`; `shell_routes.py` gains `prepare` and `stream_run`; `server.py` routes `POST /api/shell/stream`; `UI/services/shell.service.ts`; tests `test_fence_stream.py`, `test_shell_stream_route.py`, `shell-stream.test.ts`). `/api/shell/stream` runs every check of `/api/shell/run` first (`prepare`, shared, so a refusal is the same plain JSON error with the same status and no stream starts), then answers `application/x-ndjson` with no content-length: one `{"text": ...}` line per piece as it is read, then `{"done": {exit_code, output, timed_out, fence_refused, seconds}}` (the same cut output the model gets). `stream_fenced` yields `Chunk`s then the `ShellResult`; it builds on S4's reader (head and tail only, 64 KB reads), hands each piece on through a bounded queue (32 pieces: a slow page slows the command, it does not grow memory; `yes` under tracemalloc peaks under 40 MB while 120 MB went through) and decodes with an incremental UTF-8 decoder. Kept from S4: the process-group kill on timeout, the 3 s grace, the exit code and `timed_out`. **Stop now stops the command (closes the S7 follow-up):** `run_fenced(stop=...)` kills the process group when the event is set, and the route sets it when a write fails or when the page's connection is closed (polled every 0.3 s with a peek on the socket, because a silent command writes nothing to fail on). The page sends the stream request only when the agentic store gives it a live row (`context.update`); it keeps the last 60 000 characters for the live view; a stream that ends without `done` is reported as an error that says the command may have run in part. The plain `/api/shell/run` stays for callers without a live row. Real run on a temp store (port 8199): `echo start` arrived at 0.05 s, `echo end` at 2.06 s, a write outside was refused and no file appeared. Two planted breaks survive and are equivalent: not killing on `stopped` in `run_fenced` (the unconditional kill after the grace wait does it, 3 s later) and not setting `stop` in the route's `finally` (closing the generator sets it).

**S12 as built** (`UI/utils/tool-approval.ts`, `UI/services/shell.service.ts`, the settings store; tests `tool-approval.test.ts`, `shell-routing.test.ts`, `shell-service.test.ts`). `DEFAULT_TOOL_APPROVAL` and the setting's default are `folder`. `approvalPlan(mode, leavesFolder, unfencedShell)`: when `unfencedShell` is true the plan is `normal` at every level. The flag comes from the 503 S7 already handles: `shellFenceUnavailable()` is set by a 503 and cleared by the next answer from the store; the agentic store passes it for `exec_shell_command` only, and asks through the existing `managed` path (Allow once or Reject, no "always allow", and the card says "Shell commands are not fenced on this Mac, so Margin asks before each one."). The first shell call on such a Mac still goes out and is answered 503 (the store never runs it unfenced); every call after that asks. `migrateApproval(saved, isFirstVisit)`: a first visit stores nothing and reads `folder`; a stored level is kept; an existing install with no stored level (it ran on the old `all` default) gets `all` stored explicitly and one toast, shown once because the stored value ends the migration. Owner decision 1 taken as recommended: existing installs stay on "Everything". Not built: an availability GET (S6 has none), so the very first call on an unfenced Mac is the one that finds out.

**S12 review fixes (same PR).** The registry default, the settings store's load-and-migrate path (an install that never stored a level gets `all` stored once plus the one-time note; a stored level is kept) and corrupt settings (`Margin.config` that fails to parse counts as a first visit, so it reads `folder`, never `all`) each have a test with a planted-break check. The not-fenced card and the one-time note use the S13 words from `fence-words.ts` (`FENCE_UNFENCED_QUESTION`, `FENCE_UNFENCED_LABELS` "Run once" / "Reject", `fenceSettingsLine(false)`, `FENCE_APPROVAL_NOTE`).

> **Changed (C-166, PR "a llama-server-served shell asks every time").** A shell llama-server serves itself (an old `run.sh`, a `TOOLS` list naming it, or `TOOLS_RUNTIME=docker:*`) now asks before every command at every level, with no "always" (`servedShellActive()` in `shell-tool.ts`, read where `unfencedShell` is computed). The page cannot tell a container from this Mac (llama-server's `/props` does not say), so the container case asks too: the safe direction.

**S10 as built** (`STORE/fence_jobs.py`, `shell_jobs_routes.py`; `fence_stream.py` now follows a job; `fence_run.py` gains `longer`; `UI/services/background-tasks.service.ts` and `shell.service.ts`; tests `test_fence_jobs.py`, `test_shell_jobs_route.py`, `background-tasks-service.test.ts`, `shell-stream.test.ts`). A `Job` is one command run by `run_fenced` (so always in the fence, in its own scratch folder, killed as a process group) with a 1 MB ring buffer read by byte offset (a half character is held back until whole; `skipped` says what the ring dropped). Every command through `/api/shell/stream` is now a job the stream follows; the first line is `{"job": id}` so the page can move the call to the background: `POST /api/shell/jobs/detach {id}` marks it background, restarts its time limit as 4 hours (`BACKGROUND_SECONDS`) and ends the stream with `done: {detached: true, job, output}` while the command runs on. `POST /api/shell/run {background: true}` starts one directly and answers after at most 1.5 s with `{job, output, running}`. `GET /api/shell/jobs` lists this conversation's running background jobs, `GET /api/shell/jobs/output?id&from` reads by offset, `DELETE /api/shell/jobs?id` stops (process group kill, scratch folder removed). All of them need the page token and the `x-conversation-id` header, and find only that conversation's jobs: another chat's id answers 404 like an unknown one, for read, detach and stop alike. Caps: 8 running in the store, 4 per conversation (429 "Too many commands are running already"); finished jobs stay readable for 10 minutes. `JOBS.stop_all()` runs in the store's exit `finally` (the store turns SIGTERM and SIGHUP into a normal exit), so no job outlives a clean exit; a store killed with SIGKILL leaves its commands running (KNOWN: nothing can run then; the next start does not look for them). Page: the task panel and the row's button were already built for llama-server's task routes; the service now speaks to the store (the list is polled every 1.5 s and turned into the snapshot, started, output and exited events the panel reads), `available` is "the app's fenced shell is offered", and the button shows while a call has a job. The tool has a `background` argument; the model has no tool to read a background command's later output (it can redirect to a file and read that); the person sees it in the panel. Real run on a temp store (port 8199): start returned `ready` and two ticks, the list showed it for chat a and was empty for chat b, chat b's read and stop answered 404, stop ended it. Planted breaks: no conversation check, no caps, `stop_all` doing nothing, no longer time limit on detach, unbounded ring, no half-character hold-back, listing every conversation's jobs: each fails tests. One survives and is equivalent: not stopping a foreground job in `stream_run`'s `finally` (the page-gone poll in `follow` stops it). **Review fixes (S10 PR):** the same `_kill_tree` ends setsid children on Stop and timeout (see S4). Finished jobs are bounded: at most `MAX_FINISHED` (40) jobs and `MAX_FINISHED_BYTES` (16 MB of output) are kept, oldest dropped first, running jobs never; the sweep runs when a job starts, when one finishes and on each lookup, not only when someone asks (the clock is injectable, so expiry after `KEEP_FINISHED` is tested). A worker that raises ends its job with a refusal result instead of leaving every reader waiting. S9 follow-ups (C-273): a stale store's 404 "unknown action: stream" is shown as the plain "needs the newer background service" sentence (`explainStoreError`, no fallback to `/run`); the stream's socket has a send timeout (`SEND_TIMEOUT`, 30 s) so a page that never reads cannot hold a request thread, and the command is stopped; the trailing partial character is flushed at the end. (The S9 queue and its `pieces.get` no longer exist: S10's `follow` reads the job's ring buffer, so a slow reader cannot grow memory and a stuck worker is covered by the ended-job rule above.) KNOWN, not built: a store killed with SIGKILL or a crash leaves its running commands alive and the next start does not look for them (nothing can run at that moment, and a start-up scan cannot tell Margin's commands from others); written in `docs/SECURITY.md`. `do_DELETE` now goes through `_guarded` like POST, PUT and PATCH, so a request marked `x-margin-access: read` is refused on DELETE, on every `/api/shell/jobs*` route, on `/api/shell/stream` and on `/api/shell/run` (the read channel's GETs are an allowlist, so `GET /api/shell/jobs/output` is refused too); tests in `test_read_channel_shell.py`.

**S8 `STORE/llama_profile.py`**

```python
def llama_profile(*, data_dir: Path, aliases: list[Path], code_dirs: list[Path], home: Path) -> str: ...  # pure
def main(argv: list[str]) -> int: ...  # prints the profile; run.sh: sandbox-exec -p "$(python3 … --print)" "$LLAMA_SERVER" …
```

Writes allowed in the data folder only where the file tools may write (regex mirror of `jobguard.py`'s writable names: `workspaces/*/chats/*/work/**`, the chat and workspace `rules.md`, `progress.md`, `notes.md`, `notes/**`, `me/rules.md`, `me/progress.md`); `jobguard` still refuses the finer cases. If `sandbox-exec` is missing, `run.sh` starts llama-server as today and prints one line saying so.

**S11 `STORE/link_scan.py`** (pure apart from `os.scandir`/`realpath`)

```python
@dataclass(frozen=True)
class LinkFinding:
    link: str
    leads_to: str
    private: bool   # leads into the data folder outside the chat's list

def links_leaving(start: Path, *, inside: list[Path], data_dir: Path, allowed_private: list[Path],
                  limit: int = 20_000) -> list[LinkFinding] | None: ...   # None: limit reached (caller refuses)
```

`folderguard.check` calls it for `SEARCH_TOOLS` after the start path is allowed: any `private` finding or `None` gives `blocked`; a non-private finding outside the folder gives `ask` with that target.

**S12 `UI/utils/tool-approval.ts`**

```ts
export const DEFAULT_TOOL_APPROVAL: ToolApproval = 'folder';
export function approvalPlan(mode: ToolApproval, leavesFolder: boolean, unfencedShell: boolean): ApprovalPlan;
// unfencedShell === true  -> 'normal' at every level, and the card offers no "always"
```

### 10.2 Brief notes for each builder

- Every HIGH slice: test first, run it RED, then code, then the planted break from 6.1 by file backup, then restore and GREEN. Report the numbers.
- No `Any`, no casts. Keep each file under 300 lines.
- Do not touch the approval flow's existing paths: the per-tool prompt, the outside card, connector and signed-in browser gates (`index.svelte.ts:1082-1240`) stay as they are; S7 and S12 only add a routing branch and one argument.
- The fence never falls back silently. If it cannot run, the shell asks (S12) or is refused; it is never run unfenced from the store.

**S13 as built** (PR #486; `UI/utils/fence-words.ts`, 53 lines; tests `tests/unit/fence-words.test.ts` 6, `tests/unit/shell-service.test.ts` +2, `tests/client/fence-card.svelte.test.ts` 3). Words only. The existing permission card asks "Let this command change files in <folder>?" for the shell (label plus the command, no path list, Reject has the focus); `shell.service.ts` returns the model text of section 7 with the first refused path when the output names one; the exec-shell block shows the one "Stopped by Margin's fence" line when a result carries that text; the settings help under "Approve tool calls" ends with the fenced line. Not wired: the "not fenced on this Mac" prompt and its settings line exist as words and tests only, because nothing in the app can say the fence is off until S12 (S7 has no availability signal: an unavailable fence is a 503 and the command is not run).

**S14 as built.** Docs only, so they match what is merged: the shell runs through `POST /api/shell/run` in a macOS sandbox that writes only in the chat folder, the opened folder, the always-allowed folders and the folders approved for that one call; reads are not fenced; llama-server is wrapped (S8); the Keychain stays open on purpose (C-259, accepted). Fixed in `docs/SECURITY.md` (the earlier-versions note, the scheduled-jobs line, the shell note, the search-tool note), `docs/SCHEDULED-JOBS.md`, `docs/UI-CHANGES.md`, the `folderguard.py` docstring and the `folder-scope.ts` header: no more "a warning, not a fence" or "the shell is not fenced". S12, S9 and S10 were worded as planned at that point; they are all merged now and the final docs pass (C-276) words them as built. Known gaps stated: an older chat whose folder differs starts in the opened folder (C-269). ("Stop does not stop a running command" was true then; S9 closed it.)

## 11. Found while reading (separate board lines, not in these slices)

- `POST /api/prefs` takes no page token (`STORE/server.py:564,926`): any local program can change settings, including `toolApproval`. Layers 1 and 2 close it for the model; other local programs still can. Suggest: require `x-margin-ui` like the other writing routes.
- `GET /api/ui-token`'s Origin and `Sec-Fetch-Site` check (`server.py:400-404`) stops browsers only; `curl` can send both headers. Same note: fine against web pages, not a fence against local programs.
- llama-server's `POST /tools` on `:8123` has no key: the store guard runs only in the page. Suggest starting llama-server with `--api-key` kept by the page, and checking whether a web page can reach `/tools` with a simple (no-preflight) request.
