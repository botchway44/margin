"""Tests for downloads.py: resumable, checksummed file download."""

from __future__ import annotations

import hashlib
import io
import http.server
import threading
import urllib.request
from collections.abc import Iterator
from http.client import HTTPMessage
from pathlib import Path

import pytest

from chatstore import downloads
from chatstore.downloads import DownloadError, LowDisk, Paused, check_url, fetch

# 3 MiB deterministic payload
PAYLOAD = bytes((i * 7) % 251 for i in range(3 * 1024 * 1024))
PAYLOAD_SHA = hashlib.sha256(PAYLOAD).hexdigest()
CHUNK = 64 * 1024


class _Server(http.server.HTTPServer):
    """HTTP server that remembers the Range header and request count."""

    last_range: str | None = None
    requests: int = 0


class _Handler(http.server.BaseHTTPRequestHandler):
    """Serves PAYLOAD with Range support. Mode controls behaviour."""

    mode = "normal"  # normal | ignore-range | drop | wrong
    last_range: str | None = None

    def log_message(self, format: str, *args: object) -> None:
        pass  # suppress output

    def do_GET(self) -> None:
        if isinstance(self.server, _Server):
            self.server.last_range = self.headers.get("Range")
            self.server.requests += 1
        if self.mode == "redirect-evil":
            self.send_response(302)
            self.send_header("Location", "http://evil.example.com/model.bin")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.mode == "oversize":  # no Content-Length: more bytes than the catalog says, then the connection closes
            self.send_response(200)
            self.end_headers()
            self.wfile.write(PAYLOAD + bytes(2 * 1024 * 1024))
            return
        if self.mode == "416":
            self.send_response(416)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.mode == "short":
            self.send_response(200)
            self.send_header("Content-Length", "1024")
            self.end_headers()
            self.wfile.write(PAYLOAD[:1024])
            return
        if self.mode == "drop":
            self.send_response(200)
            self.send_header("Content-Length", str(len(PAYLOAD)))
            self.end_headers()
            self.wfile.write(PAYLOAD[: 1 << 20])
            self.wfile.flush()
            self.wfile.close()
            return

        body = PAYLOAD if self.mode != "wrong" else bytes((i + 1) % 251 for i in range(len(PAYLOAD)))

        range_header = self.headers.get("Range")
        if range_header and self.mode == "normal":
            # Parse "bytes=N-"
            start = int(range_header.split("=")[1].rstrip("-"))
            chunk = body[start:]
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{len(body) - 1}/{len(body)}")
            self.send_header("Content-Length", str(len(chunk)))
            self.end_headers()
            self.wfile.write(chunk)
        else:
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)


@pytest.fixture()
def server() -> Iterator[_Server]:
    """Start a tiny HTTP server on 127.0.0.1:0 in a daemon thread."""
    srv = _Server(("127.0.0.1", 0), _Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def test_full_download(server: _Server, tmp_path: Path) -> None:
    """Full download returns dest, content equals payload, no .part left."""
    dest = tmp_path / "model.bin"
    url = f"http://127.0.0.1:{server.server_port}/model.bin"
    result = fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
    assert result == dest
    assert dest.read_bytes() == PAYLOAD
    assert not dest.with_name(dest.name + ".part").exists()


def test_resume_with_range(server: _Server, tmp_path: Path) -> None:
    """Resume: put first 1 MiB in dest.part, normal mode, result equals payload, server saw Range starting at 1048576."""
    dest = tmp_path / "model.bin"
    part = dest.with_name(dest.name + ".part")
    part.write_bytes(PAYLOAD[: 1 << 20])
    url = f"http://127.0.0.1:{server.server_port}/model.bin"
    result = fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
    assert result == dest
    assert dest.read_bytes() == PAYLOAD
    assert server.last_range == "bytes=1048576-"


def test_ignore_range_restarts(server: _Server, tmp_path: Path) -> None:
    """ignore-range with existing part still ends with exact payload (restart from 0)."""
    _Handler.mode = "ignore-range"
    try:
        dest = tmp_path / "model.bin"
        part = dest.with_name(dest.name + ".part")
        part.write_bytes(PAYLOAD[: 1 << 20])
        url = f"http://127.0.0.1:{server.server_port}/model.bin"
        result = fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert result == dest
        assert dest.read_bytes() == PAYLOAD
    finally:
        _Handler.mode = "normal"


def test_connection_drop_keeps_part(server: _Server, tmp_path: Path) -> None:
    """Connection drop raises DownloadError and keeps .part."""
    _Handler.mode = "drop"
    try:
        dest = tmp_path / "model.bin"
        url = f"http://127.0.0.1:{server.server_port}/model.bin"
        with pytest.raises(DownloadError, match="incomplete|connection dropped"):
            fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        part = dest.with_name(dest.name + ".part")
        assert part.exists()
        assert part.stat().st_size > 0
    finally:
        _Handler.mode = "normal"


def test_wrong_checksum_deletes_part(server: _Server, tmp_path: Path) -> None:
    """Wrong checksum deletes .part and raises DownloadError."""
    _Handler.mode = "wrong"
    try:
        dest = tmp_path / "model.bin"
        url = f"http://127.0.0.1:{server.server_port}/model.bin"
        with pytest.raises(DownloadError, match="did not match"):
            fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert not dest.exists()
        assert not dest.with_name(dest.name + ".part").exists()
    finally:
        _Handler.mode = "normal"


def test_stop_event_raises_paused(server: _Server, tmp_path: Path) -> None:
    """Stop event set during download raises Paused and keeps .part."""
    dest = tmp_path / "model.bin"
    url = f"http://127.0.0.1:{server.server_port}/model.bin"
    stop = threading.Event()
    stop.set()  # set before download starts
    with pytest.raises(Paused):
        fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, stop=stop, chunk=CHUNK)
    part = dest.with_name(dest.name + ".part")
    assert part.exists()


def _url(server: _Server) -> str:
    return f"http://127.0.0.1:{server.server_port}/model.bin"


def test_disk_space_checked_before_reading(server: _Server, tmp_path: Path) -> None:
    """Too little free space raises before any byte is read; the request body is never consumed."""
    dest = tmp_path / "model.bin"
    part = dest.with_name(dest.name + ".part")
    part.write_bytes(PAYLOAD[:4096])
    with pytest.raises(DownloadError, match="free space"):
        fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, free_bytes=lambda: 0, chunk=CHUNK)
    assert not dest.exists()
    assert part.stat().st_size == 4096


def test_disk_space_checked_mid_download(
    server: _Server, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Running out of space mid-download raises LowDisk, keeps the .part, and resumes when space is freed."""
    monkeypatch.setattr(downloads, "DISK_CHECK_INTERVAL", 1 << 20)
    calls: list[int] = []

    def free() -> int:
        calls.append(1)
        return 10 * len(PAYLOAD) if len(calls) == 1 else 0

    dest = tmp_path / "model.bin"
    part = dest.with_name(dest.name + ".part")
    with pytest.raises(LowDisk, match="almost out of space"):
        fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, free_bytes=free, headroom=0, chunk=CHUNK)
    assert len(calls) == 2
    assert part.exists()
    assert 0 < part.stat().st_size < len(PAYLOAD)

    # Resume with plenty of free space
    result = fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, free_bytes=lambda: 1 << 40, headroom=0, chunk=CHUNK)
    assert result == dest
    assert dest.read_bytes() == PAYLOAD
    assert not part.exists()


def test_first_disk_check_raises_download_error(server: _Server, tmp_path: Path) -> None:
    """The pre-read disk check raises DownloadError (not LowDisk) and writes no .part."""
    dest = tmp_path / "model.bin"
    part = dest.with_name(dest.name + ".part")
    with pytest.raises(DownloadError, match="free space"):
        fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, free_bytes=lambda: 0, headroom=0, chunk=CHUNK)
    assert not part.exists()


def test_enough_free_space_succeeds(server: _Server, tmp_path: Path) -> None:
    """Plenty of free space lets the download finish."""
    dest = tmp_path / "model.bin"
    fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, free_bytes=lambda: 1 << 40, chunk=CHUNK)
    assert dest.read_bytes() == PAYLOAD


def test_ignore_range_never_glues(server: _Server, tmp_path: Path) -> None:
    """A 200 reply to a Range request restarts from 0: a bogus part is not kept in the result."""
    _Handler.mode = "ignore-range"
    try:
        dest = tmp_path / "model.bin"
        dest.with_name(dest.name + ".part").write_bytes(b"\x00" * (1 << 20))
        fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert dest.read_bytes() == PAYLOAD
        assert server.last_range == "bytes=1048576-"
    finally:
        _Handler.mode = "normal"


def test_416_deletes_part(server: _Server, tmp_path: Path) -> None:
    """A 416 reply deletes the part and raises a plain-words error."""
    _Handler.mode = "416"
    try:
        dest = tmp_path / "model.bin"
        part = dest.with_name(dest.name + ".part")
        part.write_bytes(PAYLOAD[:4096])
        with pytest.raises(DownloadError, match="try again") as ei:
            fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert "416" not in str(ei.value)
        assert not part.exists()
    finally:
        _Handler.mode = "normal"


def test_size_mismatch_incomplete_keeps_part(server: _Server, tmp_path: Path) -> None:
    """A body shorter than expected raises 'incomplete' and keeps the part."""
    _Handler.mode = "short"
    try:
        dest = tmp_path / "model.bin"
        with pytest.raises(DownloadError, match="incomplete"):
            fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert dest.with_name(dest.name + ".part").exists()
        assert not dest.exists()
    finally:
        _Handler.mode = "normal"


def test_complete_dest_makes_no_request(server: _Server, tmp_path: Path) -> None:
    """A correct dest already in place returns without contacting the server."""
    dest = tmp_path / "model.bin"
    dest.write_bytes(PAYLOAD)
    assert fetch(_url(server), dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK) == dest
    assert server.requests == 0


def test_fresh_download_sends_no_range(server: _Server, tmp_path: Path) -> None:
    """With no part on disk, no Range header is sent."""
    fetch(_url(server), tmp_path / "model.bin", len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
    assert server.last_range is None


def test_check_url_refuses_lookalike_host() -> None:
    """http://localhost.evil.com is not localhost."""
    with pytest.raises(DownloadError):
        check_url("http://localhost.evil.com/x")
    with pytest.raises(DownloadError):
        check_url("ftp://example.com/x")


def test_check_url_allows_https() -> None:
    """check_url allows https://."""
    check_url("https://example.com/file.bin")


def test_check_url_allows_localhost() -> None:
    """check_url allows http://localhost and http://127.0.0.1."""
    check_url("http://localhost:8080/file.bin")
    check_url("http://127.0.0.1:8080/file.bin")


def test_check_url_refuses_http() -> None:
    """check_url refuses http:// to non-localhost."""
    with pytest.raises(DownloadError, match="Only secure"):
        check_url("http://example.com/file.bin")

def test_full_part_is_verified_without_a_request(server: _Server, tmp_path: Path) -> None:
    """A saved .part already exactly the expected size is verified and finished: no Range request, no 416 delete."""
    dest = tmp_path / "model.bin"
    dest.with_name(dest.name + ".part").write_bytes(PAYLOAD)
    url = f"http://127.0.0.1:{server.server_port}/model.bin"
    assert fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK) == dest
    assert dest.read_bytes() == PAYLOAD
    assert not dest.with_name(dest.name + ".part").exists()
    assert server.requests == 0


def test_full_part_with_wrong_content_starts_over(server: _Server, tmp_path: Path) -> None:
    """A full-size .part that fails the checksum is thrown away and the file is fetched again from the start."""
    dest = tmp_path / "model.bin"
    dest.with_name(dest.name + ".part").write_bytes(bytes(len(PAYLOAD)))
    url = f"http://127.0.0.1:{server.server_port}/model.bin"
    assert fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK) == dest
    assert dest.read_bytes() == PAYLOAD
    assert server.last_range is None


def test_redirect_from_https_to_http_is_refused() -> None:
    """A redirect that downgrades https to http (even to localhost) is refused in plain words."""
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("https://huggingface.co/a")
    with pytest.raises(DownloadError, match="secure"):
        handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), "http://127.0.0.1:9/a")


def test_redirect_to_other_host_scheme_is_refused() -> None:
    """A redirect to a scheme or host check_url does not allow is refused."""
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("http://127.0.0.1:1/a")
    with pytest.raises(DownloadError):
        handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), "http://evil.example.com/a")


def test_redirect_to_https_is_followed() -> None:
    """A redirect from https to another https URL is followed."""
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("https://huggingface.co/a")
    nxt = handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), "https://cdn-lfs.huggingface.co/a")
    assert nxt is not None and nxt.full_url == "https://cdn-lfs.huggingface.co/a"


def test_redirect_to_a_bad_host_stops_a_real_download(server: _Server, tmp_path: Path) -> None:
    """End to end: the server redirects to http://evil.example.com; fetch fails with a plain message and writes nothing."""
    _Handler.mode = "redirect-evil"
    try:
        dest = tmp_path / "model.bin"
        url = f"http://127.0.0.1:{server.server_port}/model.bin"
        with pytest.raises(DownloadError, match="secure"):
            fetch(url, dest, len(PAYLOAD), PAYLOAD_SHA, chunk=CHUNK)
        assert not dest.exists()
    finally:
        _Handler.mode = "normal"


@pytest.mark.parametrize("host", ["huggingface.co", "cdn-lfs.huggingface.co", "cdn-lfs-us-1.huggingface.co", "cas-bridge.xethub.hf.co", "us.aws.cdn.hf.co", "hf.co"])
def test_redirects_to_huggingface_hosts_are_followed(host: str) -> None:
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("https://huggingface.co/a")
    nxt = handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), f"https://{host}/signed?x=1")
    assert nxt is not None and nxt.full_url == f"https://{host}/signed?x=1"


@pytest.mark.parametrize("target", ["https://evil.example.com/a", "https://huggingface.co.evil.com/a", "https://evilhf.co/a", "https://nothuggingface.co/a",
                                    "https://hf.co.evil.com/a", "https://user@evil.example.com/a", "https://169.254.169.254/latest", "https://example.com/a"])
def test_redirects_to_other_https_hosts_are_refused(target: str) -> None:
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("https://huggingface.co/a")
    with pytest.raises(DownloadError):
        handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), target)


def test_a_test_server_on_localhost_may_redirect_to_localhost_only() -> None:
    handler = downloads.SafeRedirect()
    req = urllib.request.Request("http://127.0.0.1:1/a")
    assert handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), "http://127.0.0.1:2/a") is not None
    with pytest.raises(DownloadError):
        handler.redirect_request(req, io.BytesIO(b""), 302, "Found", HTTPMessage(), "https://example.com/a")


def test_a_body_longer_than_the_expected_size_is_cut_off_and_discarded(server: _Server, tmp_path: Path) -> None:
    """No Content-Length and more bytes than the catalog says: stop at the expected size, keep nothing."""
    _Handler.mode = "oversize"
    try:
        dest = tmp_path / "model.bin"
        part = dest.with_name(dest.name + ".part")
        seen: list[int] = []
        with pytest.raises(DownloadError, match="larger"):
            fetch(f"http://127.0.0.1:{server.server_port}/model.bin", dest, len(PAYLOAD), PAYLOAD_SHA, progress=lambda done, total: seen.append(done), chunk=CHUNK)
        assert not dest.exists() and not part.exists()
        assert max(seen) <= len(PAYLOAD)  # never wrote past the expected size
    finally:
        _Handler.mode = "normal"
