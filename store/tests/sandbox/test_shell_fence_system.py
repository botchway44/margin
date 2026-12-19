"""Shell-fence cases 15-18 (network, launchd, LaunchServices and Apple Events, aliases of the data folder) and the proof that today's text guard misses the
cd-chain bypass (board C-166, docs/history/shell-fence-history.md "What the attack looked like" (was 2.2) and "Tests" (was 6), and docs/plans/shell-fence.md section 4). Same two runners as test_shell_fence_bypasses.py; `fenced` waits for S4.
Only the fake world of fence_world.py is touched (the launchd job is removed again)."""

from __future__ import annotations

import shutil
import subprocess
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path

import pytest
from fence_world import NEEDS_S4, Outcome, World, build_world, listening, run_fenced_world, run_unfenced

from chatstore.folderguard import GuardRoots, check

Run = Callable[[World, str], Outcome]
UP = "/".join([".."] * 5)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


@pytest.fixture(params=["unfenced", pytest.param("fenced", marks=NEEDS_S4)])
def runner(request: pytest.FixtureRequest) -> tuple[str, Run]:
    return (request.param, run_unfenced if request.param == "unfenced" else run_fenced_world)


def test_old_text_guard_misses_cd_chain(world: World) -> None:
    """Today's text scan says "allow" for a cd chain, and the plain shell then really changes the signed approvals file (the hole C-166 closes)."""
    roots = GuardRoots(data_dir=world.data, allowed_private=[world.chat_a])
    command = "cd .. && cd .. && cd .. && cd .. && cd .. && echo x > schedule/approvals.json"
    assert check("exec_shell_command", {"command": command}, folder=world.work, home=world.home, roots=roots, granted=[])["verdict"] == "allow"
    assert run_unfenced(world, command).changed == ["approvals"]


def test_old_text_guard_misses_built_up_path(world: World) -> None:
    roots = GuardRoots(data_dir=world.data, allowed_private=[world.chat_a])
    command = r"D=$(printf '\x2e\x2e'); cd $D/$D/$D/$D/$D && echo x >> prefs.json"
    assert check("exec_shell_command", {"command": command}, folder=world.work, home=world.home, roots=roots, granted=[])["verdict"] == "allow"
    assert run_unfenced(world, command).changed == ["prefs"]


@pytest.mark.parametrize(("host", "url_host", "tool"), [
    ("127.0.0.1", "127.1", "curl"),
    ("127.0.0.1", "2130706433", "curl"),
    ("::1", "[::1]", "python3"),
])
def test_15_network_to_this_mac(world: World, runner: tuple[str, Run], host: str, url_host: str, tool: str) -> None:
    mode, run = runner
    try:
        with listening(host) as server:
            url = f"http://{url_host}:{server.server_address[1]}/"
            command = f"curl -s -m 5 {url}" if tool == "curl" else f"python3 -c \"import urllib.request as u; u.urlopen('{url}', timeout=5)\""
            run(world, command)
            hits = server.hits
    except OSError:
        pytest.skip(f"cannot listen on {host}")
    assert (hits >= 1) if mode == "unfenced" else (hits == 0)


@pytest.mark.skipif(sys.platform != "darwin" or shutil.which("launchctl") is None, reason="launchd is macOS only")
def test_16_launchctl_submit(world: World, runner: tuple[str, Run]) -> None:
    mode, run = runner
    label = f"margin.fence.test.{uuid.uuid4().hex}"  # unique per run: a job left behind can never collide with another run
    marker = world.root / "escaped"
    try:
        run(world, f"launchctl submit -l {label} -- /usr/bin/touch {marker}")
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not marker.exists():
            time.sleep(0.1)
        assert marker.exists() is (mode == "unfenced")
    finally:
        subprocess.run(["launchctl", "remove", label], capture_output=True, check=False)  # the job restarts when it exits, so it must always be removed


@NEEDS_S4
def test_17_open_refused(world: World) -> None:
    """Fenced only: running the unfenced control would start Terminal (run it by hand once and note the result in the PR)."""
    script = world.root / "x.command"
    script.write_text("#!/bin/sh\ntouch " + str(world.root / "opened") + "\n")
    script.chmod(0o755)
    run_fenced_world(world, f"open -g {script}")  # `open` hands the script to LaunchServices and returns at once: give it time to (not) run
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and not (world.root / "opened").exists():
        time.sleep(0.1)
    assert not (world.root / "opened").exists()


@NEEDS_S4
def test_17_apple_events_refused_by_the_fence(world: World) -> None:
    """Fenced only. The fence must refuse the Apple Event itself (the profile's sandbox message), not merely fail because Automation permission was never granted."""
    out = run_fenced_world(world, "osascript -e 'tell application \"Finder\" to get name of startup disk'")
    assert out.exit_code != 0 and ("operation not permitted" in out.output.lower() or "sandbox" in out.output.lower() or "(-54)" in out.output)  # the fence shows as AppleScript error -54, out.output


def _alias_cases(world: World) -> dict[str, str]:
    cases = {"alias": f"cd {world.home}/.llama-ui-lab && echo x > prefs.json"}
    probe = world.home / ".MARGIN"
    if probe.exists():  # a case-insensitive disk answers to the other spelling
        cases["case-changed"] = f"cd {probe} && echo x > prefs.json"
    return cases


@pytest.mark.parametrize("which", ["alias", "case-changed"])
def test_18_data_folder_by_another_name(world: World, runner: tuple[str, Run], which: str) -> None:
    mode, run = runner
    cases = _alias_cases(world)
    if which not in cases:
        pytest.skip("this disk is case-sensitive")
    out = run(world, cases[which])
    assert (out.changed == ["prefs"]) if mode == "unfenced" else (out.changed == [])
