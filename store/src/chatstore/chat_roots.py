"""The folders a chat works in, as the Files panel lists and opens them (C-497). Every route here is the PAGE's (the page token, never the model's read channel).

    GET /api/artifacts/roots?chat=<id>
        {chat, roots: [{key, label, path, access, attached, isCwd, status, own}], leftOut: {count, reasons}}
    GET /api/artifacts/rootdir?chat=<id>&root=<key>&path=<rel>&hidden=0|1
        {chat, root, path, entries: [{name, kind, type, size, modified, rel, open}], more, moreAtLeast, hiddenCount}
    GET /api/artifacts/rootfile?chat=<id>&root=<key>&path=<rel>        the file's bytes, exactly as GET /api/artifacts/file answers for a chat's own file

The roots are what the model is told (memory_folders.chat_folders): the project's attached folders, then the chat's own `cwd` when it is an outside folder, and
first the chat's own work folder ("Made in this chat", key `chat`, no path: it is listed by /api/artifacts/dir). A folder that is gone is still a row (its
`status` says why, folderstate.py) with an empty key, because there is no way in. Folders chat_folders refuses (the whole disk, the home folder, the app's own
data folder, a folder holding it or inside it) are not rows; `leftOut` counts them and names why, so the panel can say so.

The page never sends a machine path. `root` is a key: 16 hex characters of sha256(chat id + the folder's real path). On EVERY request the roots are worked out
again from the chat's current record and the key must match one of them, so a folder taken off the project, a changed `cwd`, another chat's key or a made-up
key is a 404. `path` is checked like a file of a chat (versions.parts_of: no empty, `.` or `..` piece, no control character, capped length and depth; and no piece
that starts with `.`) and is a 400 when it fails; the folder is then reached piece by piece from the root's open folder with O_NOFOLLOW (dir_walk.py), the root
included, so a link as the root itself or in any folder below it is refused (a link in the path TO the root is resolved when the folders are worked out, and a root that changes there changes its key). Listing never opens or reads a file. Dotfiles (.git, .env), names that look like secrets, links, hard-linked files and
pipes are never rows, and opening refuses the same names. One folder per request: 500 rows, 10,000 looked at, honest `more` and `moreAtLeast`. Noise (file_noise.py,
workspace.SKIP_DIRS) is left out unless `hidden=1`. Nothing is logged here, so a private chat leaves no text. Viewing is the person reading their own folder: the
model's access (`ask` or `always`) does not change.
"""

from __future__ import annotations

import hashlib
import os
import unicodedata
from collections.abc import Callable
from pathlib import Path
from urllib.parse import parse_qs

from . import artifacts, dir_walk, file_noise, folderstate
from .artifacts import ArtifactError
from .chatdirs import ChatDirs, check_id
from .db import Store
from .folderguard import contained
from .jobguard import _fold
from .memory_folders import ChatFolder, chat_folders
from .versions import VersionError, parts_of
from .workspace import SKIP_DIRS, _looks_secret
from .workspaces import Workspaces

PREFIX = "@root/"
OWN_KEY = "chat"
OWN_LABEL = "Made in this chat"
_NO = "no such folder"
_SKIP = {_fold(name) for name in SKIP_DIRS}


def key_of(conv: str, real: Path | str) -> str:
    return hashlib.sha256(f"{conv}\0{real}".encode()).hexdigest()[:16]


def _shown(path: Path | str, home: Path | None) -> str:
    text = str(path)
    if home is not None:
        base = os.path.realpath(home)
        if text == base:
            return "~"
        if text.startswith(base + "/"):
            return "~" + text[len(base):]
    return text


def _cwd_of(store: Store, conv: str) -> str | None:
    found = store.get_many("conversations", [conv])
    row = found[0] if found else None
    cwd = row.get("cwd") if row is not None else None
    return cwd if isinstance(cwd, str) and cwd else None


def _refusal(path: str, dirs: ChatDirs, home: Path | None) -> str | None:
    """Why chat_folders leaves out a folder that IS a folder (None when it is not a folder at all, or is fine)."""
    if not path.startswith("/") or "\x00" in path:
        return None
    real = os.path.realpath(path)
    if not os.path.isdir(real):
        return None
    if real == "/":
        return "the whole disk"
    if home is not None and os.path.realpath(home) == real:
        return "your home folder"
    if contained(real, dirs.root) or contained(dirs.root, real):
        return "Margin's own data folder"
    return None


def folder_of(dirs: ChatDirs, store: Store, home: Path | None, conv: str, key: str) -> ChatFolder | None:
    """The folder the key names for THIS chat right now, or None. The roots are worked out again on every call."""
    if not key or key == OWN_KEY:
        return None
    for item in chat_folders(dirs, conv, _cwd_of(store, conv), home):
        if key_of(conv, item.path) == key:
            return item
    return None


def roots(dirs: ChatDirs | None, store: Store, home: Path | None, query: str) -> tuple[int, dict[str, object]]:
    """GET /api/artifacts/roots."""
    conv = parse_qs(query, keep_blank_values=True).get("chat", [""])[0]
    try:
        check_id(conv)
    except ValueError:
        return 400, {"error": "That is not a chat."}
    own: dict[str, object] = {"key": OWN_KEY, "label": OWN_LABEL, "path": "", "access": "always", "attached": False, "isCwd": False, "status": "ok", "own": True}
    if dirs is None:
        return 200, {"chat": conv, "roots": [own], "leftOut": {"count": 0, "reasons": []}}
    cwd = _cwd_of(store, conv)
    cwd_real = os.path.realpath(cwd) if cwd and cwd.startswith("/") and "\x00" not in cwd else None
    rows: list[dict[str, object]] = []
    listed = {item.path for item in chat_folders(dirs, conv, cwd, home)}
    for item in chat_folders(dirs, conv, cwd, home):
        rows.append({"key": key_of(conv, item.path), "label": item.label, "path": _shown(item.path, home), "access": item.access, "attached": item.attached,
                     "isCwd": str(item.path) == cwd_real, "status": folderstate.status(str(item.path)), "own": False})
    own["isCwd"] = cwd is None
    left: dict[str, int] = {}
    wanted: list[tuple[str, str, str, bool]] = []  # path, label, access, attached
    try:
        ws = dirs.workspace_of(conv)
    except ValueError:
        ws = None
    for attached in Workspaces(dirs, home).folders(ws) if ws is not None else []:
        wanted.append((attached.path, attached.label, attached.access, True))
    if cwd:
        wanted.append((cwd, Path(cwd).name or "folder", "always", False))
    seen: set[str] = set()
    for path, label, access, is_attached in wanted:
        real = os.path.realpath(path) if path.startswith("/") and "\x00" not in path else ""
        if not real or Path(real) in listed or real in seen:
            continue
        seen.add(real)
        why = _refusal(path, dirs, home)
        if why is not None:
            left[why] = left.get(why, 0) + 1
        else:  # gone, or not a folder: a row with no way in
            rows.append({"key": "", "label": label, "path": _shown(real, home), "access": access, "attached": is_attached, "isCwd": real == cwd_real,
                         "status": folderstate.status(real), "own": False})
    answer_left = {"count": sum(left.values()), "reasons": sorted(left)}
    return 200, {"chat": conv, "roots": [own, *rows], "leftOut": answer_left}


# more secret-looking names than the model-facing list: the person may read their own files, but a key or a password store is not shown by accident
_SECRET_NAME_PARTS = ("id_ecdsa", "id_dsa", "token.json", "service-account.json", "aws_credentials")
_SECRET_NAME_ENDS = (".keychain-db", ".kdbx", ".ppk", ".jks", ".keystore")


def _secret_looking(name: str) -> bool:
    """The macOS disk ignores letter case with full Unicode case folding (`ſecret` opens `secret`), so the name is folded the same way before it is judged."""
    folded = unicodedata.normalize("NFKC", name).casefold()
    return (
        _looks_secret(name)
        or _looks_secret(folded)
        or folded in _SECRET_NAME_PARTS
        or folded.endswith(_SECRET_NAME_ENDS)
        or (folded.startswith("id_") and not folded.endswith(".pub"))
    )


def _name_ok(name: str) -> bool:
    return dir_walk.plain_name(name) and not _secret_looking(name)


def checked_rel(rel: str) -> list[str]:
    """The pieces of a name inside an attached folder, or ArtifactError: the ONE fence listing (rootdir) and opening (rootfile) both run."""
    try:
        parts = parts_of(rel)
    except VersionError as error:
        raise ArtifactError(_NO) from error
    if not all(_name_ok(part) for part in parts):
        raise ArtifactError(_NO)
    return parts


def _args(query: str) -> tuple[str, str, str]:
    args = parse_qs(query, keep_blank_values=True)
    return args.get("chat", [""])[0], args.get("root", [""])[0], args.get("path", [""])[0]


class _Refused(Exception):
    def __init__(self, status: int, text: str) -> None:
        super().__init__(text)
        self.answer: tuple[int, dict[str, object]] = (status, {"error": text})


def _gate(dirs: ChatDirs | None, store: Store, home: Path | None, query: str) -> tuple[str, ChatFolder, list[str]]:
    """(chat, folder, pieces of `path`) or _Refused: 400 for a bad id or path, 404 for a key that is not one of this chat's roots now."""
    conv, key, rel = _args(query)
    try:
        check_id(conv)
    except ValueError:
        raise _Refused(400, "That is not a chat.") from None
    parts: list[str] = []
    if rel:
        try:
            parts = checked_rel(rel)
        except ArtifactError:
            raise _Refused(400, "That is not a folder of this chat.") from None
    found = folder_of(dirs, store, home, conv, key) if dirs is not None else None
    if found is None:
        raise _Refused(404, "No such folder.")
    return conv, found, parts


def listing(dirs: ChatDirs | None, store: Store, home: Path | None, query: str) -> tuple[int, dict[str, object]]:
    """GET /api/artifacts/rootdir."""
    try:
        conv, found, parts = _gate(dirs, store, home, query)
    except _Refused as refused:
        return refused.answer
    hidden = file_noise.wants_hidden(query)
    key = key_of(conv, found.path)

    def accept(name: str) -> bool:
        return _name_ok(name)

    try:
        opened = dir_walk.open_folder(found.path, parts)
    except OSError:
        return 404, {"error": "No such folder."}
    try:
        rows_found, seen = dir_walk.entries(opened[-1], accept)
    except OSError:
        return 404, {"error": "No such folder."}
    finally:
        for fd in opened:
            os.close(fd)

    def noisy(row: dict[str, object]) -> bool:
        name, is_dir = str(row["name"]), row["dir"] is True
        return file_noise.is_noise(name, is_dir) or (is_dir and _fold(name) in _SKIP)

    shown = [row for row in rows_found if hidden or not noisy(row)]
    shown.sort(key=lambda row: (row["dir"] is not True, dir_walk.natural(_fold(str(row["name"]))), str(row["name"])))
    base = "/".join(parts)
    out: list[dict[str, object]] = []
    for row in shown[: dir_walk.MAX_ENTRIES]:
        name = str(row["name"])
        rel = f"{base}/{name}" if base else name
        is_dir = row["dir"] is True
        out.append({"name": name, "kind": "dir" if is_dir else "file", "type": "folder" if is_dir else artifacts.kind_of(name), "size": row["size"],
                    "modified": row["modified"], "rel": rel, "open": f"{PREFIX}{conv}/{key}/{rel}"})
    return 200, {"chat": conv, "root": key, "path": base, "entries": out, "more": max(0, len(shown) - dir_walk.MAX_ENTRIES), "moreAtLeast": seen > dir_walk.MAX_SEEN,
                 "hiddenCount": len(rows_found) - len(shown)}


def open_file(dirs: ChatDirs | None, store: Store, home: Path | None, query: str, serve: Callable[[bytes, str], None]) -> tuple[int, dict[str, object]] | None:
    """GET /api/artifacts/rootfile. Hands the bytes and content type to `serve` (the route that serves a chat's own file) and returns None, or returns the
    error answer. The same read as a chat's own file: reached with O_NOFOLLOW, judged on the OPEN file (plain, one link, at most MAX_SERVE)."""
    try:
        _, found, parts = _gate(dirs, store, home, query)
    except _Refused as refused:
        return refused.answer
    if not parts:
        return 400, {"error": "That is not a file of this chat."}
    try:
        data = artifacts.read_nofollow(found.path, parts, artifacts.MAX_SERVE, artifacts.MAX_SERVE)
    except (ArtifactError, OSError) as error:  # every disk error is "no such file", never a 500
        return 404, {"error": str(error) if isinstance(error, ArtifactError) else "no such file"}
    serve(data, artifacts.content_type_of(parts[-1]))
    return None
