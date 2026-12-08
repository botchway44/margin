"""Where Margin keeps everything: ONE rule for the store, the desktop app and the shell scripts.

The folder is ~/.margin. It used to be ~/.llama-ui-lab, so there is a one-time, careful move:

  * Only the old folder exists, and no store is running: rename it to ~/.margin (a rename on one disk is atomic and moves
    chats.db with its -wal and -shm files together, so nothing is copied and nothing can be half there). Leave a link
    ~/.llama-ui-lab -> ~/.margin so old scripts and the folders old chats remember still work, and write a MIGRATED note.
  * Only the old folder exists and a store IS running: do nothing and say "quit it first". The old folder stays in use.
  * Both exist: use ~/.margin, warn, never merge. Nothing is ever deleted.

This file uses only the standard library and imports nothing from the package, so run.sh can run it with plain python3:
    python3 store/src/chatstore/datadir.py [--store-port 8124]
The desktop app has the same lookup rule in desktop/datadir.js.
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

NAME = ".margin"
LEGACY_NAME = ".llama-ui-lab"
DEFAULT_STORE_PORT = 8124


@dataclass(frozen=True)
class Result:
    status: str  # fresh | current | moved | running | both | failed
    message: str


def store_is_running(port: int) -> bool:
    """True when something answers on the store's port: then the folder is in use and must not move."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            return True
    except OSError:
        return False


def data_dir(home: Path | None = None) -> Path:
    """The folder in use right now: ~/.margin, or ~/.llama-ui-lab while that is the only one (not moved yet).

    MARGIN_DATA_DIR (a full path) overrides both, for a throwaway instance; nothing is ever moved then."""
    override = os.environ.get("MARGIN_DATA_DIR")
    if override and home is None:
        return Path(override)
    home = home or Path.home()
    new, old = home / NAME, home / LEGACY_NAME
    if new.exists():
        return new
    if old.is_dir():
        return old
    return new


def migrate(home: Path | None = None, probe: Callable[[int], bool] = store_is_running, store_port: int = DEFAULT_STORE_PORT) -> Result:
    home = home or Path.home()
    new, old = home / NAME, home / LEGACY_NAME
    if old.is_symlink() or not old.exists():
        if new.exists():
            return Result("current", f"{new} is in use")
        return Result("fresh", "no data folder yet: the app makes ~/.margin when it first needs it")
    if new.exists() or new.is_symlink():
        return Result("both", f"both {new} and {old} exist. Margin uses {new}. They were not merged and nothing was deleted: look at {old} and remove it yourself when you are sure.")
    if probe(store_port):
        return Result("running", f"Margin's store is running, so {old} was not moved. Quit Margin (and stop ./run.sh), then start it again and the folder moves to {new}.")
    try:
        os.rename(old, new)
    except OSError as error:
        return Result("failed", f"could not move {old} to {new}: {error}. Nothing was changed.")
    notes = []
    try:
        (new / "MIGRATED").write_text(f"{time.strftime('%Y-%m-%d %H:%M:%S')}  this folder was moved from ~/.llama-ui-lab to ~/.margin.\nA link at ~/.llama-ui-lab points here so old scripts keep working. Nothing was deleted.\n")
    except OSError as error:
        notes.append(f"the MIGRATED note was not written ({error})")
    try:
        os.symlink(NAME, old)  # relative: the link is in the same folder
    except OSError as error:
        notes.append(f"the ~/.llama-ui-lab link was not made ({error}); old scripts need the new path")
    return Result("moved", f"moved {old} to {new}" + (": " + "; ".join(notes) if notes else ""))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="datadir")
    parser.add_argument("--home", default=None, help="tests only: a throwaway HOME")
    parser.add_argument("--print", action="store_true", help="only print the folder in use (shell scripts use this), move nothing")
    parser.add_argument("--store-port", type=int, default=int(os.environ.get("STORE_PORT", DEFAULT_STORE_PORT)))
    args = parser.parse_args(argv)
    if args.print:
        print(data_dir(Path(args.home) if args.home else None))
        return 0
    if os.environ.get("MARGIN_DATA_DIR") or os.environ.get("MARGIN_NO_MIGRATE"):
        return 0  # a throwaway instance: its own folder, and the real one is never touched
    result = migrate(Path(args.home) if args.home else None, store_port=args.store_port)
    if result.status != "fresh" and result.status != "current":
        print(f"data folder: {result.status}: {result.message}")
    return 0  # never stops Margin from starting: the lookup rule works whether or not the move happened


if __name__ == "__main__":
    sys.exit(main())
