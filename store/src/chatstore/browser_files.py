"""Files the app browser downloaded, moved into the chat's `work/downloads/` folder (C-359, docs/plans/browser-downloads.md).

The desktop app saves each download under a random name in `<data>/cache/downloads-in/` (never the real Downloads folder) and asks the store to move it here. The
store owns the name and the place: the page's file name is cleaned (browser_file_names.py), nothing is overwritten, a link is never followed, and each cap refuses with
ONE plain sentence the model can read (no path, nothing internal). The type is read from the first bytes (browser_file_kinds.py); an app, installer, script, disk
image, archive or unknown binary is saved but marked `notOpened`: nothing here (or anywhere in Margin) opens or runs a download. Every saved file gets the macOS
quarantine flag. An .xlsx or .docx gets a capped text copy next to it (browser_file_text.py). A download with no chat goes to `<data>/browser-downloads/`, which no
model's tools reach. One line per download goes to the browser log (host, cleaned name, size, type, outcome; never an address, a query string or a header).
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import BinaryIO

from . import browser_file_kinds, browser_file_text, safefile, sourcelog
from .browser_file_names import clean_name, numbered
from .chatdirs import BadChatId, ChatDirs, check_id, real_dir

MB = 1024 * 1024
CAP_FILE = 100 * MB
CAP_CHAT_BYTES = 500 * MB
CAP_CHAT_FILES = 200
KEEP_FREE = 2048 * MB
SOURCES = ".sources.jsonl"
STAGING = "downloads-in"
APP_FOLDER = "browser-downloads"
MAX_SOURCE_BYTES = 256 * 1024
MAX_PDF_TEXT = 2 * MB
_STAGED = re.compile(r"[A-Za-z0-9_.-]{1,80}")
_HOST = re.compile(r"[a-z0-9](?:[a-z0-9._-]{0,251}[a-z0-9])?(?::\d{1,5})?")
_lock = threading.Lock()


class BadRequest(ValueError):
    """The request is not a download the store can take (a bad chat id or staged name): the message is for the desktop app's log."""


def staging_dir(dirs: ChatDirs) -> Path:
    return dirs.cache / STAGING


def clean_host(host: object) -> str:
    text = host.strip().lower() if isinstance(host, str) else ""
    return text if _HOST.fullmatch(text) else "unknown"


def free_disk(path: Path) -> int:
    return shutil.disk_usage(path).free


def quarantine_file(path: Path, platform: str | None = None, run: Callable[[list[str]], object] | None = None) -> None:
    """The macOS quarantine flag (Gatekeeper then asks before anything opens it). Nothing off a Mac."""
    if (platform or sys.platform) != "darwin":
        return
    value = f"0081;{int(time.time()):x};Margin;"
    command = ["/usr/bin/xattr", "-w", "com.apple.quarantine", value, str(path)]
    (run or (lambda cmd: subprocess.run(cmd, check=False, capture_output=True, timeout=10)))(command)


def _refused(sentence: str) -> dict[str, object]:
    return {"ok": False, "refused": sentence}


def _target_folder(dirs: ChatDirs, conv: str | None) -> Path | None:
    """The downloads folder, made if it is not there; None when something is in the way (a link where a folder belongs)."""
    if conv is None:
        base = dirs.root
        folder = base / APP_FOLDER
    else:
        chat = dirs.chat(conv)
        if chat.is_symlink():
            return None
        work = dirs.work(conv)
        if work.is_symlink() or not real_dir(work):
            return None
        folder = work / "downloads"
    try:
        os.mkdir(folder, 0o700)
    except FileExistsError:
        pass
    except OSError:
        return None
    return folder if real_dir(folder) else None


def _held(folder: Path) -> tuple[int, int]:
    """(files, bytes) in the folder: regular files only, never through a link; the sources file is not a download."""
    count = total = 0
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                if entry.name == SOURCES:
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if stat.S_ISREG(info.st_mode):
                    count += 1
                    total += info.st_size
    except OSError:
        pass
    return count, total


def _place(folder: Path, name: str, source: BinaryIO) -> Path:
    """Make the file under `name`, or `name (2)` and so on when the name is taken (a file, a folder or any link). Never replaces anything."""
    number = 1
    while True:
        candidate = name if number == 1 else numbered(name, number)
        target = folder / candidate
        try:
            source.seek(0)
            safefile.write_new(target, source)
            return target
        except FileExistsError:
            number += 1
            if number > 1000:
                raise OSError("too many files with this name") from None


def _open_staged(dirs: ChatDirs, staged: object) -> tuple[BinaryIO, int]:
    if not isinstance(staged, str) or not _STAGED.fullmatch(staged) or staged in (".", ".."):
        raise BadRequest("that is not a staged download")
    folder = staging_dir(dirs)
    if not real_dir(folder):
        raise BadRequest("there is no staged download")
    try:
        fd = os.open(folder / staged, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError as error:
        raise BadRequest("there is no staged download") from error
    handle = os.fdopen(fd, "rb")
    info = os.fstat(handle.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
        handle.close()
        raise BadRequest("that is not a staged download")
    return handle, info.st_size


def _drop_staged(dirs: ChatDirs, staged: str) -> None:
    try:
        os.unlink(staging_dir(dirs) / staged)
    except OSError:
        pass


def _log(conv: str | None, host: str, name: str, size: int, kind: str, outcome: str) -> None:
    sourcelog.write("browser", "download", chat=conv or "app", host=host, name=name, bytes=size, type=kind, outcome=outcome)


def _write_source(folder: Path, row: dict[str, object]) -> None:
    try:
        fd = os.open(folder / SOURCES, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "ab") as handle:
            handle.write((json.dumps(row, separators=(",", ":")) + "\n").encode())
    except OSError:
        pass  # a link or a full disk: the file is saved, only its "from" label is lost


def sources_of(folder: Path) -> dict[str, dict[str, object]]:
    """The newest source row of each file name in a downloads folder. Read defensively: the model's file tools can write there, so a row that is not shaped right is skipped."""
    try:
        fd = os.open(folder / SOURCES, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return {}
    try:
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode):
                return {}
            handle.seek(max(0, info.st_size - MAX_SOURCE_BYTES))
            raw = handle.read(MAX_SOURCE_BYTES)
    except OSError:
        return {}
    found: dict[str, dict[str, object]] = {}
    for line in raw.decode("utf-8", "replace").splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and isinstance(row.get("name"), str) and isinstance(row.get("host"), str):
            found[row["name"]] = row
    return found


def _relative(dirs: ChatDirs, conv: str | None, target: Path) -> str:
    if conv is None:
        return f"{APP_FOLDER}/{target.name}"
    return os.path.relpath(target, dirs.chat(conv)).replace(os.sep, "/")


def save(
    dirs: ChatDirs,
    conv: str | None,
    *,
    staged: object,
    name: object,
    host: object,
    content_type: object = "",
    free_bytes: Callable[[Path], int] = free_disk,
    quarantine: Callable[[Path], object] = quarantine_file,
) -> dict[str, object]:
    """Move one staged download into place. Returns the saved file's facts, or {"ok": False, "refused": sentence}. BadRequest for a request that is not a download."""
    try:
        chat = check_id(conv) if conv is not None else None
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error
    source, size = _open_staged(dirs, staged)
    staged_name = str(staged)
    shown_host = clean_host(host)
    cleaned = clean_name(name)
    try:
        with source, _lock:
            folder = _target_folder(dirs, chat)
            refusal = "not saved: the downloads folder is not usable" if folder is None else _refusal(folder, chat, size, free_bytes)
            if folder is None or refusal is not None:
                _log(chat, shown_host, cleaned, size, "-", "refused")
                return _refused(refusal or "not saved: the downloads folder is not usable")
            return _store(dirs, chat, folder, source, size, cleaned, shown_host, content_type, quarantine)
    except OSError:
        _log(chat, shown_host, cleaned, size, "-", "failed")
        return _refused("not saved: the file could not be written")
    finally:
        _drop_staged(dirs, staged_name)


def _refusal(folder: Path, conv: str | None, size: int, free_bytes: Callable[[Path], int]) -> str | None:
    """The one sentence for the first cap this download breaks, or None."""
    if size > CAP_FILE:
        return "not saved: over 100 MB"
    whose = "the app" if conv is None else "this chat"
    count, total = _held(folder)
    if count >= CAP_CHAT_FILES:
        return f"not saved: {whose} already has {CAP_CHAT_FILES} downloads"
    if total + size > CAP_CHAT_BYTES:
        return f"not saved: {whose}'s downloads are over 500 MB"
    try:
        if free_bytes(folder) - size < KEEP_FREE:
            return "not saved: the disk is nearly full"
    except OSError:
        return "not saved: the disk could not be checked"
    return None


def _store(dirs: ChatDirs, conv: str | None, folder: Path, source: BinaryIO, size: int, cleaned: str, host: str, content_type: object, quarantine: Callable[[Path], object]) -> dict[str, object]:
    target = _place(folder, cleaned, source)
    kind, not_opened = browser_file_kinds.detect(target, target.name)
    try:
        quarantine(target)
    except OSError:
        pass  # the flag is a safeguard on top of "never opened": a failure to set it must not lose the file
    result: dict[str, object] = {
        "ok": True, "path": _relative(dirs, conv, target), "abs": str(target), "name": target.name, "size": size, "type": kind, "host": host, "notOpened": not_opened,
    }
    if kind in ("xlsx", "docx"):
        result.update(_text_copy(dirs, conv, folder, target, kind, size))
    row = {"name": target.name, "host": host, "at": int(time.time() * 1000), "type": kind, "size": size, "notOpened": not_opened, "contentType": _clip_type(content_type)}
    _write_source(folder, row)
    _log(conv, host, target.name, size, kind, "saved")
    return result


def _clip_type(value: object) -> str:
    text = value.split(";")[0].strip().lower() if isinstance(value, str) else ""
    return text[:80] if re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", text) else ""


def _text_copy(dirs: ChatDirs, conv: str | None, folder: Path, target: Path, kind: str, size: int) -> dict[str, object]:
    try:
        text = browser_file_text.text_copy(target, kind, target.name, size)
    except browser_file_text.NoTextCopy as error:
        return {"note": str(error), "textCopy": None}
    count, total = _held(folder)
    data = text.encode("utf-8")
    if count >= CAP_CHAT_FILES or total + len(data) > CAP_CHAT_BYTES:
        return {"note": "no text copy: this chat's downloads are full", "textCopy": None}
    try:
        placed = _place(folder, target.name + ".txt", io.BytesIO(data))
    except OSError:
        return {"note": "no text copy: it could not be written", "textCopy": None}
    return {"textCopy": _relative(dirs, conv, placed)}


def save_text(dirs: ChatDirs, conv: object, *, name: object, text: object) -> dict[str, object]:
    """A text copy of a saved PDF, made by the page (pdf.js) and stored next to it as `<name>.txt`. Only for a PDF this module saved."""
    try:
        chat = check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error
    if not isinstance(name, str) or not isinstance(text, str) or clean_name(name) != name:
        raise BadRequest("that is not a saved download")
    with _lock:
        folder = _target_folder(dirs, chat)
        if folder is None:
            return _refused("no text copy: the downloads folder is not usable")
        row = sources_of(folder).get(name)
        try:
            info = os.lstat(folder / name)
        except OSError as error:
            raise BadRequest("that is not a saved download") from error
        if not stat.S_ISREG(info.st_mode) or row is None or row.get("type") != "pdf":
            raise BadRequest("that is not a saved PDF")
        data = text.encode("utf-8")
        if len(data) > MAX_PDF_TEXT:
            data = data[:MAX_PDF_TEXT].decode("utf-8", "ignore").encode("utf-8") + b"\n[cut off: the text copy stops at 2 MB]\n"
        count, total = _held(folder)
        if count >= CAP_CHAT_FILES or total + len(data) > CAP_CHAT_BYTES:
            return _refused("no text copy: this chat's downloads are full")
        try:
            placed = _place(folder, name + ".txt", io.BytesIO(data))
        except OSError:
            return _refused("no text copy: it could not be written")
    return {"ok": True, "path": _relative(dirs, chat, placed), "abs": str(placed), "size": len(data)}


def listing(dirs: ChatDirs, conv: object) -> dict[str, dict[str, object]]:
    """{name: {host, type, notOpened}} for the files in a chat's downloads folder (nothing is made by looking)."""
    try:
        chat = check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error
    work = dirs.chat(chat) / "work"
    candidates = [work / "downloads", dirs.chat(chat) / "downloads"]
    found: dict[str, dict[str, object]] = {}
    for folder in candidates:
        if real_dir(folder) and not dirs.chat(chat).is_symlink():
            for name, row in sources_of(folder).items():
                found[name] = {"host": row.get("host"), "type": row.get("type") if isinstance(row.get("type"), str) else "", "notOpened": row.get("notOpened") is True}
    return found
