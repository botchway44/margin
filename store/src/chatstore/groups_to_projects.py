"""Sidebar groups become projects (docs/plans/workspaces.md Q2: "merge groups into projects").

Each group that has chats to place becomes a project with the group's name, and those chats move into it (workspace_ops.py: the same crash-safe move the
person uses). The project's folder name is made from the group's id, so a stop at any moment and a rerun go on with the SAME project, never a second one.

What is left alone, on purpose: a chat already in a project (named, with a folder, or with another chat) stays where it is, so its working folder and its
project keep working; only its group mark goes. A chat that has no workspace yet (stored before the workspaces migration) cannot be moved: its group is kept
until the migration has placed it. A chat the store refuses to move keeps its group, and the group stays, so the next start tries again and the person's
grouping is never dropped without the chat being somewhere. Nothing outside the data folder is touched.
"""

from __future__ import annotations

import hashlib

from . import sourcelog
from .chatdirs import WORKSPACE_ID
from .db import Store
from .workspace_ops import WorkspaceOps, is_plain_chat
from .workspaces import WorkspaceError, seconds, slugify


def _without_group(store: Store, conv: str) -> None:
    doc = store.get_many("conversations", [conv])[0]
    if doc is not None and "groupId" in doc:
        store.put("conversations", [{k: v for k, v in doc.items() if k != "groupId"}])


def project_id_for(group: dict, gid: str) -> str:
    """The same group always gets the same project folder name: a readable start from its name, then a short mark of its id."""
    name = str(group.get("name") or "").strip() or "group"
    start = slugify(name)[:30].rstrip("-") or "group"
    return f"{start}-g{hashlib.sha1(gid.encode()).hexdigest()[:6]}"


def convert(store: Store, ops: WorkspaceOps) -> int:
    """Turn every group into a project. Returns how many groups were turned (and removed)."""
    done = 0
    for group in store.all("groups"):
        gid = group.get("id")
        if not isinstance(gid, str):
            continue
        chats = [c for c in store.all("conversations") if c.get("groupId") == gid]
        plain = [c for c in chats if is_plain_chat(c.get("id"))]
        if any(not c.get("workspaceId") for c in plain):
            continue  # a chat that is not placed yet: keep the group until it is
        wanted = [c for c in plain if ops.of_chat(c["id"]) is None and not ops.spaces.folders(c["workspaceId"])]  # alone in its own workspace: free to move
        project = ""
        if wanted:
            project = project_id_for(group, gid)
            if not (WORKSPACE_ID.fullmatch(project) and ops.spaces.read(project) is not None):
                name = " ".join(str(group.get("name") or "").split())[:80] or "Group"
                try:
                    ops.spaces.create(project, name, True, None, seconds(group.get("updatedAt")))
                except WorkspaceError as error:
                    sourcelog.write("workspaces", "group.convert_failed", reason=str(error)[:120])
                    continue
        failed = 0
        for chat in plain:
            if chat in wanted:
                if ops.rules.workspace_of(chat["id"]) != project:
                    try:
                        ops.move(chat["id"], project)
                    except (WorkspaceError, OSError) as error:  # the chat keeps its group: the next start tries it again
                        sourcelog.write("workspaces", "group.move_failed", reason=type(error).__name__)
                        failed += 1
                        continue
            _without_group(store, chat["id"])
        if failed:
            continue  # the group stays while a chat of it is not yet where it belongs
        for chat in chats:
            _without_group(store, chat["id"])
        store.delete("groups", [gid])
        sourcelog.write("workspaces", "group.converted", chats=len(wanted), project=project)
        done += 1
    return done
