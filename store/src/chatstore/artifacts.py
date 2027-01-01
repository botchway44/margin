"""Artifacts: the files the assistant made for you, as a shelf on Home.

This module is the whole-sandbox view (the Files view's "All files" switch) and the fence both views share; one chat's own files, and its
project's, are chat_artifacts.py, which calls `listing` and `open_file` here on the chat's folder. Sandbox files live in the sandbox's work folder (~/.margin/sandbox/work, which the sandbox sees as /work), because
that is the only place the assistant can write. This module only READS that folder:

- `listing(root)` gives the newest files first (hidden folders such as .runs are skipped), each with its kind
  (image, code, document, data, web, other), size, time and, for a text file, its first lines as a preview.
- `open_file(root, rel)` gives one file's bytes and the content type to serve them with. A path that leaves the
  folder (`..`, an absolute path, a link pointing outside) is refused, and so is anything that is not a plain file
  or is over 10 MB.

Serving rules (the server applies them): images are served as images; SVG as an image but under a CSP that runs
no script; a PDF and a Word file (.docx) with their own types (the app's viewers read their bytes; a browser runs nothing from either); everything else, HTML included, as plain text. So a file the model wrote can never run code at the
store's address, which would let it call the store's API.
"""

from __future__ import annotations

import errno
import os
import stat
from collections.abc import Callable
from pathlib import Path

MAX_FILES = 60
MAX_SCAN = 2000
MAX_DEPTH = 4
MAX_SERVE = 10 * 1024 * 1024
PREVIEW_CHARS = 400

KINDS = {
    "image": {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"},
    "code": {".py", ".js", ".ts", ".tsx", ".jsx", ".sh", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb", ".swift", ".sql", ".css"},
    "document": {".md", ".txt", ".rst", ".pdf", ".docx", ".log"},
    "data": {".csv", ".tsv", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".xml"},
    "web": {".html", ".htm"},
}
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml"}
TEXT_KINDS = {"code", "document", "data", "web"}
# Documents that are not text: served with their own type (a viewer in the app reads them), never previewed as text. Their content types run nothing in a browser.
BINARY_DOCUMENT_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class ArtifactError(ValueError):
    pass


class ArtifactDenied(ArtifactError):
    """The disk said no (EPERM/EACCES): on a Mac that is usually a privacy permission, which the page can explain."""


def kind_of(name: str) -> str:
    ext = Path(name).suffix.lower()
    for kind, exts in KINDS.items():
        if ext in exts:
            return kind
    return "other"


def read_nofollow(root: Path, parts: list[str], take: int, limit: int | None = None, allow_links: bool = False) -> bytes:
    """The first `take` bytes of the file `root/<parts>`, reached from the open folder one piece at a time with O_NOFOLLOW (a link anywhere on the
    way is refused) and checked on the OPEN file: a plain file with one hard link, and (when `limit` is given) not over it. Nothing is checked on a
    path and opened later, so a file swapped for a link in between cannot be read. `allow_links` (the Mac browser only) also reads a file with more than one
    hard link; a symbolic link is never followed. A pipe, socket or device is refused before it is opened."""
    flags = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    opened: list[int] = []
    try:
        opened.append(os.open(root, flags | os.O_DIRECTORY))
        for part in parts[:-1]:
            opened.append(os.open(part, flags | os.O_DIRECTORY, dir_fd=opened[-1]))
        if not stat.S_ISREG(os.stat(parts[-1], dir_fd=opened[-1], follow_symlinks=False).st_mode):
            raise ArtifactError("no such file")  # a link, pipe, socket or device is never opened
        fd = os.open(parts[-1], flags | os.O_NONBLOCK, dir_fd=opened[-1])
        opened.append(fd)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ArtifactError("no such file")
        if info.st_nlink > 1 and not allow_links:
            raise ArtifactError("that file is linked from another place")
        if limit is not None and info.st_size > limit:
            raise ArtifactError("that file is over 10 MB")
        with os.fdopen(os.dup(fd), "rb") as handle:
            return handle.read(take)
    except OSError as error:  # a link (ELOOP), a missing piece, a name too long for the disk: all "no such file"
        if error.errno in (errno.EPERM, errno.EACCES):
            raise ArtifactDenied("no such file") from error
        raise ArtifactError("no such file") from error
    finally:
        for fd in opened:
            os.close(fd)


def _preview(root: Path, path: Path, kind: str) -> str:
    if kind not in TEXT_KINDS or path.suffix.lower() in BINARY_DOCUMENT_TYPES:
        return ""
    try:
        raw = read_nofollow(root, list(path.relative_to(root).parts), PREVIEW_CHARS * 2)
    except (ArtifactError, ValueError, OSError):  # a file that changed under the listing (swapped for a link, removed, a close that failed) has no preview; it never fails the listing
        return ""
    if b"\x00" in raw:
        return ""
    text = raw.decode("utf-8", errors="replace")[:PREVIEW_CHARS]
    return "".join(c for c in text if c in "\n\t" or c.isprintable())


def scan(root: Path, top_ok: Callable[[str], bool] | None = None, skip: Callable[[str, bool], bool] | None = None) -> list[tuple[float, Path, int]]:
    """(modified, path, size) of the newest files first, at most MAX_FILES; reads no file's content. Links are not followed and hidden files and folders are skipped. `top_ok` (a chat's folder, chat_artifacts.py)
    says which names at the top of `root` may be shown; `skip(name, is_dir)` prunes noise (file_noise.py) BEFORE it is counted against MAX_SCAN, so a package install cannot use the budget up; a file with more than one hard link is skipped too (it may be another folder's file)."""
    if not root.is_dir():
        return []
    found: list[tuple[float, Path, int]] = []
    base = len(root.parts)
    scanned = 0
    for current, dirs, files in os.walk(root, followlinks=False):
        here = Path(current)
        at_top = here == root
        dirs[:] = [d for d in dirs if not d.startswith(".") and len(here.parts) - base < MAX_DEPTH and (not at_top or top_ok is None or top_ok(d)) and not (skip and skip(d, True))]
        for name in files:
            if skip is not None and skip(name, False):
                continue
            scanned += 1
            if scanned > MAX_SCAN:
                break
            if name.startswith(".") or (at_top and top_ok is not None and not top_ok(name)):
                continue
            path = here / name
            try:
                st = path.lstat()
            except OSError:
                continue
            try:
                plain = path.is_file() and not path.is_symlink() and st.st_nlink <= 1
            except OSError:
                continue
            if not plain:
                continue
            found.append((st.st_mtime, path, st.st_size))
        if scanned > MAX_SCAN:
            break
    found.sort(key=lambda item: item[0], reverse=True)
    return found[:MAX_FILES]


def row(root: Path, mtime: float, path: Path, size: int) -> dict[str, object]:
    """One listing row (this is where the preview is read: only for the rows that are shown)."""
    kind = kind_of(path.name)
    return {"path": path.relative_to(root).as_posix(), "name": path.name, "kind": kind, "size": size, "modified": mtime, "preview": _preview(root, path, kind)}


def listing(root: Path, top_ok: Callable[[str], bool] | None = None, skip: Callable[[str, bool], bool] | None = None) -> list[dict[str, object]]:
    return [row(root, mtime, path, size) for mtime, path, size in scan(root, top_ok, skip)]


def resolve(root: Path, rel: str) -> Path:
    if not rel or "\x00" in rel or rel.startswith(("/", "\\")):
        raise ArtifactError("give a path inside the work folder")
    real_root = root.resolve()
    target = (root / rel).resolve()
    if target != real_root and real_root not in target.parents:
        raise ArtifactError("that path is outside the work folder")
    if any(part.startswith(".") for part in target.relative_to(real_root).parts):
        raise ArtifactError("hidden files are not shown")
    if not target.is_file():
        raise ArtifactError("no such file")
    if target.stat().st_nlink > 1:
        raise ArtifactError("that file is linked from another place")
    if target.stat().st_size > MAX_SERVE:
        raise ArtifactError("that file is over 10 MB")
    return target


def open_file(root: Path, rel: str) -> tuple[bytes, str]:
    """The file's bytes and the content type to serve them with (never one a browser would run as a page)."""
    target = resolve(root, rel)
    return target.read_bytes(), content_type_of(target.name)


def content_type_of(name: str) -> str:
    suffix = Path(name).suffix.lower()
    return IMAGE_TYPES.get(suffix) or BINARY_DOCUMENT_TYPES.get(suffix, "text/plain; charset=utf-8")
