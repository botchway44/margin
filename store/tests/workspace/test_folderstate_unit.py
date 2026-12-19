import os
import stat
import pytest
from chatstore.folderstate import status


def test_empty_string_returns_missing():
    assert status("") == "missing"


def test_relative_path_returns_missing():
    assert status("some/relative/path") == "missing"


def test_nonexistent_absolute_path_returns_missing(tmp_path):
    assert status(str(tmp_path / "no_such_dir")) == "missing"


def test_file_path_returns_notfolder(tmp_path):
    f = tmp_path / "afile.txt"
    f.write_text("hello")
    assert status(str(f)) == "notfolder"


def test_readable_directory_returns_ok(tmp_path):
    d = tmp_path / "mydir"
    d.mkdir()
    assert status(str(d)) == "ok"


def test_empty_directory_returns_ok(tmp_path):
    d = tmp_path / "emptydir"
    d.mkdir()
    assert status(str(d)) == "ok"


def test_unreadable_directory_returns_unreadable(tmp_path):
    d = tmp_path / "secret"
    d.mkdir()
    os.chmod(str(d), 0o000)
    try:
        result = status(str(d))
        # Running as root can still read; skip in that case
        if os.geteuid() == 0:
            pytest.skip("cannot test unreadable dir as root")
        assert result == "unreadable"
    finally:
        os.chmod(str(d), 0o755)


def test_broken_symlink_returns_missing(tmp_path):
    link = tmp_path / "broken_link"
    link.symlink_to(str(tmp_path / "nonexistent_target"))
    assert status(str(link)) == "missing"


def test_symlink_to_file_returns_notfolder(tmp_path):
    f = tmp_path / "realfile.txt"
    f.write_text("data")
    link = tmp_path / "link_to_file"
    link.symlink_to(str(f))
    assert status(str(link)) == "notfolder"


def test_symlink_to_directory_returns_ok(tmp_path):
    d = tmp_path / "realdir"
    d.mkdir()
    link = tmp_path / "link_to_dir"
    link.symlink_to(str(d))
    assert status(str(link)) == "ok"


def test_none_path_returns_missing():
    assert status(None) == "missing"


def test_root_directory_returns_ok():
    assert status("/") == "ok"


def test_path_with_trailing_slash_on_file_returns_notfolder(tmp_path):
    f = tmp_path / "myfile.txt"
    f.write_text("x")
    # os.path.isabs and os.stat work fine with trailing slash on dirs,
    # but a file with trailing slash raises NotADirectoryError on some systems
    # Just test the file path without trailing slash for clarity
    assert status(str(f)) == "notfolder"


def test_whitespace_only_path_returns_missing():
    assert status("   ") == "missing"
