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
REQUIRED = {"id", "label", "role", "tier", "repo", "license", "context", "files"}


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


def test_every_row_is_apache_2_0() -> None:
    assert {r["license"] for r in rows()} == {"Apache-2.0"}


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


# --- the two choosers agree -------------------------------------------------------------------------------------------

RAMS = (4, 8, 11.9, 12, 12.1, 14, 15.9, 16, 20, 22, 24, 32, 36, 48, 64, 128)
DISKS = (3, 6, 8, 12, 13, 20, 36, 500)
MACHINES = [(int(ram * GB), int(free * GB), arch) for ram in RAMS for free in DISKS for arch in ("arm64", "x64")]


def node() -> str | None:
    found = shutil.which("node")
    if found:
        return found
    for p in ("/opt/homebrew/opt/node@24/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node"):
        if os.access(p, os.X_OK):
            return p
    return None


def run_js(machines: list) -> list[dict]:
    exe = node()
    if exe is None:
        pytest.skip("node is not installed")
    script = (
        "const {choose,contextFor,wantsSummary,entryById}=require(process.argv[1]);"
        "const m=JSON.parse(process.argv[2]);"
        "console.log(JSON.stringify(m.map(([r,f,a])=>{const c=choose({ramBytes:r,freeDiskBytes:f,arch:a});"
        "return {pick:c.pick&&c.pick.id,summary:c.summary&&c.summary.id,reason:c.reason,needMore:c.needMore,skipped:c.summarySkipped,"
        "context:contextFor(r),wants:wantsSummary(r,entryById('medium'),entryById('summary'))};})));"
    )
    out = subprocess.run([exe, "-e", script, str(ROOT / "desktop/firstrun/choose.js"), json.dumps(machines)], capture_output=True, text=True, check=True, timeout=60)
    return json.loads(out.stdout)


def py_view(ram: int, free: int, arch: str) -> dict:
    c = model_catalog.choose(ram, free, arch=arch)
    medium = model_catalog.entry("medium")
    helper = model_catalog.entry("summary")
    assert medium is not None and helper is not None
    return {"pick": c.pick.id if c.pick else None, "summary": c.summary.id if c.summary else None, "reason": c.reason, "needMore": c.need_more,
            "skipped": c.summary_skipped, "context": model_catalog.context_for(ram), "wants": model_catalog.wants_summary(ram, medium, helper)}


def test_python_and_js_pick_the_same_entry_for_every_machine() -> None:
    js = run_js([list(m) for m in MACHINES])
    assert len(js) == len(MACHINES) == 256
    for m, j in zip(MACHINES, js):
        assert py_view(*m) == j, m


def test_python_ladder_for_plenty_of_disk() -> None:
    expected = {8: ("small", None), 12: ("small", None), 15.9: ("medium", None), 16: ("medium", None), 19: ("medium", None), 20: ("medium", "summary"), 24: ("medium", "summary"), 32: ("large", "summary"),
                36: ("large", "summary"), 48: ("large", "summary"), 64: ("xl", "summary")}
    for ram, (pick, summary) in expected.items():
        c = model_catalog.choose(int(ram * GB), 500 * GB, arch="arm64")
        assert (c.pick.id, c.summary.id if c.summary else None) == (pick, summary), ram


def test_the_limits_sit_exactly_where_the_plan_says() -> None:
    medium, small = model_catalog.entry("medium"), model_catalog.entry("small")
    assert medium is not None and small is not None
    assert model_catalog.fits(medium, -(-medium.bytes * 100 // 55)) and not model_catalog.fits(medium, medium.bytes * 100 // 55 - 1)
    assert model_catalog.choose(int(13.0e9), 500 * GB, arch="arm64").pick.id == "small"  # 0.55 x 13.0 GB is 7.15 GB: the 7.2 GB model does not fit
    assert (model_catalog.context_for(19 * GB), model_catalog.context_for(20 * GB), model_catalog.context_for(23 * GB)) == (16384, 32768, 32768)
    helper = model_catalog.entry("summary")
    assert helper is not None
    # a tight Mac (under 20 GB) needs chat + summary + the 2 GB cache allowance to fit under 55% of memory; 16 GB does not, 20 GB is past the rule
    assert not model_catalog.wants_summary(15 * GB, medium, helper) and not model_catalog.wants_summary(16 * GB, medium, helper)
    assert model_catalog.wants_summary(20 * GB, medium, helper) and not model_catalog.wants_summary(24 * GB, small, helper)
    assert model_catalog.MARGIN == 2_000_000_000


def test_the_plan_example_for_not_enough_space() -> None:
    c = model_catalog.choose(24 * GB, int(3.1e9), arch="arm64")
    assert c.reason == "no-room" and round(c.need_more / 1e9, 1) == 10.0 and round((c.need_more + 3.1e9) / 1e9, 1) == 13.1
    tight = model_catalog.choose(16 * GB, int(3.1e9), arch="arm64")  # a 16 GB Mac is not offered the helper, so it is not counted
    assert tight.reason == "no-room" and round((tight.need_more + 3.1e9) / 1e9, 1) == 9.2


def test_python_intel_is_refused() -> None:
    c = model_catalog.choose(64 * GB, 500 * GB, arch="x64")
    assert c.pick is None and c.reason == "unsupported" and "Apple silicon" in c.message


BAD = [float("nan"), None, -1, float("inf"), "16", 0]


def test_unreadable_memory_disk_or_chip_refuses_in_both_languages() -> None:
    cases = [(v, 500 * GB, "arm64") for v in BAD] + [(16 * GB, v, "arm64") for v in BAD if v != 0] + [(16 * GB, 500 * GB, a) for a in (None, "", 7)]
    for ram, free, arch in cases:
        c = model_catalog.choose(ram, free, arch=arch)
        assert (c.reason, c.pick, c.summary, c.need_more) == ("unreadable", None, None, 0), (ram, free, arch)
        assert "could not read" in c.message.lower()
    assert model_catalog.choose(16 * GB, 0, arch="arm64").reason == "no-room"
    exe = node()
    if exe is None:
        pytest.skip("node is not installed")
    script = (
        "const {choose}=require(process.argv[1]);const bad=[NaN,undefined,null,-1,Infinity,'16',0];"
        "const out=[];for(const v of bad){out.push(choose({ramBytes:v,freeDiskBytes:5e11,arch:'arm64'}).reason);}"
        "for(const v of bad.slice(0,6)){out.push(choose({ramBytes:17179869184,freeDiskBytes:v,arch:'arm64'}).reason);}"
        "for(const a of [undefined,null,'',7]){out.push(choose({ramBytes:17179869184,freeDiskBytes:5e11,arch:a}).reason);}"
        "out.push(choose({ramBytes:17179869184,freeDiskBytes:0,arch:'arm64'}).reason);console.log(JSON.stringify(out));"
    )
    js = json.loads(subprocess.run([exe, "-e", script, str(ROOT / "desktop/firstrun/choose.js")], capture_output=True, text=True, check=True, timeout=60).stdout)
    assert js == ["unreadable"] * 7 + ["unreadable"] * 6 + ["unreadable"] * 4 + ["no-room"]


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
        licenses = [t.removeprefix("license:") for t in meta.get("tags", []) if t.startswith("license:")]
        assert licenses == [e.license.lower()], f"{e.id}: Hugging Face now lists the license as {licenses}"


def test_python_and_js_agree_on_the_fit_band_for_every_catalog_entry_and_machine() -> None:
    """change-model.md 3.4: good / tight / too-big, the same in both languages, for 8, 16, 32, 48 and 64 GiB (and the edges between them)."""
    exe = node()
    if exe is None:
        pytest.skip("node is not installed")
    rams = [int(r * GB) for r in (4, 8, 12, 16, 24, 32, 36, 48, 64, 96, 128)]
    sizes = sorted({e.bytes for e in model_catalog.CATALOG if e.role == "chat"} | {0, 1, 40_000_000_000, 33_000_000_000})
    script = "const {fitBand}=require(process.argv[1]);const [s,r]=JSON.parse(process.argv[2]);console.log(JSON.stringify(r.map(ram=>s.map(size=>fitBand(size,ram)))));"
    out = subprocess.run([exe, "-e", script, str(ROOT / "desktop/firstrun/choose.js"), json.dumps([sizes, rams])], capture_output=True, text=True, check=True, timeout=60)
    js = json.loads(out.stdout)
    py = [[model_catalog.fit_band(size, ram) for size in sizes] for ram in rams]
    assert py == js
    assert {band for row in py for band in row} == {"good", "tight", "too-big"}  # the table really exercises all three
    assert model_catalog.fit_band(32_900_000_000, 48 * GB) == "tight"  # the owner's 35B model on his 48 GiB Mac
