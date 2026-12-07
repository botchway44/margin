#!/usr/bin/env bash
# Open the desktop app. It starts run.sh itself if the model is not running (and stops it on quit);
# if you already started run.sh in Terminal it just attaches.
#   ./desktop.sh                  open the app
#   ./desktop.sh ~/some/project   open the app with that folder as the working folder
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="/opt/homebrew/opt/node@24/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"
cd "$HERE/desktop"
[ -d node_modules ] || npm install
bash scripts/make-app.sh  # build/Margin.app: shows as "Margin" in the Dock and in System Settings
exec ./build/Margin.app/Contents/MacOS/Margin . ${1:+"$(cd "$1" && pwd)"}
