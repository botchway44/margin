# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. Your chats stay on your Mac.

**You need:** a Mac with Apple silicon (M1 or newer), macOS 12 or later, and some free disk space. A chat model file is about 2 GB at the smallest and up to 32.9 GB.

## Which release is this page for?

This page is for **Margin 0.2.0**, the current release. It is on the [Releases page](https://github.com/botchway44/margin/releases/tag/v0.2.0) with `Margin-0.2.0-mac-arm64.dmg`, a `.zip` and `SHA256SUMS`. It is not signed and runs on Apple silicon only. Everything it needs is inside the app, so you install nothing: the first time you open it, it suggests a model that fits your Mac and downloads it for you.

In short: download the file, drag it to Applications, open it once past the macOS block, let Margin suggest a model for your Mac, wait for the download, and the chat opens. On an Intel Mac it stops with: "Margin needs a Mac with Apple silicon (M1 or newer). Intel Macs are not supported."

**Still on 0.1.0?** That release needed Homebrew llama.cpp and uv and a model file you put in `~/.llama-ui-lab/models` yourself. Install 0.2.0 over it the same way as below. On its first start, 0.2.0 moves `~/.llama-ui-lab` to `~/.margin`, so your chats and model come with you (see [Where your data lives](#where-your-data-lives)).

## 1. Download

1. Open the [Releases page](https://github.com/botchway44/margin/releases) of the Margin project on GitHub.
2. Under the release, download `Margin-0.2.0-mac-arm64.dmg`. (The `.zip` works too.)
3. Optional: check the download is the real one. In Terminal, run `shasum -a 256 ~/Downloads/Margin-0.2.0-mac-arm64.dmg` and compare the result with the line for that file in `SHA256SUMS` on the same release page.

## 2. Put Margin in Applications

1. Double-click the `.dmg`. A window opens showing Margin.
2. Drag **Margin** onto **Applications**.
3. Close the window and eject the disk (the small eject button next to it in the Finder sidebar). If you downloaded the zip, double-click it, then drag `Margin.app` to Applications.

If you open Margin straight from the disk image, and it has no model to start yet, it stops you with "Move Margin to Applications first." and one button, **Move to Applications**. Press it. (First-run setup only works from Applications.)

## 3. Open it the first time (macOS will stop you once)

Margin is **not signed** with an Apple Developer ID, because that costs money each year and Margin is free. macOS therefore blocks the first open. The app is not broken and macOS has not found a virus: it just does not know who made the app. You do this once.

1. Try to open Margin: open **Applications** and double-click **Margin**. macOS says it cannot verify it: click **Done**. (Do not click Move to Trash.)
2. Open System Settings, Privacy & Security, scroll down to the Security section. You will see '"Margin" was blocked to protect your Mac.' Click **Open Anyway**. (On macOS 12 it is called **System Preferences** > **Security & Privacy** > **General**. If you do not see the line, double-click Margin again, then come back.)

   <img src="images/install-02-open-anyway-button.png" alt="System Settings, Privacy & Security, with the line &quot;Margin was blocked to protect your Mac&quot; and the Open Anyway button" width="380">

3. macOS asks once more. Click **Open Anyway** (not **Move to Trash**, which is the blue button), then enter your password or use Touch ID if asked.

   <img src="images/install-03-open-anyway-dialog.png" alt="The dialog Open &quot;Margin&quot;? with the buttons Move to Trash, Open Anyway and Done" width="380">

These screenshots come from a recent macOS. On older versions the layout differs slightly; the idea is the same.

Margin opens. From now on, open it like any other app. The wording of these messages changes a little between macOS versions; the idea is the same.

Margin also keeps two small programs inside the app (one runs the model, one runs the chat store). They are signed in a plain way that needs no Apple account. If macOS still blocks one of them, Margin first tries to clear the block itself. If that does not work it shows a page called "macOS stopped part of Margin from starting". That page tells you to press **Open Privacy & Security**, scroll to Security, press **Open Anyway** next to the message about the blocked program, enter your password or Touch ID if asked, then come back and press **Try again**. It is the same Open Anyway button as above.

(Developers can instead run `xattr -dr com.apple.quarantine /Applications/Margin.app` in Terminal.)

## 4. First run: Margin sets up a model for you

A model is the AI itself, one big file. Margin does not ship one, because they are large. The first time Margin opens and finds no model, it looks at your Mac (memory, free disk space, chip), suggests one that fits, and downloads it from Hugging Face when you press the button. Nothing about your Mac leaves it. You never need Terminal, Homebrew or a model file by hand.

The screens, in order:

1. **"Margin will set up a model for you".** A card names the suggested model, its size and why it fits ("a good fit for this Mac's 16 GB of memory"). A line under it says what else comes and how much space you have. Two buttons: **Download <size>** and **Choose another**. The size on the button is the total of everything that will be downloaded.

   <img src="images/install-04-screen-a.png" alt="First run: Margin will set up a model for you, with Download and Choose another" width="560">

2. **"Choose another"** (only if you want to). A list of models, each with a name and one line (its size and what it is good for). A model that does not fit your Mac is greyed out and says why. The last row, **Use a model file I already have**, opens a file picker for a `.gguf` file on this Mac. **Back** returns to the suggestion. Picking a row returns you to the first screen with that model suggested.
3. **The download.** The screen says "Downloading <model name>" with a bar, how much is done ("1.2 GB of 7.2 GB"), the speed and the time left. Buttons:

   <img src="images/install-05-progress.png" alt="Downloading Gemma 4 12B with a progress bar, Pause and Cancel" width="560">

   - **Pause** stops the download and keeps what is saved. **Resume** carries on where it stopped.
   - **Cancel** asks once: "Stop and delete the 1.2 GB downloaded so far?" with **Delete** and **Keep downloading**.
4. **A second, small download (some Macs).** Macs with enough memory also download a small helper model (3.9 GB) that writes chat summaries. Then the titles say "Step 1 of 2" and "Step 2 of 2: Downloading the summary helper". On this step the second button is **Skip for now** instead of Cancel. If you skip it, or it fails, the next screen says "The summary helper did not download" and "Margin will use the chat model for summaries." Press **Continue**. The chat works either way.
5. **"Checking the download".** Margin makes sure the file is complete and unchanged.
6. **"Starting the model".** The model is loading into memory. This can take a minute, and the screen counts the seconds. Then the chat opens by itself.

You can quit during the download. When you open Margin again it carries on from where it stopped.

**If something goes wrong,** every message says what happened and gives a way forward:

- **Not enough space** before the download: "This needs 13.1 GB free and you have 3.1 GB. Free up 10.0 GB, then press Check again." Free some space and press **Check again**, or press **Choose another** for a smaller model.
- **Your Mac runs low on space during the download:** the download pauses ("Download paused... Your Mac ran low on space. Free up 2 GB, then resume.") and keeps what it has. Free the space and press **Resume**. If the download had already stopped, the message is "Not enough space... Free up 2 GB, then try again." with **Try again**.
- **No internet:** "No internet connection." Connect, then press **Try again**. Or press **Use a model file I already have**.
- **The connection drops:** "The download stopped at 1.2 GB. Nothing is lost." Press **Resume**.
- **The file does not match:** "The downloaded file did not match, so it was thrown away." Press **Download again**.
- **Any other download failure:** "Something went wrong with the download. Please try again." with **Try again** and **Use a model file I already have**.
- **The model does not start:** the screen says "The model did not start" and gives one of three reasons: "Your Mac may be short on memory."; "Margin could not start it. The log has the details."; or, when another program is using what the model needs, a line telling you to close that program. Buttons: **Try again**, **Choose a smaller model**, **Open the log**.
- **The model file is gone:** the model Margin set up was deleted or moved. The screen says "The model file is gone" with **Download again** and **Choose another model**. Choose another opens the same list as above.

**Opening Margin again later.** Once you have a model, Margin does not show these screens. It opens a page that says "Starting the model" with the seconds so far, and then the chat. If the model cannot start, that page stays and says what went wrong, with a **Try again** button and a **Choose another model** button. The title is "The model server stopped" (with the last thing it wrote in its log), "The model did not start" (after a long wait, with where the log is), or "Could not start" (that one has only **Try again**: a different model cannot help when Margin's own programs could not be launched). **Choose another model** opens the same setup screens as first run, starting from the suggestion (to get a model while you keep using the current one, use **Get another model** in **Models**: see [MODELS.md](MODELS.md)), and keeps any file you already downloaded. If Margin has restarted the model three times and stopped trying, the starting page shows the same **Choose another model** under its status line.

**When no model works.** If there is no model file at all (none was set up, or the one Margin used is gone), or the model will not start and Margin has stopped retrying, Home, New chat and the chat box each show one sentence ("Margin has no model to chat with yet.", "The model file Margin used is gone." or "The chat model will not start.") and one button, **Set up a model**. The button opens the same setup screens. A model that is only loading, or that Margin is still retrying, does not show this: Home keeps its own "Retrying the chat model" line and Restart button. In a browser at `http://127.0.0.1:8123` (not the Margin app) the sentence says "Open the Margin app to set up a model." and has no button, because only the app can open the setup screens.

The models Margin can suggest:

| Name | File | Download | Licence | Suggested when your Mac has |
|---|---|---|---|---|
| Gemma 4 E4B | `gemma-4-E4B-it-Q4_0.gguf` | 4.59 GB | Apache-2.0 | 8 or 12 GB of memory |
| Gemma 4 12B | `gemma-4-12B-it-Q4_0.gguf` | 7.22 GB | Apache-2.0 | 16 to 24 GB |
| Gemma 4 26B A4B | `gemma-4-26B-A4B-it-Q4_0.gguf` | 14.62 GB | Apache-2.0 | 32 to 48 GB |
| Qwen4 35B A3B (three files) | `Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf`, `-00002-of-00003.gguf`, `-00003-of-00003.gguf` | 32.9 GB in all | Apache-2.0 | 64 GB or more |

Margin suggests the largest model that fits your Mac's memory and still leaves 2 GB of disk free, so a 16 GB Mac gets Gemma 4 12B and a 32 GB Mac gets Gemma 4 26B A4B. A Mac with less than about 8 GB gets no suggestion and is offered **Use a model file I already have**. Four smaller Qwen3 models (the smallest is 2.5 GB) are listed under "Choose another" and are never the suggestion. A model that is too big for the suggestion but still fits in 70% of your memory (with 2 GB kept for the cache) is listed as usable with the line "Tight: replies may be slow"; for example Qwen4 35B A3B on a 48 GB Mac. It is never suggested by itself. The exact rule is in [DEVELOPMENT.md](DEVELOPMENT.md#first-run-models-and-the-summary-helper).

### The summary helper

Margin uses a second, small model to write summaries (it folds long chats and long pages into short notes so they fit). Only Macs with 20 GB of memory or more download it, because the two models have to fit in memory together; on a smaller Mac the chat model writes the summaries instead, a little slower. It loads only when a summary is needed and unloads after two minutes without use. If it is missing, nothing breaks. Details for developers: [DEVELOPMENT.md](DEVELOPMENT.md#first-run-models-and-the-summary-helper).

### Use a model file I already have

If you already have a chat model as a `.gguf` file (for example from LM Studio), press **Use a model file I already have** on the setup screen and pick it. Margin links to the file where it is and does not copy it. Margin also finds models in `~/.margin/models` and in `~/.lmstudio/models` by itself, and then does not show the setup screens at first. If that model cannot start, **Choose another model** (on the failure page) and **Set up a model** (in the app) open them. To point at one file anywhere, start Margin from Terminal with `MODEL=/full/path/to/model.gguf` in front (for example `MODEL=/full/path/to/model.gguf ./desktop.sh` from a source checkout). If that file does not exist, Margin does not look elsewhere. Margin opened from Finder does not see variables from your shell. You can change the model later: see [Change the model](#change-the-model).

### Change the model

Open **Models**, open a model that is already on this Mac, and press **Use this model**. Margin asks once, then restarts the chat model with that file (a big model takes minutes to load, and the window says so). If the new model does not start, or loads but cannot answer, Margin goes back to the model you had and says why in one sentence on Home, for example "Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B." Nothing is deleted and no file is moved: only `server.env` changes, and it is put back by itself. A model switches only when it is checked (downloaded models are checked against their checksum; a file you brought yourself or Margin found must be a model file that is really there), it fits this Mac's memory (a **tight** fit, up to 70%, works and says replies may be slow; a model that needs more memory than the Mac has is refused), the disk has room, and nothing else is changing the model. It also waits while a scheduled task or a download is running. The change only works in the Margin app, because only the app can restart the model. If you close Margin in the middle of a change, the next start finishes it or goes back before the chat opens.

### See and delete your models later

Open **Models** in the sidebar (Shift-Command-M). It lists the models on your Mac with their size, how well each fits your Mac's memory ("Fits this Mac", "Tight: replies may be slow", "Needs more memory than this Mac has") and which one is **In use**. Open one to see its details. **Delete** frees its disk space after you confirm. The model Margin is using cannot be deleted: the page says "This is the model Margin is using. Switch to another one first." Deleting a model you chose yourself ("Your own file") removes only Margin's link; your file stays where it is. On a phone-sized window the sidebar lists chats only: reach Models from **Systems > Change model**, from the notice on Home, or by tapping the model name in a chat.

## 5. Quit and uninstall

- **Quit:** Margin menu > **Quit Margin** (or Command-Q).
- **Uninstall:** quit Margin, then drag **Margin** from Applications to the Trash. This keeps your chats and models.
- **Remove everything:** also delete the folder `~/.margin` (it holds your chats and downloaded models). In Finder choose Go > Go to Folder, type `~/.margin`, and drag it to the Trash. This cannot be undone.

## Optional: Docker features

These run in containers: the sandbox where the model can run code, the Phoenix trace viewer, and local web search (SearXNG).

To use them, install OrbStack (https://orbstack.dev) or Docker Desktop, and start it. Margin starts the containers itself from Home > Systems.

Without Docker, everything else still works. Web search then needs a search key instead (see the release notes).

## Optional: connect Google

You can let the model read your Gmail, Calendar, Drive, Contacts and Tasks (read-only; Sheets cells can also be changed after you approve each change). For this you create your own Google client. Follow [google-connector.md](google-connector.md).

## Where your data lives

Everything is on your Mac, in `~/.margin` (0.1.0 used `~/.llama-ui-lab`):

- `chats.db`: your chats and notes
- `schedule/`: scheduled jobs
- `logs/`: what the app and the model server printed
- `models/`: the chat model (downloaded by Margin, or a link to a model file you already have)
- `models-summary/`: the small helper model that writes chat summaries (kept apart so it is never used as the chat model)
- `models.json`: the models installed, with the checksums of what was downloaded (see [MODELS.md](MODELS.md)). `firstrun.json`: which models first run chose, or a download started from Models (those never edit `server.env`) and how far each download got (a finished download whose file is gone is shown as "The model file is gone", and "Choose another model" resets it to choosing; files already downloaded stay)
- `server.env`: model settings saved from Home > Systems, and the names of the model files Margin chose: `MODEL_FILE` (the chat model), `MTP_FILE` (its speed-up drafter), `MMPROJ_FILE` (its vision file) and `SUMMARY_FILE`. When `MODEL_FILE` is set, the drafter and vision file come only from `MTP_FILE` and `MMPROJ_FILE`: a file that merely sits beside the model is not used, and a missing key means the model has none.
- `models.json`: the models installed on this Mac (their files, which one is the drafter and the vision file, whether the checksum was verified). An install made before this file existed is brought over the first time the model starts: a drafter or vision file that was beside the model is recorded for it, so the model starts with the same settings as before. If `models.json` is missing, damaged, from a newer Margin, does not list the model, or the drafter's file name cannot be recorded (spaces, brackets, non-ASCII), the old search beside the model keeps running (in C sort order).
- `switch.json`: the last change of the chat model: the old and the new model file names (so Margin can go back), its state (`pending`, `done` or `rolled-back`) and why it went back. A `pending` one at start is finished or rolled back before the chat opens.
- `active-model.json`: written by `run.sh` just before the model starts: the model, drafter and vision file it loaded, and where each came from

The folder used to be `~/.llama-ui-lab`. The first time Margin starts with no store running, it moves that folder to `~/.margin` in one step (a rename, so nothing is copied and nothing is deleted), leaves a link at the old name so old scripts keep working, and writes a note called `MIGRATED` inside. If the store is still running, it does not move anything and tells you to quit first. If both folders exist, Margin uses `~/.margin`, warns, and never merges them.

Margin itself sends nothing anywhere. The model runs locally. Google data is fetched only if you connect an account, and the Google sign-in secret is kept in the macOS Keychain.

Chats and logs are not encrypted on disk. Treat the folder as private. Do not share it or commit it.

Models you put in `~/.margin/models` are found by Margin at start.

## Developer builds without the bundled runtime

A build made with `--no-runtime`, or running from source, does not carry `llama-server` or Python. Then Margin also needs these on your Mac:

1. **llama.cpp.** Install Homebrew from https://brew.sh, then in Terminal run `brew install llama.cpp`. Check with `llama-server --version`. Margin also finds a build in `~/.local/share/llama.cpp/bin/llama-server` or the program named by the `LLAMA_SERVER` environment variable.
2. **uv** (starts the chat store and fetches Python for you): `brew install uv`.
3. **A model file**, as in "Use a model file I already have" above.

There is no setup page that lists what is missing. With no model, first run opens as usual. With a model but no `llama-server` or `uv`, Margin goes to "Starting the model", the start fails, and the page says "The model server stopped" with the last line the start script wrote (it names what is missing) and a **Try again** button. Install what it names, then press **Try again**. Margin looks in your PATH, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`.

## Running from source

For developers. You need Node 24, uv, and llama.cpp (see Developer builds above):

    cd ui/apps/chat && npm ci && npm run build
    cd ../../.. && ./run.sh        # then open http://127.0.0.1:8123
    ./desktop.sh                   # or the desktop app

More in [DEVELOPMENT.md](DEVELOPMENT.md). Building a release: [RELEASE.md](RELEASE.md).

## Trouble

- **There is no Open Anyway button:** double-click Margin once more, then open System Settings > Privacy & Security again (macOS 12: System Preferences > Security & Privacy > General).
- Logs: Services > Open the logs folder, or `~/.margin/logs` (0.1.0: `~/.llama-ui-lab/logs`).
