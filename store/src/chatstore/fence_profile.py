"""The macOS sandbox (SBPL) profile text for one fenced shell command (board C-166, docs/plans/shell-fence.md S3).

Pure: text in, text out. No process is started and no file is read. The runner (S4) passes the text to `sandbox-exec -p`.

SBPL decides by the LAST rule that matches, so the order below matters:

1. everything is allowed, then every write outside the scope list (plus the scratch folder and a few device files) is refused;
2. the data folder and every alias name get `deny file-read*` and `deny file-write*`, before any allow below;
3. the folders the scope lists as writable, and the private folders it lists as readable, are allowed back in;
4. Margin's own code folders are refused for writing again (belt and braces), then local network, Apple Events and app launching.

A folder name is only ever pasted after `sbpl_quote` has accepted it. A name that could end the string or open a rule is refused
with `ProfileError`: it is never escaped, because an escape that is wrong once is a hole in a fence.
"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path

from .fence_scope import FenceScope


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
    """Is `path` the root or a folder that is, or contains, a data folder name? Such a folder as writable would allow the data folder back in."""
    text = str(path).rstrip("/")
    return text == "" or any(str(n).rstrip("/") == text or str(n).startswith(text + "/") for n in names)


def profile_for(scope: FenceScope, scratch: Path) -> str:
    """The profile for one command: writes only into `scope.writable` and `scratch`, no reads or writes in the data folder (but this chat's own private folders may be read), no local network, no Apple Events, no app launching. Same input, same text."""
    for folder in (*scope.writable, scratch):
        if _holds_a_data_name(folder, scope.data_names):
            raise ProfileError("A writable folder must not be `/` or hold the data folder.")
    writable = _subpaths([*scope.writable, scratch])
    data = _subpaths(scope.data_names)
    allowed_read = _subpaths([*scope.readable_private, *scope.writable])
    extra = _subpaths(scope.deny_write_extra)
    out = [
        "(version 1)",
        "(allow default)",
        f'(deny file-write* (require-not (require-any {" ".join(writable)} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))))',
    ]
    out += [f"(deny file-read* {item})" for item in data]
    out += [f"(deny file-write* {item})" for item in data]
    out += [f"(allow file-read* {item})" for item in allowed_read]
    out += [f"(allow file-write* {item})" for item in writable]
    out += [f"(deny file-write* {item})" for item in extra]
    out += [
        "(deny network-outbound (remote unix-socket))",  # docker, tmux, ssh-agent: a local socket is a way round every file rule
        '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',  # name lookups
        '(deny network-outbound (remote ip "localhost:*"))',
        "(deny appleevent-send)",
        "(deny lsopen)",
        '(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))',
    ]
    return "\n".join(out) + "\n"
