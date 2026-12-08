"""Finding a container engine on this Mac.

An app opened from the Finder gets PATH=/usr/bin:/bin:/usr/sbin:/sbin, where no `docker` is found even when one
works fine in Terminal (measured, docs/RUNTIME-SPIKE.md). So the usual install folders are searched too, and an
engine that is running but not the client's default (Colima, for example) is reached through its own socket.

A "client" is a `docker` (or `podman`) program. An "engine" is a client plus where it talks to (DOCKER_HOST).
Whether an engine is SAFE to use is not decided here: that is the self-test (runtime_selftest.py).
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

FINDER_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"
INFO_TIMEOUT = 6


@dataclass(frozen=True)
class Engine:
    name: str
    docker: str  # the client program
    host: str | None  # DOCKER_HOST for it, or None for the client's own default
    running: bool = False
    managed: bool = False  # Margin's own (Lima), as opposed to one the person installed
    version: str = ""
    extra_env: tuple[tuple[str, str], ...] = field(default=(), compare=False)

    @property
    def key(self) -> str:
        """Names this engine for the remembered self-test: another program or another socket is another engine."""
        return f"{self.docker}|{self.host or ''}"

    def env(self) -> dict[str, str]:
        """The environment to run the client with: this process's, plus where to talk to. Never changes the real one."""
        env = dict(os.environ)
        env["PATH"] = os.pathsep.join(dict.fromkeys([str(Path(self.docker).parent), *env.get("PATH", FINDER_PATH).split(os.pathsep)]))
        if self.host:
            env["DOCKER_HOST"] = self.host
        env.update(dict(self.extra_env))
        return env


def known_clients(home: Path, system: bool = True) -> list[tuple[str, Path]]:
    """(name, program) in the usual places, most specific first. A name is a guess from where it lives.
    system=False leaves out the folders outside the home folder (tests use it, so they never see the real engines)."""
    inside = [
        ("OrbStack", home / ".orbstack" / "bin" / "docker"),
        ("Docker Desktop", home / ".docker" / "bin" / "docker"),
        ("Rancher Desktop", home / ".rd" / "bin" / "docker"),
    ]
    outside = [
        ("OrbStack", Path("/Applications/OrbStack.app/Contents/MacOS/xbin/docker")),
        ("Docker Desktop", Path("/Applications/Docker.app/Contents/Resources/bin/docker")),
        ("Docker", Path("/opt/homebrew/bin/docker")),
        ("Docker", Path("/usr/local/bin/docker")),
        ("Podman", Path("/opt/homebrew/bin/podman")),
        ("Podman", Path("/usr/local/bin/podman")),
    ]
    return inside + outside if system else inside


def known_sockets(home: Path, system: bool = True) -> list[tuple[str, Path]]:
    """Where engines listen when the client's default does not point at them."""
    inside = [
        ("OrbStack", home / ".orbstack" / "run" / "docker.sock"),
        ("Colima", home / ".colima" / "default" / "docker.sock"),
        ("Rancher Desktop", home / ".rd" / "docker.sock"),
        ("Docker Desktop", home / ".docker" / "run" / "docker.sock"),
    ]
    return inside + [("Docker", Path("/var/run/docker.sock"))] if system else inside


def _ask(program: str, host: str | None) -> tuple[bool, str]:
    env = dict(os.environ)
    env.pop("DOCKER_HOST", None)
    if host:
        env["DOCKER_HOST"] = host
    try:
        done = subprocess.run([program, "info", "--format", "{{.ServerVersion}}"], capture_output=True, text=True, timeout=INFO_TIMEOUT, check=False, env=env)
    except (OSError, subprocess.TimeoutExpired):
        return False, ""
    return done.returncode == 0, done.stdout.strip()


def _name_from_path(program: Path) -> str:
    """A docker found on PATH is often a link into an app (/usr/local/bin/docker -> OrbStack.app): name it after the app."""
    real = str(program.resolve())
    for word, name in (("OrbStack", "OrbStack"), ("Docker.app", "Docker Desktop"), (".rd/", "Rancher Desktop"), ("rancher", "Rancher Desktop"), ("colima", "Colima")):
        if word in real:
            return name
    return "Podman" if program.name == "podman" else "Docker"


def _on_path(path: str) -> list[Path]:
    found: list[Path] = []
    for folder in path.split(os.pathsep):
        for program in ("docker", "podman"):
            candidate = Path(folder) / program if folder else None
            if candidate and candidate.is_file() and os.access(candidate, os.X_OK):
                found.append(candidate)
    return found


def find_engines(home: Path, path: str | None = None, known: list[tuple[str, Path]] | None = None, sockets: list[tuple[str, Path]] | None = None) -> list[Engine]:
    """Every engine that can be talked to or is installed, the one on PATH first (it is the one the person uses in
    Terminal), then the usual folders. A program is listed once, however many names it has."""
    path = os.environ.get("PATH", FINDER_PATH) if path is None else path
    known = known_clients(home) if known is None else known
    sockets = known_sockets(home) if sockets is None else sockets
    names = {p.resolve(): n for n, p in known if p.exists()}
    ordered: list[Path] = []
    for program in [*_on_path(path), *(p for _, p in known if p.is_file() and os.access(p, os.X_OK))]:
        real = program.resolve()
        if all(real != o.resolve() for o in ordered):
            ordered.append(program)
    engines: list[Engine] = []
    for program in ordered:
        label = names.get(program.resolve()) or _name_from_path(program)
        up, version = _ask(str(program), None)
        if up:
            engines.append(Engine(label, str(program), None, True, False, version))
            continue
        for socket_name, socket in sockets:
            if socket.exists() and (reached := _ask(str(program), f"unix://{socket}"))[0]:
                engines.append(Engine(socket_name if label == "Docker" else label, str(program), f"unix://{socket}", True, False, reached[1]))
                break
        else:
            engines.append(Engine(label, str(program), None, False))
    return engines


def pick(engines: list[Engine]) -> Engine | None:
    """The first running engine, in the order given. A stopped one cannot be used."""
    return next((e for e in engines if e.running), None)
