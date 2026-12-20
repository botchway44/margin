# Close the private-file gaps in the app (C-444)

Risk: HIGH (privacy of `~/.margin`, which holds every chat). Planner: Opus, 2026-12-18. Read-only investigation of `origin/main` at `185ea056`, plus `origin/pr/agent-core-4-tool-layer` (`fab76205`) for the shared check copy and headless CLI resolver.

## 0. The finding, and one correction
The Opus review of builder B5 said: the page's typed check (`blockedPrivatePaths`) compares paths as text, so links, `link/..` and upper/lower-case spellings get past it; and the store's folder guard (which follows links) is skipped when no folder is open (`guardCall` returns early, `index.svelte.ts`).

The first half is right (section 1). The second needs correction: "no folder open" does NOT skip the store. `guardCall` gets its folder from `cwdFor`: the project folder, **else the chat's own work folder** from the store (`POST /api/chatfolder`, `chat_dirs.work(conv)`). So the store guard judges every server file call, even with no project folder (it blocks every link and case attack from the work folder).

The real hole is narrower: **the store not answering**.
- `cwdFor` gives nothing (store did not answer `/api/chatfolder`): `guardCall` returns "clear" at once; only the typed check stands.
- `checkToolCall` returns null (store down, 404, 5xx, or over 10 s): a write is refused (`unansweredWriteReason`); a read or search goes on, judged only by the typed check and ask-card scan. The folder is cached in the page, so a store that stops mid-chat leaves reads and searches judged by text alone. A 10 s timeout is also a way in (a search over a slow tree running the link scan, `link_scan.py`, 20,000 entries). Not shown that the model can make the store that slow on purpose: a fail-open shape, not a proved exploit.

## 1. Each gap, reproduced
Scratch tests outside the repo with a FAKE data folder: `folderguard.check` (Python) and `blockedPrivatePaths` (copied, run with `bun`), then a real `sandbox-exec` probe.

### 1a. The page's typed check (runs first for every server tool, `index.svelte.ts:1082`, `:589-609`)

Misses: `read_file` via a link to `chats.db`, a link to another workspace, a deep link, `link-dir/../.margin/chats.db`, `write_file link-dir/../.margin/prefs.json`, case variants (`~/.MARGIN`, `/USERS/u/.margin`), shell `cat "$HOME"/.margin/chats.db` (quote splits the token), `cd ~ && cat .margin/chats.db` (not a path word), `cat //Users/u/.margin/chats.db` (`//` dropped). It blocks the plain `~/.margin/...` and `~/.llama-ui-lab/...` controls. Why: `normalizePath`/`isInside` are text only (`folder-scope.ts`); the page cannot read the disk, so it can never follow a link (case could be folded).

### 1b. The store's folder guard (`store/src/chatstore/folderguard.py:165`, via `POST /api/folderguard/check`)

Blocks every link, `link/..` and case vector, in a project folder and in the chat work folder, and `grep_search .` over a tree holding a link into the data folder. Shell: `"$HOME"/...` and `cd ~ && ...` give "ask" (not blocked); `//<home>/.margin/...` is **allowed** (`//` dropped). `_resolve` uses `realpath`; `contained` follows links and asks the disk with `samestat`; searches get a link scan. For file tools the store guard is sound; the shell scan is a courtesy.

### 1c. The kernel layers (what stops it even when both checks above miss)

The fenced shell (`fence_profile.py`) denies read and write on the data folder and every alias, then allows back only this chat's private folders ("reads are not fenced" means reads OUTSIDE the data folder). The llama-server wrap (`llama_profile.py`, started by `run.sh`) refuses writes except temp, devices and named project folders (inside the data folder only `writable_regex`), and reads only of the store's own files (`prefs.json`, `server.env`, `chats.db*`, `schedule/ index/ cache/ trash/ migrations/ browser-downloads/`, every `job.json`). **Reads of other chats' folders, other workspaces' notes and `me/` are NOT refused by the wrap** (one llama-server serves every chat with a fixed profile). A real `sandbox-exec` probe (with positive control) refused `cat` for `.MARGIN/`, `.Margin/CHATS.DB`, a file link, a dir link, `//<T>/.margin/...` and `ldir/../.margin/...`: the kernel judges the real place (tested on this Mac's macOS only).

### 1d. What each attack reaches today, end to end

Store answers: all file-tool attacks blocked. Store does not answer: a file tool to `chats.db`/`prefs.json`/`schedule/`/`job.json` by link or case is missed by the typed check but **refused by the wrap** (if on); a file tool to ANOTHER chat's text or workspace notes, and a search over a tree with a link into the data folder, are missed and the wrap allows them: **leak**; a write is refused by `unansweredWriteReason` and the wrap (if `cwdFor` gave nothing, only the wrap); the shell runs only through the store, so no store means no shell. If the wrap is off (`run.sh`: no `sandbox-exec`, or profile not built), the first case leaks too.

## 2. Where the fix belongs
The page cannot touch the disk, so it cannot be the authority; the store already is. The model's file tools run in llama-server (`POST /tools`); the store is NOT in front: the page asks the store, then calls llama-server itself. Threat model: the model's tool calls are untrusted, the page's code is ours. "Cannot be bypassed from the page" means no tool call reaches llama-server without a store verdict.

**Headline fix: fail closed, and let the store name the folder.**
1. `guardCall` never returns "clear" for a judged tool (server file tools and `read_media`) without a store verdict. No folder: ask anyway with `folder` left out. No answer (null, 404, 5xx, timeout): refuse with a plain reason ("Margin's store could not be reached, so it could not check where this file really is. Nothing was read. Try again in a moment."), reads and searches too. Generalize `unansweredWriteReason` into `unansweredReason(tool)`.
2. `POST /api/folderguard/check` accepts a missing `folder`: the store uses `chat_dirs.work(conv)` itself.
3. Keep the typed check as an early extra and fold case in it for the data folder and aliases on macOS (one `toLowerCase` on both sides in the private check only, never in `outsidePaths`). Say in its header it is a first filter, not the authority.

Why not a proxy (store in front of `/tools`): a bigger change (streaming, `x-resp-type`, headers, every `executeToolRaw` caller) and still leaves a check-then-use gap. Fail-closed is a few dozen lines.

**What stays open (honest list):**
- **Check-then-use race.** The fenced shell may make links in the chat's own folder; a background command can swap a link between the store's check and llama-server's read. Only a kernel rule closes it; the wrap cannot hold per-chat rules. Real fix: run file tools per call under a per-chat profile like the shell (`fence_run.py`): slice S4 and an owner question.
- **Other `/tools` callers that skip `guardCall`** (`glob-search.ts`, `tools.svelte.ts`, `tools.service.ts`, `browser-pdf-text.service.ts`): started by the person, not the model. Out of scope; the builder lists them and checks none takes a model-written path.

## 3. What must always be blocked, and legitimate use
Always blocked, no card, no "allow": the data folder `~/.margin` and every alias (`~/.llama-ui-lab`), except the store's allowed list for THIS chat (`me/`, this chat's folder, its workspace notes: `private_allowed`; `jobguard` still refuses job state); a search starting above the data folder (home, `/`); `FolderAccess.allow` already refuses the data folder, a folder holding it, and home.

Must keep working: a project folder inside home (judged by real path; a search blocked only if a link in it leads into the data folder); a chat with no project folder (its work folder is in its allowed list; another chat's is not); opening home as the project (a search with no path from there is blocked; today's behaviour).

## 4. The shell: what a fence can honestly do
The fence is real for the data folder (kernel refusal incl. links and case). The path scan (page and store) sees only path words, not `cd ~ && cat .margin/x`, variables, scripts, `eval` or a program opening the file itself. Cheap honest scan improvements (fewer surprises, not more safety): treat a leading `//` before a non-slash name as `/`; drop quotes around `$HOME`, `${HOME}`, `~` before scanning; same change in both copies (`folder-scope.ts`, `folderguard.py`) with a shared vector file. Document in both headers and `docs/plans/shell-fence.md`: the scan is a warning, the fence is the kernel rule, reads OUTSIDE the data folder are not fenced.

## 5. Tests and slices
Deterministic, temp dirs only, a FAKE data folder, real links. Case attacks assert "blocked" only where the temp disk is case-insensitive (else skip with the reason). Attack list for every slice: link file, link dir, deep link, `link/..` read and write, `~/.MARGIN`, `.Margin`, upper-case parent, alias `~/.llama-ui-lab`, search over a tree holding a link, shell `//`, `"$HOME"/`, `cd ~ &&`, each with project folder open / no project folder / store not answering.

- **S1 store: folder optional (HIGH, 0.5 day):** missing `folder` means `chat_dirs.work(conv)`; bad one still 400. `test_folderguard_http.py`: a no-folder call blocks every vector in the chat work folder; a plain read is allowed.
- **S2 page: fail closed (HIGH, 1 day):** no early "clear"; ask with no folder; no answer refuses reads, searches and writes. Unit tests on a mocked `checkToolCall` (null, 404, timeout each refuse `read_file`, `grep_search`, `write_file`, `read_media`); mutation test (restore early return, RED).
- **S3 typed check: case and shell words (MEDIUM, 0.5 day):** fold case; `//` and quoted `$HOME` in both scans; shared vector file read by `folder-scope.test.ts` and `test_folderguard_vectors.py`.
- **S4 per-call file fence (HIGH, 3-5 days, owner decision):** file tools through a per-chat `sandbox-exec`; kernel tests like `test_llama_wrap_real.py` (link swap race cannot read another chat).

Order S1, S2 (needs S1's endpoint), S3; S4 only if the owner says yes (Q2). One builder at a time.

E2e after S2: `desktop/test/approval.mjs` (scripted model, real tool server) gets two steps: `read_file` on a link into the fake data folder (expect "private" refusal) and the same with the store stopped mid-run (expect "could not be reached" and llama-server's log line count does not grow). `confine.mjs` needs a real model and could not run on the throwaway stack; covered instead by `approval.mjs`, `test_folderguard*.py`, `test_link_scan.py` and the S2 unit tests, but should be run once on the owner's Mac before merge. Re-run `test_shell_fence_bypasses.py` and `test_llama_wrap_real.py` (kernel layers unchanged).

## 6. Open questions for the owner
1. **Refuse reads when the store does not answer** (a chat cannot read files while the store is down or over 10 s)? Recommended: yes; without the store the chat cannot save anyway.
2. **Build S4 (file tools under a per-chat kernel fence)?** The only fix for the link-swap race and other-chat reads if a check is ever missed. Recommended: yes, after S1-S3, as its own plan.
3. **Add other chats' folders to the wrap's read-deny?** Not per chat (fixed profile); denying all of `workspaces/*/chats/` would block a chat reading its own record. Recommended: no; do S4.
4. **Keep the 10 s guard timeout?** Recommended: keep; with S2 a timeout refuses instead of letting through.

Uncertain and not checked: whether llama-server's `grep_search` follows links during the walk; whether the kernel probe holds on older macOS.
