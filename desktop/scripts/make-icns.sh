#!/usr/bin/env bash
# Build assets/icon.icns (and icon.png, 1024) from the app's original Margin icon SVG.
# macOS app icons sit inside a margin (~10%), so the tile is drawn at 80% on a transparent 1024 canvas.
# Needs rsvg-convert, sips and iconutil (macOS). The result is committed; re-run only when the SVG changes.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SVG="$HERE/../ui/apps/chat/static/margin-icon.svg"
OUT="$HERE/assets"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT" "$WORK/icon.iconset"
BODY="$(sed -e '/<svg/d' -e '/<\/svg>/d' "$SVG")"
cat > "$WORK/padded.svg" <<SVGEOF
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" width="1024" height="1024"><g transform="translate(64 64)">
$BODY
</g></svg>
SVGEOF
rsvg-convert -w 1024 -h 1024 "$WORK/padded.svg" -o "$OUT/icon.png"
for s in 16 32 128 256 512; do
  sips -z $s $s "$OUT/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$OUT/icon.png" --out "$WORK/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$OUT/icon.icns"
echo "made $OUT/icon.icns"
