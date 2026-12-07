#!/usr/bin/env bash
# Gather what the packaged app needs at runtime into desktop/build/stage/margin (electron-builder copies it
# to Margin.app/Contents/Resources/margin): run.sh, scripts, the store's source, browser/, the built UI, docs.
# No .venv, tests, caches or anything from ~/.llama-ui-lab. Run from anywhere; build the UI first.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
OUT="$HERE/build/stage/margin"

[ -f "$REPO/ui/apps/chat/dist/index.html" ] || { echo "UI not built: (cd ui/apps/chat && npm ci && npm run build)" >&2; exit 1; }
rm -rf "$HERE/build/stage"
mkdir -p "$OUT/scripts" "$OUT/store" "$OUT/ui/apps/chat" "$OUT/ui"

cp "$REPO/run.sh" "$OUT/run.sh"
cp "$REPO/scripts/memory.sh" "$REPO/scripts/logs.py" "$OUT/scripts/"
cp "$REPO/store/pyproject.toml" "$REPO/store/uv.lock" "$OUT/store/"
rsync -a --exclude '__pycache__' --exclude '*.pyc' "$REPO/store/src" "$OUT/store/"
rsync -a --exclude '__pycache__' "$REPO/browser" "$OUT/"
rsync -a "$REPO/ui/apps/chat/dist" "$OUT/ui/apps/chat/"
rsync -a "$REPO/docs" "$OUT/"
cp "$REPO/ui/LICENSE.llama.cpp" "$OUT/ui/"
# The license texts and credits travel with the app (MIT/BSD/Apache/OFL/CC BY require them). Electron adds its own
# LICENSE.electron.txt and LICENSES.chromium.html beside the app.
for f in LICENSE NOTICE.md THIRD_PARTY_NOTICES.md; do
	[ -f "$REPO/$f" ] || { echo "missing $f at the repository root" >&2; exit 1; }
	cp "$REPO/$f" "$OUT/"
done
: > "$OUT/PACKAGED"   # run.sh: the store's venv goes outside the app
echo "staged $OUT"
