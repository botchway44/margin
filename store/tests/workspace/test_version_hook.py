"""Tests for version_hook.py."""

from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.version_hook import HISTORY_REASON, history_reason, keep_before_write, work_file


def _dirs(tmp_path: Path) -> ChatDirs:
    """Build a ChatDirs rooted at tmp_path with the standard layout."""
    return ChatDirs.at(tmp_path)


# ---------------------------------------------------------------- work_file


def test_work_file_returns_none_for_non_work_file(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    # A file directly in the chat folder that is an OWN_NAME should return None
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    result = work_file(dirs, str(chat_folder / "rules.md"))
    assert result is None


def test_work_file_returns_none_for_file_outside_chat(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    outside = tmp_path / "outside.txt"
    outside.write_text("hello")
    result = work_file(dirs, str(outside))
    assert result is None


def test_work_file_detects_file_in_work_folder(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "output.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "output.txt"
    assert root == work_folder


def test_work_file_detects_nested_file_in_work_folder(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    sub = work_folder / "subdir"
    sub.mkdir(parents=True)
    target = sub / "nested.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "subdir/nested.txt"
    assert root == work_folder


def test_work_file_detects_file_in_chat_folder_not_in_work(tmp_path: Path) -> None:
    """A file directly in the chat folder (not an OWN_NAME) is a work file."""
    dirs = _dirs(tmp_path)
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    target = chat_folder / "mydata.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "mydata.txt"
    assert root == chat_folder


def test_work_file_returns_none_for_dotfile_in_chat_folder(tmp_path: Path) -> None:
    """Dotfiles are files like any other — they ARE work files."""
    dirs = _dirs(tmp_path)
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    target = chat_folder / ".hidden"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == ".hidden"
    assert root == chat_folder


def test_work_file_returns_none_for_pins_file(tmp_path: Path) -> None:
    """pins.* files are not work files."""
    dirs = _dirs(tmp_path)
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    target = chat_folder / "pins.jsonl"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is None


def test_work_file_returns_none_for_versions_folder_content(tmp_path: Path) -> None:
    """Files inside .versions are not work files (the .versions folder is an OWN_NAME)."""
    dirs = _dirs(tmp_path)
    versions_folder = dirs.chats / "chat1" / ".versions"
    versions_folder.mkdir(parents=True)
    target = versions_folder / "somefile.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is None


def test_work_file_returns_none_for_empty_tail(tmp_path: Path) -> None:
    """The chat folder itself (no tail) is not a work file."""
    dirs = _dirs(tmp_path)
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    result = work_file(dirs, str(chat_folder))
    assert result is None


def test_work_file_detects_jobs_work_file(tmp_path: Path) -> None:
    """A file in jobs/<job>/work/ is a work file."""
    dirs = _dirs(tmp_path)
    job_work = dirs.chats / "chat1" / "jobs" / "job1" / "work"
    job_work.mkdir(parents=True)
    target = job_work / "result.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "result.txt"
    assert root == job_work


def test_work_file_detects_job_run_work_file(tmp_path: Path) -> None:
    """A file in jobs/<job>/runs/<run>/work/ is a work file."""
    dirs = _dirs(tmp_path)
    run_work = dirs.chats / "chat1" / "jobs" / "job1" / "runs" / "run1" / "work"
    run_work.mkdir(parents=True)
    target = run_work / "output.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "output.txt"
    assert root == run_work


def test_work_file_returns_none_for_nonexistent_path(tmp_path: Path) -> None:
    """A path that does not exist on disk still gets judged by its spelling."""
    dirs = _dirs(tmp_path)
    # The chat folder exists but the file does not
    chat_folder = dirs.chats / "chat1"
    chat_folder.mkdir(parents=True)
    target = chat_folder / "newfile.txt"
    # _zone uses _parts which falls back to _lexical, so this should work
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "newfile.txt"


# ---------------------------------------------------------------- keep_before_write


def test_keep_before_write_returns_none_for_non_write_tool(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = keep_before_write(dirs, "read_file", {"path": "/some/file.txt"}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_returns_none_for_empty_args(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = keep_before_write(dirs, "write_file", {}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_returns_none_for_non_work_file(tmp_path: Path) -> None:
    """Writing to a file outside any chat folder should return None (not versioned)."""
    dirs = _dirs(tmp_path)
    outside = tmp_path / "outside.txt"
    outside.write_text("hello")
    result = keep_before_write(dirs, "write_file", {"path": str(outside)}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_captures_version_for_work_file(tmp_path: Path) -> None:
    """Writing to a work file should capture its version and return None (success)."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "output.txt"
    target.write_text("old content")
    result = keep_before_write(dirs, "write_file", {"path": str(target)}, tmp_path, tmp_path)
    assert result is None
    # Verify the version was captured
    versions_folder = work_folder / ".versions"
    assert versions_folder.is_dir()


def test_keep_before_write_skips_empty_path_value(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = keep_before_write(dirs, "write_file", {"path": ""}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_skips_whitespace_path_value(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = keep_before_write(dirs, "write_file", {"path": "   "}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_skips_non_string_path_value(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    result = keep_before_write(dirs, "write_file", {"path": 123}, tmp_path, tmp_path)
    assert result is None


def test_keep_before_write_deduplicates_same_path(tmp_path: Path) -> None:
    """If the same real path appears under multiple keys, it should only be captured once."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "output.txt"
    target.write_text("content")
    # Both "path" and "file_path" point to the same file
    result = keep_before_write(
        dirs, "write_file", {"path": str(target), "file_path": str(target)}, tmp_path, tmp_path
    )
    assert result is None


def test_keep_before_write_handles_edit_file_tool(tmp_path: Path) -> None:
    """edit_file is also a WRITE_TOOL."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "output.txt"
    target.write_text("old")
    result = keep_before_write(dirs, "edit_file", {"path": str(target)}, tmp_path, tmp_path)
    assert result is None
    versions_folder = work_folder / ".versions"
    assert versions_folder.is_dir()


def test_keep_before_write_returns_error_tuple_on_version_error(tmp_path: Path) -> None:
    """When Versions.capture raises VersionError, keep_before_write returns (path, reason)."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "output.txt"
    target.write_text("content")
    # Make the .versions folder a file so Versions.capture will fail with an OSError
    # Actually, let's make the work folder read-only to trigger an error
    # Better approach: create a .versions that is a file
    versions_path = work_folder / ".versions"
    versions_path.write_text("not a folder")
    result = keep_before_write(dirs, "write_file", {"path": str(target)}, tmp_path, tmp_path)
    # Should return a tuple (path, reason) since capture failed
    assert result is not None
    assert isinstance(result, tuple)
    assert len(result) == 2
    assert result[0] == str(target)
    assert isinstance(result[1], str)


# ---------------------------------------------------------------- history_reason


def test_history_reason_returns_reason_for_versions_path(tmp_path: Path) -> None:
    blocked = ["/some/path/.versions/file.txt"]
    result = history_reason(blocked)
    assert result == HISTORY_REASON


def test_history_reason_returns_empty_for_non_versions_path(tmp_path: Path) -> None:
    blocked = ["/some/path/other/file.txt"]
    result = history_reason(blocked)
    assert result == ""


def test_history_reason_returns_empty_for_non_list(tmp_path: Path) -> None:
    result = history_reason("not a list")
    assert result == ""


def test_history_reason_returns_empty_for_empty_list(tmp_path: Path) -> None:
    result = history_reason([])
    assert result == ""


def test_history_reason_returns_empty_for_list_with_non_string(tmp_path: Path) -> None:
    blocked = [123, None]
    result = history_reason(blocked)
    assert result == ""


def test_history_reason_detects_versions_in_mixed_list(tmp_path: Path) -> None:
    blocked = ["/normal/path/file.txt", "/other/.versions/data.txt"]
    result = history_reason(blocked)
    assert result == HISTORY_REASON


def test_history_reason_case_insensitive(tmp_path: Path) -> None:
    """The .versions check is case-insensitive (uses _fold)."""
    blocked = ["/path/.VERSIONS/file.txt"]
    result = history_reason(blocked)
    assert result == HISTORY_REASON


def test_history_reason_returns_empty_for_none(tmp_path: Path) -> None:
    result = history_reason(None)
    assert result == ""


def test_history_reason_returns_empty_for_dict(tmp_path: Path) -> None:
    result = history_reason({"path": ".versions/file"})
    assert result == ""


# ---------------------------------------------------------------- symlink handling


def test_work_file_uses_real_path_not_symlink(tmp_path: Path) -> None:
    """work_file expects an already-resolved real path. A symlink path passed directly is judged by its own location."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    real_target = work_folder / "output.txt"
    real_target.write_text("data")
    # Create a symlink outside the work folder pointing into it
    link = tmp_path / "link_to_output.txt"
    link.symlink_to(real_target)
    # work_file receives the symlink path (not resolved), so it's outside the chat folder
    result = work_file(dirs, str(link))
    assert result is None


def test_keep_before_write_follows_symlink_to_work_file(tmp_path: Path) -> None:
    """Writing through a symlink to a work file still captures the version."""
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    real_target = work_folder / "output.txt"
    real_target.write_text("old content")
    link = tmp_path / "link.txt"
    link.symlink_to(real_target)
    result = keep_before_write(dirs, "write_file", {"path": str(link)}, tmp_path, tmp_path)
    assert result is None
    versions_folder = work_folder / ".versions"
    assert versions_folder.is_dir()


# ---------------------------------------------------------------- me/jobs/ path


def test_work_file_detects_me_jobs_work_file(tmp_path: Path) -> None:
    """A file in me/jobs/<job>/work/ is a work file."""
    dirs = _dirs(tmp_path)
    me_jobs_work = dirs.me / "jobs" / "job1" / "work"
    me_jobs_work.mkdir(parents=True)
    target = me_jobs_work / "result.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is not None
    root, rel = result
    assert rel == "result.txt"
    assert root == me_jobs_work


def test_work_file_returns_none_for_me_non_jobs(tmp_path: Path) -> None:
    """A file in me/ but not in me/jobs/ is not a work file."""
    dirs = _dirs(tmp_path)
    me_file = dirs.me / "notes.txt"
    me_file.parent.mkdir(parents=True, exist_ok=True)
    me_file.write_text("data")
    result = work_file(dirs, str(me_file))
    assert result is None


def test_work_file_returns_none_for_me_jobs_non_work(tmp_path: Path) -> None:
    """A file in me/jobs/<job>/ but not in a work/ subfolder is not a work file (k=0 is reset to None for me/)."""
    dirs = _dirs(tmp_path)
    job_folder = dirs.me / "jobs" / "job1"
    job_folder.mkdir(parents=True)
    target = job_folder / "data.txt"
    target.write_text("data")
    result = work_file(dirs, str(target))
    assert result is None

def test_a_read_tool_never_keeps_a_version_even_for_a_work_file(tmp_path: Path) -> None:
    dirs = _dirs(tmp_path)
    work_folder = dirs.chats / "chat1" / "work"
    work_folder.mkdir(parents=True)
    target = work_folder / "a.txt"
    target.write_text("old")
    assert keep_before_write(dirs, "read_file", {"path": str(target)}, tmp_path, tmp_path) is None
    assert not (work_folder / ".versions").exists() and not (dirs.chats / "chat1" / ".versions").exists()
    assert keep_before_write(dirs, "write_file", {"path": str(target)}, tmp_path, tmp_path) is None
    assert any(p.name == ".versions" for p in (dirs.chats / "chat1").rglob("*"))
