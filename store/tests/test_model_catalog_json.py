"""The one catalog file (model_catalog.json) read by Python and by desktop/firstrun/choose.js, and the two choosers agreeing."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path

import pytest

from chatstore import model_catalog

GB = 1024**3
ROOT = Path(__file__).resolve().parents[2]
JSON_PATH = Path(model_catalog.__file__).with_name("model_catalog.json")
REQUIRED = {"id", "label", "role", "tier", "repo", "license", "min_ram_gb", "context", "files"}


def rows() -> list[dict]:
    return json.loads(JSON_PATH.read_text())["entries"]


def test_json_parses_and_rows_have_every_field() -> None:
    data = rows()
    assert len(data) >= 9
    for row in data:
        assert REQUIRED <= set(row), row.get("id")
        assert row["role"] in ("chat", "summary")
        assert row["tier"] in ("small", "medium", "large", "xl", "alt", "summary")
        assert row["files"], row["id"]
        for f in row["files"]:
            assert set(f) == {"name", "bytes", "sha256"}
            assert f["name"].endswith(".gguf") and "/" not in f["name"]
            assert isinstance(f["bytes"], int) and f["bytes"] > 0
            assert re.fullmatch(r"[0-9a-f]{64}", f["sha256"])


def test_ids_are_unique_and_one_summary_row() -> None:
    ids = [r["id"] for r in rows()]
    assert len(ids) == len(set(ids))
    assert [r["id"] for r in rows() if r["role"] == "summary"] == ["summary"]
    hashes = [f["sha256"] for r in rows() for f in r["files"]]
    assert len(hashes) == len(set(hashes))


def test_shards_are_ordered_and_sizes_add_up() -> None:
    xl = next(r for r in rows() if r["id"] == "xl")
    names = [f["name"] for f in xl["files"]]
    assert names == [f"Qwen4-35B-A3B-Q4_K_M-0000{i}-of-00003.gguf" for i in (1, 2, 3)]
    assert sum(f["bytes"] for f in xl["files"]) == 32897838496
    assert model_catalog.entry("xl").bytes == 32897838496
    for r in rows():
        total = len(r["files"])
        if total > 1:
            for i, f in enumerate(r["files"], 1):
                assert f"{i:05d}-of-{total:05d}" in f["name"], f["name"]


def test_summary_row_is_the_plan_row() -> None:
    s = model_catalog.entry("summary")
    assert s is not None
    assert (s.repo, s.files[0].name, s.bytes, s.license) == ("unsloth/gemma-4-E4B-it-GGUF", "gemma-4-E4B-it-Q3_K_S.gguf", 3862379648, "Apache-2.0")
    assert s.files[0].sha256 == "fe6e02cdcd5f3287b4ac146ea68ea2c73363bf935159aa254a9d280a4ffe31aa"


def test_ladder_sizes_ascend() -> None:
    ladder = [e for e in model_catalog.CATALOG if e.tier in ("small", "medium", "large", "xl")]
    assert [e.id for e in ladder] == ["small", "medium", "large", "xl"]
    assert [e.bytes for e in ladder] == sorted(e.bytes for e in ladder)


def test_a_sharded_entry_cannot_be_started_as_one_file(tmp_path: Path) -> None:
    from chatstore.downloads_api import DownloadManager

    with pytest.raises(ValueError, match="several files"):
        DownloadManager(tmp_path).start("xl")


# --- the two choosers agree -------------------------------------------------------------------------------------------

MACHINES = [
    (ram, free, arch)
    for ram in (4, 8, 16, 24, 32, 36, 48, 64, 128)
    for free in (3, 6, 8, 12, 13, 20, 36, 500)
    for arch in ("arm64", "x64")
]


def node() -> str | None:
    found = shutil.which("node")
    if found:
        return found
    for p in ("/opt/homebrew/opt/node@24/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node"):
        if os.access(p, os.X_OK):
            return p
    return None


def js_picks() -> list[dict]:
    exe = node()
    if exe is None:
        pytest.skip("node is not installed")
    script = (
        "const {choose,GB}=require(process.argv[1]);"
        "const m=JSON.parse(process.argv[2]);"
        "console.log(JSON.stringify(m.map(([r,f,a])=>{const c=choose({ramBytes:r*GB,freeDiskBytes:f*GB,arch:a});"
        "return {pick:c.pick&&c.pick.id,summary:c.summary&&c.summary.id,reason:c.reason,needMore:c.needMore,skipped:c.summarySkipped};})));"
    )
    out = subprocess.run([exe, "-e", script, str(ROOT / "desktop/firstrun/choose.js"), json.dumps(MACHINES)], capture_output=True, text=True, check=True, timeout=60)
    return json.loads(out.stdout)


def test_python_and_js_pick_the_same_entry_for_every_machine() -> None:
    js = js_picks()
    assert len(js) == len(MACHINES)
    for (ram, free, arch), j in zip(MACHINES, js):
        c = model_catalog.choose(ram * GB, free * GB, arch=arch)
        py = {"pick": c.pick.id if c.pick else None, "summary": c.summary.id if c.summary else None, "reason": c.reason, "needMore": c.need_more, "skipped": c.summary_skipped}
        assert py == j, (ram, free, arch)


def test_python_ladder_for_plenty_of_disk() -> None:
    expected = {8: ("small", None), 16: ("medium", "summary"), 24: ("medium", "summary"), 32: ("large", "summary"), 36: ("large", "summary"), 48: ("large", "summary"), 64: ("xl", "summary")}
    for ram, (pick, summary) in expected.items():
        c = model_catalog.choose(ram * GB, 500 * GB)
        assert (c.pick.id, c.summary.id if c.summary else None) == (pick, summary), ram


def test_python_intel_is_refused() -> None:
    c = model_catalog.choose(64 * GB, 500 * GB, arch="x64")
    assert c.pick is None and c.reason == "unsupported" and "Apple silicon" in c.message


# --- opt-in: re-read every byte count and sha256 from Hugging Face --------------------------------------------------

@pytest.mark.skipif(os.environ.get("MARGIN_NETWORK_TESTS") != "1", reason="set MARGIN_NETWORK_TESTS=1 to check the catalog against Hugging Face")
def test_catalog_matches_the_hugging_face_tree_api() -> None:
    for e in model_catalog.CATALOG:
        req = urllib.request.Request(f"https://huggingface.co/api/models/{e.repo}/tree/main", headers={"User-Agent": "Margin/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            tree = {t["path"]: t for t in json.loads(resp.read())}
        for f in e.files:
            t = tree.get(f.name)
            assert t is not None, f"{e.id}: {f.name} is gone from {e.repo}"
            assert t["size"] == f.bytes, f"{e.id}: {f.name} size changed"
            assert t["lfs"]["oid"] == f.sha256, f"{e.id}: {f.name} sha256 changed"
        meta_req = urllib.request.Request(f"https://huggingface.co/api/models/{e.repo}", headers={"User-Agent": "Margin/1.0"})
        with urllib.request.urlopen(meta_req, timeout=30) as resp:
            meta = json.loads(resp.read())
        assert not meta.get("gated"), f"{e.id}: {e.repo} is gated now"
