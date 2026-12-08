"""Is the folder a person opened still there? One plain answer per path, so the app can say what is wrong instead of failing later.

ok          a folder this program can read
missing     nothing there any more (deleted, moved, a disk that is not plugged in, a link that points nowhere)
notfolder   something is there, but it is a file
unreadable  a folder, but this program may not look inside it
"""

from __future__ import annotations

import os


def status(path: str) -> str:
    if not path or not os.path.isabs(path):
        return "missing"
    try:
        os.stat(path)
    except (FileNotFoundError, NotADirectoryError):
        return "missing"
    except OSError:
        return "unreadable"
    if not os.path.isdir(path):
        return "notfolder"
    try:
        with os.scandir(path):
            return "ok"
    except OSError:
        return "unreadable"
