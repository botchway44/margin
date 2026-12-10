"""Tests for safefile.py and folderstate.py."""

import os
from pathlib import Path

import pytest

from chatstore import folderstate, safefile


def test_write_private_creates_file_with_correct_permissions(tmp_path: Path) -> None:
    target = tmp_path / "test.txt"
    data = b"hello world"
    safefile.write_private(target, data)
    assert target.read_bytes() == data
    assert oct(target.stat().st_mode)[-3:] == "600"


def test_write_private_overwrites_existing_file(tmp_path: Path) -> None:
    target = tmp_path / "test.txt"
    target.write_bytes(b"old")
    safefile.write_private(target, b"new")
    assert target.read_bytes() == b"new"


def test_write_private_unique_creates_different_temp_names(tmp_path: Path) -> None:
    target = tmp_path / "test.txt"
    safefile.write_private(target, b"first", unique=True)
    safefile.write_private(target, b"second", unique=True)
    assert target.read_bytes() == b"second"


def test_copy_private_copies_file_contents(tmp_path: Path) -> None:
    source = tmp_path / "source.txt"
    target = tmp_path / "target.txt"
    source.write_bytes(b"copy me")
    safefile.copy_private(source, target)
    assert target.read_bytes() == b"copy me"


def test_copy_private_sets_correct_permissions(tmp_path: Path) -> None:
    source = tmp_path / "source.txt"
    target = tmp_path / "target.txt"
    source.write_bytes(b"data")
    safefile.copy_private(source, target)
    assert oct(target.stat().st_mode)[-3:] == "600"


def test_copy_private_raises_on_missing_source(tmp_path: Path) -> None:
    source = tmp_path / "missing.txt"
    target = tmp_path / "target.txt"
    with pytest.raises(FileNotFoundError):
        safefile.copy_private(source, target)


def test_folderstate_status_ok_for_readable_directory(tmp_path: Path) -> None:
    folder = tmp_path / "good"
    folder.mkdir()
    assert folderstate.status(str(folder)) == "ok"


def test_folderstate_status_missing_for_nonexistent_path(tmp_path: Path) -> None:
    missing = tmp_path / "nope"
    assert folderstate.status(str(missing)) == "missing"


def test_folderstate_status_notfolder_for_file(tmp_path: Path) -> None:
    file = tmp_path / "file.txt"
    file.write_text("content")
    assert folderstate.status(str(file)) == "notfolder"


def test_folderstate_status_missing_for_empty_string() -> None:
    assert folderstate.status("") == "missing"


def test_folderstate_status_missing_for_relative_path() -> None:
    assert folderstate.status("relative/path") == "missing"


def test_folderstate_status_unreadable_for_permission_denied(tmp_path: Path) -> None:
    folder = tmp_path / "locked"
    folder.mkdir()
    os.chmod(folder, 0o000)
    try:
        assert folderstate.status(str(folder)) == "unreadable"
    finally:
        os.chmod(folder, 0o755)


def test_a_link_left_at_the_temp_name_is_removed_not_written_through(tmp_path: Path) -> None:
    secret = tmp_path / "secret.txt"
    secret.write_text("keep me")
    target = tmp_path / "out.txt"
    (tmp_path / "out.txt.tmp").symlink_to(secret)
    safefile.write_private(target, b"new")
    assert secret.read_text() == "keep me" and target.read_bytes() == b"new"


def test_a_link_at_the_final_name_is_replaced_not_followed(tmp_path: Path) -> None:
    secret = tmp_path / "secret.txt"
    secret.write_text("keep me")
    target = tmp_path / "out.txt"
    target.symlink_to(secret)
    safefile.write_private(target, b"new")
    assert secret.read_text() == "keep me" and not target.is_symlink() and target.read_bytes() == b"new"


def test_a_unique_temp_that_fails_is_removed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(_a: int, _b: int) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(os, "replace", broken)
    with pytest.raises(OSError):
        safefile.write_private(tmp_path / "out.txt", b"x", unique=True)
    assert list(tmp_path.iterdir()) == []


def test_copy_private_refuses_a_link_at_the_source(tmp_path: Path) -> None:
    real = tmp_path / "real.txt"
    real.write_text("secret")
    link = tmp_path / "link.txt"
    link.symlink_to(real)
    with pytest.raises(OSError):
        safefile.copy_private(link, tmp_path / "copy.txt")
    assert not (tmp_path / "copy.txt").exists()


def test_a_path_under_a_file_or_a_relative_path_is_missing(tmp_path: Path) -> None:
    plain = tmp_path / "f.txt"
    plain.write_text("x")
    assert folderstate.status(str(plain / "inside")) == "missing"
    assert folderstate.status("relative/folder") == "missing"



def test_a_relative_path_is_missing_even_when_it_exists_from_here(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "d").mkdir()
    monkeypatch.chdir(tmp_path)
    assert folderstate.status("d") == "missing" and folderstate.status(str(tmp_path / "d")) == "ok"
