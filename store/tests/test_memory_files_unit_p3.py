from pathlib import Path

import pytest

from chatstore.memory_files import _raw, _read
from chatstore.chatdirs import ChatDirs


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    d = ChatDirs(tmp_path, "me", "index")
    d.root.mkdir(parents=True, exist_ok=True)
    return d


def test_raw_reads_small_file(dirs: ChatDirs) -> None:
    f = dirs.root / "test.md"
    f.write_bytes(b"hello world")
    result = _raw(dirs, f, 1024)
    assert result is not None
    data, cut = result
    assert data == b"hello world"
    assert cut is False


def test_raw_truncates_and_sets_cut(dirs: ChatDirs) -> None:
    f = dirs.root / "big.md"
    f.write_bytes(b"a" * 100)
    result = _raw(dirs, f, 10)
    assert result is not None
    data, cut = result
    assert data == b"a" * 10
    assert cut is True


def test_raw_returns_none_for_missing_file(dirs: ChatDirs) -> None:
    f = dirs.root / "no_such.md"
    result = _raw(dirs, f, 1024)
    assert result is None


def test_read_decodes_utf8(dirs: ChatDirs) -> None:
    f = dirs.root / "note.md"
    f.write_bytes("héllo wörld".encode("utf-8"))
    result = _read(dirs, f, 1024)
    assert result is not None
    text, cut = result
    assert text == "héllo wörld"
    assert cut is False


def test_read_replaces_invalid_utf8(dirs: ChatDirs) -> None:
    f = dirs.root / "bad.md"
    f.write_bytes(b"ok\xff\xfeend")
    result = _read(dirs, f, 1024)
    assert result is not None
    text, cut = result
    assert "\ufffd" in text
    assert text.startswith("ok")
    assert text.endswith("end")
    assert cut is False


def test_read_returns_none_for_missing_file(dirs: ChatDirs) -> None:
    f = dirs.root / "ghost.md"
    result = _read(dirs, f, 1024)
    assert result is None
