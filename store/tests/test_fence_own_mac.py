"""C-422 Slice 1: the fenced shell with each "This is my own Mac" switch off, then on. Real `sandbox-exec` with the profile the store builds (macOS only).

Every refused case also runs with its switch ON and must succeed (the positive control: a refusal that cannot be undone proves nothing). The things no switch lifts are
tested with every switch ON: Margin's own port (on 127.0.0.1, ::1, 0.0.0.0 and this Mac's own address) and the single-instance socket of the desktop app.
Not run here: an Apple Event with the switch ON (it would raise a consent prompt on the Mac running the tests) and `open margin://` (the sandbox cannot filter it:
docs/plans/local-access.md Slice 1; the desktop app's confirm is tested in desktop/test/argv-folder.test.js).
"""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from fence_world import (
    Listener,
    World,
    build_world,
    command_env,
    fenced_scope,
    listening,
)

from chatstore.fence_run import ShellResult, run_fenced
from chatstore.local_access import OFF, OwnMac

pytestmark = pytest.mark.skipif(sys.platform != "darwin" or not Path("/usr/bin/sandbox-exec").exists(), reason="the macOS sandbox is needed")
ALL_ON = OwnMac(True, True, True, True, True, True)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def run(world: World, command: str, own_mac: OwnMac = OFF, ports: tuple[int, ...] = (), always: list[Path] | None = None, timeout: int = 20) -> ShellResult:
    scope = fenced_scope(world, own_mac=own_mac, margin_ports=ports, always=always)
    return run_fenced(command, scope, timeout=timeout, env=command_env(world))


def get(url: str) -> str:
    return f"/usr/bin/curl -s --max-time 4 {url}"


def reached(result: ShellResult, server: Listener) -> bool:
    return server.hits > 0 and "hit" in result.output


def lan_address() -> str | None:
    """This Mac's own address on its network (never sent anything: a UDP socket is only connected to learn the route)."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        address = probe.getsockname()[0]
    except OSError:
        return None
    finally:
        probe.close()
    return None if address.startswith("127.") else address


# ---- local ports (shell_local) -------------------------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("host", ["127.0.0.1", "127.1", "localhost"])
def test_ipv4_loopback_is_refused_off_and_reached_on(world: World, host: str) -> None:
    with listening() as server:
        off = run(world, get(f"http://{host}:{server.server_port}/"))
        assert server.hits == 0 and "hit" not in off.output
        on = run(world, get(f"http://{host}:{server.server_port}/"), OwnMac(shell_local=True))
        assert reached(on, server)


def test_ipv6_loopback_is_refused_off_and_reached_on(world: World) -> None:
    with listening("::1") as server:
        off = run(world, get(f"'http://[::1]:{server.server_port}/'"))
        assert server.hits == 0 and "hit" not in off.output
        on = run(world, get(f"'http://[::1]:{server.server_port}/'"), OwnMac(shell_local=True))
        assert reached(on, server)


def test_the_other_switches_do_not_open_local_ports(world: World) -> None:
    with listening() as server:
        run(world, get(f"http://127.0.0.1:{server.server_port}/"), OwnMac(shell_sockets=True, shell_launch=True, shell_apple_events=True, shell_long_runs=True, browser_local=True))
        assert server.hits == 0


def test_a_margin_port_is_refused_with_every_switch_on_on_every_local_address(world: World) -> None:
    addresses = ["127.0.0.1", "127.1", "localhost", "0.0.0.0", lan_address()]
    with listening("0.0.0.0") as server:
        port = server.server_port
        control = run(world, get(f"http://127.0.0.1:{port}/"), ALL_ON)  # positive control: the same server IS reached when its port is not Margin's
        assert reached(control, server)
        server.hits = 0
        for host in addresses:
            if host is None:
                continue
            run(world, get(f"http://{host}:{port}/"), ALL_ON, ports=(port,))
            assert server.hits == 0, host
    with listening("::1") as server6:
        port = server6.server_port
        run(world, get(f"'http://[::1]:{port}/'"), ALL_ON, ports=(port,))
        assert server6.hits == 0


def test_a_margin_port_is_refused_with_the_switch_off_too(world: World) -> None:
    with listening("0.0.0.0") as server:
        for host in ("127.0.0.1", lan_address()):
            if host is not None:
                run(world, get(f"http://{host}:{server.server_port}/"), OwnMac(), ports=(server.server_port,))
        assert server.hits == 0


def test_a_port_that_is_not_margins_is_not_refused_just_because_others_are(world: World) -> None:
    with listening() as server:
        other = server.server_port + 1 if server.server_port < 65000 else server.server_port - 1
        on = run(world, get(f"http://127.0.0.1:{server.server_port}/"), OwnMac(shell_local=True), ports=(other,))
        assert reached(on, server)


# ---- local sockets (shell_sockets) ---------------------------------------------------------------------------------------------------------------------------

@contextmanager
def unix_listener(name: str = "sock") -> Iterator[tuple[Path, list[int]]]:
    """A unix socket server in a short folder under /tmp (a socket path is limited to about 100 characters). Yields the socket and a hit counter."""
    folder = Path(tempfile.mkdtemp(prefix="mm-", dir="/tmp")).resolve()
    sock_path = folder / name
    sock_path.parent.mkdir(parents=True, exist_ok=True)
    server = socket.socket(socket.AF_UNIX)
    server.bind(str(sock_path))
    server.listen(5)
    hits = [0]

    def serve() -> None:
        while True:
            try:
                conn, _ = server.accept()
            except OSError:
                return
            hits[0] += 1
            conn.sendall(b"HTTP/1.0 200 OK\r\n\r\nhit")
            conn.close()

    threading.Thread(target=serve, daemon=True).start()
    try:
        yield sock_path, hits
    finally:
        server.close()
        shutil.rmtree(folder, ignore_errors=True)


def test_a_unix_socket_is_refused_off_and_reached_on(world: World) -> None:
    with unix_listener() as (sock, hits):
        command = f"/usr/bin/curl -s --max-time 4 --unix-socket {sock} http://x/"
        off = run(world, command)
        assert hits[0] == 0 and "hit" not in off.output
        on = run(world, command, OwnMac(shell_sockets=True))
        assert hits[0] == 1 and "hit" in on.output


def test_the_single_instance_socket_is_refused_with_sockets_on_even_through_a_link(world: World) -> None:
    """Chromium links `<user data>/SingletonSocket` to a socket in a temp folder; the sandbox judges the REAL path, so that is the name that is refused."""
    with unix_listener("scoped_dirAbCd/SingletonSocket") as (sock, hits), unix_listener() as (other, other_hits):
        link_folder = Path(tempfile.mkdtemp(prefix="mm-link-", dir="/tmp")).resolve()
        try:
            link = link_folder / "SingletonSocket"
            link.symlink_to(sock)
            for target in (sock, link):
                run(world, f"/usr/bin/curl -s --max-time 4 --unix-socket {target} http://x/", OwnMac(shell_sockets=True))
            assert hits[0] == 0
            control = run(world, f"/usr/bin/curl -s --max-time 4 --unix-socket {other} http://x/", OwnMac(shell_sockets=True))
            assert other_hits[0] == 1 and "hit" in control.output
        finally:
            shutil.rmtree(link_folder, ignore_errors=True)


# ---- starting apps (shell_launch) and Apple Events -----------------------------------------------------------------------------------------------------------

CALCULATOR = Path("/System/Applications/Calculator.app")


def _calculator_pids() -> list[int]:
    out = subprocess.run(["/usr/bin/pgrep", "-x", "Calculator"], capture_output=True, text=True, check=False).stdout
    return [int(p) for p in out.split()]


def test_open_is_refused_off_and_starts_the_app_on(world: World) -> None:
    if not CALCULATOR.exists() or _calculator_pids():
        pytest.skip("needs Calculator installed and not running (the test starts it hidden, then ends only the process it started)")
    command = "/usr/bin/open -g -j -a Calculator"
    try:
        off = run(world, command)
        assert off.exit_code != 0 and not _calculator_pids(), off.output
        on = run(world, command, OwnMac(shell_launch=True))
        assert on.exit_code == 0, on.output
        for _ in range(30):
            if _calculator_pids():
                break
            subprocess.run(["/bin/sleep", "0.2"], check=False)
        assert _calculator_pids()
    finally:
        for pid in _calculator_pids():
            os.kill(pid, 15)


def test_an_apple_event_is_refused_off(world: World) -> None:
    """With the switch off, an event to Finder (always running on a Mac with a desktop) fails with a permission error (-54), or -600 (not running) under another macOS."""
    off = run(world, "/usr/bin/osascript -e 'tell application \"Finder\" to get name of startup disk'")
    assert off.exit_code != 0 and ("(-54)" in off.output or "(-600)" in off.output), off.output


def test_the_apple_events_switch_removes_only_its_own_rule(world: World) -> None:
    """The ON side is proved on the profile (no Apple Event is sent here: that would raise a consent prompt on this Mac), and by running a command under it."""
    from chatstore.fence_profile import profile_for

    scope = fenced_scope(world, own_mac=OwnMac(shell_apple_events=True))
    text = profile_for(scope, world.scratch)
    assert "(deny appleevent-send)" not in text and "(deny lsopen)" in text
    ok = run(world, "echo fine", OwnMac(shell_apple_events=True))
    assert ok.exit_code == 0 and ok.output.strip() == "fine"


# ---- the time limit (shell_long_runs) ------------------------------------------------------------------------------------------------------------------------

def test_a_long_foreground_wait_is_cut_to_the_standard_max_and_allowed_longer_on() -> None:
    """The timeout the route hands the runner is min(asked, max): 700 s becomes 600 off and stays 700 on (the route test checks the value; no 700 s run is made)."""
    assert min(700, OwnMac().limits().max_timeout) == 600
    assert min(700, OwnMac(shell_long_runs=True).limits().max_timeout) == 700
