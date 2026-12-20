# Plan: change the chat model from inside Margin (C-156)

Maintainer, 2026-12-13, after a trace showed that once first run is over a person cannot move from Qwen to another model inside the app: **"LETS ADD THAT FUNCTIONALITY PLEASE"**. Same day, with a screenshot of the main app (no Models in the sidebar): **"when they bypass into the app we need to give them a way"**.

Replaces section 5 of [zero-setup-first-run.md](zero-setup-first-run.md). Risk: **HIGH** (restarts the model server, writes `server.env`, downloads and deletes large files). Every HIGH slice needs an Opus review before merge.

## 0. What "done" looks like to someone who is not technical

1. With no working model, Home, New chat and the chat box show one sentence and one button: **Set up a model** (the first-run chooser). No screen ends with only "Try again".
2. **Models** is always in the sidebar, listing the models on this Mac: the one in use marked, each saying whether it fits.
3. **Get another model** opens the chooser (suggestion for this Mac plus the others, same rule and numbers as first run); Margin downloads, shows progress, checks the checksum.
4. **Use this model** asks once, restarts the chat model with the new file; if it does not start, Margin goes back and says why in one plain sentence.
5. Deleting a model gives the space back; the one in use cannot be deleted.

## 1. Facts checked on `main` (2026-12-13)

- llama-server runs single-model (`-m`); no router mode. It also serves the chat page, so with no model the desktop shows `starting.html`.
- `server.env` is read once at start; `MODEL_FILE` is looked up only in `~/.margin/models`; without it run.sh uses the legacy Qwen4 path, then the first `.gguf` by sort in several folders. The drafter and vision files are the first `mtp*`/`mmproj*` in the folder, tied to nothing. The summary model is one global file.
- One catalog (`model_catalog.json`, Python and JS) with 4 ladder tiers, 4 `alt` Qwen3 entries, 1 summary entry, each file with bytes and sha256; **no drafter or vision entries**.
- Fit rule: bytes at most 55% of RAM plus download room and 2 GB. **On the owner's 48 GiB Mac, Qwen4 35B A3B (32.9 GB) does NOT fit (limit 28.3 GB).**
- `DownloadManager` is checksummed, resumable, takes catalog ids only and **writes `MODEL_FILE` when the chat item is `done`**; only first run calls `POST /api/downloads/start`.
- Configure saves the whole `server.env` but **keeps only CONFIG keys plus `MODEL_FILE`/`SUMMARY_FILE`, so any new key is dropped on Save.** Restart is `act('model','restart', quiet)`; `panelBusy` holds the watchdog off only during `act`.
- A model that will not start shows only **Try again**. Models in the sidebar and `/models` are upstream router-mode screens behind off-by-default settings; the selector does nothing in single mode.

## 2. How a person ends up in Margin without a working model (traced)

| # | Path | Result | Fixed in |
|---|---|---|---|
| B1 | A `.gguf` already in another folder (`~/.lmstudio/models`, `~/.cache/llama.cpp`, legacy Qwen4): first run never shows; run.sh loads the first by sort (maybe an embedding model or too big) | no way to choose | S1, S3 (Home notice), S4 |
| B2 | First run "Use a model file I already have" | cannot change later | S3, S4, S5 |
| B3 | Summary model skipped or failed in first run | never offered again | S5 |
| B4 | Model will not load (too big, newer llama.cpp, damaged), or watchdog gives up | **Try again** only | S1 |
| B5 | `MODEL_FILE` missing, another `.gguf` exists | silently loads the other | S1, S3 |
| B6 | Same, no `.gguf`; `firstrun.json` still `done` | "did not start", Try again loops | S1 (`done` with missing files becomes `failed`) |
| B7 | Loads but every request fails | restarting the same file does not help | S3, S4 |
| B8 | Died after load, watchdog gave up after 3 restarts | every send fails | S1 |
| B9 | Started from source (`./run.sh`) | out of scope; Models page says "Change the model from the Margin app." | S3 |
| - | Closing during first run, Escape, second window, disk image | no Skip or Escape; reopening shows first run | S1 adds a test |

## 3. Decisions (made here, so builders do not have to)

### 3.1 ONE chooser: the first-run page, in two modes

- The chooser is `desktop/firstrun/firstrun.html` with `machine.js`, `copy.js`, `choose.js` only: a `file://` page that works when llama-server is down (a Svelte copy could not).
- It gets `mode`: `firstrun` (today) or `change`. Same screens and words; in `change` mode the end of a download is "**Gemma 4 12B is ready.**" with **Use this model** (primary) and **Not now**; it does not start the model itself.
- From inside the app it opens as a **modal child window** of the main window; Close, Escape or window close returns to the chat; a download keeps running in the store.
- The Svelte UI never decides fit itself: the Models page reads fit from the store (`model_catalog.py`, twin of `choose.js`); the two-language table test keeps the twins equal.

### 3.2 Catalog first

Only catalog entries can be downloaded or switched to (bytes and sha256 in `model_catalog.json`). The 4 Qwen3 `alt` entries appear with the ladder sorted by size (`alt` stays "never the suggestion"). **No new families in this plan**; an entry is added only with bytes and sha256 read from the Hugging Face tree API (`lfs.oid`, `lfs.size`) and the opt-in `MARGIN_NETWORK_TESTS=1` test passing. **Never type a hash by hand or copy one from a model card.** Custom Hugging Face models are S6 (section 9).

### 3.3 Drafter, vision and summary are bound to the model, never guessed

- Catalog chat entries gain optional `drafter` and `vision` `{name, bytes, sha256}` from the **same repo**, downloaded and checked with the model and counted in size and disk checks. S2 reads each of the 8 chat entries' repo trees (probably vision for Gemma 4, nothing for Qwen3); the Qwen4 drafter the owner runs must be traced to its repo; if not the entry's own repo, the entry gets none and the owner's setup keeps it via the manifest (3.5, `found`).
- `server.env` gains `MTP_FILE` and `MMPROJ_FILE` (same name check, looked up only in `~/.margin/models`, added to run.sh's allowed list).
- **run.sh rule:** when `MODEL_FILE` is set, the blind `mtp*`/`mmproj*` search is **skipped**; a missing key means none (`DRAFTER=off`, images off). With no `MODEL_FILE`, today's search stays.
- The store always writes `MODEL_FILE`, `MTP_FILE`, `MMPROJ_FILE` together in one locked write; a key the new model lacks is **removed**.
- `controller.js` `FILE_KEYS`/`keptFileNames` and `desktop/lib.js` `modelFileName` gain both keys, else Configure > Save drops them. Configure's drafter control shows "This model has no drafter", disabled, when there is none.
- **Summary model stays one global setting** (loaded on demand, unloaded after `SUMMARY_IDLE`, summarizes for any chat model; per-tier would double downloads). Switching chat model does not touch `SUMMARY_FILE`. Models shows it as its own row and can set it up if skipped (B3).

### 3.4 Fit: three bands, the same in both languages

**Good fit:** at most 55% of RAM (only these can be suggested). **Tight:** bytes plus `CACHE_ALLOWANCE` at most **70%** of RAM; usable, row says "Tight: replies may be slow." **Too big:** above that; cannot be downloaded or switched to ("Needs more memory than this Mac has."). On 48 GiB the owner's Qwen4 is Tight (limit 36.1 GB), so it stays usable (Q1). Disk check unchanged (remaining download plus 2 GB). `fit_band`/`fitBand` go in `model_catalog.py` and `choose.js` and in both table tests (8, 16, 32, 48, 64 GiB). The store reads RAM (`os.sysconf`, fallback `sysctl -n hw.memsize`), disk and chip itself; an unreadable value refuses with the UNREADABLE sentence, never guessed.

### 3.5 The installed-models manifest

- `~/.margin/models.json`, atomic (`write_atomic`), owned by new `models_installed.py`; a damaged file is rebuilt from a scan.
- Entry: `{id, label, source: "catalog"|"own"|"found", files (shards in order), drafter?, vision?, bytes, verified}`. `catalog`: written when the last file passes sha256, `verified: true`. `own`: "Use a model file I already have" (link in `models/`), `verified: false`, "Your own file". `found`: what run.sh loaded when nothing chose it (B1, legacy Qwen4), recorded from `active-model.json` with the drafter and vision it found, linked into `models/`, "Found on this Mac".
- **What is running** is written by run.sh, not guessed: just before llama-server starts it writes `~/.margin/active-model.json` (temp then `mv`) with resolved files and sources. The store reads only that, never infers from a port.
- A catalog entry is installed only when **every** shard plus drafter and vision are verified; shard 1 is `MODEL_FILE`.
- **Delete** (`POST /api/models/delete {id}`): refused for the active model ("This is the model Margin is using. Switch to another one first."), the rollback target while a switch is pending, and a downloading entry. `catalog`: removes every shard and drafter/vision unless another entry lists the file. `own`/`found`: removes **only the link**, the confirm says so. Answers bytes freed.

### 3.6 How a switch is made safely

Only the desktop app runs a switch. Order:
1. **The page asks:** `desktop.services.run('switch-model', {id})`; nothing writes files from the page.
2. **The controller holds the watchdog off** with `act('model','switch')` inside `run()`, so `panelBusy` covers the whole switch including the wait (else the watchdog restarts a failing model three times instead of rolling back).
3. **The store prepares** (`POST /api/models/switch {id}`, page token AND desktop pairing token `x-bridge-token`). It refuses with a plain sentence if: not installed and verified, or already active; Too big or RAM unreadable; another switch pending ("Margin is already changing the model."); a scheduled task is running ("A scheduled task is using the model. Try again when it finishes."). Otherwise inside `env_lock` it writes `switch.json` (`{from: {MODEL_FILE, MTP_FILE, MMPROJ_FILE}, to, state: "pending", at}`) then the three keys, one locked step.
4. **A reply is being written** (busy `/slots`): the page's confirm says "A reply is being written. Switching stops it." with **Switch** and **Cancel**.
5. **Restart:** `act('model','restart', quiet=true)`; the main window shows "Switching to Gemma 4 12B" and seconds so far.
6. **Health:** wait for `/api/model/health` `ok` (C-119); new `POST /api/model/health/check` (pairing token) forces a probe now; `loading` keeps waiting; ends at `READY_TIMEOUT_MS` (15 min).
7. **Commit:** on `ok`, `POST /api/models/switch/commit` sets `switch.json` `done`, updates `models.json` `active`, logs it; window loads `#/home`.
8. **Rollback:** on `down`, `failing`, timeout or run.sh exiting, `POST /api/models/switch/rollback` rewrites the `from` keys under the lock, the controller restarts and waits again, `switch.json` keeps `{state: "rolled-back", reason}`, and Home shows once "Gemma 4 12B did not start, so Margin went back to Qwen4 35B A3B. <reason>". The start-reason logic from first run (`copy.js`) moves into ONE shared `desktop/firstrun/start-reason.js`, extended from `llama-server.log` with: needs a newer llama.cpp (`unknown pre-tokenizer`, `unknown model architecture`) and file could not be read. A raw log line is never shown. If the old model also fails: **Set up a model** (S1).
9. **A crash mid-way:** a `pending` `switch.json` at next `startUp` runs steps 6 to 8 before `openChat`: always committed or rolled back.
10. **Else:** in-flight streams end (person resends); background model work steps aside via `model_gate.py` (pending counts as "interactive"); `model_retry.py` does not count planned downtime; the summary model is untouched; a running download goes on; one download (`DownloadBusy`) and one switch at a time; a still-downloading model cannot be switched to.
11. **Logs:** `sourcelog` source `models` (`switch.start`, `switch.ok`, `switch.rollback`, `delete`, `manifest.rebuilt`): ids, bytes, seconds, outcomes; never a path or log line.
12. `CONTEXT` and other Configure settings are kept; a memory-failure rollback adds "A smaller context (Systems > Chat model > Configure) may help."

**As built in S4 (where it differs):** `verified` means a downloaded model passed its checksum; `own`/`found` must be a real GGUF (else the owner's `found` Qwen4 could never be switched back to). A paused download does not block a switch; fetching or checking does (409). Old values are saved in `switch.json` BEFORE `server.env` changes; a model with no `MODEL_FILE` is pinned by name for the way back. The rollback reason is a code (`model_switch.REASONS`) from lines llama-server wrote during that start; reasons live in `desktop/services/model-switch.js`, not `start-reason.js`. Recovery at start: finished if the new model answers (or loads), else rolled back. Closing the window is the cancel. Going back retries with backoff (max 30 s, up to 10 min; commit up to 2 min); the record stays `pending` until the store takes the rollback. A switch holds only the MODEL's watchdog, never the store's: the store may crash while the new model loads and must come back for the switch to finish or go back. Restart and Stop of the model or the store are refused while a switch runs. Recovery waits (up to 30 s) for the desktop app to pair with the store before it asks, and gives up on a surviving server that goes down; the old model is restarted only if it is not already answering. If the store never takes the rollback the person sees the failure view (what happened, close and open Margin: the next start finishes going back), never the chat. The memory check counts the drafter and vision file that will be loaded, and a downloaded drafter or vision file that was never checked (or changed size) is left out. **Lock order:** `switch.json`, then `server.env`, then `models.json`; the download manager and scheduler are asked BEFORE any lock, never while held; `prepare` asks before its locks and again after the record is written (a download that began meanwhile withdraws the switch); `record_catalog` looks for the model's files under the `server.env` lock, the same lock a delete holds while it removes them, so a download that finished during a delete binds nothing; delete compares names case-insensitively.

### 3.7 "No usable model" in the main app (owner addition A)

- **The store decides:** `GET /api/models/state` returns `{state: ok | loading | no-model | missing-file | failing | down, words}` from `active-model.json`, existence of `MODEL_FILE`, and `/api/model/health`. Retrying stays (C-172).
- **One shared `ModelSetupNotice.svelte`** (one sentence, one button; replaces the empty chat on Home and New chat and the chat box input): `no-model` "Margin has no model to chat with yet."; `missing-file` "The model file Margin used is gone."; `down` after the watchdog gave up (B8) "The chat model will not start." All with **Set up a model**. `failing`, and `down` while retries run, keep the existing Home line and Restart.
- **Set up a model** calls new IPC `desktop.models.openChooser({reason})`; with no working model it runs in `firstrun` mode (a finished download is written as `MODEL_FILE` and starts).
- **Desktop (B4, B6):** failure screens (`starting.html` `failed`, watchdog's "keeps stopping") get a second button **Choose another model** loading the chooser in the main window. `startUp` asks `/api/models/state` first; `missing-file`/`no-model` goes straight to the chooser, not 15 minutes of waiting.
- New `POST /api/downloads/choose-again` (page token) sets `firstrun.json` back to `choosing` keeping verified files; `_restore` marks a `done` item whose files are gone `failed`: "The model file is gone. Download it again."

### 3.8 Models in the sidebar (owner addition B), router-only dead ends removed

- Sidebar **Models** after **Systems**, always shown. Shortcut `open-models` (Shift+Cmd+M) goes to `/models`; `SidebarAction.MANAGE_MODELS` navigates.
- **`/models`** (store-backed): header "Models", "The models on this Mac. Margin uses one at a time."; rows with label, one line (size, fit band, "In use" / "Your own file" / "Found on this Mac"), `StatusDot` (green = in use and answering); Summary model row last. A row opens `/models/<id>` (details, **Use this model** from S4, red **Delete** that asks first; nothing expands in place). **Get another model** opens the chooser in `change` mode. Uses `Loadable` and `SkeletonRows`.
- **Removed (no stubs):** settings `showModelsManager`, `enableDiscoverModels` and the Discover lock on `useHuggingFaceHub` (keep only if something else reads it; grep); `DialogDiscoverModels`, `ModelsManager*`, `ModelsManagerModelDrawer`, `uiStore.openModelsManager`/`isDiscoverEnabled`/`isModelsManagerShown`; router-only paths in `ModelsSelector`; their tests. A saved `true` for a removed setting is ignored.
- `ModelsSelector` in single mode: the label is a real button to `/models`. Systems > Chat model gets **Change model** next to Configure (B7).
- Home shows a one-time notice for a model Margin picked itself (B1, `found` with no `MODEL_FILE`): "Margin is using <name>, found on this Mac." with **Models**; dismissed for good (in `prefs`, never `localStorage`).

### 3.9 Store API (all new routes in the `server.py` header docstring)

`GET /api/models` (active, installed, summary, switch), `GET /api/models/catalog` (entries with band, room, installed, plus the `choose()` suggestion), `GET /api/models/state` (3.7): read. `POST /api/models/delete {id}` and `POST /api/downloads/choose-again`: page token (delete refused on the read channel). `POST /api/models/switch {id}`, `/switch/commit`, `/switch/rollback`: page token **and** `x-bridge-token`. `POST /api/model/health/check`: `x-bridge-token`. `POST /api/downloads/start` gains `use` (default `true`; change mode sends `false`, skipping `_name_the_file`). Validate at the route modules; answers are plain sentences. New modules under 300 lines: `models_installed.py`, `models_routes.py`, `model_switch.py`, `model_fit.py`. Every switch, delete, download logs to `models`.

### 3.10 Desktop changes

`controller.js` (`switch-model` action via `fromPage`, `FILE_KEYS`; orchestration in `desktop/services/model-switch.js` if large); `desktop/firstrun/*` (`mode`, "ready" with **Use this model**, child window); `main.js` (`openChooser` IPC, pending-switch check, **Choose another model**, `/api/models/state` first); `preload.js`; `run.sh` (new keys, no blind search when `MODEL_FILE` set, `active-model.json`); `desktop/lib.js` `modelFileName`.

## 4. Tests (RED first)

- **Store** (fake fetch, test catalog, temp data folder): change-mode download does not write `MODEL_FILE`; checksum mismatch leaves nothing; no disk, too big and unreadable RAM refused first; switch writes the three keys in one locked write and removes `MTP_FILE` if none; concurrent switch and switch during a scheduled task refused; rollback restores `from` byte for byte; deleting active or rollback target refused; own delete removes only the link; shared drafter kept; damaged `models.json` rebuilt; `done` with missing files restores `failed`; all 6 state values; switch routes without `x-bridge-token` 403; no path in the `models` log; Python and JS fit tables equal.
- **run.sh** (fake `llama-server` recording argv): `MODEL_FILE` plus unrelated `mtp-x.gguf` gives no `--spec-draft-model`; `MTP_FILE` set gives it; no `MODEL_FILE` unchanged; `active-model.json` matches argv.
- **Desktop** (`node --test`): switch happy path; never-answering or exiting model rolls back with a reason; old also failing shows the failure screen with **Choose another model**; watchdog quiet during a switch; pending switch resolved at `startUp`; `config-set` keeps both keys; `change` mode reaches "ready".
- **UI unit:** `ModelSetupNotice` per state; Models rows from a real-shaped fixture; selector opens `/models`; no test references removed flags.
- **e2e** (real Electron, fake HF and fake llama, tiny fake `.gguf`s, temp data dir, never 8123/8124, never a real download) at 1440/1024/768/390 (no overflow, 44 px targets): `models-no-model.mjs`, `models-page.mjs`, `models-switch.mjs` (ok and rollback), `models-get-another.mjs`, `firstrun-bypass.mjs` (each section 2 row).
- **Mutations** (file backup): remove `panelBusy`; drop "skip blind search"; remove `MTP_FILE` from `FILE_KEYS`; delete accepts active id; skip sha256 in change mode. Positive controls: see `--spec-draft-model` appear with `MTP_FILE`; plant a path to see the log grep find it. Run `npx svelte-check` (0 errors) and `scripts/typecheck.sh`.

## 5. Docs that change (in the slice that changes behaviour)

`docs/INSTALL.md`, new `docs/MODELS.md` ("Change the model", linked from README), `docs/UI-CHANGES.md`, `docs/plans/zero-setup-first-run.md` (points here), `docs/DEVELOPMENT.md` (Tight band), `docs/ARCHITECTURE.md` (routes), and stale comments in `run.sh`, `controller.js`, `downloads_api.py`, `model_catalog.py`, `ui.svelte.ts`, `settings.constants.ts`. Grep before closing each slice (`first run only`, `screen B only`, `showModelsManager`, `enableDiscoverModels`, `router mode`, `MODEL_FILE`) and list hits under "Stale copies updated".

## 6. Risks, and what stays unproven

- **HIGH:** restarts the model server (rollback, pending recovery, **Set up a model** everywhere); writes `server.env` (one shared lock, keys kept by both writers); downloads up to 33 GB and deletes files (sha256 first, delete refused for active and rollback target, links only for own files). **Medium:** the Tight band is a judgement (Q1); a model may need a newer llama.cpp than bundled (the rollback names it).
- **Unproven without the owner's Mac:** a real 15 to 33 GB download, resume and sha256; real load times (is 15 min enough); Tight-band memory at `CONTEXT=65536`; the real Qwen4 drafter, recorded `found`, used again after switching away and back. Check on the M5 Pro: get Gemma 4 12B, use it, chat, switch back to Qwen4 35B A3B; `llama-server.log` shows `--spec-draft-model` and `n_ctx_slot` 65536.
- **Opus review required** for S1, S2, S4, S5 (locks, atomic writes, rollback, switch-route auth, delete safety, no paths in logs).

## 7. Slices (one builder each, in order, each PR to `main`)

| Slice | What it proves | Risk |
|---|---|---|
| **S1. No model leads to "Set up a model"** (**built**, C-333, with the Tight band in both languages) | B4, B6, B8 no longer dead ends: `/api/models/state`, `ModelSetupNotice`, `openChooser` (firstrun only), **Choose another model**, `choose-again`, `done` with missing files | HIGH (startup), S-M |
| **S2. Bound drafter and vision, manifest, active-model.json** (built, `feature/model-manifest`; Configure drafter control and `GET /api/models/catalog` left to S3 and S5) | catalog `drafter`/`vision` from the API; `MTP_FILE`/`MMPROJ_FILE`; blind search skipped; `FILE_KEYS`; `models.json` with `found`/`own`; no visible UI | HIGH, M |
| **S3. Models screen** (built, merged) | sidebar **Models**, `/models` and `/models/<id>`, delete, Summary row, router dead ends and two settings removed, selector to `/models`, Systems **Change model**, B1 notice ("Use this model" came with S4: no stub) | MEDIUM, M-L |
| **S4. Switch safely** (built, #658 `feature/model-switch`) | switch/commit/rollback routes, controller `switch-model` with watchdog held, health route, pending recovery, **Use this model** on `/models/<id>`, rollback sentence | HIGH, M |
| **S5. Get another model inside the app** (built, `feature/model-download`) | chooser in `change` mode in a child window, `use:false` downloads, download rows, summary model page, `GET /api/models/catalog`, drafter control, `docs/MODELS.md`; "Use this model" opens `#/models/<id>?use=1` and S4 asks there | HIGH, M |
| S6. (later, only on owner go-ahead) Custom Hugging Face models | section 9 | HIGH |

**Status, 2026-12-13:** S1 built (C-333); S2 to S5 as in the table. **Ship S1 first:** the smallest change that unblocks a stuck person and needs none of the manifest or switch machinery.

## 8. Questions for the owner (the plan is not blocked on any)

- **Q1. The Tight band.** Allow models up to 70% of memory with a "replies may be slow" line? Your Qwen4 on 48 GB is in it. **Recommendation: yes** (else the new screens call your daily model too big); the suggestion keeps the 55% rule.
- **Q2. Custom Hugging Face models.** **Recommendation:** later (S6), an "Advanced" switch off by default.
- **Q3. Qwen4 35B A3B as biggest option and the default suggestion rule.** **Recommendation:** keep both (largest Good-fit is suggested); no new families until one is measured on your Mac with `model-matrix.md`.
- **Q4. The summary model.** **Recommendation:** keep one global summary model (3.3).

## 9. Later: custom Hugging Face models (S6), the extra risks

- **No checksum we trust:** `lfs.oid` proves bytes match the repo, not that the repo is safe or the model is what it claims.
- **Arbitrary files:** llama-server parses GGUF as native code (parser attack surface); repo file names must pass the name check; shards, drafters, vision files must be paired by the person.
- **Licences, sizes and architectures unknown;** may need a newer llama.cpp or not fit.
- **Recommended approach:** an "Advanced: models from Hugging Face" setting off by default; search via `model_catalog.search()` limited to a shown trusted-publisher list (`ggml-org`, `unsloth`, `Qwen`, `google`, `bartowski`); **pin exact file names and `lfs.oid` at the moment of choosing** and verify against the pin; store as source `hub` in `models.json` showing the publisher; same fit bands, switch and rollback; never offer a drafter or vision file automatically, only from the same repo when the person picks it.
