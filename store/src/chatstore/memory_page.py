"""What the Memory page shows and the one thing it lets the person write (docs/plans/memory-v2.md section 10).

Read side: the person's own notes (`me/`), the chats with their counts, one chat's remembered notes and stored parts, one part with the way to its
exact words. Write side: `me/rules.md` and `me/progress.md`, through one editor: atomic, owner-only, never through a link, with a copy of the
text it replaces in `me/history/` and a version check (the model may edit the same file in a chat, so a save over a changed note is refused, not merged).

Every path comes from `ChatDirs` (chatdirs.py), so the coming move of chats into workspaces changes that file and not this one. Only the notes named in
NOTE_FILES are ever read, and a path is only opened when it is a plain file that really sits inside the data folder and that the model's own file guard
(jobguard.py) would let a chat read: a run record, a job.json or a notebook log of a job is never listed or opened here.
Looking never writes and never moves a folder: a part and its words are read from the files where they are (a chat still in the old layout is shown as it
is, never migrated), and only the chat page repairs a damaged or missing tree (`memory_tree.ensure`) when the chat already lives in its own folder.
A save over a note is guarded by a version (a hash of the bytes read) and, inside this process, by one lock per file; the model writes the same files from
a chat with its own file tools and takes no lock, so the window between the version check and the rename is kept to a few microseconds and a lost update
there is the same as two people saving the same file.
"""

from __future__ import annotations

import bisect
import json
import os
from collections.abc import Callable
from pathlib import Path

from .chatdirs import SAFE_ID, BadChatId, ChatDirs, check_id
from .jobfolders import JobFolders
from .limits import ME_NOTE_MAX_CHARS, MEMORY_PAGE_SIZE, NOTE_READ_MAX_BYTES, TRANSCRIPT_SERVE_BYTES, WORDS_PAGE_BYTES
from .memory_tree import NODE_ID, ensure, episode_numbers, item_of, load_node
from .memory_files import EDITABLE, NOTE_FILES, NOTES_MD_REASON, BadRequest, Conflict, NotFound, _raw, _read, _readable, _size, _version, _why_not_editable  # noqa: F401  (this module is the face of the page: the routes and tests reach the errors and the editor here)
from .memory_notes import save_me_note  # noqa: F401

ME_TITLES = {"rules": "How to work with you", "progress": "Where you are and what you have learned", "notes": "Notes you chose to keep for every chat"}
CHAT_TITLES = {"rules": "Rules for this chat", "progress": "Where this chat is", "notes": "Notes for this chat"}
LINE_CHARS = 100
EMPTY_LINE = "Nothing written yet"
PAGE_FILE_BYTES = 200_000  # a node or group page is about 10 KB
TREE_FILE_BYTES = 2_000_000


def _conv(conv: object) -> str:
    try:
        return check_id(conv)
    except BadChatId as error:
        raise BadRequest("that is not a chat") from error


def _line(body: str) -> str:
    for raw in body.splitlines():
        line = raw.strip().lstrip("#-* ").strip()
        if line:
            return line if len(line) <= LINE_CHARS else line[: LINE_CHARS - 1].rstrip() + "…"
    return ""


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
    root = dirs.me_jobs()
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
    notes = 0
    for name in NOTE_FILES.values():
        found = _read(dirs, dirs.chat_file(conv, name))
        notes += 1 if found and found[0].strip() else 0
    return notes, len(episode_numbers(dirs.episodes_where_it_is(conv)))


def _chat_modified(dirs: ChatDirs, conv: str) -> int:
    return max(_modified(p) for p in (dirs.chat(conv), dirs.episodes_where_it_is(conv), dirs.notebook_where_it_is(conv)))


def _cursor_key(cursor: str | None) -> tuple[int, str] | None:
    """`<modified ms>:<chat id>` -> the place in the order; anything else is None (the first page)."""
    if not cursor or len(cursor) > 120 or ":" not in cursor:
        return None
    stamp, _, conv = cursor.partition(":")
    return (-int(stamp), conv) if stamp.isdigit() and SAFE_ID.fullmatch(conv) else None


_NAMES_AT_A_TIME = 400  # well under SQLite's limit on bound values in one query


def _names_of(names: Callable[[list[str]], dict[str, str]], ids: list[str]) -> dict[str, str]:
    found: dict[str, str] = {}
    for start in range(0, len(ids), _NAMES_AT_A_TIME):
        found.update(names(ids[start: start + _NAMES_AT_A_TIME]))
    return found


def chats(dirs: ChatDirs, names: Callable[[list[str]], dict[str, str]], cursor: str | None, limit: int = MEMORY_PAGE_SIZE) -> dict:
    """One page of the chats that have a folder and either still exist or still hold something, newest first: {items, nextCursor, hasMore, total}.
    The order is by the newest change of a chat's folders, which is approximate (a folder's time moves when a file is added or removed in it, not on every
    edit of a file inside). The cursor is a PLACE in that order (`<time>:<id>`), not a row count, so a chat that moves up while the person reads does not
    repeat or skip another."""
    size = min(max(limit, 1), MEMORY_PAGE_SIZE)
    found = sorted(((-_chat_modified(dirs, c), c) for c in dirs.chat_ids()))
    titled = _names_of(names, [c for _, c in found])
    # A chat that was deleted (no name any more) and kept nothing is not listed: there is nothing to open and nobody to ask about. One that still holds a note or a stored part stays, so what it holds can be read or tidied.
    ordered = [(n, c) for n, c in found if titled.get(c) or any(_chat_counts(dirs, c))]
    after = _cursor_key(cursor)
    start = bisect.bisect_right(ordered, after) if after is not None else 0
    page = ordered[start: start + size]
    titles = {c: titled[c] for _, c in page if titled.get(c)}
    items = []
    for negative, conv in page:
        notes, parts = _chat_counts(dirs, conv)
        items.append({"id": conv, "name": titles.get(conv) or None, "notes": notes, "parts": parts, "modified": -negative})
    more = start + size < len(ordered)
    return {"items": items, "nextCursor": f"{items[-1]['modified']}:{items[-1]['id']}" if more and items else None, "hasMore": more, "total": len(ordered)}


# ---------------------------------------------------------------- one chat


def _remembered(dirs: ChatDirs, conv: str) -> list[dict]:
    rows = [row for key in NOTE_FILES if (row := _note_row(dirs, dirs.chat(conv), key, CHAT_TITLES, False))]
    index = dirs.notebook_index(conv)
    if _readable(dirs, index):
        pages = len(list(dirs.notebook_pages(conv).glob("*.md"))) if dirs.notebook_pages(conv).is_dir() else 0
        rows.append({"key": "notebook", "title": "Notebook", "line": f"{pages} page{'s' if pages != 1 else ''}, every message word for word", "empty": False, "editable": False, "modified": _modified(index)})
    return rows


def _part_row(item: dict) -> dict:
    return {"id": item["id"], "kind": item["kind"], "title": item["title"], "from": item.get("from", 0), "to": item.get("to", 0),
            "decisions": item.get("decisions", 0), "actions": item.get("actions", 0), "parts": len(item.get("children", []))}


def _stored_tree(dirs: ChatDirs, conv: str) -> dict | None:
    """tree.json as it is on disk when it is whole: it lists exactly the compactions the folder has and every node file is usable. Reads only."""
    found = _raw(dirs, dirs.tree_path_at(conv), TREE_FILE_BYTES)
    if found is None or found[1]:
        return None
    try:
        tree = json.loads(found[0])
    except ValueError:
        return None
    nodes, groups = (tree.get("nodes"), tree.get("groups")) if isinstance(tree, dict) else (None, None)
    if not isinstance(nodes, list) or not isinstance(groups, list) or not all(isinstance(i, dict) and isinstance(i.get("id"), str) and NODE_ID.fullmatch(i["id"]) for i in [*nodes, *groups]):
        return None
    folder = dirs.episodes_where_it_is(conv)
    numbers = episode_numbers(folder)
    if [n.get("episode") for n in nodes] != numbers or any(load_node(folder, i) is None or not dirs.node_path_at(conv, i).is_file() for i in numbers):
        return None
    return tree


def chat(dirs: ChatDirs, conv: object, name: str | None) -> dict:
    """One chat: what is remembered in it (read-only rows) and its stored parts, oldest first (groups of old parts, then the newer parts alone).
    A whole tree.json is only read. A missing or damaged one is made again, but only for a chat that already has its own folder: a chat still in the old
    layout is not moved by looking at it (the app moves it when the chat is opened), so it shows no parts until then."""
    conv = _conv(conv)
    if not any(p.is_dir() for p in (dirs.chat(conv), dirs.episodes_where_it_is(conv), dirs.notebook_where_it_is(conv))):
        raise NotFound("there is nothing stored for this chat")
    parts: list[dict] = []
    if episode_numbers(dirs.episodes_where_it_is(conv)):
        tree = _stored_tree(dirs, conv)
        if tree is None and dirs.episodes_where_it_is(conv) == dirs.chat(conv) / "episodes":
            try:
                tree = ensure(dirs, conv)
            except OSError as error:
                raise NotFound("the stored parts of this chat could not be read") from error
        if tree is not None:
            grouped = {child for g in tree["groups"] for child in g.get("children", [])}
            parts = [_part_row(item) for item in [*tree["groups"], *(n for n in tree["nodes"] if n["id"] not in grouped)]]
    return {"id": conv, "name": name, "remembered": _remembered(dirs, conv), "parts": parts}


def chat_with_name(dirs: ChatDirs, conv: object, names: Callable[[list[str]], dict[str, str]]) -> dict:
    conv = _conv(conv)
    return chat(dirs, conv, names([conv]).get(conv) or None)


# ---------------------------------------------------------------- plain text pages


def text(dirs: ChatDirs, scope: object, conv: object, key: object) -> dict:
    """One note as plain text. `scope` is `me` or `chat`; `key` is rules, progress or notes (and notebook for a chat, which opens its index).
    `editable` is false, with a plain `reason`, for a file that is not yours to edit here, is longer than a read, or is not UTF-8 text."""
    if scope == "me" and isinstance(key, str) and key in NOTE_FILES:
        path, title, mine = dirs.me_file(NOTE_FILES[key]), ME_TITLES[key], key in EDITABLE
    elif scope == "chat" and isinstance(key, str) and (key in NOTE_FILES or key == "notebook"):
        chat_id = _conv(conv)
        path = dirs.notebook_index(chat_id) if key == "notebook" else dirs.chat_file(chat_id, NOTE_FILES[key])
        title, mine = ("Notebook" if key == "notebook" else CHAT_TITLES[key]), False
    else:
        raise BadRequest("that note does not exist")
    base = {"scope": scope, "key": key, "title": title, "limit": ME_NOTE_MAX_CHARS}
    raw = _raw(dirs, path, NOTE_READ_MAX_BYTES)
    if raw is None:
        if mine:
            return {**base, "text": "", "truncated": False, "editable": True, "reason": None, "version": _version(b"")}
        raise NotFound("that note is empty or gone")
    data, cut = raw
    reason = _why_not_editable(data, cut, mine, scope == "me" and key == "notes")
    return {**base, "text": data.decode("utf-8", errors="replace"), "truncated": cut, "editable": reason is None and mine, "reason": reason if scope == "me" else None, "version": _version(data)}


def _part_id(ident: object) -> str:
    if not isinstance(ident, str) or not NODE_ID.fullmatch(ident):
        raise BadRequest("that is not a stored part")
    return ident


def _group(dirs: ChatDirs, conv: str, number: int, ident: str) -> dict | None:
    found = _raw(dirs, dirs.group_path_at(conv, number, "json"), PAGE_FILE_BYTES)
    try:
        item = json.loads(found[0]) if found and not found[1] else None
    except ValueError:
        return None
    ok = isinstance(item, dict) and item.get("id") == ident and isinstance(item.get("title"), str) and isinstance(item.get("children"), list)
    return item if ok else None


def part(dirs: ChatDirs, conv: object, ident: object) -> dict:
    """The page of one stored part (the text the model reads) and the name and size of its exact words (None for a group, which has none of its own).
    Reads the part's own files only: it never rebuilds the tree and never reads the transcript."""
    conv, ident = _conv(conv), _part_id(ident)
    number = int(ident[1:])
    node = load_node(dirs.episodes_where_it_is(conv), number) if ident[0] == "n" else None
    item = item_of(node) if node is not None else (_group(dirs, conv, number, ident) if ident[0] == "g" else None)
    found = _read(dirs, dirs.node_path_at(conv, number) if ident[0] == "n" else dirs.group_path_at(conv, number), PAGE_FILE_BYTES) if item else None
    if item is None or found is None:
        raise NotFound("there is no such stored part in this chat")
    size = _size(dirs, dirs.transcript_path_at(conv, number)) if node is not None else None
    return {**_part_row(item), "text": found[0], "words": {"name": ChatDirs.transcript_name(number), "bytes": size} if size is not None else None}


def words(dirs: ChatDirs, conv: object, ident: object, offset: int) -> dict:
    """One page (WORDS_PAGE_BYTES) of the exact words of a stored part: {text, offset, next, total, cut}. Offsets and `total` are bytes of the file;
    a page never ends inside a character (its end moves on), and an offset inside one starts at the next. Only the page is read. `cut` is true when the
    file is longer than the page serves (TRANSCRIPT_SERVE_BYTES), so "word for word" is never claimed for a part that was cut."""
    conv, ident = _conv(conv), _part_id(ident)
    if ident[0] != "n":
        raise NotFound("a group has no exact words of its own")
    number = int(ident[1:])
    path = dirs.transcript_path_at(conv, number)
    size = _size(dirs, path) if load_node(dirs.episodes_where_it_is(conv), number) is not None else None
    if size is None:
        raise NotFound("the exact words of this part are gone")
    total = min(size, TRANSCRIPT_SERVE_BYTES)
    start = min(max(offset, 0), total)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            buf = os.pread(fd, min(WORDS_PAGE_BYTES + 4, total - start), start) if start < total else b""
        finally:
            os.close(fd)
    except OSError as error:
        raise NotFound("the exact words of this part are gone") from error
    lead = 0
    while lead < len(buf) and (buf[lead] & 0xC0) == 0x80:
        lead += 1  # an offset inside a character starts at the next one
    end = min(WORDS_PAGE_BYTES + lead, len(buf))
    while end < len(buf) and (buf[end] & 0xC0) == 0x80:
        end += 1  # the page ends after the character, never in it
    stop = min(start + end, total)
    return {"text": buf[lead:end].decode("utf-8", errors="replace"), "offset": start + lead, "next": stop if stop < total else None, "total": total, "cut": size > total}


# ---------------------------------------------------------------- the one editor
