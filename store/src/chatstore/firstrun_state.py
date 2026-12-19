"""firstrun.json, the two server.env keys, and "a model file I already have" (docs/plans/zero-setup-first-run.md sections 3 and 9, C-90 step 2).

`firstrun.json` in the data folder holds the first-run state machine's data: `{state, chat, summary}`, each part `{id, file, source, state, verified}`.
It is written whole to a temp file, flushed to disk, then renamed over the old one, so a crash leaves the old file or the new one, never half of one.
A file that cannot be read, or holds a name that could point outside the models folder, reads as "choosing" (nothing chosen): it is never trusted.

`MODEL_FILE` and `SUMMARY_FILE` in `server.env` are plain file NAMES. run.sh resolves them inside `models/` and `models-summary/` only (it does not trust
this module: it re-checks the name). run.sh keeps the FIRST line of a key it reads, so setting a key here replaces any older line of it.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import time
from collections.abc import Iterator
from pathlib import Path

STATES = ("choosing", "downloading", "done")
PART_STATES = ("queued", "downloading", "paused", "checking", "done", "failed", "cancelled", "skipped")
SOURCES = ("download", "file")
ENV_KEYS = ("MODEL_FILE", "SUMMARY_FILE", "EMBEDDING_FILE")  # one per download role, in downloads_items.ROLES order
_NAME = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$")
# A shard name, any letter case of "of" and ".gguf". The same rule is in run.sh (the "a shard after the first" test) and desktop/lib.js (findChatModel): change all three together.
_SHARD = re.compile(r"^(?P<stem>.+)-(?P<n>\d{5})-(?P<of>of)-(?P<m>\d{5})(?P<ext>\.gguf)$", re.IGNORECASE)
SHARD = _SHARD  # public: the installed-models manifest (models_installed.py) reads shard names with the same rule
MAX_NAME = 200
GGUF_MAGIC = b"GGUF"
LOCK_STALE_SECONDS = 10.0  # a lock older than this, or held by a process that is gone, is broken
LOCK_WAIT_SECONDS = 20.0


class RefusedFile(Exception):
    """The picked file cannot be used. The message is plain words for the person."""


def safe_name(name: object) -> bool:
    """A plain `.gguf` file name: letters, digits, `_ . -`, no slash, no `..`, not starting with a dot or dash."""
    return isinstance(name, str) and 0 < len(name) <= MAX_NAME and bool(_NAME.fullmatch(name)) and ".." not in name and name.lower().endswith(".gguf") and name.lower() != ".gguf"


def _stale_inode(lock: Path) -> int | None:
    """The inode of the lock file when it is stale (older than the limit, or held by a process that is gone), else None."""
    try:
        info = lock.stat()
        if time.time() - info.st_mtime > LOCK_STALE_SECONDS:
            return info.st_ino
        pid = int(lock.read_text().split()[0])
    except (OSError, ValueError, IndexError):
        return None
    return info.st_ino if _pid_is_gone(pid) else None


def _pid_is_gone(pid: int) -> bool:
    """True only when no process has this id. A number no process can have (too big for the system) is gone; zero or negative is not an id at all, so unknown (False)."""
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, OverflowError):
        return True
    except OSError:
        return False
    return False


def _sweep_temp_files(server_env: Path) -> None:
    """Remove `server.env.<pid>.<time>.tmp` files a killed writer left behind: only those of a process that is gone and older than the stale age."""
    pattern = re.compile(rf"^{re.escape(server_env.name)}\.(\d+)\.\d+\.tmp$")
    try:
        names = os.listdir(server_env.parent)
    except OSError:
        return
    for name in names:
        match = pattern.match(name)
        if match is None or not _pid_is_gone(int(match.group(1))):
            continue
        with contextlib.suppress(OSError):
            path = server_env.parent / name
            if time.time() - path.stat().st_mtime > LOCK_STALE_SECONDS:
                path.unlink()


def _test_gap() -> None:
    """Tests only: widen the gap between "this lock is stale" and "move it away" so a race can be forced. Never active unless MARGIN_TEST=1."""
    if os.environ.get("MARGIN_TEST") == "1":
        millis = os.environ.get("MARGIN_TEST_LOCK_GAP_MS", "")
        if millis.isdigit():
            time.sleep(int(millis) / 1000)


@contextlib.contextmanager
def env_lock(server_env: Path) -> Iterator[None]:
    """The ONE lock on server.env, shared with the desktop app (desktop/services/controller.js takes the same file the same way):
    `server.env.lock` next to it, made with an exclusive create and holding our process id. Whoever holds it reads, merges and writes inside it.
    Another process's lock that is older than 10 s or whose process is gone is broken, so a crash never blocks saving."""
    lock = server_env.with_name(server_env.name + ".lock")
    lock.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + LOCK_WAIT_SECONDS
    while True:
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            stale = _stale_inode(lock)
            if stale is not None:
                _test_gap()
                broken = lock.with_name(f"{lock.name}.broken.{os.getpid()}")
                try:
                    os.rename(lock, broken)  # atomic: of two breakers only one succeeds
                    if os.stat(broken).st_ino != stale:
                        # a fresh lock took the stale one's place before we moved it: put it back. Known limits (the algorithm is kept on purpose):
                        # between the rename-away and the hard link the lock path is EMPTY. A third writer can take it in that moment; the put-back then
                        # fails and the original holder loses its lock while it is still working. That needs a stale lock plus three writers within
                        # microseconds. Also, on Linux a freed inode number can be reused, so the inode check can be fooled (release builds are macOS).
                        # A `server.env.lock.broken.<pid>` file left by a breaker killed mid-break is not swept.
                        with contextlib.suppress(OSError):
                            os.link(broken, lock)
                    broken.unlink(missing_ok=True)
                except OSError:
                    pass
                continue
            if time.monotonic() > deadline:
                raise OSError("server.env is busy: another save is holding its lock")
            time.sleep(0.005)
            continue
        break
    mine = os.fstat(fd).st_ino
    try:
        os.write(fd, f"{os.getpid()}\n".encode())
        os.close(fd)
        _sweep_temp_files(server_env)
        yield
    finally:
        # only the lock this writer made: after being broken as stale, the file at this path may be the next writer's
        with contextlib.suppress(OSError):
            if lock.stat().st_ino == mine:
                lock.unlink()


def has_gguf_magic(path: Path) -> bool:
    """True when the file opens and starts with the four bytes every GGUF model starts with."""
    try:
        with open(path, "rb") as handle:
            return handle.read(len(GGUF_MAGIC)) == GGUF_MAGIC
    except OSError:
        return False


def write_atomic(path: Path, data: bytes, mode: int = 0o600) -> None:
    """Temp file in the same folder, flushed to disk, renamed over `path`. On any failure the old file is untouched and the temp file is removed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = str(path.parent / f"{path.name}.{os.getpid()}.{time.time_ns()}.tmp")  # the process id lets a later writer sweep what a killed one left
    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    try:
        folder = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(folder)
        finally:
            os.close(folder)
    except OSError:
        pass  # the rename happened; flushing the folder entry is best effort


def _part(raw: object) -> dict[str, object] | None:
    if not isinstance(raw, dict):
        return None
    name, ident, source, state, verified = raw.get("file"), raw.get("id"), raw.get("source"), raw.get("state"), raw.get("verified")
    if not (safe_name(name) and isinstance(ident, str) and source in SOURCES and state in PART_STATES and isinstance(verified, list)):
        return None
    if not all(safe_name(v) for v in verified):
        return None
    return {"id": ident, "file": name, "source": source, "state": state, "verified": list(verified), **({"use": False} if raw.get("use") is False else {})}  # `use` False: a download from the Models screen (absent = true, so older files read the same)


def _empty() -> dict[str, object]:
    return {"state": "choosing", "chat": None, "summary": None}


class FirstRun:
    """The first-run state of one data folder."""

    def __init__(self, data_dir: Path, server_env: Path | None = None) -> None:
        self.data_dir = data_dir
        self.path = data_dir / "firstrun.json"
        env = os.environ.get("SERVER_ENV")  # run.sh and the desktop app read the same variable
        self.server_env = server_env or (Path(env) if env else data_dir / "server.env")

    def load(self) -> dict[str, object]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return _empty()
        if not isinstance(raw, dict) or raw.get("state") not in STATES:
            return _empty()
        chat, summary, embedding = _part(raw.get("chat")), _part(raw.get("summary")), _part(raw.get("embedding"))
        if raw["state"] != "choosing" and chat is None and summary is None and embedding is None:
            return _empty()  # "downloading" or "done" with no usable entry is a damaged file (a summary or meaning model fetched alone from Models has no chat entry)
        return {"state": raw["state"], "chat": chat, "summary": summary, **({"embedding": embedding} if embedding is not None else {})}  # `embedding` is absent when there is none, so older files read the same

    def save(self, state: dict[str, object]) -> None:
        write_atomic(self.path, (json.dumps(state, indent=2, sort_keys=True) + "\n").encode("utf-8"))

    def set_server_env(self, key: str, value: str) -> None:
        """Set one of the file-name keys in server.env: older lines of the key go, every other line stays. Refuses any other key or an unsafe name."""
        if key not in ENV_KEYS or not safe_name(value):
            raise ValueError("Only MODEL_FILE, SUMMARY_FILE and EMBEDDING_FILE can be set, each to a plain .gguf file name.")
        self.server_env.parent.mkdir(parents=True, exist_ok=True)
        with env_lock(self.server_env):  # read, merge and write are one step: a key another writer saved a moment ago is kept
            try:
                old = self.server_env.read_text(encoding="utf-8").splitlines()
            except OSError:
                old = []
            kept = [ln for ln in old if ln.split("=", 1)[0] != key and ln.strip()]
            write_atomic(self.server_env, ("\n".join([*kept, f"{key}={value}"]) + "\n").encode("utf-8"))

    def use_existing_file(self, source: Path) -> str:
        """Make `models/<name>` a link to a `.gguf` the person already has, point MODEL_FILE at it and mark first run done. Returns the name.

        Refuses anything that is not a `.gguf` regular file (a link is followed once, to the real file), and a shard other than the first. The first shard
        of a set links all its siblings, because llama-server looks for the rest next to the file it is given. The file is never copied, moved or changed."""
        real = Path(os.path.realpath(source))
        if not real.name.lower().endswith(".gguf") or real.name.lower() == ".gguf":
            raise RefusedFile("That is not a model file (.gguf).")
        if not real.is_file():
            raise RefusedFile("That is not a model file Margin can read.")
        links = [real]
        shard = _SHARD.fullmatch(real.name)
        if shard and int(shard["m"]) > 1:
            if int(shard["n"]) != 1:
                raise RefusedFile("That is one part of a larger model. Choose the first part (the one ending in 00001).")
            total = int(shard["m"])
            links = [real.with_name(f"{shard['stem']}-{n:05d}-{shard['of']}-{total:05d}{shard['ext']}") for n in range(1, total + 1)]  # the siblings keep this name's letter case
            if not all(p.is_file() for p in links):
                raise RefusedFile("A part of that model is missing next to it, so Margin cannot use it.")
        if not all(has_gguf_magic(p) for p in links):
            raise RefusedFile("That file is not a model Margin can use (it does not look like a .gguf model).")
        models = self.data_dir / "models"
        names = [self._link_name(models, p) if len(links) == 1 else p.name for p in links]  # a missing models/ folder has nothing to clash with
        if any(not safe_name(n) for n in names):
            raise RefusedFile("That model's file name has characters Margin cannot use.")
        models.mkdir(parents=True, exist_ok=True)
        made: list[Path] = []
        replaced: dict[Path, str] = {}  # a link we replaced -> where it pointed, so a failure puts it back
        try:
            for target, name in zip(links, names, strict=True):
                link = models / name
                if link.is_symlink():
                    replaced[link] = os.readlink(link)
                elif link.exists():
                    raise RefusedFile("A different model with the same name is already in Margin's models folder.")
                self._point(link, target)
                made.append(link)
            self.set_server_env("MODEL_FILE", names[0])
        except BaseException:
            for link in made:
                if link in replaced:
                    self._point(link, Path(replaced[link]))  # the earlier link comes back
                else:
                    link.unlink(missing_ok=True)  # nothing half-linked stays behind
            raise
        self.save({"state": "done", "chat": {"id": "", "file": names[0], "source": "file", "state": "done", "verified": []}, "summary": None})
        return names[0]

    @staticmethod
    def _point(link: Path, target: Path) -> None:
        """Make `link` a symlink to `target`; an existing link is replaced in one step (a temp link, then a rename), never removed first."""
        tmp = link.with_name(f".{link.name}.{os.getpid()}.tmp")
        tmp.unlink(missing_ok=True)
        tmp.symlink_to(target)
        try:
            os.replace(tmp, link)
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise

    @staticmethod
    def _link_name(models: Path, target: Path) -> str:
        """A safe, unused name for the link: the file's own name with odd characters turned into underscores; a real file already there is never replaced."""
        stem = re.sub(r"[^A-Za-z0-9_.-]", "_", target.name[: -len(".gguf")]).lstrip(".-_") or "model"
        stem = stem.replace("..", "_")[: MAX_NAME - 12]
        name, n = stem + ".gguf", 1
        while (models / name).exists() and not (models / name).is_symlink():
            n += 1
            name = f"{stem}-{n}.gguf"
        return name
