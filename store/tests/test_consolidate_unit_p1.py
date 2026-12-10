from pathlib import Path
from chatstore.consolidate import episode_numbers, read_summary


def test_episode_numbers_normal(tmp_path: Path):
    (tmp_path / "episode-01.summary.md").write_text("# Summary of episode 1\n\nContent 1", encoding="utf-8")
    (tmp_path / "episode-02.summary.md").write_text("# Summary of episode 2\n\nContent 2", encoding="utf-8")
    (tmp_path / "episode-03.summary.md").write_text("# Summary of episode 3\n\nContent 3", encoding="utf-8")
    assert episode_numbers(tmp_path) == [1, 2, 3]


def test_episode_numbers_nonexistent_folder(tmp_path: Path):
    missing = tmp_path / "does_not_exist"
    assert episode_numbers(missing) == []


def test_episode_numbers_ignores_non_matching_files(tmp_path: Path):
    (tmp_path / "episode-01.summary.md").write_text("ok", encoding="utf-8")
    (tmp_path / "episode-02.transcript.md").write_text("not a summary", encoding="utf-8")
    (tmp_path / "consolidated.md").write_text("merged", encoding="utf-8")
    (tmp_path / "random.txt").write_text("noise", encoding="utf-8")
    assert episode_numbers(tmp_path) == [1]


def test_read_summary_strips_header(tmp_path: Path):
    content = "# Summary of episode 1\n\nThe user discussed testing and deployment.\n"
    (tmp_path / "episode-01.summary.md").write_text(content, encoding="utf-8")
    result = read_summary(tmp_path, 1)
    assert result == "The user discussed testing and deployment."


def test_read_summary_no_header(tmp_path: Path):
    content = "Just plain content without any header.\n"
    (tmp_path / "episode-05.summary.md").write_text(content, encoding="utf-8")
    result = read_summary(tmp_path, 5)
    assert result == "Just plain content without any header."


def test_read_summary_missing_file_raises(tmp_path: Path):
    import pytest
    with pytest.raises(FileNotFoundError):
        read_summary(tmp_path, 99)
