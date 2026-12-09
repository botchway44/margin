#!/usr/bin/env bash
# All three type checks: the store (basedpyright), desktop (tsc checkJs) and the UI (svelte-check).
# Use Node 24: export PATH=/opt/homebrew/opt/node@24/bin:$PATH
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
bash "$ROOT/scripts/typecheck-store.sh"
bash "$ROOT/desktop/scripts/typecheck.sh"
cd "$ROOT/ui/apps/chat" && npx svelte-kit sync >/dev/null && npx svelte-check --fail-on-warnings
