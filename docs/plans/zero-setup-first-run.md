# Plan: zero-setup first run (C-90) and the release gate (C-91)

Status: plan. The runtime bundle, the downloader and the pure chooser are merged; **step 1 (one JSON catalog, the probe, the chooser with the summary model) is built and merged (PR #538); step 2 (the store downloads both models, `run.sh` finds them) is built and merged (PR #570); step 3 (the desktop state machine and bridge, no visuals) is built and merged (PR #595); step 4 (screens 0, A and B, plus the no-space, unsupported, unreadable and too-small screens) is built and merged (PR #607)**; screens C and the failures are step 5, built and merged (PR #608); **step 6 (the returning user's "Starting the model" page, the old setup page and `loading.html` removed, the bundled programs signed ad-hoc and checked at launch, the packaged smoke test) is built and merged (PR #609)**; **step 7 is half done: the text parts (`docs/INSTALL.md`, `docs/RELEASE.md`, `RELEASE_NOTES.md` saying exactly what is published today and what the next release brings, C-301) are in PR #623; the Open Anyway screenshots (blocked row, dialog, screen A, progress) are done, from the owner's clean-Mac test, which is still in progress**; the section 7 test on a clean account and the section 8 test are the maintainer's. Section 9 splits what is left into builder-sized PRs.

## Maintainer decisions

**2026-12-11 (this revision)**
1. **The default model is picked by what this Mac can handle** (memory, free disk, Apple silicon), from the newer families whose size and license were checked (section 2). The person can change to any model afterwards: screen B's list and "Use a model file I already have" in first run; any Hugging Face model later through Settings (C-156, see below).
2. **First run also downloads the small summary model.** Screen C shows both downloads as two clear steps with real bytes. The disk check counts both. If the summary download fails, chatting still starts: summaries use the chat model (what `run.sh` already does when `SUMMARY_MODEL` is missing).
3. **The release stays unsigned** (no Apple Developer ID). First run and INSTALL.md walk a non-developer past "Open Anyway" with pictures. The bundled llama-server and Python must be proven to run when quarantined (section 7, the biggest risk).
4. **Hugging Face only** for downloads. No reason found for a mirror: every pinned file is ungated and checksummed.
5. **One click downloads** the suggestion.
6. **The summary model is Gemma 4 E4B Q3_K_S (3.9 GB, unsloth)**, the model the maintainer already runs. Note: board C-12 says this quant can invent small details in summaries; the same model at Q4_0 (`ggml-org/gemma-4-E4B-it-GGUF`, 4,590,807,392 bytes, 4.6 GB, apache-2.0) is the better-quality option if C-12 shows a problem. Changing it is one catalog row.
7. **A 64 GB Mac is suggested Qwen4 35B-A3B** (32.9 GB, three files), not Gemma 4 26B-A4B (14.6 GB), which stays on screen B.
8. **The quarantine test runs on the maintainer's second Mac** (no VM).

**2026-12-08 (still in force):** two routes, both supported: the maintainer builds and runs from source; others download the unsigned dmg. Intel Macs are not supported.

## What the maintainer asked for (quoted)

- A first-time person must NOT see "install llama.cpp / uv / a .gguf by hand" (today `desktop/lib.js` `setupPage` says that).
- "look at their machine configurations and lets download one for them ... show them the size so they know in case they don't even have the storage to download it."
- "lets make sure all these are there before we can do a new release. the experience at least has to be good so a non developer can even test it."

## 1. What is built and what is not (main at 3f122098)

| Piece | State | Where |
|---|---|---|
| Bundled runtime: llama-server b13146 and Python 3.12.16 inside `Margin.app/Contents/Resources/margin/runtime`, pinned and hash-checked | built, PR #179 | `desktop/scripts/stage-release.sh`, `stage-runtime.sh`, `runtime-pins.json`; `run.sh` prefers the person's own llama-server, the bundled one last |
| Resumable, checksummed fetch (https only, `.part` + Range, 200-to-Range restarts, SHA-256 before rename, safe redirects, disk check every 256 MB) | built, PR #173 | `store/src/chatstore/downloads.py` |
| Download manager and routes (`GET /api/downloads/status`, `POST start/pause/resume/cancel`, page token) | built, PR #178; **step 2 extends it to a two-item queue with shards, `skip`, `use-file` and a restart that resumes** | `downloads_api.py`, `downloads_items.py`, `downloads_routes.py`, wired in `server.py` |
| Low disk pauses instead of failing | built, PR #494 | `downloads.LowDisk` |
| One catalog: nine rows (Gemma 4 ladder, Qwen4 35B, four Qwen3, the summary row), read by Python and JS | built, step 1 (PR #538, merged; replaced the four Qwen3 entries of PR #170) | `store/src/chatstore/model_catalog.json`, `model_catalog.py` |
| Pure chooser (fits in 55% of RAM, disk room + a 2 GB decimal margin, context by RAM, summary helper, Intel refusal, refusal on an unreadable memory, disk or chip) and `probe.js` | built, PR #175; extended by step 1 (PR #538, merged) | `desktop/firstrun/choose.js`, `desktop/test/firstrun-choose.test.js` |
| Hugging Face search, store function only | built, PR #472 | `model_catalog.search()`. **No route and no Settings page use it.** The Hugging Face pages in the chat UI are upstream llama.cpp router-mode screens; Margin runs single-model, so they do nothing and stay hidden. A Settings search is C-156 steps 3-4, not this plan. |
| Step 2 (PR open): two downloads in one run, sharded files, `MODEL_FILE`/`SUMMARY_FILE` in `server.env`, `firstrun.json`, a link to a model file I already have | built | `firstrun_state.py`, `downloads_api.py`, `run.sh` |
| Screens 0, A, B (step 4) and screen C with every failure (step 5) | built (in review) | `desktop/firstrun/copy.js` (all the words), `firstrun.js`, `firstrun.css`, `firstrun.html` |
| Not built | | the returning-user screen, the Open Anyway screen, the quarantine test |

Facts that shape the design:
- `main.js` `startUp()` loads `loading.html`, then `checkSetup()`; if anything is missing it shows `setupPage()` (brew, uv, .gguf). `waitUntilReady()` polls `:8123/health` and `:8124/health` and writes status text into `loading.html` by `executeJavaScript`.
- llama-server serves the chat page, so the first-run screens cannot live in the Svelte app. They are desktop-owned HTML in `desktop/firstrun/`.
- `run.sh` reads only an allowlist of `server.env` keys with values matching `^[A-Za-z0-9_.]+$` (no `/`). `MODEL` and `SUMMARY_MODEL` are not on it.
- `run.sh` picks the first `.gguf` it finds under `$DATA_DIR/models` when `MODEL` is unset. A summary file in that folder could be picked as the chat model.
- **Shell fence S8:** llama-server runs under a default-deny write profile (temp, devices, named project folders only; the data folder is write-denied). All model files are written by the **store**, never by llama-server. llama-server only reads them; `models/` is not on the profile's read-deny list. Step 2 tests that a wrapped llama-server loads a file from `models/`.
- Since step 2, `DownloadManager` runs a queue of up to two catalog items (the chat model, then the summary helper), each of one or more files, one file at a time. A summary row is never a chat model (`start` refuses it).

## 2. The catalog and the choice rule

Checked 2026-12-11 through the Hugging Face API (`https://huggingface.co/api/models/<repo>/tree/main` for byte size and LFS sha256; `https://huggingface.co/api/models/<repo>` for license tag and gating) and the model cards (`https://huggingface.co/google/gemma-4-12B-it`, `https://huggingface.co/google/gemma-4-E4B-it`, `.../gemma-4-26B-A4B-it`, `https://huggingface.co/Qwen/Qwen4-35B-A3B`). All are `license: apache-2.0`, `gated: false`. Gemma 4 cards link `https://ai.google.dev/gemma/docs/gemma_4_license`; step 1 quotes that page into `THIRD_PARTY_NOTICES.md`.

| id | Repo / file | Bytes | Shown | Default when RAM is |
|---|---|---|---|---|
| summary | `unsloth/gemma-4-E4B-it-GGUF` / `gemma-4-E4B-it-Q3_K_S.gguf` | 3,862,379,648 | 3.9 GB | never as the chat model (it is the summary model; chat choice on screen B). Checked 2026-12-11: `apache-2.0`, not gated; step 1 records the full sha256 from the tree API |
| small | `ggml-org/gemma-4-E4B-it-GGUF` / `gemma-4-E4B-it-Q4_0.gguf` | 4,590,807,392 | 4.6 GB | 8 GB |
| medium | `ggml-org/gemma-4-12B-it-GGUF` / `gemma-4-12B-it-Q4_0.gguf` | 7,219,673,216 | 7.2 GB | 16-24 GB |
| large | `ggml-org/gemma-4-26B-A4B-it-GGUF` / `gemma-4-26B-A4B-it-Q4_0.gguf` | 14,618,145,824 | 14.6 GB | 32-48 GB |
| xl | `ggml-org/Qwen4-35B-A3B-GGUF` / `Qwen4-35B-A3B-Q4_K_M-0000{1,2,3}-of-00003.gguf` | 32,897,838,496 (3 shards) | 32.9 GB | 64 GB or more |

- **Qwen4 exists only as 35B-A3B** (the Qwen org lists `Qwen4-35B-A3B` and its FP8 copy, nothing smaller), so the small tiers are Gemma 4. Qwen3 4B/8B/14B/30B stay pinned as screen-B choices (sizes from PR #170).
- **Gemma 4 31B (18.0 GB, dense) is left out:** at 36 GB of RAM it would beat 26B-A4B on size but answers slower on a Mac.
- The ggml-org repos are llama.cpp's own conversions; Q4_0 is the only 4-bit file they publish for Gemma 4.
- Shard sha256 values, each from the tree API: `3541f3a4...`, `5adee87d...`, `70d8ede7...` (full values go in the catalog file).

Rule (pure, `choose.js` plus a Python twin, both reading ONE file `store/src/chatstore/model_catalog.json`):
1. `fits = bytes <= 0.55 x RAM`. Largest fitting entry among small/medium/large/xl is the chat pick.
2. Summary model is added only when RAM >= 16 GB and the chat pick is not `small`. Under 20 GB (the 16 GB class) it is added only when chat weights + summary weights + 2,000,000,000 bytes for the context caches fit in 55% of memory, so a 16 GB Mac gets the chat model alone and the chat model writes summaries; from 20 GB up the plain rule applies (the GPU memory limit leaves room). On 8 GB the chat model writes summaries (two models do not fit). File sizes are decimal bytes and memory is GiB bytes; both are compared as plain bytes.
3. Room = free disk on the data folder's drive >= remaining bytes of chat + summary + a 2 GB (2,000,000,000 bytes) margin. "Not enough space" counts the suggested chat model plus the summary model when it is offered. A missing, NaN or negative memory or disk reading, or an unknown chip, is refused ("could not read this Mac"), never guessed. If only the chat model fits on disk, offer it alone and say "The summary model is skipped for now."
4. If memory allows a bigger one but disk does not, pick the biggest with room and say so. If nothing has room, say how much to free.
5. `CONTEXT`: under 12 GB 8192, under 20 GB 16384, else 32768 (unchanged).

Probe (`desktop/firstrun/probe.js`): `os.totalmem()`, `fs.statfsSync(dataDir)`, `process.arch`, `os.cpus()[0].model`. Nothing leaves the Mac. `MARGIN_PROBE` (JSON) is honoured only with `MARGIN_TEST=1`. `process.arch !== 'arm64'` shows the Intel screen.

## 3. Where files go and how run.sh finds them

- Chat models: `$DATA_DIR/models/<file>`. Summary model: `$DATA_DIR/models-summary/<file>` (outside `models/`, so neither `run.sh` nor `findChatModel` can mistake it for the chat model).
- `server.env` gains `MODEL_FILE=<name>` and `SUMMARY_FILE=<name>`: plain names that pass the existing value regex. `run.sh` resolves them to `$DATA_DIR/models/<name>` and `$DATA_DIR/models-summary/<name>` and uses them only if that file exists; an explicit `MODEL`/`SUMMARY_MODEL` env still wins. For shards, `MODEL_FILE` names shard 1 (llama-server loads the rest).
- "Use a model file I already have": the store makes a symlink in `models/` to the chosen `.gguf` and writes `MODEL_FILE` (the file is not copied; the store refuses a non-`.gguf` or a shard other than 1).
- `firstrun.json` in the data folder: `{state, chat: {id, file, source, state, verified}, summary: {...}}`, written atomically by the store (temp file, fsync, rename; a torn or foreign file reads as `choosing`). Overall states: `choosing`, `downloading`, `done` (`done` once the chat model is done and the summary is done, failed, skipped or cancelled). `verified` lists the shards whose sha256 already passed, so a restart does not hash a 28 GB shard again.
- **As built (step 2):** `server.env` is rewritten whole and atomically (the store replaces an older line of the key, because `run.sh` keeps the FIRST line of a key; every other line stays; the desktop's Configure save keeps the two names too). The two keys take a file name matching `^[A-Za-z0-9_][A-Za-z0-9_.-]*\.gguf$` with no `..` (hyphens are allowed, unlike the other keys, because real file names have them); `run.sh` checks the name itself and ignores a bad one. `MODEL_FILE` may be a link in `models/` only if the chain ends at a regular file named `*.gguf` (the "file I already have" case); `SUMMARY_FILE` must be a real file, never a link. The older `find` search skips the entry a refused `MODEL_FILE` named and anything that is not a regular file starting with the `GGUF` magic bytes. "A file I already have" checks the same magic, validates every name before it links anything and removes its links on any failure. `server.env` is written under a lock (store) and by temp file plus rename (desktop), each re-reading just before it writes. Downloads follow redirects only to https `huggingface.co` / `hf.co` hosts and stop at the expected size. A failed summary, a skipped one and a cancelled one leave the chat model `done`. The store re-checks free space (what is left plus 2 GB) before each item; low disk, at the start or mid-download, pauses and keeps the part. A killed store comes back with its items `paused` and the bytes they had; `resume` continues shard by shard. Test-only: with `MARGIN_TEST=1`, `MARGIN_CATALOG_FILE` and `MARGIN_DOWNLOAD_BASE` (http on 127.0.0.1 only) point the store at a local fake server; the store logs every item to `logs/downloads.log` (ids and byte counts, no paths).

## 4. The screens

Desktop-owned pages in `desktop/firstrun/` (`firstrun.html` with one view per state, `firstrun.css`), driven by `preload.js` `desktop.firstrun.*`. Margin tokens only; red only for failure; status dot shapes per AGENTS section 4. One decision per screen; a choice is a label plus at most one short line. A test asserts no first-run page contains "brew", "uv", "Terminal", ".gguf" or "llama.cpp".

Shown when nothing answers on `:8123`, `findChatModel()` finds nothing, and `firstrun.json` is not `done`.

**Screen 0, move to Applications** (only when `app.isInApplicationsFolder()` is false). "Move Margin to Applications first." One button: **Move to Applications** (`app.moveToApplicationsFolder()`). A translocated app runs from a read-only random path.

**Screen A, the suggestion.** Title "Margin will set up a model for you". Card: "Gemma 4 12B" / "7.2 GB, a good fit for this Mac's 24 GB of memory". Second line: "Plus a 3.9 GB helper that writes chat summaries. 11.1 GB in all; you have 212 GB free." Buttons: **Download 11.1 GB** (primary), "Choose another". Not enough disk: button off, red line "Not enough space. This needs 13.1 GB free and you have 3.1 GB. Free up 10.0 GB, then press Check again." **Check again**.

**Screen B, choose another.** One row per catalog entry: name, one line ("4.6 GB, faster, simpler answers"). A row that does not fit says why in that line and is disabled. Last row: "Use a model file I already have" (native file picker). Back returns to A. Picking a row goes back to A with that model as the suggestion (the decision stays on one screen).

**Screen C, progress**, two steps, each from the store's real status:

| State | Title | Detail |
|---|---|---|
| downloading (chat) | "Step 1 of 2: Downloading Gemma 4 12B" | "1.2 GB of 7.2 GB, 18 MB/s, about 6 minutes left" + bar; Pause, Cancel |
| downloading (summary) | "Step 2 of 2: Downloading the summary helper" | same detail; Pause, "Skip for now" |
| paused | "Download paused" | "1.2 GB of 7.2 GB saved. It carries on where it stopped." Resume, Cancel |
| checking | "Checking the download" | "Making sure the file is complete and unchanged." |
| starting | "Starting the model" | "Loading it into memory. This can take a minute." + elapsed seconds |
| ready | the chat opens | |

With no summary step the title drops "Step 1 of 2". Cancel asks once: "Stop and delete the 1.2 GB downloaded so far?" (Delete / Keep downloading).

**Failures** (reason, then a way forward):
- Offline before start: "Margin can't reach the internet to download the model." Try again / Use a model file I already have.
- Line cut: "The download stopped at 1.2 GB. Nothing is lost." Resume.
- Checksum: "The downloaded file did not match, so it was thrown away." Download again.
- Disk low (store pauses): "Your Mac ran low on space. Free up 2 GB, then resume." Resume.
- Summary step fails or is skipped: "The summary helper did not download. Margin will use the chat model for summaries." Continue. The `.part` is kept; the store resumes it in the background at the next launch, and the file is used from the next start after it is complete.
- Model did not start (no `/health` 200 within the timeout): "The model did not start. Your Mac may be short on memory." Try again / Choose a smaller model / Open the log.
- Quit mid-download: next launch opens screen C on the same step and resumes.

**Returning user:** no choices. `loading.html` is replaced by a firstrun view "Starting the model" with real elapsed seconds and llama-server `/health` (503 loading vs 200). `setupPage()` and `margin://guide` are deleted.

**Open Anyway walkthrough:** in INSTALL.md with four real screenshots (the block dialog, Privacy & Security, the Open Anyway button, the confirm dialog), and the same pictures on the releases page. The app cannot show it (macOS blocks it before it runs); it can show a screen if a bundled helper is blocked later (section 7).

## 5. Settings (later, own PRs, not in this plan)

Settings > Model (switch installed models, download another, search Hugging Face) is C-156. Settings > Providers (OpenRouter) needs its own plan.

## 6. Existing users untouched

First run starts only when no model is found. `run.sh` search order is unchanged when `MODEL_FILE` is unset. A PATH/Homebrew/`~/.local` llama-server is still preferred. `server.env` is only appended to. A test with a fake HOME holding the legacy Qwen4 shards checks first run never shows.

## 7. Biggest risk: the unsigned app's bundled programs when quarantined

Files dragged from a downloaded dmg carry `com.apple.quarantine`. "Open Anyway" approves `Margin.app`; it is not proven that macOS then lets the app launch `runtime/llama/llama-server`, `runtime/python/bin/python3` and their dylibs. Arm64 code must carry at least an ad-hoc signature or the kernel kills it.

The test (step 6), on a **new standard macOS user account** with no Homebrew (or a VM restored from snapshot):
1. Download the dmg from a draft GitHub release in Safari (so quarantine is set by the browser, not faked), drag to Applications, `xattr -l` on the app and on `runtime/llama/llama-server` to record the flag.
2. Open Anyway, then reach screen A. Record any second dialog.
3. Use "a model file I already have" with the E4B file copied in by USB (no download time) and get one answer.
4. Check `codesign -dv` on every Mach-O under `runtime/` and record the result.

If macOS blocks a bundled program:
- First fix, at build time: `stage-release.sh` ad-hoc signs every Mach-O under `runtime/` (`codesign --force --sign -`, dylibs first), then electron-builder signs the app with `identity: "-"` so the app's seal covers them. Re-run the test.
- Second fix, at first launch: `main.js` removes the quarantine flag from `Resources/margin/runtime` only (spawn `/usr/bin/xattr -dr com.apple.quarantine <dir>`), after the app itself was approved. Re-run the test, including on the newest macOS.
- If both fail: one first-run screen that shows the exact Privacy & Security step for the blocked helper, with a picture. The release stays blocked until a non-developer passes it.

## 8. The non-developer test before any release

On a fresh standard user account or a clean VM. One run on 8 GB, one on 16 GB or more. The observer only watches and writes down. Steps and pass rule as in `docs/RELEASE.md` section C, plus: the summary step shown honestly, the quarantine result from section 7, and "Skip for now" leaving a working chat. Any failure blocks the release.

## 9. Build steps (one Sonnet builder, one PR each)

Every PR: RED tests first, never ports 8123/8124 or the maintainer's profile, numbers in the PR body, "Stale copies updated" list. UI e2e runs in real Electron at **1440, 1024, 768, 390** with a no-horizontal-overflow check, and screenshots of every state go in the PR. At most two builders at once.

**Step 1: one catalog, chosen by this Mac** (MEDIUM; depends on nothing). Files: new `store/src/chatstore/model_catalog.json` (section 2 rows plus Qwen3 rows, `role: chat|summary`, `files: [{name, bytes, sha256}]` so shards fit), `model_catalog.py` and `desktop/firstrun/choose.js` read it, new `desktop/firstrun/probe.js`, `THIRD_PARTY_NOTICES.md` (Gemma 4 license text). Tests first: `firstrun-choose.test.js` at 8/16/24/32/36/48/64 GB with low disk, chat-only disk, no room, Intel; a Python test that the JSON parses and both languages pick the same; an opt-in network test that re-reads every byte count and sha256 from the tree API. Real run: the bundled llama-server b13146 loads E4B and answers one prompt (a Gemma 4 load failure means a pin bump in this PR); the maintainer's Qwen4 shards load the same way.

**Step 2: the store downloads both, and run.sh finds them** (built; PR `feat/firstrun-step2`; HIGH: `run.sh` config parsing, files written in the data folder; Opus review). Depends on step 1. Files: `downloads_api.py` (a queue of up to two items, chat then summary; multi-file entries; summary to `models-summary/`; `skip`), `downloads_routes.py`, new `firstrun_state.py` (`firstrun.json`, atomic write; `MODEL_FILE`/`SUMMARY_FILE` appended to `server.env`; symlink for "a file I already have"), `run.sh` (two new keys, resolved only inside their folders), `sourcelog` entry. Tests first: queue order, pause/resume/cancel per item, skip, shard resume across a restart, summary failure leaves chat `done`, a `MODEL_FILE` with `/` or `..` ignored, symlink refuses non-`.gguf`; a real-sandbox test that S8-wrapped llama-server reads a model from `models/`. Real run: a 20 MB fake model through the real store on a temp data folder and spare ports. **16 GB risk:** on a 16 GB Mac the two models (12B 7.2 GB plus E4B 3.9 GB) plus two context caches may exceed macOS's default GPU memory limit (about two thirds of RAM), so step 2's real run must load BOTH together on a 16 GB machine (or state that no such machine was available), and the chooser drops the summary model under 20 GB unless chat + summary + 2 GB of cache fit in 55% of memory (so at 16 GB it is dropped; review of PR #570).

**Step 3: desktop first-run state machine and bridge, no visuals** (MEDIUM; built, PR `feat/firstrun-step3`). Depends on step 2. As built: `machine.js` (pure), `driver.js` (talks to the store with the page token from the main process, so the page never holds it; starts the model; resumes once at open), `bridge.js` and `gate.js` (route and sender checks), `preload.js` gives `desktop.firstrun` (`state, start, pause, resume, cancel, skip, pickFile, checkAgain`, plus `go` for the clicks that only change the screen: continue, tryAgain, chooseAnother, chooseSmaller, back, pick, openLog, moveToApplications) to `firstrun.html` only. A model this app started earlier is restarted (not trusted) when the person tries again or picks another model; a store that dies during first run is asked for again and its downloads resume. The model is started when the chat model is `done` AND the summary helper has settled (done, skipped, or Continue pressed after a failure), so the first start already uses both files. Tests: `firstrun-machine.test.js`, `firstrun-driver.test.js` (a real store, `support/fake-hf.mjs`, `support/fake-llama.mjs`), `firstrun-bridge.test.js`, `firstrun-bridge.mjs` (real Electron). Files: new `desktop/firstrun/machine.js` (pure: probe + store status in, screen + actions out), `main.js` (starts the store alone, routes to first run, starts the model when chat is `done`), `preload.js` (`desktop.firstrun.{state, start, pause, resume, cancel, skip, pickFile, checkAgain}` only for the firstrun page). Tests first: `firstrun-machine.test.js` against a fake store for offline, line cut, checksum, disk low, summary failure, quit and reopen, model did not start; `desktop/test/support/fake-hf.mjs` (Range/206, drop at N bytes, wrong bytes, offline) and a fake llama-server (`/health` 503 for 3 s then 200).

**Step 4: screens 0, A and B** (built: `copy.js` holds every word and button as pure data, `firstrun.js` only draws it; tests `firstrun-copy.test.js` and `firstrun-choose.mjs`; LOW-MEDIUM; can run beside step 3 once step 3's machine API is merged or stubbed in tests only). Files: `desktop/firstrun/firstrun.html`, `firstrun.css`, view code. Tests first: copy test (forbidden words), one-decision check (A has two buttons; B rows are label + one line), e2e `desktop/test/firstrun-choose.mjs` at the four widths on a temp HOME with a shim PATH whose `python3`, `uv`, `brew`, `llama-server` log and exit 99 (none may be called).

**Step 5: screen C and every failure** (MEDIUM; built, PR `feat/firstrun-step5`). Depends on steps 3 and 4. As built: every state of `machine.js` has its words in `copy.js` (progress with bytes, speed and time left, paused, checking, low disk, each failure kind, the summary helper failing or skipped, starting with the seconds so far, the model not starting, ready). Cancel asks once; that question is the page's own (`view(state, { confirmCancel })`), not a machine state. The model-did-not-start screen draws the machine's `reason` in plain words (another program holds what the model needs); an unknown reason says "Margin could not start it" and points to the log, never the raw text. The only change to `machine.js` is `label` in the progress data (the model's name for the title). The e2e uses a real store, a fake Hugging Face, a fake model and, for low disk, a small real disk image; the "checking" and "ready" screens are drawn from the machine's answer on the real page, because the store checks a test-size file in milliseconds and the page leaves at once when the model answers. e2e `desktop/test/firstrun-progress.mjs`: download both, pause, resume, checking, starting, first reply; skip summary; summary failure; offline then retry; checksum; disk low; quit mid-download then resume. Four widths, screenshots of each state.

**Step 6: returning user, old pages removed, quarantine handling** (HIGH: launch path and the release build; Opus review). Depends on step 5. Files: `main.js`, `lib.js` (delete `setupPage`, packaged `checkSetup` reports only the model), `loading.html` replaced, `stage-release.sh` (ad-hoc sign runtime Mach-O), `release-smoke.mjs` (packaged app reaches screen A, then the chat with a fake model). Tests first: returning user goes straight to "Starting the model"; legacy-Qwen4 HOME never sees first run; smoke asserts every runtime Mach-O has a valid signature. The section 7 clean-account test is run by the builder on a second macOS user account if one exists; otherwise it is the maintainer's step.

**Step 7: INSTALL.md, RELEASE.md and the maintainer's checklist** (LOW). Depends on step 6 and a built dmg. Files: `docs/INSTALL.md` (Gemma 4 table, two downloads, the four Open Anyway screenshots replacing every `[SCREENSHOT: ...]`, remove the "after PR" notes and the old Qwen2.5-3B license line), `docs/RELEASE.md` (section C points at the checklist; record the quarantine result), the maintainer's checklist (section 8 as tick boxes, with the fields to record) lives in `docs/RELEASE.md` section C, not in a separate file.

Parallel: steps 1 and the INSTALL.md text parts of 7 can start together; 3 and 4 together after 2. **Maintainer needed:** the clean-account or VM run (section 7 and section 8), the 8 GB machine, and the decision to tag.

## 10. Open questions for the maintainer

None. The three questions of this revision were answered on 2026-12-11 (decisions 6 to 8 above).
