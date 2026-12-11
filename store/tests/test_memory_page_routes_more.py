"""Additional tests for memory_page_routes.py covering edge cases and error paths."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import memory_page_routes
from chatstore.chatdirs import ChatDirs


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


def test_get_with_none_dirs_returns_404() -> None:
    status, body = memory_page_routes.get(None, lambda ids: {}, "about", "")
    assert status == 404
    assert body == {"error": "the Memory page is not enabled"}


def test_get_unknown_route_returns_404(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "nonexistent", "")
    assert status == 404
    assert body == {"error": "no such page"}


def test_get_about_empty_returns_notes_and_jobs(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "about", "")
    assert status == 200
    assert "notes" in body
    assert "jobs" in body
    assert isinstance(body["notes"], list)
    assert isinstance(body["jobs"], list)


def test_get_chats_empty_returns_empty_list(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "chats", "limit=notanumber")
    assert status == 200
    assert body["items"] == []
    assert body["total"] == 0
    assert body["hasMore"] is False


def test_get_chat_missing_returns_404(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "chat", "conv=nonexistent")
    assert status == 404
    assert "error" in body


def test_get_text_bad_scope_returns_400(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "text", "scope=invalid&key=rules")
    assert status == 400
    assert "error" in body


def test_get_part_bad_id_returns_400(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.get(dirs, lambda ids: {}, "part", "conv=test&id=../bad")
    assert status == 400
    assert "error" in body


def test_save_me_note_with_none_dirs_returns_404() -> None:
    status, body = memory_page_routes.save_me_note(None, b"{}")
    assert status == 404
    assert body == {"error": "the Memory page is not enabled"}


def test_save_me_note_bad_json_returns_400(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.save_me_note(dirs, b"not json")
    assert status == 400
    assert body == {"error": "the request was not readable"}


def test_save_me_note_non_dict_returns_400(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.save_me_note(dirs, b"[1,2,3]")
    assert status == 400
    assert body == {"error": "the request was not readable"}


def test_save_me_note_empty_body_returns_400(dirs: ChatDirs) -> None:
    status, body = memory_page_routes.save_me_note(dirs, b"")
    assert status == 400
    assert "error" in body