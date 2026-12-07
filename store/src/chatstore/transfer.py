"""Move or copy a chat's files when its working folder changes, and find a folder from a short name.

`/move <folder>` and `/copy <folder>` in the chat: the chat switches to the new folder and the files it made
come along. The page works out which files (the ones its write_file / edit_file calls wrote, or everything with
`all`) and asks this module to do the filesystem part, which is where the safety lives:

  - only plain files that really are inside the old folder are touched (a path that points outside it, or a
    link that leads outside it, is refused);
  - nothing is ever overwritten: a file that already exists in the new folder is left alone and reported;
  - `all` skips hidden files and folders, node_modules, .git, .venv and __pycache__, stops at 500 files or 200 MB, and is
    refused for the home folder and for the root of the disk;
  - the old and the new folder must be different, and both must already exist.
"""

from __future__ import annotations

import shutil
from pathlib import Path

SKIP_DIRS = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".pytest_cache", ".cache"}
MAX_FILES = 500
MAX_BYTES = 200 * 1024 * 1024


class TransferError(ValueError):
    pass


def _inside(path: Path, root: Path) -> bool:
    return path == root or root in path.parents


def _walk(root: Path, skip: Path | None) -> list[Path]:
    found: list[Path] = []
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        # hidden files and folders (.git, .env, .DS_Store ...) and build folders are not carried by `all`
        if any(part.startswith(".") or part in SKIP_DIRS for part in rel.parts):
            continue
        if skip is not None and _inside(path.resolve(), skip):
            continue
        if path.is_file() and not path.is_symlink():
            found.append(path)
    return found


def transfer(source: str, target: str, mode: str, files: list[str] | None = None, everything: bool = False) -> dict:
    if mode not in ("move", "copy"):
        raise TransferError("mode must be move or copy")
    src, dst = Path(source), Path(target)
    if not src.is_absolute() or not dst.is_absolute():
        raise TransferError("both folders must be full paths")
    if not src.is_dir():
        raise TransferError(f"the old folder does not exist: {source}")
    if not dst.is_dir():
        raise TransferError(f"the new folder does not exist: {target}")
    src, dst = src.resolve(), dst.resolve()
    if src == dst:
        raise TransferError("the old and the new folder are the same")
    if src in (Path("/"), Path.home().resolve()):
        raise TransferError("refusing to move files out of the home folder or the root of the disk")

    skipped: list[dict] = []
    chosen: list[Path] = []
    if everything:
        chosen = _walk(src, dst if _inside(dst, src) else None)
    for item in files or []:
        path = Path(item)
        try:
            real = path.resolve(strict=True)
        except OSError:
            skipped.append({"file": item, "reason": "not found"})
            continue
        if not _inside(real, src) or real.is_dir() or not real.is_file():
            skipped.append({"file": item, "reason": "not a file inside the old folder"})
        elif real not in chosen:
            chosen.append(real)
    if len(chosen) > MAX_FILES:
        raise TransferError(f"{len(chosen)} files is more than the {MAX_FILES} this will move at once")
    if sum(p.stat().st_size for p in chosen) > MAX_BYTES:
        raise TransferError("more than 200 MB: move that by hand")

    done: list[str] = []
    for real in chosen:
        rel = real.relative_to(src)
        out = dst / rel
        if out.exists():
            skipped.append({"file": str(rel), "reason": "already exists in the new folder"})
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        (shutil.move if mode == "move" else shutil.copy2)(str(real), str(out))
        done.append(str(rel))
    return {"mode": mode, "done": done, "skipped": skipped, "from": str(src), "to": str(dst)}


def find_folders(text: str, home: Path | None = None) -> list[str]:
    """Folders a short name could mean. A full path (/..., ~/...) means itself; a name like `Github/my-project` or
    `my-project` is looked for under the home folder, up to three levels down. Several answers are returned as they are:
    the caller asks the user, it does not pick."""
    home = (home or Path.home()).resolve()
    text = text.strip().rstrip("/")
    if not text:
        return []
    if text.startswith("~") or text.startswith("/"):
        path = Path(text).expanduser() if text.startswith("~") else Path(text)
        return [str(path.resolve())] if path.is_dir() else []
    tail = [p for p in text.split("/") if p and p != "."]
    if ".." in tail:
        return []
    found: list[str] = []

    def walk(folder: Path, depth: int) -> None:
        if depth > 3:
            return
        try:
            entries = sorted(e for e in folder.iterdir() if e.is_dir() and not e.is_symlink())
        except OSError:
            return
        for entry in entries:
            if entry.name.startswith(".") or entry.name in SKIP_DIRS or entry.name in {"Library", "Applications"}:
                continue
            parts = entry.relative_to(home).parts
            if [p.lower() for p in parts[-len(tail):]] == [t.lower() for t in tail]:
                found.append(str(entry))
            walk(entry, depth + 1)

    walk(home, 1)
    return found[:8]
