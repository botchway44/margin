import os
import stat
from pathlib import Path

import pytest

from chatstore.files_page import _walk, _places, _top_ok, MAX_FILES
from chatstore.versions import Versions


def test_walk_finds_files_in_subdirectories(tmp_path):
    (tmp_path / "a.txt").write_text("hello")
    sub = tmp_path / "sub"
    sub.mkdir()
    (sub / "b.txt").write_text("world")

    result = _walk(tmp_path, lambda name: True)
    paths = {r[0] for r in result}
    assert "a.txt" in paths
    assert "sub/b.txt" in paths
    for rel, size, mtime in result:
        assert isinstance(size, int)
        assert isinstance(mtime, float)


def test_walk_skips_history_and_rejects_top_level(tmp_path):
    from chatstore.versions import HISTORY

    (tmp_path / "good.txt").write_text("ok")
    (tmp_path / "bad.txt").write_text("no")
    hist = tmp_path / HISTORY
    hist.mkdir()
    (hist / "hidden.txt").write_text("secret")

    # top_ok rejects "bad.txt" but allows "good.txt"; HISTORY dir is always skipped
    result = _walk(tmp_path, lambda name: name != "bad.txt")
    paths = {r[0] for r in result}
    assert "good.txt" in paths
    assert "bad.txt" not in paths
    assert all(HISTORY not in p for p in paths)


def test_walk_empty_directory(tmp_path):
    result = _walk(tmp_path, lambda name: True)
    assert result == []


def test_walk_skips_symlinks(tmp_path):
    (tmp_path / "real.txt").write_text("real")
    os.symlink(tmp_path / "real.txt", str(tmp_path / "link.txt"))

    result = _walk(tmp_path, lambda name: True)
    paths = {r[0] for r in result}
    assert "real.txt" in paths
    assert "link.txt" not in paths


def test_places_without_work_folder(tmp_path):
    result = _places(tmp_path)
    assert len(result) == 1
    versions, prefix, top_ok = result[0]
    assert isinstance(versions, Versions)
    assert prefix == ""
    assert top_ok is _top_ok


def test_places_with_work_folder(tmp_path):
    work = tmp_path / "work"
    work.mkdir()

    result = _places(tmp_path)
    assert len(result) == 2
    assert result[0][1] == ""
    assert result[1][1] == "work/"
    # work folder's top_ok accepts everything
    assert result[1][2]("anything") is True
