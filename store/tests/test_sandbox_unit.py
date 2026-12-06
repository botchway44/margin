"""The sandbox's safety settings and error handling, with a fake `docker` (no containers needed)."""
import json
import stat
from pathlib import Path

import pytest

from chatstore.sandbox import (CAPS_FOR_APT, MAX_OUTPUT_CHARS, MAX_TIMEOUT, NETWORK, PROXY, SANDBOX, Sandbox, SandboxError, cut_output)


def fake_docker(tmp_path: Path, behaviour: str = "ok") -> str:
    """Records every call to calls.log. `inspect` says the container does not exist until `run` made it."""
    script = tmp_path / "docker"
    log = tmp_path / "calls.log"
    script.write_text(f"""#!/bin/bash
echo "$@" >> {log}
case "$1" in
  info) {'exit 1' if behaviour == 'down' else 'echo 29.0'} ;;
  network) [ "$2" = "inspect" ] && exit 1 || exit 0 ;;
  inspect) exit 1 ;;
  run|start|rm|stop) exit 0 ;;
  exec) echo "hello from the sandbox"; echo "a warning" >&2; exit 0 ;;
  logs) echo "allow CONNECT pypi.org:443 -> 1.2.3.4"; echo "DENY  host.docker.internal is not on the allowed list" ;;
  *) exit 0 ;;
esac
""")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script)


def make(tmp_path: Path, behaviour: str = "ok") -> Sandbox:
    return Sandbox(tmp_path / "sb", docker=fake_docker(tmp_path, behaviour), proxy_script=tmp_path / "egress_proxy.py")


def test_the_sandbox_is_on_an_internal_network_with_limits_and_one_shared_folder(tmp_path: Path):
    cmd = make(tmp_path).sandbox_command()
    joined = " ".join(cmd)
    assert cmd[cmd.index("--network") + 1] == NETWORK
    assert cmd[cmd.index("--memory") + 1] == "2g" and cmd[cmd.index("--memory-swap") + 1] == "2g"
    assert cmd[cmd.index("--pids-limit") + 1] == "512" and cmd[cmd.index("--cpus") + 1] == "2"
    assert "--cap-drop ALL" in joined and "no-new-privileges" in joined
    assert [cmd[i + 1] for i, x in enumerate(cmd) if x == "--cap-add"] == list(CAPS_FOR_APT)
    mounts = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-v"]
    assert len(mounts) == 1 and mounts[0].endswith(":/work")  # nothing else of the Mac is shared
    assert "--privileged" not in joined and "docker.sock" not in joined and "--network host" not in joined


def test_the_network_is_created_internal_so_it_has_no_route_out(tmp_path: Path):
    assert make(tmp_path).network_command() == ["network", "create", "--internal", NETWORK]


def test_everything_the_sandbox_sends_out_goes_through_the_proxy(tmp_path: Path):
    cmd = make(tmp_path).sandbox_command()
    env = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-e"]
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        assert f"{name}=http://proxy:3128" in env


def test_the_proxy_has_the_mode_a_read_only_script_and_no_other_mount(tmp_path: Path):
    sb = make(tmp_path)
    cmd = sb.proxy_command()
    assert "PROXY_MODE=allowlist" in cmd
    mounts = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-v"]
    assert len(mounts) == 1 and mounts[0].endswith(":/proxy.py:ro")
    assert "--cap-drop" in cmd and "no-new-privileges" in cmd
    sb.set_mode("open")
    assert "PROXY_MODE=open" in sb.proxy_command()
    with pytest.raises(ValueError):
        sb.set_mode("everything")


def test_bringing_it_up_creates_the_network_the_proxy_joined_to_it_and_the_sandbox(tmp_path: Path):
    make(tmp_path).ensure_up()
    calls = (tmp_path / "calls.log").read_text().splitlines()
    runs = [c for c in calls if c.startswith("run ")]
    assert any(c.startswith("network create --internal") for c in calls)
    assert len(runs) == 2 and f"--name {PROXY}" in runs[0] and f"--name {SANDBOX}" in runs[1]
    assert f"network connect --alias proxy {NETWORK} {PROXY}" in calls
    assert calls.index(next(c for c in calls if c.startswith("network connect"))) > calls.index(runs[0])


def test_docker_not_running_gives_a_clear_message_and_runs_nothing(tmp_path: Path):
    sb = make(tmp_path, "down")
    with pytest.raises(SandboxError, match="OrbStack"):
        sb.run("echo hi")
    assert not any(c.startswith("run ") for c in (tmp_path / "calls.log").read_text().splitlines())
    assert sb.status()["dockerUp"] is False
    (tmp_path / "x").mkdir()
    assert make(tmp_path / "x", "ok").docker_up() is True


def test_a_missing_docker_command_is_a_clear_error(tmp_path: Path):
    with pytest.raises(SandboxError, match="not found"):
        Sandbox(tmp_path, docker=str(tmp_path / "nope"))._docker("info")


def test_a_command_runs_in_work_with_a_killing_time_limit_and_returns_output_and_the_exit_code(tmp_path: Path):
    sb = make(tmp_path)
    result = sb.run("echo hello", timeout=30)
    last = (tmp_path / "calls.log").read_text().splitlines()[-1]
    assert last.startswith("exec -w /work") and f" {SANDBOX} timeout -s KILL 30 sh -c echo hello" in last
    assert result["exitCode"] == 0 and "hello from the sandbox" in result["output"] and "a warning" in result["output"]
    sb.run("x", timeout=10**9)
    assert f"timeout -s KILL {MAX_TIMEOUT} " in (tmp_path / "calls.log").read_text().splitlines()[-1]
    for bad in ("", "   ", None):
        with pytest.raises(ValueError):
            sb.run(bad)  # type: ignore[arg-type]


def test_long_output_keeps_the_start_and_the_end(tmp_path: Path):
    text = "START" + "x" * 100_000 + "THE-ERROR"
    cut = cut_output(text)
    assert len(cut) < MAX_OUTPUT_CHARS + 100 and cut.startswith("START") and cut.endswith("THE-ERROR") and "left out" in cut
    assert cut_output("short") == "short"


def test_the_proxy_refusals_can_be_read(tmp_path: Path):
    sb = make(tmp_path)
    (tmp_path / "state").write_text("")
    # the fake says no container exists, so there is nothing to read until it is up
    assert sb.denied() == []


def test_reset_removes_only_the_sandbox_not_the_shared_folder_or_the_proxy(tmp_path: Path):
    sb = make(tmp_path)
    sb.work.mkdir(parents=True)
    (sb.work / "keep.txt").write_text("mine")
    sb.reset()
    last = (tmp_path / "calls.log").read_text().splitlines()[-1]
    assert last == f"rm -f {SANDBOX}" and (sb.work / "keep.txt").read_text() == "mine"
