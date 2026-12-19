"""Where a chat's fenced shell starts (C-269, docs/plans/c269-chat-folder.md).

The store decides, from its own records, and nothing the page sends can change it: the start folder is never read from a request body or a header (the only thing a
request names is the conversation, and that decides only WHICH record is read). The answer is handed to `shell_routes.prepare` as its `opened` folder, so the fence
still applies its own checks to it (`fence_scope.safe_writable`), and a folder that is not safe is dropped there as before.
"""

from __future__ import annotations

import os
from pathlib import Path

from .chatdirs import SAFE_ID, ChatDirs
from .db import Store
from .fence_scope import safe_writable
from .memory_folders import chat_folders


def _chat_cwd(store: Store, conv: str) -> str | None:
    """The folder chosen for this chat, kept on its conversation record, or None."""
    found = store.get_many("conversations", [conv])
    doc = found[0] if found else None
    cwd = doc.get("cwd") if isinstance(doc, dict) else None
    return cwd if isinstance(cwd, str) and cwd else None


def _usable(path: str, data_dir: Path, home: Path) -> Path | None:
    """The real folder when it is an absolute path to an existing folder (not a link) the fence may write in, else None."""
    if not path.startswith("/") or "\x00" in path or os.path.islink(path) or not os.path.isdir(path):
        return None
    folder = Path(os.path.realpath(path))
    return folder if safe_writable(folder, data_dir, home) else None


def start_folder(*, conv: str, store: Store, dirs: ChatDirs, data_dir: Path, home: Path, current: str | None) -> Path | None:
    """The folder this chat's command starts in and may write to, or None (the command starts in the chat's own `work/`).

    1. The chat has its own folder on its record: that one, when it is a safe existing folder; if it is gone or unsafe the command starts in `work/` and never
       falls back to the open folder (the person chose another folder for this chat).
    2. No folder of its own: the open folder, unless the chat's workspace has attached folders and the open folder is not one of them, then `work/`.
    """
    if not SAFE_ID.fullmatch(conv):
        return None
    own = _chat_cwd(store, conv)
    if own is not None:
        return _usable(own, data_dir, home)
    if not current:
        return None
    opened = _usable(current, data_dir, home)
    if opened is None:
        return None
    attached = [folder.path for folder in chat_folders(dirs, conv, None, home)]
    if attached and not any(os.path.realpath(item) == str(opened) for item in attached):
        return None
    return opened
