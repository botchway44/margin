"""The diagrams in docs/ are generated: a committed SVG must equal what docs/images/src/diagrams.py draws now."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "docs" / "images" / "src" / "diagrams.py"


def test_committed_svgs_match_the_script() -> None:
    done = subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stdout + done.stderr


def _names() -> list[str]:
    """Every diagram the script draws (not the hand-made memory-v2 picture, which has no generator)."""
    sys.path.insert(0, str(SCRIPT.parent))
    import diagrams  # noqa: PLC0415

    return list(diagrams.DIAGRAMS)


def test_every_svg_has_a_png() -> None:
    for name in _names():
        png = ROOT / "docs" / "images" / f"{name}.png"
        assert png.is_file() and png.stat().st_size > 10_000, name


def test_every_diagram_is_shown_in_a_doc() -> None:
    """A picture nobody links is dead weight: each generated name must appear in some docs/*.md."""
    text = "\n".join(p.read_text(encoding="utf-8") for p in (ROOT / "docs").glob("*.md"))
    missing = [n for n in _names() if f"images/{n}.png" not in text]
    assert not missing, missing
