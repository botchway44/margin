"""What the Memory page shows and the one thing it lets the person write (docs/plans/memory-v2.md section 10).

Read side: the person's own notes (`me/`), the chats with their counts, one chat's remembered notes and stored parts, one part with the way to its
exact words. Write side: `me/rules.md` and `me/progress.md`, through one editor: atomic, owner-only, never through a link, with a copy of the
text it replaces in `me/history/` and a version check (the model may edit the same file in a chat, so a save over a changed note is refused, not merged).

Every path comes from `ChatDirs` (chatdirs.py), so the coming move of chats into workspaces changes that file and not this one. Only the notes named in
NOTE_FILES are ever read, and a path is only opened when it is a plain file that really sits inside the data folder and that the model's own file guard
(jobguard.py) would let a chat read: a run record, a job.json or a notebook log of a job is never listed or opened here.
Nothing here writes while it looks, except what `memory_tree.ensure` already does when a chat is opened (a node for a compaction that has none).
"""

from __future__ import annotations

import hashlib
import os
import time
from collections.abc import Callable
from pathlib import Path

from .chatdirs import SAFE_ID, BadChatId, ChatDirs, check_id
from .jobfolders import JobFolders
from .jobguard import make_refuse
from .limits import ME_HISTORY_KEEP, ME_NOTE_MAX_CHARS, MEMORY_PAGE_SIZE, NOTE_READ_MAX_BYTES, WORDS_PAGE_CHARS
from .memory_tree import NODE_ID, ensure, episode_numbers, load_node
from .safefile import write_private

ME_TITLES = {"rules": "How to work with you", "progress": "Where you are and what you have learned", "notes": "Notes you chose to keep for every chat"}
CHAT_TITLES = {"rules": "Rules for this chat", "progress": "Where this chat is", "notes": "Notes for this chat"}
EDITABLE = ("rules", "progress")
NOTE_FILES = {"rules": "rules.md", "progress": "progress.md", "notes": "notes.md"}
LINE_CHARS = 100
EMPTY_LINE = "Nothing written yet"
PAGE_FILE_BYTES = 200_000  # a node or group page is about 10 KB
TRANSCRIPT_BYTES = 5_000_000  # same as EPISODE_MAX_BYTES


class BadRequest(ValueError):
    """The person (or a page) asked for something that is not a name this page knows. The text is plain words."""


class NotFound(LookupError):
    pass


class Conflict(RuntimeError):
    pass


def _conv(conv: object) -> str:
    try:
        return check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error


def _readable(dirs: ChatDirs, path: Path) -> bool:
    """A plain file (not a link) whose real place is inside the data folder, and which the model's own guard would let a chat read."""
    try:
        if path.is_symlink() or not path.is_file():
            return False
        real = path.resolve(strict=True)
        root = dirs.root.resolve()
        if root != real and root not in real.parents:
            return False
        return not make_refuse(dirs, lambda _job: None, "me")(str(real), False, False)
    except OSError:
        return False


def _read(dirs: ChatDirs, path: Path, limit: int = NOTE_READ_MAX_BYTES) -> tuple[str, bool] | None:
    """(text, cut) of a plain file, or None. Opened without following a link, so a link made after the check is still refused."""
    if not _readable(dirs, path):
        return None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(limit + 1)
    except OSError:
        return None
    return data[:limit].decode("utf-8", errors="replace"), len(data) > limit


def _line(body: str) -> str:
    for raw in body.splitlines():
        line = raw.strip().lstrip("#-* ").strip()
        if line:
            return line if len(line) <= LINE_CHARS else line[: LINE_CHARS - 1].rstrip() + "…"
    return ""


def _version(body: str) -> str:
    return hashlib.sha256(body.encode("utf-8")).hexdigest()[:16]


def _modified(path: Path) -> int:
    try:
        return int(path.stat().st_mtime * 1000)
    except OSError:
        return 0


def _note_row(dirs: ChatDirs, folder: Path, key: str, titles: dict[str, str], editable: bool) -> dict | None:
    path = folder / NOTE_FILES[key]
    found = _read(dirs, path)
    body = found[0] if found else ""
    empty = not body.strip()
    if empty and not editable:
        return None
    return {"key": key, "title": titles[key], "line": EMPTY_LINE if empty else _line(body), "empty": empty, "editable": editable, "modified": _modified(path) if found else 0}


# ---------------------------------------------------------------- about you, jobs, chats


def about(dirs: ChatDirs) -> dict:
    """The person's own notes (rules and progress always, notes.md when it has text) and the jobs that belong to no chat (name and schedule only)."""
    rows = [row for key in NOTE_FILES if (row := _note_row(dirs, dirs.me, key, ME_TITLES, key in EDITABLE))]
    return {"notes": rows, "jobs": _jobs(dirs)}


def _jobs(dirs: ChatDirs) -> list[dict]:
    folders = JobFolders(dirs)
    root = dirs.me / "jobs"
    found: list[dict] = []
    if not root.is_dir() or root.is_symlink():
        return found
    for folder in sorted(root.iterdir()):
        if not folder.is_dir() or folder.is_symlink() or not SAFE_ID.fullmatch(folder.name) or not folder.name.startswith("j-"):
            continue
        try:
            record = folders.read(folder)  # job.json only: never a run record or a notebook
        except (ValueError, OSError):
            continue
        name = " ".join(str(record.get("name", "")).split())[:60]
        if name:
            found.append({"id": folder.name, "name": name, "line": " ".join(str(record.get("schedule", "")).split())[:40]})
    return found


def _chat_counts(dirs: ChatDirs, conv: str) -> tuple[int, int]:
    folder = dirs.chat(conv)
    notes = 0
    for name in NOTE_FILES.values():
        found = _read(dirs, folder / name)
        notes += 1 if found and found[0].strip() else 0
    return notes, len(episode_numbers(dirs.episodes_where_it_is(conv)))


def _chat_modified(dirs: ChatDirs, conv: str) -> int:
    return max(_modified(p) for p in (dirs.chat(conv), dirs.episodes_where_it_is(conv), dirs.notebook_where_it_is(conv)))


def chats(dirs: ChatDirs, names: Callable[[list[str]], dict[str, str]], cursor: int, limit: int = MEMORY_PAGE_SIZE) -> dict:
    """One page of the chats that have a folder, newest first: {items, nextCursor, hasMore, total}. The cursor is how many rows were already given."""
    start = max(cursor, 0)
    size = min(max(limit, 1), MEMORY_PAGE_SIZE)
    ordered = sorted(((_chat_modified(dirs, c), c) for c in dirs.chat_ids()), key=lambda pair: (-pair[0], pair[1]))
    page = ordered[start: start + size]
    titles = names([c for _, c in page])
    items = []
    for stamp, conv in page:
        notes, parts = _chat_counts(dirs, conv)
        items.append({"id": conv, "name": titles.get(conv) or None, "notes": notes, "parts": parts, "modified": stamp})
    more = start + size < len(ordered)
    return {"items": items, "nextCursor": str(start + size) if more else None, "hasMore": more, "total": len(ordered)}


# ---------------------------------------------------------------- one chat


def _remembered(dirs: ChatDirs, conv: str) -> list[dict]:
    rows = [row for key in NOTE_FILES if (row := _note_row(dirs, dirs.chat(conv), key, CHAT_TITLES, False))]
    book = dirs.notebook_where_it_is(conv)
    if _readable(dirs, book / "index.md"):
        pages = len(list((book / "pages").glob("*.md"))) if (book / "pages").is_dir() else 0
        rows.append({"key": "notebook", "title": "Notebook", "line": f"{pages} page{'s' if pages != 1 else ''}, every message word for word", "empty": False, "editable": False, "modified": _modified(book / "index.md")})
    return rows


def _part_row(item: dict) -> dict:
    return {"id": item["id"], "kind": item["kind"], "title": item["title"], "from": item.get("from", 0), "to": item.get("to", 0),
            "decisions": item.get("decisions", 0), "actions": item.get("actions", 0), "parts": len(item.get("children", []))}


def chat(dirs: ChatDirs, conv: object, name: str | None) -> dict:
    """One chat: what is remembered in it (read-only rows) and its stored parts, oldest first (groups of old parts, then the newer parts alone)."""
    conv = _conv(conv)
    if not any(p.is_dir() for p in (dirs.chat(conv), dirs.episodes_where_it_is(conv), dirs.notebook_where_it_is(conv))):
        raise NotFound("there is nothing stored for this chat")
    folder = dirs.episodes_where_it_is(conv)
    parts: list[dict] = []
    if episode_numbers(folder):
        try:
            tree = ensure(dirs, conv)
        except OSError as error:
            raise NotFound("the stored parts of this chat could not be read") from error
        grouped = {child for g in tree["groups"] for child in g["children"]}
        parts = [_part_row(item) for item in [*tree["groups"], *(n for n in tree["nodes"] if n["id"] not in grouped)]]
    return {"id": conv, "name": name, "remembered": _remembered(dirs, conv), "parts": parts}


def chat_with_name(dirs: ChatDirs, conv: object, names: Callable[[list[str]], dict[str, str]]) -> dict:
    conv = _conv(conv)
    return chat(dirs, conv, names([conv]).get(conv) or None)


# ---------------------------------------------------------------- plain text pages


def text(dirs: ChatDirs, scope: object, conv: object, key: object) -> dict:
    """One note as plain text. `scope` is `me` or `chat`; `key` is rules, progress or notes (and notebook for a chat, which opens its index)."""
    if scope == "me" and isinstance(key, str) and key in NOTE_FILES:
        path, title, editable = dirs.me_file(NOTE_FILES[key]), ME_TITLES[key], key in EDITABLE
    elif scope == "chat" and isinstance(key, str) and (key in NOTE_FILES or key == "notebook"):
        chat_id = _conv(conv)
        path = dirs.notebook_where_it_is(chat_id) / "index.md" if key == "notebook" else dirs.chat(chat_id) / NOTE_FILES[key]
        title, editable = ("Notebook" if key == "notebook" else CHAT_TITLES[key]), False
    else:
        raise BadRequest("that note does not exist")
    found = _read(dirs, path)
    if found is None:
        if editable:
            return {"scope": scope, "key": key, "title": title, "text": "", "truncated": False, "editable": True, "version": _version(""), "limit": ME_NOTE_MAX_CHARS}
        raise NotFound("that note is empty or gone")
    body, cut = found
    return {"scope": scope, "key": key, "title": title, "text": body, "truncated": cut, "editable": editable and not cut, "version": _version(body), "limit": ME_NOTE_MAX_CHARS}


# ---------------------------------------------------------------- one part and its exact words


def _part_id(ident: object) -> str:
    if not isinstance(ident, str) or not NODE_ID.fullmatch(ident):
        raise BadRequest("that is not a stored part")
    return ident


def _transcript(dirs: ChatDirs, conv: str, number: int) -> tuple[str, str] | None:
    """(file name, text) of the exact words of compaction `number`, or None."""
    node = load_node(dirs.episodes(conv), number)
    read = _read(dirs, dirs.episodes(conv) / node["transcript"], TRANSCRIPT_BYTES) if node else None
    return (node["transcript"], read[0]) if node and read else None


def part(dirs: ChatDirs, conv: object, ident: object) -> dict:
    """The page of one stored part (the text the model reads) and the name of its exact words (None for a group, which has none of its own)."""
    conv, ident = _conv(conv), _part_id(ident)
    tree = ensure(dirs, conv)
    item = next((i for i in [*tree["groups"], *tree["nodes"]] if i["id"] == ident), None)
    number = int(ident[1:])
    found = _read(dirs, dirs.node_file(conv, number) if ident[0] == "n" else dirs.group_file(conv, number), PAGE_FILE_BYTES) if item else None
    if item is None or found is None:
        raise NotFound("there is no such stored part in this chat")
    exact = _transcript(dirs, conv, number) if ident[0] == "n" else None
    return {**_part_row(item), "text": found[0], "words": {"name": exact[0], "chars": len(exact[1])} if exact else None}


def words(dirs: ChatDirs, conv: object, ident: object, offset: int) -> dict:
    """One page (WORDS_PAGE_CHARS) of the exact words of a stored part: {text, offset, next, total}."""
    conv, ident = _conv(conv), _part_id(ident)
    if ident[0] != "n":
        raise NotFound("a group has no exact words of its own")
    ensure(dirs, conv)
    exact = _transcript(dirs, conv, int(ident[1:]))
    if exact is None:
        raise NotFound("the exact words of this part are gone")
    whole = exact[1]
    start = min(max(offset, 0), len(whole))
    end = min(start + WORDS_PAGE_CHARS, len(whole))
    return {"text": whole[start:end], "offset": start, "next": end if end < len(whole) else None, "total": len(whole)}


# ---------------------------------------------------------------- the one editor


def _prune(folder: Path, stem: str) -> None:
    copies = sorted(folder.glob(f"{stem}-*.md"), key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in copies[: max(len(copies) - ME_HISTORY_KEEP, 0)]:
        try:
            old.unlink()
        except OSError:
            pass


def save_me_note(dirs: ChatDirs, key: object, body: object, base: object) -> dict:
    """Replace me/rules.md or me/progress.md. `base` is the version the person was editing: a note that changed since is refused (Conflict).
    The text it replaces is copied to me/history/ first; the new text is written to a temp file and renamed over it (write_private)."""
    if not isinstance(key, str) or key not in EDITABLE:
        raise BadRequest("only your rules and your progress can be edited here")
    if not isinstance(body, str):
        raise BadRequest("the note must be text")
    if len(body) > ME_NOTE_MAX_CHARS:
        raise BadRequest(f"this note is too long: keep it under {ME_NOTE_MAX_CHARS:,} characters ({len(body):,} now)")
    path = dirs.me_file(NOTE_FILES[key])
    current = _read(dirs, path, ME_NOTE_MAX_CHARS * 4)
    before = current[0] if current else ""
    if base != _version(before):
        raise Conflict("this note changed while you were editing it. Open it again to see the new text")
    dirs.me.mkdir(parents=True, exist_ok=True)
    if before:
        history = dirs.me_history()
        history.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%dT%H%M%S")
        write_private(history / f"{key}-{stamp}-{_version(before)[:8]}.md", before.encode("utf-8"))
        _prune(history, key)
    write_private(path, body.encode("utf-8"))
    return {"key": key, "version": _version(body), "chars": len(body)}
