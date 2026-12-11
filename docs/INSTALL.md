# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. Your chats stay on your Mac.

**You need:** a Mac with Apple silicon (M1 or newer), macOS 12 or later, and some free disk space (a chat model is 2.5 GB to 18.6 GB, see step 4). Intel Macs are not supported.

> **Which build is this page for?** The release that carries its own runtime: `llama-server` (the program that runs the model) and Python are inside the app, so you do not install them. The only thing you bring is a model file (step 4). A build made with `--no-runtime` is for developers and still needs `llama-server` and `uv` installed: see [Developer builds](#developer-builds-without-the-bundled-runtime).

## 1. Download

1. Open the Releases page of the Margin project on GitHub.
2. Under the newest release, download `Margin-<version>-mac-arm64.dmg`. (The `.zip` works too.)
3. Optional: check the download is the real one. In Terminal, run `shasum -a 256 ~/Downloads/Margin-<version>-mac-arm64.dmg` and compare the result with the line for that file in `SHA256SUMS` on the same release page.

## 2. Put Margin in Applications

1. Double-click the `.dmg`. A window opens showing Margin.
2. Drag **Margin** onto **Applications**.
3. Close the window and eject the disk (the small eject button next to it in the Finder sidebar). If you downloaded the zip, double-click it, then drag `Margin.app` to Applications.

## 3. Open it the first time (macOS will stop you once)

Margin is **not signed** with an Apple Developer ID, because that costs money each year and Margin is free. macOS therefore blocks the first open. The app is not broken and macOS has not found a virus: it just does not know who made the app. You do this once.

1. Open **Applications** and double-click **Margin**.
2. A message says Margin cannot be opened (it may say "Apple could not verify..." or "is damaged"). Click **Done** (or **OK**). Do not click Move to Trash.
   *Screenshot to come (1 of 4): the macOS message after the first double-click, with the full text and the Done or OK button.*
3. Click the Apple menu, then **System Settings**.
4. In the left list, click **Privacy & Security**.
   *Screenshot to come (2 of 4): System Settings with Privacy & Security chosen in the left list.*
5. Scroll down to the **Security** section. You will see a line like "Margin was blocked to protect your Mac" with a button **Open Anyway**. (If you do not see it, double-click Margin again, then come back.)
   *Screenshot to come (3 of 4): the Security section with the "Margin was blocked" line and the Open Anyway button marked.*
6. Click **Open Anyway**. Enter your Mac password or use Touch ID when asked.
7. A last dialog asks whether you are sure. Click **Open Anyway** again.
   *Screenshot to come (4 of 4): the last dialog with its Open Anyway button.*

Margin opens. From now on, open it like any other app.

(Developers can instead run `xattr -dr com.apple.quarantine /Applications/Margin.app` in Terminal.)


## 4. First run: Margin needs a model file

A model is the AI itself, one big file ending in `.gguf`. Margin does not ship one, because they are large. The first time you open Margin it looks for a model. If it finds none, it shows a setup screen that says "Missing: A model file (.gguf)". Margin never sends your chats anywhere: the model runs on your Mac.

**What the app has today.** It has a list of four tested chat models, each with a fixed download address, size and checksum, and a downloader that can pause, resume and check the file. The screens that offer them (the suggestion, the progress bar, "Choose another") are not part of the app yet. So for now you download the file yourself, as below.

The four chat models:

| Name | File | Download | Suggested when your Mac has |
|---|---|---|---|
| Qwen3 4B | `Qwen3-4B-Q4_K_M.gguf` | 2.5 GB | 8 GB of memory |
| Qwen3 8B | `Qwen3-8B-Q4_K_M.gguf` | 5.0 GB | 16 GB |
| Qwen3 14B | `Qwen3-14B-Q4_K_M.gguf` | 9.0 GB | 24 to 32 GB |
| Qwen3 30B A3B | `Qwen3-30B-A3B-Q4_K_M.gguf` | 18.6 GB | 36 GB or more |

How the suggestion works: a model has to fit in about half of your Mac's memory (55%), and the disk needs room for the file plus 2 GB. Margin suggests the largest one that fits. If you are unsure, take the one for your memory size.

All four come from the Qwen team on Hugging Face. Their model cards list the **Apache-2.0** licence (checked 2026-12-10 on `Qwen/Qwen3-4B-GGUF`, `Qwen3-8B-GGUF`, `Qwen3-14B-GGUF` and `Qwen3-30B-A3B-GGUF` at huggingface.co). If the licence matters to you, read the model card itself.

To download one, open Terminal and run the lines below. They fetch Qwen3 4B. For another model, use its file name from the table in both places (and `Qwen3-8B-GGUF`, `Qwen3-14B-GGUF` or `Qwen3-30B-A3B-GGUF` for the folder name). `-C -` lets you run the same lines again to carry on after a break:

    mkdir -p ~/.margin/models
    curl -L -C - -o ~/.margin/models/Qwen3-4B-Q4_K_M.gguf \
      https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf

Then open Margin again, or press **Try again** on the setup screen. Margin loads the model ("Starting the model", about a minute), and the chat opens.

Good to know:

- **The model does not start** ("your Mac may be short on memory"): use a smaller one.
- **No internet or not enough disk:** the download stops. Free some space or connect, and run the same line again.
- Any other chat model in GGUF form works too. A file named `mmproj-*.gguf` next to the model turns on image input.

### The second model: the summary model

Margin uses a second, small model to write summaries (it folds long chats and long pages into short notes so they fit). It is separate from the chat model.

- **Which:** Gemma 4 E4B, quantised Q3_K_S (`gemma-4-E4B-it-Q3_K_S.gguf` from `unsloth/gemma-4-E4B-it-GGUF`). It is 3.9 GB (3,862,379,648 bytes). Its Hugging Face page lists Apache-2.0 and no sign-in (checked 2026-12-11).
- **When it runs:** only when a summary is needed. Margin loads it then and unloads it after 120 seconds without use, so it takes no memory the rest of the time.
- **When it is fetched:** not by the app yet. Margin looks for it at `~/.lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf`, or at the file named by the `SUMMARY_MODEL` environment variable. If it is not there, nothing breaks: the chat model writes the summaries instead (slower, and it uses the chat model's memory).

### Use a model file I already have

If you already have a chat model as a `.gguf` file (for example from LM Studio), put it, or a link to it, in `~/.margin/models`. Margin also finds models in `~/.lmstudio/models` by itself. Margin uses the file where it is and does not copy it.

## 5. Quit and uninstall

- **Quit:** Margin menu > **Quit Margin** (or Command-Q).
- **Uninstall:** quit Margin, then drag **Margin** from Applications to the Trash. This keeps your chats and models.
- **Remove everything:** also delete the folder `~/.margin` (it holds your chats and downloaded models). In Finder choose Go > Go to Folder, type `~/.margin`, and drag it to the Trash. This cannot be undone.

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

Models you put in `~/.margin/models` are found by Margin at start.

## Developer builds without the bundled runtime

A build made with `--no-runtime`, or running from source, does not carry `llama-server` or Python. Then Margin also needs these on your Mac, and its setup screen says which one is missing (with **Try again**):

1. **llama.cpp.** Install Homebrew from https://brew.sh, then in Terminal run `brew install llama.cpp`. Check with `llama-server --version`. Margin also finds a build in `~/.local/share/llama.cpp/bin/llama-server` or the program named by the `LLAMA_SERVER` environment variable.
2. **uv** (starts the chat store and fetches Python for you): `brew install uv`.
3. **A model file**, as in step 4.

If the setup screen keeps saying something is missing after you installed it, press Try again. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.

## Running from source

For developers. You need Node 24, uv, and llama.cpp (see Developer builds above):

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

More in [DEVELOPMENT.md](DEVELOPMENT.md). Building a release: [RELEASE.md](RELEASE.md).

## Trouble

- **There is no Open Anyway button:** double-click Margin once more, then open System Settings > Privacy & Security again.
- Logs: Services > Open the logs folder, or `~/.margin/logs`.
