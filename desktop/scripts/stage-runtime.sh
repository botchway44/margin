#!/usr/bin/env bash
# Put the runtime a clean Mac lacks inside the staged app: Python (runs the chat store), llama-server (runs the model)
# and their license texts. Called by stage-release.sh; pins live in runtime-pins.json (arm64 only).
#   stage-runtime.sh <runtime-dir> [--dry-run]
# --dry-run prints what would be fetched and copied and touches nothing (no network, no files).
# Downloads are cached in $MARGIN_RUNTIME_CACHE (default desktop/build/cache), checked against the pinned sha256
# before they are unpacked, and re-checked on every run: a wrong hash stops the build and the file is thrown away.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
RT="${1:?usage: stage-runtime.sh <runtime-dir> [--dry-run]}"
DRY=0; [ "${2:-}" = "--dry-run" ] && DRY=1
CACHE="${MARGIN_RUNTIME_CACHE:-$HERE/../build/cache}"
pin() { node "$HERE/runtime-pins.js" get "$1"; }

node "$HERE/runtime-pins.js" get arch >/dev/null   # refuses malformed pins before anything else
[ "$(pin arch)" = "arm64" ] || { echo "runtime pins are arm64 only" >&2; exit 1; }

if [ "$DRY" = 1 ]; then
  for k in python llama; do
    echo "would fetch $(pin $k.name) $(pin $k.version): $(pin $k.url)"
    echo "  sha256 $(pin $k.sha256), $(pin $k.bytes) bytes, license $(pin $k.license)"
  done
  echo "would copy  python -> $RT/python (minus: $(pin python.remove | tr '\n' ' '))"
  echo "would copy  llama-server and its libraries -> $RT/llama (minus: $(pin llama.dropDylibs | tr '\n' ' '))"
  echo "would check llama-server --help lists: $(pin llama.requiredFlags | tr '\n' ' ')"
  echo "would copy  license texts -> $RT/licenses"
  exit 0
fi

[ "$(uname -s)-$(uname -m)" = "Darwin-arm64" ] || { echo "staging the runtime needs an Apple silicon Mac (it runs llama-server --help)" >&2; exit 1; }

sha_of() { shasum -a 256 "$1" | cut -d' ' -f1; }

# fetch <key>: prints the path of the verified archive.
fetch() {
  local url sha file got
  url="$(pin "$1.url")"; sha="$(pin "$1.sha256")"
  file="$CACHE/$(basename "$url")"
  mkdir -p "$CACHE"
  if [ -f "$file" ] && [ "$(sha_of "$file")" != "$sha" ]; then
    echo "cached $(basename "$file") does not match its pinned sha256: deleting it" >&2; rm -f "$file"
  fi
  if [ ! -f "$file" ]; then
    echo "downloading $url" >&2
    curl -fL --proto '=https' --tlsv1.2 --retry 3 -sS -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  got="$(sha_of "$file")"
  if [ "$got" != "$sha" ]; then
    rm -f "$file"
    echo "$1: the download does not match the pinned sha256 (expected $sha, got $got). Stopping." >&2; exit 1
  fi
  printf '%s\n' "$file"
}

# unpack <archive> <dir>: refuses absolute or ../ paths before extracting anything.
unpack() {
  if tar -tzf "$1" | grep -qE '(^/|(^|/)\.\.(/|$))'; then echo "$1 has unsafe paths. Stopping." >&2; exit 1; fi
  rm -rf "$2"; mkdir -p "$2"; tar -xzf "$1" -C "$2"
}

WORK="$(mktemp -d "${TMPDIR:-/tmp}/margin-runtime.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

# --- Python ---
PY_TAR="$(fetch python)"; unpack "$PY_TAR" "$WORK/py"
PY_SRC="$WORK/py/$(pin python.topDir)"
[ -x "$PY_SRC/bin/python3" ] || { echo "python archive has no bin/python3" >&2; exit 1; }
while IFS= read -r rel; do rm -rf "${PY_SRC:?}/$rel"; done < <(pin python.remove)
find "$PY_SRC" -name __pycache__ -type d -prune -exec rm -rf {} +
rm -rf "$RT/python"; mkdir -p "$RT"; cp -R "$PY_SRC" "$RT/python"
# the store needs only the standard library: prove the trimmed Python still starts and has what it imports
"$RT/python/bin/python3" -I -c "import sqlite3, ssl, json, http.server, asyncio, zoneinfo, ctypes, hashlib, urllib.request, subprocess" \
  || { echo "the trimmed Python is missing a module the store needs" >&2; exit 1; }

# --- llama-server ---
LL_TAR="$(fetch llama)"; unpack "$LL_TAR" "$WORK/ll"
LL_SRC="$WORK/ll/$(pin llama.topDir)"
rm -rf "$RT/llama"; mkdir -p "$RT/llama"
cp "$LL_SRC/$(pin llama.keepBinary)" "$RT/llama/"
for f in "$LL_SRC"/*.dylib; do
  drop=0
  while IFS= read -r d; do case "$(basename "$f")" in "$d".*|"$d".dylib) drop=1 ;; esac; done < <(pin llama.dropDylibs)
  [ "$drop" = 1 ] || cp -R "$f" "$RT/llama/"
done
chmod 755 "$RT/llama/llama-server"

# Every flag run.sh passes must exist in this build, or the model would refuse to start on a clean Mac.
HELP="$("$RT/llama/llama-server" --help 2>&1 || true)"
while IFS= read -r flag; do
  grep -qF -- "$flag" <<<"$HELP" || { echo "this llama-server build does not know $flag (run.sh passes it). Pick another build in runtime-pins.json." >&2; exit 1; }
done < <(pin llama.requiredFlags)

# --- license texts (MIT and PSF require them to travel with the binaries) ---
mkdir -p "$RT/licenses"
[ -f "$LL_SRC/LICENSE" ] || { echo "llama.cpp archive has no LICENSE" >&2; exit 1; }
cp "$LL_SRC/LICENSE" "$RT/licenses/LICENSE.llama.cpp"
cp "$PY_SRC/lib/python3.12/LICENSE.txt" "$RT/licenses/LICENSE.python.txt"
# The texts of the libraries inside that Python (OpenSSL, SQLite, libffi, bzip2, ...) come from python-build-standalone's
# own licenses folder and are kept in desktop/runtime-licenses (source: its full 3.12.16+20261210 archive).
LICENSE_SRC="$HERE/../runtime-licenses"
ls "$LICENSE_SRC"/LICENSE.python-*.txt >/dev/null 2>&1 || { echo "desktop/runtime-licenses is missing the Python library licenses" >&2; exit 1; }
cp "$LICENSE_SRC"/LICENSE.python-*.txt "$RT/licenses/"
{ echo "Margin bundles two programs it did not write. Texts and credits: THIRD_PARTY_NOTICES.md, section (b)."
  echo "Python $(pin python.version) (python-build-standalone $(pin python.release)): $(pin python.source)"
  echo "llama.cpp llama-server $(pin llama.version): $(pin llama.source)"; } > "$RT/licenses/README.txt"
echo "runtime staged: $(du -sh "$RT" | cut -f1) in $RT"
