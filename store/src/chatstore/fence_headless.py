"""`--headless-shell`: the extra fence for a shell nobody is watching (plan-cli-shell-tool-2026-12-18, S2, section 3).

The app's fence assumes a person at the screen: the internet is open, reads of the home folder are open, the whole environment passes through and in a throwaway store
every "This is my own Mac" switch is on. A store started with `--headless-shell` (margin-cli's stack) adds, to every fenced command, in this order and AFTER every other rule
(SBPL takes the last match): reads of the REAL home and of the temp root refused except the working folders and the toolchains on PATH; Margin's live folders refused again;
no network at all; no keychain, clipboard or window server; no `sudo`; the `.git` control files of each working folder write-protected. The run itself (fence_run.py) also
cuts the environment to an allowlist, caps file size, and kills what a command left behind (`sweep`).

RESIDUAL RISKS (the plan's SECURITY section carries them; each was tried and has no SBPL rule that leaves zsh, git, node and python working):
- A command can read the full ENVIRONMENT of any other process of the same user whose program is not an Apple-protected one (a uv python, anything started from a terminal) through
  sysctl KERN_PROCARGS2. Tried and still leaking: sysctl-read by name, sysctl* by name, process-info-pidinfo, process-info* and process-info-codesignature with `(target others)`, sysctl-name-regex
  `^kern.proc`. So the STORE must be started with an allowlisted environment (margin-cli stack), and the owner's other tools should not hold secrets in their environment.
  test_another_process_environment_is_unreadable (xfail, strict) records it: when a rule is found the test turns green and must be un-xfailed.
- A fork bomb uses the shared process limit until the timeout; there is no memory cap.
- Code a command plants in the working folder (package scripts, build configs, hooks of a repo it creates) runs if someone later uses that folder outside the fence.
- /Users/Shared and system files stay readable.

Pure apart from `pwd`, `realpath`, `ps` and `kill`. Paths go into the text only through the `quote` the caller passes (`fence_profile.sbpl_quote`, which refuses a name that could
open a rule), so this module has no second quoting routine to get wrong.
"""

from __future__ import annotations

import ctypes
import os
import pwd
import re
import signal
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from .fence_grants import (
    LIVE_NAMES,
    LIVE_PORTS,
    NO_GRANTS,
    GrantError,
    Grants,
    grant_allows,
    live_forms,
    live_port_rules,
    network_rules_for,
    parse_grants,
)
from .fence_headless_rules import git_rules as _git_rules
from .fence_headless_rules import nested_rules as _nested_rules
from .fence_headless_rules import secret_rules as _secret_rules
from .fence_scope import _real as real_path

if TYPE_CHECKING:
    from .fence_scope import FenceScope

EXTRA_HOME_VAR = "MARGIN_HEADLESS_EXTRA_HOME"  # tests: one more home folder to protect, always IN ADDITION to the real one
SYSTEM_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"
DEVELOPER_BINS = ("/Applications/Xcode.app/Contents/Developer/usr/bin", "/Library/Developer/CommandLineTools/usr/bin")  # the real git and python3 behind Apple's /usr/bin shims
MARKER_VAR = "MARGIN_FENCE_RUN"
ULIMIT_LINE = "ulimit -H -f 4194304\n"  # zsh counts 512-byte blocks: 2 GB per file. A program cannot raise it again (Python setrlimit: "not allowed to raise maximum limit"); zsh's own `ulimit` builtin only prints the value for -H
MIN_MARKER = 8
OK_NAME = ".fence-ok"  # beside the probe, readable by the profile: a process that may read it AND refuses the probe runs under this command's profile
PROBE_NAME = ".fence-run"  # an empty file in the command's scratch folder: the profile refuses reading it, so `sandbox_check` can tell which processes run under THIS command's profile
DENIED_SERVICES = ("com.apple.SecurityServer", "com.apple.securityd", "com.apple.secd", "com.apple.pasteboard.1", "com.apple.windowserver.active")
DENIED_PROGRAMS = ("/usr/bin/sudo", "/usr/bin/su", "/usr/bin/login", "/usr/bin/osascript")  # `osascript -e 1` sends no Apple Event, so only refusing the program stops it
KEPT = ("USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE")  # copied from the store's environment when it has them (PATH too, below)


class HeadlessRefused(ValueError):
    """The folder is one the headless shell will not run in (the command is answered with the reason and not run)."""


@dataclass(frozen=True)
class HeadlessFence:
    """What the headless rules protect and what they let through. Every path is absolute and real."""

    homes: tuple[Path, ...]  # the real home (from passwd, never $HOME) and the optional test home: read-refused
    tmp_root: Path  # the temp folder holding other stacks' data folders: read-refused except the command's scratch folder
    read_allow: tuple[Path, ...]  # read back in: the writable and private folders and the install prefix of each PATH entry under a home
    git_dirs: tuple[Path, ...]  # working folders that hold a `.git` folder: only everyday git writes are allowed in it (see `_git_rules`)
    data_names: tuple[Path, ...] = ()  # the store's own data folder and its aliases: refused again after a grant's allows, except the chat's own folders
    writable: tuple[Path, ...] = ()  # the folders the scope lets the command change (the chat's own ones inside the data folder are allowed back)
    live: tuple[Path, ...] = ()  # the live Margin data, as written and as it really is: refused last whatever the grants
    live_ports: tuple[int, ...] = LIVE_PORTS  # Margin's live ports, refused last on every address
    grants: Grants = NO_GRANTS  # what the owner opened at launch (fence_grants.py)
    git_bad: tuple[Path, ...] = ()  # working folders whose `.git` is a link or a file (a linked worktree, a submodule): refused, the real git folder is elsewhere


def _under(path: Path, root: Path) -> bool:
    return path == root or str(path).startswith(str(root).rstrip("/") + "/")


LIBRARY_FOLDERS = ("lib", "libexec", "share", "include", "versions")  # what a toolchain keeps beside its `bin`: read back in with the entry itself, nothing else of the install prefix


def _readable_for(entry: str, homes: Iterable[Path], keep_out: Iterable[Path]) -> list[Path]:
    """The folders to read back in for one PATH entry that lies under a home: the entry itself and, for a `bin`, its sibling library folders (`~/.nvm/versions/node/v20/lib`).
    NOT the install prefix (`~/.cargo` holds credentials.toml, `~/.docker` config.json, `~/.local` and `~/.config` anything), never a home itself and never a Margin live folder."""
    if not entry.startswith("/"):
        return []
    real = real_path(Path(entry))
    here = [h for h in homes if _under(real, h)]
    if not here or real in here or any(_under(real, k) or _under(k, real) for k in keep_out):
        return []
    found = [real]
    if real.name == "bin" and real.parent not in here:
        found += [real.parent / name for name in LIBRARY_FOLDERS]
    return found


def headless_for(scope: FenceScope, path_env: str, *, extra_home: str | None = None, tmp_root: Path | None = None, grants: Grants = NO_GRANTS) -> HeadlessFence:
    """The headless fence for one command's scope. The real home is the passwd entry of the user the store runs as: the store's `$HOME` is a temp folder in a throwaway stack."""
    homes: list[Path] = []
    candidates = [Path(pwd.getpwuid(os.getuid()).pw_dir)]
    if extra_home and extra_home.startswith("/") and "\x00" not in extra_home:
        candidates.append(Path(extra_home))
    for item in candidates:
        for form in (Path(os.path.abspath(item)), real_path(item)):
            if form not in homes:
                homes.append(form)
    live = live_forms(homes)
    keep_out = [*scope.data_names, *live]
    allowed = [*scope.writable, *scope.readable_private, *([scope.own_chat] if scope.own_chat is not None else [])]
    allowed += [p for entry in path_env.split(":") for p in _readable_for(entry, homes, keep_out)]
    return HeadlessFence(
        homes=tuple(homes),
        tmp_root=real_path(Path(tempfile.gettempdir())) if tmp_root is None else tmp_root,
        read_allow=tuple(dict.fromkeys(allowed)),
        data_names=tuple(scope.data_names),
        writable=tuple(scope.writable),
        live=live,
        live_ports=tuple(dict.fromkeys([*LIVE_PORTS, *scope.margin_ports])),
        grants=grants,
        git_dirs=tuple(w for w in scope.writable if (w / ".git").is_dir() and not (w / ".git").is_symlink() and w not in grants.write_paths
                       and not _git_lifted(grants, w, scope.data_names)),  # a `path-write:` naming the repo, or the `git` grant, accepts its git hooks
        git_bad=tuple(w for w in scope.writable if ((w / ".git").is_symlink() or (w / ".git").is_file()) and not _git_lifted(grants, w, scope.data_names)),
    )


def _git_lifted(grants: Grants, folder: Path, data_names: Iterable[Path]) -> bool:
    """Is the git hardening of this writable folder lifted by the `git` (or `all`) grant? Only for a working folder: the chat's own folders inside the data folder keep it."""
    return grants.git_free and not any(_under(folder, d) for d in data_names)


def git_lifted_for(h: HeadlessFence, folder: Path) -> bool:
    return _git_lifted(h.grants, folder, h.data_names)


def _ancestors(paths: Iterable[Path], roots: Iterable[Path]) -> list[Path]:
    """The folders above each path that are a refused root or inside one, outermost first, without repeats: they need `file-read-metadata` by literal name (realpath, getcwd)."""
    out: list[Path] = []
    for path in paths:
        for parent in reversed(path.parents):
            if any(_under(parent, r) for r in roots) and parent not in out:
                out.append(parent)
    return out


def headless_rules(h: HeadlessFence, scratch: Path, quote: Callable[[str], str]) -> list[str]:
    """The rules appended LAST to the profile. `quote` is `sbpl_quote`: it raises on a name that could end the string."""
    def q(path: Path) -> str:
        return quote(str(path))

    if h.git_bad:
        raise HeadlessRefused(f"a `.git` that is a link or a file ({h.git_bad[0]}/.git) points at a git folder outside the fence's control. Use a clone made with `git clone --no-hardlinks`.")
    g = h.grants
    roots = [*([] if (g.reads_home or g.approved) else h.homes), *([h.tmp_root] if len(h.tmp_root.parts) > 2 and not g.everything and not g.approved else [])]  # never a root like `/` or `/tmp`'s parent
    allowed = [*h.read_allow, scratch, *g.read_paths, *g.write_paths]
    out = [f"(deny file-read* (subpath {q(r)}))" for r in roots]
    out += [f"(allow file-read* (subpath {q(a)}))" for a in allowed]
    out += [f"(allow file-read-metadata (literal {q(p)}))" for p in _ancestors(allowed, roots)]
    out += grant_allows(g, q)
    # ---- the final block: nothing above (no grant either) can lift what follows, because SBPL takes the LAST match ----
    for live in (() if g.approved else h.live or tuple(home / name for home in h.homes for name in LIVE_NAMES)):  # a working folder inside a live folder is still refused
        out += [f"(deny file-read* (subpath {q(live)}))", f"(deny file-write* (subpath {q(live)}))"]
    out.append(f"(deny file-read-data (literal {q(scratch / PROBE_NAME)}))")
    if not g.approved:
        out += _secret_rules(h.homes, q, keychains_only=g.reads_home)
    if g.any and not g.approved:  # an allow above may cover the store's own data folder (a granted home, `all`): refuse it again, then allow back only this chat's own folders
        out += [f"(deny {op} (subpath {q(d)}))" for d in h.data_names for op in ("file-read*", "file-write*")]
        out += [f"(allow file-read* (subpath {q(p)}))" for p in h.read_allow if any(_under(p, d) for d in h.data_names)]
        out += [f"(allow file-write* (subpath {q(p)}))" for p in h.writable if any(_under(p, d) for d in h.data_names)]
    out += network_rules_for(g)
    if g.any and not g.approved:
        out += live_port_rules(h.live_ports)
    out.append("(deny mach-lookup " + " ".join(f'(global-name "{name}")' for name in DENIED_SERVICES) + ")")
    out += ["(deny user-preference-read)", "(deny user-preference-write)",  # `defaults read -g` goes through cfprefsd; Spotlight (`mdfind`) searches the real home
            '(deny mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent") (global-name-regex #"^com\\.apple\\.metadata\\.mds"))']
    programs = [p for p in DENIED_PROGRAMS if not (p.endswith("osascript") and g.switches.shell_apple_events)]
    out.append("(deny process-exec " + " ".join(f"(literal {q(Path(p))})" for p in programs) + ")")
    out.append("(allow signal (target children))")  # self-protection: a command may signal itself, its process group and its own children (even one that moved to another session) and nothing else.
    # NOT `(target same-sandbox)`: that is true of ANY sandboxed process (a differently sandboxed victim died from it), so it would reach llama-server and the owner's other sandboxed apps
    for folder in h.git_dirs:
        out += _git_rules(folder / ".git", q)
    for folder in (*h.writable, scratch):  # the scratch folder too: a repository built there could be moved into the working folder, and a rename checks only its destination
        if folder not in g.write_paths and not (folder != scratch and git_lifted_for(h, folder)):
            out += _nested_rules(folder, q)
    return out


def headless_env(scratch: Path, base: Mapping[str, str], marker: str) -> dict[str, str]:
    """The environment of a headless command: an allowlist, never `base` minus a denylist (a name nobody listed would get through)."""
    # `/usr/bin/git` is a shim that asks `xcrun`, which writes a cache file into the user's temp folder (refused here, and allowing it would let a command poison the owner's own xcrun cache):
    # the real tools first on PATH need no shim.
    path = base.get("PATH") or SYSTEM_PATH
    dev = next((d for d in DEVELOPER_BINS if os.path.isdir(d)), None)
    env = {"PATH": f"{dev}:{path}" if dev else path}
    env.update({name: base[name] for name in KEPT if name in base})
    env.update({
        "HOME": str(scratch / "home"), "TMPDIR": str(scratch), "TERM": "dumb", "SHELL": "/bin/zsh", "NO_COLOR": "1", "CI": "1", MARKER_VAR: marker,
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "/usr/bin/false", "SSH_ASKPASS": "/usr/bin/false",
        "GIT_SSH_COMMAND": "/usr/bin/false", "GIT_AUTHOR_NAME": "margin-cli model", "GIT_COMMITTER_NAME": "margin-cli model",
        "GIT_AUTHOR_EMAIL": "model@margin-cli.invalid", "GIT_COMMITTER_EMAIL": "model@margin-cli.invalid",
    })
    return env


def _sandbox_check() -> Callable[..., int] | None:
    """libsystem's `sandbox_check(pid, operation, SANDBOX_FILTER_PATH, path)`: 1 when that process's profile refuses the operation. None off macOS or when it cannot be loaded."""
    if sys.platform != "darwin":
        return None
    try:
        func = ctypes.CDLL("/usr/lib/libSystem.B.dylib").sandbox_check
    except (OSError, AttributeError):
        return None
    func.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int]  # the path is the one variadic argument
    func.restype = ctypes.c_int
    return func


def sweep_available() -> bool:
    """Can the sweep tell this command's processes from every other process? A headless command is not run when it cannot (fence_run.py): no silent fallback."""
    return _sandbox_check() is not None


PID_WRAP = 99_999  # macOS numbers processes 1..99999 and then starts over
NEWEST_WINDOW = 64
NEWEST_SECONDS = 0.1


def _libproc() -> ctypes.CDLL | None:
    if sys.platform != "darwin":
        return None
    try:
        return ctypes.CDLL("/usr/lib/libproc.dylib")
    except OSError:
        return None


def _listpids(max_pids: int = 8192) -> list[int]:
    """Process ids in the order the kernel lists them: the NEWEST first (not the largest: ids wrap). Empty when libproc is not available."""
    lib = _libproc()
    if lib is None:
        return []
    buf = (ctypes.c_int * max_pids)()
    count = lib.proc_listallpids(buf, ctypes.sizeof(buf))
    return [buf[i] for i in range(max(min(count, max_pids), 0))]


def _pids() -> list[int]:
    """Every process id except the store itself and its parent. Who a process belongs to is decided by the two probes of `sweep`, not by this list."""
    return [pid for pid in _listpids() if pid > 0 and pid not in (os.getpid(), os.getppid())]


def _under_profile(asker: Callable[..., int], pid: int, probe_b: ctypes.c_char_p, ok_b: ctypes.c_char_p) -> bool:
    """Does this pid run under THIS command's profile: it may read the ok file, refuses the probe file, and may read the ok file again? A pid that does not exist yet answers 'refused' to
    every question, so a process born in it between two questions would read as a hit with only two: the first and the last answer must both be 'allowed'."""
    return asker(pid, b"file-read-data", 1, ok_b) == 0 and asker(pid, b"file-read-data", 1, probe_b) == 1 and asker(pid, b"file-read-data", 1, ok_b) == 0


def newest_pid_probe(probe: Path | None, *, check: Callable[..., int] | None = None, listpids: Callable[[], list[int]] | None = None,
                     seconds: float = NEWEST_SECONDS, clock: Callable[[], float] = time.monotonic) -> bool:
    """Is a process of this command being born right now? A hopper that forks with no pause, starts a session and closes every descriptor has no process that lives long enough for
    a list of processes to name. But the next pid it will use is always close to the newest pid the kernel has handed out, so ask the two probes about the ids around it, over and
    over, for a moment. True on any hit (the caller reports a survivor and refuses the folder). Asks, never kills."""
    asker = check if check is not None else _sandbox_check()
    ok = probe.with_name(OK_NAME) if probe is not None else None
    if asker is None or probe is None or ok is None or not probe.exists() or not ok.exists():
        return False
    probe_b, ok_b = ctypes.c_char_p(os.fsencode(probe)), ctypes.c_char_p(os.fsencode(ok))
    end = clock() + seconds
    while clock() < end:
        listed = (listpids or _listpids)()
        if not listed:
            return False
        top = listed[0]
        for offset in range(-NEWEST_WINDOW, NEWEST_WINDOW + 1):
            pid = (top + offset - 1) % PID_WRAP + 1  # wraps around near the top of the id space
            if _under_profile(asker, pid, probe_b, ok_b):
                return True
    return False


def _marked_by_env(marker: str) -> list[int]:
    """Processes whose environment holds our marker. `ps` hides the environment of Apple's own protected programs (sleep, perl) and of hardened pythons, so this is only a second net."""
    try:
        listing = subprocess.run(["/bin/ps", "-axeww", "-o", "pid=,uid=,command="], capture_output=True, text=True, timeout=10, check=False).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    found = re.compile(rf"(?<![\w=]){MARKER_VAR}={re.escape(marker)}(?![\w-])")
    out: list[int] = []
    for line in listing.splitlines():
        head, _, rest = line.strip().partition(" ")
        uid, _, rest = rest.strip().partition(" ")
        if head.isdigit() and uid.isdigit() and int(uid) == os.getuid() and int(head) not in (os.getpid(), os.getppid()) and found.search(rest):
            out.append(int(head))
    return out


def sweep(marker: str, probe: Path | None = None, *, check: Callable[..., int] | None = None, pids: Callable[[], list[int]] | None = None,
          kill: Callable[[int, int], None] = os.kill) -> int:
    """SIGKILL what one command left behind, whatever process group or session it moved to; the number killed.
    Two nets, both unique to the command. (1) Two files in the command's own scratch folder: `probe` (the profile refuses reading it) and `.fence-ok` (it may read it). A process
    is killed only when it may read the ok file, refuses the probe AND may read the ok file again: that is exactly "runs under THIS command's profile". The owner's sandboxed apps and another headless
    command's processes refuse both (their profiles do not allow this scratch folder), and an unsandboxed process refuses neither, so they all survive; the kernel's own permission check on `kill` is what limits it to this user's processes.
    (2) Processes whose environment holds `MARGIN_FENCE_RUN=<marker>`, a fresh uuid per command. 0 when the marker is too short to be unique.
    `check`, `pids` and `kill` are replaced by tests."""
    if len(marker) < MIN_MARKER or not re.fullmatch(r"[A-Za-z0-9_-]+", marker):
        return 0
    victims = set(_marked_by_env(marker))
    asker = check if check is not None else _sandbox_check()
    if asker is not None and probe is not None and probe.exists() and (ok := probe.with_name(OK_NAME)).exists():
        probe_b, ok_b = ctypes.c_char_p(os.fsencode(probe)), ctypes.c_char_p(os.fsencode(ok))
        victims.update(pid for pid in (pids or _pids)()
                       if _under_profile(asker, pid, probe_b, ok_b))
    killed = 0
    for pid in victims:
        try:
            kill(pid, signal.SIGKILL)
            killed += 1
        except OSError:
            pass
    return killed


CLEAR_SECONDS = 5.0  # how long the final sweep keeps killing and rescanning before it reports survivors
NAP = 0.02


def _scan(probe: Path | None, ok: Path | None, marker: str, asker: Callable[..., int] | None, pids: Callable[[], list[int]] | None) -> set[int]:
    found = set(_marked_by_env(marker))
    if asker is not None and probe is not None and probe.exists() and ok is not None and ok.exists():
        probe_b, ok_b = ctypes.c_char_p(os.fsencode(probe)), ctypes.c_char_p(os.fsencode(ok))
        found.update(pid for pid in (pids or _pids)() if _under_profile(asker, pid, probe_b, ok_b))
    return found


def sweep_until_clear(marker: str, probe: Path | None = None, *, deadline: float = CLEAR_SECONDS, check: Callable[..., int] | None = None,
                      pids: Callable[[], list[int]] | None = None, kill: Callable[[int, int], None] = os.kill,
                      clock: Callable[[], float] = time.monotonic, nap: Callable[[float], None] = time.sleep) -> int:
    """Kill what a command left behind, then scan ALL processes again, until two scans in a row find none: a child forked between a scan and its kill, a fork-hopper and a double-forked
    daemon (the profile is inherited, so `sandbox_check` finds them whatever their name or environment) are all caught on the next pass. Returns the number of processes still
    under the command's profile when `deadline` seconds have passed (0 when clean): only a kill that really failed leaves a survivor. Nothing outside this command's profile is touched."""
    if len(marker) < MIN_MARKER or not re.fullmatch(r"[A-Za-z0-9_-]+", marker):
        return 0
    asker = check if check is not None else _sandbox_check()
    ok = probe.with_name(OK_NAME) if probe is not None else None
    start, quiet = clock(), 0
    while True:
        victims = _scan(probe, ok, marker, asker, pids)
        if not victims:
            quiet += 1
            if quiet >= 2:
                return 0
        else:
            quiet = 0
            for pid in victims:
                try:
                    kill(pid, signal.SIGKILL)
                except OSError:
                    pass
        if clock() - start > deadline:
            return len(_scan(probe, ok, marker, asker, pids))
        nap(NAP)


_POISONED: set[Path] = set()


def poison(folder: Path) -> None:
    """A command left a process behind that could not be killed: nothing more runs for this folder until the store restarts (the process could swap files for links under the file tools)."""
    _POISONED.add(real_path(folder))


def is_poisoned(folder: Path) -> bool:
    return real_path(folder) in _POISONED


def parse_shell_grants(values: Sequence[str], headless: bool, extra_home: str | None = None) -> Grants:
    """The store's `--shell-grant` values. Grants only mean something to a headless store: without the flag any grant is refused (GrantError, exit 2)."""
    if not values:
        return NO_GRANTS
    if not headless:
        raise GrantError("--shell-grant needs --headless-shell")
    homes: list[Path] = []
    for item in (Path(pwd.getpwuid(os.getuid()).pw_dir), *([Path(extra_home)] if extra_home and extra_home.startswith("/") else [])):
        for form in (Path(os.path.abspath(item)), real_path(item)):
            if form not in homes:
                homes.append(form)
    return parse_grants(values, live=live_forms(homes), homes=homes)
