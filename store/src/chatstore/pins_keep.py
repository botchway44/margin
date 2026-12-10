"""The ladder for a pin: Keep for this project, Keep for all chats (docs/plans/workspaces.md section 8, slice 7; pins.md P8).

A pin is chat level. Pressing **Keep for this project** appends its words to the project's `notes.md` (only in a project: a workspace the person made a project, or one that has a
folder attached); **Keep for all chats** appends them to `me/notes.md`. Nothing moves up without a press: no observer, rule or job calls this module, only the page's button
through `POST /api/pins/keep`. The words are copied, the pin stays where it is.

Each line ends with `<!-- pin <chat>/<pin id> -->`, so pressing twice adds nothing twice and the page can say a pin is already kept. The whole file is copied to its `history/`
folder (the project's, or `me/history/`) before it is changed, and the new text is written atomically (owner-only, never through a link). Only the chat's OWN workspace is
reached: it is found from the chat id, never from a name the request sends. The model's file tools can edit the same files without a lock; a lost update there is the same as
two people saving one file (as memory_notes.py).
"""

from __future__ import annotations

import hashlib
import threading
import time
from pathlib import Path

from . import sourcelog
from .chatdirs import ChatDirs, check_id
from .limits import ME_NOTE_MAX_CHARS
from .memory_scopes import inside, placement
from .pins import BadPin, NoSuchPin, PinsFull, PinStore
from .safefile import write_private
from .workspace_notes import TEMPLATE, ensure

TARGETS = ("project", "me")
HEADING = "## Kept from chats"
_LOCK = threading.Lock()


def _marker(conv: str, pid: str) -> str:
    return f"<!-- pin {conv}/{pid} -->"


def _target_file(dirs: ChatDirs, conv: str, target: str) -> tuple[Path, Path]:
    """-> (the notes file, the folder its old copies go to) for this chat. Refuses `project` when the chat is not in a project."""
    if target == "me":
        dirs.ensure_me()
        return dirs.me_file("notes.md"), dirs.me_history()
    place = placement(dirs, conv)
    if not place.project or place.directory is None:
        raise BadPin("This chat is not in a project. Make it a project first.")
    if ensure(place.directory) is None:
        raise PinsFull("The project's notes could not be opened.")
    return place.directory / "notes.md", place.directory / "history"


def _read(path: Path) -> str:
    if path.is_symlink():
        raise PinsFull("The notes file is a link, so it was left alone.")
    return path.read_text(encoding="utf-8", errors="replace") if path.exists() else ""


def state(dirs: ChatDirs, conv: object) -> dict:
    """What the page needs to draw the ladder: whether the chat is in a project, and which pins are already in which notes -> {project, kept: {pin id: [target, ...]}}."""
    conv = check_id(conv)
    place = placement(dirs, conv)
    found: dict[str, list[str]] = {}
    sources = [("me", dirs.me_file("notes.md"))] + ([("project", place.directory / "notes.md")] if place.project and place.directory is not None else [])
    for name, path in sources:
        if path.is_symlink() or not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            head, mark, tail = line.rpartition("<!-- pin ")
            if mark and tail.endswith(" -->") and tail[:-4].startswith(conv + "/"):
                found.setdefault(tail[:-4].split("/", 1)[1], []).append(name)
    return {"project": place.project, "kept": found}


def keep(dirs: ChatDirs, pins: PinStore, conv: object, pid: object, target: object) -> dict:
    """Copy one ACTIVE pin's words into the project's notes.md or me/notes.md, once. -> {outcome: kept|already, to, file}."""
    conv = check_id(conv)
    if target not in TARGETS or not isinstance(target, str):
        raise BadPin("Say where to keep it: this project or all chats.")
    pin = next((p for p in pins.read(conv)["pins"] if p["id"] == pid), None)
    if pin is None:
        raise NoSuchPin("That pin is not in this chat's list.")
    path, history = _target_file(dirs, conv, target)
    mark = _marker(conv, str(pid))
    with _LOCK:
        text = _read(path)
        if mark in text:
            return {"outcome": "already", "to": target, "file": str(path)}
        base = text if text.strip() else (TEMPLATE if target == "project" else "")
        if target == "project":
            base = base.rstrip("\n") + ("\n\n" + HEADING + "\n" if HEADING not in base else "\n")
        else:
            base = base.rstrip("\n") + ("\n" if base.strip() else "")
        words = pin["text"].replace("<!--", "").replace("-->", "")  # a pin that quotes a marker must not look already kept
        grown = f"{base}- {words} {mark}\n"
        if len(grown) > ME_NOTE_MAX_CHARS:
            raise PinsFull(f"Those notes would be over {ME_NOTE_MAX_CHARS:,} characters. Tidy them first, then keep this pin.")
        if text.strip():
            history.mkdir(mode=0o700, parents=True, exist_ok=True)
            write_private(history / f"notes-{time.strftime('%Y%m%dT%H%M%S')}-{hashlib.sha256(text.encode()).hexdigest()[:8]}.md", text.encode("utf-8"))
        if path.exists() and not inside(path, path.parent):
            raise PinsFull("The notes file is not a plain file, so it was left alone.")
        write_private(path, grown.encode("utf-8"))
    sourcelog.write("pins", "pin.keep", conv=conv, pin=str(pid), to=target)
    return {"outcome": "kept", "to": target, "file": str(path)}
