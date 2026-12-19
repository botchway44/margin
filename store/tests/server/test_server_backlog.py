"""A burst of connections is accepted, not reset (C-250): the app opens ~8 requests at once and the stdlib backlog is only 5."""

import socket
import threading
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.prefs import Prefs
from chatstore.server import StoreHTTPServer, make_server


def test_backlog_is_wide_and_a_burst_of_connections_is_all_served(tmp_path: Path) -> None:
    server = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(tmp_path / "margin-data"), prefs=Prefs(tmp_path / "prefs.json"), tree_background=False)
    assert isinstance(server, StoreHTTPServer)
    port = server.server_port
    # nothing is accepting yet (serve_forever not started), so every connection sits in the listen queue; with a backlog of 5 the extras are reset or dropped
    clients = [socket.create_connection(("127.0.0.1", port), timeout=5) for _ in range(40)]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        for c in clients:
            c.sendall(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        replies = []
        for c in clients:
            data = b""
            while chunk := c.recv(4096):
                data += chunk
            replies.append(data)
        assert all(r.startswith(b"HTTP/1.") and b" 200 " in r.split(b"\r\n")[0] for r in replies)
    finally:
        for c in clients:
            c.close()
        server.shutdown()
        server.server_close()
