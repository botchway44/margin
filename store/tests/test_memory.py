import json
import threading
import urllib.request
from pathlib import Path

from chatstore.db import Store
from chatstore.memory import INTRO, MAX_CHARS_PER_FILE, load_memory
from chatstore.server import make_server


def test_rules_come_before_progress_and_other_files_are_ignored(tmp_path: Path):
    (tmp_path / "progress.md").write_text("PROGRESS")
    (tmp_path / "rules.md").write_text("RULES")
    (tmp_path / "lecture-09.md").write_text("A HUGE LECTURE NOTE")
    text, used = load_memory(tmp_path)
    assert used == ["rules.md", "progress.md"]
    assert text.index("RULES") < text.index("PROGRESS")
    assert text.startswith(INTRO)
    assert "HUGE" not in text


def test_nothing_is_sent_when_there_are_no_notes(tmp_path: Path):
    assert load_memory(tmp_path) == ("", [])
    (tmp_path / "rules.md").write_text("   \n")
    assert load_memory(tmp_path) == ("", [])


def test_a_big_file_is_cut_with_a_marker(tmp_path: Path):
    (tmp_path / "rules.md").write_text("x" * (MAX_CHARS_PER_FILE * 3))
    text, _ = load_memory(tmp_path)
    assert "cut off at" in text
    assert len(text) < MAX_CHARS_PER_FILE + 1000


def test_the_text_is_identical_between_calls(tmp_path: Path):
    (tmp_path / "rules.md").write_text("RULES")
    assert load_memory(tmp_path) == load_memory(tmp_path)  # same bytes: the server can reuse its cache


def test_memory_over_http(tmp_path: Path):
    (tmp_path / "rules.md").write_text("explain simply")
    server = make_server(Store(":memory:"), memory_dir=tmp_path)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/memory") as r:
            body = json.load(r)
        assert body["files"] == ["rules.md"] and "explain simply" in body["text"]
    finally:
        server.shutdown()


def test_the_notes_say_where_the_files_are_and_not_to_look_in_the_project(tmp_path: Path):
    (tmp_path / "rules.md").write_text("explain simply")
    (tmp_path / "progress.md").write_text("on stage 3")
    text, used = load_memory(tmp_path)
    assert str(tmp_path / "rules.md") in text and str(tmp_path / "progress.md") in text
    assert "Do not look for them in the project folder" in text
    only, _ = load_memory(tmp_path / "missing")
    assert only == ""  # nothing to point at when there are no notes
