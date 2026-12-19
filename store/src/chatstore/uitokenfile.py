"""The per-start page token, in a file beside the database: the file named ui-token in the data folder (slice S1).

The store makes one `ui_token` per start (server.py `make_server`) and hands it to the page over the page token
route. The CLI needs the same token without a browser, so the store also writes it to the file named `ui-token`
inside the data folder:

  * mode 0600 from the first byte (safefile.write_private: a temp file made with `os.open(..., 0o600)`, O_EXCL,
    O_NOFOLLOW, fsync, then `os.replace`): the name is never partly written, never readable by group or other;
  * replaced at every start (the token is new at every start anyway, so the old file always goes with it);
  * removed on a clean exit (server.py `main`, in the same `finally` that marks the clean exit): a stopped store
    leaves no token behind, and a crash leaves the old file, which the next start replaces before anything reads it;
  * never logged: this module writes nothing anywhere else, prints nothing, and callers pass the token only to `write`.

The file is protected like `chats.db` is: the private-path block (folderguard.py `check`, and the page copy in
agent-core) refuses every path inside the data folder that is not the chat own, `ui-token` included.
"""

from __future__ import annotations

from pathlib import Path

from .safefile import write_private

NAME = "ui-token"


def path(data_dir: Path) -> Path:
    """Where this start token lives: the file named `ui-token` inside the data folder."""
    return Path(data_dir).joinpath(NAME)


def write(data_dir: Path, token: str) -> Path:
    """Put this start token in the file, atomically and owner-only (0600). The token itself is never logged."""
    target = path(data_dir)
    write_private(target, token.encode("utf-8"), unique=True)  # a temp name no other writer shares
    return target


def remove(data_dir: Path) -> None:
    """Take the file away on a clean exit. Missing is fine (a start that never wrote one, or a second removal)."""
    try:
        path(data_dir).unlink()
    except FileNotFoundError:
        pass
