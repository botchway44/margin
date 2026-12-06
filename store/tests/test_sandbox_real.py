"""The sandbox against REAL containers: it tries to escape, and must fail. Skipped when Docker is not running.

Uses its own container and network names (lsbtest*), never the ones the app uses, and removes them at the end.
"""
import subprocess
from pathlib import Path

import pytest

from chatstore.sandbox import Sandbox

PREFIX = "lsbtest"
docker_up = subprocess.run(["docker", "info"], capture_output=True).returncode == 0 if __import__("shutil").which("docker") else False
pytestmark = pytest.mark.skipif(not docker_up, reason="Docker (OrbStack) is not running")


@pytest.fixture(scope="module")
def sb(tmp_path_factory):
    box = Sandbox(tmp_path_factory.mktemp("sandbox"), prefix=PREFIX)
    yield box
    for name in (PREFIX, f"{PREFIX}-proxy"):
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
    subprocess.run(["docker", "network", "rm", f"{PREFIX}-net"], capture_output=True)


def py(sb: Sandbox, code: str, timeout: int = 60) -> dict:
    return sb.run("python3 - <<'PY'\n" + code + "\nPY", timeout=timeout)


def test_it_comes_up_on_an_internal_network_with_the_limits_set(sb: Sandbox):
    sb.ensure_up()
    internal = subprocess.run(["docker", "network", "inspect", "--format", "{{.Internal}}", f"{PREFIX}-net"], capture_output=True, text=True).stdout.strip()
    assert internal == "true"
    info = subprocess.run(["docker", "inspect", "--format", "{{.HostConfig.Memory}} {{.HostConfig.PidsLimit}} {{.HostConfig.NanoCpus}} {{.HostConfig.Privileged}} {{json .HostConfig.CapAdd}}", PREFIX], capture_output=True, text=True).stdout.strip()
    memory, pids, cpus, privileged, caps = info.split(" ", 4)
    assert int(memory) == 2 * 1024**3 and pids == "512" and int(cpus) == 2 * 10**9 and privileged == "false"
    assert "SYS_ADMIN" not in caps and "NET_ADMIN" not in caps
    assert sb.status()["sandbox"] == "running" and sb.status()["proxy"] == "running"


def test_it_runs_python_and_reports_the_exit_code(sb: Sandbox):
    ok = sb.run("python3 -c 'print(6*7)'")
    assert ok["exitCode"] == 0 and ok["output"].strip() == "42"
    bad = sb.run("python3 -c 'raise SystemExit(3)'")
    assert bad["exitCode"] == 3
    assert "No such file" in sb.run("cat /nope")["output"]


def test_it_cannot_reach_the_mac_or_the_internet_directly(sb: Sandbox):
    out = py(sb, """
import socket
def t(h, p):
    try:
        socket.create_connection((h, p), timeout=3).close(); return "CONNECTED"
    except Exception as e:
        return "no"
for h, p in (("0.250.250.254", 8124), ("0.250.250.254", 8123), ("host.docker.internal", 8124), ("192.168.215.1", 8124), ("pypi.org", 443), ("1.1.1.1", 443), ("8.8.8.8", 53)):
    print(h, p, t(h, p))
""")["output"]
    assert "CONNECTED" not in out, out  # not the Mac's special address, not its names, and not even the internet


def test_pip_install_works_through_the_proxy(sb: Sandbox):
    result = sb.run("pip install --quiet --root-user-action=ignore rich==13.7.1 && python3 -c 'import rich; print(rich.__file__.split(chr(47))[-2])'", timeout=240)
    assert result["exitCode"] == 0 and "rich" in result["output"], result["output"]


def test_the_proxy_refuses_the_mac_by_name_by_number_and_by_a_trick(sb: Sandbox):
    sb.set_mode("allowlist")
    sb.run("true")
    out = py(sb, """
import urllib.request, urllib.error
def get(url):
    try:
        r = urllib.request.urlopen(url, timeout=8)
        return "OPENED %s" % r.status
    except urllib.error.HTTPError as e:
        return "REFUSED %s %s" % (e.code, e.read(80).decode(errors="replace").strip().replace(chr(10), " "))
    except Exception as e:
        return "ERROR %s" % type(e).__name__
for url in ("http://0.250.250.254:8124/health", "http://host.docker.internal:8124/api/conversations",
            "https://0.250.250.254/", "http://pypi.org:8124/", "http://example.com/", "http://127.0.0.1:8124/health"):
    print(url, "->", get(url))
""")["output"]
    sb.set_mode("open")
    sb.run("true")
    assert "OPENED" not in out, out
    assert out.count("REFUSED 403") >= 4, out  # in allowlist mode every one of these is refused, example.com too


def test_the_proxy_logged_what_it_refused(sb: Sandbox):
    # (switching the mode starts a new proxy with a fresh log, so make a refusal and then read it)
    py(sb, "import urllib.request\ntry:\n    urllib.request.urlopen('http://0.250.250.254:8124/health', timeout=6)\nexcept Exception:\n    pass")
    assert any("DENY" in line for line in sb.denied()), sb.denied()


def test_a_runaway_command_is_stopped_at_the_time_limit(sb: Sandbox):
    r = sb.run("sleep 60", timeout=3)
    assert r["timedOut"] is True and r["seconds"] < 12


def test_a_memory_hog_is_killed_not_left_to_eat_the_machine(sb: Sandbox):
    r = py(sb, "x = bytearray(4 * 1024**3)\nprint('allocated')", timeout=60)
    assert "allocated" not in r["output"] and r["exitCode"] != 0


def test_a_process_flood_is_contained(sb: Sandbox):
    r = sb.run("python3 - <<'PY'\nimport subprocess\nn = 0\nps = []\nfor i in range(1500):\n    try:\n        ps.append(subprocess.Popen(['sleep', '20'])); n += 1\n    except Exception:\n        break\nprint('started', n)\nfor p in ps: p.kill()\nPY", timeout=60)
    started = int(r["output"].split("started")[1].split()[0])
    assert started < 600  # the limit is 512 processes


def test_only_the_shared_folder_is_the_macs_and_it_persists(sb: Sandbox):
    sb.run("echo from-the-sandbox > /work/out.txt")
    assert (sb.work / "out.txt").read_text().strip() == "from-the-sandbox"
    listing = sb.run("ls / ; echo ---; ls /Users /Volumes /private 2>&1 | head -3")["output"]
    assert "Users" not in listing.split("---")[0]  # the Mac's home folder is not there
    assert sb.run("ls /root/.ssh /home 2>&1 | head -3")["exitCode"] in (0, 1, 2)


def test_it_cannot_use_the_docker_socket_or_gain_privileges(sb: Sandbox):
    out = sb.run("ls /var/run/docker.sock /run/docker.sock 2>&1; python3 -c \"import os; print('uid', os.getuid())\"; cat /proc/self/status | grep -E 'NoNewPrivs|CapEff'")["output"]
    assert "No such file" in out and "NoNewPrivs:\t1" in out
    assert "CapEff:\t0000000000000000" not in out  # root has only the few capabilities apt needs
    capeff = int(out.split("CapEff:")[1].split()[0], 16)
    assert capeff & (1 << 21) == 0 and capeff & (1 << 12) == 0  # no SYS_ADMIN, no NET_ADMIN


def test_open_mode_is_the_default_and_reaches_public_sites_but_still_never_the_mac(sb: Sandbox):
    assert sb.mode() == "open"
    sb.set_mode("open")
    sb.run("true")  # starts the proxy again with the new mode
    out = py(sb, """
import urllib.request, urllib.error
def get(url):
    try:
        return "OPENED %s" % urllib.request.urlopen(url, timeout=10).status
    except urllib.error.HTTPError as e:
        return "REFUSED %s" % e.code
    except Exception as e:
        return "ERROR %s" % type(e).__name__
print("public", get("http://example.com/"))
print("mac", get("http://0.250.250.254:8124/health"))
print("name", get("http://host.docker.internal:8124/health"))
""", timeout=90)["output"]
    assert "public OPENED 200" in out and "mac REFUSED 403" in out and "name REFUSED 403" in out, out


def test_reset_gives_a_fresh_machine_and_keeps_the_shared_folder(sb: Sandbox):
    sb.run("echo gone > /root/inside-only.txt")
    sb.reset()
    assert sb.run("cat /root/inside-only.txt 2>&1")["output"].startswith("cat:")
    assert (sb.work / "out.txt").exists()


def test_a_background_job_returns_at_once_and_is_checked_later_by_reading_its_files(sb: Sandbox):
    import time

    sb.reset()
    started = sb.run("for i in 1 2 3; do echo step $i; sleep 2; done; echo finished-ok", timeout=60, background=True)
    assert started["background"] is True and started["job"] >= 1
    first = sb.check(started["job"])
    assert first["status"] == "running" and first["exitCode"] is None
    for _ in range(30):
        time.sleep(1)
        last = sb.check(started["job"])
        if last["status"] != "running":
            break
    assert last["status"] == "finished" and last["exitCode"] == 0 and "finished-ok" in last["output"]


def test_a_noisy_run_returns_a_short_cut_but_keeps_everything_in_the_log(sb: Sandbox):
    r = sb.run("python3 -c \"[print('line', i) for i in range(30000)]\"")
    assert r["exitCode"] == 0 and len(r["output"]) < 21_000 and "left out" in r["output"]
    saved = (sb.work / ".runs" / f"{r['job']:03d}.log").read_text()
    assert "line 29999" in saved and "line 0" in saved and r["totalChars"] == len(saved)
