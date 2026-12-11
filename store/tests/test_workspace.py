import json
import subprocess
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.server import make_server
from chatstore.workspace import MAX_GUIDE_CHARS, MAX_TOTAL_CHARS, WorkspaceFile, describe


def make_project(root: Path) -> Path:
    (root / "src").mkdir(parents=True)
    (root / "src" / "main.py").write_text("print('hi')")
    (root / "node_modules" / "left-pad").mkdir(parents=True)
    (root / "node_modules" / "left-pad" / "index.js").write_text("x")
    (root / ".env").write_text("API_KEY=hunter2-do-not-leak")
    (root / "AGENTS.md").write_text("Always run the tests first.")
    (root / "README.md").write_text("# Demo project")
    return root


def test_description_has_path_map_and_project_notes(tmp_path: Path):
    text = describe(make_project(tmp_path / "proj"))
    assert str((tmp_path / "proj").resolve()) in text
    assert "main.py" in text and "src/" in text
    assert "Always run the tests first." in text and "Demo project" in text
    assert text.index("AGENTS.md (written") < text.index("README.md (written")


def test_skips_build_folders_and_never_reads_secrets(tmp_path: Path):
    text = describe(make_project(tmp_path / "proj"))
    assert "node_modules" not in text and "left-pad" not in text
    assert ".env (not read)" in text
    assert "hunter2" not in text


def test_big_files_and_big_repos_are_capped(tmp_path: Path):
    root = make_project(tmp_path / "proj")
    (root / "AGENTS.md").write_text("a" * 50_000)
    for i in range(300):
        (root / f"file{i:03}.txt").write_text("x")
    text = describe(root)
    assert "cut off" in text and "more files" in text
    assert len(text) <= MAX_TOTAL_CHARS + 100
    assert text.count("a") < MAX_GUIDE_CHARS + 500


def test_missing_folder_gives_nothing(tmp_path: Path):
    assert describe(tmp_path / "nope") == ""


def test_text_is_identical_between_calls(tmp_path: Path):
    root = make_project(tmp_path / "proj")
    assert describe(root) == describe(root)


def test_git_branch_is_shown(tmp_path: Path):
    root = make_project(tmp_path / "proj")
    subprocess.run(["git", "init", "-q", "-b", "feature-x", str(root)], check=True)
    assert "branch feature-x" in describe(root)
    assert "changed files" in describe(root)  # nothing committed: files show as changed
    assert "not a git repository" in describe(make_project(tmp_path / "other"))


def test_workspace_file_remembers_and_validates(tmp_path: Path):
    a, b = tmp_path / "a", tmp_path / "b"
    a.mkdir(), b.mkdir()
    ws = WorkspaceFile(tmp_path / "state" / "workspace.json")
    assert ws.current() is None
    ws.set(str(a)), ws.set(str(b)), ws.set(str(a))
    assert ws.current() == str(a.resolve())
    assert ws.recent() == [str(a.resolve()), str(b.resolve())]
    with pytest.raises(ValueError):
        ws.set(str(tmp_path / "missing"))
    with pytest.raises(ValueError):
        ws.set("relative/path")
    b.rmdir()
    assert ws.recent() == [str(a.resolve())]  # a folder that was deleted drops out
    ws.clear()
    assert ws.current() is None and ws.recent() == [str(a.resolve())]


def _token(base: str) -> str:
    req = urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)["token"]


def _call(url: str, body: dict | None = None, content_type: str = "application/json", token: str | None = None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"content-type": content_type} if data else {}
    if token:
        headers["x-margin-ui"] = token
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def test_workspace_over_http(tmp_path: Path):
    root = make_project(tmp_path / "proj")
    server = make_server(Store(":memory:"), workspace_file=tmp_path / "ws.json", allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/api/workspace"
    token = _token(f"http://127.0.0.1:{server.server_port}")
    remembered = base + "/remembered"  # GET /api/workspace is gone (W3): what a chat is told about folders is per chat, in GET /api/memory?conv=
    try:
        assert _call(remembered) == {"path": None, "recent": [], "saved": None, "status": "none"}
        assert _call(base, {"path": str(root)}, token=token)["path"] == str(root.resolve())
        got = _call(remembered)
        assert got["path"] == str(root.resolve()) and got["status"] == "ok" and set(got) == {"path", "recent", "saved", "status"}  # no description, no notes
        with pytest.raises(urllib.error.HTTPError) as e:
            _call(base, {"path": str(tmp_path / "missing")}, token=token)
        assert e.value.code == 400
        with pytest.raises(urllib.error.HTTPError) as e:  # a web page cannot set it with a simple POST
            _call(base, {"path": str(root)}, content_type="text/plain", token=token)
        assert e.value.code == 415
        _call(base, {"path": None}, token=token)
        assert _call(remembered)["path"] is None
        for bad in (None, "wrong"):  # C-265 D: the shell's opened folder is decided here, so the page token is needed
            with pytest.raises(urllib.error.HTTPError) as e:
                _call(base, {"path": str(root)}, token=bad)
            assert e.value.code == 403
        assert _call(remembered)["path"] is None  # the refused calls changed nothing
    finally:
        server.shutdown()
