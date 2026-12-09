# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. The app does not come with everything inside it. You install a few free programs and one model file, once. This takes about 15 minutes, mostly the model download.

You need a Mac with Apple Silicon (M1 or newer) and macOS 12 or later. Intel Macs and other systems are not supported yet.

## The picture: install and first run

[![Install and first run](images/install-01-first-run.png)](images/install-01-first-run.svg)

The top row is what you install once. Then follow the terracotta boxes down. The two dark questions are the macOS warning (first open only) and the app's own check for the three programs.

Where in the code: `desktop/lib.js` (`checkSetup`, `setupPage`, `findChatModel`), `desktop/main.js` (the setup screen and Try again), `run.sh`.

## 1. Install llama.cpp

Margin uses llama.cpp's `llama-server` to run the model.

1. Install Homebrew from https://brew.sh if you do not have it.
2. In Terminal: `brew install llama.cpp`
3. Check it: `llama-server --version` should print a version.

Margin also finds a build you made yourself in `~/.local/share/llama.cpp/bin/llama-server`. It also finds the program named by the `LLAMA_SERVER` environment variable.

## 2. Get a model

A model is one big `.gguf` file. A small one that needs no account to download is Qwen2.5 3B Instruct (about 2 GB, Apache-2.0 license):

    mkdir -p ~/.margin/models
    curl -L -o ~/.margin/models/qwen2.5-3b-instruct-q4_k_m.gguf \
      https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf

Any other chat model in GGUF form works the same way. Put the file in `~/.margin/models` (or in LM Studio's folder, `~/.lmstudio/models`). Bigger models answer better, but they need more memory.

Two extra files are optional:

- A file named `mmproj-*.gguf` next to the model turns on image input.
- A file named `mtp-*.gguf` turns on the speed-up drafter.

To pick a model yourself, set `MODEL=/full/path/to/file.gguf`.

## 3. Install uv

Margin's chat store is written in Python and started with `uv`. It needs Python 3.12 or newer, and uv fetches that for you.

    brew install uv

## 4. Install and open Margin

1. Download `Margin-<version>-mac-arm64.dmg` (or the `.zip`) from the Releases page. Open it and drag Margin to Applications. For the zip: unzip it and move Margin.app to Applications.
2. Open Margin. If something from steps 1 to 3 is missing, Margin shows a setup screen that says exactly what. It has **Open the setup guide** (this page) and **Try again**.
3. The first start loads the model. This takes a minute or more. The chat opens by itself.

### The first-time macOS warning

Margin is not signed with an Apple Developer ID. So macOS blocks it the first time. You may see "Margin cannot be opened because the developer cannot be verified", or "is damaged". The app is not damaged. Do one of these:

- Right-click (or Control-click) Margin in Applications, choose **Open**, then **Open** again in the dialog; or
- In Terminal: `xattr -dr com.apple.quarantine /Applications/Margin.app`

You only do this once.

## Optional: Docker features

These run in containers: the sandbox where the model can run code, the Phoenix trace viewer, and local web search (SearXNG).

To use them, install OrbStack (https://orbstack.dev) or Docker Desktop, and start it. Margin starts the containers itself from Home > Systems.

Without Docker, everything else still works. Web search then needs a search key instead (see the release notes).

## Optional: connect Google

You can let the model read your Gmail, Calendar, Drive, Contacts and Tasks (read-only). For this you create your own Google client. Follow [google-connector.md](google-connector.md).

## Where your data lives

Everything is on your Mac, in `~/.margin`:

- `chats.db`: your chats and notes
- `schedule/`: scheduled jobs
- `logs/`: what the app and the model server printed
- `models/`: models you put there
- `server.env`: model settings saved from Home > Systems

The folder used to be `~/.llama-ui-lab`. The first time Margin starts with no store running, it moves that folder to `~/.margin` in one step (a rename, so nothing is copied and nothing is deleted), leaves a link at the old name so old scripts keep working, and writes a note called `MIGRATED` inside. If the store is still running, it does not move anything and tells you to quit first. If both folders exist, Margin uses `~/.margin`, warns, and never merges them.

Margin itself sends nothing anywhere. The model runs locally. Google data is fetched only if you connect an account, and the Google sign-in secret is kept in the macOS Keychain.

Chats and logs are not encrypted on disk. Treat the folder as private. Do not share it or commit it.

## Running from source instead

You need Node 24 as well:

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

## Trouble

- The setup screen keeps saying something is missing, even after you installed it: press Try again. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.
- Logs: Services > Open the logs folder, or `~/.margin/logs`.
