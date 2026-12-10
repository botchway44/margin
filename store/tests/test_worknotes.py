import json
import threading
import urllib.request
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.server import make_server
from chatstore.workspace import describe
from chatstore.worknotes import MAX_PROMPT_CHARS, TEMPLATE, ensure, folder_dir, prompt_block, snapshot


def project(tmp_path: Path, name="proj") -> Path:
    root = tmp_path / name
    root.mkdir()
    (root / "README.md").write_text("# Demo")
    return root


def test_each_folder_gets_its_own_notes_outside_the_repo(tmp_path: Path):
    base = tmp_path / "ws"
    a, b = project(tmp_path, "a"), project(tmp_path, "b")
    da, db = ensure(base, a), ensure(base, b)
    assert da != db and da.parent == base and (da / "NOTES.md").read_text() == TEMPLATE
    assert (da / "work").is_dir() and (da / "notes" / "history").is_dir()
    assert sorted(p.name for p in a.iterdir()) == ["README.md"]  # nothing was added to the project
    assert folder_dir(base, a) == da  # the same folder always maps to the same place


def test_existing_notes_are_never_overwritten(tmp_path: Path):
    base, root = tmp_path / "ws", project(tmp_path)
    (ensure(base, root) / "NOTES.md").write_text("Deploy with: make ship-it")
    ensure(base, root)
    assert (folder_dir(base, root) / "NOTES.md").read_text() == "Deploy with: make ship-it"


def test_the_prompt_block_has_the_notes_the_path_and_the_instructions(tmp_path: Path):
    base, root = tmp_path / "ws", project(tmp_path)
    (ensure(base, root) / "NOTES.md").write_text("Deploy with: make ship-it")
    text = prompt_block(base, root)
    assert "Deploy with: make ship-it" in text and "NOTES.md" in text
    assert "move finished items" in text and "Never delete notes" in text and "/work/" in text


def test_describe_adds_the_notes_after_the_size_limit(tmp_path: Path):
    base, root = tmp_path / "ws", project(tmp_path)
    (root / "AGENTS.md").write_text("x" * 50_000)
    (ensure(base, root) / "NOTES.md").write_text("REMEMBER-THIS")
    text = describe(root, base)
    assert "cut off" in text and "REMEMBER-THIS" in text  # a huge AGENTS.md cannot push the notes out
    assert "Working notes" not in describe(root)  # without a notes folder nothing is added


def test_a_snapshot_is_taken_only_when_the_notes_changed(tmp_path: Path):
    base, root = tmp_path / "ws", project(tmp_path)
    d = ensure(base, root)
    (d / "NOTES.md").write_text("version one")
    first = snapshot(d, "episode-01")
    assert first and first.read_text() == "version one"
    assert snapshot(d, "episode-02") is None  # unchanged: no duplicate
    (d / "NOTES.md").write_text("version two")
    second = snapshot(d, "episode-03")
    assert second and second.read_text() == "version two" and first.read_text() == "version one"


def test_notes_that_are_too_long_are_copied_whole_then_shown_cut_with_a_tidy_instruction(tmp_path: Path):
    base, root = tmp_path / "ws", project(tmp_path)
    d = ensure(base, root)
    long = "line\n" * (MAX_PROMPT_CHARS)  # far over the cap
    (d / "NOTES.md").write_text(long)
    text = prompt_block(base, root)
    assert "too long" in text and "Tidy it now" in text and len(text) < MAX_PROMPT_CHARS + 2500
    copies = list((d / "notes" / "history").glob("NOTES-*-too-long.md"))
    assert len(copies) == 1 and copies[0].read_text() == long  # the whole thing is kept
    assert (d / "NOTES.md").read_text() == long  # and the app did not rewrite the file


def _http(server, path, body=None):
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": "application/json"} if body is not None else {})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def test_over_http_the_old_notes_are_not_loaded_app_wide_and_a_compaction_snapshots_them(tmp_path: Path):
    root = project(tmp_path)
    server = make_server(Store(":memory:"), workspace_file=tmp_path / "w.json", chat_dirs=ChatDirs.at(tmp_path / "eps"), notes_dir=tmp_path / "ws")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        _http(server, "/api/workspace", {"path": str(root)})
        d = folder_dir(tmp_path / "ws", root)
        (d / "NOTES.md").write_text("deploy: make ship-it")
        assert "deploy: make ship-it" not in json.dumps(_http(server, "/api/memory?conv=c1"))  # the old per-folder NOTES.md is no longer loaded into any chat (W3; W5 retires it)
        _http(server, "/api/episodes", {"convId": "c1", "index": 1, "messages": [], "summary": "s"})
        copies = list((d / "notes" / "history").glob("NOTES-*-episode-01.md"))
        assert len(copies) == 1 and copies[0].read_text() == "deploy: make ship-it"
    finally:
        server.shutdown()
