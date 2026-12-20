# Building a release

Back to the [README](../README.md) or the [docs index](README.md).

## What you need

An Apple Silicon Mac; Node 24 (Homebrew: `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`); network the first time (electron-builder downloads Electron and its dmg tools).

The result is unsigned. **Apple Developer ID signing and notarization are not used** (maintainer decision 2026-12-08: no paid Apple account for now). The app and the programs inside carry only an ad-hoc signature (`codesign --sign -`), which needs no account and does not make macOS trust the app. People open it with the "Open Anyway" steps in [INSTALL.md](INSTALL.md).

**Published:** 0.2.0 (2026-12-12) is current, with the bundled runtime and first-run screens. 0.1.0 has neither (it needs llama.cpp and uv installed by hand).

## The release pipeline

The picture `docs/images/release-01-build-pipeline.svg` is out of date and not shown (old smoke-test ports 18123/18124, "must open on the setup screen", no step for signing the bundled runtime). The numbered list below is correct. Code: `scripts/release.sh`, `scripts/release_scan.py`, `desktop/scripts/release-smoke.mjs`, `desktop/scripts/stage-release.sh`, `.github/workflows/release.yml`.

## Build (one command)

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out /tmp/margin-release        # add --skip-tests to go faster

It never tags, uploads or publishes, and stops at the first failure:

1. Proves the scanner finds planted problems (`scripts/release_scan.py selftest`).
2. Builds the chat UI from a clean environment (no `VITE_*`, no test ports) and asserts only `127.0.0.1:8124` is baked in, and no Llama mark or name.
3. Runs the tests: brand guard, desktop node tests, store tests.
4. Stages run.sh, store/, browser/, scripts/, the UI, docs, licenses and the bundled runtime (Python and llama-server) with `desktop/scripts/stage-release.sh`, which runs `desktop/scripts/sign-runtime.sh` (ad-hoc signs every Mach-O under `runtime/`, libraries first, and verifies each; any failure stops the build). Then `electron-builder` makes the unsigned dmg and zip (Apple Silicon; the app is signed ad-hoc with `identity: "-"`, so its seal covers the runtime).
5. Scans the packaged app: no personal files (`.env`, `.db`, `.venv`, `client_secret*`, keys), no secrets, no Llama mark, `LICENSE`, `NOTICE.md`, `THIRD_PARTY_NOTICES.md` inside; checks the ad-hoc signature and that there is no Developer ID.
6. Mounts the dmg, checks `Margin.app` is in it and scans it again; checks the zip holds the notices.
7. Smoke test `desktop/scripts/release-smoke.mjs`: starts the packaged app on a throwaway HOME and user-data folder, on ports 18741 (model) and 18742 (store), never 8123/8124. Checks: opened outside Applications it asks to move to Applications; every Mach-O under `runtime/` has a valid signature; with no model it opens first run on screen A; with a model file and a fake model server it opens the chat. Nothing is downloaded. By hand: `node desktop/scripts/release-smoke.mjs <Margin.app>`. `--skip-runtime` is only for a `stage-release.sh --no-runtime` developer build (signature checks skipped; the store then needs `python3` and `uv`); `scripts/release.sh` never passes it.
8. Writes `SHA256SUMS` and checks it.
9. Writes `RELEASE-NOTES-DRAFT.md` from `RELEASE_NOTES.md` plus the checksums.

Output: `Margin-<version>-mac-arm64.dmg`, `.zip`, `SHA256SUMS`, `RELEASE-NOTES-DRAFT.md`, `mac-arm64/Margin.app`.

### On GitHub

The **release** workflow runs the same script on a macOS runner; start it by hand (Actions > release > Run workflow). It uploads workflow artifacts; if you type a tag (like `v0.1.1`) it also creates a **draft** release. It never publishes and never creates a tag by itself.

### The steps by hand

    cd ui/apps/chat && npm ci && npm run build && cd ../../..
    cd desktop && npm ci && node --test test/*.test.js
    cd ../store && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py
    cd ../desktop && npm run dist          # output in desktop/release/

`npm run dist` runs `scripts/stage-release.sh` (a signing failure stops it) then `electron-builder --mac zip dmg --arm64 --publish never`; no scans, no smoke test.

## What is inside the app

Runtime files are in `Margin.app/Contents/Resources/margin` (run.sh, store/, browser/, scripts/, ui/apps/chat/dist, docs/, licenses, `runtime/` with Python and llama-server); the app's own code is in `Resources/app`. Packaged, `desktop/main.js` finds run.sh there; in development it uses the repository; `LLAMA_RUN_SH` overrides both. The store's Python environment is created in `~/.margin/venv`, not inside the app.

## Check it

    python3 scripts/release_scan.py bundle <Margin.app>/Contents/Resources/margin ui/apps/chat/node_modules/@ggml-org/llama-brand
    (cd <output> && shasum -a 256 -c SHA256SUMS)
    node desktop/scripts/release-smoke.mjs <Margin.app>

## Release checklist (for the coordinator)

In order. A release is blocked if any step fails. Do not tag or publish until the maintainer says so.

### A. Before building

1. Check the pieces this release depends on are merged to `main`: the bundled runtime (PR #179; `stage-release.sh` stages it unless `--no-runtime`, which `release.sh` never passes), the model downloads (PR #178), the first-run screens (C-90 steps 1 to 6: PRs #538, #570, #595, #607, #608, #609). Still open: the real-Mac test in section C and the screenshots in INSTALL.md (step 7 of the plan).
2. Set `version` in `desktop/package.json` (file names come from it).
3. Update `RELEASE_NOTES.md` (it becomes the release text) and make sure [INSTALL.md](INSTALL.md) matches the build. INSTALL.md has no screenshots yet: take them from a built app after the clean-Mac test. Both must say exactly what the published release contains: never describe the bundled runtime or first-run screens as part of a release that lacks them.

### B. Build

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out <empty folder>

Needs Apple Silicon, Node 24, uv and python3. It prints `output: <folder>`; keep it (dmg, zip, `SHA256SUMS`, `RELEASE-NOTES-DRAFT.md`).

### C. The clean-Mac test with a non-developer

Source: `docs/plans/zero-setup-first-run.md`, section 8. Use a **fresh macOS user account** (standard, no Homebrew or developer tools) or a clean VM restored from a snapshot before each run. One run on 8 GB and one on 16 GB or more. Copy the dmg from the release folder (the real flow downloads it in Safari from a GitHub release page; for the final check use the draft release). The observer only watches and writes things down.

1. Download the dmg in Safari, open it, drag Margin to Applications, open it. Write down and screenshot every macOS warning.
2. Follow the Open Anyway steps in INSTALL.md without help. Accept the model suggestion. Record the screen, the time to the first reply and everything the person asked.
3. Repeat with Wi-Fi off at the start, then on. Repeat with the disk filled until less than the model size is free.
4. Quit during the download, reopen: it must resume.
5. Ask one question and get an answer. Quit, reopen: it must go straight to the chat.

**Pass** only if: no Terminal, no help from the observer, no mention of brew, uv or .gguf, progress always moving or clearly paused, and a reply in the chat. Any failure blocks the release.

#### The maintainer's checklist on a clean Mac (plan sections 7 and 8)

From the PR that added the launch path and signing (#609). Use a second standard macOS user (no Homebrew) or a clean VM.

1. Build with `scripts/release.sh --out <empty folder>` (downloads the pinned, hash-checked runtime). `node desktop/scripts/release-smoke.mjs <Margin.app>`: all lines must be `ok`.
2. On the clean Mac: download the dmg from the draft release in Safari, drag to Applications, run `xattr -l` on the app and on `runtime/llama/llama-server`, record the quarantine flag.
3. Open Anyway, reach screen A. Record any second dialog.
4. Look in `~/.margin/logs/desktop.log` for `helpers blocked by macOS`. Absent: build-time signing was enough. Present with `the helpers run now`: the first-launch fix was needed (keep it). Present with `still blocked`: the page showed; record what macOS asked for and whether the page wording matches (it says "Open Anyway"; not yet seen on a real block, and the page has no picture).
5. `codesign -dv` on each Mach-O under `runtime/`; confirm the smoke's count matches.
6. Use "Use a model file I already have" with the E4B file and get one answer.
7. Quit and reopen: it must say "Starting the model" and open the chat, never first run.
8. Open the app straight from the dmg without dragging it: it must say "Move Margin to Applications first" (not the blocked page).
9. Note any password or Touch ID prompt and any second Open dialog after Open Anyway.
10. (Build) a failed codesign must stop the build; `MARGIN_RUNTIME` is ignored in packaged builds unless `MARGIN_TEST=1`.
11. Section 8 of the plan on 8 GB and on 16 GB or more, observer only watching.

**Record** (in the release PR): macOS version, Mac model and memory per run, free disk before, warnings seen with screenshots, time from first open to first reply, every question the person asked, pass or fail per step, and whether macOS blocked the bundled llama-server while quarantined.

### D. Publish (the maintainer says go)

1. `cd <output folder> && shasum -a 256 -c SHA256SUMS`. It covers the `.zip` and `.dmg` only; publish exactly these two files and no rebuilt copy (a rebuild changes the sums).
2. Tag only after the maintainer says so: `git tag v<version>` on the merged `main` commit, then push the tag.
3. Create the GitHub release by hand (or run the **release** workflow with the tag typed in, which makes a **draft**) with the dmg, zip and `SHA256SUMS`, using `RELEASE-NOTES-DRAFT.md` as the text (it holds the checksums and the unsigned note).
4. Download the files back from the draft page and compare their `shasum -a 256` with the text.
5. The maintainer reviews the draft and publishes it. Nobody else does.

## Not done yet

- An Apple Developer ID signature and notarization (needs a paid account; maintainer decision: not for now). Nothing in the build or smoke test uses one, and the build fails if the app carries a Developer ID.
- Screenshots in INSTALL.md (Open Anyway steps and first-run screens), to be taken from a built app. The old install and release flow pictures in `docs/images/` (`install-01-first-run`, `release-01-build-pipeline`) predate the first-run screens, are no longer shown, need redrawing, and are still in the folder.
- Intel (`x64`) builds.
