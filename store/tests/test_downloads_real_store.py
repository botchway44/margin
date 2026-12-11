"""The REAL store process downloads the chat model and the summary helper from a local Range server into a temp data folder (C-90 step 2, the real run).

A 20 MB fake chat model, a three-shard model, a 4 MB helper, served by fake_hf.py. The store is a separate process on a spare port (MARGIN_TEST=1 points its
catalog and download address at the local server); the test talks to it only over HTTP, as the first-run page will. Covers: chat then summary, pause and
resume mid-file, the store killed (SIGKILL) mid-shard and started again, wrong bytes never getting their final name, not enough room pausing a small volume,
the page token on every write, and run.sh finding the files at the end.
"""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from fake_hf import FakeHF, blob, sha, write_catalog
from test_run_sh_model_files import model_arg, run as run_sh

MIB = 1 << 20
SRC = Path(__file__).resolve().parents[1] / "src"
ORIGIN = "http://app.local"


def spare_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def row(ident: str, role: str, names: list[str], data: dict[str, bytes]) -> dict[str, object]:
    return {"id": ident, "label": ident, "role": role, "tier": "alt" if role == "chat" else "summary", "repo": "t/r", "license": "Apache-2.0", "context": 8192,
            "files": [{"name": n, "bytes": len(data[n]), "sha256": sha(data[n])} for n in names]}


class Real:
    """A server of fake model files plus a store process that can be killed and started again on the same data folder."""

    def __init__(self, tmp: Path) -> None:
        self.tmp = tmp.resolve()
        self.data = self.tmp / "data"
        self.data.mkdir()
        shard_names = [f"shardy-{n:05d}-of-00003.gguf" for n in (1, 2, 3)]
        files = {"chat20.gguf": blob(1, 20 * MIB), "helper.gguf": blob(2, 4 * MIB), **{n: blob(10 + i, 6 * MIB) for i, n in enumerate(shard_names)}}
        self.shards = shard_names
        self.hf = FakeHF(files, pace=0.006)
        write_catalog(self.tmp / "catalog.json", [row("chat20", "chat", ["chat20.gguf"], files), row("shardy", "chat", shard_names, files), row("helper", "summary", ["helper.gguf"], files)])
        self.port = spare_port()
        self.proc: subprocess.Popen[bytes] | None = None
        self.token = ""

    def start_store(self) -> None:
        env = {**os.environ, "HOME": str(self.tmp / "home"), "MARGIN_DATA_DIR": str(self.data), "MARGIN_TEST": "1", "MARGIN_CATALOG_FILE": str(self.tmp / "catalog.json"),
               "MARGIN_DOWNLOAD_BASE": self.hf.base, "PYTHONPATH": str(SRC), "PYTHONDONTWRITEBYTECODE": "1", "MARGIN_NO_NOTIFY": "1"}
        (self.tmp / "home").mkdir(exist_ok=True)
        log = (self.tmp / "store.out").open("ab")
        self.proc = subprocess.Popen([sys.executable, "-s", "-c", "from chatstore.server import main; main()", "--port", str(self.port), "--db", str(self.data / "chats.db"),
                                      "--allow-origin", ORIGIN, "--no-sandbox", "--no-schedule", "--traces-url", ""], env=env, stdout=log, stderr=log, cwd=self.tmp)
        for _ in range(100):
            try:
                self.token = self.call("GET", "/api/ui-token", None, {"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})[1]["token"]
                return
            except (urllib.error.URLError, OSError, KeyError):
                time.sleep(0.1)
        raise AssertionError("the store did not start:\n" + (self.tmp / "store.out").read_text()[-1500:])

    def kill_store(self) -> None:
        assert self.proc is not None
        self.proc.send_signal(signal.SIGKILL)  # no goodbye: what a crash or a power cut leaves behind
        self.proc.wait(10)
        self.proc = None

    def stop(self) -> None:
        if self.proc is not None:
            self.proc.terminate()  # by process id: this is the store this test started
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.hf.stop()

    def call(self, method: str, path: str, body: object | None, headers: dict[str, str] | None = None) -> tuple[int, dict]:
        data = None if body is None else json.dumps(body).encode()
        head = {"content-type": "application/json", **(headers or {})} if data is not None else dict(headers or {})
        try:
            with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data, head, method=method), timeout=10) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def post(self, action: str, body: object) -> tuple[int, dict]:
        return self.call("POST", f"/api/downloads/{action}", body, {"x-margin-ui": self.token})

    def status(self) -> dict:
        return self.call("GET", "/api/downloads/status", None)[1]

    def until(self, check: Callable[[dict], bool], seconds: float = 40) -> dict:
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            status = self.status()
            if check(status):
                return status
            time.sleep(0.02)
        raise AssertionError(f"timed out; last status {self.status()}")


@pytest.fixture
def real(tmp_path: Path) -> Iterator[Real]:
    r = Real(tmp_path)
    r.start_store()
    yield r
    r.stop()


def test_chat_then_summary_with_a_pause_in_the_middle_of_the_file(real: Real) -> None:
    assert real.post("start", {"id": "chat20", "summary": "helper"})[1]["state"] == "downloading"
    mid = real.until(lambda s: s["doneBytes"] > 6 * MIB)
    assert mid["state"] == "downloading" and mid["bytesPerSecond"] > 0 and mid["summary"]["state"] == "queued"
    paused = real.post("pause", {"role": "chat"})[1]
    assert paused["state"] == "paused"
    time.sleep(0.3)
    part = real.data / "models" / "chat20.gguf.part"
    kept = part.stat().st_size
    assert 6 * MIB <= kept < 20 * MIB and real.status()["state"] == "paused" and real.hf.asked_for("helper.gguf") == []
    real.post("resume", {"role": "chat"})
    done = real.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "done")
    assert (real.data / "models" / "chat20.gguf").read_bytes() == real.hf.files["chat20.gguf"]
    assert (real.data / "models-summary" / "helper.gguf").read_bytes() == real.hf.files["helper.gguf"]
    assert not list(real.data.rglob("*.part")) and done["doneBytes"] == 20 * MIB and done["summary"]["doneBytes"] == 4 * MIB
    assert max(real.hf.asked_for("chat20.gguf")) >= kept - MIB  # the second request was a Range request from where the part ended
    assert (real.data / "server.env").read_text() == "MODEL_FILE=chat20.gguf\nSUMMARY_FILE=helper.gguf\n"
    saved = json.loads((real.data / "firstrun.json").read_text())
    assert saved["state"] == "done" and saved["chat"]["file"] == "chat20.gguf"
    log = (real.data / "logs" / "downloads.log").read_text()
    assert "item.start" in log and "item.done" in log and str(real.tmp) not in log and str(Path.home()) not in log
    args, err, store_args = run_sh(real.tmp, (real.data / "server.env").read_text())
    assert model_arg(args) == str(real.data / "models" / "chat20.gguf"), err  # run.sh finds the model the store downloaded...
    assert str(real.data / "models-summary" / "helper.gguf") in store_args.splitlines()  # ...and hands the helper to the store


def test_the_store_killed_in_the_middle_of_a_shard_carries_on_after_a_restart(real: Real) -> None:
    real.post("start", {"id": "shardy", "summary": "helper"})
    part = real.data / "models" / "shardy-00002-of-00003.gguf.part"
    end = time.monotonic() + 30
    while not (part.exists() and part.stat().st_size >= 2 * MIB) and time.monotonic() < end:
        time.sleep(0.02)
    real.kill_store()
    kept = part.stat().st_size
    assert (real.data / "models" / real.shards[0]).exists() and 2 * MIB <= kept < 6 * MIB
    assert (real.data / "firstrun.json").exists() and json.loads((real.data / "firstrun.json").read_text())["state"] == "downloading"  # readable after the crash
    real.hf.requests.clear()
    real.start_store()
    back = real.status()
    assert back["state"] == "paused" and back["doneBytes"] >= 6 * MIB + 2 * MIB and back["summary"]["state"] == "queued"
    real.post("resume", {})
    real.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "done")
    asked = real.hf.requests
    assert real.shards[0] not in [n for n, _ in asked]  # the finished shard is not fetched again
    assert asked[0][0] == real.shards[1] and asked[0][1] >= kept - 1 and asked[0][1] > 0
    for name in real.shards:
        assert (real.data / "models" / name).read_bytes() == real.hf.files[name]
    assert (real.data / "server.env").read_text().splitlines()[0] == f"MODEL_FILE={real.shards[0]}"


def test_wrong_bytes_are_thrown_away_and_never_get_the_final_name(real: Real) -> None:
    real.hf.corrupt.add("chat20.gguf")
    real.post("start", {"id": "chat20", "summary": "helper"})
    failed = real.until(lambda s: s["state"] == "failed")
    assert "did not match" in failed["message"] and failed["summary"]["state"] == "queued"
    assert not (real.data / "models" / "chat20.gguf").exists() and not list((real.data / "models").glob("*.part"))
    assert not (real.data / "server.env").exists() and real.hf.asked_for("helper.gguf") == []
    real.hf.corrupt.clear()
    assert real.post("start", {"id": "chat20", "summary": "helper"})[0] == 200
    real.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "done")


def test_a_failing_summary_leaves_the_chat_model_done_and_run_sh_still_starts_it(real: Real) -> None:
    real.hf.corrupt.add("helper.gguf")
    real.post("start", {"id": "chat20", "summary": "helper"})
    done = real.until(lambda s: s["state"] == "done" and s["summary"]["state"] == "failed")
    assert (real.data / "server.env").read_text() == "MODEL_FILE=chat20.gguf\n" and not (real.data / "models-summary" / "helper.gguf").exists()
    assert done["summary"]["message"]
    args, _, store_args = run_sh(real.tmp, (real.data / "server.env").read_text())
    assert model_arg(args) == str(real.data / "models" / "chat20.gguf") and "models-summary" not in store_args


def test_every_write_is_refused_without_the_page_token(real: Real) -> None:
    for action in ("start", "pause", "resume", "cancel", "skip", "use-file"):
        assert real.call("POST", f"/api/downloads/{action}", {"id": "chat20"}, {})[0] == 403, action
        assert real.call("POST", f"/api/downloads/{action}", {"id": "chat20"}, {"x-margin-ui": real.token, "x-margin-access": "read"})[0] == 403, action
    assert real.hf.requests == [] and real.status()["state"] == "idle"


def small_volume(tmp: Path) -> Iterator[Path]:
    image = tmp / "small.dmg"
    mount = tmp / "volume"
    mount.mkdir()
    made = subprocess.run(["hdiutil", "create", "-size", "40m", "-fs", "HFS+", "-volname", "MarginSmall", str(image)], capture_output=True, text=True, check=False)
    if made.returncode != 0:
        pytest.skip("cannot make a small disk image here: " + made.stderr[:100])
    attached = subprocess.run(["hdiutil", "attach", str(image), "-mountpoint", str(mount), "-nobrowse"], capture_output=True, text=True, check=False)
    if attached.returncode != 0:
        pytest.skip("cannot mount a small disk image here: " + attached.stderr[:100])
    try:
        yield mount
    finally:
        subprocess.run(["hdiutil", "detach", str(mount), "-force"], capture_output=True, check=False)


def test_a_small_disk_pauses_before_anything_is_downloaded(tmp_path: Path) -> None:
    for volume in small_volume(tmp_path):
        r = Real(volume)
        try:
            r.start_store()
            started = r.post("start", {"id": "chat20", "summary": "helper"})[1]
            paused = r.until(lambda s: s["state"] == "paused")
            assert "space" in paused["message"].lower() and started["state"] in ("paused", "downloading")
            assert r.hf.requests == [] and not list(r.data.rglob("*.part")) and not (r.data / "server.env").exists()
            assert r.post("pause", {})[0] == 409  # already paused: nothing to pause
            assert r.post("resume", {})[1]["state"] == "paused"  # still no room, so it pauses again, with the same plain words
        finally:
            r.stop()
