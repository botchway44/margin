#!/usr/bin/env bash
# All three type checks: the store (basedpyright), desktop (tsc checkJs) and the UI (svelte-check).
# Desktop needs `npm ci` in desktop/ first: its check fails loudly (exit 2) when TypeScript is not installed.
# Use Node 24: export PATH=/opt/homebrew/opt/node@24/bin:$PATH
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
bash "$ROOT/scripts/typecheck-store.sh"
bash "$ROOT/desktop/scripts/typecheck.sh"
cd "$ROOT/ui/apps/chat" && npx svelte-kit sync >/dev/null && npx svelte-check --fail-on-warnings
