# Close the private-file gaps in the app (C-444)

Risk: HIGH (privacy of `~/.margin`, which holds every chat). Planner: Opus, 2026-12-18. Read-only investigation of `origin/main` at `185ea056`,
plus `origin/pr/agent-core-4-tool-layer` (`fab76205`) for the shared copy of the check and the headless CLI resolver.

## 0. The finding, and one correction to it

The Opus review of builder B5 said: the page's typed check (`blockedPrivatePaths`) compares paths as text, so links, `link/..` and other
upper/lower-case spellings get past it; and the store's folder guard (which follows links) is skipped when no folder is open, because
`guardCall` returns early (`ui/apps/chat/src/lib/stores/agentic/index.svelte.ts:1553`).

The first half is right (proved in section 1). The second half needs a correction. "No folder open" does NOT skip the store:

- `guardCall` gets its folder from `cwdFor` (`index.svelte.ts:658-665`): the folder the person opened, **else the chat's own work folder**,
  which the store hands out (`services/chat-folder.ts:18`, `POST /api/chatfolder`, `store/src/chatstore/server.py:854-868`, `chat_dirs.work(conv)`).
- So in normal use there is always a folder, and the store's guard judges every server file call, also in a chat with no project folder.
  The scratch test below shows the store guard blocking every link and case attack from the chat's work folder.

The real hole is narrower and is about **the store not answering**, not about the folder:

| When | What runs | Code |
|---|---|---|
| `cwdFor` gives nothing (the store did not answer `/api/chatfolder`, or the store has no `chat_dirs`) | `guardCall` returns "clear" at once. Not even the "a write needs the store" rule runs. Only the typed check (`blockedPrivate`, line 1082) stands. | `index.svelte.ts:1553` |
| `checkToolCall` returns null (store down, 404, 5xx, or slower than 10 s) | A write is refused (`unansweredWriteReason`). A read or a search goes on, judged only by the typed check and the ask-card scan. | `index.svelte.ts:1587-1602`, `services/folder-guard.ts:93,108-139` |

The second row is the one that matters: the folder is cached in the page (`chat-folder.ts:19-21`), so a store that stops answering mid-chat
leaves reads and searches judged by text alone. A 10 s timeout is also a way in: a search over a big or slow tree that makes the link scan
(`link_scan.py:35`, 20,000 entries) run long turns into "no answer", and the read goes to llama-server unjudged. I have not shown that the
model can make the store that slow on purpose; it is a fail-open shape, not a proved exploit.

## 1. Each gap, reproduced

Two scratch tests, outside the repo, with a FAKE live folder in a temp dir (never the real `~/.margin`): `folderguard.check` from the worktree
(Python, `python3 -I`), and `blockedPrivatePaths` from `folder-scope.ts` (copied, run with `bun`). Then a real `sandbox-exec` probe.

### 1a. The page's typed check (runs first for every server tool, `index.svelte.ts:1082`, `:589-609`)

Result, the same with a project folder open and with `folder: null`:

| Input (tool, path) | Typed check |
|---|---|
| `read_file link-file` (link to `chats.db`) | missed |
| `read_file link-dir/chats/c2/chat.md` (link to another workspace) | missed |
| `read_file sub/deep-link/chats.db` | missed |
| `read_file link-dir/../.margin/chats.db` | missed |
| `write_file link-dir/../.margin/prefs.json` | missed |
| `read_file ~/.MARGIN/chats.db`, `~/.Margin/chats.db`, `/Users/U/.margin/...`, `/USERS/u/.margin/...` | missed |
| `read_file ~/.margin/chats.db`, `~/.llama-ui-lab/chats.db` | blocked (control) |
| shell `cat "$HOME"/.margin/chats.db` | missed (the quote splits the token, `/.margin/chats.db` is read as a path at `/`) |
| shell `cd ~ && cat .margin/chats.db` | missed (`.margin/...` is not a path word, `folder-scope.ts:62`) |
| shell `cat //Users/u/.margin/chats.db` | missed (`//` tokens are dropped, `folder-scope.ts:68`) |
| shell `cat ~/.margin/chats.db` | blocked (control) |

Why: `normalizePath` and `isInside` are text only (`folder-scope.ts:33-59`); the file says so (`:11`). The page cannot read the disk, so it
can never follow a link. Case could be folded in the page, links cannot.

### 1b. The store's folder guard (`store/src/chatstore/folderguard.py:165`, via `POST /api/folderguard/check`)

| Input | Project folder open (links in it) | Chat work folder (links put in it) |
|---|---|---|
| link file, link dir, deep link, `link/..` read, `link/..` write | blocked | blocked |
| `~/.MARGIN/...`, `.../HOME/.margin/...`, `~/.Margin/...`, `~/.llama-ui-lab/...` | blocked | blocked |
| `grep_search .` over a tree holding a link into the data folder | blocked | blocked |
| shell `cat "$HOME"/.margin/chats.db` | ask (not blocked) | ask |
| shell `cd ~ && cat .margin/chats.db` | ask (only `~` is seen) | ask |
| shell `cat //<home>/.margin/chats.db` | **allow** (`//` dropped, `folderguard.py:157`) | **allow** |

`_resolve` does `realpath` (`:94-102`); `contained` follows links and asks the disk with `samestat` for other spellings (`link_scan.py:56-75`);
searches get a link scan (`:211-222`). For file tools the store guard is sound. The shell scan is a courtesy and the file says so (`:18-20`).

### 1c. The kernel layers (what stops it even when both checks above miss)

- **The fenced shell** (`fence_profile.py:8`, `:166`): `deny file-read*` and `deny file-write*` on the data folder and every alias, then only
  this chat's private folders allowed back. "Reads are not fenced" in the docs means reads OUTSIDE the data folder.
- **The llama-server wrap** (`llama_profile.py:138-149`, started by `run.sh:270-326`): writes are refused everywhere except temp, devices and the
  named project folders, and inside the data folder only the `writable_regex` names (`:65-75`). Reads are refused only for the store's own
  files: `prefs.json`, `server.env`, `chats.db*` (`:63`), `schedule/ index/ cache/ trash/ migrations/ browser-downloads/` (`:62`) and every
  `job.json` (`:114-117`). **Reads of other chats' folders, other workspaces' notes and `me/` are NOT refused by the wrap**: one llama-server
  serves every chat, and its profile is fixed at start, so it cannot know which chat is calling.
- Real `sandbox-exec` probe (temp dir, profile `(deny file-read* (subpath "<T>/.margin"))`, positive control: the same `cat` without the deny
  prints the secret): `cat` was refused for `.MARGIN/`, `.Margin/CHATS.DB`, a file link, a dir link, `//<T>/.margin/...` and `ldir/../.margin/...`.
  So the kernel judges the real place, whatever the spelling. (Tested on this Mac's macOS; not on older versions.)

### 1d. What each attack reaches today, end to end

| Attack | Store answers (normal) | Store does not answer |
|---|---|---|
| file tool to `chats.db`, `prefs.json`, `schedule/`, `job.json` by link or case | store blocks | typed check misses; **llama-server wrap refuses the read** (if the wrap is on) |
| file tool to ANOTHER chat's text or another workspace's notes by link or case | store blocks | typed check misses, wrap allows: **leak** |
| write through `link/..` into the data folder | store blocks | write refused by `unansweredWriteReason`; wrap refuses too. If `cwdFor` gave nothing, only the wrap stands |
| search over a tree with a link into the data folder | store blocks | typed check misses, wrap allows reads of other chats: **leak** |
| shell, any spelling | fence refuses (kernel) | the shell runs only through the store (`index.svelte.ts:693-730`): no store, no shell |

If the wrap is off (`run.sh:277`: no `sandbox-exec`, or the profile could not be built), the first row is a leak too.

## 2. Where the fix belongs

The page cannot touch the disk, so the page cannot be the authority. The store already is (it resolves real path, case and links). The model's
file tools run in llama-server (`POST /tools`, `services/tools.service.ts:25-48`, `API_TOOLS` in `constants/api-endpoints.constants.ts:28`);
the store does NOT sit in front of them: the page asks the store, then calls llama-server itself. Threat model: the model's tool calls are
untrusted, the page's code is ours. So "cannot be bypassed from the page" means: no tool call the model makes reaches llama-server without a
store verdict.

**Headline fix (cheapest that closes it): fail closed, and let the store name the folder.**

1. `guardCall` never returns "clear" for a judged tool (server file tools and `read_media`) without a store verdict. No folder: ask the store
   anyway, with `folder` left out. No answer (null, 404, 5xx, timeout): refuse the call with a plain reason ("Margin's store could not be reached,
   so it could not check where this file really is. Nothing was read. Try again in a moment."), for reads and searches too, not only writes.
   Generalize `unansweredWriteReason` into one `unansweredReason(tool)`.
2. `POST /api/folderguard/check` accepts a missing `folder`: the store uses `chat_dirs.work(conv)` itself (it already makes it in `_chat_folder`).
   The store is then the one that says where the chat works, not the page's cache.
3. Keep the typed check as an early extra (it costs nothing and catches the plain spellings when the store is slow), and fold case in it for
   the data folder and its aliases on macOS (one `toLowerCase` on both sides in the private check only; never in `outsidePaths`, which only
   decides whether to show a card). Say in its header that it is a first filter, not the authority.

Why this and not a proxy: putting the store in front of `/tools` (store calls llama-server) is a bigger change (streaming, `x-resp-type`,
headers, every `executeToolRaw` caller) and still leaves a check-then-use gap, because the store would check a path and llama-server would open
it a moment later. Fail-closed is a few dozen lines and leaves no path where a missing answer means yes.

**What stays open after it (honest list):**

- **Check-then-use race.** The fenced shell may make links in the chat's own folder (making a link does not read its target). A background
  command can swap a link between the store's check and llama-server's read. Only a kernel rule closes that, and the llama-server wrap cannot
  hold per-chat rules. The real fix is to run file tools per call under a per-chat profile, the way the shell already runs (`fence_run.py`).
  That is slice 4 and an owner question.
- **Other `/tools` callers that skip `guardCall`:** `utils/glob-search.ts:60`, `stores/tools.svelte.ts:776`, `services/tools.service.ts:98`,
  `services/browser-pdf-text.service.ts:38`. They are started by the person (file picker, attached notes), not by the model. Out of scope here;
  the builder lists them in the PR and checks that none takes a model-written path.

## 3. What must always be blocked, and legitimate use

Always blocked, whatever folder is open and whatever the settings say (no card, no "allow"):

- The data folder `~/.margin` and every alias of it (`~/.llama-ui-lab`, which is a link to it), except the store's own allowed list for THIS chat
  (`me/`, this chat's folder, its workspace's notes: `private_allowed`, `server.py:234`). Inside that list, `jobguard` still refuses job state.
- A search that starts above the data folder (home, `/`): it would walk into it (`folderguard.py:193`).
- `FolderAccess.allow` already refuses the data folder, a folder holding it, and home (`folderguard.py:263-268`); keep it.

Legitimate use that must keep working, and does with the fix:

- A project folder inside home (`~/code/app`): the store judges by the real path, so it is allowed; a search of it is blocked only if a link
  in it leads into the data folder (reason shown: "a link inside that folder leads into Margin's private data").
- A chat with no project folder: its work folder is under the data folder (`workspaces/<ws>/chats/<id>/work`). It is in this chat's allowed
  list, so it is allowed. Another chat's work folder is not.
- Opening the home folder itself as the project: allowed, but a search with no path from there is blocked (it holds `.margin`). That is today's
  behaviour; keep it.

## 4. The shell: what a fence can honestly do

- The fence is real for the data folder: kernel-level read and write refusal, links and case included (section 1c probe). This is the protection.
- The path scan (page and store) can only see path words. It cannot see `cd ~ && cat .margin/x`, variables, scripts, `eval`, or a program
  that opens the file itself. Pretending otherwise is worse than saying so.
- Cheap honest improvements to the SCAN (it decides the ask card, so a better scan means fewer surprises, not more safety): treat a leading
  `//` before a non-slash name as `/` (a web address has `:` before `//`, which is not a boundary character, so it is not caught); drop quotes
  around `$HOME`, `${HOME}` and `~` before scanning so `"$HOME"/.margin` is read as one path. Same change in both copies (`folder-scope.ts:62-69`
  and `folderguard.py:50,156-157`) with a shared vector file so they cannot drift.
- Document, in `folder-scope.ts` and `folderguard.py` headers and `docs/plans/shell-fence.md`: the scan is a warning; the fence is the kernel
  rule; reads OUTSIDE the data folder are not fenced (the shell can read `~/Documents`).

## 5. Tests and slices

All tests deterministic, temp dirs only, a FAKE data folder, real links made with `os.symlink` / `fs.symlinkSync`. Case attacks only assert
"blocked" where the temp disk is case-insensitive (detect it: make `a`, stat `A`); otherwise skip with the reason printed.

Attack list (used by every slice): link file, link dir, deep link, `link/..` read, `link/..` write, `~/.MARGIN`, `.Margin`, `/HOME/...` style
upper-case parent, alias `~/.llama-ui-lab`, search over a tree holding a link, shell `//`, shell `"$HOME"/`, shell `cd ~ &&`, and each of
them with: a project folder open / no project folder / the store not answering.

| Slice | Risk | What | Test definition of done | Effort |
|---|---|---|---|---|
| S1 store: folder optional | HIGH | `_folder_guard` check: missing `folder` means `chat_dirs.work(conv)`; still 400 for a bad one | `test_folderguard_http.py`: no-folder call blocks every link and case vector from the attack list, inside the chat's work folder; a plain read in it is allowed | 0.5 day |
| S2 page: fail closed | HIGH | `guardCall`: no early "clear" for judged tools; ask the store with no folder; no answer refuses reads, searches and writes | unit tests on a mocked `checkToolCall`: null, 404, timeout each refuse `read_file`, `grep_search`, `write_file`, `read_media`; folder undefined still calls the store; an "allow" answer runs the tool. Mutation test (rule 17): restore the early return, see RED | 1 day |
| S3 typed check: case and shell words | MEDIUM | fold case in `blockedPrivatePaths` for the data folder and aliases; `//` and quoted `$HOME` in both scans; shared vector file | `folder-scope.test.ts` (and the agent-core copy if PR 4 merged first) plus `test_folderguard_vectors.py` read the same vectors; links still listed as "store only" | 0.5 day |
| S4 per-call file fence (owner decision) | HIGH | run server file tools through a per-chat `sandbox-exec` like the shell | kernel tests in the style of `test_llama_wrap_real.py`: link swap race cannot read another chat | 3-5 days |

Order: S1, then S2 (S2 needs S1's endpoint), then S3. S4 only if the owner says yes (Q2). One builder at a time (HIGH).

E2e to re-run after S2:
- `desktop/test/approval.mjs` (scripted model, real tool server: `helpers/stack-scripted.mjs`): runs here. Add two steps: the scripted model
  asks `read_file` on a link in the project into the fake data folder (expect the "private" refusal row), and the same with the store stopped
  mid-run (expect the "could not be reached" refusal, and llama-server never asked: check its log line count does not grow).
- `desktop/test/confine.mjs` needs a real model and could not run on the throwaway stack. What covers it instead: `approval.mjs` (same card
  and refusal path, scripted model), `test_folderguard*.py` and `test_link_scan.py` (verdicts), the S2 unit tests (the page's branch). It
  should still be run once on the owner's Mac with a model before merge, by the owner or with his say-so.
- Re-run `store/tests/sandbox/test_shell_fence_bypasses.py` and `test_llama_wrap_real.py` (kernel layers unchanged, proves nothing regressed).

## 6. Open questions for the owner

1. **Refuse reads when the store does not answer?** It means a chat cannot read files while the store is down or slow (over 10 s).
   Recommended: yes. Without the store the chat cannot save anyway, and a silent "yes" on a timeout is the hole.
2. **Build S4 (file tools under a per-chat kernel fence)?** It is the only fix for the link-swap race and for other-chat reads if a check is
   ever missed again. Recommended: yes, but after S1-S3, as its own plan.
3. **Add other chats' folders to the llama-server wrap's read-deny?** Not possible per chat (one server, fixed profile). It could deny all of
   `workspaces/*/chats/` and `chats/` except work folders, which would also block a chat reading its own record. Recommended: no; do S4.
4. **Keep the 10 s guard timeout?** Recommended: keep it, but with S2 a timeout refuses instead of letting through, so a slow store shows
   as a visible refusal, not a leak.

Uncertain and not checked: whether llama-server's `grep_search` follows links during the walk (if it does not, the search rows above leak
less); whether the kernel probe result holds on macOS versions older than this Mac's.
