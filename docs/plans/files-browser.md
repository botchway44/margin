# Plan: a real file browser in the Files tab, with Show in Finder (C-421, issue #855)

Owner, 2026-12-16, on a screenshot of the Files tab (a flat "This chat" list, newest first, capped at 60, filled by the model's own `pip install`: `work/pylibs/python_pptx-1.0.2.dist-info/RECORD`, `__pycache__/*.pyc` ...):
- "why does the files here show you all files but not the file browser for you to browse folders and stuff instead of listing all?"
- "I need the ability to be able to open file in finder please"

He agreed this shape:
- a browser that starts at this chat's `work/` folder, folders first and then files;
- clicking a folder goes into it, and a path bar takes you back up, as in Finder;
- noise is hidden by default, with a Show hidden switch;
- a Recent view (newest first) stays as the second view of the same tab;
- the project group (#828) and All files stay;
- every file row and the open file get Show in Finder, and a folder row and the path bar get one too.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## Today (`main`, a156f75c)
- **Store: one route lists a chat's files.** `GET /api/artifacts?chat=<id>` (`STORE/server.py:488-489` calls `chat_artifacts.answer`, `STORE/chat_artifacts.py:97-114`) returns `{files, project}`.
  - `files` is `chat_rows` (`:52-56`), which calls `artifacts.listing(root, top_ok)`, which calls `artifacts.scan` (`STORE/artifacts.py:100-133`): an `os.walk` that is newest first, capped at `MAX_FILES = 60`, at most `MAX_SCAN = 2000` files looked at, `MAX_DEPTH = 4`, hidden names skipped, links and hard links skipped.
  - **Trap:** `pylibs` alone can use up the 2000-file scan budget before the walk reaches the real files. The cap is counted BEFORE any filter, so noise has to be pruned in `dirs[:]`, not filtered afterwards.
  - The project group is `project_rows` (`:59-73`), with the same scan per chat (at most 40 chats).
- **Store: opening a file has its own fence.** `GET /api/artifacts/file?path=@chat/<id>/<rel>` (`server.py:307-319` calls `chat_artifacts.open_file`, `:76-94`):
  - `versions.parts_of` (`STORE/versions.py:89-105`) refuses an empty, `.` or `..` piece, control characters, more than 1024 characters, more than 32 pieces, more than 255 bytes in one piece, and the history folder (case-folded);
  - no piece may start with `.`;
  - `top_ok(parts[0])` (`chat_artifacts.py:39-41`, which calls `files_page._top_ok`, `STORE/files_page.py:36-38`) compares case-folded NFD names (`jobguard._fold`) with `chatdirs.OWN_NAMES` (`STORE/chatdirs.py:31`) and `pins.*`;
  - then `artifacts.read_nofollow` (`artifacts.py:59-84`) opens the path piece by piece with `O_NOFOLLOW` and `dir_fd`, and checks the OPEN file with `fstat` (a plain file, one link, a size cap).
- **Store: the chat folder.** `chat_artifacts.folder` calls `files_page._chat_folder` (`:27-33`): the chat's folder only when it is a real folder, never a link. `ChatDirs.chat` (`chatdirs.py:207`) knows that a run chat's folder lives under `jobs/<job>/runs/<run>/`, so only the store can turn a chat id into a folder.
- **Nothing to reuse for listing one folder.** `files_page._walk` (`:41-61`) is a recursive, path-based `scandir` for the Memory page. It follows no links, but it opens by path, not by fd, so it is the weaker fence. The new listing reuses `parts_of`, `top_ok`, `_fold`, `HISTORY`, `SOURCES_FILE` and the `read_nofollow` way of opening; it does not reuse `_walk`.
- **UI.**
  - `UI/components/app/side-panel/FilesList.svelte` (56 lines) shows This chat, Project and the All files toggle (`:52`).
  - `FilesRow.svelte` (31 lines) opens `fileItem(file.path)` as a tab.
  - `UI/utils/panel-home.svelte.ts` (69 lines) keeps `chatId`, `mine` and `showAll`, guards reads with a `reads` counter (`:29-47`), and polls every 15 s (`:56-62`).
  - `UI/services/chat-files.service.ts` (106 lines) narrows rows without casts.
  - `PanelContent.svelte:28-34` finds an open file tab's row in `home.mine` / `home.snap`, and shows "not in the folder any more" when it is absent.
  - `FileViewer.svelte:101-108` is the open file's header.
- **Desktop.**
  - Every chat-page IPC handler is gated by `fromChat(event)` (`desktop/main.js:689`, which calls `lock-down.js:43`: only the chat window's main frame).
  - `preload.js:18-60` exposes `window.desktop`.
  - The store's desktop-only pairing token is `x-bridge-token` (`server.py:345-356` `_caller`; `main.js:832` `signedInBridge?.token()`).
  - `shell` is already imported in main (`main.js:223`).

## Decisions
1. **Two views in one tab: Folders (the default) and Recent.**
   - A two-button segmented switch sits at the top of the Files view: Folders | Recent. It is one control and needs one decision.
   - Which view was used last is kept app-wide in the `Margin.filesView` local key. It is not kept per chat.
   - All files stays as today's link at the bottom. It shows the whole sandbox as a flat list (a different route, `artifacts.listing(sandbox.work)`), now with the same noise filter.
2. **Where Folders starts.** It starts at the chat's `work/` folder; the path bar's first piece reads "This chat".
   - Older chats keep files at the top of their own folder (allowed by `top_ok`).
   - When such files exist, the `work` answer carries `older: true`, and the root shows one last row, "Earlier files": a folder that lists the chat folder's top (path `""`), filtered by `top_ok` and without `work`.
   - A chat that has made nothing shows: "No files in this chat yet. What I make or download here shows up here."
3. **Noise is filtered on the server, behind a flag.** `hidden=1` shows it. These are noise, matched on case-folded names:
   - folders named `__pycache__`, `pylibs`, `node_modules` and `*.dist-info` / `*.egg-info`;
   - files named `*.pyc`.
   - `pylibs` is hidden COMPLETELY by default, not collapsed: it is the model's own install folder, and a collapsed row would still put it in the way.
   - The answer counts what it hid here (`hiddenCount`), so the switch can read "Show hidden (3)" and nobody wonders where a folder went.
   - Dotfiles, `.versions`/history, `.sources.jsonl` and the app's own names are NEVER shown, not even with the switch, because opening refuses them (rows that cannot open would be stubs).
   - The same filter prunes `dirs[:]` inside `scan` (a new `skip` parameter), so Recent, the project group and All files all lose the pip flood. That also fixes the scan budget being used up by noise.
   - The switch is off for every chat that comes on screen, like `showAll`.
4. **The project group stays a flat, newest-first list, in Recent only.** Browsing another chat's folders needs a chat picker first, which would be a second decision on the same screen (rule 22). The group answers "what did the project make lately", which is a recent question. The Folders root shows one line instead: "Files from <project>'s other chats are under Recent."
5. **Folder state.**
   - The current folder is kept per chat in the existing `Margin.panelByChat` record, in the Files view tab's `SavedTab.path` (null means `work`). That field is used only by file tabs today. `parsePanels` accepts it for `view: 'files'` after the same piece checks done client-side (no `..`, no leading `/`, at most 1024 characters), so it survives a restart.
   - A remembered folder that has gone (the route answers 404 "no such folder") is replaced by its nearest parent that exists, with one line: "That folder is gone, so this is the one above it."
   - Open-file tab ids stay `@chat/<id>/<rel>`, unchanged.
6. **Show in Finder only REVEALS: `shell.showItemInFolder` for files and folders alike, never `shell.openPath`.**
   - `openPath` on a file runs it with its default app, and on a folder named `x.app` it launches that folder as an app. The model can make both.
   - The path bar's "Show folder in Finder" reveals the current folder, selected in its parent's Finder window.
   - The plain-browser build has no bridge, so the buttons are not drawn there (`window.desktop?.files` is absent).

## Slice 1: the store's folder route and the noise filter (one Sonnet builder; Opus review)
- **New `STORE/chat_dir.py`** (about 180 lines, split at 300). It handles `GET /api/artifacts/dir?chat=<id>&path=<rel>&hidden=0|1`, and for that it:
  - checks the id with `check_id` (a bad id is a 400) and takes the root from `chat_artifacts.folder`. No folder gives `{entries: [], path, more: 0}`.
  - takes `path`: `""` (the chat folder's top) or `parts_of(path)`, then refuses any piece that starts with `.` and requires `chat_artifacts.top_ok(parts[0])`. All of it is the same code `open_file` runs; a shared `checked_parts(rel) -> list[str]` moves into `chat_artifacts.py` and both call it. A refusal is a 400 "that is not a folder of this chat"; never a 500.
  - opens the folder piece by piece: `os.open(root, O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)`, then `dir_fd` for each piece, so a link anywhere, a linked folder included, gives ELOOP or ENOTDIR and then 404 "no such folder". It then lists `os.scandir(fd)` (fd scandir works on macOS and Linux) and closes every fd in `finally`.
  - turns each entry into a row with `entry.stat(follow_symlinks=False)`, which takes the stat from the open folder's fd:
    - links and anything that is neither a folder nor a regular file are skipped;
    - a file with more than one hard link is skipped;
    - at the top (`path == ""`), names that fail `top_ok` are skipped, and so is `work` (it has its own root);
    - dotfiles, `_fold(name) == HISTORY` and `SOURCES_FILE` are skipped;
    - a name holding a control character or a lone surrogate (`os.fsdecode` failure) is skipped;
    - noise is skipped unless `hidden=1`, and counted.
  - answers `{chat, path, entries: [{name, kind: 'dir'|'file', type, size, modified, rel, open}], more, hiddenCount, older?}`:
    - `type` comes from `artifacts.kind_of`, and `open` is `encode(conv, rel)`;
    - folders come first, then case-folded names (Finder's order);
    - at most `MAX_ENTRIES = 500` rows, and `more` counts the rest, counting stopping at 10,000 entries;
    - there is no item count per folder: a `scandir` per child row would cost 500 extra opens;
    - there is no preview (Recent keeps previews).
- **`STORE/artifacts.py`.** `scan` and `listing` take `skip: Callable[[str], bool] | None`, which is applied to `dirs[:]` (prune) and to file names. The noise rules sit in `STORE/file_noise.py` (`is_noise(name, is_dir)`, about 30 lines) so the listing and the scan share one definition.
- **`STORE/chat_artifacts.py`.** `answer` reads `hidden` and passes `skip`; `chat_rows` and `project_rows` filter by default.
- **`STORE/server.py`.**
  - Add the `dir` route next to `:488`, and add `hidden` to the sandbox branch (`:490-493`).
  - Update the route table in the module's docstring (`:41`).
  - `server.py` is 1888 lines already; that count must not grow by more than the route lines (G20). The handler logic lives in `chat_dir.answer`.
- **Tests: `store/tests/workspace/test_chat_dir.py`**, real routes over throwaway folders, in the style of `test_chat_artifacts.py`.
  - The root, a subfolder, and folders-first order.
  - These are refused with a 400 or 404 and never a 500: `..`, `a/../b`, `/etc`, `%00`, `work/./x`, an 1100-character path, 33 pieces, a 256-byte piece, `.versions`, `.history` and `HISTORY` in mixed case, `Rules.MD`, `CHAT.md` and a decomposed NFD `notebook` at the top, `pins.x`, `jobs`, `episodes`.
  - A symlinked folder inside `work/`, a symlink to `/` at the top, a symlinked `work` itself, and a symlinked chat folder are each refused or skipped.
  - A hard-linked file is skipped. A unicode name (NFC and NFD) lists, round-trips through `open` and opens with `/api/artifacts/file`.
  - 600 entries give 500 rows with `more == 100`.
  - Noise is hidden and counted, and `hidden=1` shows it but never dotfiles or own names.
  - `older` is set only when top-level files exist.
  - A folder that is swapped for a link between two calls is refused on the second call.
  - Recent: with 2500 `pylibs` files and 3 real files, the default answer has the 3 real files. This is the scan-budget regression.
  - The sandbox list honours `hidden`.
- **Mutation checks (rule 17, by file backup).** Each plant must turn the tests red:
  1. drop `O_NOFOLLOW` on the piece walk;
  2. drop the `top_ok` check at the top;
  3. replace `_fold` with `str.lower`;
  4. filter noise after the scan instead of pruning;
  5. drop the `st_nlink` check.

## Slice 2: the browser in the Files tab (one Sonnet builder; after slice 1)
- **`UI/services/chat-dir.service.ts`** (about 90 lines). `loadChatDir(chat, path, hidden)` returns `ChatDir | 'gone' | null`, narrowed the same way as `chat-files.service.ts` (no `any`, `unknown` or `as`). A 404 gives `'gone'`; any other failure gives `null`.
- **`UI/utils/files-browser.svelte.ts`** (about 140 lines) holds the state: `chat`, `path`, `hidden`, `view`, `dir`, `failed` and `gone`.
  - It captures the chat ONCE per read and keeps a sequence number, as `panel-home` does (`:29-47`). An answer for another chat, another path or an older read is dropped.
  - `setChat` resets `hidden` and restores the folder from the panel record.
  - `go(path)`, `up()` and `toggleHidden()` are its actions.
  - `PanelHome.load` (the 15 s poll) also reloads the current folder, quietly: rows that are already shown stay while it reads.
- **Components** (each under 150 lines):
  - `FilesBrowser.svelte`: the path bar, the list, and the empty, loading, error and gone states.
  - `FilesPathBar.svelte`:
    - `<nav aria-label="Folder path"><ol>`, with the current piece marked `aria-current="location"`;
    - below 1024 px it shows an Up button plus the current folder's name;
    - its targets are 44 px below 1024.
  - `FilesDirRow.svelte`: a folder row, with a folder icon and a chevron.
  - `FilesRow.svelte` stays the file row.
  - `FilesList.svelte` becomes the Folders | Recent switch, the Show hidden switch (`role="switch"`) and the All files link. Recent is today's This chat list plus the project group, unchanged except for the filter.
- **States.**
  - Loading: `SkeletonRows`.
  - Error: `Loadable` with Retry, as today.
  - An empty folder: "This folder is empty."
  - An empty folder whose noise is all hidden: "Only hidden files here. Show hidden to see them."
  - More than 500: a last line, "And 120 more. Open the folder in Finder to see them all." Until slice 3 lands, the line has no Finder words: no stub.
- **Keyboard.**
  - The list is `role="list"` with a roving tabindex. Up/Down move, Home/End jump, and Enter opens a folder or a file.
  - Backspace and Cmd+Up go to the parent, as in Finder.
  - After going in or up, focus lands on the first row, or on the folder you came from.
  - It is a list, not a `tree`: folders do not expand in place (the owner's no-inline-expanding rule).
- **`UI/stores/panel-by-chat.ts`.** `parsePanels` keeps and checks `path` on the `files` view tab, and tests cover damaged input. The `Margin.filesView` key is read once.
- **Tests.**
  - Vitest:
    - the service narrowing, with hostile JSON;
    - the browser state: a stale chat answer dropped, an older read dropped, gone leading to the parent, `setChat` resetting `hidden`;
    - parsePanels with a folder path, `..`, and a 2000-character path.
  - E2e: `desktop/test/files-browser.mjs` runs real Electron with a scripted model (`helpers/stack-scripted.mjs`). The model writes `work/report.md`, `work/charts/a.png` and a pip-like `work/pylibs/x.dist-info/RECORD` plus `__pycache__/m.pyc`. It asserts STATE at 1440, 1024 and 768 (390 has no panel: a stated skip, plus the no-overflow check):
    - the root rows are exactly `charts/` then `report.md`, and `pylibs` is absent;
    - Show hidden adds `pylibs/` and reads "(2)";
    - going into `charts` puts `charts` in the path bar and opens `a.png` as the tab `@chat/<id>/work/charts/a.png`;
    - Up returns to the root;
    - Recent lists the real files newest first, with no `.pyc`;
    - switching to another chat shows that chat's root, and coming back restores `charts`;
    - after a relaunch the folder is still `charts`;
    - deleting `charts` on disk brings the gone line and the root on the next poll;
    - at 768 the targets are at least 44 px, and at every width `scrollWidth <= clientWidth`.

## Slice 3: Show in Finder (one Sonnet builder; Opus security review; after slice 2)
- **The store: `POST /api/artifacts/reveal {chat, path}`** in `chat_dir.py`. It ANSWERS ONLY the desktop pairing token: `_caller()[1]` must be true, and the page token alone gets a 403. So no web page, browser tab or model can turn a name into a machine path.
  - It runs the same `checked_parts` and the same `O_NOFOLLOW` piece walk.
  - It `fstat`s the last open fd: a regular file with one link, or a folder.
  - It returns `{path: <realpath of the chat folder joined with the parts>, kind}`. A missing entry is a 404 "that file is not there any more".
- **`desktop/reveal.js`** (about 80 lines; `createReveal({ fetch, storeUrl, token, shell, dataDir, fs })`, so it can be tested with `node --test`). It:
  - checks the arguments: `chat` matches the store's `SAFE_ID` pattern, and `path` is a string of at most 1024 characters with no NUL;
  - POSTs with `x-bridge-token`;
  - RE-CHECKS the answer: an absolute path; `fs.realpathSync(p) === p`, so there is no link anywhere; inside `fs.realpathSync(dataDir)`; `lstat` neither a link nor missing;
  - only then calls `shell.showItemInFolder(p)`;
  - returns `{ok: true}` or `{ok: false, error}`. The words are plain ("That file is not there any more."), and the error never holds the path.
  - It calls `shell.showItemInFolder` THROUGH the `shell` object, never a destructured copy, so the e2e can replace it.
- **`desktop/main.js`.** It gets one line: `ipcMain.handle('desktop:reveal', (event, args) => (fromChat(event) ? reveal(args) : { ok: false, error: 'not allowed' }))`. The agent browser's pages, overlays and frames are refused by `fromChat`.
- **`desktop/preload.js`.** It gets `files: { reveal: (chat, path) => ipcRenderer.invoke('desktop:reveal', { chat, path }) }` in the main-frame bridge only. The page sends the chat ID plus the RELATIVE path, never an absolute path.
- **UI.** `UI/services/reveal.service.ts` holds `canReveal()` and `reveal(openPath)`, which splits `@chat/<id>/<rel>` with the same rule as `chat_artifacts.split`. A sandbox path (All files) is not revealable in this slice, so it gets no button. Buttons:
  - a file row: a trailing icon button, "Show in Finder" (with a tooltip and `aria-label`), shown on hover and focus at 1024 and up, and always at 44 px below that;
  - a folder row: the same button;
  - the path bar: "Show folder in Finder";
  - `FileViewer`'s header: a "Show in Finder" button beside Mark up;
  - the "And N more" line gains its Finder words.
  - A failure shows one line under the header: "That file is not there any more." The row list refreshes.
- **Tests.**
  - `desktop/test/reveal.test.js` (node --test): a link inside the chat folder, a path outside `dataDir`, a store answer that is a relative path or `/etc/passwd`, a missing file, a bad chat id, a NUL, and a 403 from the store. It asserts `showItemInFolder` is never called on any of them.
  - Store: reveal without the pairing token gives a 403, with only the page token a 403, and the hostile paths from slice 1 give a 400 or 404.
  - E2e: `files-browser.mjs` gains a reveal block. `app.evaluate(({ shell }) => { global.__revealed = []; shell.showItemInFolder = (p) => global.__revealed.push(p); })`. Clicking Show in Finder on `report.md`, on the `charts/` row, in the path bar and in the open viewer records 4 paths, each ending in the chat's `work/...` and each inside the test data folder. Deleting the file and clicking again shows the line and records nothing. A `fetch` from the page to `/api/artifacts/reveal` gets a 403.
  - Mutation checks:
    1. drop `fromChat`;
    2. drop the realpath re-check;
    3. drop the token check on the route.

## Fences
- Change only the files named above, plus `docs/UI-CHANGES.md`, the Files part of `docs/HOME-AND-TASKS.md` and `docs/SECURITY.md` (the reveal route).
- Do not touch board files (`UI/components/app/board/`, `STORE/board*`) or `pick_layer.js`.
- C-420 (the removal card) and C-418 (the browser choice) are running at the same time in other files: rebase on `main` before pushing, and do not reformat shared files.
- No new model tool: the model cannot browse or reveal. The store stays read-only here: nothing is made, moved or repaired by looking.
- Every file stays under 300 lines, no `any`, `unknown` or `as`, and `server.py` does not grow beyond the route lines.

## Known traps (from the #828 reviews)
- **Dotted names.** `report.v2.md` and `x.tar.gz` are files, not hidden ones: only a LEADING `.` hides. `*.dist-info` is noise only for folders.
- **Links inside the folder.** Skip a link at list time AND refuse one at open time; the time between the two is real.
- **Private names in other cases and forms.** `Rules.md`, `RULES.MD` and NFD forms must all fold to the private set; use `_fold`, never `.lower()`.
- **Listing races.** Open once with `O_NOFOLLOW`, list from the fd, and stat with `follow_symlinks=False`. Never check a path and open it later.
- **Previews.** The folder route reads no file content. Recent keeps today's previews, read only for the rows it shows.
- **The 500 cap.** Count past it, with a bound, so "N more" is honest. Never send 5000 rows to Svelte.
- **The scan budget.** Prune noise before counting (slice 1's regression test).
- **All files** is a different route and a different root, the sandbox. Never send a sandbox path to `chat_dir` or to reveal.
- **`showItemInFolder` versus `openPath`.** See decision 6. `openPath` is never used on a model-made path.

## Risk, order, definition of done
- **Risk: MEDIUM overall.** Slices 1 and 3 are HIGH-ish (a path fence, a new IPC, a desktop-token route): Sonnet builds them, and Opus reviews the fence, the token check and the main-process re-check before merge. Slice 2 is MEDIUM.
- **Order: 1, then 2, then 3**, one builder at a time.
- **Done when:**
  - every slice's unit tests and mutation checks are red then green;
  - `files-browser.mjs` passes green at 1440, 1024 and 768 (with the stated skip at 390) against a production build;
  - these specs are still green: `browser-downloads-files.mjs`, `panel-tabs.mjs`, `per-chat-panel*.mjs`, and the existing Files specs from #828;
  - the docs are updated in the same PR as the slice that changes them.
