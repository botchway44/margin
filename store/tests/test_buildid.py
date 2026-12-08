"""The store says which build it is, so the app can tell a store that is older than itself (C-75)."""

import json
import threading
import urllib.request
from pathlib import Path

from chatstore.buildid import source_build_id
from chatstore.db import Store
from chatstore.server import make_server


def test_same_source_same_id_and_any_change_moves_it(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "b.py").write_text("y = 2\n")
    (tmp_path / "notes.txt").write_text("ignored")
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "__pycache__" / "a.pyc").write_bytes(b"junk")
    first = source_build_id(tmp_path)
    assert first == source_build_id(tmp_path)
    assert len(first) == 12 and int(first, 16) >= 0
    (tmp_path / "notes.txt").write_text("still ignored")
    assert source_build_id(tmp_path) == first
    (tmp_path / "sub" / "b.py").write_text("y = 3\n")
    assert source_build_id(tmp_path) != first


def test_the_real_package_has_an_id() -> None:
    assert len(source_build_id(Path(__import__("chatstore").__file__).parent)) == 12


def test_health_reports_the_build_and_start_time(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0, build="abc123def456")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health") as r:
            body = json.load(r)
        assert body["ok"] is True and body["build"] == "abc123def456"
        assert body["started"].endswith("Z")
    finally:
        server.shutdown()
