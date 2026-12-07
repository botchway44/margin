"""The headless browser in a REAL container: it fills and submits a real public form, and cannot reach private addresses.
Skipped when Docker is not running, when the browser image is not pulled (it is 3 GB), or when there is no internet.
Uses its own container and network names (lbrtest*), never the ones the app uses, and removes them at the end.
"""
import shutil
import socket
import subprocess

import pytest

from chatstore.browser import BROWSER_IMAGE, HeadlessBrowser
from chatstore.sandbox import Sandbox

PREFIX = "lbrtest"
docker_up = shutil.which("docker") is not None and subprocess.run(["docker", "info"], capture_output=True).returncode == 0
image_here = docker_up and subprocess.run(["docker", "image", "inspect", BROWSER_IMAGE], capture_output=True).returncode == 0


def online() -> bool:
    try:
        socket.create_connection(("httpbin.org", 443), timeout=4).close()
        return True
    except OSError:
        return False


pytestmark = pytest.mark.skipif(not (docker_up and image_here and online()), reason="needs Docker, the pulled browser image and internet")


@pytest.fixture(scope="module")
def hb(tmp_path_factory):
    box = HeadlessBrowser(Sandbox(tmp_path_factory.mktemp("sandbox"), prefix=PREFIX))
    yield box
    for name in (f"{PREFIX}-browser", f"{PREFIX}-proxy", PREFIX):
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    subprocess.run(["docker", "network", "rm", f"{PREFIX}-net"], capture_output=True)


def ref(items: list[str], word: str) -> int:
    line = next(i for i in items if word in i)
    return int(line[1 : line.index("]")])


def test_listing_tabs_does_not_start_a_browser(hb: HeadlessBrowser):
    assert hb.run({"action": "tabs"}) == {"ok": True, "tabs": []}
    assert hb.sandbox._state(hb.name) is None


def test_it_fills_and_submits_a_real_form(hb: HeadlessBrowser):
    tab = hb.run({"action": "open", "url": "https://httpbin.org/forms/post"})["tab"]
    items = hb.run({"action": "snapshot", "tab": tab})["items"]
    for word, text in (("Customer name", "Ada Lovelace"), ("Telephone", "555-0100"), ("E-mail", "ada@example.com"), ("Delivery instructions", "ring the bell")):
        assert hb.run({"action": "type", "tab": tab, "ref": ref(items, word), "text": text})["ok"]
    assert hb.run({"action": "click", "tab": tab, "ref": ref(items, "Medium")})["ok"]
    assert hb.run({"action": "click", "tab": tab, "ref": ref(items, "Extra Cheese")})["ok"]
    filled = hb.run({"action": "snapshot", "tab": tab})["items"]
    assert any("Medium" in i and "(checked)" in i for i in filled) and any('value="Ada Lovelace"' in i for i in filled)
    sent = hb.run({"action": "click", "tab": tab, "ref": ref(filled, "Submit order")})
    assert sent["url"] == "https://httpbin.org/post"
    answer = "".join(hb.run({"action": "snapshot", "tab": tab})["text"].split())
    for field in ('"custname":"AdaLovelace"', '"custemail":"ada@example.com"', '"size":"medium"', '"topping":"cheese"', '"comments":"ringthebell"'):
        assert field in answer


def test_a_screenshot_is_a_png(hb: HeadlessBrowser):
    import base64

    shot = hb.run({"action": "screenshot", "tab": 1})
    assert base64.b64decode(shot["png"])[1:4] == b"PNG"


def test_private_addresses_are_refused_by_the_proxy(hb: HeadlessBrowser):
    for url in ("http://169.254.169.254/", "http://192.168.1.1/", "http://host.docker.internal:8124/api/chats", "http://localhost:8124/"):
        opened = hb.run({"action": "open", "url": url})
        if opened["ok"]:
            assert opened["status"] == 403, url
            assert "blocked by the sandbox proxy" in hb.run({"action": "snapshot", "tab": opened["tab"]})["text"], url


def test_the_container_has_no_way_around_the_proxy(hb: HeadlessBrowser):
    internal = subprocess.run(["docker", "network", "inspect", "--format", "{{.Internal}}", f"{PREFIX}-net"], capture_output=True, text=True).stdout.strip()
    assert internal == "true"
    info = subprocess.run(["docker", "inspect", "--format", "{{.HostConfig.Privileged}} {{json .HostConfig.CapAdd}} {{.HostConfig.Memory}}", hb.name], capture_output=True, text=True).stdout.split()
    assert info[0] == "false" and info[1] == "null" and int(info[2]) == 2 * 1024**3


def test_a_private_run_has_its_own_logins_and_tabs_and_the_chat_cannot_touch_them(hb: HeadlessBrowser):
    # the chat logs in somewhere (a cookie)
    chat = hb.run({"action": "open", "url": "https://httpbin.org/cookies/set?chatlogin=1"})
    assert chat["ok"]
    seen = hb.run({"action": "eval", "tab": chat["tab"], "js": "document.cookie"})
    assert "chatlogin=1" in seen["result"]
    # a scheduled run opens the same site in its private context: no cookie, and it cannot see the chat's tab
    mine = hb.run({"action": "open", "url": "https://httpbin.org/cookies", "private": "run-a"})
    assert mine["ok"]
    cookies = hb.run({"action": "eval", "tab": mine["tab"], "private": "run-a", "js": "document.body.innerText"})
    assert "chatlogin" not in cookies["result"]
    assert hb.run({"action": "snapshot", "tab": chat["tab"], "private": "run-a"})["ok"] is False
    # and the chat cannot read or list the run's tab
    assert hb.run({"action": "snapshot", "tab": mine["tab"]})["ok"] is False
    chat_tabs = [t["tab"] for t in hb.run({"action": "tabs"})["tabs"]]
    assert chat["tab"] in chat_tabs and mine["tab"] not in chat_tabs
    assert [t["tab"] for t in hb.run({"action": "tabs", "private": "run-a"})["tabs"]] == [mine["tab"]]
    # another run cannot use it either; ending the run throws its context away
    assert hb.run({"action": "snapshot", "tab": mine["tab"], "private": "run-b"})["ok"] is False
    assert hb.run({"action": "end", "private": "run-a"})["ok"] is True
    assert hb.run({"action": "tabs", "private": "run-a"})["tabs"] == []
    hb.run({"action": "close", "tab": chat["tab"]})


def test_a_daemon_that_died_leaving_its_socket_behind_is_restarted(hb: HeadlessBrowser):
    assert hb.run({"action": "open", "url": "https://httpbin.org/get"})["ok"]
    # what a stopped and restarted container looks like: the socket file is there, the daemon is not
    subprocess.run(["docker", "exec", f"{PREFIX}-browser", "pkill", "-f", "headless_daemon.py serve"], capture_output=True)
    for _ in range(20):
        if not hb._daemon_alive():
            break
    assert subprocess.run(["docker", "exec", f"{PREFIX}-browser", "test", "-S", "/tmp/agent-browser.sock"], capture_output=True).returncode == 0
    assert hb._daemon_alive() is False  # the old check ("is there a socket file?") said True here
    reopened = hb.run({"action": "open", "url": "https://httpbin.org/get"})
    assert reopened["ok"] is True
