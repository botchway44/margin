import json
from pathlib import Path

import pytest

from chatstore.consolidate import notes_for, consolidate


def _write_episode(folder: Path, number: int, summary: str = "Some notes.", transcript: str | None = None) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"episode-{number:02d}.summary.md").write_text(
        f"# Summary of episode {number}\n\n{summary}\n", encoding="utf-8"
    )
    if transcript is not None:
        (folder / f"episode-{number:02d}.transcript.md").write_text(
            f"# Transcript\n\nOriginal messages word for word.\n\n{transcript}\n", encoding="utf-8"
        )


# ── notes_for ──────────────────────────────────────────────────────────────


def test_notes_for_normal(tmp_path: Path) -> None:
    """Episodes 1-3 exist, consolidated covers 1-2 → later has episode 3's summary."""
    ep = tmp_path / "episodes"
    _write_episode(ep, 1, "Alpha facts.")
    _write_episode(ep, 2, "Beta facts.")
    _write_episode(ep, 3, "Gamma facts.")
    (ep / "consolidated.md").write_text(
        "<!-- covers: 2 -->\nMerged alpha and beta.\n", encoding="utf-8"
    )

    result = notes_for(ep, 3)

    assert result["usable"] is True
    assert result["covers"] == 2
    assert result["consolidated"] == "Merged alpha and beta."
    assert len(result["later"]) == 1
    assert "Gamma facts." in result["later"][0]


def test_notes_for_bad_input(tmp_path: Path) -> None:
    """expect < 1 or non-contiguous episodes → not usable."""
    ep = tmp_path / "episodes"
    _write_episode(ep, 1, "One.")
    _write_episode(ep, 3, "Three.")  # gap: 2 is missing

    assert notes_for(ep, 0) == {"usable": False}
    assert notes_for(ep, 3) == {"usable": False}


# ── consolidate ────────────────────────────────────────────────────────────


def test_consolidate_normal(tmp_path: Path) -> None:
    """Successful merge writes consolidated.md and returns the episode count."""
    ep = tmp_path / "episodes"
    run = tmp_path / "run"
    run.mkdir()
    _write_episode(ep, 1, "First episode notes.")
    _write_episode(ep, 2, "Second episode notes.")

    # A fake command that echoes valid JSON with a result field.
    fake_cmd = [
        "python3", "-c",
        "import sys, json; sys.stdin.read(); print(json.dumps({'result': 'Merged notes here.', 'is_error': False}))",
    ]

    count = consolidate(ep, run, command=fake_cmd, timeout=30)

    assert count == 2
    written = (ep / "consolidated.md").read_text(encoding="utf-8")
    assert "<!-- covers: 2 -->" in written
    assert "Merged notes here." in written


def test_consolidate_bad_input(tmp_path: Path) -> None:
    """Non-contiguous episodes raise ValueError."""
    ep = tmp_path / "episodes"
    run = tmp_path / "run"
    run.mkdir()
    _write_episode(ep, 1, "One.")
    _write_episode(ep, 3, "Three.")  # gap

    with pytest.raises(ValueError, match="not 1..N"):
        consolidate(ep, run)


def test_consolidate_command_failure(tmp_path: Path) -> None:
    """A non-zero exit code from the merge command raises RuntimeError."""
    ep = tmp_path / "episodes"
    run = tmp_path / "run"
    run.mkdir()
    _write_episode(ep, 1, "Solo episode.")

    fake_cmd = ["python3", "-c", "import sys; sys.exit(1)"]

    with pytest.raises(RuntimeError, match="merge command failed"):
        consolidate(ep, run, command=fake_cmd, timeout=10)
