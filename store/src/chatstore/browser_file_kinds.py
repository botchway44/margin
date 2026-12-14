"""The real type of a downloaded file, from its first bytes (docs/plans/browser-downloads.md, point 5 and 6).

The file name and the Content-Type are the page's words and are never trusted: a `.csv` that is a ZIP is a zip, a `.pdf` that starts with `MZ` is a program.
Nothing is unpacked here beyond reading the NAMES in a ZIP-based file (to tell `.xlsx` and `.docx` from any other zip). `not_opened` is true for
everything that is not a document, picture or plain text: a program, installer, script, disk image, archive or unknown binary is saved but never opened or run.
"""

from __future__ import annotations

import os
import zipfile
from typing import BinaryIO

HEAD = 8192
SAFE_TYPES = frozenset({"pdf", "png", "jpeg", "gif", "xlsx", "docx", "csv", "tsv", "json", "md", "txt", "text", "empty"})
TEXT_TYPES = frozenset({"csv", "tsv", "json", "md", "txt", "text"})  # what read_file reads as it is
_SCRIPT_EXT = frozenset({".sh", ".bash", ".zsh", ".command", ".py", ".pl", ".rb", ".ps1", ".bat", ".cmd", ".vbs", ".scpt", ".applescript", ".js", ".jse", ".wsf", ".php", ".lua", ".tool"})
_DISK_EXT = frozenset({".dmg", ".iso", ".img", ".sparseimage", ".sparsebundle", ".vhd", ".vhdx", ".vmdk"})
_INSTALLER_EXT = frozenset({".pkg", ".mpkg", ".msi", ".deb", ".rpm", ".apk"})
_APP_EXT = frozenset({".exe", ".dll", ".app", ".com", ".scr", ".dylib", ".so", ".jar", ".appimage"})
_PLAIN_EXT = {".csv": "csv", ".tsv": "tsv", ".json": "json", ".md": "md", ".markdown": "md", ".txt": "txt"}
_MACHO = (b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf", b"\xce\xfa\xed\xfe", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe")
MAX_ZIP_NAMES = 5000


def _is_text(head: bytes) -> bool:
    if b"\x00" in head:
        return False
    try:
        head.decode("utf-8")
        return True
    except UnicodeDecodeError as error:
        return error.start >= len(head) - 3 and len(head) >= HEAD  # a cut at the read limit may end inside a character


def _zip_kind(handle: BinaryIO) -> str:
    try:
        handle.seek(0)
        with zipfile.ZipFile(handle) as archive:
            names = {info.filename for info in archive.infolist()[:MAX_ZIP_NAMES]}
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError):
        return "zip"
    if "xl/workbook.xml" in names:
        return "xlsx"
    if "word/document.xml" in names:
        return "docx"
    return "zip"


def _ends_like_a_disk_image(handle: BinaryIO, size: int) -> bool:
    if size < 512:
        return False
    try:
        handle.seek(size - 512)
        return handle.read(4) == b"koly"
    except OSError:
        return False


def detect(handle: BinaryIO, name: str) -> tuple[str, bool]:
    """(type, not_opened) of the saved file, read through the handle that wrote it (never by a path another process could have swapped). `name` is only a hint for text and for a binary the bytes do not name."""
    try:
        handle.seek(0, 2)
        size = handle.tell()
        handle.seek(0)
        head = handle.read(HEAD)
    except OSError:
        return "binary", True
    ext = os.path.splitext(name)[1].lower()
    found = _from_bytes(handle, head, size, ext)
    return found, found not in SAFE_TYPES


def _from_bytes(handle: BinaryIO, head: bytes, size: int, ext: str) -> str:
    if size == 0:
        return "empty"
    if head.startswith(b"%PDF-"):
        return "pdf"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if head.startswith((b"PK\x03\x04", b"PK\x05\x06")):
        return _zip_kind(handle)
    if head.startswith(b"MZ") or head.startswith(b"\x7fELF") or head.startswith(_MACHO):
        return "app"
    if head.startswith(b"xar!"):
        return "installer"
    if head.startswith(b"#!"):
        return "script"
    if _ends_like_a_disk_image(handle, size) or ext in _DISK_EXT:
        return "disk image"
    if _is_text(head):
        if ext in _SCRIPT_EXT:
            return "script"
        return _PLAIN_EXT.get(ext, "text")
    if ext in _INSTALLER_EXT:
        return "installer"
    if ext in _APP_EXT:
        return "app"
    return "binary"
