# Desktop app (Electron): work on a folder or codebase

The Electron app, how to open a project folder, and its limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Open the app

    ./desktop.sh                      # open the app
    ./desktop.sh ~/Documents/Github/some-project

The app is a window around the same chat app and runs no model itself.

- On open it starts what is missing: both parts, `run.sh` (stopped when you quit); only the store, `ONLY=store ./run.sh`; only the model, `ONLY=model ./run.sh`. If something answers on a part's port (any HTTP answer, even 503 "loading") it is running: the app never restarts it or starts a second copy. If you already started `run.sh`, the app just connects.
- It keeps watching. A part dead for 3 checks in a row (3 seconds apart) is started again, at most 3 times in 10 minutes, then it says "keeps stopping" with the log path and stops trying. A part you stopped from Home > Systems stays stopped, and nothing restarts while the control panel is acting or the app is quitting.
- Code: `desktop/store-keeper.js` (the rule), `desktop/services/controller.js`. Test: `node test/app-starts-services.mjs`.

## Open a folder

Use **File > Open a Folder as a Project…** (Cmd+O). Pick the folder, then answer ONE question: a new project named after the folder, or one of your projects. The folder is attached at "asks each time" (no access by itself; see Projects in `docs/UI-CHANGES.md`). File > Open Recent and Close Folder still act on the older app-wide folder (used by `/cwd` and the folder-gone banner); they go with the legacy clean-up (W7). The text below describes that app-wide folder:

- **Every new chat starts in that folder** as its working directory (`/cwd`); the model is told.
- **The model gets a short map of the folder:** two levels deep, skipping `node_modules`, `.git` and build folders, plus the git branch and state and the first part of `AGENTS.md`, `CLAUDE.md` and `README.md`, in the system message (`store/src/chatstore/workspace.py`), size-limited. Files that look secret, such as `.env`, are listed as "(not read)" and never read. The text is identical on every request, so the cache stays valid.
- **Working notes are the project's, not the folder's.** A project keeps `notes.md` and `notes/<folder>.md` in its own workspace folder in `~/.margin`, never in the opened folder and never shared with another project using the same folder. The old per-folder `NOTES.md` is only read, for a chat stored before projects (UI changes).
- **The tools** are llama-server's (`read_file`, `file_glob_search`, `grep_search`, `edit_file`, `write_file`...) plus `exec_shell_command`, run through the chat store's fence. The UI asks "Allow once / always" before the first use of each. The Electron app has its own browser profile, so the allow-list starts empty. Chats are shared (they live in the store).

[![What the model is told when you open a folder](images/desktop-01-open-a-folder.png)](images/desktop-01-open-a-folder.svg)

Left: what you do and the single text the store builds. Right: what goes into it. The black box is never read.

## Work beside the chat: Files, Board and the browser

The side panel (button at the top right of a chat) holds one row of tabs. The **+** opens a **Browser tab**, the **Board** and **File...**. Each chat keeps its own tabs. A phone has no side panel.

- **Files.** The chat's own folder as a small Finder: a **Folders | Recent** switch (Folders default), folders first; a folder opens into it, a file opens as a tab. A deleted folder is replaced by the nearest one above. `node_modules` and `__pycache__` are hidden, with a **Show hidden** switch. The store lists one folder at a time, at most 500 rows (`GET /api/artifacts/dir`). The folders attached to the chat and its working folder are listed and opened, as a plain file explorer with nothing filtered (dotfiles, `.git` and build folders included), by three page-token routes (`/api/artifacts/roots`, `rootdir`, `rootfile`; [Security](SECURITY.md#listing-a-chats-attached-folders-files-panel)); the panel screens for them come in the next slices of C-497.
- **Show in Finder.** A folder icon on every file and folder row, the path bar and an open file's header. It selects the item in Finder and never opens or runs a file. Desktop app only (`desktop:reveal`, `desktop/reveal.js`), and it sends no machine path, only the chat and a path inside the chat's folder. Checks: [Security](SECURITY.md#show-in-finder-the-files-tab).
- **Board.** One whiteboard per chat, from the **+**, Option+Cmd+B, or `/board`. Saves about a second after you stop drawing. The model can read and add to it; what it does to your shapes is asked first. See [WHITEBOARD-TEMPLATES](WHITEBOARD-TEMPLATES.md).
- **Browser.** The model's browser is hidden by default; the side panel one is yours, with the floating **Ask** toolbar ([ASK](ASK.md)). See [BROWSER-AND-COMPUTER](BROWSER-AND-COMPUTER.md). Pictures: [SCREENSHOTS](SCREENSHOTS.md).

## Keep the store running

Scheduled runs need the store running. Turn on the **Background watcher** on the Systems page and macOS starts the store at login and again if it stops ([WATCHER.md](WATCHER.md)).

## Honest limits

- The chat store checks the file tools against the folder and they ask before leaving it ([Security](SECURITY.md)). `exec_shell_command` writes only in the chat folder and the folders you approved for that command (reads are wider).
- If the opened folder is deleted or moved, Margin says so at start and offers "Choose another folder" or "Open without a folder". Chats are never lost.
- Opening another folder reloads the page. Old chats keep the folder they were made in.
- Only macOS was tried.

## Tests

`cd desktop && npm test` (helpers); `node test/lifecycle.mjs` (starts and stops servers with a fake `run.sh`); `node test/e2e.mjs` (needs `run.sh` running; the real model must read a throw-away project's file and return a code word that exists only there; deletes its own chat).
