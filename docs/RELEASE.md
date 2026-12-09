# Building a release

Back to the [README](../README.md) or the [docs index](README.md).

## What you need

- An Apple Silicon Mac.
- Node 24 (with Homebrew: `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`).
- Network access the first time. electron-builder downloads Electron and its dmg tools.

The result is unsigned (ad-hoc signed only). See the release notes for how people open it.

## The picture: the release pipeline

[![Building a release](images/release-01-build-pipeline.png)](images/release-01-build-pipeline.svg)

Three columns, nine steps, one direction. A dark box is a check that stops the build. The two boxes at the bottom say who may publish: nobody but the owner, by hand.

Where in the code: `scripts/release.sh`, `scripts/release_scan.py`, `desktop/scripts/release-smoke.mjs`, `desktop/scripts/stage-release.sh`, `.github/workflows/release.yml`.

## Build (one command)

    export PATH=/opt/homebrew/opt/node@24/bin:$PATH
    scripts/release.sh --out /tmp/margin-release        # add --skip-tests to go faster

It never tags, uploads or publishes. It does these steps and stops at the first failure:

1. Proves the scanner can find planted problems (`scripts/release_scan.py selftest`).
2. Builds the chat UI from a clean environment (no `VITE_*`, no test ports) and asserts that only `127.0.0.1:8124` is baked in, and no Llama mark or name.
3. Runs the tests: the brand guard, the desktop node tests, and the store tests.
4. Stages run.sh, store/, browser/, scripts/, the UI, docs and licenses, then runs electron-builder (unsigned dmg and zip, Apple Silicon).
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

- Everything the app needs at runtime is in `Margin.app/Contents/Resources/margin`: run.sh, store/, browser/, scripts/, ui/apps/chat/dist, docs/ and licenses.
- The app's own code is in `Resources/app`.
- When packaged, `desktop/main.js` finds run.sh there. In development it uses the repository. `LLAMA_RUN_SH` overrides both.
- The store's Python environment is created in `~/.margin/venv`, not inside the app.

## Check it

`scripts/release.sh` does these checks. To repeat one on an existing build:

    python3 scripts/release_scan.py bundle <Margin.app>/Contents/Resources/margin ui/apps/chat/node_modules/@ggml-org/llama-brand
    (cd <output> && shasum -a 256 -c SHA256SUMS)
    node desktop/scripts/release-smoke.mjs <Margin.app>

## Publish (by hand)

1. Set the version in `desktop/package.json`.
2. Tag it.
3. Create a GitHub release.
4. Upload the zip and the dmg.
5. Use `RELEASE-NOTES-DRAFT.md` as the release text (it has the sha256 sums).
6. Review the draft, then publish it. Only the owner does this.

## Not done yet

- An Apple Developer ID signature and notarization (needs a paid developer account).
- Intel (`x64`) builds.
