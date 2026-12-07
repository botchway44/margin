# Desktop app (Electron): work on a folder or codebase

The Electron app, opening a project folder, and its limits. Back to the [README](../README.md).

    ./desktop.sh                      # open the app
    ./desktop.sh ~/Documents/Github/some-project

It is a window around the same chat app. It does not run a model: it starts `run.sh` if the model is not running (and stops it when you quit), or just attaches if you already started `run.sh`. While the model loads it shows a loading page.

**File > Open Folder** (Cmd+O, also File > Open Recent / Close Folder) picks the project. Then:
- every **new chat starts with that folder as its working directory** (the UI's own `/cwd`: the file tools resolve paths there, and the model is told);
- the model also gets a short **map of the folder** (two levels, `node_modules`/`.git`/build folders skipped), the git branch and state, and the first part of `AGENTS.md`, `CLAUDE.md` and `README.md`, in the system message (`store/src/chatstore/workspace.py`, size-capped, secret-looking files such as `.env` are listed as "(not read)" and never read). The text is identical on every request, so the cache stays valid;
- the tools are the ones from llama-server (`read_file`, `file_glob_search`, `grep_search`, `edit_file`, `write_file`, `exec_shell_command`, ...). The UI asks "Allow once / always" before the first use of each. The Electron app has its own browser profile, so this allow-list starts empty (separate from Chrome); chats are shared, because they live in the store.

Honest limits: the tools are **not confined to the folder**. The folder is where they start and what the model is told; `exec_shell_command` can still reach anywhere your user can, which is why the prompt exists. A confining tool server would be a separate piece of work. Opening another folder reloads the page; old chats keep the folder they were made in. Only macOS was tried.

Tests: `cd desktop && npm test` (helpers), `node test/lifecycle.mjs` (starts/stops servers with a fake `run.sh`, does not touch the real model), `node test/e2e.mjs` (needs `run.sh` up: opens a throw-away project, the real model reads a file in it through the tool and must give back a code word that exists only in that file; deletes its own chat).
