"""Whiteboard templates (docs/plans/chat-whiteboard.md, section 4): a starting prompt and an optional starter layout.

A template is a folder named for it: `<name>/prompt.md` (front matter `title` and `description`, then the prompt the assistant is given) and, optionally,
`<name>/start.excalidraw` (a board file the board starts from). The ones Margin ships are `templates/board/` in the app and are read-only. Your own are the same
folders in `templates/board/` of the Margin data folder; one with the same name as a shipped one wins. A template is read as text and capped, and a bad one is
SKIPPED (the shipped one of that name, if any, is used instead), never shown and never an error. The blank board is not a template: with none picked the board starts empty.
"""

from __future__ import annotations

import json
import os
import re
import stat
from dataclasses import dataclass
from pathlib import Path

NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
MAX_PROMPT_CHARS = 8000
MAX_LAYOUT_BYTES = 1_000_000
MAX_LAYOUT_ELEMENTS = 5000
MAX_TITLE = 80
MAX_DESCRIPTION = 200
MAX_TEMPLATES = 100  # folders looked at in each place
PROMPT_FILE = "prompt.md"
LAYOUT_FILE = "start.excalidraw"
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
LAYOUT_KEYS = ("type", "version", "source", "appState", "files")
FORBIDDEN_TYPES = frozenset({"iframe", "embeddable"})  # what the board never draws (the page drops them too); a template never carries them into a chat's file


@dataclass(frozen=True)
class Template:
    name: str
    title: str
    description: str
    prompt: str
    layout: dict | None  # the starter board (an Excalidraw file), or None for a blank start
    builtin: bool

    def summary(self) -> dict:
        return {"name": self.name, "title": self.title, "description": self.description, "builtin": self.builtin, "hasLayout": self.layout is not None}

    def detail(self) -> dict:
        return {**self.summary(), "prompt": self.prompt, "layout": self.layout}


def _read_text(path: Path, limit: int) -> str | None:
    """The file as text, or None when it is missing, is not a plain file (a link is never followed), is longer than `limit` bytes or is not UTF-8. Never reads more than `limit` bytes."""
    try:
        # O_NOFOLLOW: a link swapped in after any check is refused by the open itself, so there is no gap between "is it a link" and "open it"
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_NONBLOCK", 0))
        with os.fdopen(fd, "rb") as handle:
            if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                return None
            data = handle.read(limit + 1)
        if len(data) > limit:
            return None
        return data.decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def parse_prompt(text: str) -> tuple[str, str, str] | None:
    """(title, description, prompt) from a prompt.md, or None when it is not one: front matter with a title, and a prompt that is not empty and not too long."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        return None
    try:
        end = next(i for i in range(1, len(lines)) if lines[i].strip() == "---")
    except StopIteration:
        return None
    fields: dict[str, str] = {}
    for line in lines[1:end]:
        key, sep, value = line.partition(":")
        if sep and key.strip() in ("title", "description"):
            fields[key.strip()] = CONTROL.sub("", value).strip()
    prompt = CONTROL.sub("", "\n".join(lines[end + 1:])).strip()
    title, description = fields.get("title", ""), fields.get("description", "")
    if not title or len(title) > MAX_TITLE or len(description) > MAX_DESCRIPTION or not prompt or len(prompt) > MAX_PROMPT_CHARS:
        return None
    return title, description, prompt


def parse_layout(text: str) -> dict | None:
    """The starter board from a start.excalidraw, or None when it is not valid JSON, not a board object, or has too many elements."""
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):  # a file nested so deep that the parser gives up is a bad layout, not an error for the whole list
        return None
    if not isinstance(data, dict) or not isinstance(data.get("elements"), list) or len(data["elements"]) > MAX_LAYOUT_ELEMENTS:
        return None
    if not all(isinstance(e, dict) and isinstance(e.get("type"), str) for e in data["elements"]):
        return None
    # only these keys of a template's file are kept: anything else (above all `modelIds`, the record of what the model made, which only the page writes) never reaches a chat's board file
    kept = {key: data[key] for key in LAYOUT_KEYS if key in data}
    return {**kept, "elements": [_clean(e) for e in data["elements"] if e["type"] not in FORBIDDEN_TYPES]}


def _clean(element: dict) -> dict:
    """The element without what could carry a page or a link into the board: no `link`, and no `customData.generationData` (the HTML an iframe would draw)."""
    out = {**element, "link": None}
    data = out.get("customData")
    if isinstance(data, dict) and "generationData" in data:
        out["customData"] = {k: v for k, v in data.items() if k != "generationData"}
    return out


def load_one(folder: Path, builtin: bool) -> Template | None:
    """One template from its folder, or None when the name is not allowed or anything in it is bad."""
    name = folder.name
    if not NAME.match(name) or folder.is_symlink() or not folder.is_dir() or folder.parent.is_symlink() or folder.parent.parent.is_symlink():
        return None
    text = _read_text(folder / PROMPT_FILE, MAX_PROMPT_CHARS * 4 + 2000)  # UTF-8 may take 4 bytes a character
    parsed = parse_prompt(text) if text is not None else None
    if parsed is None:
        return None
    layout: dict | None = None
    if (folder / LAYOUT_FILE).exists() or (folder / LAYOUT_FILE).is_symlink():
        raw = _read_text(folder / LAYOUT_FILE, MAX_LAYOUT_BYTES)
        layout = parse_layout(raw) if raw is not None else None
        if layout is None:
            return None  # a layout that cannot be used makes the whole template bad: half of one is worse than none
    return Template(name, parsed[0], parsed[1], parsed[2], layout, builtin)


def _load_dir(root: Path | None, builtin: bool) -> dict[str, Template]:
    found: dict[str, Template] = {}
    if root is None or root.is_symlink() or root.parent.is_symlink():  # a link where the templates folder (or the one above it) should be is never followed
        return found
    try:
        folders = sorted(root.iterdir())[:MAX_TEMPLATES]
    except OSError:
        return found
    for folder in folders:
        template = load_one(folder, builtin)
        if template is not None:
            found[template.name] = template
    return found


def load_templates(shipped: Path | None, user: Path | None) -> list[Template]:
    """Every usable template, shipped first in the order of their names, then the person's own. A person's template of the same name replaces the shipped one."""
    merged = {**_load_dir(shipped, True), **_load_dir(user, False)}
    return sorted(merged.values(), key=lambda t: (t.builtin is False, t.name))


def find_template(shipped: Path | None, user: Path | None, name: str) -> Template | None:
    """One template by name, or None (an unknown name, a name that is not allowed, a bad template). Only that folder is read."""
    if not NAME.match(name):
        return None
    mine = load_one(user / name, False) if user is not None else None
    if mine is not None:
        return mine
    return load_one(shipped / name, True) if shipped is not None else None
