"""The macOS sandbox (SBPL) profile that wraps llama-server itself (board C-166 layer 2, docs/plans/shell-fence.md S8).

llama-server's own tools (`write_file`, `edit_file`, `exec_shell_command`) run as the user, and its `POST /tools` route has no guard: anything on this Mac that
can reach port 8123 can write `~/.margin/prefs.json`, Margin's code, `~/.zshrc` or the llama-server binary. The store's folder guard runs in the page, not here.

The profile is fixed when the server starts, so it cannot know which folders a chat opens later, and the file tools must keep writing in the user's own
projects. So writes are refused EVERYWHERE first (a list of refused folders leaves every other folder open: a `.pth` file in the python libraries, the
Homebrew folders `run.sh` finds `uv`, `node` and `git` in, ~/.local/bin; Opus review of #499), then allowed back ONLY for the temp
folders, the devices and the named project folders (the open folder, the recent ones, those attached to a workspace and `MARGIN_WRITABLE_DIRS`:
`llama_projects.py`), and then the denylist below applies on top of that (the per-call allowlist is the fenced shell, `fence_profile.py`):

1. everything is allowed except writes (`(deny file-write*)`), and writes are allowed back only under the temp folders, the devices and the named project folders above;
2. every write inside the data folder (and every alias of it, `~/.llama-ui-lab`) is refused, then the names the file tools may write are allowed back with
   ONE regex per name (`writable_regex`, a mirror of what `jobguard.py` lets a chat write; `jobguard` still refuses the finer cases);
3. reads of the store's private files are refused (database, settings, `server.env`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/`, `browser-downloads/`, and every
   `job.json`, which holds the approval signature);
4. last, so nothing above allows them back: writes to the login files and other files that run commands or hold keys, the launch-agent folders, Margin's
   code folders and the llama.cpp binary folder, and `file-write-unlink` (the source side of a rename) on every folder ABOVE those: a deny names a path, so
   `mv outer outer.tmp && edit && mv back` would otherwise get round it (Opus review of #480);
5. (C-422: each of these blocks is lifted by its "This is my own Mac" switch, read when the server STARTS, so a switch flipped later reaches llama-server at its next restart;
   Margin's own ports and its single-instance socket are refused whatever a switch says.) No connection to this Mac (`localhost`), no Apple Events and no `open`/LaunchServices: an app started with `open -g` runs OUTSIDE this profile, and a
   curl to the store on :8124 with a forged Origin header gets a token that unlocks its routes (Opus review of #480). llama-server itself never calls the
   store (the page in the browser does; the store calls the server, which is inbound), so nothing it needs is lost. The internet stays open: it fetches models.

SBPL takes the LAST matching rule. A folder name is only ever pasted after `sbpl_quote` accepted it (a bad one raises `ProfileError`, it is never
escaped). The patterns pasted as a regex have the data folder's own name escaped character by character, so a name with `.` or `+` matches only itself.

    python3 -m chatstore.llama_profile --print --data-dir ~/.margin --alias ~/.llama-ui-lab --code-dir <repo> --code-dir <llama-server's folder>
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Iterable
from dataclasses import replace
from pathlib import Path

from .fence_profile import ProfileError, network_rules, sbpl_quote
from .llama_projects import project_folders
from .prefs import Prefs
from .local_access import (
    MIRROR_DIR,
    OFF,
    PHOENIX_PORT,
    SEARXNG_PORT,
    OwnMac,
    desktop_ports,
    mirror_ports,
    own_mac_for,
)

LOGIN_FILES = (".zshrc", ".zprofile", ".zshenv", ".zlogin", ".zlogout", ".bashrc", ".bash_profile", ".bash_login", ".profile", ".cshrc", ".tcshrc", ".gitconfig", ".npmrc")  # run commands later as you
HOME_FOLDERS = (  # launch agents, keys, shell and git config, and the places in home that hold programs a later start runs (home itself is writable: the user's projects)
    "Library/LaunchAgents", ".ssh", ".config/fish", ".config/git", ".config/gh",
    ".local/bin", ".local/share/uv", ".local/share/llama.cpp", ".cargo", ".rustup", ".bun", ".deno", ".volta", ".pyenv", ".rbenv", ".nvm", ".asdf", ".npm-global", "bin", "go/bin",
)
WRITABLE_ALWAYS = (Path("/private/tmp"), Path("/private/var/folders"), Path("/private/var/tmp"), Path("/dev"))  # temp and devices; everything else is a named folder
GIT_NEVER = "^(.*/)?\\.[gG][iI][tT](/.*)?$"  # a repository's `.git` (config and hooks run commands: core.hooksPath, core.fsmonitor), in any case: no write in it, none that moves, replaces or makes one
LAUNCH_FOLDERS = (Path("/Library/LaunchAgents"), Path("/Library/LaunchDaemons"))
PRIVATE_FOLDERS = ("schedule", "index", "cache", "trash", "migrations", "browser-downloads")  # (browser-downloads: what the app browser saved for no chat; no model reads it)
PRIVATE_FILES = ("prefs.json", "server.env", "chats.db", "chats.db-wal", "chats.db-shm", "chats.db-journal")
CHAT = "(workspaces/[^/]+/chats/[^/]+|chats/[^/]+)"  # a chat's folder, in a workspace or not moved yet
WRITABLE_BELOW_DATA = (  # relative to the data folder: what the file tools may write
    CHAT + "/(rules|progress)\\.md",
    CHAT + "/work(/.+)?",  # the folder itself too: a job's work/ is made by the model's first write
    CHAT + "/jobs/[^/]+/(rules|progress|notes)\\.md",
    CHAT + "/jobs/[^/]+/work(/.+)?",
    CHAT + "/jobs/[^/]+/runs/[^/]+/(rules|progress)\\.md",  # a run opened as a chat works in its own folder
    CHAT + "/jobs/[^/]+/runs/[^/]+/work(/.+)?",
    "workspaces/[^/]+/(rules|progress|notes)\\.md",
    "workspaces/[^/]+/notes(/.+)?",
    "me/(rules|progress)\\.md",
)
REGEX_SPECIAL = ".^$*+?{}[]|"


def _escaped(path: str) -> str:
    """`path` for use inside a regex: each regex character gets a backslash. Quoting was already checked, so there is no `"`, `\\`, bracket or control character."""
    return "".join("\\" + ch if ch in REGEX_SPECIAL else ch for ch in path)


def writable_regex(data_dir: Path) -> str:
    """The pattern for a path the file tools may write inside `data_dir` (it must match the whole path). Raises `ProfileError` for a name that cannot be quoted."""
    sbpl_quote(str(data_dir))
    return "^" + _escaped(str(data_dir).rstrip("/")) + "/(" + "|".join(WRITABLE_BELOW_DATA) + ")$"


def _unique(paths: Iterable[Path]) -> list[Path]:
    out: list[Path] = []
    for p in paths:
        if p not in out:
            out.append(p)
    return out


def _holds(outer: Path, inner: Path) -> bool:
    """Is `outer` the folder `inner`, or a folder above it? Compared without regard to case: the disk may ignore it."""
    a, b = str(outer).rstrip("/").casefold(), str(inner).rstrip("/").casefold()
    return a == "" or a == b or b.startswith(a + "/")


def _above(paths: Iterable[Path]) -> list[Path]:
    """Every folder above each of `paths`, nearest first, without repeats and without `/`."""
    out: list[Path] = []
    for p in paths:
        for parent in p.parents:
            if str(parent) != "/" and parent not in out:
                out.append(parent)
    return out


def read_regex(data_dir: Path) -> str:
    """The pattern for any `job.json` below `data_dir` (it must match the whole path)."""
    sbpl_quote(str(data_dir))
    return "^" + _escaped(str(data_dir).rstrip("/")) + "/(.*/)?job\\.json$"


def llama_profile(*, data_dir: Path, aliases: list[Path], code_dirs: list[Path], home: Path, project_dirs: list[Path] | None = None,
                  own_mac: OwnMac = OFF, margin_ports: Iterable[int] = (), docker_runtime: bool = False) -> str:
    """The profile for llama-server. Same input, same text. `ProfileError` for a name that is not absolute or holds a quote, backslash, bracket or control character,
    for a data folder or a code folder that is `/` or the home folder, and for a code folder that holds the data folder."""
    names = _unique([data_dir, *aliases])
    code = _unique(code_dirs)
    projects = _unique(project_dirs or [])
    for folder in (*names, *code, *projects, home):
        sbpl_quote(str(folder))
    for folder in projects:
        if str(folder).rstrip("/") in ("", str(home).rstrip("/")) or _holds(folder, home) or any(_holds(folder, name) or _holds(name, folder) for name in names):
            raise ProfileError("A project folder must not be `/`, the home folder, a folder holding it or the data folder, or inside the data folder.")
    for folder in (data_dir, *code):
        if str(folder).rstrip("/") == "" or str(folder).rstrip("/").casefold() == str(home).rstrip("/").casefold():
            raise ProfileError("The data folder and a code folder must not be `/` or the home folder.")
    for folder in code:
        if any(_holds(folder, name) for name in names):
            raise ProfileError("A code folder must not hold the data folder.")
    out = ["(version 1)", "(allow default)", "(deny file-write*)"]
    out += [f"(allow file-write* (subpath {sbpl_quote(str(p))}))" for p in (*WRITABLE_ALWAYS, *projects)]
    out += [f"(deny file-write* (subpath {sbpl_quote(str(n))}))" for n in names]
    out += [f'(allow file-write* (regex #"{writable_regex(n)}"))' for n in names]
    out += [f"(deny file-read* (subpath {sbpl_quote(str(n / sub))}))" for n in names for sub in PRIVATE_FOLDERS]
    out += [f"(deny file-read* (literal {sbpl_quote(str(n / leaf))}))" for n in names for leaf in PRIVATE_FILES]
    out += [f'(deny file-read* (regex #"{read_regex(n)}"))' for n in names]
    out += [f"(deny file-write* (literal {sbpl_quote(str(home / name))}))" for name in LOGIN_FILES]
    out += [f'(deny file-write* (regex #"{GIT_NEVER}"))']
    guarded = [home / rel for rel in HOME_FOLDERS] + [*LAUNCH_FOLDERS, *code]
    out += [f"(deny file-write* (subpath {sbpl_quote(str(p))}))" for p in guarded]
    out += [f"(deny file-write-unlink (literal {sbpl_quote(str(p))}))" for p in _above([*names, *guarded, *(home / n for n in LOGIN_FILES)])]
    # llama-server runs no host commands of its own except through its tools: it may reach local PORTS when the switch says so, but never start apps, send Apple Events or use
    # local sockets. With TOOLS_RUNTIME=docker:*, llama-server may reach a socket named docker.sock, whatever the switches say. Docker can mount any folder, so llama-server is then not a file fence.
    # A docker runtime (TOOLS_RUNTIME=docker:*) gets the docker socket ALONE, whatever the sockets switch says (and the switch never opens the rest for llama-server).
    own_mac = replace(own_mac, shell_launch=False, shell_apple_events=False, shell_sockets=False)
    out += network_rules(own_mac, margin_ports, docker_socket=docker_runtime)  # last, so nothing above allows them back: the same rules as the fenced shell (fence_profile.py)
    return "\n".join(out) + "\n"


def _own_mac(prefs_file: str | None) -> OwnMac:
    """The switches from the settings file, by the store's own rules (local_access.own_mac_for): no file given means all off; a file that is missing (a store that never ran) takes the default; one that cannot be read, or has no config, means all off."""
    if prefs_file is None:
        return OFF
    return own_mac_for(Prefs(Path(prefs_file)))


def _real(path: str) -> Path:
    """Where `path` really is: the kernel judges a file by its real path, so a profile that names `/var/...` never matches `/private/var/...`. A name that is not absolute is left alone (the profile refuses it)."""
    return Path(os.path.realpath(path)) if path.startswith("/") else Path(path)


def main(argv: list[str]) -> int:
    """`--print`: write the profile to stdout and return 0. Each folder is named as given AND as it really is (links followed). A bad folder name prints one line on stderr, nothing on stdout, and returns 2 (run.sh then starts llama-server unwrapped)."""
    parser = argparse.ArgumentParser(prog="llama_profile")
    parser.add_argument("--print", action="store_true", dest="show")
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--alias", action="append", default=[])
    parser.add_argument("--code-dir", action="append", default=[])
    parser.add_argument("--allow-dir", action="append", default=[], help="a folder the server may write in, besides the ones the store knows (llama_projects.py)")
    parser.add_argument("--home", default=str(Path.home()))
    parser.add_argument("--own-mac-prefs", default=None, help="the settings file (prefs.json): its 'This is my own Mac' switches are applied (a missing file is a fresh install; one that cannot be read means all off)")
    parser.add_argument("--docker-runtime", action="store_true", help="llama-server's tools run in docker (TOOLS_RUNTIME=docker:*): its profile then allows the docker socket (nothing else)")
    parser.add_argument("--margin-port", action="append", type=int, default=[], help="one of Margin's own ports (refused whatever a switch says); 8123, 8124 and the trace viewer's are always added")
    args = parser.parse_args(argv)
    if not args.show:
        print("llama_profile: nothing to do without --print", file=sys.stderr)
        return 2
    try:
        text = llama_profile(
            data_dir=_real(args.data_dir),
            aliases=[Path(args.data_dir), *(_real(a) for a in args.alias), *(Path(a) for a in args.alias)],
            code_dirs=[*(_real(c) for c in args.code_dir), *(Path(c) for c in args.code_dir)],
            home=_real(args.home),
            project_dirs=project_folders(Path(args.data_dir), Path(args.home), args.allow_dir, args.code_dir),
            own_mac=_own_mac(args.own_mac_prefs),
            docker_runtime=args.docker_runtime,
            margin_ports=sorted({8123, 8124, PHOENIX_PORT, SEARXNG_PORT, *args.margin_port, *desktop_ports(Path(args.data_dir) / MIRROR_DIR), *mirror_ports(Path(args.data_dir) / MIRROR_DIR)}),
        )
    except ProfileError as err:
        print(f"llama_profile: {err}", file=sys.stderr)
        return 2
    sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
