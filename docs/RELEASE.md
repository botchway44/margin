# Building a release

Back to the [README](../README.md) or the [docs index](README.md).

## What you need

- An Apple Silicon Mac.
- Node 24 (with Homebrew: `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`).
- Network access the first time. electron-builder downloads Electron and its dmg tools.

The result is unsigned (ad-hoc signed only; maintainer decision 2026-12-08, no Apple Developer ID for now). People open it with the "Open Anyway" steps in [INSTALL.md](INSTALL.md).

## The picture: the release pipeline

[![Building a release](images/release-01-build-pipeline.png)](images/release-01-build-pipeline.svg)

Three columns, nine steps, one direction. A dark box is a check that stops the build. The two boxes at the bottom say who may publish: nobody but the maintainer, by hand.

Where in the code: `scripts/release.sh`, `scripts/release_scan.py`, `desktop/scripts/release-smoke.mjs`, `desktop/scripts/stage-release.sh`, `.github/workflows/release.yml`.

## Build (one command)

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out /tmp/margin-release        # add --skip-tests to go faster

It never tags, uploads or publishes. It does these steps and stops at the first failure:

1. Proves the scanner can find planted problems (`scripts/release_scan.py selftest`).
2. Builds the chat UI from a clean environment (no `VITE_*`, no test ports) and asserts that only `127.0.0.1:8124` is baked in, and no Llama mark or name.
3. Runs the tests: the brand guard, the desktop node tests, and the store tests.
4. Stages run.sh, store/, browser/, scripts/, the UI, docs, licenses and the bundled runtime (Python and llama-server), then runs electron-builder (unsigned dmg and zip, Apple Silicon).
5. Scans the packaged app: no personal files (`.env`, `.db`, `.venv`, `client_secret*`, keys), no secrets, no Llama mark, and `LICENSE`, `NOTICE.md`, `THIRD_PARTY_NOTICES.md` inside. It also checks the ad-hoc signature and that there is no Developer ID.
6. Mounts the dmg, checks `Margin.app` is in it and scans it again, and checks the zip holds the notices.
7. Starts the packaged app on a throwaway HOME, user-data folder and spare ports (18123/18124) and checks that it opens on the setup screen.
8. Writes `SHA256SUMS` and checks it.
9. Writes `RELEASE-NOTES-DRAFT.md` from `RELEASE_NOTES.md` plus the checksums.

Output folder: `Margin-<version>-mac-arm64.dmg`, `.zip`, `SHA256SUMS`, `RELEASE-NOTES-DRAFT.md`, `mac-arm64/Margin.app`.

### On GitHub

The **release** workflow (`.github/workflows/release.yml`) runs the same script on a macOS runner. Start it by hand (Actions > release > Run workflow). It uploads the files as workflow artifacts. If you type a tag (like `v0.1.1`) in the form, it also creates a **draft** release. It never publishes and never creates a tag by itself.

### The steps by hand

    cd ui/apps/chat && npm ci && npm run build && cd ../../..
    cd desktop && npm ci && node --test test/*.test.js
    cd ../store && uv run pytest -q --deselect tests/test_browser_real.py --deselect tests/test_sandbox_real.py
    cd ../desktop && npm run dist          # output in desktop/release/

## What is inside the app

- Everything the app needs at runtime is in `Margin.app/Contents/Resources/margin`: run.sh, store/, browser/, scripts/, ui/apps/chat/dist, docs/, licenses and the `runtime/` folder (Python and llama-server).
- The app's own code is in `Resources/app`.
- When packaged, `desktop/main.js` finds run.sh there. In development it uses the repository. `LLAMA_RUN_SH` overrides both.
- The store's Python environment is created in `~/.margin/venv`, not inside the app.

## Check it

`scripts/release.sh` does these checks. To repeat one on an existing build:

    python3 scripts/release_scan.py bundle <Margin.app>/Contents/Resources/margin ui/apps/chat/node_modules/@ggml-org/llama-brand
    (cd <output> && shasum -a 256 -c SHA256SUMS)
    node desktop/scripts/release-smoke.mjs <Margin.app>

## Release checklist (for the coordinator)

Do these in order. A release is blocked if any step fails. Do not tag or publish until the maintainer says so.

### A. Before building

1. Check the pieces this release depends on are merged to `main`:
   - the bundled runtime (llama-server and Python in the app): merged (PR #179). `desktop/scripts/stage-release.sh` stages it (`stage-runtime.sh`) unless you pass `--no-runtime`, which `scripts/release.sh` does not.
   - the model downloads: merged (PR #178).
   - the first-run screens: **not built yet**. The model catalog and the chooser (C-90 step 1) are merged; the screens are the later steps in `docs/plans/zero-setup-first-run.md`.
   Until the first-run screens exist, the section C test below cannot pass, because a person still has to install a model by hand.
2. Set `version` in `desktop/package.json` (the file names come from it: `Margin-<version>-mac-arm64.dmg` and `.zip`).
3. Update `RELEASE_NOTES.md` (it becomes the release text) and make sure [INSTALL.md](INSTALL.md) matches the build, including real screenshots in place of every `[SCREENSHOT: ...]` placeholder.

### B. Build

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out <empty folder>

It stops at the first failure and prints `output: <folder>`. Needs Apple Silicon, Node 24, uv and python3. Keep the folder: it holds the dmg, zip, `SHA256SUMS` and `RELEASE-NOTES-DRAFT.md`. (`scripts/release.sh` calls `stage-release.sh` itself; `npm run dist` in `desktop/` runs the same staging without the checks.)

### C. The clean-Mac test with a non-developer (needs the first-run screens)

Source: `docs/plans/zero-setup-first-run.md`, section 8. Use a **fresh macOS user account** (standard user, no Homebrew or developer tools) or a clean macOS VM restored from a snapshot before each run. Do one run on an 8 GB machine or VM and one on 16 GB or more. Copy the dmg onto it from the release folder (the real flow downloads it in Safari from a GitHub release page, so for the final check use the draft release). The observer only watches and writes things down.

1. Download the dmg in Safari, open it, drag Margin to Applications, open it. Write down every macOS warning and take a screenshot of each.
2. Follow the Open Anyway steps in INSTALL.md without help. Accept the model suggestion. Record the screen and the time to the first reply, and everything the person asked.
3. Repeat with Wi-Fi off at the start, then switch it on. Then repeat with the disk filled until less than the model size is free.
4. Quit during the download, reopen: it must resume.
5. Ask one question and get an answer. Quit, reopen: it must go straight to the chat.

**Pass** only if: no Terminal, no help from the observer, no mention of brew, uv or .gguf, progress always moving or clearly paused, and a reply in the chat. Any failure blocks the release.

**Record** (in the release PR): macOS version and Mac model and memory for each run, free disk before, the warnings seen with screenshots, time from first open to first reply, every question the person asked, pass or fail for each of the five steps, and the bundled-llama-server result (did macOS block it while quarantined).

### D. Publish (the maintainer says go)

1. Check the files: `cd <output folder> && shasum -a 256 -c SHA256SUMS`. `SHA256SUMS` covers the `.zip` and the `.dmg` only. Publish exactly these two files and no rebuilt copy: a rebuild changes the sums.
2. Tag only after the maintainer says so: `git tag v<version>` on the merged `main` commit, then push the tag. Never before.
3. Create the GitHub release by hand (or run the **release** workflow with the tag typed in, which makes a **draft**), with the dmg, the zip and `SHA256SUMS`. Use `RELEASE-NOTES-DRAFT.md` as the text; it already holds the checksums and the unsigned note.
4. Download the files back from the draft release page and compare their `shasum -a 256` with the text.
5. The maintainer reviews the draft and publishes it. Nobody else does.

## Not done yet

- An Apple Developer ID signature and notarization (needs a paid developer account; maintainer decision: not for now).
- Intel (`x64`) builds.
