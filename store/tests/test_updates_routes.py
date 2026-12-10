"""GET /api/updates/needs and POST /api/updates/<id>/handle through the real server (needs-you plan slice N3). Port 0, temp folder only."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

ORIGIN = "http://app.local"
NOW = 1_800_000_000.0
DAY = 86400.0


class Clock:
    def __init__(self) -> None:
        self.t = NOW

    def __call__(self) -> float:
        return self.t


class Rig:
    def __init__(self, tmp_path: Path) -> None:
        self.clock = Clock()
        self.updates = Updates(tmp_path / "updates.json", clock=self.clock)
        sched = Scheduler(JobBook(tmp_path), lambda job, stop: RunResult("ok"), self.updates, clock=self.clock)
        self.server = make_server(Store(":memory:"), 0, {ORIGIN}, scheduler=sched)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        request = urllib.request.Request(self.base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})
        self.token = json.load(urllib.request.urlopen(request))["token"]

    def get(self, path: str) -> tuple[int, dict]:
        return self._open(urllib.request.Request(self.base + path))

    def handle(self, update_id: str, body: object, token: str | None = None, raw: bytes | None = None) -> tuple[int, dict]:
        headers = {"content-type": "application/json", "x-margin-ui": self.token if token is None else token}
        if token == "":
            del headers["x-margin-ui"]
        data = raw if raw is not None else json.dumps(body).encode()
        return self._open(urllib.request.Request(f"{self.base}/api/updates/{update_id}/handle", data, headers))

    def _open(self, request: urllib.request.Request) -> tuple[int, dict]:
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def add(self, title: str = "Urgent", urgent: bool = True) -> str:
        self.clock.t += 1
        return self.updates.add("j1", "Job", title, "Body", urgent=urgent)["id"]


@pytest.fixture
def rig(tmp_path: Path):
    r = Rig(tmp_path)
    yield r
    r.server.shutdown()
    r.server.server_close()


def test_needs_on_empty(rig: Rig) -> None:
    assert rig.get("/api/updates/needs") == (200, {"items": [], "total": 0})


def test_needs_newest_first_default_three_and_total_counts_all(rig: Rig) -> None:
    ids = [rig.add(f"U{n}") for n in range(5)]
    rig.add("calm", urgent=False)
    status, body = rig.get("/api/updates/needs")
    assert status == 200 and body["total"] == 5
    assert [i["id"] for i in body["items"]] == ids[::-1][:3]


def test_needs_limit_is_clamped(rig: Rig) -> None:
    for n in range(55):
        rig.add(f"U{n}")
    assert len(rig.get("/api/updates/needs?limit=100")[1]["items"]) == 50
    assert len(rig.get("/api/updates/needs?limit=2")[1]["items"]) == 2
    status, body = rig.get("/api/updates/needs?limit=0")
    assert status == 400 and "limit" in body["error"]
    assert rig.get("/api/updates/needs?limit=abc")[0] == 400


def test_done_and_opened_close_the_item(rig: Rig) -> None:
    a, b = rig.add("A"), rig.add("B")
    status, body = rig.handle(a, {"how": "done"})
    assert status == 200 and body["id"] == a and body["handled"] == "done" and body["read"] is True
    assert rig.handle(b, {"how": "opened"})[1]["handled"] == "opened"
    assert rig.get("/api/updates/needs")[1] == {"items": [], "total": 0}


def test_later_hides_until_the_time_passes(rig: Rig) -> None:
    a = rig.add()
    until = NOW + DAY
    status, body = rig.handle(a, {"how": "later", "until": until})
    assert status == 200 and body["laterUntil"] == until
    assert rig.get("/api/updates/needs")[1]["total"] == 0
    rig.clock.t = until + 1
    assert [i["id"] for i in rig.get("/api/updates/needs")[1]["items"]] == [a]


@pytest.mark.parametrize("body", [{"how": "later"}, {"how": "later", "until": NOW - 5}, {"how": "later", "until": NOW + 8 * DAY}, {"how": "later", "until": "soon"}, {"how": "later", "until": True}])
def test_later_with_a_bad_time_is_a_plain_400(rig: Rig, body: dict) -> None:
    a = rig.add()
    status, reply = rig.handle(a, body)
    assert status == 400 and reply == {"error": "Later needs a time in the next 7 days."}
    assert rig.get("/api/updates/needs")[1]["total"] == 1


def test_later_with_nan_is_a_plain_400(rig: Rig) -> None:
    a = rig.add()
    status, reply = rig.handle(a, None, raw=b'{"how": "later", "until": NaN}')
    assert status == 400 and reply["error"] == "Later needs a time in the next 7 days."


def test_bad_how_and_bad_body_are_plain_400s(rig: Rig) -> None:
    a = rig.add()
    assert rig.handle(a, {"how": "delete"}) == (400, {"error": "That is not something you can do to an update."})
    assert rig.handle(a, {})[0] == 400
    assert rig.handle(a, {"how": "done", "until": NOW + 5}) == (400, {"error": "Only Later takes a time."})
    status, reply = rig.handle(a, None, raw=b"not json")
    assert status == 400 and reply["error"]
    status, reply = rig.handle(a, None, raw=b"[1]")
    assert status == 400 and reply["error"]


def test_unknown_or_malformed_id_is_a_plain_404(rig: Rig) -> None:
    assert rig.handle("u-deadbeef", {"how": "done"}) == (404, {"error": "That update is gone."})
    assert rig.handle("nope", {"how": "done"}) == (404, {"error": "That update is gone."})


def test_handle_needs_the_page_token(rig: Rig) -> None:
    a = rig.add()
    assert rig.handle(a, {"how": "done"}, token="")[0] == 403
    assert rig.handle(a, {"how": "done"}, token="wrong")[0] == 403
    assert rig.get("/api/updates/needs")[1]["total"] == 1


def test_handle_needs_json(rig: Rig) -> None:
    a = rig.add()
    request = urllib.request.Request(f"{rig.base}/api/updates/{a}/handle", b'{"how":"done"}', {"content-type": "text/plain", "x-margin-ui": rig.token})
    assert rig._open(request)[0] == 415
