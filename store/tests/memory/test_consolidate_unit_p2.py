from pathlib import Path
from chatstore.consolidate import contiguous, read_transcript


def test_contiguous_all_present():
    assert contiguous([1, 2, 3, 4], 4) is True


def test_contiguous_gap():
    assert contiguous([1, 2, 4], 4) is False


def test_contiguous_upto_zero():
    assert contiguous([], 0) is True


def test_contiguous_negative_upto():
    assert contiguous([1, 2, 3], -1) is False


def test_read_transcript_strips_header(tmp_path: Path):
    content = "# Episode 1 Transcript\n\nSome preamble.\n\nThese are the messages, word for word.\n\nHello world\n"
    (tmp_path / "episode-01.transcript.md").write_text(content, encoding="utf-8")
    result = read_transcript(tmp_path, 1)
    assert result == "Hello world"


def test_read_transcript_missing_file(tmp_path: Path):
    result = read_transcript(tmp_path, 99)
    assert result == ""
