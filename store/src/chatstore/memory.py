"""Notes the tutor must always know: how to explain things, and what has been learned so far.

They live as plain files in one folder (default ~/.llama-ui-lab/memory), so they can be edited by
hand and kept in git. Only the files named below are read, in this order, so a stray big file can
never flood the context. The chat UI fetches this once per page load and sends it as part of the
system message, so the text stays identical between requests and the server can reuse its cache.
"""

from __future__ import annotations

from pathlib import Path

FILES = ("rules.md", "progress.md")
MAX_CHARS_PER_FILE = 8000
INTRO = (
    "The user keeps notes outside this chat. Follow the rules exactly. "
    "The progress notes say what they have already been taught, so do not repeat it and do not "
    "assume they understood something unless the notes say so. When a summary of an earlier part of "
    "the chat disagrees with these notes or with what the user says now, the notes and the user win."
)


def files_note(folder: Path, used: list[str]) -> str:
    """Where the notes live, so the assistant edits them there and does not go looking in the project."""
    paths = " and ".join(str(folder / name) for name in used)
    return (
        f"These notes are the files {paths}. To update them, edit exactly those files with your file tools. "
        "Do not look for them in the project folder that may be open: they are not there."
    )


def load_memory(folder: Path) -> tuple[str, list[str]]:
    """-> (text for the system message, names of the files that were used). Empty if none exist."""
    parts: list[str] = []
    used: list[str] = []
    for name in FILES:
        path = folder / name
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8").strip()
        if not text:
            continue
        if len(text) > MAX_CHARS_PER_FILE:
            text = text[:MAX_CHARS_PER_FILE] + f"\n[{name} cut off at {MAX_CHARS_PER_FILE} characters]"
        parts.append(f"## {name}\n\n{text}")
        used.append(name)
    if not parts:
        return "", []
    return INTRO + "\n\n" + files_note(folder, used) + "\n\n" + "\n\n".join(parts), used
