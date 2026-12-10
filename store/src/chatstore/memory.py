"""Notes the tutor must always know: how to explain things, and what has been learned so far.

Two folders are read, and only these two (docs/plans/memory-v2.md section 3.1):

    me/                  what the model knows about the PERSON, for every chat: rules.md, progress.md, notes.md
    <chat folder>/       what holds for THIS chat only (its level, its tone): rules.md, progress.md, notes.md

Another chat's folder is never read, so a student learning maths and one learning science each get their own level.
They are plain files, so they can be edited by hand and kept in git. Only the files named below are read, in this order,
so a stray big file can never flood the context. Together they may use NOTES_SHARE (12%) of the model's window (limits.py): one third for me/, two thirds for the chat. The chat UI fetches the text when a chat opens (GET /api/memory?conv=)
and keeps it for that chat, so it stays identical between requests and the server can reuse its cache.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from .chatdirs import JOB_ID, ChatDirs
from .jobfolders import JobFolders
from .limits import CHARS_PER_TOKEN, DEFAULT_WINDOW_TOKENS, MAX_WINDOW_TOKENS, MIN_WINDOW_TOKENS, NOTES_ME_SHARE, NOTES_SHARE
from .textunits import utf16_len

FILES = ("rules.md", "progress.md", "notes.md")
INDEX_MAX_CHARS = 1200
INTRO = (
    "The user keeps notes outside this chat. Follow the rules exactly. "
    "The progress notes say what they have already been taught, so do not repeat it and do not "
    "assume they understood something unless the notes say so. When a summary of an earlier part of "
    "the chat disagrees with these notes or with what the user says now, the notes and the user win."
)


def files_note(me: Path, chat: Path | None, used: list[str]) -> str:
    """Where the notes live, so the assistant edits them there and does not go looking in the project."""
    where = f"The files marked me/ are in {me}"
    if chat is not None:
        where += f"; the files marked chat/ are in {chat}, and hold only what is true of this chat"
    return (
        f"These notes are the files {', '.join(used)}. {where}. To update them, edit exactly those files with your file tools. "
        "Do not look for them in the project folder that may be open: they are not there."
    )


def budget_chars(window_tokens: int | None) -> tuple[int, int]:
    """-> (characters for me/, characters for the chat's folder): NOTES_SHARE of the window, one third and two thirds."""
    window = DEFAULT_WINDOW_TOKENS if window_tokens is None else min(max(window_tokens, MIN_WINDOW_TOKENS), MAX_WINDOW_TOKENS)
    total = window * NOTES_SHARE * CHARS_PER_TOKEN
    return int(total * NOTES_ME_SHARE), int(total * (1 - NOTES_ME_SHARE))


def _full_copy(folder: Path, name: str, text: str) -> Path:
    """Save the whole file before it is cut: <folder>/history/<name>-<hash>.md. Named by content, so the same text is saved once
    and a second read makes the same prompt."""
    target = folder / "history" / f"{Path(name).stem}-{hashlib.sha256(text.encode('utf-8')).hexdigest()[:10]}.md"
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    return target


@dataclass(frozen=True)
class Note:
    """One file that went into the notes: its label (`me/rules.md`), the text as sent, where it lives, and whether it was cut to fit."""

    label: str
    text: str
    path: Path
    cut: bool = False


def _read(folder: Path, label: str, budget: int) -> list[Note]:
    """The folder's notes in order, sharing `budget` characters. A file that does not fit is cut with the 'tidy this' message
    and a full copy is saved (as worknotes.py does for NOTES.md)."""
    found = []
    left = budget
    for name in FILES:
        path = folder / name
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8").strip()
        if not text:
            continue
        cut = len(text) > left
        if cut:
            copy = _full_copy(folder, name, text)
            shown = text[: max(left, 0)]
            text = (shown + "\n" if shown else "") + (
                f"[{label}/{name} is too long for the notes budget ({len(text)} characters): only the first {len(shown)} are shown. "
                f"Tidy it now: move finished items into topic files and leave one-line pointers. A full copy is in {copy}.]"
            )
            left = 0
        else:
            left -= len(text)
        found.append(Note(f"{label}/{name}", text, path, cut))
    return found


def _job_parts(dirs: ChatDirs, job_id: str) -> list[Note]:
    """The parent chat's and the job's own rules.md and progress.md (never the parent's notes, notebook or episodes). The parent is the
    chat whose folder the job sits in (a place only the store makes), never a `parent` written inside job.json, which a chat's model can edit."""
    folders = JobFolders(dirs)
    found = folders.find(job_id)
    if found is None:
        return []
    parent = found.parent.parent.name if found.parent.parent.parent == dirs.chats else None
    sources = ([("parent", dirs.chats / parent)] if parent is not None else []) + [("job", found)]
    parts: list[Note] = []
    for label, folder in sources:
        for name in ("rules.md", "progress.md"):
            if text := folders.read_note(folder / name):
                parts.append(Note(f"{label}/{name}", text, folder / name))
    return parts


def load_memory_parts(dirs: ChatDirs, conv: str | None = None, window_tokens: int | None = None) -> tuple[str, list[dict[str, object]]]:
    """-> (text for the system message, one entry per piece of it). The pieces cover `text` exactly, in order, with no gap:
    the `frame` (the intro and where the files are), then one per file (its `## label` heading, a blank line and its text).
    An entry is {scope: frame|me|chat|parent|job, file, path, start, end, budgetChars, cut}; start and end are UTF-16 offsets into
    `text`, so the page cuts each piece out of the one text it already holds and nothing is sent twice. `budgetChars` is the
    characters the file's scope may use (me/ and chat/ only, else null)."""
    me_chars, chat_chars = budget_chars(window_tokens)
    dirs.ensure_me()
    notes = _read(dirs.me, "me", me_chars)
    budgets = {"me": me_chars, "chat": chat_chars}
    chat_dir = dirs.chat(conv) if conv is not None else None
    if chat_dir is not None:
        notes += _read(chat_dir, "chat", chat_chars)
    run = ChatDirs.run_chat_parts(conv)
    if run is not None:  # a run opened as a chat also knows its job's rules and progress, and those of the chat that made the job
        notes += _job_parts(dirs, run[0])
    if not notes:
        return "", []
    head = INTRO + "\n\n" + files_note(dirs.me, chat_dir, [n.label for n in notes])
    text = head
    pieces: list[dict[str, object]] = [{"scope": "frame", "file": "", "path": None, "start": 0, "end": utf16_len(head), "budgetChars": None, "cut": False}]
    for note in notes:
        start = utf16_len(text)
        text += f"\n\n## {note.label}\n\n{note.text}"
        scope, _, name = note.label.partition("/")
        pieces.append({"scope": scope, "file": name, "path": str(note.path), "start": start, "end": utf16_len(text), "budgetChars": budgets.get(scope), "cut": note.cut})
    return text, pieces


def load_memory(dirs: ChatDirs, conv: str | None = None, window_tokens: int | None = None) -> tuple[str, list[str]]:
    """-> (text for the system message, labels of the files used: `me/rules.md`, `chat/progress.md`). Empty if none exist.
    `me/` first, then the one chat named. The old `memory/` notes are copied into `me/` the first time. Together they use at most
    NOTES_SHARE of the model's window (`window_tokens`, 32k when not given): one third for me/, two thirds for the chat."""
    text, pieces = load_memory_parts(dirs, conv, window_tokens)
    return text, [f"{p['scope']}/{p['file']}" for p in pieces if p["scope"] != "frame"]


MADE_BY_CODE = "<!-- Margin writes this index and keeps it current. Edits are overwritten. -->"


def folder_index(title: str, folder: Path, parts: dict[str, str], extra: list[str] | None = None) -> str:
    """CHAT.md / ME.md: a short index built by code that says what is in a folder and how to open it. Never loaded into a
    prompt by itself; it is the entry when the model or the person looks at the folder."""
    lines = [MADE_BY_CODE, f"# {title}", "", f"This folder: {folder}", "", "What is here (open a file with your file tools; the big parts are never loaded until asked):", ""]
    for name, what in parts.items():
        if (folder / name).exists():
            lines.append(f"- {name}: {what}")
    lines += extra or []
    text = "\n".join(lines) + "\n"
    return text if len(text) <= INDEX_MAX_CHARS else text[: INDEX_MAX_CHARS - 1] + "\n"


CHAT_PARTS = {
    "rules.md": "how this chat should behave (level, tone, format)",
    "progress.md": "where this chat is (subject, lesson)",
    "notes.md": "notes kept for this chat",
    "notebook": "every message of this chat, page by page (index.md lists the pages)",
    "episodes": "what each compaction folded, word for word, with the tool actions",
    "work": "files you made here; each save keeps the earlier content in work/.versions/<file>/v0001, v0002 ... (read-only; the file itself is the latest)",
    "jobs": "scheduled jobs made in this chat, one folder each (job.json, rules.md, progress.md, notebook, runs)",
}
ME_PARTS = {
    "rules.md": "how to work with this person, in every chat",
    "progress.md": "the person's level and history across subjects",
    "notes.md": "notes the person chose to keep for all chats",
}


MAX_JOB_LINES = 8


def job_lines(dirs: ChatDirs, conv: str) -> list[str]:
    """One line per scheduled job made in this chat (name, schedule, last status, folder), at most MAX_JOB_LINES. Read from each job.json;
    a damaged one is left out. Only for the chat's own folder: another chat's jobs are never listed here."""
    folders = JobFolders(dirs)
    found: list[tuple[Path, dict]] = []
    for folder in sorted((dirs.chat(conv) / "jobs").glob("j-*")):
        record = _job_record(folders, folder) if JOB_ID.fullmatch(folder.name) and folder.is_dir() and not folder.is_symlink() else None
        if record is not None:
            found.append((folder, record))
    lines = ["", "Scheduled jobs made in this chat:"] if found else []
    for folder, record in found[:MAX_JOB_LINES]:
        name = " ".join(str(record.get("name", "")).split())[:40]
        lines.append(f"- {name} ({record.get('schedule')}; last run: {record.get('lastStatus') or 'none yet'}): jobs/{folder.name}/")
    if len(found) > MAX_JOB_LINES:
        lines.append(f"- and {len(found) - MAX_JOB_LINES} more in jobs/")
    return lines


def _job_record(folders: JobFolders, folder: Path) -> dict | None:
    try:
        return folders.read(folder)
    except (ValueError, OSError):
        return None


def write_indexes(dirs: ChatDirs, conv: str | None) -> None:
    """Keep ME.md and CHAT.md current in the folders that exist (a read never makes a folder), and only when the text
    changed, so a read never rewrites a file for nothing."""
    targets: list[tuple[Path, str, str, dict[str, str], list[str]]] = [(dirs.me, "ME.md", "What I know about you", ME_PARTS, [])]
    if conv is not None:
        targets.append((dirs.chat(conv), "CHAT.md", "This chat", CHAT_PARTS, job_lines(dirs, conv)))
    for folder, name, title, parts, extra in targets:
        if not folder.is_dir():
            continue
        text = folder_index(title, folder, parts, extra)
        path = folder / name
        if path.exists():
            current = path.read_text(encoding="utf-8")
            if current == text or not current.startswith(MADE_BY_CODE):
                continue  # up to date, or a file the code did not write: never overwritten
        path.write_text(text, encoding="utf-8")
