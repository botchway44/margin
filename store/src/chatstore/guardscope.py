"""What the folder guard is told about ONE chat (docs/plans/workspaces.md 6.1): the one place the allowed list is made. The guard route and the page (`GET /api/memory?conv=`)
both call it, so the page builds no path inside the data folder itself. For a chat with a workspace they get the same list. For a chat with no workspace
yet, the route also adds the old notes of the opened folder and the page (which does not know the folder) adds only the app-wide one: the store may
allow what the page refuses, never the other way.

  allowed_private   the bits of the data folder this chat may use: `ChatDirs.allowed_for` (me/, its own folder, its workspace's notes), each
                    kept only if it is a straight path (no link on the way to it, none at the end). A chat folder that is a link to another chat's folder
                    is therefore not "the chat's own": it is dropped, and the other chat's folder is not in the list either.
  attached_always   the folders of the chat's workspace that the person set to `always allow` (`folders.json`). A folder at `ask` is attached but gets no
                    access by that: the guard asks. A folder that is gone, is the whole disk, the home folder, or is, is inside, or CONTAINS the data folder is not listed.
  aliases           the other names the data folder answers to (`~/.margin`, `~/.llama-ui-lab`), for the page's quick pre-check of a shell command.
"""

from __future__ import annotations

import os
from pathlib import Path

from .chatdirs import ChatDirs
from .folderguard import contained
from .workspaces import Workspaces

DATA_NAMES = (".margin", ".llama-ui-lab")


def straight(path: Path, data_dir: Path) -> bool:
    """Is `path` exactly where it says it is, under the data folder: no link on the way there and none at its end?"""
    base = os.path.realpath(data_dir)
    here = os.path.abspath(path)
    for start in (os.path.abspath(data_dir), base):
        try:
            rel = Path(here).relative_to(start)
        except ValueError:
            continue
        return os.path.realpath(path) == os.path.join(base, *rel.parts)
    return False


def allowed_private(dirs: ChatDirs, conv: str, data_dir: Path, extra: list[Path] | None = None) -> list[Path]:
    """The allowed list for one chat. `extra` are the folder notes of a chat that has no workspace yet (the old, app-wide place; a chat with a workspace never gets them)."""
    found = dirs.allowed_for(conv)
    kept = [p for p in found if p == dirs.me or straight(p, data_dir)]
    if dirs.is_unplaced(conv):  # a run chat of a me/ job (workspace `me`) is placed: it never gets the old per-folder notes
        kept += [p for p in extra or [] if straight(p, data_dir)]
    return kept


def attached_always(dirs: ChatDirs, conv: str, data_dir: Path, home: Path | None = None) -> list[Path]:
    ws = dirs.workspace_of(conv)
    if ws is None:
        return []
    found: list[Path] = []
    for item in Workspaces(dirs).folders(ws):
        if item.access != "always" or not item.path.startswith("/"):
            continue
        real = os.path.realpath(item.path)
        if real == "/" or not os.path.isdir(real) or contained(real, data_dir) or contained(data_dir, real) or (home is not None and os.path.realpath(home) == real):
            continue
        found.append(Path(real))
    return found


def aliases(data_dir: Path) -> list[Path]:
    return [data_dir.parent / name for name in DATA_NAMES if data_dir.parent / name != data_dir]
