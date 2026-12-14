"""The three server.env keys that name the chat model's files: MODEL_FILE, MTP_FILE (its drafter) and MMPROJ_FILE (its vision file).

docs/plans/change-model.md 3.3: they are written together, in ONE locked write, and a key the new model does not have is REMOVED, never left
pointing at the old model's file. run.sh reads the same names (plain file names, looked up only in models/) and, when MODEL_FILE is set, does not
search for a drafter or vision file at all: no key means none. Every other line of server.env is kept.
"""

from __future__ import annotations

from pathlib import Path

from .firstrun_state import env_lock, safe_name, write_atomic

KEYS = ("MODEL_FILE", "MTP_FILE", "MMPROJ_FILE")


def read_keys(server_env: Path, keys: tuple[str, ...]) -> dict[str, str]:
    """The names run.sh would read for these keys: the FIRST line of each whose value is a safe name."""
    out: dict[str, str] = {}
    try:
        text = server_env.read_text(encoding="utf-8")
    except OSError:
        return out
    for line in text.splitlines():
        key, sep, value = line.partition("=")
        if sep and key in keys and key not in out and safe_name(value):
            out[key] = value
    return out


def read_bound(server_env: Path) -> dict[str, str]:
    """MODEL_FILE, MTP_FILE and MMPROJ_FILE as run.sh would read them."""
    return read_keys(server_env, KEYS)


def bind(server_env: Path, model: str, drafter: str | None = None, vision: str | None = None) -> None:
    """Point the three keys at one model's files. `None` removes the key. Raises ValueError for an unsafe name; nothing is written then.

    Only lines of these three keys change: every other line stays byte for byte (its order, blank lines, a CRLF ending), because a setting that a stray \r made
    run.sh ignore must not start to count just because the file was saved. The first line of a key is replaced where it stands, later lines of it go, a new key is
    added at the end (with a plain \n, which is the ending run.sh reads)."""
    if not safe_name(model):
        raise ValueError("MODEL_FILE must be a plain .gguf file name.")
    restore(server_env, {"MODEL_FILE": model, "MTP_FILE": drafter, "MMPROJ_FILE": vision})


def restore(server_env: Path, values: dict[str, str | None]) -> None:
    """Set the three keys to exactly `values` (a missing or None key is REMOVED, MODEL_FILE included: run.sh then searches as it did before one was chosen).
    The one writer behind `bind` and the rollback of a model switch. Raises ValueError for an unsafe name; nothing is written then."""
    server_env.parent.mkdir(parents=True, exist_ok=True)
    with env_lock(server_env):  # read, merge and write are one step: a key another writer saved a moment ago is kept
        restore_locked(server_env, values)


def restore_locked(server_env: Path, values: dict[str, str | None]) -> None:
    """`restore` for a caller that ALREADY holds `env_lock(server_env)` (the switch reads server.env and writes it under one hold; the lock is not re-entrant)."""
    unknown = set(values) - set(KEYS)
    if unknown:
        raise ValueError("Only MODEL_FILE, MTP_FILE and MMPROJ_FILE can be set here.")
    wanted = {key: values.get(key) for key in KEYS}
    for key, value in wanted.items():
        if value is not None and not safe_name(value):
            raise ValueError(f"{key} must be a plain .gguf file name.")
    try:
        old = server_env.read_bytes().decode("utf-8").splitlines(keepends=True)
    except OSError:
        old = []
    out: list[str] = []
    placed: set[str] = set()
    for line in old:
        key = line.split("=", 1)[0]
        if key not in KEYS:
            out.append(line)
        elif key not in placed and wanted[key] is not None:
            placed.add(key)
            out.append(f"{key}={wanted[key]}\n")
    if out and not out[-1].endswith("\n"):
        out[-1] += "\n"
    out.extend(f"{key}={value}\n" for key, value in wanted.items() if value is not None and key not in placed)
    write_atomic(server_env, "".join(out).encode("utf-8"))
