"""Resumable, checksummed file download (docs/plans/zero-setup-first-run.md section 3, C-90).

Downloads a file from a URL to a destination path, with:
  - URL safety check (https only, or http to localhost/127.0.0.1 for testing);
  - resume from a `.part` file via HTTP Range requests;
  - SHA-256 checksum verification;
  - disk-space checking before writing;
  - progress callback;
  - cooperative stop via a threading.Event.

Only stdlib: urllib, hashlib, os, threading.
"""

from __future__ import annotations

import hashlib
import http.client
import os
import threading
import urllib.error
import urllib.request
from urllib.parse import urlparse
from collections.abc import Callable
from pathlib import Path
from typing import IO

CHUNK = 1 << 20  # 1 MiB read chunks
HEADROOM = 1 << 30  # 1 GiB minimum free space after download
DISK_CHECK_INTERVAL = 256 << 20  # check disk every 256 MiB written


class DownloadError(Exception):
    """A download failed. The message is plain words for the person."""


class Paused(Exception):
    """The stop event was set; the .part file is kept for the next attempt."""

    def __init__(self, part: Path) -> None:
        super().__init__(f"Download paused; partial file kept at {part}")
        self.part = part


class LowDisk(Paused):
    """Disk space ran low mid-download; the .part file is kept for the next attempt."""

    def __init__(self, part: Path) -> None:
        super().__init__(part)
        # Override the message with plain-words explanation
        self.args = (
            "Margin paused the download because this computer is almost out of space. "
            "Free some space and it will carry on where it stopped.",
        )


def check_url(url: str) -> None:
    """Allow https://, http://127.0.0.1, http://localhost. Raise DownloadError otherwise."""
    parsed = urlparse(url)
    if parsed.scheme == "https" and parsed.hostname:
        return
    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        return
    raise DownloadError("Only secure (https) downloads are allowed.")


# The only hosts a redirect may lead to (https only): Hugging Face and its content hosts (cdn-lfs*.huggingface.co, cas-bridge.xethub.hf.co, us.aws.cdn.hf.co).
_HF_DOMAINS = ("huggingface.co", "hf.co")


def _is_hugging_face(host: str | None) -> bool:
    """True for huggingface.co, hf.co and any real subdomain of them (not a look-alike such as evilhf.co or hf.co.evil.com)."""
    name = (host or "").lower().rstrip(".")
    return any(name == d or name.endswith("." + d) for d in _HF_DOMAINS)


def check_redirect(origin: str, target: str) -> None:
    """A redirect may go to an https Hugging Face host. A test server on localhost may redirect to localhost. Anything else is refused."""
    parsed, source = urlparse(target), urlparse(origin)
    if parsed.scheme == "https" and parsed.username is None and _is_hugging_face(parsed.hostname):
        return
    if source.scheme == "http" and source.hostname in ("127.0.0.1", "localhost") and parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        return
    raise DownloadError("The download tried to go to a place Margin does not trust (only secure Hugging Face links are followed), so it was stopped.")


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    """Follow redirects only to https Hugging Face hosts (check_redirect), and never from https down to http."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: IO[bytes],
        code: int,
        msg: str,
        headers: http.client.HTTPMessage,
        newurl: str,
    ) -> urllib.request.Request | None:
        """Refuse a downgrade or a disallowed target; otherwise the normal redirect."""
        if urlparse(req.full_url).scheme == "https" and urlparse(newurl).scheme != "https":
            raise DownloadError("The download tried to switch to an insecure connection, so it was stopped.")
        check_redirect(req.full_url, newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(SafeRedirect)


def _sha256_file(path: Path) -> str:
    """Return the hex SHA-256 of a file, read in chunks."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(CHUNK):
            h.update(block)
    return h.hexdigest()


def fetch(
    url: str,
    dest: Path,
    expected_bytes: int,
    expected_sha256: str,
    progress: Callable[[int, int], None] | None = None,
    stop: threading.Event | None = None,
    free_bytes: Callable[[], int] | None = None,
    headroom: int = HEADROOM,
    chunk: int = CHUNK,
) -> Path:
    """Download *url* to *dest*, verifying size and SHA-256. Returns *dest* on success.

    Raises DownloadError on any failure (message is plain words).
    Raises Paused when *stop* is set (the .part file is kept).
    """
    check_url(url)
    part = dest.with_name(dest.name + ".part")
    dest.parent.mkdir(parents=True, exist_ok=True)

    # Already downloaded and verified?
    if dest.exists() and dest.stat().st_size == expected_bytes:
        if _sha256_file(dest) == expected_sha256:
            return dest

    # Determine resume point
    start = 0
    if part.exists():
        size = part.stat().st_size
        if size > expected_bytes:
            part.unlink()
        elif size == expected_bytes:
            # everything is already here (the last run stopped before the check): verify, never ask for a Range past the end
            if _sha256_file(part) == expected_sha256:
                os.replace(part, dest)
                return dest
            part.unlink()
        else:
            start = size

    # Build request
    headers: dict[str, str] = {}
    if start > 0:
        headers["Range"] = f"bytes={start}-"

    req = urllib.request.Request(url, headers=headers)

    try:
        resp = _OPENER.open(req)
    except urllib.error.HTTPError as exc:
        if exc.code == 416:
            part.unlink(missing_ok=True)
            raise DownloadError("The saved part of the download was not usable. Please try again.") from exc
        raise DownloadError("The download could not start. Check your internet connection and try again.") from exc
    except (urllib.error.URLError, OSError) as exc:
        raise DownloadError("The download could not start. Check your internet connection and try again.") from exc

    # If server ignored Range and sent full body (200 instead of 206), restart from 0
    if start > 0 and resp.status == 200:
        part.unlink(missing_ok=True)
        start = 0

    written = start
    last_disk_check = written

    def check_space(mid_download: bool = False) -> None:
        """Raise DownloadError (first check) or LowDisk (mid-download) if disk is low."""
        if free_bytes is not None and free_bytes() < (expected_bytes - written) + headroom:
            resp.close()
            if mid_download:
                raise LowDisk(part)
            raise DownloadError("There is not enough free space on this computer to finish the download.")

    check_space()

    try:
        with open(part, "ab" if start > 0 else "wb") as f:
            while True:
                if stop and stop.is_set():
                    raise Paused(part)

                # Disk space check
                if (written - last_disk_check) >= DISK_CHECK_INTERVAL:
                    check_space(mid_download=True)
                    last_disk_check = written

                try:
                    data = resp.read(chunk)
                except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
                    raise DownloadError(
                        "The connection dropped. The download will carry on where it stopped when you try again."
                    ) from exc

                if not data:
                    break

                if written + len(data) > expected_bytes:  # more than the catalog says (a server with no Content-Length): never write past it
                    resp.close()
                    f.close()
                    part.unlink(missing_ok=True)
                    raise DownloadError("The file is larger than expected, so it was not kept. Please try again.")
                f.write(data)
                written += len(data)

                if progress:
                    progress(written, expected_bytes)
    except Paused:
        resp.close()
        raise
    except DownloadError:
        resp.close()
        raise
    finally:
        resp.close()

    # Size check
    if written != expected_bytes:
        raise DownloadError("The download is incomplete, probably because the connection dropped. Try again to carry on where it stopped.")

    # SHA-256 check
    actual = _sha256_file(part)
    if actual != expected_sha256:
        part.unlink(missing_ok=True)
        raise DownloadError("The file did not match what was expected, so it was not kept. Please try again.")

    os.replace(part, dest)
    return dest