from pathlib import Path
from chatstore.transfer import find_folders


def test_find_folders_absolute_path(tmp_path):
    d = tmp_path / "mydir"
    d.mkdir()
    result = find_folders(str(d))
    assert result == [str(d.resolve())]


def test_find_folders_absolute_path_nonexistent(tmp_path):
    d = tmp_path / "no_such_dir"
    result = find_folders(str(d))
    assert result == []


def test_find_folders_empty_string():
    assert find_folders("") == []


def test_find_folders_whitespace_only():
    assert find_folders("   ") == []


def test_find_folders_relative_name(tmp_path):
    (tmp_path / "projects" / "my-project").mkdir(parents=True)
    result = find_folders("my-project", home=tmp_path)
    assert len(result) == 1
    assert result[0] == str((tmp_path / "projects" / "my-project").resolve())


def test_find_folders_dotdot_returns_empty(tmp_path):
    result = find_folders("foo/../bar", home=tmp_path)
    assert result == []
