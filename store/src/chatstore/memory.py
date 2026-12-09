"""Notes the tutor must always know: how to explain things, and what has been learned so far.

Two folders are read, and only these two (docs/plans/memory-v2.md section 3.1):

    me/                  what the model knows about the PERSON, for every chat: rules.md, progress.md, notes.md
    chats/<chat>/        what holds for THIS chat only (its level, its tone): rules.md, progress.md, notes.md

Another chat's folder is never read, so a student learning maths and one learning science each get their own level.
They are plain files, so they can be edited by hand and kept in git. Only the files named below are read, in this order,
so a stray big file can never flood the context. The chat UI fetches the text when a chat opens (GET /api/memory?conv=)
and keeps it for that chat, so it stays identical between requests and the server can reuse its cache.
"""

from __future__ import annotations

from pathlib import Path

from .chatdirs import ChatDirs

FILES = ("rules.md", "progress.md", "notes.md")
MAX_CHARS_PER_FILE = 8000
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


def _read(folder: Path, label: str) -> list[tuple[str, str]]:
    found = []
    for name in FILES:
        path = folder / name
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8").strip()
        if not text:
            continue
        if len(text) > MAX_CHARS_PER_FILE:
            text = text[:MAX_CHARS_PER_FILE] + f"\n[{label}/{name} cut off at {MAX_CHARS_PER_FILE} characters]"
        found.append((f"{label}/{name}", text))
    return found


def load_memory(dirs: ChatDirs, conv: str | None = None) -> tuple[str, list[str]]:
    """-> (text for the system message, labels of the files used: `me/rules.md`, `chat/progress.md`). Empty if none exist.
    `me/` first, then the one chat named. The old `memory/` notes are copied into `me/` the first time."""
    dirs.ensure_me()
    parts = _read(dirs.me, "me")
    chat_dir = dirs.chat(conv) if conv is not None else None
    if chat_dir is not None:
        parts += _read(chat_dir, "chat")
    if not parts:
        return "", []
    used = [label for label, _ in parts]
    body = "\n\n".join(f"## {label}\n\n{text}" for label, text in parts)
    return INTRO + "\n\n" + files_note(dirs.me, chat_dir, used) + "\n\n" + body, used


MADE_BY_CODE = "<!-- Margin writes this index and keeps it current. Edits are overwritten. -->"


def folder_index(title: str, folder: Path, parts: dict[str, str]) -> str:
    """CHAT.md / ME.md: a short index built by code that says what is in a folder and how to open it. Never loaded into a
    prompt by itself; it is the entry when the model or the person looks at the folder."""
    lines = [MADE_BY_CODE, f"# {title}", "", f"This folder: {folder}", "", "What is here (open a file with your file tools; the big parts are never loaded until asked):", ""]
    for name, what in parts.items():
        if (folder / name).exists():
            lines.append(f"- {name}: {what}")
    text = "\n".join(lines) + "\n"
    return text if len(text) <= INDEX_MAX_CHARS else text[: INDEX_MAX_CHARS - 1] + "\n"


CHAT_PARTS = {
    "rules.md": "how this chat should behave (level, tone, format)",
    "progress.md": "where this chat is (subject, lesson)",
    "notes.md": "notes kept for this chat",
    "notebook": "every message of this chat, page by page (index.md lists the pages)",
    "episodes": "what each compaction folded, word for word, with the tool actions",
}
ME_PARTS = {
    "rules.md": "how to work with this person, in every chat",
    "progress.md": "the person's level and history across subjects",
    "notes.md": "notes the person chose to keep for all chats",
}


def write_indexes(dirs: ChatDirs, conv: str | None) -> None:
    """Keep ME.md and CHAT.md current in the folders that exist (a read never makes a folder), and only when the text
    changed, so a read never rewrites a file for nothing."""
    targets = [(dirs.me, "ME.md", "What I know about you", ME_PARTS)]
    if conv is not None:
        targets.append((dirs.chat(conv), "CHAT.md", "This chat", CHAT_PARTS))
    for folder, name, title, parts in targets:
        if not folder.is_dir():
            continue
        text = folder_index(title, folder, parts)
        path = folder / name
        if path.exists():
            current = path.read_text(encoding="utf-8")
            if current == text or not current.startswith(MADE_BY_CODE):
                continue  # up to date, or a file the code did not write: never overwritten
        path.write_text(text, encoding="utf-8")
