import hashlib
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from chatstore.memory_files import _size, _version
from chatstore.chatdirs import ChatDirs


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    d = MagicMock(spec=ChatDirs)
    d.root = tmp_path
    d.me = tmp_path
    d.chats = tmp_path / "chats"
    d.chats.mkdir(exist_ok=True)
    return d


# --- _size tests ---


def test_size_normal_file(dirs: ChatDirs, tmp_path: Path) -> None:
    f = tmp_path / "hello.txt"
    f.write_bytes(b"12345")
    assert _size(dirs, f) == 5


def test_size_nonexistent_file(dirs: ChatDirs, tmp_path: Path) -> None:
    missing = tmp_path / "no_such_file.txt"
    assert _size(dirs, missing) is None


def test_size_symlink_returns_none(dirs: ChatDirs, tmp_path: Path) -> None:
    real = tmp_path / "real.txt"
    real.write_bytes(b"abc")
    link = tmp_path / "link.txt"
    link.symlink_to(real)
    assert _size(dirs, link) is None


# --- _version tests ---


def test_version_normal() -> None:
    data = b"hello world"
    expected = hashlib.sha256(data).hexdigest()[:16]
    assert _version(data) == expected


def test_version_empty_bytes() -> None:
    expected = hashlib.sha256(b"").hexdigest()[:16]
    assert _version(b"") == expected


def test_version_length_is_16() -> None:
    result = _version(b"any data here")
    assert len(result) == 16
    assert all(c in "0123456789abcdef" for c in result)
