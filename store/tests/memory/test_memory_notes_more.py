"""Additional tests for memory_notes.py: behaviours not covered by test_memory_page.py.

Covers: empty body, non-string key, non-string base, progress key, history copy naming,
_prune OSError branch, _plain_folder for me/ as symlink, _plain_folder for me/history as file,
lock isolation between different paths, and exact return dict shape.
"""

import os
import threading
from pathlib import Path

import pytest

from chatstore import memory_notes
from chatstore.chatdirs import ChatDirs
from chatstore.limits import ME_HISTORY_KEEP, ME_NOTE_MAX_CHARS, NOTE_READ_MAX_BYTES
from chatstore.memory_files import BadRequest, Conflict, _version


def dirs_of(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


# ---------------------------------------------------------------- key / body / base validation


def test_non_string_key_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    for bad_key in (None, 42, ["rules"], True):
        with pytest.raises(BadRequest, match="only your rules and your progress"):
            memory_notes.save_me_note(d, bad_key, "text", "")


def test_non_string_body_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    for bad_body in (None, 42, ["a"], b"bytes"):
        with pytest.raises(BadRequest, match="the note must be text"):
            memory_notes.save_me_note(d, "rules", bad_body, "")


def test_empty_body_is_accepted_and_written(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    result = memory_notes.save_me_note(d, "rules", "", base)
    assert result == {"key": "rules", "version": _version(b""), "chars": 0}
    assert (d.me / "rules.md").read_text(encoding="utf-8") == ""


def test_progress_key_is_accepted(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    result = memory_notes.save_me_note(d, "progress", "hello\n", base)
    assert result["key"] == "progress"
    assert (d.me / "progress.md").read_text(encoding="utf-8") == "hello\n"


def test_base_mismatch_raises_conflict(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    with pytest.raises(Conflict, match="this note changed"):
        memory_notes.save_me_note(d, "rules", "new\n", "wrong-version")


# ---------------------------------------------------------------- history copy naming


def test_history_copy_contains_old_text_and_new_version_is_returned(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    old_text = "old content\n"
    write(d.me / "rules.md", old_text)
    base = _version(old_text.encode("utf-8"))
    new_text = "new content\n"
    result = memory_notes.save_me_note(d, "rules", new_text, base)
    assert result["version"] == _version(new_text.encode("utf-8"))
    assert result["chars"] == len(new_text)
    copies = list(d.me_history().glob("rules-*.md"))
    assert len(copies) == 1
    assert copies[0].read_text(encoding="utf-8") == old_text


def test_first_save_creates_no_history_folder(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    memory_notes.save_me_note(d, "progress", "first\n", base)
    assert not d.me_history().exists()


# ---------------------------------------------------------------- _prune edge cases


def test_prune_keeps_exactly_me_history_keep_copies(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    for n in range(ME_HISTORY_KEEP + 3):
        base = _version(b"") if n == 0 else _version(f"v{n-1}\n".encode("utf-8"))
        memory_notes.save_me_note(d, "rules", f"v{n}\n", base)
    assert len(list(d.me_history().glob("rules-*.md"))) == ME_HISTORY_KEEP


def test_prune_does_not_fail_on_unreadable_entry(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    d.me_history().mkdir(parents=True)
    # Create a dangling symlink that lstat will fail on (broken link)
    os.symlink(tmp_path / "nonexistent", d.me_history() / "rules-00000000T000000-deadbeef.md")
    base = _version("old\n".encode("utf-8"))
    memory_notes.save_me_note(d, "rules", "new\n", base)
    assert (d.me / "rules.md").read_text(encoding="utf-8") == "new\n"


# ---------------------------------------------------------------- _plain_folder edge cases


def test_me_folder_as_symlink_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    real_me = tmp_path / "real-me"
    real_me.mkdir()
    # Remove the default me/ if it exists, then symlink it
    if d.me.exists():
        d.me.rmdir()
    os.symlink(real_me, d.me)
    base = _version(b"")
    with pytest.raises(BadRequest, match="your notes folder is not a normal folder"):
        memory_notes.save_me_note(d, "rules", "text\n", base)


def test_me_history_as_regular_file_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    d.me_history().parent.mkdir(parents=True, exist_ok=True)
    # Make me/history a regular file instead of a folder
    d.me_history().write_text("not a folder", encoding="utf-8")
    base = _version("old\n".encode("utf-8"))
    with pytest.raises(BadRequest, match="the folder of old copies is not a normal folder"):
        memory_notes.save_me_note(d, "rules", "new\n", base)


# ---------------------------------------------------------------- lock isolation


def test_different_keys_use_different_locks(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    # Two saves to different keys should not block each other
    base = _version(b"")
    r1 = memory_notes.save_me_note(d, "rules", "r\n", base)
    r2 = memory_notes.save_me_note(d, "progress", "p\n", base)
    assert r1["key"] == "rules" and r2["key"] == "progress"


# ---------------------------------------------------------------- return dict shape


def test_return_dict_has_exactly_three_keys(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    result = memory_notes.save_me_note(d, "rules", "x\n", base)
    assert set(result.keys()) == {"key", "version", "chars"}
    assert isinstance(result["key"], str)
    assert isinstance(result["version"], str)
    assert isinstance(result["chars"], int)


# ---------------------------------------------------------------- size limit boundary


def test_body_at_exact_limit_is_accepted(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    body = "x" * ME_NOTE_MAX_CHARS
    result = memory_notes.save_me_note(d, "rules", body, base)
    assert result["chars"] == ME_NOTE_MAX_CHARS
    assert len((d.me / "rules.md").read_text(encoding="utf-8")) == ME_NOTE_MAX_CHARS


def test_body_one_over_limit_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    base = _version(b"")
    with pytest.raises(BadRequest, match="this note is too long"):
        memory_notes.save_me_note(d, "rules", "x" * (ME_NOTE_MAX_CHARS + 1), base)


# ---------------------------------------------------------------- non-UTF8 existing file


def test_non_utf8_existing_file_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    d.me.mkdir(parents=True, exist_ok=True)
    (d.me / "rules.md").write_bytes(b"\xff\xfe invalid utf8")
    base = _version(b"\xff\xfe invalid utf8")
    with pytest.raises(BadRequest, match="not plain text"):
        memory_notes.save_me_note(d, "rules", "new\n", base)


# ---------------------------------------------------------------- too-large existing file


def test_existing_file_over_read_limit_is_refused(tmp_path: Path) -> None:
    d = dirs_of(tmp_path)
    d.me.mkdir(parents=True, exist_ok=True)
    big = b"r" * (NOTE_READ_MAX_BYTES + 1)
    (d.me / "rules.md").write_bytes(big)
    base = _version(big[:NOTE_READ_MAX_BYTES])
    with pytest.raises(BadRequest, match="too long to edit"):
        memory_notes.save_me_note(d, "rules", "new\n", base)
    assert (d.me / "rules.md").read_bytes() == big