# Desktop app (Electron): work on a folder or codebase

The Electron app, how to open a project folder, and its limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Open the app

    ./desktop.sh                      # open the app
    ./desktop.sh ~/Documents/Github/some-project

The app is a window around the same chat app. It does not run a model itself.

- The app starts what is missing when it opens: both parts missing, it starts `run.sh` (and stops it when you quit); only the chat store missing, it starts just the store (`ONLY=store ./run.sh`); only the model missing, just the model (`ONLY=model ./run.sh`). The window says "Starting the chat store" and, after 15 seconds of waiting, where the logs are.
- The rule is simple: if something answers on a part's port (any HTTP answer, even a 503 "loading", or a slow one) it is running, so the app never restarts it and never starts a second copy. If nothing answers, the app starts it.
- While the app runs it keeps watching both. A part that stays dead for 3 checks in a row (3 seconds apart) is started again, once per failure, at most 3 times in 10 minutes. After that it says "keeps stopping" with the log path and stops trying. A part you stopped from Home > Systems stays stopped, and nothing is restarted while the control panel is acting or the app is quitting.
- If you already started `run.sh`, the app just connects to it.
- Code: `desktop/store-keeper.js` (the rule), `desktop/main.js` (`waitUntilReady`), `desktop/services/controller.js` (`startPart`, `partWanted`). Test: `node test/app-starts-services.mjs`.
- While the model loads, you see a loading page.

## Open a folder

Use **File > Open a Folder as a Project…** (Cmd+O). You pick the folder, then answer ONE question on the page that opens: a new project named after the folder, or one of your projects. The folder is attached there at "asks each time" (it gives no access by itself; see Projects in `docs/UI-CHANGES.md`). File > Open Recent and Close Folder still act on the older app-wide folder (which `/cwd` and the folder-gone banner use); they go with the legacy clean-up (W7). The older text below describes that app-wide folder:

- **Every new chat starts in that folder** as its working directory. This is the UI's own `/cwd`. The file tools look for paths there, and the model is told.
- **The model gets a short map of the folder.** It is two levels deep, and it skips `node_modules`, `.git` and build folders. The model also gets the git branch and state, and the first part of `AGENTS.md`, `CLAUDE.md` and `README.md`. All of this goes in the system message (`store/src/chatstore/workspace.py`). It has a size limit. Files that look secret, such as `.env`, are listed as "(not read)" and are never read. The text is the same on every request, so the cache stays valid.
- **Working notes are the project's, not the folder's.** A project (a workspace the person made, or one with a folder attached) keeps `notes.md` and `notes/<folder>.md` in its own workspace folder in `~/.margin`, never in the folder you opened and never shared with another project that uses the same folder. They are loaded into the chats of that project only. The old per-folder `NOTES.md` is only ever read, for a chat stored before projects that has no project yet ([UI changes](UI-CHANGES.md)).
- **The tools** are the ones from llama-server: `read_file`, `file_glob_search`, `grep_search`, `edit_file`, `write_file` and more, plus `exec_shell_command`, which the app runs through the chat store's fence. The UI asks "Allow once / always" before the first use of each one.
- The Electron app has its own browser profile, so the allow-list starts empty (it is separate from Chrome). Chats are shared, because they live in the store.

## The picture: opening a folder

[![What the model is told when you open a folder](images/desktop-01-open-a-folder.png)](images/desktop-01-open-a-folder.svg)

Left is what you do and the single text the store builds. Right is what goes into that text. The black box is the one thing that is never read.

Where in the code: `desktop/main.js` (`chooseFolder`, the File menu), `store/src/chatstore/workspace.py` (`SKIP_DIRS`, `GUIDE_FILES`, `MAX_TOTAL_CHARS`, `_looks_secret`), `store/src/chatstore/folderguard.py`.

## Work beside the chat: Files, Board and the browser

The side panel (the button at the top right of a chat) holds one row of tabs. The **+** opens a **Browser tab**, the **Board** and **File...** (code: `ui/apps/chat/src/lib/utils/panel-menu-rows.ts`). Each chat keeps its own tabs. A phone has no side panel.

- **Files.** The Files tab lists the chat's own folder like a small Finder: a **Folders | Recent** switch (Folders is the default), folders first, then files. Picking a folder goes into it, and picking a file opens it as a tab. The path bar shows where you are, and a folder that was deleted is replaced by the nearest one above it. Package noise such as `node_modules` and `__pycache__` is hidden, with a **Show hidden** switch. The store lists one folder at a time and at most 500 rows (`GET /api/artifacts/dir`, `store/src/chatstore/files_page.py`).
- **Show in Finder.** Every file and folder row has a folder icon, the path bar has one for the folder you are in, and an open file has one in its header. It selects the item in Finder and does nothing else: it never opens or runs a file. It exists only in the desktop app (the page asks the app through `desktop:reveal`, `desktop/reveal.js`), and it never sends a machine path, only the chat and a path inside the chat's folder. How it is checked is in [Security](SECURITY.md#show-in-finder-the-files-tab).
- **Board.** One whiteboard per chat, opened from the **+**, with Option+Cmd+B, or by typing `/board`. It saves about a second after you stop drawing and comes back as you left it. The model can read it and add to it; what it does to your shapes is asked first. Templates and the model's tools: [WHITEBOARD-TEMPLATES](WHITEBOARD-TEMPLATES.md).
- **Browser.** The model's browser is hidden by default. The one in the side panel is yours, and the floating **Ask** toolbar over it lets you pick a block, draw an area or add words from the page to the chat ([ASK](ASK.md)). See [BROWSER-AND-COMPUTER](BROWSER-AND-COMPUTER.md).

Pictures of each are in [SCREENSHOTS](SCREENSHOTS.md).

## Keep the store running

Scheduled runs need the store running. Turn on the **Background watcher** on the Systems page and macOS starts the store at login and again if it stops. See [WATCHER.md](WATCHER.md).

## Honest limits

- The file tools are checked against the folder by the chat store and ask before leaving it ([Security](SECURITY.md)). `exec_shell_command` runs in the store's fence: it can write only in the chat folder and the folders you approved for that command (reads are wider; see [Security](SECURITY.md)).
- If the folder you opened is deleted or moved, Margin says so in one message at start (and at the top of a chat that used it) and offers "Choose another folder" or "Open without a folder". Chats are never lost.
- Opening another folder reloads the page. Old chats keep the folder they were made in.
- Only macOS was tried.

## Tests

- `cd desktop && npm test` runs the helper tests.
- `node test/lifecycle.mjs` starts and stops servers with a fake `run.sh`. It does not touch the real model.
- `node test/e2e.mjs` needs `run.sh` to be running. It opens a throw-away project. The real model reads a file in it through the tool, and must give back a code word that exists only in that file. It deletes its own chat.
