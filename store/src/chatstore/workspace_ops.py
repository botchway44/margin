"""What the Projects pages do to workspaces (docs/plans/workspaces.md sections 6.3 to 6.5, 7): list, show, make a project, move a chat, delete a project.

A workspace is VISIBLE (a project in the app) from its facts: the person named it, it has an attached folder, or it holds two or more chats. A chat
alone in an implicit workspace is shown as a plain chat, exactly as before workspaces.

Moving a chat is the one place a conversation's `workspaceId` changes. It is crash-safe: an intent line is written to `migrations/moves.jsonl`, the
chat's folder is renamed (one disk, atomic), the conversation is written with the new workspace, the old workspace is tidied, and a `done` line ends it.
`recover()` finishes every intent without a `done` line when the store starts: the folder says where the chat is, and the database is brought into line.
Every step is safe to run again. Nothing the person can see is lost silently: an emptied implicit workspace and a deleted project go to `trash/<date>/`.
"""

from __future__ import annotations

import json
import os
import threading
import time
from datetime import date
from pathlib import Path

from . import sourcelog
from .chatdirs import RUN_CHAT, SAFE_ID, WORKSPACE_ID, ChatDirs, real_dir
from .db import Store
from .folderstate import status as folder_status
from .workspaces import ME, AttachedFolder, ConversationRules, Workspace, WorkspaceError, Workspaces, name_taken, seconds

PROBLEMS = {"missing": "Folder missing", "notfolder": "Folder missing", "unreadable": "Folder cannot be read"}


def is_plain_chat(conv: object) -> bool:
    """A chat the person made: not a run of a scheduled job and not a task's chat (those follow their job or task)."""
    return isinstance(conv, str) and SAFE_ID.fullmatch(conv) is not None and RUN_CHAT.fullmatch(conv) is None and not conv.startswith("task-")


class WorkspaceOps:
    def __init__(self, store: Store, spaces: Workspaces, rules: ConversationRules, dirs: ChatDirs) -> None:
        self.store, self.spaces, self.rules, self.dirs = store, spaces, rules, dirs
        self._lock = threading.RLock()  # one move, delete or recovery at a time

    # ---- reading ----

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

    # ---- making ----

    def promote(self, ws: str, name: str) -> str:
        """Make this workspace a project with this name (or rename a project). Its id stays: the folder is not renamed."""
        with self._lock:
            return self.spaces.rename(ws, name, True).id

    def create(self, name: str, conv: str | None) -> str:
        """A new project; with `conv`, that chat is moved into it."""
        with self._lock:
            if conv is not None:
                self._movable(conv)
            ws = self.spaces.create_project(" ".join(name.split()) if isinstance(name, str) else "")
            try:
                self.spaces.rename(ws, name, True)  # the same name rules as renaming (one line, 1 to 80)
            except WorkspaceError:
                self._to_trash(ws)
                raise
            if conv is not None:
                try:
                    self.move(conv, ws)
                except BaseException:
                    self._to_trash(ws)  # no empty project is left behind by a move that failed
                    raise
            return ws

    # ---- moving (6.4) ----

    def _movable(self, conv: object) -> str:
        if not is_plain_chat(conv):
            raise WorkspaceError("only a chat you made can be moved: a scheduled run or a task follows its own job or task")
        assert isinstance(conv, str)
        current = self.rules.workspace_of(conv)
        if current is None or current == ME:
            raise WorkspaceError("this chat has not been placed in a workspace yet")
        if not self.store.get_many("conversations", [conv])[0]:
            raise WorkspaceError("no such chat")
        return current

    def move(self, conv: str, to: str) -> dict:
        with self._lock:
            current = self._movable(conv)
            if to == ME or not isinstance(to, str) or not WORKSPACE_ID.fullmatch(to) or self.spaces.read(to) is None:
                raise WorkspaceError("no such project")
            if to == current:
                raise WorkspaceError("this chat is already in that project")
            if name_taken(self.dirs.chat_in(to, conv)):
                raise WorkspaceError("that project already holds a folder for this chat")
            move_id = f"m{int(time.time() * 1000)}-{conv[:8]}"
            self._journal({"op": "intent", "id": move_id, "conv": conv, "from": current, "to": to})
            reset = self._finish(conv, current, to)
            self._journal({"op": "done", "id": move_id})
            sourcelog.write("workspaces", "chat.moved", conv=conv[:80], to=to)
            return {"id": conv, "to": to, "cwdReset": reset}

    def leave(self, conv: str) -> dict:
        """Take a chat out of its project: it becomes a chat of its own in a new implicit workspace (the same move, to a fresh workspace)."""
        with self._lock:
            current = self._movable(conv)
            record = self.spaces.read(current)
            if record is None or not self._row(record):
                raise WorkspaceError("this chat is not in a project")
            if not record.project and len(self._chats(current)) <= 1:
                raise WorkspaceError("this is the only chat of its folder: removing it would leave a project with no chat. To stop using the folder, remove it from the project instead")
            doc = self.store.get_many("conversations", [conv])[0]
            fresh = self.spaces.create_implicit(conv, seconds(doc.get("lastModified")) if doc else None)
            try:
                return self.move(conv, fresh)
            except BaseException:
                self._tidy(fresh)
                raise

    def _journal_path(self) -> Path:
        return self.dirs.moves_journal

    def _journal(self, entry: dict) -> None:
        path = self._journal_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
            handle.flush()
            os.fsync(handle.fileno())

    def _finish(self, conv: str, frm: str, to: str) -> bool:
        """The steps of a move, each safe to run again. Returns whether the chat's working folder was reset."""
        dst = self.dirs.chat_in(to, conv)
        self.dirs.hold(conv, frm)  # a request that arrives now still sees the old place, never a half-moved one
        try:
            if not os.path.lexists(dst):
                src = next((p for p in (self.dirs.chat_in(frm, conv), self.dirs.chats / conv) if real_dir(p)), None)
                if src is not None:
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    os.rename(src, dst)
            self.dirs.hold(conv, to)  # the folder is in the new place: from here on readers resolve it there, so the old one is never made again
            reset = self._rehome(conv, to, frm)
        finally:
            self.dirs.release(conv)
        self._follow_runs(conv, frm, to)
        self._tidy(frm)
        return reset

    def _rehome(self, conv: str, to: str, frm: str) -> bool:
        doc = self.store.get_many("conversations", [conv])[0]
        if doc is None:
            return False
        new = dict(doc)
        new["workspaceId"] = to
        reset = False
        cwd = new.get("cwd")
        if isinstance(cwd, str) and cwd:
            real = os.path.realpath(cwd)
            had = {os.path.realpath(f.path) for f in self.spaces.folders(frm)}
            has = {os.path.realpath(f.path) for f in self.spaces.folders(to)}
            if real in had and real not in has:  # an attached folder the new project does not have: back to the chat's own work/
                del new["cwd"]
                reset = True
        if new != doc:
            with self.rules.moving(conv, to):
                self.store.put("conversations", [new])
        return reset

    def _follow_runs(self, conv: str, frm: str, to: str) -> None:
        """Runs opened as chats of this chat's jobs live inside the chat's folder: their conversations follow it."""
        parent_of = self.rules.parent_of
        if parent_of is None:
            return
        for doc in self.store.query("conversations", "workspaceId", "eq", frm):
            parts = RUN_CHAT.fullmatch(str(doc.get("id")))
            try:
                owner = parent_of(parts.group(1)) if parts else None
            except (LookupError, ValueError):
                owner = None
            if owner == conv:
                with self.rules.moving(doc["id"], to):
                    self.store.put("conversations", [{**doc, "workspaceId": to}])

    def _tidy(self, ws: str) -> None:
        """An implicit workspace with no chat and no folder left goes to trash (a project stays: the person made it on purpose)."""
        record = self.spaces.read(ws)
        if record is None or record.project or self.spaces.folders(ws) or self._chats(ws):
            return
        if any(self.store.query("conversations", "workspaceId", "eq", ws)):
            return  # a run chat still points here
        chats = self.dirs.workspace_chats(ws)
        if chats.is_dir() and any(chats.iterdir()):
            return
        self._to_trash(ws)

    def _to_trash(self, ws: str) -> str:
        source = self.dirs.workspace(ws)
        day = self.dirs.trash / date.today().isoformat()
        day.mkdir(parents=True, exist_ok=True)
        target, number = day / ws, 1
        while os.path.lexists(target):
            number += 1
            target = day / f"{ws}-{number}"
        os.rename(source, target)
        sourcelog.write("workspaces", "workspace.trashed", workspace=ws)
        return f"{day.name}/{target.name}"

    def recover(self) -> int:
        """Finish every move that has an intent and no `done` line. Returns how many it finished."""
        with self._lock:
            try:
                lines = self._journal_path().read_text(encoding="utf-8").splitlines()
            except OSError:
                return 0
            open_moves: dict[str, dict] = {}
            for line in lines:
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(entry, dict) and isinstance(entry.get("id"), str):
                    if entry.get("op") == "intent":
                        open_moves[entry["id"]] = entry
                    elif entry.get("op") == "done":
                        open_moves.pop(entry["id"], None)
            finished = 0
            for move_id, entry in open_moves.items():
                conv, frm, to = entry.get("conv"), entry.get("from"), entry.get("to")
                if isinstance(conv, str) and isinstance(frm, str) and isinstance(to, str) and SAFE_ID.fullmatch(conv) and self.spaces.read(to) is not None:
                    try:
                        self._finish(conv, frm, to)
                    except (OSError, ValueError, LookupError) as error:  # the intent stays without a done line: the next start tries again, and the store still starts
                        sourcelog.write("workspaces", "move.recover_failed", conv=conv[:80], error=type(error).__name__)
                        continue
                    sourcelog.write("workspaces", "move.recovered", conv=conv[:80], to=to)
                self._journal({"op": "done", "id": move_id})
                finished += 1
            return finished

    # ---- deleting (6.5) ----

    def delete(self, ws: str) -> dict:
        """Delete a project and keep its chats: each becomes a chat of its own, in a new implicit workspace. The project's notes, folder list and history go
        to `trash/<date>/`. Attached folders belong to the person and are never touched. Safe to run again after a stop."""
        with self._lock:
            record = self.spaces.read(ws) if isinstance(ws, str) and WORKSPACE_ID.fullmatch(ws) and ws != ME else None
            if record is None:
                raise WorkspaceError("no such project")
            jobs = self.dirs.workspace(ws) / "jobs"
            if jobs.is_dir() and any(jobs.iterdir()):
                raise WorkspaceError("this project still holds scheduled tasks: open Scheduled and delete or move them first")
            chats = self._chats(ws)
            listed = {d["id"] for d in chats}
            held = self.dirs.workspace_chats(ws)
            if (held.is_dir() and any(p.name not in listed for p in held.iterdir())) or any(
                d.get("id") not in listed and RUN_CHAT.fullmatch(str(d.get("id"))) is None for d in self.store.query("conversations", "workspaceId", "eq", ws)
            ):
                raise WorkspaceError("this project still holds a task's chat or chat folders that are not in the chat list: nothing was deleted")
            kept = 0
            for doc in chats:
                fresh = self.spaces.create_implicit(doc["id"], seconds(doc.get("lastModified")))
                try:
                    self.move(doc["id"], fresh)
                except BaseException:
                    self._tidy(fresh)
                    raise
                kept += 1
            return {"kept": kept, "trashed": self._to_trash(ws)}

    # ---- folders (Q5) ----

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

