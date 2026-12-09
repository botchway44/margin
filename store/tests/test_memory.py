import json
import threading
import urllib.request
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.memory import INTRO, budget_chars, load_memory
from chatstore.server import make_server


def me(tmp_path: Path) -> Path:
    folder = tmp_path / "me"
    folder.mkdir(exist_ok=True)
    return folder


def test_rules_come_before_progress_and_other_files_are_ignored(tmp_path: Path):
    (me(tmp_path) / "progress.md").write_text("PROGRESS")
    (me(tmp_path) / "rules.md").write_text("RULES")
    (me(tmp_path) / "lecture-09.md").write_text("A HUGE LECTURE NOTE")
    text, used = load_memory(ChatDirs.at(tmp_path))
    assert used == ["me/rules.md", "me/progress.md"]
    assert text.index("RULES") < text.index("PROGRESS")
    assert text.startswith(INTRO)
    assert "HUGE" not in text


def test_nothing_is_sent_when_there_are_no_notes(tmp_path: Path):
    assert load_memory(ChatDirs.at(tmp_path)) == ("", [])
    (me(tmp_path) / "rules.md").write_text("   \n")
    assert load_memory(ChatDirs.at(tmp_path)) == ("", [])


def test_a_big_file_is_cut_with_a_marker(tmp_path: Path):
    cap = budget_chars(None)[0]
    (me(tmp_path) / "rules.md").write_text("x" * (cap * 3))
    text, _ = load_memory(ChatDirs.at(tmp_path))
    assert "too long for the notes budget" in text and "Tidy it now" in text
    assert len(text) < cap + 2000


def test_the_text_is_identical_between_calls(tmp_path: Path):
    (me(tmp_path) / "rules.md").write_text("RULES")
    assert load_memory(ChatDirs.at(tmp_path)) == load_memory(ChatDirs.at(tmp_path))  # same bytes: the server can reuse its cache


def test_memory_over_http(tmp_path: Path):
    (me(tmp_path) / "rules.md").write_text("explain simply")
    server = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(tmp_path))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/memory") as r:
            body = json.load(r)
        assert body["files"] == ["me/rules.md"] and "explain simply" in body["text"]
    finally:
        server.shutdown()


def test_the_notes_say_where_the_files_are_and_not_to_look_in_the_project(tmp_path: Path):
    (me(tmp_path) / "rules.md").write_text("explain simply")
    (me(tmp_path) / "progress.md").write_text("on stage 3")
    text, used = load_memory(ChatDirs.at(tmp_path))
    assert str(tmp_path / "me") in text and "me/rules.md" in text and "me/progress.md" in text
    assert "Do not look for them in the project folder" in text
    only, _ = load_memory(ChatDirs.at(tmp_path / "missing"))
    assert only == ""  # nothing to point at when there are no notes
