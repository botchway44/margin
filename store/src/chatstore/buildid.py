"""Which build of the store is running.

The id is a short hash of the store's own source files, worked out when the store starts. The desktop app works out the
same hash from the source it ships (desktop/stale.js), so a store that was started before the code changed shows a
different id. Nothing to remember to bump, and it is right for uncommitted changes too.
"""

import hashlib
from pathlib import Path


def source_build_id(root: Path) -> str:
    """12 hex characters over every .py file under root: relative path, then bytes, in path order."""
    digest = hashlib.sha256()
    for file in sorted(root.rglob("*.py"), key=lambda p: p.relative_to(root).as_posix()):
        if "__pycache__" in file.parts:
            continue
        digest.update(file.relative_to(root).as_posix().encode() + b"\0" + file.read_bytes() + b"\0")
    return digest.hexdigest()[:12]
