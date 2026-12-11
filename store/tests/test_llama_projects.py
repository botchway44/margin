"""Which project folders the llama-server profile allows writes in: only those the store already knows at start (Opus review of #499, round 2).

The profile is fixed when the server starts, so the folders come from files the store keeps: the open folder and the recent ones (`workspace.json`), the
folders attached to a workspace, "always allow" included (`workspaces/<ws>/folders.json`), and `MARGIN_WRITABLE_DIRS` (colon separated).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from chatstore.llama_profile import main
from chatstore.llama_projects import project_folders


def build(tmp: Path) -> tuple[Path, Path, Path]:
    root = tmp.resolve()
    data, home = root / "data", root / "home"
    (data / "workspaces" / "w1").mkdir(parents=True)
    (data / "workspaces" / "w2").mkdir(parents=True)
    home.mkdir()
    return root, data, home


def write_state(data: Path, opened: Path | None, recent: list[Path], attached: dict[str, list[Path]]) -> None:
    (data / "workspace.json").write_text(json.dumps({"path": str(opened) if opened else None, "recent": [str(r) for r in recent]}))
    for ws, folders in attached.items():
        (data / "workspaces" / ws / "folders.json").write_text(json.dumps({"version": 1, "folders": [{"path": str(f), "label": f.name, "added": 1, "access": "ask"} for f in folders]}))


def test_the_open_folder_the_recent_ones_and_every_attached_folder_are_found(tmp_path: Path) -> None:
    root, data, home = build(tmp_path)
    folders = [root / "a", root / "b", root / "c", root / "d"]
    for f in folders:
        f.mkdir()
    write_state(data, folders[0], [folders[1]], {"w1": [folders[2]], "w2": [folders[3]]})
    assert set(project_folders(data, home)) == set(folders)


def test_a_folder_that_is_gone_is_left_out(tmp_path: Path) -> None:
    root, data, home = build(tmp_path)
    (root / "a").mkdir()
    write_state(data, root / "a", [root / "gone"], {"w1": [root / "also-gone"]})
    assert project_folders(data, home) == [root / "a"]


def test_home_a_folder_holding_home_root_and_the_data_folder_are_never_allowed(tmp_path: Path) -> None:
    root, data, home = build(tmp_path)
    (data / "inside").mkdir()
    write_state(data, home, [root, Path("/"), data, data / "inside"], {"w1": [home.parent]})
    assert project_folders(data, home) == []


def test_a_link_is_followed_to_where_it_really_is(tmp_path: Path) -> None:
    root, data, home = build(tmp_path)
    (root / "real").mkdir()
    (root / "link").symlink_to(root / "real")
    write_state(data, root / "link", [], {})
    assert project_folders(data, home) == [root / "real"]


def test_damaged_files_give_nothing_and_no_error(tmp_path: Path) -> None:
    _root, data, home = build(tmp_path)
    (data / "workspace.json").write_text("{not json")
    (data / "workspaces" / "w1" / "folders.json").write_text('{"folders": [1, {"path": 5}]}')
    assert project_folders(data, home) == []
    assert project_folders(tmp_path / "no-such-data-folder", home) == []


def test_the_named_folders_in_the_environment_are_added(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, data, home = build(tmp_path)
    (root / "x").mkdir()
    (root / "y").mkdir()
    monkeypatch.setenv("MARGIN_WRITABLE_DIRS", f"{root / 'x'}:{root / 'y'}:{root / 'missing'}:relative/path")
    assert set(project_folders(data, home)) == {root / "x", root / "y"}


def test_main_allows_writes_in_those_folders_and_in_the_allow_dir_arguments_only(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    root, data, home = build(tmp_path)
    (root / "proj").mkdir()
    (root / "slots").mkdir()
    write_state(data, root / "proj", [], {})
    argv = ["--print", "--data-dir", str(data), "--home", str(home), "--allow-dir", str(root / "slots")]
    assert main(argv) == 0
    text = capsys.readouterr().out
    for folder in (root / "proj", root / "slots"):
        assert f'(allow file-write* (subpath "{folder}"))' in text.splitlines(), folder
    assert f'(allow file-write* (subpath "{home}"))' not in text.splitlines()


def test_main_ignores_an_allow_dir_that_is_home(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    _root, data, home = build(tmp_path)
    assert main(["--print", "--data-dir", str(data), "--home", str(home), "--allow-dir", str(home)]) == 0
    assert f'(allow file-write* (subpath "{home}"))' not in capsys.readouterr().out.splitlines()


def test_the_environment_variable_is_not_leaked_between_tests() -> None:
    assert "MARGIN_WRITABLE_DIRS" not in os.environ
