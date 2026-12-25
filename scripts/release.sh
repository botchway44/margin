#!/usr/bin/env bash
# Build the UNSIGNED Margin release for Apple Silicon, check it, and prepare DRAFT notes. See RELEASE_NOTES.md and docs/INSTALL.md.
#
#   scripts/release.sh [--out DIR] [--skip-tests]
#
# It never tags, publishes or uploads anything. The output folder (default: a new temp folder) gets:
#   Margin-<v>-mac-arm64.dmg, .zip, SHA256SUMS, RELEASE-NOTES-DRAFT.md, mac-arm64/Margin.app
# Needs: macOS on Apple Silicon, Node 24, uv, python3, network the first time (Electron and dmg tools download).
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT=""; TESTS=1
while [ $# -gt 0 ]; do
	case "$1" in
		--out) OUT="$2"; shift 2 ;;
		--skip-tests) TESTS=0; shift ;;
		*) echo "usage: $0 [--out DIR] [--skip-tests]" >&2; exit 2 ;;
	esac
done
[ -n "$OUT" ] || OUT="$(mktemp -d "${TMPDIR:-/tmp}/margin-release-XXXXXX")"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"

step() { printf '\n== %s\n' "$*"; }
die() { echo "release: $*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] && [ "$(uname -m)" = "arm64" ] || die "needs an Apple Silicon Mac"
case "$(node --version 2>/dev/null)" in v24.*) ;; *) die "needs Node 24 (export PATH=/opt/homebrew/opt/node@24/bin:\$PATH)" ;; esac
command -v uv >/dev/null || die "needs uv"
VERSION="$(node -p "require('$REPO/desktop/package.json').version")"
BRAND="$REPO/ui/apps/chat/node_modules/@ggml-org/llama-brand"

step "1. the scanner can report a positive (planted problems are found)"
python3 "$REPO/scripts/release_scan.py" selftest

step "2. build the chat UI with only 127.0.0.1:8124 baked in"
# A leftover address in the environment would be baked into the build. Start from a clean one.
for v in $(env | sed -n 's/^\(VITE_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
unset STORE_PORT PORT MARGIN_DATA_DIR LLAMA_UI_URL LLAMA_STORE_URL LLAMA_RUN_SH
(cd "$REPO/ui/apps/chat" && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
python3 "$REPO/scripts/release_scan.py" dist "$REPO/ui/apps/chat/dist" "$BRAND"

if [ "$TESTS" = 1 ]; then
	step "3. tests"
	(cd "$REPO/ui/apps/chat" && npx vitest run --project=unit tests/unit/no-llama-brand.test.ts 2>&1 | tail -4)
	(cd "$REPO/desktop" && npm ci --no-audit --no-fund >/dev/null && node --test test/*.test.js 2>&1 | tail -9)
	(cd "$REPO/store" && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py 2>&1 | tail -2)
else
	step "3. tests skipped (--skip-tests)"
	(cd "$REPO/desktop" && npm ci --no-audit --no-fund >/dev/null)
fi

step "4. stage the store, browser, scripts, UI, docs and licenses, then package (unsigned dmg + zip)"
(cd "$REPO/desktop" && bash scripts/stage-release.sh && rm -rf "$OUT/mac-arm64" \
	&& npx electron-builder --mac zip dmg --arm64 --publish never "-c.directories.output=$OUT")
APP="$OUT/mac-arm64/Margin.app"
DMG="$OUT/Margin-$VERSION-mac-arm64.dmg"; ZIP="$OUT/Margin-$VERSION-mac-arm64.zip"
[ -d "$APP" ] && [ -f "$DMG" ] && [ -f "$ZIP" ] || die "electron-builder did not produce the app, dmg and zip in $OUT"

step "5. check the bundle: no personal data, no secrets, no Llama mark, notices inside"
python3 "$REPO/scripts/release_scan.py" bundle "$APP/Contents/Resources/margin" "$BRAND"
python3 "$REPO/scripts/release_scan.py" marks "$APP/Contents/Resources" "$BRAND"
python3 "$REPO/scripts/release_scan.py" dist "$APP/Contents/Resources/margin/ui/apps/chat/dist" "$BRAND"
codesign --verify --deep --strict "$APP" && echo "ad-hoc signature is consistent"
if codesign -dv "$APP" 2>&1 | grep -q 'Authority=Developer ID'; then die "app carries a Developer ID: this release must be unsigned"; fi

step "6. the dmg mounts and holds Margin.app; the zip holds it too"
MNT="$(mktemp -d "${TMPDIR:-/tmp}/margin-dmg-XXXXXX")"
trap 'hdiutil detach "$MNT" -quiet 2>/dev/null || true; rmdir "$MNT" 2>/dev/null || true' EXIT
hdiutil attach "$DMG" -mountpoint "$MNT" -nobrowse -readonly -quiet
[ -d "$MNT/Margin.app" ] || die "Margin.app is not in the dmg"
python3 "$REPO/scripts/release_scan.py" bundle "$MNT/Margin.app/Contents/Resources/margin" "$BRAND"
hdiutil detach "$MNT" -quiet
ZIPLIST="$(unzip -l "$ZIP")"   # not piped into grep -q: it would end the pipe early and fail under pipefail
case "$ZIPLIST" in *Margin.app/Contents/Resources/margin/THIRD_PARTY_NOTICES.md*) ;; *) die "notices are not in the zip" ;; esac

step "7. the packaged app starts on throwaway data"
(cd "$REPO/desktop" && node scripts/release-smoke.mjs "$APP")

step "8. SHA-256 checksums"
(cd "$OUT" && shasum -a 256 "$(basename "$ZIP")" "$(basename "$DMG")" > SHA256SUMS && shasum -a 256 -c SHA256SUMS)

step "9. DRAFT release notes"
{
	echo "<!-- DRAFT. Nothing was published. Review, then create the release by hand on GitHub. -->"
	# only the newest section: everything above the first line that is exactly ---
	awk '/^---$/ {exit} {print}' "$REPO/RELEASE_NOTES.md"
	printf '\n## Checksums (SHA-256)\n\n```\n'
	cat "$OUT/SHA256SUMS"
	printf '```\n\nThis build is **unsigned** (no Apple Developer ID). See docs/INSTALL.md for the first-time macOS warning.\n'
} > "$OUT/RELEASE-NOTES-DRAFT.md"

step "done"
echo "output: $OUT"
ls -1 "$OUT"
