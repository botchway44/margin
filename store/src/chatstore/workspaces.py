"""The workspace records (docs/plans/workspaces.md sections 4.1, 4.2, 6.3, 6.8): who a chat belongs to, and the files that say so.

    workspaces/<ws>/workspace.json   {id, name, project, created, colour}   store only
    workspaces/<ws>/folders.json     {version, folders: [{path, label, added, access}]}   store only
    workspaces/<ws>/WORKSPACE.md     a view, made by code, rebuilt from the two files above

A chat made with no workspace gets an implicit one (`c-<8 hex>`), in the same call that makes the conversation (`ConversationRules`,
which `Store` runs on every conversation it is asked to write). An implicit workspace holds only the record, the view and the chat, so
the chat sees exactly what a chat saw before workspaces. A project is a workspace the person named, or gave a folder.

Paths come from `ChatDirs`; this module names none of its own. Files are written whole (a temp file, then a rename), never in place.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
import unicodedata
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from .chatdirs import RESERVED_WORKSPACES, RUN_CHAT, SAFE_ID, WORKSPACE_ID, BadChatId, ChatDirs, check_id
from . import sourcelog
from .folderguard import contained
from .db import Store

ME = "me"  # the workspaceId of a run chat whose job lives in me/jobs/
ACCESS_LEVELS = ("ask", "always")
MAX_FOLDERS = 50  # attached folders in one workspace
_FOLDERS_LOCK = threading.Lock()  # one writer of folders.json at a time (a read, a change, a whole-file write)
VIEW_MARK = "<!-- made by Margin: rebuilt from workspace.json and folders.json; edits here are lost -->"


class WorkspaceError(ValueError):
    pass


@dataclass(frozen=True)
class Workspace:
    id: str
    name: str
    project: bool
    created: int | None
    colour: str | None = None


@dataclass(frozen=True)
class AttachedFolder:
    path: str
    label: str
    added: int | None
    access: str = "ask"


def slugify(name: str) -> str:
    """A readable folder name from a project name: lower case, [a-z0-9-], at most 40 characters, never a reserved word."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")[:40].strip("-")
    return slug if slug and slug not in RESERVED_WORKSPACES else "project"


def implicit_slug(conv: str) -> str:
    """`c-` and the first 8 hex digits of the chat id; an id that does not start with 8 hex digits gets 8 digits of its own hash."""
    head = conv[:8].lower()
    return f"c-{head}" if re.fullmatch(r"[0-9a-f]{8}", head) else f"c-{hashlib.sha1(conv.encode()).hexdigest()[:8]}"


def seconds(value: object) -> int | None:
    """A `lastModified` (the page writes milliseconds) as whole seconds, for the `created` of a workspace."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(value) // 1000 if value > 10**11 else int(value)


def exact_names(folder: Path) -> set[str]:
    try:
        return set(os.listdir(folder))
    except OSError:
        return set()


def name_taken(path: Path, src: Path | None = None) -> bool:
    """Is this name taken in its folder? Names that differ only in case count as the same, because on a disk that ignores case they ARE the same
    (and on one that does not, two workspaces that differ only in case would break the day the folder is copied). `src` is a folder being renamed
    to `path`: its own name does not count (NOTES.md to notes.md)."""
    folded = path.name.casefold()
    for name in exact_names(path.parent):
        if name.casefold() == folded and not (src is not None and src.parent == path.parent and name == src.name):
            return True
    return os.path.lexists(path) and not (src is not None and os.path.lexists(src) and os.path.samefile(src, path))


def folder_label(path: str) -> str:
    return re.sub(r"[^A-Za-z0-9._ -]+", "-", Path(path).name).strip(" -.")[:60] or "folder"


def write_whole(path: Path, text: str) -> None:
    """A temp file, then a rename: a crash leaves the old file or the new one, never half."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with open(temp, "w", encoding="utf-8") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, path)


def record_text(record: Workspace) -> str:
    return json.dumps({"id": record.id, "name": record.name, "project": record.project, "created": record.created, "colour": record.colour}, indent=1) + "\n"


def folders_text(folders: list[AttachedFolder]) -> str:
    return json.dumps({"version": 1, "folders": [{"path": f.path, "label": f.label, "added": f.added, "access": f.access} for f in folders]}, indent=1) + "\n"


def view_text(record: Workspace, folders: list[AttachedFolder]) -> str:
    kind = "project" if record.project else "chat"
    lines = [VIEW_MARK, f"# {record.name}", "", f"This is a {kind} workspace (`{record.id}`).", ""]
    if folders:
        lines += ["## Attached folders", ""] + [f"- {f.label}: {f.path}" for f in folders] + [""]
    lines += ["Notes about this workspace are in notes.md and notes/ (a project only). Each chat has its own folder in chats/.", ""]
    return "\n".join(lines)


def unique_label(label: str, taken: list[str]) -> str:
    if label not in taken:
        return label
    number = 2
    while f"{label}-{number}" in taken:
        number += 1
    return f"{label}-{number}"


def build_folders(paths: list[str], added: int | None, access: str = "ask") -> list[AttachedFolder]:
    labels: list[str] = []
    found: list[AttachedFolder] = []
    for path in paths:
        label = unique_label(folder_label(path), labels)
        labels.append(label)
        found.append(AttachedFolder(path, label, added, access))
    return found


def parse_record(text: str) -> Workspace | None:
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    ident, name, project, created, colour = data.get("id"), data.get("name"), data.get("project"), data.get("created"), data.get("colour")
    if not isinstance(ident, str) or not isinstance(name, str) or not isinstance(project, bool):
        return None
    return Workspace(ident, name, project, created if isinstance(created, int) else None, colour if isinstance(colour, str) else None)


def parse_folders(text: str) -> list[AttachedFolder]:
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return []
    items = data.get("folders") if isinstance(data, dict) else None
    found: list[AttachedFolder] = []
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and isinstance(item.get("path"), str) and isinstance(item.get("label"), str):
            added, access = item.get("added"), item.get("access")
            found.append(AttachedFolder(item["path"], item["label"], added if isinstance(added, int) else None, access if access in ACCESS_LEVELS else "ask"))
    return found


def attached_workspace(base: Path, folder: Path) -> str | None:
    """The workspace under `base` that has this folder attached (the first, by name), or None. Reads only."""
    if not base.is_dir():
        return None
    want = os.path.realpath(folder)
    for space in sorted(base.iterdir()):
        if WORKSPACE_ID.fullmatch(space.name) and (space / "workspace.json").is_file():
            try:
                attached = parse_folders((space / "folders.json").read_text(encoding="utf-8"))
            except OSError:
                continue
            if any(os.path.realpath(f.path) == want for f in attached):
                return space.name
    return None


class Workspaces:
    def __init__(self, dirs: ChatDirs, home: Path | None = None) -> None:
        self.dirs = dirs
        self.home = home if home is not None else Path.home()

    # ---- reading ----

    def read(self, ws: str) -> Workspace | None:
        try:
            return parse_record((self.dirs.workspace(ws) / "workspace.json").read_text(encoding="utf-8"))
        except (OSError, BadChatId):
            return None

    def exists(self, ws: object) -> bool:
        return ws == ME or (isinstance(ws, str) and WORKSPACE_ID.fullmatch(ws) is not None and self.read(ws) is not None)

    def folders(self, ws: str) -> list[AttachedFolder]:
        try:
            return parse_folders((self.dirs.workspace(ws) / "folders.json").read_text(encoding="utf-8"))
        except (OSError, BadChatId):
            return []

    def ids(self) -> list[str]:
        base = self.dirs.workspaces
        return sorted(p.name for p in base.iterdir() if WORKSPACE_ID.fullmatch(p.name) and (p / "workspace.json").is_file()) if base.is_dir() else []

    def find_by_folder(self, folder: Path) -> str | None:
        """The workspace that has this folder attached (the first, by name), or None."""
        return attached_workspace(self.dirs.workspaces, folder)

    # ---- writing ----

    def _taken(self, slug: str) -> bool:
        return name_taken(self.dirs.workspace(slug))

    def unique_slug(self, base: str, taken: set[str] | None = None) -> str:
        slug, number = base, 1
        while self._taken(slug) or (taken is not None and slug in taken):
            number += 1
            slug = f"{base[: 40 - len(str(number)) - 1]}-{number}"
        return slug

    def create(self, slug: str, name: str, project: bool, folders: list[str] | None = None, created: int | None = None, access: str = "ask") -> str:
        """Write a workspace's records under exactly this id. Refuses a bad or reserved id and one that already exists."""
        if not WORKSPACE_ID.fullmatch(slug) or slug in RESERVED_WORKSPACES:
            raise WorkspaceError(f"{slug!r} cannot be a workspace id")
        self.dirs.workspaces.mkdir(parents=True, exist_ok=True)
        try:
            if name_taken(self.dirs.workspace(slug)):
                raise FileExistsError(slug)
            os.mkdir(self.dirs.workspace(slug))  # the claim: only one caller can make the folder, so two chats can never share a workspace by accident
        except FileExistsError:
            raise WorkspaceError(f"workspace {slug} already exists") from None
        try:
            self.write_records(Workspace(slug, name, project, created), build_folders([str(f) for f in folders or []], created, access) if folders else [])
        except BaseException:
            shutil.rmtree(self.dirs.workspace(slug), ignore_errors=True)  # only this call made it: never leave a claimed folder with no record
            raise
        return slug

    def write_records(self, record: Workspace, folders: list[AttachedFolder]) -> None:
        base = self.dirs.workspace(record.id)
        write_whole(base / "workspace.json", record_text(record))
        if folders:
            write_whole(base / "folders.json", folders_text(folders))
        write_whole(base / "WORKSPACE.md", view_text(record, folders))

    def attach(self, ws: str, folder: str | Path, access: str = "ask") -> AttachedFolder:
        """Attach a folder to a workspace at a level (`ask` or `always`), or change the level of one already attached. The folder is stored
        by its real path. Refused: a workspace that does not exist (`me` has none), a folder that is not there, the whole disk, and
        anything inside the data folder. Attaching makes the folder a working folder of the project; `always` also lets its chats use it
        without asking (the guard reads this file, folderguard.py)."""
        if access not in ACCESS_LEVELS:
            raise WorkspaceError("access is ask or always")
        record = self.read(ws) if isinstance(ws, str) and ws != ME else None
        if record is None:
            raise WorkspaceError("no such workspace")
        raw = str(folder)
        if not raw.startswith("/") or "\x00" in raw:
            raise WorkspaceError("send the folder's full path")
        real = os.path.realpath(raw)
        if not os.path.isdir(real):
            raise WorkspaceError("that is not a folder")
        if real == "/":
            raise WorkspaceError("the whole disk cannot be attached")
        if inside(real, self.dirs.root) or contained(real, self.dirs.root):
            raise WorkspaceError("Margin's own data folder can never be attached")
        if contained(self.dirs.root, real):
            raise WorkspaceError("a folder that holds Margin's own data folder cannot be attached: pick the project's own folder")
        if real == os.path.realpath(self.home):
            raise WorkspaceError("your whole home folder cannot be attached: pick the project's own folder")
        with _FOLDERS_LOCK:
            current = self.folders(ws)
            for index, item in enumerate(current):
                if os.path.realpath(item.path) == real:
                    current[index] = AttachedFolder(item.path, item.label, item.added, access)
                    found = current[index]
                    break
            else:
                if len(current) >= MAX_FOLDERS:
                    raise WorkspaceError("too many attached folders: detach some first")
                found = AttachedFolder(real, unique_label(folder_label(real), [f.label for f in current]), int(time.time()), access)
                current.append(found)
            self.write_records(record, current)
        return found

    def detach(self, ws: str, folder: str | Path) -> AttachedFolder:
        """Take a folder off a workspace (its grant goes with it: the grant IS the entry in folders.json). The folder itself is never touched; the
        workspace's notes about it (`notes/<label>.md`) move to `history/`. Refused when the folder is not attached."""
        record = self.read(ws) if isinstance(ws, str) and ws != ME else None
        if record is None:
            raise WorkspaceError("no such workspace")
        want = os.path.realpath(str(folder))
        with _FOLDERS_LOCK:
            current = self.folders(ws)
            gone = next((f for f in current if os.path.realpath(f.path) == want or f.path == str(folder)), None)
            if gone is None:
                raise WorkspaceError("that folder is not attached to this project")
            left = [f for f in current if f is not gone]
            if not left:
                (self.dirs.workspace(ws) / "folders.json").unlink(missing_ok=True)  # first: a stop after this never leaves the grant on disk with the view saying "none"
            self.write_records(record, left)
        note = self.dirs.workspace(ws) / "notes" / f"{gone.label}.md"
        if note.is_file() and not note.is_symlink():
            history = self.dirs.workspace(ws) / "history"
            history.mkdir(exist_ok=True)
            target = history / f"{gone.label}-{int(time.time())}.md"
            if not os.path.lexists(target):
                os.replace(note, target)
        return gone

    def rename(self, ws: str, name: str, project: bool = True) -> Workspace:
        """Give a workspace a name and make it a project (or just rename a project). The id (its folder name) stays."""
        record = self.read(ws) if isinstance(ws, str) and ws != ME else None
        if record is None:
            raise WorkspaceError("no such workspace")
        clean = " ".join(name.split()) if isinstance(name, str) and "\n" not in name and "\r" not in name else ""
        if not clean or len(clean) > 80:
            raise WorkspaceError("a project name is one line, 1 to 80 characters")
        updated = Workspace(record.id, clean, project or record.project, record.created, record.colour)
        self.write_records(updated, self.folders(ws))
        return updated

    def create_project(self, name: str, folders: list[Path] | None = None, created: int | None = None) -> str:
        slug = self.unique_slug(slugify(name))
        return self.create(slug, name.strip() or slug, True, [str(f) for f in folders or []], created)

    def create_implicit(self, conv: str, created: int | None = None) -> str:
        """The implicit workspace of a new chat. Two chats made at the same moment whose ids start alike may pick the same name: the one that loses
        looks again (the name is taken by then)."""
        for _ in range(8):
            slug = self.unique_slug(implicit_slug(check_id(conv)))
            try:
                return self.create(slug, "Chat", False, None, created)
            except WorkspaceError:
                continue
        raise WorkspaceError("could not find a free workspace name")


def _same_case(text: str) -> str:
    """Return text with casefold applied on macOS (case-insensitive filesystem), unchanged elsewhere."""
    return text.casefold() if sys.platform == "darwin" else text


def inside(path: str, root: Path) -> bool:
    """Is `path` the data folder or anything under it, by its text or by where it really leads (a link, `..`, the old folder name)?
    Case-insensitive on macOS."""
    if not path.strip():
        return False
    text = os.path.abspath(os.path.expanduser(path))
    for candidate in (text, os.path.realpath(text)):
        for base in {str(root), os.path.realpath(root)}:
            c = _same_case(candidate)
            b = _same_case(base)
            if c == b or c.startswith(b.rstrip("/") + "/"):
                return True
    return False


class ConversationRules:
    """What the store does to a conversation as it is written (`Store.bind_rules`), so no way of making a chat can skip it.

    * `workspaceId`: a NEW conversation gets one (the one it names, which must exist, or a new implicit workspace; a run chat takes its
      job's chat's workspace, or `me`). A conversation already stored keeps its own: saving never moves a chat. One stored from before
      workspaces keeps having none until `workspaces_migrate.py` decides where it goes.
    * a chat the person moves (`moving`): the one case a stored conversation's workspace changes, and only inside that block.
    * `cwd`: a folder inside the data folder is never stored. Empty means "the chat's own work/ folder", which the resolver knows.
    """

    def __init__(self, store: Store, spaces: Workspaces, parent_of: Callable[[str], str | None] | None = None) -> None:
        self.store, self.spaces, self.parent_of = store, spaces, parent_of
        self._known: dict[str, str] = {}
        self._generation: int = 0
        self._lock = threading.Lock()
        self._moving = threading.local()  # per thread: {chat: workspace} while a move writes the chat
        self._mine = threading.local()  # per thread: the implicit workspaces THIS thread's `prepare` made, so another thread's write or delete cannot reset them

    @property
    def created(self) -> list[str]:
        """The implicit workspaces this thread's last `prepare` made (taken back by `discard` if its write fails)."""
        made: list[str] | None = getattr(self._mine, "made", None)
        if made is None:
            made = self._mine.made = []
        return made

    @created.setter
    def created(self, value: list[str]) -> None:
        self._mine.made = value

    @contextmanager
    def moving(self, conv: str, ws: str) -> Iterator[None]:
        """Inside this block, writing the chat's conversation gives it workspace `ws` (workspace_ops.py: the one place a chat changes workspace)."""
        held: dict[str, str] | None = getattr(self._moving, "held", None)
        if held is None:
            held = self._moving.held = {}
        held[conv] = ws
        try:
            yield
        finally:
            held.pop(conv, None)

    def workspace_of(self, conv: str) -> str | None:
        """The lookup `ChatDirs.bind_workspaces` wants: a chat's `workspaceId`, read from its conversation and remembered until the store
        writes or deletes that conversation (`changed`); a read that overlapped a change is not remembered."""
        with self._lock:
            if conv in self._known:
                return self._known[conv]
            generation = self._generation
        found = self.store.get_many("conversations", [conv])[0]
        ws = found.get("workspaceId") if found else None
        if isinstance(ws, str):
            with self._lock:
                if self._generation == generation:
                    self._known[conv] = ws
            return ws
        return None

    def changed(self, ids: list[str] | None) -> None:
        """The store wrote or deleted these conversations (None: any of them): forget what was remembered about them."""
        self.created = []  # the write that made them went through: nothing to take back any more
        with self._lock:
            self._generation += 1
            if ids is None:
                self._known.clear()
            else:
                for conv in ids:
                    self._known.pop(conv, None)

    def workspace_for_new(self, doc: dict) -> str:
        conv = check_id(doc.get("id"))
        wanted = doc.get("workspaceId")
        created = seconds(doc.get("lastModified"))
        parts = RUN_CHAT.fullmatch(conv)
        if wanted is not None:
            if not isinstance(wanted, str) or not self.spaces.exists(wanted) or (wanted == ME and parts is None):
                raise ValueError("workspace does not exist")
            return wanted
        if parts is not None:
            try:
                parent = self.parent_of(parts.group(1)) if self.parent_of is not None else None
            except (LookupError, ValueError):  # a job the schedule does not know
                parent = None
            if parent:
                found = self.store.get_many("conversations", [parent])[0]
                ws = found.get("workspaceId") if found else None
                if isinstance(ws, str):
                    return ws
            return ME
        ws = self.spaces.create_implicit(conv, created)
        self.created.append(ws)
        return ws

    def discard(self) -> None:
        """The write failed: take back the implicit workspaces `prepare` just made (only while they still hold nothing but their records)."""
        made, self.created = self.created, []
        for ws in made:
            base = self.spaces.dirs.workspace(ws)
            try:
                names = {p.name for p in base.iterdir()}
                if names <= {"workspace.json", "folders.json", "WORKSPACE.md"}:
                    for name in names:
                        (base / name).unlink()
                    base.rmdir()
            except OSError:
                pass

    def prepare(self, docs: list[dict], stored: dict[str, dict]) -> list[dict]:
        self.created = []
        out: list[dict] = []
        for doc in docs:
            doc = dict(doc)
            conv = doc.get("id")
            old = stored.get(conv) if isinstance(conv, str) else None
            if not isinstance(conv, str) or not SAFE_ID.fullmatch(conv):
                pass  # an id that is not a plain id (never a path) has no folder to place; the page only ever makes plain ones
            elif conv in (getattr(self._moving, "held", None) or {}):
                doc["workspaceId"] = self._moving.held[conv]
            elif old is None:
                doc["workspaceId"] = self.workspace_for_new(doc)
            elif "workspaceId" in old:
                doc["workspaceId"] = old["workspaceId"]
            else:
                doc.pop("workspaceId", None)  # not moved here: the migration (or a move) is the only way to place a chat that has none
            cwd = doc.get("cwd")
            if isinstance(cwd, str) and inside(cwd, self.spaces.dirs.root):
                del doc["cwd"]
                sourcelog.write("workspaces", "conversation.cwd_dropped", conv=str(conv)[:80])  # the chat's own folder is used instead; the path is not logged
            out.append(doc)
        return out
