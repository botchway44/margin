"""Tests for job_names.py."""

from pathlib import Path

import pytest

from chatstore.job_names import destination, existing_names, free_name


def test_free_name_unchanged() -> None:
    """Free name is returned unchanged when not in taken."""
    assert free_name({"a", "b"}, "c") == "c"


def test_free_name_one_clash() -> None:
    """One clash gives -2."""
    assert free_name({"a"}, "a") == "a-2"


def test_free_name_clash_with_2() -> None:
    """Clash with -2 gives -3."""
    assert free_name({"a", "a-2"}, "a") == "a-3"


@pytest.mark.parametrize("bad", ["", "a/b", "..", "a" * 81, "a b"])
def test_bad_names_raise(bad: str) -> None:
    """Bad names raise ValueError."""
    with pytest.raises(ValueError, match="bad job name"):
        free_name(set(), bad)


def test_existing_names_missing_folder(tmp_path: Path) -> None:
    """existing_names of a missing folder returns empty set."""
    assert existing_names(tmp_path / "nope") == set()


def test_existing_names_file(tmp_path: Path) -> None:
    """existing_names of a file returns empty set."""
    f = tmp_path / "file.txt"
    f.write_text("x")
    assert existing_names(f) == set()


def test_existing_names_folder_with_2_entries(tmp_path: Path) -> None:
    """existing_names of a folder with 2 entries returns their names."""
    d = tmp_path / "dir"
    d.mkdir()
    (d / "a").write_text("x")
    (d / "b").mkdir()
    assert existing_names(d) == {"a", "b"}


def test_destination_does_not_create_folder(tmp_path: Path) -> None:
    """destination does not create the folder."""
    d = tmp_path / "parent"
    d.mkdir()
    result = destination(d, "job")
    assert result == d / "job"
    assert not result.exists()


def test_destination_avoids_existing_folder(tmp_path: Path) -> None:
    """destination avoids an existing folder."""
    d = tmp_path / "parent"
    d.mkdir()
    (d / "job").mkdir()
    result = destination(d, "job")
    assert result == d / "job-2"