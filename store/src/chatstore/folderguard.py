"""Does a tool call reach outside the folder the person opened? Decided here, in the store, from where the path REALLY leads.

The model's file tools run in llama-server. The app asks this module first, for every call, and runs the tool only on "allow"
(or after the person said yes on a card). A path is followed the way the disk follows it: `~` and `$HOME` are expanded, a
relative path starts in the opened folder, `..` and symbolic links are resolved, and a folder written in another upper/lower
case on a case-insensitive disk (macOS) is still the same folder. A file that does not exist yet is judged by the folder it
would be made in.

Three answers:
  blocked   the chat store's private files: every chat but this one, every workspace's notes but this chat's, the database, schedule/, trash/ ...
            Nothing allows this: not a grant, not the setting. What a chat MAY reach in there is guardscope.py's list; what it may not write
            inside that list is jobguard.py.
  ask       it leaves the opened folder and no saved decision covers it: the person is asked (allow once, always allow this
            project, deny; deny is the default).
  allow     inside the opened folder, inside the part of the store's folder that is this chat's, or inside a folder the person said "always
            allow" for (an attached folder at level `always` in the chat's workspace: folders.json).

The shell tool carries free text, so this check only scans it for obvious paths (`/abs`, `~`, `$HOME`, `..`) to ask first. That scan is a
courtesy and not the fence (it cannot see `cd ~ && cat .margin/x` except by the data folder's bare name, variables, scripts or a program that opens the file itself): the fence is the macOS sandbox the command runs in (`fence_run.py`, `fence_profile.py`, via POST /api/shell/run),
which lets it write only in the chat's folders, the always-allowed folders and the folders approved for that one command. Reads are not fenced.
Saved decisions live in the chat's workspace
(`folders.json`, workspaces.py `attach`); a chat with no workspace yet uses the older list in the settings (prefs.py, Margin.folderAccess,
`FolderAccess` below), which the migration turns into attached folders.

The old folder names (notebooks/, episodes/, memory/) are refused by their text, read before any link is followed, in any upper/lower-case or
Unicode spelling and through any name of the data folder (`through_legacy`).
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from . import link_scan
from .link_scan import contained as contained
from .prefs import Prefs

FILE_TOOLS = {"read_file", "write_file", "edit_file", "file_glob_search", "grep_search", "read_media"}
SEARCH_TOOLS = {"file_glob_search", "grep_search"}  # they walk everything under the path
SHELL_TOOLS = {"exec_shell_command"}
WRITE_TOOLS = {"write_file", "edit_file"}
PATH_KEYS = ("path", "file_path", "filepath", "file", "directory", "dir", "cwd", "root")
HARMLESS = re.compile(r"^/dev/(?:null|stdin|stdout|stderr|tty|zero|urandom)$")
# a word that starts a path in a command: /abs, ~, $HOME, ${HOME}, .. (not the // of a web address)
SHELL_PATH = re.compile(r"""(?:^|[\s"'=;|&(<>])((?:\$\{HOME\}|\$HOME|~|\.\.|/)[^\s"';|&)<>]*)""")
# the data folder named with no anchor (`cd ~ && cat .margin/chats.db`): judged as if it were under home. Same pattern in folder-scope.ts (agent-core).
BARE_DATA_NAME = re.compile(r"""(?:^|[\s"'=;|&(<>])((?:\./)?\.(?:margin|llama-ui-lab)(?:/[^\s"';|&)<>]*)?)(?=$|[\s"';|&)<>])""", re.IGNORECASE)
# The body of `cat >> f <<'EOF' ... EOF` (or tee): text written to a file, not words the shell runs. It is only a plain writer when the delimiter is quoted (nothing
# expands in the body) and nothing on the command line pipes it on or substitutes. Its path-like words (`from '../src/x'`) are not paths the command reaches.
# `bash <<EOF`, a pipe to a shell, an unquoted delimiter: still scanned in full. Same pattern in folder-scope.ts (agent-core).
FILE_HEREDOC = re.compile(r"""(?:^|[\n;&])[ \t]*(?:cat|tee)\b[^\n<|`$]*<<-?[ \t]*(['"])(\w+)\1[^\n|`$]*\n.*?\n[ \t]*\2[ \t]*(?=\n|$)""", re.DOTALL)
QUOTED_HOME = re.compile(r"""(["'])(\$\{HOME\}|\$HOME)\1(?=/|\s|$)""")
GRANTS_KEY = "Margin.folderAccess"
MAX_FOLDERS = 200
MAX_DIRS_PER_FOLDER = 100


@dataclass(frozen=True)
class GuardRoots:
    """What the guard needs to know about the store's own folders."""

    data_dir: Path  # the store's private folder (~/.margin)
    allowed_private: list[Path] = field(default_factory=list)  # the bits of it THIS chat may use
    inside: list[Path] = field(default_factory=list)  # other places that count as inside the opened folder
    refuse: Callable[[str, bool, bool], bool] | None = None  # (real path, is a write, is a search) -> True: refused even inside an allowed folder (jobguard.py: job folders)
    legacy: list[Path] = field(default_factory=list)  # where the notes, notebooks and episodes were before the chat folders and me/ (chats/<chat>/ at the top, workspaces/<ws>/chats/<chat>/ now): refused by name, even through the link left there


def _real(path: str | Path) -> str:
    return os.path.realpath(path)


def _fold(name: str) -> str:
    return unicodedata.normalize("NFD", name).casefold()


def _expand(raw: str, folder: Path, home: Path) -> str | None:
    """The absolute path a tool names, with `~` and `$HOME` filled in and a relative path started in `folder`, before any link is followed
    (None when it cannot be worked out)."""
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
    return os.path.join(str(folder), text)


def _resolve(raw: str, folder: Path, home: Path) -> str | None:
    """The real absolute path a tool would reach, or None when it cannot be worked out (treated as outside)."""
    expanded = _expand(raw, folder, home)
    if expanded is None:
        return None
    try:
        return _real(expanded)
    except (OSError, ValueError):
        return None


def through_legacy(expanded: str, legacy: list[Path]) -> bool:
    """Does the path, read as written (`..` collapsed, no link followed), go through one of the old folder names? It is judged by the text because
    the link left at the old name would otherwise lead to a place the chat may use. The data folder may be named by any link that leads to it (the
    old data-folder name), and the old name in any upper/lower case or Unicode spelling (`NOTEBOOKS`, `notebookſ`)."""
    parts = [p for p in os.path.normpath(expanded).split("/") if p]
    for root in legacy:
        want = _fold(root.name)
        try:
            parent = os.stat(root.parent)
        except OSError:
            continue
        for i, part in enumerate(parts):
            if _fold(part) != want:
                continue
            try:
                if os.path.samestat(os.stat("/" + "/".join(parts[:i])), parent):
                    return True
            except OSError:
                continue
    return False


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


def shell_paths(command: str) -> list[str]:
    """The path words a shell command names, as the scan reads them. A WARNING for the ask card, never the fence (the kernel rule the command runs under
    is). It cannot see variables, scripts, `eval` or a program that opens the file itself. Shared test vectors with the page's copy (agent-core folder-scope.ts):
    tests/vectors/shell-scan.json."""
    command = FILE_HEREDOC.sub(lambda m: m.group(0).split("\n", 1)[0], command)  # the file's contents are data: keep the command line, drop the body
    text = QUOTED_HOME.sub(lambda m: m.group(2), command)  # "$HOME"/.margin reads as one path
    found = [m.group(1) for m in SHELL_PATH.finditer(text)]
    found = [t for t in found if t == ".." or t.startswith("../") or not t.startswith("..")]
    found = [t[1:] if re.match(r"//[^/]", t) else t for t in found]  # //Users/x is /Users/x
    found = [t for t in found if not (set(t) == {"/"} and len(t) > 1)]
    bare = ["~/" + m.group(1).removeprefix("./") for m in BARE_DATA_NAME.finditer(text)]
    return found + bare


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
        return shell_paths(command)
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
    unresolved: list[str] = []
    ask: list[dict[str, str]] = []
    remember = not shell
    walked: list[str] = []  # folders a search tool will walk: scanned for links below (C-207)
    for raw in raw_paths:
        real = _resolve(raw, folder, home) if raw != "?" else None
        if real is None:
            if tool in WRITE_TOOLS:  # a write to a place that cannot be worked out is never a question: it could be a file the store keeps versions of
                unresolved.append(raw)
                continue
            ask.append({"path": raw if raw != "?" else "a path with a wildcard in front of ..", "dir": raw})
            remember = False
            continue
        if HARMLESS.match(real):
            continue
        if roots.legacy and (lexical := _expand(raw, folder, home)) is not None and through_legacy(lexical, roots.legacy):
            blocked.append(real)  # the old name of a private folder (the UI refuses it by its text; the link would let it through)
            continue
        in_private = contained(real, roots.data_dir)
        if (in_private and not any(contained(real, a) for a in roots.allowed_private)) or (search and contained(roots.data_dir, real)):
            blocked.append(real)
        elif in_private and roots.refuse is not None and roots.refuse(real, writes, search):
            blocked.append(real)  # a job's own files inside an allowed folder (jobguard.py)
        elif in_private or contained(real, folder) or any(contained(real, r) for r in roots.inside):
            walked += [real] if search else []
            continue
        elif not shell and any(contained(real, g) for g in granted):
            walked += [real] if search else []
            continue
        else:
            where = _folder_of(real)
            remember = remember and where != "/"
            if not any(item["path"] == real for item in ask):
                ask.append({"path": real, "dir": where})
    if search and not any(isinstance(args.get(k), str) and str(args[k]).strip() for k in PATH_KEYS):
        walked.append(_real(folder))  # a search with no path starts in the opened folder
    link_reason = ""
    for real in walked:
        links = link_scan.links_leaving(Path(real), inside=[folder, *roots.inside, *granted], data_dir=roots.data_dir, allowed_private=roots.allowed_private)
        if isinstance(links, link_scan.Unchecked):
            blocked.append(real)  # the folder could not be checked fully: never let an unchecked folder through
            link_reason = "too many files to check. Pick a smaller folder." if links.reason == "too_many" else "a folder inside it could not be read. Pick another folder."
            continue
        for f in links:
            if f.private or (f.in_data and roots.refuse is not None and roots.refuse(f.leads_to, False, True)):
                blocked.append(real)  # a link into private data, or into a part of it the job guard keeps out of searches (me/jobs)
                link_reason = "a link inside that folder leads into Margin's private data."
            elif not f.in_data and not any(item["path"] == f.leads_to for item in ask):
                ask.append({"path": f.leads_to, "dir": _folder_of(f.leads_to)})
    if blocked:
        got: dict[str, object] = {"verdict": "blocked", "paths": [], "blocked": sorted(set(blocked)), "canRemember": False}
        return {**got, "reason": link_reason} if link_reason else got
    if unresolved:
        return {"verdict": "blocked", "paths": [], "blocked": sorted(set(unresolved)), "canRemember": False, "reason": "that path could not be worked out to a real place, so the file was not written. Use a plain path inside your working folder."}
    if ask:
        return {"verdict": "ask", "paths": ask, "blocked": [], "canRemember": remember}
    return {"verdict": "allow", "paths": [], "blocked": [], "canRemember": False}


class FolderAccess:
    """The older list of folders the person said "always allow" for, one per opened folder, kept in the settings. Used only for a chat that has no
    workspace yet; a chat in a workspace keeps its grants in that workspace's folders.json (workspaces.py)."""

    def __init__(self, prefs: Prefs, data_dir: Path, home: Path | None = None) -> None:
        self.prefs = prefs
        self.data_dir = data_dir
        self.home = home if home is not None else Path.home()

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
        if contained(self.data_dir, target):
            raise ValueError("a folder that holds Margin's own data folder cannot be allowed: pick the project's own folder")
        if target == _real(self.home):
            raise ValueError("your whole home folder cannot be allowed: pick the project's own folder")
        data = self._load()
        key = _real(folder)
        items = [i for i in data.get(key, []) if isinstance(i, str)]
        if target not in items:
            if len(items) >= MAX_DIRS_PER_FOLDER or (key not in data and len(data) >= MAX_FOLDERS):
                raise ValueError("too many allowed folders: remove some first")
            items.append(target)
        data[key] = items
        self.prefs.set(GRANTS_KEY, json.dumps(data, sort_keys=True))
