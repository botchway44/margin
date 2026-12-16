#!/usr/bin/env bash
# Gather what the packaged app needs at runtime into desktop/build/stage/margin (electron-builder copies it
# to Margin.app/Contents/Resources/margin): run.sh, scripts, the store's source, browser/, the built UI, docs.
# No .venv, tests, caches or anything from ~/.margin. Run from anywhere; build the UI first.
# The bundled Python and llama-server are signed ad-hoc (sign-runtime.sh): an arm64 program with no signature is killed by the kernel.
# Options: --dry-run  print what would be fetched and copied (no network, nothing written)
#          --no-runtime  skip the bundled Python and llama-server (a quick developer build; the app then needs uv and llama-server installed)
set -euo pipefail
DRY=0; RUNTIME=1
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --no-runtime) RUNTIME=0 ;; *) echo "unknown option $a" >&2; exit 1 ;; esac; done
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
OUT="$HERE/build/stage/margin"

if [ "$DRY" = 1 ]; then
	echo "dry run: would stage run.sh, scripts/, store/, browser/, templates/, ui dist, docs and the notices into $OUT"
	if [ "$RUNTIME" = 1 ]; then bash "$HERE/scripts/stage-runtime.sh" "$OUT/runtime" --dry-run; echo "would sign every Mach-O under $OUT/runtime ad-hoc, libraries first (sign-runtime.sh)"; else echo "would skip the bundled runtime (--no-runtime)"; fi
	exit 0
fi
[ -f "$REPO/ui/apps/chat/dist/index.html" ] || { echo "UI not built: (cd ui/apps/chat && npm ci && npm run build)" >&2; exit 1; }
rm -rf "$HERE/build/stage"
mkdir -p "$OUT/scripts" "$OUT/store" "$OUT/ui/apps/chat" "$OUT/ui"

cp "$REPO/run.sh" "$OUT/run.sh"
cp "$REPO/scripts/memory.sh" "$REPO/scripts/logs.py" "$OUT/scripts/"
cp "$REPO/store/pyproject.toml" "$REPO/store/uv.lock" "$OUT/store/"
rsync -a --exclude '__pycache__' --exclude '*.pyc' "$REPO/store/src" "$OUT/store/"
rsync -a --exclude '__pycache__' "$REPO/browser" "$OUT/"
rsync -a "$REPO/templates" "$OUT/"  # the whiteboard templates the store ships (board_templates.py)
rsync -a "$REPO/ui/apps/chat/dist" "$OUT/ui/apps/chat/"
rsync -a "$REPO/docs" "$OUT/"
cp "$REPO/ui/LICENSE.llama.cpp" "$OUT/ui/"
# The license texts and credits travel with the app (MIT/BSD/Apache/OFL/CC BY require them). Electron adds its own
# LICENSE.electron.txt and LICENSES.chromium.html beside the app.
for f in LICENSE NOTICE.md THIRD_PARTY_NOTICES.md; do
	[ -f "$REPO/$f" ] || { echo "missing $f at the repository root" >&2; exit 1; }
	cp "$REPO/$f" "$OUT/"
done
if [ "$RUNTIME" = 1 ]; then
	bash "$HERE/scripts/stage-runtime.sh" "$OUT/runtime"
	bash "$HERE/scripts/sign-runtime.sh" "$OUT/runtime"
fi
: > "$OUT/PACKAGED"   # run.sh: the store's venv goes outside the app
echo "staged $OUT"
