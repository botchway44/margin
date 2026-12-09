"""The architecture diagrams are generated: a committed SVG must equal what docs/images/src/diagrams.py draws now."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "docs" / "images" / "src" / "diagrams.py"


def test_committed_svgs_match_the_script() -> None:
    done = subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stdout + done.stderr


def test_every_svg_has_a_png() -> None:
    for svg in (ROOT / "docs" / "images").glob("arch-*.svg"):
        assert svg.with_suffix(".png").stat().st_size > 10_000, svg.name
