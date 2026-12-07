# Building a release

Back to the [README](../README.md) or the [docs index](README.md).

## What you need

- An Apple Silicon Mac.
- Node 24 (with Homebrew: `export PATH=/opt/homebrew/opt/node@24/bin:$PATH`).
- Network access the first time. electron-builder downloads Electron and its dmg tools.

The result is unsigned (ad-hoc signed only). See the release notes for how people open it.

## Build

    # 1. build the chat UI
    cd ui/apps/chat && npm ci && npm run build && cd ../../..

    # 2. tests
    cd desktop && npm ci && node --test test/*.test.js
    cd ../store && uv run pytest -q --deselect tests/test_browser_real.py

    # 3. package (stages run.sh, store/, browser/, scripts/, the UI and docs, then runs electron-builder)
    cd ../desktop && npm run dist

The output goes in `desktop/release/` (git ignores it):

- `Margin-<version>-mac-arm64.zip`
- `Margin-<version>-mac-arm64.dmg`
- `mac-arm64/Margin.app` (the unpacked app)

## What is inside the app

- Everything the app needs at runtime is in `Margin.app/Contents/Resources/margin`: run.sh, store/, browser/, scripts/, ui/apps/chat/dist, docs/ and licenses.
- The app's own code is in `Resources/app`.
- When packaged, `desktop/main.js` finds run.sh there. In development it uses the repository. `LLAMA_RUN_SH` overrides both.
- The store's Python environment is created in `~/.llama-ui-lab/venv`, not inside the app.

## Check it

    shasum -a 256 desktop/release/*.zip desktop/release/*.dmg
    codesign --verify --deep --strict desktop/release/mac-arm64/Margin.app
    find desktop/release/mac-arm64/Margin.app/Contents/Resources/margin -not -path '*/dist/*'   # nothing personal: no .env, .db, .venv, client_secret*

Launch it on throwaway settings, so your own data and servers are untouched:

    HOME=$(mktemp -d) LLAMA_UI_URL=http://127.0.0.1:18123 LLAMA_STORE_URL=http://127.0.0.1:18124 \
      desktop/release/mac-arm64/Margin.app/Contents/MacOS/Margin --user-data-dir="$(mktemp -d)"

With no llama.cpp or model under that temporary HOME, you should see the setup screen.

## Publish (by hand)

1. Set the version in `desktop/package.json`.
2. Tag it.
3. Create a GitHub release.
4. Upload the zip and the dmg.
5. Paste `RELEASE_NOTES.md` into the release text.
6. Put the sha256 sums in the release text.

## Not done yet

- An Apple Developer ID signature and notarization (needs a paid developer account).
- The v0.1.0 files were built before the Margin icon was added. The next build includes it.
- Intel (`x64`) builds.
