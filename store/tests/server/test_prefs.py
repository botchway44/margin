"""Settings live in one file the store owns; one key is written at a time and old browser settings come over once."""

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.prefs import Prefs, PrefsError
from chatstore.server import make_server


def test_set_get_remove_and_mode(tmp_path: Path) -> None:
    p = Prefs(tmp_path / "prefs.json")
    p.set("Margin.config", '{"theme":"dark"}')
    p.set("Margin.recentModels", "[]")
    p.set("Margin.recentModels", None)
    assert p.all() == {"Margin.config": '{"theme":"dark"}'}
    assert oct(os.stat(tmp_path / "prefs.json").st_mode & 0o777) == "0o600"


@pytest.mark.parametrize("key,value", [("../x", "1"), ("", "1"), ("a b", "1"), ("ok", 5), ("ok", "x" * (256 * 1024 + 1))])
def test_refuses_bad_keys_and_values(tmp_path: Path, key: str, value: object) -> None:
    with pytest.raises(PrefsError):
        Prefs(tmp_path / "prefs.json").set(key, value)


def test_import_only_into_an_empty_file(tmp_path: Path) -> None:
    p = Prefs(tmp_path / "prefs.json")
    assert p.import_once({"Margin.config": "{}", "bad key": "x", "n": 3}) == 1
    assert p.import_once({"Margin.config": "OVERWRITE"}) == 0
    assert p.all() == {"Margin.config": "{}"}


def test_a_broken_file_is_kept_aside(tmp_path: Path) -> None:
    (tmp_path / "prefs.json").write_text("{not json")
    p = Prefs(tmp_path / "prefs.json")
    assert p.all() == {}
    assert list(tmp_path.glob("prefs.corrupt-*.json"))


def test_over_http(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0, prefs=Prefs(tmp_path / "prefs.json"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(path: str, body: object) -> dict:
        req = urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json"})
        with urllib.request.urlopen(req) as r:
            return json.load(r)

    try:
        assert post("/api/prefs/import", {"items": {"Margin.config": "{}"}}) == {"imported": 1}
        post("/api/prefs", {"key": "Margin.theme", "value": "dark"})
        with urllib.request.urlopen(base + "/api/prefs") as r:
            assert json.load(r)["items"] == {"Margin.config": "{}", "Margin.theme": "dark"}
    finally:
        server.shutdown()


def test_log_tail_reads_only_the_listed_files(tmp_path: Path) -> None:
    logs = tmp_path / "logs"
    logs.mkdir()
    (logs / "store.log").write_text("".join(f"line {i}\n" for i in range(500)))  # a real log: every line ends with a newline
    server = make_server(Store(str(tmp_path / "c.db")), 0, log_dir=logs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        with urllib.request.urlopen(base + "/api/logs/tail?file=store&lines=20") as r:
            got = json.load(r)["lines"]
        assert got[-1] == "line 499" and len(got) == 20
        with urllib.request.urlopen(base + "/api/logs/tail?file=model") as r:
            assert json.load(r)["lines"] == []  # no file yet
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(base + "/api/logs/tail?file=../../etc/passwd")
    finally:
        server.shutdown()


def test_a_page_that_leaves_early_is_not_an_error(tmp_path: Path, capfd) -> None:
    import socket
    server = make_server(Store(str(tmp_path / "c.db")), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        conn = socket.create_connection(("127.0.0.1", server.server_port))
        conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, b"\x01\x00\x00\x00\x00\x00\x00\x00")  # reset on close
        conn.sendall(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
        conn.close()
        import time; time.sleep(0.3)
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/health") as r:
            assert json.load(r)["ok"] is True  # still serving
        assert "Traceback" not in capfd.readouterr().err
    finally:
        server.shutdown()


def test_old_llamaui_keys_are_read_as_margin_keys_and_kept(tmp_path):
    path = tmp_path / "prefs.json"
    path.write_text(json.dumps({"LlamaUi.config": '{"theme":"dark"}', "LlamaUi.sidePanelWidth": "420", "Other.key": "x"}))
    p = Prefs(path)
    items = p.all()
    assert items["Margin.config"] == '{"theme":"dark"}'
    assert items["Margin.sidePanelWidth"] == "420"
    assert "Margin.key" not in items and "Margin.Other" not in items
    on_disk = json.loads(path.read_text())
    assert on_disk["LlamaUi.config"] == '{"theme":"dark"}'  # the old key is kept, so no setting can be lost
    assert on_disk["Margin.config"] == '{"theme":"dark"}'  # and the copy is saved, so this happens once


def test_a_margin_key_that_exists_is_never_overwritten_by_the_old_one(tmp_path):
    path = tmp_path / "prefs.json"
    path.write_text(json.dumps({"LlamaUi.config": "old", "Margin.config": "new"}))
    items = Prefs(path).all()
    assert items["Margin.config"] == "new"
    assert json.loads(path.read_text())["LlamaUi.config"] == "old"


def test_a_removed_margin_key_does_not_come_back_from_the_old_one(tmp_path):
    path = tmp_path / "prefs.json"
    path.write_text(json.dumps({"LlamaUi.config": "old"}))
    p = Prefs(path)
    assert p.all()["Margin.config"] == "old"
    p.set("Margin.config", None)
    assert "Margin.config" not in p.all()  # the person reset it: the old key must not resurrect it


def test_import_once_brings_old_browser_keys_over_as_margin_keys(tmp_path):
    p = Prefs(tmp_path / "prefs.json")
    assert p.import_once({"LlamaUi.config": "{}"}) >= 1
    assert p.all()["Margin.config"] == "{}"
