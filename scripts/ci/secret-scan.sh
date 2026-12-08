#!/usr/bin/env bash
# Scan the repository (all history) for secrets with a pinned gitleaks release.
# The download is checked against a pinned sha256, so a changed file is refused.
set -euo pipefail
VERSION=8.30.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) FILE=gitleaks_${VERSION}_linux_x64.tar.gz; SHA=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  Darwin-arm64) FILE=gitleaks_${VERSION}_darwin_arm64.tar.gz; SHA=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
  *) echo "unsupported platform $(uname -sm)"; exit 2 ;;
esac
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
if [ -n "${GITLEAKS_BIN:-}" ]; then
  BIN="$GITLEAKS_BIN"
else
  curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${FILE}" -o "$DIR/$FILE"
  echo "$SHA  $DIR/$FILE" | shasum -a 256 -c - >/dev/null
  tar -xzf "$DIR/$FILE" -C "$DIR" gitleaks
  BIN="$DIR/gitleaks"
fi
cd "$ROOT"
"$BIN" git --redact --no-banner --exit-code 1 --config .gitleaks.toml --log-opts="HEAD" .
