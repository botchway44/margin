"""The download step of the guided install: it resumes, it checks the SHA-256, and a wrong file is never kept."""
import hashlib
import http.server
import threading
from pathlib import Path

import pytest

from chatstore.runtime_download import DownloadError, download

PAYLOAD = bytes(range(256)) * 4000  # about 1 MB


class Handler(http.server.BaseHTTPRequestHandler):
    payload = PAYLOAD
    ranges_seen: list[str] = []
    honour_range = True
    drop_after: int | None = None

    def log_message(self, *args: object) -> None:
        pass

    def do_GET(self) -> None:
        start = 0
        rng = self.headers.get("Range")
        if rng:
            Handler.ranges_seen.append(rng)
        if rng and Handler.honour_range:
            start = int(rng.split("=")[1].split("-")[0])
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{len(self.payload) - 1}/{len(self.payload)}")
        else:
            self.send_response(200)
        body = self.payload[start:]
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if Handler.drop_after is not None and start == 0:
            self.wfile.write(body[: Handler.drop_after])
            self.wfile.flush()
            self.connection.close()  # the line dies half way
            return
        self.wfile.write(body)


@pytest.fixture()
def server():
    Handler.ranges_seen, Handler.honour_range, Handler.drop_after, Handler.payload = [], True, None, PAYLOAD
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_port}/file"
    httpd.shutdown()


SHA = hashlib.sha256(PAYLOAD).hexdigest()


def test_a_good_download_is_kept_and_reports_progress(server: str, tmp_path: Path):
    seen: list[tuple[int, int]] = []
    dest = tmp_path / "file"
    download(server, dest, SHA, on_progress=lambda done, total: seen.append((done, total)))
    assert dest.read_bytes() == PAYLOAD and not (tmp_path / "file.part").exists()
    assert seen[-1] == (len(PAYLOAD), len(PAYLOAD)) and seen == sorted(seen)


def test_a_download_that_died_half_way_resumes_where_it_stopped(server: str, tmp_path: Path):
    dest = tmp_path / "file"
    Handler.drop_after = 300_000
    with pytest.raises(DownloadError):
        download(server, dest, SHA)
    assert 0 < (tmp_path / "file.part").stat().st_size < len(PAYLOAD)
    Handler.drop_after = None
    download(server, dest, SHA)
    assert dest.read_bytes() == PAYLOAD
    assert Handler.ranges_seen and Handler.ranges_seen[-1].startswith("bytes=") and Handler.ranges_seen[-1] != "bytes=0-"


def test_a_server_that_ignores_resume_gets_a_fresh_start_not_a_corrupt_file(server: str, tmp_path: Path):
    (tmp_path / "file.part").write_bytes(b"junk" * 1000)
    Handler.honour_range = False
    download(server, tmp_path / "file", SHA)
    assert (tmp_path / "file").read_bytes() == PAYLOAD


def test_a_wrong_checksum_is_refused_and_nothing_is_kept(server: str, tmp_path: Path):
    with pytest.raises(DownloadError, match="did not match"):
        download(server, tmp_path / "file", "0" * 64)
    assert not (tmp_path / "file").exists() and not (tmp_path / "file.part").exists()


def test_a_file_already_there_with_the_right_checksum_is_not_downloaded_again(server: str, tmp_path: Path):
    (tmp_path / "file").write_bytes(PAYLOAD)
    download(server + "-missing-but-never-asked", tmp_path / "file", SHA)  # would fail if it asked the server


def test_a_file_already_there_with_the_wrong_checksum_is_replaced(server: str, tmp_path: Path):
    (tmp_path / "file").write_bytes(b"old")
    download(server, tmp_path / "file", SHA)
    assert (tmp_path / "file").read_bytes() == PAYLOAD


def test_only_https_or_local_addresses_are_downloaded(tmp_path: Path):
    with pytest.raises(DownloadError, match="https"):
        download("http://example.com/x", tmp_path / "x", SHA)
    with pytest.raises(DownloadError, match="https"):
        download("file:///etc/passwd", tmp_path / "x", SHA)
