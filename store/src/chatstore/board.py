"""A chat's whiteboard (docs/plans/chat-whiteboard.md): one file per chat, `board.excalidraw` (Excalidraw's own JSON) in the chat's folder, written by the store only.

The page sends the whole scene a second after the last change. The store keeps it, never changes it, and checks only what it can without knowing the format
well: it is a JSON object, `type` is "excalidraw" and `elements` is a list, and it is at most BOARD_MAX_BYTES. A file that cannot be used (too big, not
JSON, not a board, or a link where the file should be) is never loaded: it is set aside as `board.excalidraw.bad` (a link is only removed) and the chat starts
with an empty board, so a damaged file never blocks the person and is never lost. Writes are atomic (safefile.write_private: owner-only, never through a link).

Exports (PNG, SVG, JSON) made from the board's menu are saved by `save_export` as new files `board-<date>-<time>.png|svg|json` in the chat's work folder (never replacing a file; a link is never followed).
"""

from __future__ import annotations

import io
import json
import os
import stat
import time
from collections.abc import Callable
from pathlib import Path

from .chat_locks import ChatLocks
from .chatdirs import BadChatId, ChatDirs, check_id, real_dir
from .safefile import write_new, write_private

BOARD_NAME = "board.excalidraw"
BAD_NAME = "board.excalidraw.bad"
BOARD_MAX_BYTES = 5_000_000  # the saved board
EXPORT_MAX_BYTES = {"png": 25_000_000, "svg": 5_000_000, "json": 5_000_000}  # a picture is bigger than the scene it shows
EXPORT_EXTENSIONS = {"png": "png", "svg": "svg", "json": "json"}


class BadBoard(ValueError):
    """The request is not a board the store will keep. `status` is the HTTP code (400 not a board, 413 too big)."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def check_scene(data: bytes) -> None:
    """Raises BadBoard unless `data` is a board: size, UTF-8 JSON, an object with type "excalidraw" and a list of elements.
    A file nested so deep that the parser gives up (RecursionError) is not a board either."""
    if len(data) > BOARD_MAX_BYTES:
        raise BadBoard("The board is too big to save (5 MB).", 413)
    try:
        scene = json.loads(data.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise BadBoard("That is not a board.") from None
    if not isinstance(scene, dict) or scene.get("type") != "excalidraw" or not isinstance(scene.get("elements"), list):
        raise BadBoard("That is not a board.")


class Boards:
    def __init__(self, dirs: ChatDirs, exists: Callable[[str], bool] | None = None) -> None:
        self.dirs = dirs
        self._locks = ChatLocks()
        self._exists = exists  # whether a chat has a record: a write for a chat that was never made makes no folder

    def _folder(self, conv: object) -> Path:
        return self.dirs.chat(check_id(conv))

    def _file(self, conv: object) -> Path:
        return self._folder(conv) / BOARD_NAME

    def _known(self, conv: str) -> bool:
        folder = self._folder(conv)
        return real_dir(folder) or (self._exists is not None and self._exists(conv))

    def read(self, conv: object) -> dict:
        """`{"exists": False}`, `{"exists": True, "text": <the file>}`, or `{"exists": False, "setAside": True}` when the file could not be used and was put aside
        (`"blocked": True` instead when it could not even be put aside)."""
        path = self._file(conv)
        with self._locks.hold(path.parent.name):
            try:
                info = os.lstat(path)
            except FileNotFoundError:
                return {"exists": False}
            if not stat.S_ISREG(info.st_mode) or info.st_size > BOARD_MAX_BYTES:
                return self._set_aside(path)
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
                with os.fdopen(fd, "rb") as handle:
                    data = handle.read(BOARD_MAX_BYTES + 1)
                check_scene(data)
            except (BadBoard, OSError):
                return self._set_aside(path)
            return {"exists": True, "text": data.decode("utf-8")}

    @staticmethod
    def _set_aside(path: Path) -> dict:
        """Puts what is at the board's name out of the way (a file or a folder as `board.excalidraw.bad`, a link is only removed). Says so honestly when it cannot."""
        bad = path.with_name(BAD_NAME)
        try:
            if path.is_symlink():
                os.unlink(path)  # a link is not a board: only the link goes
            elif path.exists():
                if bad.is_symlink() or bad.is_file():
                    os.unlink(bad)
                elif bad.is_dir():
                    os.rmdir(bad)  # an empty folder only: nothing the person or the model put there is deleted
                os.replace(path, bad)
        except OSError:
            return {"exists": False, "blocked": True}
        return {"exists": False, "setAside": True}

    def write(self, conv: object, data: bytes, keep_old: bool = False) -> dict:
        """Saves the scene. `keep_old`: the page could not open the file that is there (it was valid to the store but not to the board), so a copy is kept
        as board.excalidraw.bad before the first write replaces it."""
        check_scene(data)
        path = self._file(conv)
        chat = path.parent.name
        if not self._known(chat):
            raise BadBoard("That chat does not exist.", 404)
        folder = path.parent
        if folder.is_symlink():
            raise BadBoard("That chat's folder cannot be used.", 409)
        folder.mkdir(parents=True, exist_ok=True)
        with self._locks.hold(chat):
            if os.path.lexists(path) and not (path.is_file() and not path.is_symlink()):
                if self._set_aside(path).get("blocked"):
                    raise BadBoard("Something is where the board file should be and could not be moved aside.", 409)
            elif keep_old and path.is_file() and not path.is_symlink():
                self._keep_copy(path)
            write_private(path, data)
        return {"ok": True, "bytes": len(data)}

    @staticmethod
    def _keep_copy(path: Path) -> None:
        """The file that is there, kept as board.excalidraw.bad: written as a new private file (0600, never through a link: write_private makes a temp with O_EXCL|O_NOFOLLOW and renames it
        over the name, so a link the model planted at the name is replaced, never followed). A folder at that name is left alone and the save is refused (nothing is lost, nothing is deleted)."""
        bad = path.with_name(BAD_NAME)
        if bad.is_dir() and not bad.is_symlink():
            raise BadBoard("A folder is where the kept copy of the board should go.", 409)
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
            with os.fdopen(fd, "rb") as handle:
                data = handle.read(BOARD_MAX_BYTES + 1)
            write_private(bad, data)
        except OSError:
            raise BadBoard("The old board could not be kept, so the new one was not saved.", 409) from None

    def save_export(self, conv: object, kind: str, data: bytes) -> dict:
        """The board's PNG, SVG or JSON as a NEW file in the chat's work folder, named for the moment (`board-20261215-193000.png`). It never replaces a file, so nothing the model made
        is overwritten; the folder must be a real one (a link is never followed)."""
        if kind not in EXPORT_EXTENSIONS:
            raise BadBoard("That is not a format the board can be saved as.")
        if not data:
            raise BadBoard("There is nothing to save.")
        if len(data) > EXPORT_MAX_BYTES[kind]:
            raise BadBoard("That picture is too big to save.", 413)
        chat = check_id(conv)
        if not self._known(chat):
            raise BadBoard("That chat does not exist.", 404)
        base = self._folder(chat)
        if base.is_symlink():
            raise BadBoard("That chat's folder cannot be used.", 409)
        base.mkdir(parents=True, exist_ok=True)
        if os.path.lexists(base / "work") and not real_dir(base / "work"):
            raise BadBoard("The chat's work folder is not a folder, so nothing can be saved there.", 409)
        work = self.dirs.work(chat)  # where the chat works: `work/`, or the chat folder itself for a chat that always worked there (never moved by an export)
        if not real_dir(work):
            raise BadBoard("The chat's work folder is not a folder, so nothing can be saved there.", 409)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        for n in range(1, 100):
            name = f"board-{stamp}{'' if n == 1 else f'-{n}'}.{EXPORT_EXTENSIONS[kind]}"
            try:
                write_new(work / name, io.BytesIO(data))  # only where nothing is: a file, a folder or a link there is never replaced
            except FileExistsError:
                continue
            return {"ok": True, "name": name, "bytes": len(data)}
        raise BadBoard("Too many saves in one second.", 409)


__all__ = ["BadBoard", "BadChatId", "Boards"]
