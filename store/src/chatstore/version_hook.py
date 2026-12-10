"""Where the folder guard meets versions.py: just before a write to a work file is allowed, the store keeps what the file holds now.

A path is a WORK file when (judged from where it really leads, links followed) it sits in:
  `work/` of a chat, of one of its jobs (`jobs/<job>/work/`), or of a job's run chat (`jobs/<job>/runs/<run>/work/`), in a workspace or at the old place, or in `me/jobs/...`;
  or directly in the chat's folder (an older chat worked there; a later `work/` folder does not change that), except the files and folders the app keeps
  there (chatdirs.OWN_NAMES, `pins.*`); dotfiles are files like any other. Those files are not moved or renamed: the history goes in
  `<chat folder>/.versions/`, and the first write through the app starts keeping versions.
Anything else (an attached project folder, `me/`, the shell) is not versioned: the person's own folders are theirs, and the shell cannot be held (board C-166).
"""

from __future__ import annotations

from pathlib import Path

from . import limits
from .chatdirs import OWN_NAMES, ChatDirs
from .folderguard import PATH_KEYS, WRITE_TOOLS, _resolve
from .jobguard import _below, _fold, _zone
from .versions import HISTORY, VersionError, Versions

_OWN = frozenset(_fold(n) for n in OWN_NAMES)


def _shape(tail: list[str]) -> int | None:
    """How many leading parts of `tail` (the parts below a chat or job folder) lead to the work folder's root; None when it is not a work file."""
    lowered = [_fold(p) for p in tail]
    if len(tail) >= 2 and lowered[0] == "work":
        return 1
    if len(tail) >= 4 and lowered[0] == "jobs" and lowered[2] == "work":
        return 3
    if len(tail) >= 6 and lowered[0] == "jobs" and lowered[2] == "runs" and lowered[4] == "work":
        return 5
    first = lowered[0] if lowered else ""
    if tail and first not in _OWN and not first.startswith("pins."):
        return 0  # a file the chat's own folder holds for the model (an older chat worked here; so may a newer one): dotfiles too, with or without a work/ folder
    return None


def work_file(dirs: ChatDirs, real: str) -> tuple[Path, str] | None:
    """(the work folder, the file's name below it) for a file this module keeps versions of, else None."""
    path = Path(real)
    zone = _zone(dirs, real)
    if zone is not None:
        tail = zone[1]
        k = _shape(tail)
    else:
        mine = _below(real, dirs.me)
        if not mine or _fold(mine[0]) != "jobs":
            return None
        tail = mine
        k = _shape(tail) if len(tail) >= 4 else None
        if k == 0:
            k = None
    if k is None:
        return None
    rel = tail[k:]
    if not rel:
        return None
    return path.parents[len(rel) - 1], "/".join(rel)


def keep_before_write(dirs: ChatDirs, tool: str, args: dict[str, object], folder: Path, home: Path, tool_call: str = "") -> tuple[str, str] | None:
    """Keep the old content of every work file this write names. None: all kept (or nothing to keep). Otherwise (path, plain-words reason): the write must not go ahead."""
    if tool not in WRITE_TOOLS:
        return None
    seen: set[str] = set()
    for key in PATH_KEYS:
        value = args.get(key)
        if not isinstance(value, str) or not value.strip():
            continue
        real = _resolve(value, folder, home)
        if real is None or real in seen:
            continue
        seen.add(real)
        found = work_file(dirs, real)
        if found is None:
            continue
        root, rel = found
        try:
            Versions(root, cap=limits.VERSION_MAX_BYTES).capture(rel, tool_call)
        except VersionError as error:
            return real, str(error)
        except OSError:
            return real, f"Margin could not keep the previous version of {rel}, so it was not changed."
    return None


HISTORY_REASON = "the .versions folder holds the earlier versions of your files and only Margin writes there. To go back to an earlier version, read it and write its content to the file again."


def history_reason(blocked: object) -> str:
    """Plain words when a refusal was a write into a `.versions` folder (so the model is not told it is another chat's private folder)."""
    if isinstance(blocked, list) and any(isinstance(p, str) and any(_fold(part) == HISTORY for part in p.split("/")) for p in blocked):
        return HISTORY_REASON
    return ""
