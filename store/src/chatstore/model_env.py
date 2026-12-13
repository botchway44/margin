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
    """Point the three keys at one model's files. `None` removes the key. Raises ValueError for an unsafe name; nothing is written then."""
    values = {"MODEL_FILE": model, "MTP_FILE": drafter, "MMPROJ_FILE": vision}
    for key, value in values.items():
        if (key == "MODEL_FILE" or value is not None) and not safe_name(value):
            raise ValueError(f"{key} must be a plain .gguf file name.")
    server_env.parent.mkdir(parents=True, exist_ok=True)
    with env_lock(server_env):  # read, merge and write are one step: a key another writer saved a moment ago is kept
        try:
            old = server_env.read_text(encoding="utf-8").splitlines()
        except OSError:
            old = []
        kept = [ln for ln in old if ln.split("=", 1)[0] not in KEYS and ln.strip()]
        added = [f"{key}={value}" for key, value in values.items() if value is not None]
        write_atomic(server_env, ("\n".join([*kept, *added]) + "\n").encode("utf-8"))
