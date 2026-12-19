from chatstore.tree_nodes import _top_words, read_transcript


def test_top_words_normal():
    text = "The deployment pipeline uses Docker and Kubernetes for orchestration. Docker is great."
    result = _top_words(text, count=3)
    words = result.split(", ")
    assert words[0] == "docker"  # appears twice, highest frequency
    assert len(words) == 3


def test_top_words_empty_text():
    result = _top_words("")
    assert result == ""


def test_top_words_respects_count():
    text = "alpha beta gamma delta epsilon zeta eta theta iota kappa"
    result = _top_words(text, count=2)
    words = result.split(", ")
    assert len(words) == 2


def test_read_transcript_normal(tmp_path):
    content = "## User\nHello world\n\n## Assistant\nHi there!"
    (tmp_path / "episode-01.transcript.md").write_text(content, encoding="utf-8")
    result = read_transcript(tmp_path, 1)
    assert result == content


def test_read_transcript_missing_file(tmp_path):
    result = read_transcript(tmp_path, 99)
    assert result is None


def test_read_transcript_symlink(tmp_path):
    real = tmp_path / "real.txt"
    real.write_text("some content", encoding="utf-8")
    link = tmp_path / "episode-05.transcript.md"
    link.symlink_to(real)
    result = read_transcript(tmp_path, 5)
    assert result is None
