# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. Your chats stay on your Mac.

**You need:** a Mac with Apple silicon (M1 or newer), macOS 12 or later, and free disk space (a little more than the model file: each model brings a helper file or two, and the **Download** button shows the total). A chat model file is about 4.6 GB for the smallest one Margin suggests and up to 32.9 GB (the smallest you can pick under **Choose another** is 2.5 GB).
<!-- Sizes: store/src/chatstore/model_catalog.json. README.md and RELEASE_NOTES.md must agree. -->

## Which release is this page for?

The [latest release](https://github.com/botchway44/margin/releases/latest) with `Margin-<version>-mac-arm64.dmg`, a `.zip` and `SHA256SUMS`. It is not signed and runs on Apple silicon only (an Intel Mac stops with a message saying so). You install nothing else: on first open it suggests a model that fits your Mac and downloads it.

**Still on 0.1.0?** It needed Homebrew llama.cpp, uv and a model file you put in `~/.llama-ui-lab/models` yourself. Install the latest release over it as below; on first start it moves `~/.llama-ui-lab` to `~/.margin`, so your chats and model come with you (see [Where your data lives](#where-your-data-lives)).

## 1. Download

1. Open the [Releases page](https://github.com/botchway44/margin/releases) of the Margin project on GitHub.
2. Download `Margin-<version>-mac-arm64.dmg` (the `.zip` works too).
3. Optional: `shasum -a 256 ~/Downloads/Margin-<version>-mac-arm64.dmg` and compare with the line in `SHA256SUMS` on the release page.

## 2. Put Margin in Applications

Double-click the `.dmg`, drag **Margin** onto **Applications**, eject the disk. (From the zip, drag `Margin.app` to Applications.) If you open Margin straight from the disk image and it has no model yet, it stops and offers **Move to Applications**: first-run setup only works from Applications.

## 3. Open it the first time (macOS will stop you once)

Margin is **not signed** with an Apple Developer ID (it costs money each year and Margin is free), so macOS blocks the first open. The app is not broken and no virus was found: macOS just does not know who made it. You do this once.

1. Double-click **Margin** in Applications. macOS says it cannot verify it: click **Done** (not Move to Trash).
2. Open System Settings > Privacy & Security, scroll to Security, find '"Margin" was blocked to protect your Mac.' and click **Open Anyway**. (macOS 12: System Preferences > Security & Privacy > General. No such line? Double-click Margin again, then come back.)

   <img src="images/install-02-open-anyway-button.png" alt="System Settings, Privacy & Security, with the line &quot;Margin was blocked to protect your Mac&quot; and the Open Anyway button" width="380">

3. macOS asks once more. Click **Open Anyway** (not the blue **Move to Trash**), then enter your password or use Touch ID.

   <img src="images/install-03-open-anyway-dialog.png" alt="The dialog Open &quot;Margin&quot;? with the buttons Move to Trash, Open Anyway and Done" width="380">

Screenshots are from a recent macOS; wording differs between versions. From now on, open Margin like any app.

Margin also keeps two small programs inside the app (model and chat store), signed in a plain way that needs no Apple account. If macOS still blocks one, Margin first tries to clear it itself; if that fails it shows "macOS stopped part of Margin from starting": press **Open Privacy & Security**, **Open Anyway** next to the blocked program, then **Try again**. (Developers: `xattr -dr com.apple.quarantine /Applications/Margin.app`.)

## 4. First run: Margin sets up a model for you

A model is the AI itself, one big file. Margin does not ship one. On first open with no model, it looks at your Mac (memory, free disk, chip), suggests one that fits, and downloads it from Hugging Face when you press the button. Nothing about your Mac leaves it. You never need Terminal, Homebrew or a model file by hand.

The screens, in order:

1. **"Margin will set up a model for you".** The suggested model, its size and why it fits, what else comes and your free space. Buttons: **Download <size>** (the total of everything to download) and **Choose another**.

   <img src="images/install-04-screen-a.png" alt="First run: Margin will set up a model for you, with Download and Choose another" width="560">

2. **"Choose another"** lists models with a name and one line; one that does not fit is greyed out and says why. **Use a model file I already have** opens a picker for a `.gguf`. **Back** returns to the suggestion.
3. **The download:** a bar, size done, speed and time left. **Pause** keeps what is saved and **Resume** carries on; **Cancel** asks once whether to delete what was downloaded.

   <img src="images/install-05-progress.png" alt="Downloading Gemma 4 12B with a progress bar, Pause and Cancel" width="560">

4. **A second, small download (some Macs):** a 3.9 GB helper model that writes chat summaries ("Step 1 of 2" / "Step 2 of 2"), with **Skip for now**. If skipped or failed, Margin uses the chat model for summaries; press **Continue**.
5. **"Checking the download"** (complete and unchanged), then **"Starting the model"** (loading into memory, can take a minute). The chat then opens by itself.

You can quit during the download; it resumes next time.

**If something goes wrong,** each message says what happened and the way forward: not enough space (free some and **Check again**, or **Choose another** for a smaller model; if space runs low mid-download it pauses and keeps what it has, then **Resume**); no internet (**Try again**, or **Use a model file I already have**); connection dropped (**Resume**); checksum mismatch (the file is thrown away; **Download again**); any other failure (**Try again**); the model does not start (reason given: short on memory, Margin could not start it, or another program is using what it needs; buttons **Try again**, **Choose a smaller model**, **Open the log**); model file deleted or moved (**Download again** or **Choose another model**).

**Opening Margin again later.** With a model, Margin skips these screens: "Starting the model", then the chat. If the model cannot start, that page stays with the reason ("The model server stopped" with the last log line, "The model did not start", or "Could not start" with only **Try again**, since a different model cannot help when Margin's own programs could not launch), **Try again** and **Choose another model**. That opens the first-run setup from the suggestion and keeps any downloaded file (to get a model while using the current one, use **Get another model** in **Models**: [MODELS.md](MODELS.md)). After three restarts it stops retrying and shows the same button.

**When no model works** (no model file, or it will not start and Margin stopped retrying), Home, New chat and the chat box each show one sentence and one button, **Set up a model**, which opens the setup screens. A model that is only loading or being retried does not show this. In a browser at `http://127.0.0.1:8123` (not the app) the sentence says to open the Margin app and has no button, because only the app can open the setup screens.

The models Margin can suggest:

| Name | File | Download | Licence | Suggested when your Mac has |
|---|---|---|---|---|
| Gemma 4 E4B | `gemma-4-E4B-it-Q4_0.gguf` | 4.59 GB | Apache-2.0 | 8 or 12 GB of memory |
| Gemma 4 12B | `gemma-4-12B-it-Q4_0.gguf` | 7.22 GB | Apache-2.0 | 16 to 24 GB |
| Gemma 4 26B A4B | `gemma-4-26B-A4B-it-Q4_0.gguf` | 14.62 GB | Apache-2.0 | 32 to 48 GB |
| Qwen4 35B A3B (three files) | `Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf`, `-00002-of-00003.gguf`, `-00003-of-00003.gguf` | 32.9 GB in all | Apache-2.0 | 64 GB or more |

Margin suggests the largest model that fits your memory and leaves 2 GB of disk free (16 GB gets Gemma 4 12B, 32 GB Gemma 4 26B A4B). Under about 8 GB gets no suggestion, only **Use a model file I already have**. Four smaller Qwen3 models (smallest 2.5 GB) are under "Choose another" and never suggested. A model too big to suggest but within 70% of memory (with 2 GB for the cache) is usable and marked "Tight: replies may be slow" (e.g. Qwen4 35B A3B on 48 GB), never suggested by itself. Rule: [DEVELOPMENT.md](DEVELOPMENT.md#first-run-models-and-the-summary-helper).

### The summary helper

A second, small model folds long chats and pages into short notes. Only Macs with 20 GB of memory or more download it (both models must fit in memory); on a smaller Mac the chat model writes summaries, a little slower. It loads only when needed and unloads after two minutes idle. If missing, nothing breaks. Details: [DEVELOPMENT.md](DEVELOPMENT.md#first-run-models-and-the-summary-helper).

### Use a model file I already have

For a `.gguf` you already have (e.g. from LM Studio), press **Use a model file I already have** and pick it. Margin links to the file and does not copy it. Margin also finds models in `~/.margin/models` and `~/.lmstudio/models` by itself and then skips the setup screens at first. To point at one file anywhere, start Margin from Terminal with `MODEL=/full/path/to/model.gguf` (e.g. `MODEL=/full/path/to/model.gguf ./desktop.sh`); if that file does not exist, Margin does not look elsewhere. Margin opened from Finder does not see your shell's variables.

### Change the model

Open **Models**, open a model already on this Mac, press **Use this model**. Margin asks once, then restarts the chat model with that file (a big model takes minutes). If the new model does not start or cannot answer, Margin goes back to your previous model and says why on Home. Nothing is deleted or moved: only `server.env` changes, and it is put back by itself. A model switches only when it is checked (downloaded ones against their checksum; a file you brought must really be a model file), fits memory (**tight**, up to 70%, works; more than the Mac has is refused), the disk has room, and nothing else is changing the model or running (a scheduled task or download). It works only in the Margin app, because only the app can restart the model. If you close Margin mid-change, the next start finishes it or goes back before the chat opens.

### See and delete your models later

**Models** in the sidebar (Shift-Command-M) lists the models on your Mac with size, fit ("Fits this Mac", "Tight: replies may be slow", "Needs more memory than this Mac has") and which is **In use**. **Delete** frees disk after you confirm. The model in use cannot be deleted. Deleting a model you chose yourself ("Your own file") removes only Margin's link; your file stays. On a phone-sized window the sidebar lists chats only: reach Models from **Systems > Change model**, the Home notice, or the model name in a chat.

## 5. Quit and uninstall

- **Quit:** Margin menu > **Quit Margin** (or Command-Q).
- **Uninstall:** quit, then drag **Margin** from Applications to the Trash. This keeps your chats and models.
- **Remove everything:** also delete `~/.margin` (chats and models; Finder > Go > Go to Folder). This cannot be undone.

## Optional: Docker features

The sandbox where the model can run code, the Phoenix trace viewer and local web search (SearXNG) run in containers. Install OrbStack (https://orbstack.dev) or Docker Desktop and start it; Margin starts the containers from Home > Systems. Without Docker everything else works; web search then needs a search key (see the release notes).

## Optional: connect Google

The model can read your Gmail, Calendar, Drive, Contacts and Tasks (read-only; Sheets cells can also be changed after you approve each change). You create your own Google client: [google-connector.md](google-connector.md).

## Where your data lives

Everything is on your Mac, in `~/.margin` (0.1.0 used `~/.llama-ui-lab`):

- `chats.db`: your chats and notes; `schedule/`: scheduled jobs; `logs/`: what the app and model server printed
- `models/`: the chat model (downloaded, or a link to a file you have); `models-summary/`: the summary helper (kept apart so it is never used as the chat model)
- `models.json`: installed models (files, which is the drafter and vision file, checksum verified; see [MODELS.md](MODELS.md)). An install from before this file existed is brought over the first time the model starts. If it is missing, damaged, from a newer Margin, or does not list the model, the old search beside the model keeps running (in C sort order).
- `firstrun.json`: which models first run chose, or a download started from Models (those never edit `server.env`), and download progress (a finished download whose file is gone shows "The model file is gone"; "Choose another model" resets it; downloaded files stay)
- `server.env`: model settings saved from Home > Systems and the model file names Margin chose: `MODEL_FILE`, `MTP_FILE` (speed-up drafter), `MMPROJ_FILE` (vision file), `SUMMARY_FILE`. When `MODEL_FILE` is set, the drafter and vision file come only from `MTP_FILE` and `MMPROJ_FILE`: a file merely beside the model is not used, and a missing key means none.
- `switch.json`: the last model change (old and new file names so Margin can go back, state `pending`, `done` or `rolled-back`, why it went back); a `pending` one at start is finished or rolled back before the chat opens
- `active-model.json`: written by `run.sh` before the model starts: the model, drafter and vision file loaded, and where each came from

The first time Margin starts with no store running, it renames `~/.llama-ui-lab` to `~/.margin` (nothing copied or deleted), leaves a link at the old name and writes a `MIGRATED` note inside. If the store is running, it moves nothing and tells you to quit first. If both folders exist, it uses `~/.margin`, warns, and never merges them.

Margin itself sends nothing anywhere; the model runs locally. Google data is fetched only if you connect an account, and the sign-in secret is kept in the macOS Keychain. Chats and logs are not encrypted on disk: treat the folder as private and do not share or commit it.

## Developer builds without the bundled runtime

A build made with `--no-runtime`, or running from source, carries no `llama-server` or Python. Margin then also needs:

1. **llama.cpp**: install Homebrew (https://brew.sh), then `brew install llama.cpp`; check `llama-server --version`. Margin also finds `~/.local/share/llama.cpp/bin/llama-server` or the program named by `LLAMA_SERVER`.
2. **uv** (starts the chat store, fetches Python): `brew install uv`.
3. **A model file**, as above.

Nothing lists what is missing: with a model but no `llama-server` or `uv`, the start fails and the page says "The model server stopped" with the start script's last line (it names what is missing) and **Try again**. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.

## Running from source

You need Node 24, uv and llama.cpp:

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

More in [DEVELOPMENT.md](DEVELOPMENT.md).

## Trouble

- **No Open Anyway button:** double-click Margin once more, then reopen System Settings > Privacy & Security (macOS 12: System Preferences > Security & Privacy > General).
- Logs: Services > Open the logs folder, or `~/.margin/logs` (0.1.0: `~/.llama-ui-lab/logs`).
