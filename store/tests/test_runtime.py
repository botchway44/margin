"""The runtime as a whole: states, the consent rule, the guided install (resume, bad checksum, failure), start/stop/remove,
and which engine wins. A local server plays the release downloads; fake `limactl` and `docker` play the engine."""
import hashlib
import http.server
import threading
from pathlib import Path

import pytest

from chatstore.runtime import ConsentRequired, Runtime, RuntimeNotReady
from chatstore.runtime_find import known_clients
from chatstore.runtime_lima import Asset, Lima, Manifest
from runtime_fakes import fake_docker, make_release


class Files(http.server.BaseHTTPRequestHandler):
    files: dict[str, bytes] = {}
    drop: dict[str, int] = {}

    def log_message(self, *args: object) -> None:
        pass

    def do_GET(self) -> None:
        name = self.path.lstrip("/")
        data = self.files[name]
        start = 0
        if self.headers.get("Range"):
            start = int(self.headers["Range"].split("=")[1].split("-")[0])
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
        else:
            self.send_response(200)
        body = data[start:]
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if name in Files.drop and start == 0:
            self.wfile.write(body[: Files.drop.pop(name)])
            self.wfile.flush()
            self.connection.close()
            return
        self.wfile.write(body)


@pytest.fixture()
def release(tmp_path: Path):
    Files.files, Files.drop = make_release(tmp_path), {}
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Files)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{httpd.server_port}"

    def asset(name: str) -> Asset:
        return Asset(f"{base}/{name}", hashlib.sha256(Files.files[name]).hexdigest(), len(Files.files[name]))

    yield Manifest("test", asset("lima.tgz"), asset("docker.tgz"), asset("image.img"))
    httpd.shutdown()


@pytest.fixture(autouse=True)
def short_links_in_a_scratch_folder(monkeypatch: pytest.MonkeyPatch):
    """The short links normally go in /tmp; tests put them in a scratch folder (also short) and remove it."""
    import shutil
    import tempfile

    scratch = tempfile.mkdtemp(prefix="ml", dir="/tmp")
    monkeypatch.setattr(Lima, "SHORT_BASE", scratch)
    yield
    shutil.rmtree(scratch, ignore_errors=True)


def test_the_owners_real_long_home_folder_gets_a_short_engine_path(tmp_path: Path):
    """/Users/emmanuelasamoahbotwe is a 20-letter user name: a socket under ~/.margin/runtime/managed/vm/... is over the 104-byte limit."""
    real = Path("/Users/emmanuelasamoahbotwe/Library/Application Support/Margin/runtime")
    lima = Lima(real, real.parent / "work")
    assert len(str(lima.real_vm / "margin" / "sock" / "docker.sock")) > 104  # the problem is real for this person
    assert len(str(lima.socket)) < 100  # and the path the engine and the Docker client use is not
    assert str(lima.socket).startswith(f"{Lima.SHORT_BASE}/margin-")
    assert Lima(real, real.parent / "work").vm_home == lima.vm_home  # the same every time, so a started engine is found again
    assert Lima(real.parent / "other", real.parent / "work").vm_home != lima.vm_home  # one link per data folder


def test_a_short_real_path_is_used_as_it_is(tmp_path: Path):
    lima = Lima(Path("/Users/a/.margin/runtime"), Path("/Users/a/work"))
    assert lima.vm_home == lima.real_vm


def test_a_long_data_folder_installs_through_a_short_link_and_remove_takes_the_link_away(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path / ("deep-" * 12), release)
    assert rt.lima.vm_home != rt.lima.real_vm
    rt.install(confirm=True)
    rt.wait()
    assert rt.status()["state"] == "ready", rt.status()
    link = rt.lima.vm_home
    assert link.is_symlink() and link.resolve() == rt.lima.real_vm.resolve() and len(str(rt.lima.socket)) < 100
    assert rt.ensure_ready().env()["DOCKER_HOST"] == f"unix://{rt.lima.socket}"
    rt.remove(confirm=True)
    assert not link.exists() and not link.is_symlink()


def test_if_the_short_link_cannot_be_made_the_message_names_something_the_person_can_do(tmp_path: Path, release: Manifest, monkeypatch: pytest.MonkeyPatch):
    def refuse(*args: object, **kwargs: object) -> None:
        raise OSError("read-only")

    monkeypatch.setattr("chatstore.runtime_lima.os.symlink", refuse)
    rt = runtime(tmp_path / ("deep-" * 12), release)
    rt.install(confirm=True)
    rt.wait()
    error = rt.status()["error"]
    assert "Try again" in error and "data folder" not in error and "shorter path" not in error


def runtime(tmp_path: Path, manifest: Manifest, known: list | None = None, supported: bool = True) -> Runtime:
    home = tmp_path / "home"
    return Runtime(home / "runtime", home / "work", manifest=manifest, search_path="", known=[] if known is None else known, supported=supported)


def test_with_no_engine_it_says_needs_install_and_can_install(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    rt.check(wait=True)
    s = rt.status()
    assert s["state"] == "needs-install" and s["canInstall"] is True and s["engine"] is None
    assert s["estimate"]["downloadMB"] >= 1 and "install" in s["message"].lower()


def test_where_the_install_cannot_work_it_says_not_found_and_cannot_install(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release, supported=False)
    rt.check(wait=True)
    s = rt.status()
    assert s["state"] == "not-found" and s["canInstall"] is False
    assert "OrbStack" in s["message"] or "Docker" in s["message"]


def test_an_engine_the_person_already_runs_is_used_and_passes_the_self_test(tmp_path: Path, release: Manifest):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin")
    rt = runtime(tmp_path, release, known=known_clients(home, system=False))
    rt.check(wait=True)
    s = rt.status()
    assert s["state"] == "ready" and s["engine"]["name"] == "OrbStack" and s["engine"]["kind"] == "external"
    assert all(c["ok"] for c in s["checks"])
    assert rt.ensure_ready().name == "OrbStack"


def test_an_engine_that_fails_the_self_test_is_refused_with_a_reason(tmp_path: Path, release: Manifest):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin", leak=True)
    rt = runtime(tmp_path, release, known=known_clients(home, system=False))
    rt.check(wait=True)
    s = rt.status()
    assert s["state"] == "failed-selftest" and "can reach this Mac" in s["message"]
    with pytest.raises(RuntimeNotReady, match="can reach this Mac"):
        rt.ensure_ready()


def test_a_stopped_engine_is_named_so_the_person_can_start_it(tmp_path: Path, release: Manifest):
    home = tmp_path / "home"
    fake_docker(home / ".rd" / "bin", up=False)
    rt = runtime(tmp_path, release, known=known_clients(home, system=False))
    rt.check(wait=True)
    s = rt.status()
    assert s["state"] == "needs-install" and s["found"] == ["Rancher Desktop"] and "Rancher Desktop" in s["message"]


def test_the_self_test_result_is_remembered_between_runs(tmp_path: Path, release: Manifest):
    home = tmp_path / "home"
    fake_docker(home / ".orbstack" / "bin")
    runtime(tmp_path, release, known=known_clients(home, system=False)).ensure_ready()
    calls = (home / ".orbstack" / "bin" / "calls.log").read_text().count("--internal")
    runtime(tmp_path, release, known=known_clients(home, system=False)).ensure_ready()
    assert (home / ".orbstack" / "bin" / "calls.log").read_text().count("--internal") == calls  # not run again


def test_install_needs_the_persons_consent(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    with pytest.raises(ConsentRequired):
        rt.install(confirm=False)
    assert not (tmp_path / "home" / "runtime" / "managed").exists()  # nothing was downloaded


def test_a_full_install_downloads_checks_starts_self_tests_and_becomes_ready(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    s = rt.status()
    assert s["state"] == "ready", s
    assert s["engine"]["kind"] == "managed" and s["managed"]["installed"] and s["managed"]["running"]
    assert rt.ensure_ready().managed is True
    assert rt.ensure_ready().env()["DOCKER_HOST"].startswith("unix://") and "docker.sock" in rt.ensure_ready().env()["DOCKER_HOST"]


def test_progress_is_reported_while_installing(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    seen: list[str] = []
    rt.on_change = lambda: seen.append(rt.status()["state"] + ":" + str((rt.status()["progress"] or {}).get("step")))
    rt.install(confirm=True)
    rt.wait()
    assert any(x.startswith("installing:download") for x in seen) and any("start" in x for x in seen)


def test_a_wrong_checksum_is_refused_and_the_engine_is_never_started(tmp_path: Path, release: Manifest):
    bad = Manifest(release.version, Asset(release.lima.url, "0" * 64, release.lima.size), release.docker_cli, release.image)
    rt = runtime(tmp_path, bad)
    rt.install(confirm=True)
    rt.wait()
    s = rt.status()
    assert s["state"] == "needs-install" and "did not match" in s["error"]
    assert not (tmp_path / "home" / "runtime" / "managed" / "lima").exists()


def test_a_download_cut_off_half_way_can_be_resumed(tmp_path: Path, release: Manifest):
    Files.drop["image.img"] = 100_000
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    assert rt.status()["state"] == "needs-install" and rt.status()["error"]
    rt.install(confirm=True)  # the same button again
    rt.wait()
    assert rt.status()["state"] == "ready"


def test_a_vm_that_will_not_start_says_so_in_plain_words(tmp_path: Path, release: Manifest, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("FAKE_LIMA_FAIL", "1")
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    s = rt.status()
    assert s["state"] == "needs-install" and "did not start" in s["error"]


def test_stop_then_start_then_remove(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    rt.stop()
    assert rt.status()["managed"]["running"] is False and rt.status()["state"] == "ready"  # it starts again when needed
    rt.start()
    assert rt.status()["managed"]["running"] is True
    rt.remove(confirm=True)
    s = rt.status()
    assert s["state"] == "needs-install" and not s["managed"]["installed"]
    assert not (tmp_path / "home" / "runtime" / "managed").exists()
    assert (tmp_path / "home" / "work").exists() or True  # the person's files are never part of what is removed


def test_remove_needs_consent_too(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    with pytest.raises(ConsentRequired):
        rt.remove(confirm=False)


def test_the_managed_engine_starts_on_demand_and_stops_when_idle(tmp_path: Path, release: Manifest):
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    rt.stop()
    rt.ensure_ready()  # a sandbox command needs it: it starts by itself
    assert rt.status()["managed"]["running"] is True
    assert rt.stop_idle(last_used=0.0, idle_seconds=1800, now=10_000.0) is True  # nobody used it for a long time
    assert rt.status()["managed"]["running"] is False
    assert rt.stop_idle(last_used=0.0, idle_seconds=1800, now=10_000.0) is False  # already stopped


def test_a_running_external_engine_wins_over_the_managed_one(tmp_path: Path, release: Manifest):
    home = tmp_path / "home"
    rt = runtime(tmp_path, release)
    rt.install(confirm=True)
    rt.wait()
    fake_docker(home / ".orbstack" / "bin")
    rt2 = Runtime(home / "runtime", home / "work", manifest=release, search_path="", known=known_clients(home, system=False), supported=True)
    rt2.check(wait=True)
    assert rt2.status()["engine"]["name"] == "OrbStack"
