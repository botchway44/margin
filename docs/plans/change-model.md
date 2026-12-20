# Plan: change the chat model from inside Margin (C-156)

Maintainer, 2026-12-13, after a trace showed that once first run is over a person cannot move from Qwen to another model inside the app: **"LETS ADD THAT FUNCTIONALITY PLEASE"**.

Maintainer, same day, with a screenshot of the main app (sidebar: Home, New chat, Search, Scheduled, Updates, Systems, Memory, Projects, Settings, and no Models): **"when they bypass into the app we need to give them a way"**.

This plan replaces section 5 of [zero-setup-first-run.md](zero-setup-first-run.md) ("Settings > Model ... is C-156"). Risk: **HIGH**. It restarts the model server, writes `server.env`, downloads large files and deletes them. Every HIGH slice needs an Opus review before it merges.

## 0. What "done" looks like to someone who is not technical

1. Margin opens and there is no model that works. Home, New chat and the chat box show one sentence and one button: **Set up a model**. The button opens the same chooser as first run. No screen ends with only "Try again".
2. **Models** is always in the sidebar. It lists the models on this Mac. The one in use is marked, and each one says whether it fits this Mac.
3. **Get another model** opens the chooser. It suggests a model for this Mac and lists the others, with the same rule and the same numbers as first run. The person picks one. Margin downloads it, shows progress and checks it against its checksum.
4. **Use this model** asks once, then restarts the chat model with the new file. If the new model does not start, Margin goes back to the old one and says why in one plain sentence.
5. Deleting a model gives the disk space back. The model in use cannot be deleted.

## 1. Facts checked on `main` (file:line, 2026-12-13)

| Fact | Where |
|---|---|
| llama-server runs in single-model mode (`-m "$MODEL"`). There is no router mode, so there is no `POST /models`. | `run.sh:301` |
| llama-server also serves the chat page (`--path "$DIST"`). With no model running there is no chat page, and the desktop shows `starting.html`. | `run.sh:157,306`; `desktop/main.js:120,443` |
| `server.env` is read once when the server starts. Only some keys are allowed: the settings keys and `MODEL_FILE` / `SUMMARY_FILE`. | `run.sh:52-69` |
| `MODEL_FILE` is looked up only inside `~/.margin/models`. Without it, the legacy Qwen4 path is used, then the first `.gguf` by `LC_ALL=C sort` in MODELS, `~/.margin/models`, `~/.lmstudio/models`, `~/.cache/llama.cpp`, `~/Library/Caches/llama.cpp`. | `run.sh:86-116` |
| The drafter is whichever `mtp*.gguf` comes first in the model's folder, and vision is whichever `mmproj*.gguf` comes first. Nothing ties either file to the chat model. | `run.sh:117-119` |
| The summary model is one global file: `SUMMARY_FILE` in `~/.margin/models-summary`, else a hard-coded gemma-4-E4B path. | `run.sh:124-127` |
| There is one catalog file, read by Python and JS: 4 ladder tiers (small/medium/large/xl), 4 `alt` Qwen3 entries, and 1 summary entry. Each file has bytes and a sha256. **No entry lists a drafter or a vision file.** | `store/src/chatstore/model_catalog.json`; `model_catalog.py:40-87`; `desktop/firstrun/choose.js:20-36` |
| The fit rule is that a model fits when its bytes are at most 55% of RAM, with room for the download plus 2 GB. **On the owner's 48 GiB Mac, Qwen4 35B A3B (32.9 GB) does NOT fit by this rule (the limit is 28.3 GB).** | `model_catalog.py:98-105`; `choose.js:41-48` |
| The download queue (`DownloadManager`) is checksummed, resumable and handles shards. It takes catalog ids only and **writes `MODEL_FILE` when the chat item is `done`**. | `downloads_api.py:97-106,248-252` |
| `POST /api/downloads/start {id, summary?}` needs the page token. Only `desktop/firstrun/driver.js` calls it. | `downloads_routes.py`; `server.py:648-649` |
| A restored `done` item is never checked to see whether its files still exist. | `downloads_api.py:66-89` |
| Configure (Systems > Chat model) saves the whole `server.env`. **It keeps only the CONFIG keys plus `MODEL_FILE`/`SUMMARY_FILE`, so any new key is dropped on Save.** | `desktop/services/controller.js:79-131,543-552` |
| The model restarts through the control panel: `act('model','restart', quiet)`. `panelBusy` keeps the watchdog away only while `act` runs. | `controller.js:394-505,529-560` |
| `startRoute` sends the person to first run only when `checkSetup` finds no model file in any of the folders above. | `desktop/firstrun/gate.js:9-14`; `desktop/lib.js:150-153,266-281` |
| When the model will not start, the failure screen has only **Try again**. | `desktop/starting.html:28-32`; `desktop/startup.js:43-48` |
| Models in the sidebar, "Manage models" and the `/models` page are upstream router-mode screens behind `showModelsManager` and `enableDiscoverModels` (both off by default). In single mode the selector button is a label that does nothing. | `ui/.../stores/ui.svelte.ts:114-134,185`; `settings.constants.ts:171-185`; `ModelsSelector.svelte:363-388`; `routes/models/+page.svelte` |
| `model_catalog.search()` (Hugging Face search) exists, but no route uses it. | `model_catalog.py:191-234` |

## 2. How a person ends up in Margin without a working model (traced, every path)

| # | Path | What they see after it | Dead end? | Fixed in |
|---|---|---|---|---|
| B1 | Any `.gguf` already in `~/.lmstudio/models`, `~/.cache/llama.cpp`, `~/Library/Caches/llama.cpp` or the legacy Qwen4 path. `checkSetup` finds it, so first run never shows, and run.sh loads the first file **by sort order**. That file may be an embedding model, a model too big for the Mac, or one the person never chose. | The app opens with that model, or fails with "The model server stopped" (B4). | Yes: there is no way to choose. | S1 (if it fails), S3 (a notice on Home plus Models), S4 (switch) |
| B2 | First run, "Use a model file I already have". | The app opens with that file. | Yes, for changing it later. | S3, S4, S5 |
| B3 | First run, summary model skipped or failed. | Chat works. The summary model is never offered again. | Yes: the summary model can only be set up during first run. | S5 (Models shows "Summary model: not set up", with Get it) |
| B4 | The model file exists but will not load: too big, needs a newer llama.cpp, or a damaged own file. `startRoute` sends the person to the chat, run.sh exits, and `showFailure('exited')`. Or the watchdog gives up ("keeps stopping"). | `starting.html` with **Try again** only. | **Yes.** | S1 |
| B5 | The model file was deleted by hand, or `MODEL_FILE` points to a missing file, and another `.gguf` exists elsewhere. | run.sh silently loads that other file, and nothing says so. | Hidden. | S1 (store says "missing"), S3 (Home notice) |
| B6 | Same as B5 with no `.gguf` anywhere. First run shows, but `firstrun.json` still says `done`, so the machine jumps to "starting". | "The model did not start". Try again loops. Only "Choose a smaller model" gets out. | Almost. | S1 (`done` with missing files becomes `failed`, "The model file is gone") |
| B7 | The model loads but every request fails ("Running but failing"). | Home shows a red dot and Restart. Restarting the same file does not help. | Yes, for changing it. | S3 (Systems > Chat model gets "Change model"), S4 |
| B8 | The model died after the page loaded, and the watchdog gave up after 3 restarts. | The chat page stays, and every send fails. | Yes. | S1 (the notice in the chat box) |
| B9 | Started from source (`./run.sh`, browser at :8123). | No first run ever. | Out of scope: the app is the desktop app. The Models page still lists the models and says "Change the model from the Margin app." | S3 |
| — | Closing the window during first run, Escape, a second window, opening from the disk image. | Closing the window quits the app (`main.js:678`). Reopening runs `startUp`, so first run shows again. A second window focuses the first one (single-instance lock, `main.js:592-601`). The disk image shows the "Move to Applications" screen first (`gate.js:29-31`). First run has no Skip or Escape. | No. | Nothing to fix. S1 adds a test that each one still lands in first run. |

## 3. Decisions (made here, so builders do not have to)

### 3.1 ONE chooser: the first-run page, in two modes

- The chooser is `desktop/firstrun/firstrun.html` with `machine.js`, `copy.js` and `choose.js`, and nothing else. It is a `file://` page in the desktop app, so it works when llama-server is down. A Svelte copy could not, because llama-server serves the Svelte page.
- It gets a `mode`: `firstrun` (today) or `change` (from inside the app). Both modes show the same screens (suggest, choose, progress, checking, failed) with the same words. In `change` mode, the end of a download is "**Gemma 4 12B is ready.**", with **Use this model** (primary) and **Not now**. It does not start the model by itself.
- From inside the app it opens as a **modal child window** of the main window (`parent: win, modal: true`), the size of Settings. Closing it (its **Close** button, Escape, or the window close) always returns to the chat. Back works, and a download keeps running in the store after the window closes.
- The Svelte UI never decides fit itself. The Models page reads the fit of each entry from the store (`model_catalog.py`, the Python twin of `choose.js`). The existing two-language table test keeps the twins equal, and the new rules are added to it (3.4).

### 3.2 Catalog first

- Only catalog entries can be downloaded or switched to. Every file has bytes and a sha256 in `model_catalog.json`.
- The 4 Qwen3 `alt` entries are already there. In the in-app list they appear with the ladder entries, sorted by size (the `alt` tier stays "never the suggestion").
- **No new families in this plan.** The catalog already covers 2.5 GB to 32.9 GB. An entry is added only when a builder has read its bytes and sha256 from the Hugging Face tree API (`https://huggingface.co/api/models/<repo>/tree/main`, where `lfs.oid` is the sha256 and `lfs.size` the bytes) and the opt-in test `MARGIN_NETWORK_TESTS=1` passes. **Never type a hash by hand or copy one from a model card.**
- Custom Hugging Face models are a later slice (S6), off by default. See section 9.

### 3.3 Drafter, vision and summary are bound to the model, never guessed

- The catalog schema gains optional `drafter` and `vision` objects on a chat entry, each `{name, bytes, sha256}`, from the **same repo**. They are downloaded and checked with the model, and count in its size and disk check.
- S2 builder task: for each of the 8 chat entries, read the repo tree. If it has `mtp*.gguf` or `mmproj*.gguf`, record the name, bytes and sha256 from the API. If not, record nothing. Today that probably means vision for the Gemma 4 repos and nothing for the Qwen3 repos. The Qwen4 drafter the owner runs must be traced to its source repo. If that repo is not the entry's own repo, the catalog entry gets no drafter, and the owner's existing setup keeps its drafter through the installed manifest (3.5, source `found`).
- `server.env` gains two keys: `MTP_FILE` and `MMPROJ_FILE`. They use the same name check as `MODEL_FILE`, are looked up only in `~/.margin/models`, and are added to run.sh's allowed list.
- **run.sh rule:** when `MODEL_FILE` is set, the blind `mtp*`/`mmproj*` search is **skipped**. `MTP` comes only from `MTP_FILE` and `MMPROJ` only from `MMPROJ_FILE`. A missing key means none: the drafter is off (`DRAFTER=off`, as at `run.sh:164`) and images are off. With no `MODEL_FILE` (legacy or auto-found), today's search stays as it is, so the owner's current setup does not change.
- The store always writes `MODEL_FILE`, `MTP_FILE` and `MMPROJ_FILE` together, in one locked write. A key the new model does not have is **removed**, never left pointing at the old model's file.
- `controller.js` `FILE_KEYS` and `keptFileNames`, and `desktop/lib.js` `modelFileName`, gain the two keys. Otherwise Configure > Save drops them.
- In Systems > Configure, the drafter control shows "This model has no drafter" and is disabled when the active model has none. It is never a switch that does nothing.
- **Summary model: stays one global setting.** It is loaded on demand and unloaded after `SUMMARY_IDLE`, so it costs no memory while idle, and it summarizes text for any chat model. A per-tier summary model would double the downloads for no gain. Switching the chat model does not touch `SUMMARY_FILE`. The Models page shows the summary model as its own row ("Summary model"). It can be set up there if it was skipped (B3), using the existing `wantsSummary` rule.

### 3.4 Fit: three bands, the same in both languages

- **Good fit:** `fits()` as today (bytes at most 55% of RAM). Only these can be the suggestion.
- **Tight:** bytes plus `CACHE_ALLOWANCE` at most **70%** of RAM. These can be chosen and used, and the row line says "Tight: replies may be slow."
- **Too big:** above that. The model can be neither downloaded nor switched to. The row line says "Needs more memory than this Mac has."
- On a 48 GiB Mac, the owner's Qwen4 (32.9 GB) is Tight (limit 36.1 GB), so it stays usable. Without this band the new screens would refuse the model the owner uses every day. See owner question Q1.
- The disk check is unchanged: what is still to download plus 2 GB (`has_room`).
- Add the band function to `model_catalog.py` and `choose.js` as `fit_band`/`fitBand`, and add both to the existing table test (`test_model_catalog.py`, `firstrun-choose.test.js`). Add rows for 8, 16, 32, 48 and 64 GiB.
- The store reads RAM itself: `os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")`. Verify this on macOS, and if it fails use `sysctl -n hw.memsize`. It reads disk with `shutil.disk_usage` and the chip with `platform.machine()`. An unreadable value refuses with the existing UNREADABLE sentence and is never guessed.

### 3.5 The installed-models manifest

- New file `~/.margin/models.json`, written atomically (`write_atomic`). A damaged file is rebuilt from a scan, never trusted. It is owned by the new store module `models_installed.py`.
- Each entry: `{id, label, source: "catalog"|"own"|"found", files: [names, shards in order], drafter?, vision?, bytes, verified: bool}`.
  - `catalog`: written when the last file of a download passes its sha256. `verified: true`.
  - `own`: from "Use a model file I already have" (the link in `models/`). `verified: false`, labelled "Your own file".
  - `found`: what run.sh actually loaded when nothing chose it (B1, the owner's legacy Qwen4). It is recorded from `active-model.json` (below), including the drafter and vision paths run.sh found beside it, so it can be switched back to. It is linked into `models/` the same way `use_existing_file` links a file, and labelled "Found on this Mac".
- **What is running** is written by run.sh, not guessed. Just before it starts llama-server, run.sh writes `~/.margin/active-model.json` (temp file then `mv`) with the resolved model, drafter and vision files and their sources. The store reads only that file. It never infers from a port.
- A catalog entry is installed only when **every** shard, plus its drafter and vision files, is verified. The manifest lists shard 1 as `MODEL_FILE`. llama-server loads the rest from there.
- **Delete** (`POST /api/models/delete {id}`):
  - It is refused for the active model ("This is the model Margin is using. Switch to another one first."), for the rollback target while a switch is pending, and while that entry is downloading.
  - `catalog`: it removes every shard and its drafter and vision files, unless another installed entry lists the same file.
  - `own`/`found`: it removes **only the link**, never the person's own file. The confirm says so.
  - It answers with the bytes freed.

### 3.6 How a switch is made safely

Only the desktop app runs a switch, because the restart is the desktop's job (`controller.js`). The order is:

1. **The page asks.** The UI calls `desktop.services.run('switch-model', {id})`. Nothing writes files from the page.
2. **The controller holds the watchdog off.** It is a new `act('model','switch')` inside `run()`, so `panelBusy` covers **the whole switch, including the wait**. Without that, the watchdog restarts a failing new model three times instead of rolling back.
3. **The store prepares** (`POST /api/models/switch {id}`, which needs the page token AND the desktop pairing token `x-bridge-token`, as `/api/changes/approve` does). It refuses with a plain sentence when:
   - the entry is not installed and verified, or the target is already active;
   - it is Too big, or the RAM reading is unreadable;
   - another switch is pending ("Margin is already changing the model.");
   - a scheduled task is running ("A scheduled task is using the model. Try again when it finishes."). The builder finds the one source of truth for running jobs in `tasks.py`/`runlog.py`.

   Otherwise, inside `env_lock`, it writes `switch.json` (`{from: {MODEL_FILE, MTP_FILE, MMPROJ_FILE}, to: {...}, state: "pending", at}`), then the three keys, as one locked step. The model's own words for the person come from the catalog label.
4. **A reply is being written** (a busy `/slots` slot, as in `model_activity.py`). The confirm dialog the page shows before step 1 says "A reply is being written. Switching stops it." It is one question with two buttons, **Switch** and **Cancel**.
5. **Restart:** `act('model','restart', quiet=true)`. The main window shows the loading screen "Switching to Gemma 4 12B" and the seconds so far (`starting.html`, `showStatus`).
6. **Health:** the controller waits for the store's `/api/model/health` to say `ok` (the C-119 rule: "running" means it answers). A new `POST /api/model/health/check` (desktop pairing token) forces one probe now instead of waiting out the 30 s gap. `loading` keeps waiting. The wait ends at `READY_TIMEOUT_MS` (15 min today, `main.js:48`).
7. **Commit:** on `ok`, `POST /api/models/switch/commit`. The store sets `switch.json` to `done`, updates `models.json` `active`, and logs it. The window loads `#/home`.
8. **Rollback:** on `down`, `failing`, timeout, or run.sh exiting:
   - `POST /api/models/switch/rollback` rewrites the `from` keys under the lock.
   - The controller restarts and waits again.
   - `switch.json` keeps `{state: "rolled-back", reason}`, and Home shows one line once: "Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B. <reason>". Today first run's "The model did not start" (`copy.js:170-179`) only tells a foreign program on the port from "could not start" and "short on memory". Move that logic into ONE shared function, `desktop/firstrun/start-reason.js`, used by first run and by the rollback, and extend it from the last lines of `llama-server.log` with two more reasons: needs a newer llama.cpp (`unknown pre-tokenizer`, `unknown model architecture`), and the file could not be read. A raw log line is never shown.
   - If the old model also fails, the failure screen shows **Set up a model** (S1). That is never a dead end.
9. **A crash in the middle:** if the app quits while `switch.json` is `pending`, the next `startUp` sees it. It runs steps 6 to 8 before `openChat`, so a half-done switch is always either committed or rolled back.
10. **What else happens:**
    - In-flight chat streams end. The chat page already reports a failed send, and the person resends.
    - Background model work (presummary, catch-up) steps aside through `model_gate.py`, which treats `switch.json pending` like "interactive".
    - `model_retry.py` must not count the planned downtime as failures. It reads the same pending state.
    - The summary model is a separate process and is not touched.
    - A running download goes on, because it only writes to disk.
    - **One at a time:** one download (the existing `DownloadBusy`) and one switch (`switch.json pending` plus the store lock). A model that is still downloading is not installed, so it cannot be switched to.
11. **Logs:** `sourcelog` gets a new source `models` with events like `switch.start`, `switch.ok`, `switch.rollback`, `delete`, `manifest.rebuilt`. Each event carries ids, bytes, seconds and outcomes only. It never carries a path or a log line.
12. `CONTEXT` and the other Configure settings are kept as they are. If a switch fails for memory, the rollback sentence adds "A smaller context (Systems > Chat model > Configure) may help."

**As built in S4 (where it differs from the text above):**
- `verified` means a downloaded (`catalog`) model passed its checksum. A model the person brought (`own`) or Margin found has no checksum, so it must be a GGUF file that is really there (otherwise the owner's own Qwen4, source `found`, could never be switched back to).
- A paused download does not block a switch; one that is fetching or checking does (409).
- The old values are saved in `switch.json` BEFORE `server.env` changes. A model with no `MODEL_FILE` in `server.env` (found by run.sh) is pinned by name for the way back, so going back never depends on how files sort.
- The rollback reason is a code (`model_switch.REASONS`) chosen from the lines `llama-server` wrote during that start, not free text. `start-reason.js` shared with first run is not part of S4; the reasons live in `desktop/services/model-switch.js`.
- Recovery at start: finished when the new model is the one answering (or still loading), otherwise rolled back; the old model is restarted only if it is not already answering.
- Closing the window or quitting is the cancel: the next start recovers. There is no separate cancel button on the loading screen.
- Going back is asked for with backoff (doubling, at most 30 s between tries) for up to 10 minutes, and the commit for up to 2 minutes, so a store that is only restarting costs nothing. If the store never takes the rollback the person sees the failure view (what happened, close and open Margin: the next start finishes going back), never the chat. The record stays `pending` until it does.
- A switch holds only the MODEL's watchdog, never the store's: the store may crash while the new model loads and must come back for the switch to finish or go back. Restart and Stop of the model or the store are refused while a switch runs.
- Recovery waits (up to 30 s) for the desktop app to pair with the store before it asks, and gives up on a surviving server that goes down.
- The memory check counts the drafter and vision file that will be loaded, and a downloaded drafter or vision file that was never checked (or changed size) is left out. `prepare`, `commit` and `rollback` read and write `server.env` under its own lock.
- **Lock order** (every writer): `switch.json`, then `server.env`, then `models.json`. The download manager and the scheduler are asked BEFORE any of these is taken, never while one is held (a finishing download holds the manager's own lock and then waits for `server.env`). `prepare` asks once before its locks and once more after the record is written (a download that began in between withdraws the switch, silently); `record_catalog` looks for the model's files under the `server.env` lock, the same lock a delete holds while it removes them, so a download that finished during a delete binds nothing; a delete compares file names without regard to letter case, as the Mac's disk does.

### 3.7 "No usable model" in the main app (owner addition A)

- **The store decides, never a guess.** New `GET /api/models/state` returns `{state: ok | loading | no-model | missing-file | failing | down, words}`. It is built from `active-model.json`, the existence of `MODEL_FILE` in `models/`, and `/api/model/health`. Retrying stays as it is (C-172).
- **One shared component, `ModelSetupNotice.svelte`.** It shows one sentence and one button. It replaces the empty chat on Home and New chat, and it takes the place of the chat box's input:
  - `no-model`: "Margin has no model to chat with yet." **Set up a model**
  - `missing-file`: "The model file Margin used is gone." **Set up a model**
  - `down`, after the watchdog gave up (B8): "The chat model will not start." **Set up a model**
  - `failing`, and `down` while retries are still running: the existing Home line and Restart (C-172) stay as they are. The notice does not replace them.
- **Set up a model** calls a new IPC `desktop.models.openChooser({reason})`, which opens the chooser (3.1). With no working model it runs in `firstrun` mode: a finished download is written as `MODEL_FILE` and the model starts, exactly as first run does today.
- **Desktop side (B4, B6):** the failure screens (`starting.html` `failed` view, and the watchdog's "keeps stopping" status) get a second button, **Choose another model**, which loads the chooser in the main window. `startUp` also asks the store for `/api/models/state` first. `missing-file` or `no-model` goes straight to the chooser instead of waiting 15 minutes.
- The store gains `POST /api/downloads/choose-again` (page token). It sets `firstrun.json` back to `choosing` and keeps the verified files, so a reopened chooser with an old `done` does not jump to "starting". `_restore` marks a `done` item whose files are gone as `failed` with "The model file is gone. Download it again."

### 3.8 Models in the sidebar (owner addition B), and the router-only dead ends removed

- Sidebar entry **Models**, placed after **Systems**. It is always shown, with no setting. The shortcut `open-models` (Shift+Cmd+M, already in `shortcut-registry.ts:43`) now goes to `/models`, and `SidebarAction.MANAGE_MODELS` navigates instead of opening a dialog.
- **The Models page (`/models`), a new store-backed page:**
  - Header: "Models", with one line: "The models on this Mac. Margin uses one at a time."
  - Rows: label, then one line (size · fit band · "In use" / "Your own file" / "Found on this Mac"), and a `StatusDot` (green = in use and answering, as from `model-health.ts`). The Summary model row comes last.
  - Clicking a row opens `/models/<id>`. That page shows the model's details, **Use this model** (from S4) and **Delete** (red, asks first). Nothing expands in place.
  - **Get another model** opens the chooser in `change` mode.
  - It uses `Loadable` and `SkeletonRows`, with no "Loading…" text.
- **Removed (no stubs):**
  - the settings `showModelsManager`, `enableDiscoverModels`, and the Discover lock on `useHuggingFaceHub` (keep that setting only if something besides Discover reads it; the builder greps);
  - `DialogDiscoverModels`, the `ModelsManager*` components, `ModelsManagerModelDrawer`, and `uiStore.openModelsManager` / `isDiscoverEnabled` / `isModelsManagerShown`;
  - the router-only paths in `ModelsSelector`;
  - their tests.

  A saved `true` for a removed setting is ignored.
- `ModelsSelector` in single mode: clicking the label opens `/models`. It is a real button with focus and hover. It is never a label that looks clickable.
- Systems > Chat model gets a **Change model** link to `/models`, next to Configure (B7).
- Home shows a one-time notice for a model Margin picked by itself (B1, source `found` with no `MODEL_FILE`): "Margin is using <name>, found on this Mac." with the button **Models**. It is dismissed for good once clicked or closed (kept in `prefs`, never `localStorage`).

### 3.9 Store API (all new routes listed in the `server.py` header docstring)

| Route | Auth | Body / answer |
|---|---|---|
| `GET /api/models` | read, like `/api/downloads/status` | `{active, installed: [...], summary, switch: null or {state, from, to, reason}}` |
| `GET /api/models/catalog` | read | each entry with `{id, label, bytes, band, room, installed, words}`, plus the `choose()` suggestion for this Mac |
| `GET /api/models/state` | read | 3.7 |
| `POST /api/models/delete {id}` | page token, refused on the read channel | `{freedBytes}` or 400/409 with a sentence |
| `POST /api/models/switch {id}`, `/switch/commit`, `/switch/rollback` | page token **and** `x-bridge-token` | 3.6 |
| `POST /api/model/health/check` | `x-bridge-token` | the health answer |
| `POST /api/downloads/start {id, summary?, use?}` | as today | `use` defaults to `true` (first run). Change mode sends `false`, so `_name_the_file` is skipped and the item is saved with `use`. |
| `POST /api/downloads/choose-again` | page token | 3.7 |

- Validate at the edge (the route modules). Answers are plain sentences and never a key name.
- New modules, each under 300 lines: `models_installed.py`, `models_routes.py`, `model_switch.py`, `model_fit.py` (if `model_catalog.py` would pass 300).
- Every switch, delete and download writes to the `models` log (3.6.11).

### 3.10 Desktop changes

- `desktop/services/controller.js`:
  - a `switch-model` action (3.6), which can be called from the page through `fromPage`;
  - `FILE_KEYS` gains `MTP_FILE` and `MMPROJ_FILE`.

  If that puts the file over about 600 lines, put the orchestration in a new module, `desktop/services/model-switch.js`.
- `desktop/firstrun/{machine,copy,driver,bridge}.js`:
  - `mode` (`firstrun` | `change`);
  - the "ready" screen with **Use this model**;
  - the chooser can open in a child window;
  - the sender check is still `isFirstRunUrl`.
- `desktop/main.js`:
  - `openChooser` IPC (main window, chat page only);
  - the pending-switch check in `startUp`;
  - **Choose another model** on the failure screens;
  - `/api/models/state` before the 15-minute wait.
- `desktop/preload.js`: `desktop.models.openChooser` for the chat page only.
- `run.sh`:
  - the `MTP_FILE`/`MMPROJ_FILE` keys and the "MODEL_FILE set means no blind search" rule;
  - writing `active-model.json`.
- `desktop/lib.js`: `modelFileName` mirrors the new keys.

## 4. Tests (RED first, every one)

**Store** (`store/tests/`, fake fetch, `MARGIN_CATALOG_FILE` / `MARGIN_DOWNLOAD_BASE` test catalog, temp data folder):
- Download in change mode does not write `MODEL_FILE`, and first-run mode still does.
- A checksum mismatch leaves no installed entry and no final file.
- No disk space is refused before anything is fetched. Too big is refused, with its sentence.
- A RAM reading of NaN, 0 or missing is refused as unreadable.
- The switch writes all three keys in one locked write, and removes `MTP_FILE` when the new model has none.
- A concurrent switch is refused (409). A switch while a scheduled task runs is refused.
- Rollback restores exactly the `from` keys, byte for byte, and other lines in `server.env` are kept.
- Deleting the active model is refused, and so is deleting the rollback target while pending. Deleting `own` removes only the link (the target file still exists). Deleting a shared drafter is kept while another entry uses it.
- A damaged `models.json` is rebuilt, never trusted.
- `done` with missing files restores as `failed`.
- `/api/models/state` returns each of its 6 states.
- The switch routes without `x-bridge-token` answer 403.
- A log line holds no path: a grep of the `models` log for `/` finds nothing.
- The Python and JS fit table is equal.

**run.sh** (`store/tests` or `desktop/test` shell harness with a fake `llama-server` that records its argv):
- With `MODEL_FILE` set and an unrelated `mtp-x.gguf` in `models/`, the argv has **no** `--spec-draft-model`.
- With `MTP_FILE` set, it has it.
- With no `MODEL_FILE`, the argv is unchanged from today (legacy layout fixture).
- `active-model.json` is written, and matches the argv.

**Desktop** (`node --test`):
- The `switch-model` happy path.
- A new model that never answers leads to rollback, a second restart, and `rolled-back` with a reason.
- A new model that exits at once leads to rollback.
- The old model also failing leads to the failure screen with **Choose another model**.
- The watchdog does not restart during a switch (`partWanted` false for its whole length).
- A pending switch at `startUp` is resolved.
- `config-set` keeps `MTP_FILE`/`MMPROJ_FILE` (extend `services-config.test.js`).
- The machine in `change` mode reaches "ready" without `wantsModel`.

**UI unit** (vitest): `ModelSetupNotice` for each state; the Models page rows from a fixture shaped like the real `GET /api/models`; the selector opens `/models`; the shortcut registry test passes with the new destination; no test references the removed flags.

**e2e** (`desktop/test/*.mjs`, real Electron, `support/fake-hf.mjs`, `support/fake-llama.mjs`, a test catalog of tiny fake `.gguf` files, temp `MARGIN_DATA_DIR`, test ports, **never 8123/8124, never a real download**), at **1440, 1024, 768 and 390**. Each width asserts no horizontal overflow, that the nav is right, and that tap targets are at least 44 px on touch widths:
- `models-no-model.mjs`: B4 and B6 end on the chooser, and the notice's **Set up a model** leads to download and chat.
- `models-page.mjs`: Models in the sidebar, rows, the row page, delete (refused for the active model).
- `models-switch.mjs`: switch ok; a switch to a fake model that exits ends in rollback and the Home sentence.
- `models-get-another.mjs`: change mode, then download, checking, ready, **Use this model**.
- `firstrun-bypass.mjs`: each row of section 2 lands where the table says.

**Mutation checks** (back the file up and restore it, never `git checkout`):
- Remove `panelBusy` from the switch, and the watchdog test goes red.
- Drop the "skip blind search" rule, and the argv test goes red.
- Remove `MTP_FILE` from `FILE_KEYS`, and the config test goes red.
- Let delete accept the active id, and the delete test goes red.
- Skip the sha256 check in change mode, and the mismatch test goes red.

**Positive controls:** before trusting "no `--spec-draft-model`", run the argv test once with `MTP_FILE` set and see it appear. Before trusting "no path in the log", plant one path and see the grep find it.

Commands are in AGENTS.md section 3. Run `npx svelte-check` (0 errors) and `scripts/typecheck.sh` (baselines must not grow).

## 5. Docs that change (in the slice that changes the behaviour)

- `docs/INSTALL.md`:
  - line 104 ("then does not show the setup screens at all") gains "change it later in Models";
  - line 134 lists the new keys and `models.json` / `active-model.json` / `switch.json`;
  - the first-run section says the same chooser opens from Models.
- A new `docs/MODELS.md` ("Change the model"): open Models, get another, use it, what happens if it fails, delete, the three fit bands. Linked from the README feature list.
- `docs/UI-CHANGES.md`: Models in the sidebar, the removed router screens, the setting keys removed.
- `docs/plans/zero-setup-first-run.md`: lines 8, 35 and 120-122 point here.
- `docs/DEVELOPMENT.md`: the fit rule section gains the Tight band.
- `docs/ARCHITECTURE.md`: the store routes.
- Comments:
  - `run.sh:52,81-86,117-119`;
  - `controller.js:107` ("The dialog never sets them");
  - `downloads_api.py:12` ("written to server.env when each item is done": only in first-run mode now);
  - `model_catalog.py:39` ("alt (screen B only)");
  - `ui.svelte.ts` (the removed getters);
  - `settings.constants.ts`.
- Grep before closing each slice: `first run only`, `screen B only`, `showModelsManager`, `enableDiscoverModels`, `router mode`, `mtp\*`, `MODEL_FILE`. List the hits in the PR body under "Stale copies updated".

## 6. Risks, and what stays unproven

- **HIGH:**
  - It restarts the model server. A bug here leaves the person with no chat. Mitigations: the rollback, the pending-switch recovery at start, and **Set up a model** everywhere.
  - It writes `server.env`. Mitigations: one lock shared with the desktop, keys kept by both writers, and a test for each writer.
  - It downloads up to 33 GB and deletes files. Mitigations: sha256 before the final name, delete refused for the active model and the rollback target, and links only for own files.
- **Medium:** the Tight band is a judgement (Q1). A Tight model can be slow or swap. The row says so, and nothing below Tight is blocked.
- **Medium:** a catalog model may need a newer llama.cpp than the one bundled (Qwen4 needed the owner's own build, `run.sh:71-73`). The rollback names it.
- **Unproven without the owner's Mac:**
  - a real 15 to 33 GB download, its resume over hours, and the real sha256 pass;
  - the real load time of each model, and whether 15 minutes is enough for the biggest;
  - real memory pressure in the Tight band at `CONTEXT=65536`;
  - the real Qwen4 drafter, recorded as `found`, still being used after switching away and back.

  The exact check: on the M5 Pro, open Models, get Gemma 4 12B, use it, chat once, then switch back to Qwen4 35B A3B. Confirm in `llama-server.log` that `--spec-draft-model` is present again and that `n_ctx_slot` is 65536.
- **Opus review is required** for S1, S2, S4 and S5 before merge, focused on: the lock and atomic writes, the rollback paths, the auth on the switch routes, delete safety, and the logs carrying no paths.

## 7. Slices (one builder each, in this order, each PR to `main`)

| Slice | What it proves | Risk / size |
|---|---|---|
| **S1. No model leads to "Set up a model"** (**built**, C-333: also the Tight band of 3.4, in both languages) | B4, B6 and B8 are no longer dead ends. Covers `/api/models/state`, `ModelSetupNotice`, `openChooser` (firstrun mode only), **Choose another model** on failure screens, `choose-again`, and `done` with missing files. Covers the `firstrun-bypass.mjs` rows that exist today. | HIGH (startup path), S–M, ~500 lines with tests |
| **S2. Bound drafter and vision, manifest, active-model.json** (built, PR from `feature/model-manifest`; the Configure drafter control and `GET /api/models/catalog` are left to S3 and S5) | The catalog `drafter`/`vision` fields with values read from the API; `MTP_FILE`/`MMPROJ_FILE`; the blind search skipped when `MODEL_FILE` is set; `FILE_KEYS`; `models.json` with `found`/`own` recording. No visible UI. | HIGH (run.sh, server.env), M |
| **S3. Models screen** (built, merged) | Sidebar **Models**, the new `/models` and `/models/<id>`, delete, the Summary row, the router dead ends and the two settings removed, the selector to `/models`, Systems **Change model**, the B1 notice. "Use this model" came with S4 (it was not shown before, no stub). | MEDIUM, M–L (mostly deletions) |
| **S4. Switch safely** (built, PR #658 from `feature/model-switch`; **Use this model** is on `/models/<id>`) | The switch, commit and rollback routes, the controller `switch-model` with the watchdog held, the health check route, pending recovery at start, **Use this model** on `/models/<id>` for installed models, and the rollback sentence. | HIGH, M |
| **S5. Get another model inside the app** | The chooser in `change` mode in a child window, `use:false` downloads, the Tight band in both languages, "ready" leading to **Use this model** (S4's path), and the Summary model set up from Models (B3). Adds `docs/MODELS.md`. | HIGH (downloads), M |
| S6. (later, only on owner go-ahead) Custom Hugging Face models | See section 9. | HIGH |

**Status, 2026-12-13: S1 is built (C-333).** `GET /api/models/state`, `POST /api/downloads/choose-again`, a finished download whose file is gone restoring as failed, `ModelSetupNotice` on Home, New chat and the chat box, `desktop.models.openChooser`, **Choose another model** on the startup failure pages and the watchdog's status line, and `fit_band`/`fitBand` with the Tight line. S1 adds no `server.env` key, so Configure's keep list is unchanged. S2 to S6 are not started.

**Status, S5 built (branch `feature/model-download`):** Get another model from Models (the chooser in `change` mode, a child window), downloads with `use:false`, download rows on Models, the summary model's page, `GET /api/models/catalog`, the drafter control, `docs/MODELS.md`. "Use this model" opens `#/models/<id>?use=1`; S4 asks the question there.

**Ship S1 first.** It is the smallest change that unblocks a person who is stuck today (B4 especially: a model that will not load leaves only Try again). It needs none of the manifest or switch machinery.

## 8. Questions for the owner (the plan is not blocked on any of them)

- **Q1. The Tight band.** Allow models up to 70% of memory (with the cache allowance) with a "replies may be slow" line? Your Qwen4 on 48 GB is in this band. **Recommendation: yes.** Otherwise the new screens would call your daily model too big. The suggestion keeps using the 55% rule.
- **Q2. Custom Hugging Face models.** **Recommendation:** later (S6), as an "Advanced" switch in Settings that is off by default.
- **Q3. Qwen4 35B A3B as the biggest option, and the default suggestion rule.** **Recommendation:** keep both as they are (the largest Good-fit model is suggested). No new families until one is measured on your Mac with `model-matrix.md`.
- **Q4. The summary model.** **Recommendation:** keep one global summary model (3.3).

## 9. Later: custom Hugging Face models (S6), the extra risks

- **No checksum we trust.** The repo's own `lfs.oid` proves the bytes match the repo, not that the repo is safe or that it is the model it claims to be.
- **Arbitrary files.** A GGUF is parsed by llama-server as native code, so a crafted file is a parser attack surface. Filenames from a repo must pass the name check. Shards, drafters and vision files must be paired by the person, which is easy to get wrong.
- **Licences, sizes and architectures are unknown.** A model may need a newer llama.cpp, or not fit.
- **Recommended approach:**
  - an "Advanced: models from Hugging Face" setting, off by default;
  - search through the existing `model_catalog.search()`, limited to a trusted-publisher list (`ggml-org`, `unsloth`, `Qwen`, `google`, `bartowski`) shown to the person;
  - **pin the exact file names and their `lfs.oid` sha256 at the moment of choosing**, then verify against that pin, so the files cannot change underneath;
  - the entry is stored as source `hub` in `models.json`, with the publisher shown in its row;
  - it uses the same fit bands and the same switch and rollback;
  - it never offers a drafter or vision file automatically, only from the same repo and only when the person picks it.
