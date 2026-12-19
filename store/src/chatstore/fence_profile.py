"""The macOS sandbox (SBPL) profile text for one fenced shell command (board C-166, docs/plans/shell-fence.md S3).

Pure: text in, text out. No process is started and no file is read. The runner (S4) passes the text to `sandbox-exec -p`.

SBPL decides by the LAST rule that matches, so the order below matters:

1. everything is allowed, then every write outside the scope list (plus the scratch folder and a few device files) is refused;
2. the data folder and every alias name get `deny file-read*` and `deny file-write*`, before any allow below;
3. the folders the scope lists as writable, and the private folders it lists as readable, are allowed back in;
4. each folder ABOVE a writable or readable private folder, inside the data folder, gets `file-read-metadata` by LITERAL name (C-260): `realpath(3)`
   (Python's launcher, ensurepip) looks at every folder on the way to the venv, and the data deny above refuses even that. Metadata is the
   name's existence, size and times: listing a folder or reading a file still needs `file-read-data`, which stays refused;
5. a job's signed state is refused for reading again (C-265): `job.json` anywhere in the data folder, and the run records and notebook of `me/jobs/<job>/`
   (the folder guard refuses them to the file tools, jobguard.py; `me/` and the chat folder are readable, so the fence must say it too). Case-insensitive,
   because the disk may ignore case. The job's notes, JOB.md and rules stay readable;
   A job run's own chat folder is `me/jobs/<job>/runs/<run>/`: it is allowed back in after those denies (`scope.own_chat`), but `job.json` stays refused in it;
7. Margin's own code folders are refused for writing again (belt and braces), then the network, socket, Apple Event and app-launch rules (`network_rules`).
   Each of those blocks is lifted by its "This is my own Mac" switch (`scope.own_mac`, C-422); Margin's own ports and its single-instance socket are refused LAST, so
   no switch lifts them. What a real `sandbox-exec` showed (docs/plans/local-access.md, Slice 1): a later deny beats an earlier allow for `remote ip` and for
   `remote unix-socket`; `remote ip "localhost:*"` also covers this Mac's own LAN address; the socket the sandbox sees is the REAL path of the single-instance socket
   (Chromium links it from the user-data folder into a temp folder), so the deny names the file name, not the folder; and `lsopen` takes no filter that works, so
   Margin cannot be shielded from `open` here (the desktop app asks before it takes a folder from a second launch, desktop/argv-folder.js).

A folder name is only ever pasted after `sbpl_quote` has accepted it. A name that could end the string or open a rule is refused
with `ProfileError`: it is never escaped, because an escape that is wrong once is a hole in a fence.
"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path

from .fence_headless import headless_rules
from .fence_scope import FenceScope
from .local_access import OwnMac


class ProfileError(ValueError):
    """A folder name that cannot be written into the profile safely."""


def sbpl_quote(path: str) -> str:
    """`path` as a quoted profile string. Raises `ProfileError` for a name that is not absolute or holds `"`, a backslash, `)`, `(`, a control character (newline, NUL, tab...) or DEL."""
    if not path.startswith("/"):
        raise ProfileError("A folder in the fence must be an absolute path.")
    for ch in path:
        if ch in '"\\()' or ord(ch) < 0x20 or ord(ch) == 0x7F:
            raise ProfileError("A folder name with a quote, backslash, bracket or control character cannot go in the fence profile.")
    return f'"{path}"'


def _subpaths(paths: Iterable[Path]) -> list[str]:
    """`(subpath "...")` for each folder, in order, without repeats."""
    out: list[str] = []
    for p in paths:
        item = f"(subpath {sbpl_quote(str(p))})"
        if item not in out:
            out.append(item)
    return out


def _holds_a_data_name(path: Path, names: Iterable[Path]) -> bool:
    """Is `path` the root or a folder that is, or contains, a data folder name? Such a folder as writable would allow the data folder back in.
    Names are compared without regard to case (C-257): the disk may ignore it, so `/H/.MARGIN` is the data folder. `.margin-notes` and `.marginX` are other names."""
    text = str(path).rstrip("/").casefold()
    return text == "" or any(str(n).rstrip("/").casefold() == text or str(n).casefold().startswith(text + "/") for n in names)


def _above(folders: Iterable[Path], names: Iterable[Path]) -> list[Path]:
    """The folders above each of `folders` that are the data folder or inside it, outermost first, without repeats. Nothing above the data folder is denied, so it needs no rule."""
    data = [str(n).rstrip("/").casefold() for n in names]
    out: list[Path] = []
    for folder in folders:
        for parent in reversed(folder.parents):
            text = str(parent).casefold()
            if any(text == d or text.startswith(d + "/") for d in data) and parent not in out:
                out.append(parent)
    return out


def _ci(word: str) -> str:
    """`word` as a regex that ignores case (`[jJ][oO]...`): the disk may treat `JOB.JSON` as the file `job.json`."""
    return "".join(f"[{c.lower()}{c.upper()}]" if c.isalpha() else ("\\" + c if c in ".+" else c) for c in word)


_JOB_STATE = (
    "/" + _ci("jobs") + "/[^/]+/" + _ci("job.json") + "$",  # the approval signature and the fields a rebuild restores
    "/" + _ci("me") + "/" + _ci("jobs") + "/[^/]+/(" + _ci("runs") + "|" + _ci("notebook") + ")(/|$)",  # run records (may be mail) and the run notebook
)


def _job_state_denies(data: list[str]) -> list[str]:
    """`deny file-read*` for a job's signed state inside each data folder name (the alias names too). Placed after every allow: the last match wins."""
    return [f'(deny file-read* (require-all {item} (regex #"{pattern}")))' for item in data for pattern in _JOB_STATE]


def _own_chat_rules(scope: FenceScope) -> list[str]:
    """Allow this chat's own folder back in after the job-state denies, then refuse `job.json` in it again."""
    if scope.own_chat is None:
        return []
    item = f"(subpath {sbpl_quote(str(scope.own_chat))})"

    return [f"(allow file-read* {item})", f'(deny file-read* (require-all {item} (regex #"/{_ci('job.json')}$")))']


def _port(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value < 65536:
        raise ProfileError("A Margin port must be a whole number from 1 to 65535.")
    return value


def network_rules(own_mac: OwnMac, margin_ports: Iterable[object], docker_socket: bool = False) -> list[str]:
    """The last rules of the profile (also used for llama-server's, llama_profile.py): each block is refused unless its switch is on, then Margin's own ports and socket are refused LAST.
    The order is the point: SBPL takes the last match, so every carve-out deny sits after the allow it carves out of."""
    out = [
        "(deny network-outbound (remote unix-socket))",  # docker, tmux, ssh-agent: a local socket is a way round every file rule
        '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',  # name lookups
    ]
    if own_mac.shell_sockets:
        out.append("(allow network-outbound (remote unix-socket))")
    elif docker_socket:  # llama-server's tools run in docker: its one socket, whatever the sockets switch says (the sandbox judges the real path: ~/.orbstack/run/docker.sock)
        out.append('(allow network-outbound (remote unix-socket (path-regex #".*/docker\\.sock$")))')
    if not own_mac.shell_local:
        out.append('(deny network-outbound (remote ip "localhost:*"))')  # 127.x, ::1 and this Mac's own addresses
    if not own_mac.shell_apple_events:
        out.append("(deny appleevent-send)")
    if not own_mac.shell_launch:
        out += ["(deny lsopen)", '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))']
    # never lifted (D3): Margin's own TCP ports, on any address (a switch only reaches OTHER servers), and the single-instance socket of the desktop app
    out += [f'(deny network-outbound (remote ip "*:{_port(p)}"))' for p in dict.fromkeys(margin_ports)]
    out.append(f'(deny network-outbound (remote unix-socket (path-regex #".*/{_ci("SingletonSocket")}$")))')
    return out


BINDABLE_NEVER = (8123, 8124, 6026, 8888)  # Margin's fixed ports (the store's own list adds the rest): a command must never LISTEN on them


def listen_and_signal_rules(margin_ports: Iterable[object]) -> list[str]:
    """Rules the "This is my own Mac" switches never lift, for the fenced shell only (llama-server binds its own port and runs its own children, so its profile has neither):

    - a command must not LISTEN on one of Margin's ports (the connect rules only refuse going out): if llama-server or the trace viewer is not running, a command that takes
      the port would be answered as the trusted app;
    - a command may signal itself and its own process group (its children, `timeout`, `kill %1`) and nothing else: no killing llama-server or the store to free a port.
      (`(deny signal (target others))` does not refuse anything on macOS 26, tested: the allowlist form below does.) The store ends a command from outside the sandbox, so Stop and time limits work."""
    ports = list(dict.fromkeys([*BINDABLE_NEVER, *(_port(p) for p in margin_ports)]))
    out = [f'(deny network-bind (local ip "*:{p}"))' for p in ports]
    out += ["(deny signal)", "(allow signal (target self))", "(allow signal (target pgrp))"]
    return out


def profile_for(scope: FenceScope, scratch: Path) -> str:
    """The profile for one command: writes only into `scope.writable` and `scratch`, no reads or writes in the data folder (but this chat's own private folders may be read), no local network, no Apple Events, no app launching. Same input, same text."""
    for folder in (*scope.writable, scratch):
        if _holds_a_data_name(folder, scope.data_names):
            raise ProfileError("A writable folder must not be `/` or hold the data folder.")
    writable = _subpaths([*scope.writable, scratch])
    data = _subpaths(scope.data_names)
    allowed_read = _subpaths([*scope.readable_private, *scope.writable])
    above = [f'(allow file-read-metadata (literal {sbpl_quote(str(p))}))' for p in _above([*scope.readable_private, *scope.writable], scope.data_names)]
    extra = _subpaths(scope.deny_write_extra)
    job_state = _job_state_denies(data)
    out = [
        "(version 1)",
        "(allow default)",
        f'(deny file-write* (require-not (require-any {" ".join(writable)} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))))',
    ]
    out += [f"(deny file-read* {item})" for item in data]
    out += [f"(deny file-write* {item})" for item in data]
    out += [f"(allow file-read* {item})" for item in allowed_read]
    out += [f"(allow file-write* {item})" for item in writable]
    out += above
    out += job_state
    out += _own_chat_rules(scope)
    out += [f"(deny file-write* {item})" for item in extra]
    out += network_rules(scope.headless.grants.switches if scope.headless is not None else scope.own_mac, scope.margin_ports)  # headless: the app's own-Mac switches are ignored; only an `own-mac` grant turns them on
    out += listen_and_signal_rules(scope.margin_ports)
    if scope.headless is not None:  # LAST: the last matching rule wins, so nothing above can lift these
        out += headless_rules(scope.headless, scratch, sbpl_quote)
        out += job_state + _own_chat_rules(scope)  # the allow-backs above must not reopen a job's signed state
    return "\n".join(out) + "\n"
