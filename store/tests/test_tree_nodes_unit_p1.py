from pathlib import Path
from chatstore.tree_nodes import _summary_text, _cut


def test_summary_text_normal(tmp_path: Path):
    p = tmp_path / "episode-03.summary.md"
    p.write_text("# Summary of episode 3\nSome summary content here.", encoding="utf-8")
    result = _summary_text(tmp_path, 3)
    assert result == "Some summary content here."


def test_summary_text_missing_file(tmp_path: Path):
    result = _summary_text(tmp_path, 99)
    assert result == ""


def test_summary_text_symlink(tmp_path: Path):
    real = tmp_path / "real.md"
    real.write_text("# Summary of episode 1\ncontent", encoding="utf-8")
    link = tmp_path / "episode-01.summary.md"
    link.symlink_to(real)
    result = _summary_text(tmp_path, 1)
    assert result == ""


def test_cut_short_text():
    assert _cut("hello world", 100) == "hello world"


def test_cut_long_text():
    text = "a" * 50
    result = _cut(text, 10)
    assert len(result) == 10
    assert result == "a" * 9 + "…"


def test_cut_empty_text():
    assert _cut("", 10) == ""
