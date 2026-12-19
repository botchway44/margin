"""C1 of the Context panel (docs/plans/context-panel.md): `parts` on /api/memory and /api/workspace, and the git branch read from .git/HEAD."""

import json
import threading
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.gitbranch import git_branch
from chatstore.memory import budget_chars, load_memory_parts
from chatstore.server import make_server
from chatstore.textunits import utf16_len
from chatstore.workspace import CUT_MARKER, MAX_TOTAL_CHARS, describe_parts


def units(text: str) -> bytes:
    return text.encode("utf-16-le", errors="surrogatepass")


def cut(text: str, part: dict) -> str:
    """What a browser's text.slice(start, end) gives."""
    return units(text)[part["start"] * 2 : part["end"] * 2].decode("utf-16-le", errors="surrogatepass")


def assert_exact_cover(text: str, parts: list[dict]) -> None:
    assert parts and parts[0]["start"] == 0 and parts[-1]["end"] == utf16_len(text)
    for before, after in zip(parts, parts[1:]):
        assert before["end"] == after["start"]
    assert "".join(cut(text, p) for p in parts) == text


def write(folder: Path, name: str, text: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(text, encoding="utf-8")


# ---- memory parts ----

def test_memory_parts_cover_the_text_exactly_and_name_each_file(tmp_path: Path):
    write(tmp_path / "me", "rules.md", "explain simply 🙂 with pictures")  # an emoji is 2 UTF-16 units: offsets must still cut the same text
    write(tmp_path / "me", "progress.md", "level two")
    write(tmp_path / "chats" / "c1", "rules.md", "this chat is maths")
    text, parts = load_memory_parts(ChatDirs.at(tmp_path), "c1")
    assert_exact_cover(text, parts)
    assert [(p["scope"], p["file"]) for p in parts] == [("frame", ""), ("me", "rules.md"), ("me", "progress.md"), ("chat", "rules.md")]
    me_rules = next(p for p in parts if p["scope"] == "me" and p["file"] == "rules.md")
    assert "explain simply 🙂 with pictures" in cut(text, me_rules) and cut(text, me_rules).lstrip().startswith("## me/rules.md")
    assert me_rules["path"] == str(tmp_path / "me" / "rules.md")
    assert me_rules["budgetChars"] == budget_chars(None)[0] and me_rules["cut"] is False


def test_memory_with_no_notes_has_no_parts(tmp_path: Path):
    assert load_memory_parts(ChatDirs.at(tmp_path)) == ("", [])


def test_a_file_cut_to_its_budget_says_cut(tmp_path: Path):
    cap = budget_chars(None)[0]
    write(tmp_path / "me", "rules.md", "x" * (cap * 3))
    text, parts = load_memory_parts(ChatDirs.at(tmp_path))
    assert_exact_cover(text, parts)
    assert [p["cut"] for p in parts if p["scope"] == "me"] == [True]


def test_another_chats_notes_never_appear(tmp_path: Path):
    write(tmp_path / "chats" / "c1", "rules.md", "SECRET-OF-ONE")
    write(tmp_path / "chats" / "c2", "rules.md", "only two")
    text, parts = load_memory_parts(ChatDirs.at(tmp_path), "c2")
    assert "SECRET-OF-ONE" not in text
    # compare path segments below the data folder: the random tmp dir name may itself contain "c1"
    assert all("c1" not in Path(p["path"]).relative_to(tmp_path).parts for p in parts if p["path"])


def test_a_run_chat_lists_its_job_and_parent_parts(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    job = tmp_path / "chats" / "parent1" / "jobs" / "j-0a1b2c3d"
    write(job, "job.json", json.dumps({"id": "j-0a1b2c3d", "name": "n", "schedule": "daily"}))
    write(job, "rules.md", "job rules")
    write(tmp_path / "chats" / "parent1", "rules.md", "parent rules")
    text, parts = load_memory_parts(dirs, "sched-j-0a1b2c3d-run1")
    assert_exact_cover(text, parts)
    scopes = {(p["scope"], p["file"]) for p in parts}
    assert ("parent", "rules.md") in scopes and ("job", "rules.md") in scopes
    assert all(p["budgetChars"] is None for p in parts if p["scope"] in ("parent", "job"))


def test_the_text_did_not_change_with_parts(tmp_path: Path):
    write(tmp_path / "me", "rules.md", "RULES")
    text, parts = load_memory_parts(ChatDirs.at(tmp_path))
    from chatstore.memory import INTRO, files_note

    dirs = ChatDirs.at(tmp_path)
    assert text == INTRO + "\n\n" + files_note(dirs.me, None, ["me/rules.md"]) + "\n\n## me/rules.md\n\nRULES"


def served(tmp_path: Path, **kw):
    server = make_server(Store(":memory:"), **kw)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


def get(url: str) -> dict:
    with urllib.request.urlopen(url) as r:
        return json.load(r)


def test_memory_parts_over_http(tmp_path: Path):
    write(tmp_path / "me", "rules.md", "explain simply")
    server, base = served(tmp_path, chat_dirs=ChatDirs.at(tmp_path))
    try:
        body = get(f"{base}/api/memory")
        assert body["files"] == ["me/rules.md"]
        assert_exact_cover(body["text"], body["parts"])
    finally:
        server.shutdown()


# ---- workspace parts and branch ----

def project(root: Path) -> Path:
    (root / "src").mkdir(parents=True)
    (root / "src" / "main.py").write_text("print(1)")
    (root / "AGENTS.md").write_text("Run the tests 🙂 first.")
    (root / "README.md").write_text("# Demo")
    return root


def test_workspace_parts_cover_the_text_exactly(tmp_path: Path):
    text, parts = describe_parts(project(tmp_path / "p"))
    assert_exact_cover(text, parts)
    assert [p["file"] for p in parts] == ["Working folder", "Map", "AGENTS.md", "README.md"]
    assert next(p for p in parts if p["file"] == "AGENTS.md")["path"] == str((tmp_path / "p").resolve() / "AGENTS.md")


def test_workspace_parts_with_old_working_notes(tmp_path: Path):
    from chatstore.workspaces_plan import legacy_folder_dir

    root = project(tmp_path / "p")
    old = legacy_folder_dir(tmp_path / "notes", root)
    old.mkdir(parents=True)
    (old / "NOTES.md").write_text("old deploy note")
    text, parts = describe_parts(root, tmp_path / "notes")
    assert_exact_cover(text, parts)
    assert parts[-1]["scope"] == "notes" and "## Old working notes" in cut(text, parts[-1]) and "old deploy note" in cut(text, parts[-1])
    assert describe_parts(project(tmp_path / "q"), tmp_path / "notes")[1][-1]["scope"] == "folder"  # no old notes: nothing is added, nothing is made
    assert sorted(p.name for p in old.iterdir()) == ["NOTES.md"]


def test_workspace_parts_when_the_size_limit_cuts(tmp_path: Path):
    root = project(tmp_path / "p")
    for i in range(300):
        (root / f"file{i:03}-{'n' * 90}.txt").write_text("x")
    for name in ("AGENTS.md", "CLAUDE.md", "README.md"):
        (root / name).write_text("a" * 50_000)
    text, parts = describe_parts(root)
    assert "cut off" in text and len(text) <= MAX_TOTAL_CHARS + 100
    assert_exact_cover(text, parts)
    assert parts[-1]["cut"] is True and cut(text, parts[-1]).endswith(CUT_MARKER)


def test_workspace_missing_folder_has_no_parts(tmp_path: Path):
    assert describe_parts(tmp_path / "nope") == ("", [])


def test_workspace_over_http_has_parts_and_branch(tmp_path: Path):
    root = project(tmp_path / "p")
    (root / ".git").mkdir()
    (root / ".git" / "HEAD").write_text("ref: refs/heads/feature/context\n")
    store = Store(":memory:")
    store.put("conversations", [{"id": "c1", "name": "c", "lastModified": 1, "cwd": str(root)}])  # the chat's own folder: described to THAT chat only
    server = make_server(store, chat_dirs=ChatDirs.at(tmp_path / "data"), home=tmp_path / "home")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        body = get(f"{base}/api/memory?conv=c1")
        folder = body["folders"][0]
        assert folder["branch"] == "feature/context" and folder["guides"]
        assert_exact_cover(body["folderText"], [{"start": f["start"], "end": f["end"]} for f in body["folders"]])
        assert get(f"{base}/api/memory?conv=c2")["folderText"] == ""
    finally:
        server.shutdown()


# ---- git branch ----

def git_dir(root: Path, head: str | bytes) -> Path:
    (root / ".git").mkdir(parents=True, exist_ok=True)
    (root / ".git" / "HEAD").write_bytes(head if isinstance(head, bytes) else head.encode())
    return root


def test_branch_from_head(tmp_path: Path):
    assert git_branch(git_dir(tmp_path / "a", "ref: refs/heads/main\n")) == "main"
    assert git_branch(git_dir(tmp_path / "b", "ref: refs/heads/feat/x-1.2\n")) == "feat/x-1.2"


def test_detached_head_gives_none(tmp_path: Path):
    assert git_branch(git_dir(tmp_path, "0123456789abcdef0123456789abcdef01234567\n")) is None


def test_no_repo_gives_none(tmp_path: Path):
    assert git_branch(tmp_path) is None
    assert git_branch(tmp_path / "missing") is None


@pytest.mark.parametrize(
    "head",
    [
        b"",
        b"\x00\xff\xfe garbage",
        b"ref: refs/heads/",
        b"ref: refs/heads/a\x1b[31mred",
        b"ref: refs/heads/../../etc/passwd",
        b"ref: refs/heads/" + b"x" * 5000,
        b"ref: refs/tags/v1",
        b"ref: refs/heads/main\nref: refs/heads/other",
    ],
)
def test_damaged_head_gives_none(tmp_path: Path, head: bytes):
    assert git_branch(git_dir(tmp_path, head)) is None


def test_head_that_is_a_link_is_not_followed(tmp_path: Path):
    (tmp_path / "elsewhere").write_text("ref: refs/heads/stolen\n")
    (tmp_path / "r" / ".git").mkdir(parents=True)
    (tmp_path / "r" / ".git" / "HEAD").symlink_to(tmp_path / "elsewhere")
    assert git_branch(tmp_path / "r") is None


def test_dot_git_that_is_a_link_is_not_followed(tmp_path: Path):
    real = git_dir(tmp_path / "real", "ref: refs/heads/main\n")
    (tmp_path / "r").mkdir()
    (tmp_path / "r" / ".git").symlink_to(real / ".git")
    assert git_branch(tmp_path / "r") is None


def test_linked_worktree_pointer_is_read_only_when_it_is_a_real_folder(tmp_path: Path):
    main = git_dir(tmp_path / "main", "ref: refs/heads/main\n")
    wt_git = tmp_path / "main" / ".git" / "worktrees" / "w"
    wt_git.mkdir(parents=True)
    (wt_git / "HEAD").write_text("ref: refs/heads/feat-w\n")
    (tmp_path / "w").mkdir()
    (tmp_path / "w" / ".git").write_text(f"gitdir: {wt_git}\n")
    assert git_branch(tmp_path / "w") == "feat-w"
    (tmp_path / "x").mkdir()
    (tmp_path / "x" / ".git").write_text("gitdir: /etc\n")  # a folder with no HEAD file
    assert git_branch(tmp_path / "x") is None
    (tmp_path / "y").mkdir()
    (tmp_path / "y" / ".git").write_text("something else\n")
    assert git_branch(tmp_path / "y") is None
    assert main


def test_workspace_parts_when_non_ascii_text_comes_before_the_cut(tmp_path: Path):
    root = project(tmp_path / "p")
    for i in range(300):
        (root / f"fïle{i:03}-{'ñ' * 90}.txt").write_text("x")
    for name in ("AGENTS.md", "CLAUDE.md", "README.md"):
        (root / name).write_text("🙂é" * 30_000)
    text, parts = describe_parts(root)
    assert text.endswith(CUT_MARKER)
    assert_exact_cover(text, parts)  # offsets count UTF-16 units, so emoji and accents before the cut must not shift them
    assert parts[-1]["cut"] is True


def test_branch_name_loses_bidi_control_characters(tmp_path: Path):
    assert git_branch(git_dir(tmp_path, "ref: refs/heads/fe\u202eat\u2066ure\n")) == "feature"
