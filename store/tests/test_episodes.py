import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.episodes import MAX_MESSAGE_CHARS, save_episode
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
MESSAGES = [
    {"role": "user", "content": "Please remember my rule: the secret word is BANANA-7731."},
    {"role": "assistant", "content": [{"type": "text", "text": "Noted."}, {"type": "image_url", "image_url": {"url": "data:x"}}]},
    {"role": "assistant", "content": "   "},  # empty: skipped
]


def test_the_transcript_keeps_the_words_and_the_summary_is_beside_it(tmp_path: Path):
    paths = save_episode(ChatDirs.at(tmp_path), CONV, 1, MESSAGES, "A short summary.", "Lecture chat")
    transcript = Path(paths["transcript"]).read_text()
    assert "BANANA-7731" in transcript and "## user" in transcript and "Noted." in transcript
    assert "[attachment]" in transcript and "data:x" not in transcript
    assert Path(paths["summary"]).read_text().strip().endswith("A short summary.")
    assert Path(paths["dir"]) == tmp_path / "chats" / CONV / "episodes"
    assert Path(paths["transcript"]).name == "episode-01.transcript.md"


def test_each_compaction_gets_its_own_files_and_old_ones_are_untouched(tmp_path: Path):
    first = save_episode(ChatDirs.at(tmp_path), CONV, 1, MESSAGES, "one")
    before = Path(first["transcript"]).read_text()
    save_episode(ChatDirs.at(tmp_path), CONV, 2, [{"role": "user", "content": "second batch"}], "two")
    assert Path(first["transcript"]).read_text() == before
    assert sorted(p.name for p in (tmp_path / "chats" / CONV / "episodes").iterdir()) == [
        "episode-01.summary.md", "episode-01.transcript.md", "episode-02.summary.md", "episode-02.transcript.md",
    ]


def test_a_huge_message_is_cut_and_says_so(tmp_path: Path):
    paths = save_episode(ChatDirs.at(tmp_path), CONV, 1, [{"role": "assistant", "content": "x" * (MAX_MESSAGE_CHARS * 3)}], "s")
    text = Path(paths["transcript"]).read_text()
    assert "[cut:" in text and len(text) < MAX_MESSAGE_CHARS + 1000


@pytest.mark.parametrize("bad", ["../escape", "a/b", "", "x" * 200, "..", "name with space"])
def test_a_conversation_id_cannot_escape_the_folder(tmp_path: Path, bad: str):
    with pytest.raises(ValueError):
        save_episode(ChatDirs.at(tmp_path / "base"), bad, 1, MESSAGES, "s")
    assert not (tmp_path / "escape").exists()


@pytest.mark.parametrize("bad", [0, -1, 10000, "1", None])
def test_the_episode_number_is_checked(tmp_path: Path, bad):
    with pytest.raises(ValueError):
        save_episode(ChatDirs.at(tmp_path), CONV, bad, MESSAGES, "s")


def _post(server, body, content_type="application/json"):
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/episodes", data=json.dumps(body).encode(), headers={"content-type": content_type}
    )
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def test_over_http(tmp_path: Path):
    server = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(tmp_path))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        out = _post(server, {"convId": CONV, "index": 1, "messages": MESSAGES, "summary": "s", "title": "t"})
        assert "BANANA-7731" in Path(out["transcript"]).read_text()
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/memory?conv={CONV}") as r:
            assert json.load(r)["episodesDir"] == str(tmp_path / "chats" / CONV / "episodes")
        with pytest.raises(urllib.error.HTTPError) as e:
            _post(server, {"convId": "../x", "index": 1, "messages": [], "summary": ""})
        assert e.value.code == 400
        with pytest.raises(urllib.error.HTTPError) as e:  # a web page cannot write files with a simple POST
            _post(server, {"convId": CONV, "index": 2, "messages": [], "summary": ""}, "text/plain")
        assert e.value.code == 415
    finally:
        server.shutdown()
