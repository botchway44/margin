"""The download routes for the two-item queue: start {id, summary}, pause/resume/cancel {role}, skip, use-file (downloads_routes.py, C-90 step 2)."""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from chatstore import model_catalog
from chatstore.db import Store
from chatstore.downloads_api import DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile
from chatstore.server import make_server
from fake_hf import FakeHF, blob, sha

MIB = 1 << 20


def tiny(ident: str, role: str, size: int, seed: int) -> tuple[CatalogEntry, dict[str, bytes]]:
    data = blob(seed, size)
    return CatalogEntry(ident, ident, role, "alt" if role == "chat" else "summary", "t/r", "Apache-2.0", 8192, (CatalogFile(f"{ident}.gguf", size, sha(data)),)), {f"{ident}.gguf": data}


class Api:
    def __init__(self, tmp: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        chat, a = tiny("chat", "chat", 4 * MIB, 1)
        helper, b = tiny("helper", "summary", 2 * MIB, 2)
        self.hf = FakeHF({**a, **b}, pace=0.004)
        monkeypatch.setattr(model_catalog, "CATALOG", (chat, helper))
        monkeypatch.setattr(model_catalog, "url", lambda e, name=None: f"{self.hf.base}/{name or e.file}")
        self.tmp = tmp
        self.manager = DownloadManager(tmp / "models", free_bytes=lambda: 10**13, state=FirstRun(tmp, server_env=tmp / "server.env"))
        self.server = make_server(Store(":memory:"), downloads=self.manager, tree_background=False, allowed_origins={"http://app.local"})
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.token = self.call("GET", "/api/ui-token", None, {"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})[1]["token"]

    def call(self, method: str, path: str, body: object | None, headers: dict[str, str] | None = None) -> tuple[int, dict]:
        data = None if body is None else json.dumps(body).encode()
        head = {"content-type": "application/json", **(headers or {})} if data is not None else dict(headers or {})
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data, head, method=method)) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def post(self, action: str, body: object, token: bool = True, extra: dict[str, str] | None = None) -> tuple[int, dict]:
        return self.call("POST", f"/api/downloads/{action}", body, {**({"x-margin-ui": self.token} if token else {}), **(extra or {})})

    def until(self, check: Callable[[dict], bool]) -> dict:
        end = time.monotonic() + 20
        while time.monotonic() < end:
            status = self.call("GET", "/api/downloads/status", None)[1]
            if check(status):
                return status
            time.sleep(0.02)
        raise AssertionError("timed out")


@pytest.fixture
def api(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Api]:
    made = Api(tmp_path, monkeypatch)
    yield made
    for role in ("chat", "summary"):
        try:
            made.manager.cancel(False, role)
        except Exception:
            pass
    made.manager.wait(5)
    made.server.shutdown()
    made.hf.stop()


def test_start_with_a_summary_then_status_shows_both_items(api: Api) -> None:
    status, body = api.post("start", {"id": "chat", "summary": "helper"})
    assert status == 200 and body["state"] == "downloading" and body["summary"]["state"] == "queued"
    done = api.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "done")
    assert done["path"].endswith("models/chat.gguf") and done["summary"]["path"].endswith("models-summary/helper.gguf")
    assert (api.tmp / "server.env").read_text() == "MODEL_FILE=chat.gguf\nSUMMARY_FILE=helper.gguf\n"


def test_per_item_pause_resume_and_cancel_by_role(api: Api) -> None:
    release = api.hf.hold("helper.gguf", MIB)  # the summary stays "downloading" with its first MiB counted (the store reports every MiB) until the test lets go
    try:
        api.post("start", {"id": "chat", "summary": "helper"})
        api.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "downloading" and s["summary"]["doneBytes"] > 0)
        assert api.post("pause", {"role": "summary"})[1]["summary"]["state"] == "paused"
    finally:
        release.set()
    assert api.post("resume", {"role": "summary"})[0] == 200
    api.until(lambda s: s["summary"]["state"] == "done")
    assert api.post("cancel", {"role": "summary", "deleteFile": False})[0] == 409  # nothing left to cancel


def test_skip_and_its_refusal(api: Api) -> None:
    assert api.post("skip", {})[0] == 409  # nothing queued
    api.post("start", {"id": "chat", "summary": "helper"})
    status, body = api.post("skip", {})
    assert status == 200 and body["summary"]["state"] == "skipped"
    api.until(lambda s: s["state"] == "done")


def test_bad_input_is_refused_at_the_edge(api: Api) -> None:
    assert api.post("start", {"id": "chat", "summary": 5})[0] == 400
    assert api.post("start", {"id": "chat", "summary": "chat"})[0] == 400
    assert api.post("start", {"id": "helper"})[0] == 400
    assert api.post("pause", {"role": "everything"})[0] == 400
    assert api.post("pause", {"role": 3})[0] == 400
    assert api.post("use-file", {})[0] == 400
    assert api.post("use-file", {"path": 5})[0] == 400
    assert api.hf.requests == []


def test_use_file_links_a_gguf_and_refuses_the_rest_with_plain_words(api: Api, tmp_path: Path) -> None:
    mine = tmp_path / "mine" / "m.gguf"
    mine.parent.mkdir()
    mine.write_bytes(b"GGUF")
    bad = tmp_path / "mine" / "notes.txt"
    bad.write_text("x")
    status, body = api.post("use-file", {"path": str(bad)})
    assert status == 400 and "model file" in body["error"] and not (tmp_path / "server.env").exists()
    status, body = api.post("use-file", {"path": str(tmp_path / "missing.gguf")})
    assert status == 400
    status, body = api.post("use-file", {"path": str(mine)})
    assert status == 200 and body["state"] == "done" and body["path"].endswith("models/m.gguf")
    assert (tmp_path / "models" / "m.gguf").is_symlink() and "MODEL_FILE=m.gguf" in (tmp_path / "server.env").read_text()


def test_every_write_needs_the_page_token_and_the_read_channel_refuses_them(api: Api, tmp_path: Path) -> None:
    mine = tmp_path / "m.gguf"
    mine.write_bytes(b"GGUF")
    bodies = {"start": {"id": "chat"}, "pause": {}, "resume": {}, "cancel": {}, "skip": {}, "use-file": {"path": str(mine)}}
    for action, body in bodies.items():
        assert api.post(action, body, token=False)[0] == 403, action
        assert api.post(action, body, extra={"x-margin-access": "read"})[0] == 403, action  # a read-marked request may only read
        wrong = api.call("POST", f"/api/downloads/{action}", body, {"x-margin-ui": "not-the-token"})
        assert wrong[0] == 403, action
    assert api.hf.requests == [] and not (tmp_path / "models").exists()
    assert api.call("GET", "/api/downloads/status", None)[0] == 200  # reading stays open
