# Install Margin

Back to the [README](../README.md) or the [docs index](README.md).

Margin is a chat app that runs an AI model on your own Mac. Your chats stay on your Mac.

**You need:** a Mac with Apple silicon (M1 or newer), macOS 12 or later, and some free disk space (a chat model is 4.6 GB to 32.9 GB). On an Intel Mac, Margin says: "Margin needs a Mac with Apple silicon (M1 or newer). Intel Macs are not supported."

## Which release is this page for?

Two builds are described here. Read the one that matches the file you downloaded.

**Published today: 0.1.0.** This is the only release on the Releases page right now. It does **not** carry its own runtime and it has **no first-run setup screens**. To use it you install `llama.cpp` and `uv` yourself (with Homebrew) and put a model file in a folder. It keeps its data in `~/.llama-ui-lab` and finds models in `~/.llama-ui-lab/models` or in LM Studio's `~/.lmstudio/models`. The steps are in [Release 0.1.0](#release-010-the-one-published-today). Nothing in the later sections (the setup screens, the model download, the Move to Applications page) is in 0.1.0.

**The next release (not published yet).** It carries `llama-server` and Python inside the app, so you install nothing, and it opens a first-run setup that picks a model for your Mac and downloads it. It keeps its data in `~/.margin`. The steps are in sections 1 to 5 below. This is what you get when you build Margin from this repository today, and what the next release will do once it is published. It has not been tried on a clean Mac yet (see [RELEASE.md](RELEASE.md), section C).

If you are not sure which you have: if Margin shows a screen that says it needs `llama-server`, `uv` or a model file, it is 0.1.0. If it opens a screen that says "Margin will set up a model for you", it is the next release.

## Release 0.1.0 (the one published today)

1. **Install llama.cpp.** Install Homebrew from https://brew.sh, then in Terminal run `brew install llama.cpp`. Check it with `llama-server --version`.
2. **Install uv:** `brew install uv`.
3. **Get a model file** (one big file ending in `.gguf`) and put it in `~/.llama-ui-lab/models`. A small one that needs no account is Qwen2.5 3B Instruct (about 2 GB):

        mkdir -p ~/.llama-ui-lab/models
        curl -L -o ~/.llama-ui-lab/models/qwen2.5-3b-instruct-q4_k_m.gguf \
          https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf

   Any other chat model in GGUF form works the same way, in that folder or in LM Studio's.
4. **Download and open Margin.** Download `Margin-0.1.0-mac-arm64.dmg` from the Releases page, open it and drag Margin to Applications. The first time, macOS blocks it because the app is not signed. As the 0.1.0 page said: right-click Margin in Applications, choose **Open**, then **Open** again; or run `xattr -dr com.apple.quarantine /Applications/Margin.app` in Terminal. If macOS still refuses, use the Open Anyway steps in section 3 below, which are the same on every macOS.
5. If something from steps 1 to 3 is missing, Margin shows a setup screen that says what, with **Open the setup guide** and **Try again**. Install it, then press **Try again**. The first start loads the model, which takes a minute or more, and the chat opens.

Moving to the next release later: its first start moves `~/.llama-ui-lab` to `~/.margin` (see "Where your data lives"), so your chats and your model come with you.

## What the next release does

Everything from here to the end of section 4 describes the next release, not 0.1.0.

The path from the download to the first chat, in short: download the file, drag it to Applications, open it once past the macOS block, let Margin suggest a model for your Mac, wait for the download, and the chat opens.

## 1. Download

1. Open the Releases page of the Margin project on GitHub.
2. Under the newest release, download `Margin-<version>-mac-arm64.dmg`. (The `.zip` works too.)
3. Optional: check the download is the real one. In Terminal, run `shasum -a 256 ~/Downloads/Margin-<version>-mac-arm64.dmg` and compare the result with the line for that file in `SHA256SUMS` on the same release page.

## 2. Put Margin in Applications

1. Double-click the `.dmg`. A window opens showing Margin.
2. Drag **Margin** onto **Applications**.
3. Close the window and eject the disk (the small eject button next to it in the Finder sidebar). If you downloaded the zip, double-click it, then drag `Margin.app` to Applications.

If you open Margin straight from the disk image instead, it stops you with "Move Margin to Applications first." and one button, **Move to Applications**. Press it. (The first-run setup only works from Applications.)

## 3. Open it the first time (macOS will stop you once)

Margin is **not signed** with an Apple Developer ID, because that costs money each year and Margin is free. macOS therefore blocks the first open. The app is not broken and macOS has not found a virus: it just does not know who made the app. You do this once.

1. Open **Applications** and double-click **Margin**.
2. A message says Margin cannot be opened (it may say "Apple could not verify..." or "is damaged"). Click **Done** (or **OK**). Do not click Move to Trash.
3. Click the Apple menu, then **System Settings**.
4. In the left list, click **Privacy & Security**.
5. Scroll down to the **Security** section. You will see a line like "Margin was blocked to protect your Mac" with a button **Open Anyway**. (If you do not see it, double-click Margin again, then come back.)
6. Click **Open Anyway**. Enter your Mac password or use Touch ID when asked.
7. A last dialog asks whether you are sure. Click **Open Anyway** again.

Margin opens. From now on, open it like any other app.

Margin also keeps two small programs inside the app (the one that runs the model, and Python). They are signed in a plain way that needs no Apple account. If macOS still blocks one of them, Margin first tries to clear the block itself. If that does not work it shows a page called "macOS stopped part of Margin from starting". That page tells you to press **Open Privacy & Security**, scroll to Security, press **Open Anyway** next to the message about the blocked program, enter your password or Touch ID if asked, then come back and press **Try again**. It is the same Open Anyway button as above.

(Developers can instead run `xattr -dr com.apple.quarantine /Applications/Margin.app` in Terminal.)

## 4. First run: Margin sets up a model for you

A model is the AI itself, one big file. Margin does not ship one, because they are large. The first time Margin opens and finds no model, it looks at your Mac (memory, free disk space, chip), suggests one that fits, and downloads it from Hugging Face when you press the button. Nothing about your Mac leaves it. You never need Terminal, Homebrew or a model file by hand.

The screens, in order:

1. **"Margin will set up a model for you."** A card names the suggested model, its size and why it fits ("a good fit for this Mac's 16 GB of memory"). A line under it says what else comes and how much space you have. Two buttons: **Download <size>** and **Choose another**. Press the download button to accept. The size on the button is the total of everything that will be downloaded.
2. **The summary helper.** On Macs with enough memory, Margin also downloads a second, small model (3.9 GB) that writes chat summaries. The card line says so ("Plus a 3.9 GB helper..."). On other Macs the line says the summary model is skipped or is not mentioned, and the chat model writes the summaries instead. You do not have to decide anything about this.
3. **"Choose another"** (only if you want to). A list of models, each with a name and one line (its size and what it is good for). A model that does not fit your Mac is greyed out and says why. The last row, **Use a model file I already have**, opens a file picker for a `.gguf` file on this Mac. **Back** returns to the suggestion. Picking a row returns you to the first screen with that model suggested.
4. **The download.** The screen says "Downloading <model name>" with a bar, how much is done ("1.2 GB of 7.2 GB"), the speed and the time left. When there are two downloads it says "Step 1 of 2" and then "Step 2 of 2: Downloading the summary helper". Buttons:
   - **Pause** stops the download and keeps what is saved. **Resume** carries on where it stopped.
   - **Cancel** asks once: "Stop and delete the 1.2 GB downloaded so far?" with **Delete** and **Keep downloading**.
   - On the summary helper step the second button is **Skip for now** instead of Cancel. Skipping leaves a working chat; the chat model writes the summaries.
5. **"Checking the download."** Margin makes sure the file is complete and unchanged.
6. **"Starting the model."** The model is loading into memory. This can take a minute, and the screen counts the seconds. Then the chat opens by itself.

You can quit during the download. When you open Margin again it carries on from where it stopped.

**If something goes wrong,** every message says what happened and gives a way forward:

- **Not enough space** before the download: "This needs 13.1 GB free and you have 3.1 GB. Free up 10.0 GB, then press Check again." Free some space, press **Check again**, or press **Choose another** for a smaller model.
- **Your Mac runs low on space during the download:** the download pauses ("Download paused... Your Mac ran low on space. Free up 2 GB, then resume.") and keeps what it has. Free the space and press **Resume**.
- **No internet:** "No internet connection." Connect, then press **Try again**. Or press **Use a model file I already have**.
- **The connection drops:** "The download stopped at 1.2 GB. Nothing is lost." Press **Resume**.
- **The file does not match:** "The downloaded file did not match, so it was thrown away." Press **Download again**.
- **The summary helper does not download:** "Margin will use the chat model for summaries." Press **Continue**. The chat works.
- **The model does not start:** "Your Mac may be short on memory." Buttons: **Try again**, **Choose a smaller model**, **Open the log**. If another program is using what the model needs, the screen says so: close that program, then press **Try again**.
- **Any other download failure:** "Something went wrong with the download. Please try again." with **Try again** and **Use a model file I already have**.

**Opening Margin again later.** Once you have a model, Margin does not show these screens. It opens a page that says "Starting the model" with the seconds so far, and then the chat. If it cannot start, that page says "The model server stopped" (or "The model did not start") with the last thing it logged, where the log is, and a **Try again** button.

The models Margin can suggest (name, file, size and licence are copied from `store/src/chatstore/model_catalog.json`):

| Name | File | Download | Licence | Suggested when your Mac has |
|---|---|---|---|---|
| Gemma 4 E4B | `gemma-4-E4B-it-Q4_0.gguf` | 4.59 GB | Apache-2.0 | 8 or 12 GB of memory |
| Gemma 4 12B | `gemma-4-12B-it-Q4_0.gguf` | 7.22 GB | Apache-2.0 | 16 to 24 GB |
| Gemma 4 26B A4B | `gemma-4-26B-A4B-it-Q4_0.gguf` | 14.62 GB | Apache-2.0 | 32 to 48 GB |
| Qwen4 35B A3B (three files) | `Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf`, `-00002-of-00003.gguf`, `-00003-of-00003.gguf` | 32.9 GB in all | Apache-2.0 | 64 GB or more |

How the suggestion works (`desktop/firstrun/choose.js`, and the same rule in `store/src/chatstore/model_catalog.py`): a model has to fit in 55% of your Mac's memory, and the disk needs room for the file plus 2 GB. Margin suggests the largest one that fits, so a 16 GB Mac gets Gemma 4 12B and a 32 GB Mac gets Gemma 4 26B A4B. A Mac with less than about 8 GB gets no suggestion and is offered **Use a model file I already have**. The four Qwen3 models (4B, 8B, 14B, 30B A3B) are also in the catalog as other choices on the "Choose another" list; they are never the suggestion.

### The second model: the summary model

Margin uses a second, small model to write summaries (it folds long chats and long pages into short notes so they fit). It is separate from the chat model.

- **Which:** Gemma 4 E4B, quantised Q3_K_S (`gemma-4-E4B-it-Q3_K_S.gguf` from `unsloth/gemma-4-E4B-it-GGUF`). It is 3.9 GB (3,862,379,648 bytes) and Apache-2.0 (the `summary` row of `model_catalog.json`).
- **Who is offered it:** only Macs with 16 GB of memory or more, and never together with the smallest chat model (Gemma 4 E4B), because the two would not fit in memory together. Under 20 GB it is offered only when both models and their working memory fit. It also needs its own disk room. The thresholds are `SUMMARY_MIN_RAM` and `wantsSummary` in `desktop/firstrun/choose.js`.
- **When it runs:** only when a summary is needed. Margin loads it then and unloads it after 120 seconds without use, so it takes no memory the rest of the time.
- **If it is missing:** nothing breaks. The chat model writes the summaries instead (slower, and it uses the chat model's memory).

### Use a model file I already have

If you already have a chat model as a `.gguf` file (for example from LM Studio), press **Use a model file I already have** on the setup screen and pick it. Margin links to the file where it is and does not copy it. Margin also finds models in `~/.margin/models` and in `~/.lmstudio/models` by itself, and then does not show the setup screens at all. To point at one file anywhere, start Margin from Terminal with `MODEL=/full/path/to/model.gguf` in front (for example `MODEL=/full/path/to/model.gguf ./desktop.sh` from a source checkout). If that file does not exist, Margin does not look elsewhere. Margin opened from Finder does not see variables from your shell.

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
