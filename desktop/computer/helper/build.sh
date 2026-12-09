#!/bin/bash
# Builds MarginComputer.app (the helper that talks to macOS) into ~/.margin/ and prints its path.
# It rebuilds only when the source changed: a rebuild changes the app's signature, and macOS then asks for the
# Accessibility and Screen Recording permissions again, so an unchanged helper must stay exactly as it is.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# the same rule as desktop/datadir.js: ~/.margin, or ~/.llama-ui-lab while that is the only one
base="$HOME/.margin"; [ -e "$base" ] || { [ -d "$HOME/.llama-ui-lab" ] && base="$HOME/.llama-ui-lab"; }
dest="${MARGIN_COMPUTER_DIR:-$base}/MarginComputer.app"
sum="$(cat "$here/main.swift" "$here/Info.plist" | shasum -a 256 | cut -d' ' -f1)"

if [ -f "$dest/Contents/.source-sum" ] && [ "$(cat "$dest/Contents/.source-sum")" = "$sum" ] && [ -x "$dest/Contents/MacOS/MarginComputer" ]; then
	echo "$dest"
	exit 0
fi

rm -rf "$dest"
mkdir -p "$dest/Contents/MacOS"
swiftc -O -swift-version 5 -o "$dest/Contents/MacOS/MarginComputer" "$here/main.swift" >&2
cp "$here/Info.plist" "$dest/Contents/Info.plist"
# an ad-hoc signature with a fixed identifier, so the permissions are given to this name
codesign --force -s - --identifier app.margin.computer "$dest" >&2
echo "$sum" > "$dest/Contents/.source-sum"
echo "$dest"
