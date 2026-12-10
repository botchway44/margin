import os
import pytest
from pathlib import Path
from chatstore.files_page import files, _checked
from chatstore.chatdirs import ChatDirs
from chatstore.memory_files import BadRequest, NotFound


@pytest.fixture
def dirs(tmp_path):
    return ChatDirs(tmp_path, "me", tmp_path / "index")


def test_files_returns_empty_for_nonexistent_chat(dirs):
    result = files(dirs, "nonexistent-chat")
    assert result == {"files": [], "more": False}


def test_files_finds_regular_file_in_chat_folder(tmp_path, dirs):
    chat_dir = dirs.chat("my-chat")
    chat_dir.mkdir(parents=True)
    (chat_dir / "hello.txt").write_text("hello world")
    result = files(dirs, "my-chat")
    assert result["more"] is False
    paths = [row["path"] for row in result["files"]]
    assert "hello.txt" in paths
    row = next(r for r in result["files"] if r["path"] == "hello.txt")
    assert row["present"] is True
    assert row["size"] == len("hello world")
    assert row["saved"] == 0


def test_files_skips_own_names_and_pins(tmp_path, dirs):
    chat_dir = dirs.chat("my-chat")
    chat_dir.mkdir(parents=True)
    (chat_dir / "rules.md").write_text("rules")
    (chat_dir / "pins.json").write_text("pins")
    (chat_dir / "notebook.md").write_text("notes")
    (chat_dir / "real.txt").write_text("real")
    result = files(dirs, "my-chat")
    paths = [row["path"] for row in result["files"]]
    assert "real.txt" in paths
    assert "rules.md" not in paths
    assert "pins.json" not in paths
    # notebook.md is NOT in OWN_NAMES, so it is not skipped by _top_ok
    assert "notebook.md" in paths


def test_checked_raises_bad_request_for_non_string_path(dirs):
    chat_dir = dirs.chat("my-chat")
    chat_dir.mkdir(parents=True)
    with pytest.raises(BadRequest):
        _checked(dirs, "my-chat", 123)


def test_checked_raises_not_found_for_nonexistent_chat(dirs):
    with pytest.raises(NotFound):
        _checked(dirs, "nonexistent-chat", "hello.txt")


def test_checked_raises_bad_request_for_invalid_path(tmp_path, dirs):
    chat_dir = dirs.chat("my-chat")
    chat_dir.mkdir(parents=True)
    with pytest.raises(BadRequest):
        _checked(dirs, "my-chat", "../escape.txt")
