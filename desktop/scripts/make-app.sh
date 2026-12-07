#!/usr/bin/env bash
# Make build/Margin.app: Electron's app with its own name and id, so macOS shows "Margin" (Dock, menu bar,
# System Settings > Privacy) instead of "Electron". It runs this folder's code (main.js) like the plain Electron did.
# Re-made when Electron's version changes. A real release (signed, with an icon, a .dmg) is built separately.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$HERE/node_modules/electron/dist/Electron.app"
OUT="$HERE/build/Margin.app"
VERSION="$(cat "$HERE/node_modules/electron/dist/version" 2>/dev/null || echo unknown)"
if [ -f "$OUT/Contents/electron-version" ] && [ "$(cat "$OUT/Contents/electron-version")" = "$VERSION" ]; then exit 0; fi
rm -rf "$OUT"
mkdir -p "$HERE/build"
cp -R "$SRC" "$OUT"
PLIST="$OUT/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Margin" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Margin" "$PLIST" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Margin" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier app.margin.desktop" "$PLIST"
mv "$OUT/Contents/MacOS/Electron" "$OUT/Contents/MacOS/Margin"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable Margin" "$PLIST"
echo "$VERSION" > "$OUT/Contents/electron-version"
# a local signature, so macOS keeps one identity for the permissions you grant it
codesign --force --deep --sign - "$OUT" >/dev/null 2>&1 || true
echo "made $OUT"
