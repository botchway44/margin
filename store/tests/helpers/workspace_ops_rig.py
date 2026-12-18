"""The workspace-ops rig moved out of test_workspace_ops.py (the job-follow tests build on it)."""

from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.workspace_ops import WorkspaceOps
from chatstore.workspaces import ConversationRules, Workspaces

A, B, C = (
    "aaaaaaaa-1111-4111-8111-111111111111",
    "bbbbbbbb-2222-4222-8222-222222222222",
    "cccccccc-3333-4333-8333-333333333333",
)


class Rig:
    def __init__(self, tmp: Path) -> None:
        self.tmp = tmp
        self.home = tmp / "home"
        self.home.mkdir(exist_ok=True)
        self.dirs = ChatDirs.at(tmp / "data")
        self.spaces = Workspaces(self.dirs, self.home)
        self.store = Store(str(tmp / "chats.db"))
        self.rules = ConversationRules(self.store, self.spaces)
        self.store.bind_rules(self.rules)
        self.dirs.bind_workspaces(self.rules.workspace_of)
        self.ops = WorkspaceOps(self.store, self.spaces, self.rules, self.dirs)

    def chat(self, conv: str, name: str = "", **more: object) -> str:
        self.store.put(
            "conversations",
            [
                {
                    "id": conv,
                    "name": name or conv[:4],
                    "lastModified": 1_700_000_000_000,
                    **more,
                }
            ],
        )
        folder = self.dirs.chat(conv)
        (folder / "work").mkdir(parents=True, exist_ok=True)
        (folder / "work" / "a.txt").write_text(f"file of {conv}")
        (folder / "rules.md").write_text(f"rules of {conv}")
        return self.ws_of(conv)

    def ws_of(self, conv: str) -> str:
        found = self.store.get_many("conversations", [conv])[0]
        assert found is not None
        return found["workspaceId"]

    def folder(self, name: str) -> Path:
        path = self.home / name
        path.mkdir(exist_ok=True)
        return path

    def at(self, ws: str, conv: str) -> Path:
        return self.dirs.chat_in(ws, conv)
