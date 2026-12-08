"""Download one file with a progress count, resume after a cut line, and refuse anything whose SHA-256 is wrong.

The file is written to NAME.part and renamed to NAME only after the checksum matched, so a wrong or half file is
never mistaken for a good one. Only https is fetched (and plain http to this machine, for tests).
"""

from __future__ import annotations

import hashlib
import http.client
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from urllib.parse import urlsplit

CHUNK = 1 << 16
LOCAL_HOSTS = ("127.0.0.1", "localhost")


class DownloadError(Exception):
    """A download did not finish or was wrong. The text is plain words the person can read."""


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(CHUNK):
            digest.update(block)
    return digest.hexdigest()


def _check_url(url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in LOCAL_HOSTS):
        return
    raise DownloadError("Margin only downloads over https. This address was refused.")


def download(url: str, dest: Path, sha256: str, on_progress: Callable[[int, int], None] | None = None, timeout: float = 30) -> None:
    """Fetch `url` to `dest`. A good copy already at `dest` is kept; a wrong one is replaced."""
    _check_url(url)
    if dest.is_file() and sha256_of(dest) == sha256:
        return
    dest.unlink(missing_ok=True)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    have = part.stat().st_size if part.exists() else 0
    if have and sha256_of(part) == sha256:  # it all arrived but the app stopped before the last step
        part.replace(dest)
        return
    request = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as reply:  # noqa: S310  scheme checked above
            if have and reply.status != 206:
                have = 0  # the server does not resume: start again rather than glue a new file onto an old piece
            total = have + int(reply.headers.get("Content-Length") or 0)
            with part.open("ab" if have else "wb") as out:
                while True:
                    try:
                        block = reply.read(CHUNK)
                    except http.client.IncompleteRead as cut:
                        out.write(cut.partial)  # keep what arrived: the next try carries on from there
                        raise
                    if not block:
                        break
                    out.write(block)
                    have += len(block)
                    if on_progress:
                        on_progress(have, total)
            if total and have < total:
                raise OSError(f"only {have} of {total} bytes arrived")
    except (urllib.error.URLError, http.client.HTTPException, OSError, TimeoutError) as error:
        raise DownloadError(f"The download stopped before it finished ({error}). Press Install again to carry on where it stopped.") from error
    if sha256_of(part) != sha256:
        part.unlink(missing_ok=True)
        raise DownloadError("The downloaded file did not match its checksum, so it was thrown away and not used. Try again; if it keeps happening, the source may have changed.")
    part.replace(dest)
