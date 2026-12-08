# Plan: zero-setup first run (C-90) and the release gate (C-91)

Status: plan only. Nothing here is built yet.

## Owner decisions (2026-12-08)

- **No Apple Developer ID for now.** The release stays unsigned (ad-hoc). "we wont be able to afford apple developer account for now, they will run it as unsigned because most people run their apps like that."
- **Two routes, both supported:** the owner builds and runs from source ("for me we will build and run because it works and most people can also build it for themselves and use it"), and other people can download the unsigned dmg. So: no signing or notarization work in this plan; INSTALL.md documents both routes; the download route walks a non-developer past macOS "Open Anyway" with pictures; the bundled llama-server must still start when quarantined (test on a clean account; strip the quarantine flag from our own bundled files on first launch if needed).
- Question 1 below is answered: unsigned. Questions 2-5 are still open.

## What the owner asked for (quoted)

- A first-time person must NOT see "install llama.cpp / uv / a .gguf by hand" (today `desktop/lib.js` `setupPage` says that).
- The app does everything behind the scenes, "like how Ollama-style apps do all things without them knowing".
- The loading screen shows real progress (downloading vs starting).
- "look at their machine configurations and lets download one for them. we can even ask them and suggest these will work if they want and show them the size so they know in case they don't even have the storage to download it."
- Configuring more (other models, a provider like OpenRouter) lives in Settings, later.
- "lets make sure all these are there before we can do a new release. the experience at least has to be good so a non developer can even test it."

## Where things stand today

- `desktop/main.js` `startUp()` loads `loading.html`. If nothing answers on :8123 it runs `checkSetup()`. If that fails it shows `setupPage()`: "Missing: llama.cpp ... brew install llama.cpp", "Missing: uv ... brew install uv", "Download a .gguf...".
- `run.sh` needs `llama-server` and `uv` on the PATH, plus `python3` for `datadir.py`. On a clean Mac `/usr/bin/python3` is only a stub that asks to install the Command Line Tools.
- **llama-server also serves the UI** (`--path $DIST`). Before a model exists there is no web page, so first-run screens cannot live in the Svelte app. They are desktop-owned HTML.
- The store is standard library only (`store/pyproject.toml`: `dependencies = []`). It needs only a Python 3.12+ interpreter.
- The UI's Models Manager download (`models.service.ts` `downloadModel`) works only in llama-server ROUTER mode. Margin runs single-model mode (`-m`), so it does nothing here and must not be shown (no stubs).
- `store/src/chatstore/providers.py` covers only *summary* providers. No OpenRouter and no chat provider exist yet. `keychain.py` exists and can hold a key.
- `feature/container-runtime` has a tested downloader (`runtime_download.py`: https only, `.part` file plus Range resume, SHA-256 check before rename, plain-word errors). Reuse it.
- `docs/INSTALL.md` says Qwen2.5-3B is Apache-2.0. Hugging Face says `qwen-research`. Fix when INSTALL.md is rewritten.

## 1. What goes inside Margin.app (arm64 only)

Everything lives under `Margin.app/Contents/Resources/margin/runtime/`, staged by `desktop/scripts/stage-release.sh`. Pinned versions, URLs and SHA-256 values live in `desktop/scripts/runtime-pins.json`. Staging refuses any file whose hash is wrong.

| Piece | Choice | License |
|---|---|---|
| llama-server | official ggml-org macOS arm64 release build (binary plus dylibs, Metal) | MIT |
| Python for the store | python-build-standalone `cpython-3.12.x-aarch64-apple-darwin-install_only_stripped` (about 27 MB download, about 70 MB unpacked; to confirm) | PSF-2.0 plus OpenSSL, SQLite, libffi, xz, bzip2 (texts go into `THIRD_PARTY_NOTICES.md`) |

Python options: bundled Python (chosen: the store needs no packages, no venv, no first-run download, source stays on disk so the build id keeps working); bundled uv (rejected: still downloads Python on first run); PyInstaller/Nuitka (rejected: onefile unpacks every start, breaks the source-hash build id).

Changes:
- `run.sh`: new `MARGIN_RUNTIME` (set by `main.js` when packaged). Python: `MARGIN_PYTHON` > `$MARGIN_RUNTIME/python/bin/python3` > `python3`. llama-server: `LLAMA_SERVER` > PATH/Homebrew/`~/.local/share/llama.cpp/bin` (so the owner keeps his build) > `$MARGIN_RUNTIME/llama/llama-server`. Developer runs keep `uv`.
- `desktop/lib.js` `checkSetup`: when packaged, uv and llama-server cannot be missing. Only "model" remains, and that leads to first run, not a setup page.
- A stage check runs `llama-server --help` and fails the build if a flag `run.sh` passes is unknown (`--tools`, `--spec-type draft-mtp`, `--no-reasoning-preserve`, `--slot-save-path`). To confirm. If unsupported, build llama.cpp from a pinned commit instead.
- Signing: every Mach-O added must be signed with the app identity and hardened runtime or notarization fails. Today `identity: "-"` (ad-hoc), no notarization. Risk: Gatekeeper can still block the bundled `llama-server` on a clean Mac. See open question 1.
- Intel is not supported: one plain screen ("Margin needs a Mac with Apple silicon (M1 or newer).").

## 2. Default-model catalog and the selection rule

A pinned catalog, `store/src/chatstore/model_catalog.py` (data only): id, label, repo, file, bytes, sha256, license, min RAM, context. Sizes and hashes from the Hugging Face API (read 2026-12-07), all ungated.

| id | File (repo `Qwen/<name>-GGUF`) | Bytes | Shown as | License | Suggested when RAM is |
|---|---|---|---|---|---|
| small | Qwen3-4B-Q4_K_M.gguf | 2,497,280,256 | 2.5 GB | Apache-2.0 (checked) | 8 GB |
| medium | Qwen3-8B-Q4_K_M.gguf | 5,027,783,488 | 5.0 GB | Apache-2.0 (checked) | 16 GB |
| large | Qwen3-14B-Q4_K_M.gguf | 9,001,752,960 | 9.0 GB | Apache-2.0 (to confirm) | 24-32 GB |
| xl | Qwen3-30B-A3B-Q4_K_M.gguf | 18,556,685,824 | 18.6 GB | Apache-2.0 (checked) | 36 GB or more |

The builder copies the full SHA-256 (LFS oid) of each file from the API; a test checks them once (opt-in network test). Family choice is open question 3.

Rule (`desktop/firstrun/choose.js`, pure, unit-tested):
1. `fits(entry) = entry.bytes <= 0.55 x RAM`.
2. `room(entry) = free disk on the drive of ~/.margin >= remaining bytes + 2 GB`.
3. Suggest the largest entry that fits and has room. If memory allows a bigger one but disk does not, say so.
4. If nothing has room, say how much space to free.
5. Write `CONTEXT` by RAM into `server.env`: 8 GB -> 8192, 16 GB -> 16384, 24 GB or more -> 32768 (today's 65536 is too large for a small Mac).

Probe (`desktop/firstrun/probe.js`, Node, no shell): `os.totalmem()`, `fs.statfsSync(dataDir)`, `os.cpus()[0].model`, `process.arch`. Nothing leaves the Mac. Tests may set `MARGIN_PROBE` (JSON) only when `MARGIN_TEST=1`.

## 3. The downloader

One downloader, in the store (`store/src/chatstore/downloads.py`, routes in `downloads_api.py`), generalized from `runtime_download.py`, shared by first run and Settings.

- Files go to `~/.margin/models/<file>` through `<file>.part`, renamed only after SHA-256 matches. `MARGIN_DATA_DIR` honoured.
- Resume: Range from the `.part` size. A 200 answer to a Range request means start over, never glue. The `.part` survives a quit.
- Checksum mismatch deletes the `.part` and shows the "did not match" message.
- Disk pre-check before starting and every 256 MB; under 1 GB headroom pauses with the "space ran low" message.
- `pause` keeps the `.part`; `resume` continues; `cancel` deletes it. `GET /downloads/{id}` returns `{state, bytes, total, bytesPerSec, secondsLeft, error}`; states: queued, downloading, paused, checking, done, failed.
- Mirrors: an entry may list several URLs, each checked against the same SHA-256. Ship only huggingface.co for now (open question 4).
- Offline: a 5-second HEAD before "Download"; if it fails, show the offline screen.
- https only (http to 127.0.0.1 for tests). Errors in plain words.
- First launch order: `main.js` starts the store alone (bundled Python, about 1 s, no model). The first-run page talks to it only through IPC in `main.js`. When the download is done, `main.js` writes `MODEL=` into `server.env` and starts the model via the services controller. `run.sh` accepts `MODEL` only if it is an existing `.gguf` under `$DATA_DIR/models`.

## 4. First-run screens

Desktop-owned pages in `desktop/firstrun/` (`welcome.html`, `choose.html`, `progress.html`, `firstrun.css`), driven by `preload.js`. Margin tokens only (copied from the UI variables, no second palette). Red only for failure. One decision per screen. `setupPage()` and `margin://guide` are removed. A test asserts no first-run page contains "brew", "uv", "Terminal", ".gguf" or "llama.cpp".

Shown when nothing answers on :8123 AND `findChatModel()` finds nothing AND there is no `firstrun.json` with state `done`.

**Screen A, the suggestion** (the only decision most people make). Title "Margin will set up a model for you". Card: "Qwen3 8B", "5.0 GB download, a good fit for this Mac's 16 GB of memory". Small line: "You have 212 GB free. Everything runs on this Mac; your chats never leave it." Buttons: **Download 5.0 GB** (primary), "Choose another". Not enough disk: button disabled, red line "Not enough space. This needs 7.0 GB free and you have 3.1 GB. Free up 3.9 GB, then press Check again." with **Check again**.

**Screen B, choose another** (only after "Choose another"). One row per entry: name plus one line with size and fit ("2.5 GB, fast, simpler answers"). Disabled rows say why in that line. Last row: "Use a model file I already have..." (native file picker; linked in place, not copied). Back returns to A.

**Screen C, progress** (a real state machine, never a fake bar):

| State | Title | Detail |
|---|---|---|
| downloading | "Downloading Qwen3 8B" | "1.2 GB of 5.0 GB, 18 MB/s, about 4 minutes left" + bar; Pause, Cancel |
| paused | "Download paused" | "1.2 GB of 5.0 GB saved. It carries on where it stopped." Resume, Cancel |
| checking | "Checking the download" | "Making sure the file is complete and unchanged." |
| starting | "Starting the model" | "Loading it into memory. This can take a minute." + elapsed counter |
| ready | straight to the chat | |

Cancel asks once: "Stop and delete the 1.2 GB downloaded so far?" (Delete / Keep downloading).

**Failures** (reason plus a way forward): offline ("Margin can't reach the internet to download the model." Try again / Use a model file I already have); line cut ("The download stopped at 1.2 GB. Nothing is lost." Resume); checksum ("The downloaded file did not match, so it was thrown away." Download again); disk full ("Your Mac ran low on space. Free up 2 GB, then resume." Resume); model did not start ("The model did not start. Your Mac may be short on memory. Try a smaller model." Try again / Choose a smaller model / Open the log).

**Returning user:** no choices; "Starting the model" then chat, with a real elapsed counter. `loading.html` gets the same states; `waitUntilReady()` reports llama-server `/health` (503 loading vs 200).

## 5. Settings (later, own PRs)

- **Settings > Model:** installed models (found in `~/.margin/models`, `~/.lmstudio/models`, other dirs) with "Use this one" (writes `server.env` MODEL, restarts the model). "Download another" uses the same catalog and store downloader; each row opens its own page (no inline expansion). The router-mode download UI stays hidden.
- **Settings > Providers:** OpenRouter as the first chat provider, as a registry entry (AGENTS rule 1). Key in the Keychain via `keychain.py`; the page shows only "Key saved: yes/no". The store proxies chat for the chosen provider, adding the key server-side. Choosing it shows the "text leaves this Mac" consent. Bigger change (chat goes UI to llama-server directly today); gets its own plan.

## 6. Migration: existing users untouched

- First run starts only when no model is found; the search order stays (`MODEL` env, legacy LM Studio path, `MODELS`, `~/.margin/models`, `~/.lmstudio/models`, caches).
- A PATH/Homebrew/`~/.local` llama-server is still preferred over the bundled one.
- Developer runs (no `PACKAGED` file) keep `uv`.
- `server.env` gains `MODEL` only when first run or Settings writes it; existing files never rewritten.
- Old `~/.margin/venv` is left alone.
- A test with a fake HOME holding the legacy Qwen4 shards checks first run never shows and `run.sh` picks that file.

## 7. Tests (RED first; never ports 8123/8124, never the owner's profile)

- Unit: `firstrun-choose.test.js` (rule at 8/16/24/36/64 GB and low disk), `firstrun-copy.test.js` (forbidden words), `lib.test.js` (packaged `checkSetup`), `store/tests/test_downloads.py` (resume, 200-to-Range, checksum mismatch, pause/resume/cancel, fake `statvfs`, https only).
- Fakes in `desktop/test/support/`: `fake-hf.mjs` (127.0.0.1, 20 MB "model", Range/206, drop-at-N-bytes, wrong-bytes, offline) and `fake-llama-server.sh` (`/health` 503 for 3 s then 200, serves the real `dist`). `MARGIN_CATALOG` override only with `MARGIN_TEST=1`.
- Clean-Mac simulation `desktop/test/firstrun.mjs` in real Electron at **1440 and 390** with an overflow check: temp HOME, `MARGIN_DATA_DIR`, `--user-data-dir`, ports 18123/18124, `--use-mock-keychain`, Finder PATH `/usr/bin:/bin:/usr/sbin:/sbin`. A shim dir puts `python3`, `uv`, `brew`, `llama-server` first, each logging and exiting 99; the test asserts none was called. Flows: suggestion, download, pause, resume, checking, starting, chat reply; choose another; low disk; offline then retry; checksum failure; quit mid-download then resume; returning user.
- Packaged run: the same test against the built `Margin.app` (extends `release-smoke.mjs`).
- Mutation checks, recorded in each PR: remove the disk pre-check; skip the SHA-256 compare; put "brew install" back in a page; make `run.sh` call bare `python3`; drop the Range header; make the probe ignore free disk.
- Cost rule (AGENTS.md section 2): run all of this locally; do not spend CI minutes on it.

## 8. The non-developer test before any release

On a **fresh macOS user account** (standard user, no Homebrew or dev tools) or a clean macOS VM restored from a snapshot each run. One run on an 8 GB machine or VM, one on 16 GB or more. The observer only watches and writes down.
1. Download the dmg in Safari from the release page, open it, drag to Applications, open it. Note every macOS warning, with screenshots.
2. Accept the suggestion. Record the screen, time to first reply, anything they asked.
3. Repeat with Wi-Fi off at the start, then on. Then with the disk filled until less than the model size is free.
4. Quit during the download, reopen: it must resume.
5. Ask one question, get an answer. Quit, reopen: straight to the chat.

Pass: no Terminal, no help from the observer, no mention of brew/uv/.gguf, progress always moving or clearly paused, a reply in the chat. Any failure blocks the release. Results go in the release PR.

## 9. Build order (separate PRs, at most two builders at once)

| PR | Branch | Area | Beside | Owner checkpoint |
|---|---|---|---|---|
| 1 | `feature/bundle-runtime` | `stage-release.sh`, `runtime-pins.json`, `run.sh`, `lib.js`, notices | PR 2 | A build opens on the owner's Mac and still uses his model and llama-server; app size reported |
| 2 | `feature/model-downloads` | store `downloads.py`, `downloads_api.py`, `model_catalog.py` | PR 1 | Test numbers; a 20 MB fake download resuming |
| 3 | `feature/first-run` | `desktop/firstrun/*`, `main.js`, `loading.html`, `preload.js`; removes `setupPage` | none | Screenshots at 1440/390 of every state, clean-HOME recording |
| 4 | `feature/settings-models` | Svelte Settings > Model | PR 5 plan | The owner switches models in Settings |
| 5 | plan, then `feature/chat-providers` | OpenRouter entry, Keychain, store proxy | PR 4 | Later; owner decides |
| 6 | `fix/release-gate` | INSTALL.md rewrite (fix the Qwen2.5-3B license), RELEASE.md, signing if approved | none | Section 8 run; owner decides to tag |

Every PR starts with a board line.

## 10. Open questions for the owner

1. Pay for an Apple Developer ID ($99/year) so the dmg is signed and notarized? Without it a non-developer must use System Settings > Privacy & Security > "Open Anyway", and the bundled llama-server may be blocked too. That likely fails the release gate.
2. Download after one click (as planned), or also offer "start with a smaller model now, upgrade later"?
3. Qwen3 (Apache-2.0, sizes checked) as the default family, or a newer one (Qwen4 / Gemma 4: not checked)?
4. Hugging Face only, or also a mirror?
5. The small summary model: download it too (about 2-3 GB more), or keep summaries on the main model for new users?
