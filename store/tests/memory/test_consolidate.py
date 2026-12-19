import json
import stat
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.consolidate import Consolidator, consolidate, contiguous, notes_for
from chatstore.db import Store
from chatstore.episodes import save_episode
from chatstore.server import make_server

CONV = "conv-1"


def fake_claude(tmp_path: Path, reply: str = "MERGED NOTES with KIWI-204", fail: bool = False) -> list[str]:
    """A stand-in for `claude -p`: reads stdin, records it, prints JSON like the real one."""
    script = tmp_path / "fake-claude"
    log = tmp_path / "fake-claude.stdin"
    script.write_text(
        "#!/bin/bash\n" + f"cat > {log}\n" + ("echo boom >&2; exit 3\n" if fail else f"echo '{json.dumps({'result': reply, 'is_error': False})}'\n")
    )
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return [str(script)]


def make_episodes(base: Path, n: int) -> Path:
    for i in range(1, n + 1):
        save_episode(ChatDirs.at(base), CONV, i, [{"role": "user", "content": f"msg {i}"}], f"summary {i} KIWI-{i}")
    (base / "claude-run").mkdir(exist_ok=True)
    return base / "chats" / CONV / "episodes"


def test_merge_writes_consolidated_with_a_covers_line_and_reads_the_original_messages(tmp_path: Path):
    folder = make_episodes(tmp_path, 3)
    cmd = fake_claude(tmp_path)
    assert consolidate(folder, tmp_path / "claude-run", cmd) == 3
    text = (folder / "consolidated.md").read_text()
    assert text.startswith("<!-- covers: 3 -->") and "MERGED NOTES with KIWI-204" in text
    sent = (tmp_path / "fake-claude.stdin").read_text()
    assert all(f"msg {i}" in sent and "(the original messages)" in sent for i in (1, 2, 3))
    assert "notes written earlier" not in sent  # everything fit, so nothing was given as a summary


def test_a_fact_only_in_the_original_text_reaches_the_merge(tmp_path: Path):
    base = tmp_path
    save_episode(ChatDirs.at(base), CONV, 1, [{"role": "user", "content": "the secret word is BANANA-7731"}], "The user chatted about fruit.")
    (base / "claude-run").mkdir(exist_ok=True)
    consolidate(base / "chats" / CONV / "episodes", tmp_path / "claude-run", fake_claude(tmp_path))
    assert "BANANA-7731" in (tmp_path / "fake-claude.stdin").read_text()  # the summary alone lacked it


def test_when_the_originals_are_too_big_the_oldest_episodes_go_in_as_summaries(tmp_path: Path, monkeypatch):
    from chatstore import consolidate as module

    monkeypatch.setattr(module, "MAX_RAW_CHARS", 500)
    base = tmp_path
    for i in (1, 2, 3):
        save_episode(ChatDirs.at(base), CONV, i, [{"role": "user", "content": f"ORIGINAL-{i} " + "x" * 300}], f"summary {i}")
    (base / "claude-run").mkdir(exist_ok=True)
    consolidate(base / "chats" / CONV / "episodes", tmp_path / "claude-run", fake_claude(tmp_path))
    sent = (tmp_path / "fake-claude.stdin").read_text()
    assert "ORIGINAL-3" in sent and "ORIGINAL-1" not in sent  # newest kept raw, oldest as a summary
    assert "summary 1" in sent and "Part 1 (notes written earlier)" in sent


def test_the_original_files_are_never_changed(tmp_path: Path):
    folder = make_episodes(tmp_path, 2)
    before = {p.name: p.read_text() for p in folder.iterdir()}
    consolidate(folder, tmp_path / "claude-run", fake_claude(tmp_path))
    assert all((folder / name).read_text() == text for name, text in before.items())


def test_a_failed_or_empty_merge_leaves_no_consolidated_file(tmp_path: Path):
    folder = make_episodes(tmp_path, 2)
    with pytest.raises(RuntimeError):
        consolidate(folder, tmp_path / "claude-run", fake_claude(tmp_path, fail=True))
    with pytest.raises(RuntimeError):
        consolidate(folder, tmp_path / "claude-run", fake_claude(tmp_path, reply="   "))
    assert not (folder / "consolidated.md").exists()


def test_notes_are_offered_only_when_the_files_cover_every_compaction(tmp_path: Path):
    base = tmp_path
    folder = make_episodes(base, 3)
    assert notes_for(folder, 3)["usable"] and notes_for(folder, 3)["consolidated"] is None
    assert notes_for(folder, 3)["later"] == ["summary 1 KIWI-1", "summary 2 KIWI-2", "summary 3 KIWI-3"]
    assert notes_for(folder, 4) == {"usable": False}  # a compaction happened that has no file: do not trust the files
    assert notes_for(folder, 0) == {"usable": False}
    consolidate(folder, tmp_path / "claude-run", fake_claude(tmp_path))
    out = notes_for(folder, 5 if False else 3)
    assert out["consolidated"].startswith("MERGED NOTES") and out["covers"] == 3 and out["later"] == []
    save_episode(ChatDirs.at(base), CONV, 4, [{"role": "user", "content": "x"}], "summary 4")
    out = notes_for(folder, 4)
    assert out["covers"] == 3 and out["later"] == ["summary 4"]  # merged part + what came after it


def test_a_chat_compacted_before_episodes_existed_is_not_trusted(tmp_path: Path):
    folder = tmp_path / "chats" / CONV / "episodes"
    save_episode(ChatDirs.at(tmp_path), CONV, 3, [], "only the third")  # 1 and 2 were never saved
    assert not contiguous([3], 1)
    assert notes_for(folder, 3) == {"usable": False}


def test_background_merge_does_not_block_and_runs_once_at_a_time(tmp_path: Path):
    make_episodes(tmp_path, 2)
    slow = tmp_path / "slow"
    slow.write_text("#!/bin/bash\ncat >/dev/null\nsleep 1\necho '{\"result\": \"done\"}'\n")
    slow.chmod(slow.stat().st_mode | stat.S_IEXEC)
    c = Consolidator(ChatDirs.at(tmp_path), [str(slow)])
    t0 = time.monotonic()
    assert c.start(CONV) is True
    assert time.monotonic() - t0 < 0.5 and c.running(CONV)
    assert c.start(CONV) is False  # already running
    for _ in range(50):
        if not c.running(CONV):
            break
        time.sleep(0.1)
    assert (tmp_path / "chats" / CONV / "episodes" / "consolidated.md").exists()


def _http(server, method, path, body=None, content_type="application/json"):
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}", data=None if body is None else json.dumps(body).encode(),
        headers={"content-type": content_type} if body is not None else {}, method=method,
    )
    with urllib.request.urlopen(req) as r:
        return r.status, json.load(r)


def test_over_http_enabled_and_disabled(tmp_path: Path):
    base = tmp_path
    make_episodes(base, 2)
    off = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(base))
    on = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(base), consolidator=Consolidator(ChatDirs.at(base), fake_claude(tmp_path)))
    for s in (off, on):
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        with pytest.raises(urllib.error.HTTPError) as e:
            _http(off, "POST", "/api/episodes/consolidate", {"convId": CONV})
        assert e.value.code == 404  # off by default: nothing leaves the machine
        # nothing is sent to Claude unless the request says the person agreed
        for refused in ({"convId": CONV}, {"convId": CONV, "allowExternal": "yes"}, {"convId": CONV, "allowExternal": False}):
            with pytest.raises(urllib.error.HTTPError) as e:
                _http(on, "POST", "/api/episodes/consolidate", refused)
            assert e.value.code == 403
        assert not (base / "chats" / CONV / "episodes" / "consolidated.md").exists()
        assert _http(on, "POST", "/api/episodes/consolidate", {"convId": CONV, "allowExternal": True})[0] == 202
        for _ in range(50):
            if (base / "chats" / CONV / "episodes" / "consolidated.md").exists():
                break
            time.sleep(0.1)
        status, body = _http(on, "GET", f"/api/episodes?convId={CONV}&expect=2")
        assert body["usable"] and body["covers"] == 2 and "MERGED NOTES" in body["consolidated"]
        assert _http(on, "GET", f"/api/episodes/consolidate?convId={CONV}")[1]["error"] is None
        assert _http(off, "GET", f"/api/episodes/consolidate?convId={CONV}")[1]["available"] is False
        assert _http(on, "GET", "/api/episodes?convId=../x&expect=2")[1] == {"usable": False}
        with pytest.raises(urllib.error.HTTPError) as e:
            _http(on, "POST", "/api/episodes/consolidate", {"convId": "../x", "allowExternal": True})
        assert e.value.code == 400
        with pytest.raises(urllib.error.HTTPError) as e:
            _http(on, "POST", "/api/episodes/consolidate", {"convId": CONV}, content_type="text/plain")
        assert e.value.code == 415
    finally:
        off.shutdown(); on.shutdown()
