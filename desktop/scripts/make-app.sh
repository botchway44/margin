#!/usr/bin/env bash
# Make build/Margin.app: Electron's app with its own name and id, so macOS shows "Margin" (Dock, menu bar,
# System Settings > Privacy) instead of "Electron". It runs this folder's code (main.js) like the plain Electron did.
# Re-made when Electron's version changes. Its icon is assets/icon.icns (made by scripts/make-icns.sh). A real release (signed, a .dmg) is built separately.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${MARGIN_ELECTRON_APP:-$HERE/node_modules/electron/dist/Electron.app}"
OUT="${MARGIN_APP_OUT:-$HERE/build/Margin.app}"
# The dev wrapper has its OWN bundle id. macOS keeps a notification's icon and the permission per bundle id, learned from the first copy it saw;
# sharing the released app's id kept showing Electron's atom (C-314). The released app keeps app.margin.desktop.
BUNDLE_ID="${MARGIN_DEV_BUNDLE_ID:-app.margin.desktop.dev}"
VERSION="$(cat "$(dirname "$SRC")/version" 2>/dev/null || echo unknown)"
# the stamp covers the icon too, so a new icon.icns re-makes the app (it used to keep Electron's icon after the swap)
ICON_SUM="$(shasum "$HERE/assets/icon.icns" 2>/dev/null | cut -c1-12)"
VERSION="$VERSION+icon.$ICON_SUM+link4+$BUNDLE_ID+$HERE" # link4: the dev bundle id; link3: the margin:// link type and the app shim; the folder, because the shim points at it
if [ -f "$OUT/Contents/electron-version" ] && [ "$(cat "$OUT/Contents/electron-version")" = "$VERSION" ]; then exit 0; fi
rm -rf "$OUT"
mkdir -p "$(dirname "$OUT")"
cp -R "$SRC" "$OUT"
PLIST="$OUT/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Margin" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Margin" "$PLIST" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Margin" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $BUNDLE_ID" "$PLIST"
mv "$OUT/Contents/MacOS/Electron" "$OUT/Contents/MacOS/Margin"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable Margin" "$PLIST"
# Margin's own icon in place of Electron's
if [ -f "$HERE/assets/icon.icns" ]; then
  rm -f "$OUT/Contents/Resources/electron.icns"
  cp "$HERE/assets/icon.icns" "$OUT/Contents/Resources/Margin.icns"
  /usr/libexec/PlistBuddy -c "Set :CFBundleIconFile Margin" "$PLIST"
fi
# margin:// links (a notification's click) launch or raise Margin: the link type goes in the plist, where macOS looks for it
/usr/libexec/PlistBuddy -c "Delete :CFBundleURLTypes" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes array" -c "Add :CFBundleURLTypes:0 dict" -c "Add :CFBundleURLTypes:0:CFBundleURLName string $BUNDLE_ID" -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string margin" "$PLIST"
# a bare launch (macOS opening Margin for a margin:// link, a notification click) has no folder argument: this shim runs this folder's entry.js
# the way `Margin .` does (process.defaultApp), so a launch from a link is the same app as a launch from desktop.sh
mkdir -p "$OUT/Contents/Resources/app"
printf '{"name":"margin-dev-shim","version":"0.0.0","main":"main.js"}\n' > "$OUT/Contents/Resources/app/package.json"
printf "process.defaultApp = true;\nrequire(%s);\n" "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$HERE/entry.js")" > "$OUT/Contents/Resources/app/main.js"
echo "$VERSION" > "$OUT/Contents/electron-version"
# a local signature, so macOS keeps one identity for the permissions you grant it
codesign --force --deep --sign - "$OUT" >/dev/null 2>&1 || true
echo "made $OUT"
