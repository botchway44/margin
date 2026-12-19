"""C-195: workspace_of must not cache a read that overlapped a change (changed/changed(None) mid-read)."""

from pathlib import Path
from collections.abc import Callable, Iterable

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.workspaces import Workspaces, ConversationRules

CHAT = "9ad6d2a6-bd74-4b52-bbcd-ec6f75685f5f"


class RacingStore(Store):
    """A real store whose get_many counts reads and can run a hook (the racing change) after the read saw its answer."""

    def __init__(self, path: str) -> None:
        super().__init__(path)
        self.reads = 0
        self.hook: Callable[[], None] | None = None

    def get_many(self, table: str, ids: Iterable[str]) -> list[dict | None]:
        self.reads += 1
        answer = super().get_many(table, ids)  # what the read saw, BEFORE the racing change lands
        if self.hook is not None:
            self.hook()
        return answer


def rules_for(tmp_path: Path) -> tuple[ConversationRules, RacingStore]:
    store = RacingStore(str(tmp_path / "c.db"))
    rules = ConversationRules(store, Workspaces(ChatDirs.at(tmp_path)))
    store.put("conversations", [{"id": CHAT, "workspaceId": "old-ws"}])
    return rules, store


def test_plain_lookup_is_remembered(tmp_path: Path) -> None:
    rules, store = rules_for(tmp_path)
    assert rules.workspace_of(CHAT) == "old-ws"
    assert rules.workspace_of(CHAT) == "old-ws"
    assert store.reads == 1


def test_changed_forces_a_reread(tmp_path: Path) -> None:
    rules, store = rules_for(tmp_path)
    assert rules.workspace_of(CHAT) == "old-ws"
    rules.changed([CHAT])
    assert rules.workspace_of(CHAT) == "old-ws"
    assert store.reads == 2


def test_race_with_changed_mid_read(tmp_path: Path) -> None:
    rules, store = rules_for(tmp_path)

    def race() -> None:
        store.put("conversations", [{"id": CHAT, "workspaceId": "new-ws"}])
        rules.changed([CHAT])

    store.hook = race
    assert rules.workspace_of(CHAT) == "old-ws"  # the read returned the old value
    store.hook = None
    assert rules.workspace_of(CHAT) == "new-ws"  # the stale read was not remembered
    assert store.reads == 2


def test_race_with_changed_none_mid_read(tmp_path: Path) -> None:
    rules, store = rules_for(tmp_path)

    def race() -> None:
        store.put("conversations", [{"id": CHAT, "workspaceId": "new-ws"}])
        rules.changed(None)

    store.hook = race
    assert rules.workspace_of(CHAT) == "old-ws"
    store.hook = None
    assert rules.workspace_of(CHAT) == "new-ws"
    assert store.reads == 2