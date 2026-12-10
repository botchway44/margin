"""Tests for memory_scopes.py."""

import json
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.memory_scopes import (
    NONE,
    Placement,
    inside,
    job_notes,
    job_origin,
    placement,
    workspace_names,
)


# ── helpers ──────────────────────────────────────────────────────────────────


def _dirs(tmp_path: Path) -> ChatDirs:
    """Build a ChatDirs rooted at tmp_path with the standard layout."""
    return ChatDirs.at(tmp_path)


def _bind_ws(dirs: ChatDirs, mapping: dict[str, str | None]) -> None:
    """Bind a workspace lookup so workspace_of() returns the right ws for each conv."""
    dirs.bind_workspaces(lambda conv: mapping.get(conv))


def _write_workspace_json(ws_dir: Path, project: bool = False) -> None:
    ws_dir.mkdir(parents=True, exist_ok=True)
    record = {"id": ws_dir.name, "name": ws_dir.name, "project": project, "created": 1}
    (ws_dir / "workspace.json").write_text(json.dumps(record), encoding="utf-8")


def _write_folders_json(ws_dir: Path, labels: list[str]) -> None:
    ws_dir.mkdir(parents=True, exist_ok=True)
    folders = [{"path": f"/fake/{label}", "label": label, "added": 1} for label in labels]
    (ws_dir / "folders.json").write_text(json.dumps({"folders": folders}), encoding="utf-8")


# ── Placement / NONE ─────────────────────────────────────────────────────────


def test_none_is_a_constant_placement() -> None:
    assert NONE.ws is None
    assert NONE.directory is None
    assert NONE.project is False
    assert NONE.labels == ()


# ── placement() ──────────────────────────────────────────────────────────────


def test_placement_returns_none_when_conv_is_none(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = placement(dirs, None)
    assert result == NONE


def test_placement_returns_none_for_bad_chat_id(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # A conv id with path separators triggers BadChatId
    result = placement(dirs, "../bad")
    assert result == NONE


def test_placement_returns_none_when_workspace_of_returns_none(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # No binding → workspace_of returns None
    result = placement(dirs, "conv1")
    assert result == NONE


def test_placement_returns_none_when_bound_to_none(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": None})
    result = placement(dirs, "conv1")
    assert result == NONE


def test_placement_returns_none_when_workspace_record_missing(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    # workspace.json does not exist → read() returns None
    result = placement(dirs, "conv1")
    assert result == NONE


def test_placement_returns_placement_for_project_workspace(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    ws_dir = dirs.workspace("ws1")
    _write_workspace_json(ws_dir, project=True)
    result = placement(dirs, "conv1")
    assert result.ws == "ws1"
    assert result.directory == ws_dir
    assert result.project is True
    assert result.labels == ()


def test_placement_returns_placement_for_non_project_workspace(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    ws_dir = dirs.workspace("ws1")
    _write_workspace_json(ws_dir, project=False)
    result = placement(dirs, "conv1")
    assert result.ws == "ws1"
    assert result.project is False


def test_placement_includes_valid_labels(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    ws_dir = dirs.workspace("ws1")
    _write_workspace_json(ws_dir, project=False)
    _write_folders_json(ws_dir, ["my-folder", "another_one"])
    result = placement(dirs, "conv1")
    assert result.labels == ("my-folder", "another_one")
    # Having labels makes project True even when record.project is False
    assert result.project is True


def test_placement_filters_bad_labels(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    ws_dir = dirs.workspace("ws1")
    _write_workspace_json(ws_dir, project=False)
    # Labels with ".." or starting with special chars are filtered
    _write_folders_json(ws_dir, ["good", "../bad", "also-good"])
    result = placement(dirs, "conv1")
    assert result.labels == ("good", "also-good")


def test_placement_filters_label_with_dotdot(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    _bind_ws(dirs, {"conv1": "ws1"})
    ws_dir = dirs.workspace("ws1")
    _write_workspace_json(ws_dir, project=False)
    _write_folders_json(ws_dir, ["has..dots"])
    result = placement(dirs, "conv1")
    # "has..dots" contains ".." so it is filtered
    assert result.labels == ()


# ── inside() ─────────────────────────────────────────────────────────────────


def test_inside_returns_true_for_plain_file_inside_folder(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    file = folder / "notes.md"
    file.write_text("hello")
    assert inside(file, folder) is True


def test_inside_returns_false_for_file_outside_folder(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    other = tmp_path / "other"
    other.mkdir()
    file = other / "notes.md"
    file.write_text("hello")
    assert inside(file, folder) is False


def test_inside_returns_false_for_symlink(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    real = tmp_path / "real.md"
    real.write_text("hello")
    link = folder / "link.md"
    link.symlink_to(real)
    assert inside(link, folder) is False


def test_inside_returns_false_for_nonexistent_file(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    missing = folder / "nope.md"
    assert inside(missing, folder) is False


def test_inside_returns_false_for_directory(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    sub = folder / "sub"
    sub.mkdir()
    assert inside(sub, folder) is False


def test_inside_returns_false_when_folder_does_not_exist(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    file = folder / "notes.md"
    file.write_text("hello")
    missing_folder = tmp_path / "missing"
    assert inside(file, missing_folder) is False


# ── workspace_names() ────────────────────────────────────────────────────────


def test_workspace_names_for_empty_labels() -> None:
    place = Placement("ws1", Path("/fake"), True, ())
    assert workspace_names(place) == ["rules.md", "progress.md", "notes.md"]


def test_workspace_names_with_labels() -> None:
    place = Placement("ws1", Path("/fake"), True, ("alpha", "beta"))
    expected = ["rules.md", "progress.md", "notes.md", "notes/alpha.md", "notes/beta.md"]
    assert workspace_names(place) == expected


def test_workspace_names_with_single_label() -> None:
    place = Placement("ws1", Path("/fake"), True, ("only",))
    expected = ["rules.md", "progress.md", "notes.md", "notes/only.md"]
    assert workspace_names(place) == expected


# ── job_origin() ─────────────────────────────────────────────────────────────


def test_job_origin_from_chats_folder(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # chats/<chat>/jobs/<job>
    job_folder = dirs.chats / "conv1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    chat, ws = job_origin(dirs, job_folder)
    assert chat == "conv1"
    # workspace_of returns None since no binding
    assert ws is None


def test_job_origin_from_workspace_chats(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # workspaces/<ws>/chats/<chat>/jobs/<job>
    ws_dir = dirs.workspaces / "ws1"
    job_folder = ws_dir / "chats" / "conv1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    chat, ws = job_origin(dirs, job_folder)
    assert chat == "conv1"
    assert ws == "ws1"


def test_job_origin_from_workspace_jobs(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # workspaces/<ws>/jobs/<job>
    job_folder = dirs.workspaces / "ws1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    chat, ws = job_origin(dirs, job_folder)
    assert chat is None
    assert ws == "ws1"


def test_job_origin_from_me_jobs(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # me/jobs/<job>
    job_folder = dirs.me / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    chat, ws = job_origin(dirs, job_folder)
    assert chat is None
    assert ws is None


def test_job_origin_returns_none_none_for_unknown_location(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # A folder that doesn't match any known pattern
    job_folder = tmp_path / "random" / "place" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    chat, ws = job_origin(dirs, job_folder)
    assert chat is None
    assert ws is None


# ── job_notes() ──────────────────────────────────────────────────────────────


def test_job_notes_returns_empty_for_missing_job(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = job_notes(dirs, "nonexistent")
    assert result == []


def test_job_notes_for_job_in_chats_folder(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # Create the job folder under chats/<chat>/jobs/<job>
    job_folder = dirs.chats / "conv1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    # parent is conv1, ws is None (no binding), so sources = [("parent", chat_dir), ("job", job_folder)]
    # Each source contributes rules.md and progress.md
    labels = [label for label, _ in result]
    assert labels == ["parent", "parent", "job", "job"]
    # Verify the paths end correctly
    for _, path in result:
        assert path.name in ("rules.md", "progress.md")


def test_job_notes_for_job_in_workspace_chats(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # Create workspace with a valid workspace.json
    ws_dir = dirs.workspaces / "ws1"
    _write_workspace_json(ws_dir, project=True)
    # Create job under workspaces/ws1/chats/conv1/jobs/job1
    job_folder = ws_dir / "chats" / "conv1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    # ws=ws1 (exists, not "me"), parent=conv1, job=job_folder
    # sources: workspace, parent, job → 6 entries
    labels = [label for label, _ in result]
    assert labels == ["workspace", "workspace", "parent", "parent", "job", "job"]


def test_job_notes_for_job_in_workspace_jobs(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    ws_dir = dirs.workspaces / "ws1"
    _write_workspace_json(ws_dir, project=True)
    # Create job under workspaces/ws1/jobs/job1
    job_folder = ws_dir / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    # ws=ws1, parent=None, job=job_folder
    # sources: workspace, job → 4 entries
    labels = [label for label, _ in result]
    assert labels == ["workspace", "workspace", "job", "job"]


def test_job_notes_for_job_in_me_jobs(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # Create job under me/jobs/job1
    job_folder = dirs.me / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    # ws=None, parent=None, job=job_folder
    # sources: job → 2 entries
    labels = [label for label, _ in result]
    assert labels == ["job", "job"]


def test_job_notes_skips_workspace_when_ws_is_me(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # Create job under me/jobs/job1 — ws is None so no workspace source
    job_folder = dirs.me / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    labels = [label for label, _ in result]
    assert "workspace" not in labels


def test_job_notes_skips_workspace_when_ws_does_not_exist(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # Create job under workspaces/ws1/jobs/job1 but ws1 has no workspace.json
    job_folder = dirs.workspaces / "ws1" / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    result = job_notes(dirs, "job1")
    # ws=ws1 but exists() returns False (no workspace.json), so no workspace source
    labels = [label for label, _ in result]
    assert labels == ["job", "job"]

def test_inside_refuses_a_link_even_when_it_points_at_a_file_inside_the_folder(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    (folder / "real.md").write_text("hello")
    (folder / "link.md").symlink_to(folder / "real.md")
    assert inside(folder / "link.md", folder) is False and inside(folder / "real.md", folder) is True


def test_inside_refuses_a_file_in_a_sibling_folder_whose_name_starts_the_same(tmp_path: Path) -> None:
    folder = tmp_path / "notes"
    sibling = tmp_path / "notes-other"
    folder.mkdir()
    sibling.mkdir()
    (sibling / "a.md").write_text("hello")
    assert inside(sibling / "a.md", folder) is False
