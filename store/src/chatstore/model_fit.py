"""What this Mac has: memory, free disk. Read here, never guessed (docs/plans/change-model.md 3.4).

A reading that cannot be taken is `None`, and the caller refuses with the UNREADABLE sentence instead of choosing a number.
"""

from __future__ import annotations

import math
import os
import shutil
import subprocess
from pathlib import Path


def _good(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def ram_bytes() -> float | None:
    """Physical memory in bytes: sysconf first, then `sysctl -n hw.memsize` (macOS). None when neither answers with a usable number."""
    try:
        value: float = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
        if _good(value):
            return value
    except (ValueError, OSError, AttributeError):
        pass
    try:
        out = subprocess.run(["/usr/sbin/sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=5, check=True).stdout.strip()
        return float(int(out)) if _good(int(out)) else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def free_disk_bytes(folder: Path) -> float | None:
    """Free bytes on the disk that holds `folder` (or the nearest folder above it that exists). None when it cannot be read."""
    probe = folder
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        return float(shutil.disk_usage(probe).free)
    except OSError:
        return None
