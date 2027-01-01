"""Files the app browser downloaded, moved into the chat's `work/downloads/` folder (C-359, docs/plans/browser-downloads.md).

The desktop app saves each download under a random name in `<data>/cache/downloads-in/`, copies it into the person's Downloads folder, and asks the store to move it here. The
store owns the name and the place: the page's file name is cleaned (browser_file_names.py), nothing is overwritten, a link is never followed, and each cap refuses with
ONE plain sentence the model can read (no path, nothing internal). The type is read from the first bytes (browser_file_kinds.py); an app, installer, script, disk
image, archive or unknown binary is saved but marked `notOpened`: nothing here (or anywhere in Margin) opens or runs a download. Every saved file gets the macOS
quarantine flag. An .xlsx or .docx gets a capped text copy next to it (browser_file_text.py). A download with no chat goes to `<data>/browser-downloads/`, which no
model's tools reach. One line per download goes to the browser log (host, cleaned name, size, type, outcome; never an address, a query string or a header).
"""

from __future__ import annotations

import errno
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
from .chatdirs import OWN_NAMES, BadChatId, ChatDirs, check_id, real_dir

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


def quarantine_fd(fd: int, platform: str | None = None) -> None:
    """The macOS quarantine flag, set through the open file (fsetxattr), so a link swapped in at the file's path cannot make it land on another file. Nothing off a Mac."""
    if (platform or sys.platform) != "darwin":
        return
    import ctypes
    import ctypes.util

    libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
    value = f"0081;{int(time.time()):x};Margin;".encode()
    if libc.fsetxattr(fd, b"com.apple.quarantine", value, len(value), 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "could not set the quarantine flag")


def _open_file(name: str | Path, flags: int, dir_fd: int | None = None, mode: int = 0o600) -> int:
    """Open a REGULAR file without ever blocking: O_NONBLOCK makes a FIFO answer at once (it is then refused by fstat), never through a link. The shell can make a FIFO where a file
    belongs, and a blocking open would hold the store's lock for ever."""
    fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, mode, dir_fd=dir_fd)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError(errno.EINVAL, "not a regular file")
        os.set_blocking(fd, True)
    except BaseException:
        os.close(fd)
        raise
    return fd


def _refused(sentence: str) -> dict[str, object]:
    return {"ok": False, "refused": sentence}


# A test seam: called with ("chat" | "work" | "downloads", the path) right after that folder was opened, so a spec can swap the folder for a link at exactly the
# moment a path-based writer would have been fooled. Nothing is ever read from the path again: every step below goes through the open descriptors.
_after_open: Callable[[str, Path], None] | None = None
_DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK


def _seam(label: str, path: Path) -> None:
    if _after_open is not None:
        _after_open(label, path)


class _Folder:
    """An open downloads folder: its descriptor, the words to show for a file in it ("work/downloads/"), and its path (for display and for the model's read_file only)."""

    def __init__(self, fd: int, prefix: str, path: Path) -> None:
        self.fd = fd
        self.prefix = prefix
        self.path = path

    def __enter__(self) -> _Folder:
        return self

    def __exit__(self, *_exc: object) -> None:
        os.close(self.fd)


def _legacy_chat(chat_fd: int) -> bool:
    """ChatDirs.work's rule: a chat with no work/ folder that already holds files of its own works in its own folder."""
    try:
        with os.scandir(chat_fd) as entries:
            return any(e.name not in OWN_NAMES and not e.name.lower().startswith("pins.") for e in entries)
    except OSError:
        return False


def _open_child(parent_fd: int, name: str, make: bool) -> int | None:
    try:
        return os.open(name, _DIR, dir_fd=parent_fd)
    except FileNotFoundError:
        if not make:
            return None
    except OSError:
        return None  # a link, or a file, where a folder belongs
    try:
        os.mkdir(name, 0o700, dir_fd=parent_fd)
        return os.open(name, _DIR, dir_fd=parent_fd)
    except OSError:
        return None


def _open_downloads(dirs: ChatDirs, conv: str | None) -> _Folder | None:
    """The chat's downloads folder (made when missing), opened ONE step at a time from the data folder with O_NOFOLLOW, then used only through its descriptor; None when a link or
    a file is in the way anywhere below the data folder (the chat's own folder, `work`, `downloads`; for a run chat also its job's folders). A link swapped in after this returns can no
    longer redirect a write: the descriptor already names the real folder."""
    try:
        root_fd = os.open(dirs.root, _DIR)
    except OSError:
        return None
    opened = [root_fd]
    try:
        if conv is None:
            base = dirs.root
            base_fd = root_fd
        else:
            base = dirs.chat(conv)
            try:
                steps = base.relative_to(dirs.root).parts
            except ValueError:
                return None
            base_fd = root_fd
            for step in steps:
                nxt = _open_child(base_fd, step, True)
                if nxt is None:
                    return None
                opened.append(nxt)
                base_fd = nxt
        _seam("chat", base)
        if conv is None:
            prefix, shown = f"{APP_FOLDER}/", base / APP_FOLDER
            fd = _open_child(base_fd, APP_FOLDER, True)
        else:
            work_fd = _open_child(base_fd, "work", False)
            if work_fd is None and (base / "work").is_symlink():
                return None
            if work_fd is None and _legacy_chat(base_fd):
                work_fd, work_path, work_prefix = os.dup(base_fd), base, ""
            else:
                work_fd = work_fd if work_fd is not None else _open_child(base_fd, "work", True)
                work_path, work_prefix = base / "work", "work/"
            if work_fd is None:
                return None
            opened.append(work_fd)
            _seam("work", work_path)
            fd = _open_child(work_fd, "downloads", True)
            prefix, shown = f"{work_prefix}downloads/", work_path / "downloads"
        if fd is None:
            return None
        _seam("downloads", shown)
        return _Folder(fd, prefix, shown)
    finally:
        for each in opened:
            os.close(each)


def _held(fd: int) -> tuple[int, int]:
    """(files, bytes) in the folder: regular files only, never through a link; the sources file is not a download."""
    count = total = 0
    try:
        with os.scandir(fd) as entries:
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


def _place(fd: int, name: str, source: BinaryIO) -> str:
    """Make the file under `name`, or `name (2)` and so on when the name is taken (a file, a folder or any link). Never replaces anything."""
    number = 1
    while True:
        candidate = name if number == 1 else numbered(name, number)
        try:
            source.seek(0)
            safefile.write_new_at(fd, candidate, source)
            return candidate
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
        fd = _open_file(folder / staged, os.O_RDONLY)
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


def _write_source(fd: int, row: dict[str, object]) -> None:
    try:
        out = _open_file(SOURCES, os.O_WRONLY | os.O_CREAT | os.O_APPEND, fd)
    except OSError:
        return  # a link or a full disk: the file is saved, only its "from" label is lost
    with os.fdopen(out, "ab") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
            return  # a second hard link to some other file: never append to it
        handle.write((json.dumps(row, separators=(",", ":")) + "\n").encode())


def sources_of(folder: Path | int) -> dict[str, dict[str, object]]:
    """The newest source row of each file name in a downloads folder (a path, or an open descriptor). Read defensively: the model's file tools can write there, so a row that is not shaped right is skipped."""
    try:
        fd = _open_file(SOURCES, os.O_RDONLY, folder) if isinstance(folder, int) else _open_file(folder / SOURCES, os.O_RDONLY)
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


def save(
    dirs: ChatDirs,
    conv: str | None,
    *,
    staged: object,
    name: object,
    host: object,
    content_type: object = "",
    free_bytes: Callable[[Path], int] = free_disk,
    quarantine: Callable[[Path], object] | None = None,
    quarantine_fd: Callable[[int], object] = quarantine_fd,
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
        with source:
            with _lock:
                found = _store(dirs, chat, source, size, cleaned, shown_host, content_type, free_bytes, quarantine, quarantine_fd)
            if found.get("ok") and found.get("type") in ("xlsx", "docx"):
                found.update(_text_copy(dirs, chat, str(found["name"]), str(found["type"]), size))  # the slow part: outside the lock, so no other download waits for it
            return found
    except OSError:
        _log(chat, shown_host, cleaned, size, "-", "failed")
        return _refused("not saved: the file could not be written")
    finally:
        _drop_staged(dirs, staged_name)


def _refusal(fd: int, folder: Path, conv: str | None, size: int, free_bytes: Callable[[Path], int]) -> str | None:
    """The one sentence for the first cap this download breaks, or None."""
    if size > CAP_FILE:
        return "not saved: over 100 MB"
    whose = "the app" if conv is None else "this chat"
    count, total = _held(fd)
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


def _store(dirs: ChatDirs, conv: str | None, source: BinaryIO, size: int, cleaned: str, host: str, content_type: object, free_bytes: Callable[[Path], int], quarantine: Callable[[Path], object] | None, flag_fd: Callable[[int], object]) -> dict[str, object]:
    folder = _open_downloads(dirs, conv)
    if folder is None:
        _log(conv, host, cleaned, size, "-", "refused")
        return _refused("not saved: the downloads folder is not usable")
    with folder:
        refusal = _refusal(folder.fd, folder.path, conv, size, free_bytes)
        if refusal is not None:
            _log(conv, host, cleaned, size, "-", "refused")
            return _refused(refusal)
        placed = _place(folder.fd, cleaned, source)
        with _open_placed(folder.fd, placed) as handle:
            kind, not_opened = browser_file_kinds.detect(handle, placed)
            try:
                if quarantine is not None:
                    quarantine(folder.path / placed)
                else:
                    flag_fd(handle.fileno())
            except Exception:  # noqa: BLE001 - the flag is a safeguard on top of "never opened": no failure to set it may lose the file
                pass
        result: dict[str, object] = {
            "ok": True, "path": f"{folder.prefix}{placed}", "abs": str(folder.path / placed), "name": placed, "size": size, "type": kind, "host": host, "notOpened": not_opened,
        }
        _write_source(folder.fd, {"name": placed, "host": host, "at": int(time.time() * 1000), "type": kind, "size": size, "notOpened": not_opened, "contentType": _clip_type(content_type)})
        _log(conv, host, placed, size, kind, "saved")
        return result


def _open_placed(fd: int, name: str) -> BinaryIO:
    return os.fdopen(_open_file(name, os.O_RDONLY, fd), "rb")


def _clip_type(value: object) -> str:
    text = value.split(";")[0].strip().lower() if isinstance(value, str) else ""
    return text[:80] if re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", text) else ""


def _text_copy(dirs: ChatDirs, conv: str | None, name: str, kind: str, size: int) -> dict[str, object]:
    """The text copy of a saved .xlsx or .docx. The folder is opened again (a new descriptor, never a path remembered from before), the file read through it, and the
    work done outside the store's lock."""
    folder = _open_downloads(dirs, conv)
    if folder is None:
        return {"note": "no text copy: the downloads folder is not usable", "textCopy": None}
    with folder:
        _seam("text", folder.path / name)
        try:
            with _open_placed(folder.fd, name) as handle:
                text = browser_file_text.text_copy(handle, kind, name, size)
        except browser_file_text.NoTextCopy as error:
            return {"note": str(error), "textCopy": None}
        except Exception:  # noqa: BLE001 - a hostile file may break the reader in any way (and a swapped name may not open): the file stays saved, only its text copy is lost
            return {"note": "no text copy: the file could not be read as a document", "textCopy": None}
        data = text.encode("utf-8")
        with _lock:
            count, total = _held(folder.fd)
            if count >= CAP_CHAT_FILES or total + len(data) > CAP_CHAT_BYTES:
                return {"note": "no text copy: this chat's downloads are full", "textCopy": None}
            try:
                placed = _place(folder.fd, name + ".txt", io.BytesIO(data))
            except OSError:
                return {"note": "no text copy: it could not be written", "textCopy": None}
        return {"textCopy": f"{folder.prefix}{placed}"}


def save_text(dirs: ChatDirs, conv: object, *, name: object, text: object) -> dict[str, object]:
    """A text copy of a saved PDF, made by the page (pdf.js) and stored next to it as `<name>.txt`. Only for a PDF this module saved."""
    try:
        chat = check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error
    if not isinstance(name, str) or not isinstance(text, str) or clean_name(name) != name:
        raise BadRequest("that is not a saved download")
    with _lock:
        folder = _open_downloads(dirs, chat)
        if folder is None:
            return _refused("no text copy: the downloads folder is not usable")
        with folder:
            row = sources_of(folder.fd).get(name)
            try:
                info = os.stat(name, dir_fd=folder.fd, follow_symlinks=False)
            except OSError as error:
                raise BadRequest("that is not a saved download") from error
            if not stat.S_ISREG(info.st_mode) or row is None or row.get("type") != "pdf":
                raise BadRequest("that is not a saved PDF")
            data = text.encode("utf-8")
            if len(data) > MAX_PDF_TEXT:
                data = data[:MAX_PDF_TEXT].decode("utf-8", "ignore").encode("utf-8") + b"\n[cut off: the text copy stops at 2 MB]\n"
            count, total = _held(folder.fd)
            if count >= CAP_CHAT_FILES or total + len(data) > CAP_CHAT_BYTES:
                return _refused("no text copy: this chat's downloads are full")
            try:
                placed = _place(folder.fd, name + ".txt", io.BytesIO(data))
            except OSError:
                return _refused("no text copy: it could not be written")
            return {"ok": True, "path": f"{folder.prefix}{placed}", "abs": str(folder.path / placed), "size": len(data)}


def listing(dirs: ChatDirs, conv: object) -> dict[str, object]:
    """{"files": {name: {host, type, notOpened}}, "count": n} for a chat's downloads folder (nothing is made by looking). `count` is every regular file there, so a missing
    or unreadable sources file still tells the page that downloads exist (it fences by that)."""
    try:
        chat = check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error
    found: dict[str, dict[str, object]] = {}
    count = 0
    for folder in (dirs.chat(chat) / "work" / "downloads", dirs.chat(chat) / "downloads"):
        if real_dir(folder) and not dirs.chat(chat).is_symlink():
            try:
                fd = os.open(folder, _DIR)
            except OSError:
                continue
            try:
                count += _held(fd)[0]
                for name, row in sources_of(fd).items():
                    found[name] = {"host": row.get("host"), "type": row.get("type") if isinstance(row.get("type"), str) else "", "notOpened": row.get("notOpened") is True}
            finally:
                os.close(fd)
    return {"files": found, "count": count}
