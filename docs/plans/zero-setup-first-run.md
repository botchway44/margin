# Plan: zero-setup first run (C-90) and the release gate (C-91)

Status: steps 1 to 6 are built and merged (PRs #538, #570, #595, #607, #608, #609): one JSON catalog, probe and chooser; store downloads both models and `run.sh` finds them; desktop state machine and bridge; screens 0, A, B, C and every failure; returning user's "Starting the model" page, old setup page and `loading.html` removed, bundled programs signed ad-hoc and checked at launch, packaged smoke test. **Step 7 is half done:** text parts (`docs/INSTALL.md`, `docs/RELEASE.md`, `RELEASE_NOTES.md`, C-301) are in PR #623; the Open Anyway screenshots are done from the owner's clean-Mac test, which is still in progress. The section 7 and 8 tests on a clean account are the maintainer's.

## Maintainer decisions

**2026-12-11 (this revision)**
1. **The default model is picked by what this Mac can handle** (memory, free disk, Apple silicon) from newer families whose size and license were checked (section 2). The person can change afterwards: screen B's list, "Use a model file I already have", and any Hugging Face model later through Settings (C-156).
2. **First run also downloads the small summary model.** Screen C shows two steps with real bytes; the disk check counts both. If the summary download fails, chat still starts (summaries use the chat model, as `run.sh` does when `SUMMARY_MODEL` is missing).
3. **The release stays unsigned** (no Apple Developer ID). First run and INSTALL.md walk a non-developer past "Open Anyway" with pictures. The bundled llama-server and Python must be proven to run when quarantined (section 7, the biggest risk).
4. **Hugging Face only** for downloads (every pinned file is ungated and checksummed). 5. **One click downloads** the suggestion.
6. **The summary model is Gemma 4 E4B Q3_K_S (3.9 GB, unsloth)**, the one the maintainer runs. Board C-12 says this quant can invent small details; Q4_0 (`ggml-org/gemma-4-E4B-it-GGUF`, 4,590,807,392 bytes, apache-2.0) is the better option if C-12 shows a problem; changing it is one catalog row.
7. **A 64 GB Mac is suggested Qwen4 35B-A3B** (32.9 GB, three files); Gemma 4 26B-A4B (14.6 GB) stays on screen B.
8. **The quarantine test runs on the maintainer's second Mac** (no VM).

**2026-12-08 (still in force):** two routes: the maintainer builds from source; others download the unsigned dmg. Intel Macs are not supported.

## What the maintainer asked for (quoted)

- A first-time person must NOT see "install llama.cpp / uv / a .gguf by hand" (old `desktop/lib.js` `setupPage` said that).
- "look at their machine configurations and lets download one for them ... show them the size so they know in case they don't even have the storage to download it."
- "lets make sure all these are there before we can do a new release. the experience at least has to be good so a non developer can even test it."

## 1. What is built and what is not (main at 3f122098)

Built: bundled runtime (llama-server b13146, Python 3.12.16, pinned and hash-checked, PR #179; `run.sh` prefers the person's own llama-server, bundled last); resumable checksummed fetch (`downloads.py`, PR #173); download manager and routes (`/api/downloads/status`, `start/pause/resume/cancel`; step 2 made it a two-item queue with shards, `skip`, `use-file`); low disk pauses (`downloads.LowDisk`, PR #494); one nine-row catalog (`model_catalog.json`); pure chooser and `probe.js` (`desktop/firstrun/choose.js`); screens 0, A, B, C with every failure. Hugging Face search is a store function only (`model_catalog.search()`, PR #472): **no route or Settings page uses it** (C-156 steps 3-4).

Design facts: first-run screens are desktop-owned HTML in `desktop/firstrun/` because llama-server serves the chat page. `run.sh` reads only an allowlist of `server.env` keys with values matching `^[A-Za-z0-9_.]+$`, and with `MODEL` unset picks the first `.gguf` under `$DATA_DIR/models` (so a summary file there could become the chat model). Under the shell fence (S8) llama-server only reads model files; the **store** writes them. `DownloadManager` runs up to two items (chat, then summary), one file at a time; a summary row is never a chat model.

## 2. The catalog and the choice rule

Checked 2026-12-11 through the Hugging Face API (tree API for bytes and LFS sha256, model API for license and gating) and model cards. All are `license: apache-2.0`, `gated: false`. Gemma 4 cards link `https://ai.google.dev/gemma/docs/gemma_4_license`; step 1 quotes it into `THIRD_PARTY_NOTICES.md`.

| id | Repo / file | Bytes | Shown | Default when RAM is |
|---|---|---|---|---|
| summary | `unsloth/gemma-4-E4B-it-GGUF` / `gemma-4-E4B-it-Q3_K_S.gguf` | 3,862,379,648 | 3.9 GB | never the chat model (summary only) |
| small | `ggml-org/gemma-4-E4B-it-GGUF` / `gemma-4-E4B-it-Q4_0.gguf` | 4,590,807,392 | 4.6 GB | 8 GB |
| medium | `ggml-org/gemma-4-12B-it-GGUF` / `gemma-4-12B-it-Q4_0.gguf` | 7,219,673,216 | 7.2 GB | 16-24 GB |
| large | `ggml-org/gemma-4-26B-A4B-it-GGUF` / `gemma-4-26B-A4B-it-Q4_0.gguf` | 14,618,145,824 | 14.6 GB | 32-48 GB |
| xl | `ggml-org/Qwen4-35B-A3B-GGUF` / `Qwen4-35B-A3B-Q4_K_M-0000{1,2,3}-of-00003.gguf` | 32,897,838,496 (3 shards) | 32.9 GB | 64 GB or more |

- **Qwen4 exists only as 35B-A3B**, so small tiers are Gemma 4. Qwen3 4B/8B/14B/30B stay as screen-B choices (sizes from PR #170).
- **Gemma 4 31B (18.0 GB, dense) is left out:** at 36 GB it would beat 26B-A4B on size but answers slower on a Mac.
- ggml-org repos are llama.cpp's own conversions; Q4_0 is the only 4-bit file they publish for Gemma 4. Shard sha256 values are in the catalog file.

Rule (pure, `choose.js` plus a Python twin, both reading `store/src/chatstore/model_catalog.json`):
1. `fits = bytes <= 0.55 x RAM`; the largest fitting of small/medium/large/xl is the chat pick.
2. Summary model only when RAM >= 16 GB and the pick is not `small`. Under 20 GB it is added only when chat + summary weights + 2,000,000,000 bytes of context caches fit in 55% of memory (so a 16 GB Mac gets the chat model alone and it writes summaries); from 20 GB the plain rule applies. On 8 GB the chat model writes summaries. File sizes are decimal bytes, memory is GiB bytes, compared as plain bytes.
3. Room = free disk on the data folder's drive >= remaining bytes of chat + summary + 2,000,000,000. A missing, NaN or negative memory or disk reading, or an unknown chip, is refused ("could not read this Mac"), never guessed. If only the chat model fits on disk, offer it alone and say "The summary model is skipped for now."
4. If memory allows bigger but disk does not, pick the biggest with room and say so; if nothing has room, say how much to free.
5. `CONTEXT`: under 12 GB 8192, under 20 GB 16384, else 32768.

Probe (`desktop/firstrun/probe.js`): `os.totalmem()`, `fs.statfsSync(dataDir)`, `process.arch`, `os.cpus()[0].model`; nothing leaves the Mac. `MARGIN_PROBE` (JSON) is honoured only with `MARGIN_TEST=1`. `process.arch !== 'arm64'` shows the Intel screen.

## 3. Where files go and how run.sh finds them

- Chat models: `$DATA_DIR/models/<file>`; summary: `$DATA_DIR/models-summary/<file>` (outside `models/` so never mistaken for the chat model). `server.env` gains `MODEL_FILE` and `SUMMARY_FILE` (plain names); `run.sh` resolves them in those folders only if the file exists; explicit `MODEL`/`SUMMARY_MODEL` env wins; for shards `MODEL_FILE` names shard 1.
- "Use a model file I already have": the store links it into `models/` and writes `MODEL_FILE` (no copy; refuses non-`.gguf` or a shard other than 1).
- `firstrun.json` in the data folder (`{state, chat, summary}`, atomic write; a torn file reads as `choosing`); states `choosing`, `downloading`, `done`; `verified` lists shards whose sha256 passed so a restart does not rehash a 28 GB shard.
- **As built (step 2):** `server.env` is rewritten whole and atomically (an older line of the key is replaced because `run.sh` keeps the FIRST); key values match `^[A-Za-z0-9_][A-Za-z0-9_.-]*\.gguf$`, no `..`; `run.sh` re-checks and ignores a bad one. `MODEL_FILE` may be a link only if the chain ends at a regular `*.gguf`; `SUMMARY_FILE` must be a real file; the `find` fallback requires the `GGUF` magic bytes. Downloads follow redirects only to https `huggingface.co`/`hf.co` and stop at the expected size. A failed, skipped or cancelled summary leaves chat `done`. Free space (left plus 2 GB) is re-checked per item; low disk pauses and keeps the part; a killed store returns with items `paused`. Test-only (`MARGIN_TEST=1`): `MARGIN_CATALOG_FILE`, `MARGIN_DOWNLOAD_BASE` (http on 127.0.0.1) point at a fake server.

## 4. The screens

Desktop-owned pages in `desktop/firstrun/` driven by `desktop.firstrun.*`. One decision per screen; a choice is a label plus at most one short line; red only for failure. A test asserts no first-run page contains "brew", "uv", "Terminal", ".gguf" or "llama.cpp". Shown when nothing answers on `:8123`, no chat model is found, and `firstrun.json` is not `done`.

- **Screen 0** (only outside Applications): one button **Move to Applications** (a translocated app runs from a read-only path). **Screen A:** "Margin will set up a model for you", the model with size and why it fits, the 3.9 GB helper, total and free space, **Download <total>**, "Choose another"; no room: button off, red line with needed and free GB, **Check again**. **Screen B:** one row per catalog entry (name plus one line; a row that does not fit says why and is disabled), last row "Use a model file I already have" (native picker); picking returns to A.
- **Screen C**, two steps from real store status: "Step 1 of 2: Downloading <model>" (bytes, speed, time left, Pause, Cancel), "Step 2 of 2: ... summary helper" (Pause, "Skip for now"), paused, checking, "Starting the model" with elapsed seconds, then the chat opens. Cancel asks once.
- **Failures** (reason, then a way forward): offline; line cut ("Nothing is lost", Resume); checksum (file thrown away, Download again); disk low (free 2 GB, Resume); summary failed or skipped (chat model writes summaries, Continue; the `.part` resumes in the background next launch); model did not start (Try again / Choose a smaller model / Open the log); quit mid-download (reopens screen C and resumes).
- **Returning user:** a "Starting the model" view with elapsed seconds and `/health`; `setupPage()` and `margin://guide` are deleted. **Open Anyway walkthrough:** INSTALL.md and the releases page, four real screenshots (the app cannot show it; macOS blocks before it runs).

## 5. Settings (later, own PRs, not in this plan)

Settings > Model (switch installed models, download another, search Hugging Face) is C-156. Settings > Providers (OpenRouter) needs its own plan.

## 6. Existing users untouched

First run starts only when no model is found. `run.sh` search order is unchanged when `MODEL_FILE` is unset; a PATH/Homebrew/`~/.local` llama-server is still preferred; `server.env` is only appended to. A test with a fake HOME holding legacy Qwen4 shards checks first run never shows.

## 7. Biggest risk: the unsigned app's bundled programs when quarantined

Files from a downloaded dmg carry `com.apple.quarantine`. "Open Anyway" approves `Margin.app`; it is not proven macOS then lets it launch `runtime/llama/llama-server`, `runtime/python/bin/python3` and their dylibs. Arm64 code needs at least an ad-hoc signature.

Test (step 6), on a **new standard macOS user account** with no Homebrew: download the dmg from a draft GitHub release in Safari (so the browser sets quarantine), drag to Applications, `xattr -l` the app and `llama-server`; Open Anyway, reach screen A, record any second dialog; use "a model file I already have" with E4B copied by USB and get one answer; `codesign -dv` every Mach-O under `runtime/`.

If macOS blocks a bundled program: first fix at build time, `stage-release.sh` ad-hoc signs every Mach-O under `runtime/` (`codesign --force --sign -`, dylibs first) and electron-builder signs the app with `identity: "-"`; second fix at first launch, `main.js` removes the quarantine flag from `Resources/margin/runtime` only (`/usr/bin/xattr -dr com.apple.quarantine <dir>`) after the app is approved; re-test each, including the newest macOS. If both fail: one first-run screen showing the exact Privacy & Security step with a picture; the release stays blocked until a non-developer passes it.

## 8. The non-developer test before any release

Fresh standard user account or clean VM; one run on 8 GB, one on 16 GB or more; the observer only watches and writes down. Steps and pass rule as `docs/RELEASE.md` section C, plus: the summary step shown honestly, the section 7 quarantine result, and "Skip for now" leaving a working chat. Any failure blocks the release.

## 9. Build steps (one Sonnet builder, one PR each)

Every PR: RED tests first, never ports 8123/8124 or the maintainer's profile, numbers in the PR body, "Stale copies updated" list; UI e2e in real Electron at **1440, 1024, 768, 390** with a no-overflow check. At most two builders.

- **Step 1 catalog chosen by this Mac** (MEDIUM, built): `model_catalog.json`, `model_catalog.py`, `choose.js`, `probe.js`, Gemma 4 license in `THIRD_PARTY_NOTICES.md`; chooser tests at 8 to 64 GB with low disk, no room and Intel; Python parity test; opt-in network test re-reading sizes and sha256; bundled llama-server loads E4B (a load failure means a pin bump).
- **Step 2 store downloads both, run.sh finds them** (HIGH, built, Opus review): `downloads_api.py`, `downloads_routes.py`, `firstrun_state.py`, `run.sh`; tests for queue order, per-item pause/resume/cancel, skip, shard resume across restart, summary failure leaves chat `done`, bad `MODEL_FILE` ignored, S8-wrapped llama-server reads `models/`. **16 GB risk:** 12B (7.2 GB) + E4B (3.9 GB) + two caches may exceed macOS's default GPU limit (about two thirds of RAM), so the summary model is dropped under 20 GB unless chat + summary + 2 GB fit in 55% (PR #570 review).
- **Step 3 desktop state machine and bridge, no visuals** (MEDIUM, built): `machine.js` (pure), `driver.js` (page token held by the main process), `bridge.js`, `gate.js`, `preload.js`. The model starts when chat is `done` AND the summary has settled; a model this app started earlier is restarted on retry or a new pick.
- **Step 4 screens 0, A, B** (built): `copy.js` holds every word as data; copy test and e2e `firstrun-choose.mjs` with shim `python3`, `uv`, `brew`, `llama-server` that exit 99 if called.
- **Step 5 screen C and every failure** (built): every machine state has words in `copy.js`; an unknown start failure says "Margin could not start it" and points to the log, never raw text; e2e `firstrun-progress.mjs` (real store, fake Hugging Face, fake model, small disk image).
- **Step 6 returning user, old pages removed, quarantine handling** (HIGH, built, Opus review): `main.js`, `lib.js` (`setupPage` deleted), `loading.html` replaced, `stage-release.sh` ad-hoc signs runtime Mach-O, `release-smoke.mjs`. The section 7 test is the maintainer's if no second account exists.
- **Step 7 INSTALL.md, RELEASE.md, checklist** (LOW, half done): INSTALL (Gemma 4 table, two downloads, four screenshots, drop "after PR" notes and the old Qwen2.5-3B license line); `docs/RELEASE.md` section C holds the section 8 checklist and the quarantine result.

**Maintainer needed:** the clean-account run (7 and 8), the 8 GB machine, and the decision to tag.

## 10. Open questions for the maintainer

None. The three questions of this revision were answered on 2026-12-11 (decisions 6 to 8).
