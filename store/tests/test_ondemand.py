import json
import stat
import sys
import threading
import time
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.ondemand import OnDemandServer, summary_server_args
from chatstore.server import make_server
from chatstore.summarize import SummaryUnavailable

FAKE = '''#!{python}
import sys, json
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[sys.argv.index("--port") + 1])
class H(BaseHTTPRequestHandler):
    def _send(self, body):
        data = json.dumps(body).encode()
        self.send_response(200); self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self): self._send({{"status": "ok"}})
    def do_POST(self):
        self.rfile.read(int(self.headers["content-length"]))
        self._send({{"model": "fake.gguf", "usage": {{"prompt_tokens": 7}}, "choices": [{{"message": {{"content": "Fake summary."}}, "finish_reason": "stop"}}]}})
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
'''


@pytest.fixture
def fake(tmp_path: Path):
    script = tmp_path / "fake-llama-server"
    script.write_text(FAKE.format(python=sys.executable))
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    model = tmp_path / "model.gguf"
    model.write_bytes(b"x")
    return str(script), str(model)


def wait_until(condition, seconds=5.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.05)
    return False


def test_it_starts_on_first_use_and_unloads_when_idle(fake):
    server = OnDemandServer(*fake, idle_seconds=0.5, extra_args=())
    try:
        assert not server.running  # nothing is loaded until it is needed
        with server.use() as url:
            assert server.running
            with urllib.request.urlopen(f"{url}/health") as r:
                assert r.status == 200
        assert wait_until(lambda: not server.running)  # unloaded after the idle time
    finally:
        server.close()


def test_the_next_use_loads_it_again(fake):
    server = OnDemandServer(*fake, idle_seconds=0.3, extra_args=())
    try:
        with server.use():
            pass
        assert wait_until(lambda: not server.running)
        with server.use():
            assert server.running
        assert server.starts == 2
    finally:
        server.close()


def test_overlapping_uses_share_one_process_and_it_stays_until_the_last_one_finishes(fake):
    server = OnDemandServer(*fake, idle_seconds=0.3, extra_args=())
    inside, release = threading.Event(), threading.Event()
    failures: list[BaseException] = []

    def long_user():
        try:
            with server.use():
                inside.set()
                release.wait(60)
        except BaseException as error:  # a start that failed must show WHY, not only that the wait ran out
            failures.append(error)
            inside.set()

    thread = threading.Thread(target=long_user)
    try:
        thread.start()
        assert inside.wait(120), "the first start took more than 120 s"  # a new executable script is scanned by macOS on its first run: slow on a busy CI machine; the server itself waits up to 180 s
        assert not failures, f"the first user could not start the server: {failures[0]!r}"
        with server.use():  # a second request while the first is still running
            pass
        time.sleep(0.8)  # longer than the idle time: still running, the first user is not done
        assert server.running and server.starts == 1
        release.set()
        thread.join()
        assert wait_until(lambda: not server.running)
    finally:
        release.set()
        server.close()


def test_problems_starting_are_reported_not_hidden(fake, tmp_path: Path):
    binary, model = fake
    with pytest.raises(SummaryUnavailable, match="not found"):
        with OnDemandServer(binary, str(tmp_path / "missing.gguf")).use():
            pass
    with pytest.raises(SummaryUnavailable, match="could not start"):
        with OnDemandServer(str(tmp_path / "no-such-binary"), model).use():
            pass
    quitter = tmp_path / "quits"
    quitter.write_text("#!/bin/sh\nexit 1\n")
    quitter.chmod(quitter.stat().st_mode | stat.S_IEXEC)
    with pytest.raises(SummaryUnavailable, match="exited"):
        with OnDemandServer(str(quitter), model, extra_args=()).use():
            pass
    slow = tmp_path / "never-ready"
    slow.write_text("#!/bin/sh\nsleep 30\n")
    slow.chmod(slow.stat().st_mode | stat.S_IEXEC)
    server = OnDemandServer(str(slow), model, start_timeout=1, extra_args=())
    with pytest.raises(SummaryUnavailable, match="did not load"):
        with server.use():
            pass
    assert not server.running  # a model that never became ready is not left running


def test_close_stops_it_immediately(fake):
    server = OnDemandServer(*fake, idle_seconds=60, extra_args=())
    with server.use():
        pass
    assert server.running  # waiting out its 60 s idle time
    server.close()
    assert not server.running


def test_the_summary_endpoint_loads_the_model_for_the_request_and_unloads_it_after(fake):
    server_model = OnDemandServer(*fake, idle_seconds=0.4, extra_args=())
    store_server = make_server(Store(":memory:"), summary_server=server_model)
    threading.Thread(target=store_server.serve_forever, daemon=True).start()
    try:
        request = urllib.request.Request(
            f"http://127.0.0.1:{store_server.server_port}/api/summarize",
            json.dumps({"messages": [{"role": "user", "content": "hi"}], "prompt": "Summarize."}).encode(),
            {"content-type": "application/json"},
        )
        assert not server_model.running
        with urllib.request.urlopen(request) as r:
            assert json.load(r)["summary"] == "Fake summary."
        assert wait_until(lambda: not server_model.running)
    finally:
        store_server.shutdown()
        server_model.close()


HELPER = '''
import sys, os, time
sys.path.insert(0, {src!r})
from pathlib import Path
from chatstore.ondemand import OnDemandServer, exit_on_signals
od = OnDemandServer({binary!r}, {model!r}, idle_seconds=999, pid_path=Path({pid!r}))
{signals}
try:
    with od.use():
        print(od._process.pid, flush=True)
        {after}
finally:
    od.close()
'''


def alive(pid: int) -> bool:
    import subprocess
    return subprocess.run(["ps", "-p", str(pid)], capture_output=True).returncode == 0


def run_helper(tmp_path: Path, fake, signals: str, after: str):
    import subprocess
    src = str(Path(__file__).resolve().parents[1] / "src")
    code = HELPER.format(src=src, binary=fake[0], model=fake[1], pid=str(tmp_path / "pid"), signals=signals, after=after)
    proc = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, text=True)
    assert proc.stdout is not None
    return proc, int(proc.stdout.readline())


def test_sigterm_stops_the_summary_model_too(tmp_path: Path, fake):
    import os, signal as sig
    proc, child = run_helper(tmp_path, fake, "exit_on_signals()", "time.sleep(60)")
    assert alive(child)
    os.kill(proc.pid, sig.SIGTERM)
    proc.wait(timeout=20)
    for _ in range(30):
        if not alive(child):
            break
        time.sleep(0.2)
    assert not alive(child), "the summary model was left running after the store was told to stop"
    assert not (tmp_path / "pid").exists()


def test_without_the_handler_sigterm_leaves_it_behind_which_is_what_used_to_happen(tmp_path: Path, fake):
    import os, signal as sig
    proc, child = run_helper(tmp_path, fake, "", "time.sleep(60)")
    try:
        os.kill(proc.pid, sig.SIGTERM)
        proc.wait(timeout=20)
        time.sleep(0.5)
        assert alive(child)  # the control: this is the leak
    finally:
        os.kill(child, sig.SIGKILL)


def test_a_model_left_behind_by_a_killed_store_is_stopped_when_the_next_store_starts(tmp_path: Path, fake):
    import os, signal as sig
    proc, child = run_helper(tmp_path, fake, "", "time.sleep(60)")
    os.kill(proc.pid, sig.SIGKILL)  # a crash: nothing runs, the child is orphaned
    proc.wait(timeout=20)
    time.sleep(0.5)
    assert alive(child) and (tmp_path / "pid").read_text().strip() == str(child)
    OnDemandServer(fake[0], fake[1], pid_path=tmp_path / "pid")  # the next store starting
    for _ in range(30):
        if not alive(child):
            break
        time.sleep(0.2)
    assert not alive(child)
    assert not (tmp_path / "pid").exists()


def test_the_sweep_never_touches_a_process_that_is_not_an_orphan_or_not_the_server(tmp_path: Path, fake):
    import subprocess
    from chatstore.ondemand import sweep_orphan
    sleeper = subprocess.Popen(["sleep", "30"])  # alive, but its parent (this test) is not init, and it is not the server
    try:
        (tmp_path / "pid").write_text(str(sleeper.pid))
        assert sweep_orphan(tmp_path / "pid", fake[0]) is None
        assert alive(sleeper.pid)
        (tmp_path / "pid").write_text("not a number")
        assert sweep_orphan(tmp_path / "pid", fake[0]) is None
        assert sweep_orphan(tmp_path / "missing", fake[0]) is None
    finally:
        sleeper.kill()


def test_summary_model_stays_on_the_gpu_by_default_and_the_layers_are_an_option():
    def layers(env):
        args = summary_server_args(env)
        return args[args.index("-ngl") + 1]

    # Measured (docs/plans/gpu-offload.md): a 3.2k-token page summary takes 14 s on the GPU and 150 s on the CPU.
    assert layers({}) == "99"
    assert layers({"MARGIN_SUMMARY_GPU_LAYERS": "0"}) == "0"
    assert layers({"MARGIN_SUMMARY_GPU_LAYERS": "nonsense"}) == "99"  # a bad value never breaks summaries
    assert layers({"MARGIN_SUMMARY_GPU_LAYERS": "-3"}) == "99"
    assert summary_server_args({})[:4] == ("-c", "32768", "-np", "1")
