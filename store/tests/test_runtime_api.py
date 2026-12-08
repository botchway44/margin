"""GET /api/runtime and the POST actions: shapes, the page token, the consent flag, and plain errors."""
import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.runtime import Runtime
from chatstore.runtime_find import known_clients
from chatstore.server import make_server
from runtime_fakes import fake_docker

ORIGIN = "http://ui.test"
UI_HEADERS = {"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"}


@pytest.fixture()
def api(tmp_path: Path):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin")
    rt = Runtime(home / "rt", home / "work", search_path="", known=known_clients(home, system=False), supported=True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, runtime=rt)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def call(path: str, body: dict | None = None, token: bool = True) -> tuple[int, dict]:
        headers = {"content-type": "application/json"}
        if token:
            headers["x-margin-ui"] = json.loads(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers=UI_HEADERS)).read())["token"]
        req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req) as reply:
                return reply.status, json.loads(reply.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    yield call, rt
    server.shutdown()


def test_get_runtime_has_the_documented_shape(api):
    call, rt = api
    rt.check(wait=True)
    status, body = call("/api/runtime")
    assert status == 200 and body["state"] == "ready"
    assert set(body) >= {"state", "engine", "message", "canInstall", "managed", "progress", "checks", "estimate", "found", "error"}
    assert body["engine"]["name"] == "OrbStack" and body["estimate"]["downloadMB"] > 0


def test_check_again_runs_the_self_test_again(api):
    call, rt = api
    assert call("/api/runtime/check", {})[0] == 200
    rt.wait()
    assert call("/api/runtime")[1]["state"] == "ready"


def test_install_without_the_consent_flag_is_refused_and_starts_nothing(api):
    call, rt = api
    status, body = call("/api/runtime/install", {})
    assert status == 400 and "yes" in body["error"]
    assert call("/api/runtime/install", {"confirm": "true"})[0] == 400  # the word is not the flag: it must be the boolean true
    assert not rt.lima.root.exists()


def test_install_and_remove_need_the_page_token(api):
    call, _ = api
    assert call("/api/runtime/install", {"confirm": True}, token=False)[0] == 403
    assert call("/api/runtime/remove", {"confirm": True}, token=False)[0] == 403


def test_start_with_nothing_installed_says_so_in_plain_words(api):
    call, _ = api
    status, body = call("/api/runtime/start", {})
    assert status == 503 and "not installed" in body["error"]


def test_an_unknown_action_is_a_plain_404_and_no_runtime_is_a_404(api):
    call, _ = api
    assert call("/api/runtime/explode", {})[0] == 404
    server = make_server(Store(":memory:"), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with pytest.raises(urllib.error.HTTPError) as caught:
        urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/runtime")
    assert caught.value.code == 404
    server.shutdown()
