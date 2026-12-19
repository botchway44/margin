"""DownloadManager and /api/downloads routes (downloads_api.py, downloads_routes.py). Fake fetch and clock: no network, no sleeping."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

import pytest

from chatstore import model_catalog
from chatstore.db import Store
from chatstore.downloads import DownloadError, Paused
from chatstore.downloads_api import DownloadBusy, DownloadManager
from chatstore.server import make_server

SMALL = model_catalog.entry("small")
assert SMALL is not None
TOTAL = SMALL.bytes + sum(f.bytes for f in (SMALL.drafter, SMALL.vision) if f is not None)  # the model, its drafter and its vision file are one download
SMALL_FILE = SMALL.file


class Fake:
    """A fetch that reports some progress, then waits for the test to let it finish, fail, or notice the stop."""

    def __init__(self, fail: str | None = None) -> None:
        self.calls = 0
        self.fail = fail
        self.release = threading.Event()
        self.reported = threading.Event()
        self.dest: Path | None = None

    def __call__(self, url: str, dest: Path, expected_bytes: int, expected_sha256: str, progress: Callable[[int, int], None] | None = None,
                 stop: threading.Event | None = None, free_bytes: Callable[[], int] | None = None) -> Path:
        self.calls += 1
        self.dest = dest
        part = dest.with_name(dest.name + ".part")
        part.write_bytes(b"x" * 10)
        if progress:
            progress(1000, expected_bytes)
        self.reported.set()
        while not self.release.is_set():
            if stop is not None and stop.is_set():
                raise Paused(part)
            self.release.wait(0.01)
        if self.fail:
            raise DownloadError(self.fail)
        part.unlink()
        dest.write_bytes(b"model")
        return dest


class Clock:
    def __init__(self) -> None:
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


def make(tmp_path: Path, fake: Fake | None = None, clock: Clock | None = None) -> tuple[DownloadManager, Fake]:
    fake = fake or Fake()
    return DownloadManager(tmp_path / "models", fake, clock or Clock(), free_bytes=lambda: 10**13), fake


def test_start_reports_progress_speed_and_time_left(tmp_path: Path) -> None:
    clock = Clock()
    manager, fake = make(tmp_path, clock=clock)
    manager.start("small")
    assert fake.reported.wait(2)
    clock.now = 110.0  # 10 s after the start; part was 0 bytes, 1000 done
    status = manager.status()
    assert status["state"] == "downloading" and status["id"] == "small"
    assert status["doneBytes"] == 1000 and status["totalBytes"] == TOTAL
    assert status["bytesPerSecond"] == 100 and status["secondsLeft"] == (TOTAL - 1000) // 100
    fake.release.set()
    manager.wait(2)


def test_finishes_as_done_with_the_path(tmp_path: Path) -> None:
    manager, fake = make(tmp_path)
    fake.release.set()
    manager.start("small")
    manager.wait(2)
    status = manager.status()
    assert status["state"] == "done" and status["path"] == str(tmp_path / "models" / SMALL_FILE)
    assert status["doneBytes"] == TOTAL and status["message"]


def test_a_second_start_is_refused_while_one_is_active(tmp_path: Path) -> None:
    manager, fake = make(tmp_path)
    manager.start("small")
    assert fake.reported.wait(2)
    with pytest.raises(DownloadBusy):
        manager.start("medium")
    manager.pause()
    with pytest.raises(DownloadBusy):  # a paused one still holds the slot
        manager.start("medium")
    assert fake.calls == 1
    manager.cancel(False)
    manager.wait(2)


def test_unknown_id_is_refused(tmp_path: Path) -> None:
    manager, _ = make(tmp_path)
    with pytest.raises(ValueError, match="not one of the choices"):
        manager.start("nope")
    assert manager.status()["state"] == "idle"


def test_pause_keeps_the_part_and_resume_continues(tmp_path: Path) -> None:
    manager, fake = make(tmp_path)
    manager.start("small")
    assert fake.reported.wait(2)
    manager.pause()
    manager.wait(2)
    part = tmp_path / "models" / (SMALL_FILE + ".part")
    assert manager.status()["state"] == "paused" and part.exists()
    fake.release.set()
    manager.resume()
    manager.wait(2)
    assert manager.status()["state"] == "done" and fake.calls == 4  # the paused model again, then its drafter and its vision file


def test_cancel_can_delete_the_part_or_keep_it(tmp_path: Path) -> None:
    manager, fake = make(tmp_path)
    part = tmp_path / "models" / (SMALL_FILE + ".part")
    manager.start("small")
    assert fake.reported.wait(2)
    manager.cancel(False)
    assert manager.status()["state"] == "cancelled" and part.exists()
    manager.start("small")
    manager.cancel(True)
    assert manager.status()["state"] == "cancelled" and not part.exists()


def test_failure_carries_the_plain_message(tmp_path: Path) -> None:
    fake = Fake(fail="The connection dropped.")
    manager, _ = make(tmp_path, fake)
    manager.start("small")
    fake.release.set()
    manager.wait(2)
    status = manager.status()
    assert status["state"] == "failed" and status["message"] == "The connection dropped."
    manager.start("small")  # a failed one can be started again
    manager.wait(2)


def test_pause_resume_cancel_with_nothing_running_are_refused(tmp_path: Path) -> None:
    manager, _ = make(tmp_path)
    for call in (manager.pause, manager.resume, lambda: manager.cancel(False)):
        with pytest.raises(DownloadBusy):
            call()


class Api:
    def __init__(self, tmp_path: Path) -> None:
        self.fake = Fake()
        self.manager = DownloadManager(tmp_path / "models", self.fake, free_bytes=lambda: 10**13)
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

    def post(self, action: str, body: object, token: bool = True) -> tuple[int, dict]:
        return self.call("POST", f"/api/downloads/{action}", body, {"x-margin-ui": self.token} if token else {})


@pytest.fixture
def api(tmp_path: Path):
    made = Api(tmp_path)
    yield made
    made.fake.release.set()
    made.manager.wait(2)
    made.server.shutdown()


def test_routes_walk_through_a_download(api: Api) -> None:
    assert api.call("GET", "/api/downloads/status", None)[1]["state"] == "idle"
    assert api.post("start", {"id": "small"})[1]["state"] == "downloading"
    assert api.fake.reported.wait(2)
    assert api.post("start", {"id": "small"})[0] == 409
    assert api.post("pause", {})[1]["state"] == "paused"
    api.fake.release.set()
    assert api.post("resume", {})[1]["state"] in ("downloading", "done")
    api.manager.wait(2)
    assert api.call("GET", "/api/downloads/status", None)[1]["state"] == "done"
    assert api.post("cancel", {"deleteFile": False})[0] == 409


def test_routes_check_input_at_the_edge(api: Api) -> None:
    assert api.post("start", {"id": "nope"}) == (400, {"error": "That model is not one of the choices."})
    assert api.post("start", {})[0] == 400
    assert api.post("start", {"id": 5})[0] == 400
    assert api.post("cancel", {"deleteFile": "yes"})[0] == 400
    assert api.post("start", [1])[0] == 400
    assert api.post("start", {"id": "small"}, token=False)[0] == 403
    assert api.fake.calls == 0
