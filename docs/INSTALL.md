# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. Your chats stay on your Mac.

**You need:** a Mac with Apple silicon (M1 or newer), macOS 12 or later, and some free disk space (a model is 2.5 GB to 19 GB, see step 4). Intel Macs are not supported.

> **Which build is this page for?** The steps below describe the release that bundles its own runtime and downloads a model for you. Three pieces are still being built: the bundled runtime (PR #179), the model downloads (PR #178) and the first-run screens (the `feature/first-run` PR). Steps that need them say **after PR ...**. Until they are in a release, Margin still needs a few programs installed by hand: see [Before the first-run screens ship](#before-the-first-run-screens-ship).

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
   [SCREENSHOT: the macOS dialog after the first double-click. It must show the full message text and its buttons, with the button to click (Done or OK) visible. Taken on a Mac with the version of macOS named in the caption.]
3. Click the Apple menu, then **System Settings**.
4. In the left list, click **Privacy & Security**.
   [SCREENSHOT: System Settings with Privacy & Security selected in the left list.]
5. Scroll down to the **Security** section. You will see a line like "Margin was blocked to protect your Mac" with a button **Open Anyway**. (If you do not see it, double-click Margin again, then come back.)
   [SCREENSHOT: the Security section of Privacy & Security showing the "Margin was blocked" line and the Open Anyway button, with the button marked.]
6. Click **Open Anyway**. Enter your Mac password or use Touch ID when asked.
7. A last dialog asks whether you are sure. Click **Open Anyway** again.
   [SCREENSHOT: the final confirmation dialog with its Open Anyway button.]

Margin opens. From now on, open it like any other app.

(Developers can instead run `xattr -dr com.apple.quarantine /Applications/Margin.app` in Terminal.)

## 4. First run: Margin picks a model for you (after PR first-run, #178 and #179)

A model is the AI itself, one big file. On the first start Margin looks at your Mac, suggests the one that fits, and shows you the size before it downloads anything.

[SCREENSHOT: the suggestion screen on a Mac with 16 GB of memory. It must show the model name, the download size in GB, the line about this Mac's memory, the free-disk line, and the two buttons (Download and Choose another).]

What the numbers mean:

- **The download size** (for example 5.0 GB) is how much Margin will download and how much disk it will use.
- **Memory** (for example 16 GB) is your Mac's RAM. A model has to fit in it. Margin suggests the largest model that fits comfortably and leaves room for your other apps.
- **Free disk** is the space left on your Mac. If there is not enough, the Download button is turned off and Margin says how much to free up. Free the space, then press **Check again**.

The models Margin offers:

| Name | Download | Suggested when your Mac has |
|---|---|---|
| Qwen3 4B | 2.5 GB | 8 GB of memory |
| Qwen3 8B | 5.0 GB | 16 GB |
| Qwen3 14B | 9.0 GB | 24 to 32 GB |
| Qwen3 30B A3B | 18.6 GB | 36 GB or more |

All four are from the Qwen team on Hugging Face. Their model cards list the **Apache-2.0** licence (checked 2026-12-10 on `Qwen/Qwen3-4B-GGUF`, `Qwen3-8B-GGUF`, `Qwen3-14B-GGUF` and `Qwen3-30B-A3B-GGUF` at huggingface.co). If the licence matters to you, read the model card itself.

Steps:

1. Click **Download**. A progress screen shows how much is done, the speed and the time left. You can **Pause** and carry on later, or **Cancel**, which deletes the part that was downloaded.
2. When it reaches 100%, Margin checks the file is complete and unchanged, then loads it into memory ("Starting the model"). This can take a minute.
3. The chat opens. Type a question.

Good to know:

- **Closing Margin mid-download is fine.** Open it again and it carries on where it stopped.
- **No internet:** Margin says it cannot reach the internet. Connect, then press **Try again**. Or use a model file you already have (below).
- **Not enough disk:** free some space, then press **Check again**, or choose a smaller model with **Choose another**.
- **The model does not start** ("your Mac may be short on memory"): choose a smaller model.

### Use a model file I already have

If you already have a chat model as a `.gguf` file (for example from LM Studio), click **Choose another**, then **Use a model file I already have**, and pick the file. Margin uses it where it is and does not copy it. Margin also finds models in `~/.margin/models` and `~/.lmstudio/models` by itself, and then skips the download.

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
- `models/`: the chat model (downloaded by Margin, or a link to a model file you already have)
- `models-summary/`: the small helper model that writes chat summaries (kept apart so it is never used as the chat model)
- `firstrun.json`: which models first run chose and how far each download got
- `server.env`: model settings saved from Home > Systems, and the names of the two model files Margin downloaded (`MODEL_FILE`, `SUMMARY_FILE`)

The folder used to be `~/.llama-ui-lab`. The first time Margin starts with no store running, it moves that folder to `~/.margin` in one step (a rename, so nothing is copied and nothing is deleted), leaves a link at the old name so old scripts keep working, and writes a note called `MIGRATED` inside. If the store is still running, it does not move anything and tells you to quit first. If both folders exist, Margin uses `~/.margin`, warns, and never merges them.

Margin itself sends nothing anywhere. The model runs locally. Google data is fetched only if you connect an account, and the Google sign-in secret is kept in the macOS Keychain.

Chats and logs are not encrypted on disk. Treat the folder as private. Do not share it or commit it.


Models downloaded by Margin go in `~/.margin/models` (after PR #178).

## Before the first-run screens ship

Until the bundled runtime, downloads and first-run screens are in a release, Margin needs three things on your Mac, and it shows a setup screen that says which is missing (with **Try again**). Do these, then steps 1 to 3 above.

[![Install and first run](images/install-01-first-run.png)](images/install-01-first-run.svg)

1. **llama.cpp.** Install Homebrew from https://brew.sh, then in Terminal run `brew install llama.cpp`. Check with `llama-server --version`. Margin also finds a build in `~/.local/share/llama.cpp/bin/llama-server` or the program named by the `LLAMA_SERVER` environment variable.
2. **A model file.** Put one `.gguf` in `~/.margin/models`. A small one that needs no account is Qwen3 4B (2.5 GB, Apache-2.0 on its model card):

        mkdir -p ~/.margin/models
        curl -L -o ~/.margin/models/Qwen3-4B-Q4_K_M.gguf \
          https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf

   Any other chat model in GGUF form works too (also from `~/.lmstudio/models`). A file named `mmproj-*.gguf` next to the model turns on image input. To pick a file yourself, set `MODEL=/full/path/to/file.gguf`.
3. **uv** (starts the chat store and fetches Python for you): `brew install uv`.

If the setup screen keeps saying something is missing after you installed it, press Try again. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.

## Running from source

For developers. You need Node 24, uv, and llama.cpp as above:

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

More in [DEVELOPMENT.md](DEVELOPMENT.md). Building a release: [RELEASE.md](RELEASE.md).

## Trouble

- **There is no Open Anyway button:** double-click Margin once more, then open System Settings > Privacy & Security again.
- Logs: Services > Open the logs folder, or `~/.margin/logs`.
