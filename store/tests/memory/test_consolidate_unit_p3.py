import pytest
from pathlib import Path
from chatstore.consolidate import build_input, read_consolidated


def test_build_input_normal(tmp_path: Path):
    # Create two episodes with transcripts and summaries
    (tmp_path / "episode-01.transcript.md").write_text(
        "# Episode 1\n\nSome header\n\nword for word.\n\nHello world message", encoding="utf-8"
    )
    (tmp_path / "episode-01.summary.md").write_text(
        "# Summary of episode 1\n\nSummary of first episode", encoding="utf-8"
    )
    (tmp_path / "episode-02.transcript.md").write_text(
        "# Episode 2\n\nSome header\n\nword for word.\n\nGoodbye world message", encoding="utf-8"
    )
    (tmp_path / "episode-02.summary.md").write_text(
        "# Summary of episode 2\n\nSummary of second episode", encoding="utf-8"
    )

    result = build_input(tmp_path, [1, 2])
    assert "## Part 1 (the original messages)" in result
    assert "Hello world message" in result
    assert "## Part 2 (the original messages)" in result
    assert "Goodbye world message" in result


def test_build_input_fallback_to_summary(tmp_path: Path):
    # Episode 1 has no transcript, so it should fall back to summary
    (tmp_path / "episode-01.summary.md").write_text(
        "# Summary of episode 1\n\nFallback summary text", encoding="utf-8"
    )
    (tmp_path / "episode-02.transcript.md").write_text(
        "# Episode 2\n\nSome header\n\nword for word.\n\nActual transcript here", encoding="utf-8"
    )
    (tmp_path / "episode-02.summary.md").write_text(
        "# Summary of episode 2\n\nSummary two", encoding="utf-8"
    )

    result = build_input(tmp_path, [1, 2])
    assert "## Part 1 (notes written earlier)" in result
    assert "Fallback summary text" in result
    assert "## Part 2 (the original messages)" in result
    assert "Actual transcript here" in result


def test_build_input_empty_numbers(tmp_path: Path):
    result = build_input(tmp_path, [])
    assert result == ""


def test_read_consolidated_normal(tmp_path: Path):
    (tmp_path / "consolidated.md").write_text(
        "<!-- covers: 3 -->\nThese are the merged notes.\n<!-- merged in 1.2s -->\n", encoding="utf-8"
    )

    result = read_consolidated(tmp_path)
    assert result is not None
    text, covers = result
    assert text == "These are the merged notes.\n<!-- merged in 1.2s -->"
    assert covers == 3


def test_read_consolidated_missing_file(tmp_path: Path):
    result = read_consolidated(tmp_path)
    assert result is None


def test_read_consolidated_bad_header(tmp_path: Path):
    (tmp_path / "consolidated.md").write_text(
        "No covers header here, just plain text.\n", encoding="utf-8"
    )

    result = read_consolidated(tmp_path)
    assert result is None
