"""Slice 3a (docs/plans/memory-v2.md sections 3.1, 8.3): one folder per chat, `me/`, a loader that reads ONE chat, and a
migration that loses nothing. Legacy data is laid out exactly as the old code wrote it (notebooks/<chat>, episodes/<chat>, memory/)."""

import hashlib
import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import BadChatId, ChatDirs, check_id
from chatstore.db import Store
from chatstore.episodes import save_episode, search_episodes
from chatstore.memory import INTRO, load_memory
from chatstore.notebook import Notebook
from chatstore.server import make_server

A = "9ad6d2a6-bd74-4b52-bbcd-ec6f75685f5f"
B = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"


def legacy_layout(root: Path) -> dict[str, str]:
    """The folders as the old code left them, with the file names it used. -> {relative path: sha256}."""
    files = {
        f"notebooks/{A}/log.jsonl": '{"id": "m1", "page": 1, "t": 1, "role": "user", "text": "BANANA-7731 is the secret word", "reasoning": "", "toolCalls": "", "toolCallId": null}\n',
        f"notebooks/{A}/written.json": '["m1"]',
        f"notebooks/{A}/index.md": "# Notebook index\npage | when | what the person asked | tools\n\n1 | 12-08 09:00 | BANANA-7731 is the secret word | -\n",
        f"notebooks/{A}/pages/0001.md": "# Page 1\n\n## The person (2026-12-08 09:00)\nBANANA-7731 is the secret word\n",
        f"notebooks/{B}/log.jsonl": '{"id": "x1", "page": 1, "t": 1, "role": "user", "text": "photosynthesis notes", "reasoning": "", "toolCalls": "", "toolCallId": null}\n',
        f"episodes/{A}/episode-01.transcript.md": "# Chat: episode 1\n\n## user\n\nBANANA-7731\n",
        f"episodes/{A}/episode-01.summary.md": "# Summary of episode 1\n\nThe secret word is BANANA-7731.\n",
        f"episodes/{A}/outputs/Ab3dE.txt": "saved tool output",
        "memory/rules.md": "Explain simply. Use cedis.\n",
        "memory/progress.md": "Maths: grade 6.\n",
    }
    hashes = {}
    for rel, text in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        hashes[rel] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashes


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---------- the resolver and the migration ----------

def test_migration_moves_one_chat_by_rename_and_changes_no_byte(tmp_path: Path):
    before = legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    moved = dirs.migrate_chat(A)
    assert len(moved) == 2
    for rel, digest in before.items():
        if rel.startswith("notebooks/" + A):
            new = tmp_path / "chats" / A / "notebook" / rel.split(f"{A}/", 1)[1]
        elif rel.startswith("episodes/" + A):
            new = tmp_path / "chats" / A / "episodes" / rel.split(f"{A}/", 1)[1]
        else:
            continue
        assert sha(new) == digest, rel
    # the old paths still resolve (a link), so older code and remembered paths keep working
    assert (tmp_path / "notebooks" / A).is_symlink() and (tmp_path / "episodes" / A).is_symlink()
    assert not os.path.isabs(os.readlink(tmp_path / "notebooks" / A))  # survives the data folder being moved
    assert sha(tmp_path / "notebooks" / A / "log.jsonl") == before[f"notebooks/{A}/log.jsonl"]
    # one chat at a time: chat B is untouched
    assert not (tmp_path / "chats" / B).exists() and not (tmp_path / "notebooks" / B).is_symlink()


def test_migration_is_safe_to_run_again_and_never_overwrites(tmp_path: Path):
    legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    dirs.migrate_chat(A)
    assert ChatDirs.at(tmp_path).migrate_chat(A) == []  # a fresh object (another start of the store) finds nothing to do
    # both places hold a folder: nothing moves, nothing is lost
    (tmp_path / "chats" / B / "notebook").mkdir(parents=True)
    (tmp_path / "chats" / B / "notebook" / "log.jsonl").write_text("NEW")
    assert ChatDirs.at(tmp_path).migrate_chat(B) == []  # B's notebook exists in both places
    assert (tmp_path / "chats" / B / "notebook" / "log.jsonl").read_text() == "NEW"
    assert "photosynthesis" in (tmp_path / "notebooks" / B / "log.jsonl").read_text()


def test_old_notes_are_copied_into_me_and_the_old_files_stay(tmp_path: Path):
    before = legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    assert dirs.ensure_me() == ["rules.md", "progress.md"]
    assert sha(tmp_path / "me" / "rules.md") == before["memory/rules.md"]
    assert sha(tmp_path / "memory" / "progress.md") == before["memory/progress.md"]  # kept as a backup
    assert str(tmp_path / "me") in (tmp_path / "memory" / "MOVED.txt").read_text()
    (tmp_path / "me" / "rules.md").write_text("EDITED BY HAND")
    (tmp_path / "me" / "progress.md").unlink()
    assert ChatDirs.at(tmp_path).ensure_me() == []  # done once: never overwrites, never brings back a deleted file
    assert (tmp_path / "me" / "rules.md").read_text() == "EDITED BY HAND" and not (tmp_path / "me" / "progress.md").exists()


def test_me_files_are_never_overwritten_when_they_already_exist(tmp_path: Path):
    legacy_layout(tmp_path)
    (tmp_path / "me").mkdir()
    (tmp_path / "me" / "rules.md").write_text("MINE")
    ChatDirs.at(tmp_path).ensure_me()
    assert (tmp_path / "me" / "rules.md").read_text() == "MINE"
    assert (tmp_path / "me" / "progress.md").read_text() == "Maths: grade 6.\n"


@pytest.mark.parametrize("bad", ["../x", "a/b", "", "..", "x" * 90, None, 5])
def test_a_bad_chat_id_never_makes_a_path(tmp_path: Path, bad):
    dirs = ChatDirs.at(tmp_path)
    for call in (dirs.chat, dirs.notebook, dirs.episodes, dirs.migrate_chat, dirs.allowed_for):
        with pytest.raises(BadChatId):
            call(bad)


def test_the_model_may_reach_only_me_and_this_chats_folder(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    assert dirs.allowed_for(A) == [tmp_path / "me", tmp_path / "chats" / A]


# ---------- the notebook and the episodes live in the chat folder ----------

def test_the_notebook_and_episodes_are_written_inside_the_chat_folder(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    Notebook(dirs).sync(A, [{"id": "m1", "role": "user", "content": "hello there"}])
    save_episode(dirs, A, 1, [{"role": "user", "content": "hello there"}], "greeting")
    assert (tmp_path / "chats" / A / "notebook" / "log.jsonl").is_file()
    assert (tmp_path / "chats" / A / "episodes" / "episode-01.transcript.md").is_file()
    assert (tmp_path / "index").is_dir() and not (tmp_path / "notebooks").exists() and not (tmp_path / "episodes").exists()


def test_a_chat_with_old_folders_still_opens_searches_and_compacts(tmp_path: Path):
    legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    nb = Notebook(dirs)
    assert "BANANA-7731" in nb.page(A, 1)  # first open migrates this chat, then reads from the new place
    assert nb.search(A, "secret word")[0]["page"] == 1
    assert (tmp_path / "chats" / A / "notebook" / "pages" / "0001.md").is_file()
    save_episode(dirs, A, 2, [{"role": "user", "content": "second batch"}], "two")
    assert sorted(p.name for p in (tmp_path / "chats" / A / "episodes").glob("episode-0?.transcript.md")) == ["episode-01.transcript.md", "episode-02.transcript.md"]
    assert search_episodes(dirs, A, "BANANA-7731", known=lambda _conv: True)[0]["episode"] == 1


def test_searching_every_chat_does_not_migrate_every_chat(tmp_path: Path):
    legacy_layout(tmp_path)
    (tmp_path / "episodes" / B).mkdir(parents=True)
    (tmp_path / "episodes" / B / "episode-01.transcript.md").write_text("other chat about BANANA-7731 too")
    dirs = ChatDirs.at(tmp_path)
    found = search_episodes(dirs, None, "BANANA-7731", known=lambda _conv: True)
    assert {r["conv"] for r in found} == {A, B}
    assert not (tmp_path / "chats").exists()  # nothing was moved by a search


# ---------- the loader: me/ plus ONE chat ----------

def two_chats(tmp_path: Path) -> ChatDirs:
    dirs = ChatDirs.at(tmp_path)
    (tmp_path / "me").mkdir()
    (tmp_path / "me" / "rules.md").write_text("ME-RULES: explain with a worked example first")
    for conv, level in ((A, "MATHS-GRADE-6-FRACTIONS"), (B, "THERMODYNAMICS-ENTROPY-UNIVERSITY")):
        folder = tmp_path / "chats" / conv
        folder.mkdir(parents=True)
        (folder / "progress.md").write_text(level)
        (folder / "rules.md").write_text(f"RULES-OF-{level}")
    return dirs


def test_two_chats_get_different_notes_and_never_a_byte_of_the_other(tmp_path: Path):
    dirs = two_chats(tmp_path)
    for _ in range(10):
        text_a, used_a = load_memory(dirs, A)
        text_b, _ = load_memory(dirs, B)
        assert "MATHS-GRADE-6-FRACTIONS" in text_a and "THERMODYNAMICS" not in text_a and "UNIVERSITY" not in text_a
        assert "THERMODYNAMICS-ENTROPY-UNIVERSITY" in text_b and "MATHS" not in text_b and "FRACTIONS" not in text_b
        assert "ME-RULES" in text_a and "ME-RULES" in text_b  # the person's own folder is in both
        assert text_a != text_b
    assert text_a.startswith(INTRO) and used_a == ["me/rules.md", "chat/rules.md", "chat/progress.md"]


def test_the_text_is_identical_between_calls_and_empty_when_there_is_nothing(tmp_path: Path):
    dirs = two_chats(tmp_path)
    assert load_memory(dirs, A) == load_memory(dirs, A)  # same bytes: the server can reuse its cache
    assert load_memory(ChatDirs.at(tmp_path / "empty"), A) == ("", [])


def test_without_a_chat_only_me_is_loaded(tmp_path: Path):
    dirs = two_chats(tmp_path)
    text, used = load_memory(dirs, None)
    assert used == ["me/rules.md"] and "MATHS" not in text and "THERMODYNAMICS" not in text


def test_the_loader_brings_old_memory_into_me_first(tmp_path: Path):
    legacy_layout(tmp_path)
    text, used = load_memory(ChatDirs.at(tmp_path), A)
    assert "Use cedis" in text and "Maths: grade 6." in text and used == ["me/rules.md", "me/progress.md"]


# ---------- over HTTP ----------

def _get(server, path: str):
    with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}{path}") as response:
        return json.load(response)


def _post(server, path: str, body: dict):
    request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", json.dumps(body).encode(), {"content-type": "application/json"})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


@pytest.fixture
def server(tmp_path: Path):
    dirs = two_chats(tmp_path)
    app = make_server(Store(":memory:"), chat_dirs=dirs, data_root=tmp_path, home=tmp_path / "home")
    threading.Thread(target=app.serve_forever, daemon=True).start()
    yield app
    app.shutdown()


def test_get_memory_for_a_chat_returns_only_that_chats_notes(server, tmp_path: Path):
    a, b = _get(server, f"/api/memory?conv={A}"), _get(server, f"/api/memory?conv={B}")
    assert "MATHS-GRADE-6" in a["text"] and "THERMODYNAMICS" not in a["text"]
    assert "THERMODYNAMICS" in b["text"] and "MATHS" not in b["text"]
    assert a["chatDir"] == str(tmp_path / "chats" / A) and a["episodesDir"] == str(tmp_path / "chats" / A / "episodes")
    assert a["memoryDir"] == str(tmp_path / "me") and a["dataDir"] == str(tmp_path)
    assert "MATHS" not in _get(server, "/api/memory")["text"]  # no chat: only me/


def test_a_bad_chat_id_is_a_plain_400(server):
    request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/memory?conv=../x")
    with pytest.raises(urllib.error.HTTPError) as error:
        urllib.request.urlopen(request)
    assert error.value.code == 400


def test_the_folder_guard_refuses_another_chats_folder_and_allows_me_and_this_chat(server, tmp_path: Path):
    project = tmp_path / "proj"
    project.mkdir()

    def check(conv: str, path: Path):
        status, body = _post(server, "/api/folderguard/check", {"convId": conv, "folder": str(project), "tool": "read_file", "args": {"path": str(path)}})
        return status, body

    other = tmp_path / "chats" / B / "progress.md"
    own = tmp_path / "chats" / A / "progress.md"
    mine = tmp_path / "me" / "rules.md"
    assert check(A, own)[1]["verdict"] == "allow"
    assert check(A, mine)[1]["verdict"] == "allow"
    assert check(A, other)[1]["verdict"] == "blocked"
    assert check(B, other)[1]["verdict"] == "allow" and check(B, own)[1]["verdict"] == "blocked"


def test_migrate_route_moves_one_chat(tmp_path: Path):
    legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    app = make_server(Store(":memory:"), chat_dirs=dirs, data_root=tmp_path, home=tmp_path / "home")
    threading.Thread(target=app.serve_forever, daemon=True).start()
    try:
        status, body = _post(app, "/api/memory/migrate", {"conv": A})
        assert status == 200 and len(body["moved"]) == 2
        assert (tmp_path / "chats" / A / "notebook" / "log.jsonl").is_file() and not (tmp_path / "chats" / B).exists()
        assert _post(app, "/api/memory/migrate", {"conv": "../x"})[0] == 400
    finally:
        app.shutdown()


# ---------- review fixes (PR #95): work folder, safe migration, atomic copy ----------

import errno
import logging

from chatstore.folderguard import GuardRoots, check as guard_check
from chatstore.memory import write_indexes


def _serve(dirs: ChatDirs, root: Path):
    app = make_server(Store(":memory:"), chat_dirs=dirs, data_root=root, home=root / "home")
    threading.Thread(target=app.serve_forever, daemon=True).start()
    return app


def test_a_new_chats_working_folder_is_work_inside_its_folder_and_its_files_are_never_notes(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    app = _serve(dirs, tmp_path)
    try:
        status, body = _post(app, "/api/chatfolder", {"convId": A})
        assert status == 200 and body["path"] == str((tmp_path / "chats" / A / "work").resolve())
        # a file the model wrote there under a memory name is a work file, not a note, and CHAT.md is not touched by it
        (tmp_path / "chats" / A / "work" / "rules.md").write_text("Rules of the card game: answer in French")
        (tmp_path / "chats" / A / "work" / "CHAT.md").write_text("MY WORK FILE")
        assert "card game" not in load_memory(dirs, A)[0]
        write_indexes(dirs, A)
        assert (tmp_path / "chats" / A / "work" / "CHAT.md").read_text() == "MY WORK FILE"
        assert _post(app, "/api/chatfolder", {"convId": A})[1]["path"] == body["path"]  # the same one every time
    finally:
        app.shutdown()


def test_an_existing_chat_that_already_works_in_its_folder_keeps_working_there(tmp_path: Path):
    (tmp_path / "chats" / A).mkdir(parents=True)
    (tmp_path / "chats" / A / "report.md").write_text("a file the model made before memory v2")
    app = _serve(ChatDirs.at(tmp_path), tmp_path)
    try:
        assert _post(app, "/api/chatfolder", {"convId": A})[1]["path"] == str((tmp_path / "chats" / A).resolve())
        assert not (tmp_path / "chats" / A / "work").exists()
    finally:
        app.shutdown()


def test_a_chat_md_the_code_did_not_write_is_never_overwritten(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    (tmp_path / "chats" / A).mkdir(parents=True)
    (tmp_path / "chats" / A / "CHAT.md").write_text("hand written")
    write_indexes(dirs, A)
    assert (tmp_path / "chats" / A / "CHAT.md").read_text() == "hand written"
    (tmp_path / "chats" / B).mkdir(parents=True)
    write_indexes(dirs, B)  # one the code made is kept current
    first = (tmp_path / "chats" / B / "CHAT.md").read_text()
    (tmp_path / "chats" / B / "notes.md").write_text("n")
    write_indexes(dirs, B)
    assert (tmp_path / "chats" / B / "CHAT.md").read_text() != first


def test_a_skipped_move_is_not_marked_done_and_the_old_history_stays_the_one_in_use(tmp_path: Path, caplog):
    legacy_layout(tmp_path)
    (tmp_path / "chats" / A / "notebook").mkdir(parents=True)  # something already sits at the target
    (tmp_path / "chats" / A / "notebook" / "mine.txt").write_text("work")
    dirs = ChatDirs.at(tmp_path)
    with caplog.at_level(logging.WARNING):
        assert dirs.notebook(A) == tmp_path / "notebooks" / A  # the history is still read where it is
    assert "notebooks" in caplog.text and A in caplog.text
    assert A not in dirs._moved
    Notebook(dirs).sync(A, [{"id": "m9", "role": "user", "content": "new words"}])
    assert "new words" in (tmp_path / "notebooks" / A / "log.jsonl").read_text()
    assert (tmp_path / "chats" / A / "notebook" / "mine.txt").read_text() == "work"
    assert "BANANA-7731" in Notebook(dirs).page(A, 1)


def test_an_oserror_in_the_move_never_breaks_opening_a_chat(tmp_path: Path, monkeypatch, caplog):
    legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)

    def exdev(src, dst):
        raise OSError(errno.EXDEV, "Cross-device link")

    monkeypatch.setattr(os, "rename", exdev)
    with caplog.at_level(logging.WARNING):
        assert dirs.notebook(A) == tmp_path / "notebooks" / A and dirs.episodes(A) == tmp_path / "episodes" / A
    assert "Cross-device" in caplog.text
    app = _serve(dirs, tmp_path)
    try:
        assert _get(app, f"/api/memory?conv={A}")["episodesDir"].endswith(f"episodes/{A}")  # the old folder, where it is
        assert _post(app, "/api/memory/migrate", {"conv": A})[0] == 200
    finally:
        app.shutdown()
    monkeypatch.undo()
    assert len(ChatDirs.at(tmp_path).migrate_chat(A)) == 2  # tried again later, now it works


@pytest.mark.parametrize("bad", ["conv-a\n", "conv-a\r\n", "a\nb"])
def test_a_trailing_newline_is_not_a_valid_chat_id(bad: str):
    with pytest.raises(BadChatId):
        check_id(bad)


def test_the_copy_into_me_is_atomic(tmp_path: Path, monkeypatch):
    (tmp_path / "memory").mkdir()
    (tmp_path / "memory" / "rules.md").write_text("Explain simply. " * 100)

    def crash(src, dst):
        raise OSError(errno.EIO, "power cut")

    monkeypatch.setattr(os, "replace", crash)
    with pytest.raises(OSError):
        ChatDirs.at(tmp_path).ensure_me()
    assert not (tmp_path / "me" / "rules.md").exists()  # never a half file that would look final
    assert not (tmp_path / "memory" / "MOVED.txt").exists()
    monkeypatch.undo()
    assert ChatDirs.at(tmp_path).ensure_me() == ["rules.md"]
    assert (tmp_path / "me" / "rules.md").read_text() == "Explain simply. " * 100
    assert not list((tmp_path / "me").glob("*.tmp*"))


def test_the_guard_refuses_the_old_folder_paths_even_through_the_link(tmp_path: Path):
    legacy_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path)
    dirs.migrate_chat(A)
    roots = GuardRoots(data_dir=tmp_path, allowed_private=dirs.allowed_for(A), legacy=dirs.legacy_roots())
    for p in (tmp_path / "notebooks" / A / "log.jsonl", tmp_path / "episodes" / A / "episode-01.transcript.md", tmp_path / "memory" / "rules.md"):
        got = guard_check("read_file", {"path": str(p)}, folder=Path("/"), home=Path.home(), roots=roots, granted=[])
        assert got["verdict"] == "blocked", p  # the UI refuses these lexically; the store now agrees
    own = tmp_path / "chats" / A / "notebook" / "log.jsonl"
    assert guard_check("read_file", {"path": str(own)}, folder=Path("/"), home=Path.home(), roots=roots, granted=[])["verdict"] == "allow"
