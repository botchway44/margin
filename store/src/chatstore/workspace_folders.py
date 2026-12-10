"""Attaching and detaching a project's folders (docs/plans/workspaces.md Q5). Split out of workspace_ops.py; mixed into WorkspaceOps."""

from __future__ import annotations

import os
import threading

from .db import Store
from .workspaces import AttachedFolder, Workspaces


class FolderOps:
    # set by WorkspaceOps.__init__
    store: Store
    spaces: Workspaces
    _lock: threading.RLock

    def attach(self, ws: str, path: str, access: str) -> AttachedFolder:
        with self._lock:
            return self.spaces.attach(ws, path, access)

    def detach(self, ws: str, path: str) -> tuple[AttachedFolder, list[str]]:
        """Take a folder off. Every chat of the project whose working folder was that folder goes back to its own folder (the grant went with the entry,
        so a stored working folder must not keep the access). Returns the folder and the chats that were reset, so the open page can reload them."""
        with self._lock:
            gone = self.spaces.detach(ws, path)
            real = os.path.realpath(gone.path)
            reset: list[str] = []
            for doc in self.store.query("conversations", "workspaceId", "eq", ws):
                cwd = doc.get("cwd")
                if isinstance(cwd, str) and cwd and (os.path.realpath(cwd) == real or os.path.realpath(cwd).startswith(real.rstrip("/") + "/")):
                    self.store.put("conversations", [{k: v for k, v in doc.items() if k != "cwd"}])
                    reset.append(str(doc["id"]))
            return gone, reset

