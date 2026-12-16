"""C-422 Slice 3 in REAL containers (OrbStack or Docker): the hidden browser reaches a server on this Mac's own loopback through its own proxy while "Let the browsers open
local addresses" is on, and not otherwise. Skipped when Docker is not running or the images are not pulled. Own container and network names (lblocal*), removed at the end.

What it proves: host-gateway reaches a server bound to 127.0.0.1 only; a chat context reaches it, a scheduled run's context and the sandbox machine do not (no secret);
Margin's own port, cloud metadata and file: never open with the switch on; a flip is live; a public page cannot fetch a local address (needs internet; skipped offline).
"""

from __future__ import annotations

import http.server
import json
import os
import shutil
import socket
import subprocess
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore.browser import BROWSER_IMAGE, HeadlessBrowser
from chatstore.sandbox import IMAGE, Sandbox

PREFIX = "lblocal"
docker_up = shutil.which("docker") is not None and subprocess.run(["docker", "info"], capture_output=True).returncode == 0
images_here = docker_up and all(subprocess.run(["docker", "image", "inspect", i], capture_output=True).returncode == 0 for i in (BROWSER_IMAGE, IMAGE))
pytestmark = pytest.mark.skipif(not (docker_up and images_here), reason="needs Docker and the pulled browser and python images")


def online() -> bool:
    try:
        socket.create_connection(("example.com", 443), timeout=4).close()
        return True
    except OSError:
        return False


class Hits(http.server.ThreadingHTTPServer):
    def __init__(self) -> None:
        self.hits = 0
        super().__init__(("127.0.0.1", 0), _Handler)  # loopback ONLY: not 0.0.0.0, so a yes proves host-gateway reaches the Mac's own 127.0.0.1


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        if isinstance(self.server, Hits):
            self.server.hits += 1
        self.send_response(200)
        self.send_header("content-type", "text/html")
        self.send_header("access-control-allow-origin", "*")
        self.end_headers()
        self.wfile.write(b"<!doctype html><title>Mac local</title><body>local app on the Mac")

    def log_message(self, format: str, *args: object) -> None:
        return None


@pytest.fixture(scope="module")
def server() -> Iterator[Hits]:
    srv = Hits()
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv
    srv.shutdown()
    srv.server_close()


def set_mirror(folder: Path, on: bool, ports: list[int]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / ".state.tmp"
    tmp.write_text(json.dumps({"switches": {"browser_local": on}, "ports": ports}))
    os.replace(tmp, folder / "state.json")  # atomic, as the store writes it (a file mount would keep the old inode: the FOLDER is mounted)


@pytest.fixture(scope="module")
def box(tmp_path_factory: pytest.TempPathFactory, server: Hits) -> Iterator[tuple[HeadlessBrowser, Path]]:
    mirror = tmp_path_factory.mktemp("mirror") / "local-access"
    set_mirror(mirror, True, [8123, 8124, 6026])
    hb = HeadlessBrowser(Sandbox(tmp_path_factory.mktemp("sandbox"), prefix=PREFIX), local_dir=mirror)
    yield hb, mirror
    for name in (f"{PREFIX}-browser", f"{PREFIX}-browser-proxy", f"{PREFIX}-proxy", PREFIX):
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    subprocess.run(["docker", "network", "rm", f"{PREFIX}-net"], capture_output=True)


def url(server: Hits, host: str = "localhost", path: str = "/") -> str:
    return f"http://{host}:{server.server_port}{path}"


def test_the_chat_browser_reaches_a_server_on_the_macs_own_loopback(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    for host in ("localhost", "127.0.0.1", "127.1"):
        before = server.hits
        opened = hb.run({"action": "open", "url": url(server, host)})
        assert opened["ok"] is True and opened["title"] == "Mac local", (host, opened)
        assert server.hits > before
        hb.run({"action": "close", "tab": opened["tab"]})


def test_a_scheduled_runs_context_and_the_sandbox_machine_get_nothing_local(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    before = server.hits
    job = hb.run({"action": "open", "url": url(server), "private": "run-1"})
    assert job["ok"] is False and "local addresses are off" in job["error"], job
    # the sandbox machine sees the browser's proxy on the same internal network, and has no secret
    hb.sandbox.ensure_up()
    script = (
        "import urllib.request, sys\n"
        f"h = urllib.request.ProxyHandler({{'http': 'http://browser-proxy:3128'}})\n"
        f"try:\n    print(urllib.request.build_opener(h).open('http://localhost:{server.server_port}/', timeout=8).status)\n"
        "except Exception as e:\n    print('refused', getattr(e, 'code', e))\n"
    )
    done = hb.sandbox._docker("exec", hb.sandbox.sandbox_name, "python3", "-c", script, check=False)
    assert "refused" in done.stdout, done.stdout + done.stderr
    assert server.hits == before


def test_margin_ports_metadata_and_other_schemes_never_open_with_the_switch_on(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, mirror = box
    set_mirror(mirror, True, [8123, 8124, 6026, server.server_port])
    before = server.hits
    own = hb.run({"action": "open", "url": url(server)})
    assert own["ok"] is False and "Margin's own ports" in own["error"] and server.hits == before, own
    for target, words in (("http://169.254.169.254/", "never opens here"), ("http://0.0.0.0:80/", "never opens here"), ("http://[fd00:ec2::254]/", "never opens here"),
                          ("file:///etc/passwd", "not a web address"), ("http://localhost:8124/", "Margin's own ports")):
        refused = hb.run({"action": "open", "url": target})
        assert refused["ok"] is False and words in refused["error"], (target, refused)
    set_mirror(mirror, True, [8123, 8124, 6026])


def test_a_flip_is_live_and_a_flip_back_opens_again(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, mirror = box
    set_mirror(mirror, False, [8123, 8124, 6026])
    time.sleep(0.3)
    before = server.hits
    off = hb.run({"action": "open", "url": url(server)})
    assert off["ok"] is False and "Settings > Tools > This is my own Mac" in off["error"] and server.hits == before, off
    set_mirror(mirror, True, [8123, 8124, 6026])
    time.sleep(0.3)
    on = hb.run({"action": "open", "url": url(server)})
    assert on["ok"] is True and server.hits > before, on
    hb.run({"action": "close", "tab": on["tab"]})


@pytest.mark.skipif(not online(), reason="a public page needs the internet")
def test_a_public_page_cannot_fetch_a_local_address_but_a_local_page_can(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    public = hb.run({"action": "open", "url": "https://example.com/"})
    assert public["ok"] is True, public
    before = server.hits
    script = f"fetch('http://localhost:{server.server_port}/', {{mode: 'no-cors'}}).then(() => 'reached').catch(() => 'blocked')"
    assert hb.run({"action": "eval", "tab": public["tab"], "js": script})["result"] == "blocked"
    ws = "new Promise((r) => { const w = new WebSocket('ws://localhost:" + str(server.server_port) + "/'); w.onopen = () => r('open'); w.onerror = () => r('blocked'); w.onclose = () => r('blocked'); })"
    assert hb.run({"action": "eval", "tab": public["tab"], "js": ws})["result"] == "blocked"
    assert server.hits == before, "the server saw nothing from the public page"
    local = hb.run({"action": "open", "url": url(server)})
    other = f"fetch('http://127.0.0.1:{server.server_port}/', {{mode: 'no-cors'}}).then(() => 'reached').catch(() => 'blocked')"
    assert hb.run({"action": "eval", "tab": local["tab"], "js": other})["result"] == "reached", "a page opened on a local address may call another local address"
    for tab in (public["tab"], local["tab"]):
        hb.run({"action": "close", "tab": tab})


def test_the_browser_container_has_the_mirror_read_only_and_no_secret_in_its_command_line(box: tuple[HeadlessBrowser, Path]) -> None:
    hb, _ = box
    inspect = json.loads(hb.sandbox._docker("inspect", hb.name).stdout)[0]
    mounts = {m["Destination"]: m["RW"] for m in inspect["Mounts"]}
    assert mounts.get("/local-access") is False and mounts.get("/opt/egress/egress_local.py") is False
    secret = (hb.proxy.home / "browser-proxy-secret").read_text().strip() if hb.proxy is not None else ""
    assert secret and secret not in " ".join(inspect["Config"]["Cmd"]) and oct((hb.proxy.home / "browser.env").stat().st_mode & 0o777) == "0o600"
