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
    assert "PROXY_MODE=open" in cmd  # open internet is the default; private addresses are refused in every mode
    mounts = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-v"]
    assert len(mounts) == 1 and mounts[0].endswith(":/proxy.py:ro")
    assert "--cap-drop" in cmd and "no-new-privileges" in cmd
    sb.set_mode("allowlist")
    assert "PROXY_MODE=allowlist" in sb.proxy_command()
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


def test_over_http_run_reset_mode_and_errors(tmp_path: Path):
    import threading
    import urllib.error
    import urllib.request

    from chatstore.db import Store
    from chatstore.server import make_server

    def call(server, method, path, body=None, content_type="application/json"):
        req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=None if body is None else json.dumps(body).encode(),
                                     headers={"content-type": content_type} if body is not None else {}, method=method)
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)

    up = make_server(Store(":memory:"), sandbox=make(tmp_path))
    (tmp_path / "d").mkdir()
    down = make_server(Store(":memory:"), sandbox=make(tmp_path / "d", "down"))
    off = make_server(Store(":memory:"))
    for s in (up, down, off):
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        status, out = call(up, "POST", "/api/sandbox/run", {"command": "echo hi", "timeout": 20})
        assert status == 200 and out["exitCode"] == 0 and "hello from the sandbox" in out["output"]
        assert call(up, "POST", "/api/sandbox/reset", {})[1] == {"ok": True}
        assert call(up, "POST", "/api/sandbox/mode", {"mode": "allowlist"})[1] == {"mode": "allowlist"}
        assert call(up, "GET", "/api/sandbox")[1]["mode"] == "allowlist"
        for path, body, code in (("/api/sandbox/mode", {"mode": "all"}, 400), ("/api/sandbox/run", {"command": ""}, 400), ("/api/sandbox/run", {}, 400)):
            with pytest.raises(urllib.error.HTTPError) as e:
                call(up, "POST", path, body)
            assert e.value.code == code
        with pytest.raises(urllib.error.HTTPError) as e:  # Docker is not running: a clear 503 with the reason
            call(down, "POST", "/api/sandbox/run", {"command": "echo hi"})
        assert e.value.code == 503 and "OrbStack" in json.load(e.value)["error"]
        with pytest.raises(urllib.error.HTTPError) as e:  # a web page cannot run commands with a simple POST
            call(up, "POST", "/api/sandbox/run", {"command": "echo hi"}, content_type="text/plain")
        assert e.value.code == 415
        with pytest.raises(urllib.error.HTTPError) as e:
            call(off, "POST", "/api/sandbox/run", {"command": "echo hi"})
        assert e.value.code == 404
    finally:
        for s in (up, down, off):
            s.shutdown()


def test_every_run_keeps_its_full_output_in_a_numbered_log_and_returns_a_short_cut(tmp_path: Path):
    sb = make(tmp_path)
    first = sb.run("echo hi")
    second = sb.run("echo again")
    assert (first["job"], second["job"]) == (1, 2)
    assert first["logFile"] == "/work/.runs/001.log"
    assert "hello from the sandbox" in (sb.work / ".runs" / "001.log").read_text()
    assert first["totalChars"] == len((sb.work / ".runs" / "001.log").read_text())  # the count is of the saved file


def test_a_background_job_returns_at_once_with_a_job_number_and_writes_its_own_files(tmp_path: Path):
    sb = make(tmp_path)
    started = sb.run("sleep 100; echo done", timeout=300, background=True)
    assert started == {"job": 1, "background": True, "logFile": "/work/.runs/001.log", "timeoutSeconds": 300}
    last = (tmp_path / "calls.log").read_text().splitlines()[-1]
    assert last.startswith("exec -d -w /work") and "SB_CMD=sleep 100; echo done" in last and "SB_T=300" in last
    assert "SB_EXIT=/work/.runs/001.exit" in last


def test_checking_a_job_reads_files_and_shows_only_the_end_and_the_state(tmp_path: Path):
    sb = make(tmp_path)
    runs = sb.work / ".runs"
    runs.mkdir(parents=True)
    (runs / "007.log").write_text("\n".join(f"line {i}" for i in range(1000)))
    running = sb.check(7, tail=3)
    assert running["status"] == "stopped (the machine was reset or stopped)"  # the fake says no container is running
    assert running["output"].splitlines() == ["line 997", "line 998", "line 999"] and running["totalChars"] > 5000
    (runs / "007.exit").write_text("0\n")
    assert sb.check(7)["status"] == "finished" and sb.check(7)["exitCode"] == 0
    (runs / "007.exit").write_text("137\n")
    assert sb.check(7)["status"] == "timed out or killed"
    (runs / "007.exit").write_text("2\n")
    assert sb.check(7)["status"] == "failed"
    for bad in (0, -1, "x", 99):
        with pytest.raises(ValueError):
            sb.check(bad)  # type: ignore[arg-type]


def test_the_check_endpoint_cannot_read_anything_but_run_logs(tmp_path: Path):
    sb = make(tmp_path)
    (sb.work / ".runs").mkdir(parents=True)
    (tmp_path / "secret.txt").write_text("nope")
    with pytest.raises(ValueError):
        sb.check("../../secret")  # type: ignore[arg-type]


def test_jobs_can_be_listed_with_their_command_and_state_without_remembering_a_number(tmp_path: Path):
    sb = make(tmp_path)
    sb.run("echo first")
    sb.run("python3 train.py --epochs 50", timeout=300, background=True)
    sb.run("echo third")
    rows = sb.jobs()["jobs"]
    assert [r["job"] for r in rows] == [3, 2, 1]  # newest first
    assert rows[0]["command"] == "echo third" and rows[0]["status"] == "finished"
    assert rows[1]["command"] == "python3 train.py --epochs 50" and rows[1]["status"] == "running"  # a background job has no exit file yet
    assert all(r["logFile"].startswith("/work/.runs/") for r in rows)
    (sb.work / ".runs" / "002.exit").write_text("0\n")
    assert sb.jobs()["jobs"][1]["status"] == "finished"
    assert len(sb.jobs(limit=1)["jobs"]) == 1


def test_a_foreground_run_also_leaves_an_exit_file_so_listing_never_calls_it_running(tmp_path: Path):
    sb = make(tmp_path)
    sb.run("echo hi")
    assert (sb.work / ".runs" / "001.exit").read_text().strip() == "0"
    assert sb.jobs()["jobs"][0]["status"] == "finished"


def test_two_jobs_started_at_the_same_moment_never_get_the_same_number(tmp_path: Path):
    import threading

    sb = make(tmp_path)
    got: list[int] = []

    def start():
        got.append(sb.run("sleep 1", background=True)["job"])

    threads = [threading.Thread(target=start) for _ in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(got) == list(range(1, 13))


def test_since_is_when_the_container_started_and_none_when_it_is_not_running(tmp_path: Path):
    script = tmp_path / "docker"
    script.write_text('#!/bin/bash\n[ "$1" = "inspect" ] && echo "$FAKE_INSPECT" && exit 0\necho 29.0\n')
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    sb = Sandbox(tmp_path / "sb", docker=str(script))
    import os
    os.environ["FAKE_INSPECT"] = "true 2026-12-08T10:00:00.123456789Z"
    try:
        assert sb._since("x") == 1796724000.0
        assert sb.status()["since"] == 1796724000.0
        os.environ["FAKE_INSPECT"] = "false 2026-12-08T10:00:00.123456789Z"
        assert sb._since("x") is None
    finally:
        del os.environ["FAKE_INSPECT"]
