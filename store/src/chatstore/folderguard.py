"""Does a tool call reach outside the folder the person opened? Decided here, in the store, from where the path REALLY leads.

The model's file tools run in llama-server. The app asks this module first, for every call, and runs the tool only on "allow"
(or after the person said yes on a card). A path is followed the way the disk follows it: `~` and `$HOME` are expanded, a
relative path starts in the opened folder, `..` and symbolic links are resolved, and a folder written in another upper/lower
case on a case-insensitive disk (macOS) is still the same folder. A file that does not exist yet is judged by the folder it
would be made in.

Three answers:
  blocked   the chat store's private files (every chat, the database). Nothing allows this: not a grant, not the setting.
  ask       it leaves the opened folder and no saved decision covers it: the person is asked (allow once, always allow this
            folder, deny; deny is the default).
  allow     inside the folder, inside the assistant's own notes, or inside a folder the person said "always allow" for.

The shell tool carries free text, so it is only scanned for obvious paths (`/abs`, `~`, `$HOME`, `..`). For the shell this is a
warning and not a fence, and a saved "always allow" never covers it. Saved decisions live in the settings (prefs.py), one list
of allowed folders per opened folder, under the key Margin.folderAccess.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from .prefs import Prefs

FILE_TOOLS = {"read_file", "write_file", "edit_file", "file_glob_search", "grep_search", "read_media"}
SEARCH_TOOLS = {"file_glob_search", "grep_search"}  # they walk everything under the path
SHELL_TOOLS = {"exec_shell_command"}
WRITE_TOOLS = {"write_file", "edit_file"}
PATH_KEYS = ("path", "file_path", "filepath", "file", "directory", "dir", "cwd", "root")
HARMLESS = re.compile(r"^/dev/(?:null|stdin|stdout|stderr|tty|zero|urandom)$")
# a word that starts a path in a command: /abs, ~, $HOME, ${HOME}, .. (not the // of a web address)
SHELL_PATH = re.compile(r"""(?:^|[\s"'=;|&(<>])((?:\$\{HOME\}|\$HOME|~|\.\.|/)[^\s"';|&)<>]*)""")
GRANTS_KEY = "Margin.folderAccess"
MAX_FOLDERS = 200
MAX_DIRS_PER_FOLDER = 100


@dataclass(frozen=True)
class GuardRoots:
    """What the guard needs to know about the store's own folders."""

    data_dir: Path  # the store's private folder (~/.margin)
    allowed_private: list[Path] = field(default_factory=list)  # the bits of it THIS chat may use
    inside: list[Path] = field(default_factory=list)  # other places that count as inside the folder (the assistant's notes)
    refuse: Callable[[str, bool, bool], bool] | None = None  # (real path, is a write, is a search) -> True: refused even inside an allowed folder (jobguard.py: job folders)
    legacy: list[Path] = field(default_factory=list)  # where the notes, notebooks and episodes were before the chat folders and me/ (chats/<chat>/ at the top, workspaces/<ws>/chats/<chat>/ now): refused by name, even through the link left there


def _real(path: str | Path) -> str:
    return os.path.realpath(path)


def contained(path: str | Path, root: str | Path) -> bool:
    """Is `path` the same place as `root`, or under it, once links and `..` are followed (and case, where the disk ignores it)?"""
    p, r = _real(path), _real(root)
    if p == r or p.startswith(r.rstrip("/") + "/"):
        return True
    try:
        root_stat = os.stat(r)
    except OSError:
        return False
    # another spelling of the same place (a case-insensitive disk): ask the disk, from the nearest part of the path that exists
    q = p
    while True:
        try:
            if os.path.samestat(os.stat(q), root_stat):
                return True
        except OSError:
            pass
        parent = os.path.dirname(q)
        if parent == q:
            return False
        q = parent


def _resolve(raw: str, folder: Path, home: Path) -> str | None:
    """The real absolute path a tool would reach, or None when it cannot be worked out (treated as outside)."""
    text = raw.strip()
    if not text or "\x00" in text:
        return None
    for prefix in ("$HOME", "${HOME}"):
        if text == prefix or text.startswith(prefix + "/"):
            text = "~" + text[len(prefix):]
    if text == "~" or text.startswith("~/"):
        text = str(home) + text[1:]
    elif text.startswith("~"):
        expanded = os.path.expanduser(text)  # ~someone: that person's home, when there is one
        if expanded == text:
            return None
        text = expanded
    try:
        return _real(os.path.join(str(folder), text))
    except (OSError, ValueError):
        return None


def _include_path(pattern: str) -> str | None:
    """A search's `include` pattern can name a place too ("/etc/*", "../other/*.txt"). The part before the first wildcard, or the
    marker "?" when a wildcard comes before a `..` and the place cannot be worked out. None: nothing to judge."""
    parts = pattern.split("/")
    anchored = pattern.startswith(("/", "~", "$HOME", "${HOME}"))
    if not anchored and ".." not in parts:
        return None
    kept: list[str] = []
    for part in parts:
        if re.search(r"[*?\[{]", part):
            if ".." in parts[parts.index(part):]:
                return "?"
            break
        kept.append(part)
    return "/".join(kept) or "/"


def _candidates(tool: str, args: dict[str, object]) -> list[str] | None:
    """The path strings a call carries (None: not a tool this judges)."""
    if tool in FILE_TOOLS:
        found = [v for k in PATH_KEYS if isinstance(v := args.get(k), str) and v.strip()]
        include = args.get("include")
        if isinstance(include, str) and (extra := _include_path(include.strip())):
            found.append(extra)
        return found
    if tool in SHELL_TOOLS:
        command = args.get("command")
        if not isinstance(command, str):
            return []
        tokens = [m.group(1) for m in SHELL_PATH.finditer(command)]
        return [t for t in tokens if not (t.startswith("//") or (set(t) == {"/"} and len(t) > 1))]
    return None


def _folder_of(real: str) -> str:
    return real if os.path.isdir(real) else os.path.dirname(real) or "/"


def check(tool: str, args: dict[str, object], *, folder: Path, home: Path, roots: GuardRoots, granted: list[Path]) -> dict[str, object]:
    """-> {verdict, paths: [{path, dir}], blocked: [path], canRemember}"""
    raw_paths = _candidates(tool, args)
    if raw_paths is None:
        return {"verdict": "allow", "paths": [], "blocked": [], "canRemember": False}
    shell = tool in SHELL_TOOLS
    search = tool in SEARCH_TOOLS
    writes = tool in WRITE_TOOLS or shell  # the shell may write anywhere it names
    blocked: list[str] = []
    ask: list[dict[str, str]] = []
    remember = not shell
    for raw in raw_paths:
        real = _resolve(raw, folder, home) if raw != "?" else None
        if real is None:
            ask.append({"path": raw if raw != "?" else "a path with a wildcard in front of ..", "dir": raw})
            remember = False
            continue
        if HARMLESS.match(real):
            continue
        if roots.legacy and os.path.isabs(raw) and any((lex := os.path.abspath(raw)) == str(r) or lex.startswith(str(r).rstrip("/") + "/") for r in roots.legacy):
            blocked.append(real)  # the old name of a private folder (the UI refuses it by its text; the link would let it through)
            continue
        in_private = contained(real, roots.data_dir)
        if (in_private and not any(contained(real, a) for a in roots.allowed_private)) or (search and contained(roots.data_dir, real)):
            blocked.append(real)
        elif in_private and roots.refuse is not None and roots.refuse(real, writes, search):
            blocked.append(real)  # a job's own files inside an allowed folder (jobguard.py)
        elif in_private or contained(real, folder) or any(contained(real, r) for r in roots.inside):
            continue
        elif not shell and any(contained(real, g) for g in granted):
            continue
        else:
            where = _folder_of(real)
            remember = remember and where != "/"
            if not any(item["path"] == real for item in ask):
                ask.append({"path": real, "dir": where})
    if blocked:
        return {"verdict": "blocked", "paths": [], "blocked": sorted(set(blocked)), "canRemember": False}
    if ask:
        return {"verdict": "ask", "paths": ask, "blocked": [], "canRemember": remember}
    return {"verdict": "allow", "paths": [], "blocked": [], "canRemember": False}


class FolderAccess:
    """The folders the person said "always allow" for, one list per opened folder, kept in the settings."""

    def __init__(self, prefs: Prefs, data_dir: Path) -> None:
        self.prefs = prefs
        self.data_dir = data_dir

    def _load(self) -> dict[str, list[str]]:
        try:
            data = json.loads(self.prefs.all().get(GRANTS_KEY, "{}"))
        except ValueError:
            return {}
        if not isinstance(data, dict):
            return {}
        return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, list)}

    def granted(self, folder: Path) -> list[Path]:
        return [Path(_real(item)) for item in self._load().get(_real(folder), []) if isinstance(item, str)]

    def allow(self, folder: Path, directory: Path) -> None:
        """Remember that `directory` may be used by chats opened on `folder`. Refuses what must never be allowed."""
        if not os.path.isdir(folder):
            raise ValueError("that opened folder does not exist")
        target = _real(directory)
        if not os.path.isdir(target):
            raise ValueError("that is not a folder")
        if target == "/":
            raise ValueError("the whole disk cannot be allowed")
        if contained(target, self.data_dir):
            raise ValueError("Margin's own data folder can never be allowed")
        data = self._load()
        key = _real(folder)
        items = [i for i in data.get(key, []) if isinstance(i, str)]
        if target not in items:
            if len(items) >= MAX_DIRS_PER_FOLDER or (key not in data and len(data) >= MAX_FOLDERS):
                raise ValueError("too many allowed folders: remove some first")
            items.append(target)
        data[key] = items
        self.prefs.set(GRANTS_KEY, json.dumps(data, sort_keys=True))
