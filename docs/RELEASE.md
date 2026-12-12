# Building a release

Back to the [README](../README.md) or the [docs index](README.md).

## What you need

- An Apple Silicon Mac.
- Node 24 (with Homebrew: `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`).
- Network access the first time. electron-builder downloads Electron and its dmg tools.

The result is unsigned. **Apple Developer ID signing and notarization are not used** (maintainer decision 2026-12-08: no paid Apple account for now). The app and the programs inside it carry only an ad-hoc signature (`codesign --sign -`), which needs no account and does not make macOS trust the app. People open it with the "Open Anyway" steps in [INSTALL.md](INSTALL.md).

**What is published today:** only 0.1.0, which does not carry the bundled runtime or the first-run screens (it needs llama.cpp and uv installed by hand). A build made from this repository now carries both. They reach people only when the maintainer publishes the next release.

## The release pipeline

There is a picture of the pipeline in `docs/images/release-01-build-pipeline.svg`, but it is out of date and is not shown here: it still gives the smoke test's old ports (18123/18124), says the app "must open on the setup screen", and has no step for signing the bundled runtime. The numbered list below is correct. A dark box in that picture meant a check that stops the build; the two boxes at the bottom said nobody but the maintainer publishes, by hand.

Where in the code: `scripts/release.sh`, `scripts/release_scan.py`, `desktop/scripts/release-smoke.mjs`, `desktop/scripts/stage-release.sh`, `.github/workflows/release.yml`.

## Build (one command)

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out /tmp/margin-release        # add --skip-tests to go faster

It never tags, uploads or publishes. It does these steps and stops at the first failure:

1. Proves the scanner can find planted problems (`scripts/release_scan.py selftest`).
2. Builds the chat UI from a clean environment (no `VITE_*`, no test ports) and asserts that only `127.0.0.1:8124` is baked in, and no Llama mark or name.
3. Runs the tests: the brand guard, the desktop node tests, and the store tests.
4. Stages run.sh, store/, browser/, scripts/, the UI, docs, licenses and the bundled runtime (Python and llama-server) with `desktop/scripts/stage-release.sh`. That script then runs `desktop/scripts/sign-runtime.sh`, which ad-hoc signs every Mach-O file under `runtime/` (libraries first) and verifies each one. If any file cannot be signed or does not verify, the script exits non-zero and the build stops. `scripts/release.sh` then runs `electron-builder` itself (unsigned dmg and zip, Apple Silicon; the app is signed ad-hoc with `identity: "-"`, so its seal covers the runtime).
5. Scans the packaged app: no personal files (`.env`, `.db`, `.venv`, `client_secret*`, keys), no secrets, no Llama mark, and `LICENSE`, `NOTICE.md`, `THIRD_PARTY_NOTICES.md` inside. It also checks the ad-hoc signature and that there is no Developer ID.
6. Mounts the dmg, checks `Margin.app` is in it and scans it again, and checks the zip holds the notices.
7. The smoke test, `desktop/scripts/release-smoke.mjs`. It starts the packaged app on a throwaway HOME and user-data folder, on its own ports 18741 (model) and 18742 (chat store), never 8123/8124. It checks: opened outside Applications, the app says "Move Margin to Applications first."; every Mach-O file under `runtime/` has a valid signature; with no model it opens first run and shows screen A ("Margin will set up a model for you"); with a model file and a fake model server it opens the chat. Nothing is downloaded. Run by hand: `node desktop/scripts/release-smoke.mjs <Margin.app>`. `--skip-runtime` is only for a developer build made with `stage-release.sh --no-runtime` (no bundled Python or llama-server): the signature checks are skipped and the store then needs `python3` and `uv` on the Mac. `scripts/release.sh` never passes it, so a release build always checks the runtime.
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

`npm run dist` runs `scripts/stage-release.sh` (which stages the runtime and ad-hoc signs it; a signing failure stops it) and then `electron-builder --mac zip dmg --arm64 --publish never`. It does not run the scans or the smoke test.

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
   - the first-run screens (C-90 steps 1 to 6): merged (PRs #538, #570, #595, #607, #608, #609). What is still open is the real-Mac test in section C and the screenshots in INSTALL.md (step 7 of the plan).
2. Set `version` in `desktop/package.json` (the file names come from it: `Margin-<version>-mac-arm64.dmg` and `.zip`).
3. Update `RELEASE_NOTES.md` (it becomes the release text) and make sure [INSTALL.md](INSTALL.md) matches the build. INSTALL.md has no screenshots yet: they are to be taken from a built app and added after the clean-Mac test. `RELEASE_NOTES.md` and INSTALL.md must say exactly what the release being published contains: never describe the bundled runtime or the first-run screens as part of a release that does not have them.

### B. Build

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out <empty folder>

It stops at the first failure and prints `output: <folder>`. Needs Apple Silicon, Node 24, uv and python3. Keep the folder: it holds the dmg, zip, `SHA256SUMS` and `RELEASE-NOTES-DRAFT.md`. (`scripts/release.sh` calls `stage-release.sh` itself; `npm run dist` in `desktop/` runs the same staging without the checks.)

### C. The clean-Mac test with a non-developer

Source: `docs/plans/zero-setup-first-run.md`, section 8. Use a **fresh macOS user account** (standard user, no Homebrew or developer tools) or a clean macOS VM restored from a snapshot before each run. Do one run on an 8 GB machine or VM and one on 16 GB or more. Copy the dmg onto it from the release folder (the real flow downloads it in Safari from a GitHub release page, so for the final check use the draft release). The observer only watches and writes things down.

1. Download the dmg in Safari, open it, drag Margin to Applications, open it. Write down every macOS warning and take a screenshot of each.
2. Follow the Open Anyway steps in INSTALL.md without help. Accept the model suggestion. Record the screen and the time to the first reply, and everything the person asked.
3. Repeat with Wi-Fi off at the start, then switch it on. Then repeat with the disk filled until less than the model size is free.
4. Quit during the download, reopen: it must resume.
5. Ask one question and get an answer. Quit, reopen: it must go straight to the chat.

**Pass** only if: no Terminal, no help from the observer, no mention of brew, uv or .gguf, progress always moving or clearly paused, and a reply in the chat. Any failure blocks the release.

#### The maintainer's checklist on a clean Mac (plan sections 7 and 8)

From the PR that added the launch path and the signing (#609). Use a second macOS user (standard, no Homebrew) or a clean VM.

1. Make the build: `scripts/release.sh --out <empty folder>` (it downloads the pinned, hash-checked runtime). Run `node desktop/scripts/release-smoke.mjs <Margin.app>` on it; all lines must be `ok`.
2. On the clean Mac: download the dmg from the draft release in Safari, drag to Applications, then run `xattr -l` on the app and on `runtime/llama/llama-server` and record the quarantine flag.
3. Open Anyway, then reach screen A. Record any second dialog.
4. Look in `~/.margin/logs/desktop.log` for `helpers blocked by macOS`. Absent: the build-time signing was enough. Present with `the helpers run now`: the first-launch fix was needed (keep it). Present with `still blocked`: the page showed; record what macOS asked for and whether the wording on the page matches (it says "Open Anyway"; not yet seen on a real block, and the page has no picture).
5. `codesign -dv` on each Mach-O under `runtime/`; confirm the smoke's count matches.
6. Use "Use a model file I already have" with the E4B file and get one answer.
7. Quit and reopen: it must say "Starting the model" and open the chat, never first run.
8. Open the app straight from the dmg without dragging it: it must say "Move Margin to Applications first" (not the blocked page).
9. Note any password or Touch ID prompt, and any second Open dialog after Open Anyway.
10. (Build) a failed codesign must stop the build; `MARGIN_RUNTIME` is ignored in packaged builds unless `MARGIN_TEST=1`.
11. Section 8 of the plan on 8 GB and on 16 GB or more, with the observer only watching (the five steps above in this section).

**Record** (in the release PR): macOS version and Mac model and memory for each run, free disk before, the warnings seen with screenshots, time from first open to first reply, every question the person asked, pass or fail for each of the five steps, and the bundled-llama-server result (did macOS block it while quarantined).

### D. Publish (the maintainer says go)

1. Check the files: `cd <output folder> && shasum -a 256 -c SHA256SUMS`. `SHA256SUMS` covers the `.zip` and the `.dmg` only. Publish exactly these two files and no rebuilt copy: a rebuild changes the sums.
2. Tag only after the maintainer says so: `git tag v<version>` on the merged `main` commit, then push the tag. Never before.
3. Create the GitHub release by hand (or run the **release** workflow with the tag typed in, which makes a **draft**), with the dmg, the zip and `SHA256SUMS`. Use `RELEASE-NOTES-DRAFT.md` as the text; it already holds the checksums and the unsigned note.
4. Download the files back from the draft release page and compare their `shasum -a 256` with the text.
5. The maintainer reviews the draft and publishes it. Nobody else does.

## Not done yet

- An Apple Developer ID signature and notarization (needs a paid developer account; maintainer decision: not for now). Nothing in the build or the smoke test uses one, and the build fails if the app carries a Developer ID.
- Screenshots in INSTALL.md (the Open Anyway steps and the first-run screens). They are to be taken from a built app. The old pictures of the install and release flow in `docs/images/` (`install-01-first-run`, `release-01-build-pipeline`) were made before the first-run screens existed. Neither is shown in INSTALL.md or RELEASE.md any more; they need redrawing and the files are still in the folder.
- Intel (`x64`) builds.
