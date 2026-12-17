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
import time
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

def throwaway_app(folder: Path) -> tuple[Path, Path]:
    """A tiny app bundle built here (never an app that may be running): launching it only touches a marker file. Returns (the bundle, the marker)."""
    app, marker = folder / "Throw.app", folder / "launched.marker"
    (app / "Contents" / "MacOS").mkdir(parents=True)
    (app / "Contents" / "Info.plist").write_text(
        '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>run</string>'
        "<key>CFBundleIdentifier</key><string>test.margin.throwaway</string><key>CFBundleName</key><string>Throw</string>"
        "<key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>"
    )
    script = app / "Contents" / "MacOS" / "run"
    script.write_text(f"#!/bin/sh\ntouch '{marker}'\n")
    script.chmod(0o755)
    return app, marker


def test_open_is_refused_off_and_starts_the_app_on(world: World, tmp_path: Path) -> None:
    app, marker = throwaway_app(tmp_path)
    command = f"/usr/bin/open -g -j -a '{app}'"
    subprocess.run(["/usr/bin/open", "-g", "-j", "-a", str(app)], capture_output=True, check=False)  # unsandboxed: can THIS host start an app at all? (a headless CI runner may not)
    for _ in range(20):
        if marker.exists():
            break
        time.sleep(0.25)
    if not marker.exists():
        pytest.skip("this host cannot start an app with `open` (no login session), so the switch cannot be shown to start one")
    marker.unlink()
    off = run(world, command)
    time.sleep(1.5)
    assert off.exit_code != 0 and not marker.exists(), off.output
    on = run(world, command, OwnMac(shell_launch=True))
    assert on.exit_code == 0, on.output
    for _ in range(40):
        if marker.exists():
            break
        time.sleep(0.25)
    assert marker.exists(), "the app the command started ran (outside the sandbox)"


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


# ---- A2: a command must not LISTEN on Margin's ports or signal other processes -----------------------------------------------------------------------------

BIND = sys.executable + " -c \"import socket,sys; s = socket.socket(socket.AF_INET6 if ':' in sys.argv[1] else socket.AF_INET); s.bind((sys.argv[1], int(sys.argv[2]))); print('bound')\" {host} {port}"


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@pytest.mark.parametrize("own", [OFF, ALL_ON], ids=["switches off", "switches on"])
def test_a_command_cannot_listen_on_a_margin_port_on_any_address_but_can_on_another(world: World, own: OwnMac) -> None:
    taken, other = _free_port(), _free_port()
    for host in ("127.0.0.1", "0.0.0.0", "::1"):
        refused = run(world, BIND.format(host=host, port=taken), own, ports=(taken,))
        assert "bound" not in refused.output and refused.exit_code != 0, (host, refused.output)
        assert "bound" in run(world, BIND.format(host=host, port=other), own, ports=(taken,)).output, (host, "positive control")


def test_the_fixed_ports_are_in_every_profile_even_with_no_ports_given(world: World) -> None:
    from chatstore.fence_profile import profile_for

    text = profile_for(fenced_scope(world), world.scratch)
    for port in (8123, 8124, 6026, 8888):
        assert f'(deny network-bind (local ip "*:{port}"))' in text


@pytest.mark.parametrize("own", [OFF, ALL_ON], ids=["switches off", "switches on"])
def test_a_command_cannot_signal_another_process_but_can_end_its_own_children(world: World, own: OwnMac) -> None:
    victim = subprocess.Popen(["/bin/sleep", "100"])  # a process this test started, and ends itself
    try:
        done = run(world, f"kill -TERM {victim.pid}; echo other-rc=$?; sleep 50 & c=$!; kill $c; echo child-rc=$?; sleep 100 & kill $!; echo job-rc=$?; /usr/bin/perl -e 'alarm 1; sleep 20'; echo alarm-rc=$?", own)
        assert "other-rc=1" in done.output and "child-rc=0" in done.output and "job-rc=0" in done.output and "alarm-rc=142" in done.output, done.output
        assert victim.poll() is None, "the other process is still running"
    finally:
        victim.kill()
        victim.wait()


def test_stop_and_the_time_limit_still_end_a_command_and_its_children(world: World) -> None:
    slow = run(world, "sleep 41.37 & sleep 41.37", timeout=1)
    assert slow.timed_out is True and slow.seconds < 10
    time.sleep(0.5)
    left = subprocess.run(["/bin/ps", "-axo", "command"], capture_output=True, text=True, check=False).stdout
    assert "sleep 41.37" not in left, "the command's own children are gone"


# ---- A8: a command stopped by the NETWORK rules is told as a fence refusal -------------------------------------------------------------------------------------

def test_a_refused_connect_is_marked_as_the_fences_so_the_model_is_told(world: World) -> None:
    with listening() as server:
        port = server.server_port
        command = f"/usr/bin/curl -s -o /dev/null -w '%{{http_code}}' --max-time 4 http://127.0.0.1:{port}/"
        off = run(world, command)
        assert off.fence_refused is True and server.hits == 0, off.output  # the switch is off: curl prints 000 and nothing else
        on = run(world, command, OwnMac(shell_local=True))
        assert on.fence_refused is False and on.output.strip() == "200", on.output
        mine = run(world, command, OwnMac(shell_local=True), ports=(port,))
        assert mine.fence_refused is True and server.hits == 1, "a Margin port, switch on"
    closed = run(world, f"/usr/bin/curl -s --max-time 4 http://127.0.0.1:{_free_port()}/", OwnMac(shell_local=True))
    assert closed.exit_code != 0 and closed.fence_refused is False, "a server that is simply not there is not the fence's doing"
    assert run(world, "/usr/bin/curl -s --max-time 4 http://127.0.0.1:1/ ; false", OwnMac(shell_local=True)).fence_refused is False
