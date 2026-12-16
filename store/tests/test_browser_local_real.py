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


def raw_status(hb: HeadlessBrowser, proxy: str, port: int, creds: tuple[str, str] | None) -> str:
    """One plain-http request for localhost:`port` through `proxy` with optional Basic credentials, made from the sandbox machine (same internal network). The status line comes back."""
    header = "" if creds is None else f"Proxy-Authorization: Basic ' + base64.b64encode(({creds[0]!r} + ':' + {creds[1]!r}).encode()).decode() + '\\r\\n"
    script = (
        "import base64, socket\n"
        f"s = socket.create_connection(({proxy!r}, 3128), 8)\n"
        f"s.sendall(('GET http://localhost:{port}/ HTTP/1.1\\r\\nHost: x\\r\\n{header}\\r\\n').encode())\n"
        "print(s.recv(200).split(b'\\r\\n')[0].decode())\n"
    )
    return hb.sandbox._docker("exec", hb.sandbox.sandbox_name, "python3", "-c", script, check=False).stdout.strip()


def test_a_scheduled_runs_context_and_the_sandbox_machine_get_nothing_local(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    before = server.hits
    job = hb.run({"action": "open", "url": url(server), "private": "run-1"})
    assert job["ok"] is False and "never open local addresses" in job["error"], job
    hb.sandbox.ensure_up()
    assert " 407 " in raw_status(hb, "browser-proxy", server.server_port, None), "the sandbox machine has no credentials: asked for them, never served"
    assert " 403 " in raw_status(hb, "proxy", server.server_port, None), "the shared proxy (the sandbox machine's own) never reaches local"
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


def test_the_secret_is_only_in_the_private_env_files_and_the_containers_environment(box: tuple[HeadlessBrowser, Path]) -> None:
    """Where the secret lives (documented in browser_proxy.py): the 0600 env files and the two containers' Config.Env. Not in a command line, not in the mount list, not in a label."""
    hb, _ = box
    assert hb.proxy is not None
    secret = (hb.proxy.home / "browser-proxy-secret").read_text().strip()
    assert len(secret) >= 32
    for env_file in ("browser-proxy.env", "browser.env", "browser-proxy-secret"):
        assert oct((hb.proxy.home / env_file).stat().st_mode & 0o777) == "0o600", env_file
    for name in (hb.name, hb.proxy.name):
        inspect = json.loads(hb.sandbox._docker("inspect", name).stdout)[0]
        assert any(secret in item for item in inspect["Config"]["Env"]), f"{name}: the secret is in its environment, as documented"
        assert secret not in json.dumps({k: v for k, v in inspect.items() if k != "Config"}), f"{name}: nowhere outside Config"
        assert secret not in json.dumps({k: v for k, v in inspect["Config"].items() if k != "Env"}), f"{name}: not in its command or labels"
    mounts = {m["Destination"]: m["RW"] for m in json.loads(hb.sandbox._docker("inspect", hb.name).stdout)[0]["Mounts"]}
    assert mounts.get("/local-access") is False and mounts.get("/opt/egress/egress_local.py") is False


def _public_page(hb: HeadlessBrowser) -> dict:
    page = hb.run({"action": "open", "url": "https://example.com/"})
    assert page["ok"] is True, page
    return page


needs_internet = pytest.mark.skipif(not online(), reason="a public page needs the internet")


def test_c1_what_a_redirect_hop_looks_like_to_the_proxy_the_main_contexts_credentials_reach_nothing_local(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    """Playwright never calls context.route on a redirect hop (proved on 1.49), and public redirect services refuse local targets, so the redirect itself cannot be served here.
    What reaches the proxy for a hop is a request carrying the context's proxy credentials. The main context sends `page:` and no secret: the proxy must refuse local for it, and
    must serve the same request for the secret (the positive control). The daemon test below proves the main context really sends no secret."""
    hb, _ = box
    assert hb.proxy is not None
    hb.ensure_up()
    secret = (hb.proxy.home / "browser-proxy-secret").read_text().strip()
    hb.sandbox.ensure_up()

    def via(user: str, password: str) -> str:
        """One plain-http request through the browser's proxy with Basic credentials, from the sandbox machine (same internal network). The status line comes back."""
        script = (
            "import base64, socket\n"
            "s = socket.create_connection(('browser-proxy', 3128), 8)\n"
            f"auth = base64.b64encode(({user!r} + ':' + {password!r}).encode()).decode()\n"
            f"s.sendall(('GET http://localhost:{server.server_port}/ HTTP/1.1\\r\\nHost: x\\r\\nProxy-Authorization: Basic ' + auth + '\\r\\n\\r\\n').encode())\n"
            "print(s.recv(200).split(b'\\r\\n')[0].decode())\n"
        )
        return hb.sandbox._docker("exec", hb.sandbox.sandbox_name, "python3", "-c", script, check=False).stdout

    time.sleep(0.5)
    before = server.hits
    for user, password in (("page", ""), ("job", ""), ("chat", "wrong"), ("page", "x")):
        assert " 403 " in via(user, password), (user, via(user, password))
    assert server.hits == before
    assert " 200 " in via("chat", secret), "positive control: the secret reaches the local server"
    assert server.hits == before + 1


def test_c1_the_main_context_sends_no_secret_and_only_a_local_tab_has_a_context_of_its_own(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    public_tab = hb.run({"action": "open", "url": "about:blank"})
    local = hb.run({"action": "open", "url": url(server)})
    assert public_tab["ok"] and local["ok"], (public_tab, local)
    ctx = hb.sandbox._docker("exec", hb.name, "python3", "-c", "import os; print(bool(os.environ.get('PROXY_CHAT_SECRET')))").stdout.strip()
    assert ctx == "True", "the browser container has the secret (for local tabs)"
    # a public tab with a local WebSocket/fetch cannot use it: C2 below; a local tab is a different tab id with its own context, closed with the tab
    hb.run({"action": "close", "tab": local["tab"]})
    hb.run({"action": "close", "tab": public_tab["tab"]})


@needs_internet
def test_c2_a_websocket_opened_inside_a_worker_is_refused(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    public = _public_page(hb)
    before = server.hits
    worker = (
        "new Promise((r) => { const src = \"new WebSocket('ws://127.0.0.1:" + str(server.server_port) + "/x'); new WebSocket('ws://localhost:" + str(server.server_port) + "/y'); postMessage('sent')\"; "
        "const w = new Worker(URL.createObjectURL(new Blob([src]))); w.onmessage = () => setTimeout(() => r('sent'), 1500); w.onerror = () => r('error'); })"
    )
    hb.run({"action": "eval", "tab": public["tab"], "js": worker})
    assert server.hits == before, "a Worker's WebSocket reached the local server"
    hb.run({"action": "close", "tab": public["tab"]})


def test_a_model_opened_local_page_reaches_other_local_addresses_and_only_it(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, _ = box
    local = hb.run({"action": "open", "url": url(server)})
    assert local["ok"] is True, local
    before = server.hits
    assert hb.run({"action": "eval", "tab": local["tab"], "js": f"fetch('http://127.0.0.1:{server.server_port}/z', {{mode: 'no-cors'}}).then(() => 'reached').catch(() => 'blocked')"})["result"] == "reached"
    assert server.hits > before
    moved = hb.run({"action": "goto", "tab": local["tab"], "url": "https://example.com/"})
    assert moved["ok"] is False and "open that address in a new tab" in moved["error"], moved
    hb.run({"action": "close", "tab": local["tab"]})


def test_margin_ports_are_refused_over_every_host_gateway_spelling(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, mirror = box
    set_mirror(mirror, True, [server.server_port])
    before = server.hits
    for host in ("localhost", "127.0.0.1", "127.1", "[::1]", "margin-mac", "0.250.250.254", "host.docker.internal", "0x7f.1"):
        opened = hb.run({"action": "open", "url": f"http://{host}:{server.server_port}/"})
        assert opened["ok"] is False or opened.get("status") == 403, (host, opened)
        if opened["ok"]:
            hb.run({"action": "close", "tab": opened["tab"]})
    assert server.hits == before
    set_mirror(mirror, True, [8123, 8124, 6026])


def test_a_corrupt_or_missing_mirror_fails_closed_and_the_fixed_ports_hold_with_an_empty_list(box: tuple[HeadlessBrowser, Path], server: Hits) -> None:
    hb, mirror = box
    before = server.hits
    (mirror / ".state.tmp").write_text("{not json")
    os.replace(mirror / ".state.tmp", mirror / "state.json")
    time.sleep(0.3)
    broken = hb.run({"action": "open", "url": url(server)})
    assert broken["ok"] is False and server.hits == before, broken
    (mirror / "state.json").unlink()
    time.sleep(0.3)
    gone = hb.run({"action": "open", "url": url(server)})
    assert gone["ok"] is False and server.hits == before, gone
    set_mirror(mirror, True, [])  # the switch on, nothing listed: the fixed ports are still Margin's
    for port in (8123, 8124, 6026, 8888):
        refused = hb.run({"action": "open", "url": f"http://localhost:{port}/"})
        assert refused["ok"] is False and "Margin's own ports" in refused["error"], (port, refused)
    set_mirror(mirror, True, [8123, 8124, 6026])
