"""Named grants for the headless shell: what the OWNER may open on purpose, when the store is started (`--shell-grant LIST`).

The default headless fence (fence_headless.py) is: the working folder only, no network, no reads of the home. A grant adds ALLOWS before the final deny block, and the final block
is last, so it still wins (SBPL takes the last match). Grants come from the store's command line ONLY: there is no HTTP route, setting, file or environment variable a command or
the model can use to add one. An unknown name, or a folder that is not allowed, stops the store from starting (exit 2).

| grant         | opens                                                                                              | stays closed                                               |
| network       | outbound TCP/UDP/DNS, loopback included                                                            | Margin's live ports, listening (bind/inbound), unix sockets |
| home-read     | reads of the real home, `~/.ssh` and other secret folders included (the CLI warns loudly)           | live Margin data, `Library/Keychains`, every write          |
| own-mac       | the app's "This is my own Mac" shell switches: loopback, local sockets, launching apps, Apple Events | internet, live ports, keychain, clipboard, `sudo`          |
| git           | in the WORKING folder: the `.git` hardening, the nested-repository block and its detection (git runs freely there)                  | everything else                                            |
| path:DIR      | reads of DIR                                                                                        | writes                                                      |
| path-write:DIR| reads and writes of DIR (and the `.git` hardening of DIR itself if DIR holds the repo)              | everything else                                             |
| all           | network + home-read + own-mac + writes anywhere the account may write                              | the ALWAYS-DENIED set below                                  |
| approved      | the whole machine as macOS allows, the Margin-made part of the ALWAYS-DENIED set lifted             | macOS' own decisions; network stays its own grant              |

`approved` is per command, never from the command line: margin-cli sends it only for a command a person approved or in approve-all mode. A run with nobody present never gets it.

ALWAYS DENIED, whatever the grants (the last rules of the profile): the live Margin data folders (and where they really are) and Margin's live ports; the keychain, clipboard and
other macOS-protected services (never bypassed: macOS' own TCC and SIP decisions stand); signalling any process outside the command's own process group and children (the store, llama-server,
margin-cli, the parent); the store's own data folder except the chat's own folders; `sudo`, `su`, `login`; the `.git` control files of a working folder (unless a `path-write:`, `git` or `all`
names it: then the owner accepts it).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from .fence_scope import _real as real_path
from .local_access import OFF, OwnMac

LIVE_PORTS = (8123, 8124, 6026, 8888)  # Margin's own: the app, the store, the trace viewer, the local search engine
LIVE_NAMES = (".margin", ".llama-ui-lab", "Library/Application Support/Margin", "Library/Application Support/llama-chat-desktop",
              "Library/Application Support/Llama Chat", "Library/Application Support/llama-ui-lab")  # the owner's live Margin data (margin-cli's liveFolders)
SIMPLE = ("network", "home-read", "own-mac", "git", "all")


class GrantError(ValueError):
    """A grant the store refuses to start with."""


@dataclass(frozen=True)
class Grants:
    network: bool = False
    home_read: bool = False
    own_mac: bool = False
    everything: bool = False  # the grant spelled exactly `all`
    git: bool = False  # the grant spelled exactly `git`: the working folder's git hardening and nested-repository checks are lifted
    read_paths: tuple[Path, ...] = ()
    write_paths: tuple[Path, ...] = ()
    approved: bool = False  # a person said yes to this command (margin-cli only, or approve-all mode): the whole machine as macOS allows, the Margin-made always-denied set lifted

    @property
    def reads_home(self) -> bool:
        return self.home_read or self.everything

    @property
    def git_free(self) -> bool:
        """The git hardening of the WORKING folder is lifted (the owner reviews every command): by `git`, and by `all`."""
        return self.git or self.everything

    @property
    def has_network(self) -> bool:
        return self.network or self.everything

    @property
    def switches(self) -> OwnMac:
        """The app's own-Mac shell switches as a grant turns them on (never "run longer": the limits stay the standard ones)."""
        if self.own_mac or self.everything:
            return OwnMac(shell_local=True, shell_sockets=True, shell_launch=True, shell_apple_events=True)
        return OFF

    @property
    def any(self) -> bool:
        return self.network or self.home_read or self.own_mac or self.git or self.everything or bool(self.read_paths) or bool(self.write_paths)

    def names(self) -> list[str]:
        """The grants in force, as the owner wrote them (GET /api/shell/mode and margin-cli's run_start)."""
        return [name for name, on in (("network", self.network), ("home-read", self.home_read), ("own-mac", self.own_mac), ("git", self.git), ("all", self.everything)) if on] \
            + [f"path:{p}" for p in self.read_paths] + [f"path-write:{p}" for p in self.write_paths]


NO_GRANTS = Grants()


def live_forms(homes: Iterable[Path]) -> tuple[Path, ...]:
    """Every place the live Margin data lives under each home, as written and as the disk really has it (`~/.llama-ui-lab` may be a link to `~/.margin`)."""
    out: list[Path] = []
    for home in homes:
        for name in LIVE_NAMES:
            for form in (home / name, real_path(home / name)):
                if form not in out:
                    out.append(form)
    return tuple(out)


def _under(path: Path, root: Path) -> bool:
    return path == root or str(path).startswith(str(root).rstrip("/") + "/")


def _folder(text: str, live: Sequence[Path], homes: Sequence[Path]) -> Path:
    if not text.startswith("/") or "\x00" in text:
        raise GrantError(f"a granted folder must be a full path: {text!r}")
    real = real_path(Path(text))
    if not real.is_dir():
        raise GrantError(f"a granted folder must exist: {text}")
    if str(real) == "/" or any(real == home for home in homes):
        raise GrantError(f"refusing to grant {real}: it is the root or the home folder (use home-read for the home)")
    if any(_under(real, item) or _under(item, real) for item in live):
        raise GrantError(f"refusing to grant {real}: it is, holds or lies inside the live Margin data")
    return real


def parse_grants(values: Iterable[str], *, live: Sequence[Path], homes: Sequence[Path]) -> Grants:
    """`--shell-grant` values (each may be a comma list) as `Grants`. Raises `GrantError` for an unknown name or a folder that is not allowed."""
    flags: set[str] = set()
    reads: list[Path] = []
    writes: list[Path] = []
    for value in values:
        for item in (part.strip() for part in value.split(",")):
            if not item:
                continue
            if item in SIMPLE:
                flags.add(item)
            elif item.startswith("path:"):
                reads.append(_folder(item[5:], live, homes))
            elif item.startswith("path-write:"):
                writes.append(_folder(item[11:], live, homes))
            else:
                raise GrantError(f"unknown shell grant {item!r}; the names are network, home-read, own-mac, git, all, path:DIR and path-write:DIR")
    return Grants("network" in flags, "home-read" in flags, "own-mac" in flags, "all" in flags, "git" in flags, tuple(dict.fromkeys(reads)), tuple(dict.fromkeys(writes)))


def grant_allows(g: Grants, q: Callable[[Path], str]) -> list[str]:
    """The allows a grant adds (before the final deny block). `all` adds writes anywhere the account may write: macOS' own protections still apply underneath."""
    out = [f"(allow file-read* (subpath {q(p)}))" for p in (*g.read_paths, *g.write_paths)]
    out += [f"(allow file-write* (subpath {q(p)}))" for p in g.write_paths]
    if g.everything:
        out.append('(allow file-write* (subpath "/"))')
    if g.approved:  # a person said yes to this command (or the run is approve-all): the whole machine as macOS allows it; macOS' own decisions still stand
        out += ['(allow file-read* (subpath "/"))', '(allow file-write* (subpath "/"))']
    return out


def network_rules_for(g: Grants) -> list[str]:
    """The network block of the headless profile. Without a network or own-mac grant: everything refused, each kind again by name (a plain deny does not override the earlier name-lookup allow).
    `network`: outbound ip (loopback too) and the name-lookup socket. `own-mac` alone: loopback and local sockets, as the app's switches define them (the earlier `network_rules`
    already allow those; only the internet is refused again here). Listening (bind, inbound) is never granted."""
    mdns = '(path-literal "/private/var/run/mDNSResponder")'
    out = ["(deny network-inbound)", "(deny network-bind)"]
    if g.has_network:
        return out + ["(allow network-outbound (remote ip))", f"(allow network-outbound (remote unix-socket {mdns}))"]
    sw = g.switches
    if not sw.shell_local and not sw.shell_sockets:
        return ["(deny network-outbound)", *out, f"(deny network-outbound (remote unix-socket {mdns}))", "(deny network-outbound (remote ip))", "(deny network-outbound (remote unix-socket))"]
    out.append("(deny network-outbound (remote ip))")
    if sw.shell_local:
        out.append('(allow network-outbound (remote ip "localhost:*"))')
    if not sw.shell_sockets:
        out += [f"(deny network-outbound (remote unix-socket {mdns}))", "(deny network-outbound (remote unix-socket))"]
    return out


def live_port_rules(ports: Iterable[int]) -> list[str]:
    """Refused on every address, last: not even `network` or `all` reaches Margin's own ports."""
    return [f'(deny network-outbound (remote ip "*:{p}"))' for p in dict.fromkeys(ports)]

