"""Has the page that asked hung up? (C-23, plan 3.8.) A handler that waits on a slow job asks this in short turns and stops the job when the answer is yes."""

from __future__ import annotations

import select
import socket


def has_hung_up(connection: socket.socket) -> bool:
    """True when the other end closed the connection. The request was fully read, so anything readable now is either the end of the stream (the page left) or bytes
    of a next request (the page is still there): peek, never consume."""
    try:
        readable, _, _ = select.select([connection], [], [], 0)
        if not readable:
            return False
        return connection.recv(1, socket.MSG_PEEK) == b""
    except (OSError, ValueError):
        return True
