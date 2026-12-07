# Building a release

Needs an Apple Silicon Mac, Node 24 (`export PATH=/opt/homebrew/opt/node@24/bin:$PATH` with Homebrew) and network access the first time (electron-builder downloads Electron and its dmg tooling). The result is unsigned (ad-hoc signed only); see the release notes for how people open it.

    # 1. build the chat UI
    cd ui/apps/chat && npm ci && npm run build && cd ../../..

    # 2. tests
    cd desktop && npm ci && node --test test/*.test.js
    cd ../store && uv run pytest -q --deselect tests/test_browser_real.py

    # 3. package (stages run.sh, store/, browser/, scripts/, the UI and docs, then runs electron-builder)
    cd ../desktop && npm run dist

Output, in `desktop/release/` (ignored by git):

- `Margin-<version>-mac-arm64.zip`
- `Margin-<version>-mac-arm64.dmg`
- `mac-arm64/Margin.app` (the unpacked app)

Everything the app needs at runtime sits in `Margin.app/Contents/Resources/margin` (run.sh, store/, browser/, scripts/, ui/apps/chat/dist, docs/, licenses). The app's code is in `Resources/app`. Packaged, `desktop/main.js` finds run.sh there; in development it uses the repository. `LLAMA_RUN_SH` overrides both. The store's Python environment is created in `~/.llama-ui-lab/venv`, not inside the app.

## Check it

    shasum -a 256 desktop/release/*.zip desktop/release/*.dmg
    codesign --verify --deep --strict desktop/release/mac-arm64/Margin.app
    find desktop/release/mac-arm64/Margin.app/Contents/Resources/margin -not -path '*/dist/*'   # nothing personal: no .env, .db, .venv, client_secret*

Launch it on throwaway settings, so your own data and servers are untouched:

    HOME=$(mktemp -d) LLAMA_UI_URL=http://127.0.0.1:18123 LLAMA_STORE_URL=http://127.0.0.1:18124 \
      desktop/release/mac-arm64/Margin.app/Contents/MacOS/Margin --user-data-dir="$(mktemp -d)"

With no llama.cpp or model under that temporary HOME you should see the setup screen.

## Publish (by hand)

Set the version in `desktop/package.json`, tag it, create a GitHub release, upload the zip and dmg, paste `RELEASE_NOTES.md`, and put the sha256 sums in the release text.

Not done yet: an Apple Developer ID signature and notarization (needs a paid developer account), an app icon, Intel (`x64`) builds.
