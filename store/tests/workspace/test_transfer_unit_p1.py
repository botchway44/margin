from pathlib import Path
import pytest
from chatstore.transfer import TransferError, _inside


def test_inside_path_is_child_of_root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    child = root / "sub" / "file.txt"
    assert _inside(child, root) is True


def test_inside_path_equals_root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    assert _inside(root, root) is True


def test_inside_path_outside_root(tmp_path):
    root = tmp_path / "root"
    root.mkdir()
    outside = tmp_path / "other" / "file.txt"
    assert _inside(outside, root) is False


def test_inside_deeply_nested_child(tmp_path):
    root = tmp_path / "base"
    root.mkdir()
    deep = root / "a" / "b" / "c" / "d.txt"
    assert _inside(deep, root) is True


def test_transfer_error_is_value_error():
    err = TransferError("some message")
    assert isinstance(err, ValueError)
    assert str(err) == "some message"


def test_transfer_error_bad_input():
    with pytest.raises(TransferError, match="boom"):
        raise TransferError("boom")
