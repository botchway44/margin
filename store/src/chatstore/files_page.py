"""The Memory page's "Files" screens (memory v2 slice 7d): the files the model made in a chat's working folder, one file's saved versions, one version's text.

Read only, from the files where they are (nothing is moved, made or repaired by looking). A file's saved versions are the ones versions.py keeps; the file
itself is the latest. Names are checked the same way versions.py checks them, and no link is followed.
"""

from __future__ import annotations

import os
import stat
from collections.abc import Callable
from pathlib import Path

from .chatdirs import OWN_NAMES, ChatDirs
from .jobguard import _fold
from .memory_files import BadRequest, NotFound
from .memory_page import _conv
from .version_hook import work_file
from .versions import HISTORY, NoVersion, VersionError, Versions, parts_of

SOURCES_FILE = ".sources.jsonl"  # browser_files.SOURCES (not imported: that module needs this one's folder rules, not the other way)
MAX_FILES = 2000
VIEW_BYTES = 200_000  # one file or version shown on a page; a longer one is cut and says so
_OWN = frozenset(_fold(n) for n in OWN_NAMES)


def _chat_folder(dirs: ChatDirs, conv: str) -> Path | None:
    """The chat's folder, when it is a real folder (not a link)."""
    chat = dirs.chat(conv)
    try:
        return chat if chat.is_dir() and not chat.is_symlink() else None
    except OSError:
        return None


# own names that are files with an extension: the app's writers leave `<name>.tmp` and `<name>.<hex>.tmp` beside them (safefile.write_private), and a
# set-aside copy is `<name>.bad`; each is as private as the file itself
_OWN_FILES = tuple(f"{n}." for n in _OWN if "." in n and not n.startswith("."))


def _top_ok(name: str) -> bool:
    """A top-level name in the chat folder that is a work file or folder: not one of the app's own names or a temp or set-aside copy of one
    (`rules.md.tmp`, `notes.jsonl.<hex>.tmp`), not `work` (listed on its own), not a pin file."""
    folded = _fold(name)
    return folded not in _OWN and not folded.startswith("pins.") and not folded.startswith(_OWN_FILES)


def _walk(root: Path, top_ok: Callable[[str], bool]) -> list[tuple[str, int, float]]:
    found: list[tuple[str, int, float]] = []
    stack: list[tuple[Path, list[str]]] = [(root, [])]
    while stack and len(found) < MAX_FILES:
        here, names = stack.pop()
        try:
            entries = sorted(os.scandir(here), key=lambda e: e.name)
        except OSError:
            continue
        for entry in entries:
            if _fold(entry.name) == HISTORY or (not names and not top_ok(entry.name)) or entry.name == SOURCES_FILE:
                continue  # (a downloads folder's `.sources.jsonl` is the store's own bookkeeping, not a file of the chat)
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISDIR(info.st_mode):
                stack.append((Path(entry.path), [*names, entry.name]))
            elif stat.S_ISREG(info.st_mode):
                found.append(("/".join([*names, entry.name]), info.st_size, info.st_mtime))
    return found


def _places(chat: Path) -> list[tuple[Versions, str, Callable[[str], bool]]]:
    """Where a chat's work files are: its work/ folder (shown as `work/<name>`) and the top of its own folder (older files, shown as `<name>`)."""
    work = chat / "work"
    found: list[tuple[Versions, str, Callable[[str], bool]]] = [(Versions(chat), "", _top_ok)]
    if work.is_dir() and not work.is_symlink():
        found.append((Versions(work), "work/", lambda _name: True))
    return found


def files(dirs: ChatDirs, conv: object) -> dict[str, object]:
    chat_id = _conv(conv)
    chat = _chat_folder(dirs, chat_id)
    if chat is None:
        return {"files": [], "more": False}
    rows: list[dict[str, object]] = []
    for versions, prefix, top_ok in _places(chat):
        live = {rel: (size, mtime) for rel, size, mtime in _walk(versions.root, top_ok)}
        if not prefix:
            live = {rel: v for rel, v in live.items() if _fold(rel.split("/")[0]) != "work"}
        try:
            tracked = set(versions.tracked())
        except OSError:
            tracked = set()
        if not prefix:  # the top of the chat folder: its own names and `work` are not files made here (work/ has its own place)
            tracked = {rel for rel in tracked if _top_ok(rel.split("/")[0]) and _fold(rel.split("/")[0]) != "work"}
        for rel in set(live) | tracked:
            try:
                saved = len(versions.listing(rel)) if rel in tracked else 0
            except VersionError:
                saved = 0
            size, mtime = live.get(rel, (0, 0.0))
            rows.append({"path": prefix + rel, "present": rel in live, "size": size, "modified": int(mtime * 1000), "saved": saved})
    rows.sort(key=lambda r: -int(str(r["modified"])))
    return {"files": rows[:MAX_FILES], "more": len(rows) > MAX_FILES}


def _checked(dirs: ChatDirs, conv: object, path: object) -> tuple[Versions, str]:
    """The history of one named work file: only a name version_hook.work_file accepts (never rules.md, pins, episodes, notebook, jobs ...)."""
    chat_id = _conv(conv)
    if not isinstance(path, str):
        raise BadRequest("that is not a file")
    chat = _chat_folder(dirs, chat_id)
    if chat is None:
        raise NotFound("this chat has no work files")
    try:
        parts_of(path)
    except VersionError as error:
        raise BadRequest("that is not a file of this chat") from error
    found = work_file(dirs, os.path.join(os.path.realpath(chat), path))
    if found is None:
        raise BadRequest("that is not a file of this chat")
    return Versions(found[0]), found[1]


def file(dirs: ChatDirs, conv: object, path: object) -> dict[str, object]:
    versions, rel = _checked(dirs, conv, path)
    try:
        saved = versions.listing(rel)
    except VersionError as error:
        raise NotFound("that file is gone") from error
    latest = versions.read_latest(rel, 0)
    if latest is None and not saved:
        raise NotFound("that file is gone")
    rows = [{"number": s.number, "size": s.size, "time": int(s.time * 1000), "archived": s.archived, "call": s.tool_call} for s in reversed(saved)]
    return {"path": path, "present": latest is not None, "size": latest[2] if latest else 0, "modified": int(latest[3] * 1000) if latest else 0, "latest": (saved[-1].number + 1) if saved else 1, "versions": rows}


def version(dirs: ChatDirs, conv: object, path: object, number: object) -> dict[str, object]:
    """One saved version's text (`number` a whole number), or the file as it is now (`latest`). Binary content is not shown as text."""
    versions, rel = _checked(dirs, conv, path)
    if number == "latest":
        found = versions.read_latest(rel, VIEW_BYTES)
        if found is None:
            raise NotFound("that file is gone")
        data, cut, size, modified = found
        n = None
    elif isinstance(number, str) and number.isascii() and number.isdigit():
        n = int(number)
        try:
            data, cut = versions.read(rel, n, VIEW_BYTES)
            info = next((s for s in versions.listing(rel) if s.number == n), None)
        except NoVersion as error:
            raise NotFound(str(error)) from error
        except VersionError as error:
            raise BadRequest("that is not a version of this chat") from error
        size, modified = (info.size, info.time) if info else (len(data), 0.0)
    else:
        raise BadRequest("that is not a version")
    text, binary = _text(data, cut)
    return {"path": path if isinstance(path, str) else rel, "number": n, "text": "" if binary else text, "binary": binary, "cut": cut, "size": size, "time": int(modified * 1000)}


def _text(data: bytes, cut: bool) -> tuple[str, bool]:
    """(text, binary). A cut may fall inside a character, so up to three bytes are dropped from the end of a cut file before it counts as not text."""
    for drop in range(4 if cut else 1):
        try:
            text = (data[: len(data) - drop] if drop else data).decode("utf-8")
        except UnicodeDecodeError:
            continue
        return ("", True) if "\x00" in text else (text, False)
    return "", True
