"""Reading projects for the Projects pages (docs/plans/workspaces.md sections 6.3, 7): list, show, which project a chat is in. Split out of
workspace_ops.py, which holds what changes things. A workspace is VISIBLE from its facts: named by the person, an attached folder, or two or more chats."""

from __future__ import annotations

import os

from .chatdirs import RUN_CHAT, SAFE_ID, WORKSPACE_ID, ChatDirs
from .folderstate import status as folder_status
from .db import Store
from .folder_header import ProjectInfo, project_info
from .workspace_files import project_files
from .workspaces import ME, AttachedFolder, ConversationRules, Workspace, Workspaces

PROBLEMS = {"missing": "Folder missing", "notfolder": "Folder missing", "unreadable": "Folder cannot be read"}


def is_plain_chat(conv: object) -> bool:
    """A chat the person made: not a run of a scheduled job and not a task's chat (those follow their job or task)."""
    return isinstance(conv, str) and SAFE_ID.fullmatch(conv) is not None and RUN_CHAT.fullmatch(conv) is None and not conv.startswith("task-")


class ReadOps:
    # set by WorkspaceOps.__init__
    store: Store
    dirs: ChatDirs
    spaces: Workspaces
    rules: ConversationRules

    def _chats(self, ws: str) -> list[dict]:
        return [d for d in self.store.query("conversations", "workspaceId", "eq", ws) if is_plain_chat(d.get("id"))]

    def _facts(self, record: Workspace) -> tuple[list[dict], list[AttachedFolder]]:
        return self._chats(record.id), self.spaces.folders(record.id)

    @staticmethod
    def visible(record: Workspace, chats: list[dict], folders: list[AttachedFolder]) -> bool:
        return record.project or bool(folders) or len(chats) >= 2

    @staticmethod
    def display_name(record: Workspace, chats: list[dict], folders: list[AttachedFolder]) -> str:
        if record.project or record.name != "Chat":
            return record.name
        if folders:
            return folders[0].label
        return str(chats[0].get("name") or "Chat") if chats else record.name

    def _row(self, record: Workspace) -> dict | None:
        chats, folders = self._facts(record)
        if not self.visible(record, chats, folders):
            return None
        problem = next((PROBLEMS[s] for s in (folder_status(f.path) for f in folders) if s in PROBLEMS), None)
        modified = max([int(c.get("lastModified") or 0) for c in chats] + [(record.created or 0) * 1000])
        return {"id": record.id, "name": self.display_name(record, chats, folders), "project": record.project, "chats": len(chats), "folders": len(folders),
                "problem": problem, "lastModified": modified, "created": record.created}

    def listing(self) -> list[dict]:
        """Every visible workspace, newest activity first."""
        rows = [row for ws in self.spaces.ids() if (record := self.spaces.read(ws)) is not None and (row := self._row(record)) is not None]
        return sorted(rows, key=lambda r: (-r["lastModified"], r["name"].lower()))

    def of_chat(self, conv: str) -> dict | None:
        """The project a chat is in (id, name), or None when its workspace is only the chat's own."""
        ws = self.rules.workspace_of(conv)
        record = self.spaces.read(ws) if ws and ws != ME and WORKSPACE_ID.fullmatch(ws) else None
        row = self._row(record) if record is not None else None
        return None if row is None or record is None else {"id": record.id, "name": row["name"], "project": record.project}

    def project_of(self, conv: str) -> ProjectInfo | None:
        """The project this chat is in (a NAMED project; a chat's own workspace is not one) with the names of its other chats, for the folder list the model is told.
        Names only: no message text is read."""
        found = self.of_chat(conv)
        if found is None or found["project"] is not True:
            return None
        return project_info(str(found["name"]), self._chats(str(found["id"])), conv)

    def detail(self, ws: str) -> dict:
        record = self.spaces.read(ws) if isinstance(ws, str) and WORKSPACE_ID.fullmatch(ws) and ws != ME else None
        if record is None:
            raise LookupError("no such project")
        chats, folders = self._facts(record)
        elsewhere = self._elsewhere(ws)
        shown = [{"path": f.path, "label": f.label, "access": f.access, "status": folder_status(f.path), "added": f.added,
                  "alsoIn": elsewhere.get(os.path.realpath(f.path), [])} for f in folders]
        rows = [{"id": c["id"], "name": str(c.get("name") or ""), "lastModified": int(c.get("lastModified") or 0)} for c in chats]
        rows.sort(key=lambda r: -r["lastModified"])
        return {"id": record.id, "name": self.display_name(record, chats, folders), "project": record.project, "visible": self.visible(record, chats, folders),
                "created": record.created, "chats": rows, "folders": shown}

    def files(self, ws: str, limit: int) -> dict:
        """Every file of this project: attached to its chats' messages and made in their work folders (workspace_files.py), newest first."""
        record = self.spaces.read(ws) if isinstance(ws, str) and WORKSPACE_ID.fullmatch(ws) and ws != ME else None
        if record is None:
            raise LookupError("no such project")
        return project_files(self.store, self.dirs, self._chats(ws), limit)

    def with_folder(self, path: str, except_ws: str) -> list[dict]:
        """The projects (other than `except_ws`) that have this folder attached, for the attach screen's "Also attached to ..." line."""
        if not path.startswith("/"):
            return []
        return self._elsewhere(except_ws).get(os.path.realpath(path), [])

    def _elsewhere(self, ws: str) -> dict[str, list[dict]]:
        """For each folder attached somewhere else, the other projects that have it: {real path: [{id, name}]}."""
        found: dict[str, list[dict]] = {}
        for other in self.spaces.ids():
            record = self.spaces.read(other)
            if other == ws or record is None:
                continue
            chats, folders = self._facts(record)
            for f in folders:
                found.setdefault(os.path.realpath(f.path), []).append({"id": other, "name": self.display_name(record, chats, folders)})
        return found

