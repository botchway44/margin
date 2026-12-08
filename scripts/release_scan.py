#!/usr/bin/env python3
"""Checks on what a Margin release would ship. Standard library only.

  release_scan.py dist   <ui dist dir>            only 127.0.0.1:8124 is baked in; no Llama mark or name
  release_scan.py bundle <Resources/margin of .app>  no personal data, no secrets, no Llama mark, notices present
  release_scan.py marks  <any folder>             no Llama mark (the whole Resources folder)
  release_scan.py selftest                        plants each problem in a temp folder and proves it is found

Exit 0 = clean, 1 = a finding (printed), 2 = could not run. Never prints a secret value, only file and kind.
"""
import hashlib
import re
import sys
import tempfile
from pathlib import Path

STORE_PORT = "8124"
# 8080 is only the example address in the web-search setting ("Try http://localhost:8080"), not a connection.
ALLOWED_PORTS = {STORE_PORT, "8080"}
LOCAL_PORT = re.compile(r"(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):(\d{2,5})")
TEXT_EXT = {".js", ".mjs", ".css", ".html", ".json", ".webmanifest", ".svg", ".txt", ".md", ".py", ".sh", ".toml", ".lock", ".yml", ".yaml", ".map"}
BANNED_NAMES = [re.compile(p, re.I) for p in (r"Llama Chat", r"Llama Harness")]
BAD_FILE = re.compile(r"(^\.env($|\.)|\.(db|sqlite|sqlite3|db-wal|db-shm|pem|key|p12)$|^client_secret|^id_(rsa|ed25519)$|^prefs\.json$|^\.DS_Store$)", re.I)
BAD_DIRS = {".venv", ".git", "__pycache__", ".pytest_cache", ".basedpyright", "node_modules"}
SECRETS = {
    "private key": re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
    "AWS key id": re.compile(rb"AKIA[0-9A-Z]{16}"),
    "GitHub token": re.compile(rb"(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,}"),
    "Hugging Face token": re.compile(rb"hf_[A-Za-z0-9]{34}"),
    "OpenAI-style key": re.compile(rb"sk-[A-Za-z0-9]{32,}"),
    "Slack token": re.compile(rb"xox[abp]-[0-9A-Za-z-]{20,}"),
    "Google secret": re.compile(rb"GOCSPX-[A-Za-z0-9_-]{20,}"),
    "Google API key": re.compile(rb"AIza[0-9A-Za-z_-]{35}"),
}
MIN_PATH = 30


def files_under(root: Path):
    for p in sorted(root.rglob("*")):
        if p.is_file() and not p.is_symlink():
            yield p


def brand_fingerprints(brand: Path):
    hashes, paths = {}, set()
    for p in files_under(brand):
        data = p.read_bytes()
        if p.suffix.lower() in {".svg", ".png", ".icns", ".ico", ".webp"}:
            hashes[hashlib.sha256(data).hexdigest()] = p.name
        if p.suffix == ".svg":
            for m in re.finditer(r'\sd="([^"]+)"', data.decode("utf-8", "replace")):
                if len(m.group(1).strip()) >= MIN_PATH:
                    paths.add(m.group(1).strip())
    if not hashes or not paths:
        raise SystemExit(f"no Llama brand files in {brand}: the guard would find nothing")
    return hashes, paths


def llama_marks(root: Path, brand: Path):
    hashes, paths = brand_fingerprints(brand)
    found = []
    for p in files_under(root):
        data = p.read_bytes()
        if hashlib.sha256(data).hexdigest() in hashes:
            found.append(f"{p}: a copy of the Llama mark {hashes[hashlib.sha256(data).hexdigest()]}")
        elif p.suffix.lower() in TEXT_EXT and len(data) < 5_000_000:
            text = data.decode("utf-8", "replace")
            if any(d in text for d in paths):
                found.append(f"{p}: carries Llama path data")
    return found


def check_dist(dist: Path, brand: Path):
    out = []
    if not (dist / "index.html").is_file():
        return [f"{dist}: no index.html (UI not built)"]
    seen = set()
    for p in files_under(dist):
        if p.suffix.lower() in TEXT_EXT and p.stat().st_size < 20_000_000:
            for m in LOCAL_PORT.finditer(p.read_text("utf-8", "replace")):
                seen.add(m.group(1))
                if m.group(1) not in ALLOWED_PORTS:
                    out.append(f"{p}: references a local port other than 8124 (8080 is allowed as a hint) ({m.group(0)})")
    if STORE_PORT not in seen:
        out.append("dist: 127.0.0.1:8124 is not baked in anywhere (the store address is missing)")
    for name in ("index.html", "manifest.webmanifest"):
        f = dist / name
        if f.is_file() and any(r.search(f.read_text("utf-8", "replace")) for r in BANNED_NAMES):
            out.append(f"{f}: names the app with a Llama name")
    return out + llama_marks(dist, brand)


def check_bundle(res: Path, brand: Path):
    out = []
    for need in ("LICENSE", "NOTICE.md", "THIRD_PARTY_NOTICES.md", "run.sh"):
        if not (res / need).is_file():
            out.append(f"{res}: {need} is missing")
    for p in sorted(res.rglob("*")):
        if p.is_dir() and p.name in BAD_DIRS:
            out.append(f"{p}: a folder that must not ship")
        elif p.is_file() and BAD_FILE.search(p.name):
            out.append(f"{p}: a file that looks personal or secret")
    for p in files_under(res):
        if p.stat().st_size > 20_000_000:
            continue
        data = p.read_bytes()
        for kind, rx in SECRETS.items():
            if rx.search(data):
                out.append(f"{p}: looks like a {kind}")
    return out + llama_marks(res, brand)


def selftest():
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        brand = t / "brand"
        brand.mkdir()
        d = "M" + "10 20 L30 40 " * 6
        (brand / "icon.svg").write_text(f'<svg><path d="{d}"/></svg>')
        proofs = []

        def case(name, build, fn, want):
            root = t / name
            root.mkdir()
            build(root)
            got = fn(root, brand)
            proofs.append((name, any(want in g for g in got), got))

        def good_dist(r):
            (r / "index.html").write_text("<title>Margin</title>")
            (r / "a.js").write_text('fetch("http://127.0.0.1:8124/api")')

        def good_bundle(r):
            for n in ("LICENSE", "NOTICE.md", "THIRD_PARTY_NOTICES.md", "run.sh"):
                (r / n).write_text("x")

        clean_d, clean_b = t / "cd", t / "cb"
        clean_d.mkdir(); clean_b.mkdir(); good_dist(clean_d); good_bundle(clean_b)
        base_ok = not check_dist(clean_d, brand) and not check_bundle(clean_b, brand)
        case("port", lambda r: (good_dist(r), (r / "b.js").write_text("x='http://localhost:9931'")), check_dist, "other than 8124")
        case("noport", lambda r: ((r / "index.html").write_text("x"), (r / "a.js").write_text("1")), check_dist, "not baked in")
        case("name", lambda r: (good_dist(r), (r / "index.html").write_text("<title>Llama Chat</title>")), check_dist, "Llama name")
        case("mark-copy", lambda r: (good_dist(r), (r / "i.svg").write_bytes((brand / "icon.svg").read_bytes())), check_dist, "copy of the Llama mark")
        case("mark-inline", lambda r: (good_dist(r), (r / "c.js").write_text(f"var a='{d}'")), check_dist, "path data")
        case("env", lambda r: (good_bundle(r), (r / ".env").write_text("A=1")), check_bundle, "personal or secret")
        case("db", lambda r: (good_bundle(r), (r / "chats.db").write_bytes(b"x")), check_bundle, "personal or secret")
        case("venv", lambda r: (good_bundle(r), (r / ".venv").mkdir()), check_bundle, "must not ship")
        case("secret", lambda r: (good_bundle(r), (r / "x.txt").write_bytes(b"k=hf_" + b"a" * 34)), check_bundle, "Hugging Face token")
        case("nonotice", lambda r: (r / "run.sh").write_text("x"), check_bundle, "THIRD_PARTY_NOTICES.md is missing")
        ok = base_ok
        print("clean control passes:", base_ok)
        for name, hit, got in proofs:
            print(f"{'ok  ' if hit else 'FAIL'} detects {name}")
            ok = ok and hit
        return 0 if ok else 1


def main(argv):
    if len(argv) >= 2 and argv[1] == "selftest":
        return selftest()
    if len(argv) != 4 or argv[1] not in ("dist", "bundle", "marks"):
        print(__doc__, file=sys.stderr)
        return 2
    target, brand = Path(argv[2]), Path(argv[3])
    if not target.is_dir() or not brand.is_dir():
        print(f"not a folder: {target} or {brand}", file=sys.stderr)
        return 2
    found = {"dist": check_dist, "bundle": check_bundle, "marks": lambda t, b: llama_marks(t, b)}[argv[1]](target, brand)
    for f in found:
        print("FINDING", f)
    print(f"{argv[1]} scan: {len(found)} findings")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
