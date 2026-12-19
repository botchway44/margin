"""Where a fenced shell command may change files and which private files it may read (board C-166, docs/plans/shell-fence.md S2).

Pure apart from `realpath` and `stat`: no process, no network, no file is written or read. The profile text (S3) and the runner (S4) are
built from the `FenceScope` made here, so every judgement about a folder is made once, here, on where the folder REALLY is (links and
`..` followed, upper/lower case folded on a disk that ignores it).

The rule for what may be changed is an allowlist: the opened folder, the chat's `work/`, the folders the person attached at `always`, and
the folders allowed once for this call. A folder is never listed when it is `/`, the home folder, the data folder, inside the data folder,
or a folder that contains the data folder (the one exception is the chat's own `work/`, added by `fence_scope` itself and only when it is
really where it says it is). The chat folder itself is never listed: its pins, episodes and jobs stay store-only.
"""

from __future__ import annotations

import fcntl
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from .folderguard import contained
from .local_access import OFF, OwnMac

if TYPE_CHECKING:
    from .fence_headless import HeadlessFence

WORK = "work"
DATA_ALIASES = (".margin", ".llama-ui-lab")  # the names the data folder answers to, beside the home folder


@dataclass(frozen=True)
class FenceScope:
    """What one fenced command may touch. Every path is absolute."""

    cwd: Path  # where the command starts (the opened folder or the chat's work/)
    writable: tuple[Path, ...]  # real paths the command may change
    readable_private: tuple[Path, ...]  # inside the data folder: what it may read (this chat's folder, its workspace's notes)
    data_names: tuple[Path, ...]  # the data folder and every alias (~/.margin, ~/.llama-ui-lab), real and as written
    deny_write_extra: tuple[Path, ...]  # Margin's code folder, the llama.cpp binary folder (belt and braces under the allowlist)
    own_chat: Path | None = None  # this chat's own folder (real path, inside the data folder): readable whatever the job-state denies say, `job.json` excepted (C-265)
    own_mac: OwnMac = OFF  # "This is my own Mac" (C-422): which network, socket, launch and Apple Event blocks are lifted, and which limits apply. Closed unless the caller says otherwise
    margin_ports: tuple[int, ...] = ()  # Margin's own TCP ports: refused on every local address whatever `own_mac` says (D3)
    headless: HeadlessFence | None = None  # set only by a store started with --headless-shell (fence_headless.py): the strict rules appended last. None: the app's fence, unchanged


def _disk_spelling(path: Path) -> Path:
    """On macOS, `path` with the nearest existing part spelled as the disk spells it (realpath leaves a wrong-case name alone). Elsewhere `path` itself."""
    if sys.platform != "darwin":
        return path
    tail: list[str] = []
    head = path
    while True:
        try:
            fd = os.open(head, os.O_RDONLY | os.O_NONBLOCK)  # never waits: a FIFO opened for reading would block until a writer came
        except OSError:
            if head.parent == head:
                return path
            tail.append(head.name)
            head = head.parent
            continue
        try:
            raw = fcntl.fcntl(fd, fcntl.F_GETPATH, b"\0" * 1024)
        finally:
            os.close(fd)
        return Path(os.fsdecode(raw.split(b"\0", 1)[0])).joinpath(*reversed(tail))


def _real(path: Path) -> Path:
    """Where `path` really is: links and `..` followed and, on macOS, the folder names spelled as the disk spells them."""
    return _disk_spelling(Path(os.path.realpath(path)))


def _same_file(a: Path, b: Path) -> bool:
    """Are these two names for one file or folder? (asked of the disk, so another spelling or a link cannot hide it; False when either is missing)"""
    try:
        return os.path.samestat(os.stat(a), os.stat(b))
    except OSError:
        return False


def _clean(path: Path) -> bool:
    """An absolute path with no NUL: anything else cannot be a place."""
    text = str(path)
    return text.startswith("/") and "\x00" not in text


def _alias_dirs(data_dir: Path, home: Path) -> list[Path]:
    """Every folder that exists under one of the data folder's alias names (beside the data folder and in the home folder), as the disk has it. With both `~/.margin` and `~/.llama-ui-lab` real, or `MARGIN_DATA_DIR` elsewhere, these hold Margin's data too."""
    found: list[Path] = []
    for parent in (data_dir.parent, home):
        for name in DATA_ALIASES:
            candidate = parent / name
            if os.path.exists(candidate) and _real(candidate) not in found:
                found.append(_real(candidate))
    return found


def safe_writable(path: Path, data_dir: Path, home: Path) -> bool:
    """May the command be allowed to change `path`? False for `/`, the home folder or a folder holding it, the data folder and each existing alias folder, anything inside one of them, and anything that contains one of them."""
    if not _clean(path):
        return False
    real = _real(path)
    if str(real) == "/" or _same_file(real, home) or contained(home, real):  # home itself or any folder that contains it
        return False
    if any(contained(real, root) or contained(root, real) for root in (data_dir, *_alias_dirs(data_dir, home))):
        return False
    # Refuse paths inside or containing any alias name, even when it does not exist yet (C-249).
    return not any(contained(real, name) or contained(name, real) for name in _data_names(data_dir, home))


def _data_names(data_dir: Path, home: Path) -> tuple[Path, ...]:
    """The data folder and each other name that leads to it, as written and as the disk resolves them, without repeats."""
    names: list[Path] = []
    candidates = [data_dir, *(parent / name for parent in (data_dir.parent, home) for name in DATA_ALIASES)]
    for item in candidates:
        for form in (Path(os.path.abspath(item)), _real(item)):
            if form not in names:
                names.append(form)
    return tuple(names)


def _chat_shape(below: tuple[str, ...]) -> bool:
    """Is `below` (the names under the data folder) a chat's folder? `workspaces/<ws>/chats/<chat>`, a run of a job that chat made
    (`.../chats/<chat>/jobs/<job>/runs/<run>`), or a run of a built-in job (`me/jobs/<job>/runs/<run>`): C-279. Nothing else."""
    if len(below) in (4, 8) and below[0] == "workspaces" and below[2] == "chats":
        return len(below) == 4 or (below[4] == "jobs" and below[6] == "runs")
    return len(below) == 5 and below[0] == "me" and below[1] == "jobs" and below[3] == "runs"


def _canonical_chat(chat_dir: Path, data_dir: Path) -> Path | None:
    """The chat folder's real path when it is `<data>/workspaces/<ws>/chats/<chat>` and no part BELOW the data folder is a link or `..` (links at or above the data folder are fine: `~/.margin` may point to another drive), else None."""
    parts = Path(os.path.abspath(chat_dir)).parts
    if ".." in chat_dir.parts:
        return None
    for n in range(1, len(parts) + 1):
        if not _same_file(Path(*parts[:n]), data_dir):
            continue
        below = parts[n:]
        if not _chat_shape(below):
            return None
        walk = Path(*parts[:n])
        for name in below:
            walk = walk / name
            if os.path.islink(walk):
                return None
        real = _real(chat_dir)
        return real if real == _real(data_dir).joinpath(*below) else None
    return None


def _own_work(chat_dir: Path, data_dir: Path) -> Path | None:
    """The chat's `work/` when the chat folder is canonical (see `_canonical_chat`) and `work` is really `<chat folder>/work` (not a link into another chat), else None."""
    if not _clean(chat_dir):
        return None
    real_chat = _canonical_chat(chat_dir, data_dir)
    if real_chat is None:
        return None
    work = _real(chat_dir / WORK)
    return work if work == real_chat / WORK else None


def _private_reads(items: list[Path], data_dir: Path) -> list[Path]:
    """Only folders inside the data folder: never the data folder itself, a folder that contains it, or anything outside it."""
    kept: list[Path] = []
    base = _real(data_dir)
    for item in items:
        if not _clean(item):
            continue
        real = _real(item)
        if real != base and not _same_file(real, base) and contained(real, base) and real not in kept:
            kept.append(real)
    return kept


def _own_chat(chat_dir: Path, data_dir: Path) -> Path | None:
    """The chat's own folder as it really is, only when it lies inside the data folder (a job run's chat folder is `me/jobs/<job>/runs/<run>/`, inside `me/`)."""
    if not _clean(chat_dir):
        return None
    if ".." in chat_dir.parts:
        return None
    parts = Path(os.path.abspath(chat_dir)).parts
    for n in range(1, len(parts)):
        if not _same_file(Path(*parts[:n]), data_dir):
            continue
        walk = Path(*parts[:n])
        for name in parts[n:]:
            walk = walk / name
            if os.path.islink(walk):
                return None  # a link below the data folder (links at or above it are fine): the name is not where the chat really is
        real = _real(chat_dir)
        return real if real == _real(data_dir).joinpath(*parts[n:]) else None
    return None


def fence_scope(
    *,
    data_dir: Path,
    home: Path,
    chat_dir: Path,
    opened: Path | None,
    always: list[Path],
    once: list[Path],
    readable_private: list[Path],
    code_dirs: list[Path],
    own_mac: OwnMac = OFF,
    margin_ports: tuple[int, ...] = (),
) -> FenceScope:
    """The scope for one command: `writable` is the opened folder (if safe), the chat's `work/`, each safe `always` folder and each safe `once` folder."""
    if not isinstance(chat_dir, Path) or not _clean(chat_dir):
        raise ValueError("The chat folder is empty, so there is no place to start the command.")
    writable: list[Path] = []
    work = _own_work(chat_dir, data_dir)
    if work is not None:
        writable.append(work)
    safe_opened = opened is not None and safe_writable(opened, data_dir, home)
    candidates = ([opened] if opened is not None else []) + always + once
    for item in candidates:
        if safe_writable(item, data_dir, home) and (real := _real(item)) not in writable:
            writable.append(real)
    if safe_opened and opened is not None:
        cwd = _real(opened)
    elif work is not None:
        cwd = work
    else:
        cwd = _real(chat_dir / WORK)  # the caller made no usable chat folder: the command starts in a place nothing may be written to
    return FenceScope(
        cwd=cwd,
        writable=tuple(writable),
        readable_private=tuple(_private_reads(readable_private, data_dir)),
        data_names=_data_names(data_dir, home),
        deny_write_extra=tuple(dict.fromkeys(_real(d) for d in code_dirs if _clean(d))),
        own_chat=_own_chat(chat_dir, data_dir),
        own_mac=own_mac,
        margin_ports=margin_ports,
    )
