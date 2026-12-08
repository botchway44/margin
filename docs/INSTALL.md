# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. The app does not come with everything inside it. You install a few free programs and one model file, once. This takes about 15 minutes, mostly the model download.

You need a Mac with Apple Silicon (M1 or newer) and macOS 12 or later. Intel Macs and other systems are not supported yet.

## 1. Install llama.cpp

Margin uses llama.cpp's `llama-server` to run the model.

1. Install Homebrew from https://brew.sh if you do not have it.
2. In Terminal: `brew install llama.cpp`
3. Check it: `llama-server --version` should print a version.

Margin also finds a build you made yourself in `~/.local/share/llama.cpp/bin/llama-server`. It also finds the program named by the `LLAMA_SERVER` environment variable.

## 2. Get a model

A model is one big `.gguf` file. A small one that needs no account to download is Qwen2.5 3B Instruct (about 2 GB, Apache-2.0 license):

    mkdir -p ~/.llama-ui-lab/models
    curl -L -o ~/.llama-ui-lab/models/qwen2.5-3b-instruct-q4_k_m.gguf \
      https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf

Any other chat model in GGUF form works the same way. Put the file in `~/.llama-ui-lab/models` (or in LM Studio's folder, `~/.lmstudio/models`). Bigger models answer better, but they need more memory.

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

## Optional: the container engine (sandbox and hidden browser)

Some features run in a small isolated machine, called a container engine:

- the **sandbox**, where the model can run commands and code;
- the **hidden browser** the model uses to read public web pages (the Web connector for scheduled tasks);
- the Phoenix trace viewer and local web search (SearXNG). These two still need an engine you install yourself (OrbStack or Docker Desktop).

Chat, the notebook, scheduled tasks that need no sandbox or web, and Google all work without it.

Margin finds an engine for you. It looks in the usual places, not only your PATH, so it works when you open Margin from the Finder. If you already run an engine, Margin uses that one.

**Before Margin uses any engine, it tests it.** The test checks that code in the sandbox cannot reach your Mac, your network or Margin's own chat store, and that the folders Margin shares really are shared. An engine that fails is not used, and Margin tells you why. The result is remembered; **Check again** repeats it.

What was checked:

- OrbStack: tested with the real test (it passes).
- Margin's own engine (below): tested with the real test and by running the sandbox and the hidden browser on it (it passes).
- Docker Desktop, Colima, Rancher Desktop, Podman: **not tested by us.** Margin tries them and uses one only if it passes the same test.
- Intel Macs: Margin's own engine is not offered. Install OrbStack or Docker Desktop.

### If you have no engine: Margin can install a small one

Open **Home**, then **Container engine** (a "Set up" button also appears where the sandbox or Web is switched on and no engine is ready). Margin asks one question at a time:

1. Why it is needed.
2. What it will download: about 1 GB, about 4 GB of disk, roughly 5 minutes. Nothing is downloaded until you press **Install**.
3. Progress. You can leave the page. If the line drops, press **Try again**: finished downloads are kept and checked.
4. Ready. From here you can **Check again**, **Stop** or **Remove**.

What it installs: Lima (a small Linux machine program), Docker's command-line program, and a small Linux image. Each download is checked against a fixed SHA-256 before use. The Docker engine itself is installed inside that machine from Ubuntu's own package archive the first time it starts. Everything lives in one folder in Margin's data folder. It needs no password. **Remove** deletes it all. Your chats and the sandbox's work folder stay.

It uses a lot of memory while it runs (about 2 to 5 GB), so Margin stops it after 30 idle minutes and starts it again when needed (about 10 seconds). A short link in `/tmp` makes the connection path short enough for macOS; it is removed with the engine.

Measured details: [RUNTIME-SPIKE.md](RUNTIME-SPIKE.md).

## Optional: connect Google

You can let the model read your Gmail, Calendar, Drive, Contacts and Tasks (read-only). For this you create your own Google client. Follow [google-connector.md](google-connector.md).

## Where your data lives

Everything is on your Mac, in `~/.llama-ui-lab`:

- `chats.db`: your chats and notes
- `schedule/`: scheduled jobs
- `logs/`: what the app and the model server printed
- `models/`: models you put there
- `server.env`: model settings saved from Home > Systems

Margin itself sends nothing anywhere. The model runs locally. Google data is fetched only if you connect an account, and the Google sign-in secret is kept in the macOS Keychain.

Chats and logs are not encrypted on disk. Treat the folder as private. Do not share it or commit it.

## Running from source instead

You need Node 24 as well:

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

## Trouble

- The sandbox says it needs a container engine: Home, then Container engine.
- The setup screen keeps saying something is missing, even after you installed it: press Try again. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.
- Logs: Services > Open the logs folder, or `~/.llama-ui-lab/logs`.
