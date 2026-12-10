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

import os
from dataclasses import dataclass
from pathlib import Path

from .folderguard import contained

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


def _real(path: Path) -> Path:
    return Path(os.path.realpath(path))


def _clean(path: Path) -> bool:
    """An absolute path with no NUL: anything else cannot be a place."""
    text = str(path)
    return text.startswith("/") and "\x00" not in text


def safe_writable(path: Path, data_dir: Path, home: Path) -> bool:
    """May the command be allowed to change `path`? False for `/`, the home folder, the data folder, anything inside it, and anything that contains it."""
    if not _clean(path):
        return False
    real = _real(path)
    if str(real) == "/" or real == _real(home):
        return False
    return not (contained(real, data_dir) or contained(data_dir, real))


def _data_names(data_dir: Path, home: Path) -> tuple[Path, ...]:
    """The data folder and each other name that leads to it, as written and as the disk resolves them, without repeats."""
    names: list[Path] = []
    candidates = [data_dir, *(parent / name for parent in (data_dir.parent, home) for name in DATA_ALIASES)]
    for item in candidates:
        for form in (Path(os.path.abspath(item)), _real(item)):
            if form not in names:
                names.append(form)
    return tuple(names)


def _own_work(chat_dir: Path, data_dir: Path) -> Path | None:
    """The chat's `work/` when it is really `<chat folder>/work` inside the data folder (no link on the way, so it cannot lead into another chat), else None."""
    if not _clean(chat_dir):
        return None
    real_chat = _real(chat_dir)
    if not contained(real_chat, data_dir) or real_chat == _real(data_dir):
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
        if real != base and contained(real, base) and real not in kept:
            kept.append(real)
    return kept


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
) -> FenceScope:
    """The scope for one command: `writable` is the opened folder (if safe), the chat's `work/`, each safe `always` folder and each safe `once` folder."""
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
    )
