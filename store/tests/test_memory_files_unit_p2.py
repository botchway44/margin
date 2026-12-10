import pytest
from pathlib import Path
from chatstore.memory_files import Conflict, _readable
from chatstore.chatdirs import ChatDirs


def test_conflict_is_runtime_error():
    """Conflict inherits from RuntimeError."""
    assert issubclass(Conflict, RuntimeError)


def test_conflict_can_be_raised_and_caught():
    """Conflict can be raised with a message and caught as RuntimeError."""
    with pytest.raises(RuntimeError, match="version mismatch"):
        raise Conflict("version mismatch")


def _make_dirs(tmp_path):
    """Create a ChatDirs with the required positional arguments."""
    return ChatDirs(tmp_path, "me", "index")


def test_readable_returns_false_for_nonexistent_file(tmp_path):
    """_readable returns False when the path does not exist."""
    dirs = _make_dirs(tmp_path)
    missing = tmp_path / "no_such_file.md"
    assert _readable(dirs, missing) is False


def test_readable_returns_false_for_directory(tmp_path):
    """_readable returns False when the path is a directory, not a file."""
    dirs = _make_dirs(tmp_path)
    sub = tmp_path / "subdir"
    sub.mkdir()
    assert _readable(dirs, sub) is False


def test_readable_returns_false_for_symlink(tmp_path):
    """_readable returns False when the path is a symlink."""
    dirs = _make_dirs(tmp_path)
    target = tmp_path / "target.txt"
    target.write_text("hello")
    link = tmp_path / "link.txt"
    link.symlink_to(target)
    assert _readable(dirs, link) is False


def test_readable_returns_true_for_plain_file_inside_root(tmp_path):
    """_readable returns True for a regular file inside the data root."""
    dirs = _make_dirs(tmp_path)
    f = tmp_path / "notes.md"
    f.write_text("some notes")
    assert _readable(dirs, f) is True
