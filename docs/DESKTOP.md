# Desktop app (Electron): work on a folder or codebase

The Electron app, how to open a project folder, and its limits.

Back to the [README](../README.md) or the [docs index](README.md).

## Open the app

    ./desktop.sh                      # open the app
    ./desktop.sh ~/Documents/Github/some-project

The app is a window around the same chat app. It does not run a model itself.

- If the model is not running, the app starts `run.sh`. It stops it when you quit.
- If you already started `run.sh`, the app just connects to it.
- While the model loads, you see a loading page.

## Open a folder

Use **File > Open Folder** (Cmd+O). There is also File > Open Recent and Close Folder. This picks your project. Then:

- **Every new chat starts in that folder** as its working directory. This is the UI's own `/cwd`. The file tools look for paths there, and the model is told.
- **The model gets a short map of the folder.** It is two levels deep, and it skips `node_modules`, `.git` and build folders. The model also gets the git branch and state, and the first part of `AGENTS.md`, `CLAUDE.md` and `README.md`. All of this goes in the system message (`store/src/chatstore/workspace.py`). It has a size limit. Files that look secret, such as `.env`, are listed as "(not read)" and are never read. The text is the same on every request, so the cache stays valid.
- **The tools** are the ones from llama-server: `read_file`, `file_glob_search`, `grep_search`, `edit_file`, `write_file`, `exec_shell_command` and more. The UI asks "Allow once / always" before the first use of each one.
- The Electron app has its own browser profile, so the allow-list starts empty (it is separate from Chrome). Chats are shared, because they live in the store.

## The picture: opening a folder

[![What the model is told when you open a folder](images/desktop-01-open-a-folder.png)](images/desktop-01-open-a-folder.svg)

Left is what you do and the single text the store builds. Right is what goes into that text. The black box is the one thing that is never read.

Where in the code: `desktop/main.js` (`chooseFolder`, the File menu), `store/src/chatstore/workspace.py` (`SKIP_DIRS`, `GUIDE_FILES`, `MAX_TOTAL_CHARS`, `_looks_secret`), `store/src/chatstore/folderguard.py`.

## Keep the store running

Scheduled runs need the store running. Turn on the **Background watcher** on the Systems page and macOS starts the store at login and again if it stops. See [WATCHER.md](WATCHER.md).

## Honest limits

- The file tools are checked against the folder by the chat store and ask before leaving it ([Security](SECURITY.md)). `exec_shell_command` is only scanned for obvious paths and can still reach anywhere your user can.
- If the folder you opened is deleted or moved, Margin says so in one message at start (and at the top of a chat that used it) and offers "Choose another folder" or "Open without a folder". Chats are never lost.
- Opening another folder reloads the page. Old chats keep the folder they were made in.
- Only macOS was tried.

## Tests

- `cd desktop && npm test` runs the helper tests.
- `node test/lifecycle.mjs` starts and stops servers with a fake `run.sh`. It does not touch the real model.
- `node test/e2e.mjs` needs `run.sh` to be running. It opens a throw-away project. The real model reads a file in it through the tool, and must give back a code word that exists only in that file. It deletes its own chat.
