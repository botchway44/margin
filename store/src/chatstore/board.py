"""A chat's whiteboard (docs/plans/chat-whiteboard.md): one file per chat, `board.excalidraw` (Excalidraw's own JSON) in the chat's folder, written by the store only.

The page sends the whole scene a second after the last change. The store keeps it, never changes it, and checks only what it can without knowing the format
well: it is a JSON object, `type` is "excalidraw" and `elements` is a list, and it is at most BOARD_MAX_BYTES. A file that cannot be used (too big, not
JSON, not a board, or a link where the file should be) is never loaded: it is set aside as `board.excalidraw.bad` (a link is only removed) and the chat starts
with an empty board, so a damaged file never blocks the person and is never lost. Writes are atomic (safefile.write_private: owner-only, never through a link).

Exports (PNG, SVG, JSON) made from the board's menu are saved by `save_export` as `board.png`, `board.svg` or `board.json` in the chat's work folder, the folder the Files list shows.
"""

from __future__ import annotations

import json
import os
import stat

from .chat_locks import ChatLocks
from .chatdirs import BadChatId, ChatDirs, check_id
from .safefile import write_private

BOARD_NAME = "board.excalidraw"
BAD_NAME = "board.excalidraw.bad"
BOARD_MAX_BYTES = 5_000_000  # the saved board
EXPORT_MAX_BYTES = {"png": 25_000_000, "svg": 5_000_000, "json": 5_000_000}  # a picture is bigger than the scene it shows
EXPORT_NAMES = {"png": "board.png", "svg": "board.svg", "json": "board.json"}


class BadBoard(ValueError):
    """The request is not a board the store will keep. `status` is the HTTP code (400 not a board, 413 too big)."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def check_scene(data: bytes) -> None:
    """Raises BadBoard unless `data` is a board: size, UTF-8 JSON, an object with type "excalidraw" and a list of elements."""
    if len(data) > BOARD_MAX_BYTES:
        raise BadBoard("The board is too big to save (5 MB).", 413)
    try:
        scene = json.loads(data.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise BadBoard("That is not a board.") from None
    if not isinstance(scene, dict) or scene.get("type") != "excalidraw" or not isinstance(scene.get("elements"), list):
        raise BadBoard("That is not a board.")


class Boards:
    def __init__(self, dirs: ChatDirs) -> None:
        self.dirs = dirs
        self._locks = ChatLocks()

    def _file(self, conv: object):
        return self.dirs.chat(check_id(conv)) / BOARD_NAME

    def read(self, conv: object) -> dict:
        """`{"exists": False}`, `{"exists": True, "text": <the file>}`, or `{"exists": False, "setAside": True}` when the file could not be used and was put aside."""
        path = self._file(conv)
        with self._locks.hold(path.parent.name):
            try:
                info = os.lstat(path)
            except FileNotFoundError:
                return {"exists": False}
            if not stat.S_ISREG(info.st_mode):
                return self._set_aside(path)
            if info.st_size > BOARD_MAX_BYTES:
                return self._set_aside(path)
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
                with os.fdopen(fd, "rb") as handle:
                    data = handle.read(BOARD_MAX_BYTES + 1)
                check_scene(data)
            except (BadBoard, OSError):
                return self._set_aside(path)
            return {"exists": True, "text": data.decode("utf-8")}

    def _set_aside(self, path) -> dict:
        bad = path.with_name(BAD_NAME)
        try:
            if path.is_symlink():
                os.unlink(path)  # a link is not a board: only the link goes
            elif path.is_file():
                os.replace(path, bad)  # replaces an older set-aside copy, even a link at that name
        except OSError:
            pass
        return {"exists": False, "setAside": True}

    def write(self, conv: object, data: bytes) -> dict:
        check_scene(data)
        path = self._file(conv)
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._locks.hold(path.parent.name):
            write_private(path, data)
        return {"ok": True, "bytes": len(data)}

    def save_export(self, conv: object, kind: str, data: bytes) -> dict:
        """The board's PNG, SVG or JSON, as a file in the chat's work folder (replacing the last export of that kind)."""
        if kind not in EXPORT_NAMES:
            raise BadBoard("That is not a format the board can be saved as.")
        if not data:
            raise BadBoard("There is nothing to save.")
        if len(data) > EXPORT_MAX_BYTES[kind]:
            raise BadBoard("That picture is too big to save.", 413)
        check_id(conv)
        folder = self.dirs.work(conv)
        name = EXPORT_NAMES[kind]
        write_private(folder / name, data)
        return {"ok": True, "name": name, "bytes": len(data)}


__all__ = ["BadBoard", "BadChatId", "Boards"]
