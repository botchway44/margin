"""The artifacts shelf only reads the sandbox's work folder, and never lets a path or a link leave it."""

import os
import time
from pathlib import Path

import pytest

from chatstore.artifacts import ArtifactError, kind_of, listing, open_file


@pytest.fixture
def work(tmp_path: Path) -> Path:
    root = tmp_path / "work"
    (root / "charts").mkdir(parents=True)
    (root / ".runs").mkdir()
    (root / "report.md").write_text("# Sales\nup 4%\n")
    (root / "charts" / "plot.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
    (root / ".runs" / "001.log").write_text("hidden run log")
    (root / ".secret").write_text("x")
    (root / "page.html").write_text("<script>alert(1)</script>")
    (tmp_path / "outside.txt").write_text("not yours")
    os.symlink(tmp_path / "outside.txt", root / "link.txt")
    os.utime(root / "report.md", (time.time() - 100, time.time() - 100))
    return root


def test_lists_newest_first_skips_hidden_and_links(work: Path) -> None:
    rows = listing(work)
    paths = [r["path"] for r in rows]
    assert set(paths) == {"report.md", "charts/plot.png", "page.html"}
    assert paths[-1] == "report.md"  # the oldest is last
    report = next(r for r in rows if r["path"] == "report.md")
    assert report["kind"] == "document" and report["preview"].startswith("# Sales")
    assert next(r for r in rows if r["path"] == "charts/plot.png")["preview"] == ""


def test_missing_folder_is_empty(tmp_path: Path) -> None:
    assert listing(tmp_path / "nope") == []


@pytest.mark.parametrize("rel", ["../outside.txt", "/etc/passwd", "link.txt", ".runs/001.log", ".secret", "charts/../../outside.txt", "", "a\x00b", "nope.txt"])
def test_refuses_paths_that_leave_or_hide(work: Path, rel: str) -> None:
    with pytest.raises(ArtifactError):
        open_file(work, rel)


def test_serves_images_as_images_and_pages_as_text(work: Path) -> None:
    data, kind = open_file(work, "charts/plot.png")
    assert kind == "image/png" and data.startswith(b"\x89PNG")
    assert open_file(work, "page.html")[1].startswith("text/plain")


def test_kinds() -> None:
    assert [kind_of(n) for n in ("a.py", "b.csv", "c.svg", "d.html", "e.bin")] == ["code", "data", "image", "web", "other"]
