"""The one list that opens a chat's folder text: "Folders of this chat" (C-503). It names the project the chat is in and the chat's other chats (titles only),
marks the working folder, says which folders are open and which are ask-first, and says once that nothing outside them is to be touched. The sections for the
folders follow it (memory_folders.py). The app and the CLI get the same list; the CLI also names the folder it was started in (`start=`) and is told that an
`ask` folder is approved in the terminal."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .memory_folders import ChatFolder

TITLES_SHOWN = 20  # other chats of the project named in the header (the most recent)
TITLE_CHARS = 60  # a title is cut to this many characters (never message text: only the chat's name)
HEADING = "## Folders of this chat"


@dataclass(frozen=True)
class ProjectInfo:
    """The project the chat is in: its name and the names of its other chats, most recent first."""

    name: str
    titles: tuple[str, ...]


def clean_title(name: object) -> str:
    """One line, no control characters or double quotes, cut to TITLE_CHARS. Empty for a chat with no name."""
    if not isinstance(name, str):
        return ""
    text = " ".join("".join(c if c.isprintable() else " " for c in name).replace('"', "'").split())
    return text if len(text) <= TITLE_CHARS else text[: TITLE_CHARS - 1].rstrip() + "…"


def project_info(name: str, chats: list[dict], skip: str | None) -> ProjectInfo:
    """`chats` are the project's conversation rows; `skip` is this chat. Only names are read, never messages."""
    rows = sorted((c for c in chats if c.get("id") != skip), key=lambda c: -int(c.get("lastModified") or 0))
    return ProjectInfo(clean_title(name) or "Project", tuple(t for t in (clean_title(c.get("name")) for c in rows) if t))


def _project_lines(project: ProjectInfo) -> list[str]:
    lines = [f'This chat is in the project "{project.name}".']
    if project.titles:
        shown = project.titles[:TITLES_SHOWN]
        more = len(project.titles) - len(shown)
        listed = "; ".join(f'"{t}"' for t in shown) + (f"; and {more} more" if more else "")
        lines.append(f"Other chats in this project (find what was said in them with search_chats): {listed}.")
    else:
        lines.append("It has no other chats yet. search_chats finds what was said in this project's chats.")
    return lines


def header_text(folders: list[ChatFolder], project: ProjectInfo | None, terminal: bool) -> str:
    """The list for `folders` (already ordered: working folder, open folders, ask-first folders). Empty when there are no folders."""
    if not folders:
        return ""
    lines = [HEADING, ""]
    if project is not None:
        lines += _project_lines(project)
    ask = "the person is asked in the terminal before you use it" if terminal else "Margin asks the person before the file tools use it"
    for folder in folders:
        if folder.working:
            lines.append(f"Working folder (read and change files): {folder.path}")
        elif folder.access == "always":
            lines.append(f"Also open to you (read and change files): {folder.label}: {folder.path}")
        else:
            lines.append(f"Attached, ask first ({ask}): {folder.label}: {folder.path}")
    if any(f.working for f in folders):
        lines.append('"here", "this folder", "status" and "the project" mean the working folder unless another folder is named.')
    if len(folders) > 1:
        lines.append("Files with the same name (README.md, NOTES.md) can exist in several folders: always say which folder a file is from.")
    lines.append("Do not touch anything outside these folders unless the user asks.")
    return "\n".join(lines)
