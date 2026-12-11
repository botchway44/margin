"""More tests for workspace_files.py: the Files tab of a project.

Covers what the existing tests do not: parse_limit's refusals and cap, how a row's size is worked out, which attachments are skipped,
the rows of files the model made, and project_files' order, limit and total.
"""

from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.workspace_files import DEFAULT_LIMIT, MAX_LIMIT, parse_limit, project_files


def _store(tmp_path: Path) -> Store:
    return Store(str(tmp_path / "data.db"))


def _dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path / "data")


def _chat(tmp_path: Path, chat_id: str, name: str | None = "Chat") -> dict:
    return {"id": chat_id, "name": name}


def _files(result: dict) -> list[dict]:
    files = result["files"]
    assert isinstance(files, list)
    return files


def test_parse_limit_empty_is_default_and_over_max_is_capped() -> None:
    """An empty limit means the default; a bigger one is cut to the maximum; a plain one is kept."""
    assert parse_limit("") == DEFAULT_LIMIT
    assert parse_limit("7") == 7
    assert parse_limit(str(MAX_LIMIT + 1)) == MAX_LIMIT


@pytest.mark.parametrize("raw", ["0", "-1", "1.5", "abc", "١٢", " 3"])
def test_parse_limit_refuses_what_is_not_a_number_from_one_up(raw: str) -> None:
    """Zero, a negative, a decimal, words, non-ASCII digits and spaces are all refused."""
    with pytest.raises(ValueError):
        parse_limit(raw)


def test_size_comes_from_size_then_base64_then_content_then_nothing(tmp_path: Path) -> None:
    """A row's size: a whole number when there is one, else the base64 length, else the text's bytes, else 0."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "c1", "timestamp": 5, "extra": [
        {"name": "a.txt", "type": "FILE", "size": 12},
        {"name": "b.txt", "type": "FILE", "size": True},
        {"name": "c.txt", "type": "FILE", "base64Data": "aWFnZQ=="},
        {"name": "d.txt", "type": "FILE", "content": "héllo"},
        {"name": "e.txt", "type": "FILE"},
    ]}])
    rows = _files(project_files(store, _dirs(tmp_path), [_chat(tmp_path, "c1")], 10))
    assert [row["name"] for row in rows] == ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]
    assert [row["size"] for row in rows] == [12, 0, 4, 6, 0]


def test_attachments_without_a_name_or_type_or_a_skipped_kind_are_not_files(tmp_path: Path) -> None:
    """An extra with no name, no type, an empty name, a connector prompt or resource, or that is not a dict, is not a file."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "c1", "timestamp": 5, "extra": [
        {"type": "FILE"}, {"name": "", "type": "FILE"}, {"name": "x.txt"}, {"name": "p.txt", "type": "MCP_PROMPT"},
        {"name": "r.txt", "type": "MCP_RESOURCE"}, "plain", {"name": "keep.txt", "type": "FILE"},
    ]}])
    rows = _files(project_files(store, _dirs(tmp_path), [_chat(tmp_path, "c1")], 10))
    assert [row["name"] for row in rows] == ["keep.txt"]


def test_a_message_with_no_extra_list_has_no_attachments(tmp_path: Path) -> None:
    """A message whose extra is missing or not a list gives no rows, and the chat's row is still there."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "c1", "timestamp": 5}, {"id": "m2", "convId": "c1", "timestamp": 6, "extra": "text"}])
    result = project_files(store, _dirs(tmp_path), [_chat(tmp_path, "c1")], 10)
    assert result == {"files": [], "total": 0, "more": False}


def test_files_the_model_made_are_listed_with_their_size_and_time(tmp_path: Path) -> None:
    """A file in the chat's work folder is a `made` row: its path, size, time, chat, and no message."""
    dirs = _dirs(tmp_path)
    work = dirs.chats / "c1" / "work"
    work.mkdir(parents=True)
    (work / "report.txt").write_text("hello")
    rows = _files(project_files(_store(tmp_path), dirs, [_chat(tmp_path, "c1", "My chat")], 10))
    assert len(rows) == 1
    row = rows[0]
    assert row["kind"] == "made" and row["name"] == "work/report.txt" and row["type"] == "FILE"
    assert row["size"] == 5 and row["when"] > 0 and row["messageId"] == ""
    assert row["chatId"] == "c1" and row["chatName"] == "My chat"


def test_a_chat_with_no_folder_and_no_messages_has_no_files(tmp_path: Path) -> None:
    """A chat that was never worked in and has no messages gives no rows."""
    result = project_files(_store(tmp_path), _dirs(tmp_path), [_chat(tmp_path, "c1")], 10)
    assert result == {"files": [], "total": 0, "more": False}


def test_a_bad_chat_id_gives_no_made_rows_but_still_reads_attachments(tmp_path: Path) -> None:
    """A chat id that is not a safe id cannot be looked up as a folder (the refusal is swallowed), but its attachments still show."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "bad/id", "timestamp": 5, "extra": [{"name": "a.txt", "type": "FILE", "size": 1}]}])
    rows = _files(project_files(store, _dirs(tmp_path), [_chat(tmp_path, "bad/id")], 10))
    assert [row["name"] for row in rows] == ["a.txt"]


def test_rows_come_newest_first_then_by_name_and_the_limit_cuts_with_more(tmp_path: Path) -> None:
    """Newest first, then by name; only `limit` rows come back and `more` says there are others."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "c1", "timestamp": 10, "extra": [{"name": "new.txt", "type": "FILE"}]},
                           {"id": "m2", "convId": "c1", "timestamp": 10, "extra": [{"name": "old.txt", "type": "FILE"}]},
                           {"id": "m3", "convId": "c1", "timestamp": 1, "extra": [{"name": "mid.txt", "type": "FILE"}]}])
    result = project_files(store, _dirs(tmp_path), [_chat(tmp_path, "c1")], 2)
    assert [row["name"] for row in _files(result)] == ["new.txt", "old.txt"]
    assert result["total"] == 3 and result["more"] is True


def test_a_chat_with_no_name_and_a_non_int_timestamp_give_empty_name_and_zero(tmp_path: Path) -> None:
    """A chat with no name and a message whose timestamp is not a whole number still give a row: empty chat name, when 0."""
    store = _store(tmp_path)
    store.put("messages", [{"id": "m1", "convId": "c1", "timestamp": "five", "extra": [{"name": "a.txt", "type": "FILE"}]}])
    rows = _files(project_files(store, _dirs(tmp_path), [_chat(tmp_path, "c1", None)], 10))
    assert rows[0]["chatName"] == "" and rows[0]["messageId"] == "m1" and rows[0]["when"] == 0