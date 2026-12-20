#!/usr/bin/env python3
"""Fail if a dependency has a license that is not on the allowlist.

Checks the npm lockfiles (ui/apps/chat, desktop) and the Python lockfile (store).
The store must have no runtime dependencies at all (standard library only).
Usage: python3 scripts/ci/license-check.py [--allowlist FILE] [--root DIR]
"""
import fnmatch
import json
import re
import sys
import tomllib
from pathlib import Path

NPM_LOCKS = ["ui/apps/chat/package-lock.json", "desktop/package-lock.json", "ui/apps/margin-cli/package-lock.json"]
UV_LOCK = "store/uv.lock"


def spdx_ok(expr: str, allowed: set[str]) -> bool:
    """True if the SPDX expression is allowed (OR: any side; AND: every side)."""
    expr = expr.strip()
    depth, cut = 0, None
    for m in re.finditer(r"\(|\)|\s+(?:OR|AND)\s+", expr):
        t = m.group(0).strip()
        if t == "(":
            depth += 1
        elif t == ")":
            depth -= 1
        elif depth == 0 and t == "OR":
            cut = m
            break
    if cut:
        return spdx_ok(expr[: cut.start()], allowed) or spdx_ok(expr[cut.end():], allowed)
    parts = re.split(r"\s+AND\s+(?![^()]*\))", expr)
    if len(parts) > 1:
        return all(spdx_ok(p, allowed) for p in parts)
    if expr.startswith("(") and expr.endswith(")"):
        return spdx_ok(expr[1:-1], allowed)
    return expr in allowed


def name_of(path: str) -> str:
    return path.split("node_modules/")[-1]


def main(argv: list[str]) -> int:
    root = Path(argv[argv.index("--root") + 1]) if "--root" in argv else Path(__file__).resolve().parents[2]
    allow_path = Path(argv[argv.index("--allowlist") + 1]) if "--allowlist" in argv else Path(__file__).with_name("license-allowlist.json")
    cfg = json.loads(allow_path.read_text())
    allowed = set(cfg["allowed"])
    exceptions = [e["package"] for e in cfg["exceptions"]]
    bad: list[str] = []
    used: set[str] = set()
    total = 0
    for rel in NPM_LOCKS:
        lock = json.loads((root / rel).read_text())
        for path, pkg in lock["packages"].items():
            # a linked first-party package (`file:../../lib/...`) is this repository's own code, not a dependency
            if not path or pkg.get("link") or "node_modules/" not in path:
                continue
            total += 1
            name = name_of(path)
            lic = pkg.get("license")
            if isinstance(lic, dict):
                lic = lic.get("type")
            match = next((e for e in exceptions if fnmatch.fnmatch(name, e)), None)
            if match:
                used.add(match)
                continue
            if not lic:
                bad.append(f"{rel}: {name}@{pkg.get('version')}: no license in the lockfile")
            elif not spdx_ok(lic, allowed):
                bad.append(f"{rel}: {name}@{pkg.get('version')}: {lic}")
    uv = tomllib.loads((root / UV_LOCK).read_text())
    for pkg in uv["package"]:
        if pkg["name"] == "chatstore" and pkg.get("dependencies"):
            bad.append(f"{UV_LOCK}: chatstore has runtime dependencies {[d['name'] for d in pkg['dependencies']]}; the store is standard library only")
    stale = [e for e in exceptions if e not in used]
    print(f"checked {total} npm packages and the store lockfile")
    for line in bad:
        print(f"NOT ALLOWED  {line}")
    for e in stale:
        print(f"note: exception '{e}' matched nothing; remove it from the allowlist")
    if bad:
        print(f"FAIL: {len(bad)} package(s) with a license that is not allowed.")
        return 1
    print("OK: every license is allowed or has a documented exception.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
