"""Sidebar groups become projects (docs/plans/workspaces.md Q2: "merge groups into projects").

Each group that has chats becomes a project with the group's name, and its chats move into it (workspace_ops.py: the same crash-safe move the person
uses). A group row is deleted only once no chat points at it any more, so a stop in the middle is finished at the next start (the project's id is written on the group first, so a rerun goes on with the same project; a chat already moved is skipped). A chat that has no workspace yet (stored before the workspaces migration) cannot be moved: its
group is kept until the migration has placed it. Every chat keeps its other fields; only `groupId` is cleared. Nothing outside the data folder is touched.
"""

from __future__ import annotations

from . import sourcelog
from .db import Store
from .workspace_ops import WorkspaceOps, is_plain_chat
from .workspaces import WorkspaceError


def _without_group(store: Store, conv: str) -> None:
    doc = store.get_many("conversations", [conv])[0]
    if doc is not None and "groupId" in doc:
        store.put("conversations", [{k: v for k, v in doc.items() if k != "groupId"}])


def convert(store: Store, ops: WorkspaceOps) -> int:
    """Turn every group into a project. Returns how many groups were turned (and removed)."""
    done = 0
    for group in store.all("groups"):
        gid = group.get("id")
        if not isinstance(gid, str):
            continue
        chats = [c for c in store.all("conversations") if c.get("groupId") == gid]
        plain = [c for c in chats if is_plain_chat(c.get("id"))]
        movable = [c for c in plain if c.get("workspaceId")]
        if len(movable) < len(plain):
            continue  # a chat that is not placed yet: keep the group until it is
        project = ""
        if movable:
            kept = group.get("projectId")  # written before the first move: a rerun after a stop goes on with the same project
            if isinstance(kept, str) and ops.spaces.read(kept) is not None:
                project = kept
            else:
                name = str(group.get("name") or "").strip()[:80] or "Group"
                try:
                    project = ops.create(name, None)
                except WorkspaceError:
                    project = ops.create("Group", None)
                store.put("groups", [{**group, "projectId": project}])
            for chat in movable:
                try:
                    ops.move(chat["id"], project)
                except WorkspaceError:
                    continue
        for chat in chats:
            _without_group(store, chat["id"])
        store.delete("groups", [gid])
        sourcelog.write("workspaces", "group.converted", chats=len(movable), project=project)
        done += 1
    return done
