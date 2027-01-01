import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

import pytest

from chatstore.model_activity import ModelActivity
from chatstore.model_slots import SlotsReader


def test_fetch_slots_normal():
    """SlotsReader.fetch_slots returns the list from a server that responds with a JSON array."""
    payload = [{"id_task": 1, "is_processing": True}, {"id_task": 2, "is_processing": False}]

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(payload).encode())

        def log_message(self, format, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    t = __import__("threading").Thread(target=server.handle_request, daemon=True)
    t.start()
    try:
        result = SlotsReader(f"http://127.0.0.1:{port}").fetch_slots()
        assert result == payload
    finally:
        server.server_close()
        t.join(timeout=5)


def test_fetch_slots_bad_input():
    """SlotsReader.fetch_slots returns [] when the server responds with a non-list JSON value."""
    payload = {"error": "not a list"}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(payload).encode())

        def log_message(self, format, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    t = __import__("threading").Thread(target=server.handle_request, daemon=True)
    t.start()
    try:
        result = SlotsReader(f"http://127.0.0.1:{port}").fetch_slots()
        assert result == []
    finally:
        server.server_close()
        t.join(timeout=5)


def test_load_normal(tmp_path):
    """load reads valid lines from disk and keeps only those within the 24-hour window."""
    now = 1_000_000.0
    path = tmp_path / "activity.txt"
    lines = [
        f"{now - 100},1.0,2.0,0.5\n",
        f"{now - 50},3.0,4.0,0.6\n",
    ]
    path.write_text("".join(lines))

    ma = ModelActivity(
        url="http://unused",
        fetch=lambda url: [],
        clock=lambda: now,
        path=path,
    )
    # load() is called in __init__; samples should contain the two valid rows
    assert len(ma.samples) == 2
    assert ma.samples[0] == (now - 100, 1.0, 2.0, 0.5)
    assert ma.samples[1] == (now - 50, 3.0, 4.0, 0.6)


def test_load_edge_case_junk_lines(tmp_path):
    """load skips malformed lines and lines outside the 24-hour cutoff."""
    now = 1_000_000.0
    path = tmp_path / "activity.txt"
    content = (
        f"{now - 10},1.0,2.0,0.5\n"  # valid, within window
        "garbage\n"                    # junk
        f"{now - 100000},1.0,1.0,0.1\n"  # too old (outside 24h)
        "100,200\n"                    # only 2 fields
    )
    path.write_text(content)

    ma = ModelActivity(
        url="http://unused",
        fetch=lambda url: [],
        clock=lambda: now,
        path=path,
    )
    assert len(ma.samples) == 1
    assert ma.samples[0] == (now - 10, 1.0, 2.0, 0.5)


def test_compact(tmp_path):
    """compact rewrites the file: a sample older than 24 h becomes a one-minute row (kept 30 days), a recent one stays as it is."""
    now = 1_000_000.0
    path = tmp_path / "activity.txt"
    path.write_text("")

    ma = ModelActivity(
        url="http://unused",
        fetch=lambda url: [],
        clock=lambda: now,
        path=path,
    )
    # Manually insert samples: one old, one recent
    ma.samples.append((now - 100000, 5.0, 6.0, 0.9))  # older than 24h: collapsed to its minute
    ma.samples.append((now - 10, 1.0, 2.0, 0.5))       # inside 24h

    ma.compact()

    lines = path.read_text().strip().split("\n")
    assert lines == ["900000.0,5.0,6.0,0.9", "999990.0,1.0,2.0,0.5"]


def test_flush(tmp_path):
    """flush appends pending samples to the file and clears the pending list."""
    now = 1_000_000.0
    path = tmp_path / "activity.txt"
    path.write_text("")

    ma = ModelActivity(
        url="http://unused",
        fetch=lambda url: [],
        clock=lambda: now,
        path=path,
    )
    ma.pending = [(now - 5, 2.0, 3.0, 0.7), (now - 3, 4.0, 5.0, 0.8)]

    ma.flush()

    lines = path.read_text().strip().split("\n")
    assert len(lines) == 2
    assert lines[0] == "999995.0,2.0,3.0,0.7"
    assert lines[1] == "999997.0,4.0,5.0,0.8"
    assert ma.pending == []
