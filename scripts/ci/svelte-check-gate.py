#!/usr/bin/env python3
"""Fail if svelte-check reports more errors than the known baseline, or any error outside lib/demo.

Usage: svelte-check --output machine | python3 scripts/ci/svelte-check-gate.py [--max 11]
Machine lines look like:  1796689982963 ERROR "../../lib/demo/src/x.ts" 14:37 "message"
"""
import re
import sys

BASELINE = 11
ALLOWED = "lib/demo/"
LINE = re.compile(r'^\d+ ERROR "([^"]+)"')


def main(argv: list[str]) -> int:
    limit = int(argv[argv.index("--max") + 1]) if "--max" in argv else BASELINE
    text = sys.stdin.read()
    completed = [ln for ln in text.splitlines() if " COMPLETED " in ln]
    if not completed:
        print("svelte-check did not finish (no COMPLETED line). Treating as a failure.")
        return 2
    files = [m.group(1) for ln in text.splitlines() if (m := LINE.match(ln))]
    outside = sorted({f for f in files if ALLOWED not in f.replace("\\", "/")})
    print(f"svelte-check errors: {len(files)} (allowed up to {limit}, all under {ALLOWED})")
    code = 0
    if outside:
        print("Errors outside lib/demo (not allowed):")
        for f in outside:
            print(f"  {f}")
        code = 1
    if len(files) > limit:
        print(f"Error count rose: {len(files)} > {limit}.")
        code = 1
    if code == 0:
        print("OK: no new type errors.")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
