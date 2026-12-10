"""Notes the tutor must always know: how to explain things, and what has been learned so far.

Three scopes are read, and only these (docs/plans/workspaces.md section 5; scopes and places in memory_scopes.py):

    me/                  what the model knows about the PERSON, for every chat: rules.md, progress.md, notes.md
    <workspace>/         what holds for THIS project, for every chat in it (a project only): rules.md, progress.md, notes.md, notes/<folder>.md
    <chat folder>/       what holds for THIS chat only (its level, its tone): rules.md, progress.md, notes.md

Another chat's folder and another workspace are never read, so a student learning maths and one learning science each get their own level, and two
projects never see each other's notes. A chat in an implicit workspace (the ordinary chat) has no workspace notes: it gets me/ and itself, as before.
They are plain files, so they can be edited by hand and kept in git. Only the files named below are read, in this order,
so a stray big file can never flood the context. Together they may use NOTES_SHARE (12%) of the model's window (limits.py): an ordinary chat gives one third to me/ and two thirds to
itself; a project gives a quarter to me/, a quarter to the workspace and half to the chat, and what me/ or the workspace does not use goes to the chat. The chat UI fetches the text when a chat opens (GET /api/memory?conv=)
and keeps it for that chat, so it stays identical between requests and the server can reuse its cache.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from .chatdirs import JOB_ID, ChatDirs
from .jobfolders import JobFolders
from .limits import (
    CHARS_PER_TOKEN,
    DEFAULT_WINDOW_TOKENS,
    MAX_WINDOW_TOKENS,
    MIN_WINDOW_TOKENS,
    NOTES_ME_SHARE,
    NOTES_ME_SHARE_PROJECT,
    NOTES_SHARE,
    NOTES_WORKSPACE_SHARE_PROJECT,
)
from .memory_scopes import NONE, inside, job_notes, placement, workspace_names
from .textunits import utf16_len
from .workspace_notes import is_template

FILES = ("rules.md", "progress.md", "notes.md")
INDEX_MAX_CHARS = 1200
INTRO = (
    "The user keeps notes outside this chat. Follow the rules exactly. "
    "The progress notes say what they have already been taught, so do not repeat it and do not "
    "assume they understood something unless the notes say so. When a summary of an earlier part of "
    "the chat disagrees with these notes or with what the user says now, the notes and the user win."
)


def files_note(me: Path, chat: Path | None, used: list[str], workspace: Path | None = None) -> str:
    """Where the notes live, so the assistant edits them there and does not go looking in the project."""
    where = f"The files marked me/ are in {me}"
    if workspace is not None and any(u.startswith("workspace/") for u in used):
        where += f"; the files marked workspace/ are in {workspace}, and hold what is true of this whole project (every chat in it reads them)"
    if chat is not None:
        where += f"; the files marked chat/ are in {chat}, and hold only what is true of this chat"
    return (
        f"These notes are the files {', '.join(used)}. {where}. To update them, edit exactly those files with your file tools. "
        "Do not look for them in the project folder that may be open: they are not there."
    )


def _total_chars(window_tokens: int | None) -> float:
    window = DEFAULT_WINDOW_TOKENS if window_tokens is None else min(max(window_tokens, MIN_WINDOW_TOKENS), MAX_WINDOW_TOKENS)
    return window * NOTES_SHARE * CHARS_PER_TOKEN


def budget_chars(window_tokens: int | None) -> tuple[int, int]:
    """-> (characters for me/, characters for the chat's folder) in an implicit workspace (an ordinary chat): NOTES_SHARE of the window, one third and two thirds."""
    total = _total_chars(window_tokens)
    return int(total * NOTES_ME_SHARE), int(total * (1 - NOTES_ME_SHARE))


def budget_split(window_tokens: int | None, project: bool) -> tuple[int, int, int]:
    """-> (characters for me/, for the workspace, for the chat). An implicit workspace has none of its own: the numbers of `budget_chars`. A project: a quarter, a quarter, half."""
    if not project:
        me, chat = budget_chars(window_tokens)
        return me, 0, chat
    total = _total_chars(window_tokens)
    return int(total * NOTES_ME_SHARE_PROJECT), int(total * NOTES_WORKSPACE_SHARE_PROJECT), int(total * (1 - NOTES_ME_SHARE_PROJECT - NOTES_WORKSPACE_SHARE_PROJECT))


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


def _read(folder: Path, label: str, budget: int, names: tuple[str, ...] | list[str] = FILES, own: bool = False) -> list[Note]:
    """The folder's notes in order, sharing `budget` characters. A file that does not fit is cut with the 'tidy this' message
    and a full copy is saved in the folder's `history/`. `own`: a file is read only if it is a plain file whose real place is inside `folder`
    (the workspace's and the chat's folders: a link to another chat's or workspace's notes reads as nothing)."""
    found = []
    left = budget
    for name in names:
        path = folder / name
        if own and not inside(path, folder):
            continue
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace").strip()
        if not text or (name == "notes.md" and own and is_template(text)):  # a project's notes nobody has written in yet: no tokens for the headings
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
    """What a run opened as a chat knows besides me/ and its own folder (Q6): its project's rules.md and progress.md, those of the chat that made the job,
    and the job's own (never the parent's notes, notebook or episodes, and never the project's notes.md or folder notes). The places come from where the
    job's folder is (memory_scopes.job_notes), never from a `parent` written inside job.json, which a chat's model can edit."""
    folders = JobFolders(dirs)
    return [Note(f"{label}/{path.name}", text, path) for label, path in job_notes(dirs, job_id) if (text := folders.read_note(path))]


def load_memory_parts(dirs: ChatDirs, conv: str | None = None, window_tokens: int | None = None) -> tuple[str, list[dict[str, object]]]:
    """-> (text for the system message, one entry per piece of it). The pieces cover `text` exactly, in order, with no gap:
    the `frame` (the intro and where the files are), then one per file (its `## label` heading, a blank line and its text).
    An entry is {scope: frame|me|workspace|chat|parent|job, file, path, start, end, budgetChars, cut}; start and end are UTF-16 offsets into
    `text`, so the page cuts each piece out of the one text it already holds and nothing is sent twice. `budgetChars` is the
    characters the file's scope may use (me/, workspace/ and chat/ only, else null). Only me/, the chat's OWN workspace (a project only) and the chat's
    own folder are read: the workspace is found from the conversation, never from a name the caller sends."""
    place = placement(dirs, conv) if conv is not None and ChatDirs.run_chat_parts(conv) is None else NONE  # a run chat reads its project's two files through _job_parts
    me_chars, ws_chars, chat_chars = budget_split(window_tokens, place.project)
    dirs.ensure_me()
    notes = _read(dirs.me, "me", me_chars)
    ws_notes: list[Note] = []
    if place.project and place.directory is not None:
        ws_notes = _read(place.directory, "workspace", ws_chars, workspace_names(place), own=True)
        notes += ws_notes
        # a share that is not used passes to the chat (an implicit workspace keeps today's numbers exactly)
        chat_chars += max(me_chars - min(me_chars, sum(len(n.text) for n in notes if n.label.startswith("me/"))), 0)
        chat_chars += max(ws_chars - min(ws_chars, sum(len(n.text) for n in ws_notes)), 0)
    budgets = {"me": me_chars, "workspace": ws_chars, "chat": chat_chars}
    chat_dir = dirs.chat(conv) if conv is not None else None
    if chat_dir is not None:
        notes += _read(chat_dir, "chat", chat_chars, own=True)
    run = ChatDirs.run_chat_parts(conv)
    if run is not None:  # a run opened as a chat also knows its job's rules and progress, and those of the chat that made the job and of its project
        notes += _job_parts(dirs, run[0])
    if not notes:
        return "", []
    head = INTRO + "\n\n" + files_note(dirs.me, chat_dir, [n.label for n in notes], place.directory if place.project else None)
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
    "work": "files you made here; before each save the earlier content is kept in work/.versions/<file>/v0001, v0002 ... (read-only; the file itself is the latest)",
    ".versions": "earlier versions of the files at the top of this chat folder: <file>/v0001, v0002 ... (read-only; the file itself is the latest)",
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
