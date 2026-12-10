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
from collections.abc import Callable
import os
import threading
import time
from datetime import date
from pathlib import Path

from . import sourcelog
from .chatdirs import RUN_CHAT, SAFE_ID, WORKSPACE_ID, ChatDirs, real_dir
from .db import Store
from .jobmoves import JobMoveError, leftover_jobs, move_to_me, projects_jobs
from .workspace_folders import FolderOps
from .workspace_reads import ReadOps, is_plain_chat
from .workspaces import ME, ConversationRules, implicit_slug, WorkspaceError, Workspaces, name_taken, seconds

class WorkspaceOps(ReadOps, FolderOps):
    def __init__(self, store: Store, spaces: Workspaces, rules: ConversationRules, dirs: ChatDirs) -> None:
        self.store, self.spaces, self.rules, self.dirs = store, spaces, rules, dirs
        self._lock = threading.RLock()  # one move, delete or recovery at a time
        self.detach_jobs: Callable[[list[str]], object] | None = None  # set by the server: detaches the scheduled jobs of chats that were deleted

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
                    self._move(conv, ws, rollback=True)
                except BaseException:
                    if self._holds_nothing(ws):
                        self._to_trash(ws)  # no empty project is left behind by a move that failed
                    else:
                        sourcelog.write("workspaces", "create.kept", workspace=ws)  # the chat's folder is in it: the cut-off move is finished at the next start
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
        return self._move(conv, to, rollback=False)

    def _move(self, conv: str, to: str, rollback: bool) -> dict:
        """The move. With `rollback`, a move that fails part way is undone (the chat's folder and workspace go back) so a caller that then discards `to`
        loses nothing; if the undo fails too, the intent stays open and `recover()` finishes the move forward."""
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
            before = self.store.get_many("conversations", [conv])[0]
            was_cwd = before.get("cwd") if before else None
            try:
                reset = self._finish(conv, current, to)
            except BaseException:
                if rollback and self.spaces.read(current) is not None:
                    try:
                        self._finish(conv, to, current)
                        self._restore_cwd(conv, current, was_cwd)
                    except (OSError, ValueError, LookupError) as error:
                        sourcelog.write("workspaces", "move.rollback_failed", conv=conv[:80], error=type(error).__name__)
                        # Move and undo both failed: readers must keep resolving the place the chat's folder is really in until `recover()` finishes the move,
                        # or the next write would make a fresh empty folder in the old place and strand files written meanwhile.
                        self.dirs.hold(conv, to if real_dir(self.dirs.chat_in(to, conv)) else current)
                    else:
                        self._journal({"op": "done", "id": move_id})
                raise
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
            fresh = self._fresh(conv, seconds(doc.get("lastModified")) if doc else None)
            try:
                return self.move(conv, fresh)
            except BaseException:
                self._tidy(fresh)
                raise

    def _fresh(self, conv: str, created: int | None) -> str:
        """A workspace for a chat that is leaving a project: one a stopped earlier try already made for it (still empty), or a new one."""
        base = implicit_slug(conv)
        for ws in self.spaces.ids():
            record = self.spaces.read(ws)
            if (ws == base or ws.startswith(base + "-")) and record is not None and not record.project and record.name == "Chat" and self._holds_nothing(ws):
                return ws
        return self.spaces.create_implicit(conv, created)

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

    def _restore_cwd(self, conv: str, ws: str, cwd: object) -> None:
        """The undo of a move: the forward move dropped the chat's `cwd` (an attached folder the new project lacks), so put it back."""
        doc = self.store.get_many("conversations", [conv])[0]
        if doc is not None and isinstance(cwd, str) and cwd and doc.get("cwd") != cwd:
            with self.rules.moving(conv, ws):
                self.store.put("conversations", [{**doc, "cwd": cwd}])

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
        if record is not None and not record.project and self._holds_nothing(ws):
            self._to_trash(ws)

    def keeps_jobs(self, ws: str) -> bool:
        """After a chat is deleted: is this workspace STILL a project (named, an attached folder, or two or more chats left)? Then the deleted chat's
        scheduled jobs stay in its `jobs/`; otherwise (it would be invisible and never tidied) they go to `me/jobs/`."""
        record = self.spaces.read(ws) if WORKSPACE_ID.fullmatch(ws) and ws != ME else None
        return record is not None and (record.project or bool(self.spaces.folders(ws)) or len(self._chats(ws)) >= 2)

    def _holds_nothing(self, ws: str) -> bool:
        """No folder, no chat of any kind pointing at it and no chat folder on disk: trashing it loses nothing."""
        if self.spaces.read(ws) is None or self.spaces.folders(ws) or any(self.store.query("conversations", "workspaceId", "eq", ws)):
            return False
        chats, jobs = self.dirs.workspace_chats(ws), self.dirs.workspace(ws) / "jobs"
        return not (chats.is_dir() and any(chats.iterdir())) and not (jobs.is_dir() and any(jobs.iterdir()))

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
                if isinstance(conv, str) and isinstance(to, str) and self.spaces.read(to) is None:
                    sourcelog.write("workspaces", "move.recover_skipped", conv=conv[:80], reason="target_gone")  # the chat stays where it is: nothing is moved into a missing project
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
            chats = self._chats(ws)
            listed = {d["id"] for d in chats}
            held = self.dirs.workspace_chats(ws)
            # a folder left by a chat that was deleted does not block the delete: its live jobs go to me/jobs/ below, the rest goes to trash with the project
            if (held.is_dir() and any(p.name not in listed and self.store.get_many("conversations", [p.name])[0] is not None for p in held.iterdir())) or any(
                d.get("id") not in listed and RUN_CHAT.fullmatch(str(d.get("id"))) is None for d in self.store.query("conversations", "workspaceId", "eq", ws)
            ):
                raise WorkspaceError("this project still holds a task's chat or chat folders that are not in the chat list: nothing was deleted")
            leftover = [p.name for p in held.iterdir() if p.name not in listed] if held.is_dir() else []
            if leftover and self.detach_jobs is not None:
                self.detach_jobs(leftover)  # the jobs of chats deleted earlier are detached here, under this lock, before anything is trashed
            kept = 0
            for doc in chats:
                fresh = self._fresh(doc["id"], seconds(doc.get("lastModified")))
                try:
                    self.move(doc["id"], fresh)
                except BaseException:
                    self._tidy(fresh)
                    raise
                kept += 1
            try:  # LAST, so a chat move that fails leaves the project whole: its scheduled tasks (and any in a deleted chat's leftover folder) keep running from me/jobs/
                move_to_me(self.dirs, [*projects_jobs(self.dirs, ws), *leftover_jobs(self.dirs, ws, listed)])
            except JobMoveError as error:
                raise WorkspaceError(f"this project's scheduled tasks could not be moved to your own tasks, so the project was not deleted (its chats are already separate chats): {error}") from error
            return {"kept": kept, "trashed": self._to_trash(ws)}
