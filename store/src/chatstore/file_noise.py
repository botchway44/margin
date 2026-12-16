"""What the Files view hides by default: the folders and files a package install leaves behind (pylibs, __pycache__, *.dist-info ...).

One definition, shared by the folder listing (chat_dir.py) and the newest-first scan (artifacts.scan), which prunes noise WHILE it walks: counted
before any filter, a `pip install` would use up the scan's whole file budget before the real files were reached. Names are compared folded
(jobguard._fold), so `PyLibs` and a decomposed spelling are noise too. `hidden=1` shows noise; it never shows dotfiles or the app's own names.
"""

from __future__ import annotations

from collections.abc import Callable
from urllib.parse import parse_qs

from .jobguard import _fold

NOISE_DIRS = frozenset({"pylibs", "__pycache__", "node_modules"})
NOISE_DIR_SUFFIXES = (".dist-info", ".egg-info")
NOISE_FILE_SUFFIXES = (".pyc",)


def is_noise(name: str, is_dir: bool) -> bool:
    folded = _fold(name)
    if is_dir:
        return folded in NOISE_DIRS or folded.endswith(NOISE_DIR_SUFFIXES)
    return folded.endswith(NOISE_FILE_SUFFIXES)


def wants_hidden(query: str) -> bool:
    """`hidden=1` in a query string (anything else, or nothing, means noise stays hidden)."""
    return parse_qs(query, keep_blank_values=True).get("hidden", [""])[0] == "1"


def skip_for(hidden: bool) -> Callable[[str, bool], bool] | None:
    return None if hidden else is_noise
