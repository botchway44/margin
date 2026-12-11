"""More tests for guardscope.py: edge cases and behaviours not covered by existing tests."""

from __future__ import annotations

import json
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.guardscope import aliases, allowed_private, attached_always, straight


def test_straight_with_nonexistent_path(tmp_path: Path) -> None:
    """A path that does not exist yet is still straight if it would be under data_dir."""
    data = tmp_path / "data"
    data.mkdir()
    assert straight(data / "new-folder" / "file.txt", data)


def test_straight_with_empty_data_dir(tmp_path: Path) -> None:
    """An empty data_dir still works."""
    data = tmp_path / "data"
    data.mkdir()
    assert straight(data / "anything", data)


def test_straight_with_path_outside_data_dir(tmp_path: Path) -> None:
    """A path outside data_dir is not straight."""
    data = tmp_path / "data"
    data.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    assert not straight(outside / "file.txt", data)


def test_allowed_private_with_no_workspace(tmp_path: Path) -> None:
    """A chat with no workspace gets me/ and its own folder."""
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(lambda conv: None)
    result = allowed_private(dirs, "c1", tmp_path)
    assert tmp_path / "me" in result
    assert tmp_path / "chats" / "c1" in result
    assert len(result) == 2


def test_allowed_private_with_workspace(tmp_path: Path) -> None:
    """A chat with a workspace gets me/, its folder, and workspace notes."""
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(lambda conv: "alpha")
    (tmp_path / "chats" / "c1").mkdir(parents=True)
    result = allowed_private(dirs, "c1", tmp_path)
    assert tmp_path / "me" in result
    assert tmp_path / "chats" / "c1" in result
    assert tmp_path / "workspaces" / "alpha" / "notes.md" in result
    assert len(result) >= 3


def test_allowed_private_with_extra_for_unplaced(tmp_path: Path) -> None:
    """An unplaced chat gets extra folders if they are straight."""
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(lambda conv: None)
    extra = [tmp_path / "extra1", tmp_path / "extra2"]
    result = allowed_private(dirs, "c1", tmp_path, extra)
    assert tmp_path / "me" in result
    assert tmp_path / "chats" / "c1" in result
    assert tmp_path / "extra1" in result
    assert tmp_path / "extra2" in result


def test_allowed_private_filters_non_straight_extra(tmp_path: Path) -> None:
    """Extra folders that are not straight are filtered out."""
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(lambda conv: None)
    (tmp_path / "link").symlink_to(tmp_path / "me")
    extra = [tmp_path / "link", tmp_path / "extra1"]
    result = allowed_private(dirs, "c1", tmp_path, extra)
    assert tmp_path / "me" in result
    assert tmp_path / "chats" / "c1" in result
    assert tmp_path / "extra1" in result
    assert tmp_path / "link" not in result


def test_attached_always_with_no_workspace(tmp_path: Path) -> None:
    """A chat with no workspace gets no attached folders."""
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(lambda conv: None)
    result = attached_always(dirs, "c1", tmp_path)
    assert result == []


def test_attached_always_with_workspace(tmp_path: Path) -> None:
    """A chat with a workspace gets its always-allow folders."""
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    dirs = ChatDirs.at(data_dir)
    dirs.bind_workspaces(lambda conv: "alpha")
    ws_dir = data_dir / "workspaces" / "alpha"
    ws_dir.mkdir(parents=True)
    proj_dir = tmp_path / "proj"
    proj_dir.mkdir()
    folders = [{"path": str(proj_dir), "label": "proj", "added": 1, "access": "always"}]
    (ws_dir / "folders.json").write_text(json.dumps({"version": 1, "folders": folders}))
    result = attached_always(dirs, "c1", data_dir)
    assert proj_dir.resolve() in result


def test_attached_always_filters_bad_folders(tmp_path: Path) -> None:
    """Folders that are /, the data folder, or gone are filtered out."""
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    dirs = ChatDirs.at(data_dir)
    dirs.bind_workspaces(lambda conv: "alpha")
    ws_dir = data_dir / "workspaces" / "alpha"
    ws_dir.mkdir(parents=True)
    good_dir = tmp_path / "good"
    good_dir.mkdir()
    folders = [
        {"path": "/", "label": "root", "added": 1, "access": "always"},
        {"path": str(data_dir), "label": "data", "added": 1, "access": "always"},
        {"path": str(tmp_path / "gone"), "label": "gone", "added": 1, "access": "always"},
        {"path": str(good_dir), "label": "good", "added": 1, "access": "always"},
    ]
    (ws_dir / "folders.json").write_text(json.dumps({"version": 1, "folders": folders}))
    result = attached_always(dirs, "c1", data_dir)
    assert good_dir.resolve() in result
    assert len(result) == 1


def test_aliases_with_data_dir_named_margin(tmp_path: Path) -> None:
    """When data_dir is .margin, the alias is .llama-ui-lab."""
    result = aliases(tmp_path / ".margin")
    assert result == [tmp_path / ".llama-ui-lab"]


def test_aliases_with_data_dir_named_llama_ui_lab(tmp_path: Path) -> None:
    """When data_dir is .llama-ui-lab, the alias is .margin."""
    result = aliases(tmp_path / ".llama-ui-lab")
    assert result == [tmp_path / ".margin"]


def test_aliases_with_other_data_dir(tmp_path: Path) -> None:
    """When data_dir is neither, both aliases are returned."""
    result = aliases(tmp_path / "elsewhere")
    assert result == [tmp_path / ".margin", tmp_path / ".llama-ui-lab"]