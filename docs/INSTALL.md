# Install Margin

Margin is a chat app that runs an AI model on your own Mac. The app is not self-contained: it needs a few free programs and one model file that you install once. This takes about 15 minutes, most of it the model download.

You need a Mac with Apple Silicon (M1 or newer) and macOS 12 or later. Intel Macs and other systems are not supported yet.

## 1. Install llama.cpp

Margin uses llama.cpp's `llama-server` to run the model.

1. Install Homebrew from https://brew.sh if you do not have it.
2. In Terminal: `brew install llama.cpp`
3. Check it: `llama-server --version` should print a version.

Margin also finds a build you made yourself in `~/.local/share/llama.cpp/bin/llama-server`, or the program named by the `LLAMA_SERVER` environment variable.

## 2. Get a model

A model is one big `.gguf` file. A small one that needs no account to download is Qwen2.5 3B Instruct (about 2 GB, Apache-2.0 license):

    mkdir -p ~/.llama-ui-lab/models
    curl -L -o ~/.llama-ui-lab/models/qwen2.5-3b-instruct-q4_k_m.gguf \
      https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf

Any other chat model in GGUF form works the same way: put the file in `~/.llama-ui-lab/models` (or in LM Studio's folder, `~/.lmstudio/models`). Bigger models answer better and need more memory. If a file named `mmproj-*.gguf` sits next to the model, Margin turns on image input; a file named `mtp-*.gguf` turns on the speed-up drafter. Both are optional. To pick a model yourself, set `MODEL=/full/path/to/file.gguf`.

## 3. Install uv

Margin's chat store is written in Python and started with `uv` (Python 3.12 or newer; uv fetches it for you).

    brew install uv

## 4. Install and open Margin

1. Download `Margin-<version>-mac-arm64.dmg` (or the `.zip`) from the Releases page, open it, and drag Margin to Applications (for the zip: unzip it and move Margin.app to Applications).
2. Open Margin. If something from steps 1 to 3 is missing, Margin shows a setup screen that says exactly what, with **Open the setup guide** (this page) and **Try again**.
3. The first start loads the model, which takes a minute or more. The chat opens by itself.

### The first-time macOS warning

Margin is not signed with an Apple Developer ID, so macOS blocks it the first time ("Margin cannot be opened because the developer cannot be verified", or "is damaged"). The app is not damaged. Either:

- Right-click (or Control-click) Margin in Applications, choose **Open**, then **Open** again in the dialog; or
- In Terminal: `xattr -dr com.apple.quarantine /Applications/Margin.app`

You only do this once.

## Optional: Docker features

The sandbox the model can run code in, the Phoenix trace viewer and local web search (SearXNG) run in containers. Install OrbStack (https://orbstack.dev) or Docker Desktop and start it. Margin starts these containers itself from Home > Systems. Without Docker everything else still works; web search then needs a search key instead (see the release notes).

## Optional: connect Google

To let the model read your Gmail, Calendar, Drive, Contacts and Tasks (read-only), you create your own Google client. Follow [google-connector.md](google-connector.md).

## Where your data lives

Everything is on your Mac, in `~/.llama-ui-lab`:

- `chats.db`: your chats and notes
- `schedule/`: scheduled jobs
- `logs/`: what the app and the model server printed
- `models/`: models you put there
- `server.env`: model settings saved from Home > Systems

Nothing is sent anywhere by Margin itself. The model runs locally; Google data is fetched only if you connect an account, and the Google sign-in secret is kept in the macOS Keychain. Chats and logs are not encrypted on disk, so treat the folder as private, and do not share it or commit it.

## Running from source instead

You need Node 24 as well:

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

## Trouble

- Setup screen keeps saying something is missing after you installed it: press Try again. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.
- Logs: Services > Open the logs folder, or `~/.llama-ui-lab/logs`.
