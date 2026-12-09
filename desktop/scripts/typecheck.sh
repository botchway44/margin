#!/usr/bin/env bash
# Type-check desktop/*.js with tsc (checkJs, see ../tsconfig.json). The existing errors are in
# typecheck-baseline.txt (file, code and message, no line numbers, so edits above them do not matter).
# Fails only on an error that is NOT in the baseline. `--update` rewrites the baseline: only do that after
# fixing errors, so it shrinks. It must never grow.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
BASE="$HERE/typecheck-baseline.txt"
RAW="$(mktemp)"; NOW="$(mktemp)"
trap 'rm -f "$RAW" "$NOW"' EXIT
# TypeScript is a devDependency (package.json). If it is not installed, `npx tsc` prints its own message, which holds no
# "error TS", and this script used to report "0 known errors" (C-179). Never let a missing compiler look like a clean run.
TSC="$HERE/node_modules/.bin/tsc"
if [ ! -x "$TSC" ]; then
	echo "TypeScript is not installed in $HERE/node_modules: run 'npm ci' in desktop/ first. Not reporting 0 errors." >&2
	exit 2
fi
"$TSC" -p . >"$RAW" 2>&1
# tsc must have run: any output line that is neither an error nor a continuation means a config problem
if grep -E 'error TS(5|6|18)[0-9]{3}' "$RAW" | grep -q .; then cat "$RAW" >&2; echo "tsc configuration error" >&2; exit 2; fi
grep 'error TS' "$RAW" | sed -E 's/\([0-9]+,[0-9]+\)//' | sort >"$NOW"
if [ "${1:-}" = "--update" ]; then cp "$NOW" "$BASE"; echo "baseline now has $(wc -l <"$BASE" | tr -d ' ') errors"; exit 0; fi
[ -f "$BASE" ] || { echo "no baseline: run with --update" >&2; exit 2; }
NEW="$(comm -13 "$BASE" "$NOW")"
FIXED="$(comm -23 "$BASE" "$NOW" | wc -l | tr -d ' ')"
if [ -n "$NEW" ]; then
	echo "NEW type errors (not in the baseline):" >&2; echo "$NEW" >&2; exit 1
fi
echo "desktop type check ok: $(wc -l <"$NOW" | tr -d ' ') known errors (baseline $(wc -l <"$BASE" | tr -d ' '), $FIXED fixed: run --update to shrink it)"
