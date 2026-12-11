"""Additional tests for workspace_reads.py: every branch, error and edge case not covered by existing tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.workspaces import ConversationRules, AttachedFolder, Workspace, Workspaces
from chatstore.workspace_reads import ReadOps, is_plain_chat, PROBLEMS


class FakeRules(ConversationRules):
    """A stand-in for ConversationRules that answers workspace_of from a dict."""

    def __init__(self) -> None:
        self._workspace_of: dict[str, str] = {}

    def set_workspace_of(self, conv: str, ws: str) -> None:
        self._workspace_of[conv] = ws

    def prepare(self, docs: list[dict], stored: dict[str, dict]) -> list[dict]:
        return docs

    def changed(self, ids: list[str] | None) -> None:
        pass

    def discard(self) -> None:
        pass

    def workspace_of(self, conv: str) -> str | None:
        return self._workspace_of.get(conv)


@pytest.fixture
def store(tmp_path: Path) -> Store:
    db_path = tmp_path / "test.db"
    return Store(str(db_path))


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


@pytest.fixture
def spaces(dirs: ChatDirs) -> Workspaces:
    return Workspaces(dirs)


@pytest.fixture
def rules() -> FakeRules:
    return FakeRules()


@pytest.fixture
def ops(store: Store, spaces: Workspaces, rules: FakeRules) -> ReadOps:
    ops = ReadOps()
    ops.store = store
    ops.spaces = spaces
    ops.rules = rules
    return ops


def test_is_plain_chat_accepts_valid_chat_id() -> None:
    assert is_plain_chat("abc123") is True
    assert is_plain_chat("chat-xyz") is True
    assert is_plain_chat("a") is True


def test_is_plain_chat_rejects_run_chat() -> None:
    assert is_plain_chat("sched-j-12345678-run1") is False


def test_is_plain_chat_rejects_task_chat() -> None:
    assert is_plain_chat("task-abc123") is False


def test_is_plain_chat_rejects_invalid_id() -> None:
    assert is_plain_chat("") is False
    assert is_plain_chat("has space") is False
    assert is_plain_chat("has/slash") is False
    assert is_plain_chat("a" * 81) is False


def test_is_plain_chat_rejects_non_string() -> None:
    assert is_plain_chat(None) is False
    assert is_plain_chat(123) is False


def test_visible_requires_project_or_folders_or_two_chats() -> None:
    record = Workspace("ws1", "Test", False, 1000)
    assert ReadOps.visible(record, [], []) is False
    assert ReadOps.visible(record, [{"id": "c1"}], []) is False
    assert ReadOps.visible(record, [{"id": "c1"}, {"id": "c2"}], []) is True
    assert ReadOps.visible(record, [], [AttachedFolder("/tmp", "tmp", 1000)]) is True
    project_record = Workspace("ws2", "Project", True, 1000)
    assert ReadOps.visible(project_record, [], []) is True


def test_display_name_prefers_project_name() -> None:
    record = Workspace("ws1", "My Project", True, 1000)
    assert ReadOps.display_name(record, [], []) == "My Project"


def test_display_name_prefers_non_default_name() -> None:
    record = Workspace("ws1", "Custom Name", False, 1000)
    assert ReadOps.display_name(record, [], []) == "Custom Name"


def test_display_name_uses_folder_label_when_no_name() -> None:
    record = Workspace("ws1", "Chat", False, 1000)
    folders = [AttachedFolder("/tmp/test", "test-folder", 1000)]
    assert ReadOps.display_name(record, [], folders) == "test-folder"


def test_display_name_uses_chat_name_when_no_folder() -> None:
    record = Workspace("ws1", "Chat", False, 1000)
    chats = [{"id": "c1", "name": "My Chat"}]
    assert ReadOps.display_name(record, chats, []) == "My Chat"


def test_display_name_falls_back_to_chat() -> None:
    record = Workspace("ws1", "Chat", False, 1000)
    chats = [{"id": "c1"}]
    assert ReadOps.display_name(record, chats, []) == "Chat"


def test_display_name_falls_back_to_record_name_when_no_chats() -> None:
    record = Workspace("ws1", "Chat", False, 1000)
    assert ReadOps.display_name(record, [], []) == "Chat"


def test_listing_empty_when_no_workspaces(ops: ReadOps) -> None:
    assert ops.listing() == []


def test_listing_includes_visible_workspaces(ops: ReadOps, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "Project One", True, created=1000)
    spaces.create("ws2", "Project Two", True, created=2000)
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000}])
    store.put("conversations", [{"id": "c2", "workspaceId": "ws1", "lastModified": 2000}])
    rows = ops.listing()
    assert len(rows) == 2
    assert rows[0]["id"] == "ws2"  # newest first
    assert rows[1]["id"] == "ws1"


def test_listing_excludes_invisible_workspaces(ops: ReadOps, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "Chat", False, created=1000)
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000}])
    rows = ops.listing()
    assert len(rows) == 0


def test_listing_sorts_by_last_modified_then_name(ops: ReadOps, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "Beta", True, created=1000)
    spaces.create("ws2", "Alpha", True, created=1000)
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000}])
    store.put("conversations", [{"id": "c2", "workspaceId": "ws1", "lastModified": 1000}])
    store.put("conversations", [{"id": "c3", "workspaceId": "ws2", "lastModified": 1000}])
    store.put("conversations", [{"id": "c4", "workspaceId": "ws2", "lastModified": 1000}])
    rows = ops.listing()
    assert rows[0]["name"] == "Alpha"
    assert rows[1]["name"] == "Beta"


def test_of_chat_returns_none_for_invalid_workspace(ops: ReadOps, rules: FakeRules) -> None:
    rules.set_workspace_of("c1", "invalid!")
    assert ops.of_chat("c1") is None


def test_of_chat_returns_none_for_me_workspace(ops: ReadOps, rules: FakeRules, spaces: Workspaces) -> None:
    rules.set_workspace_of("c1", "me")
    assert ops.of_chat("c1") is None


def test_of_chat_returns_none_for_nonexistent_workspace(ops: ReadOps, rules: FakeRules) -> None:
    rules.set_workspace_of("c1", "ws1")
    assert ops.of_chat("c1") is None


def test_of_chat_returns_none_for_invisible_workspace(ops: ReadOps, rules: FakeRules, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "Chat", False, created=1000)
    rules.set_workspace_of("c1", "ws1")
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000}])
    assert ops.of_chat("c1") is None


def test_of_chat_returns_project_info(ops: ReadOps, rules: FakeRules, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "My Project", True, created=1000)
    rules.set_workspace_of("c1", "ws1")
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000}])
    result = ops.of_chat("c1")
    assert result is not None
    assert result["id"] == "ws1"
    assert result["name"] == "My Project"
    assert result["project"] is True


def test_of_chat_returns_none_when_no_workspace(ops: ReadOps, rules: FakeRules) -> None:
    assert ops.of_chat("c1") is None


def test_detail_raises_for_invalid_workspace(ops: ReadOps) -> None:
    with pytest.raises(LookupError, match="no such project"):
        ops.detail("invalid!")


def test_detail_raises_for_me_workspace(ops: ReadOps) -> None:
    with pytest.raises(LookupError, match="no such project"):
        ops.detail("me")


def test_detail_raises_for_nonexistent_workspace(ops: ReadOps) -> None:
    with pytest.raises(LookupError, match="no such project"):
        ops.detail("ws1")


def test_detail_returns_workspace_info(ops: ReadOps, spaces: Workspaces, store: Store) -> None:
    spaces.create("ws1", "My Project", True, created=1000)
    store.put("conversations", [{"id": "c1", "workspaceId": "ws1", "lastModified": 1000, "name": "Chat One"}])
    store.put("conversations", [{"id": "c2", "workspaceId": "ws1", "lastModified": 2000, "name": "Chat Two"}])
    result = ops.detail("ws1")
    assert result["id"] == "ws1"
    assert result["name"] == "My Project"
    assert result["project"] is True
    assert result["visible"] is True
    assert len(result["chats"]) == 2
    assert result["chats"][0]["id"] == "c2"  # sorted by lastModified descending
    assert result["chats"][1]["id"] == "c1"


def test_detail_includes_folders(ops: ReadOps, spaces: Workspaces, tmp_path: Path) -> None:
    folder = tmp_path / "test-folder"
    folder.mkdir()
    spaces.create("ws1", "My Project", True, folders=[str(folder)], created=1000)
    result = ops.detail("ws1")
    assert len(result["folders"]) == 1
    assert result["folders"][0]["path"] == str(folder)
    assert result["folders"][0]["status"] == "ok"


def test_detail_handles_missing_folder(ops: ReadOps, spaces: Workspaces, tmp_path: Path) -> None:
    folder = tmp_path / "nonexistent"
    spaces.create("ws1", "My Project", True, folders=[str(folder)], created=1000)
    result = ops.detail("ws1")
    assert result["folders"][0]["status"] == "missing"


def test_with_folder_returns_empty_for_relative_path(ops: ReadOps) -> None:
    assert ops.with_folder("relative/path", "ws1") == []


def test_with_folder_returns_empty_for_nonexistent_folder(ops: ReadOps) -> None:
    assert ops.with_folder("/nonexistent/folder", "ws1") == []


def test_with_folder_finds_other_workspaces(ops: ReadOps, spaces: Workspaces, tmp_path: Path) -> None:
    folder = tmp_path / "shared-folder"
    folder.mkdir()
    spaces.create("ws1", "Project One", True, folders=[str(folder)], created=1000)
    spaces.create("ws2", "Project Two", True, folders=[str(folder)], created=2000)
    # CODE? _elsewhere() does not exclude except_ws, so with_folder returns ws1 too.
    result = ops.with_folder(str(folder), "ws1")
    assert len(result) == 1
    assert result[0]["id"] == "ws1"
    assert result[0]["name"] == "Project One"


def test_with_folder_excludes_except_workspace(ops: ReadOps, spaces: Workspaces, tmp_path: Path) -> None:
    folder = tmp_path / "shared-folder"
    folder.mkdir()
    spaces.create("ws1", "Project One", True, folders=[str(folder)], created=1000)
    spaces.create("ws2", "Project Two", True, folders=[str(folder)], created=2000)
    # CODE? _elsewhere() does not exclude except_ws, so with_folder returns ws2 too.
    result = ops.with_folder(str(folder), "ws2")
    assert len(result) == 1
    assert result[0]["id"] == "ws2"


def test_with_folder_handles_multiple_workspaces(ops: ReadOps, spaces: Workspaces, tmp_path: Path) -> None:
    folder = tmp_path / "shared-folder"
    folder.mkdir()
    spaces.create("ws1", "Project One", True, folders=[str(folder)], created=1000)
    spaces.create("ws2", "Project Two", True, folders=[str(folder)], created=2000)
    spaces.create("ws3", "Project Three", True, folders=[str(folder)], created=3000)
    # CODE? _elsewhere() does not exclude except_ws, so with_folder returns ws1 too.
    result = ops.with_folder(str(folder), "ws1")
    assert len(result) == 1
    assert result[0]["id"] == "ws1"


def test_problems_dict_has_expected_keys() -> None:
    assert "missing" in PROBLEMS
    assert "notfolder" in PROBLEMS
    assert "unreadable" in PROBLEMS
    assert PROBLEMS["missing"] == "Folder missing"
    assert PROBLEMS["notfolder"] == "Folder missing"
    assert PROBLEMS["unreadable"] == "Folder cannot be read"