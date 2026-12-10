from pathlib import Path
import pytest
from chatstore.workspaces import inside


def test_darwin_uppercase_subpath_is_inside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """On darwin, an uppercase path under root should be considered inside."""
    monkeypatch.setattr("chatstore.workspaces.sys.platform", "darwin")
    root = tmp_path / "data"
    root.mkdir()
    upper_path = str(root).upper() + "/sub/file"
    assert inside(upper_path, root) is True


def test_darwin_root_different_case_is_inside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """On darwin, the root itself in different case should be considered inside."""
    monkeypatch.setattr("chatstore.workspaces.sys.platform", "darwin")
    root = tmp_path / "data"
    root.mkdir()
    upper_root = str(root).upper()
    assert inside(upper_root, root) is True


def test_darwin_sibling_folder_different_case_is_not_inside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """On darwin, a sibling folder named like root + 'x' in different case should NOT be inside."""
    monkeypatch.setattr("chatstore.workspaces.sys.platform", "darwin")
    root = tmp_path / "data"
    root.mkdir()
    sibling = tmp_path / "DATAx"
    sibling.mkdir()
    sibling_path = str(sibling) + "/file"
    assert inside(sibling_path, root) is False


def test_linux_uppercase_path_is_not_inside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """On linux, an uppercase path should NOT be considered inside (exact case required)."""
    monkeypatch.setattr("chatstore.workspaces.sys.platform", "linux")
    root = tmp_path / "data"
    root.mkdir()
    upper_path = str(root).upper() + "/sub/file"
    assert inside(upper_path, root) is False


def test_darwin_unrelated_path_is_not_inside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """On darwin, an unrelated path should NOT be inside."""
    monkeypatch.setattr("chatstore.workspaces.sys.platform", "darwin")
    root = tmp_path / "data"
    root.mkdir()
    unrelated = tmp_path / "other"
    unrelated.mkdir()
    unrelated_path = str(unrelated) + "/file"
    assert inside(unrelated_path, root) is False


def test_empty_string_is_not_inside(tmp_path: Path) -> None:
    """An empty string should NOT be inside."""
    root = tmp_path / "data"
    root.mkdir()
    assert inside("", root) is False