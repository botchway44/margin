from pathlib import Path
import pytest
from chatstore.transfer import _walk, transfer, TransferError


def test_walk_finds_files_and_skips_hidden(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    (src / "a.txt").write_text("hello")
    (src / "sub").mkdir()
    (src / "sub" / "b.txt").write_text("world")
    (src / ".hidden").write_text("secret")
    (src / ".git").mkdir()
    (src / ".git" / "config").write_text("x")

    result = _walk(src, None)
    names = sorted(p.name for p in result)
    assert names == ["a.txt", "b.txt"]


def test_walk_skips_target_when_inside_source(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    (src / "a.txt").write_text("hello")
    dst = src / "dst"
    dst.mkdir()
    (dst / "b.txt").write_text("world")

    result = _walk(src, dst)
    names = sorted(p.name for p in result)
    assert names == ["a.txt"]


def test_transfer_copy(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    (src / "file.txt").write_text("content")
    dst = tmp_path / "dst"
    dst.mkdir()

    result = transfer(str(src), str(dst), "copy", files=[str(src / "file.txt")])
    assert result["done"] == ["file.txt"]
    assert (dst / "file.txt").read_text() == "content"
    assert (src / "file.txt").exists()


def test_transfer_move(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    (src / "file.txt").write_text("content")
    dst = tmp_path / "dst"
    dst.mkdir()

    result = transfer(str(src), str(dst), "move", files=[str(src / "file.txt")])
    assert result["done"] == ["file.txt"]
    assert (dst / "file.txt").read_text() == "content"
    assert not (src / "file.txt").exists()


def test_transfer_bad_mode(tmp_path):
    src = tmp_path / "src"
    src.mkdir()
    dst = tmp_path / "dst"
    dst.mkdir()

    with pytest.raises(TransferError, match="mode must be move or copy"):
        transfer(str(src), str(dst), "duplicate")


def test_transfer_same_folder(tmp_path):
    src = tmp_path / "src"
    src.mkdir()

    with pytest.raises(TransferError, match="the old and the new folder are the same"):
        transfer(str(src), str(src), "move")
