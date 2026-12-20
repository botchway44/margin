#!/usr/bin/env python3
"""Keep the dependency tables in THIRD_PARTY_NOTICES.md in step with the lockfiles.

  python3 scripts/ci/third-party.py --check   report differences, exit 1 if any (what CI runs)
  python3 scripts/ci/third-party.py --write   fix the version column, add a row for any new direct dependency, drop rows for packages no longer locked

Only the Name, Version and License columns are machine-managed. Copyright holders, notes and the
hand-written sections (a), (c), the Llama brand section and the license texts are never changed.
A new dependency gets a row at the end of table (d) with the license from the lockfile and a
"(add copyright holder)" marker; move it to the right table and fill it in when you review it.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NOTICES = ROOT / "THIRD_PARTY_NOTICES.md"
# (package.json, lockfile) pairs whose direct dependencies must be listed.
PROJECTS = [
    ("ui/apps/chat/package.json", "ui/apps/chat/package-lock.json"),
    ("desktop/package.json", "desktop/package-lock.json"),
    ("ui/apps/margin-cli/package.json", "ui/apps/margin-cli/package-lock.json"),
]
# Rows in these sections carry a Version column we manage. (a) and (c) are hand-written.
MANAGED = ("### Desktop shell", "### Chat UI", "### Build-time tools", "## (d) Development tools")
# Names shown differently in the notices than in package.json.
ALIASES = {"electron": "electron"}
TODO = "(add copyright holder)"


def direct_deps() -> dict[str, tuple[str, str]]:
    """name -> (resolved version, license) for every direct npm dependency."""
    out: dict[str, tuple[str, str]] = {}
    for pj, lk in PROJECTS:
        pkg = json.loads((ROOT / pj).read_text())
        lock = json.loads((ROOT / lk).read_text())["packages"]
        base = Path(lk).parent
        for group in ("dependencies", "devDependencies"):
            for name, spec in pkg.get(group, {}).items():
                if spec.startswith("file:"):
                    continue
                entry = lock.get(f"node_modules/{name}")
                if not entry:
                    continue
                lic = entry.get("license") or "see package"
                if isinstance(lic, dict):
                    lic = lic.get("type", "see package")
                out.setdefault(name, (entry["version"], lic))
    return out


def locked_versions() -> dict[str, set[str]]:
    """name -> every version present anywhere in the lockfiles (direct or not)."""
    out: dict[str, set[str]] = {}
    for _, lk in PROJECTS:
        for path, entry in json.loads((ROOT / lk).read_text())["packages"].items():
            if path and "version" in entry:
                out.setdefault(path.split("node_modules/")[-1], set()).add(entry["version"])
    return out


def cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def parse(lines: list[str]):
    """Yield (line index, section, name, version) for managed rows."""
    section = ""
    for i, ln in enumerate(lines):
        if ln.startswith("#"):
            section = ln
        if not ln.startswith("|") or not section.startswith(MANAGED):
            continue
        c = cells(ln)
        if c[0] in ("Name", "") or set(c[0]) <= {"-"} or len(c) < 3:
            continue
        yield i, section, c[0].strip("`"), c[1]


def main(argv: list[str]) -> int:
    write = "--write" in argv
    lines = NOTICES.read_text().split("\n")
    deps = direct_deps()
    listed = {n.lower(): (i, v) for i, _, n, v in parse(lines)}
    all_names = {cells(ln)[0].strip("`").lower() for ln in lines if ln.startswith("|")}
    problems: list[str] = []
    for n, ln in enumerate(lines, 1):
        if "commit not recorded" in ln:
            problems.append(f"line {n}: the upstream commit is still marked not recorded; record the real one")
    changed = False
    drop: list[int] = []
    for name, (ver, lic) in sorted(deps.items()):
        hit = listed.get(name.lower())
        if hit is None:
            if name.lower() in all_names:
                continue  # listed by hand in another table, such as (a)
            problems.append(f"missing: {name} {ver} ({lic}) is a direct dependency but not in the notices")
            if write:
                end = max(i for i, s, *_ in parse(lines) if s.startswith("## (d)"))
                lines.insert(end + 1, f"| {name} | {ver} | {lic} | {TODO} | https://www.npmjs.com/package/{name} | Dev only | yes |")
                listed = {n.lower(): (i, v) for i, _, n, v in parse(lines)}
                changed = True
            continue
        i, shown = hit
        if shown != ver:
            problems.append(f"version: {name} is {shown} in the notices but {ver} in the lockfile")
            if write:
                c = cells(lines[i])
                c[1] = ver
                lines[i] = "| " + " | ".join(c) + " |"
                changed = True
    locked = locked_versions()
    wanted = {n.lower() for n in deps} | set(ALIASES)
    for i, _, name, ver in parse(lines):
        if name.lower() in wanted:
            continue
        # Listed but not direct (for example a bundled dependency of a direct one): it must still be locked.
        have = locked.get(name)
        if not have:
            problems.append(f"stale: {name} {ver} is in the notices but is not in any lockfile")
            if write:
                drop.append(i)
                changed = True
        elif ver not in have:
            problems.append(f"version: {name} is {ver} in the notices but {', '.join(sorted(have))} in the lockfile")
            if write:
                c = cells(lines[i])
                c[1] = sorted(have)[-1]
                lines[i] = "| " + " | ".join(c) + " |"
                changed = True
    uv = (ROOT / "store/uv.lock").read_text()
    if "dependencies = [" in uv.split('name = "chatstore"')[1].split("[[package]]")[0].split("[package.dev-dependencies]")[0]:
        problems.append("store: chatstore now has runtime dependencies, but the notices say it has none")
    for i in sorted(drop, reverse=True):
        del lines[i]
    if write and changed:
        NOTICES.write_text("\n".join(lines))
        print(f"updated {NOTICES.name}")
    for p in problems:
        print(("fixed   " if write and not p.startswith("store") else "") + p)
    if not problems:
        print(f"OK: THIRD_PARTY_NOTICES.md matches the lockfiles ({len(deps)} direct dependencies)")
        return 0
    if write:
        return 1 if any(p.startswith("store") for p in problems) else 0
    print(f"FAIL: {len(problems)} difference(s). Run: python3 scripts/ci/third-party.py --write")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
